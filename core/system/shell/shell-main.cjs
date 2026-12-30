'use strict';
/**
 * The shell starting (moved out of main.js 25 Dec 2026, as it was): the
 * taskbar, the launcher, Alt+Tab and the flyouts as windows of their own
 * (shell-host.cjs), and what starts with them. One that fails is noted
 * (shell-guard.cjs), and Atmos starts again with the taskbar in its window.
 *
 *   createShellMain({ electron, roles, ROLE, coreDir, ... })
 *     shellMode(), windows(), clipboard()   main.js's own, as they are now
 *     switcher, panels    switcher-main.cjs's and panel-windows-main.cjs's: started with it
 *     onScreens()         another screen's taskbar there, or gone
 *     opened(shell)       the shell's windows, once made
 *   → { start }
 */
const fs = require('fs');
const path = require('path');
const { createShellHost } = require('./shell-host.cjs');
const { lua: hyprLua } = require('../../js/core/hypr.cjs');
const { readDisplayConf, readMonitor } = require('../../js/core/display-scale.cjs');

function createShellMain({
  electron, roles: _roles, ROLE, coreDir, shellMode: _shellMode, windows: _windows, shellGuard: _shellGuard, shellCache: _shellCache, toShell: _toShell,
  relaunchAtmos: _relaunchAtmos, hyprEvalOften: _hyprEvalOften, hyprEvalOk: _hyprEvalOk, hyprMonitors: _hyprMonitors,
  fontDefaults: _fontDefaults, tellKeptSpace: _tellKeptSpace, tellTaskbarApps: _tellTaskbarApps, filesMain: _filesMain,
  clipboardHistory: _clipboardHistory, clipboard: _clipboard, clipboardHidden: _clipboardHidden, switcher: _switcher, panels: _panels, opened: _opened, onScreens = () => {},
}) {
  const { app, BrowserWindow } = electron;
  let _shell = null;

  function _startShell() {
    if (!_shellMode() || !_windows() || _shell) return;
    _shell = createShellHost({
      BrowserWindow, roles: _roles, ROLE,
      preload: path.join(coreDir, 'preload.js'),
      fontDefaults: _fontDefaults,
      model: _windows(),
      // A shell window failed: noted for this login, and Atmos starts again with the taskbar in its window.
      onFailure: (surface, why) => {
        _shellGuard.fail(`the ${surface} window: ${why}`);
        _relaunchAtmos();
        app.quit();
      },
      // The snap layouts flyout gone by itself (the pointer left it): its page emptied.
      onFlyoutGone: () => { _clipboardHidden(); _toShell('flyout', { type: 'hide' }); },
      // The launcher standing on the taskbar (or not): the taskbar draws no edge under it.
      onBarJoin: (join, onTaskbar, screen) => {
        _shellCache.set('bar-join', { join, onTaskbar, screen });
        _toShell('bar-join', { join, onTaskbar, screen });
        // The edge light along the launcher and the taskbar as one shape (the compositor's src/atmos/rim.cpp): what it shows, or nothing.
        void _hyprEvalOften(hyprLua.launcherShape(join)).catch(() => {});
      },
      onScreens,
      hyprEval: _hyprEvalOk,
      readScreen: async () => {
        const monitor = readMonitor((await _hyprMonitors()).stdout);
        return { id: monitor.id, others: monitor.others, width: Math.round(monitor.width / monitor.scale), height: Math.round(monitor.height / monitor.scale) };
      },
    });
    _opened(_shell);
    try { _shell.setAutohide(readDisplayConf(fs.readFileSync(path.join(app.getPath('userData'), 'display.conf'), 'utf8')).autohide); } catch { /* none saved */ }
    // The mark stays while they're on, and goes as Atmos quits as it should: a
    // crash at any point (Chromium ending Atmos in a shell window's frame) is
    // found at the next start, which gives way.
    app.on('will-quit', () => { _shell?.stop(); _shellGuard.stopped(); });
    _switcher.start();
    // Once the screen is known: the work area maximised windows fill (hyprland.lua atmosMax).
    void _shell.start(['taskbar', 'bar', 'switcher', 'flyout']).then(_tellKeptSpace);
    // Clipboard history (Super+V): watched from now on, while it's on.
    _clipboardHistory().start();
    app.on('will-quit', () => _clipboard()?.stop());
    // The panels with windows of their own (step 5).
    _panels.start();
    // Your order, for the taskbar as it starts.
    _tellTaskbarApps();
    // Files as the file chooser: its socket, while Files is on.
    void _filesMain.startPicker();
    app.on('will-quit', () => { void _filesMain.stopPicker(); });
  }

  return { start: _startShell };
}

module.exports = { createShellMain };
