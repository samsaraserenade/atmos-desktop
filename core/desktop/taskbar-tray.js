/**
 * The taskbar's tray (taskbar.js): the slots, which are plugins'
 * (taskbar-slots.cjs; the clock is one), and before them, while the screen
 * is being recorded, a red dot with how long and how big (a click stops it):
 * Atmos's own, which no plugin can take away. A notification is one of
 * the slots while there is one, Atmos's own too. And what opens above the
 * taskbar: an app's windows and its menu.
 */
import { inShell, onDesktop } from '../shared/session-flags.js';
import { slotDrag as dragSlots, MOVABLE } from './slot-drag.js';
import { imageIcon } from '../shared/icons.js';
import { tabDrag } from '../sdk/tab-drag.js';
import { playNotificationSound } from '../shared/notification-sound.js';

const slot = name => document.querySelector(`#sidebar-footer .taskbar-tray [data-tray="${name}"]`);

// ── What opens above the taskbar ───────────
// A flyout: a window of its own above the taskbar, the size of what it draws (pages/flyout.js), which takes
// the keyboard while it's open. The taskbar's window only asks for it.
// (The shell's taskbar window: shell.js marks it before this module loads.)
const asFlyouts = document.documentElement.dataset.surface === 'taskbar';
let flyoutOpen = null;   // { owner, key }
let flyoutClosed = null; // { owner, key, at }: one just closed (a click on its button closes, never reopens)
const sameAs = (entry, owner, key) => !!entry && (entry.owner === owner || (key !== null && entry.key === key));
if (asFlyouts) {
  window.atmosCore?.shellLink?.onMessage((topic, payload) => {
    if (topic !== 'flyout' || payload?.type !== 'hide' || !flyoutOpen) return;
    flyoutOpen.owner.setAttribute('aria-expanded', 'false');
    flyoutClosed = { ...flyoutOpen, at: performance.now() };
    flyoutOpen = null;
  });
}
/**
 * The flyout `kind` with `data`, above `owner` (its left edge with `align: 'left'`, else its right); a second click on
 * the same owner (or one with the same `key`: an owner drawn again) closes it.
 */
export function toggleFlyout(owner, { kind, data = null, align = 'right', key = null }) {
  if (sameAs(flyoutOpen, owner, key)) { void window.atmosCore?.flyout?.close('back'); return; }
  // Its button pressed as the flyout closed for it (the click took the keyboard): closed it stays.
  if (sameAs(flyoutClosed, owner, key) && performance.now() - flyoutClosed.at < 400) return;
  const rect = owner.getBoundingClientRect();
  flyoutOpen = { owner, key };
  owner.setAttribute('aria-expanded', 'true');
  void window.atmosCore?.flyout?.open({ kind, data, align, anchor: Math.round(align === 'left' ? rect.left : rect.right) });
}

// ── The slots: plugins' (taskbar-slots.cjs) ─────────────────────
// Each drawn the same way from the same few words ({ text, sub, title, image }), so
// they look like one taskbar. Which there are, and their order, the main
// process says; dragged along the bar, to its left, centre or right, a slot stays where it's let go. A
// click is its plugin's own where it says so (Now Playing's pauses), else
// opens its small panel above it, else its plugin's panel, if it has either.
const link = window.atmosCore?.shellLink;
let every = [];        // the main process's list
let slots = [];        // this screen's of them, and the apps' place
let slotDrag = null;
const thisScreen = document.documentElement.dataset.screen ?? null, otherScreen = thisScreen !== null; // another than the main one, by name

function drawSlot(element, { key, label, icon, opens, shows }) {
  if (key === 'notice' ? !shows : (element.hidden = !shows)) return; // a notification shows and hides itself (moveNotice)
  const mark = imageIcon(icon, { mono: true });
  if (element.dataset.icon !== (icon || '')) {
    element.dataset.icon = icon || '';
    element.innerHTML = `${mark}<span class="taskbar-slot-lines"><span class="taskbar-slot-text"></span><span class="taskbar-slot-sub"></span></span>`;
  }
  let image = element.querySelector('.taskbar-slot-image');
  if (shows.image && !image) { image = Object.assign(document.createElement('img'), { className: 'taskbar-slot-image', alt: '', draggable: false, decoding: 'sync' }); element.append(image); }
  if (!shows.image) image?.remove();
  else if (image.src !== shows.image) image.src = shows.image;
  element.querySelector('.taskbar-slot-text').textContent = shows.text;
  element.querySelector('.taskbar-slot-sub').textContent = shows.sub;
  element.title = shows.title || label;
  element.classList.toggle('opens', opens);
  element.classList.toggle('is-dim', shows.dim === true);
  element.classList.toggle('is-up', shows.tone === 'up');
  element.classList.toggle('is-down', shows.tone === 'down');
  element.classList.toggle('is-read', shows.read === true);
  if (opens) { element.setAttribute('role', 'button'); element.tabIndex = 0; element.setAttribute('aria-label', `${label}: ${[shows.text, shows.sub].filter(Boolean).join(', ')}`); }
}

/** A notification comes, goes, or gives its place to the next: it opens out to its width, what's beside it making way. */
const NOTICE_MOVE = { duration: 340, easing: 'cubic-bezier(.2, .7, .2, 1)' };
let noticeSaid = null, noticeWide = 0; // what it said last, or null, and how wide it was
function moveNotice(element, shows) {
  const said = shows && `${shows.text}\n${shows.sub}`;
  if (said === noticeSaid) return;
  const was = noticeSaid !== null;
  noticeSaid = said;
  if (shows) element.hidden = false;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const from = was ? noticeWide : 0;
  for (const animation of element.getAnimations()) if (animation.id === 'notice') animation.cancel();
  if (still) { element.hidden = !shows; return; }
  if (shows) noticeWide = element.offsetWidth;
  if (shows && was) { element.animate([{ width: `${from}px`, opacity: .3 }, { width: `${noticeWide}px`, opacity: 1 }], { ...NOTICE_MOVE, id: 'notice' }); return; }
  const shut = { width: '0px', paddingInline: '0px', marginRight: '-4px', opacity: 0 }; // the gap beside it too
  const open = { width: `${shows ? noticeWide : from}px`, paddingInline: '10px', marginRight: '0px', opacity: 1 };
  const moving = element.animate(shows ? [shut, open] : [open, shut], { ...NOTICE_MOVE, id: 'notice' });
  if (!shows) moving.onfinish = () => { element.hidden = true; };
}

// The trays by place: the shell's taskbar has three; the desktop page's own, in its backup window, the right one alone.
const trays = () => [...document.querySelectorAll('#sidebar-footer .taskbar-tray')];

function drawSlots() {
  if (slotDrag?.dragging) return;
  const places = trays();
  if (!places.length) return;
  const there = new Map(places.flatMap(tray => [...tray.querySelectorAll('.taskbar-slot')]).map(element => [element.dataset.tray, element]));
  const drawn = slots.map(item => {
    // The recorder's mark (setupRecording) and the apps' icons draw themselves: only their place is the list's.
    if (item.key === 'record' || item.key === 'apps') return { element: slot(item.key), tray: places.find(tray => tray.dataset.side === item.side) || places.at(-1) };
    let element = there.get(item.key);
    if (!element) {
      element = document.createElement('span');
      element.className = 'taskbar-tray-item taskbar-slot';
      element.dataset.tray = item.key;
      element.hidden = item.key === 'notice';
    }
    there.delete(item.key);
    drawSlot(element, item);
    return { element, tray: places.find(tray => tray.dataset.side === item.side) || places.at(-1) };
  }).filter(item => item.element); // the backup window's apps have no place in its tray
  for (const element of there.values()) element.remove();
  // Moved only when the order or its place changed: one that's in its place keeps the keyboard.
  for (const tray of places) {
    const elements = drawn.filter(item => item.tray === tray).map(item => item.element), now = [...tray.children].filter(element => slots.length && element.dataset.tray);
    if (now.length !== elements.length || now.some((element, index) => element !== elements[index])) tray.append(...elements);
  }
  const notice = slots.find(item => item.key === 'notice'), box = slot('notice');
  if (notice && box) moveNotice(box, notice.shows);
}

/** The slots as they stand on the bar after a drag, kept. */
function keepSlots() {
  const shown = trays().flatMap(tray => [...tray.querySelectorAll(MOVABLE)].map(element => ({ key: element.dataset.tray, side: tray.dataset.side })));
  const drawn = shown.map(({ key, side }) => ({ ...every.find(item => item.key === key), ...(side && { side }) }));
  let at = 0;
  slots = slots.map(item => (shown.some(each => each.key === item.key) ? drawn[at++] : item));
  void window.atmosCore?.taskbar?.arrangeSlots?.(slots.map(item => item.key), Object.fromEntries(shown.filter(item => item.side).map(item => [item.key, item.side])));
  drawSlots();
}

function openSlot(key) {
  const item = slots.find(each => each.key === key);
  if (!item?.opens) return;
  if (item.click) { void window.atmosCore?.taskbar?.clickSlot?.(key); return; }
  // Its small panel is a window's (the shell's flyout); without the shell's windows, its panel if it has one.
  if (item.popup && asFlyouts) toggleFlyout(slot(key), { kind: 'slot', data: { key } }, { align: item.side === 'left' ? 'left' : 'right', key });
  else if (asFlyouts) link?.send('slot-open', { key });
  else void import('../plugins/plugin-frame-host.js').then(host => host.showPluginPanel(key));
}

function setupSlots() {
  const bar = document.getElementById('sidebar-footer'), tray = trays().at(-1);
  const api = window.atmosCore?.taskbar;
  if (!tray) return;
  // Each on one screen's taskbar, the main one's until you drag it over; the apps' place is every one's.
  const mine = item => !asFlyouts || item.key === 'apps' || (item.screen ?? null) === thisScreen;
  const take = list => { every = Array.isArray(list) ? list : []; slots = every.filter(mine); drawSlots(); };
  let told = false;
  // Said once it's drawn: a screenshot waits for what a box keeps out of it (taskbar-main.cjs). Its next frame, then past it.
  const drawnSay = serial => requestAnimationFrame(() => setTimeout(() => api?.slotsDrawn?.(serial, slots.map(item => item.key)), 0));
  link?.onMessage((topic, payload) => { if (topic === 'slots') { told = true; take(payload?.list); drawnSay(payload?.serial); } else if (topic === 'notification-sound' && !otherScreen) playNotificationSound(); });
  void Promise.resolve(api?.slots?.()).then(list => { if (!told) take(list); }, () => {});
  const keyOf = event => event.target.closest?.('.taskbar-slot')?.dataset.tray;
  bar.addEventListener('click', event => { const key = keyOf(event); if (key) openSlot(key); });
  // A notification: away without opening it.
  const away = event => { if (keyOf(event) === 'notice') { event.preventDefault(); void api?.dismissNotice?.(); } };
  bar.addEventListener('contextmenu', event => {
    away(event);
    const item = slots.find(each => each.key === keyOf(event));
    if (item?.icon !== undefined && item.key !== 'notice') { event.preventDefault(); void api?.clickSlot?.(item.key, true); } // a plugin's: its own
  });
  bar.addEventListener('auxclick', event => { if (event.button === 1) away(event); });
  bar.addEventListener('keydown', event => {
    const key = keyOf(event);
    if (key === 'notice' && event.key === 'Delete') { away(event); return; }
    if (key && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openSlot(key); }
  });
  if (tray.dataset.side) { slotDrag = dragSlots(bar, {
    onDrop: keepSlots, onCancel: drawSlots,
    onOver: (item, x) => (item.matches('.taskbar-slot') ? api?.slotOver?.(item.dataset.tray, x) : false),
  }); return; }
  slotDrag = tabDrag(tray, {
    items: MOVABLE, capture: 'move', glide: false, strip: 'is-arranging', held: 'is-dragging',
    onDrop(element, from, to) {
      const items = [...tray.querySelectorAll(MOVABLE)];
      if (to !== from) { items.splice(to, 0, ...items.splice(from, 1)); tray.append(...items); keepSlots(); } else drawSlots();
    },
  });
}

// ── A recording running ───────────────────────────────────────────
// So a recording can't run unnoticed.
// The label at the top of the screen is shown only before and after (never in the video); this stays while it runs.
const clockText = ms => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};
const sizeText = bytes => (!(bytes > 0) ? '' : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

function setupRecording() {
  const api = window.atmosCore?.recording;
  const element = slot('record');
  if (!api?.state || !element) return;
  element.classList.add('taskbar-record');
  element.setAttribute('role', 'button');
  element.tabIndex = 0;
  element.innerHTML = '<span class="taskbar-slot-lines"><span class="taskbar-slot-text"></span><span class="taskbar-slot-sub"></span></span><span class="taskbar-record-dot" aria-hidden="true"></span>';
  element.hidden = true;
  let state = { recording: false }, ticker = null;
  const draw = () => {
    element.hidden = !state.recording;
    if (!state.recording) return;
    const time = state.started ? clockText(Date.now() - state.started) : '';
    element.querySelector('.taskbar-slot-text').textContent = time;
    element.querySelector('.taskbar-slot-sub').textContent = sizeText(state.bytes);
    element.title = `Recording the screen${time ? ` · ${time}` : ''}${state.bytes ? ` · ${sizeText(state.bytes)}` : ''} — click or Super+Shift+R to stop`;
    element.setAttribute('aria-label', element.title);
  };
  const apply = next => {
    state = next && typeof next === 'object' ? next : { recording: false };
    clearInterval(ticker); ticker = null;
    if (state.recording) ticker = setInterval(draw, 1000);
    draw();
  };
  const stop = () => { if (state.recording) void api.toggle(); };
  element.addEventListener('click', stop);
  element.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); stop(); } });
  api.onChange?.(apply);
  void api.state().then(apply, () => {});
}

let started = false;
/** The tray in a taskbar: this page's own (the session without the shell's windows), or the shell's taskbar window's (pages/taskbar.js). */
export function startTray() {
  if (started) return;
  started = true;
  if (!otherScreen) setupRecording();
  setupSlots();
}
if (onDesktop && !inShell) startTray();

