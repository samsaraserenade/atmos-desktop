/**
 * Alt+Tab's window (switcher.cjs; shell-host.cjs showSwitcher), in the middle
 * of the screen. The main process keeps the list (the windows and Atmos's
 * panels, most recent first) and says what to draw: a row, the one Alt coming
 * up (or Enter) will choose lit. This window never has the keyboard (the
 * steps come from Hyprland's binds). Opened to stay (`stays`: a mouse button
 * of yours, nothing held) it has the keyboard, and lets go as that goes.
 *
 * Esc, Enter and the arrows work wherever the keyboard is
 * (hyprland.lua atmosSwitcher.keys); held, Alt coming up chooses.
 *
 * Each tile is the window itself, as Windows has it (11 Nov): its icon and
 * name over its picture (window-previews.cjs: grim, a JPEG at full size),
 * shrunk here off the page's thread (window-shot.js). Rested on, the lit
 * one's picture goes on by itself (main.js: live). The tile is the
 * window's shape before its picture comes, so nothing moves when it does;
 * an entry with no window of its own (a panel in Atmos's window) shows its
 * icon there. One ring marks the lit tile and glides to the next as Tab
 * steps, rather than each tile lighting in turn. A middle click closes a
 * tile's window, as on the taskbar; Delete the lit one's.
 */
import { escapeHtml } from '../core/escape-html.js';
import { taskbarIcon } from '../core/taskbar-icons.js';
import { safeIcon, imageIcon } from './icons.js';
import { tileSizes, drawShot } from './window-shot.js';

const core = window.atmosCore;
const root = document.createElement('div');
root.className = 'switcher-window';
root.setAttribute('role', 'listbox');
document.body.append(root);

let shown = false;
let stays = false; // Alt+Tab's windows open with nothing held
let count = 0;
let lit = 0;       // the tile lit
let opening = 0;   // the main process's number for this list: its pictures carry it
let sizes = [];    // per tile: its picture's box (window-shot.js)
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

// The window is exactly what's drawn (Hyprland blurs its whole rectangle): its size, as it changes.
new ResizeObserver(() => {
  if (!shown) return;
  const box = root.getBoundingClientRect();
  void core?.switcher?.size(Math.ceil(box.width), Math.ceil(box.height));
  placeRing(true);
}).observe(root);

function draw(entries, index, max, number) {
  if (max) {
    document.documentElement.style.setProperty('--switcher-max-width', `${Math.round(max.width)}px`);
    document.documentElement.style.setProperty('--switcher-max-height', `${Math.round(max.height)}px`);
  }
  // Tab again in the same hold: the same tiles, the ring on; their pictures stay.
  if (number && number === opening && shown && entries.length === count) { light(index); return; }
  shown = true;
  count = entries.length;
  opening = Number(number) || 0;
  sizes = tileSizes(entries, max || { width: innerWidth, height: innerHeight });
  painted.length = 0;
  document.documentElement.dataset.switcher = 'hold';
  root.setAttribute('aria-label', 'Switch windows');
  root.innerHTML = `<span class="switcher-ring still" aria-hidden="true"></span>${entries.map((entry, at) => `
    <button type="button" class="switcher-entry${entry.minimised ? ' is-minimised' : ''}" data-index="${at}" role="option" tabindex="-1">
      <span class="switcher-entry-head">
        <span class="switcher-entry-icon" aria-hidden="true">${icon(entry)}</span>
        <span class="switcher-entry-label">${escapeHtml(entry.label)}</span>
      </span>
      <span class="switcher-entry-frame" aria-hidden="true"><span class="switcher-entry-glyph">${icon(entry)}</span></span>
    </button>`).join('')}`;
  for (const [at, element] of tiles().entries()) {
    element.style.setProperty('--frame-w', `${sizes[at].width}px`);
    element.style.setProperty('--frame-h', `${sizes[at].height}px`);
  }
  light(index, { jump: true });
}

/** A window's picture come (a JPEG): shrunk to its tile off this thread, then shown. */
async function paint(index, jpeg) {
  const tile = tiles()[index];
  const size = sizes[index];
  if (!tile || !size) return;
  const asked = (painted[index] || 0) + 1;
  painted[index] = asked;
  const from = opening;
  // Not once it's away, another list, or a newer picture has been asked for.
  await drawShot(tile.querySelector('.switcher-entry-frame'), jpeg, size, () => from === opening && painted[index] === asked);
}

/**
 * A tile closed (main.js asked its window to close): out of the list at once, so the numbers that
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
  sizes.splice(at, 1);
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
  if (payload?.type === 'show' && Array.isArray(payload.entries)) { if (payload.stays && !stays) shownAt = performance.now(); stays = payload.stays === true; draw(payload.entries, payload.index, payload.max, payload.opening); }
  else if (payload?.type === 'preview' && payload.opening === opening && Number.isInteger(payload.index)) void paint(payload.index, payload.jpeg);
  else if (payload?.type === 'remove' && Number.isInteger(payload.index)) drop(payload.index, payload.lit);
  else if (payload?.type === 'hide') { shown = false; stays = false; count = 0; opening = 0; sizes = []; painted.length = 0; root.innerHTML = ''; delete document.documentElement.dataset.switcher; }
});
root.tabIndex = -1;
root.addEventListener('mousedown', event => event.preventDefault());
root.addEventListener('click', event => {
  const entry = event.target.closest('[data-index]');
  if (entry) void core?.switcher?.pick(Number(entry.dataset.index));
});
// A middle click closes that window, as on the taskbar (taskbar.js); the switcher stays open for the rest.
root.addEventListener('auxclick', event => {
  if (event.button !== 1) return;
  const entry = event.target.closest('[data-index]');
  if (!entry) return;
  event.preventDefault();
  void core?.switcher?.close(Number(entry.dataset.index));
});

// Opened to stay, it has the keyboard: Tab on, Shift+Tab back.
document.addEventListener('keydown', event => {
  if (!stays || event.key !== 'Tab') return;
  event.preventDefault();
  void core?.switcher?.step(event.shiftKey);
});
// The keyboard taken elsewhere (a click on another window): it lets go.
// Not in its first moments: Hyprland settling where the keyboard goes as it
// opens (the button that opened it coming up) isn't you leaving it.
let shownAt = 0;
window.addEventListener('blur', () => { if (stays && performance.now() - shownAt > 400) void core?.switcher?.cancel(); });
