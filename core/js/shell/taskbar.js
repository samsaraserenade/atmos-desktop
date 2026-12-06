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
 *            Yours, as on Windows (taskbar-apps.cjs): drag an app's icon
 *            along the bar and it stays there; pin one (its menu: Pin to
 *            taskbar) and it stays when it isn't running, without the
 *            running mark, a click starting it. An app that isn't pinned
 *            and opens again later goes at the end.
 *   right    the tray (taskbar-tray.js, the same as the desktop's was):
 *            the clock. Settings and the sound are in the launcher.
 *            Past it, at the far end, a thin Show desktop strip.
 *
 * The window is the bar and nothing else (Hyprland blurs a window's whole
 * rectangle): the tray's popovers and an app's list of windows are flyouts,
 * windows of their own (js/shell/flyout.js). With auto-hide only its bottom
 * edge stays on the screen until the pointer comes to it (the main process
 * moves it: taskbar:place).
 */
import { startTray, openPopover, closePopover, openPopoverInfo } from '../core/taskbar-tray.js';
import { groupWindows, arrangeEntries, dropIndex, moveKey } from '../core/taskbar-model.js';
import { TRAY_ORDER } from '../core/session-flags.js';
import { taskbarIcon } from '../core/taskbar-icons.js';
import { escapeHtml } from '../core/escape-html.js';
import { safeIcon, imageIcon, ICON_DATA } from './icons.js';

const core = window.atmosCore;
const link = core?.shellLink;
const MINIMISED = 'special:atmos-minimised';

let panels = [];          // [{ id, label, icon, active }] (the desktop's)
let windows = [];         // the window model's list
let order = [];           // the native windows' addresses, in the order they opened
let apps = [];            // the apps with windows of their own: [{ id, label, icon, hidden, closes, app }] (the main process's)
let pinned = [];          // the pinned apps, as drawn while not running: [{ key, label, icon, mono }] (the main process's)
let yours = [];           // your order of the apps' keys (taskbar-apps.cjs), as drawn
let savedOrder = '';      // the order the main process last said, to take it again only when it changed there
let known = false;        // the windows and what the desktop said are in: an app not there now isn't coming

// ── The bar ─────────────────────────────────────────────────────────────────
const bar = document.createElement('div');
bar.id = 'sidebar-footer';
bar.className = 'is-taskbar';
bar.setAttribute('role', 'toolbar');
bar.setAttribute('aria-label', 'Taskbar');
bar.innerHTML = `
  <div class="sidebar-footer-brand"><span class="sidebar-footer-name" role="button" tabindex="0" title="Command bar (Super)" aria-label="Atmos: command bar">ATMOS</span></div>
  <div class="taskbar-panels" role="tablist" aria-label="Open windows"></div>
  <div class="taskbar-tray"></div>
  <button type="button" class="taskbar-show-desktop" title="Show desktop" aria-label="Show desktop"></button>`;
const tray = bar.querySelector('.taskbar-tray');
for (const slot of TRAY_ORDER) {
  const element = document.createElement('span');
  element.className = 'taskbar-tray-item';
  element.dataset.tray = slot;
  tray.append(element);
}
document.body.append(bar);
const entriesHost = bar.querySelector('.taskbar-panels');
const wordmark = bar.querySelector('.sidebar-footer-name');
wordmark.addEventListener('click', () => link?.send('command-bar'));
/** What Settings has to say (a newer Atmos, an extension that needs you): a dot on the Atmos button, said on hover. */
function showDot({ state = null, said = '' } = {}) {
  const brand = bar.querySelector('.sidebar-footer-brand');
  brand.classList.toggle('has-attention', state === 'attention');
  brand.classList.toggle('has-update', state === 'update');
  wordmark.title = said || 'Command bar (Super)';
  wordmark.setAttribute('aria-label', said ? `Atmos: ${said}` : 'Atmos: command bar');
}
wordmark.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); link?.send('command-bar'); } });
// Show desktop (6 Dec, the user: "just copy the windows way of doing it where its essentially invisible to the right of
// the clock"): a thin strip at the bar's far end; a click shows the desktop and again brings the windows back, as
// Super+D (hyprland.lua atmosSnap.showDesktop, asked as the desktop's menu asks it).
bar.querySelector('.taskbar-show-desktop').addEventListener('click', () => { void core?.desktopDo?.('show-desktop'); });

// ── The entries ──────────────────────────────────────────────────────────────
let groups = [];
let drawn = null; // the entries' markup as last drawn

// A panel's window (an Atmos app's) has Atmos's own monochrome icon: drawn in the text colour; a native app's, as it is.
const windowIcon = window => imageIcon(window?.icon, { mono: window?.kind === 'panel', fallback: taskbarIcon('window') });
const windowLabel = window => window.title || window.app || window.class || 'Window';
const named = label => `title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"`;

function render() {
  // A drag along the bar: drawn again once it's dropped.
  if (drag?.moved) return;
  const desktopActive = windows.some(window => window.kind === 'atmos' && window.title === 'ATMOS' && window.active);
  ({ order, groups } = groupWindows(windows, order, MINIMISED));
  const panelHtml = panels.map(panel => `
    <button type="button" class="taskbar-entry${panel.active && desktopActive ? ' active' : ''}" role="tab" aria-selected="${!!(panel.active && desktopActive)}"
      data-kind="panel" data-id="${escapeHtml(panel.id)}" ${named(panel.label)}
      aria-description="Middle-click or right-click to close">
      <span class="taskbar-entry-icon" aria-hidden="true">${safeIcon(panel.icon) || taskbarIcon('panel')}</span>
    </button>`).join('');
  const pins = new Set(pinned.map(pin => pin.key));
  const entries = groups.map(group => {
    const many = group.windows.length > 1;
    return { key: group.key, html: `
    <button type="button" class="taskbar-entry${group.active ? ' active' : ''}${group.minimised ? ' is-minimised' : ''}${many ? ' is-group' : ''}${pins.has(group.key) ? ' is-pinned' : ''}" role="tab" aria-selected="${group.active}"
      data-kind="app" data-id="${escapeHtml(group.key)}" data-key="${escapeHtml(group.key)}" data-popover-key="${escapeHtml(group.key)}" data-count="${group.windows.length}"
      ${named(group.label)}${many ? ' aria-haspopup="dialog"' : ''}>
      <span class="taskbar-entry-icon" aria-hidden="true">${windowIcon(group)}</span>
    </button>` };
  });
  // Closed but kept running: its entry stays, marked so.
  for (const app of apps.filter(item => item.hidden)) {
    const key = `panel:${app.id}`;
    if (entries.some(entry => entry.key === key)) continue;
    entries.push({ key, html: `
    <button type="button" class="taskbar-entry is-background${pins.has(key) ? ' is-pinned' : ''}" role="tab" aria-selected="false"
      data-kind="background-app" data-id="${escapeHtml(app.id)}" data-key="${escapeHtml(key)}" title="${escapeHtml(`${app.label} · running in the background`)}" aria-label="${escapeHtml(app.label)}, running in the background"
      aria-description="Right-click to quit">
      <span class="taskbar-entry-icon" aria-hidden="true">${imageIcon(app.icon, { mono: true, fallback: taskbarIcon('window') })}</span>
    </button>` });
  }
  // Pinned and not running: its place kept, no running mark; a click starts it.
  for (const pin of pinned) {
    if (entries.some(entry => entry.key === pin.key)) continue;
    entries.push({ key: pin.key, html: `
    <button type="button" class="taskbar-entry is-pinned is-closed" role="tab" aria-selected="false"
      data-kind="pinned" data-id="${escapeHtml(pin.key)}" data-key="${escapeHtml(pin.key)}" ${named(pin.label)}>
      <span class="taskbar-entry-icon" aria-hidden="true">${imageIcon(pin.icon, { mono: pin.mono === true, fallback: taskbarIcon('window') })}</span>
    </button>` });
  }
  const arranged = arrangeEntries(entries, yours);
  // Your order is what's drawn, once all that's open is known: an app gone that isn't pinned leaves it (back at the end later).
  if (known) yours = arranged.map(entry => entry.key);
  const others = arranged.map(entry => entry.html).join('');
  // Most window changes (a title ticking, focus moving inside an app)
  // draw the same entries: then the ones there stay.
  const html = `${panelHtml}${panels.length && others.trim() ? '<span class="taskbar-entries-gap" aria-hidden="true"></span>' : ''}${others}`;
  if (html !== drawn) { entriesHost.innerHTML = html; drawn = html; }
  // An app's list open: drawn again with its windows now, or closed if it has fewer than two.
  const open = openPopoverInfo();
  if (open?.key && !open.key.startsWith('menu:')) {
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
  if (entry.dataset.kind === 'pinned') { closePopover(); void core?.taskbar?.launch(entry.dataset.key); return; }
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
document.addEventListener('contextmenu', event => {
  event.preventDefault();
  const entry = event.target.closest?.('.taskbar-entry');
  if (entry?.dataset.kind === 'panel') { link?.send('panel-close', { id: entry.dataset.id }); return; }
  // An app's menu: Pin to taskbar, or Unpin; an Atmos app's window, Quit and what closing it does too. The main
  // process says what's in it (nothing: no menu; a window with no class is no app it knows).
  const key = entry?.dataset.key;
  if (key && !key.startsWith('window:')) openPopover(entry, () => {}, { align: 'left', key: `menu:${key}`, flyout: { kind: 'app', data: { key } } });
});

// ── Your order: an app's icon dragged along the bar (as on Windows) ──────────
// Past a few pixels a press is a drag, not a click: the icon follows the
// pointer along the apps, the others slide aside, and where it's let go is
// its place, kept (taskbar-apps.cjs). Windows changing meanwhile are drawn
// once it's dropped.
const DRAG_FROM = 6;
let drag = null;          // { entry, key, x, pointer, moved, entries, from, to, step }
let swallowClick = false; // the click a drop makes isn't one

entriesHost.addEventListener('pointerdown', event => {
  swallowClick = false;
  if (event.button !== 0 || drag) return;
  const entry = event.target.closest('.taskbar-entry[data-key]');
  if (entry) drag = { entry, key: entry.dataset.key, x: event.clientX, pointer: event.pointerId, moved: false };
});
entriesHost.addEventListener('pointermove', event => {
  if (!drag || event.pointerId !== drag.pointer) return;
  const dx = event.clientX - drag.x;
  if (!drag.moved) {
    if (Math.abs(dx) < DRAG_FROM) return;
    drag.moved = true;
    drag.entries = [...entriesHost.querySelectorAll('.taskbar-entry[data-key]')];
    drag.from = drag.entries.indexOf(drag.entry);
    drag.rects = drag.entries.map(entry => entry.getBoundingClientRect());
    drag.step = drag.rects.length > 1 ? drag.rects[1].left - drag.rects[0].left : drag.rects[0].width;
    drag.to = drag.from;
    try { drag.entry.setPointerCapture(event.pointerId); } catch { /* let go already */ }
    closePopover();
    entriesHost.classList.add('is-arranging');
    drag.entry.classList.add('is-dragging');
  }
  // Along the apps only, from the first one's place to the last one's.
  const own = drag.rects[drag.from];
  const moved = Math.max(drag.rects[0].left - own.left, Math.min(drag.rects.at(-1).left - own.left, dx));
  drag.entry.style.transform = `translateX(${moved}px)`;
  drag.to = dropIndex(drag.rects.map(rect => rect.left + rect.width / 2), drag.from, own.left + own.width / 2 + moved);
  drag.entries.forEach((entry, index) => {
    if (index === drag.from) return;
    const shift = drag.from < drag.to && index > drag.from && index <= drag.to ? -drag.step
      : drag.from > drag.to && index >= drag.to && index < drag.from ? drag.step : 0;
    entry.style.transform = shift ? `translateX(${shift}px)` : '';
  });
});
function endDrag(drop) {
  const done = drag;
  drag = null;
  if (!done?.moved) return;
  // The click the drop makes comes straight after (none if it was let go off the bar).
  swallowClick = true;
  setTimeout(() => { swallowClick = false; }, 0);
  entriesHost.classList.remove('is-arranging');
  for (const entry of done.entries) { entry.style.transform = ''; entry.classList.remove('is-dragging'); }
  if (drop && done.to !== done.from) {
    const drawnKeys = done.entries.map(entry => entry.dataset.key);
    const moved = moveKey(drawnKeys, done.key, done.to);
    // Anything kept but not drawn (an app the desktop hasn't said yet) after.
    yours = [...moved, ...yours.filter(key => !moved.includes(key))];
    void core?.taskbar?.arrange(yours.filter(key => !key.startsWith('window:')));
  }
  drawn = null;
  render();
}
entriesHost.addEventListener('pointerup', event => { if (drag && event.pointerId === drag.pointer) endDrag(true); });
entriesHost.addEventListener('pointercancel', event => { if (drag && event.pointerId === drag.pointer) endDrag(false); });
entriesHost.addEventListener('click', event => {
  if (!swallowClick) return;
  swallowClick = false;
  event.stopImmediatePropagation();
  event.preventDefault();
}, true);

// ── The launcher standing on the bar (shell-host.cjs tellJoin) ──────────────
// The bar stays whole under its typing; its top line opens under what stands on
// it (`width`: the rail, the list), so the two read as one piece of the shell.
function joinBar(join) {
  const root = document.documentElement;
  const width = Math.round(Number(join?.width));
  if (!join || !Number.isFinite(width) || width < 0) {
    delete root.dataset.barJoin;
    root.style.removeProperty('--bar-join-width');
    return;
  }
  root.dataset.barJoin = '';
  root.style.setProperty('--bar-join-width', `${width}px`);
}

// ── What the desktop window and the window model say ────────────────────────
// Your order and pinned apps (the main process's: taskbar-apps.cjs). The
// order is taken again only when it changed there (a drag, a pin): an app
// that left it since keeps its new place at the end.
function takeTaskbarApps(payload) {
  if (!Array.isArray(payload?.order) || !Array.isArray(payload?.pinned)) return;
  pinned = payload.pinned.filter(pin => typeof pin?.key === 'string' && typeof pin.label === 'string');
  const said = JSON.stringify(payload.order);
  if (said !== savedOrder) { savedOrder = said; yours = payload.order.filter(key => typeof key === 'string'); }
  render();
}
// ── The shutdown animation (intro.js; main.js _outBeforePower, shell:intro) ───
let introMade = null;
let wallpaperTone = null; // the wallpaper's average colour (core/system/wallpaper/tone.js)
function introSays(said) {
  if (said?.stop) { void introMade?.then(intro => intro?.stop()); introMade = null; return; }
  // At once: its window's about to cover the screen, and the taskbar would fill that.
  if (said?.play) document.documentElement.dataset.intro = '';
  introMade ||= import('./intro.js').then(({ createIntro }) => createIntro({
    bar,
    tone: wallpaperTone,
    done: stats => { introMade = null; void core?.taskbar?.introDone(stats); },
    atSplash: stats => { void core?.taskbar?.introAtSplash(stats); },
  })).catch(error => { console.warn('[intro]', error.message); void core?.taskbar?.introDone(null); return null; });
  if (said?.play) void introMade.then(intro => intro?.play({ run: said.run }));
}
let stateIn = false;
let windowsIn = false;
function knownNow() { if (stateIn && windowsIn) known = true; }
link?.onMessage((topic, payload) => {
  if (topic === 'bar-join') joinBar(payload?.join);
  if (topic === 'intro') introSays(payload);
  if (topic === 'wallpaper-tone') wallpaperTone = payload?.rgb ?? null;
  if (topic === 'panels') { panels = payload.list; render(); }
  if (topic === 'apps') { apps = Array.isArray(payload?.list) ? payload.list : []; render(); }
  if (topic === 'taskbar-apps') takeTaskbarApps(payload);
  if (topic === 'taskbar-settings' && typeof payload?.centre === 'boolean') {
    if (payload.centre) document.documentElement.dataset.taskbarCentre = ''; else delete document.documentElement.dataset.taskbarCentre;
  }
  if (topic === 'settings-dot') showDot(payload);
});
void link?.state().then(state => {
  if (state?.['bar-join']) joinBar(state['bar-join'].join);
  if (state?.['wallpaper-tone']) wallpaperTone = state['wallpaper-tone'].rgb ?? null;
  if (state?.intro) introSays(state.intro);
  if (state?.panels) { panels = state.panels.list; render(); }
  if (Array.isArray(state?.apps?.list)) { apps = state.apps.list; render(); }
  if (state?.['taskbar-apps']) takeTaskbarApps(state['taskbar-apps']);
  stateIn = true;
  knownNow();
  if (state?.['settings-dot']) showDot(state['settings-dot']);
}, () => { stateIn = true; knownNow(); });
core?.windows?.onChange(list => { windows = Array.isArray(list) ? list : []; windowsIn = true; knownNow(); render(); });
void core?.windows?.list().then(list => { windows = Array.isArray(list) ? list : []; windowsIn = true; knownNow(); render(); }, () => {});

// ── The tray ────────────────────────────────────────────────────────────────
// Its popovers are flyouts, windows of their own (taskbar-tray.js, js/shell/flyout.js):
// this window stays the bar's size.
startTray();

// ── Auto-hide: its edge brings it back; it goes again once the pointer leaves ─
// The pointer rests on the edge a moment before it comes (5 Dec: at once, it popped up whenever the pointer only
// passed the bottom on its way somewhere); back on it before it has gone, it stays at once.
const REVEAL_DWELL_MS = 300;
let hideTimer = null;
let revealTimer = null;
let revealed = false;
bar.addEventListener('pointerenter', () => {
  clearTimeout(hideTimer);
  clearTimeout(revealTimer);
  if (revealed) { void core?.taskbar?.place({ revealed: true }); return; }
  revealTimer = setTimeout(() => { revealed = true; void core?.taskbar?.place({ revealed: true }); }, REVEAL_DWELL_MS);
});
bar.addEventListener('pointerleave', () => {
  clearTimeout(hideTimer);
  clearTimeout(revealTimer);
  if (!revealed) return;
  hideTimer = setTimeout(() => { if (!document.querySelector('[aria-expanded="true"]')) { revealed = false; void core?.taskbar?.place({ revealed: false }); } }, 700);
});
void core?.display?.taskbar?.().then(saved => {
  if (saved?.centre) document.documentElement.dataset.taskbarCentre = '';
}, () => {});
render();
