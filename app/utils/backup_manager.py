"""
Backup Manager for UpNext SQLite databases.

Uses SQLite's online backup API with atomic staging so partial/corrupt files
never appear, protects pre-migration safety backups from pruning, supports
restoring onto corrupted targets, and enforces strict per-database containment.
"""

import logging
import os
import re
import shutil
import sqlite3
import tempfile
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.config import get_data_dir
from app.utils.security import ensure_within_directory, sanitize_db_filename

logger = logging.getLogger("backup_manager")

DEFAULT_BACKUP_SETTINGS = {
    "enabled": True,
    "frequencyDays": 7,
    "maxBackups": 3,
}

_BACKUP_DATE_TIME_RE = re.compile(r"_(\d{4}-\d{2}-\d{2})(?:_(\d{6}))?\.db$", re.I)
_PRE_MIGRATION_RE = re.compile(r"_pre_v\d+_", re.I)


def get_backups_root(data_dir: Optional[str] = None) -> str:
    """Return the root backup directory inside the active data directory."""
    return os.path.join(data_dir or get_data_dir(), "backups")


def sqlite_backup_file(src_path: str, dst_path: str) -> None:
    """Copy a SQLite database safely using the online backup API via atomic temp staging."""
    if not os.path.isfile(src_path):
        raise FileNotFoundError(f"Source database not found: {src_path}")

    dst_dir = os.path.dirname(os.path.abspath(dst_path))
    os.makedirs(dst_dir, exist_ok=True)
    tmp_fd, tmp_path = tempfile.mkstemp(prefix=".bak_", suffix=".db", dir=dst_dir)
    os.close(tmp_fd)

    src_conn = None
    dst_conn = None
    try:
        src_conn = sqlite3.connect(f"file:{src_path}?mode=ro", uri=True, timeout=10.0)
        dst_conn = sqlite3.connect(tmp_path, timeout=10.0)
        src_conn.backup(dst_conn)
        dst_conn.commit()
    except Exception:
        if dst_conn is not None:
            try:
                dst_conn.close()
            except Exception:
                pass
            dst_conn = None
        if src_conn is not None:
            try:
                src_conn.close()
            except Exception:
                pass
            src_conn = None
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        raise
    finally:
        if dst_conn is not None:
            dst_conn.close()
        if src_conn is not None:
            src_conn.close()

    os.replace(tmp_path, dst_path)


def remove_sqlite_sidecars(db_path: str) -> None:
    """Remove stale ``-wal``, ``-shm``, and ``-journal`` sidecar files."""
    for suffix in ("-wal", "-shm", "-journal"):
        sidecar = db_path + suffix
        if os.path.exists(sidecar):
            try:
                os.remove(sidecar)
            except OSError:
                pass


def verify_sqlite_file(db_path: str, required_table: Optional[str] = None) -> None:
    """Verify a SQLite file passes ``PRAGMA quick_check(1)`` and optional schema check."""
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=5.0)
    try:
        row = conn.execute("PRAGMA quick_check(1)").fetchone()
        if not row or str(row[0]).lower() != "ok":
            raise ValueError("SQLite integrity check failed")
        if required_table:
            exists = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
                (required_table,),
            ).fetchone()
            if not exists:
                raise ValueError(
                    f"Database does not contain required table: {required_table}"
                )
    finally:
        conn.close()


def _parse_backup_timestamp(filename: str, fallback_mtime: float) -> datetime:
    """Parse ``YYYY-MM-DD`` or ``YYYY-MM-DD_HHMMSS`` from a backup filename (UTC naive)."""
    match = _BACKUP_DATE_TIME_RE.search(filename)
    if match:
        date_part, time_part = match.group(1), match.group(2)
        try:
            if time_part:
                return datetime.strptime(f"{date_part}_{time_part}", "%Y-%m-%d_%H%M%S")
            # Preserve exact mtime for date-only filenames so 23:55 backups don't parse as 00:00
            return datetime.fromtimestamp(fallback_mtime, tz=timezone.utc).replace(
                tzinfo=None
            )
        except ValueError:
            pass
    return datetime.fromtimestamp(fallback_mtime, tz=timezone.utc).replace(tzinfo=None)


def _format_file_size(size_bytes: float) -> str:
    """Format byte size into human-readable units."""
    for unit in ("B", "KB", "MB", "GB"):
        if size_bytes < 1024:
            return f"{size_bytes:.1f} {unit}"
        size_bytes /= 1024
    return f"{size_bytes:.1f} TB"


def list_databases_with_backups(data_dir: Optional[str] = None) -> List[str]:
    """List all database names that currently have at least one backup file."""
    backups_root = get_backups_root(data_dir)
    if not os.path.isdir(backups_root):
        return []

    databases = []
    for folder_name in os.listdir(backups_root):
        folder_path = os.path.join(backups_root, folder_name)
        if os.path.isdir(folder_path):
            has_backups = any(
                f.lower().endswith(".db")
                and not f.startswith(".")
                and os.path.isfile(os.path.join(folder_path, f))
                for f in os.listdir(folder_path)
            )
            if has_backups:
                databases.append(f"{folder_name}.db")

    return sorted(databases)


def get_backup_dir(
    db_name: str, create: bool = False, data_dir: Optional[str] = None
) -> str:
    """Resolve the validated backup directory path for ``db_name``."""
    safe_db_name = sanitize_db_filename(db_name)
    base_name = safe_db_name[:-3]
    backups_root = get_backups_root(data_dir)
    backup_path = ensure_within_directory(
        os.path.join(backups_root, base_name), backups_root
    )

    if create:
        os.makedirs(backup_path, exist_ok=True)

    return backup_path


def list_backups(db_name: str, data_dir: Optional[str] = None) -> List[Dict[str, Any]]:
    """List all backups for ``db_name`` sorted newest-first without creating folders."""
    backup_dir = get_backup_dir(db_name, create=False, data_dir=data_dir)
    backups: List[Dict[str, Any]] = []

    if not os.path.isdir(backup_dir):
        return backups

    for filename in os.listdir(backup_dir):
        if not filename.lower().endswith(".db") or filename.startswith("."):
            continue
        filepath = os.path.join(backup_dir, filename)
        if not os.path.isfile(filepath):
            continue
        stat = os.stat(filepath)
        parsed_dt = _parse_backup_timestamp(filename, stat.st_mtime)
        backups.append(
            {
                "filename": filename,
                "path": filepath,
                "date": parsed_dt.isoformat(),
                "date_formatted": parsed_dt.strftime("%b %d, %Y"),
                "mtime": stat.st_mtime,
                "size_bytes": stat.st_size,
                "size_human": _format_file_size(float(stat.st_size)),
                "is_pre_migration": bool(_PRE_MIGRATION_RE.search(filename)),
            }
        )

    backups.sort(key=lambda entry: (entry["mtime"], entry["date"]), reverse=True)
    for entry in backups:
        entry.pop("mtime", None)
    return backups


def get_last_backup_date(
    db_name: str, data_dir: Optional[str] = None
) -> Optional[datetime]:
    """Return the UTC naive datetime of the newest backup for ``db_name``, or ``None``."""
    backups = list_backups(db_name, data_dir=data_dir)
    if not backups:
        return None
    try:
        return datetime.fromisoformat(backups[0]["date"])
    except (ValueError, KeyError):
        return None


def should_backup(
    db_name: str, frequency_days: int = 7, data_dir: Optional[str] = None
) -> bool:
    """Return ``True`` if an automatic backup is due according to ``frequency_days``."""
    frequency_days = max(1, int(frequency_days))
    last_backup = get_last_backup_date(db_name, data_dir=data_dir)
    if last_backup is None:
        return True
    now_utc = datetime.now(timezone.utc).replace(tzinfo=None)
    days_since_backup = (now_utc - last_backup).days
    return days_since_backup >= frequency_days


def _positive_int(value: Any, default: int) -> int:
    """Return ``value`` as an int of at least 1, or ``default`` when it is unreadable."""
    try:
        return max(1, int(value))
    except (TypeError, ValueError):
        return default


def create_backup(
    db_name: str, max_backups: int = 3, data_dir: Optional[str] = None
) -> Dict[str, Any]:
    """Create an online SQLite backup of ``db_name`` and prune older non-migration snapshots."""
    try:
        base_data_dir = data_dir or get_data_dir()
        safe_db_name = sanitize_db_filename(db_name)
        source_path = ensure_within_directory(
            os.path.join(base_data_dir, safe_db_name), base_data_dir
        )

        if not os.path.isfile(source_path):
            return {"status": "error", "message": f"Database not found: {safe_db_name}"}

        backup_dir = get_backup_dir(safe_db_name, create=True, data_dir=base_data_dir)
        base_name = safe_db_name[:-3]
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        date_str = now.strftime("%Y-%m-%d")
        backup_filename = f"{base_name}_{date_str}.db"
        backup_path = os.path.join(backup_dir, backup_filename)

        if os.path.exists(backup_path):
            time_str = now.strftime("%H%M%S")
            backup_filename = f"{base_name}_{date_str}_{time_str}.db"
            backup_path = os.path.join(backup_dir, backup_filename)
            suffix = 1
            while os.path.exists(backup_path):
                backup_filename = f"{base_name}_{date_str}_{time_str}_{suffix}.db"
                backup_path = os.path.join(backup_dir, backup_filename)
                suffix += 1

        sqlite_backup_file(source_path, backup_path)
        logger.info("Created backup: %s", backup_filename)

        stat = os.stat(backup_path)
        retention = _positive_int(max_backups, DEFAULT_BACKUP_SETTINGS["maxBackups"])
        _prune_old_backups(
            safe_db_name,
            retention,
            data_dir=base_data_dir,
            keep_filename=backup_filename,
        )

        return {
            "status": "success",
            "backup": {
                "filename": backup_filename,
                "path": backup_path,
                "date": now.isoformat(),
                "size_human": _format_file_size(float(stat.st_size)),
            },
        }
    except Exception:
        logger.exception("Failed to create backup for %s", db_name)
        return {"status": "error", "message": "Failed to create backup"}


def _prune_old_backups(
    db_name: str,
    max_backups: int,
    data_dir: Optional[str] = None,
    keep_filename: Optional[str] = None,
) -> None:
    """Remove oldest regular backups exceeding ``max_backups`` (preserving pre-migration backups)."""
    retention = _positive_int(max_backups, DEFAULT_BACKUP_SETTINGS["maxBackups"])
    backups = [
        b
        for b in list_backups(db_name, data_dir=data_dir)
        if not b.get("is_pre_migration")
    ]
    if len(backups) <= retention:
        return

    for backup in backups[retention:]:
        if keep_filename and backup["filename"] == keep_filename:
            continue
        try:
            os.remove(backup["path"])
            logger.info("Pruned old backup: %s", backup["filename"])
        except OSError as exc:
            logger.error("Failed to remove backup %s: %s", backup["filename"], exc)


def restore_backup(
    backup_path: str, db_name: str, data_dir: Optional[str] = None
) -> Dict[str, Any]:
    """
    Restore a validated backup file onto ``db_name``.

    Works even when ``db_name`` on disk is corrupted, enforces per-database backup
    containment (rejects cross-DB restores), validates schema compatibility, and cleans sidecars.
    """
    safety_backup: Optional[str] = None
    target_path: Optional[str] = None
    restore_started = False
    try:
        base_data_dir = data_dir or get_data_dir()
        safe_db_name = sanitize_db_filename(db_name)
        db_backup_dir = get_backup_dir(
            safe_db_name, create=False, data_dir=base_data_dir
        )

        # Allow passing either bare filename or path inside db_name's own backup folder
        candidate_path = (
            os.path.join(db_backup_dir, backup_path)
            if not os.path.isabs(backup_path)
            and os.sep not in backup_path
            and "/" not in backup_path
            else backup_path
        )
        safe_backup_path = ensure_within_directory(candidate_path, db_backup_dir)
        if not os.path.isfile(safe_backup_path):
            return {"status": "error", "message": "Backup file not found"}

        verify_sqlite_file(safe_backup_path, required_table="media_items")
        from app.services.migrations import check_schema_version_compatible

        check_schema_version_compatible(safe_backup_path)

        target_path = ensure_within_directory(
            os.path.join(base_data_dir, safe_db_name), base_data_dir
        )

        if os.path.isfile(target_path):
            safety_backup = f"{target_path}.pre_restore"
            try:
                sqlite_backup_file(target_path, safety_backup)
            except Exception:
                # Target DB may be corrupted — fall back to raw file copy for safety backup
                shutil.copy2(target_path, safety_backup)

        restore_started = True
        remove_sqlite_sidecars(target_path)
        sqlite_backup_file(safe_backup_path, target_path)
        remove_sqlite_sidecars(target_path)
        logger.info(
            "Restored backup %s to %s", os.path.basename(safe_backup_path), safe_db_name
        )

        if safety_backup and os.path.exists(safety_backup):
            try:
                os.remove(safety_backup)
            except OSError:
                pass

        return {
            "status": "success",
            "message": f"Restored {os.path.basename(safe_backup_path)} to {safe_db_name}",
        }
    except ValueError as exc:
        logger.warning("Rejected invalid backup restore: %s", exc)
        return {"status": "error", "message": str(exc)}
    except Exception:
        logger.exception("Failed to restore backup for %s", db_name)
        if (
            restore_started
            and safety_backup
            and target_path
            and os.path.isfile(safety_backup)
        ):
            try:
                remove_sqlite_sidecars(target_path)
                shutil.copy2(safety_backup, target_path)
                os.remove(safety_backup)
                logger.info("Rolled back %s from safety backup", target_path)
            except Exception as rollback_exc:
                logger.error(
                    "Rollback failed; safety backup preserved at %s: %s",
                    safety_backup,
                    rollback_exc,
                )
        elif safety_backup and os.path.exists(safety_backup):
            try:
                os.remove(safety_backup)
            except OSError:
                pass
        return {"status": "error", "message": "Failed to restore backup"}


def delete_backup(backup_path: str, data_dir: Optional[str] = None) -> Dict[str, Any]:
    """Delete a backup file after verifying containment inside the backups root."""
    try:
        backups_root = get_backups_root(data_dir)
        safe_backup_path = ensure_within_directory(backup_path, backups_root)

        if not os.path.isfile(safe_backup_path):
            return {"status": "error", "message": "Backup file not found"}

        os.remove(safe_backup_path)
        logger.info("Deleted backup: %s", os.path.basename(safe_backup_path))
        return {
            "status": "success",
            "message": f"Deleted {os.path.basename(safe_backup_path)}",
        }
    except ValueError:
        return {"status": "error", "message": "Invalid backup path"}
    except Exception:
        logger.exception("Failed to delete backup")
        return {"status": "error", "message": "Failed to delete backup"}


def run_auto_backup(
    db_name: str,
    settings: Optional[Dict[str, Any]] = None,
    data_dir: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Run an automatic backup if enabled and due."""
    effective = settings if settings is not None else DEFAULT_BACKUP_SETTINGS
    if not effective.get("enabled", True):
        return None

    frequency = _positive_int(
        effective.get("frequencyDays"), DEFAULT_BACKUP_SETTINGS["frequencyDays"]
    )
    max_backups = _positive_int(
        effective.get("maxBackups"), DEFAULT_BACKUP_SETTINGS["maxBackups"]
    )

    if should_backup(db_name, frequency, data_dir=data_dir):
        return create_backup(db_name, max_backups, data_dir=data_dir)

    return None
