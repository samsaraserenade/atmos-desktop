'use strict';
/**
 * The taskbar's slots, by its right end or where you drag them (22 December 2026): each a
 * plugin's. It declares one ("contributes.taskbar", SDK 1.26) and its
 * frame says what it shows (atmos.taskbar.set); Atmos draws it
 * (taskbar-tray.js drawSlot). Two come with Atmos (plugins/clock and
 * plugins/now-playing). One that's a slot and nothing else (`own`) is there
 * while its plugin is switched on; an app's, once you turn on "Show on
 * the taskbar" on its page in Settings → Plugins.
 *
 * A slot is known by its plugin's ref ('plugin:weather'). What's on, in
 * order, is kept in `file` (taskbar-slots.json in Atmos's data folder):
 * { format: 2, on: [key], sides: { key: 'left' | 'centre' }, screens: { key: name } } (not in `sides`: at the right;
 * not in `screens`, or that one unplugged: on the main screen's taskbar)
 *
 * What a slot says is data, never markup: `text`, a smaller `sub` under it,
 * `title` what a screen reader says, `image` a small picture after them (a song's
 * cover), `dim` for what's there but resting, `tone` ('up' or 'down') the smaller
 * line in the theme's gain or loss colour. The taskbar is told at once, but
 * at most every TELL_MS however often it's said.
 *
 * `whenCaptured`: what it shows instead (null: nothing) in a screenshot and
 * while the screen is recorded (capture(true)): a balance stays out of them.
 * Swapped here, so it never waits for a plugin.
 */
const fs = require('fs');
const path = require('path');

const RECORDER = 'record'; // Atmos's own mark while the screen is recorded (taskbar-tray.js): placed as the slots are, never turned off
const APPS = 'apps'; // the open apps' icons, together: a place as the slots have, never turned off
const NOTICE = 'notice'; // a notification, while there is one (notifications.cjs): placed as the slots are, switched off in Settings → Desktop
const OWN = Object.freeze([APPS, RECORDER, NOTICE]);
const FROM_THE_START = Object.freeze([NOTICE, RECORDER, 'plugin:now-playing', 'plugin:clock']); // their order
const SLOT_KEY = /^(plugin|service):[a-z0-9][a-z0-9-]{0,63}$/;
const SIDES = Object.freeze(['left', 'centre', 'right']);
const MAX_ON = 32;
const TELL_MS = 250;
const LIMITS = Object.freeze({ text: 32, sub: 32, title: 200, read: 90 });

const IMAGE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/, MAX_IMAGE = 96 * 1024;
const imageOf = value => (typeof value === 'string' && value.length <= MAX_IMAGE && IMAGE.test(value) ? value : null);

const ICON = /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/, MAX_ICON = 512 * 1024;
const iconOf = value => (typeof value === 'string' && value.length <= MAX_ICON && ICON.test(value) ? value : null);

const isSlotKey = key => typeof key === 'string' && SLOT_KEY.test(key);

/** One line of plain text, cut with an ellipsis: no control characters, nor the ones that turn text around. */
function line(value, max) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const plain = String(value).slice(0, max * 8).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  const letters = [...plain];
  return letters.length > max ? `${letters.slice(0, max - 1).join('').trimEnd()}…` : plain;
}

/** What a slot shows, cleaned: { text, sub, title, image, dim } and `tone` where it has one, or null for nothing (its slot is then not drawn). */
function cleanSlot(value) {
  if (!value || typeof value !== 'object') return null;
  const text = line(value.text, LIMITS.text), sub = line(value.sub, LIMITS.sub);
  return text || sub ? { text, sub, title: line(value.title, LIMITS.title), image: imageOf(value.image), dim: value.dim === true, ...((value.tone === 'up' || value.tone === 'down') && { tone: value.tone }) } : null;
}

function keysOf(list) {
  const out = [];
  for (const key of Array.isArray(list) ? list : []) if ((isSlotKey(key) || OWN.includes(key)) && !out.includes(key) && out.length < MAX_ON) out.push(key);
  return out;
}

/**
 * `known()`: the slots there are now, [{ key, label, icon, opens, popup, click, own, on }]
 * (those of the plugins running; `on`, for an `own` one: switched on); `tell(list)`: the taskbar's
 * new list; `screens()`: the other screens with a taskbar, by name; `centred()`: whether the apps were centred before their place was kept here (display.conf's, until 23 Dec 2026).
 */
function createTaskbarSlots({ file, known, tell, screens = () => [], centred = () => false, fsImpl = fs, timers = { setTimeout, clearTimeout }, now = Date.now } = {}) {
  let on = [...FROM_THE_START];
  const sides = new Map(); // key -> 'left' or 'centre'
  const put = (key, side) => { if (side === 'right') sides.delete(key); else if (SIDES.includes(side)) sides.set(key, side); };
  const elsewhere = new Map(); // key -> another screen than the main one, by name
  const isScreen = name => typeof name === 'string' && name.length > 0 && name.length <= 64;
  try {
    const saved = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    if (saved?.format === 2 && Array.isArray(saved.on)) {
      on = keysOf(saved.on);
      for (const key of [RECORDER, NOTICE]) if (!on.includes(key)) on.unshift(key);
      for (const key of on) if (saved.sides && Object.hasOwn(saved.sides, key)) put(key, saved.sides[key]);
      for (const key of on) if (saved.screens && Object.hasOwn(saved.screens, key) && isScreen(saved.screens[key])) elsewhere.set(key, saved.screens[key]);
    }
  } catch { /* none kept: Atmos's own */ }
  const said = new Map(); // key -> what it shows
  const instead = new Map(); // key -> what it shows in a picture of the screen (null: nothing), where it says so
  let captured = false;
  let notice = null; // the notification there is: { icon, shows }
  let timer = null, last = null, toldAt = -Infinity;

  function save() {
    try {
      fsImpl.mkdirSync(path.dirname(file), { recursive: true });
      fsImpl.writeFileSync(`${file}.tmp`, JSON.stringify({ format: 2, on, sides: Object.fromEntries(sides), ...(elsewhere.size && { screens: Object.fromEntries(elsewhere) }) }));
      fsImpl.renameSync(`${file}.tmp`, file);
    } catch { /* kept for this run */ }
  }

  // No place kept for the apps yet: at the left, or centred as they were.
  if (!on.includes(APPS)) {
    on.unshift(APPS);
    sides.set(APPS, centred() ? 'centre' : 'left');
    if (sides.get(APPS) === 'centre') save();
  }

  /** New ones, at the left of the others (Atmos's own, where they're first, stay so). */
  const add = keys => { let at = 0; while (OWN.includes(on[at])) at++; on = [...on.slice(0, at), ...keys, ...on.slice(at)]; };

  /** A plugin that's a slot and nothing else is on the taskbar while it's switched on: new, at the left. */
  function adopt() {
    const fresh = known().filter(slot => slot.own && slot.on && !on.includes(slot.key)).map(slot => slot.key);
    if (fresh.length) add(fresh.slice(0, Math.max(0, MAX_ON - on.length)));
  }

  /**
   * What the taskbar draws, in order: [{ key, label, icon, opens, popup, click, side, screen, shows }]
   * (`screen`: another than the main one, where it's there; `shows` null: nothing to show now; Atmos's own among them, the apps' and the recorder's their places alone). A plugin that isn't running, or is off, is passed over, its place kept.
   */
  function drawn() {
    adopt();
    const slots = new Map(known().filter(slot => !slot.own || slot.on).map(({ own, on: _on, ...slot }) => [slot.key, slot]));
    for (const key of OWN) slots.set(key, { key });
    if (notice) slots.set(NOTICE, { key: NOTICE, label: 'Notification', icon: notice.icon, opens: true, popup: false, click: true });
    const there = screens();
    const showing = key => (key === NOTICE ? notice?.shows : captured && instead.has(key) ? instead.get(key) : said.get(key)) ?? null;
    return on.filter(key => slots.has(key)).map(key => ({ ...slots.get(key), side: sides.get(key) ?? 'right', ...(there.includes(elsewhere.get(key)) && { screen: elsewhere.get(key) }), shows: showing(key) }));
  }

  /** The taskbar told now, if what it draws changed. */
  function refresh() {
    timers.clearTimeout(timer);
    timer = null;
    const running = new Set(known().map(slot => slot.key));
    for (const key of [...said.keys()]) if (!running.has(key)) { said.delete(key); instead.delete(key); }
    const list = drawn(), json = JSON.stringify(list);
    if (json === last) return;
    last = json;
    toldAt = now();
    tell(list);
  }

  return {
    drawn,
    refresh,
    /** Whether an app's is on the taskbar (its own page in Settings). */
    isOn: key => on.includes(key),
    /** What a plugin's slot shows from now on (null: nothing). False if it has no slot. */
    say(key, value) {
      if (!known().some(slot => slot.key === key)) return false;
      const shows = cleanSlot(value);
      if (shows) said.set(key, shows); else said.delete(key);
      if (shows && value.whenCaptured !== undefined) instead.set(key, cleanSlot(value.whenCaptured)); else instead.delete(key);
      if (on.includes(key) && timer === null) timer = timers.setTimeout(refresh, Math.max(0, Math.min(TELL_MS, TELL_MS - (now() - toldAt))));
      return true;
    },
    /** The screen is being taken or recorded, or no longer: the slots drawn that show something else meanwhile, by key (told at once). */
    capture(wanted) {
      const changed = captured !== wanted;
      captured = wanted;
      if (changed) refresh();
      return drawn().map(slot => slot.key).filter(key => instead.has(key));
    },
    /** Whether it shows something else in a picture of the screen, and whether one is being taken now. */
    hides: key => instead.has(key),
    captured: () => captured,
    /** The notification there is now, or null: { text, sub, title, image, icon, dim, read } (`read`: `sub` is what it says, and longer; `image` a picture, else `icon`, a plugin's own in one colour). */
    notify(value) {
      notice = value && {
        icon: iconOf(value.icon),
        shows: { text: line(value.text, LIMITS.text), sub: line(value.sub, value.read ? LIMITS.read : LIMITS.sub), title: line(value.title, LIMITS.title), read: value.read === true, image: iconOf(value.image), dim: value.dim === true },
      };
      refresh();
    },
    /** An app's: on (at the left of the others, so the clock stays at the end) or off. */
    turn(key, wanted) {
      if (!isSlotKey(key) || !known().some(slot => slot.key === key && !slot.own)) return false;
      if (wanted === on.includes(key)) return true;
      if (wanted && on.length >= MAX_ON) return false;
      if (wanted) add([key]); else on = on.filter(item => item !== key);
      save();
      refresh();
      return true;
    },
    /** One dragged over to another screen's taskbar, by name (null: the main one's), and which end of it. Never the apps, which each has its own of, nor the recorder's mark. */
    moveTo(key, screen, side) {
      if (!on.includes(key) || key === APPS || key === RECORDER || !(screen === null || isScreen(screen))) return false;
      if ((elsewhere.get(key) ?? null) === screen && (sides.get(key) ?? 'right') === side) return true;
      if (screen === null) elsewhere.delete(key); else elsewhere.set(key, screen);
      put(key, side);
      save();
      refresh();
      return true;
    },
    /** After a drag: `keys`, the ones drawn, in order, and `places` ({ key: side }) where said. One that's on but not drawn now keeps its place. */
    arrange(keys, places = {}) {
      adopt();
      const next = keysOf(keys);
      if (next.length !== (Array.isArray(keys) ? keys.length : -1) || !next.every(key => on.includes(key))) return false;
      let at = 0;
      on = on.map(key => (next.includes(key) ? next[at++] : key));
      for (const key of next) if (places && Object.hasOwn(places, key)) put(key, places[key]);
      save();
      refresh();
      return true;
    },
  };
}

module.exports = { createTaskbarSlots, cleanSlot, isSlotKey, NOTICE, TELL_MS };
