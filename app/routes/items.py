"""Core Media Items API routes (CRUD and duplicate detection)."""

import json
import logging
import re
import uuid
from datetime import date
from typing import Any, Dict, Optional, Tuple
from urllib.parse import urlsplit

from flask import Blueprint, Response, jsonify, request

from app.config import get_active_db_path
from app.models import utc_now_naive
from app.services.data_manager import get_data_manager
from app.services.remote_db import compute_local_revision
from app.utils.config_manager import load_config
from app.utils.constants import (
    MAX_RATING,
    MEDIA_TYPE_REGISTRY,
    MEDIA_TYPES,
    MIN_RATING,
    STATUS_TYPES,
)
from app.utils.image_processor import (
    generate_thumbnail,
    get_default_image_settings,
    get_image_dimensions,
    process_image,
)
from app.utils.security import fetch_safe_external_image

bp = Blueprint("items", __name__, url_prefix="/api")
data_manager = get_data_manager()
logger = logging.getLogger(__name__)


@bp.route("/items", methods=["GET"])
def get_items():
    """Retrieve all library items sorted by most recently updated, with ETag support."""
    db_path = get_active_db_path()
    revision = compute_local_revision(db_path, db_path == ":memory:")
    etag = f'"{revision}"'
    if_none_match = request.headers.get("If-None-Match", "")
    if if_none_match and etag in {tag.strip() for tag in if_none_match.split(",")}:
        resp = Response(status=304)
        resp.headers["ETag"] = etag
        resp.headers["Cache-Control"] = "no-cache"
        return resp

    resp = jsonify(data_manager.get_items(sort_by_updated=True))
    resp.headers["ETag"] = etag
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@bp.route("/items/check", methods=["GET"])
def check_duplicate():
    """Check whether an item with the same title or alternate title and type exists."""
    title = request.args.get("title", "").strip()
    media_type = request.args.get("type", "").strip()
    exclude_id = request.args.get("exclude_id")

    match = data_manager.find_duplicate(title, media_type, exclude_id=exclude_id)
    return jsonify({"exists": match is not None, "item": match})


@bp.route("/items", methods=["POST"])
def save_item():
    """Create a new media item or update an existing one."""
    try:
        data_str = request.form.get("data")
        if not data_str:
            raise ValueError("No data provided in 'data' field.")

        form_data = json.loads(data_str)
        if not isinstance(form_data, dict):
            raise ValueError("Item payload must be a JSON object.")

        item_id = form_data.get("id")
        if item_id is not None and not isinstance(item_id, str):
            raise ValueError("Invalid item id.")

        _validate_item(form_data, is_update=bool(item_id))

        config = load_config()
        target_width, target_format, target_quality = get_default_image_settings(config)

        image_file = request.files.get("image")
        warnings = []
        if image_file and image_file.filename:
            raw_data = image_file.read()
            processed_blob, actual_mime = process_image(
                raw_data,
                target_width=target_width,
                target_format=target_format,
                quality=target_quality,
            )
            thumb_blob, thumb_mime = generate_thumbnail(processed_blob)
            cover_w, cover_h = get_image_dimensions(processed_blob)
            form_data["cover_image"] = processed_blob
            form_data["cover_mime"] = actual_mime
            form_data["cover_thumb"] = thumb_blob
            form_data["cover_thumb_mime"] = thumb_mime
            form_data["cover_width"] = cover_w
            form_data["cover_height"] = cover_h
            form_data["coverUrl"] = ""
            logger.info("Processed uploaded image as %s", actual_mime)
        else:
            cover_url = (request.form.get("cover_url") or "").strip()
            if cover_url:
                try:
                    raw_bytes, _ = fetch_safe_external_image(cover_url, timeout=10)
                    processed_blob, actual_mime = process_image(
                        raw_bytes,
                        target_width=target_width,
                        target_format=target_format,
                        quality=target_quality,
                    )
                    thumb_blob, thumb_mime = generate_thumbnail(processed_blob)
                    cover_w, cover_h = get_image_dimensions(processed_blob)
                    form_data["cover_image"] = processed_blob
                    form_data["cover_mime"] = actual_mime
                    form_data["cover_thumb"] = thumb_blob
                    form_data["cover_thumb_mime"] = thumb_mime
                    form_data["cover_width"] = cover_w
                    form_data["cover_height"] = cover_h
                    form_data["coverUrl"] = cover_url
                    logger.info("Processed external cover image as %s", actual_mime)
                except ValueError as exc:
                    raise ValueError(f"Invalid cover URL: {exc}") from exc
                except Exception as exc:
                    logger.warning(
                        "Failed to download cover from %s: %s", cover_url, exc
                    )
                    warnings.append(f"Cover image could not be downloaded: {exc}")

        now_iso = utc_now_naive().isoformat()
        if item_id:
            if not data_manager.get_item(item_id):
                return jsonify({"status": "error", "message": "Item not found"}), 404
            form_data["updatedAt"] = now_iso
            success = data_manager.update_item(item_id, form_data)
        else:
            item_id = str(uuid.uuid4())
            form_data["id"] = item_id
            form_data["createdAt"] = now_iso
            form_data["updatedAt"] = now_iso
            form_data["isHidden"] = bool(form_data.get("isHidden", False))
            success = data_manager.add_item(form_data)

        if not success:
            raise OSError("DataManager failed to persist changes.")

        response_payload: Dict[str, Any] = {
            "status": "success",
            "item": data_manager.get_item(item_id),
        }
        if warnings:
            response_payload["warnings"] = warnings
        return jsonify(response_payload)

    except ValueError as exc:
        logger.warning("Validation failure in save_item: %s", exc)
        return jsonify({"status": "error", "message": str(exc)}), 400
    except Exception:
        logger.exception("Unexpected error in save_item")
        return jsonify({"status": "error", "message": "Internal server error"}), 500


@bp.route("/items/<item_id>/progress", methods=["POST"])
def update_item_progress(item_id: str):
    """Increment, decrement, or directly set an item's progress in one tap."""
    try:
        existing = data_manager.get_item(item_id)
        if not existing:
            return jsonify({"status": "error", "message": "Item not found"}), 404

        payload = request.get_json(silent=True)
        if payload is None:
            payload = {}
        if not isinstance(payload, dict):
            return jsonify({"status": "error", "message": "Invalid JSON payload"}), 400

        updated = dict(existing)
        total = _resolve_item_total_units(existing)

        if "progress" in payload and payload.get("progress") is not None:
            new_progress = str(payload["progress"]).strip()[:100]
            parsed_num = _extract_current_progress_num(new_progress)
        else:
            try:
                delta = int(payload.get("delta", 1))
            except (TypeError, ValueError):
                return (
                    jsonify({"status": "error", "message": "delta must be an integer"}),
                    400,
                )
            new_progress, parsed_num = _compute_stepped_progress(
                str(existing.get("progress") or ""),
                str(existing.get("type") or ""),
                delta,
                total,
            )

        updated["progress"] = new_progress
        updated["updatedAt"] = utc_now_naive().isoformat()
        updated.pop("lastActivityAt", None)

        if (
            total is not None
            and total > 0
            and parsed_num is not None
            and parsed_num >= total
            and updated.get("status") == "Reading/Watching"
        ):
            updated["status"] = "Completed"
            if not updated.get("completedAt"):
                updated["completedAt"] = date.today().isoformat()

        if not data_manager.update_item(item_id, updated):
            return (
                jsonify({"status": "error", "message": "Failed to update progress"}),
                500,
            )
        return jsonify({"status": "success", "item": data_manager.get_item(item_id)})
    except Exception:
        logger.exception("Error updating progress for item %s", item_id)
        return jsonify({"status": "error", "message": "Failed to update progress"}), 500


def _resolve_item_total_units(item: Dict[str, Any]) -> Optional[int]:
    """Return the relevant total unit count (episodes, chapters, or pages) for an item."""
    mtype = item.get("type")
    candidates = (
        (item.get("episodeCount"),)
        if mtype in ("Anime", "Series", "Podcast")
        else (
            (item.get("chapterCount"), item.get("volumeCount"))
            if mtype == "Manga"
            else (
                (item.get("chapterCount"), item.get("volumeCount"))
                if mtype in ("Game", "Visual Novel", "Board Game")
                else (item.get("pageCount"), item.get("chapterCount"))
            )
        )
    )
    for val in candidates:
        if isinstance(val, int) and val > 0:
            return val
    return None


def _extract_current_progress_num(raw_progress: str) -> Optional[int]:
    """Extract the leading integer progress counter from a free-form progress string."""
    match = re.search(r"(\d+)", raw_progress or "")
    return int(match.group(1)) if match else None


def _compute_stepped_progress(
    raw_progress: str, media_type: str, delta: int, total: Optional[int]
) -> Tuple[str, int]:
    """Step a free-form progress string (e.g. ``Ep 8/12``, ``Ch 42``, ``15``) by ``delta``."""
    cleaned = raw_progress.strip()
    slash_match = re.match(r"^([^\d]*?)(\d+)\s*/\s*(\d+)(.*)$", cleaned)
    if slash_match:
        prefix, cur_s, denom_s, suffix = slash_match.groups()
        denom = int(denom_s)
        next_val = max(0, int(cur_s) + delta)
        if denom > 0:
            next_val = min(next_val, denom)
        return f"{prefix}{next_val}/{denom}{suffix}".strip(), next_val

    single_match = re.match(r"^([^\d]*?)(\d+)(.*)$", cleaned)
    if single_match:
        prefix, cur_s, suffix = single_match.groups()
        next_val = max(0, int(cur_s) + delta)
        if total and total > 0:
            next_val = min(next_val, total)
            if not suffix.strip():
                label = prefix or _default_unit_prefix(media_type)
                return f"{label}{next_val}/{total}".strip(), next_val
        return f"{prefix}{next_val}{suffix}".strip(), next_val

    next_val = max(0, delta)
    if total and total > 0:
        next_val = min(next_val, total)
        return f"{_default_unit_prefix(media_type)}{next_val}/{total}".strip(), next_val
    return f"{_default_unit_prefix(media_type)}{next_val}".strip(), next_val


def _default_unit_prefix(media_type: str) -> str:
    """Return a readable unit prefix for newly initialized progress counters."""
    entry = MEDIA_TYPE_REGISTRY.get(media_type)
    if entry is not None:
        return str(entry.get("unitPrefix") or "")
    return ""


@bp.route("/items/<item_id>", methods=["DELETE"])
def delete_item(item_id: str):
    """Delete an item by its ID."""
    try:
        if not data_manager.delete_item(item_id):
            return jsonify({"status": "error", "message": "Item not found"}), 404
        return jsonify({"status": "success"})
    except Exception:
        logger.exception("Error deleting item %s", item_id)
        return jsonify({"status": "error", "message": "Failed to delete item"}), 500


def _validate_item(data: Dict[str, Any], is_update: bool = False) -> None:
    """Validate required fields, types, statuses, URL schemes, and numeric bounds."""
    title = data.get("title")
    if not is_update or "title" in data:
        if not isinstance(title, str) or not title.strip():
            raise ValueError("Title is required")
        if len(title) > 500:
            raise ValueError("Title exceeds maximum length (500 characters)")

    item_type = data.get("type")
    if not is_update or "type" in data:
        if item_type not in MEDIA_TYPES:
            raise ValueError(f"Invalid media type: {item_type}")

    if "status" in data:
        status = data.get("status")
        if status not in STATUS_TYPES:
            raise ValueError(f"Invalid status: {status}")

    if "rating" in data and data.get("rating") is not None:
        if isinstance(data["rating"], bool):
            raise ValueError("Rating must be an integer")
        try:
            rating = int(data["rating"])
        except (TypeError, ValueError) as exc:
            raise ValueError("Rating must be an integer") from exc
        if rating < MIN_RATING or rating > MAX_RATING:
            raise ValueError(f"Rating must be between {MIN_RATING} and {MAX_RATING}")

    for int_field in (
        "rereadCount",
        "episodeCount",
        "chapterCount",
        "volumeCount",
        "pageCount",
        "wordCount",
        "avgDurationMinutes",
    ):
        if int_field in data and data.get(int_field) not in (None, ""):
            raw_val = data[int_field]
            if isinstance(raw_val, bool):
                raise ValueError(f"{int_field} must be a non-negative integer")
            try:
                parsed_int = int(raw_val)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"{int_field} must be a non-negative integer") from exc
            if parsed_int < 0:
                raise ValueError(f"{int_field} must be a non-negative integer")

    for list_field in (
        "authors",
        "tags",
        "alternateTitles",
        "abbreviations",
        "children",
        "externalLinks",
    ):
        if list_field in data and data.get(list_field) is not None:
            if not isinstance(data[list_field], list):
                raise ValueError(f"{list_field} must be a list")

    if "externalLinks" in data and isinstance(data.get("externalLinks"), list):
        for link in data["externalLinks"]:
            if not isinstance(link, dict):
                raise ValueError("Each external link must be an object")
            raw_url = str(link.get("url") or "").strip()
            if raw_url:
                parsed = urlsplit(raw_url)
                if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
                    raise ValueError(
                        "External links must use valid http:// or https:// URLs"
                    )

    if "coverUrl" in data and data.get("coverUrl"):
        raw_cover = str(data["coverUrl"]).strip()
        if raw_cover.lower().startswith(("javascript:", "vbscript:", "data:text/")):
            raise ValueError("Invalid coverUrl scheme")

    if "extraMetadata" in data and data.get("extraMetadata") is not None:
        if not isinstance(data.get("extraMetadata"), dict):
            raise ValueError("extraMetadata must be a JSON object")

    if "releaseDatePrecision" in data and data.get("releaseDatePrecision") is not None:
        prec = str(data.get("releaseDatePrecision")).strip().lower()
        if prec not in ("", "year", "month", "day"):
            raise ValueError(
                "releaseDatePrecision must be 'year', 'month', 'day', or empty"
            )
