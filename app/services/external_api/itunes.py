"""Apple iTunes Search API client for Podcasts (keyless)."""

import threading
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient, pace_rate_limit, safe_int

_RATE_LOCK = threading.Lock()
_last_itunes_request = [0.0]
_ITUNES_MIN_INTERVAL = 0.4


class ITunesPodcastClient(BaseAPIClient):
    """Keyless Apple iTunes Search & Lookup API client for Podcasts."""

    SEARCH_URL = "https://itunes.apple.com/search"
    LOOKUP_URL = "https://itunes.apple.com/lookup"

    def _rate_limit(self) -> None:
        pace_rate_limit(_RATE_LOCK, _last_itunes_request, _ITUNES_MIN_INTERVAL)

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search Apple Podcasts catalog."""
        self._rate_limit()
        data = self.request_json(
            "GET",
            self.SEARCH_URL,
            params={
                "term": query,
                "media": "podcast",
                "entity": "podcast",
                "limit": 10,
            },
        )
        if not isinstance(data, dict) or not isinstance(data.get("results"), list):
            return []

        results = []
        for item in data["results"][:10]:
            if not isinstance(item, dict) or item.get("collectionId") is None:
                continue
            results.append(
                {
                    "id": str(item["collectionId"]),
                    "source": "itunes",
                    "title": item.get("collectionName")
                    or item.get("trackName")
                    or "Unknown",
                    "cover_url": item.get("artworkUrl600") or item.get("artworkUrl100"),
                    "year": self.extract_year(item.get("releaseDate")),
                    "description_preview": "",
                    "episodes": safe_int(item.get("trackCount")),
                    "authors": [item["artistName"]] if item.get("artistName") else [],
                }
            )
        return results

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch podcast metadata via iTunes Lookup API."""
        safe_id = sanitize_external_id(str(external_id))
        if not safe_id.isdigit():
            return None

        self._rate_limit()
        data = self.request_json(
            "GET",
            self.LOOKUP_URL,
            params={"id": safe_id, "entity": "podcast"},
        )
        items = (data or {}).get("results") if isinstance(data, dict) else None
        if not isinstance(items, list) or not items or not isinstance(items[0], dict):
            return None

        item = items[0]
        release_date, precision = self.normalize_date_with_precision(
            item.get("releaseDate")
        )
        genres = [
            g
            for g in (item.get("genres") or [])
            if isinstance(g, str) and g.lower() != "podcasts"
        ]
        episodes = safe_int(item.get("trackCount"))

        return {
            "id": str(item.get("collectionId") or safe_id),
            "source": "itunes",
            "title": item.get("collectionName") or item.get("trackName") or "Unknown",
            "alternate_titles": [],
            "cover_url": item.get("artworkUrl600") or item.get("artworkUrl100"),
            "description": "",
            "release_date": release_date,
            "release_date_precision": precision,
            "episodes": episodes if episodes and episodes > 0 else None,
            "authors": [item["artistName"]] if item.get("artistName") else [],
            "tags": genres[:8],
            "external_link": item.get("collectionViewUrl") or item.get("feedUrl"),
        }
