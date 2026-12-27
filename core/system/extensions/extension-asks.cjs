'use strict';
/**
 * What a framed extension asks Atmos to do for it, since its frame can't
 * (moved out of main.js 25 Dec 2026, as it was): save a file you name, open
 * one you pick, reach the folders you chose for it, open a link, show a
 * notification, fetch from the hosts it declares. Each channel checks who
 * asks, that it runs, what it declares and, where it opens a dialog, that you
 * just used that very frame (input-clocks.cjs).
 *
 *   createExtensionAsks({ electron, page, roles, ROLE, mustActFor, isAppUrl, ... })
 *     trust(), web(), surfacePress()   main.js's own, as they are now
 *   → { folderGrants(), actedJustNow(contents) }
 */
const fs = require('fs');
const path = require('path');
const frames = require('../../js/core/extension-frames.cjs');
const links = require('../../js/core/extension-links.cjs');
const { refOf } = require('../../js/core/extension-dependencies.cjs');
const { normalizePermissions } = require('../../js/core/extension-permissions.cjs');
const { createExtensionFetch } = require('../../js/core/extension-fetch.cjs');
const { createExtensionNotifications, createClickListenerCounts } = require('../../js/core/notifications.cjs');

function createExtensionAsks({
  electron, page: _page, roles: _roles, ROLE, mustActFor: _mustActFor, isAppUrl: _isAppUrl,
  catalog: _catalog, trust: _trust, isActive: _isActive, entryOf: _entryOf, web: _web, openExternally: _openExternally,
  desktopWindow: _desktopWindow, surfaceWindows: _surfaceWindows, surfacePress: _surfacePress,
  dialogOwner: _dialogOwner, showOpen: _showOpen, askingExtension: _askingExtension, shownName: _shownName,
  presentNotification: _presentNotification, dismissNotification: _dismissNotification, notificationsBusy: _notificationsBusy, appNotifications: _appNotifications, extensionPreferences: _extensionPreferences,
}) {
  const { app, BrowserWindow, dialog, shell } = electron;

  // ── Extensions' notifications and links ──────────────────────────────────────
  // System notifications for framed extensions, which can't use the
  // Notification API themselves. The bridge in the page has checked the
  // extension declares "notifications"; this checks again against its trust
  // record. A click brings Atmos forward and tells the extension's frames,
  // or shows its panel when no frame of it listens for the click.
  // A link an extension's frame asks Atmos to open (atmos-sdk.js routes link
  // clicks and window.open here; community frames can't open windows
  // themselves). Official ones open; a sandboxed one opens after a click in
  // its own frame, and otherwise asks (extension-links.cjs, the A5 fix).
  const _linkQuestions = new Set();  // "kind:id" with a question up
  const _linksBlocked = new Set();   // "kind:id" blocked until Atmos restarts
  // Where the Atmos window last had a mouse button pressed, and how long ago:
  // whether you just clicked in an extension (extension-frame-host.js
  // _clickedJustNow: Location's Detect). From Chromium's
  // own input, so no frame can make one up.
  _page.handle('atmos:last-click', [ROLE.desktop], () => {
    // Atmos's window's, or one of its page's own child windows', the later.
    const press = _web().atmosPointerDown();
    const latest = _surfacePress() && (!press || _surfacePress().at > press.at) ? _surfacePress() : press;
    return latest ? { x: latest.x, y: latest.y, ago: Date.now() - latest.at, surface: latest.kind || null } : null;
  });

  // ── Files an extension saves (atmos.files.save, SDK 1.10) ────────────────────
  // A file you name in Atmos's save dialog, for an extension that asks right
  // after a click or a key in its frame (that frame has the keyboard, and its
  // window had the click or key within links.CLICK_MS): never a dialog out of
  // nowhere, nor from a background frame. The extension hands over the bytes
  // and gets the file's name back, never where it went; what it may write is
  // that one file, once, within ten minutes of your choosing it (a song takes
  // a while to render), its size asked about before any bytes cross
  // (extension-saves.cjs).
  // Each window's own clock (input-clocks.cjs): also what lets a community
  // link open without asking, and a panel's window go full screen
  // (_panelWindows' actedJustNow).
  const { followInput, actedWithin, actedInFrame, askingWindow } = require('../../js/core/input-clocks.cjs');
  const _windowActedAt = new Map(); // webContents id -> when it last had a click, key or tap
  const _windowInputs = new Map();  // webContents id -> where the last click went down, which frame the last key went to
  app.on('browser-window-created', (_event, win) => followInput(win.webContents, _windowActedAt, undefined, _windowInputs));
  /** The window whose clicks and keys count for a frame asking: its own (the page says which of its child windows it's in). */
  const _askingWindow = (event, surface) => askingWindow(event.sender, { surface, desktop: _roles.of(event)?.role === ROLE.desktop, children: _surfaceWindows() });
  /**
   * Whether you just used the frame asking (entry's), not only its window: a
   * click inside its box (the page measures it) or a key Chromium gave a
   * frame of its origin, in the last links.CLICK_MS. Any frame can take the
   * keyboard (focus()) just after you click another, so its having the
   * keyboard isn't enough.
   */
  function _usedFrameJustNow(event, entry, info) {
    const contents = _askingWindow(event, info?.surface);
    if (!contents || info?.focused !== true) return false;
    let zoom = 1;
    try { zoom = contents.getZoomFactor(); } catch { zoom = 1; }
    return actedInFrame(_windowInputs, contents, { origin: frames.frameOrigin(entry), rect: info?.rect, zoom }, links.CLICK_MS);
  }
  const { createSaveTargets } = require('../../js/core/extension-saves.cjs');
  const _saveTargets = createSaveTargets(); // the files chosen, by token, and their writes
  const _saveAsking = new Set();  // refs with a save dialog open
  const _SAVE_EXTENSIONS = { 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/midi': 'mid', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'video/webm': 'webm', 'application/json': 'json', 'text/plain': 'txt', 'text/csv': 'csv', 'text/markdown': 'md', 'application/pdf': 'pdf', 'application/zip': 'zip' };

  /** A file name an extension suggests, made safe to offer: no folders or odd characters, its type's extension added. */
  function _saveName(name, type) {
    let base = String(name ?? '').replace(/[\u0000-\u001f\u007f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[.\s]+/, '').slice(0, 120).trim();
    if (!base) base = 'Untitled';
    const extension = _SAVE_EXTENSIONS[String(type || '').toLowerCase()];
    if (extension && !new RegExp(`\\.${extension}$`, 'i').test(base)) base += `.${extension}`;
    return base;
  }
  /** Where the save dialog opens: Music for audio, Pictures for images, Videos for video, else Downloads. */
  function _saveFolder(type) {
    const kind = String(type || '').split('/')[0];
    const name = kind === 'audio' ? 'music' : kind === 'image' ? 'pictures' : kind === 'video' ? 'videos' : 'downloads';
    for (const candidate of [name, 'downloads', 'home']) {
      try { const dir = app.getPath(candidate); if (dir && fs.existsSync(dir)) return dir; } catch { /* not on this system */ }
    }
    return app.getPath('home');
  }

  // Not the background window: its frames have no clicks of their own (a save from one would take a permission).
  _page.handle('extensions:save-file', [ROLE.desktop, ROLE.panel], async (event, kind, id, options, info) => {
    if (!_isAppUrl(event.senderFrame?.url) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
    _mustActFor(event, `${kind}:${id}`);
    const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
    if (!entry || !_isActive(entry)) return { refused: 'it isn\u2019t running' };
    const ref = refOf(entry);
    if (!_usedFrameJustNow(event, entry, info)) {
      return { refused: 'atmos.files.save() needs a click or a key in your frame just before' };
    }
    if (_saveAsking.has(ref)) return { refused: 'a save dialog of yours is open already' };
    const type = typeof options?.type === 'string' ? options.type.slice(0, 100) : '';
    const name = _saveName(options?.name, type);
    const extension = name.includes('.') ? name.split('.').pop() : '';
    const shown = String(entry.manifest?.displayName || entry.id).replace(/[\u0000-\u001f]/g, '').slice(0, 60);
    const win = BrowserWindow.fromWebContents(event.sender);
    const dialogOptions = {
      title: `Save a file from ${shown}`, buttonLabel: 'Save', defaultPath: path.join(_saveFolder(type), name),
      properties: ['createDirectory', 'showOverwriteConfirmation'],
      ...(extension ? { filters: [{ name: extension.toUpperCase(), extensions: [extension] }, { name: 'All files', extensions: ['*'] }] } : {}),
    };
    _saveAsking.add(ref);
    try {
      const { canceled, filePath } = win && !win.isDestroyed() ? await dialog.showSaveDialog(win, dialogOptions) : await dialog.showSaveDialog(dialogOptions);
      if (canceled || !filePath) return null;
      return { token: _saveTargets.add(ref, filePath), name: path.basename(filePath) };
    } finally {
      _saveAsking.delete(ref);
    }
  });
  _page.handle('extensions:write-file', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, token, data) => {
    if (!_isAppUrl(event.senderFrame?.url) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
    _mustActFor(event, `${kind}:${id}`);
    const ref = `${kind}:${id}`;
    // First its size (a number), before the page reads the frame's Blob: the
    // token must be this extension's and fresh, the size within the cap, and
    // the answer waits for its write in flight. Then the bytes, that many, once.
    if (typeof data === 'number') return _saveTargets.ready(ref, token, data);
    const target = _saveTargets.take(ref, token, data);
    if (target.refused) return target;
    // Whole or not at all: written beside it, then put in its place.
    const part = `${target.path}.${require('crypto').randomBytes(4).toString('hex')}.part`;
    try {
      await fs.promises.writeFile(part, data);
      await fs.promises.rename(part, target.path);
    } catch (error) {
      await fs.promises.rm(part, { force: true }).catch(() => {});
      return { refused: `it couldn\u2019t be written (${error.code || error.message})` };
    } finally {
      target.release();
    }
    console.log(`[extensions] ${ref} saved ${path.basename(target.path)} (${data.byteLength} bytes)`);
    return { name: path.basename(target.path) };
  });

  // ── Files you open and folders you choose (atmos.files.open, atmos.folders; SDK 1.20) ─────────────
  // A sandboxed extension reaches your files only through these: a file you
  // pick, once, or the folders you picked for it ("folders": "read" | "write"
  // in its permissions), never anything hidden or outside them
  // (extension-folders.cjs). 7 Dec 2026: Music had full access only for this.
  const { createFolderGrants } = require('../../js/core/extension-folders.cjs');
  let _folderGrantsMade = null;
  function _folderGrants() {
    return (_folderGrantsMade ??= createFolderGrants({
      file: path.join(app.getPath('userData'), 'extension-folders.json'),
      atmosDir: app.getPath('userData'),
    }));
  }
  const _folderAsking = new Set();  // refs with a folder or open dialog showing
  const _OPEN_TYPES = {
    'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'], 'image/webp': ['webp'], 'image/gif': ['gif'], 'image/avif': ['avif'], 'image/svg+xml': ['svg'],
    'audio/mpeg': ['mp3'], 'audio/flac': ['flac'], 'audio/ogg': ['ogg', 'oga', 'opus'], 'audio/wav': ['wav'], 'audio/mp4': ['m4a'], 'audio/aac': ['aac'],
    'video/mp4': ['mp4'], 'video/webm': ['webm'], 'application/json': ['json'], 'text/plain': ['txt'], 'text/csv': ['csv'], 'text/markdown': ['md'], 'application/pdf': ['pdf'],
  };
  const _OPEN_MAX = 100 * 1024 * 1024;
  /** The file name extensions `types` (MIME types, "image/*" for every image) cover; [] for any file. */
  function _openExtensions(types) {
    const out = new Set();
    for (const type of types || []) {
      const wanted = String(type).toLowerCase();
      for (const [known, extensions] of Object.entries(_OPEN_TYPES)) {
        if (known === wanted || (wanted.endsWith('/*') && known.startsWith(wanted.slice(0, -1)))) extensions.forEach(e => out.add(e));
      }
    }
    return [...out];
  }
  const _typeOfName = name => {
    const extension = path.extname(name).slice(1).toLowerCase();
    return Object.entries(_OPEN_TYPES).find(([, extensions]) => extensions.includes(extension))?.[0] || '';
  };
  _page.handle('extensions:open-file', [ROLE.desktop, ROLE.panel], async (event, kind, id, options, info) => {
    const entry = _askingExtension(event, kind, id);
    if (!entry) return { refused: 'it isn’t running' };
    const ref = refOf(entry);
    if (!_usedFrameJustNow(event, entry, info)) return { refused: 'atmos.files.open() needs a click or a key in your frame just before' };
    if (_folderAsking.has(ref)) return { refused: 'a dialog of yours is open already' };
    const extensions = _openExtensions(Array.isArray(options?.types) ? options.types.slice(0, 20) : []);
    _folderAsking.add(ref);
    try {
      const { canceled, filePaths } = await _showOpen(_dialogOwner(event), {
        title: `Open a file in ${_shownName(entry)}`, buttonLabel: 'Open', properties: ['openFile'],
        ...(extensions.length ? { filters: [{ name: 'Files it can open', extensions }] } : {}),
      });
      const chosen = !canceled && filePaths?.[0];
      if (!chosen) return null;
      const stat = await fs.promises.stat(chosen);
      if (!stat.isFile()) return { refused: 'that isn’t a file' };
      if (stat.size > _OPEN_MAX) return { refused: 'a file opened this way is 100 MB at most' };
      if (extensions.length && !extensions.includes(path.extname(chosen).slice(1).toLowerCase())) return { refused: 'it can’t open that kind of file' };
      console.log(`[extensions] ${ref} opened ${path.basename(chosen)} (${stat.size} bytes)`);
      return { name: path.basename(chosen), type: _typeOfName(chosen), bytes: await fs.promises.readFile(chosen) };
    } finally {
      _folderAsking.delete(ref);
    }
  });

  // Every atmos.folders call: `op` with its `args`. Picking needs a click or key in the frame; the rest, a path in a folder it was given.
  _page.handle('extensions:folders', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, op, args, info) => {
    const entry = _askingExtension(event, kind, id);
    if (!entry) return { refused: 'it isn’t running' };
    const ref = refOf(entry);
    let level = null;
    try { level = normalizePermissions(entry.manifest?.permissions).folders; } catch { level = null; }
    if (!level) return { refused: `${ref} may not reach folders: it doesn’t declare "folders"` };
    const write = op === 'may-write' || op === 'write';
    if (write && level !== 'write') return { refused: `${ref} may only read its folders` };
    const list = Array.isArray(args) ? args : [];
    const grants = _folderGrants();
    try {
      switch (op) {
        case 'pick': {
          if (!_usedFrameJustNow(event, entry, info)) return { refused: 'atmos.folders.pick() needs a click or a key in your frame just before' };
          if (_folderAsking.has(ref)) return { refused: 'a dialog of yours is open already' };
          _folderAsking.add(ref);
          try {
            const verb = level === 'write' ? 'read and change' : 'read';
            const { canceled, filePaths } = await _showOpen(_dialogOwner(event), {
              title: `Choose a folder ${_shownName(entry)} may ${verb}`, buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory'],
            });
            const chosen = !canceled && filePaths?.[0];
            if (!chosen) return null;
            const given = grants.add(ref, chosen);
            console.log(`[extensions] ${ref} was given ${given.path} (${verb})`);
            return given;
          } finally {
            _folderAsking.delete(ref);
          }
        }
        case 'list': return grants.list(ref);
        case 'forget': return grants.forget(ref, String(list[0]));
        case 'walk': return await grants.walk(ref, list[0], { extensions: Array.isArray(list[1]?.extensions) ? list[1].extensions.slice(0, 100) : null });
        case 'read': return await grants.read(ref, list[0], { offset: Number(list[1]?.offset) || 0, length: list[1]?.length == null ? null : Number(list[1].length) });
        case 'stat': return await grants.stat(ref, list[0]);
        case 'may-write': grants.mayWrite(ref, list[0], list[1]); return { ready: true };
        case 'write': {
          const bytes = list[1];
          if (!(bytes instanceof Uint8Array)) return { refused: 'write(path, data): its bytes', name: 'TypeError' };
          const written = await grants.write(ref, list[0], bytes);
          console.log(`[extensions] ${ref} wrote ${path.basename(String(list[0]))} (${bytes.byteLength} bytes)`);
          return written;
        }
        case 'reveal': shell.showItemInFolder(grants.resolve(ref, list[0])); return true;
        default: return { refused: `no such folders call: ${String(op).slice(0, 40)}`, name: 'TypeError' };
      }
    } catch (error) {
      return { refused: error?.message || String(error), name: error?.name && error.name !== 'Error' ? error.name : undefined };
    }
  });

  _page.handle('extensions:open-link', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, url, info) => {
    if (!_isAppUrl(event.senderFrame?.url) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
    _mustActFor(event, `${kind}:${id}`);
    const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
    if (!entry || !_isActive(entry)) return false;
    const href = links.externalLink(url);
    if (!href) return false;
    const ref = `${entry.kind}:${entry.id}`;
    const usedNow = entry.access === 'sandboxed' && _usedFrameJustNow(event, entry, info);
    const decision = links.linkDecision({
      access: entry.access, focused: usedNow, actedAt: usedNow ? Date.now() : 0, now: Date.now(),
      blocked: _linksBlocked.has(ref), asking: _linkQuestions.has(ref),
    });
    if (decision === 'open') { _openExternally(href); return true; }
    if (decision === 'refuse') return false;
    _linkQuestions.add(ref);
    try {
      const name = entry.manifest?.displayName || entry.id;
      // Asked over the desktop window when a background frame asks (its own is never shown).
      const win = _roles.of(event)?.role === ROLE.background ? _desktopWindow() : BrowserWindow.fromWebContents(event.sender);
      const question = {
        type: 'question', buttons: ['Open', "Don't open"], defaultId: 1, cancelId: 1, noLink: true,
        title: 'Open link?',
        message: `${name} wants to open ${links.describeLink(href)}`,
        detail: `${href.length > 300 ? `${href.slice(0, 300)}…` : href}\n\nThis didn't come from a click in ${name}. Open it only if you expected it.`,
        checkboxLabel: `Block links from ${name} until Atmos restarts`,
      };
      const { response, checkboxChecked } = win && !win.isDestroyed() ? await dialog.showMessageBox(win, question) : await dialog.showMessageBox(question);
      if (response === 0) {
        // Your choice: it comes to the front, in Atmos Browser or the system's.
        if (!_web().openLink(href, { foreground: true })) _openExternally(href);
        return true;
      }
      if (checkboxChecked) _linksBlocked.add(ref);
      return false;
    } finally {
      _linkQuestions.delete(ref);
    }
  });

  // Who listens for a notification's click, by page (notifications.cjs): a page reloading takes its counts with it.
  const _notificationListeners = createClickListenerCounts();
  const _raiseDesktop = () => {
    const win = _desktopWindow?.();
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  const _notifications = createExtensionNotifications({
    enabled: () => _extensionPreferences?.()?.notificationsEnabled() !== false,
    busy: () => _notificationsBusy?.() === true,
    present: notification => {
      if (_presentNotification) _presentNotification(notification);
      else for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('extensions:notification', { type: 'show', notification });
    },
    dismiss: notification => {
      if (_dismissNotification) _dismissNotification(notification);
      else for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('extensions:notification', { type: 'dismiss', id: notification.id });
    },
    onAppClick: item => _appNotifications?.().clicked(item),
    onAppGone: (item, reason) => _appNotifications?.().gone(item, reason),
    hasClickHandler: (kind, id) => _notificationListeners.has(`${kind}:${id}`),
    onClick: (kind, id, tag) => {
      _raiseDesktop();
      for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.background, ROLE.panel])) contents.send('extensions:notification-click', kind, id, tag);
    },
    focusPanel: (kind, id) => {
      _raiseDesktop();
      for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('extensions:notification-focus-panel', kind, id);
    },
  });

  _page.on('extensions:notification-listening', [ROLE.desktop, ROLE.background, ROLE.panel], (event, kind, id, listening) => {
    if (!_isAppUrl(event.senderFrame?.url)) return;
    if (!['plugin', 'service'].includes(kind) || typeof id !== 'string' || !id) return;
    const ref = `${kind}:${id}`;
    if (!_roles.actsFor(event, ref)) return;
    _notificationListeners.set(event.sender, ref, listening === true);
  });

  _page.handle('extensions:notify', [ROLE.desktop, ROLE.background, ROLE.panel], (event, kind, id, options) => {
    if (!_isAppUrl(event.senderFrame?.url)) throw new Error('not allowed');
    _mustActFor(event, `${kind}:${id}`);
    const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
    if (!entry || !_isActive(entry) || frames.resolveRuntime(entry) !== 'frame') {
      throw new Error(`${kind} '${id}' may not show notifications`);
    }
    const browser = _trust().get(entry)?.permissions.browser || [];
    if (!browser.includes('notifications')) {
      const error = new Error(`${kind} '${id}' may not show notifications; declare "notifications" in extension.json "permissions.browser"`);
      error.name = 'AtmosPermissionError';
      throw error;
    }
    return _notifications.show(kind, id, options, browser, _shownName(entry));
  });

  _page.handle('extensions:notification-click', [ROLE.desktop, ROLE.shell], (event, notificationId) => {
    if (!_isAppUrl(event.senderFrame?.url)) throw new Error('not allowed');
    return _notifications.click(notificationId);
  });

  // atmos.fetch(): a framed extension's HTTP request, made here for it (no
  // CORS, no cookies, only its declared hosts, never a local address; see
  // extension-fetch.cjs). The page's bridge stamps the caller, as for invoke().
  // Unpackaged, --fetch-test=<file> ({ "hosts": { "name": { "address",
  // "port" } }, "ca": "<PEM>" }) points names at a local test server.
  function _fetchTestOptions() {
    const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--fetch-test='));
    if (!flag) return {};
    try {
      const config = JSON.parse(fs.readFileSync(path.resolve(flag.slice('--fetch-test='.length)), 'utf8'));
      return { testHosts: config.hosts || {}, ca: typeof config.ca === 'string' ? [config.ca] : null };
    } catch (error) {
      console.warn('[extensions] --fetch-test could not be read:', error.message);
      return {};
    }
  }
  const _extensionFetch = createExtensionFetch({ userAgent: `Atmos/${app.getVersion()}`, ..._fetchTestOptions() });
  // "sender caller requestId" -> AbortController. Request ids are counted per
  // page, so two windows' (the desktop's and a panel's) start alike: the
  // sending webContents is part of the key, so one window's abort or finish
  // never touches the other's request.
  const _fetchesInFlight = new Map();
  const _fetchKey = (event, caller, requestId) => `${event.sender.id} ${caller} ${requestId}`;

  _page.handle('extensions:fetch', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, caller, requestId, request) => {
    if (!_roles.actsFor(event, caller)) return { error: { name: 'AtmosPermissionError', message: 'Not allowed' } };
    const entry = typeof caller === 'string' ? _entryOf(caller) : null;
    if (!entry || !_isActive(entry) || frames.resolveRuntime(entry) !== 'frame') {
      return { error: { name: 'AtmosPermissionError', message: `${caller} is not running` } };
    }
    const key = _fetchKey(event, caller, requestId);
    const controller = new AbortController();
    _fetchesInFlight.set(key, controller);
    try {
      return { result: await _extensionFetch.fetch(caller, _trust().get(entry)?.permissions.network || [], request, { signal: controller.signal }) };
    } catch (error) {
      return { error: { name: error?.name || 'TypeError', message: error?.message || String(error) } };
    } finally {
      _fetchesInFlight.delete(key);
    }
  });
  _page.on('extensions:fetch-abort', [ROLE.desktop, ROLE.background, ROLE.panel], (event, caller, requestId) => {
    if (!_roles.actsFor(event, caller)) return;
    _fetchesInFlight.get(_fetchKey(event, caller, requestId))?.abort();
  });

  return {
    folderGrants: _folderGrants,
    notifications: _notifications,
    /** Whether a window just had a click, key or tap of yours. */
    actedJustNow: contents => actedWithin(_windowActedAt, contents, links.CLICK_MS),
  };
}

module.exports = { createExtensionAsks };
