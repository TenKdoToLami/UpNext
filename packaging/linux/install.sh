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

if [ ! -f "$APP_DIR/icon.png" ]; then
    echo "Warning: '$APP_DIR/icon.png' not found; desktop entry icon may be missing."
fi

echo "Generating desktop entry..."
# Escape XDG Desktop Entry Exec double-quoted special chars (\, ", $, `, %)
XDG_EXEC_DIR=$(printf '%s' "$APP_DIR" | sed 's/\\/\\\\/g; s/"/\\"/g; s/\$/\\$/g; s/`/\\`/g; s/%/%%/g')
SED_EXEC_DIR=$(printf '%s' "$XDG_EXEC_DIR" | sed 's/[&|\\]/\\&/g')
SED_ICON_DIR=$(printf '%s' "$APP_DIR" | sed 's/[&|\\]/\\&/g')
sed -e "s|Exec=\"__APP_DIR__/UpNext\"|Exec=\"$SED_EXEC_DIR/UpNext\"|g" \
    -e "s|__APP_DIR__|$SED_ICON_DIR|g" "$TEMPLATE_PATH" > "$TARGET_DESKTOP_PATH"

if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$APPLICATIONS_DIR" 2>/dev/null || true
fi

echo "Desktop entry installed to: $TARGET_DESKTOP_PATH"
echo "You can now find '$APP_NAME' in your application menu."
echo "Done!"
