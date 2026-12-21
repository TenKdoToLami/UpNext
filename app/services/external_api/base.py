"""Shared base class and HTTP/normalization utilities for external metadata clients."""

import datetime
import html
import logging
import re
import threading
import time
from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional, Tuple

import requests

from app.utils.constants import APP_VERSION

logger = logging.getLogger(__name__)

_BR_RE = re.compile(r"<\s*br\s*/?\s*>", re.I)
_BLOCK_END_RE = re.compile(r"</\s*(?:p|div|li|h[1-6])\s*>", re.I)
_TAG_RE = re.compile(r"<[^>]+>")
_WHITESPACE_RE = re.compile(r"[ \t]+")
_MULTI_NL_RE = re.compile(r"\n{3,}")
_SECRET_QUERY_RE = re.compile(r"([?&](?:api_key|key)=)[^&\s]+", re.I)
_YEAR_RE = re.compile(r"\b(\d{4})\b")
_DATE_YMD_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})")
_DATE_YM_RE = re.compile(r"(\d{4})-(\d{2})")
_DATE_Y_RE = re.compile(r"(\d{4})")
_MONTH_NAME_DATE_RE = re.compile(
    r"\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})\b|\b(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4})\b"
)
_MONTH_NAME_MAP = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}
_RETRYABLE_STATUSES = frozenset({429, 502, 503, 504})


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


def _is_valid_date(year: int, month: int, day: int) -> bool:
    """Return True if ``(year, month, day)`` is a valid Gregorian calendar date."""
    try:
        datetime.date(year, month, day)
        return True
    except ValueError:
        return False


class BaseAPIClient(ABC):
    """Abstract base class providing thread-safe pooled HTTP requests and normalization helpers."""

    DEFAULT_TIMEOUT = 10

    def __init__(self) -> None:
        self._local = threading.local()
        self._sessions_lock = threading.Lock()
        self._sessions: List[requests.Session] = []
        self.last_error: Optional[str] = None

    @property
    def session(self) -> requests.Session:
        """Return a thread-local ``requests.Session`` for safe concurrent access."""
        sess = getattr(self._local, "session", None)
        if sess is None:
            sess = requests.Session()
            sess.headers.update({"User-Agent": f"UpNext/{APP_VERSION}"})
            self._local.session = sess
            with self._sessions_lock:
                self._sessions.append(sess)
        return sess

    def close(self) -> None:
        """Close all thread-local HTTP sessions created by this client."""
        with self._sessions_lock:
            sessions = list(self._sessions)
            self._sessions.clear()
        for sess in sessions:
            try:
                sess.close()
            except Exception:
                pass
        if hasattr(self._local, "session"):
            delattr(self._local, "session")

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
        """Strip HTML tags while preserving paragraph breaks and unescaping entities."""
        if not text:
            return ""
        raw = str(text)
        raw = _BR_RE.sub("\n", raw)
        raw = _BLOCK_END_RE.sub("\n", raw)
        stripped = _TAG_RE.sub(" ", raw)
        unescaped = html.unescape(stripped)
        lines = [
            _WHITESPACE_RE.sub(" ", line).strip() for line in unescaped.splitlines()
        ]
        joined = "\n".join(lines).strip()
        return _MULTI_NL_RE.sub("\n\n", joined)

    @staticmethod
    def truncate_preview(text: Optional[str], limit: int = 200) -> str:
        """Clean and truncate description text for search result previews."""
        cleaned = _WHITESPACE_RE.sub(
            " ", BaseAPIClient.clean_html(text).replace("\n", " ")
        ).strip()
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
    def normalize_date_with_precision(raw: Any) -> Tuple[Optional[str], str]:
        """Normalize partial or human date strings to ``(YYYY-MM-DD, precision)``."""
        if not raw:
            return None, ""
        cleaned = str(raw).strip()
        if "T" in cleaned:
            cleaned = cleaned.split("T", 1)[0].strip()

        m_ymd = _DATE_YMD_RE.fullmatch(cleaned)
        if m_ymd:
            y, m, d = int(m_ymd.group(1)), int(m_ymd.group(2)), int(m_ymd.group(3))
            if _is_valid_date(y, m, d):
                return f"{y:04d}-{m:02d}-{d:02d}", "day"
            return None, ""

        m_ym = _DATE_YM_RE.fullmatch(cleaned)
        if m_ym:
            y, m = int(m_ym.group(1)), int(m_ym.group(2))
            if _is_valid_date(y, m, 1):
                return f"{y:04d}-{m:02d}-01", "month"
            return None, ""

        m_y = _DATE_Y_RE.fullmatch(cleaned)
        if m_y:
            y = int(m_y.group(1))
            if 1000 <= y <= 2999:
                return f"{y:04d}-01-01", "year"
            return None, ""

        m_named = _MONTH_NAME_DATE_RE.search(cleaned)
        if m_named:
            if m_named.group(1):
                mon_name, day_s, year_s = (
                    m_named.group(1),
                    m_named.group(2),
                    m_named.group(3),
                )
            else:
                day_s, mon_name, year_s = (
                    m_named.group(4),
                    m_named.group(5),
                    m_named.group(6),
                )
            mon = _MONTH_NAME_MAP.get(mon_name.lower())
            if mon:
                y, d = int(year_s), int(day_s)
                if _is_valid_date(y, mon, d):
                    return f"{y:04d}-{mon:02d}-{d:02d}", "day"

        year = BaseAPIClient.extract_year(cleaned)
        if year and 1000 <= year <= 2999:
            return f"{year:04d}-01-01", "year"
        return None, ""

    @staticmethod
    def normalize_date(raw: Any) -> Optional[str]:
        """Normalize partial date strings (YYYY, YYYY-MM, YYYY-MM-DD) to YYYY-MM-DD."""
        iso_date, _ = BaseAPIClient.normalize_date_with_precision(raw)
        return iso_date

    @staticmethod
    def redact_secrets(message: object) -> str:
        """Redact query-string API secrets before writing exceptions to logs."""
        return _SECRET_QUERY_RE.sub(r"\1[REDACTED]", str(message))

    def _perform_request(
        self,
        method: str,
        url: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        json_body: Optional[Dict[str, Any]] = None,
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[int] = None,
    ) -> Optional[requests.Response]:
        """Execute an HTTP request with retry backoff on transient 429/5xx responses."""
        self.last_error = None
        req_timeout = timeout if timeout is not None else self.DEFAULT_TIMEOUT
        for attempt in range(3):
            try:
                response = self.session.request(
                    method=method,
                    url=url,
                    params=dict(params) if params is not None else None,
                    json=json_body,
                    headers=headers,
                    timeout=req_timeout,
                )
                if response.status_code in _RETRYABLE_STATUSES and attempt < 2:
                    retry_after = response.headers.get("Retry-After", "")
                    try:
                        delay = min(5.0, max(0.4, float(retry_after)))
                    except ValueError:
                        delay = 0.5 * (2**attempt)
                    time.sleep(delay)
                    continue
                if response.status_code in (401, 403):
                    self.last_error = "auth_error"
                elif response.status_code == 429:
                    self.last_error = "rate_limited"
                response.raise_for_status()
                return response
            except Exception as exc:
                if self.last_error is None:
                    self.last_error = "upstream_error"
                logger.error(
                    "%s request failed: %s",
                    type(self).__name__,
                    self.redact_secrets(exc),
                )
                return None
        return None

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
        """Execute an HTTP request returning parsed JSON."""
        response = self._perform_request(
            method,
            url,
            params=params,
            json_body=json_body,
            headers=headers,
            timeout=timeout,
        )
        if response is None:
            return None
        try:
            return response.json()
        except Exception as exc:
            self.last_error = "upstream_error"
            logger.error(
                "%s JSON decode failed: %s",
                type(self).__name__,
                self.redact_secrets(exc),
            )
            return None

    def request_text(
        self,
        method: str,
        url: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        headers: Optional[Dict[str, str]] = None,
        timeout: Optional[int] = None,
    ) -> Optional[str]:
        """Execute an HTTP request returning raw response text (for XML APIs)."""
        response = self._perform_request(
            method,
            url,
            params=params,
            headers=headers,
            timeout=timeout,
        )
        return response.text if response is not None else None
