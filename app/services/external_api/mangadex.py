"""MangaDex REST API client for Manga."""

import math
import threading
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient, pace_rate_limit

_RATE_LOCK = threading.Lock()
_last_md_request = [0.0]
_MD_MIN_INTERVAL = 0.25


def _parse_positive_count(raw: Any) -> Optional[int]:
    """Parse integer or decimal chapter/volume strings, rejecting zero, negatives, NaN, or Inf."""
    if raw is None or raw == "":
        return None
    try:
        value = float(str(raw).strip())
    except ValueError:
        return None
    if not math.isfinite(value) or value <= 0:
        return None
    return int(value)


class MangaDexClient(BaseAPIClient):
    """MangaDex API client for Manga (public read access)."""

    BASE_URL = "https://api.mangadex.org"
    COVERS_URL = "https://uploads.mangadex.org/covers"

    @staticmethod
    def _pick_localized(val: Any, default: str = "") -> str:
        """Pick an English/romaji string from a localized dict, handling [] or None."""
        if not isinstance(val, dict) or not val:
            return default
        return (
            val.get("en")
            or val.get("ja-ro")
            or next((v for v in val.values() if isinstance(v, str) and v), default)
        )

    @staticmethod
    def _extract_cover_file(item: Dict[str, Any]) -> Optional[str]:
        for rel in item.get("relationships") or []:
            if not isinstance(rel, dict):
                continue
            attrs = rel.get("attributes")
            if rel.get("type") == "cover_art" and isinstance(attrs, dict):
                return attrs.get("fileName")
        return None

    @staticmethod
    def _extract_authors(item: Dict[str, Any]) -> List[str]:
        authors: List[str] = []
        for rel in item.get("relationships") or []:
            if not isinstance(rel, dict):
                continue
            attrs = rel.get("attributes")
            if rel.get("type") in ("author", "artist") and isinstance(attrs, dict):
                name = attrs.get("name")
                if name and name not in authors:
                    authors.append(name)
        return authors

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search MangaDex for manga titles."""
        pace_rate_limit(_RATE_LOCK, _last_md_request, _MD_MIN_INTERVAL)
        params = {
            "title": query,
            "limit": 10,
            "includes[]": ["cover_art", "author", "artist"],
            "order[relevance]": "desc",
            "contentRating[]": ["safe", "suggestive", "erotica"],
        }
        data = self.request_json("GET", f"{self.BASE_URL}/manga", params=params)
        if not isinstance(data, dict) or not isinstance(data.get("data"), list):
            return []

        results = []
        for item in data["data"]:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            attrs = item.get("attributes") or {}
            title = self._pick_localized(attrs.get("title"), default="Unknown")
            desc = self._pick_localized(attrs.get("description"), default="")
            cover_file = self._extract_cover_file(item)
            cover_url = (
                f"{self.COVERS_URL}/{item['id']}/{cover_file}.256.jpg"
                if cover_file
                else None
            )

            results.append(
                {
                    "id": str(item["id"]),
                    "source": "mangadex",
                    "title": title,
                    "cover_url": cover_url,
                    "description_preview": self.truncate_preview(desc),
                    "year": self.extract_year(attrs.get("year")),
                    "status": attrs.get("status"),
                    "authors": self._extract_authors(item),
                }
            )
        return results

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full details for a MangaDex manga."""
        safe_id = sanitize_external_id(str(external_id))
        data = self.request_json(
            "GET",
            f"{self.BASE_URL}/manga/{safe_id}",
            params={"includes[]": ["cover_art", "author", "artist"]},
        )
        item = (data or {}).get("data") if isinstance(data, dict) else None
        if not isinstance(item, dict) or not item.get("id"):
            return None

        attrs = item.get("attributes") or {}
        title = self._pick_localized(attrs.get("title"), default="Unknown")

        alt_titles: List[str] = []
        for t_map in attrs.get("altTitles") or []:
            val = self._pick_localized(t_map, default="")
            if val and val != title and val not in alt_titles:
                alt_titles.append(val)

        desc = self.clean_html(
            self._pick_localized(attrs.get("description"), default="")
        )
        cover_file = self._extract_cover_file(item)
        cover_url = (
            f"{self.COVERS_URL}/{item['id']}/{cover_file}.512.jpg"
            if cover_file
            else None
        )

        tags: List[str] = []
        for tag in attrs.get("tags") or []:
            if not isinstance(tag, dict):
                continue
            tag_attrs = tag.get("attributes") or {}
            tag_name = self._pick_localized(tag_attrs.get("name"), default="")
            if tag_name and tag_name not in tags:
                tags.append(tag_name)

        year = self.extract_year(attrs.get("year"))
        release_date = f"{year:04d}-01-01" if year else None
        precision = "year" if year else ""

        chapters = _parse_positive_count(attrs.get("lastChapter"))
        volumes = _parse_positive_count(attrs.get("lastVolume"))

        return {
            "id": str(item["id"]),
            "source": "mangadex",
            "title": title,
            "alternate_titles": alt_titles[:5],
            "cover_url": cover_url,
            "description": desc,
            "release_date": release_date,
            "release_date_precision": precision,
            "authors": self._extract_authors(item),
            "tags": tags[:10],
            "chapters": chapters,
            "volumes": volumes,
            "status": attrs.get("status"),
            "external_link": f"https://mangadex.org/title/{item['id']}",
        }
