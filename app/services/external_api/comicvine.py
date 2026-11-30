"""Comic Vine REST API client for Comics, Graphic Novels, and Manga."""

import logging
import threading
import time
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient

logger = logging.getLogger(__name__)

_RATE_LOCK = threading.Lock()
_last_comicvine_request = 0.0
_COMICVINE_MIN_INTERVAL = 1.0


class ComicVineClient(BaseAPIClient):
    """Comic Vine API client (requires API key)."""

    BASE_URL = "https://comicvine.gamespot.com/api"

    def __init__(self, api_key: Optional[str] = None) -> None:
        super().__init__()
        self.api_key = api_key

    def _rate_limit(self) -> None:
        global _last_comicvine_request
        with _RATE_LOCK:
            now = time.monotonic()
            elapsed = now - _last_comicvine_request
            if elapsed < _COMICVINE_MIN_INTERVAL:
                time.sleep(_COMICVINE_MIN_INTERVAL - elapsed)
            _last_comicvine_request = time.monotonic()

    def _request(
        self, endpoint: str, params: Optional[Dict[str, Any]] = None
    ) -> Optional[Dict[str, Any]]:
        if not self.api_key:
            return None

        self._rate_limit()
        req_params = dict(params or {})
        req_params["api_key"] = self.api_key
        req_params["format"] = "json"
        data = self.request_json("GET", f"{self.BASE_URL}{endpoint}", params=req_params)
        if not isinstance(data, dict):
            return None
        if data.get("status_code") not in (None, 1):
            logger.warning(
                "Comic Vine API status_code=%s: %s",
                data.get("status_code"),
                data.get("error"),
            )
            return None
        return data

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search Comic Vine volumes."""
        data = self._request(
            "/search", {"query": query, "resources": "volume", "limit": 10}
        )
        raw_results = (data or {}).get("results")
        if not isinstance(raw_results, list):
            return []

        results = []
        for item in raw_results:
            if not isinstance(item, dict) or item.get("id") is None:
                continue
            image_data = item.get("image") or {}
            publisher_data = item.get("publisher") or {}
            desc_raw = item.get("deck") or item.get("description") or ""

            results.append(
                {
                    "id": str(item["id"]),
                    "source": "comicvine",
                    "title": item.get("name") or "Unknown",
                    "cover_url": image_data.get("medium_url"),
                    "year": self.extract_year(item.get("start_year")),
                    "description_preview": self.truncate_preview(desc_raw),
                    "publisher": publisher_data.get("name"),
                    "issues": item.get("count_of_issues"),
                }
            )
        return results

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full details for a Comic Vine volume."""
        safe_id = sanitize_external_id(str(external_id))
        resource_id = safe_id if safe_id.startswith("4050-") else f"4050-{safe_id}"

        data = self._request(f"/volume/{resource_id}/")
        item = (data or {}).get("results") if data else None
        if not isinstance(item, dict):
            return None

        year = self.extract_year(item.get("start_year"))
        release_date = f"{year:04d}-01-01" if year else None

        desc_raw = item.get("description") or item.get("deck") or ""
        image_data = item.get("image") or {}
        publisher_data = item.get("publisher") or {}
        publisher = publisher_data.get("name")
        authors = [publisher] if publisher else []

        return {
            "id": safe_id,
            "source": "comicvine",
            "title": item.get("name") or "Unknown",
            "cover_url": image_data.get("original_url") or image_data.get("medium_url"),
            "description": self.clean_html(desc_raw),
            "release_date": release_date,
            "publisher": publisher,
            "authors": authors,
            "volumes": 1,
            "chapters": item.get("count_of_issues"),
            "external_link": item.get("site_detail_url"),
        }
