"""TMDB REST API client for Movies, TV Series, and Anime."""

import logging
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient

logger = logging.getLogger(__name__)


class TMDBClient(BaseAPIClient):
    """TMDB REST API client."""

    API_BASE = "https://api.themoviedb.org/3"
    IMAGE_BASE = "https://image.tmdb.org/t/p"

    def __init__(self, api_key: Optional[str] = None) -> None:
        super().__init__()
        self.api_key = api_key

    def _request(
        self, endpoint: str, params: Optional[Dict[str, Any]] = None
    ) -> Optional[Dict[str, Any]]:
        """Execute an authenticated TMDB request without mutating caller params."""
        if not self.api_key:
            logger.warning("TMDB API key not configured")
            return None

        req_params = dict(params or {})
        req_params["api_key"] = self.api_key
        req_params["language"] = "en-US"
        data = self.request_json("GET", f"{self.API_BASE}{endpoint}", params=req_params)
        return data if isinstance(data, dict) else None

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search TMDB for movies or TV series."""
        endpoint = "/search/movie" if media_type == "Movie" else "/search/tv"
        data = self._request(endpoint, {"query": query, "page": 1})
        if not data:
            return []

        results = []
        for item in (data.get("results") or [])[:10]:
            if not isinstance(item, dict) or item.get("id") is None:
                continue
            title = item.get("title") or item.get("name") or "Unknown"
            original_title = item.get("original_title") or item.get("original_name")
            date_str = item.get("release_date") or item.get("first_air_date") or ""
            poster_path = item.get("poster_path")

            results.append(
                {
                    "id": str(item["id"]),
                    "source": "tmdb",
                    "title": title,
                    "original_title": (
                        original_title if original_title != title else None
                    ),
                    "cover_url": (
                        f"{self.IMAGE_BASE}/w780{poster_path}" if poster_path else None
                    ),
                    "year": self.extract_year(date_str),
                    "description_preview": self.truncate_preview(item.get("overview")),
                }
            )
        return results

    def get_details(
        self, external_id: str, media_type: str = "Movie"
    ) -> Optional[Dict[str, Any]]:
        """Fetch full TMDB details (treating both Series and Anime as TV endpoints)."""
        safe_id = sanitize_external_id(str(external_id))
        is_movie = media_type == "Movie"
        endpoint = f"/movie/{safe_id}" if is_movie else f"/tv/{safe_id}"

        params = {"append_to_response": "credits"} if is_movie else None
        data = self._request(endpoint, params)
        if not data or data.get("id") is None:
            return None

        title = data.get("title") or data.get("name") or "Unknown"
        original_title = data.get("original_title") or data.get("original_name")
        alt_titles = (
            [original_title] if original_title and original_title != title else []
        )

        date_str = data.get("release_date") or data.get("first_air_date") or ""
        release_date, precision = self.normalize_date_with_precision(date_str)

        poster_path = data.get("poster_path")
        cover_url = f"{self.IMAGE_BASE}/w780{poster_path}" if poster_path else None

        genres = [
            g["name"]
            for g in (data.get("genres") or [])
            if isinstance(g, dict) and g.get("name")
        ]

        credits_data = data.get("credits") or {}
        if is_movie:
            authors = [
                c["name"]
                for c in (credits_data.get("crew") or [])
                if isinstance(c, dict) and c.get("job") == "Director" and c.get("name")
            ][:3]
        else:
            authors = [
                c["name"]
                for c in (data.get("created_by") or [])
                if isinstance(c, dict) and c.get("name")
            ][:3]

        runtime = data.get("runtime")
        if not runtime:
            runtimes = [
                int(r)
                for r in (data.get("episode_run_time") or [])
                if isinstance(r, (int, float)) and r > 0
            ]
            if runtimes:
                runtime = sum(runtimes) // len(runtimes)
            if not runtime:
                last_ep = data.get("last_episode_to_air") or {}
                runtime = last_ep.get("runtime")
            if not runtime:
                next_ep = data.get("next_episode_to_air") or {}
                runtime = next_ep.get("runtime")

        episodes = data.get("number_of_episodes")
        seasons = data.get("number_of_seasons")
        seasons_list: List[Dict[str, Any]] = []

        if not is_movie:
            raw_seasons = data.get("seasons") or []
            if raw_seasons:
                for season in raw_seasons:
                    if not isinstance(season, dict) or season.get("season_number") == 0:
                        continue
                    seasons_list.append(
                        {
                            "number": season.get("season_number"),
                            "episodes": season.get("episode_count") or 0,
                            "duration": runtime or 0,
                            "release_date": self.normalize_date(season.get("air_date")),
                        }
                    )
            elif isinstance(seasons, int) and seasons > 0:
                for idx in range(1, seasons + 1):
                    seasons_list.append(
                        {
                            "number": idx,
                            "episodes": 0,
                            "duration": runtime or 0,
                            "release_date": None,
                        }
                    )

        return {
            "id": str(data["id"]),
            "source": "tmdb",
            "title": title,
            "alternate_titles": alt_titles,
            "cover_url": cover_url,
            "description": self.clean_html(data.get("overview")),
            "release_date": release_date,
            "release_date_precision": precision,
            "avg_duration_minutes": runtime,
            "episodes": episodes,
            "volumes": seasons,
            "seasons": seasons_list,
            "genres": genres,
            "authors": authors,
            "external_link": (
                f"https://www.themoviedb.org/{'movie' if is_movie else 'tv'}/{data['id']}"
            ),
        }
