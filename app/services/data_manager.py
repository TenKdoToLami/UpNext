"""Data Manager Service for UpNext SQLAlchemy persistence."""

import logging
import mimetypes
from datetime import date, datetime
from typing import Any, Dict, Iterable, List, Optional, Tuple

from app.database import db
from app.models import (
    MediaCover,
    MediaItem,
    MediaMetadata,
    MediaUserData,
    utc_now_naive,
)

logger = logging.getLogger(__name__)


def parse_flexible_date(raw: Any) -> Optional[date]:
    """
    Parse a date string supporting ``YYYY-MM-DD``, ``YYYY-MM``, and ``YYYY``.

    Returns ``None`` if the input is empty or invalid.
    """
    if isinstance(raw, date) and not isinstance(raw, datetime):
        return raw
    if isinstance(raw, datetime):
        return raw.date()
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    try:
        return datetime.fromisoformat(cleaned).date()
    except ValueError:
        pass
    for fmt in ("%Y-%m-%d", "%Y-%m", "%Y"):
        try:
            parsed = datetime.strptime(cleaned, fmt)
            return date(
                parsed.year,
                parsed.month if fmt != "%Y" else 1,
                parsed.day if fmt == "%Y-%m-%d" else 1,
            )
        except ValueError:
            continue
    return None


def _parse_datetime_safe(raw: Any) -> datetime:
    """Parse an ISO datetime string or return current UTC naive datetime."""
    if isinstance(raw, datetime):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            return datetime.fromisoformat(raw.strip())
        except ValueError:
            pass
    return utc_now_naive()


def _coalesce_str(val: Any, fallback: str = "") -> str:
    return str(val) if val is not None else fallback


def _coalesce_list(val: Any, fallback: Optional[List[Any]] = None) -> List[Any]:
    if isinstance(val, list):
        return val
    return list(fallback) if fallback is not None else []


def _coalesce_dict(
    val: Any, fallback: Optional[Dict[str, Any]] = None
) -> Dict[str, Any]:
    if isinstance(val, dict):
        return dict(val)
    return dict(fallback) if fallback is not None else {}


def _to_optional_int(val: Any) -> Optional[int]:
    if val is None or val == "":
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        return None


class DataManager:
    """Service layer mapping flat item dictionaries to normalized ORM models."""

    def get_items(self, sort_by_updated: bool = False) -> List[Dict[str, Any]]:
        """Retrieve all media items from the active database."""
        items = db.session.execute(db.select(MediaItem)).scalars().all()
        serialized = [item.to_dict() for item in items]
        if sort_by_updated:
            serialized.sort(key=lambda item: item.get("updatedAt") or "", reverse=True)
        return serialized

    def find_duplicate(
        self, title: str, media_type: str, exclude_id: Optional[str] = None
    ) -> Optional[Dict[str, str]]:
        """Find an existing item matching title or alternate title within ``media_type``."""
        cleaned_title = title.strip()
        if not cleaned_title or not media_type:
            return None

        title_lower = cleaned_title.lower()
        stmt = db.select(MediaItem).where(
            db.func.lower(MediaItem.title) == title_lower,
            MediaItem.type == media_type,
        )
        if exclude_id:
            stmt = stmt.where(MediaItem.id != exclude_id)

        existing = db.session.execute(stmt).scalars().first()
        if existing:
            return {
                "id": existing.id,
                "title": existing.title,
                "type": existing.type,
            }

        alt_stmt = db.select(
            MediaItem.id, MediaItem.title, MediaItem.alternate_titles
        ).where(MediaItem.type == media_type)
        if exclude_id:
            alt_stmt = alt_stmt.where(MediaItem.id != exclude_id)

        for cid, ctitle, calts in db.session.execute(alt_stmt).all():
            if not isinstance(calts, list):
                continue
            if any(isinstance(t, str) and t.lower() == title_lower for t in calts):
                return {"id": cid, "title": ctitle, "type": media_type}
        return None

    def get_cover_blobs(
        self, item_ids: Iterable[str]
    ) -> Dict[str, Tuple[bytes, str, str]]:
        """Return ``item_id -> (blob, mime, file_extension)`` for items with binary covers."""
        ids = [item_id for item_id in item_ids if item_id]
        if not ids:
            return {}

        covers: Dict[str, Tuple[bytes, str, str]] = {}
        stmt = db.select(MediaCover).where(
            MediaCover.item_id.in_(ids), MediaCover.cover_image.is_not(None)
        )
        for cover in db.session.execute(stmt).scalars().all():
            if not cover.cover_image:
                continue
            mime = cover.cover_mime or "image/jpeg"
            ext = mimetypes.guess_extension(mime) or ".jpg"
            covers[cover.item_id] = (cover.cover_image, mime, ext)
        return covers

    def get_item(self, item_id: str) -> Optional[Dict[str, Any]]:
        """Retrieve a single media item by primary key."""
        item = db.session.get(MediaItem, item_id)
        return item.to_dict() if item else None

    def add_item(self, data: Dict[str, Any]) -> bool:
        """Create a new media record and its relational cover/user/metadata rows."""
        try:
            new_item = MediaItem(
                id=data["id"],
                title=str(data["title"]).strip(),
                type=str(data["type"]),
                universe=_coalesce_str(data.get("universe")),
                series=_coalesce_str(data.get("series")),
                series_number=_coalesce_str(data.get("seriesNumber")),
                description=_coalesce_str(data.get("description")),
                release_date=parse_flexible_date(data.get("releaseDate")),
                authors=_coalesce_list(data.get("authors")),
                tags=_coalesce_list(data.get("tags")),
                abbreviations=_coalesce_list(data.get("abbreviations")),
                alternate_titles=_coalesce_list(data.get("alternateTitles")),
                external_links=_coalesce_list(data.get("externalLinks")),
                children=_coalesce_list(data.get("children")),
                created_at=_parse_datetime_safe(data.get("createdAt")),
                updated_at=_parse_datetime_safe(data.get("updatedAt")),
            )

            new_item.cover = MediaCover(
                item_id=new_item.id,
                cover_image=data.get("cover_image"),
                cover_mime=_coalesce_str(data.get("cover_mime")),
                cover_url=_coalesce_str(data.get("coverUrl")),
            )

            status = _coalesce_str(data.get("status"), "Planning") or "Planning"
            completed_at = parse_flexible_date(data.get("completedAt"))
            if not completed_at and status == "Completed":
                completed_at = utc_now_naive().date()

            rating_val = data.get("rating")
            reread_val = data.get("rereadCount")
            new_item.user_data = MediaUserData(
                item_id=new_item.id,
                status=status,
                rating=int(rating_val) if rating_val is not None else 0,
                progress=_coalesce_str(data.get("progress")),
                completed_at=completed_at,
                reread_count=int(reread_val) if reread_val is not None else 0,
                review=_coalesce_str(data.get("review")),
                notes=_coalesce_str(data.get("notes")),
                is_hidden=bool(data.get("isHidden", False)),
            )

            new_item.metadata_info = MediaMetadata(
                item_id=new_item.id,
                episode_count=_to_optional_int(data.get("episodeCount")),
                volume_count=_to_optional_int(data.get("volumeCount")),
                chapter_count=_to_optional_int(data.get("chapterCount")),
                word_count=_to_optional_int(data.get("wordCount")),
                page_count=_to_optional_int(data.get("pageCount")),
                avg_duration_minutes=_to_optional_int(data.get("avgDurationMinutes")),
                extra_metadata=_coalesce_dict(data.get("extraMetadata")),
            )

            db.session.add(new_item)
            db.session.commit()
            return True
        except Exception as exc:
            logger.error("Failed to add item %s: %s", data.get("id"), exc)
            db.session.rollback()
            return False

    def update_item(self, item_id: str, data: Dict[str, Any]) -> bool:
        """Update an existing media item and its related records."""
        try:
            item = db.session.get(MediaItem, item_id)
            if not item:
                return False

            if "title" in data and data["title"] is not None:
                item.title = str(data["title"]).strip()
            if "type" in data and data["type"] is not None:
                item.type = str(data["type"])
            if "universe" in data:
                item.universe = _coalesce_str(data.get("universe"))
            if "series" in data:
                item.series = _coalesce_str(data.get("series"))
            if "seriesNumber" in data:
                item.series_number = _coalesce_str(data.get("seriesNumber"))
            if "description" in data:
                item.description = _coalesce_str(data.get("description"))
            if "releaseDate" in data:
                item.release_date = parse_flexible_date(data.get("releaseDate"))

            if "authors" in data:
                item.authors = _coalesce_list(data.get("authors"))
            if "tags" in data:
                item.tags = _coalesce_list(data.get("tags"))
            if "abbreviations" in data:
                item.abbreviations = _coalesce_list(data.get("abbreviations"))
            if "alternateTitles" in data:
                item.alternate_titles = _coalesce_list(data.get("alternateTitles"))
            if "externalLinks" in data:
                item.external_links = _coalesce_list(data.get("externalLinks"))
            if "children" in data:
                item.children = _coalesce_list(data.get("children"))

            if not item.user_data:
                item.user_data = MediaUserData(item_id=item.id)

            old_status = item.user_data.status
            new_status = (
                _coalesce_str(data.get("status"), old_status) or old_status
                if "status" in data
                else old_status
            )
            item.user_data.status = new_status

            if "rating" in data:
                item.user_data.rating = (
                    int(data["rating"]) if data["rating"] is not None else 0
                )
            if "progress" in data:
                item.user_data.progress = _coalesce_str(data.get("progress"))

            if "completedAt" in data:
                parsed_completed = parse_flexible_date(data.get("completedAt"))
                if (
                    parsed_completed is None
                    and new_status != old_status
                    and new_status == "Completed"
                ):
                    parsed_completed = utc_now_naive().date()
                item.user_data.completed_at = parsed_completed
            elif new_status != old_status and new_status == "Completed":
                item.user_data.completed_at = utc_now_naive().date()

            if "rereadCount" in data:
                item.user_data.reread_count = (
                    int(data["rereadCount"]) if data["rereadCount"] is not None else 0
                )
            if "review" in data:
                item.user_data.review = _coalesce_str(data.get("review"))
            if "notes" in data:
                item.user_data.notes = _coalesce_str(data.get("notes"))
            if "isHidden" in data:
                item.user_data.is_hidden = bool(data.get("isHidden", False))

            if not item.cover:
                item.cover = MediaCover(item_id=item.id)
            if "cover_image" in data:
                item.cover.cover_image = data["cover_image"]
            if "cover_mime" in data:
                item.cover.cover_mime = _coalesce_str(data.get("cover_mime"))
            if "coverUrl" in data:
                item.cover.cover_url = _coalesce_str(data.get("coverUrl"))

            if not item.metadata_info:
                item.metadata_info = MediaMetadata(item_id=item.id)
            if "episodeCount" in data:
                item.metadata_info.episode_count = _to_optional_int(
                    data["episodeCount"]
                )
            if "volumeCount" in data:
                item.metadata_info.volume_count = _to_optional_int(data["volumeCount"])
            if "chapterCount" in data:
                item.metadata_info.chapter_count = _to_optional_int(
                    data["chapterCount"]
                )
            if "wordCount" in data:
                item.metadata_info.word_count = _to_optional_int(data["wordCount"])
            if "pageCount" in data:
                item.metadata_info.page_count = _to_optional_int(data["pageCount"])
            if "avgDurationMinutes" in data:
                item.metadata_info.avg_duration_minutes = _to_optional_int(
                    data["avgDurationMinutes"]
                )
            if "extraMetadata" in data:
                item.metadata_info.extra_metadata = _coalesce_dict(
                    data.get("extraMetadata")
                )

            item.updated_at = _parse_datetime_safe(data.get("updatedAt"))

            db.session.commit()
            return True
        except Exception as exc:
            logger.error("Failed to update item %s: %s", item_id, exc)
            db.session.rollback()
            return False

    def delete_item(self, item_id: str) -> bool:
        """Delete a media item by its ID."""
        try:
            item = db.session.get(MediaItem, item_id)
            if not item:
                return False
            db.session.delete(item)
            db.session.commit()
            return True
        except Exception as exc:
            logger.error("Error deleting item %s: %s", item_id, exc)
            db.session.rollback()
            return False


_SHARED_DATA_MANAGER = DataManager()


def get_data_manager() -> DataManager:
    """Return the shared stateless ``DataManager`` instance."""
    return _SHARED_DATA_MANAGER
