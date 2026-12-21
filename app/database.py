"""SQLAlchemy database instance and SQLite connection pragmas."""

import os

from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """Base declarative class for all UpNext ORM models."""


db = SQLAlchemy(model_class=Base)


@event.listens_for(Engine, "connect")
def _configure_sqlite_connection(dbapi_connection, _connection_record) -> None:
    """Enable foreign keys, WAL mode (for RW DBs), busy timeout, and 16 MB cache."""
    module_name = type(dbapi_connection).__module__
    if "sqlite" not in module_name:
        return
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.execute("PRAGMA temp_store=MEMORY")
        cursor.execute("PRAGMA cache_size=-16000")
        if (
            os.environ.get("UPNEXT_SQLITE_WAL") == "1"
            and os.environ.get("UPNEXT_PUBLIC_DEMO") != "1"
        ):
            try:
                cursor.execute("PRAGMA journal_mode=WAL")
                cursor.execute("PRAGMA synchronous=NORMAL")
            except Exception:
                # Read-only or :memory: connections safely fall back to default journal mode
                pass
    finally:
        cursor.close()
