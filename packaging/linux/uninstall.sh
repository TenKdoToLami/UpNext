#!/usr/bin/env bash

# UpNext Linux Uninstaller (User Scope)
set -euo pipefail

APP_NAME="UpNext"
DESKTOP_FILE_NAME="UpNext.desktop"
APPLICATIONS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
TARGET_DESKTOP_PATH="$APPLICATIONS_DIR/$DESKTOP_FILE_NAME"

echo "Uninstalling $APP_NAME desktop entry..."

if [ -f "$TARGET_DESKTOP_PATH" ]; then
    rm "$TARGET_DESKTOP_PATH"
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database "$APPLICATIONS_DIR" 2>/dev/null || true
    fi
    echo "Removed: $TARGET_DESKTOP_PATH"
    echo "Desktop shortcut removed successfully."
else
    echo "Desktop shortcut not found at: $TARGET_DESKTOP_PATH"
    echo "Nothing to remove."
fi

echo "Done! You can now safely delete this folder if you wish to remove the application entirely."
