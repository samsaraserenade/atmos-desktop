'use strict';
/**
 * The Ctrl+Alt+Delete screen in the main process (moved out of main.js 29 Dec
 * 2026, as it was): opened, put away, and what's chosen in it. The page that
 * draws it is core/js/shell/leave.js.
 *
 *   createLeaveMain({ electron, page, ROLE, shell, switcher, power, held })
 *     page, ROLE       the gate every channel is registered through
 *     shell()          the shell's windows (shell-host.cjs), as they are now
 *     switcher()       Alt+Tab (switcher-main.cjs)
 *     power(action), held(action)   power-main.cjs's
 *   → { open }         open(lit): the screen, `lit` the one lit (Lock)
 */
const fs = require('fs');
const path = require('path');
const { POWER_ACTIONS } = require('../../js/core/power.cjs');

function createLeaveMain({ electron, page: _page, ROLE, shell: _shell, switcher: _switcher, power: _power, held: _held }) {
  const { app } = electron;

  // The Ctrl+Alt+Delete screen (js/shell/leave.js; hyprland.lua atmosLeave), a window of the shell's over everything.
  // Made the first time it's asked for. Pressed again while it's open, or when nothing came of the first, the
  // compositor logs out by itself: nothing here has to work for that.
  const LEAVE_CLEAR_MS = 50; // leave.js: told, and cleared, two frames
  const _leavePages = new WeakSet();
  // What it's drawn on: the wallpaper's still the lock screen keeps (lock-look.cjs), sent when it isn't the one its page
  // has. The windows go behind it, so nothing of theirs is read through the icons.
  const _LEAVE_STILL = path.join(app.getPath('userData'), 'lock', 'wallpaper.jpg');
  let _leaveStill = { page: null, stamp: null };
  async function _leaveWallpaper(contents) {
    let stamp = 'none', still = null;
    try {
      const { mtimeMs, size } = await fs.promises.stat(_LEAVE_STILL);
      stamp = `${mtimeMs} ${size}`;
      if (_leaveStill.page !== contents || _leaveStill.stamp !== stamp) still = await fs.promises.readFile(_LEAVE_STILL);
    } catch { stamp = 'none'; still = null; } // no wallpaper: the plain workspace colour
    if (_leaveStill.page === contents && _leaveStill.stamp === stamp) return {};
    _leaveStill = { page: contents, stamp };
    return { still };
  }
  let _leaveOpening = false;
  const _toLeave = payload => { const contents = _shell()?.leave.contents(); if (contents) contents.send('shell:message', 'leave', payload); };
  _page.handle('leave:ready', [ROLE.shell], event => { _leavePages.add(event.sender); return true; });
  async function _openLeave(lit = 'lock') {
    // Without the shell's windows there's nowhere to draw it: what the key always did.
    if (!_shell()) { void _power('logout', { anyway: true }); return; }
    if (_leaveOpening || _shell().leave.shown()) return;
    _leaveOpening = true;
    try {
      _shell().leave.open();
      for (const until = Date.now() + 4000; Date.now() < until; await new Promise(resolve => setTimeout(resolve, 10))) {
        const contents = _shell()?.leave.contents();
        if (!contents || !_leavePages.has(contents) || !_shell().leave.ready()) continue;
        _switcher().cancel();
        const wallpaper = await _leaveWallpaper(contents);
        if (_shell()?.leave.show()) _toLeave({ type: 'show', lit, ...wallpaper });
        return;
      }
      console.warn('[leave] its window wasn\u2019t ready in 4 s: Ctrl+Alt+Delete again logs out');
    } finally { _leaveOpening = false; }
  }
  // The launcher's Power. Without the shell's windows it's nothing: only the key itself may log out for want of them.
  _page.handle('power:screen', [ROLE.desktop], () => { if (_shell()) void _openLeave(); });
  _page.handle('leave:closing', [ROLE.shell], () => { _shell()?.leave.letGo(); return true; });
  _page.handle('leave:close', [ROLE.shell], () => (_shell()?.leave.shown() ? _shell().leave.hide() : false));
  _page.handle('leave:choose', [ROLE.shell], async (_event, action) => {
    if (!_shell()?.leave.shown() || !POWER_ACTIONS.includes(action)) return { ok: false, error: 'Not now' };
    // Something would be lost: said here, and chosen again it's done.
    const held = _held(action);
    if (held) return { ok: false, error: held };
    // Shut down: this clears (its page), and the animation takes the desktop from there.
    if (action === 'shutdown') {
      _toLeave({ type: 'hide' });
      await new Promise(resolve => setTimeout(resolve, LEAVE_CLEAR_MS));
      _shell()?.leave.hide();
      return _power(action, { anyway: true });
    }
    // Locked, or asleep: away once the locker has the screen, so the desktop never shows between. Restarting and
    // logging out, it stays until the session goes from under it. One that failed says why, here.
    const answer = await _power(action, { anyway: true });
    if (answer.ok && (action === 'lock' || action === 'sleep')) { _toLeave({ type: 'hide' }); _shell()?.leave.hide(); }
    return answer;
  });

  return { open: _openLeave };
}

module.exports = { createLeaveMain };
