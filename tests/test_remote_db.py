"""Tests for remote UpNext server handshake, validation, smart cache, and write-through."""

import gzip
import io
import json
from collections import Counter
from urllib.parse import urlparse

import pytest
import requests
from PIL import Image

from app import create_app
from app.services.remote_db import normalize_remote_url


class _FlaskTestAdapter(requests.adapters.BaseAdapter):
    """Routes requests.Session calls directly to a remote Flask test client."""

    def __init__(self, remote_client):
        super().__init__()
        self.remote_client = remote_client
        self.call_counts = Counter()

    def send(
        self, request, stream=False, timeout=None, verify=True, cert=None, proxies=None
    ):
        parsed = urlparse(request.url)
        path = parsed.path or "/"
        full_path = f"{path}?{parsed.query}" if parsed.query else path
        self.call_counts[path] += 1

        headers = {
            k: v
            for k, v in request.headers.items()
            if k.lower() not in ("host", "content-length")
        }
        resp = self.remote_client.open(
            path=full_path,
            method=request.method,
            data=request.body,
            headers=headers,
        )

        out = requests.Response()
        out.status_code = resp.status_code
        out.headers = requests.structures.CaseInsensitiveDict(dict(resp.headers))
        raw_content = resp.get_data()
        if out.headers.get("Content-Encoding", "").lower() == "gzip":
            raw_content = gzip.decompress(raw_content)
            out.headers.pop("Content-Encoding", None)
        out._content = raw_content
        out.url = request.url
        resp.close()
        return out

    def close(self):
        pass


def _make_png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), color=(30, 120, 220)).save(buf, format="PNG")
    return buf.getvalue()


def test_normalize_remote_url_validation():
    """Accept Tailscale/LAN/subpath URLs and reject invalid or self-loop URLs."""
    assert normalize_remote_url("http://100.64.0.10:5000/") == "http://100.64.0.10:5000"
    assert (
        normalize_remote_url("https://homehub.ts.net/upnext/")
        == "https://homehub.ts.net/upnext"
    )

    with pytest.raises(ValueError):
        normalize_remote_url("ftp://100.64.0.10:5000")
    with pytest.raises(ValueError):
        normalize_remote_url("http://user:pass@100.64.0.10:5000")
    with pytest.raises(ValueError):
        normalize_remote_url(
            "http://127.0.0.1:5000", local_host_header="127.0.0.1:5000"
        )


def test_handshake_reports_health_and_revision_changes(client):
    """Handshake should report R/W health, schema signature, and update revision on writes."""
    resp = client.get("/api/database/handshake")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["service"] == "UpNext"
    assert data["exists"] is True
    assert data["readable"] is True
    assert data["writable"] is True
    assert len(data["schemaSignature"]) == 12
    rev1 = data["revision"]
    assert rev1

    create_resp = client.post(
        "/api/items",
        data={
            "data": json.dumps(
                {"title": "Handshake Test", "type": "Book", "status": "Planning"}
            )
        },
        content_type="multipart/form-data",
    )
    assert create_resp.status_code == 200

    rev2 = client.get("/api/database/handshake").get_json()["revision"]
    assert rev2 != rev1


def test_remote_management_rejects_non_loopback_and_bad_targets(tmp_path, monkeypatch):
    """Remote management endpoints should reject non-local clients, read-only, and mismatches."""
    app = create_app(
        {
            "TESTING": False,
            "DATA_DIR": str(tmp_path),
            "SQLALCHEMY_DATABASE_URI": f"sqlite:///{tmp_path / 'library.db'}",
        }
    )
    client = app.test_client()

    # Non-loopback client should be rejected
    resp = client.post(
        "/api/database/remote/test",
        json={"url": "http://100.64.0.5:5000"},
        environ_base={"REMOTE_ADDR": "100.64.0.99"},
    )
    assert resp.status_code == 403

    # Reverse-proxied public clients appearing as 127.0.0.1 must also be rejected
    xff_headers = {"X-Forwarded-For": "203.0.113.45"}
    for endpoint, payload in (
        ("/api/database/remote/test", {"url": "http://100.64.0.5:5000"}),
        ("/api/database/remote/add", {"url": "http://100.64.0.5:5000"}),
        ("/api/database/remote/remove", {"id": "abc"}),
        ("/api/database/select", {"source_type": "remote", "remote_id": "abc"}),
    ):
        proxied = client.post(
            endpoint,
            json=payload,
            headers=xff_headers,
            environ_base={"REMOTE_ADDR": "127.0.0.1"},
        )
        assert proxied.status_code == 403

    status_proxied = client.get(
        "/api/database/status",
        headers=xff_headers,
        environ_base={"REMOTE_ADDR": "127.0.0.1"},
    )
    assert status_proxied.get_json()["canManageRemote"] is False

    xri_resp = client.post(
        "/api/database/remote/test",
        json={"url": "http://100.64.0.5:5000"},
        headers={"X-Real-IP": "198.51.100.7"},
        environ_base={"REMOTE_ADDR": "127.0.0.1"},
    )
    assert xri_resp.status_code == 403

    monkeypatch.setenv("UPNEXT_PUBLIC_DEMO", "1")
    demo_resp = client.post(
        "/api/database/remote/test",
        json={"url": "http://100.64.0.5:5000"},
        environ_base={"REMOTE_ADDR": "127.0.0.1"},
    )
    assert demo_resp.status_code == 403
    monkeypatch.delenv("UPNEXT_PUBLIC_DEMO", raising=False)

    # Schema mismatch should return 409 on /remote/add
    monkeypatch.setattr(
        "app.routes.databases.probe_remote_server",
        lambda *_args, **_kwargs: {
            "reachable": True,
            "exists": True,
            "readable": True,
            "writable": True,
            "schemaCompatible": False,
            "remoteAppVersion": "0.9.0",
            "activeDb": "library.db",
            "availableDbs": ["library.db"],
            "ready": False,
            "message": "Database schema/version mismatch",
        },
    )
    mismatch = client.post(
        "/api/database/remote/add",
        json={"url": "http://100.64.0.5:5000"},
        environ_base={"REMOTE_ADDR": "127.0.0.1"},
    )
    assert mismatch.status_code == 409

    # Read-only remote DB should return 400 on /remote/add
    monkeypatch.setattr(
        "app.routes.databases.probe_remote_server",
        lambda *_args, **_kwargs: {
            "reachable": True,
            "exists": True,
            "readable": True,
            "writable": False,
            "schemaCompatible": True,
            "remoteAppVersion": "1.3.0",
            "activeDb": "library.db",
            "availableDbs": ["library.db"],
            "ready": False,
            "message": "Remote database is read-only",
        },
    )
    ro = client.post(
        "/api/database/remote/add",
        json={"url": "http://100.64.0.5:5000"},
        environ_base={"REMOTE_ADDR": "127.0.0.1"},
    )
    assert ro.status_code == 400


def test_remote_proxy_smart_cache_and_immediate_write_through(tmp_path):
    """Proxy should cache reads via revision handshake and write through mutations immediately."""
    local_dir = tmp_path / "local"
    remote_dir = tmp_path / "remote"
    local_dir.mkdir()
    remote_dir.mkdir()

    remote_app = create_app(
        {
            "TESTING": True,
            "DATA_DIR": str(remote_dir),
            "SQLALCHEMY_DATABASE_URI": f"sqlite:///{remote_dir / 'library.db'}",
        }
    )
    local_app = create_app(
        {
            "TESTING": True,
            "DATA_DIR": str(local_dir),
            "SQLALCHEMY_DATABASE_URI": f"sqlite:///{local_dir / 'library.db'}",
        }
    )

    remote_client = remote_app.test_client()
    local_client = local_app.test_client()

    adapter = _FlaskTestAdapter(remote_client)
    sess = requests.Session()
    sess.mount("http://", adapter)
    local_app.extensions["remote_proxy"].set_session(sess)

    # Link & activate remote server
    add_resp = local_client.post(
        "/api/database/remote/add",
        json={"url": "http://100.64.0.10:5000", "name": "HomeHub"},
    )
    assert add_resp.status_code == 200
    assert add_resp.get_json()["status"] == "success"

    # Immediate write-through: create item + cover via local proxy
    create_resp = local_client.post(
        "/api/items",
        data={
            "data": json.dumps(
                {"title": "Remote Cached Item", "type": "Anime", "status": "Planning"}
            ),
            "image": (io.BytesIO(_make_png_bytes()), "cover.png"),
        },
        content_type="multipart/form-data",
    )
    assert create_resp.status_code == 200
    created_item = create_resp.get_json()["item"]
    item_id = created_item["id"]

    # Verify it was written immediately to the remote SQLite DB
    remote_items = remote_client.get("/api/items").get_json()
    assert len(remote_items) == 1
    assert remote_items[0]["title"] == "Remote Cached Item"

    # First GET /api/items -> MISS (1 upstream /api/items call)
    adapter.call_counts.clear()
    r1 = local_client.get("/api/items")
    assert r1.status_code == 200
    assert r1.headers.get("X-UpNext-Proxy-Cache") == "MISS"
    assert adapter.call_counts["/api/items"] == 1

    # Second GET /api/items within TTL -> HIT (0 upstream calls)
    r2 = local_client.get("/api/items")
    assert r2.status_code == 200
    assert r2.headers.get("X-UpNext-Proxy-Cache") == "HIT"
    assert adapter.call_counts["/api/items"] == 1

    # Expire TTL -> REVALIDATED via /handshake without re-downloading /api/items
    local_app.extensions["remote_proxy"]._last_validated_at = 0.0
    r3 = local_client.get("/api/items")
    assert r3.status_code == 200
    assert r3.headers.get("X-UpNext-Proxy-Cache") == "REVALIDATED"
    assert adapter.call_counts["/api/items"] == 1
    assert adapter.call_counts["/api/database/handshake"] >= 1

    # Simulate external edit directly on remote server (e.g. from phone browser)
    remote_client.post(
        "/api/items",
        data={
            "data": json.dumps(
                {"title": "Phone Added Item", "type": "Manga", "status": "Completed"}
            )
        },
        content_type="multipart/form-data",
    )
    local_app.extensions["remote_proxy"]._last_validated_at = 0.0
    r4 = local_client.get("/api/items")
    assert r4.status_code == 200
    assert len(r4.get_json()) == 2
    assert adapter.call_counts["/api/items"] == 2

    # Image LRU cache: second fetch of versioned cover hits local RAM cache
    img1 = local_client.get(f"/images/{item_id}?v=123")
    assert img1.status_code == 200
    assert img1.headers.get("X-UpNext-Proxy-Cache") == "MISS"
    img2 = local_client.get(f"/images/{item_id}?v=123")
    assert img2.status_code == 200
    assert img2.headers.get("X-UpNext-Proxy-Cache") == "HIT"
    assert adapter.call_counts[f"/images/{item_id}"] == 1

    # Remote backup listing, creation, and restore via proxy
    bk_dbs = local_client.get("/api/backups/databases")
    assert bk_dbs.status_code == 200
    assert bk_dbs.get_json()["activeDb"] == "library.db"

    bk_create = local_client.post("/api/backups/library.db")
    assert bk_create.status_code == 200
    bk_data = bk_create.get_json()
    assert bk_data["status"] == "success"
    assert (remote_dir / "backups" / "library").is_dir()
    assert not (local_dir / "backups").exists()

    bk_list = local_client.get("/api/backups/library.db")
    assert bk_list.status_code == 200
    backups_list = bk_list.get_json()["backups"]
    assert len(backups_list) == 1

    # Immediate delete write-through
    del_resp = local_client.delete(f"/api/items/{item_id}")
    assert del_resp.status_code == 200
    assert len(remote_client.get("/api/items").get_json()) == 1

    # Restore backup on remote server and verify local cache invalidation
    bk_restore = local_client.post(
        "/api/backups/restore",
        json={
            "backup_path": backups_list[0]["path"],
            "db_name": "library.db",
            "force": True,
        },
    )
    assert bk_restore.status_code == 200
    assert bk_restore.get_json()["status"] == "success"
    assert len(local_client.get("/api/items").get_json()) == 2

    # Multi-DB remote switching via remote_db parameter
    assert (
        remote_client.post(
            "/api/database/create", json={"db_name": "showcase"}
        ).status_code
        == 200
    )
    server_id = add_resp.get_json()["server"]["id"]
    switch_resp = local_client.post(
        "/api/database/select",
        json={
            "source_type": "remote",
            "remote_id": server_id,
            "remote_db": "showcase.db",
        },
    )
    assert switch_resp.status_code == 200
    assert local_client.get("/api/items").get_json() == []
    status_after = local_client.get("/api/database/status?probe=1").get_json()
    assert status_after["activeSource"]["remote_db"] == "showcase.db"
    assert "showcase.db" in status_after["remoteServers"][0]["status"]["availableDbs"]


def test_remote_bearer_token_persists_across_restart(tmp_path):
    """create_app() must restore REMOTE_SERVER_TOKEN from config.json when restarting in remote mode."""
    from app.database import db
    from app.utils.config_manager import save_config

    data_dir = tmp_path / "restart_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    save_config(
        {
            "remote_servers": [
                {
                    "id": "rem1",
                    "name": "AuthHost",
                    "url": "http://100.64.0.9:5000",
                    "remote_db": "library.db",
                    "api_token": "persisted-bearer-secret",
                }
            ],
            "active_source": {
                "type": "remote",
                "id": "rem1",
                "remote_db": "library.db",
            },
        },
        data_dir=str(data_dir),
    )

    restarted_app = create_app({"TESTING": True, "DATA_DIR": str(data_dir)})
    try:
        assert restarted_app.config["ACTIVE_SOURCE_TYPE"] == "remote"
        assert restarted_app.config["REMOTE_SERVER_URL"] == "http://100.64.0.9:5000"
        assert restarted_app.config["REMOTE_SERVER_TOKEN"] == "persisted-bearer-secret"
    finally:
        with restarted_app.app_context():
            db.session.remove()
            db.engine.dispose()


def test_probe_remote_server_reports_schema_signatures_on_mismatch(app):
    """Mismatch message should include local and remote schema signatures even when versions match."""
    from app.services.migrations import LATEST_SCHEMA_VERSION
    from app.services.remote_db import compute_schema_signature, probe_remote_server
    from app.utils.constants import APP_VERSION

    local_sig = compute_schema_signature()

    class _FakeResp:
        status_code = 200

        def json(self):
            return {
                "service": "UpNext",
                "appVersion": APP_VERSION,
                "schemaVersion": LATEST_SCHEMA_VERSION,
                "schemaSignature": "000000000000",
                "activeDb": "library.db",
                "availableDbs": ["library.db"],
                "exists": True,
                "readable": True,
                "writable": True,
                "revision": "rev1",
            }

    class _FakeSession:
        def get(self, *_args, **_kwargs):
            return _FakeResp()

    result = probe_remote_server(
        "http://100.64.0.10:5000", app, session=_FakeSession()
    )
    assert result["ready"] is False
    assert result["schemaCompatible"] is False
    assert local_sig in result["message"]
    assert "000000000000" in result["message"]
    assert result["localSchemaSignature"] == local_sig
    assert result["remoteSchemaSignature"] == "000000000000"
