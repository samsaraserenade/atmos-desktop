'use strict';
/**
 * Atmos Files' index (docs/ATMOS_FILES.md, Phase 1, stage 2): what the
 * index says, checked by the main process before Files' window sees it.
 * The index is a convenience, never an authority: a row can be stale (the
 * file moved, deleted, replaced by a link) or, were its file or its process
 * ever tampered with, anything at all. So each row is checked as a path
 * typed by hand would be, and then some:
 *
 *   - its path a plain absolute one: no '.' or '..', no empty name, no NUL,
 *     no trailing '/', within PATH_MAX and NAME_MAX (files-paths.cjs);
 *   - inside the folder indexed (your home's real path), never inside one
 *     of Atmos's own (its data, caches, the thumbnail cache, the index) or
 *     /proc /sys /dev, and, unless hidden files and folders are indexed
 *     (Settings' "Include hidden folders": `hidden`, the main process's
 *     own setting, never the window's), no hidden name on the way under it
 *     (the index then holds none: a row that does was put there by hand);
 *   - every folder on the way a real one (its parent's real path is its
 *     parent: no link in the way);
 *   - there now, lstat'ed (never followed): what the index says it is (a
 *     regular file, a folder, a link: `kind` 0, 1, 2; a file unless said),
 *     with the device and inode the index has for it (a file swapped for a
 *     link, or for another file, since it was indexed is not it).
 *
 * What passes becomes an entry like a search result's (its path, name and
 * folder as files-paths.cjs toIpc gives them), so every action on it goes
 * through the same channels and checks as one in a folder. What fails is
 * left out and counted, never named.
 */
const path = require('path');
const P = require('./files-paths.cjs');

const posix = path.posix;
const CHECKS_AT_ONCE = 8;  // results checked at once (rows())

/** Whether `bytes` (a byte string) is a plain absolute path: normalised, no '.' or '..', within the limits. */
function plainPath(bytes) {
  if (typeof bytes !== 'string' || !bytes.startsWith('/') || bytes.includes('\0') || bytes.length > P.MAX_PATH) return false;
  if (bytes !== '/' && (bytes.endsWith('/') || posix.normalize(bytes) !== bytes)) return false;
  const names = bytes.split('/').slice(1);
  return names.every(name => name.length > 0 && name.length <= P.MAX_NAME && name !== '.' && name !== '..');
}

/**
 * createIndexResults({ fsp, policy, root, guarded }): `policy` the live
 * files-paths policy (mayRead), `root()` the indexed folder's real path,
 * `guarded()` Atmos's own real folders (async).
 */
function createIndexResults({ fsp, policy, root, guarded }) {
  /** One row ({ id, path, dev, ino }) checked: its entry, or null. `hidden`: hidden names may be on its way. */
  async function check(row, { top, never, reals = null, hidden = false } = {}) {
    const where = row?.path;
    if (!plainPath(where) || !Number.isSafeInteger(row.id) || !Number.isFinite(row.dev) || !Number.isFinite(row.ino)) return null;
    const kind = row.kind === 1 ? 'folder' : row.kind === 2 ? 'link' : row.kind == null || row.kind === 0 ? 'file' : null;
    if (!kind) return null;
    const home = top ?? await root();
    if (!P.isInside(where, home) || where === home) return null;
    // A hidden name on the way only when they're indexed (else the index doesn't hold them: a row that does is forged).
    if (!hidden && where.slice(home.length + 1).split('/').some(name => name.startsWith('.'))) return null;
    const own = never ?? await guarded();
    if (own.some(folder => P.isInside(where, folder)) || !policy.mayRead(where)) return null;
    const parent = posix.dirname(where);
    // One realpath per folder for a batch of results (most share a few).
    let real = reals?.get(parent);
    if (!real) { real = P.realOf(fsp, parent).catch(() => null); reals?.set(parent, real); }
    if (await real !== parent) return null;
    let stat;
    try { stat = await fsp.lstat(P.fsPath(where)); } catch { return null; }
    const isKind = kind === 'folder' ? stat.isDirectory() : kind === 'link' ? stat.isSymbolicLink() : stat.isFile();
    if (!isKind || stat.dev !== row.dev || stat.ino !== row.ino) return null;
    // A link: what it leads to, only to show it (never followed for anything else), as a folder's listing says.
    let target = null;
    if (kind === 'link') { try { const to = await fsp.stat(P.fsPath(where)); target = to.isDirectory() ? 'folder' : to.isFile() ? 'file' : 'other'; } catch { target = 'broken'; } }
    const name = posix.basename(where);
    const folder = parent === home ? '' : parent.slice(home === '/' ? 1 : home.length + 1);
    return {
      path: P.toIpc(where), name: P.toIpc(name), rel: P.toIpc(folder), rank: 0, depth: folder ? folder.split('/').length : 0,
      kind, target, size: kind === 'folder' ? 0 : stat.size, mtime: stat.mtimeMs, id: P.identity(stat),
      exec: kind === 'file' && (stat.mode & 0o111) !== 0, hidden: name.startsWith('.'), entry: row.id,
      // A folder's size: the index's total of everything indexed under it (a number only, for the Size column).
      ...(kind === 'folder' && Number.isFinite(row.total) && row.total >= 0 ? { total: row.total } : {}),
    };
  }
  return {
    check,
    /** Rows checked, in their order: { items, dropped } (what failed counted, never named). */
    async rows(rows, { hidden = false } = {}) {
      const list = Array.isArray(rows) ? rows : [];
      const top = await root();
      const never = await guarded();
      // Checked a few at once (each a realpath and an lstat or two), kept in
      // their order; one after another, 200 results took 6 ms of a keystroke.
      const reals = new Map();
      const checked = new Array(list.length).fill(null);
      let next = 0;
      const worker = async () => { while (next < list.length) { const at = next++; checked[at] = await check(list[at], { top, never, reals, hidden }); } };
      await Promise.all(Array.from({ length: Math.min(CHECKS_AT_ONCE, list.length) }, worker));
      const items = checked.filter(Boolean);
      return { items, dropped: list.length - items.length };
    },
  };
}

module.exports = { createIndexResults, plainPath };
