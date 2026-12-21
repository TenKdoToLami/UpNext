"""AniList GraphQL API client for Anime and Manga."""

import logging
import threading
from typing import Any, Dict, List, Optional

from .base import BaseAPIClient, pace_rate_limit, safe_int

logger = logging.getLogger(__name__)

_RATE_LOCK = threading.Lock()
_last_anilist_request = [0.0]
ANILIST_MIN_INTERVAL = 1.0


class AniListClient(BaseAPIClient):
    """AniList GraphQL API client for Anime and Manga."""

    API_URL = "https://graphql.anilist.co"

    SEARCH_QUERY = """
    query ($search: String, $type: MediaType, $page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
            media(search: $search, type: $type, sort: SEARCH_MATCH) {
                id
                title {
                    romaji
                    english
                    native
                }
                coverImage {
                    large
                    medium
                }
                startDate {
                    year
                }
                description(asHtml: false)
                episodes
                chapters
                volumes
                status
                genres
                studios(isMain: true) {
                    nodes {
                        name
                    }
                }
                staff(sort: RELEVANCE, perPage: 3) {
                    nodes {
                        name {
                            full
                        }
                    }
                }
            }
        }
    }
    """

    DETAILS_QUERY = """
    query ($id: Int) {
        Media(id: $id) {
            id
            title {
                romaji
                english
                native
            }
            coverImage {
                extraLarge
                large
            }
            bannerImage
            startDate {
                year
                month
                day
            }
            endDate {
                year
                month
                day
            }
            description(asHtml: false)
            episodes
            chapters
            volumes
            duration
            status
            genres
            tags {
                name
                rank
            }
            studios(isMain: true) {
                nodes {
                    name
                }
            }
            staff(sort: RELEVANCE, perPage: 5) {
                nodes {
                    name {
                        full
                    }
                }
            }
            synonyms
            siteUrl
        }
    }
    """

    def _rate_limit(self) -> None:
        """Enforce thread-safe AniList rate pacing without holding the lock while sleeping."""
        pace_rate_limit(_RATE_LOCK, _last_anilist_request, ANILIST_MIN_INTERVAL)

    def _request(
        self, query: str, variables: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        """Execute a GraphQL request against AniList."""
        self._rate_limit()
        payload = self.request_json(
            "POST",
            self.API_URL,
            json_body={"query": query, "variables": variables},
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        if not isinstance(payload, dict):
            return None
        if payload.get("errors"):
            logger.warning("AniList API errors: %s", payload["errors"])
            return None
        data = payload.get("data")
        return data if isinstance(data, dict) else None

    @staticmethod
    def _extract_studios(item: Dict[str, Any]) -> List[str]:
        studios_data = item.get("studios") or {}
        return [
            s["name"]
            for s in (studios_data.get("nodes") or [])
            if isinstance(s, dict) and s.get("name")
        ]

    @staticmethod
    def _extract_staff(item: Dict[str, Any]) -> List[str]:
        staff_data = item.get("staff") or {}
        return [
            s["name"]["full"]
            for s in (staff_data.get("nodes") or [])
            if isinstance(s, dict)
            and isinstance(s.get("name"), dict)
            and s["name"].get("full")
        ]

    @staticmethod
    def _pick_title(item: Dict[str, Any]) -> tuple[str, Dict[str, Any]]:
        titles = item.get("title") or {}
        title = (
            titles.get("english")
            or titles.get("romaji")
            or titles.get("native")
            or "Unknown"
        )
        return title, titles

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search AniList for anime or manga."""
        anilist_type = "MANGA" if media_type in ("Manga", "Book") else "ANIME"
        variables = {"search": query, "type": anilist_type, "page": 1, "perPage": 10}

        data = self._request(self.SEARCH_QUERY, variables)
        page_data = (data or {}).get("Page") or {}
        media_list = page_data.get("media") or []

        results = []
        for item in media_list:
            if not isinstance(item, dict) or item.get("id") is None:
                continue
            title, titles = self._pick_title(item)
            start_date = item.get("startDate") or {}
            cover_img = item.get("coverImage") or {}
            studios = self._extract_studios(item)
            staff = self._extract_staff(item)

            results.append(
                {
                    "id": str(item["id"]),
                    "source": "anilist",
                    "title": title,
                    "original_title": titles.get("native"),
                    "cover_url": cover_img.get("large") or cover_img.get("medium"),
                    "year": start_date.get("year"),
                    "description_preview": self.truncate_preview(
                        item.get("description")
                    ),
                    "episodes": item.get("episodes"),
                    "chapters": item.get("chapters"),
                    "volumes": item.get("volumes"),
                    "genres": item.get("genres") or [],
                    "studios": studios,
                    "authors": staff if anilist_type == "MANGA" else [],
                }
            )
        return results

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full details for an AniList item."""
        try:
            anilist_id = int(external_id)
        except (TypeError, ValueError):
            return None

        data = self._request(self.DETAILS_QUERY, {"id": anilist_id})
        item = (data or {}).get("Media")
        if not isinstance(item, dict) or item.get("id") is None:
            return None

        title, titles = self._pick_title(item)
        alt_titles = []
        if titles.get("romaji") and titles["romaji"] != title:
            alt_titles.append(titles["romaji"])
        if (
            titles.get("native")
            and titles["native"] != title
            and titles["native"] not in alt_titles
        ):
            alt_titles.append(titles["native"])
        for syn in (item.get("synonyms") or [])[:5]:
            if syn and syn != title and syn not in alt_titles:
                alt_titles.append(syn)

        start_date = item.get("startDate") or {}
        release_date = None
        precision = ""
        year = safe_int(start_date.get("year"))
        if year:
            raw_month = safe_int(start_date.get("month"))
            raw_day = safe_int(start_date.get("day"))
            if raw_month and raw_day:
                precision = "day"
            elif raw_month:
                precision = "month"
            else:
                precision = "year"
            month = raw_month or 1
            day = raw_day or 1
            release_date = f"{year:04d}-{month:02d}-{day:02d}"

        cover_img = item.get("coverImage") or {}
        tags = sorted(
            [t for t in (item.get("tags") or []) if isinstance(t, dict)],
            key=lambda t: t.get("rank") or 0,
            reverse=True,
        )
        tag_names = [t["name"] for t in tags[:5] if t.get("name")]

        return {
            "id": str(item["id"]),
            "source": "anilist",
            "title": title,
            "alternate_titles": alt_titles,
            "cover_url": cover_img.get("extraLarge") or cover_img.get("large"),
            "description": self.clean_html(item.get("description")),
            "release_date": release_date,
            "release_date_precision": precision,
            "episodes": item.get("episodes"),
            "chapters": item.get("chapters"),
            "volumes": item.get("volumes"),
            "avg_duration_minutes": item.get("duration"),
            "genres": item.get("genres") or [],
            "tags": tag_names,
            "studios": self._extract_studios(item),
            "authors": self._extract_staff(item),
            "external_link": item.get("siteUrl"),
        }
