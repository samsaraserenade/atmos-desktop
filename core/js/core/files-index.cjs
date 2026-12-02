'use strict';
/**
 * Atmos Files' index (docs/ATMOS_FILES.md, Phase 1), the main process's
 * side: Settings' "Index my files" switch (off by default), the index's
 * process (files-index-worker.cjs) started and stopped, its progress passed
 * on to Files' windows, and, switched off, the index deleted.
 *
 *   createFileIndex({ fs, fork, lowerIo, dir, root, exclude, prefs, onStatus })
 *     dir       the index's own folder ($XDG_DATA_HOME/atmos/files-index:
 *               0700, its files 0600), made here; nothing else is ever
 *               written or deleted there but FILES
 *     root      the folder indexed (your home's real path, a byte string)
 *     exclude   () → real paths never walked into (Atmos's own data and
 *               caches; `dir` is added)
 *     prefs     { get() → { on, includeRepos, fts, hidden }, set(change) }
 *     fork()    the process: { pid, post, onMessage, onExit, kill }
 *     lowerIo(pid)   its I/O at the idle class (ionice), best effort
 *
 * The index is a convenience, never an authority: nothing it holds is a
 * grant. A path that comes from it is checked by the main process exactly
 * as a path typed by hand before anything is opened, shown or handed on
 * (files-paths.cjs; docs/ATMOS_FILES.md, the security checklist).
 */
const path = require('path');

const FILE = 'index.sqlite';
// Every file the index is: SQLite's database and its write-ahead log, shared memory and rollback journal.
const FILES = Object.freeze([FILE, `${FILE}-wal`, `${FILE}-shm`, `${FILE}-journal`]);
const STOP_WAIT_MS = 3000;
// The process ending by itself (killed for memory, a crash): started again after these waits in turn,
// the first again once it has run RUN_WELL_MS.
const RESTART_MS = Object.freeze([5_000, 30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000]);
const RUN_WELL_MS = 10 * 60_000;
// A damaged index (the worker says ECORRUPT): deleted and made again, at most once in this long.
const REBUILD_EVERY_MS = 10 * 60_000;
const fail = (code, message) => Object.assign(new Error(message), { code });

function createFileIndex({ fs, fork, lowerIo = () => {}, dir, root, exclude = () => [], prefs, onStatus = () => {}, spec: extra = {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, warn = console.warn }) {
  let child = null;
  let startedAt = 0;
  let failures = 0;          // ends by itself in a row (RESTART_MS)
  let restartTimer = null;
  let rebuiltAt = -Infinity;
  let rebuilding = false;
  let exited = null;      // resolves when the process has gone
  let last = null;        // its last status
  const pending = new Map(); // request id -> settle
  let nextRequest = 1;

  /** The index's folder: made 0700 (and its parent, if missing), and refused if it's a link or not ours. */
  function ensureDir() {
    const parent = path.dirname(dir);
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    try { fs.mkdirSync(dir, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory()) throw fail('ENOTDIR', 'The index’s folder isn’t a folder');
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw fail('EACCES', 'The index’s folder isn’t yours');
    if ((stat.mode & 0o777) !== 0o700) fs.chmodSync(dir, 0o700);
  }

  function start() {
    if (child || !prefs.get().on) return false;
    ensureDir();
    const { includeRepos, fts, hidden } = prefs.get();
    const made = fork();
    child = made;
    startedAt = now();
    exited = new Promise(resolve => made.onExit(() => {
      if (child === made) {
        // Not stopped by Atmos: started again, a while later each time it keeps ending.
        child = null;
        last = { ...(last || {}), state: last?.state === 'error' ? 'error' : 'stopped' };
        onStatus(status());
        restartLater();
      }
      for (const settle of pending.values()) settle({ ok: false, code: 'EGONE' });
      pending.clear();
      resolve();
    }));
    made.onMessage(message => {
      if (child !== made || !message || typeof message !== 'object') return;
      if (message.type === 'status' && message.status && typeof message.status === 'object') {
        last = message.status;
        onStatus(status());
        if (last.state === 'error' && last.error === 'ECORRUPT') void rebuild();
      }
      else if (message.type === 'reply' && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    });
    if (made.pid) lowerIo(made.pid);
    last = { state: 'starting' };
    made.post({ type: 'start', spec: { ...extra, root, file: path.join(dir, FILE), exclude: [...exclude(), Buffer.from(dir, 'utf8').toString('latin1')], includeRepos: includeRepos === true, fts: fts === true, hidden: hidden === true } });
    onStatus(status());
    return true;
  }

  function restartLater() {
    if (!prefs.get().on || restartTimer) return;
    failures = now() - startedAt >= RUN_WELL_MS ? 0 : failures + 1;
    const wait = RESTART_MS[Math.min(failures, RESTART_MS.length) - 1] ?? RESTART_MS[0];
    restartTimer = setTimer(() => { restartTimer = null; start(); }, wait);
    restartTimer?.unref?.();
  }

  /** A damaged index file: stopped, deleted, made again (once in REBUILD_EVERY_MS at most). */
  async function rebuild() {
    if (rebuilding || now() - rebuiltAt < REBUILD_EVERY_MS || !prefs.get().on) return;
    rebuilding = true;
    rebuiltAt = now();
    try {
      warn('[files-index] the index file is damaged: deleted, and made again');
      await stop();
      remove();
      last = null;
      start();
    } finally { rebuilding = false; }
  }

  async function stop() {
    clearTimer(restartTimer);
    restartTimer = null;
    if (!child) return;
    const going = exited;
    try { child.kill(); } catch { /* gone */ }
    child = null;
    await Promise.race([going, new Promise(resolve => setTimeout(resolve, STOP_WAIT_MS))]);
  }

  /** The index deleted: only its own files, each a regular file in its folder; then the folder, if that leaves it empty. */
  function remove() {
    let removed = 0;
    for (const name of FILES) {
      const file = path.join(dir, name);
      let stat;
      try { stat = fs.lstatSync(file); } catch { continue; }
      if (!stat.isFile()) continue;
      fs.unlinkSync(file);
      removed++;
    }
    try { fs.rmdirSync(dir); } catch { /* not there, or something else is in it: left */ }
    return removed;
  }

  function status() {
    const { on, includeRepos, fts, hidden } = prefs.get();
    return { on, includeRepos, fts, hidden, running: !!child, pid: child?.pid ?? null, ...(on ? last || { state: 'stopped' } : { state: 'off' }) };
  }

  return {
    start,
    stop,
    /** As Atmos starts: the index running if it's on; if it's off, anything left of one deleted. */
    boot() { if (prefs.get().on) return start(); remove(); return false; },
    status,
    /** Settings' switch. Off: the process stopped and the index deleted. Resolves the status. */
    async setOn(on) {
      prefs.set({ index: { ...prefs.get(), on: on === true } });
      if (on === true) start();
      else { await stop(); remove(); last = null; onStatus(status()); }
      return status();
    },
    /** Count files in projects; the name index (FTS); hidden files and folders indexed too. */
    setOptions(change) {
      const now = prefs.get();
      const next = { ...now };
      if (typeof change?.includeRepos === 'boolean') next.includeRepos = change.includeRepos;
      if (typeof change?.fts === 'boolean') next.fts = change.fts;
      if (typeof change?.hidden === 'boolean') next.hidden = change.hidden;
      prefs.set({ index: next });
      child?.post({ type: 'options', includeRepos: next.includeRepos, fts: next.fts, hidden: next.hidden === true });
      return status();
    },
    rescan() { child?.post({ type: 'rescan' }); },
    /** A question for the index (files-query.cjs, Stage 2): { ok, value | code }. */
    request(op, args = {}) {
      if (!child) return Promise.resolve({ ok: false, code: 'ENOINDEX' });
      const id = nextRequest++;
      return new Promise(resolve => {
        const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, code: 'ETIMEDOUT' }); }, 10_000);
        pending.set(id, reply => { clearTimeout(timer); resolve(reply); });
        child.post({ type: 'request', id, op, args });
      });
    },
    pid: () => child?.pid ?? null,
    remove,
  };
}

module.exports = { FILES, createFileIndex };
