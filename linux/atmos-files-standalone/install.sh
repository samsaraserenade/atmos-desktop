#!/usr/bin/env bash
# Install the standalone Atmos Files launcher, runner and desktop integration
# under $HOME. It only copies files; see README.md for the commands that
# select Atmos Files as the file manager and enable the update timer.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
BIN_DIR="$HOME/.local/bin"
BIN="$BIN_DIR/atmos-files"
DATA_DIR="$DATA_HOME/atmos-files"
APP_DIR="$DATA_HOME/applications"
DBUS_DIR="$DATA_HOME/dbus-1/services"
ICON_DIR="$DATA_HOME/icons/hicolor/scalable/apps"
ICON="$ICON_DIR/atmos-files.svg"
SYSTEMD_DIR="$CONFIG_HOME/systemd/user"

render() {
  sed -e "s|@BIN@|$BIN|g" -e "s|@DATA_DIR@|$DATA_DIR|g" -e "s|@ICON@|$ICON|g" "$1"
}

install -d "$BIN_DIR" "$DATA_DIR/patches" "$APP_DIR" "$DBUS_DIR" "$ICON_DIR" "$SYSTEMD_DIR"
install -m 0755 "$ROOT/atmos-files" "$BIN"
install -m 0644 "$ROOT/files-standalone.js" "$DATA_DIR/files-standalone.js"
install -m 0755 "$ROOT/filemanager1-dbus.py" "$DATA_DIR/filemanager1-dbus.py"
install -m 0644 "$ROOT/atmos-files-icon.png" "$DATA_DIR/atmos-files-icon.png"
install -m 0755 "$ROOT/patch-files-app.py" "$ROOT/patch-files-open.py" "$ROOT/patch-files-terminal.py" "$DATA_DIR/"
install -m 0644 "$ROOT/patches/atmos-bitlocker.patch" "$DATA_DIR/patches/atmos-bitlocker.patch"
install -m 0644 "$ROOT/atmos-files.svg" "$ICON"

render "$ROOT/templates/atmos-files.desktop.in" > "$APP_DIR/atmos-files.desktop"
render "$ROOT/templates/org.freedesktop.FileManager1.service.in" > "$DBUS_DIR/org.freedesktop.FileManager1.service"
render "$ROOT/templates/atmos-files-update.service.in" > "$SYSTEMD_DIR/atmos-files-update.service"
install -m 0644 "$ROOT/templates/atmos-files-update.timer" "$SYSTEMD_DIR/atmos-files-update.timer"

printf 'Atmos Files files installed under %s and %s.\n' "$HOME" "$DATA_DIR"
printf 'Next:\n'
printf '  systemctl --user daemon-reload\n'
printf '  systemctl --user enable --now atmos-files-update.timer\n'
printf '  update-desktop-database %s 2>/dev/null || true\n' "$APP_DIR"
printf '  kbuildsycoca6 --noincremental 2>/dev/null || true\n'
printf '  xdg-mime default atmos-files.desktop inode/directory\n'
printf '  %s update --force\n' "$BIN"
