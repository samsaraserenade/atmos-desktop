'use strict';
/**
 * Folders you choose for a plugin (atmos.folders, SDK 1.20): a
 * sandboxed plugin declaring "folders": "read" or "write" in
 * plugin.json "permissions" asks for a folder, you pick it in the
 * system's folder dialog (plugin-asks.cjs extensions:folders), and from then on
 * it can list and read the files in it, and with "write" change them; nothing
 * else on your computer. 7 Dec 2026: Music needed full access only to read
 * the folders you gave it; this is that, without the rest.
 *
 * Kept in userData/extension-folders.json, by extension ("plugin:music": [
 * "/home/you/Music" ]), so a folder stays given across restarts until you
 * forget it in the plugin or Settings, or remove the plugin.
 *
 * What is never reachable, whatever was picked:
 *   - anything hidden: a file or folder whose name starts with "." at any
 *     depth (~/.config, where Atmos keeps its approvals; ~/.ssh; ~/.bashrc),
 *     so picking your home folder doesn't give away Atmos's own settings or
 *     a way to run code at login;
 *   - anything a symbolic link leads outside the folder (each path is
 *     resolved to where it really is, then checked);
 * and a folder can't be given at all if it is hidden, inside a hidden one,
 * the root of the file system or a system folder (/etc, /usr, ...), or
 * holds Atmos's own folder.
 *
 * Writes go to a file beside the target, then replace it in one rename: a
 * file is never left half written.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const MAX_FOLDERS = 32;                    // per plugin
const MAX_LISTED = 200000;                 // files one walk returns
const MAX_VISITED = 1000000;               // files and folders one walk looks at
const AT_ONCE = 4;                         // walks and reads of one plugin's at a time (the rest wait)
const MAX_READ = 1024 * 1024 * 1024;       // bytes one read returns
const MAX_WRITE = 1024 * 1024 * 1024;      // bytes one write takes
const SYSTEM = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib64', '/opt', '/proc', '/root', '/run', '/sbin', '/srv', '/sys', '/usr', '/var'];
// Under /run, only removable drives (udisks mounts them in /run/media/<you>).
const SYSTEM_EXCEPT = ['/run/media'];

class FolderError extends Error {
  constructor(message, name = 'NotAllowedError') { super(message); this.name = name; }
}

const hiddenPart = relative => relative.split(path.sep).some(part => part.startsWith('.') && part !== '.' && part !== '..');
const within = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/**
 * @param {object} options
 * @param {string} options.file        where grants are kept (userData/extension-folders.json)
 * @param {string} options.atmosDir    Atmos's own folder (userData): never inside a grant
 * @param {object} [options.fsImpl]
 */
function createFolderGrants({ file, atmosDir, fsImpl = fs, home = os.homedir() } = {}) {
  let grants = {};
  try {
    const read = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    for (const [ref, list] of Object.entries(read && typeof read === 'object' ? read : {})) {
      if (Array.isArray(list)) grants[ref] = list.filter(folder => typeof folder === 'string' && path.isAbsolute(folder));
    }
  } catch { grants = {}; }
  const persist = () => {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    const part = `${file}.${crypto.randomBytes(4).toString('hex')}.part`;
    fsImpl.writeFileSync(part, JSON.stringify(grants, null, 1));
    fsImpl.renameSync(part, file);
  };
  const real = target => {
    try { return fsImpl.realpathSync.native ? fsImpl.realpathSync.native(target) : fsImpl.realpathSync(target); } catch { return null; }
  };

  /** Why `folder` can't be given to a plugin, or null. */
  function pickProblem(folder) {
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) return 'that isn’t a folder';
    const where = real(folder);
    if (!where) return 'that folder can’t be read';
    let stat;
    try { stat = fsImpl.statSync(where); } catch { return 'that folder can’t be read'; }
    if (!stat.isDirectory()) return 'that isn’t a folder';
    if (where === path.parse(where).root) return 'the whole computer can’t be given: choose a folder';
    if (SYSTEM.some(system => within(where, system)) && !SYSTEM_EXCEPT.some(ok => within(where, ok))) return 'system folders can’t be given: choose one of yours';
    if (hiddenPart(where.slice(1))) return 'hidden folders can’t be given';
    const atmos = atmosDir && (real(atmosDir) || path.resolve(atmosDir));
    if (atmos && (within(atmos, where) || within(where, atmos))) {
      // Its home folder holds Atmos's (~/.config/atmos) only behind a hidden folder, which nothing reaches:
      // allowed. Atmos's folder anywhere else (in plain sight) can't be given.
      if (within(where, atmos) || !hiddenPart(path.relative(where, atmos))) return 'Atmos’s own folder can’t be given';
    }
    return null;
  }

  /** The folders `ref` was given, as they are now: [{ path, name }]. */
  function list(ref) {
    return (grants[ref] || []).map(folder => ({ path: folder, name: path.basename(folder) || folder }));
  }

  /** `folder` (picked in the dialog) given to `ref`: { path, name }. Throws if it can't be. */
  function add(ref, folder) {
    const problem = pickProblem(folder);
    if (problem) throw new FolderError(problem);
    const where = real(folder);
    const mine = grants[ref] || [];
    if (!mine.includes(where)) {
      if (mine.length >= MAX_FOLDERS) throw new FolderError(`at most ${MAX_FOLDERS} folders: forget one first`);
      grants[ref] = [...mine, where];
      persist();
    }
    return { path: where, name: path.basename(where) || where };
  }

  /** `folder` no longer given to `ref`. Whether it had been. */
  function forget(ref, folder) {
    const mine = grants[ref] || [];
    const left = mine.filter(one => one !== folder);
    if (left.length === mine.length) return false;
    if (left.length) grants[ref] = left; else delete grants[ref];
    persist();
    return true;
  }

  /** Every folder `ref` was given forgotten (it was removed). */
  function forgetAll(ref) {
    if (!grants[ref]) return;
    delete grants[ref];
    persist();
  }

  /**
   * Where `target` really is, if `ref` may reach it: inside a folder it was
   * given, nothing hidden on the way, after symbolic links. `mayBeNew`: a
   * file that doesn't exist yet (a write), checked by its folder.
   */
  function resolve(ref, target, { mayBeNew = false } = {}) {
    if (typeof target !== 'string' || !path.isAbsolute(target) || target.includes('\0')) throw new FolderError('a path inside a folder you were given is needed', 'TypeError');
    const asked = path.resolve(target);
    const roots = grants[ref] || [];
    const root = roots.find(folder => within(asked, folder));
    if (!root) throw new FolderError('that isn’t in a folder you were given');
    if (hiddenPart(path.relative(root, asked))) throw new FolderError('hidden files can’t be reached');
    let where = real(asked);
    if (!where && mayBeNew) {
      const folder = real(path.dirname(asked));
      where = folder && path.join(folder, path.basename(asked));
    }
    if (!where) throw new FolderError('that file can’t be found', 'NotFoundError');
    // The folder itself still where it was when picked (not since swapped for a link elsewhere).
    if (real(root) !== root) throw new FolderError('that folder has moved or gone: choose it again');
    if (!within(where, root) || hiddenPart(path.relative(root, where))) throw new FolderError('that leads outside the folder you were given');
    return where;
  }

  // ref -> { running, waiting }: AT_ONCE walks and reads each, in the order they were asked for.
  const busy = new Map();
  async function inTurn(ref, work) {
    const line = busy.get(ref) || { running: 0, waiting: [] };
    busy.set(ref, line);
    if (line.running < AT_ONCE) line.running += 1;
    else await new Promise(resolve => line.waiting.push(resolve)); // the one that ends hands its place on
    try { return await work(); } finally {
      const next = line.waiting.shift();
      if (next) next();
      else if ((line.running -= 1) === 0) busy.delete(ref);
    }
  }
  const walk = (ref, ...rest) => inTurn(ref, () => walkNow(ref, ...rest));
  const read = (ref, ...rest) => inTurn(ref, () => readNow(ref, ...rest));

  /**
   * The files under `folder` (one `ref` was given), hidden ones left out,
   * links not followed: [{ path, size, modified }], sorted. `extensions`: only
   * those (lower case, no dot).
   */
  async function walkNow(ref, folder, { extensions = null } = {}) {
    const root = resolve(ref, folder);
    const wanted = Array.isArray(extensions) && extensions.length ? new Set(extensions.map(e => String(e).toLowerCase().replace(/^\./, ''))) : null;
    const found = [];
    let visited = 0;
    const visit = async directory => {
      let entries;
      try { entries = await fsImpl.promises.readdir(directory, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (found.length >= MAX_LISTED || (visited += 1) > MAX_VISITED) return;
        if (entry.name.startsWith('.')) continue;
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) await visit(full);
        else if (entry.isFile()) {
          if (wanted && !wanted.has(path.extname(entry.name).slice(1).toLowerCase())) continue;
          let stat = null;
          try { stat = await fsImpl.promises.stat(full); } catch { continue; }
          found.push({ path: full, size: stat.size, modified: Math.round(stat.mtimeMs) });
        }
      }
    };
    await visit(root);
    // Under the path as it was given (a picked folder reached through a link keeps its name).
    const given = path.resolve(folder);
    return found.map(one => ({ ...one, path: given + one.path.slice(root.length) })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  /** A file's bytes, or `length` of them from `offset` (a negative offset counts from its end): { bytes, size }. */
  async function readNow(ref, target, { offset = 0, length = null } = {}) {
    const where = resolve(ref, target);
    // A pipe or a device never answers, or never ends: opened without waiting, and refused.
    const handle = await fsImpl.promises.open(where, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new FolderError('only files can be read');
      const { size } = stat;
      if (!Number.isFinite(offset)) offset = 0;
      let start = Math.trunc(offset);
      if (start < 0) start = Math.max(0, size + start);
      start = Math.min(start, size);
      let count = length == null ? size - start : Math.max(0, Math.min(Math.trunc(length), size - start));
      if (count > MAX_READ) throw new FolderError('a read is 1 GB at most: read it in parts', 'RangeError');
      const bytes = Buffer.alloc(count);
      let done = 0;
      while (done < count) {
        const { bytesRead } = await handle.read(bytes, done, count - done, start + done);
        if (!bytesRead) break;
        done += bytesRead;
      }
      return { bytes: done === count ? bytes : bytes.subarray(0, done), size };
    } finally { await handle.close(); }
  }

  /** A file's size and when it changed: { size, modified }. */
  async function stat(ref, target) {
    const { size, mtimeMs } = await fsImpl.promises.stat(resolve(ref, target));
    return { size, modified: Math.round(mtimeMs) };
  }

  /** The size `ref` may write to `target`, before its bytes are sent: throws if it may not. */
  function mayWrite(ref, target, size) {
    if (!Number.isSafeInteger(size) || size < 0) throw new FolderError('a size is a whole number of bytes', 'TypeError');
    if (size > MAX_WRITE) throw new FolderError('a file is 1 GB at most', 'RangeError');
    return resolve(ref, target, { mayBeNew: true });
  }

  /** `bytes` written as `target` (new or replaced, whole or not at all): { size }. */
  async function write(ref, target, bytes) {
    const where = mayWrite(ref, target, bytes?.byteLength);
    let mode = null;
    try {
      const was = await fsImpl.promises.lstat(where);
      if (!was.isFile()) throw new FolderError('only files can be written');
      mode = was.mode & 0o777;
    } catch (error) {
      if (error instanceof FolderError) throw error;
    }
    // Beside it, named like no file a listing shows (hidden), then put in its place.
    const part = path.join(path.dirname(where), `.${path.basename(where)}.${crypto.randomBytes(4).toString('hex')}.part`);
    try {
      await fsImpl.promises.writeFile(part, bytes, { flag: 'wx', mode: mode ?? 0o644 });
      if (mode != null) await fsImpl.promises.chmod(part, mode);
      await fsImpl.promises.rename(part, where);
    } catch (error) {
      await fsImpl.promises.rm(part, { force: true }).catch(() => {});
      throw new FolderError(`it couldn’t be written (${error.code || error.message})`, 'Error');
    }
    return { size: bytes.byteLength };
  }

  return { pickProblem, list, add, forget, forgetAll, resolve, walk, read, stat, mayWrite, write, refs: () => Object.keys(grants) };
}

module.exports = { createFolderGrants, FolderError, MAX_READ, MAX_WRITE, MAX_FOLDERS };
