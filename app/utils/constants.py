"""Constants and validation mappings for UpNext."""

APP_VERSION = "2.0.2"

LOCALHOST_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})

MEDIA_TYPES = ["Anime", "Manga", "Book", "Movie", "Series"]
STATUS_TYPES = [
    "Planning",
    "Reading/Watching",
    "Dropped",
    "On Hold",
    "Anticipating",
    "Completed",
]

MIN_RATING = 0
MAX_RATING = 4

RATING_MAP = {
    0: "Unrated",
    1: "BAD",
    2: "OK",
    3: "GOOD",
    4: "MASTERPIECE",
}

RATING_CLASS_MAP = {
    1: "rating-bad",
    2: "rating-ok",
    3: "rating-good",
    4: "rating-masterpiece",
}

MEDIA_COLOR_MAP = {
    "Anime": "#8b5cf6",
    "Manga": "#ec4899",
    "Book": "#3b82f6",
    "Movie": "#ef4444",
    "Series": "#f59e0b",
}

STATUS_TEXT_MAP = {
    "Planning": "#52525b",
    "Reading/Watching": "#0284c7",
    "Dropped": "#b91c1c",
    "On Hold": "#c2410c",
    "Anticipating": "#9333ea",
    "Completed": "#059669",
}

DEFAULT_SEARCH_PRIORITIES = {
    "Anime": "anilist",
    "Manga": "mangadex",
    "Book": "openlibrary",
    "Movie": "tmdb",
    "Series": "tmdb",
}

MEDIA_TYPE_REGISTRY = {
    "Anime": {
        "color": MEDIA_COLOR_MAP["Anime"],
        "defaultProvider": "anilist",
        "providers": ["anilist", "tmdb"],
        "unitPrefix": "Ep ",
        "childLabel": "Seasons",
        "statusLabels": {"Reading/Watching": "Watching"},
        "rereadLabel": "Rewatched",
    },
    "Manga": {
        "color": MEDIA_COLOR_MAP["Manga"],
        "defaultProvider": "mangadex",
        "providers": ["mangadex", "anilist", "comicvine"],
        "unitPrefix": "Ch ",
        "childLabel": "Volumes",
        "statusLabels": {"Reading/Watching": "Reading"},
        "rereadLabel": "Reread",
    },
    "Book": {
        "color": MEDIA_COLOR_MAP["Book"],
        "defaultProvider": "openlibrary",
        "providers": ["openlibrary", "googlebooks", "comicvine"],
        "unitPrefix": "Pg ",
        "childLabel": "Volumes",
        "statusLabels": {"Reading/Watching": "Reading"},
        "rereadLabel": "Reread",
    },
    "Movie": {
        "color": MEDIA_COLOR_MAP["Movie"],
        "defaultProvider": "tmdb",
        "providers": ["tmdb"],
        "unitPrefix": "",
        "childLabel": "Parts",
        "statusLabels": {"Reading/Watching": "Watching"},
        "rereadLabel": "Rewatched",
    },
    "Series": {
        "color": MEDIA_COLOR_MAP["Series"],
        "defaultProvider": "tmdb",
        "providers": ["tmdb", "tvmaze"],
        "unitPrefix": "Ep ",
        "childLabel": "Seasons",
        "statusLabels": {"Reading/Watching": "Watching"},
        "rereadLabel": "Rewatched",
    },
}
