'use strict';
/**
 * Atmos Files' Trash (docs/ATMOS_FILES.md), the freedesktop.org Trash specification
 * 1.0 in Node: the same Trash as GTK's, KDE's and gio's. Not `gio trash`:
 * listing and restoring through gio needs gvfs's trash:// (not installed on
 * every Atmos machine), and only doing it here says which name a file got
 * in the Trash, so undo can put back exactly that one.
 *
 *   home Trash   $XDG_DATA_HOME/Trash (~/.local/share/Trash), for what's on
 *                the same file system
 *   a drive's    $topdir/.Trash/<uid> when $topdir/.Trash is a real folder
 *                with the sticky bit, else $topdir/.Trash-<uid> (made 0700)
 *
 * Trashing writes info/<name>.trashinfo first (made exclusively, so two
 * trashings never share a name: "name", "name.2", …), then renames the
 * entry into files/<name>: the same file, never copied, so nothing is lost
 * if Atmos stops half-way. A file on a file system with no Trash of its own
 * that Files may use isn't trashed at all (never copied to another disk,
 * never deleted).
 *
 * Restoring renames files/<name> back where it was, only if nothing is
 * there now, and then removes that entry's own .trashinfo. Erasing (Delete
 * permanently, Empty Trash) is the one real delete in Atmos Files, and only
 * of what's already in a Trash's files/. A trashed folder's disk
 * usage goes into the Trash's directorysizes (spec 1.0), and out again when
 * it's restored.
 *
 * Checked against the specification (1.0, 2014; tests in
 * files-trash.test.cjs): the info file first, made with O_EXCL; Path
 * percent-encoded bytes, absolute in the home Trash, relative on a drive,
 * never through ".."; DeletionDate local time; $topdir/.Trash used only
 * when a real folder with the sticky bit (else .Trash-<uid>, made at once);
 * a file with no info listed as damaged. Where the spec leaves it open: a
 * failed move leaves its new .trashinfo behind (no unlink), which the
 * listing passes over (there's no file beside it).
 */
const fs = require('./disk-fs.cjs');
const path = require('path');
const { fsPath, fromBuffer, isInside, identity, renameNoReplace } = require('./files-paths.cjs');

const posix = path.posix;
const MAX_TRIES = 1000;      // "name.2" … before giving up
const MAX_LISTED = 20000;    // entries listed from one Trash
const MAX_INFO_BYTES = 64 * 1024;          // a .trashinfo (a path of 4,096 bytes percent-encoded is ~12 KB)
const MAX_SIZES_BYTES = 16 * 1024 * 1024;  // a directorysizes
const INFO = '.trashinfo';
const NAME_ROOM = 255 - INFO.length;
const fail = (code, message) => Object.assign(new Error(message), { code });

// The Path key: the path's bytes percent-encoded (RFC 2396's unreserved and '/' kept).
const KEEP = /[A-Za-z0-9\-_.!~*'()/]/;
const encodePath = bytes => [...bytes].map(char => (KEEP.test(char) ? char : `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)).join('');
function decodePath(text) {
  let bad = false;
  const out = text.replace(/%([0-9A-Fa-f]{2})?/g, (_, hex) => {
    if (!hex) { bad = true; return ''; }
    return String.fromCharCode(parseInt(hex, 16));
  });
  return bad || out.includes('\0') ? null : out;
}

const pad = number => String(number).padStart(2, '0');
/** DeletionDate: local time, YYYY-MM-DDThh:mm:ss. */
const deletionDate = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;

/** A .trashinfo's text: [Trash Info] with Path (absolute, or relative to the drive's top) and DeletionDate. */
function infoText(pathKey, date) {
  return `[Trash Info]\nPath=${encodePath(pathKey)}\nDeletionDate=${deletionDate(date)}\n`;
}

/** A .trashinfo's { path (byte string, as written), deletedAt (ms or null) }, or null. */
function parseInfo(text) {
  const lines = String(text).split('\n');
  if (lines[0]?.trim() !== '[Trash Info]') return null;
  let where = null, deletedAt = null;
  for (const line of lines.slice(1)) {
    if (line.startsWith('[')) break;
    if (line.startsWith('Path=') && where === null) where = decodePath(line.slice(5).trim());
    if (line.startsWith('DeletionDate=') && deletedAt === null) {
      const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(line.slice(13).trim());
      if (match) deletedAt = new Date(+match[1], match[2] - 1, +match[3], +match[4], +match[5], +match[6]).getTime();
    }
  }
  return where === null ? null : { path: where, deletedAt };
}

/** Where a name goes in the Trash: as it is, then "name.2", … (cut to fit with ".trashinfo"). */
function candidate(name, attempt) {
  const suffix = attempt === 1 ? '' : `.${attempt}`;
  return name.slice(0, NAME_ROOM - suffix.length) + suffix;
}

/**
 * Where a .trashinfo's Path puts the entry back, or null when it can't be
 * trusted: absolute only in the home Trash ("The system SHOULD support
 * absolute pathnames only in the home trash"), or inside the drive itself
 * (a stick from elsewhere can't send a file into your home); relative from
 * where the Trash is, never through "..".
 */
function originalOf(written, { top, dataHome }) {
  if (written.startsWith('/')) {
    const where = posix.normalize(written);
    if (written.split('/').includes('..')) return null;
    return top === null || (isInside(where, top) && where !== top) ? where : null;
  }
  if (!written || written.split('/').includes('..')) return null;
  // Relative: from the folder the Trash is in, $XDG_DATA_HOME for the home Trash. For a drive's,
  // its top folder (for .Trash/<uid> too, as GLib and KDE write and read it).
  return posix.normalize(posix.join(top === null ? dataHome : top, written));
}

/** directorysizes' lines: Map(name -> { size, mtime }) (names percent-decoded; bad lines passed over). */
function parseSizes(text) {
  const out = new Map();
  for (const line of String(text || '').split('\n')) {
    const match = /^(\d+) (\d+) (\S+)$/.exec(line);
    const name = match && decodePath(match[3]);
    if (name && !name.includes('/')) out.set(name, { size: Number(match[1]), mtime: Number(match[2]) });
  }
  return out;
}
const formatSizes = sizes => [...sizes].map(([name, { size, mtime }]) => `${size} ${mtime} ${encodePath(name).replace(/\//g, '%2F')}\n`).join('');

/** `root` and everything in it deleted for good: never through a link (a link goes itself), never onto another file system. */
async function removeTree({ fsp, uid }, root, rootStat) {
  const remove = async (where, st) => {
    if (st.dev !== rootStat.dev) throw fail('EBUSY', 'Another drive is mounted inside it');
    if (st.isDirectory() && !st.isSymbolicLink()) {
      if (st.uid === uid && (st.mode & 0o700) !== 0o700) await fsp.chmod(fsPath(where), (st.mode & 0o7777) | 0o700);
      for (const raw of await fsp.readdir(fsPath(where), { encoding: 'buffer' })) {
        const child = posix.join(where, fromBuffer(raw));
        const childStat = await fsp.lstat(fsPath(child)).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
        if (childStat) await remove(child, childStat);
      }
      await fsp.rmdir(fsPath(where));
    } else {
      await fsp.unlink(fsPath(where)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  };
  await remove(root, rootStat);
}

/**
 * createTrash({ fsp, uid, dataHome, mountOf, now }): `fsp` fs.promises;
 * `dataHome` $XDG_DATA_HOME (a byte string); `mountOf(real)` the mount
 * point holding a real path (files-places.cjs mounts, longest match).
 */
function createTrash({ fsp, uid, dataHome, mountOf, now = () => new Date() }) {
  const homeTrash = posix.join(dataHome, 'Trash');
  const sizeQueues = new Map(); // trash dir -> its directorysizes' writes, one after another
  let temps = 0;

  const lstatOrNull = async where => {
    try { return await fsp.lstat(fsPath(where)); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  const yours = stat => !!stat && stat.isDirectory() && !stat.isSymbolicLink() && stat.uid === uid;

  /**
   * A small file a Trash holds, read safely: never through a link (a drive
   * from elsewhere can make info/x.trashinfo a link to a FIFO, which would
   * hold a thread, or to /dev/zero, read without end), only a regular file,
   * and at most `max` bytes (ETOOBIG beyond). O_NONBLOCK so opening a FIFO
   * that slipped in returns at once.
   */
  async function readSmall(where, max) {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
    const handle = await fsp.open(fsPath(where), flags);
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw fail('EINVAL', 'Not a file');
      if (stat.size > max) throw fail('ETOOBIG', 'Too big');
      const buffer = Buffer.alloc(Math.min(stat.size, max));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close().catch(() => {});
    }
  }
  // $topdir/.Trash: a real folder with the sticky bit, or not used at all (neither to trash nor to restore from).
  const sharedOk = stat => !!stat && stat.isDirectory() && !stat.isSymbolicLink() && !!(stat.mode & 0o1000);

  // A Trash folder (and its files/ and info/) made if missing, and checked to be yours, a real folder, not a link.
  async function ready(dir, mode = 0o700) {
    for (const where of [dir, posix.join(dir, 'files'), posix.join(dir, 'info')]) {
      let stat = await lstatOrNull(where);
      if (!stat) {
        await fsp.mkdir(fsPath(where), { mode }).catch(error => { if (error.code !== 'EEXIST') throw error; });
        stat = await fsp.lstat(fsPath(where));
      }
      if (!yours(stat)) throw fail('ENOTRASH', 'That drive’s Trash isn’t usable');
    }
    return dir;
  }

  /** Whether an existing Trash `{ dir, top }` may be read and restored from (the same checks, nothing made). */
  async function usable({ dir, top }) {
    for (const where of [dir, posix.join(dir, 'files'), posix.join(dir, 'info')]) if (!yours(await lstatOrNull(where))) return false;
    if (top !== null && posix.basename(posix.dirname(dir)) === '.Trash' && posix.dirname(posix.dirname(dir)) === top) {
      return sharedOk(await lstatOrNull(posix.dirname(dir)));
    }
    return true;
  }

  async function homeDevice() {
    // The home Trash may not exist yet: the device of its nearest folder that does.
    for (let where = homeTrash; ; where = posix.dirname(where)) {
      const stat = await lstatOrNull(where);
      if (stat) return stat.dev;
      if (where === '/') return null;
    }
  }

  /** The Trash for a real path's entry (its stat given): { dir, top } (top null for the home Trash). */
  async function trashFor(real, stat) {
    if (stat.dev === await homeDevice()) {
      // $XDG_DATA_HOME may not exist yet on a new account (made as mkdir -p would; the Trash itself 0700).
      await fsp.mkdir(fsPath(dataHome), { recursive: true });
      return { dir: await ready(homeTrash), top: null };
    }
    // Another file system: its own Trash, or none (never copied into the home Trash, never deleted).
    const top = mountOf(real);
    if (!top || top === '/') throw fail('ENOTRASH', 'That drive has no Trash');
    const shared = posix.join(top, '.Trash');
    if (sharedOk(await lstatOrNull(shared))) {
      try { return { dir: await ready(posix.join(shared, String(uid))), top }; } catch { /* method (2) */ }
    }
    return { dir: await ready(posix.join(top, `.Trash-${uid}`)), top };
  }

  // Disk space used under an entry, as du -B1 counts it (blocks, the entry itself included; links not followed).
  async function diskUsage(root) {
    let total = 0, walked = 0;
    const stack = [root];
    while (stack.length && walked < 1000000) {
      const where = stack.pop();
      walked++;
      const stat = await lstatOrNull(where);
      if (!stat) continue;
      total += stat.blocks * 512;
      if (stat.isDirectory()) {
        let names = [];
        try { names = await fsp.readdir(fsPath(where), { encoding: 'buffer' }); } catch { /* unreadable */ }
        for (const name of names) stack.push(posix.join(where, fromBuffer(name)));
      }
    }
    return total;
  }

  /**
   * $trash/directorysizes changed by `change(sizes)` (a Map): read, changed,
   * written to a temporary file and renamed over it (the spec's atomic
   * update); one write at a time per Trash. Never fails the action.
   */
  function updateSizes(dir, change) {
    const file = posix.join(dir, 'directorysizes');
    const previous = sizeQueues.get(dir) || Promise.resolve();
    const next = previous.then(async () => {
      let text = '';
      // None yet, or not a plain file (it's renamed over): start afresh; one
      // too big to read is left as it is rather than rewritten without its lines.
      try { text = (await readSmall(file, MAX_SIZES_BYTES)).toString('latin1'); } catch (error) { if (error.code === 'ETOOBIG') return; }
      const sizes = parseSizes(text);
      if (!await change(sizes)) return;
      const temp = posix.join(dir, `.directorysizes.atmos-${process.pid}-${++temps}`);
      await fsp.writeFile(fsPath(temp), Buffer.from(formatSizes(sizes), 'latin1'), { flag: 'wx', mode: 0o600 });
      await fsp.rename(fsPath(temp), fsPath(file));
    }).catch(() => {});
    sizeQueues.set(dir, next);
    return next;
  }

  return {
    homeTrash,
    /** Once every directorysizes change asked for so far is written (each Trash's in turn). */
    settled: () => Promise.all([...sizeQueues.values()]),
    /** Whether a Trash may be listed and restored from (its folders yours and real; a shared .Trash with its sticky bit). */
    usable,
    /**
     * Moves the entry at the real path `real` (lstat'ed as `stat`; the
     * caller checked Files may change it) to its Trash:
     * { trash, name, id, original }. A folder's size goes into the Trash's
     * directorysizes, after (settled()).
     */
    async trash(real, stat) {
      const { dir, top } = await trashFor(real, stat);
      if (isInside(real, dir) || isInside(dir, real)) throw fail('EINVAL', 'That’s the Trash itself');
      const key = top ? posix.relative(top, real) : real;
      const base = posix.basename(real);
      for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
        const name = candidate(base, attempt);
        const info = posix.join(dir, 'info', name + INFO);
        try {
          await fsp.writeFile(fsPath(info), Buffer.from(infoText(key, now()), 'latin1'), { flag: 'wx', mode: 0o600 });
        } catch (error) {
          if (error.code === 'EEXIST') continue;
          throw error;
        }
        const into = posix.join(dir, 'files', name);
        // The info file is ours (made just now, exclusively); the name in files/ may still be taken by another program's.
        try { await renameNoReplace(fsp, real, into, { folder: stat.isDirectory() }); } catch (error) {
          // Not moved: the info file made for it goes (it would name another program's entry there as ours).
          await fsp.unlink(fsPath(info)).catch(() => {});
          if (error.code !== 'EEXIST') throw error;
          continue;
        }
        // Its disk use walked after: a big folder (node_modules) is in the Trash at once, its size line a moment later.
        if (stat.isDirectory()) {
          void updateSizes(dir, async sizes => {
            const infoStat = await fsp.stat(fsPath(info));
            sizes.set(name, { size: await diskUsage(into), mtime: Math.floor(infoStat.mtimeMs / 1000) });
            return true;
          });
        }
        return { trash: dir, name, id: identity(stat), original: real };
      }
      throw fail('EEXIST', 'Too many things of that name in the Trash');
    },

    /**
     * What's in the Trashes `dirs` ([{ dir, top }]: the home one, the
     * drives'): [{ trash, name, original, deletedAt, stat, damaged }],
     * at most MAX_LISTED from each. One with no readable info, or a Path
     * that can't be trusted, is listed `damaged` with no original (the
     * spec: "MUST be clearly presented as such"), and can't be restored.
     */
    async list(dirs) {
      const out = [];
      for (const { dir, top } of dirs) {
        if (!await usable({ dir, top })) continue;
        let names;
        try { names = await fsp.readdir(fsPath(posix.join(dir, 'files')), { encoding: 'buffer' }); } catch { continue; }
        for (const raw of names.slice(0, MAX_LISTED)) {
          const name = fromBuffer(raw);
          const stat = await lstatOrNull(posix.join(dir, 'files', name));
          if (!stat) continue;
          let parsed = null;
          try { parsed = parseInfo((await readSmall(posix.join(dir, 'info', name + INFO), MAX_INFO_BYTES)).toString('latin1')); } catch { /* no info, or not one to trust */ }
          const original = parsed ? originalOf(parsed.path, { top, dataHome }) : null;
          out.push({ trash: dir, name, original, deletedAt: parsed?.deletedAt ?? null, stat, damaged: original === null });
        }
      }
      return out;
    },

    /**
     * Puts files/<name> of the Trash `dir` back at `original`; throws EEXIST
     * if something is there now. `expectId`: undo's check that it's still
     * the entry that was trashed. The parent folder is made again if it's
     * gone (the caller checked Files may write there). Then, and only then,
     * that entry's own info/<name>.trashinfo is removed: the one unlink in
     * Atmos Files (asked for, 10 October 2026), and its directorysizes line.
     */
    async restore(dir, name, original, { expectId = null } = {}) {
      if (!name || name.includes('/') || name === '.' || name === '..') throw fail('EINVAL', 'Not in the Trash');
      const from = posix.join(dir, 'files', name);
      const stat = await fsp.lstat(fsPath(from));
      if (expectId && identity(stat) !== expectId) throw fail('ECHANGED', 'It’s no longer the same in the Trash');
      if (await lstatOrNull(original)) throw fail('EEXIST', 'Something of that name is there now');
      await fsp.mkdir(fsPath(posix.dirname(original)), { recursive: true });
      await renameNoReplace(fsp, from, original, { folder: stat.isDirectory() });
      const infoDir = posix.join(dir, 'info');
      const info = posix.join(infoDir, name + INFO);
      if (posix.dirname(info) === infoDir && posix.basename(info) === name + INFO) {
        const infoStat = await lstatOrNull(info);
        if (infoStat && infoStat.isFile()) await fsp.unlink(fsPath(info)).catch(() => {});
      }
      if (stat.isDirectory()) await updateSizes(dir, async sizes => sizes.delete(name));
      return { id: identity(stat) };
    },

    /**
     * Deletes files/<name> of the Trash `dir` for good (Delete permanently,
     * Empty Trash: asked for, 29 November 2026, always confirmed in the
     * window first), then its info/<name>.trashinfo and directorysizes line.
     * Only ever inside that Trash's files/: never through a link (a link is
     * removed itself, not what it points to), never onto another file system
     * mounted inside a trashed folder (EBUSY, and nothing there touched).
     * Folders of yours made read-only inside it are made writable first, so
     * they can be emptied. `expectId`: still the entry that was listed.
     * `tidy` false: many are going, and the caller calls tidySizes once after.
     */
    async erase(dir, name, { expectId = null, tidy = true } = {}) {
      if (!name || name.includes('/') || name === '.' || name === '..') throw fail('EINVAL', 'Not in the Trash');
      const filesDir = posix.join(dir, 'files');
      const from = posix.join(filesDir, name);
      if (posix.dirname(from) !== filesDir) throw fail('EINVAL', 'Not in the Trash');
      const stat = await lstatOrNull(from);
      if (stat) {
        if (expectId && identity(stat) !== expectId) throw fail('ECHANGED', 'It’s no longer the same in the Trash');
        await removeTree({ fsp, uid }, from, stat);
      }
      const infoDir = posix.join(dir, 'info');
      const info = posix.join(infoDir, name + INFO);
      if (posix.dirname(info) === infoDir) {
        const infoStat = await lstatOrNull(info);
        if (infoStat && (infoStat.isFile() || infoStat.isSymbolicLink())) await fsp.unlink(fsPath(info)).catch(() => {});
      }
      if (tidy) await this.tidySizes(dir);
      return { ok: true };
    },
    /** directorysizes without the lines of what's gone: what's deleted for good isn't still named there. */
    tidySizes: dir => updateSizes(dir, async sizes => {
      let changed = false;
      for (const name of [...sizes.keys()]) if (!await lstatOrNull(posix.join(dir, 'files', name))) changed = sizes.delete(name) || changed;
      return changed;
    }),
  };
}

module.exports = { createTrash, removeTree, infoText, parseInfo, originalOf, parseSizes, formatSizes, candidate };
