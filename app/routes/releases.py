"""API routes for the Release Calendar (month, upcoming, overdue, catch-up, CRUD)."""

import logging
from datetime import date, datetime, timedelta
from typing import Any, Dict, Tuple

from flask import Blueprint, Response, jsonify, request
from sqlalchemy import and_, func, or_
from sqlalchemy.orm import joinedload, load_only, noload

from app.database import db
from app.models import MediaItem, MediaRelease, MediaUserData

bp = Blueprint("releases", __name__, url_prefix="/api")
logger = logging.getLogger(__name__)


def _serialize_release(
    release: MediaRelease, include_rating: bool = False
) -> Dict[str, Any]:
    """Serialize a MediaRelease record and optional linked item metadata."""
    payload: Dict[str, Any] = {
        "id": release.id,
        "date": release.date.isoformat(),
        "time": (
            release.release_time.strftime("%H:%M") if release.release_time else None
        ),
        "content": release.content,
        "isTracked": release.is_tracked,
        "itemId": release.item_id,
    }
    if release.item:
        item_payload: Dict[str, Any] = {
            "id": release.item.id,
            "title": release.item.title,
            "type": release.item.type,
            "status": (
                release.item.user_data.status if release.item.user_data else None
            ),
            "coverUrl": release.item.cover_url,
        }
        if include_rating:
            item_payload["userData"] = {"rating": release.item.rating}
        payload["item"] = item_payload
    else:
        payload["item"] = None
    return payload


def _item_load_options(include_rating: bool = False):
    """Avoid fetching unused columns/joins when serializing releases."""
    user_cols = (
        (MediaUserData.status, MediaUserData.rating)
        if include_rating
        else (MediaUserData.status,)
    )
    opts = [
        load_only(
            MediaItem.id,
            MediaItem.title,
            MediaItem.type,
            MediaItem.updated_at,
        ),
        joinedload(MediaItem.user_data).options(load_only(*user_cols)),
        noload(MediaItem.metadata_info),
    ]
    return joinedload(MediaRelease.item).options(*opts)


def _tracked_filter():
    """Return SQLAlchemy predicate matching tracked releases."""
    return MediaRelease.is_tracked.is_(True)


def _overdue_predicate(today: date, now_time):
    """Return SQLAlchemy predicate matching strictly overdue releases."""
    return or_(
        MediaRelease.date < today,
        and_(
            MediaRelease.date == today,
            or_(
                MediaRelease.release_time <= now_time,
                MediaRelease.release_time.is_(None),
            ),
        ),
    )


def _future_predicate(today: date, now_time):
    """Return SQLAlchemy predicate matching releases strictly in the future."""
    return or_(
        MediaRelease.date > today,
        and_(
            MediaRelease.date == today,
            MediaRelease.release_time.is_not(None),
            MediaRelease.release_time > now_time,
        ),
    )


def _add_months(source_date: date, months: int) -> date:
    """Advance ``source_date`` by ``months`` calendar months, clamping day to month end."""
    month_index = source_date.month - 1 + months
    year = source_date.year + month_index // 12
    month = month_index % 12 + 1
    next_month_first = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    max_day = (next_month_first - timedelta(days=1)).day
    return date(year, month, min(source_date.day, max_day))


@bp.route("/releases", methods=["GET"])
def get_releases() -> Tuple[Response, int]:
    """Fetch releases within a ``from``..``to`` date window (optionally filtered by ``item_id``)."""
    try:
        from_str = request.args.get("from")
        to_str = request.args.get("to")
        today = date.today()

        from_date = (
            datetime.strptime(from_str, "%Y-%m-%d").date()
            if from_str
            else today - timedelta(days=30)
        )
        to_date = (
            datetime.strptime(to_str, "%Y-%m-%d").date()
            if to_str
            else today + timedelta(days=60)
        )

        stmt = (
            db.select(MediaRelease)
            .options(_item_load_options(include_rating=False))
            .where(MediaRelease.date >= from_date, MediaRelease.date <= to_date)
            .order_by(MediaRelease.date.asc(), MediaRelease.release_time.asc())
        )
        if item_id := request.args.get("item_id"):
            stmt = stmt.where(MediaRelease.item_id == item_id)

        releases = db.session.execute(stmt).scalars().all()
        return jsonify([_serialize_release(r) for r in releases]), 200
    except ValueError:
        return jsonify({"error": "Invalid date format. Use YYYY-MM-DD"}), 400
    except Exception:
        logger.exception("Error fetching releases")
        return jsonify({"error": "Failed to fetch releases"}), 500


@bp.route("/releases/upcoming", methods=["GET"])
def get_upcoming_releases() -> Tuple[Response, int]:
    """Fetch tracked overdue releases followed by upcoming future releases."""
    try:
        limit = int(request.args.get("limit", 50))
        offset = int(request.args.get("offset", 0))
    except ValueError:
        return jsonify({"error": "limit and offset must be integers"}), 400

    if offset < 0 or not (1 <= limit <= 500):
        return (
            jsonify({"error": "limit must be 1..500 and offset must be >= 0"}),
            400,
        )

    try:
        today = date.today()
        now_time = datetime.now().time()

        overdue_stmt = (
            db.select(MediaRelease)
            .options(_item_load_options(include_rating=True))
            .where(_overdue_predicate(today, now_time), _tracked_filter())
            .order_by(MediaRelease.date.asc(), MediaRelease.release_time.asc())
        )
        future_stmt = (
            db.select(MediaRelease)
            .options(_item_load_options(include_rating=True))
            .where(_future_predicate(today, now_time), _tracked_filter())
            .order_by(MediaRelease.date.asc(), MediaRelease.release_time.asc())
            .offset(offset)
            .limit(limit)
        )

        overdue_releases = (
            db.session.execute(overdue_stmt).scalars().all() if offset == 0 else []
        )
        future_releases = db.session.execute(future_stmt).scalars().all()

        serialized = [
            _serialize_release(r, include_rating=True)
            for r in (list(overdue_releases) + list(future_releases))
        ]
        return jsonify(serialized), 200
    except Exception:
        logger.exception("Error fetching upcoming releases")
        return jsonify({"error": "Failed to fetch upcoming releases"}), 500


@bp.route("/releases/overdue", methods=["GET"])
def get_overdue_releases() -> Tuple[Response, int]:
    """Return the count and newest entries for tracked overdue releases."""
    try:
        limit = int(request.args.get("limit", 5))
    except ValueError:
        return jsonify({"error": "limit must be an integer"}), 400

    if not (1 <= limit <= 500):
        return jsonify({"error": "limit must be between 1 and 500"}), 400

    try:
        today = date.today()
        now_time = datetime.now().time()
        where_clauses = (_overdue_predicate(today, now_time), _tracked_filter())

        count_stmt = db.select(func.count(MediaRelease.id)).where(*where_clauses)
        total_count = int(db.session.execute(count_stmt).scalar() or 0)

        items_stmt = (
            db.select(MediaRelease)
            .options(_item_load_options(include_rating=False))
            .where(*where_clauses)
            .order_by(MediaRelease.date.desc(), MediaRelease.release_time.desc())
            .limit(limit)
        )
        releases = db.session.execute(items_stmt).scalars().all()

        return (
            jsonify(
                {
                    "count": total_count,
                    "items": [_serialize_release(r) for r in releases],
                }
            ),
            200,
        )
    except Exception:
        logger.exception("Error fetching overdue releases")
        return jsonify({"error": "Failed to fetch overdue releases"}), 500


@bp.route("/releases/catch-up", methods=["POST"])
def catch_up_releases() -> Tuple[Response, int]:
    """Mark all currently overdue tracked releases as seen (``is_tracked=False``)."""
    try:
        today = date.today()
        now_time = datetime.now().time()

        stmt = (
            db.update(MediaRelease)
            .where(_overdue_predicate(today, now_time), _tracked_filter())
            .values(is_tracked=False)
        )
        result = db.session.execute(stmt)
        db.session.commit()
        return jsonify({"status": "success", "updated": result.rowcount}), 200
    except Exception:
        logger.exception("Error catching up releases")
        db.session.rollback()
        return jsonify({"error": "Failed to catch up releases"}), 500


@bp.route("/releases", methods=["POST"])
def create_release() -> Tuple[Response, int]:
    """Create a single or recurring release event."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not data.get("date"):
        return jsonify({"error": "Date is required"}), 400

    try:
        release_date = datetime.strptime(str(data["date"]), "%Y-%m-%d").date()
    except ValueError:
        return jsonify({"error": "Invalid date format. Use YYYY-MM-DD"}), 400

    release_time = None
    if data.get("time"):
        try:
            release_time = datetime.strptime(str(data["time"]), "%H:%M").time()
        except ValueError:
            return jsonify({"error": "Invalid time format. Use HH:MM"}), 400

    item_id = data.get("itemId") or None
    linked_item = None
    if item_id is not None:
        linked_item = db.session.get(MediaItem, item_id)
        if not linked_item:
            return jsonify({"error": "Linked media item not found"}), 400

    content_base = str(data.get("content") or "").strip()
    is_tracked = bool(data.get("isTracked", True))
    recurrence = data.get("recurrence")

    try:
        if recurrence:
            if not isinstance(recurrence, dict):
                return jsonify({"error": "Invalid recurrence payload"}), 400

            freq = str(recurrence.get("frequency", "weekly")).lower()
            if freq not in ("daily", "weekly", "monthly"):
                return (
                    jsonify(
                        {
                            "error": "Recurrence frequency must be daily, weekly, or monthly"
                        }
                    ),
                    400,
                )

            try:
                count = int(recurrence.get("count", 1))
                start_count = int(recurrence.get("startCount", 1))
            except (TypeError, ValueError):
                return jsonify({"error": "Invalid recurrence count"}), 400

            if not (1 <= count <= 365):
                return (
                    jsonify({"error": "Recurrence count must be between 1 and 365"}),
                    400,
                )

            use_counter = bool(recurrence.get("useCounter", False))
            custom_prefix = str(recurrence.get("prefix") or "").strip()

            prefix = ""
            if custom_prefix:
                prefix = custom_prefix
            elif use_counter:
                if linked_item:
                    if linked_item.type in ("Anime", "Series", "Podcast"):
                        prefix = "Episode"
                    elif linked_item.type in ("Manga", "Book", "Audiobook"):
                        prefix = "Chapter"
                    else:
                        prefix = "Part"
                else:
                    prefix = "Part"

            created_releases = []
            current_date = release_date
            current_count = start_count

            for idx in range(count):
                if use_counter and prefix:
                    final_content = f"{prefix} {current_count} {content_base}".strip()
                else:
                    final_content = content_base or "New Release"

                new_release = MediaRelease(
                    date=current_date,
                    release_time=release_time,
                    content=final_content,
                    item_id=item_id,
                    is_tracked=is_tracked,
                )
                db.session.add(new_release)
                created_releases.append(new_release)

                if freq == "weekly":
                    current_date += timedelta(weeks=1)
                elif freq == "daily":
                    current_date += timedelta(days=1)
                else:
                    current_date = _add_months(release_date, idx + 1)

                current_count += 1

            db.session.commit()
            return (
                jsonify(
                    {
                        "status": "success",
                        "count": len(created_releases),
                        "ids": [rel.id for rel in created_releases],
                    }
                ),
                201,
            )

        new_release = MediaRelease(
            date=release_date,
            release_time=release_time,
            content=content_base or "New Release",
            item_id=item_id,
            is_tracked=is_tracked,
        )
        db.session.add(new_release)
        db.session.commit()
        return jsonify({"status": "success", "id": new_release.id}), 201
    except Exception:
        logger.exception("Error creating release")
        db.session.rollback()
        return jsonify({"error": "Failed to create release"}), 500


@bp.route("/releases/<int:release_id>", methods=["PUT"])
def update_release(release_id: int) -> Tuple[Response, int]:
    """Update an existing release event."""
    release = db.session.get(MediaRelease, release_id)
    if not release:
        return jsonify({"error": "Release not found"}), 404

    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not data:
        return jsonify({"error": "No data provided"}), 400

    try:
        if "date" in data:
            if not data["date"]:
                return jsonify({"error": "Date cannot be empty"}), 400
            try:
                release.date = datetime.strptime(str(data["date"]), "%Y-%m-%d").date()
            except ValueError:
                return jsonify({"error": "Invalid date format"}), 400

        if "content" in data:
            content_val = str(data["content"] or "").strip()
            if not content_val:
                return jsonify({"error": "Content cannot be empty"}), 400
            release.content = content_val

        if "time" in data:
            if data["time"]:
                try:
                    release.release_time = datetime.strptime(
                        str(data["time"]), "%H:%M"
                    ).time()
                except ValueError:
                    return jsonify({"error": "Invalid time format. Use HH:MM"}), 400
            else:
                release.release_time = None

        if "itemId" in data:
            item_id = data["itemId"] or None
            if item_id is not None and not db.session.get(MediaItem, item_id):
                return jsonify({"error": "Linked media item not found"}), 400
            release.item_id = item_id

        if "isTracked" in data:
            release.is_tracked = bool(data["isTracked"])

        db.session.commit()
        return jsonify({"status": "success"}), 200
    except Exception:
        logger.exception("Error updating release %s", release_id)
        db.session.rollback()
        return jsonify({"error": "Failed to update release"}), 500


@bp.route("/releases/<int:release_id>", methods=["DELETE"])
def delete_release(release_id: int) -> Tuple[Response, int]:
    """Delete a release event by ID."""
    try:
        release = db.session.get(MediaRelease, release_id)
        if not release:
            return jsonify({"error": "Release not found"}), 404
        db.session.delete(release)
        db.session.commit()
        return jsonify({"status": "success"}), 200
    except Exception:
        logger.exception("Error deleting release %s", release_id)
        db.session.rollback()
        return jsonify({"error": "Failed to delete release"}), 500
