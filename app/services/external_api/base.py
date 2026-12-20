"""Shared base class and HTTP/normalization utilities for external metadata clients."""

import html
import logging
import re
import time
from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional

import requests

from app.utils.constants import APP_VERSION

logger = logging.getLogger(__name__)

_TAG_RE = re.compile(r"<[^>]+>")
_WHITESPACE_RE = re.compile(r"[ \t]+")
_SECRET_QUERY_RE = re.compile(r"([?&](?:api_key|key)=)[^&\s]+", re.I)
_YEAR_RE = re.compile(r"\b(\d{4})\b")
_DATE_YMD_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
_DATE_YM_RE = re.compile(r"\d{4}-\d{2}")
_DATE_Y_RE = re.compile(r"\d{4}")


def pace_rate_limit(lock, last_ts_box: List[float], min_interval: float) -> None:
    """Reserve the next request slot without holding ``lock`` while sleeping."""
    with lock:
        now = time.monotonic()
        wait = max(0.0, (last_ts_box[0] + min_interval) - now)
        last_ts_box[0] = now + wait
    if wait > 0:
        time.sleep(wait)


def safe_int(raw: Any) -> Optional[int]:
    """Convert ``raw`` to ``int`` safely, returning ``None`` on invalid input."""
    if raw is None or isinstance(raw, bool):
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


class BaseAPIClient(ABC):
    """Abstract base class providing pooled HTTP requests and common sanitization helpers."""

    DEFAULT_TIMEOUT = 10

    def __init__(self) -> None:
        self.session = requests.Session()
        self.session.headers.update({"User-Agent": f"UpNext/{APP_VERSION}"})

    def close(self) -> None:
        """Close the underlying pooled HTTP session."""
        self.session.close()

    @abstractmethod
    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search for media items."""

    @abstractmethod
    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full normalized metadata for an item by external ID."""

    @staticmethod
    def clean_html(text: Optional[str]) -> str:
        """Strip HTML tags, unescape entities, and normalize whitespace."""
        if not text:
            return ""
        stripped = _TAG_RE.sub(" ", str(text))
        unescaped = html.unescape(stripped)
        return _WHITESPACE_RE.sub(" ", unescaped).strip()

    @staticmethod
    def truncate_preview(text: Optional[str], limit: int = 200) -> str:
        """Clean and truncate description text for search result previews."""
        cleaned = BaseAPIClient.clean_html(text)
        if len(cleaned) <= limit:
            return cleaned
        return cleaned[:limit].rstrip() + "..."

    @staticmethod
    def extract_year(raw: Any) -> Optional[int]:
        """Extract a 4-digit year integer from a string or integer value."""
        if raw is None:
            return None
        match = _YEAR_RE.search(str(raw))
        return int(match.group(1)) if match else None

    @staticmethod
    def normalize_date(raw: Any) -> Optional[str]:
        """Normalize partial date strings (YYYY, YYYY-MM, YYYY-MM-DD) to YYYY-MM-DD."""
        if not raw:
            return None
        cleaned = str(raw).strip()
        if _DATE_YMD_RE.fullmatch(cleaned):
            return cleaned
        if _DATE_YM_RE.fullmatch(cleaned):
            return f"{cleaned}-01"
        if _DATE_Y_RE.fullmatch(cleaned):
            return f"{cleaned}-01-01"
        year = BaseAPIClient.extract_year(cleaned)
        return f"{year}-01-01" if year else None

    @staticmethod
    def redact_secrets(message: object) -> str:
        """Redact query-string API secrets before writing exceptions to logs."""
        return _SECRET_QUERY_RE.sub(r"\1[REDACTED]", str(message))

    def request_json(
        self,
        method: str,
        url: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        json_body: Optional[Dict[str, Any]] = None,
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[int] = None,
    ) -> Optional[Any]:
        """Execute an HTTP request with single-retry HTTP 429 backoff and secret-safe logs."""
        req_timeout = timeout if timeout is not None else self.DEFAULT_TIMEOUT
        for attempt in range(2):
            try:
                response = self.session.request(
                    method=method,
                    url=url,
                    params=dict(params) if params is not None else None,
                    json=json_body,
                    headers=headers,
                    timeout=req_timeout,
                )
                if response.status_code == 429 and attempt == 0:
                    retry_after = response.headers.get("Retry-After", "1")
                    try:
                        delay = min(5.0, max(0.5, float(retry_after)))
                    except ValueError:
                        delay = 1.0
                    time.sleep(delay)
                    continue
                response.raise_for_status()
                return response.json()
            except Exception as exc:
                logger.error(
                    "%s request failed: %s",
                    type(self).__name__,
                    self.redact_secrets(exc),
                )
                return None
        return None
