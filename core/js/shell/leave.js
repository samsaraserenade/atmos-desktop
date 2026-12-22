/**
 * The Ctrl+Alt+Delete screen (22 Dec 2026): the windows give way to
 * the wallpaper, darkened, and five things to do with the session are left. Its window covers the screen
 * (shell-host.cjs `leave`), made the first time it's asked for and kept
 * below the screen after. The main process says when it's shown (main.js
 * _openLeave) and does what's chosen, as the launcher's power commands do.
 *
 * Lock is lit first, not Shut down: Enter pressed by habit should never cost
 * anyone their work. ← → and Tab move, Enter or a click chooses, Esc or a
 * click beside them goes back. The key itself pressed again logs out in the
 * compositor (hyprland.lua atmosLeave), whatever happens here.
 */
import { taskbarIcon } from '../core/taskbar-icons.js';

const ACTIONS = [
  ['lock', 'Lock', 'lock'],
  ['sleep', 'Sleep', 'sleep'],
  ['reboot', 'Restart', 'restart'],
  ['shutdown', 'Shut down', 'power'],
  ['logout', 'Log out', 'logout'],
];
const MAX_WALLPAPER = 1920;
const VEIL = .9; // how dark the wallpaper is

const core = window.atmosCore;
const root = document.createElement('div');
root.className = 'leave';
root.setAttribute('role', 'dialog');
root.setAttribute('aria-label', 'Lock, sleep, restart, shut down or log out');
root.innerHTML = `
  <canvas class="leave-wallpaper"></canvas><div class="leave-veil"></div>
  <div class="leave-row">${ACTIONS.map(([action, label, icon], at) => `
    <button type="button" class="leave-choice" data-action="${action}" style="--from:${(ACTIONS.length - 1) / 2 - at}">
      <span class="leave-icon">${taskbarIcon(icon)}</span><span class="leave-label">${label}</span>
    </button>`).join('')}
  </div>
  <p class="leave-said" role="status"></p>`;
document.body.append(root);

const choices = [...root.querySelectorAll('.leave-choice')];
const said = root.querySelector('.leave-said');
const wallpaper = root.querySelector('.leave-wallpaper');
let open = false;
let busy = false;  // one chosen, being done

const light = at => choices[(at + choices.length) % choices.length].focus({ preventScroll: true });
const lit = () => Math.max(0, choices.indexOf(document.activeElement));

const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
/**
 * What it's drawn on: the wallpaper (a JPEG's bytes; null: none, the plain workspace colour) with the veil already in it, one
 * layer of pixels at most 1920 wide. Asked for after a few idle seconds, the graphics card is at its lowest speed and
 * stays there 0.42 s (22 Dec, measured: 210 MHz), longer than it takes to open, so it has to be cheap: one layer,
 * there at once. Faded in, it still lagged: every window's blur under it was drawn again each frame.
 */
let still = null;  // the wallpaper's JPEG
let drawnAs = null; // the still and veil the canvas has
async function drawWallpaper() {
  const veil = getComputedStyle(document.documentElement).getPropertyValue('--workspace-rgb').trim();
  if (drawnAs?.still === still && drawnAs.veil === veil) return;
  drawnAs = { still, veil };
  root.classList.remove('has-wallpaper');
  if (!still) { wallpaper.width = wallpaper.height = 1; return; }
  try {
    let picture = await createImageBitmap(still);
    if (picture.width > MAX_WALLPAPER) {
      const whole = picture;
      picture = await createImageBitmap(whole, { resizeWidth: MAX_WALLPAPER, resizeHeight: Math.round(whole.height * MAX_WALLPAPER / whole.width), resizeQuality: 'high' });
      whole.close();
    }
    wallpaper.width = picture.width;
    wallpaper.height = picture.height;
    const paint = wallpaper.getContext('2d', { alpha: false });
    paint.drawImage(picture, 0, 0);
    paint.fillStyle = `rgba(${veil},${VEIL})`;
    paint.fillRect(0, 0, wallpaper.width, wallpaper.height);
    picture.close();
    root.classList.add('has-wallpaper');
  } catch (error) { console.warn(`[leave] the wallpaper can’t be drawn: ${error.message}`); }
}

async function show(payload) {
  open = true;
  busy = false;
  said.textContent = '';
  delete root.dataset.chosen;
  for (const choice of choices) choice.classList.remove('is-chosen');
  light(0);
  if ('still' in payload) still = payload.still ? new Blob([payload.still], { type: 'image/jpeg' }) : null;
  await drawWallpaper();
  if (open) root.classList.add('is-open');
}
function clear() {
  open = false;
  root.classList.remove('is-open');
}
async function close() {
  if (!open) return;
  clear();
  void core?.leave?.closing();
  // Cleared on the screen before its window goes, so the next opening never starts with this one's last frame.
  await frame(); await frame();
  // Asked for again meanwhile: it stays.
  if (!open) void core?.leave?.close();
}
async function choose(choice) {
  if (!open || busy) return;
  busy = true;
  said.textContent = '';
  root.dataset.chosen = '';
  choice.classList.add('is-chosen');
  const action = choice.dataset.action;
  if (action === 'shutdown') clear();
  const answer = await Promise.resolve(core?.leave?.choose(action)).catch(error => ({ ok: false, error: error.message }));
  if (answer?.ok) return;
  busy = false;
  delete root.dataset.chosen;
  choice.classList.remove('is-chosen');
  said.textContent = answer?.error || 'That didn\u2019t work';
}

root.addEventListener('click', event => {
  const choice = event.target.closest('.leave-choice');
  if (choice) void choose(choice); else void close();
});
root.addEventListener('pointermove', event => {
  const choice = event.target.closest('.leave-choice');
  if (choice && !busy && document.activeElement !== choice) choice.focus({ preventScroll: true });
});
// Never nothing lit: Enter always has one to choose.
root.addEventListener('focusout', event => { if (open && !event.relatedTarget && document.hasFocus()) light(choices.indexOf(event.target)); });
document.addEventListener('contextmenu', event => event.preventDefault());
document.addEventListener('keydown', event => {
  if (!open) return;
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1, Tab: event.shiftKey ? -1 : 1 }[event.key];
  if (event.key === 'Escape') { event.preventDefault(); void close(); }
  else if (step) { event.preventDefault(); if (!busy) light(lit() + step); }
  // A key held from before it opened never chooses.
  else if ((event.key === 'Enter' || event.key === ' ') && event.repeat) event.preventDefault();
});

core?.shellLink?.onMessage((topic, payload) => {
  if (topic !== 'leave') return;
  if (payload?.type === 'show') void show(payload);
  else if (payload?.type === 'hide') clear();
});
void core?.leave?.ready();
