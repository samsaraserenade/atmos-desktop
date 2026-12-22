'use strict';
/**
 * Whether the hyprland.lua Hyprland runs this login is the one this Atmos
 * was made with. Hyprland reads its config once, at login; an update
 * installed since puts a new Atmos beside the old rules (or an old Atmos
 * beside new ones) until you log out, and the two can disagree: on 8 October
 * the sidebar stopped taking clicks. Checked as Atmos starts; on any difference Atmos keeps to its one
 * window (the taskbar in it), which needs nothing of the
 * rules, and says "log out to finish updating".
 *
 * The running config says what it is (hyprland.lua `atmosLua`): its contract
 * number, its path and a checksum of its text as it was read (32-bit
 * FNV-1a). Asked with one fixed line (hypr.cjs `luaReport`), which raises
 * it as an error so `hyprctl eval` hands it back. Compared with the contract
 * this Atmos keeps and with the file now at that path.
 */
const fs = require('fs');

/** What each side expects of the other; bumped with hyprland.lua's atmosLua.contract (2: snapping, step 8; 3: the snip's pointer hidden in the bind, its overlay window; 4: Atmos's own windows told by address, never found by title: atmosWindows, Security V8; 5: extensions' effects' window, which only the new rules keep from taking every click: atmos-effects, atmosEffects; 6: atmosEffects.report says each window's address; 7: and its stable id, for effects' art on it; 8: and the shown workspace's id, and windows Hyprland maximises; 9: a docked drawer's window, "dock", sent away for a fullscreen window and one glass with the taskbar; 10: no docked drawer any more, "dock" gone; 11: every window's corners told, atmosCorners; 12: the inspector's window, "inspector", and the window it's on marked, atmosInspect; 13: the inspector gone, 17 Dec; 14: the snap preview the compositor's, its window "snap" gone; 15: Ctrl+Alt+Delete's screen, atmosLeave). */
const HYPRLAND_LUA_CONTRACT = 15;

const INSTALLED_RULES = '/usr/share/atmos/hyprland.lua';
/** The contract a hyprland.lua's text names, or null. */
function contractIn(bytes) {
  const said = /^atmosLua\s*=\s*\{\s*contract\s*=\s*(\d{1,6})/m.exec(bytes ? String(bytes) : '');
  return said ? Number(said[1]) : null;
}

/** 32-bit FNV-1a over bytes, as hyprland.lua sums its own text. */
function fnv1a(bytes) {
  let sum = 2166136261;
  for (const byte of bytes) sum = Math.imul(sum ^ byte, 16777619) >>> 0;
  return sum;
}

/**
 * `hyprctl eval`'s answer to hypr.cjs `luaReport`: { contract, sum, path }
 * from a hyprland.lua that says it, { contract: 0 } from one that predates
 * it (no atmosLua), or null when it can't be told (not Hyprland's answer: a
 * stand-in's "ok", nothing at all).
 */
function readLuaReport(answer) {
  const text = String(answer || '').trim();
  // The path is the last thing said, so it may hold spaces (a checkout in "~/Atmos Public").
  const said = /atmos-lua (\d{1,6}) (\d{1,10}|-) (\/[^'"\n]{1,512}\.lua|-)/.exec(text);
  if (said) return { contract: Number(said[1]), sum: said[2] === '-' ? null : Number(said[2]), path: said[3] === '-' ? null : said[3] };
  // A hyprland.lua from before this check: no atmosLua to read (Lua: attempt to index a nil value).
  if (/^error:/.test(text) && /attempt to index a nil value/.test(text)) return { contract: 0, sum: null, path: null };
  return null;
}

/**
 * Whether they match: { ok: true } or { ok: false, why, package }. `package`:
 * the rules installed are older too, so logging out changes nothing; the new
 * package has to be installed (Atmos updates its AppImage itself, but the
 * rules and the compositor come with the package). `read(path)` gives the
 * file's bytes now (null if it can't be read). Nothing to go on (null
 * report): taken as a match, as before this check.
 */
function checkLuaReport(report, { contract = HYPRLAND_LUA_CONTRACT, read = path => { try { return fs.readFileSync(path); } catch { return null; } } } = {}) {
  if (!report) return { ok: true };
  if (report.contract !== contract) {
    const installed = contractIn(read(report.path || INSTALLED_RULES));
    return report.contract < contract
      ? { ok: false, why: 'Hyprland still runs the rules from before this update', package: installed !== null && installed < contract }
      : { ok: false, why: 'Hyprland runs rules newer than this Atmos', package: false };
  }
  if (report.path && report.sum !== null) {
    const now = read(report.path);
    if (now && fnv1a(now) !== report.sum) return { ok: false, why: `${report.path} changed since you logged in`, package: false };
  }
  return { ok: true };
}

module.exports = { HYPRLAND_LUA_CONTRACT, fnv1a, readLuaReport, checkLuaReport };
