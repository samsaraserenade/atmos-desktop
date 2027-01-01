'use strict';
/**
 * The desktop page's own child windows in the main process: Settings' window and the like, which the
 * desktop page opens and draws itself. Which there are, their sizes and their
 * options are core/system/shell/surface-windows.cjs.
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
const { SURFACE_TITLES, SURFACE_SIZES, surfaceWindowOptions } = require('./surface-windows.cjs');

function createSurfaceMain({
  electron, page: _page, roles: _roles, ROLE, isAppUrl: _isAppUrl, shell: _shell, panelWindows: _panelWindows, panels: _panels, web: _web,
  settingsWindow: _SETTINGS_WINDOW, fontDefaults: _fontDefaults,
}) {
  const { app } = electron;

  // Opened by the desktop page itself (window.open, the same renderer), which
  // draws them.
  // Allowed only by a name made up each run and given to the desktop window
  // alone, so no plugin frame can open one (Electron doesn't say which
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
    // Settings' is an app's window: placed, on the taskbar and in Alt+Tab as a panel's is.
    if (kind === 'settings') _panelWindows()?.adopt(_SETTINGS_WINDOW, win, { label: SURFACE_TITLES.settings, ref: null, icon: _panels.iconData(_SETTINGS_ICON), minWidth: SURFACE_SIZES.settings.minWidth, minHeight: SURFACE_SIZES.settings.minHeight });
    // The page that drew it reloaded: nothing's behind its buttons any more, so it goes (the new page opens its own).
    const orphaned = () => { if (!win.isDestroyed()) win.destroy(); };
    opener.once('did-navigate', orphaned);
    win.on('closed', () => {
      if (!opener.isDestroyed()) opener.off('did-navigate', orphaned);
      if (_surfaceWindows.get(kind) === win) _surfaceWindows.delete(kind);
    });
  }
  // Settings' window's buttons (Core's title bar, drawn by the desktop page in it), and bringing it forward when it's opened again.
  const { SETTINGS_ICON: _SETTINGS_ICON } = require('../../settings/settings-icon.mjs'); // the one copy
  _page.handle('surface-window:control', [ROLE.desktop], (_event, kind, action) => (kind === 'settings' && typeof action === 'string' ? _panelWindows()?.controlOf(_SETTINGS_WINDOW, action) ?? false : false));

  return { openChild: _surfaceChild, adopt: _adoptSurface, windows: _surfaceWindows, press: () => _surfacePress };
}

module.exports = { createSurfaceMain };
