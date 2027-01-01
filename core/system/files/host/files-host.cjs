'use strict';
/**
 * Atmos Files in the main process (docs/ATMOS_FILES.md): Core's
 * own, like the Terminal (terminal-host.cjs). Only the Files window reaches
 * it, through channels files-main.cjs keeps to that window; no extension, frame or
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
 *   dragOut(what)               a drag out to another app: the items checked
 *                               the same way, their paths for the system's drag
 *   searchStart / searchCancel  a search by name under a folder (files-search.cjs:
 *                               a process of its own; results in batches)
 *   deviceOf(path)              the drive a folder is on (move or copy, shown
 *                               while dragging)
 *   folderCover(dir)            the album cover in a folder of songs (COVER_NAME),
 *                               checked as an image, pinned by device and inode
 *   convert / compress / extract / cancelTool
 *                               the tools (files-tools.cjs): a file into another
 *                               format, items into a .zip, an archive into a
 *                               folder; one at a time per window, each result
 *                               beside what it came from, undoable
 *   runAppImage                  an AppImage, run once you've said so
 *                               (files-appimages.cjs)
 *   wine / runWithWine          a Windows program run with Wine, when it's
 *                               installed and only when you ask (its dialog's button)
 *   undo(owner)                 the window's last action taken back
 *   watch / unwatch             a tab's folder (files-watch.cjs)
 *   bookmark / unbookmark / renameBookmark
 *   closeOwner(owner)           its window closed or reloaded
 *
 * Every path is checked by files-paths.cjs before anything is touched;
 * what's deleted goes to the Trash (files-trash.cjs), for good only when
 * you say so; errors carry a
 * code, and what's logged of them is the code alone, never a name.
 */
const path = require('path');
const P = require('./files-paths.cjs');
const places = require('./files-places.cjs');
const { createTrash, removeTree } = require('./files-trash.cjs');
const { createClean, driveOf } = require('./files-clean.cjs');
const { createJournal, undoEntry } = require('./files-journal.cjs');
const { createTransfers } = require('./files-transfer.cjs');
const { createDrops } = require('./files-drop.cjs');
const { PICTURES, MAX_PICTURE_BYTES } = require('./files-clip.cjs');
const { createSearches, searchTestEnv } = require('./files-search.cjs');
const { createWatch } = require('./files-watch.cjs');
const { createOpener } = require('./files-open.cjs');
const { createAppImages } = require('./files-appimages.cjs');
const { gateFs } = require('./files-gate.cjs');
const { createMediaTokens, serveMedia, sniff, sniffAudio, SNIFF_BYTES } = require('./files-media.cjs');
const { createSandbox, TOOL_LIMITS } = require('./files-sandbox.cjs');
const TOOLS = require('./files-tools.cjs');
const { numbered } = require('./files-transfer.cjs');
const { systemBin, findSystemBin } = require('../../computer/system-bin.cjs');
const T = require('./files-thumbs.cjs');
const { wallpaperKind, MAX_BYTES: MAX_WALLPAPER_BYTES } = require('../../appearance/wallpaper-source.cjs');
const { createIndexResults } = require('./files-index-results.cjs');
const SHAPES_KEPT = 64;
const COVER_PX = 640; // a song's cover, as large as the preview shows it
const TEXT = require('./files-text.cjs');
const { createHistory } = require('./files-history.cjs');

const posix = path.posix;
const MAX_ENTRIES = 200000;   // listed from one folder
const CHUNK = 1000;           // entries per message
const STAT_BATCH = 64;        // lstat()s at once
const MAX_WATCHES = 64;       // per window (one per tab)
const MAX_TRASH_AT_ONCE = 10000;
const FULL = new Set(['ENOSPC', 'EDQUOT']); // no room left, or your share of it used up
// An album's cover beside its songs: these names (any case), an image by its first bytes, at most MAX_COVER_BYTES.
const COVER_NAME = /^(cover|folder|front|album|albumart)\.(jpe?g|png|webp)$/i;
const COVER_ORDER = ['cover', 'folder', 'front', 'album', 'albumart'];
const COVER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_COVER_BYTES = 10 * 1024 * 1024;
const MAX_COVER_SCAN = 10000; // names looked at in a song's folder for one
const MAX_INFOS = 500;         // entries looked up at once (a watch's changes)
const MAX_THUMBS = 400;        // thumbnails asked for at once (what a tab shows)
const FOLDER_MS = 2000;        // a folder's size: counted for at most this long…
const FOLDER_AT_ONCE = 32;     // …this many entries looked at together
const REFRESH_MS = 5000;
const MAX_TOOL_ITEMS = 500;      // files converted, or items zipped, at once
const TOOL_MS = 6 * 60 * 60 * 1000; // a tool's run at most (a long video)
const ZIP_COUNT = 200000;      // files counted for a zip's progress at most
const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * createFilesHost({ fs, spawn, procIo, home, user, uid, userData,
 * thumbnails, dataHome, configHome }): `fs` Node's fs (its promises used
 * for everything but watching); paths as plain strings (UTF-8).
 */
function createFilesHost({ fs, spawn, execFile = null, removableMounts = () => new Set(), removableOffers = () => [], appEnv = null, entryFor = () => null, execFor = () => null, procIo, readMountinfo = null, home, user, uid, userData, thumbnails, dataHome, configHome, cacheHome = null, sandbox = null, forkSearch = null, now = () => new Date() }) {
  // Every call through a gate: a hung mount holds two of the main process's threads at most (files-gate.cjs).
  const fsp = gateFs(fs.promises);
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
  let inHome = []; // disks mounted inside your home: not listed as drives, their Trash is
  let policy = P.createPolicy();
  let refreshed = 0;

  const readBytes = async where => {
    try { return (await fsp.readFile(P.fsPath(where))).toString('latin1'); } catch { return null; }
  };
  // A file's content replaced in place: written whole, then cut to its length, so it's never empty on the way.
  const overwrite = async (handle, data) => {
    for (let at = 0; at < data.length;) {
      const { bytesWritten } = await handle.write(data, at, data.length - at, at);
      if (!bytesWritten) throw fail('ENOSPC', 'Not all of it could be written');
      at += bytesWritten;
    }
    await handle.truncate(data.length);
    await handle.sync();
  };
  const lstatOrNull = async where => {
    try { return await fsp.lstat(P.fsPath(where)); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  /** A mounted filesystem's size and what's free to you, in bytes ({ total, free }), or null when it can't say in time. */
  const spaceOf = async where => {
    try {
      const stat = await fsp.statfs(P.fsPath(where));
      const total = stat.blocks * stat.bsize, free = stat.bavail * stat.bsize;
      return Number.isSafeInteger(total) && Number.isSafeInteger(free) && total > 0 ? { total, free } : null;
    } catch { return null; }
  };
  const realOrSelf = async where => { try { return await P.realOf(fsp, where); } catch { return where; } };

  // Mounts and drives read again, and the policy made from them (a drive plugged in since).
  async function refresh() {
    mounts = places.parseMountinfo(readMountinfo ? await readMountinfo() : await readBytes('/proc/self/mountinfo'));
    drives = places.drives(mounts, { home: HOME, user: bytes(user) });
    inHome = places.insideHome(mounts, { home: HOME });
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
  // A copy is in memory before it's on a drive: one that can be pulled out is waited for (sync -f, that drive alone).
  async function flush(into, begun = () => {}) {
    const mount = mountOf(into);
    const where = mount && P.textOf(mount);
    if (!where || !removableMounts().has(where)) return;
    begun();
    const device = async () => (await fsp.stat(P.fsPath(into))).dev;
    const lost = () => fail('EUNWRITTEN', 'Not all of it was written');
    const before = await device().catch(() => { throw lost(); });
    const ok = await new Promise(resolve => {
      const child = spawn(systemBin('sync'), ['-f', '--', where], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
      child.once('error', () => resolve(false));
      child.once('exit', code => resolve(code === 0));
    });
    if (!ok || await device().catch(() => null) !== before) throw lost();
  }
  const transfers = createTransfers({ fsp, spawn, policy: live, paths: P, trash, procIo, flush, fsTypeOf: real => mountFor(real)?.fsType ?? null });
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
  // The file index's answers, each row checked here as a typed path is, and more (files-index-results.cjs).
  let homeReal = null;
  const indexResults = createIndexResults({
    fsp, policy: live,
    root: async () => (homeReal ??= await realOrSelf(HOME)),
    guarded: async () => { await current(); return [...policy.guarded(), ...P.HIDDEN_ROOTS]; },
  });
  const watcher = createWatch({ fs });
  const history = execFile ? createHistory({ run: execFile, home }) : null;
  const appImages = createAppImages({ fsp, spawn, env: appEnv || { PATH: '/usr/bin:/bin' }, file: path.join(userData, 'files-appimages.json') });
  const opener = execFile ? createOpener({ execFile, spawn, env: appEnv || {}, entryFor, execFor }) : null;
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
  // A song looked at (preview.js) or played (song.js): one cover for each and one shape read at a time a window, the one before stopped.
  const songReads = new Map(); // `${what}\0${owner key}` -> AbortController
  async function songRead(what, owner, work) {
    const key = `${what}\0${owner.key}`, mine = new AbortController();
    songReads.get(key)?.abort();
    songReads.set(key, mine);
    try { return await work(mine.signal); } finally { if (songReads.get(key) === mine) songReads.delete(key); }
  }
  const shapes = new Map(); // real, date and size -> its shape: the last SHAPES_KEPT
  const thumbWaiters = new Map(); // `${owner key}\0${tab}` -> { owner, onThumb, dir }
  const thumbAsks = new Map(); // `${owner key}\0${tab}` -> the turn of its latest thumbs() (releaseThumbs forgets it)
  let thumbTurn = 0;
  const thumbnailer = T.createThumbnailer({
    cache: thumbCache, sandbox: contained, fsp,
    onDone(ownerKey, tab, name, made, real) {
      const waiter = thumbWaiters.get(`${ownerKey}\0${tab}`);
      // Only to the tab still in that folder (one made after it left is for another file of the same name),
      // or, showing search results, still asking for that file.
      if (!waiter || (waiter.dir === null ? !waiter.paths.has(real) : posix.dirname(real) !== waiter.dir)) return;
      const url = made ? `atmos-files://thumb/${thumbTokens.mint(waiter.owner, { real: made.file, type: 'image/png', group: tab }).token}` : null;
      waiter.onThumb(P.toIpc(name), url, made?.program || null);
    },
  });
  let pruneAsked = false;
  const watches = new Map(); // owner key -> Map(tab -> handle)
  const watchAsks = new Map(); // `${owner key}\0${tab}` -> the turn of its latest watch() (unwatch forgets it)
  let watchTurn = 0;

  const trashDirs = () => [{ dir: trash.homeTrash, top: null }, ...[...drives.map(drive => drive.path), ...inHome].flatMap(top => [
    { dir: posix.join(top, '.Trash', String(uid)), top },
    { dir: posix.join(top, `.Trash-${uid}`), top },
  ])];
  // What the Trash turned away for want of room (Delete on a full disk), per window: all eraseRefused may delete.
  const turnedAway = new Map(); // owner key -> Map(real path -> id)

  // A drive's clean-up (files-clean.cjs).
  const clean = createClean({
    run: (file, args) => new Promise(done => { (execFile || require('child_process').execFile)(file, args, { timeout: 30000, maxBuffer: 1 << 20, env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' } }, (error, stdout) => done(String(stdout || '') || null)); }),
    lstat: lstatOrNull, remove: (where, stat) => removeTree({ fsp, uid }, where, stat), textOf: P.textOf,
    home: HOME, cacheHome: cacheHome ? bytes(cacheHome) : posix.join(HOME, '.cache'), uid,
  });
  /** `value` as a drive Files lists now ('/' or a mount): it, every mount, and the Trashes on it. */
  function driveAt(value) {
    const drive = P.pathFromIpc(value), mounts = drives.map(each => each.path);
    if (drive !== '/' && !mounts.includes(drive)) throw fail('EINVAL', 'Not a drive');
    return { drive, mounts, dirs: trashDirs().filter(({ dir }) => driveOf(dir, mounts) === drive) };
  }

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

  // A text file Files may write (the policy's, not in the Trash) and you may (its permissions).
  async function textWritable(real) {
    if (!policy.mayChange(real) || !policy.mayWrite(posix.dirname(real))) return false;
    if (trashDirs().some(({ dir }) => P.isInside(real, dir))) return false;
    try { await fsp.access(P.fsPath(real), fs.constants.W_OK); return true; } catch { return false; }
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
      const stat = await fsp.lstat(P.fsPath(from));
      await P.renameNoReplace(fsp, from, to, { folder: stat.isDirectory() });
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

  // ── Tools: one at a time per window, stopped as the window goes ──
  const toolRuns = new Map(); // owner key -> AbortController
  let bookmarksTurn = Promise.resolve();
  async function withTool(owner, fn) {
    if (toolRuns.has(owner.key)) throw fail('EBUSY', 'Another is still going');
    const run = new AbortController();
    toolRuns.set(owner.key, run);
    try { return await fn(run.signal); } finally { if (toolRuns.get(owner.key) === run) toolRuns.delete(owner.key); }
  }
  /** What a tool calls its result: `make(name)` with the name as text, so its letters are counted and cut whole (as bytes, when it isn't UTF-8). */
  const calledFrom = (name, make) => { const text = P.textOf(name); return text === null ? make(name) : bytes(make(text)); };
  /** A hidden part file in `dir`, made new (never over anything): { handle, part }. */
  async function partFile(dir) {
    const FS = fs.constants;
    const part = posix.join(dir, `.atmos-${require('crypto').randomBytes(6).toString('hex')}.part`);
    const handle = await fsp.open(P.fsPath(part), FS.O_RDWR | FS.O_CREAT | FS.O_EXCL | FS.O_NOFOLLOW, 0o644);
    return { handle, part };
  }
  /** A part file Files made, gone again (it was never whole: nothing of yours). */
  const dropPart = part => fsp.unlink(P.fsPath(part)).catch(() => {});
  /** `from` renamed into `dir` as `name`, else "name (2)"…: never over anything. Its new path. */
  async function intoPlace(from, dir, name, folder = false) {
    for (let n = 1; n < 1000; n++) {
      const to = posix.join(dir, n === 1 ? name : numbered(name, n, folder));
      try { await P.renameNoReplace(fsp, from, to, { folder }); return to; } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    throw fail('EEXIST', 'No free name');
  }
  /** A new empty folder in `dir` called `name` (or "name (2)"…): { path, id }. */
  async function freshFolder(dir, name) {
    for (let n = 1; n < 1000; n++) {
      const where = posix.join(dir, n === 1 ? name : numbered(name, n, true));
      try { await fsp.mkdir(P.fsPath(where)); } catch (error) { if (error.code === 'EEXIST') continue; throw error; }
      return { path: where, id: P.identity(await fsp.lstat(P.fsPath(where))) };
    }
    throw fail('EEXIST', 'No free name');
  }
  /** Files under a folder, links not followed, at most `max`. */
  async function countFiles(root, max, signal) {
    let files = 0;
    const stack = [root];
    while (stack.length && files < max && !signal.aborted) {
      const dir = stack.pop();
      let entries;
      try { entries = await fsp.readdir(P.fsPath(dir), { withFileTypes: true, encoding: 'buffer' }); } catch { continue; }
      for (const entry of entries) {
        files++;
        if (entry.isDirectory()) stack.push(posix.join(dir, P.fromBuffer(entry.name)));
      }
    }
    return files;
  }
  /** One file converted with preset `id` beside itself: its path. */
  async function convertOne(value, id, size, signal, progress) {
    const { real } = await P.resolveRead(fsp, live, value);
    let checked;
    try { checked = await T.inputCheck(fsp, real); } catch (error) {
      if (error.code !== 'ENOTMEDIA') throw error;
      checked = await T.inputCheck(fsp, real, { audio: true });
    }
    let part = null;
    try {
      const moving = checked.demuxer === 'gif';
      const preset = TOOLS.presetFor(moving ? 'motion' : checked.kind, id);
      const name = posix.basename(real);
      const command = preset && TOOLS.convertCommand(checked.demuxer, preset, size);
      if (!command) throw fail('ENOTSUP', 'Not for this kind of file');
      const dir = await P.resolveInto(fsp, live, P.toIpc(posix.dirname(real)));
      // Its length (ffprobe, in the sandbox too): the bar's end.
      let duration = null;
      if (checked.kind !== 'image' || moving) {
        const probe = await made.run(checked.handle.fd, T.tagsCommand(checked.demuxer), { timeoutMs: 10000, maxOutput: 64 * 1024 });
        if (probe.ok) duration = T.parseTags(probe.stdout).duration;
      }
      const outName = calledFrom(name, text => TOOLS.convertedName(text, preset, size));
      const out = await partFile(dir);
      part = out.part;
      let said = '', result;
      try {
        result = await made.run(checked.handle.fd, command, {
          limits: TOOL_LIMITS, timeoutMs: TOOL_MS, signal, binds: [{ fd: out.handle.fd, dest: '/out/output', write: true }],
          onStdout: chunk => {
            said = (said + chunk).slice(-2048);
            const { seconds } = TOOLS.parseProgress(said);
            progress(duration && seconds !== null ? Math.min(1, seconds / duration) : null);
          },
        });
      } finally {
        await out.handle.close().catch(() => {});
      }
      if (!result.ok) throw fail(result.cancelled ? 'ECANCELED' : result.error === 'EUNSUPPORTED' || result.error === 'ESPAWN' ? 'ENOSANDBOX' : result.timedOut ? 'ETIMEDOUT' : 'ECONVERT', 'Not converted');
      if (!(await fsp.lstat(P.fsPath(part))).size) throw fail('ECONVERT', 'Nothing came out');
      const to = await intoPlace(part, dir, outName);
      part = null;
      return to;
    } finally {
      if (part) await dropPart(part);
      await checked.handle.close().catch(() => {});
    }
  }

  /** One picture's own bytes, for an app that pastes a picture and not a file: { type, bytes }, or null (not one, a link, too large). */
  async function pictureAt(where) {
    let handle;
    try {
      handle = await fsp.open(where, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_PICTURE_BYTES) return null;
      const head = Buffer.alloc(SNIFF_BYTES);
      const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
      const type = sniff(head.subarray(0, bytesRead))?.type;
      if (!PICTURES.includes(type)) return null;
      const bytes = Buffer.alloc(stat.size);
      const read = await handle.read(bytes, 0, stat.size, 0);
      return read.bytesRead === stat.size ? { type, bytes } : null;
    } catch {
      return null;
    } finally {
      await handle?.close().catch(() => {});
    }
  }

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
      const removable = removableMounts();
      return {
        home: P.toIpc(HOME),
        folders,
        // Each drive's size and free space (statfs, through the gate: a hung drive can't hold this up), and
        // whether it's removable (files-removable.cjs: an eject button); / as "File system".
        drives: await Promise.all(drives.map(async drive => ({ id: drive.id, label: P.textOf(drive.label) ?? P.toIpc(drive.label).text, path: P.toIpc(drive.path), fsType: drive.fsType,
          removable: removable.has(P.textOf(drive.path)), space: await spaceOf(drive.path) }))),
        root: { space: await spaceOf('/') },
        // Drives that aren't mounted and could be (files-removable.cjs offers()): shown dimmed, mounted when chosen.
        offers: removableOffers().map(offer => ({ device: offer.device, label: offer.label || null, size: offer.size, fsType: offer.fsType, removable: offer.removable === true })),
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
        // Each read of the folder through the gate too (a Dir's own reads are the pool's).
        for (let dirent = await fsp.gate.run(() => dir.read()); dirent; dirent = await fsp.gate.run(() => dir.read())) {
          if (signal?.aborted) break;
          if (count >= MAX_ENTRIES) { truncated = true; break; }
          names.push(P.fromBuffer(dirent.name));
          count++;
          if (names.length >= CHUNK) await send();
        }
        await send();
      } finally {
        await fsp.gate.run(() => dir.close()).catch(() => {});
      }
      return { path: P.toIpc(asked), real: P.toIpc(real), writable: policy.mayWrite(real), count, truncated };
    },

    /** The folder at `value` as plain text, for a program to start in. Throws ENOTDIR, or EINVAL for a name that isn't text. */
    async folderAt(value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      if (!(await fsp.stat(P.fsPath(real))).isDirectory()) throw fail('ENOTDIR', 'Not a folder');
      const text = P.textOf(real);
      if (text === null) throw fail('EINVAL', 'Not a folder a program can be given');
      return text;
    },

    /**
     * Opens what's at `value`: { folder: path } for a folder (or a link to
     * one: the window goes there), else the file with its default app:
     * { ok, type, why?, code? } (files-open.cjs). Never runs anything:
     * an AppImage no installer opens is `why: 'appimage'`, with `trusted`,
     * whether you've said yes to it before (runAppImage).
     */
    async open(value) {
      await current();
      const { path: asked, real } = await P.resolveRead(fsp, live, value);
      const stat = await fsp.stat(P.fsPath(real));
      if (stat.isDirectory()) return { folder: P.toIpc(asked) };
      if (!opener) throw fail('ENOSYS', 'Opening files isn\u2019t available');
      const result = await opener.open(real, stat);
      if (result.why !== 'appimage') return result;
      const found = await appImages.check(real);
      return found ? { ...result, trusted: found.trusted } : { ...result, why: 'program' };
    },
    /** Where a file is on the disk, as Node takes it (links followed), for a part of Atmos that reads it itself. */
    async fileAt(value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      if (!(await fsp.stat(P.fsPath(real))).isFile()) throw fail('EINVAL', 'Not a file');
      return Buffer.from(real, 'latin1').toString('utf8');
    },
    /** An AppImage run: `asked`, you just said yes to it; else only one you've said yes to before. { ok }. */
    async runAppImage(value, asked) {
      await current();
      return appImages.run((await P.resolveRead(fsp, live, value)).real, asked === true);
    },

    /**
     * A text file's content for Files' text look (files-text.cjs): { text,
     * bom, size, mtime, writable }. ENOTTEXT for what isn't UTF-8 text (or
     * isn't a file), ETOOBIG past TEXT.MAX_BYTES.
     */
    async readText(value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      const handle = await fsp.open(P.fsPath(real), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      let stat, buffer;
      try {
        stat = await handle.stat();
        if (!stat.isFile()) throw fail('ENOTTEXT', 'Not a file');
        if (stat.size > TEXT.MAX_BYTES) throw fail('ETOOBIG', 'Too big to show');
        buffer = Buffer.alloc(TEXT.MAX_BYTES + 1);
        let length = 0;
        for (;;) {
          const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
          if (!bytesRead) break;
          length += bytesRead;
          if (length > TEXT.MAX_BYTES) throw fail('ETOOBIG', 'Too big to show'); // grew while read
        }
        buffer = buffer.subarray(0, length);
      } finally { await handle.close(); }
      const decoded = TEXT.decode(buffer);
      if (!decoded) throw fail('ENOTTEXT', 'Not text');
      return { ...decoded, size: stat.size, mtime: stat.mtimeMs, writable: await textWritable(real) };
    },

    /** A file's commits (files-history.cjs), newest first, or null; and its text at one of them (or at 'HEAD'). */
    async history(value) {
      await current();
      const real = P.textOf((await P.resolveRead(fsp, live, value)).real);
      return real === null || !history ? null : history.list(real);
    },
    async historyAt(value, id) {
      await current();
      const real = P.textOf((await P.resolveRead(fsp, live, value)).real);
      return real === null || !history ? null : history.at(real, String(id));
    },

    /**
     * `text` written over the text file at `value`, in place. `seen` ({ size,
     * mtime }, from readText or the last write): ECHANGED if the file isn't
     * that any more, unless `force`. Answers the new { size, mtime }.
     */
    async writeText(value, text, { seen = null, bom = false, force = false } = {}) {
      await current();
      if (typeof text !== 'string') throw fail('EINVAL', 'No text');
      const data = TEXT.encode(text, { bom: !!bom });
      if (data.length > TEXT.MAX_BYTES) throw fail('ETOOBIG', 'Too big to save');
      const { real } = await P.resolveRead(fsp, live, value);
      if (!await textWritable(real)) throw fail('EACCES', 'Atmos Files can\u2019t change that');
      const handle = await fsp.open(P.fsPath(real), fs.constants.O_RDWR | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile()) throw fail('ENOTTEXT', 'Not a file');
        if (!force && !TEXT.unchanged(stat, seen)) throw fail('ECHANGED', 'It changed since it was opened');
        // Not all of it could be written (a full disk): what was there is put back, and it says so.
        const before = stat.size <= TEXT.MAX_BYTES ? await handle.readFile() : null;
        try { await overwrite(handle, data); } catch (error) {
          if (before) await overwrite(handle, before).catch(() => {});
          throw error;
        }
        const after = await handle.stat();
        return { size: after.size, mtime: after.mtimeMs };
      } finally { await handle.close(); }
    },

    /**
     * The index's folder sizes for the folders directly in `value` (a
     * folder Files may read): `ask(real)` gets [{ name, total }] (byte
     * strings) from the index; answered as [{ name (IPC form), total }].
     */
    async folderTotals(value, ask) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      const list = await ask(real);
      return (Array.isArray(list) ? list : []).slice(0, 100000)
        .filter(item => typeof item?.name === 'string' && item.name && !item.name.includes('/') && item.name !== '.' && item.name !== '..' && Number.isFinite(item.total) && item.total >= 0)
        .map(item => ({ name: P.toIpc(item.name), total: item.total }));
    },

    /**
     * A token to show `value` in Files: { url, kind, type }, only for a
     * file it may read whose first bytes are an image, a video or a song
     * (one Chromium plays: the preview's player). ENOTMEDIA otherwise (the
     * window falls back to Open).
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
        found = sniff(head.subarray(0, bytesRead)) || sniffAudio(head.subarray(0, bytesRead));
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
    mediaRelease: (owner, except) => media.release(owner, undefined, Array.isArray(except) ? except : []),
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
     * The album cover in the folder `dir` (a real path, a song's): the
     * first of COVER_NAME's names (cover, folder, front, album, albumart; .jpg .jpeg .png .webp, any case) that is a regular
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
        for (let entry = await fsp.gate.run(() => folder.read()); entry; entry = await fsp.gate.run(() => folder.read())) {
          if (++seen > MAX_COVER_SCAN) break;
          const name = P.fromBuffer(entry.name);
          const text = P.textOf(name);
          const match = text && COVER_NAME.exec(text);
          if (match) found.push({ name, rank: COVER_ORDER.indexOf(match[1].toLowerCase()), lower: text === text.toLowerCase() ? 0 : 1 });
        }
      } catch { /* unreadable midway: what was seen */ }
      await fsp.gate.run(() => folder.close()).catch(() => {});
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
    /** Whether an image or a video at `value` opens in Files' viewer (files-open.cjs). */
    async viewerFirst(value) {
      await current();
      return !opener || opener.viewerFirst((await P.resolveRead(fsp, live, value)).real);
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
      const key = `${owner.key}\0${tab}`;
      const turn = ++thumbTurn;
      thumbAsks.set(key, turn);
      // 18 Nov: only the tab's latest ask (as for watch): one the tab let go of meanwhile (it left the
      // folder, or closed: releaseThumbs) or asked again (it scrolled) neither takes the tab's place nor
      // queues its thumbnails: up to MAX_THUMBS sandboxed ffmpeg runs nobody waits for, or an older range
      // put over the newer one's.
      const latest = () => thumbAsks.get(key) === turn;
      await current();
      if (!Array.isArray(names)) throw fail('EINVAL', 'Not names');
      // Search results (no one folder): `names` are whole paths, each checked as any path Files reads.
      const scattered = dirValue === null;
      const dir = scattered ? null : (await P.resolveRead(fsp, live, dirValue)).real;
      if (!latest()) return [];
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
        if (found.state === 'hit') answered.push({ name: P.toIpc(name), url: `atmos-files://thumb/${thumbTokens.mint(owner, { real: found.file, type: 'image/png', group: tab }).token}`, state: 'ready', width: found.width, height: found.height, program: found.program || null });
        else if (found.state === 'failed') answered.push({ name: P.toIpc(name), url: null, state: 'failed' });
        else wanted.push({ name, real, stat });
      }
      if (!latest()) return answered;
      thumbnailer.want(owner.key, tab, wanted);
      return answered;
    },
    /** A tab left its folder (or closed): its thumbnails' queue and tokens let go. */
    releaseThumbs(owner, tab) {
      thumbAsks.delete(`${owner.key}\0${tab}`);
      thumbnailer.forget(owner.key, tab);
      thumbTokens.release(owner, tab);
      thumbWaiters.delete(`${owner.key}\0${tab}`);
    },

    /**
     * Space on a folder: { items, files, folders, bytes, capped } walked
     * without following a link, for at most FOLDER_MS (`capped`: not all of it was counted).
     */
    async folderInfo(value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      const started = Date.now();
      const out = { items: 0, files: 0, folders: 0, bytes: 0, capped: false };
      const stack = [real];
      const late = () => Date.now() - started > FOLDER_MS;
      let first = true;
      while (stack.length) {
        if (late()) { out.capped = true; break; }
        const dir = stack.pop();
        let names = [];
        try { names = await fsp.readdir(P.fsPath(dir), { encoding: 'buffer' }); } catch { out.capped = true; continue; }
        if (first) { out.items = names.length; first = false; }
        for (let at = 0; at < names.length; at += FOLDER_AT_ONCE) {
          if (at && late()) { out.capped = true; break; }
          await Promise.all(names.slice(at, at + FOLDER_AT_ONCE).map(async raw => {
            const full = posix.join(dir, P.fromBuffer(raw));
            let stat;
            try { stat = await fsp.lstat(P.fsPath(full)); } catch { out.capped = true; return; }
            if (stat.isDirectory()) { out.folders++; stack.push(full); } else { out.files++; if (stat.isFile()) out.bytes += stat.size; }
          }));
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

    /** A song's cover as a PNG's bytes: the picture in it, else its folder's (cover.jpg and the like); null without one. */
    async audioCover(owner, value, { played = false } = {}) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      return songRead(played ? 'played' : 'cover', owner, async signal => {
        const pictureOf = async (file, audio) => {
          const checked = await T.inputCheck(fsp, file, { audio }).catch(() => null);
          if (!checked) return null;
          try {
            if (!audio && checked.kind !== 'image') return null;
            const result = await contained.run(checked.handle.fd, T.thumbnailCommand(checked.kind, checked.demuxer, COVER_PX), { timeoutMs: 10000, maxOutput: 4 * 1024 * 1024, signal });
            const info = result.ok ? T.pngInfo(result.stdout) : null;
            return info && info.width <= COVER_PX && info.height <= COVER_PX ? result.stdout : null;
          } finally { await checked.handle.close().catch(() => {}); }
        };
        const own = await pictureOf(real, true);
        if (own || signal.aborted) return own;
        const beside = await this.folderCover(posix.dirname(real)).catch(() => null);
        return beside && !signal.aborted ? await pictureOf(beside.path, false) : null;
      });
    },

    /** A song's shape, for its waveform: SHAPE_SLICES bytes (files-thumbs.cjs shapeReader), or null if it couldn't be read. */
    async audioShape(owner, value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      return songRead('shape', owner, async signal => {
        const checked = await T.inputCheck(fsp, real, { audio: true });
        try {
          const key = `${real}\0${checked.stat.mtimeMs}\0${checked.stat.size}`;
          if (shapes.has(key)) return shapes.get(key);
          const reader = T.shapeReader();
          const result = await contained.run(checked.handle.fd, T.shapeCommand(checked.demuxer), { timeoutMs: 20000, signal, onStdout: chunk => reader.add(chunk) });
          const shape = result.ok ? reader.done() : null;
          if (shape) {
            shapes.set(key, shape);
            if (shapes.size > SHAPES_KEPT) shapes.delete(shapes.keys().next().value);
          }
          return shape;
        } finally { await checked.handle.close().catch(() => {}); }
      });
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

    /** An empty file named `name` in `parentValue` (never over anything): its path. Undo sends it to the Trash. */
    async mkfile(owner, parentValue, nameValue) {
      await current();
      const parent = await P.resolveInto(fsp, live, parentValue);
      const to = posix.join(parent, P.newName(nameValue));
      const handle = await fsp.open(P.fsPath(to), fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o644);
      await handle.close();
      journal.record(owner, { items: [{ kind: 'copy', to, id: P.identity(await fsp.lstat(P.fsPath(to))) }] });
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
      // Two names of one file (a hard link) are two all the same: rename(2) would do nothing and say it had.
      const caseOnly = (P.textOf(to) ?? to).toLowerCase() === (P.textOf(target) ?? target).toLowerCase();
      if (there && (P.identity(there) !== P.identity(stat) || !caseOnly)) throw fail('EEXIST', 'Something of that name is there');
      if (there) await fsp.rename(P.fsPath(target), P.fsPath(to));
      else await P.renameNoReplace(fsp, target, to, { folder: stat.isDirectory() });
      journal.record(owner, { items: [{ kind: 'rename', from: target, to, id: P.identity(stat) }] });
      return P.toIpc(to);
    },

    /** Each of `values` to the Trash: [{ path, ok, code }]; one undo entry for them all. */
    async trash(owner, values) {
      if (!Array.isArray(values) || !values.length || values.length > MAX_TRASH_AT_ONCE) throw fail('EINVAL', 'Nothing to trash');
      await refresh();
      const results = [], done = [], noRoom = new Map();
      turnedAway.set(owner.key, noRoom);
      for (const value of values) {
        try {
          const { target, stat } = await changeable(value);
          const moved = await trash.trash(target, stat).catch(error => { if (FULL.has(error.code)) noRoom.set(target, P.identity(stat)); throw error; });
          done.push({ kind: 'trash', ...moved });
          results.push({ path: P.toIpc(target), ok: true });
        } catch (error) {
          results.push({ path: value, ok: false, code: error.code || 'EFAIL' });
        }
      }
      journal.record(owner, { items: done });
      return results;
    },

    /**
     * Deleted for good, never through the Trash: only what the last trash() turned away because the disk is full
     * (it has no room to note where a thing came from), and only while it's still that same thing. The window asks first.
     */
    async eraseRefused(owner) {
      const noRoom = turnedAway.get(owner.key) ?? new Map();
      turnedAway.delete(owner.key);
      await refresh();
      const results = [];
      for (const [where, id] of noRoom) {
        try {
          const { target, stat } = await changeable(P.toIpc(where));
          if (target !== where || P.identity(stat) !== id) throw fail('ECHANGED', 'It has changed since');
          await removeTree({ fsp, uid }, target, stat);
          results.push({ path: P.toIpc(where), ok: true });
        } catch (error) {
          results.push({ path: P.toIpc(where), ok: false, code: error.code || 'EFAIL' });
        }
      }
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

    /**
     * Things in the Trash ([{ trash, name, id }]) deleted for good: [{ ok, code }].
     * Only what the Trash lists now (the window confirmed first); not undoable.
     * `id`, when given, must still be the entry the window saw.
     */
    async erase(owner, items) {
      if (!Array.isArray(items) || !items.length || items.length > MAX_TRASH_AT_ONCE) throw fail('EINVAL', 'Nothing to delete');
      await refresh();
      const known = trashDirs();
      const listed = new Map((await trash.list(known)).map(entry => [`${entry.trash}\0${entry.name}`, entry]));
      const results = [], from = new Set();
      for (const item of items) {
        try {
          const dir = P.bytesFromIpc(item?.trash);
          const name = P.bytesFromIpc(item?.name);
          if (!dir || !name || name.includes('/') || name === '.' || name === '..') throw fail('EINVAL', 'Not in the Trash');
          const found = listed.get(`${dir}\0${name}`);
          if (!found || !known.some(({ dir: trashDir }) => trashDir === dir)) throw fail('ENOENT', 'Not in the Trash');
          const expectId = typeof item.id === 'string' ? item.id : null;
          from.add(dir);
          await trash.erase(dir, name, { expectId, tidy: false });
          results.push({ ok: true });
        } catch (error) {
          results.push({ ok: false, code: error.code || 'EFAIL' });
        }
      }
      for (const dir of from) await trash.tidySizes(dir);
      return results;
    },
    /** Everything the Trash lists now (yours, and your drives') deleted for good: [{ ok, code }]. */
    async emptyTrash() {
      await refresh();
      return eraseAll(trashDirs());
    },

    /**
     * The drive at `where` ('/' or a drive's mount), for its clean-up (files-clean.cjs): { space, items, folders }.
     * `ask` the index's folder totals: your home's biggest folders, on the drive it's on, only to open.
     */
    async cleanLook(where, ask) {
      await refresh();
      const { drive, mounts, dirs } = driveAt(where);
      const count = (await trash.list(dirs)).length;
      const own = count ? (await Promise.all(dirs.map(async ({ dir }) => { const files = posix.join(dir, 'files'); return (await lstatOrNull(files))?.isDirectory() ? files : null; }))).filter(Boolean) : [];
      const [space, items, totals] = await Promise.all([
        spaceOf(drive), clean.look(drive, mounts, { dirs: own, count }),
        driveOf(HOME, mounts) === drive ? self.folderTotals(P.toIpc(HOME), ask).catch(() => []) : [],
      ]);
      const folders = totals.filter(item => P.textOf(P.bytesFromIpc(item.name))[0] !== '.' && item.total >= 1024 ** 3).sort((a, b) => b.total - a.total).slice(0, 4);
      return { space, items, folders: folders.map(item => ({ name: item.name, total: item.total, path: P.toIpc(posix.join(HOME, P.bytesFromIpc(item.name))) })) };
    },
    /** That drive's Trash emptied for good, or its download caches: { failed }. (Packages: the main process, in the Terminal.) */
    async clean(where, id) {
      await refresh();
      const { drive, mounts, dirs } = driveAt(where);
      if (id === 'downloads') return clean.clearDownloads(drive, mounts);
      if (id !== 'trash') throw fail('EINVAL', 'Not something to clear');
      const results = await eraseAll(dirs);
      return { failed: results.filter(result => !result.ok).length };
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
    /** A drag out to another app: Files' items checked as a drop's are (files-drop.cjs outgoing), their paths as text. */
    async dragOut(what) {
      await current();
      return drops.outgoing(what);
    },
    /** Copy's or Cut's items for other apps: checked as a drag out's, and one picture's own bytes with them. */
    async clipOut(items) {
      const files = await self.dragOut({ items });
      return { files, picture: files.length === 1 ? await pictureAt(files[0]) : null };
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
     * checked as any path Files reads: its path for the window. For a file,
     * its folder and its name there (itemToShow). Throws EINVAL, EACCES, ENOENT.
     */
    async folderToOpen(asked) {
      await current();
      if (typeof asked !== 'string' || !asked.startsWith('/') || asked.includes('\0')) throw fail('EINVAL', 'Not a path');
      const { path: where, real } = await P.resolveRead(fsp, live, P.toIpc(asked));
      const stat = await fsp.stat(P.fsPath(real));
      if (stat.isDirectory()) return P.toIpc(where);
      if (stat.isFile()) return self.itemToShow(asked);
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

    // ── Tools (files-tools.cjs) ──
    /**
     * Each of `values` (pictures, videos, songs) converted with preset `id`: [{ path, ok, to?, code? }],
     * one undo entry for what was made. `onProgress({ index, count, fraction })` (fraction null when
     * its length isn't known). ENOTSUP for a file the preset isn't for.
     */
    async convert(owner, values, id, size = null, onProgress = () => {}) {
      if (values?.length > MAX_TOOL_ITEMS) throw fail('ELIMIT', 'Too many at once');
      if (!Array.isArray(values) || !values.length || typeof id !== 'string' || (size !== null && typeof size !== 'string')) throw fail('EINVAL', 'Nothing to convert');
      await current();
      return withTool(owner, async signal => {
        const results = [], madeItems = [];
        for (const [index, value] of values.entries()) {
          if (signal.aborted) { results.push({ path: value, ok: false, code: 'ECANCELED' }); continue; }
          try {
            const to = await convertOne(value, id, size, signal, fraction => onProgress({ index, count: values.length, fraction }));
            madeItems.push({ kind: 'copy', to, id: P.identity(await fsp.lstat(P.fsPath(to))) });
            results.push({ path: value, ok: true, to: P.toIpc(to) });
          } catch (error) {
            results.push({ path: value, ok: false, code: error.code || 'EFAIL' });
          }
        }
        journal.record(owner, { items: madeItems });
        return results;
      });
    },
    /** `values` (all in one folder) into a .zip beside them: { to }. `onProgress({ fraction })`. */
    async compress(owner, values, onProgress = () => {}) {
      if (values?.length > MAX_TOOL_ITEMS) throw fail('ELIMIT', 'Too many at once');
      if (!Array.isArray(values) || !values.length) throw fail('EINVAL', 'Nothing to zip');
      await current();
      return withTool(owner, async signal => {
        const items = [];
        for (const value of values) {
          const { real } = await P.resolveRead(fsp, live, value);
          if (!live.mayGive(real)) throw fail('ENOGIVE', 'What Atmos keeps stays where it is');
          const stat = await fsp.lstat(P.fsPath(real));
          items.push({ real, stat, name: posix.basename(real) });
        }
        const parent = posix.dirname(items[0].real);
        if (items.some(item => posix.dirname(item.real) !== parent)) throw fail('EINVAL', 'Zip things from one folder');
        const names = items.map(item => P.textOf(item.name));
        if (names.some(name => name === null) || P.textOf(parent) === null) throw fail('ENOUTF8', 'A name that isn\u2019t UTF-8');
        const dir = await P.resolveInto(fsp, live, P.toIpc(parent));
        let total = 0;
        for (const item of items) total += item.stat.isDirectory() ? await countFiles(item.real, ZIP_COUNT - total, signal) : 1;
        if (signal.aborted) throw fail('ECANCELED', 'Stopped');
        const name = bytes(TOOLS.zipName(names, items.length === 1 && items[0].stat.isDirectory()));
        const { handle, part } = await partFile(dir);
        let status, to = null;
        try {
          status = await new Promise(resolve => {
            let child;
            try {
              // A name that starts with @ or - means something to bsdtar: said as ./name, the ./ left out of the zip.
              const odd = names.some(each => /^[-@]/.test(each));
              child = spawn(systemBin('bsdtar'), ['--format', 'zip', '-cvf', '-', ...(odd ? ['-s', ',^\\./,,S'] : []), '-C', P.textOf(parent), '--', ...names.map(each => (odd ? `./${each}` : each))], { stdio: ['ignore', handle.fd, 'pipe'], env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' } });
            } catch { resolve('ESPAWN'); return; }
            let done = 0;
            child.stderr.on('data', chunk => { done += TOOLS.countLines(chunk); onProgress({ fraction: total ? Math.min(1, done / total) : null }); });
            const stop = () => child.kill('SIGKILL');
            if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
            child.once('error', () => resolve('ESPAWN'));
            child.once('close', code => { signal.removeEventListener('abort', stop); resolve(signal.aborted ? 'ECANCELED' : code === 0 ? null : 'EZIP'); });
          });
          if (status) throw fail(status, 'Not zipped');
          to = await intoPlace(part, dir, name);
        } finally {
          await handle.close().catch(() => {});
          if (to === null) await dropPart(part);
        }
        journal.record(owner, { items: [{ kind: 'copy', to, id: P.identity(await fsp.lstat(P.fsPath(to))) }] });
        return { to: P.toIpc(to) };
      });
    },
    /**
     * An archive extracted into a new folder beside it (one thing inside, and that thing alone takes
     * its place): { to }. `onProgress({ fraction })`. EARCHIVE for what bsdtar can't read.
     */
    async extract(owner, value, onProgress = () => {}) {
      await current();
      return withTool(owner, async signal => {
        const { real } = await P.resolveRead(fsp, live, value);
        const name = posix.basename(real);
        if (!TOOLS.archiveEnd(name)) throw fail('ENOTSUP', 'Not an archive');
        const dir = await P.resolveInto(fsp, live, P.toIpc(posix.dirname(real)));
        const handle = await fsp.open(P.fsPath(real), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        let folder = null;
        try {
          if (!(await handle.stat()).isFile()) throw fail('ENOTFILE', 'Not a file');
          // Its entries counted first (the bar's end), read in the sandbox as the extraction is.
          const listed = await made.run(handle.fd, ['sh', '-c', 'exec bsdtar -tf /in/input 2>&1'], { limits: TOOL_LIMITS, timeoutMs: 10 * 60 * 1000, maxOutput: 64 * 1024 * 1024, signal });
          if (listed.cancelled) throw fail('ECANCELED', 'Stopped');
          if (!listed.ok) throw fail(listed.error === 'EUNSUPPORTED' || listed.error === 'ESPAWN' ? 'ENOSANDBOX' : TOOLS.archiveProblem(String(listed.stdout || '')), 'Not an archive it reads');
          const total = TOOLS.countLines(listed.stdout);
          // A hidden working folder, named for good once it's whole (no half-made folder in the list meanwhile).
          folder = await freshFolder(dir, `.atmos-${require('crypto').randomBytes(6).toString('hex')}.part`);
          const out = await fsp.open(P.fsPath(folder.path), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
          let result;
          try {
            if (P.identity(await out.stat()) !== folder.id) throw fail('ECHANGED', 'Not the folder made');
            let done = 0, problem = 'EARCHIVE', tail = '';
            // A password it can't have: with none, bsdtar asks for one for ever.
            result = await made.run(handle.fd, ['sh', '-c', 'exec bsdtar -xvf /in/input -C /out/dir --passphrase - --no-same-owner --no-acls --no-xattrs --no-fflags 2>&1'], {
              limits: TOOL_LIMITS, timeoutMs: TOOL_MS, signal, binds: [{ fd: out.fd, dest: '/out/dir', write: true }],
              onStdout: chunk => {
                tail = (tail + chunk).slice(-4096 - chunk.length);
                if (problem === 'EARCHIVE') problem = TOOLS.archiveProblem(tail);
                done += TOOLS.countLines(chunk);
                onProgress({ fraction: total ? Math.min(1, done / total) : null });
              },
            });
            result.problem = problem;
          } finally {
            await out.close().catch(() => {});
          }
          if (!result.ok) throw fail(result.cancelled ? 'ECANCELED' : result.problem, 'Not extracted');
        } catch (error) {
          // What was made of it, half there and hidden: gone (the archive still has it all), or to the Trash if it won't go.
          const stat = folder && await lstatOrNull(folder.path);
          if (stat && P.identity(stat) === folder.id) await fsp.rm(P.fsPath(folder.path), { recursive: true }).catch(() => trash.trash(folder.path, stat)).catch(() => {});
          throw error;
        } finally {
          await handle.close().catch(() => {});
        }
        // One thing inside: it takes the folder's place (no "photos/photos/"); else the folder, named for the archive.
        let to = null;
        const inside = await fsp.readdir(P.fsPath(folder.path), { encoding: 'buffer' }).catch(() => []);
        if (inside.length === 1) {
          const only = P.fromBuffer(inside[0]);
          const from = posix.join(folder.path, only);
          const stat = await fsp.lstat(P.fsPath(from));
          try {
            to = await intoPlace(from, dir, only, stat.isDirectory());
            await fsp.rmdir(P.fsPath(folder.path)).catch(() => {});
          } catch { to = null; }
        }
        to ??= await intoPlace(folder.path, dir, calledFrom(name, TOOLS.extractedName), true);
        journal.record(owner, { items: [{ kind: 'copy', to, id: P.identity(await fsp.lstat(P.fsPath(to))) }] });
        await flush(dir);
        return { to: P.toIpc(to) };
      });
    },
    /** The window's tool running now stopped (what it made of the file, to the Trash or gone). */
    cancelTool(owner) { toolRuns.get(owner.key)?.abort(); return true; },

    /** Whether Wine is installed (a Windows program's dialog offers Run with Wine). */
    wine: () => !!findSystemBin('wine'),
    /**
     * A Windows program (.exe, .msi) run with Wine, as you asked (its dialog's button): started detached,
     * in its own folder, with the environment an app gets. { ok }.
     */
    async runWithWine(value) {
      await current();
      const wine = findSystemBin('wine');
      if (!wine) throw fail('ENOWINE', 'Wine isn\u2019t installed');
      const { real } = await P.resolveRead(fsp, live, value);
      const ext = TOOLS.extOf(posix.basename(real));
      if (!['exe', 'msi', 'bat', 'com'].includes(ext)) throw fail('ENOTSUP', 'Not a Windows program');
      const stat = await fsp.stat(P.fsPath(real));
      if (!stat.isFile()) throw fail('ENOTFILE', 'Not a file');
      const where = P.textOf(real), folder = P.textOf(posix.dirname(real));
      if (where === null || folder === null) throw fail('ENOUTF8', 'A name that isn\u2019t UTF-8');
      const args = ext === 'msi' ? ['msiexec', '/i', where] : ext === 'bat' || ext === 'com' ? ['start', '/unix', where] : [where];
      const child = spawn(wine, args, { cwd: folder, env: appEnv || { PATH: '/usr/bin:/bin' }, detached: true, stdio: 'ignore' });
      child.on('error', () => {});
      child.unref();
      return { ok: true };
    },

    /** Takes back the window's last action: { undone, failed, nothing }. */
    async undo(owner) {
      const entry = journal.take(owner);
      if (!entry) return { nothing: true, undone: 0, failed: [] };
      await refresh();
      const { undone, failed } = await undoEntry(entry, undoOps);
      return { undone, failed: failed.map(({ path: where, code }) => ({ path: P.toIpc(where), code })) };
    },
    canUndo: owner => !!journal.peek(owner),

    /**
     * Watches a tab's folder: onChange({ names } | { all }). One watch per
     * tab, replaced when it moves. Only the tab's latest ask is made (18 Nov):
     * one that was unwatched (the tab closed or moved on) or asked again
     * while its path was checked is dropped, rather than made after, left
     * open until the window closed, or put over the newer folder's.
     */
    async watch(owner, tab, value, onChange) {
      const key = `${owner.key}\0${tab}`;
      const turn = ++watchTurn;
      watchAsks.set(key, turn);
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      if (watchAsks.get(key) !== turn) return;
      let mine = watches.get(owner.key);
      if (!mine) watches.set(owner.key, mine = new Map());
      mine.get(tab)?.close();
      if (!mine.has(tab) && mine.size >= MAX_WATCHES) throw fail('ELIMIT', 'Too many tabs');
      mine.set(tab, watcher.watch(real, change => onChange(change.all ? change : { names: change.names.map(P.toIpc) })));
    },
    unwatch(owner, tab) {
      watchAsks.delete(`${owner.key}\0${tab}`);
      const mine = watches.get(owner.key);
      mine?.get(tab)?.close();
      mine?.delete(tab);
    },

    /** Bookmarks, in GTK's file (written whole, atomically). */
    async bookmark(value, label = '') {
      await current();
      const { path: where } = await P.resolveRead(fsp, live, value);
      await changeBookmarks(text => places.addBookmark(text, where, label));
    },
    async unbookmark(value) {
      await changeBookmarks(text => places.removeBookmark(text, P.pathFromIpc(value)));
    },
    async renameBookmark(value, label) {
      await changeBookmarks(text => places.renameBookmark(text, P.pathFromIpc(value), label));
    },

    /**
     * The index's rows ({ id, path, dev, ino }) as entries Files' window can
     * show and act on, each checked (files-index-results.cjs): { items, dropped }.
     * `hidden`: hidden files and folders are indexed, so may be on a row's way.
     */
    async indexRows(rows, { hidden = false } = {}) {
      await current();
      return indexResults.rows(rows, { hidden });
    },
    /** One row checked: its entry, or throws ENOENT (gone, moved, not what the index says, or not somewhere Files shows). */
    async indexRow(row, { hidden = false } = {}) {
      await current();
      const item = await indexResults.check(row, { hidden });
      if (!item) throw fail('ENOENT', 'Not there');
      return item;
    },
    /** Open by the index's entry: its row checked (indexRow), then opened as any path is (open). */
    async openIndexed(row, { hidden = false } = {}) {
      const item = await self.indexRow(row, { hidden });
      return self.open(item.path);
    },
    /** Show by the index's entry: its row checked (indexRow), then its folder with it chosen, as itemToShow. */
    async showIndexed(row, { hidden = false } = {}) {
      await self.indexRow(row, { hidden });
      return self.itemToShow(row.path);
    },
    /** The real folders Files never writes in or gives away (Atmos's own data, caches and index): the index never walks them either. */
    async guarded() {
      await current();
      return policy.guarded();
    },
    /** Whether a copy or a move, or a tool, is going in any window. */
    busy: () => ({ copying: transfers.busy(), tool: toolRuns.size > 0 }),
    /** Its window closed or reloaded: its watches, undo and plans go, its transfers stop. */
    closeOwner(owner) {
      for (const handle of watches.get(owner.key)?.values() || []) handle.close();
      watches.delete(owner.key);
      for (const key of [...watchAsks.keys()]) if (key.startsWith(`${owner.key}\0`)) watchAsks.delete(key);
      journal.forget(owner);
      media.release(owner);
      thumbTokens.release(owner);
      turnedAway.delete(owner.key);
      thumbnailer.forget(owner.key);
      for (const key of [...thumbWaiters.keys()]) if (key.startsWith(`${owner.key}\0`)) thumbWaiters.delete(key);
      for (const key of [...thumbAsks.keys()]) if (key.startsWith(`${owner.key}\0`)) thumbAsks.delete(key);
      transfers.forget(owner);
      toolRuns.get(owner.key)?.abort();
      transfers.cancel(owner);
      searches.cancelOwner(owner);
    },
  };
  return self;

  /**
   * All that's in the Trashes `dirs` deleted for good: [{ ok, code }]. A listing stops at so many (files-trash.cjs),
   * so it's listed again until nothing new goes; what's put in the Trash meanwhile stays (nobody was asked about it).
   */
  async function eraseAll(dirs) {
    const results = [], tried = new Set(), started = Date.now();
    for (let went = true, again = false; went; again = true) {
      went = false;
      for (const { trash: dir, name, stat } of await trash.list(dirs)) {
        const key = `${dir}\0${name}`;
        if (tried.has(key) || (again && stat.ctimeMs > started)) continue;
        tried.add(key);
        try {
          await trash.erase(dir, name, { expectId: P.identity(stat), tidy: false });
          results.push({ ok: true });
          went = true;
        } catch (error) {
          results.push({ ok: false, code: error.code || 'EFAIL' });
        }
      }
    }
    if (tried.size) for (const { dir } of dirs) await trash.tidySizes(dir);
    return results;
  }

  /** The bookmarks read, changed and written: one change at a time (two windows' together would lose one). */
  function changeBookmarks(change) {
    const mine = bookmarksTurn.then(async () => writeBookmarks(change(await bookmarksNow())));
    bookmarksTurn = mine.catch(() => {});
    return mine;
  }
  /** The bookmarks to change: none yet is null, but one that can't be read is never written over. */
  async function bookmarksNow() {
    try { return (await fsp.readFile(P.fsPath(BOOKMARKS))).toString('latin1'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function writeBookmarks(text) {
    const file = await realOrSelf(BOOKMARKS); // a link (kept with your dotfiles, say) stays one
    const dir = posix.dirname(file);
    await fsp.mkdir(P.fsPath(dir), { recursive: true });
    const temp = `${file}.atmos-${process.pid}`;
    await fsp.writeFile(P.fsPath(temp), Buffer.from(text, 'latin1'), { mode: 0o644 });
    await fsp.rename(P.fsPath(temp), P.fsPath(file));
  }
}

module.exports = { MAX_COVER_BYTES, createFilesHost };
