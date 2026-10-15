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
 */
'use strict';

const MAX_SESSIONS = 16;        // tabs open at once, all windows
const MAX_WRITE = 64 * 1024;    // what the page may type or paste in one go
const FLUSH_MS = 8;             // a shell's output, gathered this long, goes as one message
const MAX_COLS = 1000;
const MAX_ROWS = 500;

// The AppImage's own: its runtime (APPDIR…), Electron's, and the session's
// for Atmos. A shell started with them would run programs as if inside the
// AppImage, or Atmos instead of a new one.
const DROPPED = /^(APPDIR|APPIMAGE|ARGV0|OWD|ATMOS_SESSION|ELECTRON_.*|CHROME_.*|ORIGINAL_XDG_CURRENT_DESKTOP)$/;
// Lists the AppImage's AppRun put its own folder at the front of.
const PATH_LISTS = Object.freeze(['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']);

/**
 * The environment a shell starts with: Atmos's, less what's the AppImage's
 * (its folder taken out of PATH and the others; a list left empty, gone),
 * and the terminal's own TERM, COLORTERM, TERM_PROGRAM.
 */
function terminalEnv(env, { version = '' } = {}) {
  const appDir = env.APPDIR || null;
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (DROPPED.test(key) || typeof value !== 'string') continue;
    if (appDir && PATH_LISTS.includes(key)) {
      const kept = value.split(':').filter(entry => entry && entry !== appDir && !entry.startsWith(`${appDir}/`));
      if (kept.length) out[key] = kept.join(':');
      continue;
    }
    out[key] = value;
  }
  out.TERM = 'xterm-256color';
  out.COLORTERM = 'truecolor';
  out.TERM_PROGRAM = 'Atmos';
  if (version) out.TERM_PROGRAM_VERSION = version;
  return out;
}

/** Your login shell: $SHELL if it's an absolute path to a file, else /bin/bash. */
function loginShell(env, exists) {
  const shell = env.SHELL;
  return typeof shell === 'string' && shell.startsWith('/') && exists(shell) ? shell : '/bin/bash';
}

const size = (value, max, fallback) => (Number.isInteger(value) && value >= 1 ? Math.min(value, max) : fallback);

/**
 * spawn(file, args, { name, cols, rows, cwd, env }) gives a pty
 * ({ pid, onData(fn), onExit(fn), write, resize, kill }).
 */
function createTerminalHost({ spawn, shell, cwd, env, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const sessions = new Map(); // id -> { owner, pty, pending, timer }
  let next = 1;

  const flush = id => {
    const session = sessions.get(id);
    if (!session) return;
    session.timer = null;
    if (!session.pending) return;
    const data = session.pending;
    session.pending = '';
    session.owner.send('terminal:data', id, data);
  };

  const mine = (owner, id) => {
    const session = sessions.get(id);
    return session && session.owner.key === owner.key ? session : null;
  };

  return {
    /** A new shell for `owner`: { id, shell }. Throws past MAX_SESSIONS. */
    open(owner, { cols, rows } = {}) {
      if (sessions.size >= MAX_SESSIONS) throw new Error(`At most ${MAX_SESSIONS} terminals at once`);
      const id = next++;
      // A login shell (-l), as a console's: your profile, your PATH.
      const pty = spawn(shell, ['-l'], { name: 'xterm-256color', cols: size(cols, MAX_COLS, 80), rows: size(rows, MAX_ROWS, 24), cwd, env });
      const session = { owner, pty, pending: '', timer: null };
      sessions.set(id, session);
      pty.onData(data => {
        session.pending += data;
        if (!session.timer) session.timer = setTimer(() => flush(id), FLUSH_MS);
      });
      pty.onExit(({ exitCode }) => {
        if (session.timer) clearTimer(session.timer);
        flush(id);
        sessions.delete(id);
        owner.send('terminal:exit', id, Number.isInteger(exitCode) ? exitCode : null);
      });
      return { id, shell };
    },
    write(owner, id, data) {
      const session = mine(owner, id);
      if (session && typeof data === 'string' && data.length <= MAX_WRITE) session.pty.write(data);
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
    /** Every shell of `owner`'s ends: its window closed, or its page reloads. */
    closeOwner(owner) {
      for (const session of sessions.values()) if (session.owner.key === owner.key) session.pty.kill();
    },
    count: () => sessions.size,
  };
}

module.exports = { MAX_SESSIONS, MAX_WRITE, terminalEnv, loginShell, createTerminalHost };
