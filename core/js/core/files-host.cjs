'use strict';
/**
 * Atmos Files in the main process (docs/ATMOS_FILES.md, Phase 0): Core's
 * own, like the Terminal (terminal-host.cjs). Only the Files window reaches
 * it, through channels main.js keeps to that window; no extension, frame or
 * web page has a way to it.
 *
 *   places()                    the sidebar: your folders, drives, bookmarks
 *   list(dir, onChunk)          a folder's entries, in chunks
 *   mkdir / rename / trash      one action each, undoable
 *   trashList / restore         the Trash, and putting things back
 *   plan / paste / cancel       copy and move (files-transfer.cjs)
 *   open(value)                 a folder (the window goes there) or a file
 *                               with its default app, never run (files-open.cjs)
 *   infos(dir, names)           entries looked up again (what a watch said changed)
 *   media / mediaKeep / mediaRelease / serve
 *                               the viewer's images and videos, by token
 *                               (files-media.cjs; atmos-files://media/…)
 *   appsFor / openWith          Open with: the apps gio has for a file's type
 *   dropSources / dropPlan / dropTrash
 *                               a drop (files-drop.cjs): what was dropped
 *                               checked first, then the same plan, paste and
 *                               Trash as the keys use, by the drop's id
 *   searchStart / searchCancel  a search by name under a folder (files-search.cjs:
 *                               a process of its own; results in batches)
 *   deviceOf(path)              the drive a folder is on (move or copy, shown
 *                               while dragging)
 *   checkAudio(values)          files to hand to Atmos's music player: each
 *                               checked by its first bytes, the others skipped
 *   folderCover(dir)            the album cover beside them (COVER_NAME),
 *                               checked as an image, pinned by device and inode
 *   undo(owner)                 the window's last action taken back
 *   watch / unwatch             a tab's folder (files-watch.cjs)
 *   bookmark / unbookmark / renameBookmark
 *   closeOwner(owner)           its window closed or reloaded
 *
 * Every path is checked by files-paths.cjs before anything is touched;
 * nothing is ever deleted (the Trash: files-trash.cjs); errors carry a
 * code, and what's logged of them is the code alone, never a name.
 */
const path = require('path');
const P = require('./files-paths.cjs');
const places = require('./files-places.cjs');
const { createTrash } = require('./files-trash.cjs');
const { createJournal, undoEntry } = require('./files-journal.cjs');
const { createTransfers } = require('./files-transfer.cjs');
const { createDrops } = require('./files-drop.cjs');
const { createSearches, searchTestEnv } = require('./files-search.cjs');
const { createWatch } = require('./files-watch.cjs');
const { createOpener } = require('./files-open.cjs');
const { createMediaTokens, serveMedia, sniff, sniffAudio, SNIFF_BYTES } = require('./files-media.cjs');
const { createSandbox } = require('./files-sandbox.cjs');
const T = require('./files-thumbs.cjs');
const { wallpaperKind, MAX_BYTES: MAX_WALLPAPER_BYTES } = require('./wallpaper-source.cjs');
const { createIndexResults } = require('./files-index-results.cjs');

const posix = path.posix;
const MAX_ENTRIES = 200000;   // listed from one folder
const CHUNK = 1000;           // entries per message
const STAT_BATCH = 64;        // lstat()s at once
const MAX_WATCHES = 64;       // per window (one per tab)
const MAX_TRASH_AT_ONCE = 10000;
const MAX_HANDED = 1000;       // files handed to an app at once (files:play-audio)
// An album's cover beside its songs: these names (any case), an image by its first bytes, at most MAX_COVER_BYTES.
const COVER_NAME = /^(cover|folder|front|album|albumart)\.(jpe?g|png|webp)$/i;
const COVER_ORDER = ['cover', 'folder', 'front', 'album', 'albumart'];
const COVER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_COVER_BYTES = 10 * 1024 * 1024;
const MAX_COVER_SCAN = 10000; // names looked at in a song's folder for one
const MAX_INFOS = 500;         // entries looked up at once (a watch's changes)
const MAX_THUMBS = 400;        // thumbnails asked for at once (what a tab shows)
const FOLDER_ENTRIES = 20000;  // a folder's size: entries walked at most…
const FOLDER_MS = 2000;        // …and for at most this long
const REFRESH_MS = 5000;
const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * createFilesHost({ fs, spawn, procIo, home, user, uid, userData,
 * thumbnails, dataHome, configHome }): `fs` Node's fs (its promises used
 * for everything but watching); paths as plain strings (UTF-8).
 */
function createFilesHost({ fs, spawn, execFile = null, appEnv = null, entryFor = () => null, procIo, readMountinfo = null, home, user, uid, userData, thumbnails, dataHome, configHome, cacheHome = null, sandbox = null, forkSearch = null, now = () => new Date() }) {
  const fsp = fs.promises;
  const bytes = text => Buffer.from(text, 'utf8').toString('latin1');
  const HOME = bytes(home);
  const CONFIG = bytes(configHome);
  const BOOKMARKS = posix.join(CONFIG, 'gtk-3.0', 'bookmarks');
  // Atmos's own cache ($XDG_CACHE_HOME/atmos: the weather line, say): never given away or changed by Files.
  const ATMOS_CACHE = posix.join(cacheHome ? bytes(cacheHome) : posix.dirname(bytes(thumbnails)), 'atmos');
  // Atmos Files' index ($XDG_DATA_HOME/atmos/files-index, files-index.cjs): the same.
  const FILE_INDEX = posix.join(bytes(dataHome), 'atmos', 'files-index');
  let mounts = [];
  let drives = [];
  let policy = P.createPolicy();
  let refreshed = 0;

  const readBytes = async where => {
    try { return (await fsp.readFile(P.fsPath(where))).toString('latin1'); } catch { return null; }
  };
  const lstatOrNull = async where => {
    try { return await fsp.lstat(P.fsPath(where)); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  const realOrSelf = async where => { try { return await P.realOf(fsp, where); } catch { return where; } };

  // Mounts and drives read again, and the policy made from them (a drive plugged in since).
  async function refresh() {
    mounts = places.parseMountinfo(readMountinfo ? await readMountinfo() : await readBytes('/proc/self/mountinfo'));
    drives = places.drives(mounts, { home: HOME, user: bytes(user) });
    const roots = P.defaultRoots({ home: HOME, user: bytes(user), userData: bytes(userData), thumbnails: bytes(thumbnails), atmosCache: ATMOS_CACHE, fileIndex: FILE_INDEX, drives: drives.map(drive => drive.path) });
    policy = P.createPolicy({
      writable: await Promise.all(roots.writable.map(realOrSelf)),
      protected: await Promise.all(roots.protected.map(realOrSelf)),
    });
    refreshed = Date.now();
  }
  // The policy as of at most REFRESH_MS ago (each action asks; a drive plugged in is seen within that).
  const current = async () => {
    if (Date.now() - refreshed > REFRESH_MS) await refresh();
  };
  // The mount holding a real path (the longest mount point it's inside).
  const mountFor = real => {
    let best = null;
    for (const mount of mounts) if (P.isInside(real, mount.mountPoint) && (!best || mount.mountPoint.length > best.mountPoint.length)) best = mount;
    return best;
  };
  const mountOf = real => mountFor(real)?.mountPoint ?? null;
  const trash = createTrash({ fsp, uid, dataHome: bytes(dataHome), mountOf, now });
  const journal = createJournal();
  // The policy through a stable object, so the transfers see each refresh.
  const live = { mayRead: r => policy.mayRead(r), mayGive: r => policy.mayGive(r), mayWrite: r => policy.mayWrite(r), mayChange: r => policy.mayChange(r) };
  const transfers = createTransfers({ fsp, spawn, policy: live, paths: P, trash, procIo, fsTypeOf: real => mountFor(real)?.fsType ?? null });
  const drops = createDrops({ fsp, policy: live, paths: P });
  // Search (files-search.cjs): the walk in a process of its own; Atmos's own folders and /proc /sys /dev never in it.
  const searches = createSearches({
    fsp, paths: P, policy: live,
    exclude: () => [...policy.guarded(), ...P.HIDDEN_ROOTS],
    fork: forkSearch || (() => {
      const child = require('child_process').fork(require.resolve('./files-search-worker.cjs'), [], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin', ...searchTestEnv(process.env) }, execArgv: [] });
      return { pid: child.pid, post: message => child.send(message), onMessage: fn => child.on('message', fn), onExit: fn => child.once('exit', fn), kill: () => child.kill('SIGKILL') };
    }),
  });
  // The file index's answers (Phase 1), each row checked here as a typed path is, and more (files-index-results.cjs).
  let homeReal = null;
  const indexResults = createIndexResults({
    fsp, policy: live,
    root: async () => (homeReal ??= await realOrSelf(HOME)),
    guarded: async () => { await current(); return [...policy.guarded(), ...P.HIDDEN_ROOTS]; },
  });
  const watcher = createWatch({ fs });
  const opener = execFile ? createOpener({ execFile, spawn, env: appEnv || {}, entryFor }) : null;
  const media = createMediaTokens();
  // Thumbnails (files-thumbs.cjs): made in the sandbox only, served by tokens of their own (a tab's, let go as it leaves its folder).
  const thumbCache = T.createThumbCache({ fsp, cacheHome: cacheHome || posix.dirname(bytes(thumbnails)) });
  const thumbTokens = createMediaTokens({ max: 4096 });
  const made = sandbox || createSandbox({ spawn });
  // The sandbox not starting (no bwrap, another architecture): no thumbnails, said once in the log (never a name).
  let saidNoSandbox = false;
  const contained = {
    async run(...args) {
      const result = await made.run(...args);
      if ((result.error === 'EUNSUPPORTED' || result.error === 'ESPAWN') && !saidNoSandbox) {
        saidNoSandbox = true;
        console.warn(`[files] thumbnails off: the sandbox can't start here (${result.error}); nothing is decoded without it`);
      }
      return result;
    },
  };
  const thumbWaiters = new Map(); // `${owner key}\0${tab}` -> { owner, onThumb, dir }
  const thumbnailer = T.createThumbnailer({
    cache: thumbCache, sandbox: contained, fsp,
    onDone(ownerKey, tab, name, file, real) {
      const waiter = thumbWaiters.get(`${ownerKey}\0${tab}`);
      // Only to the tab still in that folder (one made after it left is for another file of the same name),
      // or, showing search results, still asking for that file.
      if (!waiter || (waiter.dir === null ? !waiter.paths.has(real) : posix.dirname(real) !== waiter.dir)) return;
      const url = file ? `atmos-files://thumb/${thumbTokens.mint(waiter.owner, { real: file, type: 'image/png', group: tab }).token}` : null;
      waiter.onThumb(P.toIpc(name), url);
    },
  });
  let pruneAsked = false;
  const watches = new Map(); // owner key -> Map(tab -> handle)

  const trashDirs = () => [{ dir: trash.homeTrash, top: null }, ...drives.flatMap(drive => [
    { dir: posix.join(drive.path, '.Trash', String(uid)), top: drive.path },
    { dir: posix.join(drive.path, `.Trash-${uid}`), top: drive.path },
  ])];

  async function entryOf(dir, name) {
    const full = posix.join(dir, name);
    const stat = await fsp.lstat(P.fsPath(full));
    const kind = stat.isDirectory() ? 'folder' : stat.isFile() ? 'file' : stat.isSymbolicLink() ? 'link' : 'other';
    let target = null, size = stat.size;
    if (kind === 'link') {
      try {
        const to = await fsp.stat(P.fsPath(full));
        target = to.isDirectory() ? 'folder' : to.isFile() ? 'file' : 'other';
        size = to.size;
      } catch { target = 'broken'; }
    }
    return {
      name: P.toIpc(name), id: P.identity(stat), kind, target, size,
      mtime: stat.mtimeMs, exec: kind === 'file' && (stat.mode & 0o111) !== 0, hidden: name.startsWith('.'),
    };
  }

  // The entry the window named, to change: resolved and checked, with the Trash's own folders refused.
  async function changeable(value) {
    const found = await P.resolveChange(fsp, live, value);
    if (trashDirs().some(({ dir }) => P.isInside(found.target, dir))) throw fail('EACCES', 'Use Restore for what’s in the Trash');
    return found;
  }

  const undoOps = {
    idOf: async where => { const stat = await lstatOrNull(where); return stat ? P.identity(stat) : null; },
    rename: async (from, to) => {
      if (!policy.mayChange(to)) throw fail('EACCES', 'not allowed');
      if (await lstatOrNull(to)) throw fail('EEXIST', 'taken');
      await fsp.rename(P.fsPath(from), P.fsPath(to));
    },
    trash: async where => {
      const stat = await fsp.lstat(P.fsPath(where));
      if (!policy.mayChange(where)) throw fail('EACCES', 'not allowed');
      return trash.trash(where, stat);
    },
    restore: async (dir, name, original, options) => {
      if (!policy.mayChange(original)) throw fail('EACCES', 'not allowed');
      return trash.restore(dir, name, original, options);
    },
    mayChange: where => policy.mayChange(where),
  };

  const self = {
    refresh,
    /** The sidebar: { home, folders, drives, bookmarks, trash } (folders only those that exist). */
    async places() {
      // The thumbnail cache pruned, in the background, at most once a day (files-thumbs.cjs PRUNE_RULE).
      if (!pruneAsked) { pruneAsked = true; setTimeout(() => { thumbCache.prune().catch(() => {}); }, 3000).unref?.(); }
      await refresh();
      const folders = [];
      for (const folder of places.userDirs({ home: HOME, text: await readBytes(posix.join(CONFIG, 'user-dirs.dirs')) })) {
        const stat = await lstatOrNull(folder.path).catch(() => null);
        if (stat && (stat.isDirectory() || stat.isSymbolicLink())) folders.push({ id: folder.id, label: folder.label, path: P.toIpc(folder.path) });
      }
      const { bookmarks } = places.parseBookmarks(await readBytes(BOOKMARKS));
      return {
        home: P.toIpc(HOME),
        folders,
        drives: drives.map(drive => ({ id: drive.id, label: P.textOf(drive.label) ?? P.toIpc(drive.label).text, path: P.toIpc(drive.path), fsType: drive.fsType })),
        bookmarks: bookmarks.map(mark => ({ path: P.toIpc(mark.path), label: mark.label || (P.textOf(posix.basename(mark.path)) ?? '?') })),
        trash: true,
      };
    },

    /**
     * A folder's entries: onChunk(entries) per CHUNK; resolves { path, real,
     * writable, count, truncated }. Symlinks are listed as links (their
     * target's kind beside), not followed out of the folder.
     */
    async list(value, onChunk, { signal } = {}) {
      await current();
      const { path: asked, real } = await P.resolveRead(fsp, live, value);
      const dir = await fsp.opendir(P.fsPath(real), { encoding: 'buffer', bufferSize: 256 });
      let count = 0, truncated = false;
      let names = [];
      // A chunk's entries lstat'ed STAT_BATCH at a time (one gone meanwhile is left out).
      const send = async () => {
        const entries = [];
        for (let at = 0; at < names.length; at += STAT_BATCH) {
          entries.push(...await Promise.all(names.slice(at, at + STAT_BATCH).map(name => entryOf(real, name).catch(() => null))));
        }
        names = [];
        const found = entries.filter(Boolean);
        if (found.length) onChunk(found);
      };
      try {
        for await (const dirent of dir) {
          if (signal?.aborted) break;
          if (count >= MAX_ENTRIES) { truncated = true; break; }
          names.push(P.fromBuffer(dirent.name));
          count++;
          if (names.length >= CHUNK) await send();
        }
        await send();
      } finally {
        await dir.close().catch(() => {});
      }
      return { path: P.toIpc(asked), real: P.toIpc(real), writable: policy.mayWrite(real), count, truncated };
    },

    /** One entry's details (the path not followed): { name, id, kind, target, size, mtime, exec, hidden }. */
    async info(value) {
      await current();
      const asked = P.pathFromIpc(value);
      const parent = (await P.resolveRead(fsp, live, posix.dirname(asked))).real;
      return entryOf(parent, posix.basename(asked));
    },

    /**
     * Opens what's at `value`: { folder: path } for a folder (or a link to
     * one: the window goes there), else the file with its default app:
     * { ok, type, why?, code? } (files-open.cjs). Never runs anything.
     */
    async open(value) {
      await current();
      const { path: asked, real } = await P.resolveRead(fsp, live, value);
      const stat = await fsp.stat(P.fsPath(real));
      if (stat.isDirectory()) return { folder: P.toIpc(asked) };
      if (!opener) throw fail('ENOSYS', 'Opening files isn\u2019t available');
      return opener.open(real, stat);
    },

    /**
     * A token to show `value` in Files' viewer: { url, kind, type }, only
     * for a file it may read whose content (gio's type) is an image or a
     * video. ENOTMEDIA otherwise (the window falls back to Open).
     */
    async media(owner, value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      // Its first bytes say what it is (its name and gio's type don't: gio goes by a sure-looking name).
      const handle = await fsp.open(P.fsPath(real), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      let found = null;
      try {
        if (!(await handle.stat()).isFile()) throw fail('ENOTMEDIA', 'Not a file');
        const head = Buffer.alloc(SNIFF_BYTES);
        const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
        found = sniff(head.subarray(0, bytesRead));
      } finally {
        await handle.close().catch(() => {});
      }
      if (!found) throw fail('ENOTMEDIA', 'Not an image or a video');
      const { token, kind } = media.mint(owner, { real, type: found.type });
      return { url: `atmos-files://media/${token}`, kind, type: found.type };
    },
    /**
     * A file to be the wallpaper (Set as Wallpaper): a regular file Files
     * may read, opened without following a link, its real path text and its
     * real name one the wallpaper takes, its first bytes that kind's
     * (wallpaper-source.cjs wallpaperKind). An image is read whole, at most
     * MAX_WALLPAPER_BYTES: { path, name, type, bytes }; a video only checked
     * (it plays from its place): { path, name, type, video: true }.
     */
    async wallpaper(value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      const text = P.textOf(real);
      if (text === null) throw fail('ENOUTF8', 'Not a UTF-8 path');
      const name = posix.basename(text);
      const handle = await fsp.open(P.fsPath(real), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile()) throw fail('ENOTWALLPAPER', 'Not a file');
        const head = Buffer.alloc(SNIFF_BYTES);
        const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
        const found = wallpaperKind(name, head.subarray(0, bytesRead));
        if (!found) throw fail('ENOTWALLPAPER', 'Not an image or a video the wallpaper takes');
        if (found.kind === 'video') return { path: text, name, type: found.type, video: true };
        if (stat.size > MAX_WALLPAPER_BYTES) throw fail('EFBIG', 'Too large for the wallpaper');
        const bytes = await handle.readFile();
        if (bytes.length > MAX_WALLPAPER_BYTES) throw fail('EFBIG', 'Too large for the wallpaper');
        return { path: text, name, type: found.type, bytes };
      } finally {
        await handle.close().catch(() => {});
      }
    },
    mediaKeep: (owner, tokens) => media.keep(owner, tokens),
    mediaRelease: owner => media.release(owner),
    /** The atmos-files:// protocol's answer for a request (files-media.cjs serveMedia). */
    serve(request) {
      return serveMedia(request, { media, thumb: thumbTokens }, async real => {
        const handle = await fsp.open(P.fsPath(real), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        try {
          const stat = await handle.stat();
          if (!stat.isFile()) throw fail('ENOTMEDIA', 'Not a file');
          return {
            size: stat.size,
            stream: (start, end) => handle.createReadStream({ start, end, autoClose: true }),
            close: () => { void handle.close().catch(() => {}); },
          };
        } catch (error) {
          await handle.close().catch(() => {});
          throw error;
        }
      });
    },

    /**
     * The audio files among `values` (at most MAX_HANDED, in order), each a
     * regular file Files may read, opened without following a link, its
     * first bytes audio's: { files: [{ path, dev, ino, type, name }],
     * skipped: { code: count }, firstOk }. One that fails is skipped, not the rest.
     * Paths are real (links resolved) and text (an app gets them as strings).
     */
    async checkAudio(values) {
      await current();
      if (!Array.isArray(values) || !values.length) throw fail('EINVAL', 'Nothing to play');
      const files = [], skipped = {};
      let firstOk = false;
      const skip = code => { skipped[code] = (skipped[code] || 0) + 1; };
      for (const [index, value] of values.slice(0, MAX_HANDED).entries()) {
        try {
          const { real } = await P.resolveRead(fsp, live, value);
          if (P.textOf(real) === null) { skip('ENOUTF8'); continue; }
          const handle = await fsp.open(P.fsPath(real), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
          let found = null, stat = null;
          try {
            stat = await handle.stat();
            if (stat.isFile()) {
              const head = Buffer.alloc(SNIFF_BYTES);
              const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
              found = sniffAudio(head.subarray(0, bytesRead));
            }
          } finally {
            await handle.close().catch(() => {});
          }
          if (!found) { skip('ENOTAUDIO'); continue; }
          files.push({ path: P.textOf(real), dev: stat.dev, ino: stat.ino, type: found.type, name: P.textOf(posix.basename(real)) });
          if (index === 0) firstOk = true;
        } catch (error) {
          skip(error.code || 'EFAIL');
        }
      }
      if (values.length > MAX_HANDED) skipped.ELIMIT = values.length - MAX_HANDED;
      // `firstOk`: the one opened (the first) is audio; if it isn't, nothing else plays in its place.
      return { files, skipped, firstOk };
    },

    /**
     * The album cover in the folder `dir` (a real path, as checkAudio gave
     * a song's): the first of COVER_NAME's names (cover, folder, front,
     * album, albumart; .jpg .jpeg .png .webp, any case) that is a regular
     * file, not a link (never followed), not empty, at most MAX_COVER_BYTES,
     * and a JPEG, PNG or WebP by its first bytes: { path, dev, ino, type }
     * (text, real), or null. The folder itself is looked in here only:
     * nothing of it is handed to anyone but that one file.
     */
    async folderCover(dirValue) {
      await current();
      const dir = P.bytesFromIpc(dirValue);
      if (!dir || !dir.startsWith('/') || P.textOf(dir) === null) return null;
      if ((await P.resolveRead(fsp, live, dir)).real !== dir) return null; // real paths only
      const found = [];
      let seen = 0;
      const folder = await fsp.opendir(P.fsPath(dir), { encoding: 'buffer' }).catch(() => null);
      if (!folder) return null;
      try {
        for await (const entry of folder) {
          if (++seen > MAX_COVER_SCAN) break;
          const name = P.fromBuffer(entry.name);
          const text = P.textOf(name);
          const match = text && COVER_NAME.exec(text);
          if (match) found.push({ name, rank: COVER_ORDER.indexOf(match[1].toLowerCase()), lower: text === text.toLowerCase() ? 0 : 1 });
        }
      } catch { /* unreadable midway: what was seen */ }
      found.sort((a, b) => a.rank - b.rank || a.lower - b.lower || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const { name } of found) {
        const where = posix.join(dir, name);
        let handle;
        try { handle = await fsp.open(P.fsPath(where), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch { continue; }
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || !stat.size || stat.size > MAX_COVER_BYTES) continue;
          const head = Buffer.alloc(SNIFF_BYTES);
          const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
          const kind = sniff(head.subarray(0, bytesRead));
          if (!kind || !COVER_TYPES.has(kind.type)) continue;
          return { path: P.textOf(where), dev: stat.dev, ino: stat.ino, type: kind.type };
        } catch {
          continue;
        } finally {
          await handle.close().catch(() => {});
        }
      }
      return null;
    },

    /** Open with: the apps gio has registered for `value`'s type ({ type, apps }; none for a program or script). */
    async appsFor(value) {
      await current();
      if (!opener) throw fail('ENOSYS', 'Not available');
      const { real } = await P.resolveRead(fsp, live, value);
      return opener.appsFor(real, await fsp.stat(P.fsPath(real)));
    },
    /** Opens `value` with the app `id` (one gio has for its type): { ok, type, why?, code? }. */
    async openWith(value, id) {
      await current();
      if (!opener) throw fail('ENOSYS', 'Not available');
      const { real } = await P.resolveRead(fsp, live, value);
      return opener.openWith(real, await fsp.stat(P.fsPath(real)), id);
    },

    /**
     * Thumbnails for what a tab shows (`names` in `dir`, nearest first):
     * those already made answered now ([{ name, url | null, state }]),
     * the others made in the sandbox and said with onThumb(name, url | null)
     * as each is done. What the tab asked before and doesn't show now is
     * dropped. Only regular files (a link has none); a token per thumbnail.
     */
    async thumbs(owner, tab, dirValue, names, onThumb) {
      await current();
      if (!Array.isArray(names)) throw fail('EINVAL', 'Not names');
      // Search results (no one folder): `names` are whole paths, each checked as any path Files reads.
      const scattered = dirValue === null;
      const dir = scattered ? null : (await P.resolveRead(fsp, live, dirValue)).real;
      // The same search asking for more (it scrolled): what it asked before is still its (until it leaves: releaseThumbs).
      const prior = thumbWaiters.get(`${owner.key}\0${tab}`);
      const waiter = { owner, onThumb, dir, paths: scattered && prior?.dir === null ? prior.paths : new Set() };
      thumbWaiters.set(`${owner.key}\0${tab}`, waiter);
      const answered = [], wanted = [];
      for (const value of names.slice(0, MAX_THUMBS)) {
        let name, real;
        if (scattered) {
          let asked;
          try { asked = P.pathFromIpc(value); } catch { continue; }
          try { real = posix.join((await P.resolveRead(fsp, live, P.toIpc(posix.dirname(asked)))).real, posix.basename(asked)); } catch { continue; }
          name = asked;
          waiter.paths.add(real);
        } else {
          name = P.bytesFromIpc(value);
          if (!name || name.includes('/') || name === '.' || name === '..') continue;
          real = posix.join(dir, name);
        }
        let stat;
        try { stat = await fsp.lstat(P.fsPath(real)); } catch { continue; }
        if (!stat.isFile()) { answered.push({ name: P.toIpc(name), url: null, state: 'none' }); continue; }
        const meta = T.thumbMeta(real, stat);
        const found = await thumbCache.lookup(meta).catch(() => ({ state: 'miss' }));
        if (found.state === 'hit') answered.push({ name: P.toIpc(name), url: `atmos-files://thumb/${thumbTokens.mint(owner, { real: found.file, type: 'image/png', group: tab }).token}`, state: 'ready' });
        else if (found.state === 'failed') answered.push({ name: P.toIpc(name), url: null, state: 'failed' });
        else wanted.push({ name, real, stat });
      }
      thumbnailer.want(owner.key, tab, wanted);
      return answered;
    },
    /** A tab left its folder (or closed): its thumbnails' queue and tokens let go. */
    releaseThumbs(owner, tab) {
      thumbnailer.forget(owner.key, tab);
      thumbTokens.release(owner, tab);
      thumbWaiters.delete(`${owner.key}\0${tab}`);
    },

    /**
     * Space on a folder: { items, files, folders, bytes, capped } walked
     * without following a link, at most FOLDER_ENTRIES entries and FOLDER_MS.
     */
    async folderInfo(value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      const started = Date.now();
      const out = { items: 0, files: 0, folders: 0, bytes: 0, capped: false };
      const stack = [real];
      let walked = 0, first = true;
      while (stack.length) {
        if (walked >= FOLDER_ENTRIES || Date.now() - started > FOLDER_MS) { out.capped = true; break; }
        const dir = stack.pop();
        let names = [];
        try { names = await fsp.readdir(P.fsPath(dir), { encoding: 'buffer' }); } catch { continue; }
        if (first) { out.items = names.length; first = false; }
        for (const raw of names) {
          if (++walked > FOLDER_ENTRIES) { out.capped = true; break; }
          const full = posix.join(dir, P.fromBuffer(raw));
          let stat;
          try { stat = await fsp.lstat(P.fsPath(full)); } catch { continue; }
          if (stat.isDirectory()) { out.folders++; stack.push(full); } else { out.files++; if (stat.isFile()) out.bytes += stat.size; }
        }
      }
      return out;
    },

    /**
     * Space on a song: its title, artist, album and length, read by ffprobe
     * in the sandbox (files-thumbs.cjs tagsCommand; the tags cut short and
     * cleaned there): { title, artist, album, duration } or nulls.
     */
    async audioInfo(value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      const checked = await T.inputCheck(fsp, real, { audio: true });
      try {
        const result = await contained.run(checked.handle.fd, T.tagsCommand(checked.demuxer), { timeoutMs: 10000, maxOutput: 64 * 1024 });
        if (!result.ok) return { title: null, artist: null, album: null, duration: null, unread: true };
        return T.parseTags(result.stdout);
      } finally {
        await checked.handle.close().catch(() => {});
      }
    },

    /** Entries of `dir` named `names` (gone ones as null): what a watch said changed. */
    async infos(dirValue, names) {
      await current();
      if (!Array.isArray(names) || names.length > MAX_INFOS) throw fail('EINVAL', 'Too many');
      const { real } = await P.resolveRead(fsp, live, dirValue);
      return Promise.all(names.map(async value => {
        const name = P.bytesFromIpc(value);
        if (!name || name.includes('/') || name === '.' || name === '..') return null;
        return entryOf(real, name).catch(() => null);
      }));
    },

    /** A new folder named `name` in `parent`: its path. Never over anything (mkdir fails if it's there). */
    async mkdir(owner, parentValue, nameValue) {
      await current();
      const parent = await P.resolveInto(fsp, live, parentValue);
      const to = posix.join(parent, P.newName(nameValue));
      await fsp.mkdir(P.fsPath(to));
      const stat = await fsp.lstat(P.fsPath(to));
      journal.record(owner, { items: [{ kind: 'mkdir', to, id: P.identity(stat) }] });
      return P.toIpc(to);
    },

    /** `value` renamed `name`, in its folder: its new path. Never over anything (a case-only rename aside). */
    async rename(owner, value, nameValue) {
      await current();
      const { target, parent, stat } = await changeable(value);
      const to = posix.join(parent, P.newName(nameValue));
      if (to === target) return P.toIpc(to);
      const there = await lstatOrNull(to);
      // On a file system that ignores case, "a" → "A" finds itself there: allowed.
      if (there && P.identity(there) !== P.identity(stat)) throw fail('EEXIST', 'Something of that name is there');
      await fsp.rename(P.fsPath(target), P.fsPath(to));
      journal.record(owner, { items: [{ kind: 'rename', from: target, to, id: P.identity(stat) }] });
      return P.toIpc(to);
    },

    /** Each of `values` to the Trash: [{ path, ok, code }]; one undo entry for them all. */
    async trash(owner, values) {
      if (!Array.isArray(values) || !values.length || values.length > MAX_TRASH_AT_ONCE) throw fail('EINVAL', 'Nothing to trash');
      await refresh();
      const results = [], done = [];
      for (const value of values) {
        try {
          const { target, stat } = await changeable(value);
          const moved = await trash.trash(target, stat);
          done.push({ kind: 'trash', ...moved });
          results.push({ path: P.toIpc(target), ok: true });
        } catch (error) {
          results.push({ path: value, ok: false, code: error.code || 'EFAIL' });
        }
      }
      journal.record(owner, { items: done });
      return results;
    },

    /** What's in the Trash (yours, and your drives'): [{ trash, name, original, deletedAt, entry }]. */
    async trashList() {
      await refresh();
      const listed = await trash.list(trashDirs());
      return listed.map(item => ({
        trash: P.toIpc(item.trash), name: P.toIpc(item.name), original: item.original === null ? null : P.toIpc(item.original), deletedAt: item.deletedAt, damaged: item.damaged,
        id: P.identity(item.stat), kind: item.stat.isDirectory() ? 'folder' : item.stat.isFile() ? 'file' : item.stat.isSymbolicLink() ? 'link' : 'other', size: item.stat.size,
      }));
    },

    /** Things in the Trash ([{ trash, name }]) back where they were: [{ ok, code }]; one undo entry (to the Trash again). */
    async restore(owner, items) {
      if (!Array.isArray(items) || !items.length || items.length > MAX_TRASH_AT_ONCE) throw fail('EINVAL', 'Nothing to restore');
      await refresh();
      const known = trashDirs();
      const listed = new Map((await trash.list(known)).map(entry => [`${entry.trash}\0${entry.name}`, entry]));
      const results = [], done = [];
      for (const item of items) {
        try {
          const dir = P.bytesFromIpc(item?.trash);
          const name = P.bytesFromIpc(item?.name);
          if (!dir || !name || name.includes('/') || name === '.' || name === '..') throw fail('EINVAL', 'Not in the Trash');
          const found = listed.get(`${dir}\0${name}`);
          const from = known.find(({ dir: trashDir }) => trashDir === dir);
          if (!found || !from) throw fail('ENOENT', 'Not in the Trash');
          if (found.damaged) throw fail('ENOINFO', 'The Trash has no record of where it came from');
          // Where it goes back: the nearest folder of its old path that still exists, resolved, and the rest.
          let existing = posix.dirname(found.original);
          while (existing !== '/' && !await lstatOrNull(existing)) existing = posix.dirname(existing);
          const original = posix.join(await P.realOf(fsp, existing), posix.relative(existing, found.original));
          if (!policy.mayChange(original)) throw fail('EACCES', 'Atmos Files doesn’t change things there');
          // A drive's Trash puts things back on that drive only: a link on
          // the drive mustn't lead the folders made again somewhere else.
          if (from.top !== null && !P.isInside(original, await P.realOf(fsp, from.top))) throw fail('EACCES', 'Atmos Files doesn’t change things there');
          const { id } = await trash.restore(dir, name, original);
          done.push({ kind: 'restore', to: original, id });
          results.push({ ok: true, path: P.toIpc(original) });
        } catch (error) {
          results.push({ ok: false, code: error.code || 'EFAIL' });
        }
      }
      // Undoing a restore: to the Trash again (a new .trashinfo; the old one went with the restore).
      journal.record(owner, { items: done });
      return results;
    },

    /** Copy or move: the plan (files-transfer.cjs), for the window to ask about what's in the way. */
    async plan(owner, sources, destination, mode) {
      await current();
      return transfers.plan(owner, sources, destination, mode);
    },
    /** A drop: what it holds, checked (files-drop.cjs): { id, count, sameDevice }. `destination` null for the Trash. */
    async dropSources(owner, what, destination) {
      await current();
      return drops.sources(owner, what, destination === null ? null : destination);
    },
    /** A checked drop into its folder: the same plan as a paste (then paste, with its answers). */
    async dropPlan(owner, id, mode) {
      await current();
      const { sources, destination } = drops.take(owner, id);
      if (destination === null) throw fail('EINVAL', 'That drop was for the Trash');
      return transfers.plan(owner, sources.map(P.toIpc), P.toIpc(destination), mode);
    },
    /** A checked drop onto the Trash: as Delete does. */
    async dropTrash(owner, id) {
      const { sources, destination } = drops.take(owner, id);
      if (destination !== null) throw fail('EINVAL', 'That drop was for a folder');
      return self.trash(owner, sources.map(P.toIpc));
    },
    /**
     * A folder another app asked Files to open (its desktop entry; an
     * atmos-control open-folder line), as a byte string: the folder to show
     * (a file's own folder, for a file), checked as any path Files reads.
     * Its path for the window, or throws (EINVAL, EACCES, ENOENT).
     */
    async folderToOpen(asked) {
      await current();
      if (typeof asked !== 'string' || !asked.startsWith('/') || asked.includes('\0')) throw fail('EINVAL', 'Not a path');
      const { path: where, real } = await P.resolveRead(fsp, live, P.toIpc(asked));
      const stat = await fsp.stat(P.fsPath(real));
      if (stat.isDirectory()) return P.toIpc(where);
      if (stat.isFile()) return P.toIpc((await P.resolveRead(fsp, live, P.toIpc(posix.dirname(where)))).path);
      throw fail('ENOTDIR', 'Not a folder');
    },
    /**
     * "Show in folder" from elsewhere in Atmos (a download, a song): the
     * folder it's in, as a folder to open is checked, and its name there to
     * choose. Throws when Files doesn't read that folder or it's gone.
     */
    async itemToShow(asked) {
      await current();
      if (typeof asked !== 'string' || !asked.startsWith('/') || asked.includes('\0')) throw fail('EINVAL', 'Not a path');
      const item = P.pathFromIpc(P.toIpc(asked));
      if (item === '/') throw fail('EINVAL', 'Not a path');
      const { path: folder, real } = await P.resolveRead(fsp, live, P.toIpc(posix.dirname(item)));
      if (!(await fsp.stat(P.fsPath(real))).isDirectory()) throw fail('ENOTDIR', 'Not a folder');
      await fsp.lstat(P.fsPath(posix.join(real, posix.basename(item))));
      return { folder: P.toIpc(folder), select: P.toIpc(posix.basename(item)) };
    },
    /**
     * What was chosen in Files' picker (files-pick.cjs; the file chooser),
     * checked as anything Files opens or makes is, before whoever asked is
     * given it: `request` (cleaned), `chosen` { paths, folder, name } as the
     * window sent them. Open: each path one Files reads and may give away
     * (not inside Atmos's own data or caches, as for a paste or a drop), a
     * file (a folder when the request is for one), one unless the request
     * takes several.
     * Save: a name in a folder Files may write in (`save-files`: the
     * request's own names there). Returns the paths, as byte strings.
     */
    async pickChosen(request, chosen) {
      await current();
      if (!request || !chosen || typeof chosen !== 'object') throw fail('EINVAL', 'Nothing chosen');
      if (request.kind === 'open') {
        const asked = Array.isArray(chosen.paths) ? chosen.paths : [];
        if (!asked.length || asked.length > (request.multiple ? 4096 : 1)) throw fail('EINVAL', 'Not what was asked for');
        const out = [];
        for (const value of asked) {
          const { path: where, real } = await P.resolveRead(fsp, live, value);
          // Given to another app, as a paste or a drop gives it: what Atmos keeps (its data, its caches) never is.
          if (!live.mayGive(real) || !live.mayGive(where)) throw fail('ENOGIVE', 'What Atmos keeps stays where it is');
          const stat = await fsp.stat(P.fsPath(real));
          if (request.directory ? !stat.isDirectory() : !stat.isFile()) throw fail('EINVAL', request.directory ? 'Not a folder' : 'Not a file');
          out.push(where);
        }
        return out;
      }
      const into = await P.resolveInto(fsp, live, chosen.folder);
      if (request.kind === 'save') return [posix.join(into, P.newName(chosen.name))];
      return request.files.map(name => posix.join(into, P.newName(name)));
    },
    /** A search under a folder (files-search.cjs): { id }, its results said by onBatch(id, items, progress), its end by onDone(id, summary). */
    async searchStart(owner, tab, ask, onBatch, onDone) {
      await current();
      return searches.start(owner, String(tab), ask && typeof ask === 'object' ? ask : {}, { onBatch, onDone });
    },
    searchCancel: (owner, id) => searches.cancel(owner, String(id)),
    searchCancelTab: (owner, tab) => searches.cancelTab(owner, String(tab)),
    /** The searches running now (their processes' PIDs). */
    searchesRunning: () => searches.running(),
    /** The drive (device number) a folder Files reads is on. */
    async deviceOf(value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      return (await fsp.stat(P.fsPath(real))).dev;
    },
    /** Runs a plan; the undo entry recorded; resolves the results per item. */
    async paste(owner, id, answers, onProgress) {
      const { results, journal: entry } = await transfers.run(owner, id, answers, onProgress);
      if (entry) journal.record(owner, entry);
      return results.map(({ from, to, ok, code, partial }) => ({ from: P.toIpc(from), to: P.toIpc(to), ok, code: code || null, partial: !!partial }));
    },
    cancel: owner => transfers.cancel(owner),

    /** Takes back the window's last action: { undone, failed, nothing }. */
    async undo(owner) {
      const entry = journal.take(owner);
      if (!entry) return { nothing: true, undone: 0, failed: [] };
      await refresh();
      const { undone, failed } = await undoEntry(entry, undoOps);
      return { undone, failed: failed.map(({ path: where, code }) => ({ path: P.toIpc(where), code })) };
    },
    canUndo: owner => !!journal.peek(owner),

    /** Watches a tab's folder: onChange({ names } | { all }). One watch per tab, replaced when it moves. */
    async watch(owner, tab, value, onChange) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      let mine = watches.get(owner.key);
      if (!mine) watches.set(owner.key, mine = new Map());
      mine.get(tab)?.close();
      if (!mine.has(tab) && mine.size >= MAX_WATCHES) throw fail('ELIMIT', 'Too many tabs');
      mine.set(tab, watcher.watch(real, change => onChange(change.all ? change : { names: change.names.map(P.toIpc) })));
    },
    unwatch(owner, tab) {
      const mine = watches.get(owner.key);
      mine?.get(tab)?.close();
      mine?.delete(tab);
    },

    /** Bookmarks, in GTK's file (written whole, atomically). */
    async bookmark(value, label = '') {
      await current();
      const { path: where } = await P.resolveRead(fsp, live, value);
      await writeBookmarks(places.addBookmark(await readBytes(BOOKMARKS), where, label));
    },
    async unbookmark(value) {
      await writeBookmarks(places.removeBookmark(await readBytes(BOOKMARKS), P.pathFromIpc(value)));
    },
    async renameBookmark(value, label) {
      await writeBookmarks(places.renameBookmark(await readBytes(BOOKMARKS), P.pathFromIpc(value), label));
    },

    /** Its window closed or reloaded: its watches, undo and plans go, its transfers stop. */
    /**
     * The index's rows ({ id, path, dev, ino }) as entries Files' window can
     * show and act on, each checked (files-index-results.cjs): { items, dropped }.
     */
    async indexRows(rows) {
      await current();
      return indexResults.rows(rows);
    },
    /** One row checked: its entry, or throws ENOENT (gone, moved, not what the index says, or not somewhere Files shows). */
    async indexRow(row) {
      await current();
      const item = await indexResults.check(row);
      if (!item) throw fail('ENOENT', 'Not there');
      return item;
    },
    /** Open by the index's entry: its row checked (indexRow), then opened as any path is (open). */
    async openIndexed(row) {
      const item = await self.indexRow(row);
      return self.open(item.path);
    },
    /** The real folders Files never writes in or gives away (Atmos's own data, caches and index): the index never walks them either. */
    async guarded() {
      await current();
      return policy.guarded();
    },
    closeOwner(owner) {
      for (const handle of watches.get(owner.key)?.values() || []) handle.close();
      watches.delete(owner.key);
      journal.forget(owner);
      media.release(owner);
      thumbTokens.release(owner);
      thumbnailer.forget(owner.key);
      for (const key of [...thumbWaiters.keys()]) if (key.startsWith(`${owner.key}\0`)) thumbWaiters.delete(key);
      transfers.forget(owner);
      transfers.cancel(owner);
      searches.cancelOwner(owner);
    },
  };
  return self;

  async function writeBookmarks(text) {
    const dir = posix.dirname(BOOKMARKS);
    await fsp.mkdir(P.fsPath(dir), { recursive: true });
    const temp = `${BOOKMARKS}.atmos-${process.pid}`;
    await fsp.writeFile(P.fsPath(temp), Buffer.from(text, 'latin1'), { mode: 0o644 });
    await fsp.rename(P.fsPath(temp), P.fsPath(BOOKMARKS));
  }
}

module.exports = { MAX_ENTRIES, CHUNK, MAX_COVER_BYTES, createFilesHost };
