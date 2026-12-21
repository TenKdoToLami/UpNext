"""Encapsulated SQLite database lifecycle, switching, and schema inspection service."""

import os
import tempfile
import threading
from typing import Any, Dict, List, Optional

from flask import Flask
from sqlalchemy import create_engine, text

from app.config import build_sqlite_uri, get_sqlite_db_path, list_available_databases
from app.database import Base, db
from app.services.migrations import (
    LATEST_SCHEMA_VERSION,
    apply_schema_extras,
    check_schema_version_compatible,
    ensure_schema_current,
)
from app.utils.backup_manager import remove_sqlite_sidecars, verify_sqlite_file
from app.utils.security import ensure_within_directory, sanitize_db_filename

_DB_SWITCH_LOCK = threading.Lock()


def has_db_config(config: Dict[str, Any]) -> bool:
    """Return True when the user has already chosen a local or remote database source."""
    return "last_db" in config or "active_source" in config


def resolve_active_source(config: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Resolve the active remote server entry from ``config.json``, if configured."""
    active_source = config.get("active_source")
    if not (isinstance(active_source, dict) and active_source.get("type") == "remote"):
        return None
    remote_id = active_source.get("id")
    remote_servers = config.get("remote_servers") or []
    matched = next(
        (
            item
            for item in remote_servers
            if isinstance(item, dict) and item.get("id") == remote_id
        ),
        None,
    )
    if not (matched and matched.get("url")):
        return None
    return {
        "id": matched["id"],
        "url": matched["url"],
        "remote_db": active_source.get("remote_db") or matched.get("remote_db"),
        "api_token": matched.get("api_token") or None,
    }


def get_switch_lock() -> threading.Lock:
    """Return the shared lock coordinating engine switches, restores, and VACUUM."""
    return _DB_SWITCH_LOCK


def dispose_active_engine(app: Flask, close_proxy: bool = True) -> None:
    """Dispose the active SQLAlchemy engine and optionally close the remote proxy."""
    if close_proxy:
        proxy = app.extensions.get("remote_proxy")
        if proxy is not None:
            proxy.close()
    try:
        db.session.remove()
        db.engine.dispose()
    except Exception:
        pass


def activate_local_database(app: Flask, db_name: str, data_dir: str) -> None:
    """Switch the Flask SQLAlchemy engine to the specified local ``.db`` file safely."""
    new_path = get_sqlite_db_path(db_name, data_dir=data_dir)
    if os.path.isfile(new_path) and os.path.getsize(new_path) > 0:
        check_schema_version_compatible(new_path)
    new_uri = build_sqlite_uri(new_path)

    with _DB_SWITCH_LOCK:
        # Prepare & migrate the new engine BEFORE mutating app state or disposing the old engine
        new_engine = create_engine(new_uri)
        try:
            ensure_schema_current(new_engine, db_path=new_path, data_dir=data_dir)
        except Exception:
            new_engine.dispose()
            raise

        old_engine = db.engines.get(None) if hasattr(db, "engines") else None
        proxy = app.extensions.get("remote_proxy")
        if proxy is not None:
            proxy.close()

        try:
            db.session.remove()
        except Exception:
            pass

        if hasattr(db, "engines"):
            # Atomic key replacement avoids KeyError: None window under concurrent requests
            db.engines[None] = new_engine

        app.config["ACTIVE_SOURCE_TYPE"] = "local"
        app.config["REMOTE_SERVER_URL"] = None
        app.config["REMOTE_SERVER_TOKEN"] = None
        app.config["ACTIVE_REMOTE_ID"] = None
        app.config["ACTIVE_REMOTE_DB"] = None
        app.config["SQLITE_DB_PATH"] = new_path
        app.config["SQLALCHEMY_DATABASE_URI"] = new_uri
        app.config["ACTIVE_DB"] = db_name

        if old_engine is not None and old_engine is not new_engine:
            try:
                old_engine.dispose()
            except Exception:
                pass


def activate_remote_database(
    app: Flask, entry: Dict[str, Any], target_db: Optional[str] = None
) -> None:
    """Activate remote proxy mode pointing at a verified UpNext server."""
    with _DB_SWITCH_LOCK:
        proxy = app.extensions.get("remote_proxy")
        if proxy is not None:
            proxy.invalidate_data_cache(evict_images=True)
        dispose_active_engine(app, close_proxy=False)
        app.config["ACTIVE_SOURCE_TYPE"] = "remote"
        app.config["REMOTE_SERVER_URL"] = entry["url"]
        app.config["REMOTE_SERVER_TOKEN"] = entry.get("api_token") or None
        app.config["ACTIVE_REMOTE_ID"] = entry["id"]
        app.config["ACTIVE_REMOTE_DB"] = target_db or entry.get("remote_db")


def get_db_schema_sql() -> List[str]:
    """Return SQL ``CREATE TABLE`` statements for the active database."""
    with db.engine.connect() as conn:
        result = conn.execute(
            text(
                "SELECT sql FROM sqlite_master "
                "WHERE type='table' AND name NOT LIKE 'sqlite_%' AND sql IS NOT NULL"
            )
        )
        return [row[0] for row in result]


def create_database_file(db_name: str, data_dir: str) -> str:
    """Create a new SQLite database initialized with the UpNext ORM schema."""
    safe_name = sanitize_db_filename(db_name)
    os.makedirs(data_dir, exist_ok=True)
    new_path = get_sqlite_db_path(safe_name, data_dir=data_dir)
    if os.path.exists(new_path):
        raise FileExistsError("Database already exists")

    temp_engine = create_engine(f"sqlite:///{new_path}")
    try:
        Base.metadata.create_all(temp_engine)
        raw_conn = temp_engine.raw_connection()
        try:
            cursor = raw_conn.cursor()
            try:
                apply_schema_extras(cursor)
                cursor.execute(f"PRAGMA user_version = {int(LATEST_SCHEMA_VERSION)}")
                raw_conn.commit()
            finally:
                cursor.close()
        finally:
            raw_conn.close()
    except Exception:
        temp_engine.dispose()
        if os.path.exists(new_path):
            try:
                os.remove(new_path)
            except OSError:
                pass
        raise
    else:
        temp_engine.dispose()
    return safe_name


def delete_database_file(db_name: str, data_dir: str) -> str:
    """Delete an inactive database file and its WAL/SHM sidecars."""
    safe_name = sanitize_db_filename(db_name)
    available = list_available_databases(data_dir=data_dir)
    if safe_name not in available:
        raise FileNotFoundError("Database does not exist")
    if len(available) <= 1:
        raise ValueError("Cannot delete the only database")

    db_path = ensure_within_directory(os.path.join(data_dir, safe_name), data_dir)
    os.remove(db_path)
    remove_sqlite_sidecars(db_path)
    return safe_name


def import_database_file(
    uploaded_file: Any,
    db_name: str,
    data_dir: str,
    allow_overwrite: bool = False,
) -> str:
    """Stream, integrity-check, and atomically import a SQLite ``.db`` upload."""
    safe_name = sanitize_db_filename(db_name)
    os.makedirs(data_dir, exist_ok=True)
    target_path = ensure_within_directory(os.path.join(data_dir, safe_name), data_dir)

    if os.path.exists(target_path) and not allow_overwrite:
        raise FileExistsError(f"Database '{safe_name}' already exists")

    tmp_fd, tmp_path = tempfile.mkstemp(prefix=".import_", suffix=".db", dir=data_dir)
    os.close(tmp_fd)
    try:
        uploaded_file.save(tmp_path)
        file_size = os.path.getsize(tmp_path)
        with open(tmp_path, "rb") as header_handle:
            magic = header_handle.read(16)
        if file_size < 100 or magic != b"SQLite format 3\x00":
            raise ValueError("Uploaded file is not a valid SQLite 3 database")

        verify_sqlite_file(tmp_path, required_table="media_items")
        check_schema_version_compatible(tmp_path)
        remove_sqlite_sidecars(target_path)
        os.replace(tmp_path, target_path)
        return safe_name
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        raise
