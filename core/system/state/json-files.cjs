'use strict';
/**
 * Small JSON files in user data (extension approvals and bindings, the
 * newest index times, update and browser settings): read with a fallback,
 * written so a crash leaves the old copy or the new one, never a torn one.
 *
 * writeJson writes a temporary file of its own (two writers never share
 * one), fsyncs it, renames it over the old one and fsyncs the folder. The
 * copy it replaces, if it won't parse, is set aside as `<file>.bad-<time>`
 * rather than lost; with `backup`, a good one is kept as `<file>.bak` (a
 * hard link: no extra write).
 *
 * readJson falls back quietly only when the file isn't there. One that
 * can't be read or parsed is said once, and, if it has a backup, set aside
 * and the backup put back in its place. Backups are for what protects you
 * when it's there (the newest index time each source served, a community
 * extension's binding to its repository, the ids Atmos's own sources list):
 * lost, they come back as they were one write ago rather than empty, and
 * with no backup they are re-established as before, from the next signed
 * index and install. Never for what grants something (approvals, a site's
 * permissions): one write ago could be an approval since removed, so those
 * fall back to their default (nothing granted). A file writeJson doesn't
 * keep (a package's manifest, an index beside a package you picked) has no
 * backup and is never moved.
 */
const fs = require('fs');
const path = require('path');

const warned = new Set();
function warnOnce(file, message, warn) {
  if (warned.has(file)) return;
  warned.add(file);
  warn(message);
}

const backupOf = file => `${file}.bak`;

function parseFile(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Writes `text` to `file` through a temporary file of its own, fsynced, then renamed. */
function replaceFile(file, text, { keepBackup = true } = {}) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`;
  const handle = fs.openSync(temporary, 'w', 0o600);
  try {
    fs.writeFileSync(handle, text);
    fs.fsyncSync(handle);
  } catch (error) {
    fs.closeSync(handle);
    fs.rmSync(temporary, { force: true });
    throw error;
  }
  fs.closeSync(handle);
  setAsideOrKeep(file, keepBackup);
  try {
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
  try {
    const folder = fs.openSync(dir, 'r');
    try { fs.fsyncSync(folder); } finally { fs.closeSync(folder); }
  } catch { /* best effort: some file systems refuse a folder's fsync */ }
}

/** The copy about to be replaced: set aside if it won't parse, else kept as the backup when asked. */
function setAsideOrKeep(file, keepBackup) {
  try {
    parseFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    try { fs.renameSync(file, `${file}.bad-${Date.now()}`); } catch { /* replaced anyway */ }
    return;
  }
  if (!keepBackup) return;
  try {
    fs.rmSync(backupOf(file), { force: true });
    fs.linkSync(file, backupOf(file));
  } catch { /* no backup this time (a file system without hard links) */ }
}

function readJson(file, fallback, { warn = console.warn } = {}) {
  try {
    return parseFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    // Only a file writeJson keeps (it has a backup) is set aside and restored; anything else is left as it is.
    let restored;
    try { restored = parseFile(backupOf(file)); } catch { restored = undefined; }
    if (restored === undefined) {
      warnOnce(file, `[json-files] ${path.basename(file)} can't be read (${error.code || error.message}); using the default`, warn);
      return fallback;
    }
    const aside = `${file}.bad-${Date.now()}`;
    try {
      // Unparseable (no error code): kept aside. Unreadable (EACCES, EIO): left where it is.
      if (!error.code) fs.renameSync(file, aside);
      replaceFile(file, JSON.stringify(restored, null, 2), { keepBackup: false });
    } catch { /* still returned; written again at the next save */ }
    warnOnce(file, `[json-files] ${path.basename(file)} can't be read (${error.code || error.message}); using the copy from before its last write${error.code ? '' : ` (the unreadable one kept as ${path.basename(aside)})`}`, warn);
    return restored;
  }
}

/** Written whole, through a fsynced temporary file renamed over the old one; `backup` keeps that one as `<file>.bak`. */
function writeJson(file, value, { backup = false } = {}) {
  replaceFile(file, JSON.stringify(value, null, 2), { keepBackup: backup });
}

module.exports = { readJson, writeJson };
