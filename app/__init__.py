"""Flask application factory for UpNext."""

import gzip
import logging
import os
import threading
from typing import Any, Mapping, Optional

from flask import Flask, request

from app.build_config import ENABLE_TRAY
from app.config import (
    APP_VERSION,
    DATA_DIR,
    STATIC_DIR,
    TEMPLATE_DIR,
    build_sqlite_uri,
    extract_sqlite_path_from_uri,
    get_sqlite_db_path,
    list_available_databases,
)
from app.utils.config_manager import load_config
from app.utils.logging_setup import setup_logging
from app.utils.security import register_security_hooks


def _compute_asset_version(static_dir: str) -> str:
    """Compute a cache-busting token from the newest frontend JS/CSS mtime."""
    latest_mtime_ns = 0
    for subdir in ("js", "css"):
        target = os.path.join(static_dir, subdir)
        if not os.path.isdir(target):
            continue
        for root, _, files in os.walk(target):
            for filename in files:
                try:
                    mtime_ns = os.stat(os.path.join(root, filename)).st_mtime_ns
                    if mtime_ns > latest_mtime_ns:
                        latest_mtime_ns = mtime_ns
                except OSError:
                    continue
    return str(latest_mtime_ns or 1)


def create_app(test_config: Optional[Mapping[str, Any]] = None) -> Flask:
    """
    Create and configure the Flask application instance.

    Accepts optional ``test_config`` overrides so automated tests run against
    isolated temporary storage without touching live user data.
    """
    app = Flask(__name__, template_folder=TEMPLATE_DIR, static_folder=STATIC_DIR)
    app.config.from_object("app.config")
    app.config["APP_VERSION"] = APP_VERSION
    app.config["MAX_CONTENT_LENGTH"] = 32 * 1024 * 1024
    app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 86400
    app.config["TRUST_PROXY_HEADERS"] = os.environ.get("UPNEXT_TRUST_PROXY") == "1"
    app.config["ASSET_VERSION"] = _compute_asset_version(STATIC_DIR)

    from app.config import get_data_dir as _resolve_data_dir

    if test_config:
        app.config.update(test_config)
        if "DATA_DIR" in test_config and "SQLALCHEMY_DATABASE_URI" not in test_config:
            db_path = get_sqlite_db_path(data_dir=str(test_config["DATA_DIR"]))
            app.config["SQLITE_DB_PATH"] = db_path
            app.config["SQLALCHEMY_DATABASE_URI"] = build_sqlite_uri(db_path)
    elif os.environ.get("UPNEXT_DATA_DIR", "").strip():
        env_data_dir = _resolve_data_dir()
        app.config["DATA_DIR"] = env_data_dir
        db_path = get_sqlite_db_path(data_dir=env_data_dir)
        app.config["SQLITE_DB_PATH"] = db_path
        app.config["SQLALCHEMY_DATABASE_URI"] = build_sqlite_uri(db_path)

    data_dir = str(app.config.get("DATA_DIR") or DATA_DIR)
    os.makedirs(data_dir, exist_ok=True)

    if not app.config.get("TESTING"):
        setup_logging()
    logger = logging.getLogger(__name__)

    @app.context_processor
    def inject_globals():
        if app.debug:
            asset_v = _compute_asset_version(STATIC_DIR)
            app.config["ASSET_VERSION"] = asset_v
        else:
            asset_v = str(app.config.get("ASSET_VERSION") or "1")
        return dict(
            APP_VERSION=app.config.get("APP_VERSION", APP_VERSION),
            ASSET_VERSION=asset_v,
            ENABLE_TRAY=ENABLE_TRAY,
            IS_HEADLESS=os.environ.get("UPNEXT_HEADLESS") == "1",
            IS_ANDROID=os.environ.get("UPNEXT_ANDROID") == "1",
            IS_PUBLIC_DEMO=os.environ.get("UPNEXT_PUBLIC_DEMO") == "1",
            DEMO_BANNER=os.environ.get("UPNEXT_DEMO_BANNER", "").strip(),
        )

    register_security_hooks(app)

    from app.services.remote_db import RemoteProxyManager

    remote_proxy = RemoteProxyManager(app)
    app.extensions["remote_proxy"] = remote_proxy

    @app.before_request
    def proxy_remote_requests():
        return remote_proxy.handle_request()

    @app.after_request
    def compress_api_json(response):
        if request.path.startswith(
            ("/static/js/", "/static/css/", "/static/vendor/")
        ) and not request.args.get("v"):
            response.headers["Cache-Control"] = "no-cache"
        if (
            request.path.startswith("/api/")
            and response.status_code == 200
            and not response.direct_passthrough
            and "Content-Encoding" not in response.headers
            and "gzip" in (request.headers.get("Accept-Encoding") or "").lower()
            and "application/json" in (response.mimetype or "")
        ):
            raw_data = response.get_data()
            if len(raw_data) > 1024:
                compressed = gzip.compress(raw_data, compresslevel=4)
                response.set_data(compressed)
                response.headers["Content-Encoding"] = "gzip"
                response.headers["Content-Length"] = str(len(compressed))
                existing_vary = response.headers.get("Vary", "")
                if "accept-encoding" not in existing_vary.lower():
                    response.headers.add("Vary", "Accept-Encoding")
                etag = response.headers.get("ETag")
                if etag and not etag.startswith("W/"):
                    response.headers["ETag"] = f"W/{etag}"
        return response

    from app import models  # noqa: F401
    from app.database import db
    from app.routes import (
        backups,
        databases,
        export,
        external,
        items,
        releases,
        system,
        tags,
        views,
    )

    app.register_blueprint(views.bp)
    app.register_blueprint(items.bp)
    app.register_blueprint(export.bp)
    app.register_blueprint(releases.bp)
    app.register_blueprint(databases.bp)
    app.register_blueprint(backups.bp)
    app.register_blueprint(system.bp)
    app.register_blueprint(tags.bp)
    app.register_blueprint(external.bp)

    db.init_app(app)

    dbs = list_available_databases(data_dir=data_dir)
    app.config["AVAILABLE_DBS"] = dbs
    db_uri = str(app.config.get("SQLALCHEMY_DATABASE_URI", ""))
    app.config["ACTIVE_DB"] = (
        os.path.basename(extract_sqlite_path_from_uri(db_uri))
        if db_uri.startswith("sqlite:///") and not db_uri.endswith(":memory:")
        else ":memory:"
    )

    from app.services.db_lifecycle import resolve_active_source

    config_data = load_config(data_dir=data_dir)
    app.config["ACTIVE_SOURCE_TYPE"] = "local"
    app.config["REMOTE_SERVER_URL"] = None
    app.config["REMOTE_SERVER_TOKEN"] = None
    app.config["ACTIVE_REMOTE_ID"] = None
    app.config["ACTIVE_REMOTE_DB"] = None

    resolved_remote = resolve_active_source(config_data)
    if resolved_remote:
        app.config["ACTIVE_SOURCE_TYPE"] = "remote"
        app.config["REMOTE_SERVER_URL"] = resolved_remote["url"]
        app.config["REMOTE_SERVER_TOKEN"] = resolved_remote.get("api_token")
        app.config["ACTIVE_REMOTE_ID"] = resolved_remote["id"]
        app.config["ACTIVE_REMOTE_DB"] = resolved_remote["remote_db"]

    if os.environ.get("UPNEXT_PUBLIC_DEMO") != "1":
        from app.services.migrations import ensure_schema_current

        with app.app_context():
            active_uri = str(app.config.get("SQLALCHEMY_DATABASE_URI", ""))
            active_path = (
                extract_sqlite_path_from_uri(active_uri)
                if active_uri.startswith("sqlite:///")
                and not active_uri.endswith(":memory:")
                else ":memory:"
            )
            ensure_schema_current(db.engine, db_path=active_path, data_dir=data_dir)

    if not app.config.get("TESTING") and os.environ.get("UPNEXT_PUBLIC_DEMO") != "1":
        _start_auto_backup_scheduler(app)

    logger.info("Application initialized successfully.")
    return app


def _start_auto_backup_scheduler(app: Flask, interval_seconds: int = 21600) -> None:
    """Start a stoppable daemon thread that periodically runs ``run_auto_backup``."""
    from app.services.db_lifecycle import get_switch_lock
    from app.utils.backup_manager import DEFAULT_BACKUP_SETTINGS, run_auto_backup

    stop_event = threading.Event()
    app.extensions["auto_backup_stop_event"] = stop_event

    def _worker() -> None:
        if stop_event.wait(60):
            return
        while not stop_event.is_set():
            try:
                with app.app_context():
                    if app.config.get("ACTIVE_SOURCE_TYPE") != "remote":
                        active_db = str(app.config.get("ACTIVE_DB") or "")
                        if active_db and active_db != ":memory:":
                            data_dir = str(app.config.get("DATA_DIR") or DATA_DIR)
                            cfg = load_config(data_dir=data_dir)
                            b_settings = cfg.get("appSettings", {}).get(
                                "backupSettings", DEFAULT_BACKUP_SETTINGS
                            )
                            with get_switch_lock():
                                run_auto_backup(
                                    active_db, settings=b_settings, data_dir=data_dir
                                )
            except Exception:
                app.logger.exception("Background auto-backup check failed")
            if stop_event.wait(interval_seconds):
                break

    threading.Thread(target=_worker, name="upnext-auto-backup", daemon=True).start()
