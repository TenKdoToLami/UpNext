"""Embedded Flask server bootstrapper for the standalone UpNext Android APK."""

import os
import threading
from typing import Optional

_LOCK = threading.Lock()
_ACTIVE_URL: Optional[str] = None
_SERVER_REF: Optional[list] = None


def start_server(data_dir: str) -> str:
    """
    Start the local UpNext Flask backend inside Android app storage if not already running.

    Configures ``UPNEXT_DATA_DIR`` so SQLite databases, backups, and settings persist
    inside Android's private ``filesDir/data`` across APK updates, and returns the
    loopback URL (``http://127.0.0.1:<port>/``) for the Android WebView.
    """
    global _ACTIVE_URL, _SERVER_REF

    with _LOCK:
        if _ACTIVE_URL:
            return _ACTIVE_URL

        os.makedirs(data_dir, exist_ok=True)
        os.environ["UPNEXT_DATA_DIR"] = data_dir
        os.environ["UPNEXT_ANDROID"] = "1"
        os.environ["UPNEXT_HEADLESS"] = "1"
        os.environ["UPNEXT_DISABLE_TRAY"] = "1"
        os.environ["UPNEXT_HOST"] = "127.0.0.1"

        from app import create_app
        from app.config import find_available_port
        from app.services.lifecycle.server import (
            start_flask_server_thread,
            wait_for_server,
        )

        host = "127.0.0.1"
        port = find_available_port(host)
        _, server_ref = start_flask_server_thread(create_app, host, port)

        if not wait_for_server(host, port, timeout=15.0):
            raise RuntimeError("Local UpNext backend failed to start within 15 seconds")

        _SERVER_REF = server_ref
        _ACTIVE_URL = f"http://{host}:{port}/"
        return _ACTIVE_URL
