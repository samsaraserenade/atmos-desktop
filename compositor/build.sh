#!/usr/bin/env bash
# Atmos's compositor: Hyprland, forked at v0.57.2 (compositor/hyprland; compositor/README.md), built with the
# Hyprland libraries it was forked with (compositor/deps), never the system's: an Arch update can't change it.
#
#   compositor/build.sh [<prefix>]      default: compositor/build/prefix
#   compositor/build.sh --source-sum    what it's built from, summed: the compositor's identity
#
# Its identity is that sum (it stands for Hyprland's commit hash: `hyprctl version`, and a plugin must have been
# built against the same), written to <prefix>/.atmos-source too: linux/dev-install.sh builds again only when it
# changes.
#
# Everything lands in <prefix>: bin/ (Hyprland, hyprctl, start-hyprland), lib/ (its libraries, found by the
# programs through their RPATH, $ORIGIN/../lib, wherever <prefix> is copied to), share/, include/ (the bundled
# libraries' headers, which the compositor is built against). Each part is built again only where its sources changed (CMake's own build
# folders, kept in compositor/build/work).
# Needs cmake and ninja (sudo pacman -S --needed cmake ninja) besides the libraries Arch's hyprland needs.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

# What it's made from, summed (a few thousand files, under a second), never what building writes into Hyprland's
# own source (src/version.h, the shaders' includes: its .gitignore), or every build would be another compositor.
source_sum() {
  if git -C "$HERE" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    (cd "$HERE" && git ls-files -z -co --exclude-standard -- hyprland deps build.sh)
  else # a copy without git (the package's sources): the same files, by the same .gitignore's two entries
    (cd "$HERE" && find hyprland deps build.sh -type f ! -path hyprland/src/version.h ! -path hyprland/src/render/shaders/Shaders.hpp -print0)
  fi | (cd "$HERE" && LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)
}
if [ "${1:-}" = --source-sum ]; then
  source_sum
  exit 0
fi

PREFIX=$(realpath -m "${1:-$HERE/build/prefix}")
# Where <prefix> ends up installed: the compositor looks for its assets (share/hypr) there.
INSTALLED=${ATMOS_COMPOSITOR_INSTALLED:-/usr/lib/atmos/compositor}
WORK=${ATMOS_COMPOSITOR_WORK:-$HERE/build/work}
# How many compile at once: every core unless said (8 keeps a desktop in use responsive).
JOBS=${ATMOS_COMPOSITOR_JOBS:-$(nproc)}

say() { printf 'compositor: %s\n' "$*"; }

for tool in cmake ninja g++ pkg-config; do
  command -v "$tool" >/dev/null || { say "needs $tool: sudo pacman -S --needed cmake ninja"; exit 1; }
done

# Ours first, so the system's hypr* packages (still there for hyprlock and the portal) are never picked.
export PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig:$PREFIX/share/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
export CMAKE_PREFIX_PATH="$PREFIX"
export PATH="$PREFIX/bin:$PATH" # hyprwayland-scanner and hyprwire-scanner, as soon as they're built

part() {
  local name=$1 source=$2
  shift 2
  say "$name"
  # -U: the libraries pkg-config named found again each time (CMake keeps what it found once, even a system copy).
  cmake -S "$source" -B "$WORK/$name" -G Ninja --log-level=WARNING -U 'pkgcfg_lib_*' \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_CXX_SCAN_FOR_MODULES=OFF \
    -DCMAKE_INSTALL_PREFIX="$PREFIX" \
    -DCMAKE_INSTALL_LIBDIR=lib \
    -DCMAKE_INSTALL_RPATH='$ORIGIN/../lib' \
    -DCMAKE_BUILD_WITH_INSTALL_RPATH=ON \
    -DBUILD_TESTING=OFF \
    "$@" >"$WORK/$name.configure.log" 2>&1 || { tail -30 "$WORK/$name.configure.log"; exit 1; }
  cmake --build "$WORK/$name" --parallel "$JOBS" >"$WORK/$name.build.log" 2>&1 || { grep -E 'error|Error' -m 20 "$WORK/$name.build.log"; exit 1; }
  # Never linked to the system's copy of a library bundled here (Arch's, there for hyprlock and the portal): once Arch
  # updated it, the compositor would load two versions of it.
  local system
  system=$(grep -o -E '/usr/lib/lib(hyprutils|hyprlang|hyprcursor|hyprgraphics|aquamarine|hyprwire)[.]so[^ ]*' "$WORK/$name/build.ninja" | sort -u || true)
  [ -z "$system" ] || { say "$name took the system's copy of a bundled library:"; printf '  %s\n' $system; exit 1; }
  cmake --install "$WORK/$name" >/dev/null
}

mkdir -p "$WORK" "$PREFIX"

# In the order they need each other.
part hyprwayland-scanner "$HERE/deps/hyprwayland-scanner"
part hyprland-protocols "$HERE/deps/hyprland-protocols"
part hyprutils "$HERE/deps/hyprutils"
part hyprlang "$HERE/deps/hyprlang"
part hyprwire "$HERE/deps/hyprwire"
part hyprcursor "$HERE/deps/hyprcursor"
part hyprgraphics "$HERE/deps/hyprgraphics"
part aquamarine "$HERE/deps/aquamarine"
part glaze "$HERE/deps/glaze" -Dglaze_DEVELOPER_MODE=OFF -Dglaze_ENABLE_FUZZING=OFF
# No uwsm session files: Atmos starts it itself (linux/atmos-session). (No plugin manager either: the fork has no
# plugin system since 17 Nov 2026.)
SUM=$(source_sum)
part hyprland "$HERE/hyprland" -DNO_UWSM=ON -DATMOS_DATAROOTDIR="$INSTALLED/share" -DATMOS_SOURCE_SUM="$SUM"
printf '%s\n' "$SUM" >"$PREFIX/.atmos-source"

say "built: $PREFIX/bin/Hyprland ($("$PREFIX/bin/Hyprland" --version 2>/dev/null | head -1))"
