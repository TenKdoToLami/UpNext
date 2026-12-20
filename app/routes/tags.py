"""Tag management API routes (CRUD and application-wide renaming)."""

import logging
import re

from flask import Blueprint, jsonify, request
from sqlalchemy.orm import load_only, noload

from app.database import db
from app.models import MediaItem, TagMeta

bp = Blueprint("tags", __name__, url_prefix="/api")
logger = logging.getLogger(__name__)

_HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


@bp.route("/tags", methods=["GET"])
def get_tags():
    """Return all tags with their persisted color and description metadata."""
    tags = db.session.execute(db.select(TagMeta)).scalars().all()
    return jsonify({tag.name: tag.to_dict() for tag in tags}), 200


@bp.route("/tags", methods=["POST"])
def save_tag():
    """Create or update a tag's hex color and description."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON payload"}), 400

    name = str(data.get("name") or "").strip()
    color = str(data.get("color") or "").strip()
    raw_description = data.get("description")
    description = str(raw_description) if raw_description is not None else ""

    if not name or len(name) > 100:
        return jsonify({"error": "Tag name must be 1..100 characters"}), 400
    if not _HEX_COLOR_RE.fullmatch(color):
        return jsonify({"error": "Color must be a #RRGGBB hex string"}), 400

    try:
        tag = db.session.get(TagMeta, name)
        if not tag:
            tag = TagMeta(name=name, color=color, description=description[:255])
            db.session.add(tag)
        else:
            tag.color = color
            if raw_description is not None:
                tag.description = description[:255]

        db.session.commit()
        return jsonify(tag.to_dict()), 200
    except Exception:
        logger.exception("Failed to save tag %s", name)
        db.session.rollback()
        return jsonify({"error": "Failed to save tag"}), 500


@bp.route("/tags/<path:name>", methods=["DELETE"])
def delete_tag(name: str):
    """Delete a tag and remove it from all tagged MediaItems."""
    try:
        tag = db.session.get(TagMeta, name)
        if tag:
            db.session.delete(tag)

        items = (
            db.session.execute(
                db.select(MediaItem).options(
                    load_only(MediaItem.id, MediaItem.tags),
                    noload(MediaItem.cover),
                    noload(MediaItem.user_data),
                    noload(MediaItem.metadata_info),
                )
            )
            .scalars()
            .all()
        )
        for item in items:
            if item.tags and name in item.tags:
                item.tags = [t for t in item.tags if t != name]

        db.session.commit()
        return jsonify({"status": "success", "success": True}), 200
    except Exception:
        logger.exception("Failed to delete tag %s", name)
        db.session.rollback()
        return jsonify({"error": "Failed to delete tag"}), 500


@bp.route("/tags/rename", methods=["POST"])
def rename_tag():
    """Rename a tag across TagMeta and all MediaItem tag lists."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON payload"}), 400

    old_name = str(data.get("oldName") or "").strip()
    new_name = str(data.get("newName") or "").strip()

    if not old_name or not new_name or len(new_name) > 100:
        return jsonify({"error": "Valid oldName and newName are required"}), 400

    if old_name == new_name:
        existing = db.session.get(TagMeta, new_name)
        return jsonify(existing.to_dict() if existing else {"status": "success"}), 200

    try:
        old_tag = db.session.get(TagMeta, old_name)
        new_tag = db.session.get(TagMeta, new_name)

        color = old_tag.color if old_tag else "#e4e4e7"
        desc = old_tag.description if old_tag else ""

        if not new_tag:
            new_tag = TagMeta(name=new_name, color=color, description=desc)
            db.session.add(new_tag)

        if old_tag:
            db.session.delete(old_tag)

        items = (
            db.session.execute(
                db.select(MediaItem).options(
                    load_only(MediaItem.id, MediaItem.tags),
                    noload(MediaItem.cover),
                    noload(MediaItem.user_data),
                    noload(MediaItem.metadata_info),
                )
            )
            .scalars()
            .all()
        )
        for item in items:
            if item.tags and old_name in item.tags:
                deduped = []
                seen = set()
                for tag_val in item.tags:
                    mapped = new_name if tag_val == old_name else tag_val
                    if mapped not in seen:
                        deduped.append(mapped)
                        seen.add(mapped)
                item.tags = deduped

        db.session.commit()
        return jsonify(new_tag.to_dict()), 200
    except Exception:
        logger.exception("Failed to rename tag %s -> %s", old_name, new_name)
        db.session.rollback()
        return jsonify({"error": "Failed to rename tag"}), 500
