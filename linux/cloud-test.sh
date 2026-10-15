#!/usr/bin/env bash
# The Atmos session, tested where there is no GPU (a cloud container): sway
# headless with its software renderer, started by atmos-session with
# sway.conf, which runs atmos-run, which runs a built AppImage, as at login.
# Hyprland can't run without a GPU (its backend needs one to allocate), so
# this is the fallback compositor; hyprland.lua is checked with
# "Hyprland --verify-config" only.
#
#   linux/cloud-test.sh dist/Atmos-<version>.AppImage <outDir>
#
# Needs sway, swaymsg, grim, wtype and dbus-run-session (e.g. "nix profile install nixpkgs#sway nixpkgs#grim nixpkgs#wtype"), and
# playwright-core in node_modules. Runs as root (Atmos gets --no-sandbox, so
# it opens no web pages: chromium-sandbox.cjs; none are loaded here).
# Reports to <outDir>/session-test.log, with screenshots.
#
# Keys go in through the compositor with wtype, which makes up its own key
# codes: a key matched by its physical position (Ctrl+`, code Backquote)
# arrives as another key and can't be checked here; one matched by what it
# types (Alt+\) can. What Atmos shows is read from its page over CDP.
set -u
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
IMAGE=$(realpath "$1"); OUT=$(realpath -m "$2"); mkdir -p "$OUT"
T=$(mktemp -d /tmp/atmos-session-test-XXXX)
export HOME=$T/home XDG_CONFIG_HOME=$T/home/.config XDG_RUNTIME_DIR=$T/run
mkdir -p "$HOME/.local/share/atmos" "$XDG_RUNTIME_DIR"; chmod 700 "$XDG_RUNTIME_DIR"
cp "$IMAGE" "$HOME/.local/share/atmos/Atmos.AppImage"; chmod +x "$HOME/.local/share/atmos/Atmos.AppImage"
# The session's sway.conf, pointed at this checkout's atmos-run (root here: --no-sandbox).
sed -e "s#exec /usr/bin/atmos-run#exec $REPO/linux/atmos-run --no-sandbox --remote-debugging-port=9222#" "$REPO/linux/sway.conf" > "$T/sway.conf"
echo 'output HEADLESS-1 resolution 1280x800' >> "$T/sway.conf"
log() { echo "[$(date +%T)] $*" | tee -a "$OUT/session-test.log"; }
# Past the first start, as "Just Atmos Browser" leaves it (this container
# can't reach the release to download extensions).
mkdir -p "$XDG_CONFIG_HOME/atmos"
echo '{"format":1,"done":true,"how":"skipped","at":"2026-10-06T00:00:00.000Z"}' > "$XDG_CONFIG_HOME/atmos/extension-setup.json"

export WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1 APPIMAGE_EXTRACT_AND_RUN=1
export ATMOS_COMPOSITOR=sway ATMOS_SWAY_CONFIG=$T/sway.conf
/usr/bin/dbus-run-session --config-file=/usr/share/dbus-1/session.conf -- bash "$REPO/linux/atmos-session" > "$T/session.log" 2>&1 &
SESSION=$!
log "session started (pid $SESSION)"

sock() { for f in "$XDG_RUNTIME_DIR"/sway-ipc.*.sock; do [ -S "$f" ] && echo "$f" && return; done; }
for _ in $(seq 1 100); do [ -n "$(sock)" ] && break; sleep 0.2; done
SWAYSOCK=$(sock); export SWAYSOCK
for f in "$XDG_RUNTIME_DIR"/wayland-[0-9]; do [ -S "$f" ] && WAYLAND_DISPLAY=$(basename "$f") && export WAYLAND_DISPLAY && break; done
log "sway up: $SWAYSOCK $WAYLAND_DISPLAY"

atmos_node() { swaymsg -t get_tree 2>>"$OUT/swaymsg.err" | python3 -c '
import json,sys
def walk(n):
    yield n
    for k in ("nodes","floating_nodes"):
        for c in n.get(k,[]): yield from walk(c)
t=json.load(sys.stdin)
for n in walk(t):
    if n.get("app_id")=="atmos" or (n.get("window_properties") or {}).get("class")=="atmos":
        print(json.dumps({"app_id":n.get("app_id"),"title":n.get("name"),"fullscreen":n.get("fullscreen_mode"),"rect":n.get("rect"),"floating":n.get("type")=="floating_con","pid":n.get("pid"),"shell":n.get("shell")}))
'; }
wait_for_window() {
  for _ in $(seq 1 300); do
    w=$(atmos_node | grep '"title": "ATMOS"' | head -1)
    [ -n "$w" ] && echo "$w" && return 0
    sleep 0.2
  done
  return 1
}
shot() { grim "$OUT/$1.png" && log "screenshot $1"; }

W=$(wait_for_window) || { log "FAIL: no Atmos window"; cat "$T/session.log" | tail -40 >> "$OUT/session-test.log"; kill $SESSION; exit 1; }
log "window: $W"
sleep 14   # first start: boot, the picker
shot 01-atmos-session
atmos_node > "$OUT/windows.json"
log "all Atmos windows: $(cat "$OUT/windows.json" | tr '\n' ' ')"
if echo "$W" | grep -q '"fullscreen": 1'; then log "ok   Atmos's window is fullscreen"; else log "FAIL Atmos's window isn't fullscreen"; fi
if echo "$W" | grep -q '"shell": "xdg_shell"'; then log "ok   a Wayland client (xdg_shell), not XWayland"; else log "FAIL not a native Wayland client: $W"; fi

# Atmos's keys through the compositor, as a keyboard sends them: one wtype
# (each run uploads its own keymap, and Chromium can drop a key as a new one
# arrives). What Atmos shows is read from its page over CDP (port 9222).
state() { node "$REPO/linux/cloud-test-state.cjs" 9222; }
log "before the keys: $(state)"
# A first key that may be lost while wtype's keymap arrives (Shift alone does nothing).
wtype -s 1000 -k Shift_L -s 1500 -M ctrl -k grave -m ctrl -s 9000 -M ctrl -k grave -m ctrl -s 9000 -M alt -k backslash -m alt -s 9000 -k Escape -s 1000 &
KEYS=$!
sleep 7; log "after Ctrl+\`: $(state)"; shot 02-ctrl-grave-settings
sleep 9; log "after Ctrl+\` again (closes Settings): $(state)"
sleep 9; log "after Alt+\\: $(state)"; shot 03-alt-backslash-command-bar
wait $KEYS; sleep 3; log "after Esc: $(state)"

# A crash: atmos-run starts it again.
PID=$(echo "$W" | python3 -c 'import json,sys; print(json.load(sys.stdin)["pid"])')
log "crash: SIGKILL to Atmos (pid $PID)"
kill -9 "$PID"
sleep 3
if W2=$(wait_for_window); then log "ok   started again after a crash: $W2"; else log "FAIL not started again after a crash"; fi
sleep 10
shot 04-after-crash

# Closing Atmos (the compositor asks it to close): it quits with 0 and the session ends.
log "closing Atmos (swaymsg kill)"
swaymsg '[app_id="^atmos$" title="^ATMOS$"] kill' > /dev/null
for _ in $(seq 1 100); do kill -0 $SESSION 2>/dev/null || break; sleep 0.2; done
if kill -0 $SESSION 2>/dev/null; then log "FAIL the session is still running after Atmos quit"; kill $SESSION; else log "ok   Atmos quit, and the session ended"; fi
grep -i "atmos-run\|error\|\[main\]\|no keyring" "$T/session.log" | grep -v "dbus\|dconf" | head -30 > "$OUT/session-excerpt.log"
cp "$T/session.log" "$OUT/session-full.log"
rm -rf "$T"
