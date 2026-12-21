"""Backup management API routes for UpNext."""

import logging
import os

from flask import Blueprint, current_app, jsonify, request

from app.config import get_data_dir, get_sqlite_db_path, list_available_databases
from app.database import db
from app.services.db_lifecycle import dispose_active_engine, get_switch_lock
from app.services.migrations import ensure_schema_current
from app.utils import backup_manager
from app.utils.config_manager import load_config, save_config
from app.utils.security import require_local_or_token, sanitize_db_filename

bp = Blueprint("backups", __name__, url_prefix="/api/backups")
logger = logging.getLogger(__name__)


@bp.route("/databases", methods=["GET"])
def list_backup_databases():
    """List all databases that currently exist or still have backups."""
    try:
        data_dir = get_data_dir()
        backup_dbs = set(backup_manager.list_databases_with_backups(data_dir=data_dir))
        available_dbs = set(list_available_databases(data_dir=data_dir))
        all_dbs = sorted(available_dbs | backup_dbs)

        result = [
            {
                "name": db_name,
                "exists": db_name in available_dbs,
                "hasBackups": db_name in backup_dbs,
            }
            for db_name in all_dbs
        ]
        return jsonify(
            {
                "status": "success",
                "databases": result,
                "activeDb": current_app.config.get("ACTIVE_DB"),
            }
        )
    except Exception:
        logger.exception("Failed to list backup databases")
        return (
            jsonify({"status": "error", "message": "Failed to list backup databases"}),
            500,
        )


@bp.route("/settings", methods=["GET"])
def get_backup_settings():
    """Return current automatic backup settings."""
    config = load_config(data_dir=get_data_dir())
    settings = config.get("appSettings", {}).get(
        "backupSettings", backup_manager.DEFAULT_BACKUP_SETTINGS
    )
    return jsonify({"status": "success", "settings": settings})


@bp.route("/settings", methods=["POST"])
@require_local_or_token(
    "Backup settings changes require localhost access or a valid API token"
)
def save_backup_settings():
    """Validate and persist automatic backup settings."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    try:
        enabled = bool(payload.get("enabled", True))
        frequency_days = max(1, int(payload.get("frequencyDays", 7)))
        max_backups = max(1, int(payload.get("maxBackups", 3)))
    except (TypeError, ValueError):
        return (
            jsonify({"status": "error", "message": "Invalid backup settings values"}),
            400,
        )

    sanitized = {
        "enabled": enabled,
        "frequencyDays": frequency_days,
        "maxBackups": max_backups,
    }
    if not save_config(
        {"appSettings": {"backupSettings": sanitized}}, data_dir=get_data_dir()
    ):
        return (
            jsonify({"status": "error", "message": "Failed to save backup settings"}),
            500,
        )
    return jsonify({"status": "success", "message": "Backup settings saved"})


@bp.route("/restore", methods=["POST"])
@require_local_or_token("Backup restore requires localhost access or a valid API token")
def restore_backup():
    """Restore a backup file onto a target database."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    backup_path = payload.get("backup_path")
    raw_db_name = payload.get("db_name")
    if not backup_path or not raw_db_name:
        return (
            jsonify(
                {"status": "error", "message": "backup_path and db_name are required"}
            ),
            400,
        )

    try:
        db_name = sanitize_db_filename(raw_db_name)
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    active_db = current_app.config.get("ACTIVE_DB")
    if active_db == db_name and not payload.get("force"):
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Cannot restore to active database. Switch to another database first or use force=true.",
                    "requiresForce": True,
                }
            ),
            409,
        )

    data_dir = get_data_dir()
    if active_db == db_name:
        with get_switch_lock():
            dispose_active_engine(current_app, close_proxy=True)
            result = backup_manager.restore_backup(
                backup_path, db_name, data_dir=data_dir
            )
            if result.get("status") == "success":
                with current_app.app_context():
                    ensure_schema_current(
                        db.engine,
                        db_path=get_sqlite_db_path(db_name, data_dir=data_dir),
                        data_dir=data_dir,
                    )
    else:
        with get_switch_lock():
            result = backup_manager.restore_backup(
                backup_path, db_name, data_dir=data_dir
            )

    if result.get("status") != "success":
        return jsonify(result), 400
    return jsonify(result)


@bp.route("/<db_name>", methods=["GET"])
def get_backups(db_name: str):
    """List all backups for ``db_name``."""
    try:
        safe_name = sanitize_db_filename(db_name)
        backups = backup_manager.list_backups(safe_name, data_dir=get_data_dir())
        return jsonify({"status": "success", "backups": backups})
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400
    except Exception:
        logger.exception("Failed to list backups for %s", db_name)
        return jsonify({"status": "error", "message": "Failed to list backups"}), 500


@bp.route("/<db_name>", methods=["POST"])
@require_local_or_token(
    "Creating backups requires localhost access or a valid API token"
)
def create_backup(db_name: str):
    """Create a manual backup for ``db_name``."""
    try:
        safe_name = sanitize_db_filename(db_name)
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    data_dir = get_data_dir()
    config = load_config(data_dir=data_dir)
    max_backups = (
        config.get("appSettings", {}).get("backupSettings", {}).get("maxBackups", 3)
    )
    result = backup_manager.create_backup(
        safe_name, max_backups=max_backups, data_dir=data_dir
    )
    if result.get("status") == "success":
        return jsonify(result)
    return jsonify(result), 400


@bp.route("/<db_name>/<backup_file>", methods=["DELETE"])
@require_local_or_token(
    "Deleting backups requires localhost access or a valid API token"
)
def delete_backup(db_name: str, backup_file: str):
    """Delete a specific backup file safely."""
    try:
        safe_name = sanitize_db_filename(db_name)
        if "/" in backup_file or "\\" in backup_file or ".." in backup_file:
            return (
                jsonify({"status": "error", "message": "Invalid backup filename"}),
                400,
            )

        data_dir = get_data_dir()
        backup_dir = backup_manager.get_backup_dir(
            safe_name, create=False, data_dir=data_dir
        )
        backup_path = os.path.join(backup_dir, backup_file)
        result = backup_manager.delete_backup(backup_path, data_dir=data_dir)
        if result.get("status") == "success":
            return jsonify(result)
        return jsonify(result), 400
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400
    except Exception:
        logger.exception("Failed to delete backup %s", backup_file)
        return jsonify({"status": "error", "message": "Failed to delete backup"}), 500
