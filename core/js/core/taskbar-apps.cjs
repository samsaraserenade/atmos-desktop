'use strict';
/**
 * The taskbar's own order and pinned apps (22 October 2026: Atmos is a
 * desktop, its taskbar customisable only as a taskbar), as on Windows: an
 * app's icon dragged along it goes there; an app pinned (its menu) stays
 * when it isn't running, and a click on it starts it.
 *
 * An app is known by a key, never by a window: `panel:<id>` (an Atmos app's
 * window, panel-window-host.cjs's id) or `class:<its windows' class,
 * lower-cased>` (another program). A pinned program has its desktop file's
 * id too (desktop-entries.cjs appFor), which is what starts it; one without
 * one isn't pinned. Kept in `file` (taskbar.json in Atmos's data folder):
 *
 *   { format: 1, order: [key], pinned: [{ key, desktop }] }
 *
 * The order is the taskbar's as you left it (the taskbar sends it whole
 * after a drag); an app that isn't there is passed over as it's drawn
 * (taskbar-model.js arrangeEntries), so one that opens again later goes at
 * the end, as on Windows, unless it's pinned.
 */
const fs = require('fs');
const path = require('path');
const { DESKTOP_ID } = require('./hypr.cjs');

const ENTRY_KEY = /^(panel:(community:)?[a-z0-9][a-z0-9-]{0,63}|class:[a-z0-9][a-z0-9._-]{0,99})$/;
const MAX_ORDER = 200;
const MAX_PINNED = 64;

const isEntryKey = key => typeof key === 'string' && ENTRY_KEY.test(key);

/** Keys as kept: each one a key, once, at most `max`. */
function keysOf(list, max = MAX_ORDER) {
  const out = [];
  for (const key of Array.isArray(list) ? list : []) {
    if (isEntryKey(key) && !out.includes(key)) out.push(key);
    if (out.length >= max) break;
  }
  return out;
}

/** A pinned app as kept: an Atmos app by its key alone, a program with the desktop file that starts it. */
function pinOf(item) {
  if (!isEntryKey(item?.key)) return null;
  if (item.key.startsWith('panel:')) return { key: item.key, desktop: null };
  return typeof item.desktop === 'string' && DESKTOP_ID.test(item.desktop) ? { key: item.key, desktop: item.desktop } : null;
}

function createTaskbarApps({ file, fsImpl = fs } = {}) {
  let order = [];
  let pinned = [];
  try {
    const saved = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    if (saved?.format === 1) {
      order = keysOf(saved.order);
      for (const item of Array.isArray(saved.pinned) ? saved.pinned : []) {
        const pin = pinOf(item);
        if (pin && !pinned.some(other => other.key === pin.key) && pinned.length < MAX_PINNED) pinned.push(pin);
      }
    }
  } catch { order = []; pinned = []; }

  function save() {
    try {
      fsImpl.mkdirSync(path.dirname(file), { recursive: true });
      fsImpl.writeFileSync(`${file}.tmp`, JSON.stringify({ format: 1, order, pinned }));
      fsImpl.renameSync(`${file}.tmp`, file);
    } catch { /* kept for this run */ }
  }

  return {
    /** { order: [key], pinned: [{ key, desktop }] }, copies. */
    state: () => ({ order: [...order], pinned: pinned.map(pin => ({ ...pin })) }),
    /** The taskbar's order, as it's drawn after a drag (anything not a key left out). */
    arrange(next) {
      if (!Array.isArray(next) || next.length > MAX_ORDER * 2) return false;
      order = keysOf(next);
      save();
      return true;
    },
    /** Pinned: an Atmos app (`desktop` null) or a program and its desktop file. At the end of the order if it wasn't in it. */
    pin(key, desktop = null) {
      const pin = pinOf({ key, desktop });
      if (!pin) return false;
      if (!pinned.some(other => other.key === key)) {
        if (pinned.length >= MAX_PINNED) return false;
        pinned.push(pin);
      } else {
        pinned = pinned.map(other => (other.key === key ? pin : other));
      }
      if (!order.includes(key) && order.length < MAX_ORDER) order.push(key);
      save();
      return true;
    },
    unpin(key) {
      if (!pinned.some(pin => pin.key === key)) return false;
      pinned = pinned.filter(pin => pin.key !== key);
      save();
      return true;
    },
    /** The pinned app of a key, or null. */
    pinnedOf: key => {
      const pin = pinned.find(item => item.key === key);
      return pin ? { ...pin } : null;
    },
  };
}

module.exports = { createTaskbarApps, isEntryKey, MAX_ORDER, MAX_PINNED };
