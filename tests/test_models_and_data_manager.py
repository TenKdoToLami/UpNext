"""Unit and API tests for models, DataManager, and item CRUD routes."""

import io
import json
import time
import urllib.parse
import uuid
from datetime import date

from PIL import Image

from app.database import db
from app.models import MediaItem
from app.services.data_manager import (
    DataManager,
    parse_flexible_date,
    parse_flexible_date_with_precision,
)


def _make_png_bytes(color=(120, 40, 200), size=(64, 96)) -> bytes:
    """Generate a valid in-memory PNG image payload."""
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_parse_flexible_date_variants():
    """Flexible date parser should handle ISO full dates, year-month, year, and invalid values."""
    assert parse_flexible_date("2024-05-19") == date(2024, 5, 19)
    assert parse_flexible_date("2024-05") == date(2024, 5, 1)
    assert parse_flexible_date("2024") == date(2024, 1, 1)
    assert parse_flexible_date(date(2023, 1, 2)) == date(2023, 1, 2)
    assert parse_flexible_date("") is None
    assert parse_flexible_date("not-a-date") is None

    assert parse_flexible_date_with_precision("2024-05-19") == (
        date(2024, 5, 19),
        "day",
    )
    assert parse_flexible_date_with_precision("2024-05") == (date(2024, 5, 1), "month")
    assert parse_flexible_date_with_precision("2024") == (date(2024, 1, 1), "year")
    assert parse_flexible_date_with_precision("") == (None, "")


def test_data_manager_crud_lifecycle(app, sample_item_payload):
    """DataManager should create, retrieve, update, and delete normalized MediaItems."""
    dm = DataManager()
    item_id = str(uuid.uuid4())
    payload = dict(sample_item_payload)
    payload["id"] = item_id

    with app.app_context():
        assert dm.add_item(payload) is True

        fetched = dm.get_item(item_id)
        assert fetched is not None
        assert fetched["title"] == "Steins;Gate"
        assert fetched["tags"] == ["Sci-Fi", "Thriller"]
        assert fetched["episodeCount"] == 24
        assert fetched["completedAt"] is None
        assert fetched["startedAt"] is not None
        assert fetched["lastActivityAt"] is not None
        assert fetched["releaseDatePrecision"] == "day"

        prev_activity = fetched["lastActivityAt"]

        # Editing non-activity fields (notes/tags) must NOT bump lastActivityAt
        assert (
            dm.update_item(
                item_id,
                {"notes": "Minor note edit", "tags": ["Sci-Fi", "Time Travel"]},
            )
            is True
        )
        after_note = dm.get_item(item_id)
        assert after_note["lastActivityAt"] == prev_activity

        # Updating progress strictly bumps lastActivityAt
        time.sleep(0.015)
        assert dm.update_item(item_id, {"progress": "14"}) is True
        after_prog = dm.get_item(item_id)
        assert after_prog["lastActivityAt"] > prev_activity

        # Explicit release date precision override persists
        assert (
            dm.update_item(
                item_id,
                {"releaseDate": "2011-01-01", "releaseDatePrecision": "year"},
            )
            is True
        )
        after_rel = dm.get_item(item_id)
        assert after_rel["releaseDate"] == "2011-01-01"
        assert after_rel["releaseDatePrecision"] == "year"

        all_items = dm.get_items()
        assert len(all_items) == 1

        updated_ok = dm.update_item(
            item_id,
            {
                "status": "Completed",
                "rating": 4,
                "notes": "Updated notes",
                "tags": ["Classic"],
            },
        )
        assert updated_ok is True

        refetched = dm.get_item(item_id)
        assert refetched is not None
        assert refetched["status"] == "Completed"
        assert refetched["rating"] == 4
        assert refetched["notes"] == "Updated notes"
        assert refetched["tags"] == ["Classic"]
        # Moving status -> Completed sets completedAt automatically
        assert refetched["completedAt"] is not None

        assert dm.delete_item(item_id) is True
        assert dm.get_item(item_id) is None
        assert db.session.get(MediaItem, item_id) is None


def test_items_api_crud_and_duplicate_check(client, sample_item_payload):
    """Items API should validate payloads, persist items + cover uploads, detect duplicates, and delete."""
    # Empty payload rejected
    bad_resp = client.post("/api/items", data={})
    assert bad_resp.status_code == 400

    # Invalid rating rejected
    invalid_rating = dict(sample_item_payload, rating=9)
    bad_rating_resp = client.post(
        "/api/items", data={"data": json.dumps(invalid_rating)}
    )
    assert bad_rating_resp.status_code == 400

    # Valid multipart create with PNG cover upload
    png_bytes = _make_png_bytes()
    create_resp = client.post(
        "/api/items",
        data={
            "data": json.dumps(sample_item_payload),
            "image": (io.BytesIO(png_bytes), "cover.png"),
        },
        content_type="multipart/form-data",
    )
    assert create_resp.status_code == 200
    body = create_resp.get_json()
    assert body["status"] == "success"
    created = body["item"]
    item_id = created["id"]
    assert created["coverUrl"].startswith(f"{item_id}?v=")
    assert created["coverThumbUrl"].startswith(f"{item_id}?v=")
    assert "thumb=1" in created["coverThumbUrl"]
    assert (created["coverWidth"], created["coverHeight"]) == (64, 96)

    # Thumbnail endpoint serves WebP thumbnail cleanly
    thumb_resp = client.get(f"/images/{created['coverThumbUrl']}")
    assert thumb_resp.status_code == 200
    assert thumb_resp.mimetype == "image/webp"
    thumb_resp.close()

    # Duplicate detection by title and alternate title (case-insensitive)
    dup_title = client.get("/api/items/check?title=steins;gate&type=Anime")
    assert dup_title.status_code == 200
    assert dup_title.get_json()["exists"] is True

    dup_alt = client.get("/api/items/check?title=STEINS+GATE&type=Anime")
    assert dup_alt.status_code == 200
    assert dup_alt.get_json()["exists"] is True

    dup_excluded = client.get(
        f"/api/items/check?title=steins;gate&type=Anime&exclude_id={item_id}"
    )
    assert dup_excluded.get_json()["exists"] is False

    # Serve cover image using the returned coverUrl ("<id>?v=<ts>") and encoded fallback
    img_resp = client.get(f"/images/{created['coverUrl']}")
    assert img_resp.status_code == 200
    assert img_resp.data
    assert "max-age=31536000" in img_resp.headers.get("Cache-Control", "")
    img_resp.close()

    encoded_cover = urllib.parse.quote(created["coverUrl"], safe="")
    encoded_resp = client.get(f"/images/{encoded_cover}")
    assert encoded_resp.status_code == 200
    assert encoded_resp.data
    assert "max-age=31536000" in encoded_resp.headers.get("Cache-Control", "")
    encoded_resp.close()

    # Delete item
    del_resp = client.delete(f"/api/items/{item_id}")
    assert del_resp.status_code == 200
    assert client.get("/api/items").get_json() == []


def test_index_asset_cache_sync_headers(client):
    """Index HTML should emit no-cache headers and versioned static asset URLs."""
    first = client.get("/")
    assert first.status_code == 200
    assert first.headers.get("Cache-Control") == "no-cache"
    assert "Clear-Site-Data" not in first.headers
    assert "?v=" in first.data.decode("utf-8")


def test_optional_media_types_supported_with_current_schema(client):
    """Optional types (Game, Visual Novel, Board Game, Podcast, Audiobook) save cleanly and expose registry metadata."""
    cfg = client.get("/api/config").get_json()
    assert cfg["optionalMediaTypes"] == [
        "Game",
        "Visual Novel",
        "Board Game",
        "Podcast",
        "Audiobook",
    ]
    for mtype in cfg["optionalMediaTypes"]:
        assert mtype in cfg["mediaTypes"]
        assert cfg["mediaTypeRegistry"][mtype]["optional"] is True

        payload = {
            "title": f"Sample {mtype}",
            "type": mtype,
            "status": "Reading/Watching",
            "avgDurationMinutes": 120,
            "children": [{"id": "c1", "title": "Addon 1", "rating": 3}],
        }
        if mtype == "Podcast":
            payload["episodeCount"] = 10
        if mtype == "Audiobook":
            payload["chapterCount"] = 20
        resp = client.post("/api/items", data={"data": json.dumps(payload)})
        assert resp.status_code == 200
        item = resp.get_json()["item"]
        assert item["type"] == mtype
        assert item["avgDurationMinutes"] == 120
        assert len(item["children"]) == 1

        if mtype == "Audiobook":
            prog_resp = client.post(
                f"/api/items/{item['id']}/progress", json={"delta": 1}
            )
            assert prog_resp.status_code == 200
            assert prog_resp.get_json()["item"]["progress"] == "Ch 1/20"


def test_quick_add_item_update_and_gzip_compression(client, sample_item_payload):
    """GET /quick_add should render cleanly, POST /api/items update existing items, and large JSON gzip."""
    qa_resp = client.get("/quick_add")
    assert qa_resp.status_code == 200
    assert b"quick_add" in qa_resp.data or b"entryForm" in qa_resp.data

    # Create then update existing item via POST /api/items
    png_bytes = _make_png_bytes()
    created = client.post(
        "/api/items",
        data={
            "data": json.dumps(sample_item_payload),
            "image": (io.BytesIO(png_bytes), "cover.png"),
        },
        content_type="multipart/form-data",
    ).get_json()["item"]

    update_payload = dict(sample_item_payload)
    update_payload["id"] = created["id"]
    update_payload["notes"] = "Updated via API " + ("x" * 1500)
    updated_resp = client.post(
        "/api/items",
        data={"data": json.dumps(update_payload)},
        content_type="multipart/form-data",
    )
    assert updated_resp.status_code == 200
    assert updated_resp.get_json()["item"]["notes"] == update_payload["notes"]

    # Large JSON response (>1 KB) should gzip cleanly with weak ETag when accepted
    gz_resp = client.get("/api/items", headers={"Accept-Encoding": "gzip"})
    assert gz_resp.status_code == 200
    assert gz_resp.headers.get("Content-Encoding") == "gzip"
    assert gz_resp.headers.get("ETag", "").startswith("W/")
    import gzip

    decompressed = json.loads(gzip.decompress(gz_resp.data).decode("utf-8"))
    assert len(decompressed) == 1
    assert decompressed[0]["id"] == created["id"]
