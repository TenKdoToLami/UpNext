"""Pytest configuration and isolated fixtures using temporary data directories."""

from pathlib import Path

import pytest

from app import create_app
from app.database import db
from app.routes import external as external_routes


@pytest.fixture
def app(tmp_path: Path):
    """Create a Flask application isolated inside ``tmp_path``."""
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    external_routes._external_api_service = None

    flask_app = create_app(
        test_config={
            "TESTING": True,
            "DATA_DIR": str(data_dir),
        }
    )

    yield flask_app

    with flask_app.app_context():
        db.session.remove()
        db.engine.dispose()
    external_routes._external_api_service = None


@pytest.fixture
def client(app):
    """Return a Flask test client bound to the isolated test app."""
    return app.test_client()


@pytest.fixture
def sample_item_payload():
    """Return a representative media item payload for API and DataManager tests."""
    return {
        "title": "Steins;Gate",
        "type": "Anime",
        "status": "Reading/Watching",
        "rating": 4,
        "authors": ["White Fox"],
        "universe": "Science Adventure",
        "series": "Steins;Gate",
        "seriesNumber": "1",
        "progress": "12",
        "description": "Time travel thriller.",
        "notes": "Watch ep 23b too.",
        "review": "Masterpiece.",
        "coverUrl": "",
        "isHidden": False,
        "releaseDate": "2011-04-06",
        "tags": ["Sci-Fi", "Thriller"],
        "abbreviations": ["S;G"],
        "alternateTitles": ["Steins Gate"],
        "episodeCount": 24,
        "avgDurationMinutes": 24,
        "externalLinks": [{"label": "AniList", "url": "https://anilist.co/anime/9253"}],
        "children": [
            {
                "id": "child-1",
                "title": "Steins;Gate Season 1",
                "episodeCount": 24,
                "duration": 24,
            }
        ],
    }
