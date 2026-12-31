/**
 * The Atmos session's control channel, on Linux: a named pipe,
 * $XDG_RUNTIME_DIR/atmos/control (yours only: the folder is 0700, the pipe
 * 0600), that linux/programs/atmos-control writes one word to. Hyprland's media keys
 * (play-pause, next, previous: media-keys.cjs), the snipping tool's (snip, snip-window, snip-screen:
 * snip.cjs), Super tapped alone (launcher: the command bar) and
 * dev-install.sh's reload come this way; and a folder another app opens
 * with Atmos Files (its desktop entry runs `atmos-control open-folder
 * <URI>`: one line "open-folder file:///…" or "open-folder /…", checked
 * in main.js before Files goes there); and the title bars Atmos puts on
 * apps' windows (Atmos's compositor, compositor/hyprland/src/atmos, which
 * writes here itself) say the pointer resting on a window's maximise button and leaving
 * it ("snap-layouts 0x… x y", "snap-layouts-leave 0x…"): its snap layouts.
 * Anything else written there is ignored.
 *
 * Opened read-write so it never waits for a writer and never ends when one
 * closes; read as a socket, so no thread waits on it either.
 */
'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');

const CONTROL_COMMANDS = Object.freeze(['play-pause', 'next', 'previous', 'reload', 'snip', 'snip-window', 'snip-screen', 'launcher',
  // The snipping tool's keys from hyprland.lua, the pointer already hidden there (atmosSnip).
  'snip-ready', 'snip-window-ready', 'snip-screen-ready',
  // Alt+Tab (hyprland.lua): on, back, chosen (Alt up, Enter), let go (Esc);
  // the arrows, while it's open.
  'switcher-next', 'switcher-previous', 'switcher-commit', 'switcher-cancel', 'switcher-close',
  // Alt+Tab's switcher opened to stay, nothing held (a mouse button of yours), or let go.
  'switcher-open',
  'switcher-left', 'switcher-right', 'switcher-up', 'switcher-down',
  // The screen locked and unlocked (atmos-lock): a video wallpaper waits meanwhile.
  'screen-locked', 'screen-unlocked',
  // A window's corners went square or round in Hyprland (hypr.cjs squareSignal): the window list read again.
  'square',
  // Windows moved or resized, and still again (hyprland.lua atmosMoved): the same.
  'moved',
  // A window taken hold of by its title (hyprland.lua atmosSnap.began): the snap layouts go.
  'grabbed',
  // The main screen has another size (hyprland.lua atmosScreens): laid out again.
  'screens',
  // Super+V (hyprland.lua): clipboard history (clipboard-history.cjs), opened or closed.
  'clipboard',
  // Super+S (hyprland.lua): Sort Windows (order-windows.cjs); again, back as they were.
  'order',
  // Super+E and Ctrl+Shift+Esc (hyprland.lua): Files, and Device Monitor.
  'files', 'device-monitor',
  // Ctrl+Alt+Delete (hyprland.lua atmosLeave): the screen to lock, sleep, restart, shut down or log out.
  'leave',
  // Alt+F4 with no window left: the same, Shut down lit.
  'leave-shutdown']);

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

// "install <file>": a .atmos file another app opens with Atmos (atmos-extension-install.desktop), as open-folder.
const INSTALL = 'install ';
const installLine = line => line.startsWith(INSTALL) && line.length <= INSTALL.length + MAX_LINE
  && /^(file:\/\/|\/).*\.atmos$/.test(line.slice(INSTALL.length)) && !/[\u0000-\u001f\u007f]/.test(line);

// The `atmos` command (linux/programs/atmos): "do <id> <text>", the text run as if typed into the command bar and Entered;
// "wallpaper-file <id> <absolute path>", an image or video file as the wallpaper. <id> names its answer's file
// (replies/<id>, below). One line, no control characters; Atmos checks what it does as the bar and Files would.
const DO = /^do ([a-z0-9]{6,24}) ([^\s\u0000-\u001f\u007f][^\u0000-\u001f\u007f]{0,499})$/;
const WALLPAPER_FILE = /^wallpaper-file ([a-z0-9]{6,24}) (\/[^\u0000-\u001f\u007f]{1,4095})$/;

// An app's window's maximise button (the compositor's title bar): the pointer resting on it, the snap layouts' place
// below it in layout points; and the pointer gone from it. A window's address, two integers; nothing else.
const SNAP_LAYOUTS = /^snap-layouts (0x[0-9a-f]{1,16}) (-?\d{1,6}) (-?\d{1,6})$/;
const SNAP_LAYOUTS_LEAVE = /^snap-layouts-leave (0x[0-9a-f]{1,16})$/;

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
    if (DO.test(line) || WALLPAPER_FILE.test(line) || openFolderLine(line) || installLine(line) || SNAP_LAYOUTS.test(line) || SNAP_LAYOUTS_LEAVE.test(line)) commands.push(line);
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
/** A line from the `atmos` command: { id, text } ("do") or { id, file } ("wallpaper-file"); null for any other. */
function atmosCommandOf(command) {
  if (typeof command !== 'string') return null;
  const typed = DO.exec(command);
  if (typed) return { id: typed[1], text: typed[2] };
  const wallpaper = WALLPAPER_FILE.exec(command);
  return wallpaper ? { id: wallpaper[1], file: wallpaper[2] } : null;
}
/** Where the answer to the `atmos` command's line <id> goes: replies/<id> beside the pipe (yours alone, as it is). */
function replyPath(file, id) {
  return /^[a-z0-9]{6,24}$/.test(String(id)) ? path.join(path.dirname(file), 'replies', id) : null;
}
/** Writes that answer: "ok <text>" or "no <text>", one line (or a list of them, a line each), for the command waiting on it. */
function writeReply(file, id, ok, text) {
  const where = replyPath(file, id);
  if (!where) return false;
  try {
    fs.mkdirSync(path.dirname(where), { recursive: true, mode: 0o700 });
    const line = said => String(said ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 2000);
    fs.writeFileSync(`${where}.tmp`, `${ok ? 'ok' : 'no'} ${Array.isArray(text) ? text.map(line).join('\n') : line(text)}\n`, { mode: 0o600 });
    fs.renameSync(`${where}.tmp`, where);
    return true;
  } catch { return false; }
}
/** An open-folder command's URI or path, or null for any other command. */
const openFolderOf = command => (typeof command === 'string' && openFolderLine(command) ? command.slice(OPEN_FOLDER.length) : null);
/** An install command's file:// URI or path (a .atmos file), or null for any other command. */
const installFileOf = command => (typeof command === 'string' && installLine(command) ? command.slice(INSTALL.length) : null);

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
 * A file of Atmos's, stamped at start, tells whether a newer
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

module.exports = {
  atmosCommandOf, replyPath, writeReply, openFolderOf, installFileOf, snapLayoutsOf, CONTROL_COMMANDS, controlPath, readCommands, listenForControl, stampFile, fileReplaced };
