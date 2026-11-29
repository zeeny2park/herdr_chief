#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"

CROSS_MACHINE_DIR="$HERDR_HOME/mods/cross-machine"
TABS_CHIEF_DIR="$HERDR_HOME/mods/tabs-chief"
LAYOUT_FILE="$HERDR_HOME/layouts/chief.json"

if [[ "${1:-}" == "--uninstall" ]]; then
  rm -rf "$CROSS_MACHINE_DIR" "$TABS_CHIEF_DIR"
  rm -f "$LAYOUT_FILE"
  echo "Uninstalled Herdr Chief mods and layout. User data (chief-summary.json, chief-history.json) in $HERDR_HOME was preserved."
  exit 0
fi

copy_if_changed() {
  local src="$1"
  local dst="$2"
  if [[ -f "$dst" ]] && cmp -s "$src" "$dst"; then
    return 0
  fi
  cp -f "$src" "$dst"
}

mkdir -p "$CROSS_MACHINE_DIR" "$TABS_CHIEF_DIR" "$HERDR_HOME/layouts"

for f in "$REPO_ROOT/mods/cross-machine/"*; do
  [[ -f "$f" ]] && copy_if_changed "$f" "$CROSS_MACHINE_DIR/$(basename "$f")"
done
for f in "$REPO_ROOT/mods/tabs-chief/"*; do
  [[ -f "$f" ]] && copy_if_changed "$f" "$TABS_CHIEF_DIR/$(basename "$f")"
done
copy_if_changed "$REPO_ROOT/layouts/chief.json" "$LAYOUT_FILE"

if command -v node >/dev/null 2>&1; then
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$LAYOUT_FILE"
fi

echo "Installed mods/cross-machine, mods/tabs-chief, and layouts/chief.json to $HERDR_HOME (user configs preserved)."

if command -v herdr-app >/dev/null 2>&1; then
  echo "Verifying mods with herdr-app check..."
  herdr-app check "$CROSS_MACHINE_DIR"
  herdr-app check "$TABS_CHIEF_DIR"
  if [[ "${1:-}" == "--switch" ]]; then
    echo "Switching active layout to 'chief'..."
    herdr-app do layout.switch --name chief
  else
    echo "Next: run 'herdr-app do layout.switch --name chief' (or press Ctrl+Shift+L in Herdr and pick 'chief')."
  fi
else
  echo "Note: 'herdr-app' not found on PATH. Open Herdr and switch layout to 'chief'."
fi
