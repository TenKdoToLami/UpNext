"""Lightweight ``PRAGMA user_version`` SQLite schema migration runner for UpNext.

Guarantees:
- Older local databases (``user_version < LATEST_SCHEMA_VERSION``) are backed up
  automatically via SQLite's online backup API before migrating forward inside an
  explicit transaction.
- Newer databases (``user_version > LATEST_SCHEMA_VERSION``) fail fast with
  :class:`SchemaVersionError` so older app builds never silently corrupt data.
- Fresh databases are stamped at ``LATEST_SCHEMA_VERSION`` with all indexes and
  ``AFTER UPDATE`` triggers installed.
- Read-only public demo connections (``UPNEXT_PUBLIC_DEMO=1``) are skipped.
"""

import logging
import os
import sqlite3
from datetime import datetime, timezone
from typing import Callable, List, Optional, Set, Tuple

from sqlalchemy.engine import Engine

from app.utils.backup_manager import get_backup_dir, sqlite_backup_file

logger = logging.getLogger(__name__)

LATEST_SCHEMA_VERSION = 3


class SchemaVersionError(RuntimeError):
    """Raised when a SQLite database uses a newer schema version than this app supports."""


def _table_exists(cursor: sqlite3.Cursor, table_name: str) -> bool:
    row = cursor.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
        (table_name,),
    ).fetchone()
    return row is not None


def _get_table_columns(cursor: sqlite3.Cursor, table_name: str) -> Set[str]:
    rows = cursor.execute(f'PRAGMA table_info("{table_name}")').fetchall()
    return {str(row[1]) for row in rows}


def _create_indexes(cursor: sqlite3.Cursor) -> None:
    """Create all schema performance and lookup indexes idempotently."""
    statements = (
        "CREATE INDEX IF NOT EXISTS ix_media_items_title ON media_items (title)",
        "CREATE INDEX IF NOT EXISTS ix_media_items_type ON media_items (type)",
        "CREATE INDEX IF NOT EXISTS ix_media_items_updated_at ON media_items (updated_at)",
        "CREATE INDEX IF NOT EXISTS ix_media_items_release_date ON media_items (release_date)",
        "CREATE INDEX IF NOT EXISTS idx_media_items_type_lower_title "
        "ON media_items (type, LOWER(title))",
        "CREATE INDEX IF NOT EXISTS ix_media_user_data_status ON media_user_data (status)",
        "CREATE INDEX IF NOT EXISTS ix_media_user_data_is_hidden ON media_user_data (is_hidden)",
        "CREATE INDEX IF NOT EXISTS ix_media_user_data_completed_at ON media_user_data (completed_at)",
        "CREATE INDEX IF NOT EXISTS ix_media_releases_item_id ON media_releases (item_id)",
        "CREATE INDEX IF NOT EXISTS ix_media_releases_date ON media_releases (date)",
        "CREATE INDEX IF NOT EXISTS ix_media_releases_is_tracked ON media_releases (is_tracked)",
        "CREATE INDEX IF NOT EXISTS idx_media_releases_tracked_date_time "
        "ON media_releases (is_tracked, date, release_time)",
    )
    for sql in statements:
        cursor.execute(sql)
    if _table_exists(
        cursor, "media_user_data"
    ) and "last_activity_at" in _get_table_columns(cursor, "media_user_data"):
        cursor.execute(
            "CREATE INDEX IF NOT EXISTS ix_media_user_data_last_activity_at "
            "ON media_user_data (last_activity_at)"
        )


def _create_triggers(cursor: sqlite3.Cursor) -> None:
    """Install ``AFTER UPDATE`` triggers so child edits keep ``media_items.updated_at`` fresh."""
    triggers = (
        """
        CREATE TRIGGER IF NOT EXISTS trg_media_covers_updated_at
        AFTER UPDATE ON media_covers
        FOR EACH ROW
        BEGIN
            UPDATE media_items
            SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
            WHERE id = NEW.item_id;
        END
        """,
        """
        CREATE TRIGGER IF NOT EXISTS trg_media_user_data_updated_at
        AFTER UPDATE ON media_user_data
        FOR EACH ROW
        BEGIN
            UPDATE media_items
            SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
            WHERE id = NEW.item_id;
        END
        """,
        """
        CREATE TRIGGER IF NOT EXISTS trg_media_metadata_updated_at
        AFTER UPDATE ON media_metadata
        FOR EACH ROW
        BEGIN
            UPDATE media_items
            SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
            WHERE id = NEW.item_id;
        END
        """,
    )
    for sql in triggers:
        cursor.execute(sql)


def apply_schema_extras(cursor: sqlite3.Cursor) -> None:
    """Create indexes and triggers idempotently for the active schema."""
    if _table_exists(cursor, "media_items"):
        _create_indexes(cursor)
        _create_triggers(cursor)


def _rebuild_media_covers(cursor: sqlite3.Cursor) -> None:
    if not _table_exists(cursor, "media_covers"):
        return
    existing_cols = _get_table_columns(cursor, "media_covers")
    has_thumb = "cover_thumb" in existing_cols
    has_thumb_mime = "cover_thumb_mime" in existing_cols
    has_w = "cover_width" in existing_cols
    has_h = "cover_height" in existing_cols
    cursor.execute("DROP TABLE IF EXISTS _new_media_covers")
    cursor.execute(
        """
        CREATE TABLE _new_media_covers (
            item_id VARCHAR(36) NOT NULL,
            cover_image BLOB,
            cover_mime VARCHAR(50) NOT NULL DEFAULT '',
            cover_url VARCHAR(255) NOT NULL DEFAULT '',
            cover_thumb BLOB,
            cover_thumb_mime VARCHAR(50) NOT NULL DEFAULT '',
            cover_width INTEGER,
            cover_height INTEGER,
            PRIMARY KEY (item_id),
            FOREIGN KEY(item_id) REFERENCES media_items (id) ON DELETE CASCADE
        )
        """
    )
    if has_thumb and has_thumb_mime and has_w and has_h:
        cursor.execute(
            """
            INSERT INTO _new_media_covers (
                item_id, cover_image, cover_mime, cover_url,
                cover_thumb, cover_thumb_mime, cover_width, cover_height
            )
            SELECT
                item_id, cover_image, COALESCE(cover_mime, ''), COALESCE(cover_url, ''),
                cover_thumb, COALESCE(cover_thumb_mime, ''), cover_width, cover_height
            FROM media_covers
            """
        )
    else:
        cursor.execute(
            """
            INSERT INTO _new_media_covers (
                item_id, cover_image, cover_mime, cover_url,
                cover_thumb, cover_thumb_mime, cover_width, cover_height
            )
            SELECT
                item_id, cover_image, COALESCE(cover_mime, ''), COALESCE(cover_url, ''),
                NULL, '', NULL, NULL
            FROM media_covers
            """
        )
    cursor.execute("DROP TABLE media_covers")
    cursor.execute("ALTER TABLE _new_media_covers RENAME TO media_covers")


def _rebuild_media_user_data(cursor: sqlite3.Cursor) -> None:
    if not _table_exists(cursor, "media_user_data"):
        return
    existing_cols = _get_table_columns(cursor, "media_user_data")
    has_started = "started_at" in existing_cols
    has_last_act = "last_activity_at" in existing_cols
    cursor.execute(
        """
        UPDATE media_user_data
        SET rating = CASE
            WHEN rating IS NULL OR rating < 0 THEN 0
            WHEN rating > 4 THEN 4
            ELSE rating
        END
        """
    )
    cursor.execute("DROP TABLE IF EXISTS _new_media_user_data")
    cursor.execute(
        """
        CREATE TABLE _new_media_user_data (
            item_id VARCHAR(36) NOT NULL,
            status VARCHAR(50) NOT NULL DEFAULT 'Planning',
            rating INTEGER NOT NULL DEFAULT 0,
            progress VARCHAR(100) NOT NULL DEFAULT '',
            started_at DATE,
            completed_at DATE,
            last_activity_at DATETIME,
            reread_count INTEGER NOT NULL DEFAULT 0,
            review TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            is_hidden BOOLEAN NOT NULL DEFAULT 0,
            PRIMARY KEY (item_id),
            CONSTRAINT ck_media_user_data_rating_range CHECK (rating >= 0 AND rating <= 4),
            FOREIGN KEY(item_id) REFERENCES media_items (id) ON DELETE CASCADE
        )
        """
    )
    if has_started and has_last_act:
        cursor.execute(
            """
            INSERT INTO _new_media_user_data (
                item_id, status, rating, progress, started_at, completed_at,
                last_activity_at, reread_count, review, notes, is_hidden
            )
            SELECT
                item_id,
                COALESCE(status, 'Planning'),
                rating,
                COALESCE(progress, ''),
                started_at,
                completed_at,
                last_activity_at,
                COALESCE(reread_count, 0),
                COALESCE(review, ''),
                COALESCE(notes, ''),
                COALESCE(is_hidden, 0)
            FROM media_user_data
            """
        )
    else:
        cursor.execute(
            """
            INSERT INTO _new_media_user_data (
                item_id, status, rating, progress, started_at, completed_at,
                last_activity_at, reread_count, review, notes, is_hidden
            )
            SELECT
                item_id,
                COALESCE(status, 'Planning'),
                rating,
                COALESCE(progress, ''),
                NULL,
                completed_at,
                NULL,
                COALESCE(reread_count, 0),
                COALESCE(review, ''),
                COALESCE(notes, ''),
                COALESCE(is_hidden, 0)
            FROM media_user_data
            """
        )
    cursor.execute("DROP TABLE media_user_data")
    cursor.execute("ALTER TABLE _new_media_user_data RENAME TO media_user_data")


def _rebuild_media_metadata(cursor: sqlite3.Cursor) -> None:
    if not _table_exists(cursor, "media_metadata"):
        return
    cols = _get_table_columns(cursor, "media_metadata")
    has_extra = "extra_metadata" in cols
    cursor.execute("DROP TABLE IF EXISTS _new_media_metadata")
    if has_extra:
        cursor.execute(
            """
            CREATE TABLE _new_media_metadata (
                item_id VARCHAR(36) NOT NULL,
                episode_count INTEGER,
                volume_count INTEGER,
                chapter_count INTEGER,
                word_count INTEGER,
                page_count INTEGER,
                avg_duration_minutes INTEGER,
                extra_metadata JSON NOT NULL DEFAULT '{}',
                PRIMARY KEY (item_id),
                FOREIGN KEY(item_id) REFERENCES media_items (id) ON DELETE CASCADE
            )
            """
        )
        cursor.execute(
            """
            INSERT INTO _new_media_metadata (
                item_id, episode_count, volume_count, chapter_count,
                word_count, page_count, avg_duration_minutes, extra_metadata
            )
            SELECT
                item_id, episode_count, volume_count, chapter_count,
                word_count, page_count, avg_duration_minutes,
                COALESCE(extra_metadata, '{}')
            FROM media_metadata
            """
        )
    else:
        cursor.execute(
            """
            CREATE TABLE _new_media_metadata (
                item_id VARCHAR(36) NOT NULL,
                episode_count INTEGER,
                volume_count INTEGER,
                chapter_count INTEGER,
                word_count INTEGER,
                page_count INTEGER,
                avg_duration_minutes INTEGER,
                PRIMARY KEY (item_id),
                FOREIGN KEY(item_id) REFERENCES media_items (id) ON DELETE CASCADE
            )
            """
        )
        cursor.execute(
            """
            INSERT INTO _new_media_metadata (
                item_id, episode_count, volume_count, chapter_count,
                word_count, page_count, avg_duration_minutes
            )
            SELECT
                item_id, episode_count, volume_count, chapter_count,
                word_count, page_count, avg_duration_minutes
            FROM media_metadata
            """
        )
    cursor.execute("DROP TABLE media_metadata")
    cursor.execute("ALTER TABLE _new_media_metadata RENAME TO media_metadata")


def _rebuild_media_releases(cursor: sqlite3.Cursor, include_notification: bool) -> None:
    if not _table_exists(cursor, "media_releases"):
        return
    cols = _get_table_columns(cursor, "media_releases")
    cursor.execute("DROP TABLE IF EXISTS _new_media_releases")
    if include_notification:
        cursor.execute(
            """
            CREATE TABLE _new_media_releases (
                id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                item_id VARCHAR(36),
                date DATE NOT NULL,
                release_time TIME,
                content VARCHAR(255) NOT NULL,
                is_tracked BOOLEAN NOT NULL DEFAULT 1,
                notification_sent BOOLEAN NOT NULL DEFAULT 0,
                FOREIGN KEY(item_id) REFERENCES media_items (id) ON DELETE CASCADE
            )
            """
        )
        if "notification_sent" in cols:
            cursor.execute(
                """
                INSERT INTO _new_media_releases (
                    id, item_id, date, release_time, content, is_tracked, notification_sent
                )
                SELECT
                    id, item_id, date, release_time, content,
                    COALESCE(is_tracked, 1), COALESCE(notification_sent, 0)
                FROM media_releases
                """
            )
        else:
            cursor.execute(
                """
                INSERT INTO _new_media_releases (
                    id, item_id, date, release_time, content, is_tracked, notification_sent
                )
                SELECT
                    id, item_id, date, release_time, content,
                    COALESCE(is_tracked, 1), 0
                FROM media_releases
                """
            )
    else:
        cursor.execute(
            """
            CREATE TABLE _new_media_releases (
                id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                item_id VARCHAR(36),
                date DATE NOT NULL,
                release_time TIME,
                content VARCHAR(255) NOT NULL,
                is_tracked BOOLEAN NOT NULL DEFAULT 1,
                FOREIGN KEY(item_id) REFERENCES media_items (id) ON DELETE CASCADE
            )
            """
        )
        cursor.execute(
            """
            INSERT INTO _new_media_releases (
                id, item_id, date, release_time, content, is_tracked
            )
            SELECT
                id, item_id, date, release_time, content,
                COALESCE(is_tracked, 1)
            FROM media_releases
            """
        )
    cursor.execute("DROP TABLE media_releases")
    cursor.execute("ALTER TABLE _new_media_releases RENAME TO media_releases")


def _migrate_to_v1(cursor: sqlite3.Cursor) -> None:
    """v0 -> v1: ON DELETE CASCADE FKs, NOT NULL is_tracked, rating CHECK, indexes, triggers."""
    _rebuild_media_covers(cursor)
    _rebuild_media_user_data(cursor)
    _rebuild_media_metadata(cursor)
    _rebuild_media_releases(cursor, include_notification=True)
    apply_schema_extras(cursor)


def _migrate_to_v2(cursor: sqlite3.Cursor) -> None:
    """v1 -> v2: add media_metadata.extra_metadata JSON and drop unused notification_sent."""
    if _table_exists(cursor, "media_metadata"):
        cols = _get_table_columns(cursor, "media_metadata")
        if "extra_metadata" not in cols:
            cursor.execute(
                "ALTER TABLE media_metadata "
                "ADD COLUMN extra_metadata JSON NOT NULL DEFAULT '{}'"
            )
        cursor.execute(
            "UPDATE media_metadata SET extra_metadata = '{}' "
            "WHERE extra_metadata IS NULL"
        )

    if _table_exists(cursor, "media_releases"):
        cols = _get_table_columns(cursor, "media_releases")
        if "notification_sent" in cols:
            _rebuild_media_releases(cursor, include_notification=False)

    apply_schema_extras(cursor)


def _migrate_to_v3(cursor: sqlite3.Cursor) -> None:
    """v2 -> v3: add release_date_precision, lifecycle timestamps, and cover thumbnails."""
    if _table_exists(cursor, "media_items"):
        cols = _get_table_columns(cursor, "media_items")
        if "release_date_precision" not in cols:
            cursor.execute(
                "ALTER TABLE media_items "
                "ADD COLUMN release_date_precision VARCHAR(10) NOT NULL DEFAULT ''"
            )
        cursor.execute(
            "UPDATE media_items SET release_date_precision = 'day' "
            "WHERE release_date IS NOT NULL "
            "AND (release_date_precision IS NULL OR release_date_precision = '')"
        )

    if _table_exists(cursor, "media_user_data"):
        cols = _get_table_columns(cursor, "media_user_data")
        if "started_at" not in cols:
            cursor.execute("ALTER TABLE media_user_data ADD COLUMN started_at DATE")
        if "last_activity_at" not in cols:
            cursor.execute(
                "ALTER TABLE media_user_data ADD COLUMN last_activity_at DATETIME"
            )

    if _table_exists(cursor, "media_covers"):
        cols = _get_table_columns(cursor, "media_covers")
        if "cover_thumb" not in cols:
            cursor.execute("ALTER TABLE media_covers ADD COLUMN cover_thumb BLOB")
        if "cover_thumb_mime" not in cols:
            cursor.execute(
                "ALTER TABLE media_covers "
                "ADD COLUMN cover_thumb_mime VARCHAR(50) NOT NULL DEFAULT ''"
            )
        if "cover_width" not in cols:
            cursor.execute("ALTER TABLE media_covers ADD COLUMN cover_width INTEGER")
        if "cover_height" not in cols:
            cursor.execute("ALTER TABLE media_covers ADD COLUMN cover_height INTEGER")

    apply_schema_extras(cursor)


_MIGRATIONS: List[Tuple[int, Callable[[sqlite3.Cursor], None]]] = [
    (1, _migrate_to_v1),
    (2, _migrate_to_v2),
    (3, _migrate_to_v3),
]


def get_sqlite_user_version(db_path: str) -> int:
    """Read ``PRAGMA user_version`` from an existing SQLite file."""
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=5.0)
    try:
        row = conn.execute("PRAGMA user_version").fetchone()
        return int(row[0]) if row else 0
    finally:
        conn.close()


def check_schema_version_compatible(db_path: str) -> int:
    """
    Validate that ``db_path`` does not require a newer version of UpNext.

    Returns the file's ``PRAGMA user_version``.
    Raises :class:`SchemaVersionError` when ``user_version > LATEST_SCHEMA_VERSION``.
    """
    version = get_sqlite_user_version(db_path)
    if version > LATEST_SCHEMA_VERSION:
        raise SchemaVersionError(
            f"Database schema v{version} is newer than this app supports "
            f"(v{LATEST_SCHEMA_VERSION}). Please update UpNext."
        )
    return version


def _create_pre_migration_backup(
    db_path: str, current_version: int, data_dir: Optional[str] = None
) -> Optional[str]:
    """Create a safety snapshot before upgrading an existing on-disk SQLite file."""
    if not db_path or db_path == ":memory:" or not os.path.isfile(db_path):
        return None
    db_name = os.path.basename(db_path)
    stem = os.path.splitext(db_name)[0]
    timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%d_%H%M%S")
    backup_dir = get_backup_dir(db_name, create=True, data_dir=data_dir)
    backup_path = os.path.join(
        backup_dir, f"{stem}_pre_v{LATEST_SCHEMA_VERSION}_{timestamp}.db"
    )
    sqlite_backup_file(db_path, backup_path)
    logger.info(
        "Created pre-migration backup (v%d -> v%d): %s",
        current_version,
        LATEST_SCHEMA_VERSION,
        backup_path,
    )
    return backup_path


def _run_migrations_on_connection(
    conn: sqlite3.Connection, current_version: int
) -> int:
    """Apply pending migrations atomically inside a single SQLite transaction."""
    pending = [(ver, fn) for ver, fn in _MIGRATIONS if ver > current_version]
    if not pending:
        return current_version

    cursor = conn.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=OFF")
        cursor.execute("BEGIN")
        for target_ver, migrate_fn in pending:
            logger.info("Applying database migration to v%d", target_ver)
            migrate_fn(cursor)
            cursor.execute(f"PRAGMA user_version = {int(target_ver)}")

        violations = cursor.execute("PRAGMA foreign_key_check").fetchall()
        if violations:
            raise RuntimeError(
                f"Foreign key check failed after migration: {violations[:5]}"
            )
        cursor.execute("COMMIT")
        return pending[-1][0]
    except Exception:
        try:
            cursor.execute("ROLLBACK")
        except sqlite3.Error:
            pass
        raise
    finally:
        try:
            cursor.execute("PRAGMA foreign_keys=ON")
        except sqlite3.Error:
            pass
        cursor.close()


def ensure_schema_current(
    engine: Engine,
    db_path: Optional[str] = None,
    data_dir: Optional[str] = None,
) -> int:
    """
    Ensure the SQLite database backing ``engine`` matches ``LATEST_SCHEMA_VERSION``.

    - Skips read-only public demo mode (``UPNEXT_PUBLIC_DEMO=1``).
    - Raises :class:`SchemaVersionError` if ``user_version > LATEST_SCHEMA_VERSION``.
    - Initializes fresh/empty databases via ``Base.metadata.create_all()``, installs
      indexes/triggers, and stamps ``LATEST_SCHEMA_VERSION``.
    - Backs up existing on-disk databases before running forward migrations.
    """
    if os.environ.get("UPNEXT_PUBLIC_DEMO") == "1":
        return LATEST_SCHEMA_VERSION

    from app import models  # noqa: F401
    from app.database import Base

    resolved_path = db_path or ""
    if resolved_path and resolved_path != ":memory:":
        if os.path.isfile(resolved_path) and os.path.getsize(resolved_path) > 0:
            current_version = check_schema_version_compatible(resolved_path)
            inspect_conn = sqlite3.connect(
                resolved_path, timeout=10.0, isolation_level=None
            )
            try:
                cursor = inspect_conn.cursor()
                try:
                    has_tables = _table_exists(cursor, "media_items")
                    if not has_tables:
                        Base.metadata.create_all(engine)
                        apply_schema_extras(cursor)
                        cursor.execute(
                            f"PRAGMA user_version = {int(LATEST_SCHEMA_VERSION)}"
                        )
                        return LATEST_SCHEMA_VERSION
                finally:
                    cursor.close()
            finally:
                inspect_conn.close()

            if current_version == LATEST_SCHEMA_VERSION:
                return current_version

            # All read/inspect handles are closed before backup & migration.
            _create_pre_migration_backup(
                resolved_path, current_version, data_dir=data_dir
            )
            conn = sqlite3.connect(resolved_path, timeout=10.0, isolation_level=None)
            try:
                final_version = _run_migrations_on_connection(conn, current_version)
            finally:
                conn.close()
            # Dispose pooled SQLAlchemy connections so they see the rebuilt tables.
            engine.dispose()
            return final_version

        # File does not exist yet or is 0 bytes: initialize fresh schema.
        Base.metadata.create_all(engine)
        conn = sqlite3.connect(resolved_path, timeout=10.0, isolation_level=None)
        try:
            cursor = conn.cursor()
            try:
                apply_schema_extras(cursor)
                cursor.execute(f"PRAGMA user_version = {int(LATEST_SCHEMA_VERSION)}")
            finally:
                cursor.close()
        finally:
            conn.close()
        return LATEST_SCHEMA_VERSION

    # In-memory SQLite (used by unit tests).
    Base.metadata.create_all(engine)
    raw_conn = engine.raw_connection()
    try:
        cursor = raw_conn.cursor()
        try:
            row = cursor.execute("PRAGMA user_version").fetchone()
            current_version = int(row[0]) if row else 0
            if current_version > LATEST_SCHEMA_VERSION:
                raise SchemaVersionError(
                    f"Database schema v{current_version} is newer than this app supports "
                    f"(v{LATEST_SCHEMA_VERSION}). Please update UpNext."
                )
            apply_schema_extras(cursor)
            cursor.execute(f"PRAGMA user_version = {int(LATEST_SCHEMA_VERSION)}")
            raw_conn.commit()
        finally:
            cursor.close()
    finally:
        raw_conn.close()
    return LATEST_SCHEMA_VERSION
