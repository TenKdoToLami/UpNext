"""Constants and validation mappings for UpNext."""

APP_VERSION = "2.0.2"

LOCALHOST_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})

CORE_MEDIA_TYPES = ["Anime", "Manga", "Book", "Movie", "Series"]
OPTIONAL_MEDIA_TYPES = ["Game", "Visual Novel", "Board Game", "Podcast"]
MEDIA_TYPES = [*CORE_MEDIA_TYPES, *OPTIONAL_MEDIA_TYPES]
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
    "Game": "#10b981",
    "Visual Novel": "#06b6d4",
    "Board Game": "#f97316",
    "Podcast": "#6366f1",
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
        "optional": False,
    },
    "Manga": {
        "color": MEDIA_COLOR_MAP["Manga"],
        "defaultProvider": "mangadex",
        "providers": ["mangadex", "anilist", "comicvine"],
        "unitPrefix": "Ch ",
        "childLabel": "Volumes",
        "statusLabels": {"Reading/Watching": "Reading"},
        "rereadLabel": "Reread",
        "optional": False,
    },
    "Book": {
        "color": MEDIA_COLOR_MAP["Book"],
        "defaultProvider": "openlibrary",
        "providers": ["openlibrary", "googlebooks", "comicvine"],
        "unitPrefix": "Pg ",
        "childLabel": "Volumes",
        "statusLabels": {"Reading/Watching": "Reading"},
        "rereadLabel": "Reread",
        "optional": False,
    },
    "Movie": {
        "color": MEDIA_COLOR_MAP["Movie"],
        "defaultProvider": "tmdb",
        "providers": ["tmdb"],
        "unitPrefix": "",
        "childLabel": "Parts",
        "statusLabels": {"Reading/Watching": "Watching"},
        "rereadLabel": "Rewatched",
        "optional": False,
    },
    "Series": {
        "color": MEDIA_COLOR_MAP["Series"],
        "defaultProvider": "tmdb",
        "providers": ["tmdb", "tvmaze"],
        "unitPrefix": "Ep ",
        "childLabel": "Seasons",
        "statusLabels": {"Reading/Watching": "Watching"},
        "rereadLabel": "Rewatched",
        "optional": False,
    },
    "Game": {
        "color": MEDIA_COLOR_MAP["Game"],
        "defaultProvider": None,
        "providers": [],
        "unitPrefix": "",
        "childLabel": "DLCs & Expansions",
        "statusLabels": {"Reading/Watching": "Playing"},
        "rereadLabel": "Replayed",
        "optional": True,
    },
    "Visual Novel": {
        "color": MEDIA_COLOR_MAP["Visual Novel"],
        "defaultProvider": None,
        "providers": [],
        "unitPrefix": "",
        "childLabel": "Routes",
        "statusLabels": {"Reading/Watching": "Reading"},
        "rereadLabel": "Reread",
        "optional": True,
    },
    "Board Game": {
        "color": MEDIA_COLOR_MAP["Board Game"],
        "defaultProvider": None,
        "providers": [],
        "unitPrefix": "",
        "childLabel": "Expansions",
        "statusLabels": {"Reading/Watching": "Playing"},
        "rereadLabel": "Played",
        "optional": True,
    },
    "Podcast": {
        "color": MEDIA_COLOR_MAP["Podcast"],
        "defaultProvider": None,
        "providers": [],
        "unitPrefix": "Ep ",
        "childLabel": "Seasons",
        "statusLabels": {"Reading/Watching": "Listening"},
        "rereadLabel": "Relistened",
        "optional": True,
    },
}
