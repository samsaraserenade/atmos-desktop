#!/bin/bash
# A nested Atmos compositor (a window on your desktop), the build in compositor/build/prefix (compositor/build.sh),
# and three test windows in it.
#   scripts/nested-hyprland/run.sh [name]
# Says whether it lived; its instance in $NEST_OUT/current, for `HYPRLAND_INSTANCE_SIGNATURE=$(cat …) hyprctl eval …`
# and `WAYLAND_DISPLAY=$(cat $NEST_OUT/socket) grim out.png`. Its crash reports land in $NEST_OUT/cache/hyprland.
# Environment: NEST_OUT (default /tmp/atmos-nest), NEST_PARENT (the session's socket, default wayland-1),
# NEST_CONFIG (default session.lua here), NEST_HYPRLAND (the compositor, default the build in compositor/build/prefix),
# ATMOS_BARS_WITHOUT (passed on: "keep", "zoom" or "all" held back).
# Needs the real session's Wayland display: it can't start under a headless sway ("no allocator available").
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
COMPOSITOR="${NEST_HYPRLAND:-$REPO/compositor/build/prefix/bin/Hyprland}"
[ -x "$COMPOSITOR" ] || { echo "no compositor at $COMPOSITOR: compositor/build.sh"; exit 1; }
NAME="${1:-try}"
OUT="${NEST_OUT:-/tmp/atmos-nest}"
RUNTIME="/run/user/$(id -u)"
# The test windows (wins.cjs): three still ones, unless TRY_WINDOWS says otherwise ("moving": true: one that draws every frame).
DEFAULT_WINDOWS='[{"title":"Desk","w":1200,"h":680,"colour":"#223"},{"title":"A","w":500,"h":340,"colour":"#b33"},{"title":"B","w":420,"h":300,"colour":"#3a6"}]'
mkdir -p "$OUT/cache/hyprland"
"$HERE/stop.sh" >/dev/null 2>&1
before=$(ls "$RUNTIME/hypr/" 2>/dev/null)
socksBefore=$(ls "$RUNTIME" | grep -E '^wayland-[0-9]+$')
env -u HYPRLAND_INSTANCE_SIGNATURE -u DISPLAY WAYLAND_DISPLAY="${NEST_PARENT:-wayland-1}" XDG_RUNTIME_DIR="$RUNTIME" XDG_CACHE_HOME="$OUT/cache" \
  setsid "$COMPOSITOR" --config "$HERE/${NEST_CONFIG:-session.lua}" > "$OUT/hypr-$NAME.out" 2>&1 < /dev/null &
HPID=$!
sock=""
for _ in $(seq 40); do sock=$(comm -13 <(echo "$socksBefore") <(ls "$RUNTIME" | grep -E '^wayland-[0-9]+$') | head -1); [ -n "$sock" ] && break; sleep 0.1; done
sleep 1.5
sig=$(comm -13 <(echo "$before") <(ls "$RUNTIME/hypr/") | head -1)
[ -z "$sock" ] || [ -z "$sig" ] && { echo "DIED at start ($NAME): see $OUT/hypr-$NAME.out"; exit 1; }
echo "$sig" > "$OUT/current"; echo "$sock" > "$OUT/socket"
env -u DISPLAY WAYLAND_DISPLAY="$sock" XDG_RUNTIME_DIR="$RUNTIME" \
  TRY_WINDOWS="${TRY_WINDOWS:-$DEFAULT_WINDOWS}" \
  setsid "$REPO/node_modules/.bin/electron" --ozone-platform=wayland --no-sandbox "$HERE/wins.cjs" > "$OUT/wins-$NAME.out" 2>&1 < /dev/null &
sleep 5
if kill -0 "$HPID" 2>/dev/null; then echo "ALIVE ($NAME): instance $sig on $sock"; else echo "DIED ($NAME): crash report in $OUT/cache/hyprland"; exit 1; fi
