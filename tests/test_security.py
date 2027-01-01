"""Security tests for filename sanitization, SSRF guards, and CSRF Origin checks."""

import logging
from pathlib import Path

import pytest

from app.utils import logging_setup, security


@pytest.mark.parametrize(
    ("raw_name", "expected"),
    [
        ("library", "library.db"),
        ("my_media-2.db", "my_media-2.db"),
        ("Archive.DB", "Archive.db"),
    ],
)
def test_sanitize_db_filename_accepts_safe_names(raw_name: str, expected: str):
    """Valid database filenames should normalize to ``<stem>.db``."""
    assert security.sanitize_db_filename(raw_name) == expected


@pytest.mark.parametrize(
    "bad_name",
    [
        "",
        "   ",
        "../secret.db",
        "sub/dir.db",
        r"sub\dir.db",
        "con.db",
        "LPT1",
        "bad name!.db",
        "a" * 65 + ".db",
    ],
)
def test_sanitize_db_filename_rejects_unsafe_names(bad_name: str):
    """Traversal attempts, reserved Windows names, and invalid chars must be rejected."""
    with pytest.raises(ValueError):
        security.sanitize_db_filename(bad_name)


def test_ensure_within_directory(tmp_path: Path):
    """Directory containment check should allow descendants and block parent escapes."""
    base = tmp_path / "vault"
    base.mkdir()
    inside = security.ensure_within_directory(str(base / "library.db"), str(base))
    assert inside.endswith("library.db")

    with pytest.raises(ValueError):
        security.ensure_within_directory(str(tmp_path / "outside.db"), str(base))


def test_sanitize_external_id():
    """External ID validation should allow safe identifiers and reject traversal."""
    assert security.sanitize_external_id("12345_abc-XYZ") == "12345_abc-XYZ"
    for bad in ("", "../1", "a/b", "id?x=1", "x" * 129):
        with pytest.raises(ValueError):
            security.sanitize_external_id(bad)


def test_validate_public_http_url_blocks_private_and_local(monkeypatch):
    """SSRF validator must reject non-HTTP schemes, localhost, private IPs, and private DNS."""
    for bad_url in (
        "",
        "file:///etc/passwd",
        "ftp://example.com/a.png",
        "http://localhost/cover.png",
        "http://127.0.0.1:8080/a.png",
        "http://169.254.169.254/latest/meta-data",
        "http://10.0.0.5/cover.png",
        "http://[::1]/cover.png",
    ):
        with pytest.raises(ValueError):
            security.validate_public_http_url(bad_url)

    # Mock DNS resolution for a hostname returning a public IP
    def fake_getaddrinfo_public(host, port, type=0):
        return [(2, 1, 6, "", ("93.184.216.34", 0))]

    monkeypatch.setattr(security.socket, "getaddrinfo", fake_getaddrinfo_public)
    assert (
        security.validate_public_http_url("https://example.com/poster.png")
        == "https://example.com/poster.png"
    )

    # Mock DNS rebinding / resolution to loopback
    def fake_getaddrinfo_private(host, port, type=0):
        return [(2, 1, 6, "", ("127.0.0.1", 0))]

    monkeypatch.setattr(security.socket, "getaddrinfo", fake_getaddrinfo_private)
    with pytest.raises(ValueError):
        security.validate_public_http_url("https://rebind.example.com/poster.png")


def test_csrf_origin_and_referer_guards(client):
    """Mutations from external Origins or Referers must be blocked while localhost succeeds."""
    blocked_origin = client.post(
        "/api/tags",
        json={"name": "Test", "color": "#ffffff"},
        headers={"Origin": "https://evil.example.com"},
    )
    assert blocked_origin.status_code == 403

    blocked_referer = client.post(
        "/api/tags",
        json={"name": "Test", "color": "#ffffff"},
        headers={"Referer": "https://evil.example.com/attack.html"},
    )
    assert blocked_referer.status_code == 403

    allowed = client.post(
        "/api/tags",
        json={"name": "Sci-Fi", "color": "#38bdf8"},
        headers={"Origin": "http://127.0.0.1:5000"},
    )
    assert allowed.status_code == 200
    assert "nosniff" == allowed.headers.get("X-Content-Type-Options")
    assert "SAMEORIGIN" == allowed.headers.get("X-Frame-Options")

    # Direct Tailscale IP Origin matching Host header succeeds
    tailscale_direct = client.post(
        "/api/tags",
        json={"name": "Remote", "color": "#10b981"},
        headers={
            "Host": "100.64.10.25:5000",
            "Origin": "http://100.64.10.25:5000",
        },
    )
    assert tailscale_direct.status_code == 200

    # Tailscale Serve reverse proxy Origin matching X-Forwarded-Host succeeds
    tailscale_proxy = client.post(
        "/api/tags",
        json={"name": "Proxied", "color": "#6366f1"},
        headers={
            "Host": "127.0.0.1:5000",
            "X-Forwarded-Host": "mybox.tailnet.ts.net",
            "Origin": "https://mybox.tailnet.ts.net",
        },
    )
    assert tailscale_proxy.status_code == 200


def test_runtime_host_resolution_and_pwa_manifest(client, monkeypatch):
    """Runtime host helper and PWA manifest should support Tailscale/mobile setups."""
    from app.config import resolve_runtime_host

    monkeypatch.delenv("UPNEXT_HOST", raising=False)
    assert resolve_runtime_host() == "127.0.0.1"
    assert resolve_runtime_host(default_server=True) == "0.0.0.0"
    assert resolve_runtime_host("100.88.1.2") == "100.88.1.2"

    monkeypatch.setenv("UPNEXT_HOST", "0.0.0.0")
    assert resolve_runtime_host() == "0.0.0.0"
    assert resolve_runtime_host("127.0.0.1") == "127.0.0.1"

    manifest_resp = client.get("/static/manifest.json")
    assert manifest_resp.status_code == 200
    manifest_data = manifest_resp.get_json()
    assert manifest_data["display"] == "standalone"
    manifest_resp.close()


def test_ssrf_blocks_tailscale_cgnat_ipv4_mapped_and_credentials():
    """SSRF validator must block Tailscale 100.64.0.0/10, ::ffff:127.0.0.1, and URL credentials."""
    for bad_url in (
        "http://100.64.0.1:5000/cover.png",
        "http://100.100.100.100/cover.png",
        "http://[::ffff:127.0.0.1]/cover.png",
        "https://user:secret@93.184.216.34/cover.png",
    ):
        with pytest.raises(ValueError):
            security.validate_public_http_url(bad_url)


def test_csrf_cross_port_ipv6_and_sec_fetch_site(client):
    """CSRF must reject cross-port localhost Origins and Sec-Fetch-Site: cross-site, and support IPv6."""
    cross_port = client.post(
        "/api/tags",
        json={"name": "CrossPort", "color": "#ffffff"},
        headers={"Host": "127.0.0.1:5000", "Origin": "http://localhost:3000"},
    )
    assert cross_port.status_code == 403

    cross_site_fetch = client.post(
        "/api/tags",
        json={"name": "CrossSite", "color": "#ffffff"},
        headers={"Sec-Fetch-Site": "cross-site"},
    )
    assert cross_site_fetch.status_code == 403

    ipv6_ok = client.post(
        "/api/tags",
        json={"name": "IPv6Tag", "color": "#38bdf8"},
        headers={"Host": "[::1]:5000", "Origin": "http://[::1]:5000"},
    )
    assert ipv6_ok.status_code == 200


def test_is_local_client_handles_forwarded_headers_and_ipv4_mapped(app):
    """is_local_client_request must reject Forwarded/CF-Connecting-IP proxies and allow ::ffff:127.0.0.1."""
    app.config["TESTING"] = False
    try:
        with app.test_request_context(
            "/", environ_base={"REMOTE_ADDR": "::ffff:127.0.0.1"}
        ):
            assert security.is_local_client_request() is True

        for hdr_name, hdr_val in (
            ("Forwarded", "for=203.0.113.5"),
            ("CF-Connecting-IP", "203.0.113.5"),
            ("True-Client-IP", "203.0.113.5"),
        ):
            with app.test_request_context(
                "/",
                environ_base={"REMOTE_ADDR": "127.0.0.1"},
                headers={hdr_name: hdr_val},
            ):
                assert security.is_local_client_request() is False
    finally:
        app.config["TESTING"] = True


def test_public_demo_server_side_lockdown(client, monkeypatch):
    """UPNEXT_PUBLIC_DEMO=1 must reject writes, outbound calls, and internal/heavy routes."""
    monkeypatch.setenv("UPNEXT_PUBLIC_DEMO", "1")
    assert (
        client.post(
            "/api/database/select", json={"db_name": "test_library.db"}
        ).status_code
        == 403
    )
    assert (
        client.get("/api/proxy/image?url=https://example.com/a.png").status_code == 403
    )
    assert (
        client.post("/api/tags", json={"name": "DemoTag", "color": "#fff"}).status_code
        == 403
    )
    for blocked_path in (
        "/api/external/search?q=matrix&type=Movie",
        "/api/backups/databases",
        "/api/backups/settings",
        "/api/database/schema",
        "/api/database/handshake",
        "/api/export?format=html_card&includeCovers=true",
        "/api/export/full",
        "/quick_add",
    ):
        assert client.get(blocked_path).status_code == 403

    # /api/system/check_update must short-circuit locally without calling GitHub
    import requests

    def _forbid_network(*args, **kwargs):
        raise AssertionError("Public demo must not make outbound HTTP requests")

    monkeypatch.setattr(requests, "get", _forbid_network)
    upd = client.get("/api/system/check_update")
    assert upd.status_code == 200
    upd_json = upd.get_json()
    assert upd_json["update_available"] is False
    assert upd_json["demo"] is True

    # Core read-only demo endpoints remain accessible
    assert client.get("/api/items").status_code == 200
    assert client.get("/api/config").status_code == 200
    assert client.get("/api/database/status").status_code == 200


def test_bearer_token_auth_and_remote_admin_access(app, client, monkeypatch):
    """UPNEXT_API_TOKEN must protect non-loopback API calls and authorize remote backups."""
    monkeypatch.setenv("UPNEXT_API_TOKEN", "super-secret-token")
    app.config["TESTING"] = False
    try:
        # Non-loopback without token -> 401
        no_tok = client.get("/api/items", environ_base={"REMOTE_ADDR": "100.64.0.55"})
        assert no_tok.status_code == 401

        # Non-loopback with wrong token -> 401
        bad_tok = client.get(
            "/api/items",
            environ_base={"REMOTE_ADDR": "100.64.0.55"},
            headers={"Authorization": "Bearer wrong-token"},
        )
        assert bad_tok.status_code == 401

        # Non-loopback with valid Bearer token -> 200 (and unlocks remote backups!)
        ok_items = client.get(
            "/api/items",
            environ_base={"REMOTE_ADDR": "100.64.0.55"},
            headers={"Authorization": "Bearer super-secret-token"},
        )
        assert ok_items.status_code == 200

        active_db = app.config["ACTIVE_DB"]
        ok_backup = client.post(
            f"/api/backups/{active_db}",
            environ_base={"REMOTE_ADDR": "100.64.0.55"},
            headers={
                "Authorization": "Bearer super-secret-token",
                "Origin": "http://100.64.0.55:5000",
                "Host": "100.64.0.55:5000",
            },
        )
        assert ok_backup.status_code == 200

        # Loopback bypasses token requirement
        local_ok = client.get("/api/items", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        assert local_ok.status_code == 200
    finally:
        app.config["TESTING"] = True


def test_remote_self_loop_and_item_validation(client, sample_item_payload):
    """normalize_remote_url must block loopback alias self-loops; /api/items must validate inputs."""
    import json

    from app.services.remote_db import normalize_remote_url

    for bad_remote in (
        "http://127.0.0.1:5000",
        "http://[::1]:5000",
        "http://127.0.0.1:5000/sub",
    ):
        with pytest.raises(ValueError):
            normalize_remote_url(bad_remote, local_host_header="localhost:5000")

    bad_link_item = dict(sample_item_payload)
    bad_link_item["externalLinks"] = [{"label": "XSS", "url": "javascript:alert(1)"}]
    resp = client.post(
        "/api/items",
        data={"data": json.dumps(bad_link_item)},
        content_type="multipart/form-data",
    )
    assert resp.status_code == 400

    bad_reread_item = dict(sample_item_payload)
    bad_reread_item["rereadCount"] = ["not-a-number"]
    resp2 = client.post(
        "/api/items",
        data={"data": json.dumps(bad_reread_item)},
        content_type="multipart/form-data",
    )
    assert resp2.status_code == 400


def test_proxy_image_system_routes_and_trust_proxy(app, client, monkeypatch):
    """Test /api/proxy/image, /api/system/check_update, /api/system/shutdown, and UPNEXT_TRUST_PROXY."""
    from app.routes import external as ext_routes
    from app.routes import system as sys_routes

    # 1. /api/proxy/image validates URL and returns proxied bytes
    bad_proxy = client.get("/api/proxy/image?url=http://127.0.0.1/secret.png")
    assert bad_proxy.status_code == 400

    monkeypatch.setattr(
        ext_routes,
        "fetch_safe_external_image",
        lambda url, timeout=15: (b"\x89PNG\r\n\x1a\n", "image/png"),
    )
    ok_proxy = client.get("/api/proxy/image?url=https://example.com/cover.png")
    assert ok_proxy.status_code == 200
    assert ok_proxy.mimetype == "image/png"

    # 2. /api/system/check_update compares mocked GitHub release version
    class _FakeResp:
        status_code = 200

        def json(self):
            return {
                "tag_name": "v99.0.0",
                "html_url": "https://github.com/TenKdoToLami/UpNext/releases/tag/v99.0.0",
                "body": "Big release",
            }

    import requests

    monkeypatch.setattr(requests, "get", lambda *a, **kw: _FakeResp())
    upd = client.get("/api/system/check_update")
    assert upd.status_code == 200
    upd_data = upd.get_json()
    assert upd_data["update_available"] is True
    assert upd_data["latest_version"] == "99.0.0"

    # 3. /api/system/shutdown blocks non-local & headless callers and runs cleanly on local desktop
    app.config["TESTING"] = False
    try:
        monkeypatch.delenv("UPNEXT_HEADLESS", raising=False)
        non_local = client.post(
            "/api/system/shutdown",
            headers={
                "X-Forwarded-For": "203.0.113.5",
                "Origin": "http://localhost",
            },
            environ_base={"REMOTE_ADDR": "127.0.0.1"},
        )
        assert non_local.status_code == 403

        monkeypatch.setenv("UPNEXT_HEADLESS", "1")
        headless_sd = client.post(
            "/api/system/shutdown",
            headers={"Origin": "http://localhost"},
            environ_base={"REMOTE_ADDR": "127.0.0.1"},
        )
        assert headless_sd.status_code == 403

        monkeypatch.delenv("UPNEXT_HEADLESS", raising=False)
        triggered = []

        class _FakeThread:
            def __init__(self, target=None, daemon=None):
                self.target = target

            def start(self):
                triggered.append(True)

        monkeypatch.setattr(sys_routes, "shutdown_runtime_resources", lambda **kw: None)
        monkeypatch.setattr(sys_routes.threading, "Thread", _FakeThread)
        local_sd = client.post(
            "/api/system/shutdown",
            headers={"Origin": "http://localhost"},
            environ_base={"REMOTE_ADDR": "127.0.0.1"},
        )
        assert local_sd.status_code == 200
        assert triggered == [True]

        # 4. UPNEXT_TRUST_PROXY=1 allows Origin matching X-Forwarded-Host
        monkeypatch.setenv("UPNEXT_TRUST_PROXY", "1")
        proxied_csrf = client.post(
            "/api/config",
            json={"theme": "dark"},
            headers={
                "X-Forwarded-Host": "upnext.example.com",
                "X-Forwarded-Proto": "https",
                "Origin": "https://upnext.example.com",
            },
        )
        assert proxied_csrf.status_code == 200

        # 5. Default-port mismatch (http://localhost -> port 80 vs Host: localhost:5000) rejected with 403
        default_port_mismatch = client.post(
            "/api/config",
            json={"theme": "dark"},
            headers={"Host": "localhost:5000", "Origin": "http://localhost"},
        )
        assert default_port_mismatch.status_code == 403

        # 6. Malformed out-of-range port in Origin returns 403 (never unhandled 500)
        malformed_port = client.post(
            "/api/config",
            json={"theme": "dark"},
            headers={"Host": "localhost:5000", "Origin": "http://localhost:99999"},
        )
        assert malformed_port.status_code == 403
    finally:
        app.config["TESTING"] = True


def test_remote_config_update_and_x_forwarded_port(app, client, monkeypatch):
    """Remote Tailscale config updates succeed while stripping local-only/restricted keys."""
    from app.utils.config_manager import load_config, save_config

    data_dir = app.config["DATA_DIR"]
    save_config(
        {
            "apiKeys": {"tmdb": "keep-me"},
            "window": {"width": 1200, "height": 800, "x": 100, "y": 100},
            "appSettings": {
                "backupSettings": {"enabled": True, "frequencyDays": 7, "maxBackups": 3}
            },
        },
        data_dir=data_dir,
    )

    monkeypatch.delenv("UPNEXT_PUBLIC_DEMO", raising=False)
    monkeypatch.delenv("UPNEXT_API_TOKEN", raising=False)
    app.config["TESTING"] = False
    try:
        # 1. Remote Tailscale Serve request updates enabledOptionalTypes without clobbering sensitive keys
        remote_resp = client.post(
            "/api/config",
            json={
                "apiKeys": {"tmdb": "evil"},
                "window": {"width": 999, "height": 999, "x": 0, "y": 0},
                "appSettings": {
                    "enabledOptionalTypes": ["Game", "Board Game", "Podcast"],
                    "backupSettings": {
                        "enabled": False,
                        "frequencyDays": 99,
                        "maxBackups": 1,
                    },
                },
            },
            environ_base={"REMOTE_ADDR": "127.0.0.1"},
            headers={
                "Host": "127.0.0.1:8002",
                "X-Forwarded-For": "100.64.0.55",
                "X-Forwarded-Host": "hetzner-server.tailaea66c.ts.net:8002",
                "X-Forwarded-Proto": "https",
                "Origin": "https://hetzner-server.tailaea66c.ts.net:8002",
            },
        )
        assert remote_resp.status_code == 200
        saved = load_config(data_dir=data_dir)
        assert saved["appSettings"]["enabledOptionalTypes"] == [
            "Game",
            "Board Game",
            "Podcast",
        ]
        assert saved["appSettings"]["backupSettings"] == {
            "enabled": True,
            "frequencyDays": 7,
            "maxBackups": 3,
        }
        assert saved["apiKeys"] == {"tmdb": "keep-me"}
        assert saved["window"] == {"width": 1200, "height": 800, "x": 100, "y": 100}

        # 2. Portless X-Forwarded-Host with matching X-Forwarded-Port succeeds; mismatch returns 403
        fwd_port_ok = client.post(
            "/api/config",
            json={"theme": "light"},
            environ_base={"REMOTE_ADDR": "127.0.0.1"},
            headers={
                "Host": "127.0.0.1:5000",
                "X-Forwarded-For": "100.64.0.55",
                "X-Forwarded-Host": "hetzner-server.tailaea66c.ts.net",
                "X-Forwarded-Proto": "https",
                "X-Forwarded-Port": "8002",
                "Origin": "https://hetzner-server.tailaea66c.ts.net:8002",
            },
        )
        assert fwd_port_ok.status_code == 200

        fwd_port_mismatch = client.post(
            "/api/config",
            json={"theme": "dark"},
            environ_base={"REMOTE_ADDR": "127.0.0.1"},
            headers={
                "Host": "127.0.0.1:5000",
                "X-Forwarded-For": "100.64.0.55",
                "X-Forwarded-Host": "hetzner-server.tailaea66c.ts.net",
                "X-Forwarded-Proto": "https",
                "X-Forwarded-Port": "8003",
                "Origin": "https://hetzner-server.tailaea66c.ts.net:8002",
            },
        )
        assert fwd_port_mismatch.status_code == 403

        # 3. UPNEXT_PUBLIC_DEMO=1 still rejects POST /api/config with 403
        monkeypatch.setenv("UPNEXT_PUBLIC_DEMO", "1")
        demo_resp = client.post(
            "/api/config",
            json={"theme": "dark"},
            environ_base={"REMOTE_ADDR": "127.0.0.1"},
            headers={
                "Host": "127.0.0.1:8002",
                "X-Forwarded-Host": "hetzner-server.tailaea66c.ts.net:8002",
                "X-Forwarded-Proto": "https",
                "Origin": "https://hetzner-server.tailaea66c.ts.net:8002",
            },
        )
        assert demo_resp.status_code == 403
    finally:
        app.config["TESTING"] = True


def test_log_output_redacts_provider_api_keys(tmp_path: Path, monkeypatch):
    """Provider keys must never reach app.log through urllib3 URLs or tracebacks."""
    monkeypatch.setattr(logging_setup, "get_data_dir", lambda: str(tmp_path))
    root = logging.getLogger()
    saved_handlers, saved_level = root.handlers[:], root.level
    root.handlers = []
    try:
        logging_setup.setup_logging()
        logging.getLogger("urllib3.connectionpool").debug(
            '%s "GET %s HTTP/1.1"',
            "https://api.themoviedb.org:443",
            "/3/search/movie?query=Cats&api_key=s3cret1&language=en",
        )
        try:
            raise RuntimeError("404 for url: https://example.com/v1?key=s3cret2")
        except RuntimeError:
            logging.getLogger("app").exception("Lookup failed")
        for handler in root.handlers:
            handler.close()
    finally:
        root.handlers = saved_handlers
        root.setLevel(saved_level)

    text = (tmp_path / "app.log").read_text(encoding="utf-8")
    assert "s3cret" not in text
    assert "query=Cats&api_key=[REDACTED]&language=en" in text
    assert "?key=[REDACTED]" in text
