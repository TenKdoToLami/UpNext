"""Apple iTunes Search API client for Podcasts and Audiobooks (keyless)."""

import threading
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient, pace_rate_limit, safe_int

_RATE_LOCK = threading.Lock()
_last_itunes_request = [0.0]
_ITUNES_MIN_INTERVAL = 0.4
_GENERIC_GENRES = frozenset({"podcasts", "audiobooks"})


def _artwork_url(item: Dict[str, Any]) -> Optional[str]:
    """Return high-res artwork URL, upgrading Apple's 100x100bb thumbnail when needed."""
    art_600 = item.get("artworkUrl600")
    if isinstance(art_600, str) and art_600:
        return art_600
    art_100 = item.get("artworkUrl100")
    if isinstance(art_100, str) and art_100:
        if "100x100bb" in art_100:
            return art_100.replace("100x100bb", "600x600bb")
        return art_100
    return None


class ITunesPodcastClient(BaseAPIClient):
    """Keyless Apple iTunes Search & Lookup API client for Podcasts and Audiobooks."""

    SEARCH_URL = "https://itunes.apple.com/search"
    LOOKUP_URL = "https://itunes.apple.com/lookup"

    def _rate_limit(self) -> None:
        pace_rate_limit(_RATE_LOCK, _last_itunes_request, _ITUNES_MIN_INTERVAL)

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search Apple Podcasts or Audiobooks catalog."""
        is_audiobook = media_type == "Audiobook"
        media_param = "audiobook" if is_audiobook else "podcast"

        self._rate_limit()
        data = self.request_json(
            "GET",
            self.SEARCH_URL,
            params={
                "term": query,
                "media": media_param,
                "entity": media_param,
                "limit": 10,
            },
        )
        if not isinstance(data, dict) or not isinstance(data.get("results"), list):
            return []

        results = []
        for item in data["results"][:10]:
            if not isinstance(item, dict) or item.get("collectionId") is None:
                continue
            raw_desc = item.get("description") if is_audiobook else ""
            description_preview = (
                self.truncate_preview(self.clean_html(raw_desc))
                if is_audiobook and raw_desc
                else ""
            )
            results.append(
                {
                    "id": str(item["collectionId"]),
                    "source": "itunes",
                    "title": item.get("collectionName")
                    or item.get("trackName")
                    or "Unknown",
                    "cover_url": _artwork_url(item),
                    "year": self.extract_year(item.get("releaseDate")),
                    "description_preview": description_preview,
                    "episodes": (
                        None if is_audiobook else safe_int(item.get("trackCount"))
                    ),
                    "authors": [item["artistName"]] if item.get("artistName") else [],
                }
            )
        return results

    def get_details(
        self, external_id: str, media_type: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        """Fetch podcast or audiobook metadata via iTunes Lookup API."""
        safe_id = sanitize_external_id(str(external_id))
        if not safe_id.isdigit():
            return None

        is_audiobook = media_type == "Audiobook"
        entity = "audiobook" if is_audiobook else "podcast"

        self._rate_limit()
        data = self.request_json(
            "GET",
            self.LOOKUP_URL,
            params={"id": safe_id, "entity": entity},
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
            if isinstance(g, str) and g.lower() not in _GENERIC_GENRES
        ]
        if not genres:
            primary_genre = item.get("primaryGenreName")
            if (
                isinstance(primary_genre, str)
                and primary_genre.strip()
                and primary_genre.lower() not in _GENERIC_GENRES
            ):
                genres = [primary_genre.strip()]

        raw_desc = item.get("description")
        description = self.clean_html(raw_desc) if raw_desc else ""

        if is_audiobook:
            episodes = None
            duration_ms = safe_int(item.get("trackTimeMillis"))
            avg_duration_minutes = (
                max(1, round(duration_ms / 60000))
                if duration_ms and duration_ms > 0
                else None
            )
        else:
            raw_ep = safe_int(item.get("trackCount"))
            episodes = raw_ep if raw_ep and raw_ep > 0 else None
            avg_duration_minutes = None

        result: Dict[str, Any] = {
            "id": str(item.get("collectionId") or safe_id),
            "source": "itunes",
            "title": item.get("collectionName") or item.get("trackName") or "Unknown",
            "alternate_titles": [],
            "cover_url": _artwork_url(item),
            "description": description,
            "release_date": release_date,
            "release_date_precision": precision,
            "episodes": episodes,
            "authors": [item["artistName"]] if item.get("artistName") else [],
            "tags": genres[:8],
            "external_link": item.get("collectionViewUrl") or item.get("feedUrl"),
        }
        if is_audiobook and avg_duration_minutes is not None:
            result["avg_duration_minutes"] = avg_duration_minutes
        return result


ITunesClient = ITunesPodcastClient
