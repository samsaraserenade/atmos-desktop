'use strict';
/**
 * The taskbar's flyouts in the main process: one opened, closed and given the keyboard, and each shell window the size of what it draws
 * (the launcher's and Alt+Tab's too). Where each stands is shell-host.cjs,
 * beside this; the page that draws them is core/pages/flyout.js.
 *
 *   createFlyoutsMain({ page, ROLE, shell, toShell, ... })
 *     page, ROLE          the gate every channel is registered through
 *     shell()             main.js's own, as it is now
 *     taskbarPanel, taskbarProgramName, taskbarNativeWindows, openSlotPopup   taskbar-main.cjs's
 *     clipboardHidden()   another flyout, or none: clipboard history isn't showing
 */
const { checkFlyout } = require('./shell-windows.cjs');

function createFlyoutsMain({
  page: _page, ROLE, shell: _shell, toShell: _toShell,
  taskbarPanel: _taskbarPanel, taskbarProgramName: _taskbarProgramName, taskbarNativeWindows: _taskbarNativeWindows, openSlotPopup: _openSlotPopup,
  clipboardHidden: _clipboardHidden,
}) {
  // Each shell window the size of what it draws (Hyprland blurs a window's
  // whole rectangle): its page says, the window follows.
  const _drawnSize = value => Number.isFinite(value) && value > 0 && value < 100000;
  // The command bar's window lost the keyboard as it opened: given it back (bar.js; shell-host.cjs refocusBar).
  _page.handle('bar:refocus', [ROLE.shell], () => _shell()?.refocusBar() ?? false);
  _page.handle('bar:size', [ROLE.shell], (_event, height, standing, tall) => (_drawnSize(height) ? _shell()?.barSize(height, standing, tall) ?? null : null));
  _page.handle('switcher:size', [ROLE.shell], (_event, size) => (_drawnSize(size?.width) && _drawnSize(size?.height) ? _shell()?.switcherResize(size) ?? null : null));
  // A taskbar flyout (an app's windows, its menu, a slot's panel): its own
  // window, the size of what it draws, above the taskbar's button, with the
  // keyboard while it's open. The taskbar asks; the flyout's page draws it.
  _page.handle('flyout:open', [ROLE.shell], (event, request) => {
    const flyout = checkFlyout(request);
    if (!flyout || !_shell()) return null;
    flyout.from = event.sender; // the taskbar it's above
    if (flyout.kind === 'slot') { _clipboardHidden(); if (_openSlotPopup(flyout)) return true; _toShell('flyout', { type: 'hide' }); return null; }
    // An app's menu: what it says is the main process's own. An Atmos app's
    // window: Quit. Nothing to say: no menu.
    if (flyout.kind === 'app') {
      const key = flyout.data.key;
      const panel = _taskbarPanel(key);
      const found = panel ? _panelWindows()?.apps().find(item => item.id === panel.id) : null;
      const label = found?.label || panel?.spec.label || _taskbarProgramName(key) || key.slice(6);
      // Another program's windows (not an Atmos app's: those have Quit): Close window, or Close all windows (6 Dec, the user).
      const windows = found ? 0 : _taskbarNativeWindows(key).length;
      if (!found && !windows) return null;
      flyout.data = {
        key, id: found?.id ?? null, label: String(label).slice(0, 120), windows,
      };
    }
    _clipboardHidden();
    _toShell('flyout', { type: 'show', kind: flyout.kind, data: flyout.data });
    return _shell().showFlyout(flyout);
  });
  // A taskbar flyout's window lost the keyboard as it opened: given it back (flyout.js; shell-host.cjs refocusFlyout).
  _page.handle('flyout:refocus', [ROLE.shell], () => _shell()?.refocusFlyout() ?? false);
  _page.handle('flyout:size', [ROLE.shell], (_event, size) => (_drawnSize(size?.width) && _drawnSize(size?.height) ? _shell()?.flyoutSize(size) ?? null : null));
  _page.handle('flyout:close', [ROLE.shell], (_event, focus) => {
    _clipboardHidden();
    _toShell('flyout', { type: 'hide' });
    return _shell()?.hideFlyout(focus === 'none' ? 'none' : 'back') ?? null;
  });
}

module.exports = { createFlyoutsMain };
