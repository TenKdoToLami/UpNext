"""Database management API routes (status, switch, create, delete, schema)."""

import logging
import os
import sqlite3
import tempfile
import threading
import uuid
from urllib.parse import urlparse

import requests
from flask import Blueprint, current_app, jsonify, request
from sqlalchemy import create_engine, text

from app.config import (
    DEFAULT_DB_NAME,
    get_active_db_path,
    get_data_dir,
    get_sqlite_db_path,
    list_available_databases,
)
from app.database import Base, db
from app.services.remote_db import (
    inspect_local_db_health,
    is_local_client_request,
    normalize_remote_url,
    probe_remote_server,
)
from app.utils.backup_manager import run_auto_backup
from app.utils.config_manager import load_config, save_config
from app.utils.security import ensure_within_directory, sanitize_db_filename

bp = Blueprint("databases", __name__, url_prefix="/api/database")
logger = logging.getLogger(__name__)
_DB_SWITCH_LOCK = threading.Lock()


def _get_proxy_session():
    proxy = current_app.extensions.get("remote_proxy")
    return proxy.get_session() if proxy is not None else None


def _activate_local_database(db_name: str, data_dir: str) -> None:
    """Switch the local Flask SQLAlchemy engine to the specified local .db file."""
    proxy = current_app.extensions.get("remote_proxy")
    new_path = get_sqlite_db_path(db_name, data_dir=data_dir)
    new_uri = f"sqlite:///{new_path}"

    with _DB_SWITCH_LOCK:
        if proxy is not None:
            proxy.close()

        db.session.remove()
        db.engine.dispose()

        current_app.config["ACTIVE_SOURCE_TYPE"] = "local"
        current_app.config["REMOTE_SERVER_URL"] = None
        current_app.config["ACTIVE_REMOTE_ID"] = None
        current_app.config["ACTIVE_REMOTE_DB"] = None
        current_app.config["SQLITE_DB_PATH"] = new_path
        current_app.config["SQLALCHEMY_DATABASE_URI"] = new_uri

        new_engine = create_engine(new_uri)
        if hasattr(db, "engines"):
            db.engines.clear()
            db.engines[None] = new_engine

        current_app.config["ACTIVE_DB"] = db_name
        db.create_all()


def _activate_remote_database(entry: dict, target_db: str | None = None) -> None:
    """Activate remote proxy mode pointing at a verified UpNext server."""
    proxy = current_app.extensions.get("remote_proxy")
    if proxy is not None:
        proxy.invalidate_data_cache(evict_images=True)

    with _DB_SWITCH_LOCK:
        try:
            db.session.remove()
            db.engine.dispose()
        except Exception:
            pass
        current_app.config["ACTIVE_SOURCE_TYPE"] = "remote"
        current_app.config["REMOTE_SERVER_URL"] = entry["url"]
        current_app.config["ACTIVE_REMOTE_ID"] = entry["id"]
        current_app.config["ACTIVE_REMOTE_DB"] = target_db or entry.get("remote_db")


@bp.route("/handshake", methods=["GET"])
def get_db_handshake():
    """Return local database existence, read/write health, schema signature, and revision."""
    return jsonify(inspect_local_db_health(current_app))


@bp.route("/status", methods=["GET"])
def get_db_status():
    """Return the active database/source, available libraries, and remote link status."""
    data_dir = get_data_dir()
    available = list_available_databases(data_dir=data_dir)
    current_app.config["AVAILABLE_DBS"] = available

    config = load_config(data_dir=data_dir)
    has_config = (
        "last_db" in config or "active_db" in config or "active_source" in config
    )
    remote_servers = list(config.get("remote_servers") or [])
    active_source_type = current_app.config.get("ACTIVE_SOURCE_TYPE", "local")
    active_remote_id = current_app.config.get("ACTIVE_REMOTE_ID")
    should_probe_all = request.args.get("probe") == "1"

    enriched_remotes = []
    remote_alert = None
    proxy_session = _get_proxy_session()

    for entry in remote_servers:
        if not isinstance(entry, dict):
            continue
        item = dict(entry)
        is_active_remote = (
            active_source_type == "remote" and item.get("id") == active_remote_id
        )
        if should_probe_all or is_active_remote:
            probe = probe_remote_server(
                str(item.get("url") or ""), current_app, session=proxy_session
            )
            item["status"] = probe
            if is_active_remote and not probe.get("ready"):
                remote_alert = probe.get("message") or "Remote server is unavailable"
        enriched_remotes.append(item)

    if active_source_type == "remote" and active_remote_id:
        active_source = {
            "type": "remote",
            "id": active_remote_id,
            "url": current_app.config.get("REMOTE_SERVER_URL"),
            "remote_db": current_app.config.get("ACTIVE_REMOTE_DB"),
        }
    else:
        active_source = {
            "type": "local",
            "db_name": current_app.config.get("ACTIVE_DB"),
        }

    return jsonify(
        {
            "active": current_app.config.get("ACTIVE_DB"),
            "available": available,
            "hasConfig": has_config,
            "activeSource": active_source,
            "remoteServers": enriched_remotes,
            "canManageRemote": is_local_client_request(),
            "remoteAlert": remote_alert,
        }
    )


@bp.route("/select", methods=["POST"])
def select_database():
    """Switch the active local SQLite database or remote UpNext server."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    data_dir = get_data_dir()

    if payload.get("source_type") == "remote":
        if not is_local_client_request():
            return (
                jsonify(
                    {
                        "status": "error",
                        "message": "Remote server switching is only allowed from localhost",
                    }
                ),
                403,
            )

        remote_id = str(payload.get("remote_id") or "").strip()
        config = load_config(data_dir=data_dir)
        remote_servers = config.get("remote_servers") or []
        entry = next(
            (
                item
                for item in remote_servers
                if isinstance(item, dict) and item.get("id") == remote_id
            ),
            None,
        )
        if not entry:
            return (
                jsonify({"status": "error", "message": "Remote server link not found"}),
                404,
            )

        proxy_session = _get_proxy_session()
        probe = probe_remote_server(entry["url"], current_app, session=proxy_session)
        if not probe.get("reachable"):
            return jsonify({"status": "error", "message": probe["message"]}), 502
        if not probe.get("schemaCompatible"):
            return jsonify({"status": "error", "message": probe["message"]}), 409
        if (
            not probe.get("exists")
            or not probe.get("readable")
            or not probe.get("writable")
        ):
            return jsonify({"status": "error", "message": probe["message"]}), 400

        requested_db = payload.get("remote_db")
        if requested_db:
            try:
                requested_db = sanitize_db_filename(str(requested_db))
            except ValueError as exc:
                return jsonify({"status": "error", "message": str(exc)}), 400
        else:
            requested_db = None

        target_db = requested_db or entry.get("remote_db")
        if (
            target_db
            and target_db != probe.get("activeDb")
            and target_db in (probe.get("availableDbs") or [])
        ):
            try:
                sess = (
                    proxy_session
                    or current_app.extensions["remote_proxy"].get_session()
                )
                sel_resp = sess.post(
                    f"{entry['url'].rstrip('/')}/api/database/select",
                    json={"db_name": target_db},
                    timeout=(3.0, 8.0),
                )
                if sel_resp.status_code != 200:
                    return (
                        jsonify(
                            {
                                "status": "error",
                                "message": "Failed to select target database on remote server",
                            }
                        ),
                        502,
                    )
                probe = probe_remote_server(
                    entry["url"], current_app, session=proxy_session
                )
                if not probe.get("ready"):
                    return (
                        jsonify({"status": "error", "message": probe["message"]}),
                        400,
                    )
            except Exception as exc:
                return (
                    jsonify(
                        {
                            "status": "error",
                            "message": f"Failed to switch remote database: {exc}",
                        }
                    ),
                    502,
                )

        active_remote_db = target_db or probe.get("activeDb") or DEFAULT_DB_NAME
        _activate_remote_database(entry, target_db=active_remote_db)
        if not save_config(
            {
                "active_source": {
                    "type": "remote",
                    "id": entry["id"],
                    "remote_db": active_remote_db,
                }
            },
            data_dir=data_dir,
        ):
            return (
                jsonify(
                    {
                        "status": "error",
                        "message": "Connected, but failed to persist configuration",
                    }
                ),
                500,
            )
        logger.info(
            "Switched to remote UpNext server: %s", entry.get("name") or entry["url"]
        )
        return jsonify(
            {
                "status": "success",
                "message": f"Connected to {entry.get('name') or entry['url']}",
            }
        )

    raw_name = payload.get("db_name")
    try:
        db_name = sanitize_db_filename(raw_name)
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    available = list_available_databases(data_dir=data_dir)
    if db_name not in available:
        return (
            jsonify({"status": "error", "message": "Invalid database selection"}),
            400,
        )

    try:
        _activate_local_database(db_name, data_dir)
        if not save_config(
            {
                "last_db": db_name,
                "active_source": {"type": "local", "db_name": db_name},
            },
            data_dir=data_dir,
        ):
            return (
                jsonify(
                    {
                        "status": "error",
                        "message": "Switched database, but failed to persist selection",
                    }
                ),
                500,
            )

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
    if not is_local_client_request():
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Database creation is only allowed from localhost",
                }
            ),
            403,
        )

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
    if not is_local_client_request():
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Database deletion is only allowed from localhost",
                }
            ),
            403,
        )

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
    if (
        current_app.config.get("ACTIVE_SOURCE_TYPE", "local") == "local"
        and active_db == db_name
    ):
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


@bp.route("/import", methods=["POST"])
def import_database():
    """Import and validate an uploaded SQLite ``.db`` file into the local data directory."""
    if not is_local_client_request():
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Database file import is only allowed from localhost",
                }
            ),
            403,
        )

    uploaded = request.files.get("file")
    if not uploaded or not uploaded.filename:
        return jsonify({"status": "error", "message": "No .db file uploaded"}), 400

    requested_name = (request.form.get("db_name") or "").strip() or uploaded.filename
    try:
        db_name = sanitize_db_filename(requested_name)
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    data_dir = get_data_dir()
    os.makedirs(data_dir, exist_ok=True)
    target_path = ensure_within_directory(os.path.join(data_dir, db_name), data_dir)

    allow_overwrite = request.form.get("overwrite") == "1"
    active_local = (
        current_app.config.get("ACTIVE_SOURCE_TYPE", "local") == "local"
        and current_app.config.get("ACTIVE_DB") == db_name
    )
    if active_local:
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Cannot overwrite the currently active database",
                }
            ),
            409,
        )
    if os.path.exists(target_path) and not allow_overwrite:
        return (
            jsonify(
                {
                    "status": "error",
                    "message": f"Database '{db_name}' already exists",
                }
            ),
            409,
        )

    tmp_fd, tmp_path = tempfile.mkstemp(prefix=".import_", suffix=".db", dir=data_dir)
    os.close(tmp_fd)
    try:
        uploaded.save(tmp_path)
        file_size = os.path.getsize(tmp_path)
        with open(tmp_path, "rb") as header_handle:
            magic = header_handle.read(16)
        if file_size < 100 or magic != b"SQLite format 3\x00":
            raise ValueError("Uploaded file is not a valid SQLite 3 database")

        conn = sqlite3.connect(f"file:{tmp_path}?mode=ro", uri=True)
        try:
            integrity = conn.execute("PRAGMA quick_check(1)").fetchone()
            if not integrity or str(integrity[0]).lower() != "ok":
                raise ValueError("SQLite integrity check failed")
            has_table = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='media_items'"
            ).fetchone()
            if not has_table:
                raise ValueError(
                    "Database does not contain an UpNext media_items table"
                )
        finally:
            conn.close()

        for suffix in ("-wal", "-shm"):
            sidecar = target_path + suffix
            if os.path.exists(sidecar):
                os.remove(sidecar)
        os.replace(tmp_path, target_path)
    except ValueError as exc:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        return jsonify({"status": "error", "message": str(exc)}), 400
    except Exception:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        logger.exception("Failed to import database %s", db_name)
        return jsonify({"status": "error", "message": "Database import failed"}), 500

    should_select = request.form.get("select", "1") != "0"
    if should_select:
        _activate_local_database(db_name, data_dir)
        if not save_config(
            {
                "last_db": db_name,
                "active_source": {"type": "local", "db_name": db_name},
            },
            data_dir=data_dir,
        ):
            return (
                jsonify(
                    {
                        "status": "error",
                        "message": "Switched database, but failed to persist selection",
                    }
                ),
                500,
            )

    current_app.config["AVAILABLE_DBS"] = list_available_databases(data_dir=data_dir)
    return jsonify(
        {
            "status": "success",
            "db_name": db_name,
            "active": current_app.config.get("ACTIVE_DB"),
            "message": f"Imported {db_name}",
        }
    )


@bp.route("/remote/test", methods=["POST"])
def test_remote_database():
    """Verify a remote UpNext server URL for reachability, R/W permissions, and schema."""
    if not is_local_client_request():
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Remote server checks are only allowed from localhost",
                }
            ),
            403,
        )

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    try:
        normalized_url = normalize_remote_url(
            payload.get("url", ""), local_host_header=request.host
        )
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    probe = probe_remote_server(
        normalized_url, current_app, session=_get_proxy_session()
    )
    probe["url"] = normalized_url
    return jsonify(probe)


@bp.route("/remote/add", methods=["POST"])
def add_remote_database():
    """Verify, save, and optionally connect to a remote UpNext server."""
    if not is_local_client_request():
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Remote server linking is only allowed from localhost",
                }
            ),
            403,
        )

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    try:
        normalized_url = normalize_remote_url(
            payload.get("url", ""), local_host_header=request.host
        )
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    remote_db = payload.get("remote_db")
    if remote_db:
        try:
            remote_db = sanitize_db_filename(str(remote_db))
        except ValueError as exc:
            return jsonify({"status": "error", "message": str(exc)}), 400
    else:
        remote_db = None

    proxy_session = _get_proxy_session()
    probe = probe_remote_server(normalized_url, current_app, session=proxy_session)
    if not probe.get("reachable"):
        return jsonify({"status": "error", "message": probe["message"]}), 502
    if not probe.get("schemaCompatible"):
        return jsonify({"status": "error", "message": probe["message"]}), 409
    if (
        not probe.get("exists")
        or not probe.get("readable")
        or not probe.get("writable")
    ):
        return jsonify({"status": "error", "message": probe["message"]}), 400

    target_db = remote_db or probe.get("activeDb") or DEFAULT_DB_NAME
    if (
        remote_db
        and remote_db != probe.get("activeDb")
        and remote_db in (probe.get("availableDbs") or [])
    ):
        try:
            sess = proxy_session or requests
            sel_resp = sess.post(
                f"{normalized_url.rstrip('/')}/api/database/select",
                json={"db_name": remote_db},
                timeout=(3.0, 8.0),
            )
            if sel_resp.status_code != 200:
                return (
                    jsonify(
                        {
                            "status": "error",
                            "message": "Failed to select target database on remote server",
                        }
                    ),
                    502,
                )
            probe = probe_remote_server(
                normalized_url, current_app, session=proxy_session
            )
            if not probe.get("ready"):
                return jsonify({"status": "error", "message": probe["message"]}), 400
        except Exception as exc:
            return (
                jsonify(
                    {
                        "status": "error",
                        "message": f"Failed to switch remote database: {exc}",
                    }
                ),
                502,
            )

    raw_name = str(payload.get("name") or "").strip()[:80]
    if not raw_name:
        raw_name = urlparse(normalized_url).hostname or normalized_url

    data_dir = get_data_dir()
    config = load_config(data_dir=data_dir)
    remote_servers = [
        item for item in (config.get("remote_servers") or []) if isinstance(item, dict)
    ]

    existing = next(
        (item for item in remote_servers if item.get("url") == normalized_url),
        None,
    )
    if existing is not None:
        existing["name"] = raw_name
        existing["remote_db"] = target_db
        entry = existing
    else:
        entry = {
            "id": str(uuid.uuid4())[:8],
            "name": raw_name,
            "url": normalized_url,
            "remote_db": target_db,
        }
        remote_servers.append(entry)

    save_payload: dict = {"remote_servers": remote_servers}
    connect_now = payload.get("connect", True)
    if connect_now:
        _activate_remote_database(entry, target_db=target_db)
        save_payload["active_source"] = {
            "type": "remote",
            "id": entry["id"],
            "remote_db": target_db,
        }

    if not save_config(save_payload, data_dir=data_dir):
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Failed to persist remote server configuration",
                }
            ),
            500,
        )
    return jsonify(
        {
            "status": "success",
            "message": (
                f"Connected to {entry['name']}"
                if connect_now
                else f"Saved {entry['name']}"
            ),
            "server": entry,
            "probe": probe,
        }
    )


@bp.route("/remote/remove", methods=["POST"])
def remove_remote_database():
    """Remove a saved remote UpNext server link from local configuration."""
    if not is_local_client_request():
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Remote server removal is only allowed from localhost",
                }
            ),
            403,
        )

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    remote_id = str(payload.get("id") or "").strip()
    if not remote_id:
        return (
            jsonify({"status": "error", "message": "Remote server ID is required"}),
            400,
        )

    data_dir = get_data_dir()
    config = load_config(data_dir=data_dir)
    remote_servers = [
        item for item in (config.get("remote_servers") or []) if isinstance(item, dict)
    ]
    filtered = [item for item in remote_servers if item.get("id") != remote_id]
    if len(filtered) == len(remote_servers):
        return (
            jsonify({"status": "error", "message": "Remote server link not found"}),
            404,
        )

    save_payload: dict = {"remote_servers": filtered}
    if (
        current_app.config.get("ACTIVE_SOURCE_TYPE") == "remote"
        and current_app.config.get("ACTIVE_REMOTE_ID") == remote_id
    ):
        available = list_available_databases(data_dir=data_dir)
        fallback_db = available[0] if available else DEFAULT_DB_NAME
        _activate_local_database(fallback_db, data_dir)
        save_payload["last_db"] = fallback_db
        save_payload["active_source"] = {"type": "local", "db_name": fallback_db}

    if not save_config(save_payload, data_dir=data_dir):
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Failed to persist remote server removal",
                }
            ),
            500,
        )
    return jsonify({"status": "success", "message": "Remote server unlinked"})
