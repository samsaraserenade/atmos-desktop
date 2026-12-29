'use strict';
/**
 * The desktop page's own child windows in the main process (moved out of
 * main.js 29 Dec 2026, as it was): Settings' window and the like, which the
 * desktop page opens and draws itself. Which there are, their sizes and their
 * options are core/js/core/surface-windows.cjs.
 *
 *   createSurfaceMain({ electron, page, roles, ROLE, isAppUrl, shell, panelWindows, panels, web, settingsWindow, fontDefaults })
 *     page, roles, ROLE   the gate every channel is registered through
 *     shell(), panelWindows(), web(), fontDefaults()   main.js's own, as they are now
 *     panels              panel-windows-main.cjs's: Settings' icon
 *     settingsWindow      Settings' window's id among the apps' windows
 *   → { openChild, adopt, windows, press }
 *     openChild, adopt    a window the page asks for (its options, or null), and one made
 *     windows, press()    those open now (kind -> BrowserWindow), and the last mouse press in one
 */
const { SURFACE_TITLES, SURFACE_SIZES, surfaceWindowOptions } = require('../../js/core/surface-windows.cjs');

function createSurfaceMain({
  electron, page: _page, roles: _roles, ROLE, isAppUrl: _isAppUrl, shell: _shell, panelWindows: _panelWindows, panels: _panels, web: _web,
  settingsWindow: _SETTINGS_WINDOW, fontDefaults: _fontDefaults,
}) {
  const { app } = electron;

  // Opened by the desktop page itself (window.open, the same renderer), which
  // draws them.
  // Allowed only by a name made up each run and given to the desktop window
  // alone, so no extension frame can open one (Electron doesn't say which
  // frame opened a window); with no role of their own, they can't ask the main
  // process for anything. Their input counts as Atmos's window's (a link
  // opened just after).
  const _surfaceNames = Object.fromEntries(Object.keys(SURFACE_TITLES).map(kind => [kind, `atmos-${kind}-${require('crypto').randomBytes(16).toString('hex')}`]));
  const _surfaceWindows = new Map(); // kind -> BrowserWindow
  let _surfacePress = null;          // { kind, x, y, at }: the last mouse-button press in one
  let _surfacesClosing = false;
  app.on('before-quit', () => { _surfacesClosing = true; });
  const _surfaceKind = frameName => Object.keys(_surfaceNames).find(kind => _surfaceNames[kind] === frameName) || null;
  _page.on('surface-window:name', [ROLE.desktop], (event, kind) => {
    event.returnValue = _shell() && typeof kind === 'string' && Object.hasOwn(_surfaceNames, kind) ? _surfaceNames[kind] : null;
  });
  /** The window.open of a child window (app-navigation.cjs openChild): its options, or null (refused). */
  function _surfaceChild(contents, details) {
    const kind = _surfaceKind(details?.frameName);
    if (!kind || _surfacesClosing || details.url !== 'about:blank' || !_shell()) return null;
    if (_roles.ofContents(contents, _isAppUrl)?.role !== ROLE.desktop) return null;
    return surfaceWindowOptions(kind, { fontDefaults: _fontDefaults() });
  }
  /** A child window made (did-create-window): the shell's to place, its input Atmos's. */
  function _adoptSurface(opener, win, frameName) {
    const kind = _surfaceKind(frameName);
    if (!kind || _roles.ofContents(opener, _isAppUrl)?.role !== ROLE.desktop) return;
    _surfaceWindows.set(kind, win);
    win.setTitle(SURFACE_TITLES[kind]);
    win.on('page-title-updated', event => event.preventDefault());
    _web().addWindow(win);
    win.webContents.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type === 'mouseDown') _surfacePress = { kind, x: mouse.x, y: mouse.y, at: Date.now() };
    });
    // Settings' is an app's window (7b): placed, on the taskbar and in Alt+Tab as a panel's is.
    if (kind === 'settings') _panelWindows()?.adopt(_SETTINGS_WINDOW, win, { label: SURFACE_TITLES.settings, ref: null, icon: _panels.iconData(_SETTINGS_ICON), minWidth: SURFACE_SIZES.settings.minWidth, minHeight: SURFACE_SIZES.settings.minHeight });
    win.on('closed', () => { if (_surfaceWindows.get(kind) === win) _surfaceWindows.delete(kind); });
  }
  // Settings' window's buttons (Core's title bar, drawn by the desktop page in it), and bringing it forward when it's opened again.
  const _SETTINGS_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  _page.handle('surface-window:control', [ROLE.desktop], (_event, kind, action) => (kind === 'settings' && typeof action === 'string' ? _panelWindows()?.controlOf(_SETTINGS_WINDOW, action) ?? false : false));

  return { openChild: _surfaceChild, adopt: _adoptSurface, windows: _surfaceWindows, press: () => _surfacePress };
}

module.exports = { createSurfaceMain };
