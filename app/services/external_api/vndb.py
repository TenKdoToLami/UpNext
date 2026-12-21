"""VNDB Kana v2 JSON API client for Visual Novels (keyless)."""

import threading
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient, pace_rate_limit, safe_int

_RATE_LOCK = threading.Lock()
_last_vndb_request = [0.0]
_VNDB_MIN_INTERVAL = 0.5


class VNDBClient(BaseAPIClient):
    """Official VNDB Kana v2 JSON API client (no API key required)."""

    API_URL = "https://api.vndb.org/kana/vn"

    def _rate_limit(self) -> None:
        pace_rate_limit(_RATE_LOCK, _last_vndb_request, _VNDB_MIN_INTERVAL)

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search VNDB visual novels by title."""
        self._rate_limit()
        payload = {
            "filters": ["search", "=", query],
            "fields": "id, title, alttitle, released, description, image.url, length_minutes",
            "results": 10,
        }
        data = self.request_json(
            "POST",
            self.API_URL,
            json_body=payload,
            headers={"Content-Type": "application/json"},
        )
        if not isinstance(data, dict) or not isinstance(data.get("results"), list):
            return []

        results = []
        for item in data["results"][:10]:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            img = item.get("image") or {}
            title = item.get("title") or "Unknown"
            alt = item.get("alttitle")
            results.append(
                {
                    "id": str(item["id"]),
                    "source": "vndb",
                    "title": title,
                    "original_title": alt if alt and alt != title else None,
                    "cover_url": img.get("url") if isinstance(img, dict) else None,
                    "year": self.extract_year(item.get("released")),
                    "description_preview": self.truncate_preview(
                        item.get("description")
                    ),
                }
            )
        return results

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full visual novel details from VNDB."""
        safe_id = sanitize_external_id(str(external_id))
        vn_id = safe_id if safe_id.startswith("v") else f"v{safe_id}"

        self._rate_limit()
        payload = {
            "filters": ["id", "=", vn_id],
            "fields": (
                "id, title, alttitle, aliases, released, description, "
                "length_minutes, image.url, developers.name, tags.name, tags.rating"
            ),
            "results": 1,
        }
        data = self.request_json(
            "POST",
            self.API_URL,
            json_body=payload,
            headers={"Content-Type": "application/json"},
        )
        items = (data or {}).get("results") if isinstance(data, dict) else None
        if not isinstance(items, list) or not items or not isinstance(items[0], dict):
            return None

        item = items[0]
        title = item.get("title") or "Unknown"
        alt_titles: List[str] = []
        alttitle = item.get("alttitle")
        if alttitle and alttitle != title:
            alt_titles.append(alttitle)
        for alias in (item.get("aliases") or [])[:5]:
            if (
                isinstance(alias, str)
                and alias
                and alias != title
                and alias not in alt_titles
            ):
                alt_titles.append(alias)

        developers = [
            d["name"]
            for d in (item.get("developers") or [])
            if isinstance(d, dict) and d.get("name")
        ]
        raw_tags = sorted(
            [
                t
                for t in (item.get("tags") or [])
                if isinstance(t, dict) and t.get("name")
            ],
            key=lambda t: float(t.get("rating") or 0),
            reverse=True,
        )
        tags = [t["name"] for t in raw_tags[:8]]

        img = item.get("image") or {}
        release_date, precision = self.normalize_date_with_precision(
            item.get("released")
        )
        length_mins = safe_int(item.get("length_minutes"))

        return {
            "id": str(item.get("id") or vn_id),
            "source": "vndb",
            "title": title,
            "alternate_titles": alt_titles,
            "cover_url": img.get("url") if isinstance(img, dict) else None,
            "description": self.clean_html(item.get("description")),
            "release_date": release_date,
            "release_date_precision": precision,
            "avg_duration_minutes": (
                length_mins if length_mins and length_mins > 0 else None
            ),
            "authors": developers[:3],
            "tags": tags,
            "external_link": f"https://vndb.org/{item.get('id') or vn_id}",
        }
