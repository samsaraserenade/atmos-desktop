/**
 * The taskbar's tray (taskbar.js): the clock, the time and date in the system's
 * time zone, and nothing else. Atmos's own: no extension adds to it. And what
 * opens above the taskbar: an app's windows and its menu.
 */
import { inSession, inShell } from './session-flags.js';
import { onEscape } from './shortcuts.js';

const slot = name => document.querySelector(`#sidebar-footer .taskbar-tray [data-tray="${name}"]`);

// ── A popover above the taskbar ───────────
let popover = null; // { element, owner }

/** Close the popover open on the taskbar, if any. */
export function closePopover() {
  if (!popover) return;
  popover.owner.setAttribute('aria-expanded', 'false');
  popover.element.remove();
  popover = null;
}

// With the shell's windows, a popover is a flyout: a window of its own above
// the taskbar, the size of what it draws (js/shell/flyout.js), which takes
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
function toggleFlyout(owner, { kind, data = null }, { align, key }) {
  if (sameAs(flyoutOpen, owner, key)) { void window.atmosCore?.flyout?.close('back'); return; }
  // Its button pressed as the flyout closed for it (the click took the keyboard): closed it stays.
  if (sameAs(flyoutClosed, owner, key) && performance.now() - flyoutClosed.at < 400) return;
  const rect = owner.getBoundingClientRect();
  flyoutOpen = { owner, key };
  owner.setAttribute('aria-expanded', 'true');
  void window.atmosCore?.flyout?.open({ kind, data, align, anchor: Math.round(align === 'left' ? rect.left : rect.right) });
}

/**
 * A popover above `owner`, `build` filling it; a second click on the same
 * owner (or one with the same `key`: an owner drawn again) closes it.
 * Aligned to the owner's right edge (the tray), or its left (`align:
 * 'left'`: the shell taskbar's list of an app's windows). With the shell's
 * windows, `flyout` ({ kind, data }) is asked for instead (null returned).
 */
export function openPopover(owner, build, { align = 'right', key = null, flyout = null } = {}) {
  if (asFlyouts && flyout) { toggleFlyout(owner, flyout, { align, key }); return null; }
  if (popover && (popover.owner === owner || (key !== null && popover.key === key))) { closePopover(); return null; }
  closePopover();
  const element = document.createElement('div');
  element.className = 'taskbar-popover';
  element.setAttribute('role', 'dialog');
  build(element);
  document.body.append(element);
  const anchor = owner.getBoundingClientRect();
  const bar = document.getElementById('sidebar-footer').getBoundingClientRect();
  element.style.bottom = `${innerHeight - bar.top + 8}px`;
  if (align === 'left') element.style.left = `${Math.max(8, Math.min(anchor.left, innerWidth - element.offsetWidth - 8))}px`;
  else element.style.right = `${Math.max(8, innerWidth - anchor.right)}px`;
  owner.setAttribute('aria-expanded', 'true');
  popover = { element, owner, key };
  return element;
}

/** The popover open, if any: { element, owner, key }. */
export function openPopoverInfo() {
  return popover;
}

// ── The clock ─────────────────────────────────────────────────────
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function setupClock() {
  const element = slot('clock');
  element.classList.add('taskbar-clock');
  element.innerHTML = '<span class="taskbar-clock-time"></span><span class="taskbar-clock-date"></span>';
  let next = null;
  const tick = () => {
    clearTimeout(next);
    const now = new Date();
    element.querySelector('.taskbar-clock-time').textContent = timeFormat.format(now);
    element.querySelector('.taskbar-clock-date').textContent = dateFormat.format(now);
    element.title = longDate.format(now);
    // The next minute, on the minute.
    next = setTimeout(tick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
  };
  tick();
  // Woken from sleep (18 Nov): Chromium's timers stand still while the computer sleeps, so the next minute's tick
  // came up to a minute late and the old time showed meanwhile. The main process says so (powerMonitor 'resume').
  window.atmosCore?.shellLink?.onMessage(topic => { if (topic === 'clock') tick(); });
}

let started = false;
/** The tray in a taskbar: this page's own (the session without the shell's windows), or the shell's taskbar window's (js/shell/taskbar.js). */
export function startTray() {
  if (started) return;
  started = true;
  setupClock();
  onEscape({ priority: 95, isOpen: () => !!popover, close: closePopover });
  document.addEventListener('pointerdown', event => {
    if (!popover || popover.element.contains(event.target) || popover.owner.contains(event.target)) return;
    if (popover.key !== null && event.target.closest?.(`[data-popover-key="${CSS.escape(popover.key)}"]`)) return;
    closePopover();
  }, true);
}
if (inSession && !inShell) startTray();

