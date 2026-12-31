'use strict';
/**
 * The desktop's page crashed (its process killed, out of memory, a driver's fault): Atmos and its windows are still
 * there, but the wallpaper and the desktop are gone until it's loaded again. So it is, at once; a page that keeps
 * crashing is waited for, longer each time up to a minute, never in a tight loop.
 *
 *   gone(reason)   Electron's render-process-gone reason; nothing for a page ended on purpose
 *
 * A minute without a crash, and the next one is the first again.
 */
const WAITS = [0, 2000, 10000, 60000];
const QUIET_MS = 60000;

function createPageRecovery({ reload, now = () => Date.now(), setTimer = setTimeout, warn = console.warn }) {
  let crashes = 0, loaded = -Infinity, waiting = false;
  return {
    gone(reason) {
      if (reason === 'clean-exit' || waiting) return;
      if (now() - loaded > QUIET_MS) crashes = 0;
      const wait = WAITS[Math.min(crashes++, WAITS.length - 1)];
      warn(`[main] the desktop's page stopped (${reason}): loading it again${wait ? ` in ${wait / 1000} s` : ''}`);
      waiting = true;
      setTimer(() => { waiting = false; loaded = now(); reload(); }, wait);
    },
  };
}

module.exports = { createPageRecovery };
