"""OpenLibrary REST API client for Books."""

import re
import threading
from typing import Any, Dict, List, Optional

from app.utils.security import sanitize_external_id

from .base import BaseAPIClient, pace_rate_limit

_PAGES_LABEL_RE = re.compile(r"\b(\d{1,5})\s*(?:p\.?|pages?)\b", re.I)
_PAGES_BARE_NUM_RE = re.compile(r"^\s*(\d{1,5})\s*$")
_RATE_LOCK = threading.Lock()
_last_ol_request = [0.0]
_OL_MIN_INTERVAL = 0.25


class OpenLibraryClient(BaseAPIClient):
    """OpenLibrary REST API client for Books."""

    SEARCH_URL = "https://openlibrary.org/search.json"
    WORKS_URL = "https://openlibrary.org"
    COVERS_URL = "https://covers.openlibrary.org/b"

    def search(
        self, query: str, media_type: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search OpenLibrary for books."""
        data = self.request_json(
            "GET",
            self.SEARCH_URL,
            params={
                "q": query,
                "limit": 10,
                "fields": (
                    "key,title,author_name,first_publish_year,cover_i,"
                    "number_of_pages_median,subject,publisher,isbn,edition_count,language"
                ),
            },
        )
        if not isinstance(data, dict):
            return []

        results = []
        for item in data.get("docs") or []:
            if not isinstance(item, dict):
                continue
            item_id = str(item.get("key") or "").replace("/works/", "").strip()
            if not item_id:
                continue
            cover_id = item.get("cover_i")
            cover_url = (
                f"{self.COVERS_URL}/id/{cover_id}-L.jpg"
                if isinstance(cover_id, int) and cover_id > 0
                else None
            )

            results.append(
                {
                    "id": item_id,
                    "source": "openlibrary",
                    "title": item.get("title") or "Unknown",
                    "cover_url": cover_url,
                    "year": self.extract_year(item.get("first_publish_year")),
                    "description_preview": "",
                    "authors": list(item.get("author_name") or [])[:3],
                    "page_count": item.get("number_of_pages_median"),
                    "tags": list(item.get("subject") or [])[:5],
                    "publishers": list(item.get("publisher") or [])[:2],
                    "isbns": list(item.get("isbn") or [])[:3],
                    "edition_count": item.get("edition_count"),
                }
            )
        return results

    def _fetch_author_name(self, author_key: str) -> Optional[str]:
        """Fetch an author display name from a validated ``/authors/...`` key."""
        if not isinstance(author_key, str) or not author_key.startswith("/authors/"):
            return None
        author_id = author_key.removeprefix("/authors/").strip("/")
        try:
            safe_author_id = sanitize_external_id(author_id)
        except ValueError:
            return None
        pace_rate_limit(_RATE_LOCK, _last_ol_request, _OL_MIN_INTERVAL)
        author_data = self.request_json(
            "GET", f"{self.WORKS_URL}/authors/{safe_author_id}.json"
        )
        if isinstance(author_data, dict):
            return author_data.get("name")
        return None

    def get_details(self, external_id: str) -> Optional[Dict[str, Any]]:
        """Fetch full details for an OpenLibrary work."""
        safe_id = sanitize_external_id(str(external_id))
        data = self.request_json("GET", f"{self.WORKS_URL}/works/{safe_id}.json")
        if not isinstance(data, dict):
            return None

        title = data.get("title") or "Unknown"
        description = data.get("description") or ""
        if isinstance(description, dict):
            description = description.get("value") or ""

        valid_covers = [
            c for c in (data.get("covers") or []) if isinstance(c, int) and c > 0
        ]
        cover_url = (
            f"{self.COVERS_URL}/id/{valid_covers[0]}-L.jpg" if valid_covers else None
        )

        author_keys = []
        for author_ref in (data.get("authors") or [])[:5]:
            if not isinstance(author_ref, dict):
                continue
            author_obj = author_ref.get("author") or {}
            if isinstance(author_obj, dict) and author_obj.get("key"):
                author_keys.append(author_obj["key"])

        authors: List[str] = []
        for author_key in author_keys[:3]:
            name = self._fetch_author_name(author_key)
            if name:
                authors.append(name)

        release_date, precision = self.normalize_date_with_precision(
            data.get("first_publish_date")
        )

        raw_subjects = list(data.get("subjects") or [])[:10]
        subjects = [
            s.get("name", str(s)) if isinstance(s, dict) else str(s)
            for s in raw_subjects
        ]

        raw_pages = data.get("number_of_pages") or data.get("number_of_pages_median")
        page_count: Optional[int] = None
        if isinstance(raw_pages, int):
            page_count = raw_pages
        elif isinstance(data.get("pagination"), str):
            pagination = data["pagination"]
            match = _PAGES_LABEL_RE.search(pagination) or _PAGES_BARE_NUM_RE.fullmatch(
                pagination
            )
            if match:
                page_count = int(match.group(1))

        return {
            "id": safe_id,
            "source": "openlibrary",
            "title": title,
            "alternate_titles": [],
            "cover_url": cover_url,
            "description": self.clean_html(str(description)),
            "release_date": release_date,
            "release_date_precision": precision,
            "authors": authors,
            "tags": subjects[:5],
            "page_count": page_count,
            "external_link": f"https://openlibrary.org/works/{safe_id}",
        }
