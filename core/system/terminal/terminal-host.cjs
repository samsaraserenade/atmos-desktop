/**
 * The terminal panel's shells (terminal-panel.js), in the main process: one
 * pseudo-terminal (node-pty) for each tab, your login shell in your home
 * folder. Atmos's own: only Atmos's page reaches it, through channels the
 * gate keeps to that page (ipc-gate.cjs); no extension, frame or web page
 * has a way to it, nor to anything that starts a program.
 *
 * Each shell belongs to the page that opened it (`owner.key`): only that
 * page writes to it, resizes or closes it, and they all end when it goes
 * (closeOwner: the window closing or the page reloading).
 *
 * Flow control: the page says how much of a shell's output xterm has drawn
 * (ack, from xterm's write callback). Past HIGH_WATER characters sent and
 * not yet drawn the pty is paused, so a program that writes without end
 * (`yes`, `cat /dev/urandom`) waits for the screen as it would in any
 * terminal, rather than piling up in this process and the page; under
 * LOW_WATER it goes on.
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const { posix } = require('path');
const { cleanStart } = require('../clean-start.cjs');

const MAX_LOCATE = 16;          // paths looked for in one go (terminal-model.js linksIn)
const MAX_PATH = 4096;
const MAX_SESSIONS = 16;        // tabs open at once, all windows
const MAX_WRITE = 64 * 1024;    // what the page may type or paste in one go
const FLUSH_MS = 8;             // a shell's output, gathered this long, goes as one message
const ECHO_MS = 100;            // after a key…
const ECHO_LENGTH = 16;         // …output this short, with nothing but text in it, is its echo: sent at once
const MAX_COLS = 1000;
const MAX_ROWS = 500;
const HIGH_WATER = 1024 * 1024;   // characters sent and not yet drawn: the pty paused past this…
const LOW_WATER = 256 * 1024;     // …and on again under this

// Electron's own, and the session's for Atmos: a shell started with them would run programs as if they were Atmos's.
const DROPPED = /^(ATMOS_SESSION|ELECTRON_.*|CHROME_.*|ORIGINAL_XDG_CURRENT_DESKTOP)$/;

/**
 * The environment a shell starts with: Atmos's, less what's its alone,
 * and the terminal's own TERM, COLORTERM, TERM_PROGRAM.
 */
function terminalEnv(env, { version = '' } = {}) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (DROPPED.test(key) || typeof value !== 'string') continue;
    out[key] = value;
  }
  out.TERM = 'xterm-256color';
  out.COLORTERM = 'truecolor';
  out.TERM_PROGRAM = 'Atmos';
  if (version) out.TERM_PROGRAM_VERSION = version;
  return out;
}

/**
 * Whether pacman runs under `pid` (sudo's, an AUR helper's): stopped half way it can leave the system half updated.
 * `read(file)` a /proc file's text, `tasks(pid)` its threads (each has its own children); both may throw.
 */
function installsUnder(pid, { read, tasks }) {
  const stack = [pid], seen = new Set();
  while (stack.length && seen.size < 2000) {
    const at = stack.pop();
    if (seen.has(at)) continue;
    seen.add(at);
    try {
      if (read(`/proc/${at}/comm`).trim() === 'pacman') return true;
      for (const task of tasks(at)) stack.push(...read(`/proc/${at}/task/${task}/children`).split(' ').filter(Boolean).map(Number));
    } catch { /* gone meanwhile */ }
  }
  return false;
}

/** Your login shell: $SHELL if it's an absolute path to a file, else /bin/bash. */
function loginShell(env, exists) {
  const shell = env.SHELL;
  return typeof shell === 'string' && shell.startsWith('/') && exists(shell) ? shell : '/bin/bash';
}

const size = (value, max, fallback) => (Number.isInteger(value) && value >= 1 ? Math.min(value, max) : fallback);

/** A path as a program printed it, whole: ~/… from your home, a relative one from `here` (the shell's folder, if known). */
function absolutePrinted(printed, { home, here }) {
  if (typeof printed !== 'string' || !printed || printed.length > MAX_PATH || printed.includes('\0')) return null;
  if (printed.startsWith('/')) return posix.normalize(printed);
  if (printed.startsWith('~/')) return posix.join(home, printed.slice(2));
  return here ? posix.join(here, printed) : null;
}

/**
 * The local path a link goes to: an absolute path as it is, or a file:// URI of this
 * machine's (`ls --hyperlink` names its host; over ssh, that's the other machine's
 * file, not one here). Else null.
 */
function localPathOf(where, hostname) {
  if (typeof where !== 'string' || where.length > MAX_PATH * 3) return null;
  let full = where;
  if (!where.startsWith('/')) {
    try {
      const url = new URL(where);
      if (url.protocol !== 'file:' || !['', 'localhost', String(hostname).toLowerCase()].includes(url.hostname)) return null;
      full = decodeURIComponent(url.pathname);
    } catch { return null; }
  }
  if (!full.startsWith('/') || full.includes('\0')) return null;
  // As Files takes a folder: `ls`'s dir/ would be a last breadcrumb with no name.
  const clean = posix.normalize(full);
  return clean.length > 1 ? clean.replace(/\/$/, '') : clean;
}

/**
 * spawn(file, args, { name, cols, rows, cwd, env }) gives a pty
 * ({ pid, onData(fn), onExit(fn), write, resize, kill }). `folderOf(pid)` and
 * `stat(path)` (a shell's folder, and whether a path is there) are the system's.
 */
function createTerminalHost({
  spawn, shell, cwd, env, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now,
  folderOf = pid => fsp.readlink(`/proc/${pid}/cwd`), stat = file => fsp.stat(file),
  installs = pid => installsUnder(pid, { read: file => fs.readFileSync(file, 'latin1'), tasks: pid => fs.readdirSync(`/proc/${pid}/task`) }),
}) {
  const sessions = new Map(); // id -> { owner, pty, pending, timer, unacked, paused, typedAt }
  let next = 1;

  const flush = id => {
    const session = sessions.get(id);
    if (!session) return;
    session.timer = null;
    if (!session.pending) return;
    const data = session.pending;
    session.pending = '';
    session.owner.send('terminal:data', id, data);
    session.unacked += data.length;
    if (!session.paused && session.unacked > HIGH_WATER) {
      session.paused = true;
      try { session.pty.pause(); } catch { /* gone */ }
    }
  };

  // What a shell answers a key with: the letter itself. Anything longer, or that moves the cursor or colours, may be
  // part of a program's redraw, and waits to go whole.
  const isEcho = (session, data) => !session.timer && data.length <= ECHO_LENGTH && !/[\x00-\x1f\x7f]/.test(data) && now() - session.typedAt < ECHO_MS;

  const mine = (owner, id) => {
    const session = sessions.get(id);
    return session && session.owner.key === owner.key ? session : null;
  };

  return {
    /**
     * A new shell for `owner`: { id, shell }. Throws past MAX_SESSIONS. `typed`: a line typed into it as it starts
     * (Settings → Updates' `sudo pacman -Syu`), run as if you had typed it: seen, in your shell, your password yours. `folder`: where it
     * starts (folderOf, below), else your home.
     */
    open(owner, { cols, rows, typed = null, folder = null } = {}) {
      if (sessions.size >= MAX_SESSIONS) throw new Error(`At most ${MAX_SESSIONS} terminals at once`);
      const id = next++;
      // A login shell (-l), as a console's: your profile, your PATH. Only its terminal open (clean-start.cjs).
      const pty = spawn(...cleanStart(shell, ['-l']), { name: 'xterm-256color', cols: size(cols, MAX_COLS, 80), rows: size(rows, MAX_ROWS, 24), cwd: folder || cwd, env });
      const session = { owner, pty, pending: '', timer: null, unacked: 0, paused: false, typedAt: 0 };
      sessions.set(id, session);
      if (typeof typed === 'string' && typed && !/[\r\n]/.test(typed)) pty.write(`${typed}\r`);
      pty.onData(data => {
        session.pending += data;
        if (isEcho(session, data)) flush(id);
        else if (!session.timer) session.timer = setTimer(() => flush(id), FLUSH_MS);
      });
      pty.onExit(({ exitCode }) => {
        if (session.timer) clearTimer(session.timer);
        flush(id);
        sessions.delete(id);
        owner.send('terminal:exit', id, Number.isInteger(exitCode) ? exitCode : null);
      });
      return { id, shell };
    },
    /** The folder a shell of `owner`'s is in, if it's still there; else null. */
    async folderOf(owner, id) {
      const session = mine(owner, id);
      const here = session ? await folderOf(session.pty.pid).catch(() => null) : null;
      return here && await stat(here).then(found => found.isDirectory(), () => false) ? here : null;
    },
    write(owner, id, data) {
      const session = mine(owner, id);
      if (!session || typeof data !== 'string' || data.length > MAX_WRITE) return;
      session.typedAt = now();
      session.pty.write(data);
    },
    /** The page drew `count` more characters of the shell's output: on again under LOW_WATER. */
    ack(owner, id, count) {
      const session = mine(owner, id);
      if (!session || !Number.isInteger(count) || count < 0) return;
      session.unacked = Math.max(0, session.unacked - count);
      if (session.paused && session.unacked < LOW_WATER) {
        session.paused = false;
        try { session.pty.resume(); } catch { /* gone */ }
      }
    },
    resize(owner, id, cols, rows) {
      const session = mine(owner, id);
      if (session && Number.isInteger(cols) && Number.isInteger(rows) && cols >= 1 && rows >= 1) {
        session.pty.resize(Math.min(cols, MAX_COLS), Math.min(rows, MAX_ROWS));
      }
    },
    close(owner, id) {
      const session = mine(owner, id);
      if (session) session.pty.kill();
    },
    /**
     * Paths a shell's programs printed (a link only if it's really there): for each, its
     * absolute path, or null. Relative ones from the folder the shell is in now.
     */
    async locate(owner, id, printed) {
      const session = mine(owner, id);
      if (!session || !Array.isArray(printed)) return [];
      const here = await folderOf(session.pty.pid).catch(() => null);
      return Promise.all(printed.slice(0, MAX_LOCATE).map(async text => {
        const full = absolutePrinted(text, { home: cwd, here });
        if (!full) return null;
        return stat(full).then(() => full, () => null);
      }));
    },
    /** Every shell of `owner`'s ends: its window closed, or its page reloads. */
    closeOwner(owner) {
      for (const session of sessions.values()) if (session.owner.key === owner.key) session.pty.kill();
    },
    /** Whether something is being installed in one of the shells: `owner`'s (null: anyone's), or its shell `id` alone. */
    installing(owner = null, id = null) {
      return [...sessions].some(([key, session]) => (!owner || session.owner.key === owner.key) && (id === null || key === id) && installs(session.pty.pid));
    },
    count: () => sessions.size,
  };
}

module.exports = { MAX_SESSIONS, MAX_WRITE, HIGH_WATER, LOW_WATER, terminalEnv, loginShell, localPathOf, installsUnder, createTerminalHost };
