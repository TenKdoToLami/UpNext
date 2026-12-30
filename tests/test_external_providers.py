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


def test_new_optional_media_type_providers(monkeypatch):
    """Steam, RAWG, VNDB, BGG, and iTunes clients should normalize Game, VN, Board Game, and Podcast data."""
    service = ExternalAPIService(rawg_api_key="rawg-secret", bgg_api_key="bgg-secret")

    # Steam (Game - keyless)
    monkeypatch.setattr(
        service.steam,
        "request_json",
        lambda method, url, **kwargs: (
            {
                "items": [
                    {
                        "id": 1245620,
                        "name": "ELDEN RING",
                        "tiny_image": "https://cdn.example/er.jpg",
                    }
                ]
            }
            if "storesearch" in url
            else {
                "1245620": {
                    "success": True,
                    "data": {
                        "steam_appid": 1245620,
                        "name": "ELDEN RING",
                        "short_description": "Rise, Tarnished.",
                        "header_image": "https://cdn.example/er-header.jpg",
                        "developers": ["FromSoftware Inc."],
                        "genres": [{"description": "Action"}, {"description": "RPG"}],
                        "release_date": {"date": "Feb 25, 2022"},
                    },
                }
            }
        ),
    )
    steam_hits = service.search("Elden Ring", "Game", source="steam")
    assert len(steam_hits) == 1
    assert steam_hits[0]["id"] == "1245620"
    assert steam_hits[0]["source"] == "steam"
    steam_details = service.get_details("1245620", "Game", "steam")
    assert steam_details is not None
    assert steam_details["authors"] == ["FromSoftware Inc."]
    assert steam_details["release_date"] == "2022-02-25"
    assert steam_details["release_date_precision"] == "day"

    # RAWG (Game - optional key)
    monkeypatch.setattr(
        service.rawg,
        "request_json",
        lambda method, url, **kwargs: (
            {
                "results": [
                    {
                        "id": 3498,
                        "name": "Hollow Knight",
                        "released": "2017-02-24",
                        "background_image": "https://media.rawg.io/hk.jpg",
                        "playtime": 32,
                    }
                ]
            }
            if url.endswith("/games")
            else {
                "id": 3498,
                "name": "Hollow Knight",
                "slug": "hollow-knight",
                "description_raw": "Forge your own path in Hollow Knight.",
                "released": "2017-02-24",
                "background_image": "https://media.rawg.io/hk.jpg",
                "playtime": 32,
                "developers": [{"name": "Team Cherry"}],
                "genres": [{"name": "Indie"}, {"name": "Platformer"}],
            }
        ),
    )
    rawg_hits = service.search("Hollow Knight", "Game", source="rawg")
    assert rawg_hits[0]["id"] == "3498"
    rawg_details = service.get_details("3498", "Game", "rawg")
    assert rawg_details is not None
    assert rawg_details["avg_duration_minutes"] == 32 * 60
    assert rawg_details["authors"] == ["Team Cherry"]

    # VNDB (Visual Novel - keyless)
    monkeypatch.setattr(
        service.vndb,
        "request_json",
        lambda method, url, **kwargs: {
            "results": [
                {
                    "id": "v2002",
                    "title": "Steins;Gate",
                    "alttitle": "STEINS;GATE",
                    "aliases": ["SG"],
                    "released": "2009-10-15",
                    "length_minutes": 1850,
                    "description": "Microwave time machine.",
                    "image": {"url": "https://t.vndb.org/cv/sg.jpg"},
                    "developers": [{"name": "5pb."}],
                    "tags": [{"name": "Time Travel", "rating": 3.0}],
                }
            ]
        },
    )
    vndb_hits = service.search("Steins;Gate", "Visual Novel", source="vndb")
    assert vndb_hits[0]["id"] == "v2002"
    vndb_details = service.get_details("v2002", "Visual Novel", "vndb")
    assert vndb_details is not None
    assert vndb_details["avg_duration_minutes"] == 1850
    assert vndb_details["release_date"] == "2009-10-15"
    assert vndb_details["authors"] == ["5pb."]

    # BoardGameGeek (Board Game - Bearer token on bare boardgamegeek.com)
    seen_bgg_calls = []

    def fake_bgg_xml(method, url, **kwargs):
        seen_bgg_calls.append((url, kwargs.get("headers") or {}))
        if "/search" in url:
            return (
                '<items total="1">'
                '<item type="boardgame" id="13">'
                '<name type="primary" value="CATAN"/>'
                '<yearpublished value="1995"/>'
                "</item></items>"
            )
        return (
            '<items><item type="boardgame" id="13">'
            '<name type="primary" value="CATAN"/>'
            '<name type="alternate" value="The Settlers of Catan"/>'
            '<yearpublished value="1995"/>'
            '<playingtime value="120"/>'
            "<image>https://cf.geekdo-images.com/catan.jpg</image>"
            "<description>Trade sheep for brick.</description>"
            '<link type="boardgamedesigner" value="Klaus Teuber"/>'
            '<link type="boardgamecategory" value="Negotiation"/>'
            "</item></items>"
        )

    monkeypatch.setattr(service.bgg, "request_text", fake_bgg_xml)
    bgg_hits = service.search("Catan", "Board Game", source="bgg")
    assert bgg_hits[0]["id"] == "13"
    assert seen_bgg_calls[0][0].startswith("https://boardgamegeek.com/xmlapi2/")
    assert seen_bgg_calls[0][1].get("Authorization") == "Bearer bgg-secret"
    bgg_details = service.get_details("13", "Board Game", "bgg")
    assert bgg_details is not None
    assert bgg_details["avg_duration_minutes"] == 120
    assert bgg_details["release_date"] == "1995-01-01"
    assert bgg_details["release_date_precision"] == "year"
    assert bgg_details["authors"] == ["Klaus Teuber"]

    # iTunes (Podcast - keyless)
    monkeypatch.setattr(
        service.itunes,
        "request_json",
        lambda method, url, **kwargs: {
            "results": [
                {
                    "collectionId": 123456,
                    "collectionName": "Darknet Diaries",
                    "artistName": "Jack Rhysider",
                    "artworkUrl600": "https://is1-ssl.mzstatic.com/dd.jpg",
                    "genres": ["Technology", "Podcasts"],
                    "trackCount": 145,
                    "releaseDate": "2017-09-22T00:00:00Z",
                    "collectionViewUrl": "https://podcasts.apple.com/podcast/id123456",
                }
            ]
        },
    )
    pod_hits = service.search("Darknet Diaries", "Podcast", source="itunes")
    assert pod_hits[0]["id"] == "123456"
    pod_details = service.get_details("123456", "Podcast", "itunes")
    assert pod_details is not None
    assert pod_details["episodes"] == 145
    assert pod_details["authors"] == ["Jack Rhysider"]
    assert "Technology" in pod_details["tags"]

    # iTunes (Audiobook - keyless, upgrades 100x100bb art and uses primaryGenreName)
    seen_itunes_params = []

    def fake_itunes_request(method, url, **kwargs):
        seen_itunes_params.append(kwargs.get("params") or {})
        return {
            "results": [
                {
                    "collectionId": 987654,
                    "collectionName": "Project Hail Mary",
                    "artistName": "Andy Weir",
                    "artworkUrl100": "https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg",
                    "primaryGenreName": "Sci-Fi & Fantasy",
                    "description": "<p>A lone astronaut wakes up.</p>",
                    "trackCount": 1,
                    "trackTimeMillis": 58200000,
                    "releaseDate": "2021-05-04T00:00:00Z",
                    "collectionViewUrl": "https://books.apple.com/audiobook/id987654",
                }
            ]
        }

    monkeypatch.setattr(service.itunes, "request_json", fake_itunes_request)
    ab_hits = service.search("Project Hail Mary", "Audiobook", source="itunes")
    assert seen_itunes_params[-1]["media"] == "audiobook"
    assert seen_itunes_params[-1]["entity"] == "audiobook"
    assert ab_hits[0]["id"] == "987654"
    assert ab_hits[0]["episodes"] is None
    assert "600x600bb" in ab_hits[0]["cover_url"]
    assert ab_hits[0]["description_preview"] == "A lone astronaut wakes up."

    ab_details = service.get_details("987654", "Audiobook", "itunes")
    assert seen_itunes_params[-1]["entity"] == "audiobook"
    assert ab_details is not None
    assert ab_details["episodes"] is None
    assert ab_details["avg_duration_minutes"] == 970
    assert ab_details["description"] == "A lone astronaut wakes up."
    assert ab_details["tags"] == ["Sci-Fi & Fantasy"]
    assert "600x600bb" in ab_details["cover_url"]

    # Audiobook fallback routing to Open Library and Google Books
    monkeypatch.setattr(
        service.openlibrary,
        "search",
        lambda q, media_type=None: [{"id": "OL1W", "source": "openlibrary"}],
    )
    monkeypatch.setattr(
        service.googlebooks,
        "search",
        lambda q, media_type=None: [{"id": "gb1", "source": "googlebooks"}],
    )
    assert service.search("Dune", "Audiobook", source="openlibrary")[0]["id"] == "OL1W"
    assert service.search("Dune", "Audiobook", source="googlebooks")[0]["id"] == "gb1"


def test_tmdb_and_provider_edge_cases(monkeypatch):
    """TMDB search/details, MangaDex 'inf' guard, and OpenLibrary pagination parsing."""
    from app.services.external_api.mangadex import _parse_positive_count

    assert _parse_positive_count("inf") is None
    assert _parse_positive_count("nan") is None
    assert _parse_positive_count("12.5") == 12

    service = ExternalAPIService(tmdb_api_key="tmdb-key")
    monkeypatch.setattr(
        service.tmdb,
        "request_json",
        lambda method, url, **kwargs: (
            {
                "results": [
                    {
                        "id": 27205,
                        "title": "Inception",
                        "release_date": "2010-07-16",
                        "poster_path": "/inception.jpg",
                        "overview": "Dream heist.",
                    }
                ]
            }
            if "/search/" in url
            else {
                "id": 27205,
                "title": "Inception",
                "release_date": "2010-07-16",
                "runtime": 148,
                "poster_path": "/inception.jpg",
                "overview": "Dream heist.",
                "genres": [{"name": "Sci-Fi"}],
                "credits": {"crew": [{"job": "Director", "name": "Christopher Nolan"}]},
            }
        ),
    )
    hits = service.search("Inception", "Movie", source="tmdb")
    assert hits[0]["id"] == "27205"
    details = service.get_details("27205", "Movie", "tmdb")
    assert details is not None
    assert details["avg_duration_minutes"] == 148
    assert details["authors"] == ["Christopher Nolan"]

    # OpenLibrary should not parse physical dimensions ("24 cm") as page count
    monkeypatch.setattr(
        service.openlibrary,
        "request_json",
        lambda method, url, **kwargs: {
            "title": "Atlas",
            "pagination": "24 cm",
            "first_publish_date": "1999",
        },
    )
    ol_det = service.openlibrary.get_details("OL99W")
    assert ol_det is not None
    assert ol_det["page_count"] is None
    assert ol_det["release_date_precision"] == "year"


def test_external_routes_key_checks_and_priority_validation(client, monkeypatch):
    """Routes should enforce keys for comicvine/rawg/bgg and validate (type, source) priorities."""
    # Ensure keys are cleared
    client.post(
        "/api/external/update-key",
        json={"tmdb": "", "comicvine": "", "rawg": "", "bgg": ""},
    )

    assert (
        client.get(
            "/api/external/search?q=Batman&type=Book&source=comicvine"
        ).status_code
        == 400
    )
    assert (
        client.get("/api/external/search?q=Hades&type=Game&source=rawg").status_code
        == 400
    )
    assert (
        client.get(
            "/api/external/search?q=Catan&type=Board Game&source=bgg"
        ).status_code
        == 400
    )

    # Unsupported (type, source) pair in priority must be rejected
    bad_prio = client.post(
        "/api/external/priority", json={"type": "Game", "source": "mangadex"}
    )
    assert bad_prio.status_code == 400

    good_prio = client.post(
        "/api/external/priority", json={"type": "Game", "source": "steam"}
    )
    assert good_prio.status_code == 200

    for valid_src in ("itunes", "openlibrary", "googlebooks"):
        res = client.post(
            "/api/external/priority",
            json={"type": "Audiobook", "source": valid_src},
        )
        assert res.status_code == 200

    bad_ab_prio = client.post(
        "/api/external/priority",
        json={"type": "Audiobook", "source": "mangadex"},
    )
    assert bad_ab_prio.status_code == 400
