'use strict';
/**
 * The taskbar's own order (22 October 2026), as on Windows: an app's icon
 * dragged along it goes there.
 *
 * An app is known by a key, never by a window: `panel:<id>` (an Atmos app's
 * window, panel-window-host.cjs's id) or `class:<its windows' class,
 * lower-cased>` (another program). Kept in `file` (taskbar.json in Atmos's
 * data folder): { format: 1, order: [key] }
 *
 * The order is the taskbar's as you left it (the taskbar sends it whole
 * after a drag); an app that isn't there is passed over as it's drawn
 * (taskbar-model.js arrangeEntries), so one that opens again later goes at
 * the end.
 */
const fs = require('fs');
const path = require('path');

const ENTRY_KEY = /^(panel:(community:)?[a-z0-9][a-z0-9-]{0,63}|class:[a-z0-9][a-z0-9._-]{0,99})$/;
const MAX_ORDER = 200;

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

function createTaskbarApps({ file, fsImpl = fs } = {}) {
  let order = [];
  try {
    const saved = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    if (saved?.format === 1) order = keysOf(saved.order);
  } catch { order = []; }

  function save() {
    try {
      fsImpl.mkdirSync(path.dirname(file), { recursive: true });
      fsImpl.writeFileSync(`${file}.tmp`, JSON.stringify({ format: 1, order }));
      fsImpl.renameSync(`${file}.tmp`, file);
    } catch { /* kept for this run */ }
  }

  return {
    /** { order: [key] }, a copy. */
    state: () => ({ order: [...order] }),
    /** The taskbar's order, as it's drawn after a drag (anything not a key left out). */
    arrange(next) {
      if (!Array.isArray(next) || next.length > MAX_ORDER * 2) return false;
      order = keysOf(next);
      save();
      return true;
    },
  };
}

module.exports = { createTaskbarApps, isEntryKey, MAX_ORDER };
