/**
 * Atmos Browser's panel: the tab strip and toolbar, and where the selected
 * tab's page goes. The page itself is Core's (atmos.web): this frame says
 * where it shows (setSurface) and draws around and, on purpose, over it.
 * Pages the browser draws itself (a new tab, History, a certificate
 * warning) show in the same place instead.
 *
 * The tabs are the engine's, in the background frame (src/engine.js), so
 * they stay open while this panel is switched away; they show again when it
 * comes back.
 */
import atmos from 'atmos-sdk';
import { engine, follow, hold } from './src/ui/engine-client.js';
import { h, perFrame } from './src/ui/dom.js';
import { createTabStrip } from './src/ui/tabstrip.js';
import { createToolbar } from './src/ui/toolbar.js';
import { createOverlays } from './src/ui/overlays.js';
import { renderNewTab, renderHistory, renderProblem } from './src/ui/pages.js';
import { pageMenuItems } from './src/ui/page-menu.js';
import { commandFor } from './src/shortcuts.js';

const style = h('link', { rel: 'stylesheet', href: new URL('./assets/browser.css', import.meta.url).href });
document.head.append(style);
document.documentElement.dataset.presentation = atmos.surface.presentation || 'full';
// No window header over the panel (the Atmos session on Linux): no room left for it.
if (atmos.surface.titlebar === false) document.documentElement.dataset.titlebar = 'none';
// Its own window's title bar (the Atmos session): the tabs in that row, as
// Chrome's, Atmos's window buttons over its right end.
const controls = atmos.surface.windowControls;
if (controls) {
  document.documentElement.dataset.windowControls = '';
  document.documentElement.style.setProperty('--br-controls-w', `${controls.width}px`);
  document.documentElement.style.setProperty('--br-controls-h', `${controls.height}px`);
}

const root = h('div', { class: 'br-root' });
const chrome = h('header', { class: 'br-chrome', dataset: { atmosGlass: 'shell' } });
const pageEl = h('main', { class: 'br-page', 'aria-label': 'Page', tabindex: '-1' });
const viewEl = h('div', { class: 'br-page-view' });
pageEl.append(viewEl);
root.append(chrome, pageEl);
document.body.append(root);

const focusPage = id => { void engine.focusPage(id); };
// What shows in the page's place (renderView, below).
let current = { key: null, view: null };
// The new tab's settings asked for (rev/browser-settings, the menu's Settings): opened as it shows.
const ntp = { openSettings: false };
const tabstrip = createTabStrip({
  engine,
  onSelected: where => {
    const tab = engine.selected();
    // A new tab opened for its settings (rev/browser-settings): the keyboard stays in them.
    if (where !== 'address' && tab?.kind === 'new' && (ntp.openSettings || current.view?.settingsAsked?.())) return;
    if (where === 'address' || tab?.kind === 'new') toolbar.focusAddress();
    else if (tab?.kind === 'page') focusPage(tab.id);
  },
});
const toolbar = createToolbar({
  engine, root, focusPage,
  onLayout: () => reportSurface(),
  openDownloads: anchor => overlays.toggleDownloads(anchor),
});
chrome.append(tabstrip.element, toolbar.element);

// The window's title bar: where the tab strip is empty (beside the new-tab
// button, up to Atmos's window buttons), the window drags; a double-click
// there maximises it (Atmos does both).
if (controls) {
  let lastDrag = '';
  const reportDrag = perFrame(() => {
    const strip = tabstrip.element.getBoundingClientRect();
    const newTab = tabstrip.element.querySelector('.br-newtab')?.getBoundingClientRect();
    const from = Math.ceil(newTab ? newTab.right + 4 : strip.left);
    const to = Math.floor(strip.right - controls.width);
    const regions = to - from > 8 ? [{ x: from, y: 0, width: to - from, height: Math.round(Math.min(strip.bottom, controls.height)) }] : [];
    const key = JSON.stringify(regions);
    if (key === lastDrag) return;
    lastDrag = key;
    atmos.surface.setDragRegions(regions).catch(error => console.warn('[browser] setDragRegions:', error.message));
  });
  new ResizeObserver(reportDrag).observe(tabstrip.element);
  new MutationObserver(reportDrag).observe(tabstrip.element, { childList: true, subtree: true });
  window.addEventListener('resize', reportDrag);
  reportDrag();
}
const overlays = createOverlays({ engine, root, pageEl, onLayout: () => reportSurface(), focusPage });
atmos.surface.trackGlass();

// ── Where the page goes ──────────────────────────────────────────────────────
let lastSurface = '';
const reportSurface = perFrame(() => {
  const page = pageEl.getBoundingClientRect();
  const over = [...root.querySelectorAll('[data-over]')]
    .filter(element => !element.hidden)
    .map(element => element.getBoundingClientRect())
    .filter(rect => rect.width > 0 && rect.height > 0)
    .map(rect => ({ x: rect.left, y: rect.top, width: rect.width, height: rect.height }));
  const surface = { x: page.left, y: page.top, width: page.width, height: page.height, over };
  const key = JSON.stringify(surface);
  if (key === lastSurface) return;
  lastSurface = key;
  atmos.web.setSurface(surface).catch(error => console.warn('[browser] setSurface:', error.message));
});
new ResizeObserver(() => { reportSurface(); render(); }).observe(pageEl);
// What is drawn over the page changes size as it fills: the page's hole follows.
const overWatch = new ResizeObserver(() => reportSurface());
for (const element of root.querySelectorAll('[data-over]')) overWatch.observe(element);
window.addEventListener('resize', reportSurface);

// ── What shows in the page's place ───────────────────────────────────────────
const renderKey = tab => (tab.kind === 'page' ? `page ${tab.live}`
  : `${tab.kind} ${tab.id} ${tab.private} ${tab.kind === 'error' ? JSON.stringify([tab.error, tab.typed, tab.canGoBack]) : ''}`);
function renderView(tab) {
  const key = renderKey(tab);
  if (key === current.key) return;
  current.view?.dispose();
  current = { key, view: null };
  const context = { engine, follow, ntp, focusAddress: () => toolbar.focusAddress() };
  if (tab.kind === 'new') current.view = renderNewTab(viewEl, tab, context);
  else if (tab.kind === 'history') current.view = renderHistory(viewEl, tab, context);
  else if (tab.kind === 'error') current.view = renderProblem(viewEl, tab, context);
  // A page still opening: Atmos's glass until it shows, not the wallpaper.
  else if (!tab.live) viewEl.replaceChildren(h('div', { class: 'br-internal br-opening', dataset: { atmosGlass: 'panel' } }));
  else viewEl.replaceChildren();
}

const render = perFrame(() => {
  const tab = engine.selected();
  if (!tab) return;
  tabstrip.render();
  toolbar.render();
  renderView(tab);
  overlays.render(tab);
  reportSurface();
});

// ── Following the engine ─────────────────────────────────────────────────────
follow(change => {
  switch (change.type) {
    case 'tabs':
    case 'tab':
    case 'settings':
      render();
      // The new tab's own settings follow by themselves (settings-view.js); its lists and count are read again.
      if (change.type === 'settings' && current.key?.startsWith('new ')) void current.view?.refresh();
      return;
    case 'find': {
      const tab = engine.tab(change.id);
      if (overlays.findFor() === change.id) overlays.renderFindCount(tab);
      return;
    }
    case 'downloads':
      toolbar.renderDownloads();
      overlays.renderDownloads();
      if (change.started && document.visibilityState === 'visible') overlays.toggleDownloads(toolbar.downloadsButton);
      return;
    case 'bookmarks':
    case 'history':
      void current.view?.refresh();
      render();
      return;
    case 'command':
      if (change.command === 'focus-address') toolbar.focusAddress();
      else if (change.command === 'find') overlays.openFind(engine.tab(change.id) || engine.selected());
      else if (change.command === 'downloads') overlays.toggleDownloads(toolbar.downloadsButton);
      else if (change.command === 'browser-settings') {
        // A new tab showing (the engine opened one if it had to): its settings opened.
        const tab = engine.selected();
        if (tab?.kind === 'new' && current.key === renderKey(tab) && current.view?.openSettings) current.view.openSettings();
        else { ntp.openSettings = true; render(); }
      }
      return;
    case 'context-menu': {
      const tab = engine.tab(change.id);
      if (!tab || !tab.selected) return;
      void pageMenu(tab, change.params);
      return;
    }
    default:
  }
});

/**
 * A right-click in the page. This frame takes the keyboard while the menu
 * is open (so Escape reaches Atmos's menu) and gives it back to the page
 * after, unless what was chosen went somewhere else.
 */
async function pageMenu(tab, params) {
  const page = pageEl.getBoundingClientRect();
  const searchName = engine.searchEngines().find(item => item.id === engine.searchEngine())?.name || 'the web';
  const items = pageMenuItems(params, tab, { engine, searchName });
  if (!items.length) return;
  const x = Number.isFinite(params.menuX) ? params.menuX : page.left + (params.x || 0);
  const y = Number.isFinite(params.menuY) ? params.menuY : page.top + (params.y || 0);
  pageEl.focus({ preventScroll: true });
  await atmos.contextMenu.open(x, y, items).catch(() => null);
  if (document.activeElement === pageEl && engine.selectedId() === tab.id) focusPage(tab.id);
}

// ── Keys while this frame has focus (the page's own go through Core) ────────
document.addEventListener('keydown', event => {
  const command = commandFor(event);
  if (!command) return;
  event.preventDefault();
  event.stopPropagation();
  engine.runCommand(command, { tabId: engine.selectedId() });
});

// The panel is here: the selected tab loads (if it hasn't) and shows.
hold(engine.attachPanel());
render();
toolbar.renderDownloads();
if (engine.selected()?.kind === 'new') toolbar.focusAddress();

// For the end-to-end check (scripts/e2e/browser.cjs).
window.__browserPanel = { engine, toolbar, overlays, reportSurface: () => lastSurface };
