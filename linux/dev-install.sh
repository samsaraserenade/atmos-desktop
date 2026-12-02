#!/usr/bin/env bash
# Puts this working tree into your Atmos session, after each change:
#
#   ./linux/dev-install.sh           build if needed, install, say what's next
#   ./linux/dev-install.sh --build   build even if the AppImage looks current
#   ./linux/dev-install.sh --personal
#                                    a personal build: every extension in this
#                                    checkout comes with it as a signed package
#                                    (needs ATMOS_SIGNING_KEY; the passphrase
#                                    is asked), so official extensions changed
#                                    here reach your PC: Settings → Extensions
#                                    offers their newer versions ("Comes with
#                                    Atmos"), applied at a restart. A release
#                                    build carries Atmos Browser alone; the
#                                    others come from the official source.
#
#   1. Builds the AppImage (npm run build:linux) when there's none for this
#      version in dist/, or something it's made from (core/, plugins/,
#      services/, package.json) changed since it was built.
#   2. Builds Atmos's compositor (compositor/: Hyprland forked at 0.57.2,
#      with its libraries and Atmos's window bars) as you into
#      compositor/build/prefix, when anything it's made from
#      (compositor/hyprland, compositor/deps, compositor/build.sh) changed
#      since it was built: a few minutes the first time. Without cmake and
#      ninja, the last one built is carried (or none, the first time: the
#      session is then sway).
#   3. Runs install.sh with it: the atmos-desktop package built from this
#      checkout and installed (the session files: atmos-session,
#      hyprland.lua, atmos-lock…; the compositor in /usr/lib/atmos/compositor,
#      which "Atmos" at the login screen runs), Atmos at
#      ~/.local/share/atmos/Atmos.AppImage if it changed, and atmos-setup
#      (which skips what's done). sudo asks for your password once.
#   4. What changed decides what's next:
#      - the session's own files (hyprland.lua, atmos-session, atmos-run,
#        sway.conf) or Atmos's compositor: log out (Ctrl+Alt+Delete) and
#        back in, which is when they start (nothing is reloaded while
#        you're logged in);
#      - only Atmos (the AppImage): the running Atmos is told to reload
#        (atmos-control), and starts again from the new one by itself;
#      - nothing: it says so.
#      The other files (atmos-lock, atmos-control, hyprlock.conf) are used
#      fresh each time, so they need neither.
#
# For trying changes on your own PC; a release goes through
# npm run publish:prepare (scripts/publish-release.cjs).
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"

say()  { printf '\033[1m==> %s\033[0m\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die()  { printf '\033[31mxx %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" != 0 ] || die "Run it as yourself, not root: it asks for your password where it needs it."
FORCE=0
PERSONAL=0
for arg in "$@"; do
  case "$arg" in
    --build) FORCE=1 ;;
    --personal) PERSONAL=1 ;;
    *) die "usage: ./linux/dev-install.sh [--build] [--personal]" ;;
  esac
done

VERSION=$(node -p 'require("./package.json").version')
APPIMAGE="dist/Atmos-$VERSION.AppImage"
if [ "$PERSONAL" = 1 ]; then
  APPIMAGE="dist/Atmos-Personal-$VERSION.AppImage"
  [ -n "${ATMOS_SIGNING_KEY:-}" ] && [ -f "$ATMOS_SIGNING_KEY" ] \
    || die "--personal signs the extensions it carries: set ATMOS_SIGNING_KEY to the key file"
fi

# When the newest of the files the AppImage is made from changed (tracked,
# or new and not ignored: not node_modules, data, logs).
newest_source() {
  git ls-files -z -co --exclude-standard -- core plugins services package.json package-lock.json \
    | xargs -0 stat -c %Y 2>/dev/null | sort -n | tail -1
}

# ── 0. The session's config, checked ─────────────────────────────────────
# By Atmos's compositor, the one it's for: the one built here when it's
# current, so before anything is built; else once it's built (step 2).
say "0. Checking hyprland.lua"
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
# Every linux/*.test.cjs in one run, which node runs side by side (18 Nov: 3.8 s; one file at a time, 9.7 s), the
# failing ones named.
if ! tests_out=$(node --test --test-reporter=spec "$ROOT"/linux/*.test.cjs 2>&1); then
  printf '%s\n' "$tests_out" | grep -E '^\s*✖' | awk '!seen[$0]++' | head -20 >&2 || true
  die "linux/'s tests fail (above): node --test linux/*.test.cjs"
fi
if command -v g++ >/dev/null && command -v make >/dev/null; then
  make -s -C "$ROOT/compositor/atmos-tests" test >/dev/null 2>&1 \
    || die "the window bars' tests fail: make -C compositor/atmos-tests test"
fi
if [ "$verified" = 1 ]; then note "the compositor accepts it; its Super tap and binds pass their tests, and atmos-run's, atmos-session's, the package's, atmos-portal's and the window bars'"
else note "its Super tap and binds pass their tests, and atmos-run's, atmos-session's, the package's, atmos-portal's and the window bars' (the compositor checks it at step 2)"; fi

# ── 1. The AppImage ──────────────────────────────────────────────────────
say "1. The AppImage ($APPIMAGE)"
if [ "$FORCE" = 1 ]; then reason="--build"
elif [ ! -f "$APPIMAGE" ]; then reason="there's none for $VERSION"
elif [ "$(newest_source)" -gt "$(stat -c %Y "$APPIMAGE")" ]; then reason="the source changed since it was built"
else reason=""
fi
if [ -n "$reason" ]; then
  note "building: $reason (a few minutes)"
  if [ "$PERSONAL" = 1 ]; then npm run build:personal -- --linux; else npm run build:linux; fi
else
  note "current: nothing it's made from changed since it was built"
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
say "2. Atmos's compositor (compositor/)"
ATMOS_COMPOSITOR_PREFIX=none
built=0
if [ ! -x "$ROOT/compositor/build.sh" ]; then
  note "not in this checkout: none is carried, and the session is sway"
elif ! command -v cmake >/dev/null || ! command -v ninja >/dev/null; then
  if [ -x "$COMPOSITOR_PREFIX/bin/Hyprland" ]; then
    ATMOS_COMPOSITOR_PREFIX=$COMPOSITOR_PREFIX
    note "not built again: that needs cmake and ninja (sudo pacman -S --needed cmake ninja); the last one built is carried"
  else
    note "skipped: building it needs cmake and ninja (sudo pacman -S --needed cmake ninja); none is carried, and the session is sway"
  fi
else
  sum=$(compositor_sum)
  if [ -x "$COMPOSITOR_PREFIX/bin/Hyprland" ] && [ "$(cat "$COMPOSITOR_PREFIX/.atmos-source" 2>/dev/null)" = "$sum" ]; then
    note "current: nothing it's made from changed since it was built"
  else
    if [ -x "$COMPOSITOR_PREFIX/bin/Hyprland" ]; then note "building: its source changed since it was built"
    else note "building Atmos's compositor: a few minutes the first time"; fi
    "$ROOT/compositor/build.sh" "$COMPOSITOR_PREFIX" || die "Atmos's compositor didn't build (above): compositor/build.sh"
    printf '%s\n' "$sum" >"$COMPOSITOR_PREFIX/.atmos-source"
    built=1
  fi
  ATMOS_COMPOSITOR_PREFIX=$COMPOSITOR_PREFIX
fi
# The config checked by the compositor carried (built just now, or the last
# one built), else the one installed, if step 0 didn't.
if [ "$verified" = 0 ] || [ "$built" = 1 ]; then
  for compositor in "$ATMOS_COMPOSITOR_PREFIX/bin/Hyprland" /usr/lib/atmos/compositor/bin/Hyprland; do
    if [ -x "$compositor" ]; then verify_config "$compositor"; note "$compositor accepts linux/hyprland.lua"; break; fi
  done
fi
export ATMOS_COMPOSITOR_PREFIX

# ── 3. Install ───────────────────────────────────────────────────────────
# What's about to change, before install.sh puts it in place.
differs() { ! cmp -s "$1" "$2" 2>/dev/null; }
appimage_changed=0
differs "$ROOT/$APPIMAGE" "$HOME/.local/share/atmos/Atmos.AppImage" && appimage_changed=1
session_changed=()
for pair in hyprland.lua:/usr/share/atmos/hyprland.lua sway.conf:/usr/share/atmos/sway.conf \
            atmos-session:/usr/bin/atmos-session atmos-run:/usr/bin/atmos-run; do
  differs "$ROOT/linux/${pair%%:*}" "${pair#*:}" && session_changed+=("${pair%%:*}")
done

own_before=$(cat /usr/lib/atmos/compositor/.atmos-source 2>/dev/null || echo none)

say "3. Installing (install.sh)"
sudo -v || die "sudo is needed to install the session files"
ATMOS_DEV_INSTALL=1 "$ROOT/linux/install.sh" "$ROOT/$APPIMAGE"
[ "$(cat /usr/lib/atmos/compositor/.atmos-source 2>/dev/null || echo none)" != "$own_before" ] && session_changed+=("compositor")

# ── 4. What's next ───────────────────────────────────────────────────────
if [ "${#session_changed[@]}" -gt 0 ]; then
  say "Installed. Log out (Ctrl+Alt+Delete) and sign in again: the session changed (${session_changed[*]})."
  note "If the session doesn't start: F3 at the login screen picks \"Atmos (sway)\"; Ctrl+Alt+F2 is a text console."
elif [ "$appimage_changed" = 1 ]; then
  if "$ROOT/linux/atmos-control" reload; then
    say "Installed. Atmos is starting again from the new AppImage."
    if [ "$PERSONAL" = 1 ]; then note "Official extensions changed here: Settings → Extensions → update them (\"Comes with Atmos\"), then restart when it asks."; fi
  else
    say "Installed. Atmos isn't running here: the new one starts at your next login."
  fi
else
  say "Nothing changed: Atmos and the session are up to date."
fi
