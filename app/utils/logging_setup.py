"""Rotating logging configuration for UpNext."""

import logging
import os
import sys
from logging.handlers import RotatingFileHandler

from app.config import get_data_dir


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

    logging.basicConfig(
        level=log_level,
        format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
        handlers=handlers,
        force=True,
    )
    return logging.getLogger(app_name)
