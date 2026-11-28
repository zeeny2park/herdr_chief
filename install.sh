#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"

mkdir -p "$HERDR_HOME/mods/cross-machine" "$HERDR_HOME/mods/tabs-chief" "$HERDR_HOME/layouts"

cp -f "$REPO_ROOT/mods/cross-machine/"* "$HERDR_HOME/mods/cross-machine/"
cp -f "$REPO_ROOT/mods/tabs-chief/"* "$HERDR_HOME/mods/tabs-chief/"
cp -f "$REPO_ROOT/layouts/chief.json" "$HERDR_HOME/layouts/chief.json"

echo "Installed mods/cross-machine, mods/tabs-chief, and layouts/chief.json to $HERDR_HOME"

if command -v herdr-app >/dev/null 2>&1; then
  echo "Verifying mods with herdr-app check..."
  herdr-app check "$HERDR_HOME/mods/cross-machine"
  herdr-app check "$HERDR_HOME/mods/tabs-chief"
  if [[ "${1:-}" == "--switch" ]]; then
    echo "Switching active layout to 'chief'..."
    herdr-app do layout.switch --name chief
  else
    echo "Next: run 'herdr-app do layout.switch --name chief' (or press Ctrl+Shift+L in Herdr and pick 'chief')."
  fi
else
  echo "Note: 'herdr-app' not found on PATH. Open Herdr and switch layout to 'chief'."
fi
