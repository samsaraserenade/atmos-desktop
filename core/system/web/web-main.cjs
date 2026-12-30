'use strict';
/**
 * Where Atmos's own pages and frames may go, links opened outside, and the
 * seat the web engine takes (moved out of main.js 29 Dec 2026, as it was).
 * What may navigate where is decided in app-navigation.cjs, the seat is
 * web-seat.cjs; what a page may use (location, devices) is
 * permissions-main.cjs, beside this.
 *
 * Called as main.js loads, before any session or window is made: it
 * registers 'session-created' and 'web-contents-created'.
 *
 *   createWebMain({ electron, engineElectron, page, roles, ROLE, coreDir, ... })
 *     engineElectron      what of Electron the web engine is handed (its channels have a gate of their own)
 *     page, roles, ROLE   the gate every channel is registered through
 *     trust(), panelWindows()   main.js's own, as they are now
 *   → { web, openExternally(url), isWebExtension(ref), topFrameOf(frame, mainFrame), reloadAtmos(win), isWebExtensionFrame(frame) }
 */
const path = require('path');
const links = require('../../plugins/extension-links.cjs');
const { fileReplaced } = require('../command/session-control.cjs');
const { terminalEnv } = require('../terminal/terminal-host.cjs');
const { appEnv: filesAppEnv, createOpener: createFileOpener } = require('../files/host/files-open.cjs');
const { createWebSeat } = require('./web-seat.cjs');
// Where the engine of an Atmos Browser from before 2.0.30 finds these; its page's side is in the pages' import maps.
const MOVED = Object.freeze({ __proto__: null,
  'js/core/json-files.cjs': 'system/state/json-files.cjs',
  'js/core/user-input.cjs': 'system/chromium/user-input.cjs',
  'js/core/wallpaper-source.cjs': 'system/appearance/wallpaper-source.cjs',
});
const { isAppUrl: _isAppUrl, mayOpenExternally, guardContents } = require('../chromium/app-navigation.cjs');

function createWebMain({
  electron, engineElectron, page: _page, roles: _roles, ROLE, coreDir, frames,
  entryOf: _entryOf, isActive: _isActive, trust: _trust, framedEntries: _framedEntries,
  startedFrom: _startedFrom, installed: _installed, relaunchAtmos: _relaunchAtmos, hold = () => false,
  appCatalog: _appCatalog, panelWindows: _panelWindows, panelWindowSpecs: _panelWindowSpecs,
  webRefusal: _webRefusal, wallpaper: _wallpaper, surfaceChild: _surfaceChild, adoptSurface: _adoptSurface,
}) {
  const { app, BrowserWindow, nativeTheme, shell } = electron;

  // ── Web hardening ─────────────────────────────────────────────────────────────
  // The Atmos window's page is always atmos-app://local/: it never navigates
  // away. Links and window.open() to the web from it and from extension frames
  // open in the user's browser (or in Atmos Browser, when the user turned that
  // on); everything else is refused. Browser permissions (location,
  // notifications, camera...) are granted only to the Atmos page and frame
  // origins, and only those some active extension declares in extension.json
  // "permissions.browser".
  //
  // The one exception is the web engine an extension brings (web-seat.cjs): web
  // pages in <webview>s that only its layer in the Atmos page attaches, in
  // sessions of their own (never Atmos's), under its policy instead of this one.
  // The guard itself (what may navigate where): app-navigation.cjs.

  // shell.openExternal goes through Atmos Browser first (see _web.routeShell).
  function _openExternally(url) {
    try {
      // A mailto: keeps only its address, subject and body fields (no attach=).
      // shell.openExternal's promise rejects when xdg-open fails: said, not unhandled.
      if (mayOpenExternally(url)) shell.openExternal(links.safeMailto(url)).catch(error => console.warn('[main] could not open', url, error?.message || error));
      else console.warn('[main] refused to open', url);
    } catch {
      console.warn('[main] refused to open', url);
    }
  }

  /** An active extension with full access declaring "web": true ("plugin:<id>"). */
  function _isWebExtension(ref) {
    const entry = typeof ref === 'string' ? _entryOf(ref) : null;
    return !!entry && entry.access !== 'sandboxed' && _isActive(entry) && _trust()?.get(entry)?.permissions.web === true;
  }

  /**
   * The frame directly inside the Atmos page that `frame` is in (an
   * extension's frame, whatever frame of its own has the keyboard), or null
   * when it's the Atmos page itself.
   */
  function _topFrameOf(frame, mainFrame) {
    // Frames are compared by their node in the frame tree (Electron may hand
    // out a new WebFrameMain object for the same frame).
    const same = (a, b) => !!a && !!b && a.frameTreeNodeId === b.frameTreeNodeId;
    let current = frame;
    while (current?.parent && !same(current.parent, mainFrame)) current = current.parent;
    return current && !same(current, mainFrame) && same(current.parent, mainFrame) ? current : null;
  }

  /** Atmos's page again, the browser's pages closing first, as Chrome closes a tab (the engine's closePages). */
  function _reloadAtmos(win) {
    // A newer Atmos installed since this one started: it starts again (in the
    // session, exit 75 and atmos-run does), rather than reloading the old one's page.
    if (fileReplaced(_startedFrom, _installed())) {
      if (hold()) return;
      console.log('[main] a newer Atmos is installed: starting it');
      _relaunchAtmos();
      app.quit();
      return;
    }
    void _web.closePages(win.webContents).finally(() => { if (!win.isDestroyed()) win.webContents.reload(); });
  }

  // Atmos's theme is light or dark everywhere: web pages (prefers-color-scheme),
  // extension frames and the system's own dialogs follow it (appearance.js sends it whenever the theme changes). With it, the
  // theme's workspace colour ("r,g,b") becomes the window's own background,
  // what shows before the page paints and at its edges while it resizes.
  _page.on('appearance:color-scheme', [ROLE.desktop], (event, scheme, workspace) => {
    if (scheme === 'light' || scheme === 'dark') nativeTheme.themeSource = scheme;
    const rgb = /^(\d{1,3}),(\d{1,3}),(\d{1,3})$/.exec(String(workspace ?? '').replace(/\s+/g, ''))?.slice(1).map(Number);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!rgb || rgb.some(value => value > 255) || !win || win.isDestroyed()) return;
    // Sent with every appearance change (a slider dragged): set only a new colour.
    const colour = `#${rgb.map(value => value.toString(16).padStart(2, '0')).join('')}`;
    if (win.getBackgroundColor().toLowerCase() !== colour) win.setBackgroundColor(colour);
  });

  _page.on('atmos:reload', [ROLE.desktop], event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) _reloadAtmos(win);
  });

  /** Whether a frame of the Atmos window is one of a web extension's (its panel, say). */
  function _isWebExtensionFrame(frame) {
    const origin = frame?.origin;
    if (!origin || !origin.startsWith('atmos-ext://')) return false;
    return _framedEntries().some(entry => frames.frameOrigin(entry) === origin && _isWebExtension(`${entry.kind}:${entry.id}`));
  }

  // Open on a browser download, on Linux: Atmos Files' opener (files-open.cjs
  // createOpener, as files-host.cjs makes it, with the same apps' environment),
  // made the first time.
  let _downloadOpener = null;
  function _openDownload(real, stat) {
    const { execFile, spawn } = require('child_process');
    _downloadOpener ??= createFileOpener({ execFile, spawn, env: filesAppEnv(terminalEnv(process.env, { version: app.getVersion() })), execFor: id => _appCatalog().execFor(id) });
    return _downloadOpener.open(real, stat);
  }

  // Web pages: none of Atmos's own. The engine is an extension's (Atmos Browser's), plugged in as Atmos starts
  // (web-seat.cjs), with what it needs of Atmos here. Once in, every shell.openExternal in the main process (Core's and
  // main.cjs) gives it the link first, when the user asked for that.
  const _web = createWebSeat({ requireCore: name => require(path.join(coreDir, MOVED[name] ?? name)), options: {
    ...engineElectron,
    isAppUrl: _isAppUrl,
    userData: app.getPath('userData'),
    isWebExtension: _isWebExtension,
    // Which windows may hold web pages (<webview>) and drive them: Atmos's one
    // window; in the Atmos session with the shell's windows, Atmos Browser's
    // own (step 6), and no other.
    mayHostWeb: contents => {
      const record = _roles.ofContents(contents, _isAppUrl);
      if (_panelWindows()) return record?.role === ROLE.panel && _panelWindowSpecs().get(record.panel)?.web === true;
      return record?.role === ROLE.desktop;
    },
    actsFor: (event, ref) => _roles.actsFor(event, ref),
    // Open on a finished download goes by what the file is, as Files' Open
    // does: on Linux, xdg-open picks the app by its bytes alone.
    openFile: _openDownload,
    // Chromium's sandbox off: no page loads, and the web layer says why.
    refuseWeb: _webRefusal,
    // Set as Wallpaper on a page's image, and what its see-through parts become in a video (wallpaper-main.cjs).
    setWallpaper: _wallpaper.fromPage, wallpaperBackground: _wallpaper.background,
    // Unpackaged (the end-to-end check): --browser-downloads=<dir> saves
    // downloads there without asking; --browser-filter-lists=<dir> takes the
    // blocker's lists from <dir>/<id>.txt instead of downloading them.
    testOptions: (() => {
      const flag = name => (app.isPackaged ? null : process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)) || null;
      const options = {};
      if (flag('browser-downloads')) options.downloadsDir = path.resolve(flag('browser-downloads'));
      if (flag('browser-filter-lists')) options.filterLists = path.resolve(flag('browser-filter-lists'));
      // --browser-memory-step-mb=<n>: 'memory' events every n MB instead of 2 GB.
      if (Number(flag('browser-memory-step-mb')) > 0) options.memoryStepBytes = Number(flag('browser-memory-step-mb')) * 1024 * 1024;
      return options;
    })(),
  } });

  // Nothing here checks spelling, yet Chromium downloads a dictionary from Google on a profile's first start: off in every session.
  // Switched off alone comes too late (the download is queued as the session is made): no languages cancels it.
  app.on('session-created', made => { made.setSpellCheckerLanguages([]); made.setSpellCheckerEnabled(false); });
  app.on('web-contents-created', (_, contents) => {
    if (contents.getType() === 'devtools') return;
    // A page in Atmos Browser: the browser's policy, not the one below.
    if (_web.isWebSession(contents.session)) { _web.applyPolicy(contents); return; }
    guardContents(contents, {
      openExternally: _openExternally,
      attachWebview: (...args) => _web.attachWebview(...args),
      openChild: _surfaceChild,
    });
    // Its hidden extensions aren't put to sleep while it plays sound (extension-frame-host.js).
    contents.on('audio-state-changed', event => { if (!contents.isDestroyed()) contents.send('page:sound', event.audible === true); });
    // No Bluetooth device for Atmos's own pages and frames: unanswered,
    // Electron would pick the first one it finds (the browser's pages are
    // answered by its engine).
    contents.on('select-bluetooth-device', (event, _devices, callback) => { event.preventDefault(); callback(''); });
    contents.on('did-create-window', (win, details) => _adoptSurface(contents, win, details?.frameName));
  });

  return {
    web: _web, openExternally: _openExternally, isWebExtension: _isWebExtension,
    topFrameOf: _topFrameOf, reloadAtmos: _reloadAtmos, isWebExtensionFrame: _isWebExtensionFrame,
  };
}

module.exports = { createWebMain };
