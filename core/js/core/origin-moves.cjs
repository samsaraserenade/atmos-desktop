'use strict';
/**
 * Moving an extension's storage into an origin of its own (main.js wires it).
 *
 * An extension with full access with "isolation": "origin" runs in an origin of its
 * own. What it kept in the shared first-party origin before (its manifest's
 * "legacyStorage.sharedOrigin") is copied across once, before its frames
 * start (extension-origin-move.js), and the shared copies are deleted at a
 * later start, once it has run from its own. If the copy fails, it runs
 * from the shared origin this session, where its data still is, and the
 * move is tried again at the next start. Records: extension-origin-moves.json.
 * A copy counts only once its record is saved: one made but not recorded is
 * made again at the next start, over whatever the extension saved since.
 */

const fs = require('fs');
const path = require('path');

/**
 * @param {object} options
 * @param {import('electron').App} options.app
 * @param {typeof import('electron').WebContentsView} options.WebContentsView
 * @param {object} options.frames          extension-frames.cjs
 * @param {string} options.appOrigin       Atmos's own pages' origin (atmos-app://local)
 * @param {() => object[]} options.framedEntries  the framed extensions, as main.js lists them
 */
function createOriginMoves({ app, WebContentsView, frames, appOrigin, framedEntries }) {
  const _MOVES_FILE = path.join(app.getPath('userData'), 'extension-origin-moves.json');
  const _SESSION = new Date().toISOString();
  // Unpackaged, --origin-move-timeout=<ms> changes it (the end-to-end check
  // makes one move fail this way).
  const _MOVE_TIMEOUT_MS = (() => {
    const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--origin-move-timeout='));
    const value = flag ? Number(flag.slice('--origin-move-timeout='.length)) : NaN;
    return Number.isFinite(value) && value > 0 ? value : 180_000;
  })();
  let _moveInProgress = null; // { host, removeHost }: the move (or removal) whose pages are served
  const _moveProblems = new Map(); // ref → reason, for Settings

  const _MOVES_BACKUP = `${_MOVES_FILE}.bak`;

  /** A record file's moves; null if there's no such file. Throws if it can't be read. */
  function _readMoveRecord(file) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    const saved = JSON.parse(text);
    if (saved?.format !== 1 || !saved.moves || typeof saved.moves !== 'object') throw new Error('not a record of moves');
    return saved.moves;
  }

  /**
   * The moves made so far: from the record (asked twice: a scanner may hold
   * it a moment), else from its backup (a write cut short), else none. With
   * none, a move is made again: it copies only what the shared origin still
   * holds, which is nothing once a move's shared copies are cleaned, and the
   * record is written anew. (Moving nothing while it can't be read left it
   * unreadable for good, and data stranded with it.)
   */
  function _readMoves() {
    for (const file of [_MOVES_FILE, _MOVES_BACKUP]) {
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const moves = _readMoveRecord(file);
          if (moves) return moves;
          break; // no such file: its backup
        } catch (error) {
          console.warn(`[extensions] couldn't read ${path.basename(file)}:`, error.message);
          if (attempt === 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
        }
      }
    }
    return {};
  }

  /** Written whole and flushed to disk, then renamed into place. */
  function _writeRecordFile(file, text) {
    const temporary = `${file}.tmp`;
    const handle = fs.openSync(temporary, 'w');
    try {
      fs.writeFileSync(handle, text);
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    fs.renameSync(temporary, file);
  }

  function _writeMoves(moves) {
    const text = JSON.stringify({ format: 1, moves }, null, 2);
    _writeRecordFile(_MOVES_FILE, text);
    try { _writeRecordFile(_MOVES_BACKUP, text); } catch (error) { console.warn('[extensions] could not back up the record of storage moves:', error.message); }
  }

  /**
   * Run `script` (frames.storageHostScript) in Core's hidden storage page: an
   * atmos-app page, so its frames see the same storage as extension frames in
   * the Atmos window (Chromium keys a frame's storage by the page it is in).
   */
  async function _withStoragePage(allowImportHost, script, timeoutMs, { removeHost = null } = {}) {
    const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    _moveInProgress = { host: allowImportHost, removeHost };
    let timer;
    try {
      await view.webContents.loadURL(`${appOrigin}/__atmos/storage.html`);
      const run = view.webContents.executeJavaScript(script);
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`it took longer than ${Math.max(1, Math.round(timeoutMs / 1000))} s`)), timeoutMs); });
      return await Promise.race([run, timeout]);
    } finally {
      clearTimeout(timer);
      _moveInProgress = null;
      view.webContents.close();
    }
  }

  function _moveOne(entry, spec) {
    const from = `${frames.SCHEME}://${frames.FIRST_PARTY_HOST}`;
    return _withStoragePage(frames.frameHost(entry), frames.storageHostScript({ from, to: frames.frameOrigin(entry), spec }), _MOVE_TIMEOUT_MS);
  }

  async function _moveToOwnOrigins() {
    const moves = _readMoves();
    for (const entry of framedEntries()) {
      const spec = frames.sharedOriginMove(entry);
      const ref = `${entry.kind}:${entry.id}`;
      if (!spec || moves[ref]?.status === 'copied') continue;
      const started = Date.now();
      let reason;
      try {
        const copied = await _moveOne(entry, spec);
        const record = { status: 'copied', session: _SESSION, at: new Date().toISOString(), spec, copied };
        try {
          // Recorded before anything uses the new origin.
          _writeMoves({ ...moves, [ref]: record });
        } catch (error) {
          throw new Error(`its record couldn't be saved: ${error.message}`);
        }
        moves[ref] = record;
        console.log(`[extensions] moved ${ref}'s storage into ${frames.frameOrigin(entry)} in ${Date.now() - started}ms:`, JSON.stringify(copied));
        continue;
      } catch (error) {
        reason = error?.message || String(error);
      }
      // Run from the shared origin this session, where its data still is.
      entry.originFallback = true;
      moves[ref] = { status: 'failed', at: new Date().toISOString(), error: reason, attempts: (moves[ref]?.attempts || 0) + 1 };
      _moveProblems.set(ref, `Its data couldn't be moved to storage of its own (${reason}); it uses the shared storage this session, and Atmos tries again at the next start`);
      console.error(`[extensions] could not move ${ref}'s storage; using the shared origin this session:`, reason);
      try { _writeMoves(moves); } catch (error) { console.error('[extensions] could not record storage moves:', error.message); }
    }
  }

  /**
   * Full access extensions that moved to an origin of their own ("isolation":
   * "origin") may have left databases in the shared first-party origin, where
   * every other extension with full access can read them. Delete the ones each
   * declares ("legacyStorage.sharedOriginIndexedDB") once, from a hidden page
   * in that origin; nothing else there is touched. Done jobs are recorded, so
   * this runs again only if an extension's list changes.
   */
  async function _cleanUpSharedOriginStorage() {
    // (Before Atmos 0.12 this ran in a top-level page of the shared origin,
    // which Chromium gives other storage than frames inside the Atmos window,
    // so it deleted nothing; the v2 record makes it run again, as frames.)
    const markerPath = path.join(app.getPath('userData'), 'shared-origin-cleanup-v2.json');
    let done = {};
    try { done = JSON.parse(fs.readFileSync(markerPath, 'utf8')) || {}; } catch { /* first run */ }
    const jobs = framedEntries()
      .map(entry => ({ key: `${entry.kind}:${entry.id}`, patterns: frames.sharedOriginCleanupPatterns(entry), keys: [] }))
      .filter(job => job.patterns.length && JSON.stringify(done[job.key]) !== JSON.stringify(job.patterns));
    // Storage moved into an extension's own origin at an earlier start (so it
    // has run from there since): its shared copies go.
    const moves = _readMoves();
    for (const [ref, move] of Object.entries(moves)) {
      if (move.status !== 'copied' || move.cleaned || move.session === _SESSION) continue;
      jobs.push({ key: ref, patterns: move.spec?.indexedDB || [], keys: move.spec?.localStorage || [], move: true });
    }
    if (!jobs.length) return;

    const from = `${frames.SCHEME}://${frames.FIRST_PARTY_HOST}`;
    try {
      for (const job of jobs) {
        const deleted = await _withStoragePage(null, frames.storageHostScript({ from, remove: { indexedDB: job.patterns, localStorage: job.keys } }), 60_000);
        console.log(`[main] removed ${job.key}'s old shared-origin storage:`, (deleted || []).join(', ') || 'none');
        if (job.move) moves[job.key] = { ...moves[job.key], cleaned: new Date().toISOString() };
        else done[job.key] = job.patterns;
      }
    } catch (error) {
      console.error('[main] shared-origin storage cleanup failed (will retry next launch):', error);
    }
    try {
      const temporary = `${markerPath}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(done, null, 2));
      fs.renameSync(temporary, markerPath);
      if (jobs.some(job => job.move)) _writeMoves(moves);
    } catch (error) {
      console.error('[main] could not record the shared-origin cleanup:', error.message);
    }
  }

  return {
    withStoragePage: _withStoragePage,
    moveToOwnOrigins: _moveToOwnOrigins,
    cleanUpSharedOriginStorage: _cleanUpSharedOriginStorage,
    /** { host, removeHost } while a move's (or a removal's) pages are served, else null. */
    inProgress: () => _moveInProgress,
    /** ref → reason, for Settings. */
    problems: _moveProblems,
  };
}

module.exports = { createOriginMoves };
