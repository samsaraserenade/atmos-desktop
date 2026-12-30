'use strict';
/**
 * Restarting Atmos, and the power commands, in the main process (moved out
 * of main.js 29 Dec 2026, as it was): lock, sleep, log out, restart and shut
 * down. What each one runs is core/js/core/power.cjs.
 *
 *   createPowerMain({ electron, page, ROLE, relaunchAtmos, noRestart, intro, leaving, say })
 *     page, ROLE        the gate every channel is registered through
 *     relaunchAtmos()   main.js's own: once it has quit, Atmos starts again
 *     noRestart()       and that taken back: quitting ends the session
 *     intro()           the shutdown animation (intro-main.cjs)
 *     leaving           what would be lost (leaving.cjs): asked before anything that ends the session
 *     say(text)         a line said over the taskbar; false when it can't be
 *   → { power, held }   power(action, { anyway }): one of power.cjs's POWER_ACTIONS, done, or { ok: false, error } saying
 *                       what would be lost; held(action): that alone, or null
 */
const fs = require('fs');
const path = require('path');
const { runPower } = require('../../js/core/power.cjs');

function createPowerMain({ electron, page: _page, ROLE, relaunchAtmos: _relaunchAtmos, noRestart: _noRestart, intro: _intro, leaving, say }) {
  const { app } = electron;

  _page.handle('extensions:restart', [ROLE.desktop], () => {
    const held = leaving.hold('restart-atmos', 'Restart again to do it anyway');
    if (held && say(held)) return;
    // quit() (not exit()) closes windows normally, so the renderer's unload
    // handlers flush pending saves and the window state is written.
    _relaunchAtmos();
    app.quit();
  });

  // The power commands (rev/lock, rev/sleep, rev/logout, rev/reboot,
  // rev/shutdown), in the Atmos session on Linux only (power.cjs). Log out is
  // quitting with 0, which ends the session; the others start a program and
  // leave the rest to the system (reboot and shutdown stop Atmos as they go).
  _page.handle('app:version', [ROLE.desktop], () => app.getVersion());
  const AGAIN = { reboot: 'Restart', shutdown: 'Shut down', logout: 'Log out' };
  const _held = action => (AGAIN[action] ? leaving.hold(action, `Choose ${AGAIN[action]} again to do it anyway`) : null);
  const _power = async (action, { anyway = false } = {}) => {
    const held = anyway ? null : _held(action);
    return held ? { ok: false, error: held } : _run(action);
  };
  const _run = action => runPower(action, {
    before: () => _intro().beforePower(),
    after: started => _intro().afterPower(started),
    exists: file => { try { return fs.statSync(file).isFile(); } catch { return false; } },
    spawn: (file, args) => {
      const child = require('child_process').spawn(file, args, { detached: true, stdio: 'ignore' });
      child.on('error', error => console.warn(`[power] ${file}: ${error.message}`));
      if (child.pid === undefined) throw new Error(`${path.basename(file)} couldn’t be started`);
      child.unref();
    },
    run: (file, args, { timeoutMs }) => new Promise(resolve => {
      let child, stderr = '', done = false;
      const finish = result => { if (!done) { done = true; clearTimeout(timer); resolve(result); } };
      const timer = setTimeout(() => { child?.stderr?.destroy(); child?.unref(); finish({ code: null, stderr, timedOut: true }); }, timeoutMs);
      try { child = require('child_process').spawn(file, args, { stdio: ['ignore', 'ignore', 'pipe'] }); }
      catch (error) { finish({ code: -1, stderr: error.message }); return; }
      child.stderr.setEncoding('utf8').on('data', chunk => { if (stderr.length < 4096) stderr += chunk; });
      child.on('error', error => finish({ code: -1, stderr: error.message }));
      child.on('close', code => finish({ code, stderr }));
    }),
    quit: () => { _noRestart(); app.quit(); },
  });
  _page.handle('power:run', [ROLE.desktop], (_event, action) => _power(action));

  return { power: _power, held: _held };
}

module.exports = { createPowerMain };
