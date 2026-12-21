"""RAWG Video Games Database REST API client (optional user API key)."""

import logging
import threading
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient, pace_rate_limit, safe_int

logger = logging.getLogger(__name__)

_RATE_LOCK = threading.Lock()
_last_rawg_request = [0.0]
_RAWG_MIN_INTERVAL = 0.3


class RAWGClient(BaseAPIClient):
    """RAWG.io API client for cross-platform video games."""

    BASE_URL = "https://api.rawg.io/api"

    def __init__(self, api_key: Optional[str] = None) -> None:
        super().__init__()
        self.api_key = api_key

    def _rate_limit(self) -> None:
        pace_rate_limit(_RATE_LOCK, _last_rawg_request, _RAWG_MIN_INTERVAL)

    def _request(
        self, endpoint: str, params: Optional[Dict[str, Any]] = None
    ) -> Optional[Dict[str, Any]]:
        if not self.api_key:
            logger.warning("RAWG API key not configured")
            return None
        self._rate_limit()
        req_params = dict(params or {})
        req_params["key"] = self.api_key
        data = self.request_json("GET", f"{self.BASE_URL}{endpoint}", params=req_params)
        return data if isinstance(data, dict) else None

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search RAWG games catalog."""
        data = self._request("/games", {"search": query, "page_size": 10})
        if not data or not isinstance(data.get("results"), list):
            return []

        results = []
        for item in data["results"][:10]:
            if not isinstance(item, dict) or item.get("id") is None:
                continue
            results.append(
                {
                    "id": str(item["id"]),
                    "source": "rawg",
                    "title": item.get("name") or "Unknown",
                    "cover_url": item.get("background_image"),
                    "year": self.extract_year(item.get("released")),
                    "description_preview": "",
                }
            )
        return results

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full normalized game details from RAWG."""
        safe_id = sanitize_external_id(str(external_id))
        data = self._request(f"/games/{safe_id}")
        if not data or data.get("id") is None:
            return None

        developers = [
            d["name"]
            for d in (data.get("developers") or [])
            if isinstance(d, dict) and d.get("name")
        ]
        publishers = [
            p["name"]
            for p in (data.get("publishers") or [])
            if isinstance(p, dict) and p.get("name")
        ]
        genres = [
            g["name"]
            for g in (data.get("genres") or [])
            if isinstance(g, dict) and g.get("name")
        ]
        alt_titles = [
            a for a in (data.get("alternative_names") or []) if isinstance(a, str) and a
        ][:5]

        release_date, precision = self.normalize_date_with_precision(
            data.get("released")
        )
        playtime_hours = safe_int(data.get("playtime"))
        playtime_minutes = (
            playtime_hours * 60 if playtime_hours and playtime_hours > 0 else None
        )
        slug = data.get("slug") or safe_id

        return {
            "id": str(data["id"]),
            "source": "rawg",
            "title": data.get("name") or "Unknown",
            "alternate_titles": alt_titles,
            "cover_url": data.get("background_image"),
            "description": self.clean_html(
                data.get("description_raw") or data.get("description") or ""
            ),
            "release_date": release_date,
            "release_date_precision": precision,
            "avg_duration_minutes": playtime_minutes,
            "authors": (developers or publishers)[:3],
            "tags": genres[:8],
            "external_link": f"https://rawg.io/games/{slug}",
        }
