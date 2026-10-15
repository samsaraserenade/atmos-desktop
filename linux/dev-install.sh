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
#   2. Runs install.sh with it: the atmos-desktop package built from this
#      checkout and installed (the session files: atmos-session,
#      hyprland.lua, atmos-lock…; the window bars built again only if their
#      source or Hyprland changed), Atmos at
#      ~/.local/share/atmos/Atmos.AppImage if it changed, and atmos-setup
#      (which skips what's done). sudo asks for your password once.
#   3. What changed decides what's next:
#      - the session's own files (hyprland.lua, atmos-session, atmos-run,
#        sway.conf) or Atmos's window bars (atmos-bars, Hyprland's plugin,
#        built again as the package installs when its source or Hyprland changed): log
#        out (Ctrl+Alt+Delete) and back in, which is when they start
#        (nothing is reloaded while you're logged in);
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
say "0. Checking hyprland.lua"
Hyprland --verify-config -c "$ROOT/linux/hyprland.lua" 2>&1 | grep -q '^config ok$' \
  || die "Hyprland refuses linux/hyprland.lua: Hyprland --verify-config -c linux/hyprland.lua"
node --test "$ROOT/linux/hyprland.test.cjs" >/dev/null 2>&1 \
  || die "linux/hyprland.test.cjs fails: node --test linux/hyprland.test.cjs"
node --test "$ROOT/linux/atmos-run.test.cjs" >/dev/null 2>&1 \
  || die "linux/atmos-run.test.cjs fails: node --test linux/atmos-run.test.cjs"
node --test "$ROOT/linux/atmos-session.test.cjs" >/dev/null 2>&1 \
  || die "linux/atmos-session.test.cjs fails: node --test linux/atmos-session.test.cjs"
node --test "$ROOT/linux/package.test.cjs" >/dev/null 2>&1 \
  || die "linux/package.test.cjs fails: node --test linux/package.test.cjs"
node --test "$ROOT/linux/atmos-portal.test.cjs" >/dev/null 2>&1 \
  || die "linux/atmos-portal.test.cjs fails: node --test linux/atmos-portal.test.cjs"
if command -v g++ >/dev/null && command -v make >/dev/null; then
  make -s -C "$ROOT/linux/atmos-bars" test >/dev/null 2>&1 \
    || die "linux/atmos-bars's tests fail: make -C linux/atmos-bars test"
fi
note "Hyprland accepts it; its Super tap and binds pass their tests, and atmos-run's, atmos-session's, the package's, atmos-portal's and atmos-bars'"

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

# ── 2. Install ───────────────────────────────────────────────────────────
# What's about to change, before install.sh puts it in place.
differs() { ! cmp -s "$1" "$2" 2>/dev/null; }
appimage_changed=0
differs "$ROOT/$APPIMAGE" "$HOME/.local/share/atmos/Atmos.AppImage" && appimage_changed=1
session_changed=()
for pair in hyprland.lua:/usr/share/atmos/hyprland.lua sway.conf:/usr/share/atmos/sway.conf \
            atmos-session:/usr/bin/atmos-session atmos-run:/usr/bin/atmos-run; do
  differs "$ROOT/linux/${pair%%:*}" "${pair#*:}" && session_changed+=("${pair%%:*}")
done

bars_before=$(md5sum /var/lib/atmos/atmos-bars.so 2>/dev/null || echo none)

say "2. Installing (install.sh)"
sudo -v || die "sudo is needed to install the session files"
ATMOS_DEV_INSTALL=1 "$ROOT/linux/install.sh" "$ROOT/$APPIMAGE"
[ "$(md5sum /var/lib/atmos/atmos-bars.so 2>/dev/null || echo none)" != "$bars_before" ] && session_changed+=("atmos-bars")

# ── 3. What's next ───────────────────────────────────────────────────────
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
