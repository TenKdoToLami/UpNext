"""Unified External API Service routing searches and details across all 7 providers."""

import logging
from typing import Any, Dict, List, Optional

from app.config import get_data_dir
from app.utils.config_manager import load_config

from .anilist import AniListClient
from .comicvine import ComicVineClient
from .googlebooks import GoogleBooksClient
from .mangadex import MangaDexClient
from .openlibrary import OpenLibraryClient
from .tmdb import TMDBClient
from .tvmaze import TVMazeClient

logger = logging.getLogger(__name__)


class ExternalAPIService:
    """Unified service routing metadata queries across external API providers."""

    def __init__(
        self,
        tmdb_api_key: Optional[str] = None,
        google_books_api_key: Optional[str] = None,
        comic_vine_api_key: Optional[str] = None,
    ) -> None:
        config = load_config(data_dir=get_data_dir())
        api_keys = config.get("apiKeys", {})

        self.anilist = AniListClient()
        self.tmdb = TMDBClient(api_key=tmdb_api_key or api_keys.get("tmdb"))
        self.tvmaze = TVMazeClient()
        self.openlibrary = OpenLibraryClient()
        self.mangadex = MangaDexClient()
        self.googlebooks = GoogleBooksClient(
            api_key=google_books_api_key or api_keys.get("googlebooks")
        )
        self.comicvine = ComicVineClient(
            api_key=comic_vine_api_key or api_keys.get("comicvine")
        )

    def search(
        self, query: str, media_type: str, source: Optional[str] = None
    ) -> List[Dict[str, Any]]:
        """Search external providers by explicit ``source`` or configured priority."""
        if not query or not query.strip():
            return []

        cleaned_query = query.strip()
        if source:
            source = source.strip().lower()
            if source == "tmdb":
                tmdb_type = "Series" if media_type == "Anime" else media_type
                if tmdb_type not in ("Movie", "Series"):
                    return []
                return self.tmdb.search(cleaned_query, tmdb_type)
            if source == "tvmaze":
                if media_type not in ("Series", "Anime"):
                    return []
                return self.tvmaze.search(cleaned_query, "Series")
            if source == "anilist":
                if media_type not in ("Anime", "Manga", "Movie", "Series"):
                    return []
                search_type = (
                    "Anime" if media_type in ("Movie", "Series") else media_type
                )
                return self.anilist.search(cleaned_query, search_type)
            if source == "openlibrary":
                return (
                    self.openlibrary.search(cleaned_query)
                    if media_type == "Book"
                    else []
                )
            if source == "mangadex":
                return (
                    self.mangadex.search(cleaned_query, media_type)
                    if media_type == "Manga"
                    else []
                )
            if source == "googlebooks":
                return (
                    self.googlebooks.search(cleaned_query, media_type)
                    if media_type == "Book"
                    else []
                )
            if source == "comicvine":
                return (
                    self.comicvine.search(cleaned_query, media_type)
                    if media_type in ("Book", "Manga")
                    else []
                )
            return []

        config = load_config(data_dir=get_data_dir())
        priorities = config.get("searchPriorities", {})
        priority_source = str(priorities.get(media_type) or "").strip().lower()

        if media_type == "Anime":
            if priority_source == "tmdb":
                if self.tmdb.api_key:
                    return self.tmdb.search(cleaned_query, "Series")
                return self.anilist.search(cleaned_query, "Anime")
            if priority_source == "tvmaze":
                return self.tvmaze.search(cleaned_query, "Series")
            return self.anilist.search(cleaned_query, "Anime")

        if media_type == "Manga":
            if priority_source == "anilist":
                return self.anilist.search(cleaned_query, "Manga")
            if priority_source == "comicvine":
                return self.comicvine.search(cleaned_query, "Manga")
            return self.mangadex.search(cleaned_query, "Manga")

        if media_type == "Movie":
            if priority_source == "anilist":
                return self.anilist.search(cleaned_query, "Anime")
            return self.tmdb.search(cleaned_query, "Movie")

        if media_type == "Series":
            if priority_source == "anilist":
                return self.anilist.search(cleaned_query, "Anime")
            if priority_source == "tvmaze":
                return self.tvmaze.search(cleaned_query, "Series")
            if self.tmdb.api_key:
                return self.tmdb.search(cleaned_query, "Series")
            return self.tvmaze.search(cleaned_query, "Series")

        if media_type == "Book":
            if priority_source == "googlebooks":
                return self.googlebooks.search(cleaned_query, "Book")
            if priority_source == "comicvine":
                return self.comicvine.search(cleaned_query, "Book")
            return self.openlibrary.search(cleaned_query)

        logger.warning("Unknown media type for search: %s", media_type)
        return []

    def get_details(
        self, external_id: str, media_type: str, source: str
    ) -> Optional[Dict[str, Any]]:
        """Fetch full normalized item details from the specified provider."""
        source = source.strip().lower()
        if source == "anilist":
            return self.anilist.get_details(external_id)
        if source == "tmdb":
            return self.tmdb.get_details(external_id, media_type)
        if source == "tvmaze":
            return self.tvmaze.get_details(external_id)
        if source == "openlibrary":
            return self.openlibrary.get_details(external_id)
        if source == "mangadex":
            return self.mangadex.get_details(external_id)
        if source == "googlebooks":
            return self.googlebooks.get_details(external_id)
        if source == "comicvine":
            return self.comicvine.get_details(external_id)

        logger.warning("Unknown source: %s", source)
        return None

    def update_keys(self, **keys: Optional[str]) -> None:
        """Update one or more provider API keys at runtime."""
        if "tmdb" in keys:
            self.tmdb.api_key = keys["tmdb"]
        if "googlebooks" in keys:
            self.googlebooks.api_key = keys["googlebooks"]
        if "comicvine" in keys:
            self.comicvine.api_key = keys["comicvine"]

    def close(self) -> None:
        """Close all underlying provider HTTP sessions."""
        for client in (
            self.anilist,
            self.tmdb,
            self.tvmaze,
            self.openlibrary,
            self.mangadex,
            self.googlebooks,
            self.comicvine,
        ):
            client.close()
