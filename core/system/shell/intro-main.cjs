'use strict';
/**
 * The shutdown animation in the main process (moved out of main.js 25 Dec
 * 2026, as it was). The page that draws it is core/js/shell/intro.js.
 *
 *   createIntroMain({ page, ROLE, shell, shellCache, toShell })
 *     page, ROLE          the gate every channel is registered through
 *     shell()             the shell's windows (shell-host.cjs), as they are now
 *   → { beforePower, afterPower }   around a power command (power.cjs)
 */

function createIntroMain({ page: _page, ROLE, shell: _shell, shellCache: _shellCache, toShell: _toShell }) {
  // The shutdown animation (js/shell/intro.js): the taskbar's window over the whole screen while it plays. A shutdown
  // waits for it, not for long, and it stays on the mark while the session ends under it. rev/intro: a preview, which
  // comes back. Whatever happens in its page, the screen is given back: never a dark screen.
  const INTRO_PREVIEW_MS = 14000, INTRO_OUT_MS = 8000, INTRO_OUT_GOING_MS = 45000;
  let _introTimer = null;
  let _introOut = null; // a shutdown waiting for it
  const _introStats = stats => { if (stats) console.log(`[intro] played: ${stats.frames} frames, the slowest ${stats.slowest} ms, ${stats.slow} slower than 34 ms`); };
  function _endIntro() {
    clearTimeout(_introTimer);
    _introTimer = null;
    const running = _shellCache.delete('intro');
    _shell()?.taskbar({ fill: false });
    if (running) _toShell('intro', { stop: true });
  }
  function _introGiveBackAfter(ms) {
    clearTimeout(_introTimer);
    _introTimer = setTimeout(() => { console.warn('[intro] still here: the desktop given back'); _endIntro(); }, ms);
  }
  function _playIntro(run) {
    const say = { play: true, run };
    _shellCache.set('intro', say);
    _toShell('intro', say);
    // After the page's told, so its taskbar stays at the bottom as its window grows.
    _shell().taskbar({ fill: true });
  }
  /** Before a shutdown (power.cjs): resolves when the animation's on the splash, or it's taken too long: the power command never depends on it. */
  function _outBeforePower() {
    return new Promise(resolve => {
      if (!_shell() || _shellCache.has('intro')) { resolve(); return; }
      _introOut = resolve;
      _introTimer = setTimeout(() => { console.warn('[intro] didn\u2019t reach the splash: going on'); _introOut = null; resolve(); }, INTRO_OUT_MS);
      _playIntro('out');
    });
  }
  /** The power command's been asked of the system: if that worked, this stays until the session ends; if not, or it's refused later, the desktop's back. */
  function _outAfterPower(started) {
    if (!_shellCache.has('intro')) return;
    if (started) _introGiveBackAfter(INTRO_OUT_GOING_MS);
    else _endIntro();
  }
  _page.handle('shell:intro', [ROLE.desktop], () => {
    if (!_shell() || _shellCache.has('intro')) return false;
    _introGiveBackAfter(INTRO_PREVIEW_MS);
    _playIntro('preview');
    return true;
  });
  _page.handle('taskbar:intro-at-splash', [ROLE.shell], (_event, stats) => {
    _introStats(stats);
    clearTimeout(_introTimer);
    const resolve = _introOut;
    _introOut = null;
    resolve?.();
  });
  _page.handle('taskbar:intro-done', [ROLE.shell], (_event, stats) => {
    _introStats(stats);
    _shellCache.delete('intro');
    _endIntro();
  });

  return { beforePower: _outBeforePower, afterPower: _outAfterPower };
}

module.exports = { createIntroMain };
