'use strict';
/**
 * The lock screen in the main process (moved out of main.js 25 Dec 2026, as
 * it was): its look, kept for it (lock-look.cjs, sent by lock-look.js), and
 * whether the screen is locked. The lock itself is a program of its own,
 * linux/programs/atmos-lock, so nothing here can open it.
 *
 *   createLockMain({ electron, page, ROLE, hyprEval, runProgram, onChange })
 *     page, ROLE   the gate every channel is registered through
 *     onChange()   the screen locked or unlocked
 *   → { locked, set, tellPaused }
 */
const path = require('path');
const { lua: hyprLua } = require('../../js/core/hypr.cjs');
const { createLockLook } = require('./lock-look.cjs');

function createLockMain({ electron, page: _page, ROLE, hyprEval: _hyprEvalOften, runProgram: _runProgram, onChange: _onChange }) {
  const { app } = electron;

  // The lock screen's look (lock-look.cjs): the theme's colours, font and corners
  // and a still of the wallpaper, sent by Atmos's page as they change, kept in
  // lock/ for linux/programs/atmos-lock to read at Super+L and when the computer starts.
  // In the Atmos session only: elsewhere false, and the page stops sending.
  const _lockLook = createLockLook({ folder: path.join(app.getPath('userData'), 'lock') });
  _page.handle('lock:look', [ROLE.desktop], (_event, look) => _lockLook.save(look));

  let _screenLocked = false;
  let _lockWatch = null;
  // hyprland.lua's timers (the shell's 50 ms and 20 ms) stopped while locked;
  // told unlocked as Atmos starts too, in case a lock ended while it wasn't running.
  function _tellShellPaused() {
    if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) return;
    void _hyprEvalOften(hyprLua.shellPaused(_screenLocked)).catch(() => {});
  }
  /** The screen locked or unlocked (atmos-lock says so); while locked, the locker looked for every 5 s, in case "unlocked" never comes. */
  function _setScreenLocked(locked) {
    _screenLocked = locked === true;
    _tellShellPaused();
    clearInterval(_lockWatch);
    _lockWatch = null;
    if (_screenLocked) {
      _lockWatch = setInterval(() => {
        void _runProgram('/usr/bin/pgrep', ['-xu', String(process.getuid?.() ?? ''), 'hyprlock']).then(result => {
          if (result.code === 1 && _screenLocked) _setScreenLocked(false);
        }).catch(() => {});
      }, 5000);
    }
    _onChange();
  }

  return { locked: () => _screenLocked, set: _setScreenLocked, tellPaused: _tellShellPaused };
}

module.exports = { createLockMain };
