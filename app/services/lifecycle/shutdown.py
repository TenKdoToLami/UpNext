"""Shared graceful shutdown cleanup for UpNext backend and desktop resources."""

import os
from typing import Any, Optional

from flask import Flask

from .ipc import remove_lock_file


def shutdown_runtime_resources(
    app: Optional[Flask] = None,
    server: Any = None,
    tray: Any = None,
    window: Any = None,
    exit_process: bool = False,
) -> None:
    """Release scheduler, proxy, external API, DB engine, lock file, tray, and server cleanly."""
    if app is None and server is not None:
        app = getattr(server, "app", None)
    if app is not None:
        stop_evt = app.extensions.get("auto_backup_stop_event")
        if stop_evt is not None:
            try:
                stop_evt.set()
            except Exception:
                pass

        remote_proxy = app.extensions.get("remote_proxy")
        if remote_proxy is not None:
            try:
                remote_proxy.close()
            except Exception:
                pass

        external_api = app.extensions.get("external_api")
        if external_api is not None:
            try:
                external_api.close()
            except Exception:
                pass

        try:
            from sqlalchemy import text

            from app.database import db

            with app.app_context():
                try:
                    with db.engine.connect() as conn:
                        conn.execute(text("PRAGMA wal_checkpoint(TRUNCATE)"))
                except Exception:
                    pass
                db.session.remove()
                db.engine.dispose()
        except Exception:
            pass
    else:
        try:
            from app.database import db

            db.session.remove()
            db.engine.dispose()
        except Exception:
            pass

    remove_lock_file()

    if tray is not None:
        for method_name in ("stop", "hide"):
            fn = getattr(tray, method_name, None)
            if callable(fn):
                try:
                    fn()
                except Exception:
                    pass
                break

    if window is not None:
        try:
            window.destroy()
        except Exception:
            pass

    if server is not None:
        try:
            server.shutdown()
        except Exception:
            pass

    if exit_process:
        os._exit(0)
