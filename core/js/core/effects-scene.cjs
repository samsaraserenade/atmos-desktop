'use strict';
/**
 * What extensions' effects (SDK 1.12) are told of the screen, in the Atmos
 * session on Hyprland: where the apps' windows on the shown workspace are,
 * bottom to top, as rectangles in the effects' window (the work area: the
 * screen above the taskbar), each with an id of the
 * effects' own so they can follow one window as it moves (a number given
 * here, never its address, title, class or program), and whether they're
 * shown at all (not under a fullscreen window, not while the screen is
 * locked).
 *
 * Hyprland raises no event as a window moves or is resized, so while the
 * effects' window is open the main process asks hyprland.lua (hypr.cjs
 * effectsReport, atmosEffects.report): four times a second while nothing
 * moves, twenty while something does (a window dragged), and tells the
 * desktop page only what changed.
 *
 * A window's id is kept while it's away (another workspace, minimised) when
 * hyprland.lua says its stable id too (contract 7: Hyprland never gives it
 * to another window), so an effect finds it again as it comes back;
 * without one (an older hyprland.lua) the address is all there is, which a
 * new window can be given, so a gone window's id is forgotten at once.
 *
 *   readEffectsReport(answer) → { fullscreen, floor, workspace, windows: [{ address, stable, x, y, width, height }] } | null
 *   createEffectsWatch({ ask, tell, area })
 *     start() / stop()      asking, while the effects' window is open
 *     locked(on)            the screen locked or not (atmos-lock): not shown meanwhile
 *     scene()               the last told, for a frame just made
 *     stableOf(id)          the window's stable id (digits) for an effect's id, while it's known; else null
 */

const MAX_WINDOWS = 64;
const LIMIT = 100000;
const IDLE_MS = 250;
const MOVING_MS = 50;
const SETTLE_POLLS = 20; // polls with nothing changed before asking slowly again (a second at 50 ms)
const ADDRESS = /^(0x[0-9a-f]{1,16})(?::(\d{1,20}))?$/;
const AWAY_MS = 30 * 60 * 1000; // a window away this long (and its id) is forgotten
const MAX_KNOWN = 512;

/** `hyprctl eval`'s answer to effectsReport, or null when it isn't one (an older hyprland.lua, a stand-in's "ok"). */
function readEffectsReport(answer) {
  const said = /atmos-effects ([01]) (-?\d{1,6}) (?:w(-?\d{1,10}) )?([-\dxa-f,;:]*)/.exec(String(answer || ''));
  if (!said) return null;
  const windows = [];
  for (const part of said[4].split(';')) {
    if (!part || windows.length >= MAX_WINDOWS) continue;
    const fields = part.split(',');
    const named = fields.length === 5 && ADDRESS.exec(fields[0]);
    if (!named) continue;
    const numbers = fields.slice(1).map(Number);
    if (!numbers.every(Number.isInteger) || numbers.some(n => Math.abs(n) > LIMIT)) continue;
    const [x, y, width, height] = numbers;
    const stable = named[2] && named[2] !== '0' ? named[2].replace(/^0+/, '') : null;
    if (width > 0 && height > 0) windows.push({ address: named[1], stable, x, y, width, height });
  }
  const floor = Number(said[2]);
  const workspace = said[3] === undefined ? null : Number(said[3]);
  return { fullscreen: said[1] === '1', floor: floor >= 0 && floor <= LIMIT ? floor : null, workspace, windows };
}

function createEffectsWatch({ ask, tell, area = () => null, setTimer = setTimeout, clearTimer = clearTimeout, warn = console.warn, now = Date.now }) {
  let timer = null;
  let running = false;
  // Each start's own run of polls (18 Nov): a stop and a start while an ask was still out (the effects' window
  // closed and another opened) left that ask's poll going on beside the new one's, twice the asks from then on.
  let run = 0;
  let lockedNow = false;
  let report = { fullscreen: false, floor: null, workspace: null, windows: [] };
  let said = '';
  let warned = false;
  let still = 0;
  // Each window's id for the effects: a number of their own, never reused, never its address. By its
  // stable id when there is one ("s…", kept while it's away), else by its address ("a…").
  const ids = new Map();      // key -> { id, stable, seen }
  const byId = new Map();     // id -> key
  let nextId = 1;
  const keyOf = window => (window.stable ? `s${window.stable}` : `a${window.address}`);
  const idOf = window => {
    const key = keyOf(window);
    let known = ids.get(key);
    if (!known) {
      known = { id: nextId++, stable: window.stable || null, seen: now() };
      ids.set(key, known);
      byId.set(known.id, key);
    }
    return known.id;
  };
  const forget = key => { const known = ids.get(key); if (known) byId.delete(known.id); ids.delete(key); };

  /** The windows in the effects' window's own place (the work area), with their ids. */
  function scene() {
    const where = area() || { x: 0, y: 0, width: 0, height: 0 };
    const windows = report.windows.map(window => ({ id: idOf(window), x: window.x - where.x, y: window.y - where.y, width: window.width, height: window.height }));
    const floor = report.floor === null ? null : Math.min(report.floor - where.y, where.height || Infinity);
    return { shown: !report.fullscreen && !lockedNow, floor, workspace: report.workspace ?? null, windows };
  }
  /** Told if it changed; whether it did. */
  function say() {
    const now = scene();
    const text = JSON.stringify(now);
    if (text === said) return false;
    said = text;
    tell(now);
    return true;
  }
  async function poll(mine) {
    timer = null;
    if (!running || mine !== run) return;
    let changed = false;
    try {
      const read = readEffectsReport(await ask());
      if (!running || mine !== run) return; // stopped meanwhile: nothing told after a stop
      if (read) {
        report = read;
        warned = false;
        changed = say();
        // Gone windows: their ids forgotten (a new window never gets one back): at once when known by
        // the address alone, after a while away when by the stable id.
        const at = now();
        const present = new Set(read.windows.map(keyOf));
        for (const [key, known] of ids) {
          if (present.has(key)) known.seen = at;
          else if (key[0] === 'a' || at - known.seen > AWAY_MS) forget(key);
        }
        for (const key of ids.keys()) { if (ids.size <= MAX_KNOWN) break; if (!present.has(key)) forget(key); }
      }
    } catch (error) {
      if (!warned) { warned = true; warn(`[effects] couldn't read the windows: ${error.message}`); }
    }
    if (!running || mine !== run) return;
    still = changed ? 0 : still + 1;
    timer = setTimer(() => { void poll(mine); }, still < SETTLE_POLLS ? MOVING_MS : IDLE_MS);
    timer?.unref?.();
  }

  return {
    start() {
      if (running) return;
      running = true;
      still = SETTLE_POLLS;
      run += 1;
      void poll(run);
    },
    stop() {
      running = false;
      if (timer !== null) clearTimer(timer);
      timer = null;
      said = '';
    },
    // The work area changing (the taskbar hiding itself or not) is read at the next ask: said then in its coordinates.
    locked(on) { lockedNow = on === true; if (running) say(); },
    scene,
    stableOf(id) {
      const key = byId.get(id);
      return key ? ids.get(key)?.stable ?? null : null;
    },
  };
}

module.exports = { readEffectsReport, createEffectsWatch, IDLE_MS, MOVING_MS };
