"""Application Lifecycle orchestrator for UpNext (headless and native GUI)."""

import atexit
import logging
import os
import signal
import socket
import sys
import threading
import time
from typing import Callable, List

from app.build_config import ENABLE_TRAY
from app.config import DEFAULT_HOST, STATIC_DIR, WILDCARD_HOSTS
from app.utils.config_manager import (
    WIN_DEFAULT_H,
    WIN_DEFAULT_W,
    WIN_MIN_H,
    WIN_MIN_W,
    ensure_window_on_screen,
    load_config,
)

from .gui import JsApi, setup_window_closing_handler
from .ipc import (
    check_existing_instance,
    create_lock_file,
    remove_lock_file,
    start_single_instance_listener,
)
from .server import start_flask_server_thread, wait_for_server
from .shutdown import shutdown_runtime_resources
from .tray import create_tray_menu

logger = logging.getLogger("app_lifecycle")


def _parse_dimension(value, default: int, minimum: int) -> int:
    try:
        parsed = int(value)
        return max(parsed, minimum)
    except (TypeError, ValueError):
        return default


def _discover_network_urls(port: int) -> List[str]:
    """Return reachable non-loopback IPv4 URLs (including Tailscale 100.x.y.z)."""
    urls: List[str] = []
    seen = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in seen:
                seen.add(ip)
                urls.append(f"http://{ip}:{port}")
    except OSError:
        pass
    return sorted(urls, key=lambda u: (not u.startswith("http://100."), u))


def run_application_stack(
    create_app_func: Callable,
    host: str,
    port: int,
    headless: bool = False,
    minimized: bool = False,
) -> None:
    """Start the Flask server and either block headlessly or launch the native GUI."""
    if headless or os.environ.get("UPNEXT_HEADLESS") == "1":
        headless = True
        os.environ["UPNEXT_HEADLESS"] = "1"

    if not headless and check_existing_instance():
        logger.info("Exiting - another instance is already running")
        sys.exit(0)

    server_thread, server_ref = start_flask_server_thread(create_app_func, host, port)

    if not wait_for_server(
        host, port, failed_event=getattr(server_thread, "failed_event", None)
    ):
        logger.error("Server failed to start within timeout. Aborting launch.")
        sys.exit(1)

    local_host = DEFAULT_HOST if host in WILDCARD_HOSTS else host
    target_url = f"http://{local_host}:{port}"

    if headless:
        stop_event = threading.Event()

        def _handle_signal(_signum, _frame) -> None:
            stop_event.set()

        signal.signal(signal.SIGINT, _handle_signal)
        if hasattr(signal, "SIGTERM"):
            signal.signal(signal.SIGTERM, _handle_signal)

        logger.info("Running in HEADLESS mode. Local URL: %s", target_url)
        if host in WILDCARD_HOSTS:
            for net_url in _discover_network_urls(port):
                tag = " (Tailscale)" if net_url.startswith("http://100.") else ""
                logger.info("Remote / mobile URL%s: %s", tag, net_url)
        while not stop_event.is_set():
            time.sleep(0.5)

        shutdown_runtime_resources(server=server_ref[0])
        sys.exit(0)

    import webview

    icon_name = "icon.ico" if sys.platform == "win32" else "icon.png"
    icon_path = os.path.join(STATIC_DIR, "img", icon_name)
    tray_icon_path = icon_path

    window_ref = [None]
    tray_icon = [None]
    tray_available = [False]
    quick_add_ref = [None]
    is_dormant = [False]

    actions = create_tray_menu(
        window_ref=window_ref,
        tray_icon=tray_icon,
        tray_available=tray_available,
        quick_add_ref=quick_add_ref,
        is_dormant=is_dormant,
        target_url=target_url,
        tray_icon_path=tray_icon_path,
        JsApi_class=JsApi,
        enable_tray=ENABLE_TRAY,
        server_ref=server_ref,
    )

    config = load_config()
    app_settings = config.get("appSettings", {})
    open_on_start = app_settings.get("openWindowOnStart", True)
    if not minimized and not open_on_start:
        minimized = True

    can_start_minimized = ENABLE_TRAY and tray_available[0]
    if minimized and not can_start_minimized:
        logger.warning(
            "Cannot start minimized because System Tray is unavailable. Starting normally."
        )
        minimized = False

    window_state = config.get("window", {})
    initial_width = _parse_dimension(
        window_state.get("width"), WIN_DEFAULT_W, WIN_MIN_W
    )
    initial_height = _parse_dimension(
        window_state.get("height"), WIN_DEFAULT_H, WIN_MIN_H
    )
    initial_x, initial_y = ensure_window_on_screen(
        window_state.get("x"), window_state.get("y"), initial_width, initial_height
    )

    if minimized:
        is_dormant[0] = True

    initial_url = "about:blank" if minimized else target_url
    window = webview.create_window(
        "UpNext",
        initial_url,
        width=initial_width,
        height=initial_height,
        x=initial_x,
        y=initial_y,
        hidden=minimized,
        text_select=True,
        js_api=JsApi(window_ref, target_url, quick_add_ref),
    )
    window_ref[0] = window

    window.events.closing += setup_window_closing_handler(
        window_ref=window_ref,
        is_dormant=is_dormant,
        tray_available=tray_available,
        tray_icon=tray_icon,
    )

    def on_loaded() -> None:
        if window_ref[0] and not is_dormant[0]:
            try:
                window_ref[0].restore()
            except Exception:
                pass

    window.events.loaded += on_loaded

    if ENABLE_TRAY:
        actions["setup_pystray_tray"]()
        if minimized and not tray_available[0]:
            logger.warning(
                "System Tray initialization failed; restoring window from minimized start."
            )
            is_dormant[0] = False
            try:
                window.load_url(target_url)
                window.show()
            except Exception:
                pass

    ipc_port, ipc_stop_event = start_single_instance_listener(
        window_ref, target_url, is_dormant
    )
    if ipc_port is not None:
        create_lock_file(ipc_port)
    atexit.register(remove_lock_file)

    if sys.platform == "win32" and not minimized:
        try:
            from app.utils.win32_icon import set_window_icon

            set_window_icon("UpNext", icon_path)
        except Exception:
            pass

    gui_engine = "gtk" if sys.platform == "linux" else None
    is_frozen = getattr(sys, "frozen", False)
    debug_mode = not is_frozen or os.environ.get("UPNEXT_DEBUG") == "1"

    logger.info("Starting GUI...")
    webview.start(debug=debug_mode, icon=icon_path, gui=gui_engine)

    ipc_stop_event.set()
    shutdown_runtime_resources(
        tray=tray_icon[0] if ENABLE_TRAY else None,
        server=server_ref[0],
    )
