'use strict';
/**
 * The windows of Atmos's own apps and the plugins' panels, in the main
 * process (moved out of main.js 25 Dec 2026, as it was): which there are and
 * what each is called, opening one, its title bar's buttons, the keys it hands
 * on, and the apps told to the taskbar. The windows themselves are
 * panel-window-host.cjs's, beside this.
 *
 *   createPanelWindowsMain({ electron, page, roles, ROLE, coreDir, ... })
 *     page, roles, ROLE   the gate every channel is registered through
 *     shell(), windows(), web(), relay()   main.js's own, as they are now
 *     opened(host)        the windows' host, once start() has made it
 *   → { start, specs, panelFor, runs, surfaceOf, panelOf, panelIconOf, iconData, freshIcons, refresh }
 */
const path = require('path');
const { ownWindowName, ownWindowId, createPanelWindowHost } = require('./panel-window-host.cjs');
const { createPanelGeometry } = require('./panel-geometry.cjs');
const { refOf } = require('../../plugins/plugin-dependencies.cjs');
const { resolveContainedPath } = require('../chromium/path-security.cjs');
const { readFileAtMost } = require('../chromium/protocol-files.cjs');
const { SURFACE_TITLES } = require('./surface-windows.cjs');
const { TERMINAL_ICON: _TERMINAL_ICON } = require('../terminal/terminal-icon.mjs'); // the one copy, its panel's and tabs' too

function createPanelWindowsMain({
  electron, page: _page, roles: _roles, ROLE, coreDir, frames, settingsWindow: _SETTINGS_WINDOW, pickWindow: _PICK_WINDOW, filesIcon: _FILES_ICON,
  isActive: _isActive, filesOf: _filesOf, framedEntries: _framedEntries, isWebExtension: _isWebExtension, openFiles: _openFiles, filesMain: _filesMain,
  shell: _shell, windows: _windows, sendWindows: _sendWindows, toShell: _toShell, shellCache: _shellCache, slotsChanged: _slotsChanged,
  hyprEvalOk: _hyprEvalOk, workArea: _workArea, fontDefaults: _fontDefaults, actedJustNow: _actedJustNow, terminalFocused: _terminalFocused,
  web: _web, relay: _relay, opened: _opened, holdClose: _holdClose,
}) {
  const { app, BrowserWindow } = electron;
  let _panelWindows = null;

  /** An SVG as a data: URL for the taskbar (its currentColor light, as Atmos's icons on the glass). */
  function _iconData(svg) {
    if (typeof svg !== 'string' || !svg.trim().startsWith('<svg') || svg.length > 64 * 1024) return null;
    const coloured = svg.replace('<svg', '<svg color="rgb(232,232,236)"');
    return `data:image/svg+xml;base64,${Buffer.from(coloured).toString('base64')}`;
  }
  let _panelSpecs = null;
  /** One of a plugin's surfaces (its manifest's), or null. */
  function _surfaceOf(entry, surface) {
    try { return frames.describeContributions(entry, _filesOf(entry)).find(item => item.surface === surface) || null; } catch { return null; }
  }
  const _panelOf = entry => _surfaceOf(entry, 'panel');
  // An icon is 64 K characters at most (_iconData), so 192 KB of UTF-8 at
  // most: a bigger file, or one that isn't a file, is never read, and no
  // more than that of one that grows meanwhile.
  const _ICON_BYTES = 3 * 64 * 1024;
  /** A panel's icon, read from its plugin's folder now, as a data: URL (or null). */
  function _panelIconOf(entry, panel) {
    try {
      const file = panel?.icon ? resolveContainedPath(entry.path, `/${panel.icon}`) : null;
      const bytes = file && file.endsWith('.svg') ? readFileAtMost(file, _ICON_BYTES) : null;
      return bytes ? _iconData(bytes.toString('utf8')) : null;
    } catch { return null; }
  }
  /**
   * A developer folder's app icon read again once its files change (11 Nov: Sable's new icon, deployed, kept the old
   * one until Atmos started again): its windows' specs given it, the taskbar and the window list told.
   */
  function _freshPanelIcons(entry) {
    _slotsChanged();
    if (!_panelSpecs) return;
    const ref = refOf(entry);
    const icon = _panelIconOf(entry, _panelOf(entry));
    let changed = false;
    for (const [id, spec] of _panelSpecs) {
      if (spec.ref !== ref || !icon || spec.icon === icon) continue;
      spec.icon = icon;
      // An open window keeps the spec it opened with (one from before _refreshPanelWindows made new ones).
      const held = _panelWindows?.specOf(id);
      if (held && held !== spec) held.icon = icon;
      changed = true;
    }
    if (!changed) return;
    // The taskbar's apps, then the window list (Alt+Tab's).
    _tellApps();
    if (_windows()) _sendWindows(_windows().list());
  }
  /**
   * window id -> { label, ref (its plugin, or null for Core's Terminal), icon, resident (an app: made hidden at start, its engine there), web (its web pages there) }.
   * A window's id is its panel's, but a sandboxed plugin's: "community:<its panel's id>" (ownWindowId), with `panel`, its panel's id.
   */
  function _panelWindowSpecs({ previous = null } = {}) {
    if (_panelSpecs) return _panelSpecs;
    const specs = new Map();
    specs.set('terminal', { label: 'Terminal', ref: null, icon: _iconData(_TERMINAL_ICON) });
    specs.set('files', { label: 'Files', ref: null, icon: _iconData(_FILES_ICON) });
    // Files as the file chooser (files-picker.cjs): a window of its own, Files' to the gate.
    specs.set(_PICK_WINDOW, { label: 'Choose Files', ref: null, icon: _iconData(_FILES_ICON), role: 'files' });
    const panelOf = _panelOf;
    const iconOf = _panelIconOf;
    const framed = _framedEntries();
    // The apps: full access, and saying where their boot frame runs (plugin-windows.cjs). "window": here with the
    // panel, the window made hidden as Atmos starts. Their windows' ids are their panels' own.
    const titles = [...[...specs.values()].map(spec => spec.label), ...Object.values(SURFACE_TITLES)];
    for (const entry of framed) {
      const ref = refOf(entry);
      const runsIn = _surfaceOf(entry, 'boot')?.runsIn;
      const panel = runsIn ? panelOf(entry) : null;
      if (!panel) continue;
      const label = String(panel.label || entry.id).slice(0, 60);
      // An id or a title that's another window's: as any other plugin's, below.
      if (specs.has(panel.id) || panel.id === _SETTINGS_WINDOW || titles.some(title => title.toLowerCase() === label.toLowerCase())) continue;
      const app = runsIn === 'window';
      titles.push(label);
      specs.set(panel.id, { label, ref, icon: iconOf(entry, panel), resident: app, keepsRunning: app, web: app && _isWebExtension(ref), titleBar: panel.titleBar });
    }
    // Every other plugin's panel: a window each, with Core's title bar
    // unless the panel is it ("titleBar"). Never an app's: their boot frames stay where
    // _bootFrameHome puts them, and their panels reach them through main as
    // an app's does. One started while Atmos runs (approved, or a developer
    // folder handed over) gets its window then (_refreshPanelWindows); its
    // boot frame is the desktop window's until the next start.
    // A title that would be Atmos's own or another window's is told apart
    // (ownWindowName). None for a panel id one of
    // Core's panels has, or one longer than a window's can be. Their windows'
    // ids are in a namespace of their own (ownWindowId), so never one of
    // Core's windows' (Settings', or the Terminal's and Files', which the gate
    // knows by theirs). Those with windows already keep theirs as they are
    // (their titles, which the window model knows them by), before any new one.
    const apps = new Set([...specs.values()].map(spec => spec.ref));
    const community = framed.filter(entry => !apps.has(refOf(entry)));
    for (const entry of community) {
      for (const [id, spec] of previous || []) {
        if (!spec.community || spec.ref !== refOf(entry) || specs.has(id)) continue;
        specs.set(id, spec);
        titles.push(spec.label);
      }
    }
    for (const entry of community) {
      if ([...specs.values()].some(spec => spec.ref === refOf(entry))) continue;
      const panel = panelOf(entry);
      if (!panel || specs.has(panel.id) || [...specs.values()].some(spec => spec.panel === panel.id)) continue;
      const id = ownWindowId(panel.id);
      if (!id) {
        console.warn(`[panel-windows] ${refOf(entry)}: its panel has no window (its id is longer than a window's can be)`);
        continue;
      }
      const label = ownWindowName(panel.label || entry.id, panel.id, titles);
      titles.push(label);
      specs.set(id, { label, ref: refOf(entry), icon: iconOf(entry, panel), resident: false, keepsRunning: false, web: false, titleBar: panel.titleBar, community: true, panel: panel.id });
    }
    // A plugin's settings page: a window of its own for it ("<its name> settings"), opened from its card on
    // Settings → Plugins (extensions:open-settings), never on the taskbar's list of panels to open
    // (_panelWindowPanels). A sandboxed one's title as its panel's would be.
    for (const entry of framed) {
      const ref = refOf(entry);
      let settings = null;
      try { settings = frames.describeContributions(entry, _filesOf(entry)).find(item => item.surface === 'settings') || null; } catch { settings = null; }
      if (!settings) continue;
      const id = `settings:${ref.replace(':', '-')}`;
      if (id.length > 'settings:'.length + 64) continue;
      const community = entry.access === 'sandboxed';
      const name = `${String(entry.manifest?.displayName || settings.label || entry.id).slice(0, 48)} settings`;
      // Always a window of its own: never shown inside Settings instead, where another page's frames are.
      const label = community ? ownWindowName(name, entry.id, titles) : name;
      if (!label) continue;
      titles.push(label);
      specs.set(id, { label, ref, icon: null, resident: false, keepsRunning: false, web: false, titleBar: false, community, settingsOnly: true });
    }
    _panelSpecs = specs;
    return specs;
  }

  /**
   * The panel windows again, once a sandboxed plugin has started or
   * stopped while Atmos runs: one that started gets a window as it would have
   * at the start; one that stopped loses its window (closed). The desktop
   * window is told.
   */
  function _refreshPanelWindows() {
    _slotsChanged();
    if (!_panelSpecs || !_panelWindows) return;
    const previous = _panelSpecs;
    _panelSpecs = null;
    const specs = _panelWindowSpecs({ previous });
    for (const [id, spec] of previous) if (spec.community && !specs.has(id)) _panelWindows.quit(id);
    const ids = _panelWindowPanels();
    for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('panel-window:changed', ids);
  }

  /** A sandboxed plugin updated while Atmos runs, its title bar its own now (or Atmos's again): its window, if open, opens again with it. */
  function _reshapePanel(entry) {
    const found = _panelSpecs && [..._panelSpecs].find(([, spec]) => spec.community && !spec.settingsOnly && spec.ref === refOf(entry));
    const panel = found && _panelOf(entry);
    if (!panel || found[1].titleBar === panel.titleBar) return;
    const [id, spec] = found;
    spec.titleBar = panel.titleBar;
    if (!_panelWindows?.isOpen(id)) return;
    _panelWindows.quit(id);
    const until = Date.now() + 5000;
    const again = () => { if (!_panelWindows.isOpen(id)) _panelWindows.open(id); else if (Date.now() < until) setTimeout(again, 50); };
    again();
  }
  /** The window of a plugin's panel (its ref), or null: opened, or only whether there's one. */
  const _windowOfRef = ref => { const found = _panelWindows && [..._panelWindowSpecs()].find(([, spec]) => spec.ref === ref && !spec.settingsOnly); return found && _panelWindowRuns(found[1]) ? found[0] : null; };

  // The desktop window knows a panel's window by its panel's id (a sandboxed one's window id isn't it).
  const _panelWindowPanels = () => [..._panelWindowSpecs()].filter(([, spec]) => !spec.settingsOnly).map(([id, spec]) => spec.panel || id);
  function _panelWindowFor(panelId) {
    for (const [id, spec] of _panelWindowSpecs()) if ((spec.panel || id) === panelId) return id;
    return null;
  }

  /** A sandboxed plugin's panel window, while its plugin runs (its approval can be removed meanwhile: _stopNow). */
  function _panelWindowRuns(spec) {
    if (!spec?.community) return true;
    const entry = _framedEntries().find(item => refOf(item) === spec.ref);
    return !!entry && _isActive(entry);
  }

  // The desktop window: which of its panels open as windows, and opening one (activatePanelPlugin, rev/terminal).
  _page.handle('panel-window:list', [ROLE.desktop], () => (_panelWindows ? _panelWindowPanels() : []));
  _page.handle('panel-window:open', [ROLE.desktop], (_event, panel, options) => {
    if (panel === 'files') return _openFiles(typeof options?.path === 'string' ? options.path : null);
    const id = typeof panel === 'string' && _panelWindows ? _panelWindowFor(panel) : null;
    if (!id || !_panelWindowRuns(_panelWindowSpecs().get(id))) return false;
    return _panelWindows.open(id, { newTab: options?.newTab === true });
  });
  // A panel's window: its own title bar (what it shows, its buttons).
  _page.handle('panel-window:info', [ROLE.panel], event => {
    const info = _panelWindows?.infoFor(event) ?? null;
    return info ? { ...info, bootKeys: _bootKeys() } : null;
  });
  // A plugin's settings,
  // from its card on Settings → Extensions: the window for its settings alone (opened, or brought forward).
  // 'here' where Atmos has no windows of its own for them (Atmos as one window): Settings shows them on its card.
  _page.handle('extensions:open-settings', [ROLE.desktop], (_event, kind, id) => {
    if (!_panelWindows || typeof id !== 'string') return 'here';
    const ref = `${kind === 'service' ? 'service' : 'plugin'}:${id}`;
    const [windowId, spec] = [..._panelWindowSpecs()].find(([, item]) => item.ref === ref && item.settingsOnly) || [];
    if (!windowId || !_panelWindowRuns(spec)) return 'here';
    return _panelWindows.open(windowId) ? 'window' : 'here';
  });
  _page.handle('panel-window:control', [ROLE.panel], (event, action) => _panelWindows?.control(event, String(action)) ?? false);
  // Atmos's own keys pressed in a panel's window or one of the shell's
  // (window-keys.js): the desktop window acts as if they'd been pressed there.
  // Settings comes to the front with it; a boot frame's key goes where its
  // boot frame is (the desktop window relays it on).
  const _FORWARDED_KEYS = new Set(['command-bar']);
  _page.on('shell:shortcut', [ROLE.panel, ROLE.shell], (_event, id, code) => {
    let message = null;
    if (_FORWARDED_KEYS.has(id)) message = ['shortcut', { id }];
    else if (id === 'boot-key' && typeof code === 'string' && /^[A-Za-z0-9]{1,30}$/.test(code) && _bootKeys().includes(code)) message = ['boot-key', { code }];
    if (!message) return;
    for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('shell:message', ...message);
  });
  // The keys plugins' boot frames declared ("keys": ["Space"]), which a panel's window hands on too.
  let _bootKeyCodes = null;
  function _bootKeys() {
    if (_bootKeyCodes) return _bootKeyCodes;
    const codes = new Set();
    for (const entry of _framedEntries()) {
      try {
        for (const item of frames.describeContributions(entry, _filesOf(entry))) {
          if (item.surface === 'boot') for (const code of item.keys || []) if (typeof code === 'string' && /^[A-Za-z0-9]{1,30}$/.test(code)) codes.add(code);
        }
      } catch { /* none of its own */ }
    }
    _bootKeyCodes = [...codes];
    return _bootKeyCodes;
  }

  /**
   * The apps with windows now, for the taskbar: one hidden (closed, kept
   * running) keeps its entry, marked so; its menu quits it, or changes what
   * closing it does.
   */
  function _tellApps() {
    const list = _panelWindows ? _panelWindows.apps() : [];
    _shellCache.set('apps', { list });
    _toShell('apps', { list });
  }

  /** The windows' host made, with the shell's windows (shell-main.cjs): once, as Atmos starts. */
  function start() {
    // The panels with windows of their own (step 5).
    _panelWindows = createPanelWindowHost({
      BrowserWindow, roles: _roles, ROLE,
      preload: path.join(coreDir, 'preload.js'),
      fontDefaults: _fontDefaults,
      geometry: createPanelGeometry({ file: path.join(app.getPath('userData'), 'panel-windows.json') }),
      model: _windows(),
      hyprEval: _hyprEvalOk,
      // The screen above the taskbar, as Hyprland keeps it.
      area: _workArea,
      specs: () => _panelWindowSpecs(),
      // Settings' window (7b) is the desktop page's, adopted as it opens: placed as it maps too.
      adoptable: () => [[_SETTINGS_WINDOW, SURFACE_TITLES.settings]],
      // Full screen only just after a real click or key in that window (_windowActedAt, below).
      actedJustNow: _actedJustNow,
      bringForward: address => _shell()?.bringForward(address),
      minimise: address => _shell()?.minimise(address) ?? false,
      // What closing each one does, as you chose (the taskbar's menu): hide (it keeps running) or quit.
      closesFile: path.join(app.getPath('userData'), 'app-windows.json'),
      onApps: _tellApps,
      // Atmos Browser's: its input is Atmos's (its engine's), its pages closed before it goes.
      onWindow: (win, spec) => { if (spec.web) _web().addWindow(win); },
      closePages: contents => _web().closePages(contents),
      holdClose: contents => _holdClose(contents),
      resumeQuit: () => app.quit(),
      onClosed: (contents, id) => {
        _relay().windowGone(contents);
        // Files' picker closed by its own button: cancelled.
        if (id === _PICK_WINDOW) _filesMain.pickClosed(contents.id);
      },
      // Ctrl+R reloads what has the keyboard, as in the desktop window: the
      // panel's frame by itself (the Terminal's shell keeps it: history
      // search). F12, DevTools, as there.
      beforeInput: (win, event, input, id) => {
        if (input.type !== 'keyDown') return;
        if (input.key === 'F12' && (!app.isPackaged || process.argv.includes('--devtools'))) {
          win.webContents.isDevToolsOpened() ? win.webContents.closeDevTools() : win.webContents.openDevTools({ mode: 'detach' });
          return;
        }
        if (input.key !== 'r' || !input.control || input.alt || input.meta) return;
        if (id === 'terminal' && _terminalFocused.has(win.webContents.id)) return;
        event.preventDefault();
        const frame = [...win.webContents.mainFrame.frames].find(item => item.origin?.startsWith('atmos-ext://'));
        frame?.reload();
      },
      log: (id, args) => {
        const details = args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : null;
        console.log(`[panel:${id}]`, details ? details.message : args[2]);
      },
    });
    _opened(_panelWindows);
    app.on('before-quit', () => _panelWindows?.quitting());
    app.on('will-quit', () => _panelWindows?.stop());
    // The apps (Atmos Browser): running from the start, hidden until shown.
    _panelWindows.startResident();
  }

  return {
    start, specs: _panelWindowSpecs, panelFor: _panelWindowFor, runs: _panelWindowRuns,
    surfaceOf: _surfaceOf, panelOf: _panelOf, panelIconOf: _panelIconOf, iconData: _iconData, freshIcons: _freshPanelIcons, refresh: _refreshPanelWindows, reshape: _reshapePanel, windowOfRef: _windowOfRef,
  };
}

module.exports = { createPanelWindowsMain };
