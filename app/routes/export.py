"""Export API routes for HTML, JSON, CSV, XML, SQLite DB, and full source backups."""

import io
import logging
from typing import Dict, List

from flask import Blueprint, jsonify, render_template, request, send_file

from app.services.data_manager import get_data_manager
from app.services.exporter import (
    VALID_EXPORT_FORMATS,
    build_csv_zip,
    build_full_backup_zip,
    build_html_document,
    build_json_pure,
    build_json_zip,
    build_xml_zip,
    filter_items,
    remove_temp_file,
    snapshot_active_db,
)
from app.utils.security import (
    has_valid_bearer_token,
    is_local_client_request,
    require_local_client,
)

bp = Blueprint("export", __name__, url_prefix="/api")
data_manager = get_data_manager()
logger = logging.getLogger(__name__)


def parse_export_params() -> Dict[str, object]:
    """Parse and normalize export query parameters."""
    return {
        "format": request.args.get("format", "html_list"),
        "fields": [f for f in request.args.get("fields", "").split(",") if f],
        "filter_types": [
            t for t in request.args.get("filterTypes", "").split(",") if t
        ],
        "filter_statuses": [
            s for s in request.args.get("filterStatuses", "").split(",") if s
        ],
        "filter_ratings": [
            int(r)
            for r in request.args.get("filterRatings", "").split(",")
            if r.isdigit()
        ],
        "exclude_hidden": request.args.get("excludeHidden", "false").lower() == "true",
        "include_covers": request.args.get("includeCovers", "true").lower() == "true",
    }


def _create_zip_response(filename: str, zip_buffer):
    """Stream a spooled or in-memory ZIP archive as an attachment download."""
    zip_buffer.seek(0)
    response = send_file(
        zip_buffer,
        mimetype="application/zip",
        as_attachment=True,
        download_name=filename,
    )
    response.call_on_close(zip_buffer.close)
    return response


@bp.route("/export", methods=["GET"])
def export_data():
    """Export filtered library items in HTML, JSON, CSV, XML, or SQLite DB format."""
    params = parse_export_params()
    format_param = str(params["format"])
    if format_param not in VALID_EXPORT_FORMATS:
        return jsonify({"status": "error", "message": "Unsupported export format"}), 400

    try:
        if format_param == "db":
            if not (is_local_client_request() or has_valid_bearer_token()):
                return (
                    jsonify(
                        {
                            "status": "error",
                            "message": (
                                "Database snapshot download requires localhost access "
                                "or a valid API token"
                            ),
                        }
                    ),
                    403,
                )
            filename, tmp_path = snapshot_active_db()
            response = send_file(
                tmp_path,
                mimetype="application/x-sqlite3",
                as_attachment=True,
                download_name=filename,
            )
            response.call_on_close(lambda: remove_temp_file(tmp_path))
            return response

        items = data_manager.get_items(sort_by_updated=True)
        filtered = filter_items(items, params)
        include_covers = bool(params["include_covers"])
        fields: List[str] = list(params["fields"])  # type: ignore[arg-type]

        if format_param == "json_pure":
            return jsonify(build_json_pure(filtered, fields, include_covers))

        cover_map = (
            data_manager.get_cover_blobs(item.get("id") for item in filtered)
            if include_covers
            else {}
        )

        zip_builders = {
            "json_raw": build_json_zip,
            "csv": build_csv_zip,
            "xml": build_xml_zip,
        }
        if format_param in zip_builders:
            filename, spooled = zip_builders[format_param](
                filtered, fields, cover_map, include_covers
            )
            return _create_zip_response(filename, spooled)

        filename, html_bytes = build_html_document(
            filtered,
            fields,
            format_param,
            cover_map,
            include_covers,
            render_template,
        )
        return send_file(
            io.BytesIO(html_bytes),
            mimetype="text/html",
            as_attachment=True,
            download_name=filename,
        )
    except Exception:
        logger.exception("Export error")
        return jsonify({"status": "error", "message": "Export failed"}), 500


@bp.route("/export/full", methods=["GET"])
@require_local_client("Full backup export is only allowed from localhost")
def export_full():
    """Export a full portable backup ZIP of source files (non-frozen) and DB snapshots."""
    try:
        filename, spooled = build_full_backup_zip()
        return _create_zip_response(filename, spooled)
    except Exception:
        logger.exception("Full export error")
        return jsonify({"status": "error", "message": "Full backup failed"}), 500
