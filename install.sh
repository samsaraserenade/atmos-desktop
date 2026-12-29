#!/usr/bin/env bash
# Atmos, installed: the desktop on Arch Linux, from its newest release.
#
#   curl -fsSL https://atmos.you/install | bash
#
# (atmos.you/install is a copy of this file, and so is /usr/lib/atmos/install.sh,
# which Update in Settings runs. Options after `bash -s --`:
# curl -fsSL https://atmos.you/install | bash -s -- --dry-run. Or save it
# first: curl -fsSL https://atmos.you/install -o install.sh, then the
# commands below.)
#
# It checks the computer, asks which browser you want, says what it is about to do
# (d shows all of it), and does it only once you press Enter. It never touches disks,
# partitions, the bootloader or your files; each system file it replaces is
# kept beside it as <file>.atmos-backup (atmos-setup). Run it again to
# update or repair: what is already done is skipped. An update sets up nothing
# where Atmos isn't what the computer starts with (you put in the package
# alone, or went back to your own login screen): it changes the package only.
#
#   bash install.sh              check, choose, install
#   bash install.sh --dry-run    check, choose, and show all of it; change nothing
#   bash install.sh --demo       the whole of it played, on a made-up
#                                computer: no network, no sudo, no changes
#   bash install.sh --yes        no questions: the recommended answers
#                                (with --login-screen, --browser <name|none>)
#
#   --login-screen        when the computer starts, the login screen and not
#                         Atmos's lock screen
#   --browser <name>      firefox, chromium or none
#   --release <tag>       another release than the newest (v2.0.25 or later)
#   --package <file>      an atmos-desktop package already downloaded
#   --plain               no colour, no moving parts
#
# What it runs, in order: the package downloaded and checked; sudo pacman -Syu
# with that package in it (it brings Atmos's compositor, greetd, PipeWire and
# the rest; with it the sound card's firmware, where it needs one); atmos-setup; and sudo pacman -S <the browser>, if you chose one.
# All of it is written to
# ~/.local/state/atmos/install.log. (From a clone of Atmos's source,
# linux/install.sh builds the package itself instead of downloading it.)
set -uo pipefail
shopt -s extglob

REPO=https://github.com/samsaraserenade/atmos-desktop
RELEASE=${ATMOS_RELEASE:-desktop-latest}
PACKAGE_FILE=atmos-desktop-x86_64.pkg.tar.zst
# Atmos's public key (core/trusted-keys.json): it signs each release's list of checksums.
RELEASE_KEY=MCowBQYDK2VwAyEAg4LLhaVwNQP+D52BhDLp2d7FYoAZWq1edC2rmeKqxeE=
# No release before this one is taken as the newest: an old one, put back with its own signature, is still Atmos's.
OLDEST=2.0.25
NEED_MB=3000

MODE=install YES=0 PLAIN=0 BOOT= BROWSER= LOCAL_PACKAGE=
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) MODE=dry ;;
    --demo) MODE=demo ;;
    --yes|-y) YES=1 ;;
    --plain) PLAIN=1 ;;
    --login-screen) BOOT=login ;;
    --lock-screen) BOOT=lock ;;
    --browser) BROWSER=${2:-}; shift ;;
    --release) RELEASE=${2:-}; shift ;;
    --package) LOCAL_PACKAGE=${2:-}; shift ;;
    -h|--help) sed -n '2,/^set -/{/^#/p}' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) printf 'install.sh: unknown option %s (--help lists them)\n' "$1" >&2; exit 2 ;;
  esac
  shift
done
case "$BROWSER" in ''|firefox|chromium|none) ;; *) printf 'install.sh: --browser is firefox, chromium or none\n' >&2; exit 2 ;; esac
BASE="$REPO/releases/download/$RELEASE"

# ── The terminal ─────────────────────────────────────────────────────────
# Keys come from the terminal itself, so the script can also arrive on a pipe.
if [ "$YES" = 0 ]; then
  if ! { exec 3</dev/tty; } 2>/dev/null; then
    printf 'install.sh: no terminal to ask in. Run it in one, or with --yes.\n' >&2; exit 1
  fi
fi
[ -t 1 ] || PLAIN=1
[ -n "${NO_COLOR:-}" ] && PLAIN=1
COLS=$(tput cols 2>/dev/null || echo 80) LINES=$(tput lines 2>/dev/null || echo 0); [ "$COLS" -gt 76 ] && COLS=76; [ "$COLS" -lt 40 ] && COLS=40
# One screen, a page at a time, where somebody is there to see it and it fits; else line by line.
ROOM=0; [ "$PLAIN" = 0 ] && [ "$YES" = 0 ] && [ "$COLS" -ge 60 ] && [ "$LINES" -ge 24 ] && ROOM=1

# The Linux console (a fresh Arch install) has few glyphs: plain ones there.
FANCY=0
if [ "$PLAIN" = 0 ] && [ "${TERM:-linux}" != linux ] && [ "$(locale charmap 2>/dev/null)" = UTF-8 ]; then FANCY=1; fi
if [ "$FANCY" = 1 ]; then
  G_OK='✓' G_WARN='!' G_BAD='✗' G_DOT='·' G_AT='›' G_RULE='─' G_FULL='━' G_EMPTY='─'
  SPIN=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏)
else
  G_OK='+' G_WARN='!' G_BAD='x' G_DOT='-' G_AT='>' G_RULE='-' G_FULL='#' G_EMPTY='.'
  SPIN=('|' '/' '-' '\')
fi
if [ "$PLAIN" = 1 ]; then
  C_RESET= C_BOLD= C_DIM= C_ACCENT= C_OK= C_WARN= C_BAD=
elif [ "${COLORTERM:-}" = truecolor ] || [ "${COLORTERM:-}" = 24bit ]; then
  C_RESET=$'\033[0m' C_BOLD=$'\033[1m' C_DIM=$'\033[38;2;122;130;146m'
  C_ACCENT=$'\033[38;2;134;178;255m' C_OK=$'\033[38;2;128;210;160m'
  C_WARN=$'\033[38;2;238;190;110m' C_BAD=$'\033[38;2;240;122;122m'
else
  C_RESET=$'\033[0m' C_BOLD=$'\033[1m' C_DIM=$'\033[2m'
  C_ACCENT=$'\033[36m' C_OK=$'\033[32m' C_WARN=$'\033[33m' C_BAD=$'\033[31m'
fi

cursor() { [ "$PLAIN" = 1 ] || printf '\033[?25%s' "$1"; }   # cursor h | l
KEEPALIVE= WORK= DOWNLOADING= STEP=
cleanup() {
  wide; cursor h
  [ -n "$KEEPALIVE" ] && kill "$KEEPALIVE" 2>/dev/null
  [ -n "$WORK" ] && rm -rf "$WORK"
  return 0
}
trap cleanup EXIT
# Ctrl+C: a download is dropped; a step under way (pacman, the initramfs) is let finish, never cut in half.
stopped() {
  trap '' INT TERM
  wide
  [ -n "$DOWNLOADING" ] && kill "$DOWNLOADING" 2>/dev/null
  if [ -n "$STEP" ] && kill -0 "$STEP" 2>/dev/null; then printf '\n\n  Stopping once this step is done.\n'; while kill -0 "$STEP" 2>/dev/null; do nap 0.2; done; fi
  printf '\n\n  Stopped.%s\n' "${STOPPED_NOTE:- Nothing was changed.}"; exit 130
}
trap stopped INT TERM
# The terminal closed (its window, or Atmos itself): before anything is changed, that's leaving. Once pacman has
# begun, the install goes on without it, unasked, what it says going to the log, and nothing restarts.
CHANGING=0 HUNG=0
hung() {
  trap '' HUP
  [ "$CHANGING" = 1 ] || { [ -n "$DOWNLOADING" ] && kill "$DOWNLOADING" 2>/dev/null; exit 129; }
  HUNG=1 YES=1 PLAIN=1 SCREEN=0
  exec >>"$LOG" 2>&1
  printf '\nThe terminal was closed; carrying on without it.\n'
}
trap hung HUP

# ── Drawing ──────────────────────────────────────────────────────────────
repeat() { local out= i; for ((i = 0; i < $2; i++)); do out+=$1; done; printf '%s' "$out"; }
# $1 padded with spaces to $2 characters (never by printf's width: it counts bytes).
pad() { local n=$(( $2 - ${#1} )); [ "$n" -lt 0 ] && n=0; printf '%s%*s' "$1" "$n" ''; }
clock() { printf '%d:%02d' $(( $1 / 60 )) $(( $1 % 60 )); }
# nap <seconds>: bash's own wait, on a pipe nothing is written to. Not sleep: while pacman replaces glibc, no program
# starts, and the spinner filled the screen with its errors.
exec {NAP}<> <(:)
nap() { read -r -t "$1" -u "$NAP" _ || true; }
pause() { [ "$PLAIN" = 1 ] || [ "$YES" = 1 ] || sleep "$1"; }
# Every line starts with IN; WIPE starts the line again.
SCREEN=0 IN='  ' WIPE=; [ "$PLAIN" = 0 ] && WIPE=$'\r\033[2K'
# Text wrapped to the window, each line behind $1.
wrap() {
  local lead=$1 bare; shift
  bare=${lead//$'\033'\[*([0-9;])m/}   # the lead as wide as it shows, colour apart
  printf '%s\n' "$*" | fold -s -w $(( COLS - ${#bare} - 4 )) | sed "s/^/$IN$lead/; s/ *$//"
}
say() { printf '%s%s\n' "$IN" "$*"; }

# The screen of its own, put up and taken down: what was in the terminal is there again after.
narrow() { [ "$ROOM" = 1 ] && [ "$SCREEN" = 0 ] && { SCREEN=1; printf '\033[?1049h'; }; }
wide() {
  [ "$SCREEN" = 1 ] || return 0
  SCREEN=0; printf '\033[?1049l'; [ "${TERM:-linux}" = linux ] && printf '\033[2J\033[H'
}
# page "Title" ["words"]: the screen again, or the next heading.
page() {
  [ "$SCREEN" = 1 ] && printf '\033[2J\033[H'
  printf '\n'
  say "$C_BOLD$1$C_RESET"
  [ -n "${2:-}" ] && say "$C_DIM$2$C_RESET"
  case "$MODE" in demo) say "${C_WARN}A demonstration: nothing is changed.$C_RESET" ;; dry) say "${C_WARN}A dry run: nothing is changed.$C_RESET" ;; esac
  printf '\n'
}
# A finished line: mark, name, detail.   row ok|warn|bad|info "Name" "detail"
row() {
  local mark colour
  case "$1" in ok) mark=$G_OK colour=$C_OK ;; warn) mark=$G_WARN colour=$C_WARN ;; bad) mark=$G_BAD colour=$C_BAD ;; *) mark=$G_DOT colour=$C_DIM ;; esac
  local name=20
  local room=$(( COLS - name - 8 )) detail=$3
  [ "${#detail}" -gt "$room" ] && detail="${detail:0:$(( room - 3 ))}..."
  printf '%s%s%s%s%s  %s  %s%s\n' "$WIPE" "$IN" "$colour" "$mark" "$C_RESET" "$(pad "$2" "$name")" "$C_DIM" "$detail$C_RESET"
}
hint() { wrap "   ${C_DIM}" "$*"; printf '%s' "$C_RESET"; }
key() { # key VAR: one key press, named: up down enter quit or itself
  local _k _rest
  IFS= read -rsn1 _k <&3 || _k=q
  if [ "$_k" = $'\033' ]; then IFS= read -rsn2 -t 0.05 _rest <&3 || _rest=; _k+=$_rest; fi
  case "$_k" in
    $'\033[A'|k) printf -v "$1" up ;; $'\033[B'|j) printf -v "$1" down ;;
    '') printf -v "$1" enter ;; q|Q|$'\033') printf -v "$1" quit ;; *) printf -v "$1" %s "$_k" ;;
  esac
}
# keys "Enter|install" …: what can be pressed.
keys() { local k wide=7; for k in "$@"; do k=${k%%|*}; [ "${#k}" -ge "$wide" ] && wide=$((${#k} + 2)); done; printf '\n'; for k in "$@"; do say "$C_BOLD$C_ACCENT$(pad "${k%%|*}" "$wide")$C_RESET${k#*|}"; done; }
carry_on() { [ "$YES" = 1 ] && return; local k; keys "Enter|go on" "q|leave"; while :; do key k; case "$k" in enter) return ;; quit) leave ;; esac; done; }
leave() { wide; printf '\n  Left. Nothing was changed.\n\n'; exit 0; }

# choose VAR "Question" "value|Label|What it means" ...   (the first is the recommended one)
choose() {
  local var=$1 question=$2; shift 2
  local options=("$@") at=0 n=$# i value label about k
  if [ "$YES" = 1 ]; then
    IFS='|' read -r value label about <<<"${options[0]}"
    printf -v "$var" %s "$value"; row ok "$question" "$label"; return
  fi
  page "$question"
  local drawn=0 deep=$((COLS < 60 ? 3 : 2))
  while :; do
    [ "$drawn" -gt 0 ] && [ "$PLAIN" = 0 ] && printf '\033[%dA' "$drawn"
    for i in "${!options[@]}"; do
      IFS='|' read -r value label about <<<"${options[$i]}"
      if [ "$i" -eq "$at" ]; then printf '%s%s%s%s %s%s\n' "$WIPE" "$IN" "$C_ACCENT" "$G_AT" "$C_BOLD$label" "$C_RESET"
      else printf '%s%s  %s%s%s\n' "$WIPE" "$IN" "$C_DIM" "$label" "$C_RESET"; fi
    done
    IFS='|' read -r value label about <<<"${options[$at]}"
    # The meaning of the one under the pointer, always as many lines so nothing jumps.
    local lines; mapfile -t lines < <(IN=; wrap '' "$about")
    printf '\n'
    for ((i = 0; i < deep; i++)); do printf '%s%s%s%s%s\n' "$WIPE" "$IN" "$C_DIM" "${lines[$i]:-}" "$C_RESET"; done
    drawn=$((n + 4 + deep)); keys "Up/down|move" "Enter|choose"
    key k
    case "$k" in
      up) at=$(( (at + n - 1) % n )) ;; down) at=$(( (at + 1) % n )) ;;
      [1-9]) [ "$k" -le "$n" ] && at=$((k - 1)) ;;
      enter) break ;; quit) leave ;;
    esac
  done
  printf -v "$var" %s "$value"
}

# There from before Atmos goes in until atmos-setup is through (which deletes it).
SETUP_DUE="$HOME/.local/state/atmos/setup-due"

# ── 1. Check ─────────────────────────────────────────────────────────────
BLOCKED=0 WARNED=0
VERSION= SIZE_BYTES=0 OLD_DM= HAS_BROWSER= UPDATING= KEEP=0 NVIDIA=0 SOUND_FIRMWARE=
checking() { [ "$PLAIN" = 1 ] || printf '%s%s%s%s%s  %s' "$WIPE" "$IN" "$C_ACCENT" "${SPIN[0]}" "$C_RESET" "$1"; pause 0.12; }
SAID=   # what the one screen said of them, to say again once it's gone
told() { row "$1" "$2" "$3"; local line; for line in "${@:4}"; do hint "$line"; done; }
result() { # result ok|warn|bad|info "Name" "detail" ["what to do" ...]
  told "$@"
  if [ "$SCREEN" = 1 ]; then case "$1" in bad|warn) SAID+=$(WIPE=; told "$@")$'\n' ;; esac; fi
  [ "$1" = bad ] && BLOCKED=$((BLOCKED + 1)); [ "$1" = warn ] && WARNED=$((WARNED + 1))
}

check_all() {
  local name id like free model vendors v dm virt lang keys zone

  checking "The system"
  if [ -f /etc/arch-release ]; then result ok "Arch Linux" "kernel $(uname -r), $(uname -m)"
  else
    id=$(. /etc/os-release 2>/dev/null; echo "${NAME:-this system}"); like=$(. /etc/os-release 2>/dev/null; echo "${ID_LIKE:-}")
    case " $like " in
      *" arch "*) result warn "Arch Linux" "$id, made from Arch: untried" "Atmos is made and tried on Arch itself. It may well work here; if a package can't be found, that is why." ;;
      *) result bad "Arch Linux" "this is $id" "Atmos installs on Arch Linux: it is a package for pacman. Install Arch with archinstall (no desktop profile), then run this there." ;;
    esac
  fi
  [ "$(uname -m)" = x86_64 ] || result bad "Processor" "$(uname -m)" "Atmos is built for x86_64 only."

  checking "You"
  name=$(id -un)
  if [ "$(id -u)" = 0 ]; then result bad "You" "root" "Run it as yourself, not root: Atmos is set up for the person who runs this, and it asks for your password where it needs it."
  elif ! command -v sudo >/dev/null; then result bad "You" "$name, without sudo" "As root: pacman -S sudo, and let your user use it (the wheel group, in visudo). Then run this again."
  elif id -nG | grep -qw wheel || sudo -n true 2>/dev/null; then result ok "You" "$name, with sudo"
  else result warn "You" "$name, perhaps without sudo" "You aren't in the wheel group. If sudo refuses your password, add yourself as root: usermod -aG wheel $name"; fi

  checking "Language"
  lang=$(. /etc/locale.conf 2>/dev/null; echo "${LANG:-}"); keys=$(. /etc/vconsole.conf 2>/dev/null; echo "${KEYMAP:-us}"); zone=$(readlink /etc/localtime || echo UTC)
  result ok "Language" "${lang%%.*}${lang:+, }$keys keyboard, ${zone##*zoneinfo/}"

  checking "Network"
  if systemctl is-active NetworkManager.service >/dev/null 2>&1; then result ok "Network" "NetworkManager"
  else result info "Network" "not NetworkManager" "It works as it is, but Atmos's Wi-Fi settings need NetworkManager."; fi

  checking "The release"
  if [ -n "$LOCAL_PACKAGE" ]; then
    if [ -f "$LOCAL_PACKAGE" ]; then SIZE_BYTES=$(stat -c %s "$LOCAL_PACKAGE"); result ok "The release" "$(basename "$LOCAL_PACKAGE"), $((SIZE_BYTES / 1048576)) MB, from this computer"
    else result bad "The release" "no file at $LOCAL_PACKAGE"; fi
  elif ! command -v curl >/dev/null; then result bad "The release" "curl is missing" "sudo pacman -S curl, then run this again."
  else
    VERSION=$(curl -fsSL --max-time 15 "$BASE/index.json" 2>/dev/null | sed -n '/"core"/,/}/s/.*"version": *"\([^"]*\)".*/\1/p' | head -n 1)
    SIZE_BYTES=$(curl -fsSIL --max-time 15 "$BASE/$PACKAGE_FILE" 2>/dev/null | tr -d '\r' | awk 'tolower($1) == "content-length:" { n = $2 } END { print n + 0 }')
    if [ "${SIZE_BYTES:-0}" -gt 1000000 ]; then result ok "The release" "Atmos ${VERSION:-($RELEASE)}, $((SIZE_BYTES / 1048576)) MB, reachable"
    else SIZE_BYTES=0; result bad "The release" "can't be reached" "$BASE/$PACKAGE_FILE didn't answer. Check the network (ping archlinux.org; nmtui sets up Wi-Fi), then run this again."; fi
  fi

  checking "Room"
  free=$(df -Pm / 2>/dev/null | awk 'NR == 2 { print $4 }')
  if [ "${free:-0}" -ge "$NEED_MB" ]; then result ok "Room on the disk" "$((free / 1024)) GB free"
  else result bad "Room on the disk" "${free:-?} MB free" "Atmos and what it brings need about $((NEED_MB / 1000)) GB on /. Free some (sudo pacman -Sc empties pacman's cache), then run this again."; fi

  checking "Graphics"
  vendors=
  for v in /sys/class/drm/card*/device/vendor; do [ -r "$v" ] && vendors+=" $(cat "$v")"; done
  model=$(lspci 2>/dev/null | grep -iE 'vga|3d controller' | head -n 1 | sed 's/^[^:]*:[^:]*: //; s/ (rev .*//; s/.*\[\(.*\)\].*/\1/')
  case "$vendors" in *0x10de*) NVIDIA=1 ;; esac
  virt=$(systemd-detect-virt 2>/dev/null)   # prints none, and fails, on a real computer
  if [ -n "$virt" ] && [ "$virt" != none ]; then
    result warn "Graphics" "a virtual machine ($virt)" "Atmos's compositor needs 3D acceleration: in the machine's settings choose virtio graphics with OpenGL (3D) on. Without it the desktop may not start; Ctrl+Alt+F2 is still a console."
  elif [ "$NVIDIA" = 1 ]; then
    if [ -d /sys/module/nvidia ]; then result ok "Graphics" "${model:-NVIDIA}, NVIDIA's driver"
    elif [ -n "$(find /usr/lib/modules -name 'nvidia.ko*' -print -quit 2>/dev/null)" ]; then result ok "Graphics" "${model:-NVIDIA}, driver installed (loads at restart)"
    else NVIDIA=0; result warn "Graphics" "${model:-NVIDIA}, without NVIDIA's driver" "Best installed first. GTX 16 and RTX 20 on: sudo pacman -S nvidia-open. Older cards need another one: wiki.archlinux.org/title/NVIDIA. Without it your card stays on the driver it has."; fi
  elif [ -n "$vendors" ]; then result ok "Graphics" "${model:-a card the compositor drives itself}"
  else result warn "Graphics" "no card found" "Nothing in /sys/class/drm. If this computer has a screen, carry on; the compositor says so if it can't start."; fi

  checking "Sound"
  if pacman -Qq pulseaudio >/dev/null 2>&1; then
    result bad "Sound" "PulseAudio is installed" "Atmos uses PipeWire, and the two can't be installed together. Replace it yourself, answering yes when pacman asks to remove pulseaudio: sudo pacman -S pipewire-pulse. Then run this again."
  else
    # Many newer laptops' sound needs firmware of its own (archinstall brings it only with an audio server chosen, and asks the same).
    [ -d /sys/module/snd_sof ] && ! pacman -Qq sof-firmware >/dev/null 2>&1 && SOUND_FIRMWARE=sof-firmware
    if pacman -Qq pipewire >/dev/null 2>&1; then result ok "Sound" "PipeWire${SOUND_FIRMWARE:+, and firmware for this sound card with Atmos}"
    else result ok "Sound" "PipeWire comes with Atmos${SOUND_FIRMWARE:+, and firmware for this sound card}"; fi
  fi

  # Another program of the same name (a settings app for Omarchy has it): pacman won't put one's command over the other's.
  checking "Name"
  other=$(command -v atmos 2>/dev/null)
  if [ -e /usr/bin/atmos ]; then
    owner=$(pacman -Qqo /usr/bin/atmos 2>/dev/null)
    case "$owner" in
      atmos-desktop) ;;
      '') result bad "Name" "another atmos is here" "/usr/bin/atmos is a file no package put there, and Atmos's own command goes in its place. If you don't need it: sudo rm /usr/bin/atmos. Then run this again." ;;
      *) result bad "Name" "another atmos is here" "The package $owner has a command called atmos too, and only one can be installed. To have this one: sudo pacman -R $owner. Then run this again." ;;
    esac
  elif [ -n "$other" ]; then
    result warn "Name" "another atmos is here" "$other is another program called atmos: in a terminal, atmos will start that one and not this Atmos's command until it's removed."
  fi

  checking "Login screen"
  # As atmos-setup's login_screens: whichever claims display-manager.service, or ly's own, one for each console.
  for dm in "$(readlink /etc/systemd/system/display-manager.service 2>/dev/null)" /etc/systemd/system/multi-user.target.wants/ly@*.service; do
    dm=${dm##*/}; dm=${dm%.service}
    case "$dm" in ''|greetd|'ly@*') ;; *) OLD_DM=$dm ;; esac
  done
  pacman -Qq atmos-desktop >/dev/null 2>&1 && UPDATING=$(pacman -Q atmos-desktop | awk '{ print $2 }')
  # Atmos is here, but the login screen isn't its own: it was left so on purpose, unless setup is still due (an
  # install cut short) or you ask for it (--lock-screen, --login-screen).
  if [ -n "$UPDATING" ] && [ -z "$BOOT" ] && [ ! -e "$SETUP_DUE" ] \
    && ! { systemctl is-enabled greetd.service >/dev/null 2>&1 && grep -qs '^# greetd, set up by atmos-setup' /etc/greetd/config.toml; }; then KEEP=1; fi
  if [ "$KEEP" = 1 ]; then result ok "Login screen" "yours${OLD_DM:+, $OLD_DM}: it stays"
  elif [ -n "$OLD_DM" ]; then result ok "Login screen" "Atmos's, in place of $OLD_DM (kept, switched off)"
  elif systemctl is-enabled greetd.service >/dev/null 2>&1; then result ok "Login screen" "Atmos's, already"
  else result ok "Login screen" "comes with Atmos"; fi

  checking "Sandbox"
  if unshare -Ur true >/dev/null 2>&1; then result ok "Chromium's sandbox" "can run"
  else result warn "Chromium's sandbox" "can't start here" "Unprivileged user namespaces are off (as on linux-hardened), so Atmos would run without Chromium's sandbox and open no web pages. Atmos's setup says how to turn them on; nothing is changed for you."; fi

  [ -n "$UPDATING" ] && result info "Atmos" "${UPDATING%-*} is here: this updates or repairs it"
  for v in firefox chromium brave-bin google-chrome librewolf zen-browser-bin vivaldi; do pacman -Qq "$v" >/dev/null 2>&1 && HAS_BROWSER=$v && break; done
  return 0
}

demo_checks() {
  local rows=(
    "ok|Arch Linux|kernel 7.2.11-arch1-1, x86_64"
    "ok|You|ada, with sudo"
    "ok|Language|en_GB, uk keyboard, Europe/London"
    "ok|Network|NetworkManager"
    "ok|The release|Atmos 2.0.0, 131 MB, reachable"
    "ok|Room on the disk|212 GB free"
    "ok|Graphics|GeForce RTX 4070 SUPER, NVIDIA's driver"
    "ok|Sound|PipeWire comes with Atmos"
    "ok|Login screen|Atmos's, in place of sddm (kept, switched off)"
    "ok|Chromium's sandbox|can run"
  ) item kind name detail
  for item in "${rows[@]}"; do
    IFS='|' read -r kind name detail <<<"$item"
    checking "$name"; pause 0.1; result "$kind" "$name" "$detail"
  done
  VERSION=2.0.0 SIZE_BYTES=137363456 OLD_DM=sddm NVIDIA=1
}

# ── 4. Install: the steps ────────────────────────────────────────────────
LOG=
FAILED_AT=
# Where pacman has got to, from what it has written to the log since byte $1: ": 43 of 212, mesa".
moving() {
  tail -c "+$1" "$LOG" | awk '/^Packages \(/ { n = $2; gsub(/[()]/, "", n); n += 0; i = d = 0; w = "" }
    n && / downloading\.\.\.$/ { d++; w = "downloading" }
    n && /^(installing|upgrading|reinstalling|downgrading) / { i++; w = $2; sub(/\.\.\.$/, "", w) }
    END { if (n && w) { c = i ? i : d; printf ": %d of %d, %s", (c > n ? n : c), n, w } }'
}
# step "Doing" "Done" <command…>: the command's output goes to the log; a
# line with a moving mark and the time while it runs.
step() {
  local doing=$1 done=$2; shift 2
  local began=$SECONDS i=0 pid rc from at=
  printf '\n$ %s\n' "$*" >>"$LOG"; from=$(( $(stat -c %s "$LOG") + 1 ))
  # In a process group of its own: a terminal that closes sends its hangup to the one in front, and pacman or sudo,
  # which answer it themselves, would stop half way.
  set -m; ( trap '' HUP; "$@" ) >>"$LOG" 2>&1 </dev/null &
  pid=$!; STEP=$pid; set +m
  if [ "$PLAIN" = 1 ]; then say "..  $doing"
  else
    while [ "$HUNG" = 0 ] && kill -0 "$pid" 2>/dev/null; do
      [ $((i % 8)) = 0 ] && at=$(moving "$from" 2>/dev/null)
      printf '%s%s%s%s%s  %s  %s%s%s' "$WIPE" "$IN" "$C_ACCENT" "${SPIN[$((i % ${#SPIN[@]}))]}" "$C_RESET" "$(pad "$doing$at" $(( COLS - 16 )))" "$C_DIM" "$(clock $((SECONDS - began)))" "$C_RESET"
      i=$((i + 1)); nap 0.09
    done
  fi
  # (A signal ends a wait early: until the step itself is done.)
  while wait "$pid"; rc=$?; kill -0 "$pid" 2>/dev/null; do :; done; STEP=
  if [ "$rc" = 0 ]; then
    printf '%s%s%s%s%s  %s  %s%s%s\n' "$WIPE" "$IN" "$C_OK" "$G_OK" "$C_RESET" "$(pad "$done" $(( COLS - 16 )))" "$C_DIM" "$(clock $((SECONDS - began)))" "$C_RESET"
  else
    printf '%s%s%s%s  %s%s\n' "$WIPE" "$IN" "$C_BAD" "$G_BAD" "$doing: it failed" "$C_RESET"
    FAILED_AT=$doing
  fi
  return "$rc"
}
# stop "What happened" "what is and isn't changed, what to do"
stop() { wide; printf '\n'; wrap "$C_BAD" "$G_BAD  $1"; printf '%s\n' "$C_RESET"; wrap '' "$2"; printf '\n'; exit 1; }
failed() { # failed "what is and isn't changed" "what to try"
  [ "$SCREEN" = 1 ] && { wide; printf '\n  %s%s  %s%s\n' "$C_BAD" "$G_BAD" "$FAILED_AT: it failed" "$C_RESET"; }
  printf '\n  %sThe end of the log:%s\n' "$C_DIM" "$C_RESET"
  tail -n 14 "$LOG" | cut -c1-$(( COLS - 6 )) | sed "s/^/    ${C_DIM}/; s/\$/${C_RESET}/"
  printf '\n'; wrap '' "$1"; wrap '' "$2"
  printf '  The whole log: %s\n\n' "$LOG"
  exit 1
}
# The package, with a bar: curl in the background, the file's size watched.
download() {
  local url=$1 out=$2 total=$3 pid rc got width=$(( COLS - 34 )) filled
  [ "$width" -gt 36 ] && width=36
  printf '\n$ curl -fL %s\n' "$url" >>"$LOG"
  if [ "$MODE" = demo ]; then ( sleep "$([ "$YES" = 1 ] && echo 0.1 || echo 3)" ) & else ( exec curl -fL --retry 3 --retry-delay 2 -sS -o "$out" "$url" ) >>"$LOG" 2>&1 & fi
  pid=$!; DOWNLOADING=$pid
  local began=$SECONDS tick=0
  [ "$PLAIN" = 1 ] && say "..  Downloading"
  while kill -0 "$pid" 2>/dev/null; do
    if [ "$MODE" = demo ]; then got=$(( total * tick / 32 )); [ "$got" -gt "$total" ] && got=$total
    else got=$(stat -c %s "$out" 2>/dev/null || echo 0); fi
    filled=$(( total > 0 ? got * width / total : 0 ))
    [ "$PLAIN" = 1 ] || printf '%s%s%s%s%s  Downloading  %s%s%s%s%s  %s%d of %d MB%s' "$WIPE" "$IN" "$C_ACCENT" "${SPIN[$((tick % ${#SPIN[@]}))]}" "$C_RESET" \
      "$C_ACCENT" "$(repeat "$G_FULL" "$filled")" "$C_DIM" "$(repeat "$G_EMPTY" $((width - filled)))" "$C_RESET" "$C_DIM" $((got / 1048576)) $((total / 1048576)) "$C_RESET"
    tick=$((tick + 1)); nap 0.09
  done
  wait "$pid"; rc=$?; DOWNLOADING=
  if [ "$rc" = 0 ]; then printf '%s%s%s%s%s  %s  %s%s%s\n' "$WIPE" "$IN" "$C_OK" "$G_OK" "$C_RESET" "$(pad "Downloaded, $((total / 1048576)) MB" $(( COLS - 16 )))" "$C_DIM" "$(clock $((SECONDS - began)))" "$C_RESET"
  else printf '%s%s%s%s  Downloading: it failed%s\n' "$WIPE" "$IN" "$C_BAD" "$G_BAD" "$C_RESET"; fi
  return "$rc"
}
# The package against the release's SHA256SUMS, and that against Atmos's key.
# 0 matches (VERSION is then the signed one), 1 another file, 2 nothing to check it against, 3 a list Atmos didn't
# sign, 4 an older Atmos than the one here, or not the release asked for.
verify() {
  local dir want got file signed here
  command -v openssl >/dev/null || { echo "openssl is missing" >>"$LOG"; return 2; }
  dir=$(mktemp -d) || return 2
  for file in SHA256SUMS SHA256SUMS.sig; do
    curl -fsSL --retry 3 --max-time 20 -o "$dir/$file" "$BASE/$file" 2>>"$LOG" || { rm -rf "$dir"; return 2; }
  done
  printf -- '-----BEGIN PUBLIC KEY-----\n%s\n-----END PUBLIC KEY-----\n' "$RELEASE_KEY" >"$dir/key.pem"
  if ! openssl pkeyutl -verify -pubin -inkey "$dir/key.pem" -rawin -in "$dir/SHA256SUMS" -sigfile "$dir/SHA256SUMS.sig" >>"$LOG" 2>&1; then rm -rf "$dir"; return 3; fi
  want=$(awk -v f="$PACKAGE_FILE" '$2 == f { print $1 }' "$dir/SHA256SUMS" | head -n 1)
  # The same package under the name that says its version: atmos-desktop-2.0.25-1-x86_64.pkg.tar.zst
  signed=$(awk -v h="$want" '$1 == h && $2 ~ /^atmos-desktop-[0-9]/ { print $2 }' "$dir/SHA256SUMS" | head -n 1)
  signed=${signed#atmos-desktop-}; signed=${signed%-x86_64.pkg.tar.zst}
  rm -rf "$dir"
  [ -n "$want" ] && [ -n "$signed" ] || return 2
  got=$(sha256sum "$1" | cut -d' ' -f1)
  printf 'sha256 %s (release: %s)\n' "$got" "$want" >>"$LOG"
  [ "$got" = "$want" ] || return 1
  if [ "$RELEASE" = desktop-latest ]; then
    here=$(pacman -Q atmos-desktop 2>/dev/null | cut -d' ' -f2)
    [ "$(vercmp "$signed" "$OLDEST")" -ge 0 ] && { [ -z "$here" ] || [ "$(vercmp "$signed" "$here")" -ge 0 ]; } || { printf 'signed %s, here %s\n' "$signed" "${here:-none}" >>"$LOG"; return 4; }
  else [ "v${signed%-*}" = "$RELEASE" ] || return 4; fi
  VERSION=${signed%-*}
}
# Arch and Atmos in one step of pacman's: the checked package in a repository of its own, only for this run. An update of
# Arch's that takes away a library the Atmos here was built for is refused by itself; with the Atmos built for the new
# one beside it, it isn't. All of it is installed, or nothing.
together() {
  local repo="$WORK/repo"
  # pacman reads it as a user of its own (alpm): the folder and the file open to reading.
  mkdir -p "$repo" && cp "$1" "$repo/$PACKAGE_FILE" && repo-add -q "$repo/atmos-install.db.tar.gz" "$repo/$PACKAGE_FILE" || return 1
  printf 'Include = /etc/pacman.conf\n[atmos-install]\nSigLevel = Optional TrustAll\nServer = file://%s\n' "$repo" >"$WORK/pacman.conf"
  chmod 755 "$WORK" "$repo"; chmod 644 "$repo"/* "$WORK/pacman.conf"
  LC_ALL=C sudo pacman --config "$WORK/pacman.conf" -Syu --noconfirm atmos-install/atmos-desktop $SOUND_FIRMWARE; local rc=$?
  sudo rm -f /var/lib/pacman/sync/atmos-install.db*
  return "$rc"
}
# Played at speed when nobody is watching (--yes: the test).
demo_step() { step "$1" "$2" sleep "$([ "$YES" = 1 ] && echo 0.1 || echo "$3")"; }

# ── The whole of it ──────────────────────────────────────────────────────
cursor l
narrow
page "A T M O S" "the desktop, on Arch Linux"
if [ "$MODE" = demo ]; then demo_checks; else check_all; fi
if [ "$BLOCKED" -gt 0 ]; then
  wide; printf '\n%s' "$SAID"
  printf '\n'; wrap '' "To put right first: what's marked $G_BAD. Nothing was changed."; printf '\n'
  exit 1
fi
printf '\n'
if [ "$WARNED" -gt 0 ]; then wrap '' "Ready, with what's marked $G_WARN to know."
else say "This computer is ready for Atmos."; fi
carry_on

# Atmos's lock screen, unless the login screen was asked for, now or before (atmos-setup remembers it by a line of its own).
setup_args=(); [ -n "$BOOT" ] && setup_args=("--$BOOT-screen")
if [ -z "$BOOT" ]; then
  BOOT=lock; [ "$MODE" != demo ] && grep -qs '(chosen with --login-screen)$' /etc/greetd/config.toml && BOOT=login
fi
[ -z "$BROWSER" ] && [ -n "$HAS_BROWSER" ] && BROWSER=none
if [ -z "$BROWSER" ]; then
  choose BROWSER "A web browser" \
    "firefox|Firefox|Atmos comes without a browser. This one is installed from Arch." \
    "chromium|Chromium|Atmos comes without a browser. This one is installed from Arch." \
    "none|None for now|Any time later: sudo pacman -S firefox"
fi

# All of it, to the letter.
details() {
printf '\n'
n=0
plan() { n=$((n + 1)); printf '  %s%d%s  %s%s%s\n' "$C_ACCENT" "$n" "$C_RESET" "$C_BOLD" "$1" "$C_RESET"; shift; local line; for line in "$@"; do wrap "   ${C_DIM}" "$line"; printf '%s' "$C_RESET"; done; printf '\n'; }
plan "Download Atmos ${VERSION}" \
  "The atmos-desktop package$([ "$SIZE_BYTES" -gt 0 ] && echo ", $((SIZE_BYTES / 1048576)) MB")$([ -n "$LOCAL_PACKAGE" ] && echo ": your own file, not checked" || echo ", checked against Atmos's signature before anything is changed")."
plan "Update Arch and install Atmos" \
  "sudo pacman -Syu --noconfirm, with Atmos in it: both together, or neither. What it changes is in the log." \
  "With it come Atmos's own compositor, greetd, PipeWire, the keyring, the portals and fonts${SOUND_FIRMWARE:+, and firmware for this sound card ($SOUND_FIRMWARE)}. It limits the system's logs to 500 MB and its crash dumps to 2 GB."
if [ "$KEEP" = 1 ]; then plan "Nothing else" "Your login screen and the rest of the system stay as they are. To make Atmos what the computer starts with: atmos-setup."
else plan "Make Atmos the desktop" \
  "atmos-setup: greetd as the login screen$([ -n "$OLD_DM" ] && echo " ($OLD_DM switched off, not removed)"), starting on $([ "$BOOT" = lock ] && echo "Atmos's lock screen" || echo "the login screen"); your keyring unlocked by your password$([ "$NVIDIA" = 1 ] && echo "; NVIDIA's packages for Wayland"); the boot splash, in the initramfs."
fi
[ "$BROWSER" != none ] && plan "Install ${BROWSER^}" "sudo pacman -S --needed --noconfirm $BROWSER"
wrap '' "It never touches disks, partitions, the bootloader or your files. Each system file it replaces is kept beside it as <file>.atmos-backup, and every command and its output goes to ~/.local/state/atmos/install.log."
}
if [ "$SCREEN" = 0 ] || [ "$MODE" = dry ]; then
  wide; details
  if [ "$MODE" = dry ]; then printf '\n  A dry run: nothing was changed. Run it without --dry-run to install.\n\n'; exit 0; fi
fi
while [ "$YES" = 0 ]; do
  if [ "$SCREEN" = 1 ]; then
    page "Ready to install"
    say "Atmos $VERSION, $((SIZE_BYTES / 1048576)) MB"
    say "Arch's updates, with it"
    if [ "$KEEP" = 1 ]; then say "Your login screen stays"; elif [ -n "$OLD_DM" ]; then say "Its login screen, not $OLD_DM's"; fi
    [ "$BROWSER" != none ] && say "${BROWSER^}"
    printf '\n'; wrap "$C_DIM" "Your files, disks and bootloader aren't touched."; printf '%s' "$C_RESET"
    say "Don't like it? atmos-remove puts back what you had."
    keys "Enter|install" "d|every detail" "q|leave"
  else keys "Enter|install" "q|leave"; fi
  key k
  case "$k" in
    enter) break ;; quit) leave ;;
    d) if [ "$SCREEN" = 1 ]; then wide; details; keys "Enter|back"; key k; narrow; fi ;;
  esac
done

page "Installing Atmos" "It can take a while."
WORK=$(mktemp -d)
if [ "$MODE" = demo ]; then
  LOG="$WORK/install.log"; : >"$LOG"
  download "" "" "$SIZE_BYTES"
  demo_step "Checking its signature" "Signed by Atmos" 0.7
  demo_step "Updating Arch with Atmos" "Atmos installed" 3.6
  demo_step "Setting up the desktop" "Desktop set up" 1.8
  [ "$BROWSER" != none ] && demo_step "Installing ${BROWSER^}" "${BROWSER^} installed" 1.2
else
  mkdir -p "$HOME/.local/state/atmos"; LOG="$HOME/.local/state/atmos/install.log"
  printf '\n──── install.sh, %s, release %s ────\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$RELEASE" >>"$LOG"
  say "Your password, for the system parts:"
  cursor h
  sudo -v -p "$IN" </dev/tty || { wide; printf '\n  sudo refused. Nothing was changed.\n\n'; exit 1; }
  cursor l
  [ "$SCREEN" = 1 ] && page "Installing Atmos" "It can take a while."
  ( while nap 50; do sudo -n -v 2>/dev/null || { nap 5; sudo -n -v 2>/dev/null; } || exit; done ) & KEEPALIVE=$!

  if [ -n "$LOCAL_PACKAGE" ]; then package=$LOCAL_PACKAGE; row warn "Not checked" "$LOCAL_PACKAGE is your own file"
  else
    package="$WORK/$PACKAGE_FILE"
    download "$BASE/$PACKAGE_FILE" "$package" "$SIZE_BYTES" \
      || { FAILED_AT=Downloading; failed "Nothing was changed." "Check the network and run this again."; }
    verify "$package"; checked=$?
    if [ "$checked" = 0 ]; then row ok "Signed by Atmos" ""
    elif [ "$checked" = 2 ]; then
      stop "The release's signed checksum could not be read, so the download was not checked." "It was not installed: nothing was changed. Check the network and run this again; if it goes on, say so at $REPO/issues."
    elif [ "$checked" = 3 ]; then
      stop "The release is not signed by Atmos." "It was not installed: nothing was changed. Please say so at $REPO/issues."
    elif [ "$checked" = 4 ]; then
      stop "The release is not the newest Atmos, or not the one asked for." "It was not installed, so an older Atmos can't replace a newer one: nothing was changed. Please say so at $REPO/issues."
    else
      stop "The download is not the file the release names (SHA-256 differs)." "It was not installed: nothing was changed. Run this again; if it differs again, say so at $REPO/issues."
    fi
  fi

  STOPPED_NOTE=" Some of the install may be done; running it again carries on from there. The log: $LOG"
  CHANGING=1
  [ "$KEEP" = 1 ] || : >"$SETUP_DUE"
  step "Updating Arch with Atmos" "Atmos installed" together "$package" \
    || failed "pacman installs all of it or nothing, so neither Arch nor Atmos is half updated." "The log above says what pacman refused. If it's a library atmos-desktop needs, Arch is a step ahead of Atmos: wait for the next Atmos, and run this again. If it's something else, put it right and run this again."

  [ "$KEEP" = 1 ] || step "Setting up the desktop" "Desktop set up" env ATMOS_FROM_INSTALL=1 /usr/bin/atmos-setup "${setup_args[@]}" \
    || failed "Atmos is installed, but its setup stopped part way: the login screen may not be set up yet. Before restarting, run it again; Ctrl+Alt+F2 is a text console either way." "Run atmos-setup to see where it stops; it skips what is done."

  if [ "$BROWSER" != none ]; then
    step "Installing ${BROWSER^}" "${BROWSER^} installed" sudo pacman -S --needed --noconfirm "$BROWSER" \
      || { row warn "${BROWSER^}" "not installed: sudo pacman -S $BROWSER later"; FAILED_AT=; }
  fi

  # What the steps left behind, looked at rather than assumed.
  [ -x /usr/lib/atmos/compositor/bin/Hyprland ] || { row warn "Compositor" "missing: the session can't start"; hint "Reinstall atmos-desktop, and say so at $REPO/issues."; }
  [ "$KEEP" = 1 ] || systemctl is-enabled greetd.service >/dev/null 2>&1 || { row warn "Login screen" "greetd isn't on"; hint "sudo systemctl enable greetd"; }
  if [ "$KEEP" = 0 ] && ! grep -qw splash /proc/cmdline; then
    row info "Boot splash" "one line to add, if you want it"
    if [ -f /etc/default/grub ]; then hint "GRUB: add splash to GRUB_CMDLINE_LINUX_DEFAULT in /etc/default/grub, then sudo grub-mkconfig -o /boot/grub/grub.cfg"
    elif [ -d /boot/loader/entries ]; then hint "systemd-boot: add splash to the options line of your entry in /boot/loader/entries/"
    else hint "Add splash to your bootloader's kernel options. Without it the computer starts in text, then Atmos."; fi
  fi
  # What atmos-setup warned of, said here too.
  while IFS= read -r line; do hint "${line#!! }"; done < <(grep -a '^!! ' "$LOG" | tail -n 4)
  [ "$SCREEN" = 1 ] && { keys "Enter|go on"; key k; }
fi

page "Atmos is installed."
if [ "$KEEP" = 1 ]; then wrap '' "Log out and back in, or restart, and choose Atmos where you sign in."
elif [ "$BOOT" = lock ]; then wrap '' "Restart, and your password opens the desktop."
else wrap '' "Restart, and sign in. The session is Atmos."; fi
keys "Super|apps, files, commands" "Alt+Tab|the next window" "Super+drag|move the whole desktop"
printf '\n'; wrap "$C_DIM" "If something's wrong: Ctrl+Alt+F2 is a text console, atmos-setup sets it up again."; printf '%s' "$C_RESET"
STOPPED_NOTE=" Atmos is installed; restart when you like."
if [ "$YES" = 0 ]; then
  keys "Enter|restart now" "q|later"
  while :; do key k; case "$k" in enter) break ;; quit) YES=1; break ;; esac; done
fi
wide; printf '\n'
if [ "$MODE" = demo ]; then say "That was the demonstration: nothing was changed."; printf '\n'
elif [ "$YES" = 1 ]; then say "Restart when you like: reboot"; printf '\n'
else systemctl reboot; fi
