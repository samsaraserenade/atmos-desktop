#!/usr/bin/env bash
# Atmos as the desktop on Arch Linux, from Atmos's source: run once after a
# minimal Arch install (archinstall: no desktop profile, PipeWire,
# NetworkManager, NVIDIA's open driver if you have the card). Run it as
# yourself, not root; it asks for your password (sudo) for the system parts.
# (From a release, the same is `sudo pacman -S atmos-desktop` from the AUR,
# then `atmos-setup`.)
#
#   ./install.sh <path to Atmos-<version>.AppImage>     do it
#   ./install.sh --dry-run <path>                        say what it would do, change nothing
#
# What it does (each step says so as it goes):
#   1. Builds the atmos-desktop package from this folder (PKGBUILD, with
#      makepkg; it needs base-devel) and installs it with pacman, which
#      brings what it depends on: what Atmos's compositor needs, greetd,
#      gnome-keyring, the screen lockers, the desktop portals, fonts, and
#      what the AppImage needs. The package puts the session in place
#      (atmos-session, atmos-run, atmos-lock, atmos-control, atmos-portal and
#      atmos-setup in /usr/bin; hyprland.lua, sway.conf and hyprlock.conf in
#      /usr/share/atmos; Atmos's compositor in /usr/lib/atmos/compositor,
#      built from ../compositor unless ATMOS_COMPOSITOR_PREFIX names one
#      built already; "Atmos" and "Atmos (sway)" at the login screen; the
#      lock screen's PAM service; the boot splash's theme).
#   2. Puts Atmos at ~/.local/share/atmos/Atmos.AppImage, yours to write,
#      so Atmos can update itself.
#   3. Runs atmos-setup: greetd as the login screen, and Atmos's lock screen
#      when the computer starts; gnome-keyring unlocked at login, NVIDIA's
#      packages and modesetting, Chromium's sandbox checked, the boot splash.
#
# It never touches disks, partitions or the bootloader. atmos-setup keeps
# each system file it replaces beside it as <file>.atmos-backup. Run it again
# to update; it skips what's already done.
set -euo pipefail

DRY=0
if [ "${1:-}" = "--dry-run" ]; then DRY=1; shift; fi
APPIMAGE_SRC=${1:-}
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

say()  { printf '\033[1m==> %s\033[0m\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die()  { printf '\033[31mxx %s\033[0m\n' "$*" >&2; exit 1; }
run()  { if [ "$DRY" = 1 ]; then note "would run: $*"; else "$@"; fi; }

[ -f /etc/arch-release ] || die "This is for Arch Linux."
[ "$(id -u)" != 0 ] || die "Run it as yourself, not root: it asks for your password where it needs it."
[ -n "$APPIMAGE_SRC" ] || die "Give the Atmos AppImage: ./install.sh ~/Downloads/Atmos-1.0.0.AppImage"
[ -f "$APPIMAGE_SRC" ] || die "No file at $APPIMAGE_SRC"
case "$APPIMAGE_SRC" in *.AppImage) ;; *) die "$APPIMAGE_SRC isn't an AppImage" ;; esac
for f in PKGBUILD atmos-desktop.install atmos-session atmos-run atmos-lock atmos-lock.pam atmos-control atmos-portal atmos-setup atmos-record atmos-record-label atmos.portal org.freedesktop.impl.portal.desktop.atmos.service hyprland.lua hyprlock.conf sway.conf atmos.desktop atmos-sway.desktop atmos-extension.xml atmos-extension-install.desktop README.md plymouth/atmos.plymouth plymouth/atmos.script plymouth/mark-144.png; do
  [ -f "$HERE/$f" ] || die "$HERE/$f is missing: run this from Atmos's linux/ folder"
done
[ "$DRY" = 1 ] && say "Dry run: nothing will change"

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

# ── 1. The package ───────────────────────────────────────────────────────
say "1. The atmos-desktop package (built from this folder, installed with pacman)"
if ! pacman -Qi base-devel >/dev/null 2>&1; then
  run sudo pacman -S --needed --noconfirm base-devel
fi
# Built in a folder of its own, so nothing lands in the checkout; the files
# come from here (ATMOS_SOURCE_DIR: the PKGBUILD's build from source).
cp "$HERE/PKGBUILD" "$HERE/atmos-desktop.install" "$tmp/"
if [ "$DRY" = 1 ]; then
  note "would build the package (makepkg) and install it (sudo pacman -U)"
else
  (cd "$tmp" && ATMOS_SOURCE_DIR="$(dirname "$HERE")" PKGDEST="$tmp" SRCDEST="$tmp" BUILDDIR="$tmp/build" \
    makepkg --force --nodeps --noconfirm >"$tmp/makepkg.log" 2>&1) \
    || { cat "$tmp/makepkg.log" >&2; die "makepkg couldn't build the package (above)"; }
  pkg=$(ls "$tmp"/atmos-desktop-*.pkg.tar.* | head -n 1)
  # pacman brings what the package depends on from the repositories.
  sudo pacman -U --noconfirm "$pkg"
  note "$(basename "$pkg")"
fi

# ── 2. Atmos itself ──────────────────────────────────────────────────────
say "2. Atmos, at ~/.local/share/atmos/Atmos.AppImage"
target="$HOME/.local/share/atmos/Atmos.AppImage"
run mkdir -p "$(dirname "$target")"
# The same file left alone: a new copy is a new file, which the running
# Atmos takes for a newer one (rev/reload would start it again).
if [ -f "$target" ] && cmp -s "$APPIMAGE_SRC" "$target"; then
  note "$target: already in place"
else
  run install -m 0755 "$APPIMAGE_SRC" "$target"
  note "$target (Atmos updates this file itself)"
fi

# ── 3. atmos-setup ───────────────────────────────────────────────────────
say "3. atmos-setup: the login screen, the keyring, NVIDIA, the sandbox"
setup=/usr/bin/atmos-setup
[ -x "$setup" ] || setup="$HERE/atmos-setup"   # a dry run before the package is in
if [ "$DRY" = 1 ] && [ ! -x /usr/bin/atmos-session ]; then
  note "would run atmos-setup once the package is in (atmos-setup --dry-run then says what it does)"
else
  ATMOS_FROM_INSTALL=1 "$setup" $([ "$DRY" = 1 ] && echo --dry-run)
fi

# dev-install.sh says what's next itself (log out, not restart).
[ -n "${ATMOS_DEV_INSTALL:-}" ] && exit 0
say "Done."
note "Restart the computer: it starts on Atmos's lock screen; your password opens Atmos (atmos-setup --login-screen: the login screen instead)."
note "Your keyboard layout is the system's (localectl); Settings → Hotkeys → Keyboard changes it."
note "Escape hatches: Ctrl+Alt+F2 is a text console; F3 at the login screen picks Atmos on sway."
note "To undo: sudo pacman -R atmos-desktop, sudo systemctl disable greetd, and each <file>.atmos-backup put back."
