# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller specification for UpNext (desktop GUI and server-only builds)."""

import os
import sys

ROOT_DIR = os.path.abspath(os.path.join(SPECPATH, ".."))
IS_SERVER = os.environ.get("UPNEXT_BUILD_SERVER") == "1"
NO_TRAY = os.environ.get("UPNEXT_BUILD_NO_TRAY") == "1"

RUNTIME_HOOKS = []
if NO_TRAY:
    _hook_dir = os.path.join(ROOT_DIR, "build")
    os.makedirs(_hook_dir, exist_ok=True)
    _hook_path = os.path.join(_hook_dir, "rthook_disable_tray.py")
    with open(_hook_path, "w", encoding="utf-8") as _fh:
        _fh.write('import os\nos.environ.setdefault("UPNEXT_DISABLE_TRAY", "1")\n')
    RUNTIME_HOOKS.append(_hook_path)

APP_NAME = "UpNext-server" if IS_SERVER else "UpNext"
ENTRY_SCRIPT = os.path.join(ROOT_DIR, "scripts", "run.py")

DATAS = [
    (os.path.join(ROOT_DIR, "app", "templates"), os.path.join("app", "templates")),
    (os.path.join(ROOT_DIR, "app", "static"), os.path.join("app", "static")),
]

BASE_EXCLUDES = [
    "tkinter",
    "PyQt6",
    "PyQt6.QtWebEngine",
    "PyQt6.QtWebEngineWidgets",
    "qtpy",
]

EXCLUDES = BASE_EXCLUDES + (
    [
        "webview",
        "pystray",
        "screeninfo",
        "pythonnet",
        "clr_loader",
    ]
    if IS_SERVER
    else []
)

ICON_PATH = (
    None
    if IS_SERVER
    else os.path.join(
        ROOT_DIR,
        "app",
        "static",
        "img",
        "icon.ico" if sys.platform == "win32" else "icon.png",
    )
)

a = Analysis(
    [ENTRY_SCRIPT],
    pathex=[ROOT_DIR],
    binaries=[],
    datas=DATAS,
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=RUNTIME_HOOKS,
    excludes=EXCLUDES,
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name=APP_NAME,
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=IS_SERVER,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=ICON_PATH,
)
