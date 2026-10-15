'use strict';
/**
 * The folders Audio Player may read: the ones you picked in its folder
 * dialog, and nothing else.
 *
 * The main process (main.cjs) runs with your account's rights, so it could
 * read anywhere; this keeps it to your library. Every path a frame sends —
 * listing a folder, reading tags or a cover, streaming a track, showing a
 * file in Explorer — must sit inside one of these folders.
 *
 * - add(): only from the native folder dialog (you chose it).
 * - keepOnly(): the frame reports which folders the library still uses after
 *   a change; anything else is forgotten. It can only shrink the list.
 * - adopt(): once, when this list is first created, the folders a library
 *   already had are taken over, so existing libraries keep working.
 * - pickFiles(): the files you chose in its file dialog ("Open file"),
 *   only from that dialog; each pick replaces the last (they're the
 *   playlist). Readable as files, not their folders.
 *
 * Stored as JSON in Atmos's data folder (audio-player/library-folders.json).
 */

const MAX_PICKED = 1000;

function createLibraryRoots({ fs, path, file }) {
  let roots = null;   // absolute, resolved paths
  let files = [];     // files picked in the file dialog (the playlist), absolute, resolved
  let existed = false;

  function load() {
    if (roots) return;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      roots = Array.isArray(saved?.folders) ? saved.folders.filter(value => typeof value === 'string' && path.isAbsolute(value)) : [];
      files = Array.isArray(saved?.files) ? saved.files.filter(value => typeof value === 'string' && path.isAbsolute(value)).slice(0, MAX_PICKED) : [];
      existed = true;
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('[audio-player] library folder list unreadable; starting empty:', error.message);
      roots = [];
      files = [];
      existed = error.code !== 'ENOENT';
    }
  }

  function persist() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, folders: roots, ...(files.length ? { files } : {}) }, null, 2));
    fs.renameSync(temporary, file);
    existed = true;
  }

  const same = (a, b) => path.relative(a, b) === '';
  const insideRoot = (target, root) => {
    const relative = path.relative(root, target);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  };
  const clean = value => (typeof value === 'string' && path.isAbsolute(value) ? path.resolve(value) : null);
  // Where a path really leads (links and junctions followed), or null when
  // there's nothing there (yet). The system's own call first; where it
  // fails (EISDIR on some Windows drives: RAM disks, Google Drive's), the
  // one in JavaScript.
  const realBy = (resolve, value) => {
    try { return resolve(value); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; }
  };
  const real = value => {
    if (typeof fs.realpathSync !== 'function') return value;
    if (typeof fs.realpathSync.native !== 'function') return realBy(fs.realpathSync, value);
    try { return realBy(fs.realpathSync.native, value); }
    catch { return realBy(fs.realpathSync, value); }
  };
  // A picked folder whose own real path can't be read leads nowhere; the
  // others still count.
  const realRoot = root => { try { return real(root) ?? root; } catch { return null; } };

  return {
    list() { load(); return [...roots]; },

    add(folder) {
      load();
      const resolved = clean(folder);
      if (!resolved) throw new Error('A valid absolute folder path is required.');
      if (!roots.some(root => same(root, resolved))) { roots.push(resolved); persist(); }
      return resolved;
    },

    /** The files just chosen in the file dialog: these, and no others picked before. */
    pickFiles(paths) {
      load();
      files = (Array.isArray(paths) ? paths : []).map(clean).filter(Boolean).slice(0, MAX_PICKED);
      persist();
      return [...files];
    },

    /** Forget every folder not in `folders` (never adds one). */
    keepOnly(folders) {
      load();
      const keep = (Array.isArray(folders) ? folders : []).map(clean).filter(Boolean);
      const next = roots.filter(root => keep.some(folder => same(root, folder)));
      if (next.length !== roots.length) { roots = next; persist(); }
      return [...roots];
    },

    /** One-time handover of an existing library's folders. */
    adopt(folders) {
      load();
      if (existed) return { adopted: false, folders: [...roots] };
      for (const folder of (Array.isArray(folders) ? folders : []).map(clean).filter(Boolean)) {
        if (!roots.some(root => same(root, folder))) roots.push(folder);
      }
      persist();
      return { adopted: true, folders: [...roots] };
    },

    /**
     * Whether `target` (a file or folder) is inside one of the folders: as
     * written, and, if it's there, where it really leads, since reading
     * follows links (a link inside a folder can lead out of it). A folder
     * you picked may be a link itself.
     */
    contains(target) {
      load();
      const resolved = clean(target);
      if (!resolved) return false;
      // A file you picked, itself (where it really leads is what you chose).
      if (files.some(file => same(file, resolved))) return true;
      if (!roots.some(root => insideRoot(resolved, root))) return false;
      const actual = real(resolved);
      if (actual === null) return true;
      // The folder it's in as written first: nearly always the one, and
      // each is a call to the disk.
      const ordered = [...roots.filter(root => insideRoot(resolved, root)), ...roots.filter(root => !insideRoot(resolved, root))];
      return ordered.some(root => {
        const target = realRoot(root);
        return target !== null && insideRoot(actual, target);
      });
    },

    /** The resolved path, or an error naming why it was refused. */
    check(target) {
      const resolved = clean(target);
      if (!resolved) throw new Error('A valid absolute path is required.');
      if (!this.contains(resolved)) throw new Error('That path is not in your music library.');
      return resolved;
    },
  };
}

module.exports = { createLibraryRoots };
