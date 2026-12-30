'use strict';
/**
 * How Atmos looks, in the main process (moved out of main.js 25 Dec 2026, as
 * it was): the windows' blur, shadow, corners, title bars and edge light, told
 * to the compositor (window-look.cjs, edge-light-presets.cjs), the window
 * grid, the installed fonts (system-fonts.cjs), and light or dark for every
 * other app (app-look.cjs). The theme itself is the page's
 * (core/theme/appearance.js); what's kept for the next login is in
 * display.conf (core/system/devices/display-scale.cjs).
 *
 *   createAppearanceMain({ electron, page, roles, ROLE, runProgram, hyprEval, display, ... })
 *     page, roles, ROLE   the gate every channel is registered through
 *     shell(), shellMode(), windows(), panelWindows()   main.js's own, as they are now
 *   → { windowLook, appLook, fontDefaults, readFonts }   fontDefaults(): a window's generic families, once readFonts() has
 */
const path = require('path');
const { createDisplayScale } = require('../devices/display-scale.cjs');
const { createAppLook } = require('./app-look.cjs');
const { DEFAULT_EDGE_LIGHT_PRESET } = require('./edge-light-presets.cjs');
const { listSystemFonts, defaultFamilies } = require('./system-fonts.cjs');
const { createWindowLook } = require('./window-look.cjs');

function createAppearanceMain({
  electron, page: _page, roles: _roles, ROLE, runProgram: _runProgram, hyprEval: _hyprEval, display: _display,
  shell: _shell, shellMode: _shellMode, windows: _windows, panelWindows: _panelWindows, shellCache: _shellCache, settingsWindow: _SETTINGS_WINDOW,
}) {
  const { app, systemPreferences } = electron;

  // Atmos's light or dark and accent for every other app (app-look.cjs), written to gsettings as the theme
  // reaches the shell: at start and on each change, in the session only (the 'appearance' message is the shell's).
  const _appLook = createAppLook({ run: _runProgram });

  // Edge light (Settings → Desktop → Glass): windows' edges catch the pointer's light, drawn by the compositor too (rim.cpp).
  function _edgeLight() {
    try { return createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).edgeLight(); } catch { return false; }
  }
  // …and its style (Settings → Desktop → Glass → Edge light → Style): one of edge-light-presets.cjs's, saved in display.conf.
  function _edgeLightStyle() {
    try { return createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).edgeLightStyle(); } catch { return DEFAULT_EDGE_LIGHT_PRESET; }
  }
  _page.handle('display:set-edge-light-style', [ROLE.desktop], async (_event, id) => {
    try {
      const done = { ok: true, ...createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).setEdgeLightStyle(String(id)) };
      _windowLook.tellBars(_shellCache.get('appearance'));
      return done;
    } catch (error) { return { ok: false, error: error.message }; }
  });
  _page.handle('display:set-edge-light', [ROLE.desktop], async (_event, on) => {
    try {
      const done = { ok: true, ...createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).setEdgeLight(on === true) };
      _windowLook.tellBars(_shellCache.get('appearance'));
      return done;
    } catch (error) { return { ok: false, error: error.message }; }
  });
  // The window grid (Settings → Desktop → Windows): hyprland.lua told, then saved.
  _page.handle('display:set-window-grid', [ROLE.desktop], async (_event, points) => {
    try { return { ok: true, ...(await _display().setWindowGrid(points)) }; } catch (error) { return { ok: false, error: error.message }; }
  });

  // Window look and placement (window-look.cjs): blur, shadow, corners, title bars and the work area, told to the compositor.
  const _windowLook = createWindowLook({
    hyprEval: _hyprEval, isShell: _shellMode, screen: () => _shell()?.state().screen, windows: _windows, panels: _panelWindows,
    readAutohide: () => _display().autohide(),
    edgeLight: () => ({ on: _edgeLight(), style: _edgeLightStyle() }),
    still: () => systemPreferences.getAnimationSettings().prefersReducedMotion,
    // Ambient's: the wallpaper's colours across the screen, as the desktop page last sampled them (system/wallpaper/tone.js).
    tones: () => _shellCache.get('wallpaper-tone')?.grid ?? null,
    tellDesktopSquare: (panel, ...said) => { for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('surface-window:square', panel === _SETTINGS_WINDOW ? 'settings' : '', ...said); },
  });

  // Settings → Appearance → Font: the fonts installed, from fontconfig
  // (system-fonts.cjs), asked once.
  let _systemFonts = null;
  let _fontDefaults = {}; // the window's generic families (fontconfig's)
  _page.handle('fonts:system', [ROLE.desktop], () => {
    _systemFonts ??= listSystemFonts(_runProgram).catch(() => ({ defaultSans: null, fonts: [] }));
    return _systemFonts;
  });
  const readFonts = async () => { _fontDefaults = await defaultFamilies(_runProgram).catch(() => ({})); };

  return { windowLook: _windowLook, appLook: _appLook, fontDefaults: () => _fontDefaults, readFonts };
}

module.exports = { createAppearanceMain };
