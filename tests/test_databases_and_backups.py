"""Tests for database management and backup/restore API endpoints."""

import json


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
