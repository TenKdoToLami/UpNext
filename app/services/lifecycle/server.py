"""Flask backend thread management for UpNext."""

import logging
import socket
import threading
import time
from typing import Callable

from werkzeug.serving import make_server

from app.config import DEFAULT_HOST, WILDCARD_HOSTS

logger = logging.getLogger("app_lifecycle.server")


def wait_for_server(host: str, port: int, timeout: float = 5.0) -> bool:
    """Poll the local server socket until it accepts connections or timeout expires."""
    probe_host = DEFAULT_HOST if host in WILDCARD_HOSTS else host
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with socket.create_connection((probe_host, port), timeout=0.2):
                return True
        except OSError:
            time.sleep(0.05)
    return False


def start_flask_server_thread(
    create_app_func: Callable, host: str, port: int
) -> tuple[threading.Thread, list]:
    """Start the Flask WSGI server in a daemon thread and return ``(thread, server_ref)``."""
    server_ref: list = [None]
    startup_error: list = [None]

    def server_thread() -> None:
        try:
            app = create_app_func()
            logger.info("Server starting at http://%s:%s", host, port)
            httpd = make_server(host, port, app, threaded=True)
            server_ref[0] = httpd
            httpd.serve_forever()
        except Exception as exc:
            startup_error[0] = exc
            logger.exception("Flask server failed: %s", exc)

    thread = threading.Thread(target=server_thread, daemon=True)
    thread.start()
    return thread, server_ref
