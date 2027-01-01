'use strict';
/**
 * Sort Windows (the launcher's `sort`): your windows, however they lie, put side by side without overlapping, each
 * as near as can be to the shape and the place it had. No app is known by name: a window's own size says what it
 * wants. Every way of splitting the screen among them is tried, and the one that bends and moves them least is taken.
 * All stay in view while there's room to use them; only more than that wait beside the screen, on the canvas, those
 * longest unused first.
 *
 *   parseWindows(answer)   hyprland.lua atmosOrder.windows()'s line, as { area, gap, step, fine, windows }, or null
 *   planSettled(desk)      → { places: [{ address, x, y, width, height }], aside: how many beside the screen, settled }
 *   createOrder({ hyprEval, wait }) → { order, undo, toggle }, each resolving { ok, text }; toggle (Super+S): ordered, or in order already, undone
 *
 * Places and sizes include a window's title bar. hyprland.lua (atmosOrder) reads them and glides them there.
 */
const { lua: hyprLua } = require('../windows/hypr.cjs');

const MOST = 5;           // in view at once: every split of 5 is 26,880 layouts, of 6 nearly a million
// While another can wait beside, no window under this much of its width or height, unless it's still roomy: this much
// of the screen, and never less than so many pixels.
const LEAST_KEPT = 0.6;
const ROOMY = { width: 0.22, height: 0.4, leastWidth: 560, leastHeight: 380 };
const SMALLEST = { width: 200, height: 150 };
const FILL = 0.72;        // this much of the screen wanted, all of it given
const FILL_HEIGHT_OF_THREE = 0.5; // three or more: the full height sooner
const GLIDE_MS = 380;     // hyprland.lua's
const SCREEN_SHAPE = 0.4;
const LOST = 4;           // room lost counts this many times what room gained does: a browser cut short is no use, one with more is
const REFUSED = 24;       // this much larger than asked: the app takes no less

function parseWindows(answer) {
  const line = /atmos-order ([^\n]*)/.exec(String(answer))?.[1];
  if (!line) return null;
  const [head, ...rest] = line.trim().split(';').map(part => part.trim().split(' '));
  const numbers = head.map(Number);
  if (numbers.length !== 7 || !numbers.every(Number.isFinite)) return null;
  const [x, y, width, height, gap, step, fine] = numbers;
  const windows = rest.filter(part => part.length === 6).map(([address, ...values]) => {
    const [left, top, wide, high, playing] = values.map(Number);
    return { address, x: left, y: top, width: wide, height: high, playing: playing === 1 };
  }).filter(window => [window.x, window.y, window.width, window.height].every(Number.isFinite));
  return { area: { x, y, width, height }, gap, step, fine, windows };
}

/** Every order of `list`. */
function orders(list) {
  if (list.length < 2) return [list];
  return list.flatMap((item, index) => orders([...list.slice(0, index), ...list.slice(index + 1)]).map(rest => [item, ...rest]));
}
/** Every way to split `count` windows, in a row, into side by side and stacked: a window's index, or { across, one, other }. */
function splits(count, from = 0) {
  if (count === 1) return [from];
  const all = [];
  for (let first = 1; first < count; first += 1) {
    for (const one of splits(first, from)) {
      for (const other of splits(count - first, from + first)) all.push({ across: true, one, other }, { across: false, one, other });
    }
  }
  return all;
}

/** How far a side is from what it was, `now` from `was`. */
const bent = (now, was) => (now < was ? LOST : 1) * Math.log(now / was) ** 2;

/** The best layout of `windows` in view: { cost, places, cramped }, or null when none holds them. */
function bestLayout(windows, { frame, gap, step, fine, screen }, least) {
  const whole = value => Math.round(value / fine) * fine;
  // A length that ends a gap before a line, begun on one.
  const toLine = length => Math.max(step, Math.round((length + gap) / step) * step) - gap;
  const roomy = { width: Math.max(ROOMY.leastWidth, screen.width * ROOMY.width), height: Math.max(ROOMY.leastHeight, screen.height * ROOMY.height) };
  const areas = windows.map(window => window.width * window.height);
  const all = areas.reduce((sum, area) => sum + area, 0);
  const fillHeight = windows.length >= 3 ? FILL_HEIGHT_OF_THREE : FILL;
  // What a split would like to be: side by side, their widths together and their usual height; stacked, the other way.
  const natural = (node, order) => {
    if (typeof node === 'number') { const window = windows[order[node]]; return { width: window.width, height: window.height, count: 1 }; }
    const one = node.one.wish, other = node.other.wish, count = one.count + other.count;
    const usual = side => Math.exp((Math.log(one[side]) * one.count + Math.log(other[side]) * other.count) / count);
    return node.across ? { width: one.width + gap + other.width, height: usual('height'), count } : { width: usual('width'), height: one.height + gap + other.height, count };
  };
  const wish = (node, order) => {
    if (typeof node === 'number') return { at: order[node], wish: natural(node, order) };
    const made = { across: node.across, one: wish(node.one, order), other: wish(node.other, order) };
    made.wish = natural(made, order);
    return made;
  };
  const lay = (node, x, y, width, height, places) => {
    if (node.at !== undefined) { places[node.at] = { x, y, width, height }; return; }
    const side = node.across ? 'width' : 'height';
    const room = (node.across ? width : height) - gap;
    const first = whole(toLine(room * node.one.wish[side] / (node.one.wish[side] + node.other.wish[side])));
    if (node.across) { lay(node.one, x, y, first, height, places); lay(node.other, x + first + gap, y, room - first, height, places); }
    else { lay(node.one, x, y, width, first, places); lay(node.other, x, y + first + gap, width, room - first, places); }
  };
  const size = (wanted, full, fill) => (wanted >= full * fill ? full : Math.min(full, whole(toLine(wanted))));
  const shapes = splits(windows.length);
  let best = null;
  for (const order of orders(windows.map((_, index) => index))) {
    for (const shape of shapes) {
      const tree = wish(shape, order), places = [];
      const width = size(tree.wish.width, frame.width, FILL), height = size(tree.wish.height, frame.height, fillHeight);
      lay(tree, frame.x + Math.floor((frame.width - width) / 2 / step) * step, frame.y + Math.floor((frame.height - height) / 2 / step) * step, width, height, places);
      // Together, near the screen's own shape: two on a wide screen go side by side.
      let cost = SCREEN_SHAPE * Math.log(width / height * frame.height / frame.width) ** 2, cramped = false;
      for (let index = 0; index < windows.length && cost < (best?.cost ?? Infinity); index += 1) {
        const window = windows[index], place = places[index], kept = least.get(window.address) ?? SMALLEST;
        if (place.width < kept.width || place.height < kept.height) { cost = Infinity; break; }
        // Bent: more for the large, the one you're in, and one playing a video.
        const weight = 0.5 + areas[index] / all + (index === 0 ? 0.3 : 0) + (window.playing ? 0.7 : 0);
        cost += weight * (bent(place.width, window.width) + bent(place.height, window.height));
        // Moved.
        cost += 0.12 * Math.hypot(place.x + place.width / 2 - window.x - window.width / 2, place.y + place.height / 2 - window.y - window.height / 2) / screen.width;
        cramped ||= place.width < Math.min(window.width * LEAST_KEPT, roomy.width) || place.height < Math.min(window.height * LEAST_KEPT, roomy.height);
      }
      if (cost < (best?.cost ?? Infinity)) best = { cost, places, cramped };
    }
  }
  return best;
}

/** planOrder until the plan, ordered again, stays as it is (once more is nearly always none): so a second `order` moves nothing. */
function planSettled(desk, least) {
  let plan = planOrder(desk, least);
  for (let tries = 0; tries < 3 && !plan.settled; tries += 1) {
    const at = new Map(plan.places.map(place => [place.address, place]));
    const next = planOrder({ ...desk, windows: desk.windows.map(window => ({ ...window, ...at.get(window.address) })) }, least);
    if (next.settled) break;
    plan = { ...next, settled: false };
  }
  return plan;
}

/** Where each goes. `desk.windows`: most recently used first. `least`: address → the smallest an app has said it takes. */
function planOrder(desk, least = new Map()) {
  const { area, gap, step, fine, windows } = desk;
  // Those on the screen in order already, the rest beside it: left so, not one fetched back in.
  const shows = window => window.x < area.x + area.width && window.x + window.width > area.x && window.y < area.y + area.height && window.y + window.height > area.y;
  const here = windows.filter(shows);
  if (here.length && here.length < windows.length && !least.size) {
    const plan = planOrder({ ...desk, windows: here });
    if (plan.settled) return plan;
  }
  const down = value => Math.floor(value / fine) * fine;
  const frame = { x: area.x + gap, y: area.y + gap, width: down(area.width - gap) - gap, height: down(area.height - gap) - gap };
  // None wants more than the screen.
  const wanted = windows.map(window => ({ ...window, ...{ width: Math.min(window.width, frame.width), height: Math.min(window.height, frame.height) } }));
  const shown = wanted.slice(0, MOST), aside = windows.slice(MOST);
  let layout = null;
  while (shown.length) {
    layout = bestLayout(shown, { frame, gap, step, fine, screen: area }, least);
    if (layout && (!layout.cramped || shown.length <= 2)) break;
    if (shown.length === 1) break;
    aside.unshift(windows[shown.length - 1]);
    shown.pop();
  }
  const places = shown.map((window, index) => ({ address: window.address, ...(layout ? layout.places[index] : { x: frame.x, y: frame.y, width: windows[index].width, height: windows[index].height }) }));
  const steps = length => Math.ceil(length / step) * step;
  let x = frame.x + steps(area.width);
  for (const window of aside) {
    places.push({ address: window.address, x, y: frame.y, width: window.width, height: window.height });
    x += steps(window.width + gap);
  }
  const was = new Map(windows.map(window => [window.address, window]));
  const settled = places.every(place => ['x', 'y', 'width', 'height'].every(side => Math.abs(place[side] - was.get(place.address)[side]) <= 2));
  return { places, aside: aside.length, settled };
}

function createOrder({ hyprEval, wait = ms => new Promise(done => setTimeout(done, ms)) }) {
  const NOT_YET = { ok: false, text: 'Sort Windows is there from the next time you log in.' };
  async function read() {
    let answer = await hyprEval(hyprLua.orderRead());
    // Zoomed out: on its way back in, and read once it's there.
    if (/atmos-order zoomed/.test(answer)) { await wait(GLIDE_MS + 60); answer = await hyprEval(hyprLua.orderRead()); }
    if (/atmos-order (none|zoomed)/.test(answer)) return { windows: [], text: 'The windows can’t be read right now. Try again.' };
    return parseWindows(answer);
  }
  let busy = false;
  const alone = work => async () => {
    if (busy) return { ok: false, text: 'Still ordering them.' };
    busy = true;
    try { return await work(); } finally { busy = false; }
  };
  const order = async () => {
    const desk = await read();
    if (!desk) return NOT_YET;
    if (!desk.windows.length) return { ok: false, text: desk.text ?? 'No windows to order.' };
    let plan = planSettled(desk);
    if (plan.settled) { await hyprEval(hyprLua.orderKeep(plan.places)); return { ok: true, settled: true, text: 'Your windows are in order already.' }; }
    await hyprEval(hyprLua.orderGo(plan.places));
    await wait(GLIDE_MS + 150);
    // An app that wouldn't go so small lies over its neighbour: ordered again round the size it took.
    const now = new Map(((await read())?.windows ?? []).map(window => [window.address, window]));
    const least = new Map();
    for (const place of plan.places) {
      const window = now.get(place.address);
      if (window && (window.width > place.width + REFUSED || window.height > place.height + REFUSED)) {
        least.set(place.address, { width: window.width > place.width + REFUSED ? window.width : SMALLEST.width, height: window.height > place.height + REFUSED ? window.height : SMALLEST.height });
      }
    }
    if (least.size) {
      plan = planSettled({ ...desk, windows: desk.windows.filter(window => now.has(window.address)) }, least);
      await hyprEval(hyprLua.orderGo(plan.places, { again: true }));
    }
    return { ok: true, text: plan.aside ? `Windows in order, ${plan.aside} beside the screen.` : 'Windows in order.' };
  };
  const undo = async () => {
    const answer = await hyprEval(hyprLua.orderUndo());
    if (/atmos-order back/.test(answer)) return { ok: true, text: 'Windows back where they were.' };
    return /atmos-order none/.test(answer) ? { ok: false, text: 'Nothing to undo.' } : NOT_YET;
  };
  const toggle = async () => {
    const done = await order();
    return done.settled ? undo() : done;
  };
  return { order: alone(order), undo: alone(undo), toggle: alone(toggle) };
}

module.exports = { createOrder, planSettled, parseWindows };
