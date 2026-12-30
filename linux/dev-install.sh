#!/usr/bin/env bash
# Puts this working tree into your Atmos session, after each change:
#
#   ./linux/dev-install.sh           build if needed, install, say what's next
#   ./linux/dev-install.sh --build   build even if Atmos looks current
#
#   1. Builds Atmos (npm run build:linux, into dist/linux-unpacked) when it
#      isn't there, or something it's made from (core/, plugins/,
#      package.json) changed since it was built.
#   2. Builds Atmos's compositor (compositor/: Hyprland forked at 0.57.2,
#      with its libraries and Atmos's window bars) as you into
#      compositor/build/prefix, when anything it's made from
#      (compositor/hyprland, compositor/deps, compositor/build.sh) changed
#      since it was built: a few minutes the first time. Without cmake and
#      ninja, the last one built is carried (none, the first time: it stops).
#   3. Runs install.sh with it: the atmos-desktop package built from this
#      checkout and installed (Atmos in /usr/lib/atmos/app; the session files:
#      atmos-session, hyprland.lua, atmos-lock…; the compositor in
#      /usr/lib/atmos/compositor, which "Atmos" at the login screen runs), and atmos-setup
#      (which skips what's done). sudo asks for your password once.
#   4. What changed decides what's next:
#      - the session's own files (hyprland.lua, atmos-session, atmos-run)
#        or Atmos's compositor: log out (Ctrl+Alt+Delete) and
#        back in, which is when they start (nothing is reloaded while
#        you're logged in);
#      - only Atmos (the app): the running Atmos is told to reload
#        (atmos-control), and starts again from the new one by itself;
#      - nothing: it says so.
#      The other files (atmos-lock, atmos-control, hyprlock.conf) are used
#      fresh each time, so they need neither.
#
# It prints a line for each step; what the commands said goes to
# ~/.local/state/atmos/dev-install.log, and its end is shown if one fails.
#
# For trying changes on your own PC; a release goes through
# npm run publish:prepare (scripts/release/publish-release.cjs).
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"

LOG="$HOME/.local/state/atmos/dev-install.log"
WIPE=; [ -t 1 ] && WIPE=$'\r\033[2K'
# A step's line: "now" while it runs (on a terminal), "row" once it's done.
now()  { [ -z "$WIPE" ] || printf '%s%-13s%s' "$WIPE" "$1" "$2"; }
row()  { printf '%s%-13s%s\n' "$WIPE" "$1" "$2"; }
note() { printf '%-13s%s\n' '' "$*"; }
say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
die()  { printf '%s\033[31m%s\033[0m\n' "$WIPE" "$*" >&2; exit 1; }
# logged "what failed" command…: its output to the log, the end of it here if it fails.
logged() {
  local failed=$1; shift
  printf '\n$ %s\n' "$*" >>"$LOG"
  "$@" >>"$LOG" 2>&1 && return
  printf '%s' "$WIPE" >&2
  tail -n 30 "$LOG" >&2
  printf '\n' >&2
  die "$failed All of it: $LOG"
}

[ "$(id -u)" != 0 ] || die "Run it as yourself, not root: it asks for your password where it needs it."
FORCE=0
for arg in "$@"; do
  case "$arg" in
    --build) FORCE=1 ;;
    *) die "usage: ./linux/dev-install.sh [--build]" ;;
  esac
done

mkdir -p "$(dirname "$LOG")"
printf 'dev-install.sh, %s\n' "$(date '+%F %T')" >"$LOG"

APP="$ROOT/dist/linux-unpacked"
BUILT="$APP/resources/extensions/integrity.json" # the last thing a build writes (after-pack.cjs)

# When the newest of the files Atmos is made from changed (tracked,
# or new and not ignored: not node_modules, data, logs).
newest_source() {
  git ls-files -z -co --exclude-standard -- core plugins package.json package-lock.json \
    | xargs -0 stat -c %Y 2>/dev/null | sort -n | tail -1
}

# ── 0. The session's config, checked ─────────────────────────────────────
# By Atmos's compositor, the one it's for: the one built here when it's
# current, so before anything is built; else once it's built (step 2).
now Checking 'the session'\''s files…'
COMPOSITOR_PREFIX="$ROOT/compositor/build/prefix"
verify_config() {
  "$1" --verify-config -c "$ROOT/linux/hyprland.lua" 2>&1 | grep -q '^config ok$' \
    || die "Atmos's compositor refuses linux/hyprland.lua: $1 --verify-config -c linux/hyprland.lua"
}
verified=0
if [ -x "$COMPOSITOR_PREFIX/bin/Hyprland" ] && [ -x "$ROOT/compositor/build.sh" ] \
   && [ "$(cat "$COMPOSITOR_PREFIX/.atmos-source" 2>/dev/null)" = "$("$ROOT/compositor/build.sh" --source-sum)" ]; then
  verify_config "$COMPOSITOR_PREFIX/bin/Hyprland"
  verified=1
fi
# Every linux/tests/*.test.cjs in one run, which node runs side by side (18 Nov: 3.8 s; one file at a time, 9.7 s), the
# failing ones named.
if ! tests_out=$(node --test --test-reporter=spec "$ROOT"/linux/tests/*.test.cjs 2>&1); then
  printf '%s' "$WIPE" >&2
  printf '%s\n' "$tests_out" | grep -E '^\s*✖' | awk '!seen[$0]++' | head -20 >&2 || true
  die "linux/'s tests fail (above): node --test linux/tests/*.test.cjs"
fi
if command -v g++ >/dev/null && command -v make >/dev/null; then
  make -s -C "$ROOT/compositor/atmos-tests" test >/dev/null 2>&1 \
    || die "the window bars' tests fail: make -C compositor/atmos-tests test"
fi
row Checking ok

# ── 1. Atmos ─────────────────────────────────────────────────────────────
if [ "$FORCE" = 1 ]; then reason="--build"
elif [ ! -f "$BUILT" ]; then reason="there's none yet"
elif [ "$(newest_source)" -gt "$(stat -c %Y "$BUILT")" ]; then reason="the source changed since it was built"
else reason=""
fi
if [ -n "$reason" ]; then
  now Atmos "building: $reason…"
  logged "Atmos didn't build." npm run build:linux
  row Atmos built
else
  row Atmos "no changes"
fi

# ── 2. Atmos's compositor ────────────────────────────────────────────────
# Built as you, where the package (install.sh's makepkg) takes it from
# (ATMOS_COMPOSITOR_PREFIX); pacman then puts each of its files in place as a
# new file (the old one unlinked, never written over), so a session running
# the old compositor keeps what it has open.
# What it's made from, summed (a few thousand files, under a second): what git
# lists there, so not what building writes into its source (Hyprland's
# .gitignore: src/version.h, which names this checkout's commit, and the
# shaders' includes), which would have it built again every time.
compositor_sum() {
  "$ROOT/compositor/build.sh" --source-sum # the compositor's identity, as it's built with it
}
ATMOS_COMPOSITOR_PREFIX=none
built=0
if [ ! -x "$ROOT/compositor/build.sh" ]; then
  die "Atmos's compositor isn't in this checkout (compositor/build.sh)"
elif ! command -v cmake >/dev/null || ! command -v ninja >/dev/null; then
  if [ -x "$COMPOSITOR_PREFIX/bin/Hyprland" ]; then
    ATMOS_COMPOSITOR_PREFIX=$COMPOSITOR_PREFIX
    row Compositor "the last one built: a new one needs cmake and ninja (sudo pacman -S --needed cmake ninja)"
  else
    die "Atmos's compositor needs cmake and ninja to build (sudo pacman -S --needed cmake ninja)"
  fi
else
  sum=$(compositor_sum)
  if [ -x "$COMPOSITOR_PREFIX/bin/Hyprland" ] && [ "$(cat "$COMPOSITOR_PREFIX/.atmos-source" 2>/dev/null)" = "$sum" ]; then
    row Compositor "no changes"
  else
    now Compositor "building: a few minutes the first time…"
    logged "Atmos's compositor didn't build." "$ROOT/compositor/build.sh" "$COMPOSITOR_PREFIX"
    row Compositor built
    printf '%s\n' "$sum" >"$COMPOSITOR_PREFIX/.atmos-source"
    built=1
  fi
  ATMOS_COMPOSITOR_PREFIX=$COMPOSITOR_PREFIX
fi
# The config checked by the compositor carried (built just now, or the last
# one built), else the one installed, if step 0 didn't.
if [ "$verified" = 0 ] || [ "$built" = 1 ]; then
  for compositor in "$ATMOS_COMPOSITOR_PREFIX/bin/Hyprland" /usr/lib/atmos/compositor/bin/Hyprland; do
    if [ -x "$compositor" ]; then verify_config "$compositor"; break; fi
  done
fi
export ATMOS_COMPOSITOR_PREFIX

# ── 3. Install ───────────────────────────────────────────────────────────
# What's about to change, before install.sh puts it in place.
differs() { ! cmp -s "$1" "$2" 2>/dev/null; }
app_changed=0
diff -rq "$APP" /usr/lib/atmos/app >/dev/null 2>&1 || app_changed=1
session_changed=()
for pair in hyprland.lua:/usr/share/atmos/hyprland.lua \
            programs/atmos-session:/usr/bin/atmos-session programs/atmos-run:/usr/bin/atmos-run; do
  differs "$ROOT/linux/${pair%%:*}" "${pair#*:}" && session_changed+=("$(basename "${pair%%:*}")")
done

# The package's small files (defaults, desktop entries, commands), summed: all but the app and the compositor, seen to above.
small_files() { pacman -Qlq atmos-desktop 2>/dev/null | grep -vE '/$|^/usr/lib/atmos/(app|compositor)/' | xargs -rd '\n' sha256sum 2>/dev/null || true; }
small_before=$(small_files)
own_before=$(cat /usr/lib/atmos/compositor/.atmos-source 2>/dev/null || echo none)

sudo -v || die "sudo is needed to install the session files"
now Installing …
logged "It didn't install." env ATMOS_DEV_INSTALL=1 "$ROOT/linux/install.sh"
row Installing done
# atmos-setup's warnings, and what waits for a restart: worth seeing, not only in the log.
sed 's/\x1b\[[0-9;]*m//g' "$LOG" | grep -E '^!! |takes effect after a restart' | sed -E 's/^(!!)? *//' | while read -r line; do note "$line"; done || true
[ "$(cat /usr/lib/atmos/compositor/.atmos-source 2>/dev/null || echo none)" != "$own_before" ] && session_changed+=("compositor")

# ── 4. What's next ───────────────────────────────────────────────────────
if [ "${#session_changed[@]}" -gt 0 ]; then
  say "Log out (Ctrl+Alt+Delete) and back in to finish: ${session_changed[*]} changed."
  printf '%s\n' "If it doesn't start: Ctrl+Alt+F2 is a text console."
elif [ "$app_changed" = 1 ]; then
  if "$ROOT/linux/programs/atmos-control" reload >>"$LOG" 2>&1; then
    say "Atmos is starting again with it."
  else
    say "Atmos isn't running here: the new one starts at your next login."
  fi
elif small=$(comm -3 <(sort <<<"$small_before") <(small_files | sort) | sed 's|.*/||' | sort -u | paste -sd ' '); [ -n "$small" ]; then
  say "Changed: $small. Apps use it from the next time they open."
else
  say "Nothing changed: you're up to date."
fi
