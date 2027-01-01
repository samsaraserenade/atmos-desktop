'use strict';
/**
 * Atmos Files' paths (docs/ATMOS_FILES.md): how a path crosses
 * IPC, and where Files may read and change things. Everything the Files
 * window sends is checked here before the main process touches the disk.
 *
 * A Linux path is bytes, not text. In the main process a path is a "byte
 * string": each byte one latin1 character, so path.posix works on it ('/'
 * and '.' are the same byte either way) and fsPath() gives fs the exact
 * bytes back, a name that isn't UTF-8 included. Over IPC a path is a
 * string when it's valid UTF-8, else { bytes: base64 } (toIpc / fromIpc).
 *
 *   read     anywhere but /proc, /sys and /dev (the kernel's permissions
 *            decide the rest)
 *   write    inside a writable root: your home, your drives
 *            (/run/media/<you>, /media/<you>, the drives under /mnt), never
 *            inside a protected folder (Atmos's own user data, the
 *            thumbnail cache)
 *   change   (rename, move, Trash) what's strictly inside a writable root,
 *            never a root itself nor a folder holding a protected one
 *            (~/.config would take Atmos's data with it)
 *
 * What's changed is the entry itself: its parent's real path (symlinks
 * resolved) is checked, then the entry is lstat'ed, never followed, so a
 * symlink is renamed or trashed as a link and never its target.
 */
const { constants: FS } = require('fs');
const path = require('path');

const MAX_PATH = 4096; // bytes (PATH_MAX)
const MAX_NAME = 255;  // bytes (NAME_MAX)
const HIDDEN_ROOTS = Object.freeze(['/proc', '/sys', '/dev']);

const posix = path.posix;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** The bytes of a byte string, for fs. */
const fsPath = bytes => Buffer.from(bytes, 'latin1');
/** A Buffer from fs (encoding 'buffer') as a byte string. */
const fromBuffer = buffer => buffer.toString('latin1');

const utf8 = new TextDecoder('utf-8', { fatal: true });
/** The text of a byte string, or null when it isn't UTF-8. */
function textOf(bytes) {
  try { return utf8.decode(fsPath(bytes)); } catch { return null; }
}

/**
 * A path or name for the Files window: its text, or { bytes, text } when it
 * isn't UTF-8 (`text` with U+FFFD for what can't be read, for showing only).
 */
function toIpc(bytes) {
  const text = textOf(bytes);
  if (text !== null) return text;
  const buffer = fsPath(bytes);
  return { bytes: buffer.toString('base64'), text: buffer.toString('utf8') };
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** A byte string from what the window sent (a string or { bytes }), or null. Not yet checked as a path. */
function bytesFromIpc(value) {
  if (typeof value === 'string') {
    if (!value.isWellFormed() || value.length > MAX_PATH) return null;
    return Buffer.from(value, 'utf8').toString('latin1');
  }
  if (value && typeof value === 'object' && typeof value.bytes === 'string') {
    if (value.bytes.length > Math.ceil(MAX_PATH / 3) * 4 || !BASE64.test(value.bytes)) return null;
    const buffer = Buffer.from(value.bytes, 'base64');
    if (buffer.toString('base64') !== value.bytes) return null;
    return buffer.toString('latin1');
  }
  return null;
}

/**
 * An absolute path from the window, normalised ('.', '..', repeated and
 * trailing '/' gone), or throws EINVAL: absolute, no NUL, at most MAX_PATH
 * bytes, each name at most MAX_NAME.
 */
function pathFromIpc(value) {
  const bytes = bytesFromIpc(value);
  if (bytes === null || !bytes.startsWith('/') || bytes.includes('\0')) throw fail('EINVAL', 'Not a path');
  let normal = posix.normalize(bytes);
  if (normal.length > 1 && normal.endsWith('/')) normal = normal.slice(0, -1);
  if (normal.length > MAX_PATH || normal.split('/').some(name => name.length > MAX_NAME)) throw fail('ENAMETOOLONG', 'The path is too long');
  return normal;
}

// C0 controls and DEL: legal on Linux, but invisible or line-breaking wherever a name is shown.
const CONTROL = /[\u0000-\u001f\u007f]/;
/**
 * A name typed in Files (new folder, rename) as a byte string, or throws
 * EINVAL: text, not empty or only spaces, not '.' or '..', no '/', no
 * control character, at most MAX_NAME bytes.
 */
function newName(value) {
  if (typeof value !== 'string' || !value.isWellFormed()) throw fail('EINVAL', 'Not a name');
  if (!value.trim() || value === '.' || value === '..') throw fail('EINVAL', 'Not a name');
  if (value.includes('/')) throw fail('EINVAL', 'A name can’t have “/” in it');
  if (CONTROL.test(value)) throw fail('EINVAL', 'A name can’t have control characters in it');
  const bytes = Buffer.from(value, 'utf8').toString('latin1');
  if (bytes.length > MAX_NAME) throw fail('ENAMETOOLONG', 'The name is too long');
  return bytes;
}

/** Whether `child` is `parent` or inside it (byte strings, normalised). */
function isInside(child, parent) {
  if (child === parent) return true;
  return child.startsWith(parent === '/' ? '/' : `${parent}/`);
}
const strictlyInside = (child, parent) => child !== parent && isInside(child, parent);

/**
 * The rules, over real (symlink-free) paths: createPolicy({ writable,
 * protected }). `writable`: the roots Files may write in; `protected`:
 * folders inside them it never writes in.
 */
function createPolicy({ writable = [], protected: kept = [], hidden = HIDDEN_ROOTS } = {}) {
  const roots = [...new Set(writable)];
  const guarded = [...new Set(kept)];
  return {
    roots: () => roots.slice(),
    /** The folders inside the roots Files never writes in or gives away (Atmos's own data and caches). */
    guarded: () => guarded.slice(),
    /** Whether Files may read `real` (list it, look at it). */
    mayRead: real => !hidden.some(root => isInside(real, root)),
    /**
     * Whether what's at `real` may go somewhere else (copied by a paste, a
     * drop): readable, and not inside Atmos's own folders (its data, its
     * caches): what Atmos keeps stays where it is.
     */
    mayGive: real => !hidden.some(root => isInside(real, root)) && !guarded.some(folder => isInside(real, folder)),
    /** Whether Files may make something in the folder `real`, or change what's in it. */
    mayWrite: real => roots.some(root => isInside(real, root)) && !guarded.some(folder => isInside(real, folder)),
    /** Whether Files may rename, move or trash `real` itself. */
    mayChange: real => roots.some(root => strictlyInside(real, root))
      && !guarded.some(folder => isInside(real, folder) || isInside(folder, real))
      && !roots.some(root => isInside(root, real)),
  };
}

/**
 * The writable roots and protected folders for a user (not yet resolved to
 * real paths): your home and your drives; Atmos's user data, its cache
 * (`atmosCache`, $XDG_CACHE_HOME/atmos), its file index (`fileIndex`,
 * $XDG_DATA_HOME/atmos/files-index) and the thumbnail cache protected.
 * `drives`: mount points (files-places.cjs drives).
 */
function defaultRoots({ home, user, userData, thumbnails, atmosCache = null, fileIndex = null, drives = [] }) {
  const writable = [home];
  if (user) writable.push(`/run/media/${user}`, `/media/${user}`);
  for (const mount of drives) if (isInside(mount, '/mnt') && mount !== '/mnt') writable.push(mount);
  return { writable, protected: [userData, thumbnails, atmosCache, fileIndex].filter(Boolean) };
}

/** The real path of a byte string (fs.promises realpath, as bytes). */
async function realOf(fsp, bytes) {
  return fromBuffer(await fsp.realpath(fsPath(bytes), { encoding: 'buffer' }));
}

/**
 * A folder or file to read: { path, real }. `path` is the one asked for
 * (normalised), `real` with symlinks resolved; throws EACCES where Files
 * doesn't read.
 */
async function resolveRead(fsp, policy, value) {
  const asked = pathFromIpc(value);
  const real = await realOf(fsp, asked);
  if (!policy.mayRead(real) || !policy.mayRead(asked)) throw fail('EACCES', 'Atmos Files doesn’t open that');
  return { path: asked, real };
}

/** A folder to make things in: its real path, a directory Files may write in, else throws. */
async function resolveInto(fsp, policy, value) {
  const real = await realOf(fsp, pathFromIpc(value));
  const stat = await fsp.stat(fsPath(real));
  if (!stat.isDirectory()) throw fail('ENOTDIR', 'Not a folder');
  if (!policy.mayWrite(real)) throw fail('EACCES', 'Atmos Files doesn’t change things there');
  return real;
}

/**
 * An entry to rename, move or trash: { target, parent, name, stat }. The
 * parent's real path, the entry itself lstat'ed (a symlink stays a link);
 * throws when Files may not change it.
 */
async function resolveChange(fsp, policy, value) {
  const asked = pathFromIpc(value);
  if (asked === '/') throw fail('EACCES', 'Atmos Files doesn’t change that');
  const parent = await realOf(fsp, posix.dirname(asked));
  const name = posix.basename(asked);
  const target = posix.join(parent, name);
  const stat = await fsp.lstat(fsPath(target));
  if (!policy.mayChange(target)) throw fail('EACCES', 'Atmos Files doesn’t change that');
  return { target, parent, name, stat };
}

/** The identity Files and its undo know an entry by (device and inode). */
const identity = stat => `${stat.dev}:${stat.ino}`;

// link() can't do it here (a folder, another drive, FAT and some FUSE drives, protected_hardlinks): renamed after a check instead.
const NO_LINK = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EMLINK', 'ENOSYS', 'EACCES']);

/**
 * `from` (a real path, a byte string) moved to `to`, never over anything:
 * rename(2) replaces whatever is at `to`, so a check before it leaves a
 * moment in which a download finishing or a sync client's write there would
 * be lost. A file is linked at `to` (which fails, EEXIST, if anything is
 * there) and then unlinked where it was: the same file, never a copy. A
 * folder (rename never replaces one that isn't empty), or where link() can't
 * be used, is renamed after a last check. Throws EEXIST.
 */
async function renameNoReplace(fsp, from, to, { folder = false } = {}) {
  const taken = () => fail('EEXIST', 'Something of that name is there now');
  if (!folder) {
    let linked = false;
    try {
      await fsp.link(fsPath(from), fsPath(to));
      linked = true;
    } catch (error) {
      if (error?.code === 'EEXIST') throw taken();
      if (!NO_LINK.has(error?.code)) throw error;
    }
    if (linked) {
      try { await fsp.unlink(fsPath(from)); } catch (error) {
        // Couldn't take the old name away: the new one goes again, nothing changed.
        await fsp.unlink(fsPath(to)).catch(() => {});
        throw error;
      }
      return;
    }
  }
  try { await fsp.lstat(fsPath(to)); throw taken(); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  await fsp.rename(fsPath(from), fsPath(to));
}

/** Whether `name` (bytes) is one entry's name, not a path or a way out of the folder. */
const isName = name => !!name && !name.includes('/') && name !== '.' && name !== '..';

/** The file at the real path `real` opened to read: never through a link put there since, never waiting on a pipe. */
const openToRead = (fsp, real) => fsp.open(fsPath(real), FS.O_RDONLY | FS.O_NOFOLLOW | FS.O_NONBLOCK);

module.exports = { isName, openToRead,
  MAX_PATH, MAX_NAME, HIDDEN_ROOTS,
  fsPath, fromBuffer, textOf, toIpc, bytesFromIpc, pathFromIpc, newName,
  isInside, createPolicy, defaultRoots, realOf, resolveRead, resolveInto, resolveChange, identity, renameNoReplace,
};
