"""External metadata provider search, details, key management, and safe image proxy routes."""

import logging
import threading

from flask import Blueprint, Response, jsonify, request

from app.config import get_data_dir
from app.utils.config_manager import load_config, save_config
from app.utils.constants import MEDIA_TYPES
from app.utils.security import fetch_safe_external_image, sanitize_external_id

bp = Blueprint("external", __name__, url_prefix="/api")
logger = logging.getLogger(__name__)

_SERVICE_LOCK = threading.Lock()
_external_api_service = None

VALID_SOURCES = frozenset(
    {
        "anilist",
        "tmdb",
        "openlibrary",
        "tvmaze",
        "mangadex",
        "googlebooks",
        "comicvine",
    }
)


def _get_external_api_service():
    """Return the thread-safe singleton ExternalAPIService initialized from config."""
    global _external_api_service
    with _SERVICE_LOCK:
        if _external_api_service is None:
            from app.services.external_api import ExternalAPIService

            config = load_config(data_dir=get_data_dir())
            keys = config.get("apiKeys", {})
            _external_api_service = ExternalAPIService(
                tmdb_api_key=keys.get("tmdb", ""),
                google_books_api_key=keys.get("googlebooks", ""),
                comic_vine_api_key=keys.get("comicvine", ""),
            )
        return _external_api_service


@bp.route("/external/search", methods=["GET"])
def external_search():
    """Search external APIs for media metadata."""
    query = request.args.get("q", "").strip()
    media_type = request.args.get("type", "").strip()
    raw_source = request.args.get("source")
    source = raw_source.strip().lower() if raw_source else None

    if not query:
        return jsonify({"error": "Query parameter 'q' is required"}), 400

    if media_type not in MEDIA_TYPES:
        return (
            jsonify(
                {
                    "error": f"Invalid media type. Must be one of: {', '.join(MEDIA_TYPES)}"
                }
            ),
            400,
        )

    if source is not None and source not in VALID_SOURCES:
        return jsonify({"error": "Invalid source"}), 400

    try:
        service = _get_external_api_service()
        resolved_source = source
        if not resolved_source:
            config = load_config(data_dir=get_data_dir())
            priorities = config.get("searchPriorities", {})
            default_map = {
                "Anime": "anilist",
                "Manga": "mangadex",
                "Book": "openlibrary",
                "Movie": "tmdb",
                "Series": "tmdb",
            }
            resolved_source = (
                str(priorities.get(media_type) or default_map[media_type])
                .strip()
                .lower()
            )

        if resolved_source == "tmdb" and not service.tmdb.api_key:
            return (
                jsonify(
                    {
                        "error": "TMDB API key not configured",
                        "message": "Please add your TMDB API key in Settings.",
                    }
                ),
                400,
            )

        results = service.search(query, media_type, source)
        return jsonify({"results": results})
    except Exception:
        logger.exception(
            "External search failed for query '%s', type '%s'", query, media_type
        )
        return jsonify({"error": "Search failed"}), 500


@bp.route("/external/details", methods=["GET"])
def external_details():
    """Fetch full normalized metadata for an item from an external API."""
    external_id = request.args.get("id", "").strip()
    media_type = request.args.get("type", "").strip()
    source = request.args.get("source", "").strip().lower()

    if not external_id:
        return jsonify({"error": "Query parameter 'id' is required"}), 400

    try:
        external_id = sanitize_external_id(external_id)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    if media_type not in MEDIA_TYPES:
        return (
            jsonify(
                {
                    "error": f"Invalid media type. Must be one of: {', '.join(MEDIA_TYPES)}"
                }
            ),
            400,
        )

    if source not in VALID_SOURCES:
        return jsonify({"error": "Invalid source"}), 400

    try:
        service = _get_external_api_service()
        if source == "tmdb" and not service.tmdb.api_key:
            return (
                jsonify(
                    {
                        "error": "TMDB API key not configured",
                        "message": "Please add your TMDB API key in Settings.",
                    }
                ),
                400,
            )

        details = service.get_details(external_id, media_type, source)
        if not details:
            return jsonify({"error": "Item not found"}), 404

        return jsonify({"item": details})
    except Exception:
        logger.exception("External details fetch failed")
        return jsonify({"error": "Failed to fetch details"}), 500


@bp.route("/external/update-key", methods=["POST"])
def update_external_api_key():
    """Update or clear external API keys at runtime."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON payload"}), 400

    try:
        service = _get_external_api_service()
        data_dir = get_data_dir()
        config = load_config(data_dir=data_dir)
        api_keys = dict(config.get("apiKeys", {}))

        updates = {}
        for key_name in ("tmdb", "googlebooks", "comicvine"):
            if key_name in data:
                val = data.get(key_name)
                cleaned = str(val).strip() if val is not None else ""
                api_keys[key_name] = cleaned
                updates[key_name] = cleaned

        if updates:
            service.update_keys(**updates)

        if not save_config({"apiKeys": api_keys}, data_dir=data_dir):
            return jsonify({"error": "Failed to persist API keys"}), 500

        return jsonify({"status": "success"})
    except Exception:
        logger.exception("Failed to update API key")
        return jsonify({"error": "Update failed"}), 500


@bp.route("/external/priority", methods=["POST"])
def update_search_priority():
    """Update the preferred default search provider for a media type."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON payload"}), 400

    media_type = data.get("type")
    source = data.get("source")
    if media_type not in MEDIA_TYPES or str(source or "").lower() not in VALID_SOURCES:
        return jsonify({"error": "Invalid media type or source"}), 400

    data_dir = get_data_dir()
    config = load_config(data_dir=data_dir)
    priorities = dict(config.get("searchPriorities", {}))
    priorities[media_type] = str(source).lower()

    if not save_config({"searchPriorities": priorities}, data_dir=data_dir):
        return jsonify({"error": "Failed to persist search priority"}), 500

    return jsonify({"status": "success"})


@bp.route("/proxy/image", methods=["GET"])
def proxy_image():
    """
    Safely proxy a remote raster image for the Image Editor canvas.

    Enforces public HTTP(S) URL validation (SSRF protection), byte size limits,
    and raster image format verification so SVG/HTML cannot be served on localhost.
    """
    url = request.args.get("url", "").strip()
    if not url:
        return jsonify({"error": "No URL provided"}), 400

    try:
        raw_bytes, mime_type = fetch_safe_external_image(url, timeout=15)
        return Response(raw_bytes, mimetype=mime_type)
    except ValueError as exc:
        logger.warning("Blocked or invalid image proxy URL %s: %s", url, exc)
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        logger.warning("Image proxy failed for %s: %s", url, exc)
        return jsonify({"error": "Failed to fetch image"}), 502
