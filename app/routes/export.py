"""Export API routes for HTML, JSON, CSV, XML, SQLite DB, and full source backups."""

import base64
import csv
import io
import json
import logging
import mimetypes
import os
import re
import sqlite3
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Dict, Iterable, List, Tuple
from xml.etree import ElementTree as ET
from xml.etree.ElementTree import Element, SubElement, tostring

from flask import Blueprint, jsonify, render_template, request, send_file

from app.config import BASE_DIR, STATIC_DIR, get_active_db_path, get_data_dir
from app.database import db
from app.models import MediaCover
from app.services.data_manager import DataManager
from app.services.remote_db import is_local_client_request
from app.utils.constants import MEDIA_COLOR_MAP, RATING_MAP, STATUS_TEXT_MAP

bp = Blueprint("export", __name__, url_prefix="/api")
data_manager = DataManager()
logger = logging.getLogger(__name__)

VALID_EXPORT_FORMATS = frozenset(
    {
        "html_list",
        "html_card",
        "html_accordion",
        "json_raw",
        "json_pure",
        "csv",
        "xml",
        "db",
    }
)

DEFAULT_CSV_FIELDS = [
    "id",
    "title",
    "type",
    "status",
    "rating",
    "authors",
    "universe",
    "series",
    "seriesNumber",
    "progress",
    "description",
    "notes",
    "review",
    "coverUrl",
    "isHidden",
    "releaseDate",
    "tags",
    "abbreviations",
    "alternateTitles",
    "episodeCount",
    "volumeCount",
    "chapterCount",
    "wordCount",
    "pageCount",
    "avgDurationMinutes",
    "completedAt",
    "rereadCount",
    "externalLinks",
    "children",
]

EXCLUDE_DIR_NAMES = frozenset(
    {
        "__pycache__",
        ".git",
        ".venv",
        "venv",
        "env",
        ".vscode",
        ".idea",
        "node_modules",
        "dist",
        "build",
        ".pytest_cache",
        ".mypy_cache",
        ".ruff_cache",
        "backups",
    }
)

EXCLUDE_FILE_NAMES = frozenset(
    {
        ".env",
        ".DS_Store",
        "Thumbs.db",
        "UpNext",
        "UpNext.exe",
        "UpNext-server",
        "UpNext-server.exe",
        "UpNext.desktop",
        "deploy_demo.ps1",
        "AGENTS.md",
        "TODO_SCHEMA_MIGRATION.md",
    }
)

_ZIP_SPOOL_MAX_BYTES = 10 * 1024 * 1024

_XML_CTRL_CHARS_RE = re.compile(r"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]")
_XML_TAG_INVALID_RE = re.compile(r"[^A-Za-z0-9_.-]")
_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _sanitize_xml_text(value: object) -> str:
    """Strip characters disallowed in XML 1.0 text nodes."""
    return _XML_CTRL_CHARS_RE.sub("", str(value))


def _sanitize_xml_tag(name: str) -> str:
    """Coerce an arbitrary dict key into a valid XML element tag name."""
    cleaned = _XML_TAG_INVALID_RE.sub("_", str(name).strip())
    if not cleaned or not (cleaned[0].isalpha() or cleaned[0] == "_"):
        cleaned = f"field_{cleaned}"
    return cleaned


def _sanitize_csv_cell(value: str) -> str:
    """Neutralize spreadsheet formula injection when exporting CSV cells."""
    if value and value[0] in _CSV_FORMULA_PREFIXES:
        return "'" + value
    return value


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


def filter_items(items: List[dict], params: Dict[str, object]) -> List[dict]:
    """Filter exported items by privacy, type, status, and rating."""
    filtered = []
    is_raw_format = params["format"] in (
        "json_raw",
        "json_pure",
        "csv",
        "xml",
        "db",
    )
    exclude_hidden = False if is_raw_format else bool(params["exclude_hidden"])

    filter_types = params["filter_types"]
    filter_statuses = params["filter_statuses"]
    filter_ratings = params["filter_ratings"]

    for item in items:
        if exclude_hidden and item.get("isHidden"):
            continue
        if filter_types and item.get("type") not in filter_types:
            continue
        if filter_statuses and item.get("status") not in filter_statuses:
            continue
        if filter_ratings:
            try:
                rating = int(item.get("rating") or 0)
            except (ValueError, TypeError):
                rating = 0
            if rating not in filter_ratings:
                continue
        filtered.append(item)
    return filtered


def filter_item_fields(item: dict, fields: List[str]) -> dict:
    """Project ``item`` to only the requested keys when ``fields`` is non-empty."""
    if not fields:
        return item
    return {k: v for k, v in item.items() if k in fields}


def _load_cover_blobs(
    item_ids: Iterable[str], include_covers: bool
) -> Dict[str, Tuple[bytes, str, str]]:
    """
    Fetch binary cover BLOBs once for the given item IDs.

    Returns a mapping ``item_id -> (blob, mime, file_extension)``.
    """
    ids = [item_id for item_id in item_ids if item_id]
    if not include_covers or not ids:
        return {}

    covers: Dict[str, Tuple[bytes, str, str]] = {}
    stmt = db.select(MediaCover).where(
        MediaCover.item_id.in_(ids), MediaCover.cover_image.is_not(None)
    )
    for cover in db.session.execute(stmt).scalars().all():
        if not cover.cover_image:
            continue
        mime = cover.cover_mime or "image/jpeg"
        ext = mimetypes.guess_extension(mime) or ".jpg"
        covers[cover.item_id] = (cover.cover_image, mime, ext)
    return covers


def _add_images_to_zip(
    zf: zipfile.ZipFile, cover_map: Dict[str, Tuple[bytes, str, str]]
) -> None:
    """Write collected binary cover images under ``images/`` inside a ZIP archive."""
    for item_id, (blob, _mime, ext) in cover_map.items():
        zf.writestr(f"images/{item_id}{ext}", blob)


def _process_items_for_export(
    items: List[dict],
    cover_map: Dict[str, Tuple[bytes, str, str]],
    include_covers: bool,
    base64_encode: bool = False,
    rewrite_zip_paths: bool = True,
) -> List[dict]:
    """Prepare item dicts for export without redundant database round-trips."""
    processed = []
    for item in items:
        new_item = item.copy()
        item_id = new_item.get("id")
        cover_entry = cover_map.get(item_id) if item_id else None

        if cover_entry:
            blob, mime, ext = cover_entry
            if base64_encode:
                b64_str = base64.b64encode(blob).decode("ascii")
                new_item["coverUrl"] = f"data:{mime};base64,{b64_str}"
            elif rewrite_zip_paths:
                new_item["coverUrl"] = f"images/{item_id}{ext}"
        elif not include_covers:
            raw_url = str(new_item.get("coverUrl") or "")
            if raw_url and not raw_url.startswith(("http://", "https://")):
                new_item["coverUrl"] = ""

        processed.append(new_item)
    return processed


def create_zip_response(filename: str, zip_buffer):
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


def generate_filename(prefix: str, extension: str) -> str:
    """Generate a timestamped export filename."""
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    return f"{prefix}_{timestamp}.{extension}"


def export_json(
    items: List[dict],
    fields: List[str],
    cover_map: Dict[str, Tuple[bytes, str, str]],
    include_covers: bool,
):
    """Export items as JSON (plus optional ``images/``) in a compressed ZIP archive."""
    processed_items = _process_items_for_export(
        items, cover_map, include_covers=include_covers, base64_encode=False
    )
    export_items = (
        [filter_item_fields(item, fields) for item in processed_items]
        if fields
        else processed_items
    )
    json_data = json.dumps(export_items, indent=2, ensure_ascii=False)

    spooled = tempfile.SpooledTemporaryFile(max_size=_ZIP_SPOOL_MAX_BYTES)
    with zipfile.ZipFile(spooled, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("upnext_library.json", json_data)
        _add_images_to_zip(zf, cover_map)

    return create_zip_response(generate_filename("upnext_raw_export", "zip"), spooled)


def export_csv(
    items: List[dict],
    fields: List[str],
    cover_map: Dict[str, Tuple[bytes, str, str]],
    include_covers: bool,
):
    """Export items as UTF-8 BOM CSV with formula-injection protection inside a ZIP."""
    processed_items = _process_items_for_export(
        items, cover_map, include_covers=include_covers, base64_encode=False
    )
    csv_fields = list(fields) if fields else DEFAULT_CSV_FIELDS

    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=csv_fields, extrasaction="ignore")
    writer.writeheader()

    for item in processed_items:
        row = {}
        for field in csv_fields:
            value = item.get(field, "")
            if isinstance(value, list):
                if any(isinstance(entry, dict) for entry in value):
                    text_val = json.dumps(value, ensure_ascii=False)
                else:
                    text_val = ", ".join(str(v) for v in value)
            elif isinstance(value, bool):
                text_val = "Yes" if value else "No"
            elif value is None:
                text_val = ""
            else:
                text_val = str(value)

            row[field] = _sanitize_csv_cell(text_val)
        writer.writerow(row)

    csv_bytes = output.getvalue().encode("utf-8-sig")
    spooled = tempfile.SpooledTemporaryFile(max_size=_ZIP_SPOOL_MAX_BYTES)
    with zipfile.ZipFile(spooled, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("upnext_library.csv", csv_bytes)
        _add_images_to_zip(zf, cover_map)

    return create_zip_response(generate_filename("upnext_csv_export", "zip"), spooled)


def _serialize_list_to_xml(parent_el: Element, key: str, value_list: list) -> None:
    """Serialize a list to sanitized XML child elements."""
    child_tag = _sanitize_xml_tag(key[:-1] if key.endswith("s") else f"{key}_item")
    for entry in value_list:
        child_el = SubElement(parent_el, child_tag)
        if isinstance(entry, dict):
            for k, v in entry.items():
                sub_el = SubElement(child_el, _sanitize_xml_tag(str(k)))
                sub_el.text = _sanitize_xml_text(v) if v is not None else ""
        else:
            child_el.text = _sanitize_xml_text(entry) if entry is not None else ""


def export_xml(
    items: List[dict],
    fields: List[str],
    cover_map: Dict[str, Tuple[bytes, str, str]],
    include_covers: bool,
):
    """Export items as well-formed, pretty-printed XML inside a ZIP archive."""
    processed_items = _process_items_for_export(
        items, cover_map, include_covers=include_covers, base64_encode=False
    )

    root = Element("library")
    root.set("exported", datetime.now().isoformat())
    root.set("count", str(len(processed_items)))

    for item in processed_items:
        item_data = filter_item_fields(item, fields) if fields else item
        item_el = SubElement(root, "item")
        item_el.set("id", _sanitize_xml_text(item.get("id", "")))

        for key, value in item_data.items():
            if key == "id":
                continue
            field_el = SubElement(item_el, _sanitize_xml_tag(key))
            if isinstance(value, list):
                _serialize_list_to_xml(field_el, key, value)
            elif isinstance(value, bool):
                field_el.text = "true" if value else "false"
            elif value is not None:
                field_el.text = _sanitize_xml_text(value)

    ET.indent(root, space="  ")
    xml_data = '<?xml version="1.0" encoding="utf-8"?>\n' + tostring(
        root, encoding="unicode"
    )

    spooled = tempfile.SpooledTemporaryFile(max_size=_ZIP_SPOOL_MAX_BYTES)
    with zipfile.ZipFile(spooled, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("upnext_library.xml", xml_data.encode("utf-8"))
        _add_images_to_zip(zf, cover_map)

    return create_zip_response(generate_filename("upnext_xml_export", "zip"), spooled)


def export_db():
    """Export a consistent SQLite snapshot of the currently active database."""
    active_path = get_active_db_path()
    if not os.path.isfile(active_path):
        raise FileNotFoundError("Active database file not found")

    tmp_fd, tmp_path = tempfile.mkstemp(suffix=".db", prefix="upnext_export_")
    os.close(tmp_fd)
    try:
        src_conn = sqlite3.connect(active_path, timeout=10.0)
        dst_conn = sqlite3.connect(tmp_path, timeout=10.0)
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
            src_conn.close()
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        raise

    def _cleanup_tmp() -> None:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass

    response = send_file(
        tmp_path,
        mimetype="application/x-sqlite3",
        as_attachment=True,
        download_name=generate_filename("library_backup", "db"),
    )
    response.call_on_close(_cleanup_tmp)
    return response


def export_html(
    items: List[dict],
    fields: List[str],
    format_param: str,
    cover_map: Dict[str, Tuple[bytes, str, str]],
    include_covers: bool,
):
    """Export items as a single self-contained HTML file with inline CSS and images."""
    processed_items = _process_items_for_export(
        items, cover_map, include_covers=include_covers, base64_encode=True
    )

    template_map = {
        "html_card": ("export_card.html", "export_card.css"),
        "html_accordion": ("export_accordion.html", "export_accordion.css"),
        "html_list": ("export_list.html", "export_list.css"),
    }
    template_name, css_file_name = template_map.get(
        format_param, ("export_list.html", "export_list.css")
    )

    css_content = ""
    css_path = os.path.join(STATIC_DIR, "css", css_file_name)
    if os.path.isfile(css_path):
        with open(css_path, "r", encoding="utf-8") as handle:
            css_content = handle.read()

    html_content = render_template(
        template_name,
        items=processed_items,
        fields=fields,
        now=datetime.now(),
        RATING_MAP=RATING_MAP,
        MEDIA_COLOR_MAP=MEDIA_COLOR_MAP,
        STATUS_TEXT_MAP=STATUS_TEXT_MAP,
    )

    if css_content:
        html_content = html_content.replace("/* UP_NEXT_CSS_INJECT */", css_content, 1)

    memory_file = io.BytesIO(html_content.encode("utf-8"))
    return send_file(
        memory_file,
        mimetype="text/html",
        as_attachment=True,
        download_name=generate_filename(f"upnext_{format_param}", "html"),
    )


@bp.route("/export", methods=["GET"])
def export_data():
    """Export filtered library items in HTML, JSON, CSV, XML, or SQLite DB format."""
    params = parse_export_params()
    format_param = str(params["format"])
    if format_param not in VALID_EXPORT_FORMATS:
        return jsonify({"status": "error", "message": "Unsupported export format"}), 400

    try:
        if format_param == "db":
            return export_db()

        items = data_manager.get_items()
        items.sort(key=lambda item: item.get("updatedAt") or "", reverse=True)

        filtered = filter_items(items, params)
        include_covers = bool(params["include_covers"])
        fields: List[str] = list(params["fields"])  # type: ignore[arg-type]

        if format_param == "json_pure":
            processed = _process_items_for_export(
                filtered,
                {},
                include_covers=include_covers,
                base64_encode=False,
                rewrite_zip_paths=False,
            )
            export_items = (
                [filter_item_fields(item, fields) for item in processed]
                if fields
                else processed
            )
            return jsonify(export_items)

        cover_map = _load_cover_blobs(
            (item.get("id") for item in filtered), include_covers=include_covers
        )

        if format_param == "json_raw":
            return export_json(filtered, fields, cover_map, include_covers)
        if format_param == "csv":
            return export_csv(filtered, fields, cover_map, include_covers)
        if format_param == "xml":
            return export_xml(filtered, fields, cover_map, include_covers)
        return export_html(filtered, fields, format_param, cover_map, include_covers)
    except Exception:
        logger.exception("Export error")
        return jsonify({"status": "error", "message": "Export failed"}), 500


@bp.route("/export/full", methods=["GET"])
def export_full():
    """
    Export a full portable backup ZIP of the application and database files.

    Excludes virtualenvs, caches, logs, pre-restore artifacts, nested backup
    archives, secrets, and ``config.json`` (which may contain third-party API keys).
    """
    if not is_local_client_request():
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "Full backup export is only allowed from localhost",
                }
            ),
            403,
        )

    try:
        target_root = BASE_DIR
        active_config_real = os.path.realpath(
            os.path.join(get_data_dir(), "config.json")
        )

        def is_excluded_rel_path(rel_path: str, full_path: str) -> bool:
            parts = Path(rel_path).parts
            if any(part in EXCLUDE_DIR_NAMES for part in parts[:-1]):
                return True
            filename = parts[-1] if parts else ""
            if filename in EXCLUDE_FILE_NAMES:
                return True
            if filename.startswith(".env.") or (
                filename.startswith("RELEASE_v") and filename.endswith(".md")
            ):
                return True
            if filename.endswith(
                (
                    ".pyc",
                    ".pyo",
                    ".log",
                    ".pre_restore",
                    ".pem",
                    ".key",
                    ".jks",
                    ".keystore",
                )
            ):
                return True
            if rel_path.replace("\\", "/") == "data/config.json":
                return True
            try:
                if os.path.realpath(full_path) == active_config_real:
                    return True
            except OSError:
                pass
            return False

        spooled = tempfile.SpooledTemporaryFile(max_size=_ZIP_SPOOL_MAX_BYTES)
        with zipfile.ZipFile(spooled, "w", zipfile.ZIP_DEFLATED) as zf:
            for root, dirs, files in os.walk(target_root):
                dirs[:] = [d for d in dirs if d not in EXCLUDE_DIR_NAMES]
                for filename in files:
                    file_path = os.path.join(root, filename)
                    rel_path = os.path.relpath(file_path, target_root)
                    if is_excluded_rel_path(rel_path, file_path):
                        continue
                    try:
                        zf.write(file_path, arcname=rel_path)
                    except OSError as exc:
                        logger.warning(
                            "Could not add file to backup: %s - %s", rel_path, exc
                        )

            zf.writestr("BACKUP_README.md", _generate_backup_readme())

        return create_zip_response(
            generate_filename("upnext_full_backup", "zip"), spooled
        )
    except Exception:
        logger.exception("Full export error")
        return jsonify({"status": "error", "message": "Full backup failed"}), 500


def _generate_backup_readme() -> str:
    """Generate restore instructions bundled inside full backup archives."""
    return (
        f"# UpNext Full Backup\n\n"
        f"Created: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n\n"
        "## Restore Instructions\n\n"
        "1. Extract this archive to your desired location.\n"
        "2. If running from source, ensure you have Python 3.11+ and run "
        "`pip install -r requirements.txt`.\n"
        "3. Run `python manage.py run` (or launch your UpNext executable).\n\n"
        "## Notes\n\n"
        "* `data/` contains your `.db` libraries.\n"
        "* `data/config.json` is excluded to avoid exporting API keys.\n"
    )
