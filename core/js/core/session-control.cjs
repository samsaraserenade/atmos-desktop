/**
 * The Atmos session's control channel, on Linux: a named pipe,
 * $XDG_RUNTIME_DIR/atmos/control (yours only: the folder is 0700, the pipe
 * 0600), that linux/atmos-control writes one word to. Hyprland's media keys
 * (play-pause, next, previous: preload.js onMediaKey), the snipping tool's (snip, snip-window, snip-screen:
 * snip.cjs), Super tapped alone (launcher: the command bar) and
 * dev-install.sh's reload come this way; and a folder another app opens
 * with Atmos Files (its desktop entry runs `atmos-control open-folder
 * <URI>`: one line "open-folder file:///…" or "open-folder /…", checked
 * in main.js before Files goes there); and the title bars Atmos puts on
 * apps' windows (Atmos's compositor, compositor/hyprland/src/atmos, which
 * writes here itself) say the pointer resting on a window's maximise button and leaving
 * it ("snap-layouts 0x… x y", "snap-layouts-leave 0x…"): its snap layouts.
 * Super and a right-click on a window (hyprland.lua atmosInspect) says
 * "inspect-0x…-x-y": the inspector for what's there (look-inspector.js).
 * Anything else written there is ignored.
 *
 * Opened read-write so it never waits for a writer and never ends when one
 * closes; read as a socket, so no thread waits on it either.
 */
'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { SNAP_ZONES } = require('./hypr.cjs');

const CONTROL_COMMANDS = Object.freeze(['play-pause', 'next', 'previous', 'reload', 'snip', 'snip-window', 'snip-screen', 'launcher',
  // The snipping tool's keys from hyprland.lua, the pointer already hidden there (atmosSnip).
  'snip-ready', 'snip-window-ready', 'snip-screen-ready',
  // Alt+Tab (hyprland.lua): on, back, chosen (Alt up, Enter), let go (Esc);
  // the arrows, while it or the workspaces are open.
  'switcher-next', 'switcher-previous', 'switcher-commit', 'switcher-cancel',
  'switcher-left', 'switcher-right', 'switcher-up', 'switcher-down',
  // The workspaces (Super+Tab, or a mouse button of yours: hyprland.lua): open or let go; with Super held, Tab again a
  // step on or back, and Super coming up going to the one lit.
  'workspaces', 'workspaces-close', 'workspaces-next', 'workspaces-previous', 'workspaces-commit',
  // Glass windows measured (main.js _measureGlass): only when you run it.
  'measure-glass',
  // The screen locked and unlocked (atmos-lock): a video wallpaper waits meanwhile.
  'screen-locked', 'screen-unlocked',
  // A window's corners went square or round in Hyprland (hypr.cjs squareSignal): the window list read again.
  'square',
  // Super+V (hyprland.lua): clipboard history (clipboard-history.cjs), opened or closed.
  'clipboard',
  // A window dragged to the screen's edge (hyprland.lua atmosSnap): where the snap preview goes, or none.
  ...['none', ...SNAP_ZONES].map(zone => `snap-preview-${zone}`)]);

/** Where the pipe is: $XDG_RUNTIME_DIR/atmos/control, or /run/user/<uid>/atmos/control. */
function controlPath(env = process.env, uid = process.getuid?.()) {
  const runtime = env.XDG_RUNTIME_DIR || (uid != null ? `/run/user/${uid}` : null);
  // A Linux path wherever this runs (the pipe is the Linux session's).
  return runtime ? path.posix.join(runtime, 'atmos', 'control') : null;
}

// "open-folder <where>": a file:// URI or an absolute path, one line, no control characters.
const OPEN_FOLDER = 'open-folder ';
const MAX_LINE = 8192;
const openFolderLine = line => line.startsWith(OPEN_FOLDER) && line.length <= OPEN_FOLDER.length + MAX_LINE
  && /^(file:\/\/|\/)/.test(line.slice(OPEN_FOLDER.length)) && !/[\u0000-\u001f\u007f]/.test(line);

// An app's window's maximise button (the compositor's title bar): the pointer resting on it, the snap layouts' place
// below it in layout points; and the pointer gone from it. A window's address, two integers; nothing else.
const SNAP_LAYOUTS = /^snap-layouts (0x[0-9a-f]{1,16}) (-?\d{1,6}) (-?\d{1,6})$/;
const SNAP_LAYOUTS_LEAVE = /^snap-layouts-leave (0x[0-9a-f]{1,16})$/;
// Super and a right-click (hyprland.lua atmosInspect): the window there and where, in layout points. One word: the
// compositor (hl.atmos.tell) and atmos-control pass words alone.
const INSPECT = /^inspect-(0x[0-9a-f]{1,16})-(\d{1,6})-(\d{1,6})$/;

/**
 * What's been written, line by line: { commands, rest }, `rest` being a line
 * not finished yet (at most MAX_LINE characters of it kept). Only the known
 * words, and open-folder lines (as written, the word and what follows).
 */
function readCommands(text, rest = '') {
  const lines = (rest + text).split('\n');
  const unfinished = lines.pop().slice(-(OPEN_FOLDER.length + MAX_LINE + 1));
  const commands = [];
  for (const raw of lines) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (openFolderLine(line) || SNAP_LAYOUTS.test(line) || SNAP_LAYOUTS_LEAVE.test(line) || INSPECT.test(line)) commands.push(line);
    else if (CONTROL_COMMANDS.includes(line.trim())) commands.push(line.trim());
  }
  return { commands, rest: unfinished };
}
/** A snap-layouts command: { address, at: { x, y } } or { address, leave: true }; null for any other command. */
function snapLayoutsOf(command) {
  if (typeof command !== 'string') return null;
  const shown = SNAP_LAYOUTS.exec(command);
  if (shown) return { address: shown[1], at: { x: Number(shown[2]), y: Number(shown[3]) } };
  const left = SNAP_LAYOUTS_LEAVE.exec(command);
  return left ? { address: left[1], leave: true } : null;
}
/** An inspect command: { address, at: { x, y } }, or null for any other command. */
function inspectOf(command) {
  const found = typeof command === 'string' ? INSPECT.exec(command) : null;
  return found ? { address: found[1], at: { x: Number(found[2]), y: Number(found[3]) } } : null;
}
/** An open-folder command's URI or path, or null for any other command. */
const openFolderOf = command => (typeof command === 'string' && openFolderLine(command) ? command.slice(OPEN_FOLDER.length) : null);

/**
 * Makes the pipe (replacing anything else at its path) and listens:
 * onCommand(word) for each. Returns { stop() }, or null if it couldn't be
 * made. `mkfifo(file)` makes a named pipe (Node has no call for it).
 */
function listenForControl({ file, onCommand, mkfifo, warn = () => {} }) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    if (existing && !existing.isFIFO()) fs.rmSync(file, { force: true, recursive: true });
    if (!existing || !existing.isFIFO()) mkfifo(file);
    fs.chmodSync(file, 0o600);
    const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
    const socket = new net.Socket({ fd, readable: true, writable: false });
    socket.setEncoding('utf8');
    let rest = '';
    socket.on('data', chunk => {
      const read = readCommands(chunk, rest);
      rest = read.rest;
      for (const command of read.commands) onCommand(command);
    });
    socket.on('error', error => warn(error.message));
    return { stop: () => socket.destroy() };
  } catch (error) {
    warn(error.message);
    return null;
  }
}

/**
 * A file as it is now: { ino, mtimeMs, size }, or null when it isn't there.
 * The AppImage Atmos started from, stamped at start, tells whether a newer
 * one has been put in its place since (dev-install.sh, install.sh: a new
 * file, so a new inode), which rev/reload then starts instead.
 */
function stampFile(file, stat = target => fs.statSync(target)) {
  if (!file) return null;
  try {
    const { ino, mtimeMs, size } = stat(file);
    return { ino, mtimeMs, size };
  } catch {
    return null;
  }
}

/** Whether the file stamped `before` has been replaced or changed (and is there now). */
function fileReplaced(before, now) {
  return !!before && !!now && (now.ino !== before.ino || now.mtimeMs !== before.mtimeMs || now.size !== before.size);
}

module.exports = { openFolderOf, snapLayoutsOf, inspectOf, CONTROL_COMMANDS, controlPath, readCommands, listenForControl, stampFile, fileReplaced };
