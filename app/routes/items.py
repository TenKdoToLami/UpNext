"""Core Media Items API routes (CRUD and duplicate detection)."""

import json
import logging
import uuid
from typing import Any, Dict

from flask import Blueprint, jsonify, request

from app.database import db
from app.models import MediaItem, utc_now_naive
from app.services.data_manager import DataManager
from app.utils.config_manager import load_config
from app.utils.constants import MEDIA_TYPES, STATUS_TYPES
from app.utils.image_processor import get_default_image_settings, process_image
from app.utils.security import fetch_safe_external_image

bp = Blueprint("items", __name__, url_prefix="/api")
data_manager = DataManager()
logger = logging.getLogger(__name__)


@bp.route("/items", methods=["GET"])
def get_items():
    """Retrieve all library items sorted by most recently updated."""
    items = data_manager.get_items()
    items.sort(key=lambda item: item.get("updatedAt") or "", reverse=True)
    return jsonify(items)


@bp.route("/items/check", methods=["GET"])
def check_duplicate():
    """Check whether an item with the same title or alternate title and type exists."""
    title = request.args.get("title", "").strip()
    media_type = request.args.get("type", "").strip()
    exclude_id = request.args.get("exclude_id")

    if not title or not media_type:
        return jsonify({"exists": False, "item": None})

    stmt = db.select(MediaItem).where(
        db.func.lower(MediaItem.title) == title.lower(),
        MediaItem.type == media_type,
    )
    if exclude_id:
        stmt = stmt.where(MediaItem.id != exclude_id)

    existing = db.session.execute(stmt).scalars().first()
    if existing:
        return jsonify(
            {
                "exists": True,
                "item": {
                    "id": existing.id,
                    "title": existing.title,
                    "type": existing.type,
                },
            }
        )

    alt_stmt = db.select(
        MediaItem.id, MediaItem.title, MediaItem.alternate_titles
    ).where(MediaItem.type == media_type)
    if exclude_id:
        alt_stmt = alt_stmt.where(MediaItem.id != exclude_id)

    title_lower = title.lower()
    for cid, ctitle, calts in db.session.execute(alt_stmt).all():
        if not isinstance(calts, list):
            continue
        if any(isinstance(t, str) and t.lower() == title_lower for t in calts):
            return jsonify(
                {
                    "exists": True,
                    "item": {"id": cid, "title": ctitle, "type": media_type},
                }
            )

    return jsonify({"exists": False, "item": None})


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
        if image_file and image_file.filename:
            raw_data = image_file.read()
            processed_blob, actual_mime = process_image(
                raw_data,
                target_width=target_width,
                target_format=target_format,
                quality=target_quality,
            )
            form_data["cover_image"] = processed_blob
            form_data["cover_mime"] = actual_mime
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
                    form_data["cover_image"] = processed_blob
                    form_data["cover_mime"] = actual_mime
                    form_data["coverUrl"] = cover_url
                    logger.info("Processed external cover image as %s", actual_mime)
                except ValueError as exc:
                    raise ValueError(f"Invalid cover URL: {exc}") from exc
                except Exception as exc:
                    logger.warning(
                        "Failed to download cover from %s: %s", cover_url, exc
                    )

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

        return jsonify({"status": "success", "item": data_manager.get_item(item_id)})

    except ValueError as exc:
        logger.warning("Validation failure in save_item: %s", exc)
        return jsonify({"status": "error", "message": str(exc)}), 400
    except Exception:
        logger.exception("Unexpected error in save_item")
        return jsonify({"status": "error", "message": "Internal server error"}), 500


@bp.route("/items/<item_id>", methods=["DELETE"])
def delete_item(item_id: str):
    """Delete an item by its ID."""
    try:
        if not data_manager.get_item(item_id):
            return jsonify({"status": "error", "message": "Item not found"}), 404
        if not data_manager.delete_item(item_id):
            return jsonify({"status": "error", "message": "Failed to delete item"}), 500
        return jsonify({"status": "success"})
    except Exception:
        logger.exception("Error deleting item %s", item_id)
        return jsonify({"status": "error", "message": "Failed to delete item"}), 500


def _validate_item(data: Dict[str, Any], is_update: bool = False) -> None:
    """Validate required fields, types, statuses, and rating bounds."""
    title = data.get("title")
    if not is_update or "title" in data:
        if not isinstance(title, str) or not title.strip():
            raise ValueError("Title is required")

    item_type = data.get("type")
    if not is_update or "type" in data:
        if item_type not in MEDIA_TYPES:
            raise ValueError(f"Invalid media type: {item_type}")

    if "status" in data:
        status = data.get("status")
        if status not in STATUS_TYPES:
            raise ValueError(f"Invalid status: {status}")

    if "rating" in data and data.get("rating") is not None:
        try:
            rating = int(data["rating"])
        except (TypeError, ValueError) as exc:
            raise ValueError("Rating must be an integer") from exc
        if rating < 0 or rating > 5:
            raise ValueError("Rating must be between 0 and 5")
