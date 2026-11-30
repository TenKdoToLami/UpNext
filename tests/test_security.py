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
