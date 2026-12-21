"""Application path, server, and database configuration helpers."""

import json
import logging
import os
import socket
import sys
from typing import List, Optional, Sequence

from flask import current_app, has_app_context

from app.utils.constants import APP_VERSION as APP_VERSION
from app.utils.security import ensure_within_directory, sanitize_db_filename

logger = logging.getLogger("app.config")

APP_NAME = "UpNext"
DEFAULT_HOST = "127.0.0.1"
ALL_INTERFACES_HOST = "0.0.0.0"  # nosec B104
WILDCARD_HOSTS = (ALL_INTERFACES_HOST, "::", "")
HOST = os.environ.get("UPNEXT_HOST", DEFAULT_HOST).strip() or DEFAULT_HOST
DEFAULT_PORT = 5000
PREFERRED_PORTS = [5000, 5001, 8000, 8080, 8888]


def resolve_runtime_host(
    cli_host: Optional[str] = None, default_server: bool = False
) -> str:
    """
    Resolve the runtime bind host from CLI flag, ``UPNEXT_HOST``, or mode default.

    Server-only executables default to ``0.0.0.0`` so LAN/Tailscale devices can
    connect immediately unless overridden; desktop builds default to ``127.0.0.1``.
    """
    if cli_host and cli_host.strip():
        return cli_host.strip()
    env_host = os.environ.get("UPNEXT_HOST", "").strip()
    if env_host:
        return env_host
    return ALL_INTERFACES_HOST if default_server else DEFAULT_HOST


def _get_env_port() -> Optional[int]:
    """Read and validate UPNEXT_PORT if defined in the environment."""
    raw = os.environ.get("UPNEXT_PORT")
    if not raw:
        return None
    try:
        port = int(raw)
        if 1 <= port <= 65535:
            return port
    except ValueError:
        logger.warning("Ignoring invalid UPNEXT_PORT value: %s", raw)
    return None


def find_available_port(
    host: str = HOST, preferred_ports: Sequence[int] = PREFERRED_PORTS
) -> int:
    """
    Find an available TCP port by attempting ``bind()`` rather than ``connect_ex()``.

    Checks ``UPNEXT_PORT`` first if set, then preferred ports, then lets the OS assign
    an ephemeral port.
    """
    candidates: List[int] = []
    env_port = _get_env_port()
    if env_port is not None:
        candidates.append(env_port)
    for port in preferred_ports:
        if port not in candidates:
            candidates.append(port)

    family = socket.AF_INET6 if ":" in host else socket.AF_INET
    for port in candidates:
        try:
            with socket.socket(family, socket.SOCK_STREAM) as sock:
                sock.bind((host, port))
                return port
        except OSError:
            continue

    with socket.socket(family, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


def resolve_runtime_port(host: str = HOST, cli_port: Optional[int] = None) -> int:
    """Resolve the runtime port from CLI flag, ``UPNEXT_PORT``, or preferred ports."""
    if cli_port is not None:
        if 1 <= int(cli_port) <= 65535:
            return int(cli_port)
        logger.warning("Ignoring invalid CLI port value: %s", cli_port)
    return find_available_port(host, PREFERRED_PORTS)


PORT = _get_env_port() or DEFAULT_PORT

if getattr(sys, "frozen", False):
    BASE_DIR = os.path.dirname(sys.executable)
    RESOURCE_DIR = sys._MEIPASS
else:
    BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    RESOURCE_DIR = BASE_DIR
SQLALCHEMY_ECHO = False

_ENV_DATA_DIR = os.environ.get("UPNEXT_DATA_DIR", "").strip()
DATA_DIR = (
    os.path.abspath(_ENV_DATA_DIR) if _ENV_DATA_DIR else os.path.join(BASE_DIR, "data")
)
DEFAULT_DB_NAME = "library.db"


def get_data_dir() -> str:
    """Return the active data directory, honoring app config or UPNEXT_DATA_DIR overrides."""
    if has_app_context():
        configured = current_app.config.get("DATA_DIR")
        if configured:
            return str(configured)
    env_dir = os.environ.get("UPNEXT_DATA_DIR", "").strip()
    if env_dir:
        return os.path.abspath(env_dir)
    return DATA_DIR


def get_sqlite_db_path(
    db_filename: Optional[str] = None, data_dir: Optional[str] = None
) -> str:
    """
    Return the validated absolute path to the requested or configured SQLite database.

    All filenames are sanitized and verified to reside inside ``data_dir``.
    """
    base_data_dir = data_dir or get_data_dir()
    config_file = os.path.join(base_data_dir, "config.json")

    if db_filename:
        safe_name = sanitize_db_filename(db_filename)
        candidate = os.path.join(base_data_dir, safe_name)
        return ensure_within_directory(candidate, base_data_dir)

    if os.path.exists(config_file):
        try:
            with open(config_file, "r", encoding="utf-8") as handle:
                config = json.load(handle)
            if isinstance(config, dict):
                last_db = config.get("last_db")
                if isinstance(last_db, str) and last_db.strip():
                    safe_last = sanitize_db_filename(last_db)
                    candidate = ensure_within_directory(
                        os.path.join(base_data_dir, safe_last), base_data_dir
                    )
                    if os.path.isfile(candidate):
                        return candidate
        except Exception as exc:
            logger.warning("Could not resolve last_db from config: %s", exc)

    return ensure_within_directory(
        os.path.join(base_data_dir, DEFAULT_DB_NAME), base_data_dir
    )


def extract_sqlite_path_from_uri(uri: str) -> str:
    """Extract a filesystem path from a standard or read-only ``file:`` SQLite URI."""
    raw = uri.removeprefix("sqlite:///")
    if raw.startswith("file:"):
        raw = raw.removeprefix("file:")
        if "?" in raw:
            raw = raw.split("?", 1)[0]
    return raw


def build_sqlite_uri(db_path: str) -> str:
    """Build the SQLAlchemy SQLite URI, enabling read-only mode in public demo."""
    if os.environ.get("UPNEXT_PUBLIC_DEMO") == "1":
        return f"sqlite:///file:{db_path}?mode=ro&immutable=1&uri=true"
    return f"sqlite:///{db_path}"


def get_active_db_path() -> str:
    """Return the path of the currently active SQLite database."""
    if has_app_context():
        uri = str(current_app.config.get("SQLALCHEMY_DATABASE_URI", ""))
        if uri.startswith("sqlite:///") and not uri.endswith(":memory:"):
            return extract_sqlite_path_from_uri(uri)
    return get_sqlite_db_path()


def list_available_databases(data_dir: Optional[str] = None) -> List[str]:
    """List all ``.db`` files inside the active data directory, sorted alphabetically."""
    target_dir = data_dir or get_data_dir()
    if not os.path.isdir(target_dir):
        return []
    return sorted(
        entry
        for entry in os.listdir(target_dir)
        if entry.lower().endswith(".db")
        and os.path.isfile(os.path.join(target_dir, entry))
    )


SQLITE_DB_PATH = get_sqlite_db_path()
SQLALCHEMY_DATABASE_URI = build_sqlite_uri(SQLITE_DB_PATH)
SQLALCHEMY_TRACK_MODIFICATIONS = False

TEMPLATE_DIR = os.path.join(RESOURCE_DIR, "app", "templates")
STATIC_DIR = os.path.join(RESOURCE_DIR, "app", "static")
