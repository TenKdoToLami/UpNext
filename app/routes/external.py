"""External metadata provider search, details, key management, and safe image proxy routes."""

import logging
import threading

from flask import Blueprint, Response, current_app, has_app_context, jsonify, request

from app.config import get_data_dir
from app.utils.config_manager import load_config, save_config
from app.utils.constants import MEDIA_TYPE_REGISTRY, MEDIA_TYPES
from app.utils.security import (
    check_rate_limit,
    fetch_safe_external_image,
    require_local_client,
    sanitize_external_id,
)

bp = Blueprint("external", __name__, url_prefix="/api")
logger = logging.getLogger(__name__)

_SERVICE_LOCK = threading.Lock()
_external_api_service = None
_external_api_data_dir = None

VALID_SOURCES = frozenset(
    {
        "anilist",
        "tmdb",
        "openlibrary",
        "tvmaze",
        "mangadex",
        "googlebooks",
        "comicvine",
        "steam",
        "rawg",
        "vndb",
        "bgg",
        "itunes",
    }
)

MANAGED_API_KEYS = ("tmdb", "googlebooks", "comicvine", "rawg", "bgg")

_KEY_REQUIRED_MESSAGES = {
    "tmdb": (
        "TMDB API key not configured",
        "Please add your TMDB API key in Settings -> API Keys.",
    ),
    "comicvine": (
        "Comic Vine API key not configured",
        "Please add your Comic Vine API key in Settings -> API Keys.",
    ),
    "rawg": (
        "RAWG API key not configured",
        "Please add your RAWG API key in Settings -> API Keys.",
    ),
    "bgg": (
        "BoardGameGeek API token not configured",
        "BoardGameGeek requires a registered application Bearer token. Add it in Settings -> API Keys.",
    ),
}


def _get_external_api_service():
    """Return the thread-safe singleton ExternalAPIService initialized from active DATA_DIR."""
    global _external_api_service, _external_api_data_dir
    current_dir = get_data_dir()
    with _SERVICE_LOCK:
        if _external_api_service is None or _external_api_data_dir != current_dir:
            from app.services.external_api import ExternalAPIService

            if _external_api_service is not None:
                try:
                    _external_api_service.close()
                except Exception:
                    pass
            config = load_config(data_dir=current_dir)
            keys = config.get("apiKeys", {})
            _external_api_service = ExternalAPIService(
                tmdb_api_key=keys.get("tmdb", ""),
                google_books_api_key=keys.get("googlebooks", ""),
                comic_vine_api_key=keys.get("comicvine", ""),
                rawg_api_key=keys.get("rawg", ""),
                bgg_api_key=keys.get("bgg", ""),
            )
            _external_api_data_dir = current_dir
        if has_app_context():
            current_app.extensions["external_api"] = _external_api_service
        return _external_api_service


def _effective_source_for_type(media_type, explicit_source):
    """Resolve the active provider source for key-requirement checks."""
    if explicit_source:
        return explicit_source
    config = load_config(data_dir=get_data_dir())
    priorities = config.get("searchPriorities", {})
    prio = str(priorities.get(media_type) or "").strip().lower()
    if prio in VALID_SOURCES:
        return prio
    reg = MEDIA_TYPE_REGISTRY.get(media_type) or {}
    return reg.get("defaultProvider")


def _check_source_key(service, source, *, explicit: bool = True, media_type: str = ""):
    """Return an error JSON response tuple when a required API key is missing."""
    if not source or source not in _KEY_REQUIRED_MESSAGES:
        return None
    # Non-explicit defaults for Series/Anime/Game gracefully fall back to keyless providers
    if not explicit and (
        (source == "tmdb" and media_type in ("Series", "Anime"))
        or (source == "rawg" and media_type == "Game")
    ):
        return None

    client = getattr(service, source, None)
    if client is not None and not getattr(client, "api_key", None):
        err, msg = _KEY_REQUIRED_MESSAGES[source]
        return jsonify({"error": err, "message": msg, "source": source}), 400
    return None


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
        effective_source = _effective_source_for_type(media_type, source)
        key_err = _check_source_key(
            service,
            effective_source,
            explicit=source is not None,
            media_type=media_type,
        )
        if key_err is not None:
            return key_err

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
        key_err = _check_source_key(
            service, source, explicit=True, media_type=media_type
        )
        if key_err is not None:
            return key_err

        details = service.get_details(external_id, media_type, source)
        if not details:
            return jsonify({"error": "Item not found"}), 404

        return jsonify({"item": details})
    except Exception:
        logger.exception("External details fetch failed")
        return jsonify({"error": "Failed to fetch details"}), 500


@bp.route("/external/update-key", methods=["POST"])
@require_local_client(
    "API key updates are only allowed from localhost", use_error_key=True
)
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
        for key_name in MANAGED_API_KEYS:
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
@require_local_client(
    "Search priority updates are only allowed from localhost", use_error_key=True
)
def update_search_priority():
    """Update the preferred default search provider for a media type."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON payload"}), 400

    media_type = data.get("type")
    source = str(data.get("source") or "").strip().lower()
    if media_type not in MEDIA_TYPES or source not in VALID_SOURCES:
        return jsonify({"error": "Invalid media type or source"}), 400

    allowed_sources = (MEDIA_TYPE_REGISTRY.get(media_type) or {}).get("providers", [])
    if source not in allowed_sources:
        return (
            jsonify(
                {
                    "error": f"Source '{source}' is not supported for media type '{media_type}'"
                }
            ),
            400,
        )

    data_dir = get_data_dir()
    config = load_config(data_dir=data_dir)
    priorities = dict(config.get("searchPriorities", {}))
    priorities[media_type] = source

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

    client_ip = (request.remote_addr or "local").strip()
    if not check_rate_limit(f"proxy_image:{client_ip}", limit=60, window_seconds=60.0):
        return jsonify({"error": "Too many image proxy requests"}), 429

    try:
        raw_bytes, mime_type = fetch_safe_external_image(url, timeout=15)
        return Response(raw_bytes, mimetype=mime_type)
    except ValueError as exc:
        logger.warning("Blocked or invalid image proxy URL %s: %s", url, exc)
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        logger.warning("Image proxy failed for %s: %s", url, exc)
        return jsonify({"error": "Failed to fetch image"}), 502
