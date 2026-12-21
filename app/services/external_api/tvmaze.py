"""TVMaze REST API client for TV Series."""

import threading
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient, pace_rate_limit, safe_int

_RATE_LOCK = threading.Lock()
_last_tvmaze_request = [0.0]
_TVMAZE_MIN_INTERVAL = 0.55


class TVMazeClient(BaseAPIClient):
    """API client for TVMaze (no API key required)."""

    BASE_URL = "https://api.tvmaze.com"

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search TVMaze for TV series."""
        if media_type and media_type not in ("Series", "Anime"):
            return []

        pace_rate_limit(_RATE_LOCK, _last_tvmaze_request, _TVMAZE_MIN_INTERVAL)
        data = self.request_json(
            "GET", f"{self.BASE_URL}/search/shows", params={"q": query}
        )
        if not isinstance(data, list):
            return []

        results = []
        for entry in data[:10]:
            if not isinstance(entry, dict):
                continue
            show = entry.get("show") or {}
            if not isinstance(show, dict) or show.get("id") is None:
                continue

            image_data = show.get("image") or {}
            results.append(
                {
                    "id": str(show["id"]),
                    "source": "tvmaze",
                    "title": show.get("name") or "Unknown",
                    "cover_url": image_data.get("medium"),
                    "year": self.extract_year(show.get("premiered")),
                    "description_preview": self.truncate_preview(show.get("summary")),
                    "genres": show.get("genres") or [],
                }
            )
        return results

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full show and season details from TVMaze."""
        safe_id = sanitize_external_id(str(external_id))
        show = self.request_json(
            "GET", f"{self.BASE_URL}/shows/{safe_id}", params={"embed": "seasons"}
        )
        if not isinstance(show, dict) or show.get("id") is None:
            return None

        embedded = show.get("_embedded") or {}
        seasons_raw = [
            s for s in (embedded.get("seasons") or []) if isinstance(s, dict)
        ]

        episode_counts: Dict[int, int] = {}
        if any(s.get("episodeOrder") is None for s in seasons_raw):
            all_eps = self.request_json(
                "GET", f"{self.BASE_URL}/shows/{safe_id}/episodes"
            )
            if isinstance(all_eps, list):
                for ep in all_eps:
                    if isinstance(ep, dict):
                        s_num = safe_int(ep.get("season"))
                        if s_num is not None:
                            episode_counts[s_num] = episode_counts.get(s_num, 0) + 1

        seasons_data = []
        total_episodes = 0
        for season in seasons_raw:
            s_num = season.get("number")
            ep_count = season.get("episodeOrder")
            if ep_count is None and s_num in episode_counts:
                ep_count = episode_counts[s_num]
            if isinstance(ep_count, int) and ep_count > 0:
                total_episodes += ep_count
            seasons_data.append(
                {
                    "number": s_num,
                    "episodes": ep_count,
                    "duration": show.get("averageRuntime"),
                    "release_date": self.normalize_date(season.get("premiereDate")),
                }
            )

        image_data = show.get("image") or {}
        release_date, precision = self.normalize_date_with_precision(
            show.get("premiered")
        )
        return {
            "id": str(show["id"]),
            "source": "tvmaze",
            "title": show.get("name") or "Unknown",
            "alternate_titles": [],
            "cover_url": image_data.get("original") or image_data.get("medium"),
            "description": self.clean_html(show.get("summary")),
            "release_date": release_date,
            "release_date_precision": precision,
            "avg_duration_minutes": show.get("averageRuntime"),
            "genres": show.get("genres") or [],
            "external_link": show.get("url"),
            "seasons": seasons_data,
            "episodes": total_episodes if total_episodes > 0 else None,
            "volumes": len(seasons_data) if seasons_data else None,
        }
