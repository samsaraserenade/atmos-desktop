/**
 * The snipping tool's overlay (snip.cjs; shell-host.cjs showSnip): the
 * screen as it was when the key went down, drawn once, with a still dim
 * over it; drag an area, or click a window (the one under the pointer shows
 * undimmed). Only the bright box moves, so a move redraws that and nothing
 * else (9 October: hyprpicker's frozen frame and slurp's selection, two
 * full-screen layers, kept the GPU busy and took ~0.8 s to show). Esc or a
 * right-click lets go. The choice goes back in the screen's points; the main
 * process cuts it from the same frame.
 */
const api = window.atmosCore?.snipOverlay;

const canvas = document.createElement('canvas');
canvas.className = 'snip-frame';
const dim = document.createElement('div');
dim.className = 'snip-dim';
const box = document.createElement('div');
box.className = 'snip-box';
box.hidden = true;
document.body.append(canvas, dim, box);

let token = null;  // the snip being chosen for, or null
let mode = 'region';
let rects = [];    // the windows, top first, in points
let start = null;  // { x, y } where the button went down
let dragging = false;
let shown = null;  // the box shown: { x, y, width, height }
let frame = 0;
let next = null;

/** The box over `rect` (its part undimmed), or none (all dimmed). */
function showBox(rect) {
  shown = rect;
  if (!rect) { box.hidden = true; dim.hidden = false; return; }
  dim.hidden = true; // the box's own shadow dims the rest
  box.hidden = false;
  Object.assign(box.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
}
const later = rect => { next = rect; if (!frame) frame = requestAnimationFrame(() => { frame = 0; showBox(next); }); };
const windowAt = (x, y) => rects.find(rect => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) || null;
// The frame drawn for a snip (about 33 MB at 4K) isn't kept once it's done:
// once the window is hidden (a moment after the pick) the canvas goes down
// to a pixel, unless another snip has started meanwhile.
const RELEASE_MS = 500;
const release = () => setTimeout(() => { if (token === null) { canvas.width = 1; canvas.height = 1; } }, RELEASE_MS);
const finish = rect => {
  if (token === null) return;
  const said = token;
  token = null;
  start = null; dragging = false;
  Promise.resolve(api?.pick(said, rect)).finally(release);
};

api?.onFrame(async payload => {
  const { width, height, rgb } = payload || {};
  if (!(width > 0 && height > 0) || !rgb || rgb.length < width * height * 3) return;
  token = payload.token;
  mode = payload.mode === 'window' ? 'window' : 'region';
  rects = Array.isArray(payload.rects) ? payload.rects : [];
  start = null; dragging = false;
  showBox(null);
  // The frame, at its own pixels (RGB to the canvas's RGBA, a word at a time).
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  const image = new ImageData(width, height);
  const out = new Uint32Array(image.data.buffer);
  for (let i = 0, j = 0; j < out.length; i += 3, j += 1) out[j] = 0xff000000 | (rgb[i + 2] << 16) | (rgb[i + 1] << 8) | rgb[i];
  context.putImageData(image, 0, 0);
  // Painted: then the main process puts it on the screen.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (token === payload.token) void api?.drawn(payload.token);
});

document.addEventListener('pointerdown', event => {
  if (token === null) return;
  if (event.button === 2) { finish(null); return; }
  if (event.button !== 0) return;
  start = { x: event.clientX, y: event.clientY };
  dragging = false;
});
document.addEventListener('pointermove', event => {
  if (token === null) return;
  const x = event.clientX, y = event.clientY;
  if (start && mode === 'region' && (dragging || Math.abs(x - start.x) + Math.abs(y - start.y) > 4)) {
    dragging = true;
    later({ x: Math.min(start.x, x), y: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) });
    return;
  }
  if (!start) later(windowAt(x, y));
});
document.addEventListener('pointerup', event => {
  if (token === null || event.button !== 0 || !start) return;
  if (dragging) {
    const x = event.clientX, y = event.clientY;
    const rect = { x: Math.min(start.x, x), y: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) };
    if (rect.width >= 2 && rect.height >= 2) { finish(rect); return; }
  }
  // A click: the window under it; on none, still choosing.
  const window = windowAt(event.clientX, event.clientY);
  start = null; dragging = false;
  if (window) finish(window);
});
document.addEventListener('contextmenu', event => event.preventDefault());
document.addEventListener('keydown', event => {
  if (token !== null && event.key === 'Escape') { event.preventDefault(); finish(null); }
});
