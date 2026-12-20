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
 * slurp draws the selection over everything on screen (a layer above every
 * window, Atmos's included); hyprpicker, when installed, holds a frozen frame
 * behind it so what's chosen is what's saved; grim captures at the
 * screen's own pixels. The picture goes to the clipboard as PNG
 * (wl-copy) and to ~/Pictures/Screenshots/Screenshot YYYY-MM-DD HHMMSS.png.
 * Esc in slurp cancels, quietly.
 *
 * The cursor is never in the picture: with software cursors (the session's
 * NVIDIA setting) Hyprland paints it into the screen itself, so no capture
 * leaves it out (grim's missing -c doesn't). It's hidden for the moment of
 * each capture, and shown again straight after.
 *
 * In the Atmos session on Hyprland (9 October: slow to appear, and the GPU
 * busy): one overlay, Atmos's own (`overlay`: the shell's "Atmos Snip"
 * window, js/shell/snip.js), instead of hyprpicker's frozen frame with
 * slurp's selection over it, two full-screen layers. The screen is taken
 * once, as raw pixels (`grab`: grim -t ppm), as the key is pressed; the
 * overlay shows that frame, a still dim, and the selection, and what's
 * saved is cut from the same frame (`encodeCrop`), so there's no second
 * capture. hyprland.lua hides the pointer in the key's own bind
 * (atmosSnip) and says "snip-ready" once it's off the screen, so there's no
 * wait here (`cursorHidden`); asked any other way (rev/screenshot), the
 * pointer is hidden here and the capture waits ~0.6 s (Hyprland's cursor
 * ticker). Elsewhere (no overlay), slurp and hyprpicker as before.
 */
'use strict';

const path = require('path');
const { HYPRCTL } = require('./hypr.cjs');

const MODES = Object.freeze(['region', 'window', 'screen']);
const EFFECTS_TITLE = 'Atmos Effects'; // shell-windows.cjs SHELL_TITLES.effects
const BIN = Object.freeze({
  slurp: '/usr/bin/slurp', grim: '/usr/bin/grim', wlCopy: '/usr/bin/wl-copy',
  hyprctl: HYPRCTL, hyprpicker: '/usr/bin/hyprpicker',
});
// slurp in Atmos's colours: the screen dimmed, a white border, windows outlined.
const SLURP_STYLE = Object.freeze(['-b', '#00000059', '-c', '#ffffffd9', '-s', '#ffffff14', '-B', '#ffffff2e', '-w', '2']);
const FREEZE_SETTLE_MS = 120; // hyprpicker's frozen frame on screen before slurp opens over it
// Hyprland applies cursor.invisible on a 500 ms ticker (Renderer.cpp,
// cursorTicker), not when it's set: a capture waits past the next tick.
const CURSOR_SETTLE_MS = 600;
const UNMAP_MS = 60;          // slurp's overlay gone from the screen before grim captures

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
 * the stack): [{ x, y, width, height, title }] in the screen's points. Not
 * Atmos's effects' window (`selfPid`'s "Atmos Effects", SDK 1.12): the
 * whole screen, never focused, so it would be found first everywhere.
 */
function windowRects(clients, monitors, { selfPid = null } = {}) {
  if (!Array.isArray(clients) || !Array.isArray(monitors)) return [];
  const showing = new Set(monitors.flatMap(monitor => [monitor?.activeWorkspace?.id, monitor?.specialWorkspace?.id]).filter(id => Number.isInteger(id) && id !== 0));
  const box = client => Array.isArray(client.at) && Array.isArray(client.size) && client.size[0] > 0 && client.size[1] > 0;
  return clients
    .filter(client => client && client.mapped && !client.hidden && showing.has(client.workspace?.id) && box(client))
    .filter(client => !(selfPid !== null && client.pid === selfPid && client.title === EFFECTS_TITLE))
    .sort((a, b) => (a.focusHistoryID ?? 1e9) - (b.focusHistoryID ?? 1e9))
    .map(client => ({ x: Math.round(client.at[0]), y: Math.round(client.at[1]), width: Math.round(client.size[0]), height: Math.round(client.size[1]), title: String(client.title || client.class || '').replace(/[\r\n]+/g, ' ').slice(0, 80) }));
}
/** slurp's boxes: the same windows as "x,y wxh title" lines. */
function windowBoxes(clients, monitors, options) {
  return windowRects(clients, monitors, options).map(rect => `${rect.x},${rect.y} ${rect.width}x${rect.height} ${rect.title}`).join('\n');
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

/** slurp's answer, "x,y wxh", checked; null for anything else (cancelled: nothing). */
function parseGeometry(text) {
  const match = /^\s*(-?\d+),(-?\d+) (\d+)x(\d+)\s*$/.exec(String(text || '').split('\n')[0] || '');
  if (!match || Number(match[3]) < 1 || Number(match[4]) < 1) return null;
  return `${match[1]},${match[2]} ${match[3]}x${match[4]}`;
}

/**
 * The capture, with the programs given (for tests):
 *   run(file, args, { input }) → Promise<{ code, stdout, stderr }>
 *   start(file, args) → { stop() }   (a program left running: the freeze)
 *   copy(file) → Promise              (the picture to the clipboard)
 *   exists(file), mkdir(dir), sleep(ms), now() → Date
 *   cursor(visible) → Promise         (Hyprland: hide or show the pointer)
 * Resolves { file, name } once saved and copied, { cancelled: true } when
 * Esc was pressed, or rejects with a message to show.
 */
function createSnip({ run, start, copy, exists, mkdir, sleep, now = () => new Date(), home, hyprland = true, cursor = async () => {}, mark = () => {},
  grab = null, overlay = null, encodeCrop = null, write = null, selfPid = null }) {
  let busy = false;
  let hidden = false;

  // The pointer out of the next capture (Hyprland only), and back.
  const hide = async () => { if (!hyprland) return; hidden = true; await cursor(false); mark('cursor hidden (asked)'); await sleep(CURSOR_SETTLE_MS); mark('cursor wait over'); };
  const show = async () => { if (!hidden) return; hidden = false; await cursor(true); mark('cursor shown'); };

  async function boxes() {
    if (!hyprland) return '';
    try {
      const [clients, monitors] = await Promise.all([
        run(BIN.hyprctl, ['clients', '-j']), run(BIN.hyprctl, ['monitors', '-j']),
      ]);
      return windowBoxes(JSON.parse(clients.stdout), JSON.parse(monitors.stdout), { selfPid });
    } catch {
      return ''; // a region still works without them
    }
  }

  /** The windows to choose from, and the screen's scale (its pixels per point), for the overlay. */
  async function layout() {
    try {
      const [clients, monitors] = await Promise.all([run(BIN.hyprctl, ['clients', '-j']), run(BIN.hyprctl, ['monitors', '-j'])]);
      const monitorList = JSON.parse(monitors.stdout);
      const scale = Number(monitorList.find(monitor => monitor.focused)?.scale ?? monitorList[0]?.scale) || 1;
      return { rects: windowRects(JSON.parse(clients.stdout), monitorList, { selfPid }), scale };
    } catch {
      return { rects: [], scale: 1 };
    }
  }

  /** The screen taken once, chosen from on Atmos's overlay, the choice cut from the same frame. */
  async function withOverlay(mode, cursorHidden) {
    if (!cursorHidden) await hide();
    else hidden = true; // hyprland.lua hid it: shown again here once the frame is taken
    const [frame, where] = await Promise.all([grab(), layout()]);
    mark(`screen taken (${frame?.width ?? '?'}×${frame?.height ?? '?'} raw)`);
    await show();
    if (!frame) throw new Error('grim couldn’t take the screen');
    if (mode === 'window' && !where.rects.length) throw new Error('No window to pick');
    const rect = await overlay.pick({ frame, rects: where.rects, mode, scale: where.scale });
    mark('selection made');
    const pixels = rect && toPixels(rect, frame, where.scale);
    if (!pixels) return { cancelled: true };
    const dir = path.join(home, 'Pictures', 'Screenshots');
    mkdir(dir);
    const file = uniquePath(dir, screenshotName(now()), exists);
    // Encoded and written off the main thread (main.js: a worker, fs.promises): a 4K crop never holds the desktop.
    await write(file, await encodeCrop(frame, pixels));
    mark(`saved (${pixels.width}×${pixels.height} PNG)`);
    try { await copy(file); } catch { /* saved still; the clipboard is extra */ }
    mark('copied');
    return { file, name: path.basename(file) };
  }

  return {
    async capture(mode = 'region', { cursorHidden = false } = {}) {
      if (!MODES.includes(mode)) throw new Error(`Not a screenshot mode: ${String(mode).slice(0, 20)}`);
      if (busy) return { cancelled: true };
      if (!exists(BIN.grim)) throw new Error('grim isn’t installed: sudo pacman -S grim');
      // The session's own overlay: no slurp or hyprpicker.
      if (mode !== 'screen' && hyprland && overlay?.available?.() && grab && encodeCrop && write) {
        busy = true;
        try { return await withOverlay(mode, cursorHidden); }
        finally { await show().catch(() => {}); busy = false; }
      }
      if (mode !== 'screen' && !exists(BIN.slurp)) throw new Error('slurp isn’t installed: sudo pacman -S slurp');
      busy = true;
      let freeze = null;
      try {
        let geometry = null;
        if (mode !== 'screen') {
          const rects = await boxes();
          mark('windows listed');
          if (mode === 'window' && !rects) throw new Error('No window to pick');
          if (hyprland && exists(BIN.hyprpicker)) {
            await hide(); // the frozen frame is a capture too
            freeze = start(BIN.hyprpicker, ['-r', '-z', '-d', '-q']);
            mark('hyprpicker started (freeze)');
            await sleep(FREEZE_SETTLE_MS);
            await show();
          }
          mark('slurp started');
          const picked = await run(BIN.slurp, [...SLURP_STYLE, ...(mode === 'window' ? ['-r'] : [])], { input: rects });
          mark('selection made (slurp ended)');
          geometry = picked.code === 0 ? parseGeometry(picked.stdout) : null;
          if (!geometry) return { cancelled: true }; // Esc, or a click without a drag
          await sleep(UNMAP_MS);
        }
        if (cursorHidden && mode === 'screen') hidden = true; // hyprland.lua hid it already: no wait
        else await hide();
        const dir = path.join(home, 'Pictures', 'Screenshots');
        mkdir(dir);
        const file = uniquePath(dir, screenshotName(now()), exists);
        mark('capture started (grim)');
        const shot = await run(BIN.grim, [...(geometry ? ['-g', geometry] : []), file]);
        mark('capture finished (grim)');
        if (shot.code !== 0) throw new Error(`grim: ${String(shot.stderr || 'failed').trim().slice(0, 160)}`);
        try { await copy(file); } catch { /* saved still; the clipboard is extra */ }
        mark('copied');
        return { file, name: path.basename(file) };
      } finally {
        await show().catch(() => {});
        freeze?.stop();
        busy = false;
      }
    },
  };
}

module.exports = { BIN, screenshotName, uniquePath, windowBoxes, windowRects, parseGeometry, parsePpm, toPixels, createSnip };
