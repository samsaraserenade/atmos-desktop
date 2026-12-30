'use strict';
/**
 * Which windows are Atmos's own, told to hyprland.lua by address and role
 * (its `atmosWindows`; hypr.cjs registerAtmos, forgetAtmos), in the Atmos
 * session on Hyprland, with the shell's windows or without them.
 *
 * Lua gives Atmos's own windows what no app may have: kept in place, spared
 * by Super+Shift+Q, left be by maximise, snapping and Super+D. It used to
 * find them by class and title, which any app chooses: one titled "Atmos
 * Taskbar" with class atmos was pinned over everything, kept at the
 * taskbar's place and spared by Super+Shift+Q. Atmos knows its windows by its
 * own process (the window model, windows.cjs: kind 'atmos'), which no app
 * chooses; only then does a title say which of them a window is.
 *
 *   follow(list)   the window model's list: each of Atmos's own windows said
 *                  once with its role, each gone one forgotten (one eval)
 *   reloaded()     Hyprland read its config again (configreloaded) and lost
 *                  what it was told: all of it said again
 */
const { lua } = require('./hypr.cjs');
const { DESKTOP_TITLE, kindOf, surfaceOfTitle } = require('../../system/shell/shell-windows.cjs');

/** The role hyprland.lua knows one of Atmos's windows by, or null (a panel's, a pop-up, another program's). */
function roleOf(window, selfPid) {
  if (!window || window.kind !== 'atmos' || window.pid !== selfPid) return null;
  if (window.title === DESKTOP_TITLE) return 'desktop';
  const surface = surfaceOfTitle(window.title);
  return surface && kindOf(surface);
}

function createOwnWindows({ model, hyprEval, selfPid = process.pid, warn = console.warn }) {
  let told = new Map(); // address -> role, as hyprland.lua was last told

  function follow(list = model.list()) {
    const now = new Map();
    for (const window of list) {
      const role = roleOf(window, selfPid);
      if (role) now.set(window.address, role);
    }
    const lines = [];
    for (const address of told.keys()) if (!now.has(address)) lines.push(lua.forgetAtmos(address));
    for (const [address, role] of now) if (told.get(address) !== role) lines.push(lua.registerAtmos(address, role));
    told = now;
    if (!lines.length) return;
    // Not heard: all said again at the next change.
    void hyprEval(lines.join('; ')).catch(error => { told = new Map(); warn(`[own-windows] telling Hyprland failed: ${error.message}`); });
  }

  model.onChange(list => follow(list));

  return {
    follow,
    reloaded() {
      told = new Map();
      follow();
    },
  };
}

module.exports = { createOwnWindows, roleOf };
