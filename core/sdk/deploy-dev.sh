#!/usr/bin/env bash
# Puts an extension into the developer folder that stands in for its installed copy (Settings → Extensions → the
# extension → "Let a developer folder stand in…", chosen once): its tests first, then its files synced in one go
# (rsync --delay-updates: its frames reload on the change, never on half a copy). A change to main.cjs runs from
# Atmos's next start.
#   bash .atmos-sdk/deploy-dev.sh [folder]        default: this folder; e.g. plugins/finance in a repo of several
# Goes to $ATMOS_DEV_ROOT/<id> (default ~/.local/share/atmos-dev/<id>). Its id is package.json's "name", else the folder's.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$(cd "${1:-.}" && pwd)"
MANIFEST="$SRC/plugin.json"; [ -f "$MANIFEST" ] || MANIFEST="$SRC/extension.json" # its name before Atmos 2.0.30
[ -f "$MANIFEST" ] || { echo "No plugin.json in $SRC"; exit 1; }
ID="$(basename "$SRC")"
if [ "${1:-.}" = "." ] && [ -f "$SRC/package.json" ]; then ID="$(node -p "require('$SRC/package.json').name || '$ID'")"; fi
DEST="${ATMOS_DEV_ROOT:-$HOME/.local/share/atmos-dev}/$ID"
echo "$ID tests…"
LOG="$(mktemp)"
if ! timeout 600 node "$HERE/run-tests.cjs" "${1:-.}" >"$LOG" 2>&1; then
  tail -25 "$LOG"; rm -f "$LOG"; echo "Tests failed: nothing deployed."; exit 1
fi
grep -E "^ℹ (tests|fail)" "$LOG" | tr '\n' ' '; echo
rm -f "$LOG"
mkdir -p "$DEST"
main_before=$(md5sum "$DEST/main.cjs" 2>/dev/null | cut -d' ' -f1 || true)
rsync -a --delete --delay-updates --exclude '.*' --exclude tests/ --exclude e2e/ --exclude dist/ --exclude backend/ \
  --exclude mobile-android/ --exclude node_modules/ --exclude '*.test.cjs' --exclude '*.test.mjs' --exclude signature.json \
  --exclude package.json --exclude package-lock.json --exclude jsconfig.json --exclude deployed-at "$SRC/" "$DEST/"
main_after=$(md5sum "$DEST/main.cjs" 2>/dev/null | cut -d' ' -f1 || true)
version=$(node -p "require('$MANIFEST').version")
rev="$(git -C "$SRC" rev-parse --short HEAD 2>/dev/null || echo none)$(git -C "$SRC" diff --quiet -- . 2>/dev/null || echo '+dirty')"
# Atmos's watcher (Node's recursive fs.watch) loses a file once rsync has replaced it: a second deploy of the same file
# reloads nothing. It does see a file created, and every write into it after, so deployed-at, written in place and
# never replaced (kept out of rsync's --delete), is what reloads the frames.
printf '%s %s %s\n' "$version" "$rev" "$(date -Iseconds)" > "$DEST/deployed-at"
echo "Deployed $ID $version ($rev) to $DEST"
if [ -n "$main_before" ] && [ "$main_before" != "$main_after" ]; then echo "main.cjs changed: it runs from Atmos's next start"; fi
