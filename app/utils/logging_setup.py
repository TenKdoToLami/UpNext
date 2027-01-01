"""Rotating logging configuration for UpNext."""

import logging
import os
import re
import sys
from logging.handlers import RotatingFileHandler

from app.config import get_data_dir

_SECRET_QUERY_RE = re.compile(r"([?&](?:api_key|key)=)[^&\s]+", re.I)


def redact_secrets(message: object) -> str:
    """Redact query-string API secrets such as ``?api_key=...``."""
    return _SECRET_QUERY_RE.sub(r"\1[REDACTED]", str(message))


class RedactingFormatter(logging.Formatter):
    """Redact API secrets from every record, including urllib3 URLs and tracebacks."""

    def format(self, record: logging.LogRecord) -> str:
        """Return the formatted record with API secrets removed."""
        return redact_secrets(super().format(record))


def setup_logging(app_name: str = "app") -> logging.Logger:
    """
    Configure rotating file and optional console logging for the application.

    Returns the named logger for ``app_name``.
    """
    log_level = logging.INFO if getattr(sys, "frozen", False) else logging.DEBUG

    handlers: list[logging.Handler] = []
    if os.environ.get("UPNEXT_PUBLIC_DEMO") != "1":
        data_dir = get_data_dir()
        os.makedirs(data_dir, exist_ok=True)
        log_path = os.path.join(data_dir, "app.log")
        handlers.append(
            RotatingFileHandler(
                log_path,
                maxBytes=5 * 1024 * 1024,
                backupCount=3,
                encoding="utf-8",
            )
        )
    if sys.stdout is not None:
        handlers.append(logging.StreamHandler(sys.stdout))
    elif not handlers:
        handlers.append(logging.NullHandler())

    formatter = RedactingFormatter(
        "%(asctime)s - %(name)s - %(levelname)s - %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    for handler in handlers:
        handler.setFormatter(formatter)
    logging.basicConfig(level=log_level, handlers=handlers, force=True)
    return logging.getLogger(app_name)
