"""System configuration, update check, shutdown, and batch image optimization routes."""

import json
import logging
import os
import sqlite3
import threading
import time

from flask import (
    Blueprint,
    Response,
    current_app,
    jsonify,
    request,
    stream_with_context,
)
from packaging.version import InvalidVersion, Version

from app.config import get_active_db_path, get_data_dir
from app.services.db_lifecycle import dispose_active_engine, get_switch_lock
from app.services.lifecycle.shutdown import shutdown_runtime_resources
from app.services.migrations import LATEST_SCHEMA_VERSION
from app.services.updater import get_latest_release
from app.utils.config_manager import RESTRICTED_CONFIG_KEYS, load_config, save_config
from app.utils.constants import (
    DEFAULT_SEARCH_PRIORITIES,
    MEDIA_COLOR_MAP,
    MEDIA_TYPE_REGISTRY,
    MEDIA_TYPES,
    OPTIONAL_MEDIA_TYPES,
    RATING_CLASS_MAP,
    RATING_MAP,
    STATUS_TEXT_MAP,
    STATUS_TYPES,
)
from app.utils.image_processor import (
    MAX_IMAGE_QUALITY,
    MAX_IMAGE_WIDTH,
    MIN_IMAGE_QUALITY,
    MIN_IMAGE_WIDTH,
    SUPPORTED_IMAGE_FORMATS,
    generate_thumbnail,
    get_image_dimensions,
    process_image,
)
from app.utils.security import (
    has_valid_bearer_token,
    is_local_client_request,
    require_local_client,
    require_local_or_token,
    sanitize_db_filename,
)

bp = Blueprint("system", __name__, url_prefix="/api")
logger = logging.getLogger(__name__)
_OPTIMIZE_LOCK = threading.Lock()


def _parse_version(raw: str) -> Version:
    """Parse semantic version strings safely using ``packaging.version``."""
    try:
        return Version(str(raw).strip().lstrip("vV"))
    except InvalidVersion:
        return Version("0.0.0")


@bp.route("/config", methods=["GET"])
def get_config():
    """
    Return the application configuration with API secrets masked to booleans.
    """
    config = load_config(data_dir=get_data_dir())
    sanitized = dict(config)
    raw_keys = config.get("apiKeys")
    if isinstance(raw_keys, dict):
        sanitized["apiKeys"] = {k: bool(v) for k, v in raw_keys.items()}
    else:
        sanitized["apiKeys"] = {}
    if not (is_local_client_request() or has_valid_bearer_token()):
        sanitized.pop("remote_servers", None)
    elif isinstance(sanitized.get("remote_servers"), list):
        sanitized["remote_servers"] = [
            (
                {k: (bool(v) if k == "api_token" else v) for k, v in entry.items()}
                if isinstance(entry, dict)
                else entry
            )
            for entry in sanitized["remote_servers"]
        ]
    sanitized["schemaVersion"] = LATEST_SCHEMA_VERSION
    sanitized["mediaTypes"] = list(MEDIA_TYPES)
    sanitized["optionalMediaTypes"] = list(OPTIONAL_MEDIA_TYPES)
    sanitized["mediaTypeRegistry"] = MEDIA_TYPE_REGISTRY
    sanitized["statusTypes"] = list(STATUS_TYPES)
    sanitized["ratingMap"] = RATING_MAP
    sanitized["ratingClassMap"] = RATING_CLASS_MAP
    sanitized["mediaColorMap"] = MEDIA_COLOR_MAP
    sanitized["statusTextMap"] = STATUS_TEXT_MAP
    sanitized["defaultSearchPriorities"] = DEFAULT_SEARCH_PRIORITIES
    return jsonify(sanitized)


@bp.route("/config", methods=["POST"])
def update_config():
    """Merge partial UI/application configuration updates safely."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not data:
        return jsonify({"status": "error", "message": "No data provided"}), 400

    readonly_keys = {
        "schemaVersion",
        "mediaTypes",
        "optionalMediaTypes",
        "mediaTypeRegistry",
        "statusTypes",
        "ratingMap",
        "ratingClassMap",
        "mediaColorMap",
        "statusTextMap",
        "defaultSearchPriorities",
    }
    sanitized = {
        k: v
        for k, v in data.items()
        if k not in RESTRICTED_CONFIG_KEYS and k not in readonly_keys
    }

    if not (is_local_client_request() or has_valid_bearer_token()):
        sanitized.pop("window", None)
        if isinstance(sanitized.get("appSettings"), dict):
            app_settings = dict(sanitized["appSettings"])
            app_settings.pop("backupSettings", None)
            sanitized["appSettings"] = app_settings

    if "last_db" in sanitized:
        try:
            sanitized["last_db"] = sanitize_db_filename(sanitized["last_db"])
        except ValueError as exc:
            return jsonify({"status": "error", "message": str(exc)}), 400

    if not save_config(sanitized, data_dir=get_data_dir()):
        return jsonify({"status": "error", "message": "Failed to save config"}), 500
    return jsonify({"status": "success"})


@bp.route("/system/check_update", methods=["GET"])
def check_update():
    """Check GitHub Releases for a newer version of UpNext."""
    current_version = str(current_app.config.get("APP_VERSION", "0.0.0"))
    latest = get_latest_release()

    if not latest:
        return (
            jsonify(
                {
                    "current_version": current_version,
                    "error": "Could not fetch latest release info",
                }
            ),
            502,
        )

    update_available = _parse_version(latest["tag_name"]) > _parse_version(
        current_version
    )
    return jsonify(
        {
            "current_version": current_version,
            "latest_version": latest["tag_name"],
            "update_available": update_available,
            "download_url": latest["html_url"],
            "release_notes": latest["body"],
            "published_at": latest["published_at"],
        }
    )


@bp.route("/system/shutdown", methods=["POST"])
@require_local_client("Shutdown disabled in this environment")
def shutdown_app():
    """Cleanly dispose database resources, remove lock file, and exit desktop mode."""
    if os.environ.get("UPNEXT_HEADLESS") == "1":
        return (
            jsonify(
                {"status": "error", "message": "Shutdown disabled in this environment"}
            ),
            403,
        )

    shutdown_runtime_resources(app=current_app._get_current_object())

    def shutdown():
        time.sleep(0.5)
        os._exit(0)

    threading.Thread(target=shutdown, daemon=True).start()
    return jsonify({"status": "success", "message": "Shutting down..."})


@bp.route("/admin/optimize-images", methods=["POST"])
@require_local_or_token(
    "Image optimization requires localhost access or a valid API token",
    use_error_key=True,
)
def optimize_images():
    """Batch optimize stored cover images row-by-row via Server-Sent Events."""
    data_req = request.get_json(silent=True)
    if data_req is None:
        data_req = {}
    if not isinstance(data_req, dict):
        return jsonify({"error": "Invalid JSON payload"}), 400

    try:
        target_width = int(data_req.get("width", 800))
        target_quality = int(data_req.get("quality", 85))
    except (TypeError, ValueError):
        return jsonify({"error": "width and quality must be integers"}), 400

    target_format = str(data_req.get("format", "image/webp"))
    if target_format not in SUPPORTED_IMAGE_FORMATS:
        return jsonify({"error": f"Unsupported image format: {target_format}"}), 400
    if not (MIN_IMAGE_WIDTH <= target_width <= MAX_IMAGE_WIDTH):
        return (
            jsonify(
                {
                    "error": f"width must be between {MIN_IMAGE_WIDTH} and {MAX_IMAGE_WIDTH}"
                }
            ),
            400,
        )
    if not (MIN_IMAGE_QUALITY <= target_quality <= MAX_IMAGE_QUALITY):
        return (
            jsonify(
                {
                    "error": f"quality must be between {MIN_IMAGE_QUALITY} and {MAX_IMAGE_QUALITY}"
                }
            ),
            400,
        )

    db_path = get_active_db_path()
    if not db_path or db_path == ":memory:" or not os.path.isfile(db_path):
        return (
            jsonify(
                {"error": "Image optimization is not supported on in-memory databases"}
            ),
            400,
        )

    if not _OPTIMIZE_LOCK.acquire(blocking=False):
        return jsonify({"error": "Image optimization already in progress"}), 409

    app_obj = current_app._get_current_object()
    lock_released = False

    def _release_lock() -> None:
        nonlocal lock_released
        if not lock_released:
            lock_released = True
            _OPTIMIZE_LOCK.release()

    def generate():
        conn = None
        try:
            with get_switch_lock():
                dispose_active_engine(app_obj, close_proxy=True)
                conn = sqlite3.connect(db_path, timeout=15.0)
                cursor = conn.cursor()

                cursor.execute(
                    "SELECT item_id FROM media_covers WHERE cover_image IS NOT NULL"
                )
                item_ids = [row[0] for row in cursor.fetchall()]
                total = len(item_ids)

                yield f"data: {json.dumps({'progress': 0, 'total': total, 'message': 'Starting...'})}\n\n"

                processed = 0
                failed = 0
                original_size_total = 0
                new_size_total = 0

                for item_id in item_ids:
                    row = cursor.execute(
                        "SELECT cover_image FROM media_covers WHERE item_id = ?",
                        (item_id,),
                    ).fetchone()
                    if not row or not row[0]:
                        processed += 1
                        continue

                    blob = row[0]
                    original_size_total += len(blob)

                    try:
                        new_blob, actual_mime = process_image(
                            blob,
                            target_width=target_width,
                            target_format=target_format,
                            quality=target_quality,
                        )
                        thumb_blob, thumb_mime = generate_thumbnail(new_blob)
                        cover_w, cover_h = get_image_dimensions(new_blob)
                        cursor.execute(
                            "UPDATE media_covers SET cover_image = ?, cover_mime = ?, "
                            "cover_thumb = ?, cover_thumb_mime = ?, "
                            "cover_width = ?, cover_height = ? WHERE item_id = ?",
                            (
                                new_blob,
                                actual_mime,
                                thumb_blob,
                                thumb_mime,
                                cover_w,
                                cover_h,
                                item_id,
                            ),
                        )
                        new_size_total += len(new_blob)
                    except Exception as exc:
                        failed += 1
                        logger.error(
                            "Failed to optimize cover for %s: %s", item_id, exc
                        )

                    processed += 1
                    if processed % 10 == 0:
                        conn.commit()

                    if processed % 5 == 0 or processed == total:
                        yield (
                            "data: "
                            + json.dumps(
                                {
                                    "progress": processed,
                                    "total": total,
                                    "message": f"Processing {processed}/{total}",
                                }
                            )
                            + "\n\n"
                        )

                conn.commit()
                yield f"data: {json.dumps({'progress': total, 'total': total, 'message': 'Vacuuming database...'})}\n\n"
                cursor.execute("VACUUM")
                conn.commit()

                saved_bytes = original_size_total - new_size_total
                saved_mb = round(saved_bytes / (1024 * 1024), 2)
                yield f"data: {json.dumps({'done': True, 'stats': {'processed': processed - failed, 'failed': failed, 'savedMB': saved_mb}})}\n\n"
        except Exception:
            logger.exception("Image optimization failed")
            yield f"data: {json.dumps({'error': 'Image optimization failed'})}\n\n"
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
            _release_lock()

    response = Response(stream_with_context(generate()), mimetype="text/event-stream")
    response.call_on_close(_release_lock)
    return response
