"""Database management API routes (status, switch, create, delete, import, remote)."""

import logging
import os
import uuid
from urllib.parse import urlparse

from flask import Blueprint, current_app, jsonify, request

from app.config import (
    DEFAULT_DB_NAME,
    get_active_db_path,
    get_data_dir,
    list_available_databases,
)
from app.services.db_lifecycle import (
    activate_local_database,
    activate_remote_database,
    create_database_file,
    delete_database_file,
    get_db_schema_sql,
    has_db_config,
    import_database_file,
)
from app.services.migrations import SchemaVersionError
from app.services.remote_db import (
    inspect_local_db_health,
    normalize_remote_url,
    probe_remote_server,
    validate_and_select_remote_db,
)
from app.utils.backup_manager import run_auto_backup
from app.utils.config_manager import load_config, save_config
from app.utils.security import (
    is_local_client_request,
    require_local_client,
    sanitize_db_filename,
)

bp = Blueprint("databases", __name__, url_prefix="/api/database")
logger = logging.getLogger(__name__)


def _get_proxy_session():
    proxy = current_app.extensions.get("remote_proxy")
    return proxy.get_session() if proxy is not None else None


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
        item = {k: v for k, v in entry.items() if k != "api_token"}
        item["hasApiToken"] = bool(entry.get("api_token"))
        is_active_remote = (
            active_source_type == "remote" and item.get("id") == active_remote_id
        )
        if should_probe_all or is_active_remote:
            probe = probe_remote_server(
                str(item.get("url") or ""),
                current_app,
                session=proxy_session,
                api_token=entry.get("api_token"),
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
            "hasConfig": has_db_config(config),
            "activeSource": active_source,
            "remoteServers": enriched_remotes,
            "canManageRemote": is_local_client_request(),
            "remoteAlert": remote_alert,
        }
    )


def _select_remote_database(payload: dict, data_dir: str):
    """Handle switching the active source to a saved remote UpNext server."""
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
    entry = next(
        (
            item
            for item in (config.get("remote_servers") or [])
            if isinstance(item, dict) and item.get("id") == remote_id
        ),
        None,
    )
    if not entry:
        return (
            jsonify({"status": "error", "message": "Remote server link not found"}),
            404,
        )

    requested_db = payload.get("remote_db") or entry.get("remote_db")
    ok_result, err = validate_and_select_remote_db(
        entry["url"],
        requested_db,
        current_app,
        proxy_session=_get_proxy_session(),
        probe_fn=probe_remote_server,
        api_token=entry.get("api_token"),
    )
    if err is not None or ok_result is None:
        message, status = err or ("Remote server validation failed", 502)
        return jsonify({"status": "error", "message": message}), status

    _probe, active_remote_db = ok_result
    activate_remote_database(current_app, entry, target_db=active_remote_db)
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


@bp.route("/select", methods=["POST"])
def select_database():
    """Switch the active local SQLite database or remote UpNext server."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    data_dir = get_data_dir()
    if payload.get("source_type") == "remote":
        return _select_remote_database(payload, data_dir)

    raw_name = payload.get("db_name")
    try:
        db_name = sanitize_db_filename(raw_name)
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    if db_name not in list_available_databases(data_dir=data_dir):
        return (
            jsonify({"status": "error", "message": "Invalid database selection"}),
            400,
        )

    try:
        activate_local_database(current_app, db_name, data_dir)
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
    except SchemaVersionError as exc:
        logger.warning("Refused incompatible database %s: %s", db_name, exc)
        return jsonify({"status": "error", "message": str(exc)}), 409
    except Exception:
        logger.exception("Failed to switch database")
        return jsonify({"status": "error", "message": "Failed to switch database"}), 500


@bp.route("/schema", methods=["GET"])
def get_db_schema():
    """Return SQL CREATE statements for the active database."""
    try:
        return jsonify({"status": "success", "schema": get_db_schema_sql()})
    except Exception:
        logger.exception("Failed to fetch DB schema")
        return jsonify({"status": "error", "message": "Failed to fetch schema"}), 500


@bp.route("/create", methods=["POST"])
@require_local_client("Database creation is only allowed from localhost")
def create_database():
    """Create a new database file with initialized UpNext schema tables."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    raw_name = payload.get("db_name")
    if not raw_name:
        return jsonify({"status": "error", "message": "Database name is required"}), 400

    try:
        db_name = create_database_file(raw_name, get_data_dir())
        logger.info("Created new database: %s", db_name)
        return jsonify(
            {"status": "success", "message": f"Created {db_name}", "db_name": db_name}
        )
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400
    except FileExistsError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 409
    except Exception:
        logger.exception("Failed to create database")
        return jsonify({"status": "error", "message": "Failed to create database"}), 500


@bp.route("/delete", methods=["POST"])
@require_local_client("Database deletion is only allowed from localhost")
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

    try:
        deleted = delete_database_file(db_name, get_data_dir())
        logger.info("Deleted database: %s", deleted)
        return jsonify({"status": "success", "message": f"Deleted {deleted}"})
    except FileNotFoundError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 404
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400
    except Exception:
        logger.exception("Failed to delete database")
        return jsonify({"status": "error", "message": "Failed to delete database"}), 500


@bp.route("/import", methods=["POST"])
@require_local_client("Database file import is only allowed from localhost")
def import_database():
    """Import and validate an uploaded SQLite ``.db`` file into the local data directory."""
    uploaded = request.files.get("file")
    if not uploaded or not uploaded.filename:
        return jsonify({"status": "error", "message": "No .db file uploaded"}), 400

    requested_name = (request.form.get("db_name") or "").strip() or uploaded.filename
    try:
        db_name = sanitize_db_filename(requested_name)
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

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

    data_dir = get_data_dir()
    try:
        imported_name = import_database_file(
            uploaded,
            db_name,
            data_dir,
            allow_overwrite=request.form.get("overwrite") == "1",
        )
    except SchemaVersionError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 409
    except FileExistsError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 409
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400
    except Exception:
        logger.exception("Failed to import database %s", db_name)
        return jsonify({"status": "error", "message": "Database import failed"}), 500

    if request.form.get("select", "1") != "0":
        try:
            activate_local_database(current_app, imported_name, data_dir)
        except SchemaVersionError as exc:
            return jsonify({"status": "error", "message": str(exc)}), 409
        save_config(
            {
                "last_db": imported_name,
                "active_source": {"type": "local", "db_name": imported_name},
            },
            data_dir=data_dir,
        )

    current_app.config["AVAILABLE_DBS"] = list_available_databases(data_dir=data_dir)
    return jsonify(
        {
            "status": "success",
            "db_name": imported_name,
            "active": current_app.config.get("ACTIVE_DB"),
            "message": f"Imported {imported_name}",
        }
    )


@bp.route("/remote/test", methods=["POST"])
@require_local_client("Remote server checks are only allowed from localhost")
def test_remote_database():
    """Verify a remote UpNext server URL for reachability, R/W permissions, and schema."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    try:
        normalized_url = normalize_remote_url(
            payload.get("url", ""), local_host_header=request.host
        )
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    api_token = str(payload.get("api_token") or "").strip() or None
    probe = probe_remote_server(
        normalized_url, current_app, session=_get_proxy_session(), api_token=api_token
    )
    probe["url"] = normalized_url
    return jsonify(probe)


@bp.route("/remote/add", methods=["POST"])
@require_local_client("Remote server linking is only allowed from localhost")
def add_remote_database():
    """Verify, save, and optionally connect to a remote UpNext server."""
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

    try:
        normalized_url = normalize_remote_url(
            payload.get("url", ""), local_host_header=request.host
        )
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400

    api_token = str(payload.get("api_token") or "").strip() or None
    ok_result, err = validate_and_select_remote_db(
        normalized_url,
        payload.get("remote_db"),
        current_app,
        proxy_session=_get_proxy_session(),
        probe_fn=probe_remote_server,
        api_token=api_token,
    )
    if err is not None or ok_result is None:
        message, status = err or ("Remote server validation failed", 502)
        return jsonify({"status": "error", "message": message}), status

    probe, target_db = ok_result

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
        if api_token is not None:
            existing["api_token"] = api_token
        entry = existing
    else:
        entry = {
            "id": str(uuid.uuid4())[:8],
            "name": raw_name,
            "url": normalized_url,
            "remote_db": target_db,
        }
        if api_token is not None:
            entry["api_token"] = api_token
        remote_servers.append(entry)

    save_payload: dict = {"remote_servers": remote_servers}
    connect_now = payload.get("connect", True)
    if connect_now:
        activate_remote_database(current_app, entry, target_db=target_db)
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
    safe_server = {k: v for k, v in entry.items() if k != "api_token"}
    safe_server["hasApiToken"] = bool(entry.get("api_token"))
    return jsonify(
        {
            "status": "success",
            "message": (
                f"Connected to {entry['name']}"
                if connect_now
                else f"Saved {entry['name']}"
            ),
            "server": safe_server,
            "probe": probe,
        }
    )


@bp.route("/remote/remove", methods=["POST"])
@require_local_client("Remote server removal is only allowed from localhost")
def remove_remote_database():
    """Remove a saved remote UpNext server link from local configuration."""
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
        activate_local_database(current_app, fallback_db, data_dir)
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
