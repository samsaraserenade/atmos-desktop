/**
 * Alt+Tab's and the workspaces' window (switcher.cjs; shell-host.cjs showSwitcher),
 * in the middle of the screen. The main
 * process keeps the list (the windows and Atmos's panels, most recent first)
 * and says what to draw:
 *
 *   hold   Alt+Tab: a row, the one Alt coming up (or Enter) will choose
 *          lit; this window never has the keyboard (the steps come from
 *          Hyprland's binds). Opened to stay (`stays`: a mouse button of
 *          yours, nothing held) it has the keyboard, and lets go as the
 *          workspaces do
 *   spaces Super+Tab: each workspace as a small picture of the screen (the
 *          desktop's picture, each window's where it is), with the
 *          keyboard: ←→↑↓ move, Enter or a click goes there, Esc (or a
 *          click beside the tiles) lets go. The keys come here, or from
 *          Hyprland's binds (wherever the keyboard is) through the main
 *          process.
 *
 * In both, Esc, Enter and the arrows work wherever the keyboard is
 * (hyprland.lua atmosSwitcher.keys); held, Alt coming up chooses.
 *
 * Each tile is the window itself, as Windows has it (11 Nov): its icon and
 * name over its picture (window-previews.cjs: grim, a JPEG at full size),
 * shrunk here off the page's thread (createImageBitmap). The tile is the
 * window's shape before its picture comes, so nothing moves when it does;
 * an entry with no window of its own (a panel in Atmos's window) shows its
 * icon there. One ring marks the lit tile and glides to the next as Tab
 * steps, rather than each tile lighting in turn. A middle click closes a
 * tile's window, as on the taskbar.
 */
import { escapeHtml } from '../core/escape-html.js';
import { taskbarIcon } from '../core/taskbar-icons.js';
import { safeIcon, imageIcon } from './icons.js';

const core = window.atmosCore;
const root = document.createElement('div');
root.className = 'switcher-window';
root.setAttribute('role', 'listbox');
document.body.append(root);

// A picture's height (points) as each shows it; its width the window's shape, within these of it.
const FRAME_HEIGHT = { hold: 168, spaces: 180 };
const NARROWEST = 0.76;  // × the height: a tall window's tile still has room for its name
const WIDEST = 2.2;      // × the height: a wide one's doesn't take the row
const DEFAULT_ASPECT = 16 / 10;

let mode = null;   // 'hold' | 'spaces' | null (away)
let stays = false; // Alt+Tab's windows open with nothing held
let count = 0;
let lit = 0;       // the tile lit
let opening = 0;   // the main process's number for this list: its pictures carry it
let entriesShown = [];
const painted = [];  // per tile: the newest picture asked for, so an older one decoding late doesn't cover it

function icon(entry) {
  if (entry.kind === 'window') return imageIcon(entry.icon, { mono: entry.mono === true, fallback: taskbarIcon('window') });
  if (entry.kind === 'panel') return safeIcon(entry.icon) || taskbarIcon('panel');
  return taskbarIcon('panel');
}

// The tiles in the list: not one closed that's still shrinking away (gone from the list already).
function tiles() { return [...root.querySelectorAll('.switcher-entry:not(.is-closing)')]; }

/** Where the ring goes: over the lit tile, gliding there unless `jump`. */
function placeRing(jump = false) {
  const ring = root.querySelector('.switcher-ring');
  const tile = tiles()[lit];
  if (!ring || !tile) return;
  ring.classList.toggle('still', jump);
  ring.style.transform = `translate(${tile.offsetLeft}px, ${tile.offsetTop}px)`;
  ring.style.width = `${tile.offsetWidth}px`;
  ring.style.height = `${tile.offsetHeight}px`;
  if (jump) { void ring.offsetWidth; ring.classList.remove('still'); }
}

function light(index, { jump = false } = {}) {
  lit = Math.max(0, Math.min(count - 1, index));
  for (const [at, element] of tiles().entries()) {
    element.classList.toggle('active', at === lit);
    element.setAttribute('aria-selected', String(at === lit));
  }
  placeRing(jump);
  root.querySelector('.switcher-entry.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** A tile's picture box (points), from the window's shape. */
function frameSize(entry, as) {
  const height = FRAME_HEIGHT[as] || FRAME_HEIGHT.hold;
  const aspect = Number.isFinite(entry.aspect) && entry.aspect > 0 ? entry.aspect : DEFAULT_ASPECT;
  return { width: Math.round(height * Math.max(NARROWEST, Math.min(WIDEST, aspect))), height, aspect };
}

// The window is exactly what's drawn (Hyprland blurs its whole rectangle): its size, as it changes.
new ResizeObserver(() => {
  if (!mode) return;
  const box = root.getBoundingClientRect();
  void core?.switcher?.size(Math.ceil(box.width), Math.ceil(box.height));
  placeRing(true);
}).observe(root);

function draw(entries, index, as, max, number) {
  if (max) {
    document.documentElement.style.setProperty('--switcher-max-width', `${Math.round(max.width)}px`);
    document.documentElement.style.setProperty('--switcher-max-height', `${Math.round(max.height)}px`);
  }
  // Tab again in the same hold: the same tiles, the ring on; their pictures stay.
  if (number && number === opening && as === mode && entries.length === count) { light(index); return; }
  mode = as;
  count = entries.length;
  opening = Number(number) || 0;
  entriesShown = entries;
  painted.length = 0;
  document.documentElement.dataset.switcher = as;
  root.setAttribute('aria-label', 'Switch windows');
  root.innerHTML = `<span class="switcher-ring still" aria-hidden="true"></span>${entries.map((entry, at) => `
    <button type="button" class="switcher-entry${entry.minimised ? ' is-minimised' : ''}" data-index="${at}" role="option" tabindex="-1">
      <span class="switcher-entry-head">
        <span class="switcher-entry-icon" aria-hidden="true">${icon(entry)}</span>
        <span class="switcher-entry-label">${escapeHtml(entry.label)}</span>
        ${Number.isInteger(entry.workspace) ? `<span class="switcher-entry-where">Workspace ${entry.workspace}</span>` : ''}
      </span>
      <span class="switcher-entry-frame" aria-hidden="true"><span class="switcher-entry-glyph">${icon(entry)}</span></span>
    </button>`).join('')}`;
  for (const [at, element] of tiles().entries()) {
    const size = frameSize(entries[at], as);
    element.style.setProperty('--frame-w', `${size.width}px`);
    element.style.setProperty('--frame-h', `${size.height}px`);
  }
  light(index, { jump: true });
}

/**
 * The workspaces (Super+Tab): one tile each, its picture the screen's shape (`aspect`): the desktop's picture behind
 * (`backdrop`, a picture's number), each window a box where it is (shares of the screen), its picture by its number
 * (`shot`) and its icon until that comes, or for good (a window on a workspace away may not be drawn to be taken).
 */
function drawSpaces(entries, index, max, number, backdrop, aspect) {
  if (max) {
    document.documentElement.style.setProperty('--switcher-max-width', `${Math.round(max.width)}px`);
    document.documentElement.style.setProperty('--switcher-max-height', `${Math.round(max.height)}px`);
  }
  mode = 'spaces';
  count = entries.length;
  opening = Number(number) || 0;
  entriesShown = entries;
  painted.length = 0;
  document.documentElement.dataset.switcher = 'spaces';
  root.setAttribute('aria-label', 'Workspaces');
  const height = FRAME_HEIGHT.spaces;
  const width = Math.round(height * (Number.isFinite(aspect) && aspect > 0 ? Math.max(0.5, Math.min(4, aspect)) : 16 / 9));
  const pct = value => `${(Number(value) * 100).toFixed(3)}%`;
  const back = Number.isInteger(backdrop) ? `<span class="space-backdrop" data-shot="${backdrop}"></span>` : '';
  root.innerHTML = `<span class="switcher-ring still" aria-hidden="true"></span>${entries.map((entry, at) => `
    <button type="button" class="switcher-entry space-entry" data-index="${at}" role="option" tabindex="-1">
      <span class="switcher-entry-head">
        <span class="switcher-entry-label">${escapeHtml(entry.label)}</span>
        ${entry.current ? '<span class="switcher-entry-where">Here</span>' : ''}
      </span>
      <span class="switcher-entry-frame space-frame" aria-hidden="true">${entry.desktop === false ? '' : back}${(entry.windows || []).map(win => `
        <span class="space-window" style="left:${pct(win.x)};top:${pct(win.y)};width:${pct(win.w)};height:${pct(win.h)}"${Number.isInteger(win.shot) ? ` data-shot="${win.shot}"` : ''}${Number.isInteger(win.ref) ? ` data-ref="${win.ref}"` : ''}>
          <span class="space-window-icon">${icon({ kind: 'window', icon: win.icon, mono: win.mono })}</span>
        </span>`).join('')}
      </span>
    </button>`).join('')}`;
  for (const element of tiles()) {
    element.style.setProperty('--frame-w', `${width}px`);
    element.style.setProperty('--frame-h', `${height}px`);
  }
  light(index, { jump: true });
  shownAt = performance.now();
  root.focus();
}

/** One of the workspaces' pictures come (a JPEG, by its number): drawn into every box that shows it (the desktop's is in each). */
async function paintShot(number, jpeg) {
  const boxes = [...root.querySelectorAll(`[data-shot="${number}"]`)];
  if (!boxes.length || !(jpeg instanceof Uint8Array) || !jpeg.length) return;
  const asked = (painted[number] || 0) + 1;
  painted[number] = asked;
  const from = opening;
  const scale = window.devicePixelRatio || 1;
  const widest = Math.max(...boxes.map(box => box.offsetWidth), 1);
  const tallest = Math.max(...boxes.map(box => box.offsetHeight), 1);
  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }), {
      resizeWidth: Math.max(1, Math.round(widest * scale)), resizeHeight: Math.max(1, Math.round(tallest * scale)), resizeQuality: 'high',
    });
  } catch { return; }
  if (from !== opening || painted[number] !== asked) { bitmap.close(); return; }
  for (const box of boxes) {
    if (!box.isConnected) continue;
    let canvas = box.querySelector('canvas');
    if (!canvas) { canvas = document.createElement('canvas'); canvas.className = 'space-shot'; box.append(canvas); }
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    box.classList.add('has-shot');
  }
  bitmap.close();
}

/** A window's picture come (a JPEG): shrunk to its tile off this thread, then shown. */
async function paint(index, jpeg) {
  const tile = tiles()[index];
  const entry = entriesShown[index];
  if (!tile || !entry || !(jpeg instanceof Uint8Array) || !jpeg.length) return;
  const asked = (painted[index] || 0) + 1;
  painted[index] = asked;
  const from = opening;
  // Contained in its box: the window's shape, which a very tall or wide one's tile doesn't quite have.
  const box = frameSize(entry, mode);
  const fit = box.aspect > box.width / box.height
    ? { width: box.width, height: box.width / box.aspect }
    : { width: box.height * box.aspect, height: box.height };
  const scale = window.devicePixelRatio || 1;
  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }), {
      resizeWidth: Math.max(1, Math.round(fit.width * scale)), resizeHeight: Math.max(1, Math.round(fit.height * scale)), resizeQuality: 'high',
    });
  } catch { return; }
  // Away, another list, or a newer picture asked for meanwhile.
  if (from !== opening || painted[index] !== asked || !tile.isConnected) { bitmap.close(); return; }
  const frame = tile.querySelector('.switcher-entry-frame');
  let canvas = frame.querySelector('canvas');
  const first = !canvas;
  if (first) { canvas = document.createElement('canvas'); canvas.className = 'switcher-entry-shot'; }
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.style.width = `${fit.width}px`;
  canvas.style.height = `${fit.height}px`;
  canvas.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
  if (first) frame.append(canvas);
  frame.classList.add('has-shot');
}

/**
 * A tile closed (a middle click: main.js asked its window to close): out of the list at once, so the numbers that
 * follow (a picture, a click) are the rest's; it shrinks away, and the rest close up after it. `next`: the one lit now
 * (Alt+Tab says).
 */
function drop(at, next) {
  const tile = tiles()[at];
  if (!tile) return;
  tile.classList.remove('active');
  tile.classList.add('is-closing');
  tile.removeAttribute('data-index');
  tile.setAttribute('aria-hidden', 'true');
  entriesShown.splice(at, 1);
  painted.splice(at, 1);
  count -= 1;
  for (const [index, element] of tiles().entries()) element.dataset.index = String(index);
  const gone = () => { tile.remove(); placeRing(true); };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) gone();
  else { tile.addEventListener('animationend', gone, { once: true }); setTimeout(gone, 400); }
  if (count > 0) light(Number.isInteger(next) ? next : at < lit ? lit - 1 : lit);
}

core?.shellLink?.onMessage((topic, payload) => {
  if (topic !== 'switcher') return;
  if (payload?.type === 'show' && Array.isArray(payload.entries) && payload.mode === 'spaces') drawSpaces(payload.entries, payload.index, payload.max, payload.opening, payload.backdrop, payload.aspect);
  else if (payload?.type === 'show' && Array.isArray(payload.entries)) { if (payload.stays && !stays) shownAt = performance.now(); stays = payload.stays === true; draw(payload.entries, payload.index, 'hold', payload.max, payload.opening); }
  else if (payload?.type === 'preview' && payload.opening === opening && Number.isInteger(payload.index)) void (mode === 'spaces' ? paintShot(payload.index, payload.jpeg) : paint(payload.index, payload.jpeg));
  else if (payload?.type === 'remove' && Number.isInteger(payload.index)) drop(payload.index, payload.lit);
  else if (payload?.type === 'key' && typeof payload.key === 'string') press(payload.key);
  else if (payload?.type === 'hide') { endWindowDrag(); mode = null; stays = false; count = 0; opening = 0; entriesShown = []; painted.length = 0; root.innerHTML = ''; delete document.documentElement.dataset.switcher; }
});
root.tabIndex = -1;
root.addEventListener('mousedown', event => event.preventDefault());
root.addEventListener('click', event => {
  // The click that ends a window's drag (below) picks nothing.
  if (performance.now() - draggedAt < 300) return;
  const entry = event.target.closest('[data-index]');
  if (entry) void core?.switcher?.pick(Number(entry.dataset.index));
});
// A middle click closes that window, as on the taskbar (taskbar.js); the switcher stays open for the rest.
root.addEventListener('auxclick', event => {
  if (event.button !== 1 || mode === 'spaces') return;
  const entry = event.target.closest('[data-index]');
  if (!entry) return;
  event.preventDefault();
  void core?.switcher?.close(Number(entry.dataset.index));
});

/** The tile above or below `from` (rows of tiles of different widths): the nearest row that way, the nearest in it across. */
function vertical(from, down) {
  const all = tiles();
  const here = all[from]?.getBoundingClientRect();
  if (!here) return from;
  const centre = here.left + here.width / 2;
  let best = from;
  let score = Infinity;
  for (const [at, element] of all.entries()) {
    const box = element.getBoundingClientRect();
    const gap = down ? box.top - here.bottom : here.top - box.bottom;
    if (at === from || gap < -1) continue;
    const value = gap * 8 + Math.abs(box.left + box.width / 2 - centre);
    if (value < score) { score = value; best = at; }
  }
  return best;
}

// Between the tiles: nothing; a click elsewhere takes the keyboard away, and the workspaces let go (blur, below).
// The workspaces' keys: here when they have the keyboard, or said by the main
// process (Hyprland's binds while open, wherever the keyboard is).
// Returns whether the key was theirs.
function press(key) {
  if (stays && (key === 'Tab' || key === 'Shift+Tab')) { void core?.switcher?.step(key === 'Shift+Tab'); return true; }
  if (mode !== 'spaces') return false;
  if (key === 'ArrowRight') light(lit + 1);
  else if (key === 'ArrowLeft') light(lit - 1);
  else if (key === 'ArrowDown' || key === 'ArrowUp') light(vertical(lit, key === 'ArrowDown'));
  // Tab (Super held, said by the main process; or here with the keyboard): on, round to the first after the last, as Alt+Tab goes.
  else if (key === 'Tab') light(count ? (lit + 1) % count : 0);
  else if (key === 'Shift+Tab') light(count ? (lit - 1 + count) % count : 0);
  else if (key === 'Enter' || key === ' ') void core?.switcher?.pick(lit);
  else if (key === 'Escape') void core?.switcher?.cancel();
  else return false;
  return true;
}
document.addEventListener('keydown', event => { if (press(event.key === 'Tab' && event.shiftKey ? 'Shift+Tab' : event.key)) event.preventDefault(); });
// The keyboard taken elsewhere (a click on another window): the workspaces let go.
// Not in its first moments: Hyprland settling where the keyboard goes as it
// opens (the button that opened it coming up) isn't you leaving it.
let shownAt = 0;
window.addEventListener('blur', () => { if ((mode === 'spaces' || stays) && performance.now() - shownAt > 400) void core?.switcher?.cancel(); });

// ── A window dragged onto another workspace (6 Dec) ─────────────────────────
// A window's box pressed and moved: a copy of it follows the pointer and the workspace under it is outlined; let go
// over another workspace, the window moves there (the main process: switcher:move) and its box with it, the view
// staying open. Let go anywhere else: nothing. Only windows sent with a number (data-ref) are moved.
const DRAG_SLOP = 5;
let windowDrag = null; // { box, ref, from, x, y, dx, dy, ghost, over }
let draggedAt = 0;
function endWindowDrag() {
  if (!windowDrag) return;
  windowDrag.ghost?.remove();
  windowDrag.box.classList.remove('is-dragged');
  windowDrag.over?.classList.remove('is-drop-target');
  root.classList.remove('is-dragging');
  windowDrag = null;
}
root.addEventListener('pointerdown', event => {
  if (mode !== 'spaces' || event.button !== 0) return;
  const box = event.target.closest('.space-window[data-ref]');
  const tile = box?.closest('.space-entry[data-index]');
  if (!box || !tile) return;
  endWindowDrag();
  windowDrag = { box, ref: Number(box.dataset.ref), from: tile, x: event.clientX, y: event.clientY, dx: 0, dy: 0, ghost: null, over: null };
  root.setPointerCapture?.(event.pointerId);
});
root.addEventListener('pointermove', event => {
  if (!windowDrag) return;
  if (!windowDrag.ghost) {
    if (Math.hypot(event.clientX - windowDrag.x, event.clientY - windowDrag.y) < DRAG_SLOP) return;
    const rect = windowDrag.box.getBoundingClientRect();
    const ghost = windowDrag.box.cloneNode(true);
    // A canvas comes without its picture: drawn again into the copy.
    const shot = windowDrag.box.querySelector('canvas');
    const copy = ghost.querySelector('canvas');
    if (shot && copy) { copy.width = shot.width; copy.height = shot.height; copy.getContext('2d').drawImage(shot, 0, 0); }
    ghost.classList.add('space-window-ghost');
    ghost.removeAttribute('data-shot');
    ghost.removeAttribute('data-ref');
    ghost.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
    document.body.append(ghost);
    windowDrag.ghost = ghost;
    windowDrag.box.classList.add('is-dragged');
    root.classList.add('is-dragging');
  }
  windowDrag.ghost.style.transform = `translate(${event.clientX - windowDrag.x}px, ${event.clientY - windowDrag.y}px)`;
  const under = document.elementFromPoint(event.clientX, event.clientY)?.closest('.space-entry[data-index]');
  const over = under && under !== windowDrag.from ? under : null;
  if (over !== windowDrag.over) {
    windowDrag.over?.classList.remove('is-drop-target');
    over?.classList.add('is-drop-target');
    windowDrag.over = over;
  }
});
root.addEventListener('pointerup', event => {
  if (!windowDrag) return;
  const { box, ref, over, ghost } = windowDrag;
  endWindowDrag();
  if (!ghost) return;
  draggedAt = performance.now();
  event.preventDefault();
  const frame = over?.querySelector('.space-frame');
  if (!frame) return;
  // Moved at once, as it looks; put back if the main process says it couldn't be.
  const was = box.parentElement;
  frame.append(box);
  void core?.switcher?.move(ref, Number(over.dataset.index)).then(done => { if (!done && box.isConnected && was?.isConnected) was.append(box); }, () => {});
});
root.addEventListener('pointercancel', endWindowDrag);
