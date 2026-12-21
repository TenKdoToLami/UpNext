"""Tests for SQLite schema v2/v3 migrations, version guards, ETag, revisions, and type registry."""

import io
import json
import sqlite3
import time
from pathlib import Path

import pytest

from app import create_app
from app.database import db
from app.services.migrations import (
    LATEST_SCHEMA_VERSION,
    SchemaVersionError,
    check_schema_version_compatible,
)


def _create_legacy_v0_db(db_path: Path) -> None:
    """Create a frozen legacy v0 SQLite database matching pre-migration UpNext."""
    conn = sqlite3.connect(str(db_path))
    try:
        conn.executescript(
            """
            CREATE TABLE media_items (
                id VARCHAR(36) NOT NULL PRIMARY KEY,
                title VARCHAR(255) NOT NULL,
                type VARCHAR(50) NOT NULL,
                universe VARCHAR(100),
                series VARCHAR(100),
                series_number VARCHAR(50),
                release_date DATE,
                description TEXT,
                authors JSON,
                tags JSON,
                abbreviations JSON,
                alternate_titles JSON,
                external_links JSON,
                children JSON,
                created_at DATETIME,
                updated_at DATETIME
            );
            CREATE TABLE media_covers (
                item_id VARCHAR(36) NOT NULL PRIMARY KEY,
                cover_image BLOB,
                cover_mime VARCHAR(50),
                cover_url VARCHAR(255),
                FOREIGN KEY(item_id) REFERENCES media_items (id)
            );
            CREATE TABLE media_user_data (
                item_id VARCHAR(36) NOT NULL PRIMARY KEY,
                status VARCHAR(50),
                rating INTEGER,
                progress VARCHAR(100),
                completed_at DATE,
                reread_count INTEGER,
                review TEXT,
                notes TEXT,
                is_hidden BOOLEAN,
                FOREIGN KEY(item_id) REFERENCES media_items (id)
            );
            CREATE TABLE media_metadata (
                item_id VARCHAR(36) NOT NULL PRIMARY KEY,
                episode_count INTEGER,
                volume_count INTEGER,
                chapter_count INTEGER,
                word_count INTEGER,
                page_count INTEGER,
                avg_duration_minutes INTEGER,
                FOREIGN KEY(item_id) REFERENCES media_items (id)
            );
            CREATE TABLE media_releases (
                id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                item_id VARCHAR(36),
                date DATE NOT NULL,
                release_time TIME,
                content VARCHAR(255) NOT NULL,
                is_tracked BOOLEAN,
                notification_sent BOOLEAN,
                FOREIGN KEY(item_id) REFERENCES media_items (id)
            );
            CREATE TABLE tag_meta (
                name VARCHAR(100) NOT NULL PRIMARY KEY,
                color VARCHAR(7) NOT NULL,
                description VARCHAR(255)
            );
            INSERT INTO media_items (
                id, title, type, universe, series, series_number, description,
                authors, tags, abbreviations, alternate_titles, external_links, children,
                created_at, updated_at
            ) VALUES (
                'item-1', 'Legacy Anime', 'Anime', '', '', '', 'Test desc',
                '["Studio"]', '["Action"]', '[]', '[]', '[]', '[]',
                '2025-01-01 00:00:00.000', '2025-01-01 00:00:00.000'
            );
            INSERT INTO media_covers (item_id, cover_image, cover_mime, cover_url)
            VALUES ('item-1', X'89504E47', 'image/png', '');
            INSERT INTO media_user_data (
                item_id, status, rating, progress, reread_count, review, notes, is_hidden
            ) VALUES ('item-1', 'Completed', 5, '12/12', 1, 'Great', 'Note', 0);
            INSERT INTO media_metadata (item_id, episode_count, avg_duration_minutes)
            VALUES ('item-1', 12, 24);
            INSERT INTO media_releases (item_id, date, release_time, content, is_tracked, notification_sent)
            VALUES ('item-1', '2025-02-01', '12:00:00', 'Ep 13', NULL, 1);
            INSERT INTO tag_meta (name, color, description)
            VALUES ('Action', '#ef4444', 'Action shows');
            PRAGMA user_version = 0;
            """
        )
        conn.commit()
    finally:
        conn.close()


def test_legacy_v0_auto_migrates_to_v2_with_backup_and_constraints(tmp_path: Path):
    """Opening a legacy v0 DB backs it up, migrates to v2, and enforces constraints/triggers."""
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    db_path = data_dir / "library.db"
    _create_legacy_v0_db(db_path)

    app = create_app(test_config={"TESTING": True, "DATA_DIR": str(data_dir)})
    try:
        # Automatic pre-migration backup created.
        backups = list(
            (data_dir / "backups").rglob(f"*_pre_v{LATEST_SCHEMA_VERSION}_*.db")
        )
        assert len(backups) == 1

        conn = sqlite3.connect(str(db_path))
        try:
            conn.execute("PRAGMA foreign_keys=ON")
            assert (
                conn.execute("PRAGMA user_version").fetchone()[0]
                == LATEST_SCHEMA_VERSION
            )
            assert conn.execute("PRAGMA quick_check(1)").fetchone()[0].lower() == "ok"
            assert conn.execute("PRAGMA foreign_key_check").fetchall() == []

            # Legacy rating=5 clamped to 4; is_tracked=NULL backfilled to 1.
            rating = conn.execute(
                "SELECT rating FROM media_user_data WHERE item_id='item-1'"
            ).fetchone()[0]
            assert rating == 4

            rel_cols = {
                row[1]: row
                for row in conn.execute("PRAGMA table_info(media_releases)").fetchall()
            }
            assert "notification_sent" not in rel_cols
            assert rel_cols["is_tracked"][3] == 1  # NOT NULL
            is_tracked = conn.execute(
                "SELECT is_tracked FROM media_releases WHERE item_id='item-1'"
            ).fetchone()[0]
            assert is_tracked == 1

            meta_cols = {
                row[1]
                for row in conn.execute("PRAGMA table_info(media_metadata)").fetchall()
            }
            assert "extra_metadata" in meta_cols

            cover_blob = conn.execute(
                "SELECT cover_image FROM media_covers WHERE item_id='item-1'"
            ).fetchone()[0]
            assert cover_blob == b"\x89PNG"

            # Verify v3 columns exist after v0 -> v3 migration
            item_cols = {
                row[1]
                for row in conn.execute("PRAGMA table_info(media_items)").fetchall()
            }
            assert "release_date_precision" in item_cols
            ud_cols = {
                row[1]
                for row in conn.execute("PRAGMA table_info(media_user_data)").fetchall()
            }
            assert {"started_at", "last_activity_at"}.issubset(ud_cols)
            cov_cols = {
                row[1]
                for row in conn.execute("PRAGMA table_info(media_covers)").fetchall()
            }
            assert {
                "cover_thumb",
                "cover_thumb_mime",
                "cover_width",
                "cover_height",
            }.issubset(cov_cols)

            # CHECK constraint blocks out-of-range rating.
            with pytest.raises(sqlite3.IntegrityError):
                conn.execute(
                    "UPDATE media_user_data SET rating = 5 WHERE item_id = 'item-1'"
                )

            # AFTER UPDATE trigger bumps media_items.updated_at.
            old_ts = conn.execute(
                "SELECT updated_at FROM media_items WHERE id='item-1'"
            ).fetchone()[0]
            time.sleep(0.02)
            conn.execute(
                "UPDATE media_user_data SET notes = 'Updated note' WHERE item_id = 'item-1'"
            )
            conn.commit()
            new_ts = conn.execute(
                "SELECT updated_at FROM media_items WHERE id='item-1'"
            ).fetchone()[0]
            assert new_ts != old_ts

            # Raw SQL DELETE cascades across child tables.
            conn.execute("DELETE FROM media_items WHERE id='item-1'")
            conn.commit()
            for table in (
                "media_covers",
                "media_user_data",
                "media_metadata",
                "media_releases",
            ):
                count = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                assert count == 0
        finally:
            conn.close()
    finally:
        with app.app_context():
            db.session.remove()
            db.engine.dispose()


def test_newer_schema_version_rejected(tmp_path: Path, client):
    """Apps refuse to open, switch to, or import DBs newer than LATEST_SCHEMA_VERSION."""
    future_db = tmp_path / "future.db"
    conn = sqlite3.connect(str(future_db))
    try:
        conn.execute("CREATE TABLE media_items (id TEXT PRIMARY KEY)")
        conn.execute("PRAGMA user_version = 99")
        conn.commit()
    finally:
        conn.close()

    with pytest.raises(SchemaVersionError):
        check_schema_version_compatible(str(future_db))

    with pytest.raises(SchemaVersionError):
        create_app(
            test_config={
                "TESTING": True,
                "DATA_DIR": str(tmp_path),
                "SQLALCHEMY_DATABASE_URI": f"sqlite:///{future_db}",
            }
        )

    # Importing a newer DB fails cleanly with 409.
    raw_bytes = future_db.read_bytes()
    resp = client.post(
        "/api/database/import",
        data={
            "file": (io.BytesIO(raw_bytes), "future.db"),
            "db_name": "future.db",
            "select": "1",
        },
        content_type="multipart/form-data",
    )
    assert resp.status_code == 409
    assert "newer than this app supports" in resp.get_json()["message"]


def test_revision_tracks_release_and_tag_edits_and_items_etag(
    client, sample_item_payload
):
    """Revision hash catches release/tag edits and GET /api/items honors ETag / 304."""
    r1 = client.get("/api/items")
    assert r1.status_code == 200
    etag1 = r1.headers.get("ETag")
    assert etag1

    r_304 = client.get("/api/items", headers={"If-None-Match": etag1})
    assert r_304.status_code == 304

    payload = dict(sample_item_payload)
    payload["extraMetadata"] = {"platform": "PC", "hltbHours": 25}
    save_resp = client.post("/api/items", data={"data": json.dumps(payload)})
    assert save_resp.status_code == 200
    saved_item = save_resp.get_json()["item"]
    assert saved_item["extraMetadata"] == {"platform": "PC", "hltbHours": 25}

    r2 = client.get("/api/items", headers={"If-None-Match": etag1})
    assert r2.status_code == 200
    assert r2.headers.get("ETag") != etag1

    # Invalid extraMetadata rejected.
    bad_payload = dict(sample_item_payload)
    bad_payload["extraMetadata"] = ["not-a-dict"]
    bad_resp = client.post("/api/items", data={"data": json.dumps(bad_payload)})
    assert bad_resp.status_code == 400

    # Handshake reports schemaVersion.
    hs = client.get("/api/database/handshake").get_json()
    assert hs["schemaVersion"] == LATEST_SCHEMA_VERSION
    rev_a = hs["revision"]

    # Tag description edit changes revision.
    client.post(
        "/api/tags",
        json={"name": "Sci-Fi", "color": "#38bdf8", "description": "First"},
    )
    rev_b = client.get("/api/database/handshake").get_json()["revision"]
    client.post(
        "/api/tags",
        json={"name": "Sci-Fi", "color": "#38bdf8", "description": "Second"},
    )
    rev_c = client.get("/api/database/handshake").get_json()["revision"]
    assert rev_a != rev_b != rev_c

    # Release content & is_tracked edits change revision.
    rel_resp = client.post(
        "/api/releases",
        json={"date": "2026-01-01", "content": "Ep 1", "isTracked": True},
    )
    rel_id = rel_resp.get_json()["id"]
    rev_d = client.get("/api/database/handshake").get_json()["revision"]
    client.put(f"/api/releases/{rel_id}", json={"content": "Ep 2"})
    rev_e = client.get("/api/database/handshake").get_json()["revision"]
    client.put(f"/api/releases/{rel_id}", json={"isTracked": False})
    rev_f = client.get("/api/database/handshake").get_json()["revision"]
    assert rev_d != rev_e != rev_f


def test_config_exposes_media_type_registry_readonly(client):
    """GET /api/config exposes schemaVersion and mediaTypeRegistry; POST ignores them."""
    cfg = client.get("/api/config").get_json()
    assert cfg["schemaVersion"] == LATEST_SCHEMA_VERSION
    assert "Anime" in cfg["mediaTypeRegistry"]
    assert (
        cfg["mediaTypeRegistry"]["Anime"]["statusLabels"]["Reading/Watching"]
        == "Watching"
    )
    assert cfg["mediaTypeRegistry"]["Book"]["rereadLabel"] == "Reread"

    # Attempting to overwrite read-only registry keys does not mutate them.
    resp = client.post("/api/config", json={"mediaTypeRegistry": {"Hack": {}}})
    assert resp.status_code == 200
    cfg_after = client.get("/api/config").get_json()
    assert "Hack" not in cfg_after["mediaTypeRegistry"]
    assert "Anime" in cfg_after["mediaTypeRegistry"]
