"""Security helpers for path sanitization, SSRF-safe HTTP fetching, and Flask hooks."""

import functools
import io
import ipaddress
import os
import re
import socket
from typing import Optional, Tuple
from urllib.parse import urljoin, urlparse

import requests
from flask import Flask, current_app, has_app_context, jsonify, request
from PIL import Image

from app.utils.constants import APP_VERSION, LOCALHOST_HOSTS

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
    if os.path.commonpath([real_base, real_target]) != real_base:
        raise ValueError("Path escapes allowed base directory")
    return real_target


def _is_forbidden_ip(ip_obj: ipaddress._BaseAddress) -> bool:
    """Return True if an IP address belongs to a non-public or special range."""
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_public_http_url(url: str) -> str:
    """
    Validate that ``url`` is an ``http`` or ``https`` URL resolving only to public IPs.

    Protects against SSRF targeting loopback, private LAN, or cloud metadata endpoints.
    """
    if not isinstance(url, str):
        raise ValueError("URL must be a string")

    cleaned = url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Only valid http/https URLs are allowed")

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

    Validates every redirect target against SSRF, enforces a byte ceiling,
    and verifies the payload decodes as a permitted raster image format.
    """
    current_url = validate_public_http_url(url)
    headers = {"User-Agent": f"UpNext/{APP_VERSION}"}

    for _ in range(max_redirects + 1):
        with requests.get(
            current_url,
            stream=True,
            timeout=timeout,
            allow_redirects=False,
            headers=headers,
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
        with Image.open(io.BytesIO(raw_bytes)) as img:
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


def is_local_client_request() -> bool:
    """Return True when the request originates directly from loopback (not proxied)."""
    if os.environ.get("UPNEXT_PUBLIC_DEMO") == "1":
        return False
    if has_app_context() and current_app.config.get("TESTING"):
        return True
    remote_addr = (request.remote_addr or "").strip().lower()
    if remote_addr not in LOCALHOST_HOSTS:
        return False
    xff = (request.headers.get("X-Forwarded-For") or "").strip()
    if xff:
        hops = [hop.strip().lower() for hop in xff.split(",") if hop.strip()]
        if not hops or any(hop not in LOCALHOST_HOSTS for hop in hops):
            return False
    xri = (request.headers.get("X-Real-IP") or "").strip().lower()
    if xri and xri not in LOCALHOST_HOSTS:
        return False
    return True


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


def _is_trusted_origin(header_value: Optional[str]) -> bool:
    """Return True if an Origin or Referer header matches localhost or the active host."""
    if not header_value:
        return True
    parsed = urlparse(header_value)
    host = (parsed.hostname or "").lower()
    request_host = request.host.split(":")[0].lower()
    remote_addr = (request.remote_addr or "").strip().lower()
    is_loopback_peer = remote_addr in LOCALHOST_HOSTS
    trust_proxy = bool(
        is_loopback_peer
        or (has_app_context() and current_app.config.get("TRUST_PROXY_HEADERS"))
    )
    forwarded_host = ""
    if trust_proxy:
        forwarded_raw = (
            (request.headers.get("X-Forwarded-Host") or "").split(",")[0].strip()
        )
        forwarded_host = forwarded_raw.split(":")[0].lower() if forwarded_raw else ""
    return (
        host in LOCALHOST_HOSTS
        or (bool(request_host) and host == request_host)
        or (bool(forwarded_host) and host == forwarded_host)
    )


def register_security_hooks(app: Flask) -> None:
    """Register localhost CSRF Origin/Referer guards and defensive response headers."""

    @app.before_request
    def verify_same_origin_for_mutations():
        if request.method in ("POST", "PUT", "PATCH", "DELETE"):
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
