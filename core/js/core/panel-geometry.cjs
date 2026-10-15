'use strict';
/**
 * Where each panel window goes: the place
 * and size it had when it was last moved or resized, and whether it was
 * maximised, one entry per panel in `panel-windows.json` (the main
 * process's; a page never writes it). A panel opened for the first time is
 * centred at 1100×700 (smaller on a smaller screen), each one opened while
 * others are open a step down and to the right, as Windows cascades; a
 * saved place is brought onto the screen as it is now (a smaller screen, or
 * a scale changed since).
 *
 * Pure but for the file: main.js passes its path; panel-geometry.test.cjs
 * drives it with a temporary one.
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_SIZE = Object.freeze({ width: 1100, height: 700 });
const MIN_SIZE = Object.freeze({ width: 360, height: 240 });
const CASCADE = 32;
const PANEL_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

const whole = value => Number.isFinite(value) ? Math.round(value) : null;

/** A saved entry, checked: { x, y, width, height, maximized }, or null. */
function cleanEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const x = whole(entry.x), y = whole(entry.y), width = whole(entry.width), height = whole(entry.height);
  if ([x, y, width, height].some(value => value === null) || Math.abs(x) > 100000 || Math.abs(y) > 100000) return null;
  if (width < 1 || height < 1 || width > 100000 || height > 100000) return null;
  return { x, y, width, height, maximized: entry.maximized === true };
}

/**
 * Where `rect` goes on `area` ({ x, y, width, height }: the screen above the
 * taskbar): no bigger than the area or smaller than the least, all of it on
 * the area.
 */
function fitOnScreen(rect, area) {
  const width = Math.max(Math.min(MIN_SIZE.width, area.width), Math.min(rect.width, area.width));
  const height = Math.max(Math.min(MIN_SIZE.height, area.height), Math.min(rect.height, area.height));
  // All of it on the area, as Windows brings a window back.
  const x = Math.min(Math.max(rect.x, area.x), area.x + area.width - width);
  const y = Math.min(Math.max(rect.y, area.y), area.y + area.height - height);
  return { x, y, width, height };
}

/** A first opening: centred, a step down and right for each panel window already open. */
function cascade(area, openCount = 0) {
  const width = Math.min(DEFAULT_SIZE.width, Math.round(area.width * 0.9));
  const height = Math.min(DEFAULT_SIZE.height, Math.round(area.height * 0.9));
  const step = (openCount % 8) * CASCADE;
  return fitOnScreen({ x: area.x + Math.round((area.width - width) / 2) + step, y: area.y + Math.round((area.height - height) / 2) + step, width, height }, area);
}

function createPanelGeometry({ file, warn = message => console.warn(message), setTimer = setTimeout, clearTimer = clearTimeout, delayMs = 500 }) {
  let entries = {};
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved?.format === 1 && saved.windows && typeof saved.windows === 'object') {
      for (const [id, entry] of Object.entries(saved.windows)) {
        const clean = PANEL_ID.test(id) ? cleanEntry(entry) : null;
        if (clean) entries[id] = clean;
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') warn(`[panel-windows] ${path.basename(file)} is unreadable (${error.message}); starting afresh`);
    entries = {};
  }
  let timer = null;

  function writeNow() {
    clearTimer(timer);
    timer = null;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify({ format: 1, windows: entries }));
      fs.renameSync(temporary, file);
    } catch (error) {
      warn(`[panel-windows] could not save where the panel windows are: ${error.message}`);
    }
  }

  return {
    /** Where panel `id` opens on `area`, with `openCount` panel windows open: { x, y, width, height, maximized }. */
    placeFor(id, area, openCount = 0) {
      const saved = entries[id];
      if (!saved) return { ...cascade(area, openCount), maximized: false };
      return { ...fitOnScreen(saved, area), maximized: saved.maximized };
    },
    /** Panel `id` moved, resized, maximised or back: saved a moment later. Its place is kept from before it was maximised. */
    remember(id, rect, { maximized = false } = {}) {
      if (!PANEL_ID.test(String(id))) return false;
      const clean = cleanEntry({ ...(maximized && entries[id] ? entries[id] : rect), maximized });
      if (!clean) return false;
      const before = JSON.stringify(entries[id] ?? null);
      entries[id] = clean;
      if (JSON.stringify(clean) !== before) {
        clearTimer(timer);
        timer = setTimer(writeNow, delayMs);
        timer?.unref?.();
      }
      return true;
    },
    get: id => (entries[id] ? { ...entries[id] } : null),
    /** What's waiting, on disk now (Atmos quitting). */
    flush() { if (timer) writeNow(); },
  };
}

module.exports = { createPanelGeometry, fitOnScreen, cascade, DEFAULT_SIZE, MIN_SIZE, CASCADE };
