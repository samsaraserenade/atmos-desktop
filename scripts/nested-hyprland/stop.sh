#!/bin/bash
# Ends every nested Hyprland started from here, and its test windows: matched by their own command lines, which name
# this folder, never the session's own Hyprland (nor a shell that merely mentions these files).
HERE="$(cd "$(dirname "$0")" && pwd)"
pkill -f -- "--no-sandbox $HERE/wins.cjs" 2>/dev/null
pkill -f -- "Hyprland --config $HERE/" 2>/dev/null
sleep 1
