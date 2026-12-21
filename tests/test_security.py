"""Security tests for filename sanitization, SSRF guards, and CSRF Origin checks."""

from pathlib import Path

import pytest

from app.utils import security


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
    """UPNEXT_PUBLIC_DEMO=1 must reject DB switching, image proxy, and writes server-side."""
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
