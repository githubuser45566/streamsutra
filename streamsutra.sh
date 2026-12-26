#!/bin/bash
# StreamSutra Desktop Launcher for Linux
SCRIPT_PATH="$(readlink -f "$0" 2>/dev/null || echo "$0")"
APP_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)"
ELECTRON_BIN="$APP_DIR/node_modules/.bin/electron"

if [ ! -x "$ELECTRON_BIN" ]; then
    ELECTRON_BIN="$(which electron 2>/dev/null)"
fi

if [ -z "$ELECTRON_BIN" ] || [ ! -x "$ELECTRON_BIN" ]; then
    echo "Error: Electron binary not found in $APP_DIR or PATH."
    exit 1
fi

cd "$APP_DIR"
exec "$ELECTRON_BIN" "$APP_DIR" "$@"
