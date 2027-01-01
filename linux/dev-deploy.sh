#!/usr/bin/env bash
# This working tree's Atmos, ready for your session without a password:
#
#   ./linux/dev-deploy.sh --on    once: names the folder in /etc/atmos/dev-app (sudo asks for your password)
#   ./linux/dev-deploy.sh         builds Atmos and puts it there; `atmos reload` starts it, or your next login does
#   ./linux/dev-deploy.sh --off   back to the installed one, and the folder gone
#
# Only Atmos itself. The session's files (hyprland.lua, atmos-run…) and the compositor are the package's: when they've
# changed, this stops and says to run dev-install.sh. What runs when is atmos-run's to say (pick_app).
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
FOLDER=${ATMOS_DEV_FOLDER:-$HOME/.local/share/atmos-app}
CONF=/etc/atmos/dev-app
die() { printf '%s\n' "$*" >&2; exit 1; }
[ "$(id -u)" != 0 ] || die "Run it as yourself, not root."

case "${1:-}" in
  --on)
    printf '%s\n' "$FOLDER/current" | sudo install -D -o root -g root -m 644 /dev/stdin "$CONF"
    echo "On. ./linux/dev-deploy.sh puts a build there."; exit 0 ;;
  --off)
    sudo rm -f "$CONF"
    # The one running is left until the next start: its files are open.
    running=$(readlink -f "/proc/$(pgrep -o -u "$(id -u)" -f "^$FOLDER/builds/" || echo none)/exe" 2>/dev/null || true)
    if [ -n "$running" ]; then echo "Off from the next start. Then: rm -r $FOLDER"; else rm -rf "$FOLDER"; echo "Off."; fi
    exit 0 ;;
  '') ;;
  *) die "usage: ./linux/dev-deploy.sh [--on|--off]" ;;
esac

cd "$ROOT"
[ -f "$CONF" ] || die "Not on yet: ./linux/dev-deploy.sh --on"
changed=()
# What they do, without their comment lines: a comment reworded isn't worth a password.
says() { grep -vE '^[[:space:]]*(--|#)' "$1"; }
for pair in hyprland.lua:/usr/share/atmos/hyprland.lua programs/atmos-session:/usr/bin/atmos-session \
            programs/atmos-run:/usr/bin/atmos-run; do
  cmp -s <(says "linux/${pair%%:*}") <(says "${pair#*:}" 2>/dev/null) || changed+=("$(basename "${pair%%:*}")")
done
[ "$(cat /usr/lib/atmos/compositor/.atmos-source 2>/dev/null)" = "$(compositor/build.sh --source-sum)" ] || changed+=(compositor)
[ "${#changed[@]}" = 0 ] || die "Changed since it was installed: ${changed[*]}. Run ./linux/dev-install.sh for those."

npm run -s build:linux >/dev/null || die "Atmos didn't build: npm run build:linux"
build="$FOLDER/builds/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$FOLDER/builds"
cp -a --reflink=auto dist/linux-unpacked "$build.part"
touch "$build.part/atmos" # newer than the installed one, which is how atmos-run chooses
mv "$build.part" "$build"
ln -sfn "$build" "$FOLDER/current.new"
mv -T "$FOLDER/current.new" "$FOLDER/current" # in one step: never a moment without one

# Older builds go, but not one that's running.
for old in "$FOLDER"/builds/*; do
  [ "$old" = "$build" ] && continue
  pgrep -u "$(id -u)" -f "^$old/" >/dev/null || rm -rf "$old"
done
echo "Ready: atmos reload"
