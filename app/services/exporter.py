"""Pure export serialization and full-backup archive builders for UpNext."""

import base64
import csv
import io
import json
import logging
import os
import re
import sys
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
from xml.etree.ElementTree import Element, SubElement, tostring

from app.config import BASE_DIR, STATIC_DIR, get_active_db_path, get_data_dir
from app.utils.backup_manager import sqlite_backup_file
from app.utils.constants import (
    MEDIA_COLOR_MAP,
    MEDIA_TYPE_REGISTRY,
    RATING_CLASS_MAP,
    RATING_MAP,
    STATUS_TEXT_MAP,
)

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
    "releaseDatePrecision",
    "tags",
    "abbreviations",
    "alternateTitles",
    "episodeCount",
    "volumeCount",
    "chapterCount",
    "wordCount",
    "pageCount",
    "avgDurationMinutes",
    "extraMetadata",
    "startedAt",
    "completedAt",
    "lastActivityAt",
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
        "dist-apk",
        "build",
        ".gradle",
        "htmlcov",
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
        "TODO.md",
    }
)

_ZIP_SPOOL_MAX_BYTES = 10 * 1024 * 1024

_XML_CTRL_CHARS_RE = re.compile(r"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]")
_XML_TAG_INVALID_RE = re.compile(r"[^A-Za-z0-9_.-]")
_ZIP_SAFE_ID_RE = re.compile(r"[^A-Za-z0-9_-]")
_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n")

_HTML_TEMPLATE_MAP = {
    "html_card": ("export_card.html", "export_card.css"),
    "html_accordion": ("export_accordion.html", "export_accordion.css"),
    "html_list": ("export_list.html", "export_list.css"),
}


def sanitize_xml_text(value: object) -> str:
    """Strip characters disallowed in XML 1.0 text nodes."""
    return _XML_CTRL_CHARS_RE.sub("", str(value))


def sanitize_xml_tag(name: str) -> str:
    """Coerce an arbitrary dict key into a valid XML element tag name."""
    cleaned = _XML_TAG_INVALID_RE.sub("_", str(name).strip())
    if not cleaned or not (cleaned[0].isalpha() or cleaned[0] == "_"):
        cleaned = f"field_{cleaned}"
    return cleaned


def sanitize_csv_cell(value: str) -> str:
    """Neutralize spreadsheet formula injection (including leading whitespace/newlines)."""
    if not value:
        return value
    stripped = value.lstrip(" \t\r\n")
    if value[0] in _CSV_FORMULA_PREFIXES or (
        stripped and stripped[0] in _CSV_FORMULA_PREFIXES
    ):
        return "'" + value
    return value


def sanitize_zip_item_id(item_id: object) -> str:
    """Coerce an item ID into a traversal-free filename stem for ZIP archives."""
    cleaned = _ZIP_SAFE_ID_RE.sub("_", str(item_id or "").strip()).strip("_")
    return cleaned or "item"


def sanitize_export_href(raw_url: object, *, allow_data_image: bool = False) -> str:
    """Return a safe URL for HTML exports, rejecting javascript:/vbscript:/unsafe schemes."""
    raw = str(raw_url or "").strip()
    if not raw:
        return ""
    if allow_data_image and raw.startswith("data:image/"):
        return raw
    if raw.startswith("//"):
        return ""
    parsed = urlsplit(raw)
    if parsed.scheme.lower() in ("http", "https"):
        return raw
    return ""


def generate_filename(prefix: str, extension: str) -> str:
    """Generate a timestamped export filename."""
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    return f"{prefix}_{timestamp}.{extension}"


def filter_items(items: List[dict], params: Dict[str, object]) -> List[dict]:
    """Filter exported items by privacy, type, status, and rating."""
    filtered = []
    # Only binary SQLite snapshots cannot drop rows; honor excludeHidden on all other formats.
    exclude_hidden = (
        False if params["format"] == "db" else bool(params["exclude_hidden"])
    )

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
            if item.get("status") == "Planning" and not item.get("rating"):
                filtered.append(item)
                continue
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


def _add_images_to_zip(
    zf: zipfile.ZipFile, cover_map: Dict[str, Tuple[bytes, str, str]]
) -> None:
    """Write collected binary cover images under ``images/`` inside a ZIP archive."""
    used_names = set()
    for item_id, (blob, _mime, ext) in cover_map.items():
        safe_stem = sanitize_zip_item_id(item_id)
        safe_ext = ext if ext and re.fullmatch(r"\.[A-Za-z0-9]{1,5}", ext) else ".bin"
        candidate = f"images/{safe_stem}{safe_ext}"
        counter = 1
        while candidate in used_names:
            candidate = f"images/{safe_stem}_{counter}{safe_ext}"
            counter += 1
        used_names.add(candidate)
        zf.writestr(candidate, blob)


def _create_spooled_zip(
    entry_name: str,
    entry_payload: bytes | str,
    cover_map: Dict[str, Tuple[bytes, str, str]],
) -> tempfile.SpooledTemporaryFile:
    """Pack a single serialized data entry and optional cover images into a spooled ZIP."""
    spooled = tempfile.SpooledTemporaryFile(max_size=_ZIP_SPOOL_MAX_BYTES)
    with zipfile.ZipFile(spooled, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(entry_name, entry_payload)
        _add_images_to_zip(zf, cover_map)
    return spooled


def process_items_for_export(
    items: List[dict],
    cover_map: Dict[str, Tuple[bytes, str, str]],
    include_covers: bool,
    base64_encode: bool = False,
    rewrite_zip_paths: bool = True,
    sanitize_html_urls: bool = False,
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
                safe_stem = sanitize_zip_item_id(item_id)
                new_item["coverUrl"] = f"images/{safe_stem}{ext}"
        elif not include_covers:
            raw_url = str(new_item.get("coverUrl") or "")
            if raw_url and not raw_url.startswith(("http://", "https://")):
                new_item["coverUrl"] = ""

        if sanitize_html_urls:
            new_item["coverUrl"] = sanitize_export_href(
                new_item.get("coverUrl"), allow_data_image=True
            )
            safe_links = []
            for link in new_item.get("externalLinks") or []:
                if not isinstance(link, dict):
                    continue
                safe_url = sanitize_export_href(link.get("url"))
                if safe_url:
                    safe_links.append(
                        {"label": link.get("label") or "Link", "url": safe_url}
                    )
            new_item["externalLinks"] = safe_links

        processed.append(new_item)
    return processed


def build_json_pure(
    items: List[dict], fields: List[str], include_covers: bool
) -> List[dict]:
    """Build projected pure-JSON item list without binary cover encoding."""
    processed = process_items_for_export(
        items,
        {},
        include_covers=include_covers,
        base64_encode=False,
        rewrite_zip_paths=False,
    )
    return (
        [filter_item_fields(item, fields) for item in processed]
        if fields
        else processed
    )


def build_json_zip(
    items: List[dict],
    fields: List[str],
    cover_map: Dict[str, Tuple[bytes, str, str]],
    include_covers: bool,
) -> Tuple[str, tempfile.SpooledTemporaryFile]:
    """Build a ZIP archive containing JSON data and optional cover images."""
    processed_items = process_items_for_export(
        items, cover_map, include_covers=include_covers, base64_encode=False
    )
    projected = (
        [filter_item_fields(item, fields) for item in processed_items]
        if fields
        else processed_items
    )
    json_data = json.dumps(projected, indent=2, ensure_ascii=False)
    spooled = _create_spooled_zip("upnext_library.json", json_data, cover_map)
    return generate_filename("upnext_raw_export", "zip"), spooled


def _format_csv_value(value: object) -> str:
    """Format an arbitrary item field value into a formula-safe CSV cell string."""
    if isinstance(value, list):
        if any(isinstance(entry, dict) for entry in value):
            text_val = json.dumps(value, ensure_ascii=False)
        else:
            text_val = ", ".join(str(v) for v in value)
    elif isinstance(value, dict):
        text_val = json.dumps(value, ensure_ascii=False) if value else ""
    elif isinstance(value, bool):
        text_val = "Yes" if value else "No"
    elif value is None:
        text_val = ""
    else:
        text_val = str(value)
    return sanitize_csv_cell(text_val)


def build_csv_zip(
    items: List[dict],
    fields: List[str],
    cover_map: Dict[str, Tuple[bytes, str, str]],
    include_covers: bool,
) -> Tuple[str, tempfile.SpooledTemporaryFile]:
    """Build a ZIP archive containing UTF-8 BOM formula-safe CSV and optional covers."""
    processed_items = process_items_for_export(
        items, cover_map, include_covers=include_covers, base64_encode=False
    )
    csv_fields = list(fields) if fields else DEFAULT_CSV_FIELDS

    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=csv_fields, extrasaction="ignore")
    writer.writeheader()

    for item in processed_items:
        writer.writerow(
            {field: _format_csv_value(item.get(field, "")) for field in csv_fields}
        )

    spooled = _create_spooled_zip(
        "upnext_library.csv", output.getvalue().encode("utf-8-sig"), cover_map
    )
    return generate_filename("upnext_csv_export", "zip"), spooled


def _serialize_list_to_xml(parent_el: Element, key: str, value_list: list) -> None:
    """Serialize a list to sanitized XML child elements."""
    child_tag = sanitize_xml_tag(key[:-1] if key.endswith("s") else f"{key}_item")
    for entry in value_list:
        child_el = SubElement(parent_el, child_tag)
        if isinstance(entry, dict):
            for k, v in entry.items():
                sub_el = SubElement(child_el, sanitize_xml_tag(str(k)))
                sub_el.text = sanitize_xml_text(v) if v is not None else ""
        else:
            child_el.text = sanitize_xml_text(entry) if entry is not None else ""


def build_xml_zip(
    items: List[dict],
    fields: List[str],
    cover_map: Dict[str, Tuple[bytes, str, str]],
    include_covers: bool,
) -> Tuple[str, tempfile.SpooledTemporaryFile]:
    """Build a ZIP archive containing well-formed pretty-printed XML and optional covers."""
    processed_items = process_items_for_export(
        items, cover_map, include_covers=include_covers, base64_encode=False
    )

    root = Element("library")
    root.set("exported", datetime.now().isoformat())
    root.set("count", str(len(processed_items)))

    for item in processed_items:
        item_data = filter_item_fields(item, fields) if fields else item
        item_el = SubElement(root, "item")
        item_el.set("id", sanitize_xml_text(item.get("id", "")))

        for key, value in item_data.items():
            if key == "id":
                continue
            field_el = SubElement(item_el, sanitize_xml_tag(key))
            if isinstance(value, list):
                _serialize_list_to_xml(field_el, key, value)
            elif isinstance(value, dict):
                field_el.text = (
                    sanitize_xml_text(json.dumps(value, ensure_ascii=False))
                    if value
                    else ""
                )
            elif isinstance(value, bool):
                field_el.text = "true" if value else "false"
            elif value is not None:
                field_el.text = sanitize_xml_text(value)

    ET.indent(root, space="  ")
    xml_data = '<?xml version="1.0" encoding="utf-8"?>\n' + tostring(
        root, encoding="unicode"
    )
    spooled = _create_spooled_zip(
        "upnext_library.xml", xml_data.encode("utf-8"), cover_map
    )
    return generate_filename("upnext_xml_export", "zip"), spooled


def snapshot_active_db() -> Tuple[str, str]:
    """Create a consistent SQLite snapshot of the active DB and return ``(download_name, path)``."""
    active_path = get_active_db_path()
    if not os.path.isfile(active_path):
        raise FileNotFoundError("Active database file not found")

    tmp_fd, tmp_path = tempfile.mkstemp(suffix=".db", prefix="upnext_export_")
    os.close(tmp_fd)
    try:
        sqlite_backup_file(active_path, tmp_path)
    except Exception:
        remove_temp_file(tmp_path)
        raise
    return generate_filename("library_backup", "db"), tmp_path


def remove_temp_file(path: str) -> None:
    """Best-effort removal of a temporary export file."""
    if os.path.exists(path):
        try:
            os.remove(path)
        except OSError:
            pass


def build_html_document(
    items: List[dict],
    fields: List[str],
    format_param: str,
    cover_map: Dict[str, Tuple[bytes, str, str]],
    include_covers: bool,
    renderer: Callable[..., str],
) -> Tuple[str, bytes]:
    """Render a self-contained HTML export with inline CSS and base64 cover images."""
    processed_items = process_items_for_export(
        items,
        cover_map,
        include_covers=include_covers,
        base64_encode=True,
        sanitize_html_urls=True,
    )
    effective_fields = list(fields) if fields else list(DEFAULT_CSV_FIELDS)
    template_name, css_file_name = _HTML_TEMPLATE_MAP.get(
        format_param, ("export_list.html", "export_list.css")
    )

    css_content = ""
    css_path = os.path.join(STATIC_DIR, "css", css_file_name)
    if os.path.isfile(css_path):
        with open(css_path, "r", encoding="utf-8") as handle:
            css_content = handle.read()

    child_label_map = {
        k: v.get("childLabel", "Parts") for k, v in MEDIA_TYPE_REGISTRY.items()
    }
    html_content = renderer(
        template_name,
        items=processed_items,
        fields=effective_fields,
        now=datetime.now(),
        RATING_MAP=RATING_MAP,
        RATING_CLASS_MAP=RATING_CLASS_MAP,
        MEDIA_COLOR_MAP=MEDIA_COLOR_MAP,
        STATUS_TEXT_MAP=STATUS_TEXT_MAP,
        CHILD_LABEL_MAP=child_label_map,
    )
    if css_content:
        html_content = html_content.replace("/* UP_NEXT_CSS_INJECT */", css_content, 1)

    return generate_filename(f"upnext_{format_param}", "html"), html_content.encode(
        "utf-8"
    )


def _is_excluded_rel_path(
    rel_path: str, full_path: str, active_config_real: str
) -> bool:
    """Return True if a file should be excluded from full backup archives."""
    parts = Path(rel_path).parts
    if any(part in EXCLUDE_DIR_NAMES for part in parts[:-1]):
        return True
    filename = parts[-1] if parts else ""
    if filename in EXCLUDE_FILE_NAMES:
        return True
    if filename.startswith((".env.", ".import_")) or (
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
            ".db-wal",
            ".db-shm",
            ".db-journal",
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


def build_full_backup_zip(
    data_dir: Optional[str] = None,
) -> Tuple[str, tempfile.SpooledTemporaryFile]:
    """
    Build a portable backup ZIP containing online SQLite snapshots of all ``DATA_DIR``
    databases and (when not frozen) application source files.
    """
    is_frozen = bool(getattr(sys, "frozen", False))
    resolved_data_dir = data_dir or get_data_dir()
    data_dir_real = os.path.realpath(resolved_data_dir)
    active_config_real = os.path.realpath(
        os.path.join(resolved_data_dir, "config.json")
    )

    spooled = tempfile.SpooledTemporaryFile(max_size=_ZIP_SPOOL_MAX_BYTES)
    with tempfile.TemporaryDirectory(prefix="upnext_full_snap_") as snap_dir:
        with zipfile.ZipFile(spooled, "w", zipfile.ZIP_DEFLATED) as zf:
            added_arcnames = set()

            if os.path.isdir(resolved_data_dir):
                for entry in sorted(os.listdir(resolved_data_dir)):
                    if not entry.endswith(".db") or entry.startswith(".import_"):
                        continue
                    src_db = os.path.join(resolved_data_dir, entry)
                    if os.path.islink(src_db) or not os.path.isfile(src_db):
                        continue
                    snap_db = os.path.join(snap_dir, entry)
                    try:
                        sqlite_backup_file(src_db, snap_db)
                        arc = f"data/{entry}"
                        zf.write(snap_db, arcname=arc)
                        added_arcnames.add(arc)
                    except Exception as exc:
                        logger.warning("Could not snapshot database %s: %s", entry, exc)

            if not is_frozen:
                for root, dirs, files in os.walk(BASE_DIR, followlinks=False):
                    dirs[:] = [
                        d
                        for d in dirs
                        if d not in EXCLUDE_DIR_NAMES
                        and not os.path.islink(os.path.join(root, d))
                    ]
                    for filename in files:
                        file_path = os.path.join(root, filename)
                        if os.path.islink(file_path):
                            continue
                        try:
                            if (
                                filename.endswith(".db")
                                and os.path.commonpath(
                                    [os.path.realpath(file_path), data_dir_real]
                                )
                                == data_dir_real
                            ):
                                continue
                        except ValueError:
                            pass
                        rel_path = os.path.relpath(file_path, BASE_DIR)
                        arc = rel_path.replace("\\", "/")
                        if arc in added_arcnames or _is_excluded_rel_path(
                            rel_path, file_path, active_config_real
                        ):
                            continue
                        try:
                            zf.write(file_path, arcname=arc)
                            added_arcnames.add(arc)
                        except OSError as exc:
                            logger.warning(
                                "Could not add file to backup: %s - %s", rel_path, exc
                            )

            zf.writestr("BACKUP_README.md", _generate_backup_readme())

    return generate_filename("upnext_full_backup", "zip"), spooled
