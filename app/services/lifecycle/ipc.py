"""IPC and per-user single-instance lock management for UpNext."""

import getpass
import json
import logging
import os
import re
import socket
import sys
import tempfile
import threading
from typing import Optional, Tuple

logger = logging.getLogger("app_lifecycle.ipc")

_SAFE_USER = re.sub(r"[^A-Za-z0-9_-]", "_", getpass.getuser() or "user")


def _resolve_lock_dir() -> str:
    """Return a user-private directory for the IPC lock file when available."""
    xdg_runtime = os.environ.get("XDG_RUNTIME_DIR")
    if xdg_runtime and os.path.isdir(xdg_runtime) and os.access(xdg_runtime, os.W_OK):
        return xdg_runtime
    try:
        from app.config import get_data_dir

        data_dir = get_data_dir()
        if data_dir and os.path.isdir(data_dir) and os.access(data_dir, os.W_OK):
            return data_dir
    except Exception:
        pass
    return tempfile.gettempdir()


LOCK_FILE_PATH = os.path.join(_resolve_lock_dir(), f"upnext_instance_{_SAFE_USER}.lock")
UPNEXT_PROTOCOL_ID = b"UPNEXT_IPC_V1"


def _is_process_running(pid: int) -> bool:
    """Check whether a process with ``pid`` is currently alive."""
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel32.OpenProcess.restype = wintypes.HANDLE
        kernel32.GetExitCodeProcess.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(wintypes.DWORD),
        ]
        kernel32.GetExitCodeProcess.restype = wintypes.BOOL
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel32.CloseHandle.restype = wintypes.BOOL

        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return False
        try:
            exit_code = wintypes.DWORD(0)
            if kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
                return exit_code.value == STILL_ACTIVE
            return False
        finally:
            kernel32.CloseHandle(handle)

    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except OSError:
        return False


def check_existing_instance() -> bool:
    """
    Check if another instance is already running for the current user.

    If an active instance responds on its IPC socket, sends ``SHOW_WINDOW`` and returns ``True``.
    """
    if not os.path.exists(LOCK_FILE_PATH):
        return False

    try:
        with open(LOCK_FILE_PATH, "r", encoding="utf-8") as handle:
            data = json.load(handle)
        ipc_port = data.get("port")
        pid = data.get("pid")

        if pid and not _is_process_running(int(pid)):
            logger.debug("Found stale lock file, removing")
            try:
                os.remove(LOCK_FILE_PATH)
            except OSError:
                pass
            return False

        if ipc_port:
            with socket.create_connection(
                ("127.0.0.1", int(ipc_port)), timeout=1.0
            ) as sock:
                sock.sendall(UPNEXT_PROTOCOL_ID)
                response = sock.recv(1024)
                if response != UPNEXT_PROTOCOL_ID:
                    return False
                sock.sendall(b"SHOW_WINDOW")
                if sock.recv(1024) == b"OK":
                    logger.info("Signaled running UpNext instance to show window.")
                    return True
    except (
        ConnectionRefusedError,
        socket.timeout,
        OSError,
        json.JSONDecodeError,
        ValueError,
    ):
        pass
    return False


def create_lock_file(port: int) -> bool:
    """Create the single-instance lock file safely with current PID and bound IPC port."""
    try:
        payload = json.dumps({"pid": os.getpid(), "port": port}).encode("utf-8")
        if os.path.islink(LOCK_FILE_PATH):
            logger.warning("Refusing to write IPC lock through symlink")
            return False
        flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
        if hasattr(os, "O_NOFOLLOW"):
            flags |= os.O_NOFOLLOW
        fd = os.open(LOCK_FILE_PATH, flags, 0o600)
        with os.fdopen(fd, "wb") as handle:
            handle.write(payload)
        return True
    except Exception as exc:
        logger.warning("Could not create lock file: %s", exc)
        return False


def remove_lock_file() -> None:
    """Remove the single-instance lock file only if it belongs to this process."""
    try:
        if not os.path.exists(LOCK_FILE_PATH):
            return
        with open(LOCK_FILE_PATH, "r", encoding="utf-8") as handle:
            data = json.load(handle)
        if data.get("pid") == os.getpid():
            os.remove(LOCK_FILE_PATH)
    except Exception:
        pass


def start_single_instance_listener(
    window_ref: list, target_url: str, is_dormant: list
) -> Tuple[Optional[int], threading.Event]:
    """
    Bind an IPC socket synchronously and start a listener thread for show-window requests.

    Returns ``(bound_port, stop_event)``.
    """
    stop_event = threading.Event()
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        server.bind(("127.0.0.1", 0))
        server.listen(4)
        server.settimeout(0.5)
        ipc_port = int(server.getsockname()[1])
    except OSError as exc:
        logger.warning("Could not bind IPC listener: %s", exc)
        server.close()
        return None, stop_event

    def listener_thread() -> None:
        try:
            while not stop_event.is_set():
                try:
                    conn, _addr = server.accept()
                except socket.timeout:
                    continue
                except OSError:
                    break

                try:
                    conn.settimeout(2.0)
                    data = conn.recv(1024)
                    if data != UPNEXT_PROTOCOL_ID:
                        continue
                    conn.sendall(UPNEXT_PROTOCOL_ID)

                    cmd = conn.recv(1024)
                    if cmd == b"SHOW_WINDOW":
                        try:
                            if window_ref[0]:
                                if is_dormant[0]:
                                    window_ref[0].load_url(target_url)
                                    is_dormant[0] = False
                                window_ref[0].restore()
                                window_ref[0].show()
                            conn.sendall(b"OK")
                        except Exception as exc:
                            logger.error("Failed to show window: %s", exc)
                            conn.sendall(b"ERROR")
                except Exception as exc:
                    logger.debug("IPC client error: %s", exc)
                finally:
                    conn.close()
        finally:
            server.close()

    threading.Thread(target=listener_thread, daemon=True).start()
    return ipc_port, stop_event
