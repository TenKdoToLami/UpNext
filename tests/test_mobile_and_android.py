"""Tests for Android mode routing, UPNEXT_DATA_DIR, quick progress, and DB import."""

import io
import json
import sqlite3

from app import create_app
from app.config import get_data_dir
from app.database import db


def test_mobile_route_and_android_env_routing(client, monkeypatch):
    """/ should serve index.html with Android Back support when UPNEXT_ANDROID=1."""
    desktop_resp = client.get("/")
    assert desktop_resp.status_code == 200
    assert b"/static/js/main.js" in desktop_resp.data

    monkeypatch.setenv("UPNEXT_ANDROID", "1")
    android_root = client.get("/")
    assert android_root.status_code == 200
    assert b"/static/js/main.js" in android_root.data
    main_js = client.get("/static/js/main.js")
    assert main_js.status_code == 200
    assert b"window.upnextHandleBack" in main_js.data


def test_upnext_data_dir_env_override(tmp_path, monkeypatch):
    """UPNEXT_DATA_DIR should redirect create_app() and get_data_dir() to Android/custom storage."""
    android_dir = tmp_path / "android_files" / "data"
    monkeypatch.setenv("UPNEXT_DATA_DIR", str(android_dir))
    monkeypatch.delenv("UPNEXT_PUBLIC_DEMO", raising=False)

    assert get_data_dir() == str(android_dir.resolve())

    app = create_app()
    try:
        app.config["TESTING"] = True
        assert app.config["DATA_DIR"] == str(android_dir.resolve())
        assert (android_dir / "library.db").exists()
    finally:
        with app.app_context():
            db.session.remove()
            db.engine.dispose()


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
    try:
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
    finally:
        with src_app.app_context():
            db.session.remove()
            db.engine.dispose()
    valid_bytes = (src_dir / "library.db").read_bytes()

    app = create_app(
        {
            "TESTING": False,
            "DATA_DIR": str(data_dir),
            "SQLALCHEMY_DATABASE_URI": f"sqlite:///{data_dir / 'library.db'}",
        }
    )
    try:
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
            data={
                "file": (io.BytesIO(b"not an sqlite file at all" * 10), "corrupt.db")
            },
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
    finally:
        with app.app_context():
            db.session.remove()
            db.engine.dispose()


def test_android_server_liveness_probe_restarts_dead_server(tmp_path, monkeypatch):
    """android_server.start_server should probe cached URL liveness and restart if dead."""
    import importlib.util
    from pathlib import Path

    server_script = (
        Path(__file__).resolve().parent.parent
        / "packaging"
        / "android"
        / "app"
        / "src"
        / "main"
        / "python"
        / "android_server.py"
    )
    spec = importlib.util.spec_from_file_location("android_server_mod", server_script)
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)

    started = []

    def fake_start(create_app_fn, host, port):
        started.append((host, port))
        return None, [object()]

    monkeypatch.setattr(
        "app.services.lifecycle.server.start_flask_server_thread", fake_start
    )
    monkeypatch.setattr(
        "app.services.lifecycle.server.wait_for_server", lambda *a, **kw: True
    )
    monkeypatch.setattr("app.config.find_available_port", lambda host: 54321)

    # Simulate stale cached URL that is no longer alive
    for key in (
        "UPNEXT_DATA_DIR",
        "UPNEXT_ANDROID",
        "UPNEXT_HEADLESS",
        "UPNEXT_DISABLE_TRAY",
        "UPNEXT_HOST",
    ):
        monkeypatch.delenv(key, raising=False)
    mod._ACTIVE_URL = "http://127.0.0.1:1/"
    monkeypatch.setattr(mod, "_is_server_alive", lambda url: False)

    url = mod.start_server(str(tmp_path / "android_data"))
    assert url == "http://127.0.0.1:54321/"
    assert len(started) == 1

    # When alive, cached URL is returned without restarting
    monkeypatch.setattr(mod, "_is_server_alive", lambda url: True)
    url2 = mod.start_server(str(tmp_path / "android_data"))
    assert url2 == url
    assert len(started) == 1
    for key in (
        "UPNEXT_DATA_DIR",
        "UPNEXT_ANDROID",
        "UPNEXT_HEADLESS",
        "UPNEXT_DISABLE_TRAY",
        "UPNEXT_HOST",
    ):
        monkeypatch.delenv(key, raising=False)


def test_ipc_lock_file_lifecycle_and_gui_download_validation(tmp_path, monkeypatch):
    """IPC lock file should create/remove cleanly and JsApi.download_file reject off-origin URLs."""
    from app.services.lifecycle import gui, ipc

    lock_path = tmp_path / "upnext_test.lock"
    monkeypatch.setattr(ipc, "LOCK_FILE_PATH", str(lock_path))

    assert ipc.create_lock_file(51234) is True
    assert lock_path.exists()
    data = json.loads(lock_path.read_text(encoding="utf-8"))
    assert data["port"] == 51234
    ipc.remove_lock_file()
    assert not lock_path.exists()

    class _FakeWindow:
        def create_file_dialog(self, *args, **kwargs):
            return str(tmp_path / "out.json")

    api = gui.JsApi([_FakeWindow()], "http://127.0.0.1:5000", [None])
    assert (
        api.download_file("https://evil.example/leak", "out.json")
        == "ERROR: Invalid download URL"
    )
    assert (
        api.download_file("file:///etc/passwd", "out.json")
        == "ERROR: Invalid download URL"
    )


def test_waitress_server_thread_starts_serves_and_shuts_down(tmp_path):
    """start_flask_server_thread should boot Waitress cleanly on an ephemeral port and serve requests."""
    import urllib.request

    from flask import request

    from app.config import find_available_port
    from app.services.lifecycle.server import start_flask_server_thread, wait_for_server
    from app.services.lifecycle.shutdown import shutdown_runtime_resources

    data_dir = tmp_path / "waitress_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    port = find_available_port("127.0.0.1")

    def _make_app():
        flask_app = create_app({"TESTING": True, "DATA_DIR": str(data_dir)})
        flask_app.add_url_rule(
            "/_xff", view_func=lambda: request.headers.get("X-Forwarded-For", "")
        )
        return flask_app

    thread, server_ref = start_flask_server_thread(_make_app, "127.0.0.1", port)
    try:
        ready = wait_for_server(
            "127.0.0.1",
            port,
            timeout=5.0,
            failed_event=getattr(thread, "failed_event", None),
        )
        assert ready is True
        assert server_ref[0] is not None

        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(
            f"http://127.0.0.1:{port}/api/database/handshake", timeout=3
        ) as resp:
            assert resp.status == 200
            body = json.loads(resp.read().decode("utf-8"))
            assert body["service"] == "UpNext"

        # Proxied visitors must stay recognizable, or they would count as localhost.
        proxied = urllib.request.Request(
            f"http://127.0.0.1:{port}/_xff", headers={"X-Forwarded-For": "100.64.0.9"}
        )
        with opener.open(proxied, timeout=3) as resp:
            assert resp.read().decode("utf-8") == "100.64.0.9"
    finally:
        shutdown_runtime_resources(server=server_ref[0])
