"""Thread-safe configuration persistence and window geometry helpers."""

import json
import logging
import os
import tempfile
import threading
from typing import Any, Dict, Optional, Tuple

from app.config import get_data_dir

logger = logging.getLogger("config_manager")

_CONFIG_LOCK = threading.RLock()
RESTRICTED_CONFIG_KEYS = frozenset({"apiKeys", "remote_servers", "active_source"})
WIN_MIN_W = 800
WIN_MIN_H = 600
WIN_DEFAULT_W = 1200
WIN_DEFAULT_H = 800
_MINIMIZED_POS_SENTINEL = -16000
_MAX_POS_SENTINEL = 32000


def is_valid_window_pos(x: Any, y: Any) -> bool:
    """Return True when coordinates are finite numbers and not minimized/sentinel values."""
    if x is None or y is None or isinstance(x, bool) or isinstance(y, bool):
        return False
    try:
        fx, fy = float(x), float(y)
    except (TypeError, ValueError):
        return False
    return (
        _MINIMIZED_POS_SENTINEL < fx < _MAX_POS_SENTINEL
        and _MINIMIZED_POS_SENTINEL < fy < _MAX_POS_SENTINEL
    )


_NESTED_DICT_KEYS = frozenset(
    {
        "appSettings",
        "imageSettings",
        "itemsPerPage",
        "backupSettings",
        "searchPriorities",
        "apiKeys",
        "window",
    }
)


def _get_config_file(data_dir: Optional[str] = None) -> str:
    """Resolve the active config.json path."""
    target_dir = data_dir or get_data_dir()
    return os.path.join(target_dir, "config.json")


def _deep_merge_dicts(base: Dict[str, Any], updates: Dict[str, Any]) -> Dict[str, Any]:
    """Recursively merge nested configuration dicts without dropping sibling keys."""
    merged = dict(base)
    for key, value in updates.items():
        if (
            key in _NESTED_DICT_KEYS
            and isinstance(value, dict)
            and isinstance(merged.get(key), dict)
        ):
            merged[key] = _deep_merge_dicts(merged[key], value)
        else:
            merged[key] = value
    return merged


def _drop_invalid_sections(data: Dict[str, Any]) -> Dict[str, Any]:
    """Drop sections that must be objects but are not, so callers fall back to defaults."""
    cleaned: Dict[str, Any] = {}
    for key, value in data.items():
        if key in _NESTED_DICT_KEYS:
            if not isinstance(value, dict):
                logger.warning("Ignoring invalid config section: %s", key)
                continue
            value = _drop_invalid_sections(value)
        cleaned[key] = value
    return cleaned


def _read_config_checked(data_dir: Optional[str] = None) -> Tuple[Dict[str, Any], bool]:
    """Read ``config.json`` returning ``(data, ok)`` so corrupt files are not wiped."""
    config_file = _get_config_file(data_dir)
    if not os.path.exists(config_file):
        return {}, True
    try:
        with open(config_file, "r", encoding="utf-8") as handle:
            loaded = json.load(handle)
        if isinstance(loaded, dict):
            return _drop_invalid_sections(loaded), True
        logger.error("Config file root is not a JSON object: %s", config_file)
        return {}, False
    except Exception as exc:
        logger.error("Failed to load config: %s", exc)
        return {}, False


def load_config(data_dir: Optional[str] = None) -> Dict[str, Any]:
    """
    Load persistent configuration from ``config.json``.

    Returns an empty dictionary if the file does not exist or cannot be parsed.
    """
    with _CONFIG_LOCK:
        data, _ok = _read_config_checked(data_dir)
        return data


def save_config(new_data: Dict[str, Any], data_dir: Optional[str] = None) -> bool:
    """
    Merge ``new_data`` into ``config.json`` atomically using UTF-8 encoding.

    Refuses to overwrite an existing unparseable ``config.json`` so user API keys
    and settings are never silently wiped. Returns ``True`` on success.
    """
    if not isinstance(new_data, dict):
        raise ValueError("Configuration payload must be a JSON object")

    target_dir = data_dir or get_data_dir()
    config_file = os.path.join(target_dir, "config.json")

    with _CONFIG_LOCK:
        tmp_path: Optional[str] = None
        try:
            os.makedirs(target_dir, exist_ok=True)
            current_config, read_ok = _read_config_checked(target_dir)
            if not read_ok:
                logger.error(
                    "Refusing to overwrite unreadable config file: %s", config_file
                )
                return False
            merged_config = _deep_merge_dicts(
                current_config, _drop_invalid_sections(new_data)
            )

            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=target_dir,
                prefix="config_",
                suffix=".tmp",
                delete=False,
            ) as tmp_file:
                tmp_path = tmp_file.name
                json.dump(merged_config, tmp_file, indent=4)
                tmp_file.flush()
                os.fsync(tmp_file.fileno())

            os.replace(tmp_path, config_file)
            logger.info("Configuration saved.")
            return True
        except Exception as exc:
            logger.error("Failed to save config: %s", exc)
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
            return False


def save_window_geometry(window: Any) -> None:
    """
    Save validated window geometry while rejecting minimized sentinel coordinates.
    """
    try:
        x, y = window.x, window.y
        w, h = window.width, window.height
    except Exception as exc:
        logger.warning("Could not read window geometry: %s", exc)
        return

    if not is_valid_window_pos(x, y):
        return
    if w is None or h is None or w < WIN_MIN_W or h < WIN_MIN_H:
        return

    save_config(
        {"window": {"width": int(w), "height": int(h), "x": int(x), "y": int(y)}}
    )


def ensure_window_on_screen(
    x: Optional[int], y: Optional[int], width: int, height: int
) -> Tuple[Optional[int], Optional[int]]:
    """
    Ensure saved window coordinates fall within a currently connected monitor.

    Returns ``(None, None)`` when coordinates are missing, minimized, or off-screen.
    """
    if not is_valid_window_pos(x, y):
        return None, None

    try:
        from screeninfo import get_monitors

        monitors = get_monitors()
        if not monitors:
            return None, None

        window_center_x = x + width // 2
        window_center_y = y + height // 2

        for monitor in monitors:
            if (
                monitor.x <= window_center_x < monitor.x + monitor.width
                and monitor.y <= window_center_y < monitor.y + monitor.height
            ):
                clamped_x = max(
                    monitor.x - width + 100, min(x, monitor.x + monitor.width - 100)
                )
                clamped_y = max(monitor.y, min(y, monitor.y + monitor.height - 100))
                return int(clamped_x), int(clamped_y)

        return None, None
    except ImportError:
        logger.warning("screeninfo not available, defaulting to OS window position")
        return None, None
    except Exception as exc:
        logger.error("Error checking monitor bounds: %s", exc)
        return None, None
