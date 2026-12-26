/**
 * js/core/settings-menu.js
 * ─────────────────────────────────────────────────────────────────────────────
 * CORE — modal overlay ("Settings" in the ctx menu). Structured as a real
 * settings app for Core-owned controls. Plugin and service pages are built
 * from discovery metadata, so Atmos never needs to import an extension's
 * settings module merely to let the user disable that extension.
 *
 * Plain pages (27 Oct; it had been
 * the only view since 19 Oct): a list of them on the left under a search, with
 * Atmos's name, version and updates at its foot (renderAtmos), the search
 * finds a setting on any page; Appearance, Desktop, Panels, Display, Hotkeys,
 * Extensions (the extension manager: approvals, updates, what's available and
 * the sources at the top, then the installed plugins and services, each
 * by name) and System, each plain rows. Appearance is the look (29 Oct: the mode, the
 * accent, the font and Blur, then the three things Atmos draws -- Bars,
 * Windows -- each its opacity and tint): no board, no wires (27 Oct).
 * Settings is Atmos's alone:
 * an extension's
 * settings page is in its own window (panel-window.js: ⚙), or a window for
 * it alone, opened from its card's Settings; Atmos as one window shows it
 * under the card. Atmos Browser's settings are on its own new-tab page.
 *
 * Deliberately NOT built on panel-registry.js: that registry owns workspace
 * panel mounting, layouts and section assignment. None of that applies to a
 * settings overlay, and reusing it would stretch "panel" to mean two
 * unrelated things.
 *
 * Crucially, this file reads installed extensions through the Core bridge;
 * it never imports their renderer modules to construct the management UI.
 *
 * This file is the window: its page list, the search, which page shows. Each page is a file of its own in
 * js/settings/ (Appearance is appearance.js), and what they share is js/settings/state.js.
 *
 * DOM is built once, lazily, on first openSettingsMenu() call — not at
 * module-load time — same reasoning panel-registry.js's _panelEls() gives:
 * this module can be imported (e.g. by index.html's inline module script)
 * before <body> has finished parsing.
 *
 * Enablement changes are persisted by the main process and applied at the
 * next full restart. That lets both privileged main.cjs entry points and
 * renderer-side persist/panel/boot modules be skipped before load.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { view, EXTENSIONS_PAGE_ID } from '../settings/state.js';
import { renderAtmos, wireAtmosActions } from '../settings/atmos.js';
import { upgradeSelects } from './select-picker.js';
import { onEscape } from './shortcuts.js';
import { openSurfaceWindow, drawTitleBar, surfaceWindowsHere } from './surface-window.js';
import { escapeHtml } from './escape-html.js';
import { managerAttentionCount, refreshExtensions, loadManager } from '../settings/manager.js';
import { mountLookControls, LOOK_GROUPS } from './appearance.js';
import { listSettingsPanels, mountSettingsPanel, unmountSettingsPanel } from './settings-registry.js';
import { renderExtensionManagerPage } from '../settings/extensions.js';
import { renderDesktopSession, renderScreen, renderRecording } from '../settings/desktop.js';
import { drawHotkeys } from '../settings/keyboard.js';
import { drawFiles } from '../settings/files.js';
import { renderSystemPage } from '../settings/system.js';

// Asked for here by the rest of Atmos.
export { openExtensionCard, openExtensionSettings } from '../settings/manager.js';

// Static pages, handled directly by _renderNav()/_renderList().

// A static, non-registry page: the taskbar, the clipboard, the screen.
const _DESKTOP_PAGE_ID = '__desktop__';

// What other apps open and pick with Atmos Files (settings/files.js).
const _PANELS_PAGE_ID = '__panels__';
// Theme, fonts, glass, the wallpaper.
const _APPEARANCE_PAGE_ID = '__appearance__';
// Wi-Fi, Bluetooth, speakers, the microphone, power (settings/system.js, 18 Dec), in the Atmos session.
const _SYSTEM_PAGE_ID = '__system__';
// The keyboard's shortcuts (keymap.mjs): Desktop (in the session) and Atmos's.
const _HOTKEYS_PAGE_ID = '__hotkeys__';

let _navEl      = null;

let _pageHeaderEl = null; // the page's icon, name and a line on it (_renderPageHeader)
let _headerEl   = null;

// The pages that are plain rows, drawn once (each a .sm-page in #sm-pages; the one showing not hidden), their
// controls listening until Settings' window goes. The extension manager is drawn
// again as it changes, in #settings-menu-list (_renderList).
let _pagesEl = null;
let _systemBody = null;     // the System page's, until it's drawn
let _pagesDrawn = false;
let _pagesCleanups = [];
const _pagesContext = {
  listen: (element, event, handler) => element.addEventListener(event, handler),
  onCleanup: fn => _pagesCleanups.push(fn),
};

const _HOTKEYS_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>`;
// Extensions (17 Dec; a box until then): three apps' tiles and a plus where the
// fourth goes -- something added to Atmos.
const _PACKAGE_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><path d="M17 13.5v7M13.5 17h7"/></svg>`;

const _SEARCH_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`;

// Nav icon for the Desktop page.
const _DESKTOP_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/></svg>`;

// Nav icon for the Panels page — a distinct bottom strip rather than a
// left column, distinct from the workspace panel layout above.
const _PANELS_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="15" x2="21" y2="15"/></svg>`;

// Nav icon for the Appearance page -- a paint brush.
const _SYSTEM_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 10a11 11 0 0 1 15 0"/><path d="M7.5 13.2a6.6 6.6 0 0 1 9 0"/><path d="M10.5 16.4a2.2 2.2 0 0 1 3 0"/><path d="M12 19.5h.01" stroke-width="2.4"/></svg>`;
const _APPEARANCE_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18.37 2.63 14 7l-1.5 4L9 13.5l-3.5 3.5 3.5 3.5L12.5 17l4-1.5 4.37-4.37a2.12 2.12 0 0 0-3-3z"/><path d="M9 13.5 3 21"/></svg>`;

// ── Atmos, at the top of the page list ───────────────────────────────────
const APP_NAME = 'ATMOS';

let _versionPromise = null;

// Cleanup callbacks registered by whatever's currently mounted on a page
// (see mountLookControls() below) -- run and cleared as each page is
// drawn, so navigating away and back never piles up duplicate
// onStateLoaded subscriptions.
let _pageCleanups = [];
function _clearPageCleanups() {
  for (const cleanup of _pageCleanups) { try { cleanup(); } catch (_error) { /* best effort */ } }
  _pageCleanups = [];
}

function _loadVersion() {
  if (_versionPromise) return _versionPromise;
  _versionPromise = Promise.resolve(window.atmosCore?.getAppVersion?.())
    .then(version => { view.appVersion = version || null; })
    .catch(() => { view.appVersion = null; })
    // The version arrives after the first paint: drawn again in place.
    .then(() => { if (view.overlay) renderAtmos(); });
  return _versionPromise;
}

// The settings window is laid out for 1080p–1440p. On a larger window (a
// 4K screen at 100% Windows scaling, say) it grows with it: 1 up to
// 2560×1440 CSS pixels, then in proportion to the smaller of width and
// height, up to 2×. At 150% scaling a 4K screen is 2560 CSS pixels wide, so
// it stays 1 there.
const _BASE_WIDTH = 2560, _BASE_HEIGHT = 1440, _MAX_SCALE = 2;
export function settingsScale(width = window.innerWidth, height = window.innerHeight) {
  const scale = Math.min(width / _BASE_WIDTH, height / _BASE_HEIGHT);
  return Math.round(Math.min(_MAX_SCALE, Math.max(1, scale)) * 100) / 100;
}
function _applyScale() {
  document.documentElement.style.setProperty('--settings-scale', String(settingsScale()));
}

function _build() {
  if (view.overlay) return;
  _applyScale();
  window.addEventListener('resize', _applyScale);

  view.overlay = document.createElement('div');
  view.overlay.id = 'settings-menu';
  view.overlay.innerHTML = `
    <div id="settings-menu-backdrop"></div>
    <div id="settings-menu-panel">
      <div class="sm-sidebar">
        <div class="sm-search sm-nav-search">
          ${_SEARCH_ICON}
          <input type="search" id="sm-search-input" placeholder="Search" autocomplete="off" spellcheck="false" aria-label="Search settings">
        </div>
        <div class="sm-nav" id="sm-nav"></div>
      </div>
      <div class="sm-main" id="sm-main">
        <div id="settings-menu-scroll">
          <div class="sm-pages" id="sm-pages"></div>
          <section class="sm-page sm-page-list" hidden>
            <header class="sm-page-header" id="sm-page-header"></header>
            <div class="sm-main-header"><div class="sm-header-actions" id="sm-header-actions"></div></div>
            <div id="settings-menu-list"></div>
          </section>
          <div class="sm-search-none" hidden>No matches</div>
        </div>
      </div>
    </div>`;
  // The search at the top of the page list, nothing over it; Atmos's name with its version and updates at its foot
  // (11 Nov: the × and the wordmark at the top gone, the search alone there, Atmos beside the version).
  view.atmosEl = document.createElement('section');
  view.atmosEl.className = 'sm-atmos';
  view.atmosEl.id = 'sm-atmos';
  view.atmosEl.setAttribute('aria-label', 'Atmos version and updates');
  view.atmosEl.innerHTML = `
    <div class="sm-atmos-version"><span class="sm-atmos-app">${APP_NAME}</span> <span class="sm-atmos-number">\u2014</span></div>
    <div class="sm-atmos-body" id="sm-atmos-body"></div>`;
  view.overlay.querySelector('.sm-sidebar').append(view.atmosEl);
  // Every drop-down here drawn as Appearance → Font is (select-picker.js), Chromium's own list never.
  upgradeSelects(view.overlay);
  // Each slider's track filled in the accent up to its thumb (css/settings-pages.css: --fill), as it's drawn and as it moves.
  const fill = input => {
    const min = Number(input.min || 0), max = Number(input.max || 100), value = Number(input.value);
    input.style.setProperty('--fill', `${max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0}%`);
  };
  const fillAll = () => { for (const input of view.overlay.querySelectorAll('input[type=range].crange')) fill(input); };
  view.overlay.addEventListener('input', event => { if (event.target.matches?.('input[type=range].crange')) fill(event.target); });
  let fillQueued = false;
  new MutationObserver(() => {
    if (fillQueued) return;
    fillQueued = true;
    requestAnimationFrame(() => { fillQueued = false; fillAll(); });
  }).observe(view.overlay, { childList: true, subtree: true });
  document.body.appendChild(view.overlay);

  _navEl      = view.overlay.querySelector('#sm-nav');
  _pagesEl    = view.overlay.querySelector('#sm-pages');
  view.listEl     = view.overlay.querySelector('#settings-menu-list');
  view.scrollEl   = view.overlay.querySelector('#settings-menu-scroll');
  _pageHeaderEl = view.overlay.querySelector('#sm-page-header');
  _headerEl   = view.overlay.querySelector('.sm-main-header');
  view.headerActionsEl = view.overlay.querySelector('#sm-header-actions');
  view.searchEl   = view.overlay.querySelector('#sm-search-input');

  view.overlay.querySelector('#settings-menu-backdrop').addEventListener('click', closeSettingsMenu);

  view.searchEl.addEventListener('input', () => {
    view.searchTerm = view.searchEl.value.trim().toLowerCase();
    _applySearch();
  });
  // Esc in the search: its text gone first, then Settings (as anywhere else in it).
  view.searchEl.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !view.searchEl.value) return;
    event.preventDefault();
    event.stopPropagation();
    view.searchEl.value = '';
    view.searchTerm = '';
    _applySearch();
  });

  wireAtmosActions();

  // Esc closes it over Atmos's window; its own window (7b) stays, as an app's does.
  onEscape({ priority: 70, isOpen: () => !view.window && view.overlay.classList.contains('open'),
    close: () => closeSettingsMenu() });
}

/** To a page (the search let go). */
function _goTo(page) {
  view.page = page;
  if (view.searchTerm || view.searchEl?.value) {
    view.searchTerm = '';
    view.searchEl.value = '';
    _applySearch();
    return;
  }
  _renderNav();
  _showPage();
}

// ── Its own window (the Atmos session with the shell's windows, step 7b) ──
// Settings is an app's window there: Core's title bar, the glass, an entry on
// the taskbar while it's open. It's a child window of this page
// (surface-window.js), so this code goes on drawing it, with Atmos's one copy
// of what it shows; its element moves there and back. Closing it quits it.
const _GEAR_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

let _opening = null;  // its window on its way

/** Shown in its own window: opened (drawn once its element is there: a frame moved between documents loads again), or brought forward. */
function _showInWindow(draw) {
  if (view.window) {
    draw();
    void window.atmosCore?.surfaceWindow?.control?.('settings', 'focus')?.catch?.(() => false);
    return;
  }
  if (_opening) return;
  _opening = openSurfaceWindow('settings').then(surface => {
    _opening = null;
    if (!surface) { draw(); view.overlay.classList.add('open'); return; } // none to be had: over Atmos's window, as before
    view.window = surface;
    surface.doc.title = 'Settings';
    drawTitleBar(surface.doc, 'settings', { label: 'Settings', iconSvg: _GEAR_ICON });
    surface.doc.body.append(surface.doc.adoptNode(view.overlay));
    view.overlay.classList.add('open');
    draw();
    surface.onGone(() => {
      if (view.window !== surface) return;
      view.window = null;
      // Its pages' frames end with it; its element back here, closed, for next time.
      _clearPageCleanups();
      _unmountPages();
      view.listEl.replaceChildren();
      view.overlay.classList.remove('open');
      document.body.append(document.adoptNode(view.overlay));
    });
  }, error => {
    _opening = null;
    console.error('[settings] its window didn\u2019t open:', error);
  });
}

// Every page: its name and its icon (data-tile names the page). Named for what's on them -- Desktop (the taskbar and the
// clipboard: until then Sidebar, and Display's), Keyboard (Hotkeys), Files (Panels, in the session: Atmos Files is
// all there is) -- and what's built in at the foot of Extensions (it was System, a page of two rows). Display's
// scale is Appearance's ("the entire display menu is legit just an appearance").
const _PAGES = {
  [_APPEARANCE_PAGE_ID]: { label: 'Appearance', icon: _APPEARANCE_NAV_ICON, tile: 'appearance' },
  [_DESKTOP_PAGE_ID]: { label: 'Desktop', icon: _DESKTOP_NAV_ICON, tile: 'desktop' },
  [_SYSTEM_PAGE_ID]: { label: 'System', icon: _SYSTEM_NAV_ICON, tile: 'system' },
  [_PANELS_PAGE_ID]: { label: 'Files', icon: _PANELS_NAV_ICON, tile: 'panels' },
  [_HOTKEYS_PAGE_ID]: { label: 'Keyboard & Mouse', icon: _HOTKEYS_NAV_ICON, tile: 'hotkeys' },
  [EXTENSIONS_PAGE_ID]: { label: 'Extensions', icon: _PACKAGE_NAV_ICON, tile: 'extensions' },
};
const _pageLabel = id => _PAGES[id]?.label || '';
// Drawn again as it changes, in #settings-menu-list: the rest are drawn once (_renderPages).
const _LIST_PAGES = new Set([EXTENSIONS_PAGE_ID]);

function _renderNav() {
  _navEl.innerHTML = '';

  // Appearance if a stale session value no longer names a page.
  const validPages = new Set([_APPEARANCE_PAGE_ID, _DESKTOP_PAGE_ID, _PANELS_PAGE_ID, _HOTKEYS_PAGE_ID, EXTENSIONS_PAGE_ID, _SYSTEM_PAGE_ID]);
  if (!view.page || !validPages.has(view.page)) {
    view.page = _APPEARANCE_PAGE_ID;
  }

  const item = (id, extra = '') => {
    const { icon, tile } = _PAGES[id];
    const label = _pageLabel(id);
    const element = document.createElement('div');
    element.className = 'sm-nav-item' + (view.page === id && !view.searchTerm ? ' active' : '');
    element.dataset.page = id;
    element.title = label;
    element.innerHTML = `
      <span class="sm-nav-icon sm-tile" data-tile="${tile}">${icon}</span>
      <span class="sm-nav-label">${escapeHtml(label)}</span>${extra}`;
    element.addEventListener('click', () => _goTo(id));
    _navEl.appendChild(element);
  };
  const divider = () => {
    const element = document.createElement('div');
    element.className = 'sm-nav-divider';
    element.setAttribute('aria-hidden', 'true');
    _navEl.appendChild(element);
  };

  item(_APPEARANCE_PAGE_ID);
  item(_DESKTOP_PAGE_ID);
  item(_SYSTEM_PAGE_ID);
  item(_HOTKEYS_PAGE_ID);
  item(_PANELS_PAGE_ID);
  divider();
  const attention = managerAttentionCount();
  item(EXTENSIONS_PAGE_ID, attention ? `<span class="sm-nav-count sm-nav-attention">${attention}</span>` : '');
  _makeNavKeyboardFriendly();
}

/** A page's heading: its name (28 Oct: no tile, no line under it; the list says the rest). */
function _pageHeaderHtml(id) {
  return _PAGES[id] ? `<h1 class="sm-page-title">${escapeHtml(_pageLabel(id))}</h1>` : '';
}

/** The heading of the page drawn in #settings-menu-list (the extension manager). */
function _renderPageHeader() {
  _pageHeaderEl.innerHTML = _pageHeaderHtml(view.searchTerm ? EXTENSIONS_PAGE_ID : view.page);
}

/** The page list works from the keyboard too: Tab to an item, Enter or Space to open it. */
function _makeNavKeyboardFriendly() {
  _navEl.querySelectorAll('.sm-nav-item').forEach(item => {
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    if (item.classList.contains('active')) item.setAttribute('aria-current', 'page');
    item.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      item.click();
      _navEl.querySelector('.sm-nav-item.active')?.focus();
    });
  });
}

/**
 * Appearance's sections into `page` (one card a section, data-card naming it):
 * Core's (appearance.js: the Theme, Bars, Windows), then Atmos's own contributions (the wallpaper's).
 */
function _buildAppearance(page, context, cleanups) {
  mountLookControls(page, context);

  // Atmos's own (the wallpaper's); an extension's are in its window (28 Oct).
  const contributions = listSettingsPanels().filter(panel => panel.category === 'Appearance' && !panel.extension);
  for (const contribution of contributions) {
    const section = document.createElement('section');
    section.className = 'sa-section sm-appearance-contribution';
    section.dataset.card = `contribution:${contribution.id}`;
    const heading = document.createElement('div');
    heading.className = 'sa-heading';
    const name = document.createElement('span');
    name.className = 'sa-heading-name';
    name.textContent = contribution.label || contribution.id;
    heading.append(name);
    const body = document.createElement('div');
    body.className = 'sm-appearance-contribution-body sa-card';
    section.append(heading, body);
    page.appendChild(section);
    mountSettingsPanel(contribution.id, body);
    cleanups.push(() => unmountSettingsPanel(contribution.id));
  }
}

/**
 * The page drawn again as it changes (#settings-menu-list): the extension manager, and
 * while there's a search, the extensions whose names have it.
 */
function _renderList() {
  const page = view.searchTerm ? EXTENSIONS_PAGE_ID : view.page;
  if (!_LIST_PAGES.has(page) || !view.listEl) return;
  _clearPageCleanups();
  _renderPageHeader();
  // Which page: how it's laid out (css/settings-pages.css).
  view.listEl.dataset.page = page;
  view.headerActionsEl.innerHTML = '';
  renderExtensionManagerPage();
  if (view.searchTerm) view.listEl.closest('.sm-page').hidden = !view.listEl.querySelector('.sm-extension-card, .sm-manager-row, .sx-card');
}

/**
 * The pages that are plain rows, each a .sm-page in #sm-pages, drawn once:
 * Appearance (the Theme and the wallpaper; Bars, Windows), Desktop (the taskbar,
 * the clipboard, the screen), Keyboard and Files.
 */
function _renderPages() {
  if (_pagesDrawn) return;
  _pagesDrawn = true;
  const doc = _pagesEl.ownerDocument;
  const page = (id, { header = true } = {}) => {
    const section = doc.createElement('section');
    section.className = 'sm-page';
    section.dataset.page = id;
    section.hidden = true;
    section.innerHTML = `${header ? `<header class="sm-page-header">${_pageHeaderHtml(id)}</header>` : ''}<div class="sm-page-body"></div>`;
    _pagesEl.append(section);
    return section.querySelector('.sm-page-body');
  };

  // Appearance: the Theme and the wallpaper on the left, the
  // things Atmos draws on the right -- Bars, Windows -- each the same few rows. One column where the
  // window is narrow (css/settings-pages.css .sm-look).
  const appearance = page(_APPEARANCE_PAGE_ID);
  appearance.closest('.sm-page').classList.add('sm-page-look');
  const look = doc.createElement('div');
  look.className = 'sm-look';
  const left = doc.createElement('div');
  const right = doc.createElement('div');
  left.className = right.className = 'sm-look-column';
  look.append(left, right);
  appearance.append(look);
  const sections = doc.createElement('div');
  _buildAppearance(sections, _pagesContext, _pagesCleanups);
  const byCard = name => sections.querySelector(`:scope > [data-card="${name}"]`);
  left.append(byCard('theme'), ...sections.querySelectorAll(':scope > .sm-appearance-contribution'));
  right.append(...LOOK_GROUPS.map(group => byCard(group.id)).filter(Boolean));

  // Desktop (29 Oct): the taskbar, the clipboard and the screen (in the session). In the list's order.
  const desktop = page(_DESKTOP_PAGE_ID);
  const session = doc.createElement('div');
  session.className = 'sm-desktop-session';
  desktop.append(session);
  void renderDesktopSession(session).then(() => {
    // The clipboard and the screen after it: the taskbar's section stays first.
    const clipboard = session.querySelector('.sm-display-clipboard');
    if (clipboard) desktop.append(clipboard);
    const screen = doc.createElement('div');
    desktop.append(screen);
    void renderScreen(screen);
    const recording = doc.createElement('div');
    desktop.append(recording);
    void renderRecording(recording);
  });
  // Drawn once it's shown or searched (_drawSystem): it asks some 40 programs what's connected, and for updates.
  _systemBody = page(_SYSTEM_PAGE_ID);
  drawHotkeys(page(_HOTKEYS_PAGE_ID));
  drawFiles(page(_PANELS_PAGE_ID));
}

function _unmountPages() {
  for (const cleanup of _pagesCleanups) { try { cleanup(); } catch (_error) { /* best effort */ } }
  _pagesCleanups = [];
  _pagesDrawn = false;
  _systemBody = null;
  _pagesEl?.replaceChildren();
}

/** The page showing: one of the pages drawn once, or the list page (drawn now). */
function _drawSystem() {
  if (!_systemBody || !(view.searchTerm || view.page === _SYSTEM_PAGE_ID)) return;
  const body = _systemBody;
  _systemBody = null;
  void renderSystemPage(body, _pagesContext, () => { if (view.searchTerm && body.isConnected) _applySearch(); });
}

function _showPage() {
  if (!view.overlay) return;
  _drawSystem();
  // While there's a search, which pages show is the search's (_applySearch).
  if (!view.searchTerm) for (const section of _pagesEl.querySelectorAll(':scope > .sm-page')) section.hidden = section.dataset.page !== view.page;
  const list = _LIST_PAGES.has(view.page) || !!view.searchTerm;
  view.listEl.closest('.sm-page').hidden = !list;
  if (list) _renderList();
  else { _clearPageCleanups(); view.listEl.replaceChildren(); view.headerActionsEl.innerHTML = ''; }
  if (!view.searchTerm) view.scrollEl.scrollTop = 0;
}

/**
 * The search: every page's settings whose names (or their section's) have its text, page by page, the rest of each
 * page hidden; the extensions whose names have it too. None: the page you were on.
 */
function _applySearch() {
  if (!view.overlay) return;
  const term = view.searchTerm;
  view.overlay.querySelector('#sm-main').toggleAttribute('data-searching', !!term);
  const has = element => !!element && element.textContent.toLowerCase().includes(term);
  const nameOf = row => row.querySelector(':scope > .sa-label') || row.querySelector('.sm-card-name') || row;
  let found = false;
  for (const section of _pagesEl.querySelectorAll(':scope > .sm-page')) {
    let any = false;
    for (const unit of section.querySelectorAll('.sa-section, .sm-card-group')) {
      if (unit.parentElement.closest('.sa-section, .sm-card-group')) continue;
      const whole = term && (has(unit.querySelector(':scope > .sa-heading')) || (unit.dataset.keywords || '').includes(term));
      let hits = 0;
      for (const row of unit.querySelectorAll('.sa-row, .sm-extension-card')) {
        const hit = !term || whole || has(nameOf(row));
        row.classList.toggle('sm-search-miss', !hit);
        if (hit) hits++;
      }
      const shown = !term || whole || hits > 0;
      unit.classList.toggle('sm-search-miss', !shown);
      any ||= shown && !!term;
    }
    found ||= any;
    section.hidden = term ? !any : section.dataset.page !== view.page;
  }
  _renderNav();
  _showPage();
  const extensionsFound = !!term && !view.listEl.closest('.sm-page').hidden;
  view.overlay.querySelector('.sm-search-none').hidden = !term || found || extensionsFound;
}

function _render() {
  _renderNav();
  _renderPages();
  _showPage();
  if (view.searchTerm) _applySearch();
}

/**
 * Redraw the current page for a change that came from elsewhere (a
 * background update check, an extension list refresh) without losing what
 * the user was doing: typed text, focus, open Details and scroll position.
 */
function _redrawKeepingState() {
  const typed = [...view.listEl.querySelectorAll('input[type="text"], input:not([type])')].map(input => input.value);
  const active = view.listEl.ownerDocument.activeElement;
  const focused = active && view.listEl.contains(active)
    ? [...view.listEl.querySelectorAll('input, button, select')].indexOf(active) : -1;
  const openDetails = new Set([...view.listEl.querySelectorAll('[data-key] details[open]')]
    .map(details => `${details.closest('[data-key]').dataset.key}|${[...details.closest('[data-key]').querySelectorAll('details')].indexOf(details)}`));
  const scroll = view.scrollEl.scrollTop;
  _renderNav();
  _renderList();
  view.listEl.querySelectorAll('input[type="text"], input:not([type])').forEach((input, index) => {
    if (typed[index] && !input.value) input.value = typed[index];
  });
  view.listEl.querySelectorAll('[data-key]').forEach(card => card.querySelectorAll('details').forEach((details, index) => {
    if (openDetails.has(`${card.dataset.key}|${index}`)) details.open = true;
  }));
  view.scrollEl.scrollTop = scroll;
  if (focused >= 0) view.listEl.querySelectorAll('input, button, select')[focused]?.focus({ preventScroll: true });
}

// ── Public API ───────────────────────────────────────────────────────────

/**
 * Settings, for Atmos's version and updates (the footer's version, the
 * reminder of an update left waiting): they're at the foot of the page list,
 * on every page, so Settings opens where it was, that block lit for a moment.
 */
export function openAtmosSettings() {
  openSettingsMenu();
  const light = () => {
    if (!view.atmosEl?.isConnected) return false;
    view.atmosEl.classList.remove('sm-atmos-highlight');
    void view.atmosEl.offsetWidth;
    view.atmosEl.classList.add('sm-atmos-highlight');
    setTimeout(() => view.atmosEl.classList.remove('sm-atmos-highlight'), 1600);
    return true;
  };
  // Its own window may still be opening.
  if (!light()) setTimeout(light, 400);
}

/** Settings, opened on the extension manager (the footer's Extensions button). */
export function openExtensionManager() {
  openSettingsPage('extensions');
}

// Settings' pages by the names the command bar uses (command-list.js: SETTINGS_PAGES), and their names before 28 Oct.
// "atmos" (it was a page, then a card) is Atmos's block at the top of the list.
const _PAGES_BY_NAME = Object.freeze({
  appearance: _APPEARANCE_PAGE_ID, desktop: _DESKTOP_PAGE_ID, keyboard: _HOTKEYS_PAGE_ID,
  files: _PANELS_PAGE_ID, extensions: EXTENSIONS_PAGE_ID, display: _DESKTOP_PAGE_ID, scale: _DESKTOP_PAGE_ID, screen: _DESKTOP_PAGE_ID, cursor: _DESKTOP_PAGE_ID,
  taskbar: _DESKTOP_PAGE_ID, panels: _PANELS_PAGE_ID, hotkeys: _HOTKEYS_PAGE_ID,
  system: _SYSTEM_PAGE_ID, wifi: _SYSTEM_PAGE_ID, network: _SYSTEM_PAGE_ID, bluetooth: _SYSTEM_PAGE_ID, battery: _SYSTEM_PAGE_ID,
  power: _SYSTEM_PAGE_ID, brightness: _SYSTEM_PAGE_ID, microphone: _SYSTEM_PAGE_ID, mic: _SYSTEM_PAGE_ID, speakers: _SYSTEM_PAGE_ID, headphones: _SYSTEM_PAGE_ID, about: _SYSTEM_PAGE_ID, storage: _SYSTEM_PAGE_ID, disk: _SYSTEM_PAGE_ID, defaults: _SYSTEM_PAGE_ID,
});

/** Settings, opened on a page by name (rev/settings appearance); an unknown name opens where it was. */
export function openSettingsPage(name) {
  const key = String(name || '').toLowerCase();
  if (key === 'atmos' || key === 'home') { openAtmosSettings(); return; }
  const page = _PAGES_BY_NAME[key];
  if (!page) { openSettingsMenu(); return; }
  if (view.overlay?.classList.contains('open') || view.window) { openSettingsMenu(); _goTo(page); return; }
  view.page = page;
  view.searchTerm = '';
  if (view.searchEl) view.searchEl.value = '';
  openSettingsMenu();
}

export function openSettingsMenu() {
  _build();
  _loadVersion();
  const draw = () => {
    _render();
    renderAtmos();
    refreshExtensions();
    void loadManager();
  };
  // Its own window in the Atmos session; opened again while it's open, that window comes forward.
  if (surfaceWindowsHere()) { _showInWindow(draw); return; }
  draw();
  view.overlay.classList.add('open');
}

export function closeSettingsMenu() {
  if (view.window) { view.window.win.close(); return; }
  view.overlay?.classList.remove('open');
}

export function toggleSettingsMenu() {
  if (view.overlay?.classList.contains('open')) closeSettingsMenu();
  else openSettingsMenu();
}

export function isSettingsMenuOpen() {
  return !!view.window || !!_opening || !!view.overlay?.classList.contains('open');
}

/** Whether Settings is (or is becoming) a window of its own (7b), not over Atmos's window. */
export const settingsInWindow = () => !!view.window || !!_opening;

Object.assign(view, { open: openSettingsMenu, goTo: _goTo, renderNav: _renderNav, renderList: _renderList, redraw: _redrawKeepingState, renderAtmos });
