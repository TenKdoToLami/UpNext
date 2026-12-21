"""GUI Window configuration and JS-to-Python bridge for UpNext."""

import gc
import logging
import os
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from typing import Any, Optional
from urllib.parse import urljoin, urlparse

try:
    import webview
except ImportError:  # Headless/server environments without pywebview
    webview = None

from app.utils.config_manager import load_config, save_window_geometry

logger = logging.getLogger("app_lifecycle.gui")


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Prevent local download requests from following external redirects."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(
            req.full_url, code, f"Redirect blocked ({msg})", headers, fp
        )


def _copy_windows_clipboard_unicode(text: str) -> bool:
    """Write Unicode text directly to the Windows clipboard via CF_UNICODETEXT."""
    import ctypes
    from ctypes import wintypes

    CF_UNICODETEXT = 13
    GMEM_MOVEABLE = 0x0002

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.OpenClipboard.restype = wintypes.BOOL
    user32.EmptyClipboard.argtypes = []
    user32.EmptyClipboard.restype = wintypes.BOOL
    user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
    user32.SetClipboardData.restype = wintypes.HANDLE
    user32.CloseClipboard.argtypes = []
    user32.CloseClipboard.restype = wintypes.BOOL

    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
    kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalLock.restype = wintypes.LPVOID
    kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalUnlock.restype = wintypes.BOOL
    kernel32.GlobalFree.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalFree.restype = wintypes.HGLOBAL

    encoded = (text + "\0").encode("utf-16le")
    hmem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(encoded))
    if not hmem:
        return False

    ptr = kernel32.GlobalLock(hmem)
    if not ptr:
        kernel32.GlobalFree(hmem)
        return False
    try:
        ctypes.memmove(ptr, encoded, len(encoded))
    finally:
        kernel32.GlobalUnlock(hmem)

    if not user32.OpenClipboard(None):
        kernel32.GlobalFree(hmem)
        return False
    try:
        user32.EmptyClipboard()
        if not user32.SetClipboardData(CF_UNICODETEXT, hmem):
            kernel32.GlobalFree(hmem)
            return False
        # Ownership of hmem transfers to the OS on SetClipboardData success.
        return True
    finally:
        user32.CloseClipboard()


class JsApi:
    """JavaScript API bridge exposed to the native webview."""

    def __init__(self, window_ref: list, target_url: str, quick_add_ref: list):
        self.window_ref = window_ref
        self.target_url = target_url
        self.quick_add_ref = quick_add_ref

    def save_app_config(self, key: str, value: Any) -> str:
        """Persist an allowed top-level configuration key/value pair."""
        from app.utils.config_manager import RESTRICTED_CONFIG_KEYS, save_config
        from app.utils.security import sanitize_db_filename

        if key in RESTRICTED_CONFIG_KEYS:
            return "ERROR: Restricted configuration key"
        if key == "last_db":
            try:
                value = sanitize_db_filename(value)
            except ValueError as exc:
                return f"ERROR: {exc}"
        if not save_config({key: value}):
            return "ERROR: Failed to save configuration"
        return "OK"

    def get_app_config(self) -> dict:
        """Return persisted configuration with API secrets masked to booleans."""
        cfg = dict(load_config())
        raw_keys = cfg.get("apiKeys")
        if isinstance(raw_keys, dict):
            cfg["apiKeys"] = {k: bool(v) for k, v in raw_keys.items()}
        raw_remotes = cfg.get("remote_servers")
        if isinstance(raw_remotes, list):
            cfg["remote_servers"] = [
                (
                    {k: (bool(v) if k == "api_token" else v) for k, v in entry.items()}
                    if isinstance(entry, dict)
                    else entry
                )
                for entry in raw_remotes
            ]
        return cfg

    def download_file(self, relative_url: str, filename: str) -> str:
        """Open a native Save dialog and stream a local server export to disk."""
        try:
            if not self.window_ref[0]:
                return "ERROR: Window not ready"

            save_dialog_type = getattr(
                getattr(webview, "FileDialog", None),
                "SAVE",
                getattr(webview, "SAVE_DIALOG", 40),
            )
            save_path = self.window_ref[0].create_file_dialog(
                save_dialog_type, directory="", save_filename=filename
            )

            if not save_path:
                return "CANCELLED"

            if isinstance(save_path, (list, tuple)):
                if not save_path:
                    return "CANCELLED"
                save_path = save_path[0]

            base_parsed = urlparse(self.target_url)
            full_url = urljoin(
                self.target_url.rstrip("/") + "/", str(relative_url).lstrip("/")
            )
            target_parsed = urlparse(full_url)
            if (
                target_parsed.scheme not in ("http", "https")
                or target_parsed.scheme != base_parsed.scheme
                or target_parsed.netloc != base_parsed.netloc
            ):
                return "ERROR: Invalid download URL"

            opener = urllib.request.build_opener(
                _NoRedirectHandler(), urllib.request.ProxyHandler({})
            )
            with (
                opener.open(full_url, timeout=30) as response,
                open(save_path, "wb") as out_file,
            ):
                shutil.copyfileobj(response, out_file)

            return "OK"
        except Exception as exc:
            logger.error("Native download failed: %s", exc)
            return f"ERROR: {exc}"

    def read_clipboard(self) -> Optional[str]:
        """Read text from the system clipboard when available."""
        try:
            if sys.platform == "linux":
                if os.environ.get("WAYLAND_DISPLAY") and shutil.which("wl-paste"):
                    res = subprocess.run(
                        ["wl-paste", "--no-newline"],
                        capture_output=True,
                        text=True,
                        encoding="utf-8",
                        timeout=3,
                        check=False,
                    )
                    if res.returncode == 0:
                        return res.stdout
                if shutil.which("xclip"):
                    res = subprocess.run(
                        ["xclip", "-selection", "clipboard", "-o"],
                        capture_output=True,
                        text=True,
                        encoding="utf-8",
                        timeout=3,
                        check=False,
                    )
                    if res.returncode == 0:
                        return res.stdout
            return None
        except Exception as exc:
            logger.error("Clipboard bridge read failed: %s", exc)
            return None

    def copy_to_clipboard(self, text: str) -> bool:
        """Write Unicode text to the system clipboard safely across OSes."""
        process = None
        try:
            if sys.platform == "win32":
                if _copy_windows_clipboard_unicode(text):
                    return True
                creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
                process = subprocess.Popen(
                    ["clip.exe"],
                    stdin=subprocess.PIPE,
                    creationflags=creationflags,
                )
                process.communicate(input=text.encode("utf-16"), timeout=5)
                return process.returncode == 0

            if sys.platform == "darwin":
                process = subprocess.Popen(
                    ["pbcopy"], stdin=subprocess.PIPE, text=True, encoding="utf-8"
                )
                process.communicate(input=text, timeout=5)
                return process.returncode == 0

            if sys.platform == "linux":
                if os.environ.get("WAYLAND_DISPLAY") and shutil.which("wl-copy"):
                    process = subprocess.Popen(
                        ["wl-copy"], stdin=subprocess.PIPE, text=True, encoding="utf-8"
                    )
                    process.communicate(input=text, timeout=5)
                    return process.returncode == 0
                if shutil.which("xclip"):
                    process = subprocess.Popen(
                        ["xclip", "-selection", "clipboard"],
                        stdin=subprocess.PIPE,
                        text=True,
                        encoding="utf-8",
                    )
                    process.communicate(input=text, timeout=5)
                    return process.returncode == 0
        except subprocess.TimeoutExpired:
            if process is not None:
                process.kill()
                process.communicate()
            logger.error("Clipboard copy command timed out")
        except Exception as exc:
            logger.error("Failed to copy to clipboard via bridge: %s", exc)
        return False

    def notify_update(self) -> str:
        """Reload main window data after a quick-add mutation."""
        if self.window_ref[0]:
            try:
                self.window_ref[0].evaluate_js(
                    "if(window.loadItems) window.loadItems();"
                )
            except Exception as exc:
                logger.error("Failed to refresh main window: %s", exc)
        return "OK"

    def close_quick_add(self) -> str:
        """Schedule quick-add window destruction cleanly after RPC returns."""
        win = self.quick_add_ref[0]
        self.quick_add_ref[0] = None
        if win:

            def _destroy() -> None:
                try:
                    win.destroy()
                except Exception as exc:
                    logger.debug("Quick add destroy warning: %s", exc)

            threading.Timer(0.05, _destroy).start()
        return "OK"


def setup_window_closing_handler(
    window_ref: list,
    is_dormant: list,
    tray_available: list,
    tray_icon: list,
):
    """Return a pywebview ``closing`` event handler supporting tray minimization."""

    def on_closing() -> bool:
        if window_ref[0] and not is_dormant[0]:
            try:
                save_window_geometry(window_ref[0])
            except Exception as exc:
                logger.debug("Failed to save window geometry: %s", exc)

        if not tray_available[0] or not tray_icon[0]:
            return True

        config = load_config()
        close_behavior = config.get("appSettings", {}).get("closeBehavior", "minimize")
        if close_behavior == "exit":
            logger.info("Exiting (user preference)...")
            return True

        logger.info("Minimizing to tray...")
        if window_ref[0]:
            window_ref[0].hide()
            dormant_enabled = config.get("appSettings", {}).get("dormantMode", True)
            if dormant_enabled:
                logger.info("Entering dormant mode: unloading page resources...")
                try:
                    window_ref[0].load_url("about:blank")
                except Exception as exc:
                    logger.debug("Dormant unload warning: %s", exc)
                is_dormant[0] = True
                gc.collect()
        return False

    return on_closing
