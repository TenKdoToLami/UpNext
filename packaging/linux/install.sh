#!/usr/bin/env bash

# UpNext Linux Installer (User Scope)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_NAME="UpNext"
DESKTOP_FILE_NAME="UpNext.desktop"

APPLICATIONS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$APPLICATIONS_DIR"

echo "Installing $APP_NAME..."

APP_DIR="$SCRIPT_DIR"
BINARY_PATH="$APP_DIR/UpNext"

if [ ! -f "$BINARY_PATH" ]; then
    echo "Error: Could not find binary '$BINARY_PATH'"
    exit 1
fi

[ -x "$BINARY_PATH" ] || chmod +x "$BINARY_PATH"

TEMPLATE_PATH="$APP_DIR/UpNext.desktop"
TARGET_DESKTOP_PATH="$APPLICATIONS_DIR/$DESKTOP_FILE_NAME"

if [ ! -f "$TEMPLATE_PATH" ]; then
    echo "Error: Could not find desktop template '$TEMPLATE_PATH'"
    exit 1
fi

echo "Generating desktop entry..."
ESCAPED_APP_DIR=$(printf '%s\n' "$APP_DIR" | sed 's/[&|\\]/\\&/g')
sed "s|__APP_DIR__|$ESCAPED_APP_DIR|g" "$TEMPLATE_PATH" > "$TARGET_DESKTOP_PATH"

if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$APPLICATIONS_DIR" 2>/dev/null || true
fi

echo "Desktop entry installed to: $TARGET_DESKTOP_PATH"
echo "You can now find '$APP_NAME' in your application menu."
echo "Done!"
