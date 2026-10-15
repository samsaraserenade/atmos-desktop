/**
 * The Atmos session's taskbar (Linux; js/boot/session.js marks the page):
 * the sidebar's footer itself, taken out of the sidebar and laid along the
 * bottom of the screen, the same height and look. The same element, so
 * what it did there it does here: the ATMOS wordmark and version (and the
 * update notice), the Extensions and Settings buttons, the command bar in
 * place (command-bar.js). Panels and the sidebar stop above it, and
 * hyprland.lua keeps native windows off it (reserved_area).
 *
 *   left     the Atmos button: the wordmark (a click: the command bar, as Super)
 *   middle   the panels shown this session (taskbar-panels.js)
 *   right    the tray, in this order: Extensions, Settings, Network,
 *            Volume, Notifications, Clock (taskbar-tray.js)
 *
 * Atmos's own: nothing of an extension's can add to it.
 */
import { taskbarIcon } from './taskbar-icons.js';

export const inSession = document.documentElement.dataset.session !== undefined;
/** The shell's own windows have the taskbar (shell-host.cjs): this page doesn't draw one. */
export const inShell = document.documentElement.dataset.shell !== undefined;
/** Whether this page draws the taskbar itself (the session without the shell's windows). */
const ownTaskbar = inSession && !inShell;

/** The bar's element (the footer, moved), or null outside the session. */
export function taskbarElement() {
  return ownTaskbar ? document.getElementById('sidebar-footer') : null;
}

/** The tray's slots, in order; each a span the tray's items fill. */
// No Extensions button: Settings → Extensions has it, and what it said (an
// approval, an update, a failure) is Settings' dot (sidebar-shell.js).
export const TRAY_ORDER = Object.freeze(['network', 'volume', 'notifications', 'settings', 'clock']);

function build() {
  const bar = document.getElementById('sidebar-footer');
  if (!bar) return;
  bar.classList.add('is-taskbar');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Taskbar');
  // The middle: the panels (filled by taskbar-panels.js).
  const panels = document.createElement('div');
  panels.className = 'taskbar-panels';
  panels.setAttribute('role', 'tablist');
  panels.setAttribute('aria-label', 'Open panels');
  // The right: the tray, its slots in order; Settings is the footer's own button.
  const tray = document.createElement('div');
  tray.className = 'taskbar-tray';
  for (const slot of TRAY_ORDER) {
    const own = slot === 'settings' ? document.getElementById('sidebar-footer-settings') : null;
    const element = own || document.createElement('span');
    element.dataset.tray = slot;
    if (own) {
      // The footer's buttons, drawn from the bar's one icon set.
      own.classList.add('taskbar-tray-button');
      own.innerHTML = taskbarIcon('settings');
    } else {
      element.className = 'taskbar-tray-item';
    }
    tray.append(element);
  }
  bar.querySelector('.sidebar-footer-actions')?.remove();
  const brand = bar.querySelector('.sidebar-footer-brand');
  brand?.after(panels);
  panels.after(tray);
  document.body.append(bar);
}

// ── Auto-hide (Settings → Display → Taskbar) ──────────────────────────────
// The bar slides away and the workspace takes its space; the bottom edge
// (a 3 px strip) brings it back, and it stays while the pointer is on it,
// the command bar is open in it or a tray popover is open.
let edge = null;
let hideTimer = null;

/** Whether the taskbar hides itself. */
export const taskbarAutohide = () => document.documentElement.dataset.taskbarAutohide !== undefined;

function keepShown(bar) {
  return bar.matches(':hover') || bar.matches(':focus-within') || bar.classList.contains('is-commanding') || !!document.querySelector('.taskbar-popover');
}

function maybeHide() {
  const bar = taskbarElement();
  clearTimeout(hideTimer);
  if (!bar || !taskbarAutohide()) return;
  hideTimer = setTimeout(() => { if (!keepShown(bar)) bar.classList.remove('is-revealed'); }, 700);
}

function reveal() {
  clearTimeout(hideTimer);
  taskbarElement()?.classList.add('is-revealed');
}

/** The panels centred on the bar, as Windows 11 has them, or after ATMOS (Settings saves it). */
export function applyTaskbarCentre(on) {
  if (!ownTaskbar) return;
  if (on) document.documentElement.dataset.taskbarCentre = '';
  else delete document.documentElement.dataset.taskbarCentre;
}

/**
 * Turn auto-hide on or off here (Settings saves it and tells Hyprland). With
 * the shell's windows the taskbar is a window of its own; here, panels then
 * reach the bottom of the screen (html[data-taskbar-autohide]).
 */
export function applyTaskbarAutohide(on) {
  if (!inSession) return;
  if (on) document.documentElement.dataset.taskbarAutohide = '';
  else delete document.documentElement.dataset.taskbarAutohide;
  if (!ownTaskbar) return;
  if (on && !edge) {
    edge = document.createElement('div');
    edge.className = 'taskbar-edge';
    edge.addEventListener('pointerenter', reveal);
    document.body.append(edge);
  }
  if (!on) taskbarElement()?.classList.remove('is-revealed');
}

if (ownTaskbar) {
  build();
  const bar = taskbarElement();
  bar?.addEventListener('pointerleave', maybeHide);
  bar?.addEventListener('focusout', maybeHide);
  // The command bar closing, a popover going: hide again unless still in use.
  new MutationObserver(() => {
    if (!taskbarAutohide()) return;
    if (bar.classList.contains('is-commanding') || document.querySelector('.taskbar-popover')) reveal(); else maybeHide();
  }).observe(document.body, { childList: true });
  if (bar) new MutationObserver(() => { if (taskbarAutohide() && bar.classList.contains('is-commanding')) reveal(); else maybeHide(); }).observe(bar, { attributes: true, attributeFilter: ['class'] });
  window.atmosCore?.display?.taskbar?.().then(saved => {
    applyTaskbarAutohide(saved?.autohide === true);
    applyTaskbarCentre(saved?.centre === true);
  }, () => {});
}
// The shell's taskbar window: panels here stop above it, or reach the bottom while it hides itself.
if (inSession && inShell) {
  window.atmosCore?.display?.taskbar?.().then(saved => applyTaskbarAutohide(saved?.autohide === true), () => {});
}
// The shell's windows gave way this login (one failed, or ended Atmos as it
// started them): the taskbar is back in this window; said once.
if (inSession && !inShell) {
  void Promise.all([window.atmosCore?.updatePending?.().catch(() => null), window.atmosCore?.shellFellBack?.()]).then(([pending, why]) => {
    // An update waiting for a log-out: Atmos keeps to this window until then (main.js _checkHyprlandLua).
    if (pending) {
      void import('./toast.js').then(({ showToast }) => showToast({
        title: 'Log out to finish updating',
        detail: `Atmos was updated, but Hyprland still runs this login's rules (${pending}). The taskbar and sidebar are in Atmos's window until you log out (Ctrl+Alt+Delete) and back in.`,
        error: true, ms: 30000,
      }));
      return;
    }
    if (!why) return;
    void import('./toast.js').then(({ showToast }) => showToast({
      title: 'The taskbar is in Atmos\'s window for now',
      detail: `Its own window stopped working (${why}). It's tried again at your next login.`,
      error: true, ms: 12000,
    }));
  }, () => {});
}

