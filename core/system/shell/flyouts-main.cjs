'use strict';
/**
 * The taskbar's flyouts in the main process (moved out of main.js 29 Dec 2026,
 * as it was): one opened, closed and given the keyboard, the snap layouts
 * below a maximise button, and each shell window the size of what it draws
 * (the launcher's and Alt+Tab's too). Where each stands is shell-host.cjs,
 * beside this; the page that draws them is core/pages/flyout.js.
 *
 *   createFlyoutsMain({ page, ROLE, shell, windows, panelWindows, settingsWindow, toShell, hyprEval, ... })
 *     page, ROLE          the gate every channel is registered through
 *     shell(), windows(), panelWindows()   main.js's own, as they are now
 *     settingsWindow      Settings' window's id among the apps' windows
 *     taskbarPanel, taskbarProgramName, taskbarNativeWindows, openSlotPopup   taskbar-main.cjs's
 *     clipboardHidden()   another flyout, or none: clipboard history isn't showing
 *   → { snapLayoutsOfApp, snapLayoutsGone }   an app's window's, from the title bar the compositor draws; gone at once
 */
const { lua: hyprLua } = require('../windows/hypr.cjs');
const { checkFlyout, SNAP_LAYOUTS } = require('./shell-windows.cjs');

function createFlyoutsMain({
  page: _page, ROLE, shell: _shell, windows: _windows, panelWindows: _panelWindows, settingsWindow: _SETTINGS_WINDOW, toShell: _toShell, hyprEval: _hyprEval,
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
  // A taskbar flyout (the volume, the calendar, an app's windows): its own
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
  // Step 8: an Atmos window's snap layouts, just below its maximise button
  // while the pointer rests there (`button`: its place in the window; null as
  // the pointer leaves it). Shown for the window the button is in, as the
  // window model has it, read again first (it may have just been moved); a zone chosen there snaps that window (hyprland.lua
  // atmosSnap), never one the page names.
  const _buttonRect = box => (box && [box.x, box.y, box.width, box.height].every(n => Number.isFinite(n) && Math.abs(n) <= 100000) && box.width > 0 && box.height > 0 ? box : null);
  let _resting = 0; // which rest on a button is the last: one left meanwhile shows nothing
  async function _snapLayouts(window, button) {
    if (!_shell() || !window?.address) return false;
    const box = _buttonRect(button);
    const resting = ++_resting;
    if (!box) return _shell().snapLayoutsPointer('button', false);
    await _windows()?.resync();
    if (resting !== _resting || !_shell()) return false;
    window = _windows()?.list().find(item => item.address === window.address);
    if (!Array.isArray(window?.at)) return false;
    return _showSnapLayouts(window.address, { x: window.at[0] + box.x + box.width / 2, y: window.at[1] + box.y + box.height });
  }
  function _showSnapLayouts(address, anchor) {
    _resting += 1;
    const showing = _shell().state().flyout;
    if (showing.shown && showing.kind === 'snap' && showing.snapFor === address) return _shell().snapLayoutsPointer('button', true);
    _clipboardHidden();
    _toShell('flyout', { type: 'show', kind: 'snap', data: { layouts: SNAP_LAYOUTS } });
    return _shell().showSnapLayouts({ address, anchor });
  }
  // The same for an app's window, its title bar Atmos's (drawn by the compositor, through the control channel):
  // only a native window the window model has, the point on its screen (layout points) where the compositor says.
  function _snapLayoutsOfApp({ address, at, leave }) {
    if (!_shell() || !_windows()) return false;
    const window = _windows().list().find(item => item.address === address);
    if (!window || window.kind !== 'native') return false;
    if (leave) return _shell().snapLayoutsPointer('button', false);
    return _showSnapLayouts(address, at);
  }
  _page.handle('panel-window:snap-layouts', [ROLE.panel], (event, button) => _snapLayouts(_panelWindows()?.windowFor(event), button));
  _page.handle('surface-window:snap-layouts', [ROLE.desktop], (_event, kind, button) => (kind === 'settings' ? _snapLayouts(_panelWindows()?.windowOfId(_SETTINGS_WINDOW), button) : false));
  // A taskbar flyout's window lost the keyboard as it opened: given it back (flyout.js; shell-host.cjs refocusFlyout).
  _page.handle('flyout:refocus', [ROLE.shell], () => _shell()?.refocusFlyout() ?? false);
  _page.handle('flyout:snap-pointer', [ROLE.shell], (_event, inside) => _shell()?.snapLayoutsPointer('flyout', inside === true) ?? false);
  _page.handle('flyout:snap', [ROLE.shell], (_event, zone) => {
    const chosen = _shell()?.chooseSnap(typeof zone === 'string' ? zone : '');
    if (!chosen) return false;
    _toShell('flyout', { type: 'hide' });
    void _hyprEval(hyprLua.snapWindow(chosen.address, chosen.zone)).catch(() => {});
    return true;
  });
  _page.handle('flyout:size', [ROLE.shell], (_event, size) => (_drawnSize(size?.width) && _drawnSize(size?.height) ? _shell()?.flyoutSize(size) ?? null : null));
  _page.handle('flyout:close', [ROLE.shell], (_event, focus) => {
    _clipboardHidden();
    _toShell('flyout', { type: 'hide' });
    return _shell()?.hideFlyout(focus === 'none' ? 'none' : 'back') ?? null;
  });

  /** A window taken hold of: the layouts would stay where its button was. */
  function _snapLayoutsGone() {
    _resting += 1;
    return _shell()?.snapLayoutsGone() ?? false;
  }

  return { snapLayoutsOfApp: _snapLayoutsOfApp, snapLayoutsGone: _snapLayoutsGone };
}

module.exports = { createFlyoutsMain };
