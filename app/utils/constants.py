"""Constants and validation mappings for UpNext."""

MEDIA_TYPES = ["Anime", "Manga", "Book", "Movie", "Series"]
STATUS_TYPES = [
    "Planning",
    "Reading/Watching",
    "Dropped",
    "On Hold",
    "Anticipating",
    "Completed",
]

RATING_MAP = {
    0: "Unrated",
    1: "BAD",
    2: "OK",
    3: "GOOD",
    4: "MASTERPIECE",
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
