"""GitHub release updater with response caching and URL validation."""

import logging
import threading
import time
from typing import Any, Dict, Optional

import requests

from app.utils.constants import APP_VERSION

logger = logging.getLogger(__name__)

REPO_OWNER = "TenKdoToLami"
REPO_NAME = "UpNext"
_CACHE_TTL_SECONDS = 900.0
_CACHE_LOCK = threading.Lock()
_cached_release: Optional[Dict[str, Any]] = None
_cached_at: float = 0.0


def get_latest_release(force_refresh: bool = False) -> Optional[Dict[str, Any]]:
    """Fetch and cache the latest GitHub release metadata."""
    global _cached_release, _cached_at

    now = time.monotonic()
    with _CACHE_LOCK:
        if (
            not force_refresh
            and _cached_release is not None
            and (now - _cached_at) < _CACHE_TTL_SECONDS
        ):
            return dict(_cached_release)

    try:
        url = f"https://api.github.com/repos/{REPO_OWNER}/{REPO_NAME}/releases/latest"
        resp = requests.get(
            url,
            headers={
                "User-Agent": f"UpNext/{APP_VERSION}",
                "Accept": "application/vnd.github+json",
            },
            timeout=5,
        )

        if resp.status_code == 200:
            data = resp.json() or {}
            html_url = str(data.get("html_url") or "")
            if not html_url.startswith("https://github.com/"):
                html_url = f"https://github.com/{REPO_OWNER}/{REPO_NAME}/releases"
            release = {
                "tag_name": str(data.get("tag_name") or "").lstrip("vV"),
                "html_url": html_url,
                "name": data.get("name"),
                "body": data.get("body") or "",
                "published_at": data.get("published_at"),
            }
            with _CACHE_LOCK:
                _cached_release = release
                _cached_at = time.monotonic()
            return dict(release)

        if resp.status_code == 404:
            logger.warning("No releases found for this repository.")
            return None

        if resp.status_code == 403:
            logger.warning("GitHub API rate limit reached while checking updates.")
            return None

        logger.error("GitHub API returned status %s", resp.status_code)
        return None
    except Exception as exc:
        logger.error("Failed to check for updates: %s", exc)
        return None
