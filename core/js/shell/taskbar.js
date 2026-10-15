/**
 * The shell's taskbar window (shell-host.cjs):
 * along the bottom of the screen, pinned over every window. What the
 * desktop page's own taskbar was (taskbar.js), now for every window:
 *
 *   left     ATMOS: the command bar (as Super tapped alone)
 *   middle   Atmos's open panels (the desktop window says which:
 *            shell-link.js), then the other apps (the window model:
 *            windows.cjs), one entry per app with its icon, in the order
 *            its first window opened (taskbar-model.js groupWindows); lit
 *            while one of its windows has the keyboard, dim while all are
 *            minimised. A click on a panel shows it. A click on an app with
 *            one window, as on Windows: focus it, minimise it if it has the
 *            keyboard, put it back if minimised (the main process does it);
 *            with several, a list of them above it (a flyout), each
 *            clicked the same way. A middle or right click closes a panel.
 *            An app's own window (Atmos Browser's, a panel's; step 6):
 *            right-click for its menu (Quit; what closing it does); closed
 *            but kept running, its entry stays, marked as running in the
 *            background, and a click shows it again.
 *   right    the tray (taskbar-tray.js, the same as the desktop's was):
 *            Network, Volume, Notifications, Settings, the clock
 *
 * The window is the bar and nothing else (Hyprland blurs a window's whole
 * rectangle): the tray's popovers and an app's list of windows are flyouts,
 * windows of their own (js/shell/flyout.js). With auto-hide only its bottom
 * edge stays on the screen until the pointer comes to it (the main process
 * moves it: taskbar:place).
 */
import { startTray, openPopover, closePopover, openPopoverInfo } from '../core/taskbar-tray.js';
import { groupWindows } from '../core/taskbar-model.js';
import { TRAY_ORDER } from '../core/taskbar.js';
import { taskbarIcon } from '../core/taskbar-icons.js';
import { escapeHtml } from '../core/escape-html.js';
import { safeIcon, imageIcon, ICON_DATA } from './icons.js';
import { markedName, markedTitle } from '../core/community-mark.js';

const core = window.atmosCore;
const link = core?.shellLink;
const MINIMISED = 'special:atmos-minimised';

let panels = [];          // [{ id, label, icon, active, community }] (the desktop's)
let windows = [];         // the window model's list
let order = [];           // the native windows' addresses, in the order they opened
let apps = [];            // the apps with windows of their own: [{ id, label, icon, hidden, closes, app, community }] (the main process's)

// ── The bar ─────────────────────────────────────────────────────────────────
const bar = document.createElement('div');
bar.id = 'sidebar-footer';
bar.className = 'is-taskbar';
bar.setAttribute('role', 'toolbar');
bar.setAttribute('aria-label', 'Taskbar');
bar.innerHTML = `
  <div class="sidebar-footer-brand"><span class="sidebar-footer-name" role="button" tabindex="0" title="Command bar (Super)" aria-label="Atmos: command bar">ATMOS</span></div>
  <div class="taskbar-panels" role="tablist" aria-label="Open windows"></div>
  <div class="taskbar-tray"></div>`;
const tray = bar.querySelector('.taskbar-tray');
for (const slot of TRAY_ORDER) {
  if (slot === 'settings') {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'sidebar-footer-settings';
    button.className = 'taskbar-tray-button';
    button.dataset.tray = 'settings';
    button.title = 'Settings';
    button.setAttribute('aria-label', 'Settings');
    button.innerHTML = taskbarIcon('settings');
    button.addEventListener('click', () => link?.send('open-settings'));
    tray.append(button);
  } else {
    const element = document.createElement('span');
    element.className = 'taskbar-tray-item';
    element.dataset.tray = slot;
    tray.append(element);
  }
}
document.body.append(bar);
const entriesHost = bar.querySelector('.taskbar-panels');
const wordmark = bar.querySelector('.sidebar-footer-name');
wordmark.addEventListener('click', () => link?.send('command-bar'));
wordmark.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); link?.send('command-bar'); } });

// ── The entries ──────────────────────────────────────────────────────────────
let groups = [];
let drawn = null; // the entries' markup as last drawn

// A panel's window (an Atmos app's) has Atmos's own monochrome icon: drawn in the text colour; a native app's, as it is.
const windowIcon = window => imageIcon(window?.icon, { mono: window?.kind === 'panel', fallback: taskbarIcon('window') });
const windowLabel = window => window.title || window.app || window.class || 'Window';
// A community extension's entry (Q22; Core's record of it, never the
// extension's word): its name and "Community" in the tooltip and the
// screen reader's label, and a small ring on its icon's corner, the bar's
// own, which nothing of the extension's draws over.
const COMMUNITY_RING = '<span class="taskbar-entry-mark" aria-hidden="true"></span>';
const named = (label, community) => `title="${escapeHtml(markedTitle(label, community))}" aria-label="${escapeHtml(markedName(label, community))}"`;

function render() {
  const desktopActive = windows.some(window => window.kind === 'atmos' && window.title === 'ATMOS' && window.active);
  ({ order, groups } = groupWindows(windows, order, MINIMISED));
  const panelHtml = panels.map(panel => `
    <button type="button" class="taskbar-entry${panel.active && desktopActive ? ' active' : ''}${panel.community === true ? ' is-community' : ''}" role="tab" aria-selected="${!!(panel.active && desktopActive)}"
      data-kind="panel" data-id="${escapeHtml(panel.id)}" ${named(panel.label, panel.community)}
      aria-description="Middle-click or right-click to close">
      <span class="taskbar-entry-icon" aria-hidden="true">${safeIcon(panel.icon) || taskbarIcon('panel')}</span>${panel.community === true ? COMMUNITY_RING : ''}
    </button>`).join('');
  const appHtml = groups.map(group => {
    const many = group.windows.length > 1;
    return `
    <button type="button" class="taskbar-entry${group.active ? ' active' : ''}${group.minimised ? ' is-minimised' : ''}${many ? ' is-group' : ''}${group.community ? ' is-community' : ''}" role="tab" aria-selected="${group.active}"
      data-kind="app" data-id="${escapeHtml(group.key)}" data-popover-key="${escapeHtml(group.key)}" data-count="${group.windows.length}"
      ${named(group.label, group.community)}${many ? ' aria-haspopup="dialog"' : ''}>
      <span class="taskbar-entry-icon" aria-hidden="true">${windowIcon(group)}</span>${group.community ? COMMUNITY_RING : ''}
    </button>`;
  }).join('');
  // Closed but kept running: its entry stays, marked so.
  const backgroundHtml = apps.filter(app => app.hidden).map(app => `
    <button type="button" class="taskbar-entry is-background${app.community === true ? ' is-community' : ''}" role="tab" aria-selected="false"
      data-kind="background-app" data-id="${escapeHtml(app.id)}" title="${escapeHtml(markedTitle(`${app.label} · running in the background`, app.community))}" aria-label="${escapeHtml(markedName(app.label, app.community))}, running in the background"
      aria-description="Right-click to quit">
      <span class="taskbar-entry-icon" aria-hidden="true">${imageIcon(app.icon, { mono: true, fallback: taskbarIcon('window') })}</span>${app.community === true ? COMMUNITY_RING : ''}
    </button>`).join('');
  const others = appHtml + backgroundHtml;
  // Most window changes (a title ticking, focus moving inside an app)
  // draw the same entries: then the ones there stay.
  const html = `${panelHtml}${panels.length && others.trim() ? '<span class="taskbar-entries-gap" aria-hidden="true"></span>' : ''}${others}`;
  if (html !== drawn) { entriesHost.innerHTML = html; drawn = html; }
  // An app's list open: drawn again with its windows now, or closed if it has fewer than two.
  const open = openPopoverInfo();
  if (open?.key) {
    const group = groups.find(item => item.key === open.key);
    const owner = entriesHost.querySelector(`[data-popover-key="${CSS.escape(open.key)}"]`);
    if (!group || group.windows.length < 2 || !owner) closePopover();
    else { open.owner = owner; owner.setAttribute('aria-expanded', 'true'); fillList(open.element, group); }
  }
}

/** The list of an app's windows, above its entry: each as its own entry would be. */
function fillList(element, group) {
  element.classList.add('taskbar-window-list');
  element.setAttribute('aria-label', group.label);
  element.innerHTML = `<div class="taskbar-popover-title">${escapeHtml(group.windows[0].app || group.windows[0].class || 'Windows')}</div>${group.windows.map(window => `
    <button type="button" class="taskbar-window-item${window.active ? ' active' : ''}${window.workspace?.name === MINIMISED ? ' is-minimised' : ''}" data-address="${escapeHtml(window.address)}" title="${escapeHtml(windowLabel(window))}">
      <span class="taskbar-entry-icon" aria-hidden="true">${windowIcon(window)}</span><span class="taskbar-window-title">${escapeHtml(windowLabel(window))}</span>
    </button>`).join('')}`;
}

entriesHost.addEventListener('click', event => {
  const entry = event.target.closest('.taskbar-entry');
  if (!entry) return;
  if (entry.dataset.kind === 'panel') { link?.send('panel-activate', { id: entry.dataset.id }); return; }
  if (entry.dataset.kind === 'background-app') { closePopover(); void core?.appWindows?.show(entry.dataset.id); return; }
  const group = groups.find(item => item.key === entry.dataset.id);
  if (!group) return;
  if (group.windows.length === 1) { closePopover(); void core?.windows?.click(group.windows[0].address); return; }
  const data = {
    title: String(group.windows[0].app || group.windows[0].class || 'Windows').slice(0, 200),
    windows: group.windows.map(window => ({
      address: window.address, label: windowLabel(window).slice(0, 200), active: window.active === true,
      minimised: window.workspace?.name === MINIMISED, icon: typeof window.icon === 'string' && ICON_DATA.test(window.icon) ? window.icon : null, mono: window.kind === 'panel',
    })),
  };
  openPopover(entry, element => fillList(element, group), { align: 'left', key: group.key, flyout: { kind: 'windows', data } });
});
document.addEventListener('click', event => {
  const item = event.target.closest?.('.taskbar-window-item');
  if (!item) return;
  closePopover();
  void core?.windows?.click(item.dataset.address);
});
// A middle click closes: a panel; an app's windows (each asked to close, as its own close button does: an app
// may ask to save first; Atmos's own hide or quit as you chose); an app kept running in the background, quit.
entriesHost.addEventListener('auxclick', event => {
  const entry = event.target.closest('.taskbar-entry');
  if (event.button !== 1 || !entry) return;
  event.preventDefault();
  if (entry.dataset.kind === 'panel') { link?.send('panel-close', { id: entry.dataset.id }); return; }
  if (entry.dataset.kind === 'background-app') { closePopover(); void core?.appWindows?.quit(entry.dataset.id); return; }
  const group = groups.find(item => item.key === entry.dataset.id);
  if (!group) return;
  closePopover();
  for (const window of group.windows) void core?.windows?.close(window.address);
});
entriesHost.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); });
/** The app (a window of its own: Atmos Browser's, a panel's) an entry is, if it is one. */
function appOf(entry) {
  if (entry?.dataset.kind === 'background-app') return apps.find(app => app.id === entry.dataset.id) || null;
  const id = entry?.dataset.kind === 'app' && entry.dataset.id.startsWith('panel:') ? entry.dataset.id.slice(6) : null;
  return id ? apps.find(app => app.id === id) || null : null;
}
document.addEventListener('contextmenu', event => {
  event.preventDefault();
  const entry = event.target.closest?.('.taskbar-entry');
  if (entry?.dataset.kind === 'panel') { link?.send('panel-close', { id: entry.dataset.id }); return; }
  // An app's menu: Quit, and what closing its window does.
  const app = appOf(entry);
  if (app) openPopover(entry, () => {}, { align: 'left', key: `menu:${app.id}`, flyout: { kind: 'app', data: { id: app.id } } });
});

// ── The sidebar's window standing on the bar (shell-host.cjs tellJoin) ──────
// The bar draws no edge under it, so the two read as one glass; its edge
// runs up the sidebar's side instead (surface-window.js).
// On the right (12 Oct: a pixel's gap there, none on the left), the bar's
// edge runs on under the sidebar's own bare first column, to its line: as on
// the left, where its edge resumes in that column. In device pixels: the
// sidebar's window starts where Hyprland draws it (its place in points ×
// the scale, rounded), and its border is one device pixel.
let joined = null;
function joinSidebar(join) {
  const root = document.documentElement;
  const width = Math.round(Number(join?.width));
  joined = join;
  if (!join || !Number.isFinite(width) || width <= 0) {
    delete root.dataset.sidebarJoin;
    root.style.removeProperty('--sidebar-join-width');
    root.style.removeProperty('--sidebar-join-from');
    return;
  }
  root.dataset.sidebarJoin = join.side === 'left' ? 'left' : 'right';
  root.style.setProperty('--sidebar-join-width', `${width}px`);
  const ratio = window.devicePixelRatio || 1;
  root.style.setProperty('--sidebar-join-from', `${(Math.round((window.innerWidth - width) * ratio) + 1) / ratio}px`);
}
// The screen's width or scale changed: the edge's end again.
window.addEventListener('resize', () => { if (joined) joinSidebar(joined); });

// ── What the desktop window and the window model say ────────────────────────
link?.onMessage((topic, payload) => {
  if (topic === 'sidebar-join') joinSidebar(payload?.join);
  if (topic === 'panels') { panels = payload.list; render(); }
  if (topic === 'apps') { apps = Array.isArray(payload?.list) ? payload.list : []; render(); }
  if (topic === 'taskbar-settings' && typeof payload?.centre === 'boolean') {
    if (payload.centre) document.documentElement.dataset.taskbarCentre = ''; else delete document.documentElement.dataset.taskbarCentre;
  }
  if (topic === 'settings-dot') {
    const button = document.getElementById('sidebar-footer-settings');
    button.classList.toggle('has-attention', payload.state === 'attention');
    button.classList.toggle('has-update', payload.state === 'update');
  }
});
void link?.state().then(state => {
  if (state?.['sidebar-join']) joinSidebar(state['sidebar-join'].join);
  if (state?.panels) { panels = state.panels.list; render(); }
  if (Array.isArray(state?.apps?.list)) { apps = state.apps.list; render(); }
  if (state?.['settings-dot']) {
    const button = document.getElementById('sidebar-footer-settings');
    button.classList.toggle('has-attention', state['settings-dot'].state === 'attention');
    button.classList.toggle('has-update', state['settings-dot'].state === 'update');
  }
}, () => {});
core?.windows?.onChange(list => { windows = Array.isArray(list) ? list : []; render(); });
void core?.windows?.list().then(list => { windows = Array.isArray(list) ? list : []; render(); }, () => {});

// ── The tray ────────────────────────────────────────────────────────────────
// Its popovers are flyouts, windows of their own (taskbar-tray.js, js/shell/flyout.js):
// this window stays the bar's size.
startTray();

// ── Auto-hide: its edge brings it back; it goes again once the pointer leaves ─
let hideTimer = null;
bar.addEventListener('pointerenter', () => { clearTimeout(hideTimer); void core?.taskbar?.place({ revealed: true }); });
bar.addEventListener('pointerleave', () => {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!document.querySelector('[aria-expanded="true"]')) void core?.taskbar?.place({ revealed: false }); }, 700);
});
void core?.display?.taskbar?.().then(saved => {
  if (saved?.centre) document.documentElement.dataset.taskbarCentre = '';
}, () => {});
render();
