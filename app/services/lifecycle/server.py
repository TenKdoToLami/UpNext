"""Flask backend thread management for UpNext using Waitress WSGI server."""

import logging
import socket
import threading
import time
from typing import Callable, Optional

from waitress.server import create_server

from app.config import DEFAULT_HOST, WILDCARD_HOSTS

logger = logging.getLogger("app_lifecycle.server")


class _WaitressServerAdapter:
    """Thin adapter exposing ``shutdown()`` / ``server_close()`` / ``app`` over a Waitress server."""

    def __init__(self, server, app) -> None:
        self._server = server
        self.app = app

    def run(self) -> None:
        self._server.run()

    def shutdown(self) -> None:
        try:
            self._server.close()
        except Exception:
            pass

    def server_close(self) -> None:
        try:
            self._server.close()
        except Exception:
            pass


def wait_for_server(
    host: str,
    port: int,
    timeout: float = 60.0,
    failed_event: Optional[threading.Event] = None,
) -> bool:
    """Poll the local server socket until it accepts connections, fails, or times out."""
    probe_host = DEFAULT_HOST if host in WILDCARD_HOSTS else host
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if failed_event is not None and failed_event.is_set():
            return False
        try:
            with socket.create_connection((probe_host, port), timeout=0.2):
                return True
        except OSError:
            time.sleep(0.05)
    return False


def start_flask_server_thread(
    create_app_func: Callable, host: str, port: int
) -> tuple[threading.Thread, list]:
    """Start the Flask app under Waitress in a daemon thread and return ``(thread, server_ref)``."""
    server_ref: list = [None]
    failed_event = threading.Event()

    def server_thread() -> None:
        try:
            app = create_app_func()
            logger.info("Waitress server starting at http://%s:%s", host, port)
            raw_server = create_server(
                app,
                host=host,
                port=port,
                threads=8,
                channel_timeout=60,
                # The app reads X-Forwarded-For itself to tell proxied visitors from
                # local ones. Stripping it would grant them localhost-only admin access.
                clear_untrusted_proxy_headers=False,
            )
            adapter = _WaitressServerAdapter(raw_server, app)
            server_ref[0] = adapter
            adapter.run()
        except Exception as exc:
            failed_event.set()
            logger.exception("Waitress server failed: %s", exc)

    thread = threading.Thread(target=server_thread, daemon=True)
    thread.failed_event = failed_event  # type: ignore[attr-defined]
    thread.start()
    return thread, server_ref
