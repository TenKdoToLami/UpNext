"""Tests for Release Calendar and Tag CRUD/Rename API endpoints."""

import json
from datetime import date, timedelta


def test_release_calendar_crud_recurring_and_catch_up(client, sample_item_payload):
    """Release API should support single/recurring events, overdue checks, catch-up, update, and delete."""
    item_resp = client.post(
        "/api/items", data={"data": json.dumps(sample_item_payload)}
    )
    item_id = item_resp.get_json()["item"]["id"]

    yesterday = (date.today() - timedelta(days=1)).isoformat()
    next_week = (date.today() + timedelta(days=7)).isoformat()

    # Overdue tracked release
    past_resp = client.post(
        "/api/releases",
        json={
            "date": yesterday,
            "time": "18:30",
            "content": "Episode 12",
            "itemId": item_id,
            "isTracked": True,
        },
    )
    assert past_resp.status_code == 201
    past_id = past_resp.get_json()["id"]

    # Recurring weekly releases (3 episodes)
    rec_resp = client.post(
        "/api/releases",
        json={
            "date": next_week,
            "content": "Air",
            "itemId": item_id,
            "recurrence": {
                "frequency": "weekly",
                "count": 3,
                "startCount": 13,
                "useCounter": True,
            },
        },
    )
    assert rec_resp.status_code == 201
    rec_data = rec_resp.get_json()
    assert rec_data["count"] == 3
    assert len(rec_data["ids"]) == 3

    # Verify range query includes created events with "Episode 13 Air" etc. and item status
    all_rel = client.get(
        f"/api/releases?from={yesterday}&to={(date.today() + timedelta(days=30)).isoformat()}"
    )
    assert all_rel.status_code == 200
    rel_rows = all_rel.get_json()
    contents = [r["content"] for r in rel_rows]
    assert "Episode 12" in contents
    assert "Episode 13 Air" in contents
    assert "Episode 15 Air" in contents
    assert rel_rows[0]["item"]["status"] == sample_item_payload["status"]

    # Verify overdue reports 1 tracked overdue release
    overdue = client.get("/api/releases/overdue")
    assert overdue.status_code == 200
    assert overdue.get_json()["count"] == 1

    # Upcoming should include overdue + future releases with userData.rating
    upcoming = client.get("/api/releases/upcoming?limit=10&offset=0")
    assert upcoming.status_code == 200
    assert len(upcoming.get_json()) == 4
    assert upcoming.get_json()[0]["item"]["userData"]["rating"] == 4

    # Catch up clears tracked overdue count
    catch_up = client.post("/api/releases/catch-up")
    assert catch_up.status_code == 200
    assert catch_up.get_json()["updated"] == 1
    assert client.get("/api/releases/overdue").get_json()["count"] == 0

    # Update & delete one release
    upd_resp = client.put(
        f"/api/releases/{past_id}",
        json={"content": "Episode 12 (OVA)", "isTracked": True},
    )
    assert upd_resp.status_code == 200

    del_resp = client.delete(f"/api/releases/{past_id}")
    assert del_resp.status_code == 200


def test_overdue_count_is_not_capped_by_limit(client):
    """The startup reminder relies on ``count`` being the total, not the page size."""
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    for idx in range(3):
        client.post("/api/releases", json={"date": yesterday, "content": f"Ep {idx}"})

    data = client.get("/api/releases/overdue?limit=1").get_json()
    assert data["count"] == 3
    assert len(data["items"]) == 1


def test_tags_crud_and_rename(client, sample_item_payload):
    """Tag API should validate hex colors, rename tags across items, and cascade deletes."""
    # Create an item containing tags ["Sci-Fi", "Thriller"]
    client.post("/api/items", data={"data": json.dumps(sample_item_payload)})

    # Invalid color rejected
    bad_tag = client.post("/api/tags", json={"name": "Sci-Fi", "color": "blue"})
    assert bad_tag.status_code == 400

    # Save valid tag metadata
    ok_tag = client.post(
        "/api/tags",
        json={
            "name": "Sci-Fi",
            "color": "#38bdf8",
            "description": "Science fiction stories",
        },
    )
    assert ok_tag.status_code == 200

    tags_map = client.get("/api/tags").get_json()
    assert tags_map["Sci-Fi"]["color"] == "#38bdf8"

    # Rename tag and ensure MediaItem tags update without duplicates
    rename_resp = client.post(
        "/api/tags/rename", json={"oldName": "Sci-Fi", "newName": "Speculative"}
    )
    assert rename_resp.status_code == 200

    items = client.get("/api/items").get_json()
    assert items[0]["tags"] == ["Speculative", "Thriller"]

    tags_after_rename = client.get("/api/tags").get_json()
    assert "Speculative" in tags_after_rename
    assert "Sci-Fi" not in tags_after_rename

    # Delete tag removes metadata and removes tag from item
    del_resp = client.delete("/api/tags/Speculative")
    assert del_resp.status_code == 200
    assert "Speculative" not in client.get("/api/tags").get_json()
    assert client.get("/api/items").get_json()[0]["tags"] == ["Thriller"]


def test_monthly_recurrence_clamps_month_end(client):
    """Monthly recurrence starting Jan 31 should clamp cleanly to Feb 28/29 and Mar 31."""
    resp = client.post(
        "/api/releases",
        json={
            "date": "2026-01-31",
            "content": "Issue",
            "recurrence": {
                "frequency": "monthly",
                "count": 3,
                "useCounter": True,
                "startCount": 1,
                "prefix": "Vol",
            },
        },
    )
    assert resp.status_code == 201
    assert resp.get_json()["count"] == 3

    rows = client.get("/api/releases?from=2026-01-01&to=2026-04-30").get_json()
    assert [r["date"] for r in rows] == ["2026-01-31", "2026-02-28", "2026-03-31"]
    assert [r["content"] for r in rows] == ["Vol 1 Issue", "Vol 2 Issue", "Vol 3 Issue"]
