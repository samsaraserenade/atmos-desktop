/**
 * Atmos's snipping tool, in the Atmos session on Linux: Super+Shift+S or
 * Print (the compositor's keys, through atmos-control) and rev/screenshot.
 * Atmos's own, in the main process: no extension, frame or web page can
 * start a capture or read one.
 *
 *   region   drag an area, or click a window to take it (the default)
 *   window   click a window
 *   screen   the whole screen at once (Super+Shift+F, Shift+Print)
 *
 * The screen is taken once, as raw pixels (`grab`: grim -t ppm), as the key
 * is pressed. The overlay (the shell's "Atmos Snip" window, pages/snip.js)
 * shows that frame, a still dim, and the selection; what's saved is cut from
 * the same frame (`encodeCrop`), so there's no second capture. Without the
 * shell's windows (they failed this login, or are off) there's no overlay:
 * the whole screen is taken. The picture goes to the clipboard as PNG
 * (wl-copy) and to ~/Pictures/Screenshots/Screenshot YYYY-MM-DD HHMMSS.png.
 * Esc cancels, quietly.
 *
 * The cursor is never in the picture: with software cursors (the session's
 * NVIDIA setting) Hyprland paints it into the screen itself, so no capture
 * leaves it out. hyprland.lua hides it in the key's own bind (atmosSnip) and
 * says "snip-ready" once it's off the screen (`cursorHidden`: no wait here);
 * asked any other way, it's hidden here and the capture waits ~0.6 s
 * (Hyprland's cursor ticker). Shown again straight after.
 */
'use strict';

const path = require('path');
const { HYPRCTL } = require('../windows/hypr.cjs');

const MODES = Object.freeze(['region', 'window', 'screen']);
const GRIM = '/usr/bin/grim';
// Hyprland applies cursor.invisible on a 500 ms ticker (Renderer.cpp,
// cursorTicker), not when it's set: a capture waits past the next tick.
const CURSOR_SETTLE_MS = 600;

const pad = number => String(number).padStart(2, '0');

/** "Screenshot 2026-10-07 194512.png", in local time. */
function screenshotName(date) {
  return `Screenshot ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.png`;
}

/** `name` in `dir`, or "<name> (2).png" and on if it's taken. */
function uniquePath(dir, name, exists) {
  const base = name.replace(/\.png$/, '');
  for (let n = 1; n < 1000; n++) {
    const file = path.join(dir, n === 1 ? name : `${base} (${n}).png`);
    if (!exists(file)) return file;
  }
  throw new Error('No free name for the screenshot');
}

/**
 * The windows you can see, from `hyprctl clients -j` and the workspaces
 * showing (`hyprctl monitors -j`), the one focused last first (the top of
 * the stack): [{ x, y, width, height, title }] in the screen's points.
 */
function windowRects(clients, monitors) {
  if (!Array.isArray(clients) || !Array.isArray(monitors)) return [];
  const showing = new Set(monitors.flatMap(monitor => [monitor?.activeWorkspace?.id, monitor?.specialWorkspace?.id]).filter(id => Number.isInteger(id) && id !== 0));
  const box = client => Array.isArray(client.at) && Array.isArray(client.size) && client.size[0] > 0 && client.size[1] > 0;
  return clients
    .filter(client => client && client.mapped && !client.hidden && showing.has(client.workspace?.id) && box(client))
    .sort((a, b) => (a.focusHistoryID ?? 1e9) - (b.focusHistoryID ?? 1e9))
    .map(client => ({ x: Math.round(client.at[0]), y: Math.round(client.at[1]), width: Math.round(client.size[0]), height: Math.round(client.size[1]), title: String(client.title || client.class || '').replace(/[\r\n]+/g, ' ').slice(0, 80) }));
}
/** A choice in the screen's points ({ x, y, width, height }) as the frame's own pixels, inside it; null if nothing's left. */
function toPixels(rect, frame, scale) {
  const n = value => Number(value);
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(value => Number.isFinite(n(value))) || !(scale > 0)) return null;
  const x0 = Math.max(0, Math.round(n(rect.x) * scale)), y0 = Math.max(0, Math.round(n(rect.y) * scale));
  const x1 = Math.min(frame.width, Math.round((n(rect.x) + n(rect.width)) * scale)), y1 = Math.min(frame.height, Math.round((n(rect.y) + n(rect.height)) * scale));
  return x1 - x0 >= 1 && y1 - y0 >= 1 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/** grim's PPM (P6, 8 bits): { width, height, rgb } (rgb a view into the bytes), or null. */
function parsePpm(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16) return null;
  const head = bytes.toString('latin1', 0, Math.min(64, bytes.length));
  const match = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(head);
  if (!match) return null;
  const width = Number(match[1]), height = Number(match[2]);
  const start = match[0].length;
  if (!(width > 0 && height > 0) || bytes.length < start + width * height * 3) return null;
  return { width, height, rgb: bytes.subarray(start, start + width * height * 3) };
}

/**
 * The capture, with the programs given (for tests):
 *   run(file, args) → Promise<{ stdout }>
 *   here() → Promise<monitor | null>   (with several screens, the one you're on as hyprctl has it; null: the only one)
 *   grab(name) → Promise<{ width, height, rgb } | null>   (that screen, or the only one, raw)
 *   overlay { available(), open(), pick({ frame, rects, mode, scale, screen }) → Promise<rect | null> }
 *   encodeCrop(frame, pixels) → Promise<bytes>, write(file, bytes) → Promise
 *   copy(file) → Promise              (the picture to the clipboard)
 *   exists(file), mkdir(dir), sleep(ms), now() → Date
 *   cursor(visible) → Promise         (Hyprland: hide or show the pointer)
 * Resolves { file, name } once saved and copied, { cancelled: true } when
 * Esc was pressed, or rejects with a message to show.
 */
function createSnip({ run, copy, exists, mkdir, sleep, now = () => new Date(), home, cursor = async () => {}, here = async () => null, grab, overlay, encodeCrop, write }) {
  let busy = false;

  /** The windows to choose from, and the screen's scale (its pixels per point), for the overlay. */
  async function layout(screen) {
    try {
      const [clients, monitors] = await Promise.all([run(HYPRCTL, ['clients', '-j']), run(HYPRCTL, ['monitors', '-j'])]);
      const monitorList = JSON.parse(monitors.stdout);
      if (screen) {
        // Its windows alone, from its own corner.
        const on = JSON.parse(clients.stdout).filter(client => client?.monitor === screen.id && Array.isArray(client.at))
          .map(client => ({ ...client, at: [client.at[0] - screen.x, client.at[1] - screen.y] }));
        return { rects: windowRects(on, [screen]), scale: Number(screen.scale) || 1 };
      }
      const scale = Number(monitorList.find(monitor => monitor.focused)?.scale ?? monitorList[0]?.scale) || 1;
      return { rects: windowRects(JSON.parse(clients.stdout), monitorList), scale };
    } catch {
      return { rects: [], scale: 1 };
    }
  }

  async function take(mode, cursorHidden) {
    const choose = mode !== 'screen' && overlay.available();
    if (choose) overlay.open();
    let frame, where;
    const screen = await here();
    try {
      if (!cursorHidden) { await cursor(false); await sleep(CURSOR_SETTLE_MS); }
      [frame, where] = await Promise.all([grab(screen?.name), choose ? layout(screen) : null]);
    } finally { await cursor(true); }
    if (!frame) throw new Error('grim couldn’t take the screen');
    let pixels = { x: 0, y: 0, width: frame.width, height: frame.height };
    if (choose) {
      if (mode === 'window' && !where.rects.length) throw new Error('No window to pick');
      pixels = toPixels(await overlay.pick({ frame, rects: where.rects, mode, scale: where.scale, screen }), frame, where.scale);
      if (!pixels) return { cancelled: true };
    }
    const dir = path.join(home, 'Pictures', 'Screenshots');
    mkdir(dir);
    const file = uniquePath(dir, screenshotName(now()), exists);
    await write(file, await encodeCrop(frame, pixels));
    try { await copy(file); } catch { /* saved still; the clipboard is extra */ }
    return { file, name: path.basename(file) };
  }

  return {
    async capture(mode = 'region', { cursorHidden = false } = {}) {
      if (!MODES.includes(mode)) throw new Error(`Not a screenshot mode: ${String(mode).slice(0, 20)}`);
      if (busy) return { cancelled: true };
      if (!exists(GRIM)) throw new Error('grim isn’t installed: sudo pacman -S grim');
      busy = true;
      try { return await take(mode, cursorHidden); }
      finally { busy = false; }
    },
  };
}

module.exports = { GRIM, screenshotName, uniquePath, windowRects, parsePpm, toPixels, createSnip };
