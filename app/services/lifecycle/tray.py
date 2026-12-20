"""System tray integration for UpNext (Windows pystray and Linux PyQt6)."""

import logging
import os
import sys
import threading
import webbrowser
from typing import Any

from app.utils.config_manager import ensure_window_on_screen, load_config

from .ipc import remove_lock_file

logger = logging.getLogger("app_lifecycle.tray")


def create_tray_menu(
    window_ref: list,
    tray_icon: list,
    tray_available: list,
    quick_add_ref: list,
    is_dormant: list,
    target_url: str,
    tray_icon_path: str,
    JsApi_class: Any,
    enable_tray: bool = True,
):
    """Build system tray action callbacks and platform setup helpers."""
    pystray = None
    if enable_tray and sys.platform != "linux":
        try:
            import pystray as _pystray

            pystray = _pystray
            tray_available[0] = True
        except Exception as exc:
            logger.warning("System Tray disabled: Failed to load pystray: %s", exc)

    def _wake_from_dormant(callback=None) -> None:
        if not window_ref[0]:
            return
        if is_dormant[0]:
            if callback is not None:

                def _on_loaded() -> None:
                    try:
                        window_ref[0].events.loaded -= _on_loaded
                    except Exception:
                        pass
                    callback()

                window_ref[0].events.loaded += _on_loaded
            window_ref[0].load_url(target_url)
            is_dormant[0] = False
        elif callback is not None:
            callback()

    def on_open(icon, item) -> None:
        config = load_config()
        action = config.get("appSettings", {}).get("trayClickAction", "native")
        if action == "browser":
            on_open_browser(icon, item)
        else:
            on_restore_native(icon, item)

    def on_restore_native(icon, item) -> None:
        if not window_ref[0]:
            return
        _wake_from_dormant()
        window_ref[0].restore()
        window_ref[0].show()

        try:
            wx, wy = window_ref[0].x, window_ref[0].y
            ww, wh = window_ref[0].width, window_ref[0].height

            config = load_config()
            win_conf = config.get("window", {})

            if (
                wx is None
                or wy is None
                or wx <= -16000
                or wy <= -16000
                or wx >= 32000
                or wy >= 32000
            ):
                wx = win_conf.get("x")
                wy = win_conf.get("y")

            if ww is None or wh is None or ww < 800 or wh < 600:
                ww = max(int(win_conf.get("width") or 1200), 800)
                wh = max(int(win_conf.get("height") or 800), 600)

            valid_x, valid_y = ensure_window_on_screen(wx, wy, int(ww), int(wh))
            if valid_x is not None and valid_y is not None:
                if window_ref[0].x != valid_x or window_ref[0].y != valid_y:
                    window_ref[0].move(int(valid_x), int(valid_y))
            if window_ref[0].width != ww or window_ref[0].height != wh:
                window_ref[0].resize(int(ww), int(wh))
        except Exception as exc:
            logger.error("Error enforcing geometry on restore: %s", exc)

    def on_open_browser(icon, item) -> None:
        webbrowser.open(target_url)

    def on_exit(icon, item) -> None:
        try:
            from app.database import db

            db.session.remove()
            db.engine.dispose()
        except Exception:
            pass
        remove_lock_file()
        if icon:
            try:
                icon.stop()
            except Exception:
                pass
        if window_ref[0]:
            try:
                window_ref[0].destroy()
            except Exception:
                pass
        os._exit(0)

    def on_quick_add(icon, item) -> None:
        """Open or focus the quick-add window."""
        import webview

        if quick_add_ref[0]:
            try:
                quick_add_ref[0].restore()
                quick_add_ref[0].show()
                return
            except Exception:
                quick_add_ref[0] = None

        if window_ref[0]:
            try:
                api_instance = JsApi_class(window_ref, target_url, quick_add_ref)
                quick_add_ref[0] = webview.create_window(
                    "Add Entry",
                    f"{target_url}/quick_add",
                    width=700,
                    height=800,
                    resizable=False,
                    text_select=True,
                    js_api=api_instance,
                )
            except Exception as exc:
                logger.error("Failed to create quick add window: %s", exc)

    def on_switch_db(icon, item) -> None:
        """Restore the window and trigger database selection modal."""
        if not window_ref[0]:
            return

        def _open_db_modal() -> None:
            try:
                window_ref[0].evaluate_js(
                    "if(window.restartToDbSelect) window.restartToDbSelect();"
                )
            except Exception as exc:
                logger.error("Failed to switch DB from tray: %s", exc)

        _wake_from_dormant(callback=_open_db_modal)
        window_ref[0].restore()
        window_ref[0].show()

    def setup_pystray_tray() -> None:
        if not enable_tray or not pystray or not os.path.isfile(tray_icon_path):
            tray_available[0] = False
            return

        try:
            from PIL import Image

            with Image.open(tray_icon_path) as raw_img:
                tray_img = raw_img.copy()

            menu = pystray.Menu(
                pystray.MenuItem("Open", on_open, default=True),
                pystray.MenuItem("Open in Browser", on_open_browser),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem("Add", on_quick_add),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem("Switch Library", on_switch_db),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem("Exit", on_exit),
            )
            icon = pystray.Icon("UpNext", tray_img, "UpNext", menu)
            tray_icon[0] = icon
            tray_available[0] = True
            icon.run_detached()
        except Exception as exc:
            tray_available[0] = False
            tray_icon[0] = None
            logger.error("Failed to setup tray icon: %s", exc)

    def setup_linux_qt_tray() -> None:
        """Configure QSystemTrayIcon on Linux before starting the Qt event loop."""
        if not enable_tray or sys.platform != "linux":
            return
        if not os.path.isfile(tray_icon_path):
            logger.error("Linux Tray: Icon not found at %s", tray_icon_path)
            return

        try:
            from PyQt6.QtGui import QAction, QIcon
            from PyQt6.QtWidgets import QApplication, QMenu, QSystemTrayIcon

            app = QApplication.instance() or QApplication(sys.argv)
            app.setQuitOnLastWindowClosed(False)

            tray = QSystemTrayIcon(QIcon(tray_icon_path), app)
            tray.setToolTip("UpNext")
            menu = QMenu()

            def run_async(fn, *args) -> None:
                threading.Thread(target=fn, args=args, daemon=True).start()

            action_open = QAction("Open", menu)
            action_open.triggered.connect(
                lambda: run_async(on_restore_native, None, None)
            )

            action_browser = QAction("Open in Browser", menu)
            action_browser.triggered.connect(
                lambda: run_async(on_open_browser, None, None)
            )

            action_add = QAction("Add", menu)
            action_add.triggered.connect(lambda: on_quick_add(None, None))

            action_switch = QAction("Switch Library", menu)
            action_switch.triggered.connect(lambda: run_async(on_switch_db, None, None))

            def linux_exit() -> None:
                tray.hide()
                on_exit(None, None)

            action_exit = QAction("Exit", menu)
            action_exit.triggered.connect(linux_exit)

            menu.addAction(action_open)
            menu.addAction(action_browser)
            menu.addSeparator()
            menu.addAction(action_add)
            menu.addSeparator()
            menu.addAction(action_switch)
            menu.addSeparator()
            menu.addAction(action_exit)

            tray.setContextMenu(menu)
            tray.show()

            def on_tray_activated(reason) -> None:
                if reason == QSystemTrayIcon.ActivationReason.Trigger:
                    on_open(None, None)

            tray.activated.connect(on_tray_activated)
            tray_icon[0] = tray
            tray_available[0] = True
        except Exception as exc:
            tray_available[0] = False
            logger.error("Failed to setup Linux tray: %s", exc, exc_info=True)

    return {
        "on_open": on_open,
        "on_restore_native": on_restore_native,
        "on_open_browser": on_open_browser,
        "on_exit": on_exit,
        "on_quick_add": on_quick_add,
        "on_switch_db": on_switch_db,
        "setup_pystray_tray": setup_pystray_tray,
        "setup_linux_qt_tray": setup_linux_qt_tray,
    }
