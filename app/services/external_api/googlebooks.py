"""Google Books REST API client for Books."""

from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient


class GoogleBooksClient(BaseAPIClient):
    """Google Books API client."""

    BASE_URL = "https://www.googleapis.com/books/v1"

    def __init__(self, api_key: Optional[str] = None) -> None:
        super().__init__()
        self.api_key = api_key

    def _request(
        self, endpoint: str, params: Optional[Dict[str, Any]] = None
    ) -> Optional[Dict[str, Any]]:
        req_params = dict(params or {})
        if self.api_key:
            req_params["key"] = self.api_key
        data = self.request_json("GET", f"{self.BASE_URL}{endpoint}", params=req_params)
        return data if isinstance(data, dict) else None

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search Google Books by title/keyword."""
        data = self._request("/volumes", {"q": query, "maxResults": 10})
        if not data or not isinstance(data.get("items"), list):
            return []

        results = []
        for item in data["items"]:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            info = item.get("volumeInfo") or {}
            img_links = info.get("imageLinks") or {}
            cover_url = img_links.get("thumbnail") or img_links.get("smallThumbnail")
            if isinstance(cover_url, str):
                cover_url = cover_url.replace("http://", "https://")

            results.append(
                {
                    "id": str(item["id"]),
                    "source": "googlebooks",
                    "title": info.get("title") or "Unknown",
                    "cover_url": cover_url,
                    "year": self.extract_year(info.get("publishedDate")),
                    "description_preview": self.truncate_preview(
                        info.get("description")
                    ),
                    "authors": info.get("authors") or [],
                    "page_count": info.get("pageCount"),
                }
            )
        return results

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full details for a Google Books volume."""
        safe_id = sanitize_external_id(str(external_id))
        data = self._request(f"/volumes/{safe_id}")
        if not data or not data.get("id"):
            return None

        info = data.get("volumeInfo") or {}
        img_links = info.get("imageLinks") or {}
        cover_url = (
            img_links.get("extraLarge")
            or img_links.get("large")
            or img_links.get("medium")
            or img_links.get("thumbnail")
        )
        if isinstance(cover_url, str):
            cover_url = cover_url.replace("http://", "https://")

        categories = [c for c in (info.get("categories") or []) if isinstance(c, str)]

        release_date, precision = self.normalize_date_with_precision(
            info.get("publishedDate")
        )
        return {
            "id": str(data["id"]),
            "source": "googlebooks",
            "title": info.get("title") or "Unknown",
            "alternate_titles": [info["subtitle"]] if info.get("subtitle") else [],
            "cover_url": cover_url,
            "description": self.clean_html(info.get("description")),
            "release_date": release_date,
            "release_date_precision": precision,
            "authors": info.get("authors") or [],
            "publisher": info.get("publisher"),
            "page_count": info.get("pageCount"),
            "genres": categories,
            "categories": categories,
            "external_link": info.get("infoLink"),
        }
