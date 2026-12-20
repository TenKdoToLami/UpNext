"""HTML view routes and binary cover image delivery for UpNext."""

import io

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
    """Serve the main single-page application shell."""
    return _render_page_with_asset_sync("index.html")


@bp.route("/quick_add")
def quick_add():
    """Serve the standalone quick-add window."""
    return _render_page_with_asset_sync("quick_add.html")


@bp.route("/images/<item_id>")
def serve_image(item_id: str):
    """Serve a stored binary cover (or thumbnail with ``?thumb=1``) with safe headers."""
    lookup_id = item_id
    inline_v = None
    inline_thumb = False
    if "?" in item_id:
        lookup_id, query_tail = item_id.split("?", 1)
        if "v=" in query_tail:
            inline_v = query_tail
        if "thumb=1" in query_tail.split("&"):
            inline_thumb = True

    item = db.session.get(MediaItem, lookup_id)
    if not item or not item.cover:
        abort(404)

    want_thumb = request.args.get("thumb") == "1" or inline_thumb
    if want_thumb and item.cover.cover_thumb:
        blob = item.cover.cover_thumb
        mime = (item.cover.cover_thumb_mime or "image/webp").lower()
    elif item.cover.cover_image:
        blob = item.cover.cover_image
        mime = (item.cover.cover_mime or "image/jpeg").lower()
    else:
        abort(404)

    if mime not in ALLOWED_IMAGE_MIMES:
        mime = "application/octet-stream"

    response = make_response(send_file(io.BytesIO(blob), mimetype=mime))
    if request.args.get("v") or inline_v:
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    else:
        response.headers["Cache-Control"] = "no-cache"
    return response
