"""Flask application factory for UpNext."""

import gzip
import logging
import os
from typing import Any, Mapping, Optional

from flask import Flask, request

from app.build_config import ENABLE_TRAY
from app.config import (
    DATA_DIR,
    STATIC_DIR,
    TEMPLATE_DIR,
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
    app.config["APP_VERSION"] = "1.3.0"
    app.config["MAX_CONTENT_LENGTH"] = 32 * 1024 * 1024
    app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 86400
    app.config["ASSET_VERSION"] = _compute_asset_version(STATIC_DIR)

    if test_config:
        app.config.update(test_config)
        if "DATA_DIR" in test_config and "SQLALCHEMY_DATABASE_URI" not in test_config:
            db_path = get_sqlite_db_path(data_dir=str(test_config["DATA_DIR"]))
            app.config["SQLITE_DB_PATH"] = db_path
            app.config["SQLALCHEMY_DATABASE_URI"] = f"sqlite:///{db_path}"

    data_dir = str(app.config.get("DATA_DIR") or DATA_DIR)
    os.makedirs(data_dir, exist_ok=True)

    if not app.config.get("TESTING"):
        setup_logging()
    logger = logging.getLogger(__name__)

    @app.context_processor
    def inject_globals():
        asset_v = _compute_asset_version(STATIC_DIR)
        app.config["ASSET_VERSION"] = asset_v
        return dict(
            APP_VERSION=app.config.get("APP_VERSION", "1.3.0"),
            ASSET_VERSION=asset_v,
            ENABLE_TRAY=ENABLE_TRAY,
            IS_HEADLESS=os.environ.get("UPNEXT_HEADLESS") == "1",
        )

    register_security_hooks(app)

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
        os.path.basename(db_uri.removeprefix("sqlite:///"))
        if db_uri.startswith("sqlite:///") and not db_uri.endswith(":memory:")
        else ":memory:"
    )

    config_data = load_config(data_dir=data_dir)
    has_choice = "last_db" in config_data or "active_db" in config_data
    app.config["NEEDS_DB_SELECTION"] = len(dbs) > 1 and not has_choice

    with app.app_context():
        db.create_all()

    logger.info("Application initialized successfully.")
    return app
