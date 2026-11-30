"""Workspace cleanup utility for UpNext."""

import logging
import os
import shutil

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger("Cleaner")


def clean_project() -> None:
    """Purge temporary files, caches, and build artifacts from the repository."""
    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    dirs_to_remove = [
        "build",
        "dist",
        ".pytest_cache",
        ".ruff_cache",
        os.path.join("data", "browser_profile"),
    ]
    files_to_remove = [
        "UpNext",
        "UpNext.exe",
        "UpNext-server",
        "UpNext-server.exe",
        "UpNext.desktop",
        "install.sh",
        "uninstall.sh",
        "icon.png",
    ]

    logger.info("Starting comprehensive project cleanup...")

    for reldir in dirs_to_remove:
        path = os.path.join(root_dir, reldir)
        if os.path.exists(path):
            try:
                shutil.rmtree(path)
                logger.info("Removed directory: %s", reldir)
            except Exception as exc:
                logger.error("Failed to remove %s: %s", reldir, exc)

    for relfile in files_to_remove:
        path = os.path.join(root_dir, relfile)
        if os.path.exists(path):
            try:
                os.remove(path)
                logger.info("Removed artifact: %s", relfile)
            except Exception as exc:
                logger.error("Failed to remove %s: %s", relfile, exc)

    cleaned_count = 0
    for current_root, dirs, files in os.walk(root_dir):
        for skip in (".git", "venv", ".venv", ".agent", "data", "node_modules"):
            if skip in dirs:
                dirs.remove(skip)

        for dirname in list(dirs):
            if dirname in ("__pycache__", ".pytest_cache", ".ruff_cache"):
                path = os.path.join(current_root, dirname)
                try:
                    shutil.rmtree(path)
                    dirs.remove(dirname)
                    cleaned_count += 1
                except Exception as exc:
                    logger.warning("Could not clean cache @ %s: %s", path, exc)

        for filename in files:
            if filename.endswith((".pyc", ".pyo")):
                path = os.path.join(current_root, filename)
                try:
                    os.remove(path)
                    cleaned_count += 1
                except Exception as exc:
                    logger.warning("Could not remove bytecode @ %s: %s", path, exc)

    logger.info("Cleanup complete. Removed %d temporary project assets.", cleaned_count)


if __name__ == "__main__":
    clean_project()
