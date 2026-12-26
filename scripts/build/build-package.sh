#!/usr/bin/env bash
# The atmos-desktop package a release carries, for `sudo pacman -U <its
# address>` (README, Installation), built from a checkout of the release
# (Atmos Public) with the AppImage built there (npm run build:linux), which
# it carries: Atmos copies it to ~/.local/share/atmos at the first login.
#
#   scripts/build/build-package.sh [<out folder>]     default dist/release-packages
#
# Writes atmos-desktop-<version>-<rel>-x86_64.pkg.tar.zst there, and the same
# as atmos-desktop-x86_64.pkg.tar.zst, the name the desktop-latest release
# keeps for the newest. Before pack:extensions, with the same <out>: that signs
# their checksums, which the installer checks. Needs makepkg (base-devel). Run as yourself. Only from a commit GitHub's tests passed for
# (scripts/release/ci-green.cjs); ATMOS_ANY_TESTS=1 for one to try, not to release.
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
OUT=$(realpath -m "${1:-$ROOT/dist/release-packages}")
VERSION=$(node -p "require('$ROOT/package.json').version")
APPIMAGE="$ROOT/dist/Atmos-$VERSION.AppImage"
[ -f "$APPIMAGE" ] || { echo "build-package: no $APPIMAGE: npm run build:linux first" >&2; exit 1; }
[ "$(id -u)" != 0 ] || { echo "build-package: run it as yourself (makepkg refuses root)" >&2; exit 1; }
[ "${ATMOS_ANY_TESTS:-}" = 1 ] || node "$ROOT/scripts/release/ci-green.cjs" "$ROOT" || exit 1
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
cp "$ROOT/linux/PKGBUILD" "$ROOT/linux/atmos-desktop.install" "$work/"
(cd "$work" && ATMOS_SOURCE_DIR="$ROOT" ATMOS_APPIMAGE="$APPIMAGE" PKGDEST="$work" SRCDEST="$work" BUILDDIR="$work/build" \
  makepkg --force --nodeps --noconfirm >"$work/makepkg.log" 2>&1) || { cat "$work/makepkg.log" >&2; exit 1; }
pkg=$(ls "$work"/atmos-desktop-*.pkg.tar.zst | head -n 1)
mkdir -p "$OUT"
rm -f "$OUT"/atmos-desktop-*.pkg.tar.zst "$OUT"/SHA256SUMS{,.sig} # an older release's
cp "$pkg" "$OUT/"
cp "$pkg" "$OUT/atmos-desktop-x86_64.pkg.tar.zst"
echo "build-package: $OUT/$(basename "$pkg") (and atmos-desktop-x86_64.pkg.tar.zst); pack:extensions signs them"
