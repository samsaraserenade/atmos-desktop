'use strict';
/**
 * The installed apps in the main process (moved out of main.js 29 Dec 2026,
 * as it was): the list of them, and starting one. How they're read is
 * core/js/core/desktop-entries.cjs.
 *
 *   createAppsMain({ page, ROLE, hyprEval })
 *     page, ROLE   the gate every channel is registered through
 *     hyprEval     a line of Lua run by Hyprland (main.js's own)
 *   → { catalog, launch }   catalog() is the list, made when it's first asked for
 */
const { createAppCatalog } = require('../../js/core/desktop-entries.cjs');
const { lua: hyprLua } = require('../../js/core/hypr.cjs');

function createAppsMain({ page: _page, ROLE, hyprEval: _hyprEval }) {
  // The installed apps, for the command bar: typed by name, started by Core
  // only (no extension reaches these). On Hyprland, Hyprland starts them
  // (gtk-launch, hypr.cjs launchApp): Hyprland's child, so it outlives Atmos,
  // placed by its rules (floating; a game on workspace 3). Elsewhere on Linux, a
  // detached gtk-launch.
  let _apps = null;
  const _appCatalog = () => (_apps ??= createAppCatalog());
  _page.handle('apps:list', [ROLE.desktop], () => _appCatalog().list());
  _page.handle('apps:launch', [ROLE.desktop], (_event, id) => _launchApp(id));
  /** An installed app started: { ok } or { ok: false, error }. The command bar's, and a pinned app's on the taskbar. */
  async function _launchApp(id) {
    if (!_appCatalog().has(id)) return { ok: false, error: 'That app isn\u2019t installed' };
    if (process.env.HYPRLAND_INSTANCE_SIGNATURE) {
      try {
        const answer = await _hyprEval(hyprLua.launchApp(id));
        return answer === 'ok' ? { ok: true } : { ok: false, error: answer || 'Hyprland didn\u2019t start it' };
      } catch (error) {
        return { ok: false, error: error.message || 'Hyprland didn\u2019t start it' };
      }
    }
    // Started, or why not: a missing gtk-launch (Debian's libgtk-3-bin) comes
    // as an 'error' event after spawn returns, never a throw.
    return new Promise(resolve => {
      try {
        const { spawn } = require('child_process');
        const child = spawn('/usr/bin/gtk-launch', [id], { detached: true, stdio: 'ignore' });
        child.once('error', error => resolve({ ok: false, error: error.code === 'ENOENT' ? 'gtk-launch isn\u2019t installed' : error.message }));
        child.once('spawn', () => { child.unref(); resolve({ ok: true }); });
      } catch (error) {
        resolve({ ok: false, error: error.message });
      }
    });
  }

  return { catalog: _appCatalog, launch: _launchApp };
}

module.exports = { createAppsMain };
