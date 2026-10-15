/**
 * Alt+Tab's and Task View's window (switcher.cjs; shell-host.cjs showSwitcher),
 * in the middle of the screen. The main
 * process keeps the list (the windows and Atmos's panels, most recent first)
 * and says what to draw:
 *
 *   hold   Alt+Tab: a row, the one Alt coming up (or Enter) will choose
 *          lit; this window never has the keyboard (the steps come from
 *          Hyprland's binds)
 *   view   Task View: every window as tiles, with the keyboard: ←→↑↓ move,
 *          Enter or a click switches to it, Esc (or a click beside the
 *          tiles) lets go. The keys come here, or from Hyprland's binds
 *          (wherever the keyboard is) through the main process.
 *
 * In both, Esc, Enter and the arrows work wherever the keyboard is
 * (hyprland.lua atmosSwitcher.keys); held, Alt coming up chooses.
 */
import { escapeHtml } from '../core/escape-html.js';
import { taskbarIcon } from '../core/taskbar-icons.js';
import { safeIcon, imageIcon } from './icons.js';
import { communityMarkHtml } from '../core/community-mark.js';

const core = window.atmosCore;
const root = document.createElement('div');
root.className = 'switcher-window';
root.setAttribute('role', 'listbox');
document.body.append(root);

let mode = null;   // 'hold' | 'view' | null (away)
let count = 0;
let lit = 0;       // Task View: the tile the keyboard is on

function icon(entry) {
  if (entry.kind === 'window') return imageIcon(entry.icon, { mono: entry.mono === true, fallback: taskbarIcon('window') });
  if (entry.kind === 'panel') return safeIcon(entry.icon) || taskbarIcon('panel');
  return taskbarIcon('panel');
}

function light(index) {
  lit = Math.max(0, Math.min(count - 1, index));
  for (const [at, element] of root.querySelectorAll('.switcher-entry').entries()) {
    element.classList.toggle('active', at === lit);
    element.setAttribute('aria-selected', String(at === lit));
  }
  root.querySelector('.switcher-entry.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// The window is exactly what's drawn (Hyprland blurs its whole rectangle): its size, as it changes.
new ResizeObserver(() => {
  if (!mode) return;
  const box = root.getBoundingClientRect();
  void core?.switcher?.size(Math.ceil(box.width), Math.ceil(box.height));
}).observe(root);

function draw(entries, index, as, max) {
  if (max) {
    document.documentElement.style.setProperty('--switcher-max-width', `${Math.round(max.width)}px`);
    document.documentElement.style.setProperty('--switcher-max-height', `${Math.round(max.height)}px`);
  }
  mode = as;
  count = entries.length;
  document.documentElement.dataset.switcher = as;
  root.setAttribute('aria-label', as === 'view' ? 'Task View' : 'Switch windows');
  root.innerHTML = entries.map((entry, at) => `
    <button type="button" class="switcher-entry${entry.minimised ? ' is-minimised' : ''}" data-index="${at}" role="option" tabindex="-1">
      <span class="switcher-entry-icon" aria-hidden="true">${icon(entry)}</span>
      <span class="switcher-entry-label">${escapeHtml(entry.label)}</span>
      ${entry.community === true ? communityMarkHtml() : ''}
      ${Number.isInteger(entry.workspace) ? `<span class="switcher-entry-where">Workspace ${entry.workspace}</span>` : ''}
    </button>`).join('');
  light(index);
  if (as === 'view') { shownAt = performance.now(); root.focus(); }
}

core?.shellLink?.onMessage((topic, payload) => {
  if (topic !== 'switcher') return;
  if (payload?.type === 'show' && Array.isArray(payload.entries)) draw(payload.entries, payload.index, payload.mode === 'view' ? 'view' : 'hold', payload.max);
  else if (payload?.type === 'key' && typeof payload.key === 'string') press(payload.key);
  else if (payload?.type === 'hide') { mode = null; count = 0; root.innerHTML = ''; delete document.documentElement.dataset.switcher; }
});
root.tabIndex = -1;
root.addEventListener('mousedown', event => event.preventDefault());
root.addEventListener('click', event => {
  const entry = event.target.closest('[data-index]');
  if (entry) void core?.switcher?.pick(Number(entry.dataset.index));
});
// Between the tiles: nothing; a click elsewhere takes the keyboard away, and Task View lets go (blur, below).
// Task View's keys: here when it has the keyboard, or said by the main
// process (Hyprland's binds while it's open, wherever the keyboard is).
// Returns whether the key was Task View's.
function press(key) {
  if (mode !== 'view') return false;
  const across = Math.max(1, Math.floor(root.clientWidth / 176));
  const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across };
  if (key in moves) light(lit + moves[key]);
  else if (key === 'Enter' || key === ' ') void core?.switcher?.pick(lit);
  else if (key === 'Escape') void core?.switcher?.cancel();
  else return false;
  return true;
}
document.addEventListener('keydown', event => { if (press(event.key)) event.preventDefault(); });
// The keyboard taken elsewhere (a click on another window): Task View lets go.
// Not in its first moments: Hyprland settling where the keyboard goes as it
// opens (the button that opened it coming up) isn't you leaving it.
let shownAt = 0;
window.addEventListener('blur', () => { if (mode === 'view' && performance.now() - shownAt > 400) void core?.switcher?.cancel(); });
