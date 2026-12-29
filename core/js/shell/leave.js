/**
 * The Ctrl+Alt+Delete screen (22 Dec 2026): the windows give way to
 * the wallpaper, darkened, and five things to do with the session are left. Its window covers the screen
 * (shell-host.cjs `leave`), made the first time it's asked for and kept
 * below the screen after. The main process says when it's shown
 * (leave-main.cjs _openLeave) and does what's chosen, as the launcher's power commands do.
 *
 * Lock is lit first, not Shut down: Enter pressed by habit should never cost
 * anyone their work (Alt+F4 on the desktop lights Shut down: it asked for that,
 * and Enter is still held). The one lit is always in the middle: ← → and Tab move
 * the row, which goes round, so there are two on each side of it. The mouse
 * never moves it (what you point at would run away). Enter or the mouse, held
 * till its circle has filled, chooses; let go before, it drains. Esc or a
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
const HOLD_MS = 500;

const core = window.atmosCore;
const root = document.createElement('div');
root.className = 'leave';
root.setAttribute('role', 'dialog');
root.setAttribute('aria-label', 'Lock, sleep, restart, shut down or log out');
root.innerHTML = `
  <canvas class="leave-wallpaper"></canvas><div class="leave-veil"></div>
  <div class="leave-row">${ACTIONS.map(([action, label, icon]) => `
    <button type="button" class="leave-choice" data-action="${action}">
      <span class="leave-icon">${taskbarIcon(icon)}<span class="leave-fill" aria-hidden="true">${taskbarIcon(icon)}</span></span><span class="leave-label">${label}</span>
    </button>`).join('')}
  </div>
  <p class="leave-said" role="status"></p>`;
document.body.append(root);

const choices = [...root.querySelectorAll('.leave-choice')];
const said = root.querySelector('.leave-said');
const wallpaper = root.querySelector('.leave-wallpaper');
let open = false;
let busy = false;  // one chosen, being done

let middle = 0;    // the one in the middle: lit, and what Enter chooses
/**
 * The row is one thing with one place: how far round it is (1: a choice along). Everyone's place comes from it, so
 * pressed however fast they stay evenly spaced, and one goes from an end to the other where it can't be seen
 * (shell.css --seen). A spring that never goes past: a press while it's moving only gives it further to go.
 */
const row = { at: 0, to: 0, speed: 0, last: 0, moving: false };
const PULL = 27; // a second⁻¹: there in under a fifth of one
const round = far => { const n = choices.length; return ((far + n / 2) % n + n) % n - n / 2; };
function place() {
  for (const [index, choice] of choices.entries()) choice.style.setProperty('--at', round(index - row.at).toFixed(4));
}
function move(now) {
  if (!row.moving) return;
  const t = Math.min(.05, Math.max(0, (now - row.last) / 1000)), off = row.at - row.to, c = row.speed + PULL * off, e = Math.exp(-PULL * t);
  row.last = now;
  row.at = row.to + (off + c * t) * e;
  row.speed = (row.speed - PULL * c * t) * e;
  if (Math.abs(row.at - row.to) < .001 && Math.abs(row.speed) < .01) settle();
  else { place(); requestAnimationFrame(move); }
}
function settle() {
  row.at = row.to = middle;
  row.speed = 0;
  row.moving = false;
  place();
  root.classList.remove('is-moving');
}
/** One of them to the middle, the shorter way, or `step` along. */
function light(at, step = Math.round(round(at - row.to))) {
  middle = (at + choices.length) % choices.length;
  row.to += step;
  choices[middle].focus({ preventScroll: true });
  if (!root.classList.contains('is-open') || matchMedia('(prefers-reduced-motion:reduce)').matches) { settle(); return; }
  if (row.moving || !step) return;
  row.moving = true;
  row.last = performance.now();
  root.classList.add('is-moving');
  requestAnimationFrame(move);
}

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

/** One held: its circle fills, and full, it's chosen. Let go: it drains from where it was, and holding it again goes on from there. */
let held = null;
const fillOf = choice => choice.querySelector('.leave-fill');
const filling = choice => fillOf(choice).getAnimations().find(animation => animation.id === 'hold');
function hold(choice) {
  if (!open || busy || held) return;
  held = choice;
  said.textContent = '';
  let animation = filling(choice);
  if (animation) { animation.updatePlaybackRate(1); animation.play(); return; }
  animation = fillOf(choice).animate({ clipPath: ['inset(100% 0 0 0)', 'inset(0 0 0 0)'] }, { id: 'hold', duration: HOLD_MS, easing: 'linear', fill: 'forwards' });
  animation.onfinish = () => {
    if (held !== choice) { animation.cancel(); return; } // drained
    held = null;
    void choose(choice);
  };
}
function letGo() {
  if (!held) return;
  const choice = held, animation = filling(choice);
  held = null;
  if (animation) { animation.updatePlaybackRate(-2.5); animation.play(); }
  if (open) said.textContent = `Hold to ${choice.querySelector('.leave-label').textContent.toLowerCase()}`;
}
function empty() {
  held = null;
  for (const choice of choices) filling(choice)?.cancel();
}

async function show(payload) {
  open = true;
  busy = false;
  said.textContent = '';
  delete root.dataset.chosen;
  for (const choice of choices) choice.classList.remove('is-chosen');
  empty();
  light(Math.max(0, ACTIONS.findIndex(([action]) => action === payload.lit)));
  settle();
  if ('still' in payload) still = payload.still ? new Blob([payload.still], { type: 'image/jpeg' }) : null;
  await drawWallpaper();
  if (open) root.classList.add('is-open');
}
function clear() {
  open = false;
  held = null;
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
  light(choices.indexOf(choice));
  root.dataset.chosen = '';
  choice.classList.add('is-chosen');
  const action = choice.dataset.action;
  if (action === 'shutdown') clear();
  const answer = await Promise.resolve(core?.leave?.choose(action)).catch(error => ({ ok: false, error: error.message }));
  if (answer?.ok) return;
  busy = false;
  empty();
  delete root.dataset.chosen;
  choice.classList.remove('is-chosen');
  said.textContent = answer?.error || 'That didn\u2019t work';
}

// The keyboard stays with the one in the middle, whatever the mouse holds.
let pressedBeside = false;
root.addEventListener('mousedown', event => event.preventDefault());
root.addEventListener('pointerdown', event => {
  const choice = event.target.closest('.leave-choice');
  pressedBeside = !choice;
  if (choice && event.button === 0) hold(choice);
});
root.addEventListener('pointermove', event => { if (event.buttons && held && event.target.closest('.leave-choice') !== held) letGo(); });
for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, letGo);
root.addEventListener('click', event => {
  if (!event.target.closest('.leave-choice') && pressedBeside) void close();
});
root.addEventListener('focusout', event => { if (open && !event.relatedTarget && document.hasFocus()) choices[middle].focus({ preventScroll: true }); });
document.addEventListener('contextmenu', event => event.preventDefault());
document.addEventListener('keydown', event => {
  if (!open) return;
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1, Tab: event.shiftKey ? -1 : 1 }[event.key];
  if (event.key === 'Escape') { event.preventDefault(); void close(); }
  else if (step) { event.preventDefault(); if (!busy) { letGo(); said.textContent = ''; light(middle + step, step); } }
  // A key held from before it opened never chooses.
  else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (!event.repeat) hold(choices[middle]); }
});
document.addEventListener('keyup', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); letGo(); } });

core?.shellLink?.onMessage((topic, payload) => {
  if (topic !== 'leave') return;
  if (payload?.type === 'show') void show(payload);
  else if (payload?.type === 'hide') clear();
});
void core?.leave?.ready();
