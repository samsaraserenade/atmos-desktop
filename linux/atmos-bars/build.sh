#!/usr/bin/env bash
# Builds atmos-bars.so against the Hyprland installed here (its headers come
# with Arch's hyprland package) and puts it in <folder> with
# atmos-bars.version, the Hyprland it was built for: hyprland.lua loads it
# only into that one (atmosBars.load), so a Hyprland updated since never
# meets a plugin built for another.
#
#   build.sh [--if-needed] [<folder>]     default /var/lib/atmos (as root)
#
# Run as the atmos-desktop package installs or upgrades (linux/atmos-desktop.install,
# with --if-needed: only when its source or Hyprland changed since the last
# build), and by pacman after each Hyprland update (the package's hook,
# /usr/share/libalpm/hooks/atmos-bars.hook), from the copy of this folder the
# package keeps in /usr/share/atmos/atmos-bars. The result isn't the
# package's own file: it's made for the Hyprland here, in /var/lib/atmos. The
# new file replaces the old by a rename, never written over: the Hyprland
# you're logged in to keeps the one it loaded until you log out.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
IF_NEEDED=0
if [ "${1:-}" = --if-needed ]; then IF_NEEDED=1; shift; fi
OUT=${1:-/var/lib/atmos}
CXX=${CXX:-g++}

say() { printf 'atmos-bars: %s\n' "$*"; }

command -v "$CXX" >/dev/null || { say "no C++ compiler ($CXX): pacman -S gcc"; exit 1; }
command -v pkg-config >/dev/null || { say "no pkg-config: pacman -S pkgconf"; exit 1; }
pkg-config --exists hyprland || { say "Hyprland's headers aren't here (pkg-config hyprland)"; exit 1; }

VERSION=$(pkg-config --modversion hyprland)
# What it's built from: the source's checksum, kept beside the plugin.
SOURCE=$(cat "$HERE"/src/*.cpp "$HERE"/src/*.hpp "$HERE/build.sh" | sha256sum | cut -d' ' -f1)
if [ "$IF_NEEDED" = 1 ] && [ -f "$OUT/atmos-bars.so" ] \
   && [ "$(cat "$OUT/atmos-bars.version" 2>/dev/null)" = "$VERSION" ] \
   && [ "$(cat "$OUT/atmos-bars.source" 2>/dev/null)" = "$SOURCE" ]; then
  say "built already for Hyprland $VERSION"
  exit 0
fi
# Hyprland's Lua (5.5) under whichever name it's packaged.
LUA=""
for name in lua55 lua5.5 lua-5.5 lua; do
  if pkg-config --exists "$name"; then LUA=$name; break; fi
done

CFLAGS=$(pkg-config --cflags pixman-1 libdrm hyprland pangocairo libinput libudev wayland-server xkbcommon xcb ${LUA:+$LUA})
LIBS=$(pkg-config --libs pangocairo xcb hyprgraphics)
EXTRA=""
case "$("$CXX" --version | head -1)" in *clang*) ;; *) EXTRA="--no-gnu-unique" ;; esac

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
say "building for Hyprland $VERSION (a minute)"
# shellcheck disable=SC2086
"$CXX" -shared -fPIC -std=c++2b -O2 $EXTRA $CFLAGS \
  "$HERE/src/main.cpp" "$HERE/src/bar.cpp" "$HERE/src/apps.cpp" \
  -o "$WORK/atmos-bars.so" $LIBS
printf '%s\n' "$VERSION" > "$WORK/atmos-bars.version"
printf '%s\n' "$SOURCE" > "$WORK/atmos-bars.source"

install -d -m 0755 "$OUT"
install -m 0755 "$WORK/atmos-bars.so" "$OUT/.atmos-bars.so.new"
install -m 0644 "$WORK/atmos-bars.version" "$OUT/.atmos-bars.version.new"
mv -f "$OUT/.atmos-bars.so.new" "$OUT/atmos-bars.so"
mv -f "$OUT/.atmos-bars.version.new" "$OUT/atmos-bars.version"
install -m 0644 "$WORK/atmos-bars.source" "$OUT/atmos-bars.source"
say "$OUT/atmos-bars.so (Hyprland $VERSION): it loads at your next login"
