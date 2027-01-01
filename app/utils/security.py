"""Security helpers for path sanitization, SSRF-safe HTTP fetching, auth, and Flask hooks."""

import collections
import functools
import hmac
import io
import ipaddress
import os
import re
import socket
import threading
import time
from typing import Deque, Dict, Optional, Tuple, Union
from urllib.parse import urljoin, urlparse, urlsplit

import requests
from flask import Flask, current_app, has_app_context, jsonify, request
from PIL import Image

from app.utils.constants import APP_VERSION, LOCALHOST_HOSTS
from app.utils.image_processor import SAFE_INPUT_FORMATS

IPAddress = Union[ipaddress.IPv4Address, ipaddress.IPv6Address]

ALLOWED_IMAGE_MIMES = frozenset(
    {
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif",
        "image/avif",
    }
)

_PIL_FORMAT_TO_MIME = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp",
    "GIF": "image/gif",
    "AVIF": "image/avif",
}

_WINDOWS_RESERVED_NAMES = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }
)

_DB_STEM_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_SAFE_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_FORWARDED_FOR_RE = re.compile(r"for\s*=\s*\"?\[?([^;\",\]]+)", re.I)

_RATE_LOCK = threading.Lock()
_RATE_BUCKETS: Dict[str, Deque[float]] = {}


def check_rate_limit(bucket: str, limit: int, window_seconds: float = 60.0) -> bool:
    """Return True if request is within sliding-window rate limit, False if throttled."""
    now = time.monotonic()
    cutoff = now - window_seconds
    with _RATE_LOCK:
        dq = _RATE_BUCKETS.get(bucket)
        if dq is None:
            dq = collections.deque()
            _RATE_BUCKETS[bucket] = dq
        while dq and dq[0] < cutoff:
            dq.popleft()
        if len(dq) >= limit:
            return False
        dq.append(now)
        return True


def sanitize_db_filename(name: str) -> str:
    """
    Validate and normalize a database filename to ``<stem>.db``.

    Rejects empty strings, path separators, traversal tokens, control characters,
    and Windows reserved device names.
    """
    if not isinstance(name, str):
        raise ValueError("Database name must be a string")

    raw = name.strip()
    if not raw or "/" in raw or "\\" in raw or ".." in raw:
        raise ValueError("Invalid database name")

    if any(ord(ch) < 32 for ch in raw):
        raise ValueError("Invalid characters in database name")

    stem = raw[:-3] if raw.lower().endswith(".db") else raw
    if not _DB_STEM_PATTERN.fullmatch(stem):
        raise ValueError(
            "Database name may only contain letters, numbers, underscores, and hyphens"
        )

    if stem.upper() in _WINDOWS_RESERVED_NAMES:
        raise ValueError("Database name uses a reserved system identifier")

    return f"{stem}.db"


def sanitize_external_id(external_id: str) -> str:
    """Validate an external provider identifier before interpolating it into URL paths."""
    if not isinstance(external_id, str):
        raise ValueError("External ID must be a string")
    cleaned = external_id.strip()
    if not _SAFE_ID_PATTERN.fullmatch(cleaned):
        raise ValueError("Invalid external identifier")
    return cleaned


def ensure_within_directory(target_path: str, base_dir: str) -> str:
    """
    Resolve symlinks and verify ``target_path`` stays strictly inside ``base_dir``.

    Returns the canonical resolved target path.
    """
    real_base = os.path.realpath(base_dir)
    real_target = os.path.realpath(target_path)
    try:
        common = os.path.commonpath([real_base, real_target])
    except ValueError as exc:
        raise ValueError("Path escapes allowed base directory") from exc
    if common != real_base:
        raise ValueError("Path escapes allowed base directory")
    return real_target


def _is_forbidden_ip(ip_obj: IPAddress) -> bool:
    """Return True if an IP address is non-global (blocks loopback, RFC1918, CGNAT/Tailscale, etc.)."""
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped
    return (
        not ip_obj.is_global
        or ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_public_http_url(url: str) -> str:
    """
    Validate that ``url`` is an ``http`` or ``https`` URL resolving only to globally routable IPs.

    Protects against SSRF targeting loopback, private LAN, Tailscale/CGNAT (100.64.0.0/10),
    IPv4-mapped IPv6, and cloud metadata endpoints.
    """
    if not isinstance(url, str):
        raise ValueError("URL must be a string")

    cleaned = url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Only valid http/https URLs are allowed")
    if parsed.username or parsed.password:
        raise ValueError("Embedded credentials in URL are not permitted")

    hostname = parsed.hostname
    if hostname.lower() in LOCALHOST_HOSTS:
        raise ValueError("Localhost URLs are not permitted")

    try:
        ip_literal = ipaddress.ip_address(hostname)
    except ValueError:
        ip_literal = None

    if ip_literal is not None:
        if _is_forbidden_ip(ip_literal):
            raise ValueError("Private or reserved IP addresses are not permitted")
        return cleaned

    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    try:
        addr_info = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve host: {hostname}") from exc

    if not addr_info:
        raise ValueError(f"No DNS records resolved for host: {hostname}")

    for _family, _socktype, _proto, _canonname, sockaddr in addr_info:
        ip_str = sockaddr[0].split("%")[0]
        resolved_ip = ipaddress.ip_address(ip_str)
        if _is_forbidden_ip(resolved_ip):
            raise ValueError("URL resolves to a non-public IP address")

    return cleaned


def fetch_safe_external_image(
    url: str,
    max_bytes: int = 15 * 1024 * 1024,
    timeout: int = 10,
    max_redirects: int = 3,
) -> Tuple[bytes, str]:
    """
    Safely download a raster image from a public HTTP(S) URL.

    Validates every redirect target against SSRF, bypasses ambient proxy env vars,
    enforces a byte ceiling, and verifies the payload decodes as a permitted raster image.
    """
    current_url = validate_public_http_url(url)
    headers = {"User-Agent": f"UpNext/{APP_VERSION}"}
    no_proxies = {"http": None, "https": None}

    for _ in range(max_redirects + 1):
        with requests.get(
            current_url,
            stream=True,
            timeout=timeout,
            allow_redirects=False,
            headers=headers,
            proxies=no_proxies,
        ) as resp:
            if resp.status_code in (301, 302, 303, 307, 308):
                location = resp.headers.get("Location")
                if not location:
                    raise ValueError("Redirect response missing Location header")
                current_url = validate_public_http_url(urljoin(current_url, location))
                continue

            resp.raise_for_status()

            content_length = resp.headers.get("Content-Length")
            if content_length:
                try:
                    parsed_length = int(content_length)
                except ValueError:
                    parsed_length = None
                if parsed_length is not None and parsed_length > max_bytes:
                    raise ValueError("Remote image exceeds maximum allowed size")

            buffer = io.BytesIO()
            total = 0
            for chunk in resp.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                total += len(chunk)
                if total > max_bytes:
                    raise ValueError("Remote image exceeds maximum allowed size")
                buffer.write(chunk)

            raw_bytes = buffer.getvalue()
            break
    else:
        raise ValueError("Too many redirects while fetching image")

    try:
        with Image.open(io.BytesIO(raw_bytes), formats=SAFE_INPUT_FORMATS) as img:
            img_format = (img.format or "").upper()
            if img.width * img.height > 40_000_000:
                raise ValueError("Image dimensions exceed maximum allowed size")
            img.verify()
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Downloaded content is not a valid raster image") from exc

    mime_type = _PIL_FORMAT_TO_MIME.get(img_format)
    if not mime_type or mime_type not in ALLOWED_IMAGE_MIMES:
        raise ValueError(f"Unsupported image format: {img_format or 'unknown'}")

    return raw_bytes, mime_type


def _is_loopback_addr(raw_addr: str) -> bool:
    """Return True if ``raw_addr`` is a loopback IP or IPv4-mapped IPv6 loopback."""
    addr = (raw_addr or "").strip().lower().strip("[]")
    if not addr:
        return False
    if addr in LOCALHOST_HOSTS:
        return True
    try:
        ip_obj = ipaddress.ip_address(addr.split("%")[0])
        if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
            ip_obj = ip_obj.ipv4_mapped
        return ip_obj.is_loopback
    except ValueError:
        return False


def is_local_client_request() -> bool:
    """Return True when the request originates directly from loopback (not proxied)."""
    if os.environ.get("UPNEXT_PUBLIC_DEMO") == "1":
        return False
    if has_app_context() and current_app.config.get("TESTING"):
        return True
    remote_addr = (request.remote_addr or "").strip()
    if not _is_loopback_addr(remote_addr):
        return False
    xff = (request.headers.get("X-Forwarded-For") or "").strip()
    if xff:
        hops = [hop.strip() for hop in xff.split(",") if hop.strip()]
        if not hops or any(not _is_loopback_addr(hop) for hop in hops):
            return False
    for single_hdr in ("X-Real-IP", "CF-Connecting-IP", "True-Client-IP"):
        val = (request.headers.get(single_hdr) or "").strip()
        if val and not _is_loopback_addr(val):
            return False
    forwarded = (request.headers.get("Forwarded") or "").strip()
    if forwarded:
        matches = _FORWARDED_FOR_RE.findall(forwarded)
        if not matches or any(not _is_loopback_addr(m) for m in matches):
            return False
    return True


def get_configured_api_token() -> str:
    """Return the active remote API Bearer token from ``UPNEXT_API_TOKEN`` if set."""
    return (os.environ.get("UPNEXT_API_TOKEN") or "").strip()


def has_valid_bearer_token() -> bool:
    """Return True if the request carries a valid ``Authorization: Bearer <token>``."""
    expected = get_configured_api_token()
    if not expected:
        return False
    auth = (request.headers.get("Authorization") or "").strip()
    if not auth.lower().startswith("bearer "):
        return False
    provided = auth[7:].strip()
    if not provided:
        return False
    return hmac.compare_digest(provided, expected)


def require_local_client(
    message: str = "Action is only allowed from localhost", use_error_key: bool = False
):
    """Decorator rejecting non-local or public-demo requests with HTTP 403."""

    def decorator(view_func):
        @functools.wraps(view_func)
        def wrapper(*args, **kwargs):
            if not is_local_client_request():
                payload = (
                    {"error": message}
                    if use_error_key
                    else {"status": "error", "message": message}
                )
                return jsonify(payload), 403
            return view_func(*args, **kwargs)

        return wrapper

    return decorator


def require_local_or_token(
    message: str = "Action requires localhost access or a valid API token",
    use_error_key: bool = False,
):
    """Decorator allowing either direct localhost clients or valid Bearer token holders."""

    def decorator(view_func):
        @functools.wraps(view_func)
        def wrapper(*args, **kwargs):
            if os.environ.get("UPNEXT_PUBLIC_DEMO") == "1":
                payload = (
                    {"error": message}
                    if use_error_key
                    else {"status": "error", "message": message}
                )
                return jsonify(payload), 403
            if is_local_client_request() or has_valid_bearer_token():
                return view_func(*args, **kwargs)
            payload = (
                {"error": message}
                if use_error_key
                else {"status": "error", "message": message}
            )
            return jsonify(payload), 403

        return wrapper

    return decorator


def _parse_host_port(
    host_header: str, default_scheme: str = "http"
) -> Tuple[str, Optional[int]]:
    """Extract normalized lowercase hostname and explicit port from a Host header (IPv6-safe)."""
    raw = (host_header or "").strip()
    if not raw:
        return "", None
    try:
        parsed = urlsplit(f"{default_scheme}://{raw}")
        return (parsed.hostname or "").lower(), parsed.port
    except ValueError:
        return "", None


def _default_port_for_scheme(scheme: str) -> int:
    return 443 if (scheme or "").lower() == "https" else 80


def _is_trusted_origin(header_value: Optional[str]) -> bool:
    """Return True if an Origin or Referer header matches the active host/port or trusted proxy."""
    if not header_value:
        return True
    try:
        parsed = urlsplit(header_value)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return False
        origin_host = parsed.hostname.lower()
        origin_port = parsed.port
    except ValueError:
        return False

    origin_eff_port = (
        origin_port
        if origin_port is not None
        else _default_port_for_scheme(parsed.scheme)
    )
    req_host, req_port = _parse_host_port(request.host, request.scheme)
    req_eff_port = (
        req_port if req_port is not None else _default_port_for_scheme(request.scheme)
    )
    is_testing = bool(has_app_context() and current_app.config.get("TESTING"))

    # Check trusted reverse-proxy host (e.g., Tailscale Serve / Caddy / Nginx)
    remote_addr = (request.remote_addr or "").strip()
    is_loopback_peer = _is_loopback_addr(remote_addr)
    trust_proxy = bool(
        os.environ.get("UPNEXT_TRUST_PROXY") == "1"
        or (has_app_context() and current_app.config.get("TRUST_PROXY_HEADERS"))
        or is_loopback_peer
    )
    if trust_proxy:
        forwarded_raw = (
            (request.headers.get("X-Forwarded-Host") or "").split(",")[0].strip()
        )
        fwd_proto = (
            (request.headers.get("X-Forwarded-Proto") or parsed.scheme)
            .split(",")[0]
            .strip()
            .lower()
        )
        fwd_host, fwd_port = _parse_host_port(forwarded_raw, fwd_proto or "http")
        if fwd_host and origin_host == fwd_host:
            if fwd_port is not None:
                fwd_eff_port = fwd_port
            else:
                raw_fwd_port = (
                    (request.headers.get("X-Forwarded-Port") or "")
                    .split(",")[0]
                    .strip()
                )
                try:
                    parsed_fwd_port = int(raw_fwd_port)
                except ValueError:
                    parsed_fwd_port = 0
                if 1 <= parsed_fwd_port <= 65535:
                    fwd_eff_port = parsed_fwd_port
                else:
                    fwd_eff_port = _default_port_for_scheme(fwd_proto or parsed.scheme)
            if origin_eff_port == fwd_eff_port:
                return True

    # Direct host match (strict effective port equality; TESTING allows portless test_client Host)
    if req_host and origin_host == req_host:
        if req_port is None and is_testing:
            return True
        return origin_eff_port == req_eff_port

    # Loopback alias match (localhost <-> 127.0.0.1 <-> ::1) ONLY on matching effective port
    if origin_host in LOCALHOST_HOSTS and req_host in LOCALHOST_HOSTS:
        if req_port is None and is_testing:
            return True
        return origin_eff_port == req_eff_port

    return False


def register_security_hooks(app: Flask) -> None:
    """Register demo lockdown, optional Bearer token auth, CSRF guards, and security headers."""

    @app.before_request
    def enforce_demo_auth_and_csrf():
        path = request.path

        # 1. Server-side lockdown for public demo deployments
        if os.environ.get("UPNEXT_PUBLIC_DEMO") == "1":
            if path == "/api/system/check_update":
                current_version = str(
                    current_app.config.get("APP_VERSION", APP_VERSION)
                )
                return (
                    jsonify(
                        {
                            "current_version": current_version,
                            "latest_version": current_version,
                            "update_available": False,
                            "demo": True,
                        }
                    ),
                    200,
                )
            if path == "/api/proxy/image":
                return (
                    jsonify({"error": "Image proxy is disabled in public demo mode"}),
                    403,
                )
            if (
                path.startswith("/api/external/")
                or path.startswith("/api/backups/")
                or path in ("/api/database/schema", "/api/database/handshake")
                or path == "/api/export"
                or path.startswith("/api/export/")
                or path == "/quick_add"
            ):
                return (
                    jsonify(
                        {
                            "status": "error",
                            "error": "Disabled in public demo mode",
                            "message": "Disabled in public demo mode",
                        }
                    ),
                    403,
                )
            if path.startswith("/api/") and request.method in (
                "POST",
                "PUT",
                "PATCH",
                "DELETE",
            ):
                return (
                    jsonify(
                        {
                            "status": "error",
                            "error": "Public demo is read-only",
                            "message": "Public demo is read-only",
                        }
                    ),
                    403,
                )

        # 2. Optional Bearer token enforcement for non-local clients when UPNEXT_API_TOKEN is set
        if (
            get_configured_api_token()
            and (path.startswith("/api/") or path.startswith("/images/"))
            and not is_local_client_request()
        ):
            if not has_valid_bearer_token():
                return (
                    jsonify(
                        {
                            "status": "error",
                            "error": "Unauthorized: valid Bearer token required",
                            "message": "Unauthorized: valid Bearer token required",
                        }
                    ),
                    401,
                )

        # 3. Same-origin CSRF enforcement for mutations (Bearer-authenticated API clients exempt)
        if (
            request.method in ("POST", "PUT", "PATCH", "DELETE")
            and not has_valid_bearer_token()
        ):
            sec_fetch_site = (
                (request.headers.get("Sec-Fetch-Site") or "").strip().lower()
            )
            if sec_fetch_site == "cross-site":
                return jsonify({"error": "Cross-site request rejected"}), 403

            origin = request.headers.get("Origin")
            referer = request.headers.get("Referer")
            if origin and not _is_trusted_origin(origin):
                return jsonify({"error": "Cross-origin mutation rejected"}), 403
            if not origin and referer and not _is_trusted_origin(referer):
                return jsonify({"error": "Cross-site referer rejected"}), 403
        return None

    @app.after_request
    def apply_security_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault(
            "Referrer-Policy", "strict-origin-when-cross-origin"
        )
        return response
