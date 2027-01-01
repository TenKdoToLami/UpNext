"""Tests for exports, image processing, and SSE batch image optimization."""

import io
import json
import zipfile
from xml.etree import ElementTree as ET

import pytest
from PIL import Image

from app.utils.image_processor import (
    generate_thumbnail,
    get_default_image_settings,
    get_image_dimensions,
    process_image,
)


def _make_rgba_png(size=(120, 180)) -> bytes:
    """Create a synthetic RGBA PNG image."""
    img = Image.new("RGBA", size, (30, 144, 255, 180))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_image_processor_resizes_and_validates():
    """process_image should resize, composite RGBA -> RGB for JPEG, and reject corrupted input."""
    png_bytes = _make_rgba_png(size=(400, 600))
    webp_bytes, webp_mime = process_image(
        png_bytes, target_width=200, target_format="image/webp", quality=80
    )
    assert webp_mime == "image/webp"
    with Image.open(io.BytesIO(webp_bytes)) as out_img:
        assert out_img.size == (200, 300)

    jpeg_bytes, jpeg_mime = process_image(
        png_bytes, target_width=200, target_format="image/jpeg", quality=85
    )
    assert jpeg_mime == "image/jpeg"
    with Image.open(io.BytesIO(jpeg_bytes)) as out_jpg:
        assert out_jpg.mode == "RGB"

    with pytest.raises(ValueError):
        process_image(b"")
    with pytest.raises(ValueError):
        process_image(b"not-an-image")

    width, fmt, qual = get_default_image_settings(
        {
            "appSettings": {
                "imageSettings": {"width": 600, "format": "image/webp", "quality": 0.9}
            }
        }
    )
    assert (width, fmt, qual) == (600, "image/webp", 90)

    thumb_bytes, thumb_mime = generate_thumbnail(webp_bytes, max_width=120)
    assert thumb_mime == "image/webp"
    assert get_image_dimensions(thumb_bytes) == (120, 180)


def test_image_processor_only_decodes_safe_formats():
    """Formats outside the allowlist must be rejected before their decoder runs."""
    img = Image.new("RGB", (64, 64), (30, 144, 255))
    for fmt in ("TIFF", "BMP", "PPM"):
        buf = io.BytesIO()
        img.save(buf, format=fmt)
        with pytest.raises(ValueError, match="Invalid or corrupted"):
            process_image(buf.getvalue())
        assert get_image_dimensions(buf.getvalue()) == (None, None)
    for fmt in ("JPEG", "PNG", "WEBP", "GIF"):
        buf = io.BytesIO()
        img.save(buf, format=fmt)
        assert get_image_dimensions(buf.getvalue()) == (64, 64)


def test_export_formats_json_csv_xml_html_and_db(client, sample_item_payload):
    """Export endpoint should produce valid pure JSON, zipped JSON/CSV/XML (formula-safe), HTML, and DB."""
    formula_item = dict(sample_item_payload)
    formula_item["title"] = '=HYPERLINK("http://evil", "Click")'
    formula_item["notes"] = "@cmd"

    png_bytes = _make_rgba_png((80, 120))
    create_resp = client.post(
        "/api/items",
        data={
            "data": json.dumps(formula_item),
            "image": (io.BytesIO(png_bytes), "cover.png"),
        },
        content_type="multipart/form-data",
    )
    assert create_resp.status_code == 200

    # Pure JSON
    pure_resp = client.get("/api/export?format=json_pure&fields=title,type,rating")
    assert pure_resp.status_code == 200
    pure_data = pure_resp.get_json()
    assert len(pure_data) == 1
    assert set(pure_data[0].keys()) == {"title", "type", "rating"}

    # Zipped raw JSON
    raw_resp = client.get("/api/export?format=json_raw&includeCovers=true")
    assert raw_resp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(raw_resp.data)) as zf:
        names = zf.namelist()
        assert "upnext_library.json" in names
        assert any(name.startswith("images/") for name in names)

    # Zipped CSV with formula injection neutralization
    csv_resp = client.get(
        "/api/export?format=csv&fields=title,notes&includeCovers=false"
    )
    assert csv_resp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(csv_resp.data)) as zf:
        csv_text = zf.read("upnext_library.csv").decode("utf-8-sig")
        assert "'=HYPERLINK" in csv_text
        assert "'@cmd" in csv_text

    # Zipped XML parses cleanly
    xml_resp = client.get("/api/export?format=xml&includeCovers=false")
    assert xml_resp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(xml_resp.data)) as zf:
        root = ET.fromstring(zf.read("upnext_library.xml"))
        assert root.tag == "library"
        assert root.attrib["count"] == "1"

    # HTML export contains inline CSS and escaped title
    html_resp = client.get(
        "/api/export?format=html_list&includeCovers=true&fields=title,coverUrl,type,status"
    )
    assert html_resp.status_code == 200
    html_body = html_resp.data.decode("utf-8")
    assert "data:image/" in html_body
    assert "/* UP_NEXT_CSS_INJECT */" not in html_body

    # SQLite DB snapshot begins with SQLite file magic header
    db_resp = client.get("/api/export?format=db")
    assert db_resp.status_code == 200
    assert db_resp.data.startswith(b"SQLite format 3\x00")


def test_optimize_images_sse_stream(client, sample_item_payload):
    """Batch optimization route should stream progress events and finish with done stats."""
    png_bytes = _make_rgba_png((300, 450))
    resp = client.post(
        "/api/items",
        data={
            "data": json.dumps(sample_item_payload),
            "image": (io.BytesIO(png_bytes), "cover.png"),
        },
        content_type="multipart/form-data",
    )
    assert resp.status_code == 200

    sse_resp = client.post(
        "/api/admin/optimize-images",
        json={"width": 150, "format": "image/webp", "quality": 75},
    )
    assert sse_resp.status_code == 200
    payload_text = sse_resp.data.decode("utf-8")
    events = [
        json.loads(line.removeprefix("data: "))
        for line in payload_text.splitlines()
        if line.startswith("data: ")
    ]
    assert events
    assert events[-1].get("done") is True
    assert events[-1]["stats"]["processed"] == 1

    items = client.get("/api/items").get_json()
    assert len(items) == 1
    assert "thumb=1" in items[0]["coverThumbUrl"]
    assert items[0]["coverWidth"] == 150
    assert items[0]["coverHeight"] == 225


def test_export_privacy_xss_csv_and_html_fields(client, sample_item_payload):
    """Exports must honor excludeHidden on raw/clipboard formats, neutralize HTML XSS, and gate review properly."""
    visible_item = dict(sample_item_payload)
    visible_item["title"] = "<script>alert(1)</script>"
    visible_item["notes"] = " =CMD|' /C calc'!A0"
    visible_item["review"] = "Secret review body"
    visible_item["rating"] = 4
    visible_item["extraMetadata"] = {"platform": "PC"}
    visible_item["externalLinks"] = [
        {"label": "GoodLink", "url": "https://example.com/ok"},
    ]

    hidden_item = dict(sample_item_payload)
    hidden_item["title"] = "Private Vault Secret"
    hidden_item["isHidden"] = True

    resp_vis = client.post(
        "/api/items",
        data={"data": json.dumps(visible_item)},
        content_type="multipart/form-data",
    )
    assert resp_vis.status_code == 200
    vis_id = resp_vis.get_json()["item"]["id"]

    # Inject a legacy/imported javascript: URL directly into DB to verify defense-in-depth HTML sanitization
    from app.database import db
    from app.models import MediaMetadata

    with client.application.app_context():
        meta = db.session.get(MediaMetadata, vis_id)
        meta.external_links = [
            {"label": "BadLink", "url": "javascript:alert(1)"},
            {"label": "GoodLink", "url": "https://example.com/ok"},
        ]
        db.session.commit()

    assert (
        client.post(
            "/api/items",
            data={"data": json.dumps(hidden_item)},
            content_type="multipart/form-data",
        ).status_code
        == 200
    )

    # 1. Privacy: excludeHidden=true must filter hidden items in json_pure, json_raw, csv, xml
    pure = client.get("/api/export?format=json_pure&excludeHidden=true").get_json()
    assert [i["title"] for i in pure] == ["<script>alert(1)</script>"]

    raw_resp = client.get(
        "/api/export?format=json_raw&excludeHidden=true&includeCovers=false"
    )
    with zipfile.ZipFile(io.BytesIO(raw_resp.data)) as zf:
        raw_items = json.loads(zf.read("upnext_library.json").decode("utf-8"))
        assert len(raw_items) == 1

    csv_resp = client.get(
        "/api/export?format=csv&excludeHidden=true&fields=title,notes,extraMetadata&includeCovers=false"
    )
    with zipfile.ZipFile(io.BytesIO(csv_resp.data)) as zf:
        import csv as csv_mod

        csv_text = zf.read("upnext_library.csv").decode("utf-8-sig")
        assert "Private Vault Secret" not in csv_text
        rows = list(csv_mod.DictReader(io.StringIO(csv_text)))
        assert len(rows) == 1
        assert rows[0]["notes"].startswith("' =CMD")
        assert json.loads(rows[0]["extraMetadata"]) == {"platform": "PC"}

    xml_resp = client.get(
        "/api/export?format=xml&excludeHidden=true&includeCovers=false"
    )
    with zipfile.ZipFile(io.BytesIO(xml_resp.data)) as zf:
        xml_text = zf.read("upnext_library.xml").decode("utf-8")
        assert "Private Vault Secret" not in xml_text
        assert '{"platform": "PC"}' in xml_text

    # 2. HTML XSS, default fields, and review gating across html_list, html_accordion, html_card
    for fmt in ("html_list", "html_accordion"):
        # Default fields when omitted
        default_html = client.get(
            f"/api/export?format={fmt}&excludeHidden=true&includeCovers=false"
        ).data.decode("utf-8")
        assert "&lt;script&gt;alert(1)&lt;/script&gt;" in default_html
        assert "<script>alert(1)</script>" not in default_html
        assert "javascript:alert(1)" not in default_html
        assert "https://example.com/ok" in default_html
        assert "Private Vault Secret" not in default_html

        # Selecting rating without review must NOT emit review text
        rating_only = client.get(
            f"/api/export?format={fmt}&fields=title,rating&includeCovers=false"
        ).data.decode("utf-8")
        assert "MASTERPIECE" in rating_only
        assert "Secret review body" not in rating_only

        # Selecting review without rating MUST emit review text
        review_only = client.get(
            f"/api/export?format={fmt}&fields=title,review&includeCovers=false"
        ).data.decode("utf-8")
        assert "Secret review body" in review_only

    card_html = client.get(
        "/api/export?format=html_card&excludeHidden=true&includeCovers=false"
    ).data.decode("utf-8")
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in card_html


def test_export_zip_slip_and_full_export_safety(
    client, sample_item_payload, tmp_path, monkeypatch
):
    """_add_images_to_zip must block Zip Slip and /api/export/full must snapshot DATA_DIR safely."""
    from app.services.exporter import _add_images_to_zip

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        _add_images_to_zip(zf, {"../../evil": (b"PNG", "image/png", ".png")})
    with zipfile.ZipFile(io.BytesIO(buf.getvalue())) as zf:
        for name in zf.namelist():
            assert ".." not in name
            assert name.startswith("images/")

    # Seed an item and a secret config file in DATA_DIR, then test frozen-mode full export
    client.post(
        "/api/items",
        data={"data": json.dumps(sample_item_payload)},
        content_type="multipart/form-data",
    )
    import sys

    monkeypatch.setattr(sys, "frozen", True, raising=False)
    full_resp = client.get("/api/export/full")
    assert full_resp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(full_resp.data)) as zf:
        names = zf.namelist()
        assert "BACKUP_README.md" in names
        assert any(n.startswith("data/") and n.endswith(".db") for n in names)
        assert not any(n.endswith("config.json") for n in names)
        # Verify frozen mode did NOT walk source files outside data/
        assert not any(n.startswith("app/") for n in names)
