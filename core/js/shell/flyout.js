/**
 * A taskbar flyout (shell-host.cjs showFlyout): a
 * window of its own above the taskbar's button, the size of what it draws
 * (Hyprland blurs a window's whole rectangle), with the keyboard while it's
 * open. The taskbar's window asks for one (taskbar-tray.js openPopover):
 *
 *   volume     the slider and mute (the tray's channels)
 *   calendar   the month, with the one before and after
 *   windows    an app's windows (several under one taskbar entry), each
 *              clicked as its own entry would be
 *   app        an app's menu (a window of its own: Atmos Browser's, a
 *              panel's; step 6): Quit, and what closing its window does
 *   snap       an Atmos window's snap layouts (step 8), below its maximise
 *              button while the pointer rests there: today's split layouts,
 *              each part a zone a click snaps that window to; it never takes
 *              the keyboard, and goes once the pointer has left it and the
 *              button (shell-host.cjs)
 *   clipboard  clipboard history (Super+V; main.js, clipboard-history.cjs),
 *              above the taskbar's right end: what was copied, newest
 *              first; Enter or a click pastes one in the window that had
 *              the keyboard, Delete removes it, the pin keeps it; sent
 *              again as it changes
 *
 * Esc closes it, the keyboard back where it was; a click elsewhere closes
 * it too, the keyboard left where the click put it.
 */
import { escapeHtml } from '../core/escape-html.js';
import { taskbarIcon } from '../core/taskbar-icons.js';
import { renderCalendar, watchOutputs } from '../core/taskbar-tray.js';
import { imageIcon } from './icons.js';
import { communityMarkHtml } from '../core/community-mark.js';
import { keyboardGrace } from '../core/keyboard-grace.js';

const core = window.atmosCore;
const root = document.createElement('div');
root.className = 'taskbar-popover flyout-window';
root.setAttribute('role', 'dialog');
root.tabIndex = -1;
document.body.append(root);

let kind = null;
let offVolume = null;

const close = focus => { if (kind) void core?.flyout?.close(focus); };

/** Tell the main process how big it's drawn: the window follows. */
const sizer = new ResizeObserver(() => {
  if (!kind) return;
  const box = root.getBoundingClientRect();
  void core?.flyout?.size(Math.ceil(box.width), Math.ceil(box.height));
});
sizer.observe(root);

function volume() {
  root.classList.add('taskbar-volume-popover');
  root.setAttribute('aria-label', 'Volume');
  root.innerHTML = `
    <div class="taskbar-popover-title">Volume</div>
    <div class="taskbar-slider-row">
      <button type="button" class="taskbar-mute" data-mute aria-pressed="false" title="Mute">${taskbarIcon('volumeX')}</button>
      <input type="range" min="0" max="100" step="1" aria-label="Volume">
      <span class="taskbar-slider-value"></span>
    </div>
    <div class="taskbar-outputs" role="group" aria-label="Output"></div>`;
  const range = root.querySelector('input');
  const show = value => {
    if (!value || kind !== 'volume') return;
    if (document.activeElement !== range) range.value = String(value.percent);
    root.querySelector('.taskbar-slider-value').textContent = value.muted ? 'Muted' : `${value.percent}%`;
    root.querySelector('[data-mute]').setAttribute('aria-pressed', String(value.muted));
  };
  range.addEventListener('input', () => { void core?.tray?.setVolume(Number(range.value)).then(show); });
  root.querySelector('[data-mute]').addEventListener('click', () => { void core?.tray?.toggleMute().then(show); });
  void core?.tray?.volume().then(show);
  // The outputs (speakers, headphones…): chosen here, read again as the volume changes (a choice elsewhere too).
  const readOutputs = watchOutputs(root.querySelector('.taskbar-outputs'), show, () => kind === 'volume');
  offVolume = core?.onVolumeChange?.(value => { show(value); readOutputs(); }) || null;
  range.focus();
}

function calendar() {
  root.classList.add('taskbar-calendar');
  root.setAttribute('aria-label', 'Calendar');
  const now = new Date();
  renderCalendar(root, { year: now.getFullYear(), month: now.getMonth() });
  root.focus();
}

function windows(data) {
  root.classList.add('taskbar-window-list');
  root.setAttribute('aria-label', data.title);
  root.innerHTML = `<div class="taskbar-popover-title">${escapeHtml(data.title)}</div>${data.windows.map(window => `
    <button type="button" class="taskbar-window-item${window.active ? ' active' : ''}${window.minimised ? ' is-minimised' : ''}" data-address="${escapeHtml(window.address)}" title="${escapeHtml(window.label)}">
      <span class="taskbar-entry-icon" aria-hidden="true">${imageIcon(window.icon, { mono: window.mono === true, fallback: taskbarIcon('window') })}</span>
      <span class="taskbar-window-title">${escapeHtml(window.label)}</span>
    </button>`).join('')}`;
  root.querySelector('.taskbar-window-item')?.focus();
}

function appMenu(data) {
  root.classList.add('taskbar-app-menu');
  root.setAttribute('aria-label', data.label);
  const choice = (value, label) => `
    <button type="button" class="taskbar-menu-item" role="menuitemradio" aria-checked="${data.closes === value}" data-closes="${value}">
      <span class="taskbar-menu-tick" aria-hidden="true">${data.closes === value ? '✓' : ''}</span>${label}
    </button>`;
  root.innerHTML = `
    <div class="taskbar-popover-title"><span class="taskbar-popover-name">${escapeHtml(data.label)}${data.hidden ? ' · running in the background' : ''}</span>${data.community === true ? communityMarkHtml() : ''}</div>
    ${data.closes === null ? '' : `<div class="taskbar-menu-label">Closing the window</div>
    ${choice('hide', 'Keeps it running in the background')}
    ${choice('quit', 'Quits it')}
    <div class="taskbar-menu-separator" role="separator"></div>`}
    <button type="button" class="taskbar-menu-item" role="menuitem" data-quit><span class="taskbar-menu-tick" aria-hidden="true"></span>Quit ${escapeHtml(data.label)}</button>`;
  root.querySelector('[data-quit]').addEventListener('click', () => { void core?.flyout?.close('back').then(() => core?.appWindows?.quit(data.id)); });
  for (const button of root.querySelectorAll('[data-closes]')) {
    button.addEventListener('click', () => { void core?.appWindows?.setCloses(data.id, button.dataset.closes).then(() => close('back')); });
  }
  root.querySelector('[data-quit]').focus();
}

// Clipboard history: the main process's list (previews of texts, thumbnails of pictures), drawn as sent.
const PICTURE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/;
function clipboardItem(item) {
  const id = escapeHtml(String(item.id));
  const content = item.kind === 'image'
    ? (typeof item.image === 'string' && PICTURE.test(item.image) ? `<img class="clipboard-picture" src="${item.image}" alt="Picture">` : '<span class="clipboard-text is-note">Picture</span>')
    : `<span class="clipboard-text">${escapeHtml(String(item.text ?? ''))}${item.more ? '…' : ''}</span>`;
  return `
    <div class="clipboard-item${item.pinned ? ' is-pinned' : ''}" data-id="${id}">
      <button type="button" class="clipboard-paste" data-paste="${id}" role="option" title="Paste">${content}</button>
      <span class="clipboard-actions">
        <button type="button" class="clipboard-action" data-pin="${id}" aria-pressed="${item.pinned === true}" title="${item.pinned ? 'Unpin' : 'Pin: kept through Clear all and restarts'}">${taskbarIcon('pin')}</button>
        <button type="button" class="clipboard-action" data-remove="${id}" title="Delete">${taskbarIcon('trash')}</button>
      </span>
    </div>`;
}
function clipboardList(data) {
  const items = Array.isArray(data?.items) ? data.items.filter(item => item && /^c[0-9]{1,12}$/.test(item.id)) : [];
  // The keyboard stays on the same item (or the one now in its place) through a redraw.
  const focused = document.activeElement?.closest?.('.clipboard-item');
  const at = focused ? [...root.querySelectorAll('.clipboard-item')].indexOf(focused) : -1;
  const focusedId = focused?.dataset.id;
  let body;
  if (data?.on === false) {
    body = `<div class="clipboard-empty"><div class="clipboard-empty-title">Clipboard history is off</div>
      <div>Turn it on to keep what you copy and paste it again from here.</div>
      <button type="button" class="clipboard-turn-on" data-turn-on>Turn on</button></div>`;
  } else if (!items.length) {
    body = '<div class="clipboard-empty"><div class="clipboard-empty-title">Nothing copied yet</div><div>What you copy shows here, to paste again with Super+V.</div></div>';
  } else {
    body = `<div class="clipboard-list" role="listbox" aria-label="Copied">${items.map(clipboardItem).join('')}</div>`;
  }
  root.innerHTML = `
    <div class="clipboard-head">
      <span class="taskbar-popover-title">Clipboard</span>
      ${items.some(item => !item.pinned) ? '<button type="button" class="clipboard-clear" data-clear>Clear all</button>' : ''}
    </div>${body}`;
  const pastes = [...root.querySelectorAll('.clipboard-paste')];
  const again = (focusedId && root.querySelector(`.clipboard-item[data-id="${CSS.escape(focusedId)}"] .clipboard-paste`)) || pastes[Math.min(Math.max(at, 0), pastes.length - 1)];
  (again || root.querySelector('[data-turn-on]') || root).focus();
}
function clipboard(data) {
  root.classList.add('clipboard-flyout');
  root.setAttribute('aria-label', 'Clipboard history');
  clipboardList(data);
}

// The snap layouts (shell-windows.cjs SNAP_LAYOUTS, from the main process): each a 2×2 grid of zones.
const CELL = value => Number.isInteger(value) && value >= 1 && value <= 2;
function snapLayouts(data) {
  root.classList.add('snap-layouts');
  root.setAttribute('aria-label', 'Snap layouts');
  const layouts = (Array.isArray(data?.layouts) ? data.layouts : []).filter(layout => Array.isArray(layout?.zones));
  root.innerHTML = `<div class="snap-layouts-row">${layouts.map(layout => `
    <div class="snap-layout" role="group" aria-label="${escapeHtml(layout.label)}">${layout.zones.filter(zone => Array.isArray(zone.at) && zone.at.every(CELL)).map(zone => `
      <button type="button" class="snap-zone" data-zone="${escapeHtml(zone.zone)}" aria-label="${escapeHtml(`${layout.label}: ${zone.label}`)}"
        style="grid-column:${zone.at[0]} / span ${zone.at[2]};grid-row:${zone.at[1]} / span ${zone.at[3]}"></button>`).join('')}
    </div>`).join('')}</div>`;
}
root.addEventListener('pointerenter', () => { if (kind === 'snap') void core?.flyout?.snapPointer(true); });
root.addEventListener('pointerleave', () => { if (kind === 'snap') void core?.flyout?.snapPointer(false); });

core?.shellLink?.onMessage((topic, payload) => {
  if (topic !== 'flyout') return;
  // Clipboard history changed while it's open: redrawn in place.
  if (payload?.type === 'clipboard') { if (kind === 'clipboard') clipboardList(payload.data); return; }
  offVolume?.(); offVolume = null;
  root.className = 'taskbar-popover flyout-window';
  root.innerHTML = '';
  kind = null;
  if (payload?.type !== 'show') return;
  kind = payload.kind;
  if (kind !== 'snap') grace.opened(); // the snap layouts never take the keyboard
  if (kind === 'volume') volume();
  else if (kind === 'calendar') calendar();
  else if (kind === 'windows' && payload.data) windows(payload.data);
  else if (kind === 'app' && payload.data) appMenu(payload.data);
  else if (kind === 'snap' && payload.data) snapLayouts(payload.data);
  else if (kind === 'clipboard' && payload.data) clipboard(payload.data);
});
root.addEventListener('click', event => {
  if (kind === 'clipboard') {
    const target = event.target.closest('[data-paste], [data-pin], [data-remove], [data-clear], [data-turn-on]');
    if (!target) return;
    if (target.dataset.paste) void core?.clipboardHistory?.paste(target.dataset.paste);
    else if (target.dataset.pin) void core?.clipboardHistory?.pin(target.dataset.pin, target.getAttribute('aria-pressed') !== 'true');
    else if (target.dataset.remove) void core?.clipboardHistory?.remove(target.dataset.remove);
    else if (target.hasAttribute('data-clear')) void core?.clipboardHistory?.clear();
    else if (target.hasAttribute('data-turn-on')) void core?.clipboardHistory?.setOn(true);
    return;
  }
  // A zone of a snap layout: the window it's for goes there (the main process knows which).
  const zone = event.target.closest('.snap-zone');
  if (zone && kind === 'snap') { void core?.flyout?.snap(zone.dataset.zone); return; }
  const item = event.target.closest('.taskbar-window-item');
  if (!item) return;
  // The window chosen takes the keyboard (the main process does as the taskbar would).
  void core?.flyout?.close('none').then(() => core?.windows?.click(item.dataset.address));
});
document.addEventListener('keydown', event => {
  if (!kind) return;
  if (event.key === 'Escape') { event.preventDefault(); close('back'); return; }
  if (document.activeElement?.type === 'range') return; // the volume's slider takes its own arrows
  // Clipboard history: Delete removes the item the keyboard is on.
  const copied = document.activeElement?.closest?.('.clipboard-item');
  if (kind === 'clipboard' && copied && event.key === 'Delete') { event.preventDefault(); void core?.clipboardHistory?.remove(copied.dataset.id); return; }
  // An app's windows, its menu, the volume's outputs, what was copied: ↑↓ between them.
  const items = [...root.querySelectorAll('.taskbar-window-item, .taskbar-menu-item, .clipboard-paste')];
  const at = items.indexOf(document.activeElement);
  if (items.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault();
    items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  }
});
// The keyboard taken elsewhere (a click on another window, the taskbar's button): closed, the keyboard left
// there. In its first moments, taken back once instead (keyboard-grace.js, as the command bar does): Hyprland
// settling as it opens isn't you leaving it (October 2026: the volume opened and closed at once).
const grace = keyboardGrace({ isOpen: () => !!kind, refocus: () => core?.flyout?.refocus?.(), leave: () => close('none') });
window.addEventListener('blur', () => grace.blurred());
