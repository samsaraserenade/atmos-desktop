/**
 * The Atmos session's taskbar (Linux; js/boot/session.js marks the page):
 * laid along the bottom of the screen: the Atmos button, the command bar in
 * place (command-bar.js). Panels stop above it, and hyprland.lua keeps native
 * windows off it (reserved_area).
 *
 *   left     the Atmos button: the wordmark (a click: the command bar, as Super)
 *   middle   the panels shown this session (taskbar-panels.js)
 *   right    the tray: the slots you have on (Clock and Now Playing, to start with)
 *            (taskbar-tray.js). Settings is in the launcher.
 */
import { inSession, inShell, TRAY_ORDER } from './session-flags.js';

export { inSession, inShell, TRAY_ORDER };
/** Whether this page draws the taskbar itself (the session without the shell's windows). */
const ownTaskbar = inSession && !inShell;

/** The bar's element (the footer, moved), or null outside the session. */
function taskbarElement() {
  return ownTaskbar ? document.getElementById('sidebar-footer') : null;
}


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
  // The right: the tray, its slots in order.
  const tray = document.createElement('div');
  tray.className = 'taskbar-tray';
  for (const slot of TRAY_ORDER) {
    const element = document.createElement('span');
    element.dataset.tray = slot;
    element.className = 'taskbar-tray-item';
    tray.append(element);
  }
  const brand = bar.querySelector('.sidebar-footer-brand');
  brand?.after(panels);
  panels.after(tray);
  document.body.append(bar);
}

// ── Auto-hide (Settings → Desktop → Taskbar) ──────────────────────────────
// The bar slides away and the workspace takes its space; the bottom edge
// (a 3 px strip) brings it back, and it stays while the pointer is on it,
// or the command bar is open in it.
let edge = null;
let hideTimer = null;

/** Whether the taskbar hides itself. */
const taskbarAutohide = () => document.documentElement.dataset.taskbarAutohide !== undefined;

function keepShown(bar) {
  return bar.matches(':hover') || bar.matches(':focus-within') || bar.classList.contains('is-commanding');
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
  // The command bar closing: hide again unless still in use.
  if (bar) new MutationObserver(() => { if (taskbarAutohide() && bar.classList.contains('is-commanding')) reveal(); else maybeHide(); }).observe(bar, { attributes: true, attributeFilter: ['class'] });
  window.atmosCore?.display?.taskbar?.().then(saved => {
    applyTaskbarAutohide(saved?.autohide === true);
  }, () => {});
}
// The shell's taskbar window: panels here stop above it, or reach the bottom while it hides itself.
if (inSession && inShell) {
  window.atmosCore?.display?.taskbar?.().then(saved => applyTaskbarAutohide(saved?.autohide === true), () => {});
}
// After a crash, the compositor's or Atmos's own: said once, with what it closed. (Not when the shell's windows gave
// way to it: that's said below.)
if (inSession) {
  window.atmosCore?.cameBack?.().then(async back => {
    if (!back || (!back.desktop && !inShell)) return;
    const { desktop, closed } = back;
    const { showToast } = await import('./toast.js');
    showToast({
      title: desktop ? 'The desktop crashed, and it\u2019s back' : 'Atmos restarted',
      detail: [!desktop && 'Something went wrong for a second.', closed.length && `${desktop ? 'Your open apps were closed' : 'Closed with it'}: ${closed.join(', ')}`].filter(Boolean).join(' '),
      actions: closed.length ? [{ label: closed.length > 1 ? 'Open them again' : 'Open it again', run: () => void window.atmosCore.openAgain() }] : [],
      stays: true,
    });
  }, () => {});
}
// The shell's windows gave way this login (one failed, or ended Atmos as it
// started them): the taskbar is back in this window; said once.
if (inSession && !inShell) {
  void Promise.all([window.atmosCore?.updatePending?.().catch(() => null), window.atmosCore?.shellFellBack?.()]).then(([pending, why]) => {
    // An update waiting for a log-out: Atmos keeps to this window until then (main.js _checkHyprlandLua).
    if (pending?.package) {
      void import('./toast.js').then(({ showToast }) => showToast({
        title: 'Finish updating Atmos',
        detail: 'Press Update, then log out. This version comes with a new window manager, which Update installs in the Terminal. Until then, the taskbar is in Atmos\'s window. By hand: curl -fsSL https://atmos.you/install | bash',
        actions: [{ label: 'Update', run: () => void window.atmosCore?.installPackage?.() }],
        error: true, ms: 10 * 60 * 1000,
      }));
      return;
    }
    if (pending) {
      void import('./toast.js').then(({ showToast }) => showToast({
        title: 'Log out to finish updating',
        detail: `Atmos was updated, but Hyprland still runs this login's rules (${pending.why}). The taskbar is in Atmos's window until you log out (Ctrl+Alt+Delete) and back in.`,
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

