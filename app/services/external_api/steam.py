"""Steam Store public API client for Video Games (keyless)."""

import threading
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient, pace_rate_limit

_RATE_LOCK = threading.Lock()
_last_steam_request = [0.0]
_STEAM_MIN_INTERVAL = 0.35


class SteamClient(BaseAPIClient):
    """Keyless Steam Store API client for Games."""

    SEARCH_URL = "https://store.steampowered.com/api/storesearch/"
    DETAILS_URL = "https://store.steampowered.com/api/appdetails"

    def _rate_limit(self) -> None:
        pace_rate_limit(_RATE_LOCK, _last_steam_request, _STEAM_MIN_INTERVAL)

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search Steam Store games by keyword."""
        self._rate_limit()
        data = self.request_json(
            "GET",
            self.SEARCH_URL,
            params={"term": query, "l": "english", "cc": "us"},
        )
        if not isinstance(data, dict) or not isinstance(data.get("items"), list):
            return []

        results = []
        for item in data["items"][:10]:
            if not isinstance(item, dict) or item.get("id") is None:
                continue
            app_id = str(item["id"])
            cover_url = (
                f"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{app_id}/library_600x900_2x.jpg"
                if app_id.isdigit()
                else item.get("tiny_image")
            )
            results.append(
                {
                    "id": app_id,
                    "source": "steam",
                    "title": item.get("name") or "Unknown",
                    "cover_url": item.get("tiny_image") or cover_url,
                    "year": None,
                    "description_preview": "",
                }
            )
        return results

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full normalized game details from Steam appdetails."""
        safe_id = sanitize_external_id(str(external_id))
        if not safe_id.isdigit():
            return None

        self._rate_limit()
        data = self.request_json(
            "GET",
            self.DETAILS_URL,
            params={"appids": safe_id, "l": "english", "cc": "us"},
        )
        if not isinstance(data, dict):
            return None
        entry = data.get(safe_id)
        if not isinstance(entry, dict) or not entry.get("success"):
            return None
        game = entry.get("data")
        if not isinstance(game, dict):
            return None

        developers = [d for d in (game.get("developers") or []) if isinstance(d, str)]
        publishers = [p for p in (game.get("publishers") or []) if isinstance(p, str)]
        authors = developers or publishers

        genres = [
            g["description"]
            for g in (game.get("genres") or [])
            if isinstance(g, dict) and g.get("description")
        ]

        raw_rel = (game.get("release_date") or {}).get("date")
        release_date, precision = self.normalize_date_with_precision(raw_rel)

        cover_url = game.get("header_image") or game.get("capsule_image")
        desc = self.clean_html(
            game.get("short_description") or game.get("about_the_game") or ""
        )

        return {
            "id": safe_id,
            "source": "steam",
            "title": game.get("name") or "Unknown",
            "alternate_titles": [],
            "cover_url": cover_url,
            "description": desc,
            "release_date": release_date,
            "release_date_precision": precision,
            "authors": authors[:3],
            "tags": genres[:8],
            "external_link": f"https://store.steampowered.com/app/{safe_id}/",
        }
