"""Win32 window icon helper with explicit 64-bit safe ctypes signatures."""

import logging
import sys
import threading
import time

if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes
else:
    ctypes = None
    wintypes = None

logger = logging.getLogger("win32_icon")

WM_SETICON = 0x0080
ICON_SMALL = 0
ICON_BIG = 1
LR_LOADFROMFILE = 0x00000010
IMAGE_ICON = 1


def set_window_icon(title: str, icon_path: str) -> None:
    """
    Apply a ``.ico`` icon to a Win32 window matching ``title`` on a background thread.
    """
    if sys.platform != "win32" or ctypes is None or wintypes is None:
        return

    user32 = ctypes.WinDLL("user32")

    user32.LoadImageW.argtypes = [
        wintypes.HINSTANCE,
        wintypes.LPCWSTR,
        wintypes.UINT,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.UINT,
    ]
    user32.LoadImageW.restype = wintypes.HANDLE

    user32.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
    user32.FindWindowW.restype = wintypes.HWND

    user32.GetWindowThreadProcessId.argtypes = [
        wintypes.HWND,
        ctypes.POINTER(wintypes.DWORD),
    ]
    user32.GetWindowThreadProcessId.restype = wintypes.DWORD

    user32.SendMessageW.argtypes = [
        wintypes.HWND,
        wintypes.UINT,
        wintypes.WPARAM,
        wintypes.LPARAM,
    ]
    user32.SendMessageW.restype = wintypes.LPARAM

    user32.DestroyIcon.argtypes = [wintypes.HICON]
    user32.DestroyIcon.restype = wintypes.BOOL

    h_icon_big = user32.LoadImageW(None, icon_path, IMAGE_ICON, 32, 32, LR_LOADFROMFILE)
    h_icon_small = user32.LoadImageW(
        None, icon_path, IMAGE_ICON, 16, 16, LR_LOADFROMFILE
    )
    if not h_icon_big and not h_icon_small:
        logger.error("Failed to load icon from %s", icon_path)
        return

    import os

    own_pid = os.getpid()

    def find_window_callback() -> None:
        for _ in range(20):
            hwnd = user32.FindWindowW(None, title)
            if hwnd:
                pid = wintypes.DWORD(0)
                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                if pid.value == own_pid:
                    if h_icon_big:
                        user32.SendMessageW(hwnd, WM_SETICON, ICON_BIG, h_icon_big)
                    if h_icon_small:
                        user32.SendMessageW(hwnd, WM_SETICON, ICON_SMALL, h_icon_small)
                    logger.info("Icon applied to window '%s'", title)
                    return
            time.sleep(0.5)

        if h_icon_big:
            user32.DestroyIcon(h_icon_big)
        if h_icon_small:
            user32.DestroyIcon(h_icon_small)
        logger.warning("Could not find own window '%s' to set icon.", title)

    threading.Thread(target=find_window_callback, daemon=True).start()
