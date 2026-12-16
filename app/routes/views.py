"""HTML view routes and binary cover image delivery for UpNext."""

import io
import os

from flask import (
    Blueprint,
    abort,
    make_response,
    render_template,
    request,
    send_file,
)

from app.database import db
from app.models import MediaItem
from app.utils.security import ALLOWED_IMAGE_MIMES

bp = Blueprint("views", __name__)


def _render_page_with_asset_sync(template_name: str):
    """Render an HTML shell with no-cache so versioned asset URLs always stay fresh."""
    response = make_response(render_template(template_name))
    response.headers["Cache-Control"] = "no-cache"
    return response


@bp.route("/")
def index():
    """Serve the main single-page application shell (or touch shell on Android/mobile override)."""
    view_override = (request.args.get("view") or "").strip().lower()
    if view_override != "desktop" and (
        view_override == "mobile" or os.environ.get("UPNEXT_ANDROID") == "1"
    ):
        return _render_page_with_asset_sync("mobile.html")
    return _render_page_with_asset_sync("index.html")


@bp.route("/mobile")
def mobile_app():
    """Serve the dedicated touchscreen-first mobile application shell."""
    return _render_page_with_asset_sync("mobile.html")


@bp.route("/quick_add")
def quick_add():
    """Serve the standalone quick-add window."""
    return _render_page_with_asset_sync("quick_add.html")


@bp.route("/images/<item_id>")
def serve_image(item_id: str):
    """Serve a stored binary cover image with strict MIME allowlisting and cache headers."""
    lookup_id = item_id
    inline_v = None
    if "?" in item_id:
        lookup_id, query_tail = item_id.split("?", 1)
        if "v=" in query_tail:
            inline_v = query_tail

    item = db.session.get(MediaItem, lookup_id)
    if not item or not item.cover or not item.cover.cover_image:
        abort(404)

    mime = (item.cover.cover_mime or "image/jpeg").lower()
    if mime not in ALLOWED_IMAGE_MIMES:
        mime = "application/octet-stream"

    response = make_response(
        send_file(io.BytesIO(item.cover.cover_image), mimetype=mime)
    )
    if request.args.get("v") or inline_v:
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    else:
        response.headers["Cache-Control"] = "no-cache"
    return response
