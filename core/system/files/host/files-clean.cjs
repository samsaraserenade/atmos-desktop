'use strict';
/**
 * What a drive could do without (21 Dec 2026), for the panel Files shows
 * when you open a drive (cleanup.js). A short fixed list, only of things
 * nothing misses:
 *
 *   trash      this drive's Trash (files-host.cjs erases it, for good)
 *   packages   pacman's old downloads; the version installed and the one
 *              before it stay. Root's: linux/programs/atmos-clean-packages does it, in
 *              the Terminal, with your password; here it's only measured
 *   downloads  what developer tools downloaded and fetch again when they
 *              need it (DOWNLOADS), each a real folder of yours, never a link
 *
 * Never here: graphics caches (games stutter while they're made again), a
 * browser's, AI models, logs (kept to a size already).
 */
const posix = require('path').posix;

const LEAST = 50 * 1024 * 1024; // less than this isn't worth a row (the Trash has one with anything in it)
const DU = '/usr/bin/du';
const PACKAGES = '/var/cache/pacman/pkg';
const CLEAN_PACKAGES = '/usr/lib/atmos/clean-packages';
// [what it's called, where: in ~/.cache, or in your home]
const DOWNLOADS = Object.freeze([
  ['pip', 'cache', 'pip'], ['uv', 'cache', 'uv'], ['npm', 'home', '.npm/_cacache'], ['yarn', 'cache', 'yarn'],
  ['Go', 'cache', 'go-build'], ['Electron', 'cache', 'electron'], ['electron-builder', 'cache', 'electron-builder'], ['node-gyp', 'cache', 'node-gyp'],
]);

/** The drive `where` is on, of `mounts` (its longest one above it), else the system's ('/'). */
const driveOf = (where, mounts) => mounts.filter(mount => where === mount || where.startsWith(`${mount}/`)).sort((a, b) => b.length - a.length)[0] || '/';

/**
 * `run(file, args)` → its stdout, or null (failed); `textOf(path)` a path as an argument; `lstat(path)` or null;
 * `remove(path, stat)` a tree removed without leaving it (files-trash.cjs removeTree).
 */
function createClean({ run, lstat, remove, textOf = String, home, cacheHome, uid, packages = PACKAGES, cleaner = CLEAN_PACKAGES }) {
  async function measure(paths) {
    if (!paths.length) return 0;
    // du says 1 when something in it couldn't be read: what it printed is still right.
    const out = await run(DU, ['-sx', '--block-size=1', '--', ...paths.map(textOf)]);
    return String(out || '').split('\n').reduce((sum, line) => sum + (Number(/^(\d+)\t/.exec(line)?.[1]) || 0), 0);
  }
  /** The tools' caches on `drive`, there and yours: [{ name, path, stat }]. */
  async function downloads(drive, mounts) {
    const found = [];
    for (const [name, base, rel] of DOWNLOADS) {
      const path = posix.join(base === 'home' ? home : cacheHome, rel);
      if (driveOf(path, mounts) !== drive) continue;
      const stat = await lstat(path);
      if (stat?.isDirectory() && stat.uid === uid) found.push({ name, path, stat });
    }
    return found;
  }
  return {
    /** [{ id, bytes, count | names }], biggest first. `trash`: { dirs: this drive's Trashes' files/, count }. */
    async look(drive, mounts, trash) {
      const mine = await downloads(drive, mounts);
      const [trashed, fetched, old] = await Promise.all([
        trash.count ? measure(trash.dirs) : 0,
        measure(mine.map(item => item.path)),
        drive === driveOf(packages, mounts) && await lstat(cleaner) ? run(cleaner, ['--size']) : null,
      ]);
      const [, packageBytes, packageCount] = /^(\d+) (\d+)\n?$/.exec(old || '') || [];
      return [
        { id: 'trash', bytes: trashed, count: trash.count },
        { id: 'packages', bytes: Number(packageBytes) || 0, count: Number(packageCount) || 0 },
        { id: 'downloads', bytes: fetched, names: mine.map(item => item.name) },
      ].filter(item => item.bytes >= LEAST || (item.id === 'trash' && item.count)).sort((a, b) => b.bytes - a.bytes);
    },
    async clearDownloads(drive, mounts) {
      let failed = 0;
      for (const item of await downloads(drive, mounts)) { try { await remove(item.path, item.stat); } catch { failed++; } }
      return { failed };
    },
  };
}

module.exports = { createClean, driveOf, DOWNLOADS, LEAST, CLEAN_PACKAGES };
