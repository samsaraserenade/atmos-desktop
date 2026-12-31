'use strict';
/**
 * Atmos's own saved state (appearance, panels, the taskbar…:
 * persist.js's blob), kept by the main process in user data rather than in
 * the page's localStorage. With more than one window of Atmos's page (the
 * Linux session's shell) they would share one
 * localStorage and each write its whole copy over the others'; here there
 * is one copy, and windows ask for it and send theirs.
 *
 * The blob is persist.js's JSON, kept as text: it can be tens of MB (imported
 * fonts are data URLs inside it), so it is checked for shape and size, not
 * parsed, on every save. It is parsed once, when read from disk, so a broken
 * file is set aside (and the page falls back to its localStorage copy, see
 * persist.js) instead of being handed out.
 *
 * Writes are atomic (a temporary file, fsync, rename). Ordinary saves are
 * written shortly after the last one, without holding up the main process;
 * `sync` saves (the page unloading) and flush() (Atmos quitting) write at
 * once. A later write always wins: an asynchronous write that finishes after
 * a newer one was written is dropped (its check and rename are one step on
 * the main thread, as the sync write is). One that fails (a full disk) is said
 * once, onTrouble(error), and tried again until it's written.
 */
const path = require('path');

const MAX_CHARS = 64 * 1024 * 1024; // localStorage allowed about 50M characters per origin
const WRITE_DELAY_MS = 300;
const RETRY_MS = 5000; // after a write that failed (a full disk)

function createShellState({ file, fs = require('fs'), delayMs = WRITE_DELAY_MS, maxChars = MAX_CHARS, warn = console.warn, setTimer = setTimeout, clearTimer = clearTimeout, onTrouble = () => {} }) {
  let loaded = false;
  let raw = null;         // the blob's text, or null when nothing is saved
  let revision = 0;       // counts saves this session
  let written = 0;        // the revision last on disk
  let timer = null;
  let writing = null;     // the asynchronous write in flight
  let troubled = false;   // the last write failed, and it's been said

  function read() {
    if (loaded) return;
    loaded = true;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return; } // nothing saved yet
    try {
      const value = JSON.parse(text);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
      raw = text;
    } catch (error) {
      const aside = `${file}.unreadable-${Date.now()}`;
      warn(`[shell-state] ${path.basename(file)} is unreadable (${error.message}); kept as ${path.basename(aside)}`);
      try { fs.renameSync(file, aside); } catch { /* leave it */ }
    }
  }

  /** What is saved: { raw: text or null, revision }. */
  function load() {
    read();
    return { raw, revision };
  }

  /** Whether `text` looks like persist.js's blob: a JSON object's text, within the limit. */
  function acceptable(text) {
    if (typeof text !== 'string' || text.length < 2 || text.length > maxChars) return false;
    return /^\s*\{/.test(text) && /\}\s*$/.test(text);
  }

  function temporaryFor(kind) {
    return `${file}.${process.pid}.${kind}.tmp`;
  }

  function writeNow() {
    if (written === revision) return;
    const at = revision;
    const temporary = temporaryFor('sync');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const handle = fs.openSync(temporary, 'w');
    try {
      fs.writeFileSync(handle, raw);
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    fs.renameSync(temporary, file);
    written = at;
  }

  async function writeLater() {
    if (written === revision) return;
    const at = revision;
    const text = raw;
    const temporary = temporaryFor('async');
    const promises = fs.promises;
    await promises.mkdir(path.dirname(file), { recursive: true });
    const handle = await promises.open(temporary, 'w');
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    // A newer copy reached the disk meanwhile (a sync save): this one is stale.
    if (written >= at) { await promises.rm(temporary, { force: true }); return; }
    // Checked and renamed in one step on this thread, as writeNow is: an
    // asynchronous rename could land after a sync save that came during it,
    // putting this older copy over the newer one.
    fs.renameSync(temporary, file);
    written = at;
    troubled = false;
  }

  function schedule(delay = delayMs) {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      if (writing) { schedule(); return; } // one write at a time; the next picks up the latest
      writing = writeLater()
        .catch(error => {
          if (troubled) return; // tried again below, said once
          troubled = true;
          warn(`[shell-state] could not write ${path.basename(file)}: ${error.message}`);
          onTrouble(error);
        })
        .finally(() => { writing = null; if (written !== revision) schedule(troubled ? RETRY_MS : delayMs); });
    }, delay);
    timer?.unref?.();
  }

  /** Replace the saved blob. Returns false when `text` isn't one. */
  function save(text, { sync = false } = {}) {
    if (!acceptable(text)) return false;
    read();
    raw = text;
    revision += 1;
    if (sync) {
      if (timer !== null) { clearTimer(timer); timer = null; }
      writeNow();
    } else {
      schedule();
    }
    return true;
  }

  /** Write anything pending, now (Atmos quitting). */
  function flush() {
    if (timer !== null) { clearTimer(timer); timer = null; }
    try { writeNow(); } catch (error) { warn(`[shell-state] could not write ${path.basename(file)}: ${error.message}`); }
  }

  return { load, save, flush };
}

module.exports = { createShellState };
