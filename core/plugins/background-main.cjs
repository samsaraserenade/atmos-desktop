'use strict';
/**
 * The hidden window that runs plugins' boot frames, and the relay between
 * Atmos's windows (moved out of main.js 29 Dec 2026, as it was). What the
 * relay lets through is decided in frame-relay.cjs.
 *
 *   createBackgroundMain({ electron, page, roles, ROLE, coreDir, frames, ... })
 *     page, roles, ROLE   the gate every channel is registered through
 *     shellMode(), trust(), panelWindows(), fontDefaults()   main.js's own, as they are now
 *     described           plugin-describe.cjs's: whether one may call another's method
 *   → { backgroundPlugins(), backgroundWanted(), startBackgroundHost(), slotTurned(ref, on), relay }
 */
const path = require('path');
const { refOf } = require('./plugin-dependencies.cjs');
const { createFrameRelay } = require('./frame-relay.cjs');

function createBackgroundMain({
  electron, page: _page, roles: _roles, ROLE, coreDir, frames,
  shellMode: _shellMode, trust: _trust, panelWindows: _panelWindows, fontDefaults: _fontDefaults,
  framedEntries: _framedEntries, filesOf: _filesOf, described: _described, surfaceOf: _surfaceOf, panelWindowSpecs: _panelWindowSpecs,
}) {
  const { app, BrowserWindow } = electron;

  // ── The background window and the relay (frame-relay.cjs) ─────────────────────
  // In the Atmos session with the shell's windows, a hidden window holds the
  // boot frames of services and sandboxed plugins.
  // What one window's frames ask of another goes through the relay: only its
  // kinds, a caller the sending window may speak for, to the window holding
  // the target, the reply from that window only.
  let _background = null;
  let _backgroundQuitting = false;
  // Which plugins' boot frames the background window holds (4c): in the
  // Atmos session with the shell's windows, every service's and every
  // sandboxed one's, and those that say so ("runsIn": "background"). Wallpaper reaches
  // the other windows as plain data (6b). A sandboxed
  // plugin can't use background(). Decided once, at start: one approved
  // later runs in the desktop window until the next start.
  let _backgroundRefs = null;
  function _bootFrameHome(entry) {
    if (!_shellMode()) return 'desktop';
    if (entry.access === 'sandboxed' || entry.kind === 'service') return 'background';
    return _surfaceOf(entry, 'boot')?.runsIn === 'background' ? 'background' : 'desktop';
  }
  function _backgroundPlugins() {
    if (!_shellMode() || !_trust()) return [];
    if (_backgroundRefs) return _backgroundRefs;
    _backgroundRefs = _framedEntries().filter(entry => {
      if (_bootFrameHome(entry) !== 'background') return false;
      try { return frames.describeContributions(entry, _filesOf(entry)).some(item => item.surface === 'boot'); }
      catch { return false; }
    }).map(entry => refOf(entry));
    return _backgroundRefs;
  }
  /** Whether something there runs without being asked: a boot frame that doesn't wait for it, or whose place is on the taskbar. */
  function _backgroundWanted() {
    const held = _backgroundPlugins();
    return held.length > 0 && _framedEntries().some(entry => {
      if (!held.includes(refOf(entry))) return false;
      const { frame } = _described.describeRuntime(entry);
      return !frame?.contributions.find(item => item.surface === 'boot')?.whenAsked || !!frame.slot && (frame.slot.only || frame.slot.shown);
    });
  }
  /** A place on the taskbar turned on or off: its plugin's boot frame starts, or may sleep. */
  function _slotTurned(ref, on) {
    if (on && _backgroundPlugins().includes(ref)) _startBackgroundHost();
    for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.background])) _whenLoaded(contents, () => contents.send('taskbar:slot-turned', ref, on));
  }
  /** The apps whose boot frames their own windows hold (step 6: Atmos Browser's), in the Atmos session with the shell's windows. */
  function _appExtensions() {
    if (!_panelWindows()) return [];
    return [..._panelWindowSpecs().values()].filter(spec => spec.resident && spec.ref).map(spec => spec.ref);
  }
  // The desktop window asks which boot frames are another window's (it starts the others).
  _page.handle('frames:elsewhere', [ROLE.desktop], () => [..._backgroundPlugins(), ..._appExtensions()]);

  // Made as Atmos starts when a plugin's boot frame starts there, else only once something is asked of it.
  function _startBackgroundHost() {
    if (!_shellMode() || _background || _backgroundQuitting) return;
    const win = new BrowserWindow({
      show: false, width: 800, height: 600, title: 'Atmos Background', skipTaskbar: true,
      webPreferences: {
        preload: path.join(coreDir, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false,
        webviewTag: false, spellcheck: false, backgroundThrottling: false, defaultFontFamily: _fontDefaults(),
      },
    });
    // It speaks for the plugins whose boot frames it holds, and no other.
    _roles.assign(win.webContents, { role: ROLE.background, extensions: _backgroundPlugins() });
    win.on('page-title-updated', event => event.preventDefault());
    // What its page and boot frames say, in the session's log (atmos-run).
    win.webContents.on('console-message', (...args) => {
      const details = args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : null;
      console.log('[background]', details ? details.message : args[2]);
    });
    void win.loadURL('atmos-app://local/background.html');
    _background = win;
    const contents = win.webContents;
    win.on('closed', () => {
      _relay.windowGone(contents);
      if (_background === win) _background = null;
      // Gone (a crash): another in a moment, if it held any.
      if (_backgroundWanted()) setTimeout(_startBackgroundHost, 1000);
    });
  }
  app.on('will-quit', () => { _backgroundQuitting = true; });
  /**
   * Once a window's page has loaded (its listeners are there): what's sent
   * before then waits. Its own page only: a frame in it still loading (a panel
   * just shown) is no reason to wait, and no load of the page would end it.
   */
  // What waits for each window's page, in order: one listener a window, not
  // one a message. A load that fails (or a window gone) drops what waited, so
  // it never goes to a later page that didn't ask for it; the relay's own
  // timeouts answer the callers.
  const _waitingForLoad = new Map(); // webContents -> [send]
  const _WAITING_MAX = 2000;
  function _whenLoaded(contents, send) {
    if (!contents.isLoadingMainFrame()) { send(); return; }
    let waiting = _waitingForLoad.get(contents);
    if (!waiting) {
      waiting = [];
      _waitingForLoad.set(contents, waiting);
      const done = sendAll => {
        contents.removeListener('did-finish-load', finished);
        contents.removeListener('did-fail-load', failed);
        contents.removeListener('destroyed', gone);
        const queued = _waitingForLoad.get(contents) || [];
        _waitingForLoad.delete(contents);
        if (sendAll && !contents.isDestroyed()) for (const item of queued) item();
      };
      const finished = () => done(true);
      const failed = (_event, code, _description, _url, isMainFrame) => {
        if (!isMainFrame || code === -3) return; // a frame's, or an aborted load another replaces
        console.warn(`[main] a window's page failed to load (${code}): ${(_waitingForLoad.get(contents) || []).length} messages for it dropped`);
        done(false);
      };
      const gone = () => done(false);
      contents.on('did-finish-load', finished);
      contents.on('did-fail-load', failed);
      contents.once('destroyed', gone);
    }
    if (waiting.length >= _WAITING_MAX) { console.warn('[main] too many messages waiting for a window to load: one dropped'); return; }
    waiting.push(send);
  }
  const _backgroundContents = () => { _startBackgroundHost(); return _backgroundNow(); };
  const _backgroundNow = () => (_background && !_background.isDestroyed() ? _background.webContents : null);
  const _relay = createFrameRelay({
    roles: _roles,
    // Where each target lives: the boot frames the background window holds
    // (4c), their services, commands and keys, there. Every plugin's state
    // and panel, and the hubs, are the desktop window's. A ping may name either window.
    // An app's own window (step 6: Atmos Browser's) holds its boot frame: its
    // services, commands and keys go there.
    homeOf: (target, kind) => {
      const desktop = _roles.contentsOf([ROLE.desktop])[0] || null;
      if (target === 'window:background') return _backgroundContents();
      // A plugin's state is the desktop window's.
      if (target === 'window:desktop' || kind === 'state' || kind === 'config' || kind === 'panel' || kind === 'hub') return desktop;
      if (_appExtensions().includes(target)) return _panelWindows()?.contentsFor(target) ?? null;
      return _backgroundPlugins().includes(target) ? _backgroundContents() : desktop;
    },
    send: (contents, message, how = 'request') => _whenLoaded(contents, () => contents.send(how === 'push' ? 'frames:push' : 'frames:relay', message)),
    // The windows that hold plugin frames.
    pushTargets: () => _roles.contentsOf([ROLE.desktop, ROLE.background, ROLE.panel]),
    // A hub op that needs a service (Wallpaper, Location's
    // reads), and a hub's value (Location's): only for a plugin that
    // declares it.
    mayUse: (ref, service) => {
      const entry = _framedEntries().find(item => refOf(item) === ref);
      if (!entry) return false;
      const invokes = _trust()?.get(entry)?.permissions.invokes || entry.manifest?.permissions?.invokes || [];
      return invokes.includes(service);
    },
    // A method another plugin exposed: running, declared and shared with it, as its bridge checks.
    authorizeCall: (ref, target, method) => _described.invokes.authorizeCall(ref, target, method),
    // What Atmos's page saved before the plugin had state of its own: an
    // one with full access's, for the namespaces it declares, as its bridge checks.
    mayReadLegacy: (ref, namespace) => {
      const entry = _framedEntries().find(item => refOf(item) === ref);
      const declared = entry?.manifest?.legacyStorage?.state;
      return !!entry && entry.access !== 'sandboxed' && Array.isArray(declared) && declared.includes(namespace);
    },
  });
  _page.handle('frames:relay', [ROLE.desktop, ROLE.background, ROLE.panel], (event, message) => _relay.request(event, message));
  _page.on('frames:relay-reply', [ROLE.desktop, ROLE.background, ROLE.panel], (event, message) => { _relay.reply(event, message); });
  // Each topic says which roles may push it (frame-relay.cjs PUSH_TOPICS).
  _page.on('frames:push', [ROLE.desktop, ROLE.background, ROLE.panel], (event, message) => { _relay.push(event, message); });

  return { backgroundPlugins: _backgroundPlugins, backgroundWanted: _backgroundWanted, startBackgroundHost: _startBackgroundHost, slotTurned: _slotTurned, relay: _relay };
}

module.exports = { createBackgroundMain };
