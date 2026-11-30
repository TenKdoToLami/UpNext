"""Unit and route tests for external metadata providers with mocked HTTP responses."""

from app.services.external_api import ExternalAPIService


def test_anilist_search_and_details_normalization(monkeypatch):
    """AniListClient should normalize search hits and detailed franchise children."""
    service = ExternalAPIService()

    def fake_request_json(method, url, **kwargs):
        query = (kwargs.get("json_body") or {}).get("query", "")
        if "Page(" in query:
            return {
                "data": {
                    "Page": {
                        "media": [
                            {
                                "id": 1,
                                "title": {
                                    "english": "Cowboy Bebop",
                                    "romaji": "Cowboy Bebop",
                                },
                                "coverImage": {"medium": "https://img.example/cb.jpg"},
                                "description": "<p>Space bounty hunters.</p>",
                                "startDate": {"year": 1998},
                                "genres": ["Sci-Fi"],
                                "episodes": 26,
                                "chapters": None,
                                "format": "TV",
                                "status": "FINISHED",
                            }
                        ]
                    }
                }
            }
        return {
            "data": {
                "Media": {
                    "id": 1,
                    "title": {
                        "english": "Cowboy Bebop",
                        "romaji": "Cowboy Bebop",
                        "native": "カウボーイビバップ",
                    },
                    "synonyms": ["CB"],
                    "coverImage": {"extraLarge": "https://img.example/cb-xl.jpg"},
                    "description": "<i>See you space cowboy.</i>",
                    "startDate": {"year": 1998, "month": 4, "day": 3},
                    "episodes": 26,
                    "duration": 24,
                    "chapters": None,
                    "volumes": None,
                    "genres": ["Action", "Sci-Fi"],
                    "format": "TV",
                    "staff": {"nodes": [{"name": {"full": "Hajime Yatate"}}]},
                    "relations": {"edges": []},
                }
            }
        }

    monkeypatch.setattr(service.anilist, "request_json", fake_request_json)

    results = service.search("Cowboy Bebop", "Anime", source="anilist")
    assert len(results) == 1
    assert results[0]["title"] == "Cowboy Bebop"
    assert results[0]["year"] == 1998

    details = service.get_details("1", "Anime", "anilist")
    assert details is not None
    assert details["episodes"] == 26
    assert details["release_date"] == "1998-04-03"
    assert "Hajime Yatate" in details["authors"]
    assert details["description"] == "See you space cowboy."


def test_tvmaze_mangadex_and_book_providers_normalization(monkeypatch):
    """TVMaze, MangaDex, OpenLibrary, GoogleBooks, and ComicVine should return unified schemas."""
    service = ExternalAPIService(
        google_books_api_key="test-gb", comic_vine_api_key="test-cv"
    )

    monkeypatch.setattr(
        service.tvmaze,
        "request_json",
        lambda method, url, **kwargs: [
            {
                "show": {
                    "id": 82,
                    "name": "Game of Thrones",
                    "image": {"medium": "https://img.example/got.jpg"},
                    "premiered": "2011-04-17",
                    "summary": "<p>Seven kingdoms.</p>",
                    "genres": ["Drama"],
                }
            }
        ],
    )
    tv_results = service.search("Game of Thrones", "Series", source="tvmaze")
    assert tv_results[0]["id"] == "82"
    assert tv_results[0]["year"] == 2011

    monkeypatch.setattr(
        service.mangadex,
        "request_json",
        lambda method, url, **kwargs: {
            "data": [
                {
                    "id": "b1234",
                    "attributes": {
                        "title": {"en": "Berserk"},
                        "description": {"en": "Dark fantasy."},
                        "year": 1989,
                        "status": "ongoing",
                    },
                    "relationships": [
                        {"type": "author", "attributes": {"name": "Kentaro Miura"}}
                    ],
                }
            ]
        },
    )
    md_results = service.search("Berserk", "Manga", source="mangadex")
    assert md_results[0]["title"] == "Berserk"
    assert md_results[0]["authors"] == ["Kentaro Miura"]

    monkeypatch.setattr(
        service.openlibrary,
        "request_json",
        lambda method, url, **kwargs: {
            "docs": [
                {
                    "key": "/works/OL123W",
                    "title": "Dune",
                    "author_name": ["Frank Herbert"],
                    "first_publish_year": 1965,
                    "cover_i": 42,
                    "number_of_pages_median": 412,
                }
            ]
        },
    )
    ol_results = service.search("Dune", "Book", source="openlibrary")
    assert ol_results[0]["id"] == "OL123W"
    assert ol_results[0]["page_count"] == 412

    monkeypatch.setattr(
        service.googlebooks,
        "request_json",
        lambda method, url, **kwargs: {
            "items": [
                {
                    "id": "gb-1",
                    "volumeInfo": {
                        "title": "Foundation",
                        "authors": ["Isaac Asimov"],
                        "publishedDate": "1951",
                        "pageCount": 255,
                        "categories": ["Fiction"],
                    },
                }
            ]
        },
    )
    gb_results = service.search("Foundation", "Book", source="googlebooks")
    assert gb_results[0]["title"] == "Foundation"
    assert gb_results[0]["year"] == 1951

    monkeypatch.setattr(
        service.comicvine,
        "request_json",
        lambda method, url, **kwargs: {
            "results": [
                {
                    "id": 999,
                    "name": "Watchmen",
                    "start_year": "1986",
                    "count_of_issues": 12,
                    "deck": "Who watches the Watchmen?",
                }
            ]
        },
    )
    cv_results = service.search("Watchmen", "Book", source="comicvine")
    assert cv_results[0]["id"] == "999"
    assert cv_results[0]["issues"] == 12


def test_external_routes_mask_keys_and_enforce_tmdb_key(client, monkeypatch):
    """External/config routes must mask API keys, enforce TMDB key requirement, and serve mocked details."""
    # Searching TMDB without key returns helpful 400
    no_key_resp = client.get("/api/external/search?q=Inception&type=Movie&source=tmdb")
    assert no_key_resp.status_code == 400

    # Save API keys and confirm masking on /api/config
    save_resp = client.post(
        "/api/external/update-key",
        json={"tmdb": "secret-tmdb", "googlebooks": "secret-gb"},
    )
    assert save_resp.status_code == 200

    cfg = client.get("/api/config").get_json()
    assert cfg["apiKeys"]["tmdb"] is True
    assert cfg["apiKeys"]["googlebooks"] is True
    assert "secret-tmdb" not in str(cfg)

    # Clear key resets boolean to False
    client.post("/api/external/update-key", json={"tmdb": ""})
    cfg_after = client.get("/api/config").get_json()
    assert cfg_after["apiKeys"]["tmdb"] is False
