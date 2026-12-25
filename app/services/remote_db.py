"""Remote UpNext server handshake, validation, smart session cache, and reverse proxy."""

import functools
import hashlib
import json
import logging
import os
import sqlite3
import threading
import time
from collections import OrderedDict
from typing import Any, Dict, Optional, Tuple
from urllib.parse import urlparse

import requests
from flask import Flask, Response, request, stream_with_context
from sqlalchemy import text

from app.config import (
    DEFAULT_DB_NAME,
    get_active_db_path,
    get_data_dir,
    list_available_databases,
)
from app.database import Base, db
from app.services.migrations import LATEST_SCHEMA_VERSION
from app.utils.constants import APP_VERSION, LOCALHOST_HOSTS
from app.utils.security import sanitize_db_filename

logger = logging.getLogger(__name__)

_HOP_BY_HOP_REQUEST_HEADERS = frozenset(
    {
        "host",
        "origin",
        "referer",
        "content-length",
        "connection",
        "transfer-encoding",
        "accept-encoding",
    }
)
_HOP_BY_HOP_RESPONSE_HEADERS = frozenset(
    {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailers",
        "transfer-encoding",
        "upgrade",
        "content-encoding",
        "content-length",
    }
)
_CACHEABLE_JSON_PATHS = frozenset(
    {
        "/api/items",
        "/api/items/check",
        "/api/tags",
        "/api/releases",
        "/api/releases/upcoming",
        "/api/releases/overdue",
        "/api/database/schema",
    }
)

_MAX_IMAGE_CACHE_ITEMS = 250
_MAX_IMAGE_CACHE_BYTES = 64 * 1024 * 1024
_MAX_SINGLE_IMAGE_BYTES = 10 * 1024 * 1024
_MAX_JSON_CACHE_ITEMS = 128
_VALIDATION_TTL_SECONDS = 5.0


def _json_error_response(message: str, status: int = 502) -> Response:
    """Return a properly escaped JSON error response."""
    return Response(
        json.dumps({"status": "error", "message": message}),
        status=status,
        mimetype="application/json",
    )


@functools.lru_cache(maxsize=1)
def compute_schema_signature() -> str:
    """Compute a deterministic 12-character SHA-256 digest of the ORM schema."""
    import app.models  # noqa: F401

    parts = []
    for table in Base.metadata.sorted_tables:
        cols = sorted((col.name, str(col.type)) for col in table.columns)
        parts.append(f"{table.name}:{cols}")
    digest = hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()
    return digest[:12]


def normalize_remote_url(raw_url: str, local_host_header: Optional[str] = None) -> str:
    """
    Validate and normalize a remote UpNext server URL.

    Allows LAN, Tailscale, and reverse-proxy subpath URLs while rejecting
    non-HTTP schemes, embedded credentials, query/fragment parts, and self-loops.
    """
    if not isinstance(raw_url, str):
        raise ValueError("Server URL must be a string")

    cleaned = raw_url.strip().rstrip("/")
    if not cleaned:
        raise ValueError("Server URL is required")

    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Only valid http:// or https:// URLs are allowed")
    if parsed.username or parsed.password:
        raise ValueError("Embedded credentials in URL are not permitted")
    if parsed.query or parsed.fragment:
        raise ValueError("Server URL must not contain query parameters or fragments")

    if local_host_header:
        local_parsed = urlparse(f"http://{local_host_header.strip()}")
        local_host = (local_parsed.hostname or "").lower()
        local_port = local_parsed.port or 80
        remote_host = parsed.hostname.lower()
        remote_port = parsed.port or (443 if parsed.scheme == "https" else 80)
        both_loopback = local_host in LOCALHOST_HOSTS and remote_host in LOCALHOST_HOSTS
        if (
            local_host
            and (remote_host == local_host or both_loopback)
            and remote_port == local_port
        ):
            raise ValueError("Cannot link UpNext to itself")

    return cleaned


def compute_local_revision(db_path: str, is_memory: bool) -> str:
    """Compute a deterministic revision hash for the active SQLite database.

    Covers item count/updated_at (bumped by child-table triggers), exact tag
    metadata (name/color/description), and exact release state
    (id/item_id/date/release_time/content/is_tracked).
    """
    hasher = hashlib.sha256()
    if not is_memory and os.path.isfile(db_path):
        try:
            st = os.stat(db_path)
            hasher.update(f"f:{st.st_mtime_ns}:{st.st_size}|".encode("utf-8"))
        except OSError:
            pass

    try:
        with db.engine.connect() as conn:
            items_row = conn.execute(
                text("SELECT COUNT(*), COALESCE(MAX(updated_at), '') FROM media_items")
            ).first()
            hasher.update(f"i:{tuple(items_row or ())}|".encode("utf-8"))

            tag_rows = conn.execute(
                text(
                    "SELECT name, color, COALESCE(description, '') "
                    "FROM tag_meta ORDER BY name"
                )
            ).all()
            hasher.update(f"t:{len(tag_rows)}|".encode("utf-8"))
            for row in tag_rows:
                hasher.update(f"{row[0]}\x1f{row[1]}\x1f{row[2]}\x1e".encode("utf-8"))

            rel_rows = conn.execute(
                text(
                    "SELECT id, COALESCE(item_id, ''), date, "
                    "COALESCE(release_time, ''), content, COALESCE(is_tracked, 1) "
                    "FROM media_releases ORDER BY id"
                )
            ).all()
            hasher.update(f"r:{len(rel_rows)}|".encode("utf-8"))
            for row in rel_rows:
                hasher.update(
                    f"{row[0]}\x1f{row[1]}\x1f{row[2]}\x1f{row[3]}\x1f"
                    f"{row[4]}\x1f{row[5]}\x1e".encode("utf-8")
                )
    except Exception as exc:
        logger.warning("Failed to compute local DB revision: %s", exc)
        return f"err:{time.time_ns()}"

    return hasher.hexdigest()[:16]


def inspect_local_db_health(app: Flask) -> Dict[str, Any]:
    """Inspect local SQLite existence, read/write permissions, schema, and revision."""
    db_path = get_active_db_path()
    is_memory = db_path == ":memory:"
    exists = True if is_memory else os.path.isfile(db_path)

    readable = False
    if exists:
        try:
            with db.engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            readable = True
        except Exception:
            readable = False

    writable = False
    if is_memory:
        writable = readable
    elif exists and readable:
        parent_dir = os.path.dirname(db_path) or "."
        if os.access(db_path, os.R_OK | os.W_OK) and os.access(parent_dir, os.W_OK):
            conn: Optional[sqlite3.Connection] = None
            try:
                conn = sqlite3.connect(db_path, timeout=2.0)
                conn.execute("BEGIN IMMEDIATE;")
                conn.execute("ROLLBACK;")
                writable = True
            except Exception:
                writable = False
            finally:
                if conn is not None:
                    try:
                        conn.close()
                    except Exception:
                        pass

    revision = compute_local_revision(db_path, is_memory) if readable else ""

    return {
        "service": "UpNext",
        "appVersion": str(app.config.get("APP_VERSION", APP_VERSION)),
        "schemaSignature": compute_schema_signature(),
        "schemaVersion": LATEST_SCHEMA_VERSION,
        "activeDb": app.config.get("ACTIVE_DB"),
        "availableDbs": list_available_databases(data_dir=get_data_dir()),
        "exists": exists,
        "readable": readable,
        "writable": writable,
        "revision": revision,
    }


def probe_remote_server(
    base_url: str,
    local_app: Flask,
    session: Optional[requests.Session] = None,
    api_token: Optional[str] = None,
) -> Dict[str, Any]:
    """Probe a remote UpNext server for reachability, DB permissions, and schema match."""
    local_app_version = str(local_app.config.get("APP_VERSION", APP_VERSION))
    local_schema = compute_schema_signature()
    target = f"{base_url.rstrip('/')}/api/database/handshake"
    headers = {"Accept": "application/json", "Accept-Encoding": "gzip"}
    if api_token:
        headers["Authorization"] = f"Bearer {api_token}"

    try:
        if session is not None:
            resp = session.get(
                target, headers=headers, timeout=(2.5, 5.0), allow_redirects=False
            )
        else:
            resp = requests.get(
                target, headers=headers, timeout=(2.5, 5.0), allow_redirects=False
            )
    except requests.RequestException as exc:
        return {
            "reachable": False,
            "exists": False,
            "readable": False,
            "writable": False,
            "schemaCompatible": False,
            "remoteAppVersion": "",
            "localAppVersion": local_app_version,
            "remoteSchemaSignature": "",
            "localSchemaSignature": local_schema,
            "activeDb": "",
            "availableDbs": [],
            "revision": "",
            "ready": False,
            "message": f"Server unreachable: {exc}",
        }

    if resp.status_code != 200:
        return {
            "reachable": False,
            "exists": False,
            "readable": False,
            "writable": False,
            "schemaCompatible": False,
            "remoteAppVersion": "",
            "localAppVersion": local_app_version,
            "remoteSchemaSignature": "",
            "localSchemaSignature": local_schema,
            "activeDb": "",
            "availableDbs": [],
            "revision": "",
            "ready": False,
            "message": f"Server returned HTTP {resp.status_code}",
        }

    try:
        data = resp.json()
    except ValueError:
        data = None

    if not isinstance(data, dict) or data.get("service") != "UpNext":
        return {
            "reachable": False,
            "exists": False,
            "readable": False,
            "writable": False,
            "schemaCompatible": False,
            "remoteAppVersion": "",
            "localAppVersion": local_app_version,
            "remoteSchemaSignature": "",
            "localSchemaSignature": local_schema,
            "activeDb": "",
            "availableDbs": [],
            "revision": "",
            "ready": False,
            "message": "Target URL is not a compatible UpNext server",
        }

    exists = bool(data.get("exists"))
    readable = bool(data.get("readable"))
    writable = bool(data.get("writable"))
    remote_schema = str(data.get("schemaSignature") or "")
    remote_version = str(data.get("appVersion") or "")
    remote_schema_ver = data.get("schemaVersion")
    schema_ok = bool(remote_schema and remote_schema == local_schema)
    ready = exists and readable and writable and schema_ok

    if not exists:
        message = "Remote database file does not exist"
    elif not readable:
        message = "Remote database is not readable"
    elif not writable:
        message = "Remote database is read-only"
    elif not schema_ok:
        ver_detail = (
            f"schema v{LATEST_SCHEMA_VERSION} vs remote v{remote_schema_ver}"
            if remote_schema_ver is not None
            else f"schema v{LATEST_SCHEMA_VERSION} vs legacy remote"
        )
        sig_detail = f"sig {local_schema} vs {remote_schema or 'none'}"
        message = (
            f"Database schema/version mismatch ({ver_detail}; "
            f"app local {local_app_version}, remote {remote_version or 'unknown'}; "
            f"{sig_detail}). "
            f"Please update both apps to match."
        )
    else:
        message = "Connected: database exists, read/write verified, schema compatible"

    return {
        "reachable": True,
        "exists": exists,
        "readable": readable,
        "writable": writable,
        "schemaCompatible": schema_ok,
        "remoteAppVersion": remote_version,
        "localAppVersion": local_app_version,
        "remoteSchemaSignature": remote_schema,
        "localSchemaSignature": local_schema,
        "remoteSchemaVersion": remote_schema_ver,
        "localSchemaVersion": LATEST_SCHEMA_VERSION,
        "activeDb": str(data.get("activeDb") or ""),
        "availableDbs": list(data.get("availableDbs") or []),
        "revision": str(data.get("revision") or ""),
        "ready": ready,
        "message": message,
    }


def validate_and_select_remote_db(
    base_url: str,
    requested_db: Optional[str],
    local_app: Flask,
    proxy_session: Optional[requests.Session] = None,
    probe_fn=None,
    api_token: Optional[str] = None,
) -> Tuple[Optional[Tuple[Dict[str, Any], str]], Optional[Tuple[str, int]]]:
    """
    Probe a remote UpNext server and switch its active DB when requested.

    Returns ``((probe, active_remote_db), None)`` on success or
    ``(None, (error_message, http_status))`` on failure.
    """
    active_probe = probe_fn or probe_remote_server
    cleaned_db: Optional[str] = None
    if requested_db:
        try:
            cleaned_db = sanitize_db_filename(str(requested_db))
        except ValueError as exc:
            return None, (str(exc), 400)

    def _run_probe():
        if api_token:
            return active_probe(
                base_url, local_app, session=proxy_session, api_token=api_token
            )
        return active_probe(base_url, local_app, session=proxy_session)

    probe = _run_probe()
    if not probe.get("reachable"):
        return None, (probe["message"], 502)
    if not probe.get("schemaCompatible"):
        return None, (probe["message"], 409)
    if (
        not probe.get("exists")
        or not probe.get("readable")
        or not probe.get("writable")
    ):
        return None, (probe["message"], 400)

    target_db = cleaned_db or probe.get("activeDb") or DEFAULT_DB_NAME
    if (
        cleaned_db
        and cleaned_db != probe.get("activeDb")
        and cleaned_db in (probe.get("availableDbs") or [])
    ):
        try:
            sess = proxy_session or requests
            sel_headers = {}
            if api_token:
                sel_headers["Authorization"] = f"Bearer {api_token}"
            sel_resp = sess.post(
                f"{base_url.rstrip('/')}/api/database/select",
                json={"db_name": cleaned_db},
                headers=sel_headers or None,
                timeout=(3.0, 8.0),
                allow_redirects=False,
            )
            if sel_resp.status_code != 200:
                return None, (
                    "Failed to select target database on remote server",
                    502,
                )
            probe = _run_probe()
            if not probe.get("ready"):
                return None, (probe["message"], 400)
        except Exception as exc:
            return None, (f"Failed to switch remote database: {exc}", 502)

    return (probe, target_db), None


class RemoteProxyManager:
    """Manages pooled HTTP forwarding, smart revision-based RAM caching, and write-through."""

    def __init__(self, app: Flask) -> None:
        self.app = app
        self._lock = threading.RLock()
        self._session: Optional[requests.Session] = None
        self._json_cache: "OrderedDict[Tuple[str, str], Tuple[bytes, int, str]]" = (
            OrderedDict()
        )
        self._image_cache: "OrderedDict[Tuple[str, str], Tuple[bytes, str, str]]" = (
            OrderedDict()
        )
        self._image_cache_bytes = 0
        self._known_revision: Optional[str] = None
        self._last_validated_at: float = 0.0
        self._cache_epoch: int = 0

    def get_session(self) -> requests.Session:
        """Return or lazily create the pooled requests.Session."""
        with self._lock:
            if self._session is None:
                self._session = requests.Session()
            return self._session

    def set_session(self, session: requests.Session) -> None:
        """Replace the underlying requests.Session (primarily for testing)."""
        with self._lock:
            if self._session is not None and self._session is not session:
                try:
                    self._session.close()
                except Exception:
                    pass
            self._session = session

    @staticmethod
    def should_proxy_path(path: str) -> bool:
        """Return True if the request path belongs to remote library data/media."""
        if path.startswith("/images/"):
            return True
        if path == "/api/items" or path.startswith("/api/items/"):
            return True
        if path == "/api/tags" or path.startswith("/api/tags/"):
            return True
        if path == "/api/releases" or path.startswith("/api/releases/"):
            return True
        if path == "/api/export" or path.startswith("/api/export/"):
            return True
        if path == "/api/database/schema":
            return True
        if path == "/api/backups" or path.startswith("/api/backups/"):
            return True
        if path == "/api/admin/optimize-images":
            return True
        return False

    def invalidate_data_cache(self, evict_images: bool = False) -> None:
        """Clear cached JSON responses (and optionally images) after a mutation."""
        with self._lock:
            self._cache_epoch += 1
            self._json_cache.clear()
            self._known_revision = None
            self._last_validated_at = 0.0
            if evict_images:
                self._image_cache.clear()
                self._image_cache_bytes = 0

    def close(self) -> None:
        """Clear all caches and close the pooled HTTP session."""
        with self._lock:
            self._cache_epoch += 1
            self._json_cache.clear()
            self._image_cache.clear()
            self._image_cache_bytes = 0
            self._known_revision = None
            self._last_validated_at = 0.0
            if self._session is not None:
                try:
                    self._session.close()
                except Exception:
                    pass
                self._session = None

    def _extract_image_version(self, path: str) -> str:
        """Extract cache-busting ?v= token from query args or inline path."""
        v_arg = request.args.get("v")
        if v_arg:
            return str(v_arg)
        if "?" in path:
            _, tail = path.split("?", 1)
            if "v=" in tail:
                return tail
        return ""

    def _forward_headers(self) -> Dict[str, str]:
        """Build sanitized upstream request headers, injecting remote Bearer token if configured."""
        headers: Dict[str, str] = {"Accept-Encoding": "gzip"}
        for key, value in request.headers.items():
            if key.lower() not in _HOP_BY_HOP_REQUEST_HEADERS:
                headers[key] = value
        token = str(self.app.config.get("REMOTE_SERVER_TOKEN") or "").strip()
        if token and "authorization" not in {k.lower() for k in headers}:
            headers["Authorization"] = f"Bearer {token}"
        return headers

    def _build_flask_response(
        self,
        body: bytes,
        status: int,
        upstream_headers: Any,
        cache_header: Optional[str] = None,
    ) -> Response:
        """Construct a Flask Response preserving safe upstream headers."""
        content_type = (
            upstream_headers.get("Content-Type", "application/octet-stream")
            if upstream_headers
            else "application/octet-stream"
        )
        resp = Response(body, status=status, content_type=content_type)
        if upstream_headers:
            for key, value in upstream_headers.items():
                if (
                    key.lower() not in _HOP_BY_HOP_RESPONSE_HEADERS
                    and key.lower() != "content-type"
                ):
                    resp.headers[key] = value
        if cache_header:
            resp.headers["X-UpNext-Proxy-Cache"] = cache_header
        return resp

    def _fetch_remote_revision(self, remote_url: str) -> Optional[str]:
        """Fetch lightweight revision token from the remote server handshake."""
        headers = {"Accept": "application/json", "Accept-Encoding": "gzip"}
        token = str(self.app.config.get("REMOTE_SERVER_TOKEN") or "").strip()
        if token:
            headers["Authorization"] = f"Bearer {token}"
        try:
            resp = self.get_session().get(
                f"{remote_url}/api/database/handshake",
                headers=headers,
                timeout=(2.0, 4.0),
                allow_redirects=False,
            )
            if resp.status_code == 200:
                data = resp.json()
                if isinstance(data, dict):
                    return str(data.get("revision") or "")
        except Exception:
            return None
        return None

    def _handle_image_get(self, remote_url: str, path: str) -> Response:
        """Serve /images/<id> from LRU RAM cache when versioned, or fetch upstream."""
        version_token = self._extract_image_version(path)
        is_thumb = request.args.get("thumb") == "1"
        if not is_thumb and "?" in path:
            _, tail = path.split("?", 1)
            is_thumb = "thumb=1" in tail.split("&")
        cache_key = (remote_url, path, version_token, is_thumb)

        with self._lock:
            epoch = self._cache_epoch
            cached = self._image_cache.get(cache_key) if version_token else None
            if cached is not None:
                self._image_cache.move_to_end(cache_key)
                body, mime, cache_ctrl = cached
                resp = Response(body, status=200, content_type=mime)
                if cache_ctrl:
                    resp.headers["Cache-Control"] = cache_ctrl
                resp.headers["X-UpNext-Proxy-Cache"] = "HIT"
                return resp

        target = f"{remote_url}{request.full_path.rstrip('?')}"
        try:
            upstream = self.get_session().get(
                target,
                headers=self._forward_headers(),
                timeout=(3.0, 20.0),
                allow_redirects=False,
            )
        except requests.RequestException:
            return _json_error_response("Remote server unreachable", status=502)

        if (
            version_token
            and upstream.status_code == 200
            and len(upstream.content) <= _MAX_SINGLE_IMAGE_BYTES
        ):
            mime = upstream.headers.get("Content-Type", "image/jpeg")
            cache_ctrl = upstream.headers.get(
                "Cache-Control", "public, max-age=31536000, immutable"
            )
            with self._lock:
                if self._cache_epoch == epoch and cache_key not in self._image_cache:
                    while (
                        len(self._image_cache) >= _MAX_IMAGE_CACHE_ITEMS
                        or self._image_cache_bytes + len(upstream.content)
                        > _MAX_IMAGE_CACHE_BYTES
                    ) and self._image_cache:
                        _, (old_body, _, _) = self._image_cache.popitem(last=False)
                        self._image_cache_bytes -= len(old_body)
                    self._image_cache[cache_key] = (
                        upstream.content,
                        mime,
                        cache_ctrl,
                    )
                    self._image_cache_bytes += len(upstream.content)

        return self._build_flask_response(
            upstream.content,
            upstream.status_code,
            upstream.headers,
            cache_header="MISS",
        )

    def _handle_cacheable_json_get(self, remote_url: str, path: str) -> Response:
        """Serve cacheable JSON endpoints using TTL + revision handshake revalidation."""
        query_str = request.query_string.decode("utf-8", errors="ignore")
        remote_db = str(self.app.config.get("ACTIVE_DB") or "")
        cache_key = (remote_url, remote_db, path, query_str)
        now = time.monotonic()

        with self._lock:
            cached = self._json_cache.get(cache_key)
            if cached is not None:
                self._json_cache.move_to_end(cache_key)
            known_rev = self._known_revision
            epoch = self._cache_epoch
            within_ttl = (now - self._last_validated_at) < _VALIDATION_TTL_SECONDS

        if cached is not None and known_rev and within_ttl:
            body, status, content_type, etag = cached
            resp = Response(body, status=status, content_type=content_type)
            if etag:
                resp.headers["ETag"] = etag
            resp.headers["X-UpNext-Proxy-Cache"] = "HIT"
            return resp

        if cached is not None and known_rev:
            remote_rev = self._fetch_remote_revision(remote_url)
            if remote_rev and remote_rev == known_rev:
                with self._lock:
                    if self._cache_epoch == epoch:
                        self._last_validated_at = time.monotonic()
                body, status, content_type, etag = cached
                resp = Response(body, status=status, content_type=content_type)
                if etag:
                    resp.headers["ETag"] = etag
                resp.headers["X-UpNext-Proxy-Cache"] = "REVALIDATED"
                return resp
            with self._lock:
                if self._cache_epoch == epoch:
                    self._json_cache.clear()
                    self._known_revision = remote_rev
                    self._last_validated_at = time.monotonic()

        target = f"{remote_url}{request.full_path.rstrip('?')}"
        try:
            upstream = self.get_session().get(
                target,
                headers=self._forward_headers(),
                timeout=(3.0, 20.0),
                allow_redirects=False,
            )
        except requests.RequestException:
            return _json_error_response("Remote server unreachable", status=502)

        if upstream.status_code == 200:
            content_type = upstream.headers.get("Content-Type", "application/json")
            etag = upstream.headers.get("ETag", "")
            fetched_rev: Optional[str] = None
            with self._lock:
                needs_rev = not self._known_revision and self._cache_epoch == epoch
            if needs_rev:
                fetched_rev = self._fetch_remote_revision(remote_url)
            with self._lock:
                if self._cache_epoch == epoch:
                    if not self._known_revision and fetched_rev:
                        self._known_revision = fetched_rev
                    self._last_validated_at = time.monotonic()
                    self._json_cache[cache_key] = (
                        upstream.content,
                        upstream.status_code,
                        content_type,
                        etag,
                    )
                    self._json_cache.move_to_end(cache_key)
                    while len(self._json_cache) > _MAX_JSON_CACHE_ITEMS:
                        self._json_cache.popitem(last=False)

        return self._build_flask_response(
            upstream.content,
            upstream.status_code,
            upstream.headers,
            cache_header="MISS",
        )

    def handle_request(self) -> Optional[Response]:
        """Proxy eligible requests when remote mode is active; return None otherwise."""
        if self.app.config.get("ACTIVE_SOURCE_TYPE") != "remote":
            return None
        remote_url = str(self.app.config.get("REMOTE_SERVER_URL") or "").rstrip("/")
        if not remote_url:
            return None

        path = request.path
        if not self.should_proxy_path(path):
            return None

        if request.method == "GET":
            if path.startswith("/images/"):
                return self._handle_image_get(remote_url, path)
            if path in _CACHEABLE_JSON_PATHS:
                return self._handle_cacheable_json_get(remote_url, path)

            target = f"{remote_url}{request.full_path.rstrip('?')}"
            try:
                upstream = self.get_session().get(
                    target,
                    headers=self._forward_headers(),
                    timeout=(3.0, 60.0),
                    allow_redirects=False,
                )
            except requests.RequestException:
                return _json_error_response("Remote server unreachable", status=502)
            return self._build_flask_response(
                upstream.content, upstream.status_code, upstream.headers
            )

        # Immediate synchronous write-through for mutations
        target = f"{remote_url}{request.full_path.rstrip('?')}"
        raw_body = request.get_data(cache=False)

        if path == "/api/admin/optimize-images":
            try:
                upstream = self.get_session().request(
                    method=request.method,
                    url=target,
                    data=raw_body,
                    headers=self._forward_headers(),
                    stream=True,
                    timeout=(3.0, 120.0),
                    allow_redirects=False,
                )
            except requests.RequestException:
                return _json_error_response("Remote server unreachable", status=502)

            def _stream_sse():
                try:
                    for chunk in upstream.iter_content(chunk_size=None):
                        if chunk:
                            yield chunk
                finally:
                    upstream.close()
                    self.invalidate_data_cache(evict_images=True)

            return Response(
                stream_with_context(_stream_sse()),
                status=upstream.status_code,
                content_type=upstream.headers.get("Content-Type", "text/event-stream"),
            )

        try:
            upstream = self.get_session().request(
                method=request.method,
                url=target,
                data=raw_body,
                headers=self._forward_headers(),
                timeout=(3.0, 30.0),
                allow_redirects=False,
            )
        except requests.RequestException:
            return _json_error_response("Remote server unreachable", status=502)

        self.invalidate_data_cache(
            evict_images=(
                path.startswith("/api/items") or path == "/api/backups/restore"
            )
        )
        return self._build_flask_response(
            upstream.content, upstream.status_code, upstream.headers
        )
