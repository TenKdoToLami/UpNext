"""Database management API routes (status, switch, create, delete, schema)."""

import logging
import os
import threading

from flask import Blueprint, current_app, jsonify, request
from sqlalchemy import create_engine, text

from app.config import (
    get_active_db_path,
    get_data_dir,
    get_sqlite_db_path,
    list_available_databases,
)
from app.database import Base, db
from app.utils.backup_manager import run_auto_backup
from app.utils.config_manager import load_config, save_config
from app.utils.security import ensure_within_directory, sanitize_db_filename

bp = Blueprint("databases", __name__, url_prefix="/api/database")
logger = logging.getLogger(__name__)
_DB_SWITCH_LOCK = threading.Lock()


@bp.route("/status", methods=["GET"])
def get_db_status():
    """Return the active database name, available databases, and selection status."""
    data_dir = get_data_dir()
    available = list_available_databases(data_dir=data_dir)
    current_app.config["AVAILABLE_DBS"] = available

    config = load_config(data_dir=data_dir)
    has_config = "last_db" in config or "active_db" in config

    return jsonify(
        {
            "active": current_app.config.get("ACTIVE_DB"),
            "available": available,
            "hasConfig": has_config,
        }
    )


@bp.route("/select", methods=["POST"])
def select_database():
    """Switch the active SQLite database connection safely and initialize any missing tables."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    raw_name = payload.get("db_name")
    try:
        db_name = sanitize_db_filename(raw_name)
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    data_dir = get_data_dir()
    available = list_available_databases(data_dir=data_dir)
    if db_name not in available:
        return (
            jsonify({"status": "error", "message": "Invalid database selection"}),
            400,
        )

    try:
        new_path = get_sqlite_db_path(db_name, data_dir=data_dir)
        new_uri = f"sqlite:///{new_path}"

        with _DB_SWITCH_LOCK:
            db.session.remove()
            db.engine.dispose()

            current_app.config["SQLITE_DB_PATH"] = new_path
            current_app.config["SQLALCHEMY_DATABASE_URI"] = new_uri

            new_engine = create_engine(new_uri)
            if hasattr(db, "engines"):
                db.engines.clear()
                db.engines[None] = new_engine

            current_app.config["ACTIVE_DB"] = db_name
            db.create_all()

        save_config({"last_db": db_name}, data_dir=data_dir)

        try:
            config = load_config(data_dir=data_dir)
            backup_settings = config.get("appSettings", {}).get("backupSettings", {})
            if backup_settings.get("enabled", True):
                backup_result = run_auto_backup(
                    db_name, backup_settings, data_dir=data_dir
                )
                if backup_result and backup_result.get("status") == "success":
                    logger.info(
                        "Auto-backup created: %s",
                        backup_result.get("backup", {}).get("filename"),
                    )
        except Exception as exc:
            logger.warning("Auto-backup check failed: %s", exc)

        logger.info("Database switched to: %s", db_name)
        return jsonify({"status": "success", "message": f"Switched to {db_name}"})
    except Exception:
        logger.exception("Failed to switch database")
        return jsonify({"status": "error", "message": "Failed to switch database"}), 500


@bp.route("/schema", methods=["GET"])
def get_db_schema():
    """Return SQL CREATE statements for the active database."""
    try:
        with db.engine.connect() as conn:
            result = conn.execute(
                text(
                    "SELECT sql FROM sqlite_master "
                    "WHERE type='table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL"
                )
            )
            schema = [row[0] for row in result]
        return jsonify({"status": "success", "schema": schema})
    except Exception:
        logger.exception("Failed to fetch DB schema")
        return jsonify({"status": "error", "message": "Failed to fetch schema"}), 500


@bp.route("/create", methods=["POST"])
def create_database():
    """Create a new database file with initialized UpNext schema tables."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    raw_name = payload.get("db_name")
    if not raw_name:
        return jsonify({"status": "error", "message": "Database name is required"}), 400

    try:
        db_name = sanitize_db_filename(raw_name)
        data_dir = get_data_dir()
        os.makedirs(data_dir, exist_ok=True)
        new_path = get_sqlite_db_path(db_name, data_dir=data_dir)
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    if os.path.exists(new_path):
        return (
            jsonify({"status": "error", "message": "Database already exists"}),
            409,
        )

    try:
        import app.models  # noqa: F401

        temp_engine = create_engine(f"sqlite:///{new_path}")
        try:
            Base.metadata.create_all(temp_engine)
        finally:
            temp_engine.dispose()

        logger.info("Created new database: %s", db_name)
        return jsonify(
            {"status": "success", "message": f"Created {db_name}", "db_name": db_name}
        )
    except Exception:
        logger.exception("Failed to create database")
        if os.path.exists(new_path):
            try:
                os.remove(new_path)
            except OSError:
                pass
        return jsonify({"status": "error", "message": "Failed to create database"}), 500


@bp.route("/delete", methods=["POST"])
def delete_database():
    """Delete an inactive database file safely within the active data directory."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    raw_name = payload.get("db_name")
    if not raw_name:
        return jsonify({"status": "error", "message": "Database name is required"}), 400

    try:
        db_name = sanitize_db_filename(raw_name)
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    data_dir = get_data_dir()
    active_db = current_app.config.get("ACTIVE_DB") or os.path.basename(
        get_active_db_path()
    )
    if active_db == db_name:
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Cannot delete the currently active database",
                }
            ),
            400,
        )

    available = list_available_databases(data_dir=data_dir)
    if db_name not in available:
        return jsonify({"status": "error", "message": "Database does not exist"}), 404
    if len(available) <= 1:
        return (
            jsonify({"status": "error", "message": "Cannot delete the only database"}),
            400,
        )

    try:
        db_path = ensure_within_directory(os.path.join(data_dir, db_name), data_dir)
        os.remove(db_path)
        for suffix in ("-wal", "-shm"):
            sidecar = db_path + suffix
            if os.path.exists(sidecar):
                os.remove(sidecar)
        logger.info("Deleted database: %s", db_name)
        return jsonify({"status": "success", "message": f"Deleted {db_name}"})
    except Exception:
        logger.exception("Failed to delete database")
        return jsonify({"status": "error", "message": "Failed to delete database"}), 500
