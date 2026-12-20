"""SQLAlchemy ORM models for UpNext's 6-table relational SQLite schema."""

import uuid
from datetime import date, datetime, time, timezone
from typing import List, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    Time,
    func,
    literal_column,
)
from sqlalchemy.ext.mutable import MutableDict, MutableList
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship

from app.database import db


def utc_now_naive() -> datetime:
    """Return current UTC timestamp as naive datetime for SQLite DateTime columns."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class MediaCover(db.Model):
    """
    Stores heavy binary image data separately from the core MediaItem.

    Separating LargeBinary BLOBs from media_items keeps listing queries fast, while
    ``has_image`` lets ``MediaItem.cover_url`` detect binary covers without triggering
    an N+1 deferred BLOB load.
    """

    __tablename__ = "media_covers"

    item_id: Mapped[str] = mapped_column(
        ForeignKey("media_items.id", ondelete="CASCADE"), primary_key=True
    )

    cover_image: Mapped[Optional[bytes]] = mapped_column(
        LargeBinary, nullable=True, deferred=True
    )
    has_image: Mapped[bool] = column_property(cover_image.is_not(None))
    cover_mime: Mapped[str] = mapped_column(String(50), default="")
    cover_url: Mapped[str] = mapped_column(String(255), default="")
    cover_thumb: Mapped[Optional[bytes]] = mapped_column(
        LargeBinary, nullable=True, deferred=True
    )
    has_thumb: Mapped[bool] = column_property(cover_thumb.is_not(None))
    cover_thumb_mime: Mapped[str] = mapped_column(String(50), default="")
    cover_width: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    cover_height: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    item: Mapped["MediaItem"] = relationship("MediaItem", back_populates="cover")


class MediaUserData(db.Model):
    """Stores user-specific interaction and tracking data for a media item."""

    __tablename__ = "media_user_data"
    __table_args__ = (
        CheckConstraint(
            "rating >= 0 AND rating <= 4", name="ck_media_user_data_rating_range"
        ),
    )

    item_id: Mapped[str] = mapped_column(
        ForeignKey("media_items.id", ondelete="CASCADE"), primary_key=True
    )

    status: Mapped[str] = mapped_column(String(50), default="Planning", index=True)
    rating: Mapped[int] = mapped_column(Integer, default=0)
    progress: Mapped[str] = mapped_column(String(100), default="")

    started_at: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    completed_at: Mapped[Optional[date]] = mapped_column(
        Date, nullable=True, index=True
    )
    last_activity_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime, nullable=True, index=True
    )
    reread_count: Mapped[int] = mapped_column(Integer, default=0)

    review: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")

    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False, index=True)

    item: Mapped["MediaItem"] = relationship("MediaItem", back_populates="user_data")


class MediaMetadata(db.Model):
    """Stores extended technical statistics and volume/episode metadata."""

    __tablename__ = "media_metadata"

    item_id: Mapped[str] = mapped_column(
        ForeignKey("media_items.id", ondelete="CASCADE"), primary_key=True
    )

    episode_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    volume_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    chapter_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    word_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    page_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    avg_duration_minutes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    extra_metadata: Mapped[dict] = mapped_column(
        MutableDict.as_mutable(JSON), default=dict
    )

    item: Mapped["MediaItem"] = relationship(
        "MediaItem", back_populates="metadata_info"
    )


class MediaItem(db.Model):
    """Core identity and metadata entity for a tracked media item."""

    __tablename__ = "media_items"
    __table_args__ = (
        Index(
            "idx_media_items_type_lower_title",
            "type",
            func.lower(literal_column("title")),
        ),
    )

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid.uuid4())
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    type: Mapped[str] = mapped_column(String(50), nullable=False, index=True)

    universe: Mapped[str] = mapped_column(String(100), default="")
    series: Mapped[str] = mapped_column(String(100), default="")
    series_number: Mapped[str] = mapped_column(String(50), default="")
    release_date: Mapped[Optional[date]] = mapped_column(
        Date, nullable=True, index=True
    )
    release_date_precision: Mapped[str] = mapped_column(
        String(10), default="", server_default="", nullable=False
    )

    description: Mapped[str] = mapped_column(Text, default="")

    authors: Mapped[List[str]] = mapped_column(
        MutableList.as_mutable(JSON), default=list
    )
    tags: Mapped[List[str]] = mapped_column(MutableList.as_mutable(JSON), default=list)
    abbreviations: Mapped[List[str]] = mapped_column(
        MutableList.as_mutable(JSON), default=list
    )
    alternate_titles: Mapped[List[str]] = mapped_column(
        MutableList.as_mutable(JSON), default=list
    )
    external_links: Mapped[List[dict]] = mapped_column(
        MutableList.as_mutable(JSON), default=list
    )
    children: Mapped[List[dict]] = mapped_column(
        MutableList.as_mutable(JSON), default=list
    )

    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now_naive)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=utc_now_naive, onupdate=utc_now_naive, index=True
    )

    cover: Mapped[Optional["MediaCover"]] = relationship(
        "MediaCover",
        back_populates="item",
        uselist=False,
        cascade="all, delete-orphan",
        lazy="joined",
    )
    user_data: Mapped[Optional["MediaUserData"]] = relationship(
        "MediaUserData",
        back_populates="item",
        uselist=False,
        cascade="all, delete-orphan",
        lazy="joined",
    )
    metadata_info: Mapped[Optional["MediaMetadata"]] = relationship(
        "MediaMetadata",
        back_populates="item",
        uselist=False,
        cascade="all, delete-orphan",
        lazy="joined",
    )
    releases: Mapped[List["MediaRelease"]] = relationship(
        "MediaRelease", back_populates="item", cascade="all, delete-orphan"
    )

    @property
    def rating(self) -> int:
        """Proxy to ``MediaUserData.rating``."""
        return self.user_data.rating if self.user_data else 0

    @property
    def cover_url(self) -> str:
        """Return internal binary cover path when present, otherwise stored external URL."""
        if not self.cover:
            return ""
        if self.cover.has_image:
            ts = (
                int(self.updated_at.replace(tzinfo=timezone.utc).timestamp())
                if self.updated_at
                else 0
            )
            return f"{self.id}?v={ts}"
        return self.cover.cover_url or ""

    @property
    def cover_thumb_url(self) -> str:
        """Return internal thumbnail URL when present, otherwise fall back to ``cover_url``."""
        if self.cover and self.cover.has_thumb:
            ts = (
                int(self.updated_at.replace(tzinfo=timezone.utc).timestamp())
                if self.updated_at
                else 0
            )
            return f"{self.id}?v={ts}&thumb=1"
        return self.cover_url

    def to_dict(self) -> dict:
        """Serialize the media item and related tables into a flat JSON-friendly dict."""
        data = {
            "id": self.id,
            "title": self.title,
            "type": self.type,
            "description": self.description,
            "universe": self.universe,
            "series": self.series,
            "seriesNumber": self.series_number,
            "releaseDate": self.release_date.isoformat() if self.release_date else None,
            "releaseDatePrecision": self.release_date_precision or "",
            "authors": list(self.authors or []),
            "tags": list(self.tags or []),
            "abbreviations": list(self.abbreviations or []),
            "alternateTitles": list(self.alternate_titles or []),
            "externalLinks": list(self.external_links or []),
            "children": list(self.children or []),
            "createdAt": self.created_at.isoformat() if self.created_at else None,
            "updatedAt": self.updated_at.isoformat() if self.updated_at else None,
            "coverUrl": self.cover_url,
            "coverThumbUrl": self.cover_thumb_url,
            "coverWidth": self.cover.cover_width if self.cover else None,
            "coverHeight": self.cover.cover_height if self.cover else None,
        }

        if self.user_data:
            data.update(
                {
                    "status": self.user_data.status,
                    "rating": self.user_data.rating,
                    "progress": self.user_data.progress,
                    "startedAt": (
                        self.user_data.started_at.isoformat()
                        if self.user_data.started_at
                        else None
                    ),
                    "completedAt": (
                        self.user_data.completed_at.isoformat()
                        if self.user_data.completed_at
                        else None
                    ),
                    "lastActivityAt": (
                        self.user_data.last_activity_at.isoformat()
                        if self.user_data.last_activity_at
                        else None
                    ),
                    "rereadCount": self.user_data.reread_count,
                    "review": self.user_data.review,
                    "notes": self.user_data.notes,
                    "isHidden": self.user_data.is_hidden,
                }
            )
        else:
            data.update(
                {
                    "status": "Planning",
                    "rating": 0,
                    "progress": "",
                    "startedAt": None,
                    "completedAt": None,
                    "lastActivityAt": None,
                    "rereadCount": 0,
                    "review": "",
                    "notes": "",
                    "isHidden": False,
                }
            )

        if self.metadata_info:
            data.update(
                {
                    "episodeCount": self.metadata_info.episode_count,
                    "volumeCount": self.metadata_info.volume_count,
                    "chapterCount": self.metadata_info.chapter_count,
                    "wordCount": self.metadata_info.word_count,
                    "pageCount": self.metadata_info.page_count,
                    "avgDurationMinutes": self.metadata_info.avg_duration_minutes,
                    "extraMetadata": dict(self.metadata_info.extra_metadata or {}),
                }
            )
        else:
            data.update(
                {
                    "episodeCount": None,
                    "volumeCount": None,
                    "chapterCount": None,
                    "wordCount": None,
                    "pageCount": None,
                    "avgDurationMinutes": None,
                    "extraMetadata": {},
                }
            )

        return data


class MediaRelease(db.Model):
    """Represents a scheduled release event (standalone or linked to a MediaItem)."""

    __tablename__ = "media_releases"
    __table_args__ = (
        Index(
            "idx_media_releases_tracked_date_time", "is_tracked", "date", "release_time"
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    item_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("media_items.id", ondelete="CASCADE"), nullable=True, index=True
    )

    date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    release_time: Mapped[Optional[time]] = mapped_column(Time, nullable=True)
    content: Mapped[str] = mapped_column(String(255), nullable=False)

    is_tracked: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False, index=True
    )

    item: Mapped[Optional["MediaItem"]] = relationship(
        "MediaItem", back_populates="releases"
    )


class TagMeta(db.Model):
    """Stores metadata for custom tags including persistent hex color and description."""

    __tablename__ = "tag_meta"

    name: Mapped[str] = mapped_column(String(100), primary_key=True)
    color: Mapped[str] = mapped_column(String(7), nullable=False)
    description: Mapped[str] = mapped_column(String(255), default="")

    def to_dict(self) -> dict:
        """Serialize tag metadata into a JSON-friendly dictionary."""
        return {
            "name": self.name,
            "color": self.color,
            "description": self.description,
        }
