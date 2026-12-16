"""Tests for the dedicated mobile/Android touch shell, UPNEXT_DATA_DIR, quick progress, and DB import."""

import io
import json
import sqlite3

from app import create_app
from app.config import get_data_dir


def test_mobile_route_and_android_env_routing(client, monkeypatch):
    """/mobile and UPNEXT_ANDROID=1 should serve mobile.html while preserving desktop /."""
    desktop_resp = client.get("/")
    assert desktop_resp.status_code == 200
    assert b"/static/js/main.js" in desktop_resp.data

    mobile_resp = client.get("/mobile")
    assert mobile_resp.status_code == 200
    assert mobile_resp.headers.get("Cache-Control") == "no-cache"
    assert b"/static/js/mobile/mobile_app.js" in mobile_resp.data
    assert b"/static/css/mobile_app.css" in mobile_resp.data

    query_mobile = client.get("/?view=mobile")
    assert query_mobile.status_code == 200
    assert b"/static/js/mobile/mobile_app.js" in query_mobile.data

    monkeypatch.setenv("UPNEXT_ANDROID", "1")
    android_root = client.get("/")
    assert android_root.status_code == 200
    assert b"/static/js/mobile/mobile_app.js" in android_root.data
    assert b"window.UPNEXT_IS_ANDROID = true" in android_root.data

    desktop_escape = client.get("/?view=desktop")
    assert desktop_escape.status_code == 200
    assert b"/static/js/main.js" in desktop_escape.data


def test_upnext_data_dir_env_override(tmp_path, monkeypatch):
    """UPNEXT_DATA_DIR should redirect create_app() and get_data_dir() to Android/custom storage."""
    android_dir = tmp_path / "android_files" / "data"
    monkeypatch.setenv("UPNEXT_DATA_DIR", str(android_dir))
    monkeypatch.delenv("UPNEXT_PUBLIC_DEMO", raising=False)

    assert get_data_dir() == str(android_dir.resolve())

    app = create_app()
    app.config["TESTING"] = True
    assert app.config["DATA_DIR"] == str(android_dir.resolve())
    assert (android_dir / "library.db").exists()


def test_quick_progress_increment_clamp_and_autocomplete(client):
    """POST /api/items/<id>/progress should step progress, clamp at 0, and auto-complete at total."""
    payload = {
        "title": "Mobile Progress Test",
        "type": "Anime",
        "status": "Reading/Watching",
        "progress": "Ep 10/12",
        "episodeCount": 12,
    }
    created = client.post(
        "/api/items",
        data={"data": json.dumps(payload)},
        content_type="multipart/form-data",
    ).get_json()["item"]
    item_id = created["id"]

    step1 = client.post(f"/api/items/{item_id}/progress", json={"delta": 1})
    assert step1.status_code == 200
    item1 = step1.get_json()["item"]
    assert item1["progress"] == "Ep 11/12"
    assert item1["status"] == "Reading/Watching"

    step2 = client.post(f"/api/items/{item_id}/progress", json={"delta": 1})
    assert step2.status_code == 200
    item2 = step2.get_json()["item"]
    assert item2["progress"] == "Ep 12/12"
    assert item2["status"] == "Completed"
    assert item2["completedAt"] is not None

    clamp = client.post(f"/api/items/{item_id}/progress", json={"delta": -99})
    assert clamp.status_code == 200
    assert clamp.get_json()["item"]["progress"] == "Ep 0/12"


def test_database_import_validation_and_security(tmp_path, monkeypatch):
    """POST /api/database/import should validate SQLite schema and reject non-local uploads."""
    data_dir = tmp_path / "local_data"
    data_dir.mkdir(parents=True, exist_ok=True)

    # Build a valid source UpNext database in a separate folder
    src_dir = tmp_path / "src_data"
    src_dir.mkdir(parents=True, exist_ok=True)
    src_app = create_app({"TESTING": True, "DATA_DIR": str(src_dir)})
    with src_app.test_client() as src_client:
        src_client.post(
            "/api/items",
            data={
                "data": json.dumps(
                    {
                        "title": "Imported From Phone",
                        "type": "Book",
                        "status": "Planning",
                    }
                )
            },
            content_type="multipart/form-data",
        )
    valid_bytes = (src_dir / "library.db").read_bytes()

    app = create_app(
        {
            "TESTING": False,
            "DATA_DIR": str(data_dir),
            "SQLALCHEMY_DATABASE_URI": f"sqlite:///{data_dir / 'library.db'}",
        }
    )
    client = app.test_client()

    # 1. Non-local / proxied request must be blocked (403)
    proxied = client.post(
        "/api/database/import",
        data={"file": (io.BytesIO(valid_bytes), "phone_vault.db")},
        headers={"X-Forwarded-For": "203.0.113.9"},
        environ_base={"REMOTE_ADDR": "127.0.0.1"},
        content_type="multipart/form-data",
    )
    assert proxied.status_code == 403

    # 2. Non-SQLite payload must be rejected (400)
    bad_file = client.post(
        "/api/database/import",
        data={"file": (io.BytesIO(b"not an sqlite file at all" * 10), "corrupt.db")},
        environ_base={"REMOTE_ADDR": "127.0.0.1"},
        content_type="multipart/form-data",
    )
    assert bad_file.status_code == 400

    # 3. SQLite DB missing media_items table must be rejected (400)
    empty_sqlite_path = tmp_path / "plain.db"
    conn = sqlite3.connect(str(empty_sqlite_path))
    conn.execute("CREATE TABLE something_else (id INTEGER PRIMARY KEY)")
    conn.commit()
    conn.close()
    wrong_schema = client.post(
        "/api/database/import",
        data={"file": (io.BytesIO(empty_sqlite_path.read_bytes()), "plain.db")},
        environ_base={"REMOTE_ADDR": "127.0.0.1"},
        content_type="multipart/form-data",
    )
    assert wrong_schema.status_code == 400

    # 4. Overwriting currently active library.db must return 409
    conflict = client.post(
        "/api/database/import",
        data={"file": (io.BytesIO(valid_bytes), "library.db")},
        environ_base={"REMOTE_ADDR": "127.0.0.1"},
        content_type="multipart/form-data",
    )
    assert conflict.status_code == 409

    # 5. Valid import switches active DB and exposes imported items
    ok_resp = client.post(
        "/api/database/import",
        data={"file": (io.BytesIO(valid_bytes), "phone_vault.db")},
        environ_base={"REMOTE_ADDR": "127.0.0.1"},
        content_type="multipart/form-data",
    )
    assert ok_resp.status_code == 200
    assert ok_resp.get_json()["db_name"] == "phone_vault.db"

    items = client.get("/api/items").get_json()
    assert len(items) == 1
    assert items[0]["title"] == "Imported From Phone"
