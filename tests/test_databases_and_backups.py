"""Tests for database management and backup/restore API endpoints."""

import json
from pathlib import Path

from app.utils.backup_manager import run_auto_backup


def test_database_create_switch_schema_and_delete(client, sample_item_payload):
    """Database routes should create, switch, inspect schema, protect active/only DB, and delete."""
    status_resp = client.get("/api/database/status")
    assert status_resp.status_code == 200
    status_data = status_resp.get_json()
    assert status_data["active"] == "library.db"
    assert "library.db" in status_data["available"]

    # Create secondary database
    create_resp = client.post("/api/database/create", json={"db_name": "anime_only"})
    assert create_resp.status_code == 200
    assert create_resp.get_json()["db_name"] == "anime_only.db"

    # Duplicate creation returns 409
    dup_resp = client.post("/api/database/create", json={"db_name": "anime_only"})
    assert dup_resp.status_code == 409

    # Switch to secondary DB and confirm isolation
    select_resp = client.post("/api/database/select", json={"db_name": "anime_only.db"})
    assert select_resp.status_code == 200
    assert client.get("/api/items").get_json() == []

    # Add item into secondary DB
    add_resp = client.post("/api/items", data={"data": json.dumps(sample_item_payload)})
    assert add_resp.status_code == 200
    assert len(client.get("/api/items").get_json()) == 1

    # Inspect schema
    schema_resp = client.get("/api/database/schema")
    assert schema_resp.status_code == 200
    schema_sql = "\n".join(schema_resp.get_json()["schema"])
    assert "media_items" in schema_sql

    # Cannot delete active database
    del_active = client.post("/api/database/delete", json={"db_name": "anime_only.db"})
    assert del_active.status_code == 400

    # Switch back to primary and verify item is not in library.db
    assert (
        client.post("/api/database/select", json={"db_name": "library.db"}).status_code
        == 200
    )
    assert client.get("/api/items").get_json() == []

    # Delete inactive secondary database
    del_ok = client.post("/api/database/delete", json={"db_name": "anime_only.db"})
    assert del_ok.status_code == 200


def test_backup_create_list_restore_and_delete(client, sample_item_payload):
    """Backup routes should create snapshots, restore state into active DB, and delete backups."""
    # Seed one item in active library.db
    create_resp = client.post(
        "/api/items", data={"data": json.dumps(sample_item_payload)}
    )
    assert create_resp.status_code == 200
    item_id = create_resp.get_json()["item"]["id"]

    # Create manual backup
    bk_create = client.post("/api/backups/library.db")
    assert bk_create.status_code == 200
    backup_info = bk_create.get_json()["backup"]
    assert backup_info["filename"].endswith(".db")

    # List backups & backup databases
    bk_list = client.get("/api/backups/library.db")
    assert bk_list.status_code == 200
    assert len(bk_list.get_json()["backups"]) == 1

    bk_dbs = client.get("/api/backups/databases")
    assert bk_dbs.status_code == 200
    assert any(
        d["name"] == "library.db" and d["hasBackups"]
        for d in bk_dbs.get_json()["databases"]
    )

    # Mutate live DB (delete the item)
    assert client.delete(f"/api/items/{item_id}").status_code == 200
    assert client.get("/api/items").get_json() == []

    # Restore without force on active DB returns 409
    no_force = client.post(
        "/api/backups/restore",
        json={"db_name": "library.db", "backup_path": backup_info["path"]},
    )
    assert no_force.status_code == 409

    # Restore with force=true brings the item back
    forced = client.post(
        "/api/backups/restore",
        json={
            "db_name": "library.db",
            "backup_path": backup_info["path"],
            "force": True,
        },
    )
    assert forced.status_code == 200
    restored_items = client.get("/api/items").get_json()
    assert len(restored_items) == 1
    assert restored_items[0]["title"] == "Steins;Gate"

    # Settings roundtrip
    save_settings = client.post(
        "/api/backups/settings",
        json={"enabled": True, "frequencyDays": 3, "maxBackups": 5},
    )
    assert save_settings.status_code == 200
    got_settings = client.get("/api/backups/settings").get_json()["settings"]
    assert got_settings["frequencyDays"] == 3
    assert got_settings["maxBackups"] == 5

    # Delete backup file
    del_bk = client.delete(f"/api/backups/library.db/{backup_info['filename']}")
    assert del_bk.status_code == 200
    assert client.get("/api/backups/library.db").get_json()["backups"] == []


def test_migrate_v2_to_v3_adds_columns_and_preserves_data(tmp_path):
    """Schema v2 databases should migrate smoothly to v3 with pre-migration backup."""
    import sqlite3

    from sqlalchemy import create_engine

    from app.services.migrations import (
        LATEST_SCHEMA_VERSION,
        ensure_schema_current,
        get_sqlite_user_version,
    )

    db_path = tmp_path / "legacy_v2.db"
    conn = sqlite3.connect(db_path)
    conn.executescript(
        """
        CREATE TABLE media_items (
            id VARCHAR(36) PRIMARY KEY,
            title VARCHAR(255) NOT NULL,
            type VARCHAR(50) NOT NULL,
            universe VARCHAR(100) DEFAULT '',
            series VARCHAR(100) DEFAULT '',
            series_number VARCHAR(50) DEFAULT '',
            release_date DATE,
            description TEXT DEFAULT '',
            authors JSON DEFAULT '[]',
            tags JSON DEFAULT '[]',
            abbreviations JSON DEFAULT '[]',
            alternate_titles JSON DEFAULT '[]',
            external_links JSON DEFAULT '[]',
            children JSON DEFAULT '[]',
            created_at DATETIME,
            updated_at DATETIME
        );
        CREATE TABLE media_covers (
            item_id VARCHAR(36) PRIMARY KEY,
            cover_image BLOB,
            cover_mime VARCHAR(50) NOT NULL DEFAULT '',
            cover_url VARCHAR(255) NOT NULL DEFAULT '',
            FOREIGN KEY(item_id) REFERENCES media_items (id) ON DELETE CASCADE
        );
        CREATE TABLE media_user_data (
            item_id VARCHAR(36) PRIMARY KEY,
            status VARCHAR(50) NOT NULL DEFAULT 'Planning',
            rating INTEGER NOT NULL DEFAULT 0,
            progress VARCHAR(100) NOT NULL DEFAULT '',
            completed_at DATE,
            reread_count INTEGER NOT NULL DEFAULT 0,
            review TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            is_hidden BOOLEAN NOT NULL DEFAULT 0,
            FOREIGN KEY(item_id) REFERENCES media_items (id) ON DELETE CASCADE
        );
        CREATE TABLE media_metadata (
            item_id VARCHAR(36) PRIMARY KEY,
            episode_count INTEGER,
            volume_count INTEGER,
            chapter_count INTEGER,
            word_count INTEGER,
            page_count INTEGER,
            avg_duration_minutes INTEGER,
            extra_metadata JSON NOT NULL DEFAULT '{}',
            FOREIGN KEY(item_id) REFERENCES media_items (id) ON DELETE CASCADE
        );
        CREATE TABLE media_releases (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            item_id VARCHAR(36),
            date DATE NOT NULL,
            release_time TIME,
            content VARCHAR(255) NOT NULL,
            is_tracked BOOLEAN NOT NULL DEFAULT 1,
            FOREIGN KEY(item_id) REFERENCES media_items (id) ON DELETE CASCADE
        );
        CREATE TABLE tag_meta (
            name VARCHAR(100) PRIMARY KEY,
            color VARCHAR(7) NOT NULL,
            description VARCHAR(255) DEFAULT ''
        );
        INSERT INTO media_items (id, title, type, release_date)
        VALUES ('item-1', 'Dune', 'Book', '1965-08-01');
        INSERT INTO media_user_data (item_id, status, rating)
        VALUES ('item-1', 'Completed', 4);
        INSERT INTO media_covers (item_id, cover_url)
        VALUES ('item-1', 'https://example.com/dune.jpg');
        PRAGMA user_version = 2;
        """
    )
    conn.close()

    engine = create_engine(f"sqlite:///{db_path}")
    try:
        final_ver = ensure_schema_current(
            engine, db_path=str(db_path), data_dir=str(tmp_path)
        )
        assert final_ver == LATEST_SCHEMA_VERSION == 3
        assert get_sqlite_user_version(str(db_path)) == 3
        pre_mig_backups = list((tmp_path / "backups").rglob("*_pre_v3_*.db"))
        assert len(pre_mig_backups) == 1
    finally:
        engine.dispose()

    verify_conn = sqlite3.connect(db_path)
    try:
        row = verify_conn.execute(
            "SELECT title, release_date_precision FROM media_items WHERE id='item-1'"
        ).fetchone()
        assert row == ("Dune", "day")

        ud_cols = {
            r[1]
            for r in verify_conn.execute(
                "PRAGMA table_info(media_user_data)"
            ).fetchall()
        }
        assert {"started_at", "last_activity_at"}.issubset(ud_cols)

        cov_cols = {
            r[1]
            for r in verify_conn.execute("PRAGMA table_info(media_covers)").fetchall()
        }
        assert {
            "cover_thumb",
            "cover_thumb_mime",
            "cover_width",
            "cover_height",
        }.issubset(cov_cols)
    finally:
        verify_conn.close()


def test_corrupted_db_restore_pruning_protection_and_atomic_backup(tmp_path):
    """Backup restore must work on corrupted targets, protect pre-migration backups, and leave no 0-byte files."""
    from app.services.db_lifecycle import create_database_file
    from app.utils import backup_manager

    data_dir = str(tmp_path)
    create_database_file("alpha.db", data_dir)
    create_database_file("beta.db", data_dir)

    # Create a valid backup for alpha.db
    created = backup_manager.create_backup("alpha.db", max_backups=1, data_dir=data_dir)
    assert created["status"] == "success"
    alpha_backup = created["backup"]["path"]

    # Pre-migration backup must NOT be pruned when max_backups=1
    backup_manager.get_backup_dir("alpha.db", create=True, data_dir=data_dir)
    pre_mig = tmp_path / "backups" / "alpha" / "alpha_pre_v3_20250101_000000.db"
    backup_manager.sqlite_backup_file(alpha_backup, str(pre_mig))
    created2 = backup_manager.create_backup(
        "alpha.db", max_backups=1, data_dir=data_dir
    )
    assert created2["status"] == "success"
    latest_alpha_backup = created2["backup"]["path"]
    assert pre_mig.exists()

    # Cross-DB restore (alpha backup onto beta.db) must be rejected
    cross = backup_manager.restore_backup(
        latest_alpha_backup, "beta.db", data_dir=data_dir
    )
    assert cross["status"] == "error"

    # Corrupt alpha.db with garbage bytes; restore must still succeed!
    alpha_path = tmp_path / "alpha.db"
    alpha_path.write_bytes(b"CORRUPTED_GARBAGE_BYTES_NOT_SQLITE" * 10)
    restored = backup_manager.restore_backup(
        latest_alpha_backup, "alpha.db", data_dir=data_dir
    )
    assert restored["status"] == "success"
    backup_manager.verify_sqlite_file(str(alpha_path), required_table="media_items")

    # Failed sqlite_backup_file must NOT leave a 0-byte destination file behind
    bad_dst = tmp_path / "should_not_exist.db"
    try:
        backup_manager.sqlite_backup_file(str(tmp_path / "missing.db"), str(bad_dst))
    except Exception:
        pass
    assert not bad_dst.exists()

    # Palette PNG transparency preserved + NaN quality handled safely
    import io

    from PIL import Image

    from app.utils.image_processor import get_default_image_settings, process_image

    pal_img = Image.new("RGBA", (32, 32), (0, 0, 0, 0)).convert(
        "P", palette=Image.Palette.ADAPTIVE
    )
    pal_img.info["transparency"] = 0
    buf = io.BytesIO()
    pal_img.save(buf, format="PNG", transparency=0)
    webp_out, _ = process_image(
        buf.getvalue(), target_width=32, target_format="image/webp"
    )
    with Image.open(io.BytesIO(webp_out)) as out_im:
        assert "A" in out_im.getbands()

    _, _, qual_nan = get_default_image_settings(
        {"appSettings": {"imageSettings": {"quality": float("nan")}}}
    )
    assert 10 <= qual_nan <= 100


def test_run_auto_backup_interval_and_remote_db_routes(client, tmp_path, monkeypatch):
    """run_auto_backup should respect intervals and remote DB test/add/remove routes should work cleanly."""
    from app.routes import databases as db_routes
    from app.services.db_lifecycle import create_database_file
    from app.utils import backup_manager

    data_dir = str(tmp_path / "autobk")
    (tmp_path / "autobk").mkdir(parents=True, exist_ok=True)
    create_database_file("auto.db", data_dir)

    settings = {"enabled": True, "frequencyDays": 7, "maxBackups": 3}
    first = backup_manager.run_auto_backup("auto.db", settings, data_dir=data_dir)
    assert first is not None and first["status"] == "success"

    # Immediate second call within frequencyDays should skip (return None)
    second = backup_manager.run_auto_backup("auto.db", settings, data_dir=data_dir)
    assert second is None

    # Mock remote server probe for /remote/test, /remote/add (with api_token), and /remote/remove
    seen_tokens = []

    def fake_probe(base_url, local_app, session=None, api_token=None):
        seen_tokens.append(api_token)
        return {
            "reachable": True,
            "exists": True,
            "readable": True,
            "writable": True,
            "schemaCompatible": True,
            "remoteAppVersion": "2.0.2",
            "activeDb": "library.db",
            "availableDbs": ["library.db"],
            "revision": "rev123",
            "ready": True,
            "message": "OK",
        }

    monkeypatch.setattr(db_routes, "probe_remote_server", fake_probe)

    test_resp = client.post(
        "/api/database/remote/test",
        json={"url": "http://100.64.0.10:5000", "api_token": "tok-test"},
    )
    assert test_resp.status_code == 200
    assert test_resp.get_json()["ready"] is True
    assert seen_tokens[-1] == "tok-test"

    add_resp = client.post(
        "/api/database/remote/add",
        json={
            "url": "http://100.64.0.10:5000",
            "name": "HomeHub",
            "api_token": "tok-secret",
            "connect": False,
        },
    )
    assert add_resp.status_code == 200
    add_data = add_resp.get_json()
    assert add_data["server"]["hasApiToken"] is True
    assert "api_token" not in add_data["server"]
    remote_id = add_data["server"]["id"]

    # Status masks api_token while reporting hasApiToken
    status_data = client.get("/api/database/status").get_json()
    assert len(status_data["remoteServers"]) == 1
    assert "api_token" not in status_data["remoteServers"][0]
    assert status_data["remoteServers"][0]["hasApiToken"] is True

    # Remove remote link
    rm_resp = client.post("/api/database/remote/remove", json={"id": remote_id})
    assert rm_resp.status_code == 200
    assert client.get("/api/database/status").get_json()["remoteServers"] == []


def test_invalid_settings_fall_back_instead_of_breaking_saves(app, client):
    """Broken config values are ignored: good settings survive and backups keep working."""
    from app.utils.config_manager import load_config, save_config

    data_dir = app.config["DATA_DIR"]
    save_config({"appSettings": {"closeBehavior": "exit"}}, data_dir=data_dir)

    # A bad section in a request must not wipe the stored one.
    assert client.post("/api/config", json={"appSettings": None}).status_code == 200
    assert load_config(data_dir=data_dir)["appSettings"] == {"closeBehavior": "exit"}

    # A config file that already contains bad values must still load, save and back up.
    config_file = Path(data_dir) / "config.json"
    config_file.write_text(
        json.dumps({"theme": "dark", "appSettings": None, "window": 5}),
        encoding="utf-8",
    )
    assert load_config(data_dir=data_dir) == {"theme": "dark"}
    assert client.get("/api/backups/settings").status_code == 200
    resp = client.post("/api/config", json={"appSettings": {"dormantMode": False}})
    assert resp.status_code == 200
    saved = load_config(data_dir=data_dir)
    assert saved == {"theme": "dark", "appSettings": {"dormantMode": False}}

    broken = {"backupSettings": {"maxBackups": "abc", "frequencyDays": None}}
    save_config({"appSettings": broken}, data_dir=data_dir)
    db_name = app.config["ACTIVE_DB"]
    result = client.post(f"/api/backups/{db_name}").get_json()
    assert result["status"] == "success", result
    assert run_auto_backup(db_name, broken["backupSettings"], data_dir=data_dir) is None
