'use strict';
/**
 * Atmos Files in the main process: its channels and what they reach (moved
 * out of main.js 21 Dec 2026, as it was). Core's own file browser, on Linux
 * (docs/ATMOS_FILES.md); its page is in core/system/files, the file service
 * files-host.cjs, both beside this.
 *
 * Its window alone reaches the file service: a panel window whose panel is
 * 'files' (without panel windows, Atmos's one window), through the gate, and
 * only while Settings' "Atmos Files" switch is on. No extension, frame or web
 * page has a way to it. Each answer is { ok, value } or { ok: false, code };
 * what's logged is the action and the code, never a name.
 *
 *   createFilesMain({ electron, page, roles, ROLE, appEnv, ... })
 *     page, roles, ROLE   the gate every channel is registered through
 *     panelWindows()      the windows' host (panel-window-host.cjs), or null
 *     appCatalog(), launchApp(id), setWallpaper(where), controlPath()
 *     runInTerminal(line) a line in a new Terminal tab; false: it didn't open
 *   → { files, prefs, open, openFromApp, registerProtocol, start, … }
 */
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { createFilesHost } = require('./files-host.cjs');
const { createPickerServer } = require('./files-picker.cjs');
const { createFileChooser } = require('./files-chooser.cjs');
const { searchTestEnv } = require('./files-search.cjs');
const { createFileIndex } = require('./files-index.cjs');
const { parseQuery } = require('./files-search-query.cjs');
const { createRemovable } = require('./files-removable.cjs');
const { createFilesPrefs } = require('./files-prefs.cjs');
const { CLEAN_PACKAGES } = require('./files-clean.cjs');
const { createFolderHandler } = require('./files-handler.cjs');
const { pathOfUri } = require('./files-places.cjs');
const { findSystemBin } = require('../../../js/core/system-bin.cjs');

function createFilesMain({ electron, page: _page, roles: _roles, ROLE, appEnv, panelWindows, appCatalog, launchApp, setWallpaper, runInTerminal, controlPath }) {
  const { app, BrowserWindow, clipboard, ClipboardItem, nativeImage, protocol, shell, utilityProcess, webContents } = electron;
  let _filesHost = null;
  let _filesPrefsStore = null;
  const _filesOwners = new Map(); // webContents id -> owner
  const _filesPending = [];       // folders asked for (rev/files <path>) that Files' window hasn't taken yet
  const _filesListings = new Map(); // `${owner}:${request}` -> AbortController
  const _FILES_CODE = /^[A-Z][A-Z0-9_]{1,23}$/;

  const _filesPrefs = () => (_filesPrefsStore ??= createFilesPrefs(path.join(app.getPath('userData'), 'files-prefs.json')));
  // An XDG base directory: the variable when it's an absolute path (the spec), else its default under home.
  const _xdgDir = (name, ...fallback) => (typeof process.env[name] === 'string' && process.env[name].startsWith('/') ? process.env[name] : path.join(app.getPath('home'), ...fallback));
  function _files() {
    if (!_filesHost) {
      const { spawn, execFile } = require('child_process');
      _filesHost = createFilesHost({
        fs, spawn, execFile, removableMounts: () => _removable().mountPoints(), removableOffers: () => _removable().offers(), entryFor: id => appCatalog().entryFor(id), execFor: id => appCatalog().execFor(id),
        appEnv: appEnv(),
        procIo: pid => { try { return fs.readFileSync(`/proc/${Number(pid)}/io`, 'utf8'); } catch { return null; } },
        home: app.getPath('home'), user: require('os').userInfo().username, uid: process.getuid(),
        userData: app.getPath('userData'), thumbnails: path.join(_xdgDir('XDG_CACHE_HOME', '.cache'), 'thumbnails'),
        dataHome: _xdgDir('XDG_DATA_HOME', '.local', 'share'), configHome: _xdgDir('XDG_CONFIG_HOME', '.config'),
        // Search walks in a utility process of its own (files-search-worker.cjs): never the window, never this thread.
        forkSearch: () => {
          const child = utilityProcess.fork(path.join(__dirname, 'files-search-worker.cjs'), [], { serviceName: 'Atmos Files search', stdio: 'ignore', env: { PATH: '/usr/bin:/bin', ...searchTestEnv(process.env) } });
          return {
            get pid() { return child.pid ?? null; },
            post: message => child.postMessage(message),
            onMessage: fn => child.on('message', fn),
            onExit: fn => child.once('exit', fn),
            kill: () => child.kill(),
          };
        },
      });
    }
    return _filesHost;
  }
  function _filesOwner(contents) {
    let owner = _filesOwners.get(contents.id);
    if (owner) return owner;
    owner = { key: contents.id, send: (...args) => { if (!contents.isDestroyed()) contents.send(...args); } };
    _filesOwners.set(contents.id, owner);
    const end = () => {
      _filesHost?.closeOwner(owner);
      for (const [key, controller] of _filesListings) if (key.startsWith(`${owner.key}:`)) { controller.abort(); _filesListings.delete(key); }
    };
    contents.once('destroyed', () => { end(); _filesOwners.delete(owner.key); });
    contents.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) end(); });
    return owner;
  }
  // Who may use Files: its own window (a panel window whose panel is 'files'), or, without panel windows, Atmos's one window.
  // `desktop`: Atmos's own desktop window too, panel windows or not (its command bar: fast search's channels).
  function _mayUseFiles(event, desktop = false) {
    if (!_filesPrefs().enabled()) return false;
    const record = _roles.of(event);
    if (record?.role === ROLE.panel) return record.panel === 'files';
    return record?.role === ROLE.desktop && (desktop || !panelWindows());
  }
  /** A Files channel: the sender checked, the answer { ok, value } or { ok: false, code } (the code alone logged). */
  function _filesHandle(channel, run, { desktop = false } = {}) {
    _page.handle(channel, [ROLE.desktop, ROLE.panel], async (event, ...args) => {
      if (!_mayUseFiles(event, desktop)) return { ok: false, code: 'EACCES' };
      try {
        return { ok: true, value: await run(_filesOwner(event.sender), ...args) };
      } catch (error) {
        const code = typeof error?.code === 'string' && _FILES_CODE.test(error.code) ? error.code : 'EFAIL';
        if (!['ENOENT', 'EEXIST', 'EINVAL', 'EACCES', 'ENOTDIR', 'ENOTTEXT', 'ETOOBIG', 'ECHANGED'].includes(code)) console.warn(`[files] ${channel.slice(6)}: ${code}`);
        return { ok: false, code };
      }
    });
  }
  const _filesTab = tab => (typeof tab === 'string' && /^[a-z0-9-]{1,32}$/.test(tab) ? tab : null);
  const _filesRequest = id => (Number.isSafeInteger(id) && id > 0 ? id : null);

  _filesHandle('files:places', () => _files().places());
  // Removable drives (files-removable.cjs): USB sticks mounted as they're plugged in (udisks2, as you), Files'
  // windows told to read their places again when one comes, goes, is ejected, or anything is mounted or
  // unmounted anywhere (findmnt --poll, while Files is on); eject, unmount and mount from the sidebar.
  let _removableMade = null;
  function _removable() {
    _removableMade ??= createRemovable({
      execFile: require('child_process').execFile, spawn: require('child_process').spawn, fs,
      onChange: () => { for (const owner of _filesOwners.values()) owner.send('files:places-changed'); },
    });
    return _removableMade;
  }
  app.once('will-quit', () => _removableMade?.stop()); // findmnt ends with Atmos
  _filesHandle('files:eject', async (_owner, where) => {
    const asked = typeof where === 'string' ? where : null;
    if (!asked || !asked.startsWith('/') || asked.length > 4096) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
    return _removable().eject(asked);
  });
  _filesHandle('files:unmount', async (_owner, where) => {
    const asked = typeof where === 'string' ? where : null;
    if (!asked || !asked.startsWith('/') || asked.length > 4096) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
    return _removable().unmount(asked);
  });
  // A drive the sidebar offers (not mounted) mounted through udisks, as you, by its device (only one lsblk lists
  // and offers() offers now): { path } its mount point. A locked BitLocker volume also takes its password or
  // recovery key (string, never logged): unlocked first, then its cleartext device mounted.
  _filesHandle('files:mount', async (_owner, device, password) => {
    const asked = typeof device === 'string' && /^\/dev\/(?:dm-\d+|mapper\/[A-Za-z0-9._+-]{1,128}|[a-z0-9]{1,32})$/.test(device) ? device : null;
    if (!asked) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
    const secret = typeof password === 'string' && password.length > 0 && password.length <= 1024 ? password : null;
    return _removable().mount(asked, secret);
  });
  _filesHandle('files:list', async (owner, request, where) => {
    if (!_filesRequest(request)) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
    const key = `${owner.key}:${request}`;
    const controller = new AbortController();
    _filesListings.set(key, controller);
    let summary = null;
    try {
      summary = await _files().list(where, chunk => owner.send('files:chunk', request, chunk), { signal: controller.signal });
      return summary;
    } finally {
      _filesListings.delete(key);
      // Its end said the same way as its entries, after them: the reply to this call may reach the
      // window before the last of them (seen 12 Oct in a new window: a folder shown empty).
      owner.send('files:listed', request);
    }
  });
  _filesHandle('files:list-cancel', (owner, request) => { _filesListings.get(`${owner.key}:${_filesRequest(request)}`)?.abort(); return true; });
  _filesHandle('files:infos', (_owner, dir, names) => _files().infos(dir, names));
  _filesHandle('files:open', (_owner, where) => _files().open(where));
  // The text look (files-text.cjs): a text file read, and written back whole; `seen` only as numbers.
  _filesHandle('files:read-text', (_owner, where) => _files().readText(where));
  // Its git history, only ever read (files-history.cjs): its commits, and its text at one of them.
  _filesHandle('files:history', (_owner, where) => _files().history(where));
  _filesHandle('files:history-at', (_owner, where, id) => _files().historyAt(where, id));
  _filesHandle('files:write-text', (_owner, where, text, options) => {
    const seen = options?.seen;
    return _files().writeText(where, text, {
      seen: seen && Number.isFinite(seen.size) && Number.isFinite(seen.mtime) ? { size: seen.size, mtime: seen.mtime } : null,
      bom: options?.bom === true,
      force: options?.force === true,
    });
  });
  // The viewer: a token for an image or a video, kept alive while it shows, all let go when it closes.
  _filesHandle('files:media', (owner, where) => _files().media(owner, where));
  _filesHandle('files:media-keep', (owner, tokens) => _files().mediaKeep(owner, tokens));
  _filesHandle('files:media-release', (owner, except) => { _files().mediaRelease(owner, except); return true; });
  // The viewer fills the screen while it's open: its own window only (Hyprland's fullscreen in the session).
  _filesHandle('files:fullscreen', (owner, on) => _filesFullscreen(owner, on === true));
  // Thumbnails for what a tab shows (made in the sandbox: files-sandbox.cjs), said as each is done; let go as the tab leaves.
  _filesHandle('files:thumbs', (owner, tab, where, names) => {
    const id = _filesTab(tab);
    if (!id) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
    return _files().thumbs(owner, id, where, names, (name, url, program) => owner.send('files:thumb', id, where, name, url, program));
  });
  _filesHandle('files:thumbs-release', (owner, tab) => { const id = _filesTab(tab); if (id) _files().releaseThumbs(owner, id); return true; });
  // Space: a folder's size (walked, capped), a song's tags (ffprobe in the sandbox).
  _filesHandle('files:folder-info', (_owner, where) => _files().folderInfo(where));
  // Search by name under a folder (files-search.cjs): its results said in batches, then its end; cancelled by the window, a new search in the tab, or the window going.
  _filesHandle('files:search-start', (owner, tab, ask) => {
    const id = _filesTab(tab);
    if (!id) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
    return _files().searchStart(owner, id, ask,
      (search, items, progress) => owner.send('files:search-batch', id, search, items, progress),
      (search, summary) => owner.send('files:search-done', id, search, summary));
  });
  _filesHandle('files:search-cancel', (owner, search) => _files().searchCancel(owner, String(search)));
  _filesHandle('files:audio-info', (_owner, where) => _files().audioInfo(where));
  _filesHandle('files:audio-cover', (owner, where) => _files().audioCover(owner, where));
  _filesHandle('files:audio-shape', (owner, where) => _files().audioShape(owner, where));
  _filesHandle('files:apps-for', (_owner, where) => _files().appsFor(where));
  // Files' Applications place: every installed app (the command bar's list, desktop-entries.cjs), and one started.
  _filesHandle('files:apps', () => appCatalog().list().map(({ id, name, generic, icon }) => ({ id, name, generic, icon })));
  _filesHandle('files:launch-app', (_owner, id) => launchApp(String(id)));
  // An installed app's details, for its menu in Files (18 Dec).
  _filesHandle('files:app-info', (_owner, id) => {
    const found = typeof id === 'string' ? appCatalog().list().find(item => item.id === id) : null;
    if (!found) throw Object.assign(new Error('not an app'), { code: 'ENOENT' });
    return {
      id: found.id, name: found.name, generic: found.generic || null,
      file: appCatalog().entryFor(found.id)?.file || null, exec: appCatalog().execFor(found.id), steam: found.steamApp || null,
    };
  });
  // Set as Wallpaper: checked as Files reads it, then the wallpaper's own (main.js _wallpaperFromFile).
  _filesHandle('files:wallpaper', (_owner, where) => setWallpaper(where));
  _filesHandle('files:open-with', (_owner, where, id) => _files().openWith(where, typeof id === 'string' ? id : null));
  _filesHandle('files:mkdir', (owner, parent, name) => _files().mkdir(owner, parent, name));
  _filesHandle('files:mkfile', (owner, parent, name) => _files().mkfile(owner, parent, name));
  _filesHandle('files:rename', (owner, where, name) => _files().rename(owner, where, name));
  _filesHandle('files:trash', (owner, paths) => _files().trash(owner, paths));
  _filesHandle('files:trash-list', () => _files().trashList());
  _filesHandle('files:restore', (owner, items) => _files().restore(owner, items));
  // Deleted for good: only what's in the Trash, and only after the window asked (Delete permanently, Empty Trash).
  _filesHandle('files:erase', (owner, items) => _files().erase(owner, items));
  _filesHandle('files:empty-trash', owner => _files().emptyTrash(owner));
  // A drive's clean-up (files-clean.cjs): what could go, and one of them cleared. Old packages are root's: cleared
  // by the package's own script in a new Terminal tab, your password typed there (as Settings → Updates).
  _filesHandle('files:clean-look', (_owner, where) => _files().cleanLook(where, real => (_filesPrefs().get().index.on ? _indexAsk('folder-totals', { path: real }) : [])));
  _filesHandle('files:clean', async (owner, where, id) => {
    if (id !== 'packages') return _files().clean(owner, where, id);
    if (where !== '/' || !panelWindows()) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
    if (!runInTerminal(`sudo ${CLEAN_PACKAGES}`)) throw Object.assign(new Error('no Terminal'), { code: 'EFAIL' });
    return { terminal: true };
  });
  _filesHandle('files:plan', (owner, sources, destination, mode) => _files().plan(owner, sources, destination, mode));
  // Drag and drop (files-drop.cjs): what was dropped checked here first (Files' own items by device and
  // inode; another app's by file:// URI only), then acted on by its id, through the same plan, paste and Trash.
  _filesHandle('files:drop-sources', (owner, what, destination) => _files().dropSources(owner, what && typeof what === 'object' ? what : {}, destination ?? null));
  // A drag out of Files as the system's own file drag (a browser's upload, another file manager), not a page's link:
  // the window's dragstart stops its own drag and asks for this, its items checked (files-drop.cjs outgoing), then
  // the system drag started from its window. Answers when the drag ends (Chromium holds it in a nested loop).
  let _filesDragIcon = null;
  const _filesDragFallback = () => (_filesDragIcon ??= nativeImage.createFromPath(path.join(__dirname, '..', '..', '..', 'assets', 'atmos-mark.png')).resize({ width: 32, height: 32 }));
  _filesHandle('files:drag-out', async (owner, what) => {
    const files = await _files().dragOut(what && typeof what === 'object' ? what : {});
    const contents = webContents.fromId(owner.key);
    if (!contents || contents.isDestroyed()) throw Object.assign(new Error('gone'), { code: 'EINVAL' });
    // The first file's own icon (the icon theme's), else Atmos's mark; never waited on long, the button's held down.
    const themed = await Promise.race([app.getFileIcon(files[0], { size: 'normal' }).catch(() => null), new Promise(resolve => setTimeout(resolve, 150, null))]);
    const icon = themed && !themed.isEmpty() ? themed : _filesDragFallback();
    contents.startDrag({ file: files[0], files, icon });
    return true;
  });
  // Copy, Cut and Paste on the system's clipboard (files-clip.cjs), so files go between Files and other apps.
  let _filesClipboard = null;
  const _filesClip = () => (_filesClipboard ??= require('./files-clip.cjs').createFilesClip({ clipboard, ClipboardItem }));
  _filesHandle('files:clip-out', async (_owner, items, mode) => {
    const out = await _files().clipOut(items).catch(() => ({ files: [], picture: null }));
    await _filesClip().write({ ...out, mode });
    return out.files.length > 0;
  });
  _filesHandle('files:clip-in', () => _filesClip().read());
  _filesHandle('files:clip-done', () => _filesClip().done().then(() => true));
  _filesHandle('files:drop-plan', (owner, id, mode) => _files().dropPlan(owner, String(id), mode === 'move' ? 'move' : 'copy'));
  _filesHandle('files:drop-trash', (owner, id) => _files().dropTrash(owner, String(id)));
  _filesHandle('files:device', (_owner, where) => _files().deviceOf(where));
  _filesHandle('files:paste', (owner, plan, answers) => _files().paste(owner, String(plan), answers && typeof answers === 'object' ? answers : {}, progress => owner.send('files:progress', String(plan), progress)));
  _filesHandle('files:cancel', owner => { _files().cancel(owner); return true; });
  // The tools (files-tools.cjs): one at a time per window, its progress as 'files:tool-progress'.
  const _toolProgress = owner => progress => owner.send('files:tool-progress', progress && typeof progress === 'object' ? progress : {});
  _filesHandle('files:convert', (owner, values, id) => _files().convert(owner, values, String(id), _toolProgress(owner)));
  _filesHandle('files:compress', (owner, values) => _files().compress(owner, values, _toolProgress(owner)));
  _filesHandle('files:extract', (owner, where) => _files().extract(owner, where, _toolProgress(owner)));
  _filesHandle('files:tool-cancel', owner => _files().cancelTool(owner));
  // A Windows program with Wine: offered only when it's installed, run only from its dialog's button.
  _filesHandle('files:wine', () => _files().wine());
  _filesHandle('files:run-wine', (_owner, where) => _files().runWithWine(where));
  // Move to… / Copy to…: Files' own picker asked for a folder by Files' window (never by the picker itself);
  // the folder chosen, checked as any pick is (files-host.cjs pickChosen), or null when it's closed.
  _filesHandle('files:choose-folder', async (owner, ask) => {
    if (_isPickWindow(owner)) throw Object.assign(new Error('Not from the picker'), { code: 'EACCES' });
    const { cleanRequest } = require('./files-pick.cjs');
    const request = cleanRequest({ kind: 'open', directory: true, app: 'Atmos Files', title: ask?.title, acceptLabel: ask?.acceptLabel, currentFolder: typeof ask?.from === 'string' ? ask.from : null });
    const answer = await _askPicker(request, new AbortController().signal, require('crypto').randomBytes(16).toString('hex'));
    const chosen = answer?.paths?.[0];
    return chosen ? require('./files-paths.cjs').toIpc(chosen) : null;
  });
  _filesHandle('files:undo', owner => _files().undo(owner));
  _filesHandle('files:watch', (owner, tab, where) => {
    const id = _filesTab(tab);
    if (!id) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
    return _files().watch(owner, id, where, change => owner.send('files:changed', id, change)).then(() => true);
  });
  _filesHandle('files:unwatch', (owner, tab) => { const id = _filesTab(tab); if (id) _files().unwatch(owner, id); return true; });
  _filesHandle('files:bookmark', (_owner, where, label) => _files().bookmark(where, typeof label === 'string' ? label : ''));
  _filesHandle('files:unbookmark', (_owner, where) => _files().unbookmark(where));
  _filesHandle('files:rename-bookmark', (_owner, where, label) => _files().renameBookmark(where, typeof label === 'string' ? label : ''));
  _filesHandle('files:move-bookmark', (_owner, where, step) => _files().moveBookmark(where, step === -1 ? -1 : 1));
  _filesHandle('files:prefs', () => _filesPrefs().get());
  // The window's own choices (hidden files, sort, a folder's view); never the switch, which is Settings'.
  _filesHandle('files:set-prefs', (_owner, change) => _filesPrefs().set({ hidden: change?.hidden, sort: change?.sort, last: change?.last, preview: change?.preview, list: change?.list }));
  _filesHandle('files:copy-text', (_owner, text) => {
    if (typeof text !== 'string' || text.length > 1024 * 1024) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
    clipboard.writeText(text);
    return true;
  });
  // Folders asked for before (or while) the window was there: its to take, once.
  _filesHandle('files:take-pending', () => _filesPending.splice(0));
  // Settings' switch (the desktop page's Settings): Files offered or not. Off: its window closes.
  _page.handle('files:enabled', [ROLE.desktop], () => _filesPrefs().enabled());
  _page.handle('files:set-enabled', [ROLE.desktop], async (_event, on) => {
    _filesPrefs().set({ enabled: on === true });
    if (on !== true) {
      panelWindows()?.quit('files');
      await _stopPicker();
      // No Files, no folders handed to it: the folder handler goes too (the default before given back).
      if (_filesPrefs().get().handler.on) await _setFolderHandler(false).catch(() => {});
      // …and the file chooser: GTK's dialog again.
      if ((await _fileChooser().state().catch(() => ({}))).on) await _fileChooser().set(false).catch(() => {});
      // The index stops (kept: its own switch deletes it).
      await _fileIndexMade?.stop();
    } else {
      void _bootFileIndex();
      void _startPicker();
    }
    // Drives and mounts watched while Files can be opened (it's off: nothing to tell).
    if (_filesPrefs().enabled()) _removable().start(); else _removableMade?.stop();
    return _filesPrefs().enabled();
  });

  // ── Atmos Files' index (files-index.cjs; docs/ATMOS_FILES.md) ──
  // Atmos Files → ⋯ menu → "Index my files" (Settings' until 10 Dec 2026), off by default: the
  // names, sizes and dates of the files in your home (never what's in them)
  // in $XDG_DATA_HOME/atmos/files-index (0700; its files 0600), kept by a
  // utility process of its own at the lowest priority. Off: stopped, and the
  // index deleted. What it holds is never a grant: anything Files does with a
  // path the index gave it is checked here as a path typed by hand.
  let _fileIndexMade = null;
  let _fileIndexMaking = null;
  const _FILE_INDEX_DELAY_MS = (() => { const ms = Number(process.env.ATMOS_FILE_INDEX_DELAY_MS); return Number.isFinite(ms) && ms >= 0 && ms <= 60_000 ? ms : 15_000; })();
  function _fileIndex() {
    _fileIndexMaking ??= (async () => {
      const latin1 = text => Buffer.from(text, 'utf8').toString('latin1');
      const guarded = await _files().guarded().catch(() => []);
      const root = latin1(fs.realpathSync(app.getPath('home')));
      // Never walked either: caches, and the Trash (what's thrown away isn't found again), when hidden folders are indexed.
      const realOrNull = where => { try { return latin1(fs.realpathSync(where)); } catch { return null; } };
      const unwalked = [_xdgDir('XDG_CACHE_HOME', '.cache'), path.join(_xdgDir('XDG_DATA_HOME', '.local', 'share'), 'Trash')]
        .map(realOrNull).filter(real => real && real !== root && real.startsWith(`${root}/`));
      _fileIndexMade = createFileIndex({
        fs,
        dir: path.join(_xdgDir('XDG_DATA_HOME', '.local', 'share'), 'atmos', 'files-index'),
        root,
        exclude: () => [...guarded, ...unwalked],
        prefs: { get: () => _filesPrefs().get().index, set: change => _filesPrefs().set(change) },
        // Its own process: never the window, never this thread; PATH alone in its environment.
        fork: () => {
          const child = utilityProcess.fork(path.join(__dirname, 'files-index-worker.cjs'), [], { serviceName: 'Atmos Files index', stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } });
          // Its disk reads at the idle class (it sets nice 19 itself); best effort.
          child.once('spawn', () => { if (child.pid) require('child_process').execFile('/usr/bin/ionice', ['-c', '3', '-p', String(child.pid)], () => {}); });
          return {
            get pid() { return child.pid ?? null; },
            post: message => child.postMessage(message),
            onMessage: fn => child.on('message', fn),
            onExit: fn => child.once('exit', fn),
            kill: () => child.kill(),
          };
        },
        onStatus: status => { for (const owner of _filesOwners.values()) owner.send('files:index-progress', status); },
      });
      return _fileIndexMade;
    })();
    return _fileIndexMaking;
  }
  /** As Atmos starts (a little after), or Files switched on: the index running if it's on; leftovers of one deleted if it's off. */
  async function _bootFileIndex() {
    if (!_filesPrefs().enabled()) return;
    try { (await _fileIndex())?.boot(); } catch (error) { console.warn(`[files] index: ${error.code || 'EFAIL'}`); }
  }
  _filesHandle('files:index-status', async () => (await _fileIndex())?.status() ?? null);
  // The index's questions (asked in its own process), Files' window alone. "Count files
  // in code projects" is Settings' (one switch for every answer), never the window's to choose. What comes
  // back is checked here: every file by its path,
  // exactly as a typed path is, and more (files-host.cjs indexRows) before the window sees it.
  const _indexFail = code => Object.assign(new Error('index'), { code: typeof code === 'string' && _FILES_CODE.test(code) ? code : 'EFAIL' });
  // How the index's rows are checked: hidden names on their way only while Settings indexes them.
  const _indexChecks = () => ({ hidden: _filesPrefs().get().index.hidden === true });
  async function _indexAsk(op, args) {
    const index = await _fileIndex();
    if (!index || !_filesPrefs().get().index.on) throw _indexFail('ENOINDEX');
    const reply = await index.request(op, { ...args, includeRepos: _filesPrefs().get().index.includeRepos === true });
    if (!reply?.ok) throw _indexFail(reply?.code);
    return reply.value;
  }
  // Open by the index's entry id: its path checked as above, then opened as any path Files opens (files:open);
  // or ({ show: true }, rev/find's Shift+Enter) its folder in Files with it chosen, as "Show in folder".
  _filesHandle('files:index-open', async (_owner, id, how) => {
    if (!Number.isSafeInteger(id) || id < 1) throw _indexFail('EINVAL');
    const row = await _indexAsk('resolve', { id });
    if (!row) throw _indexFail('ENOENT');
    if (how?.show === true) { _pendShow(await _files().showIndexed(row, _indexChecks())); return { shown: true }; }
    return _files().openIndexed(row, _indexChecks());
  }, { desktop: true });
  // Fast search (files-search-query.cjs over the index's names list), from Files' window and Atmos's command
  // bar alike: the query checked here, asked in the index's process, each result's path checked as a typed
  // path is (indexRows) before anyone sees it. One question at a time a window: typed again while one is
  // asked, the newest waits and any older one waiting is answered { stale } (never asked).
  const _searchQueues = new Map(); // owner key -> { busy, waiting: { ask, settle } }
  function _indexSearch(owner, ask) {
    let queue = _searchQueues.get(owner.key);
    if (!queue) { queue = { busy: false, waiting: null }; _searchQueues.set(owner.key, queue); }
    return new Promise(settle => {
      queue.waiting?.settle({ stale: true });
      queue.waiting = { ask, settle };
      void _pumpSearch(queue);
    });
  }
  async function _pumpSearch(queue) {
    if (queue.busy || !queue.waiting) return;
    const { ask, settle } = queue.waiting;
    queue.waiting = null;
    queue.busy = true;
    try {
      const answer = await _indexAsk('search', ask);
      const rows = Array.isArray(answer?.items) ? answer.items.slice(0, ask.limit) : [];
      const { items, dropped } = await _files().indexRows(rows, _indexChecks());
      // Where the words are, for the window to mark: checked as numbers within each name.
      const byEntry = new Map(rows.map(row => [row.id, row.ranges]));
      for (const item of items) {
        const length = (typeof item.name === 'string' ? item.name : item.name.text).length;
        const ranges = byEntry.get(item.entry);
        item.ranges = Array.isArray(ranges) ? ranges.slice(0, 16).filter(range => Array.isArray(range) && Number.isSafeInteger(range[0]) && Number.isSafeInteger(range[1]) && range[0] >= 0 && range[0] < range[1] && range[1] <= length).map(range => [range[0], range[1]]) : [];
      }
      settle({ items, dropped, hidden: _indexChecks().hidden, matched: Number.isSafeInteger(answer?.matched) ? answer.matched : items.length, capped: answer?.capped === true, problems: Array.isArray(answer?.problems) ? answer.problems.filter(text => typeof text === 'string').slice(0, 8).map(text => text.slice(0, 80)) : [], ms: Number.isFinite(answer?.ms) ? Math.round(answer.ms * 10) / 10 : null });
    } catch (error) {
      settle({ error: typeof error?.code === 'string' && _FILES_CODE.test(error.code) ? error.code : 'EFAIL' });
    } finally {
      queue.busy = false;
      void _pumpSearch(queue);
    }
  }
  _filesHandle('files:index-search', async (owner, query, options) => {
    if (typeof query !== 'string') throw _indexFail('EINVAL');
    const spec = parseQuery(query); // throws EINVAL for what isn't a search (too long, control characters, too many words)
    // type:audio alone: every song, up to 5,000; 200 otherwise.
    const most = /^\s*type:audio\s*$/.test(query) ? 5000 : 200;
    const limit = Number.isSafeInteger(options?.limit) && options.limit > 0 && options.limit <= most ? options.limit : most;
    // Sorted by the index over every match (Size, Modified, Name), not the best names re-sorted after.
    const order = ['size', 'modified', 'name'].includes(options?.order?.key) ? { key: options.order.key, descending: options.order.descending === true } : null;
    const answer = await _indexSearch(owner, order ? { query, limit, order } : { query, limit });
    if (answer.error) throw _indexFail(answer.error);
    return answer;
  }, { desktop: true });
  // Folder sizes from the index: the folders directly in `where` (a folder Files may read), each with the bytes
  // of everything indexed under it: [{ name, total }] (names as files-paths.cjs toIpc gives them), or [] when
  // the index is off or doesn't hold that folder. Numbers only; nothing is opened.
  _filesHandle('files:index-folder-totals', async (_owner, where) => {
    if (!_filesPrefs().get().index.on) return [];
    return _files().folderTotals(where, real => _indexAsk('folder-totals', { path: real }));
  });
  // The switch and its options: Files' own (its ⋯ menu; 10 Dec 2026, out of Settings), checked as Files' other channels.
  _filesHandle('files:set-index', async (_owner, change) => {
    if (!change || typeof change !== 'object') return null;
    const index = await _fileIndex();
    try {
      if (typeof change.on === 'boolean') {
        if (change.on && !_filesPrefs().enabled()) throw Object.assign(new Error('Atmos Files is switched off'), { code: 'EINVAL' });
        await index.setOn(change.on);
      }
      if (typeof change.includeRepos === 'boolean' || typeof change.fts === 'boolean' || typeof change.hidden === 'boolean') index.setOptions({ includeRepos: change.includeRepos, fts: change.fts, hidden: change.hidden });
      return index.status();
    } catch (error) {
      return { ...index.status(), error: typeof error.code === 'string' ? error.code : 'EFAIL' };
    }
  });

  // ── Atmos Files as the folder handler (files-handler.cjs) ──
  // Settings → Panels → Atmos Files → "Open folders from other apps", off by
  // default: $XDG_DATA_HOME/applications/atmos-files.desktop and xdg-mime's
  // default for inode/directory; off, the default before is given back and
  // that one file removed. A folder opened from another app comes through the
  // control channel (atmos-control open-folder), checked here before Files
  // goes there (_openFolderFromApp).
  let _folderHandlerMade = null;
  /** atmos-control's absolute path (the atmos-desktop package puts it in /usr/bin), from the system's folders, never PATH; or null. */
  function _atmosControlPath() {
    return findSystemBin('atmos-control', { own: true });
  }
  function _folderHandler() {
    if (!_folderHandlerMade) {
      // xdg-mime sees your home and XDG folders, and nothing else of Atmos's environment.
      const env = { PATH: '/usr/bin:/bin' };
      for (const name of ['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CONFIG_DIRS', 'XDG_DATA_DIRS', 'XDG_CURRENT_DESKTOP']) if (typeof process.env[name] === 'string') env[name] = process.env[name];
      _folderHandlerMade = createFolderHandler({ fs, execFile: require('child_process').execFile, dataHome: _xdgDir('XDG_DATA_HOME', '.local', 'share'), env, control: _atmosControlPath() });
    }
    return _folderHandlerMade;
  }
  async function _folderHandlerState() {
    const handler = _folderHandler();
    const saved = _filesPrefs().get().handler;
    const state = await handler.state();
    return { on: saved.on && state.installed, available: !!_atmosControlPath(), file: handler.file, isDefault: state.isDefault, previous: saved.previous };
  }
  async function _setFolderHandler(on) {
    const handler = _folderHandler();
    if (on) {
      if (!_filesPrefs().enabled()) throw Object.assign(new Error('Atmos Files is switched off'), { code: 'EINVAL' });
      const { previous } = await handler.install();
      const kept = _filesPrefs().get().handler;
      // Switched on again while on: the default noted the first time stays the one to give back.
      _filesPrefs().set({ handler: { on: true, previous: kept.on && kept.previous ? kept.previous : previous } });
    } else {
      await handler.uninstall(_filesPrefs().get().handler.previous);
      _filesPrefs().set({ handler: { on: false, previous: null } });
    }
    return _folderHandlerState();
  }
  _page.handle('files:handler', [ROLE.desktop], () => _folderHandlerState());
  _page.handle('files:set-handler', [ROLE.desktop], async (_event, on) => {
    try { return await _setFolderHandler(on === true); }
    catch (error) { return { ...(await _folderHandlerState().catch(() => ({}))), error: typeof error.code === 'string' ? error.code : 'EFAIL', message: String(error.message).slice(0, 200) }; }
  });
  // Atmos Files as the desktop's file chooser (files-chooser.cjs: your portals.conf naming linux/portal/atmos-portal).
  let _fileChooserMade = null;
  const _fileChooser = () => (_fileChooserMade ??= createFileChooser({ fs, execFile: require('child_process').execFile, configHome: _xdgDir('XDG_CONFIG_HOME', '.config'), env: { ...process.env } }));
  _page.handle('files:chooser', [ROLE.desktop], () => _fileChooser().state());
  _page.handle('files:set-chooser', [ROLE.desktop], async (_event, on) => {
    try {
      if (on === true && !_filesPrefs().enabled()) throw Object.assign(new Error('Atmos Files is switched off'), { code: 'EINVAL' });
      return await _fileChooser().set(on === true);
    } catch (error) {
      return { ...(await _fileChooser().state().catch(() => ({}))), error: typeof error.code === 'string' ? error.code : 'EFAIL', message: String(error.message).slice(0, 200) };
    }
  });

  /** What another app opened with Atmos Files (`where`: a file:// URI or an absolute path), checked: a tab there; a file's
   *  folder with it chosen, a picture or a video in the viewer. */
  async function _openFolderFromApp(where) {
    if (!_filesPrefs().enabled()) return;
    const bytes = where.startsWith('file://') ? pathOfUri(where) : Buffer.from(where, 'utf8').toString('latin1');
    if (!bytes) return;
    let folder;
    try { folder = await _files().folderToOpen(bytes); } catch (error) { console.warn(`[files] a folder from another app wasn't opened (${error.code || 'EFAIL'})`); return; }
    _filesPending.push(typeof folder === 'string' ? folder : { path: folder.folder, select: folder.select, view: true });
    if (_filesPending.length > 8) _filesPending.shift();
    if (panelWindows()) panelWindows().open('files');
    for (const owner of _filesOwners.values()) owner.send('files:pending');
  }

  /** Files' own window full screen (its viewer open) or not: through Hyprland, or Electron's without the shell's windows. */
  async function _filesFullscreen(owner, on) {
    const contents = webContents.fromId(owner.key);
    const win = contents && BrowserWindow.fromWebContents(contents);
    if (!win) return false;
    if (panelWindows()) return panelWindows().fullscreen(contents, on);
    win.setFullScreen(on);
    return on;
  }

  // "Show in folder" from anywhere in Atmos (Atmos Browser's downloads; an
  // extension's main.cjs is given this same shell): Atmos Files at
  // that folder, the item chosen there, while Files is on; else, or if Files
  // can't show it, the system's file manager as before.
  const _systemShowItemInFolder = shell.showItemInFolder.bind(shell);
  shell.showItemInFolder = full => {
    void _showInFiles(full).then(shown => { if (!shown) _systemShowItemInFolder(full); }, () => _systemShowItemInFolder(full));
  };
  async function _showInFiles(full) {
    if (!_filesPrefs().enabled() || typeof full !== 'string' || !full.startsWith('/')) return false;
    let shown;
    try { shown = await _files().itemToShow(Buffer.from(full, 'utf8').toString('latin1')); } catch { return false; }
    _pendShow(shown);
    return true;
  }
  /** Files' window at a folder with an item in it chosen (itemToShow's answer, checked). */
  function _pendShow(shown) {
    _filesPending.push({ path: shown.folder, select: shown.select });
    if (_filesPending.length > 8) _filesPending.shift();
    if (panelWindows()) panelWindows().open('files');
    for (const owner of _filesOwners.values()) owner.send('files:pending');
  }

  // ── Atmos Files as the file chooser (docs/ATMOS_FILES.md) ──
  // Any app that asks the desktop to pick or save files (the portal helper,
  // linux/portal/atmos-portal, asks Atmos on its picker socket: files-picker.cjs)
  // gets Files' picker: a window of its own, one at a time. What's chosen is
  // checked as anything Files opens or makes (files-host.cjs pickChosen),
  // then handed back as file URIs. Only in the session, with the shell's
  // windows and Files on; otherwise the socket isn't there and the helper
  // gives the request to GTK's dialog.
  const _PICK_WINDOW = 'files-pick';
  let _pick = null;          // the request shown now: { request, nonce, settle, contents }
  let _pickerServer = null;
  let _globs2 = null;        // shared-mime-info's globs2, read once: mime filters as globs
  const _mimeGlobs2 = () => { if (_globs2 === null) { try { _globs2 = fs.readFileSync('/usr/share/mime/globs2', 'utf8'); } catch { _globs2 = ''; } } return _globs2; };
  /** The picker's window while it has one (hidden too, when it keeps running), else null. */
  const _pickWindow = () => { const page = panelWindows()?.pageOf(_PICK_WINDOW); return page ? BrowserWindow.fromWebContents(page.contents) : null; };
  async function _askPicker(request, signal, nonce) {
    if (!panelWindows() || !_filesPrefs().enabled() || typeof nonce !== 'string' || !nonce) return null;
    // The last picker's window gone first (it closes as it answers), or hidden (kept running, as you chose).
    for (let tries = 0; tries < 40 && panelWindows().isOpen(_PICK_WINDOW) && _pickWindow()?.isVisible() !== false; tries++) await new Promise(resolve => setTimeout(resolve, 50));
    if (signal.aborted) return null;
    return new Promise(resolve => {
      let done = false;
      let forget = () => {};
      const settle = result => {
        if (done) return;
        done = true;
        forget();
        if (_pick?.settle === settle) _pick = null;
        resolve(result);
        panelWindows()?.close(_PICK_WINDOW);
      };
      _pick = { request, nonce, settle, contents: null };
      signal.addEventListener('abort', () => settle(null), { once: true });
      // A window kept running still shows the last request's page: loaded again, it starts this one afresh.
      _pickWindow()?.webContents.reload();
      if (!panelWindows().open(_PICK_WINDOW)) { settle(null); return; }
      // Closing it cancels this request, whether that quits the window or hides it. A hide said
      // late, once the window is shown again for the next request, isn't this one's.
      const win = _pickWindow();
      if (!win) return;
      const hidden = () => { if (!win.isDestroyed() && !win.isVisible()) settle(null); };
      const closed = () => settle(null);
      win.on('hide', hidden);
      win.once('closed', closed);
      forget = () => { if (!win.isDestroyed()) { win.off('hide', hidden); win.off('closed', closed); } };
    });
  }
  async function _startPicker() {
    if (_pickerServer || !panelWindows() || !_filesPrefs().enabled()) return;
    const control = controlPath();
    if (!control) return;
    const server = createPickerServer({ net: require('net'), fs, socketPath: path.join(path.dirname(control), 'picker.sock'), ask: _askPicker, globs2: _mimeGlobs2, log: line => console.log(line) });
    try { await server.start(); _pickerServer = server; }
    catch (error) { console.warn(`[files] the picker socket isn't there (${error.code || error.message})`); }
  }
  async function _stopPicker() {
    const server = _pickerServer;
    _pickerServer = null;
    _pick?.settle(null);
    await server?.stop();
  }
  // The picker's window: what it's asked (only that window, while it's asked), and what was chosen in it.
  const _isPickWindow = owner => !!_pick && panelWindows()?.pageOf(_PICK_WINDOW)?.contents.id === owner.key;
  _filesHandle('files:pick-request', owner => {
    if (!_isPickWindow(owner)) return null;
    _pick.contents = owner.key;
    const { request, nonce } = _pick;
    return { ...request, filters: request.filters.map(filter => ({ name: filter.name, globs: [...filter.globs] })), files: [...request.files], nonce };
  });
  // An answer names the request it's for (its nonce): what a page still showing another request chose isn't this one's.
  _filesHandle('files:pick-answer', async (owner, nonce, chosen) => {
    if (!_isPickWindow(owner) || typeof nonce !== 'string' || nonce !== _pick.nonce) throw Object.assign(new Error('Not asked'), { code: 'EACCES' });
    const pick = _pick;
    if (chosen === null) { pick.settle(null); return true; }
    const paths = await _files().pickChosen(pick.request, chosen);
    pick.settle({ paths, filter: Number.isInteger(chosen?.filter) && chosen.filter >= 0 && chosen.filter < pick.request.filters.length ? chosen.filter : null });
    return true;
  });

  /** Files' window opened or brought forward, at `where` if given (a new tab there): rev/files [path]. */
  function _openFiles(where) {
    if (!_filesPrefs().enabled()) return false;
    if (typeof where === 'string' && where.length <= 4096 && !where.includes('\0')) {
      const expanded = where === '~' || where.startsWith('~/') ? path.join(app.getPath('home'), where.slice(1)) : where;
      if (expanded.startsWith('/')) {
        _filesPending.push(expanded);
        if (_filesPending.length > 8) _filesPending.shift();
      }
    }
    const opened = panelWindows() ? panelWindows().open('files') : false;
    for (const owner of _filesOwners.values()) owner.send('files:pending');
    return opened;
  }

  // Atmos Files' viewer (files-media.cjs): what a token made for Files' window shows.
  function _registerProtocol() {
    protocol.handle('atmos-files', async request => {
      try {
        const answer = await _files().serve(request);
        if (!answer.stream) return new Response(null, { status: answer.status, headers: answer.headers });
        return new Response(Readable.toWeb(answer.stream), { status: answer.status, headers: answer.headers });
      } catch (error) {
        console.warn(`[files] media: ${typeof error?.code === 'string' && _FILES_CODE.test(error.code) ? error.code : 'EFAIL'}`);
        return new Response(null, { status: 404 });
      }
    });
  }

  /** As Atmos starts: the index a little after (nothing at boot competes with it), drives watched while Files is on. */
  function start() {
    setTimeout(() => void _bootFileIndex(), _FILE_INDEX_DELAY_MS);
    if (_filesPrefs().enabled()) _removable().start();
  }

  return {
    start, startDelayMs: _FILE_INDEX_DELAY_MS, registerProtocol: _registerProtocol,
    files: _files, prefs: _filesPrefs,
    open: _openFiles, openFromApp: _openFolderFromApp,
    // The file chooser's window, and its socket (once there are windows).
    PICK_WINDOW: _PICK_WINDOW, startPicker: _startPicker, stopPicker: _stopPicker,
    /** The picker's window closed by its own button: cancelled. */
    pickClosed: contentsId => { if (_pick?.contents === contentsId) _pick.settle(null); },
  };
}

module.exports = { createFilesMain };
