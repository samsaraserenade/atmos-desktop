/**
 * js/core/settings-menu.js
 * ─────────────────────────────────────────────────────────────────────────────
 * CORE — modal overlay ("Settings" in the ctx menu). Structured as a real
 * settings app for Core-owned controls. Plugin and service pages are built
 * from discovery metadata, so Atmos never needs to import an extension's
 * settings module merely to let the user disable that extension.
 *
 * Plain pages (27 Oct: "the settings canvas is a fucking mess"; it had been
 * the only view since 19 Oct): a list of them on the left under a search, with
 * Atmos's name, version and updates at its foot (_renderAtmos), the search
 * finds a setting on any page; Appearance, Desktop, Panels, Display, Hotkeys,
 * Extensions (the extension manager: approvals, updates, what's available and
 * the sources at the top, then the installed plugins and services, each
 * by name) and System, each plain rows. The first
 * run's picker is a page too. Appearance is the look (29 Oct: the mode, the
 * accent, the font and Blur, then the three things Atmos draws -- Bars,
 * Windows -- each its opacity and tint): no board, no wires (27 Oct).
 * Settings is Atmos's alone (28 Oct: "it's confusing as fuck to have
 * individual plugin controls inside of Atmos settings"): an extension's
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

import { escapeHtml } from './escape-html.js';
import { filesAvailable, setFilesEnabled } from '../../system/files/files-panel.js';
import { onEscape } from './shortcuts.js';
import { surfaceWindowsHere, openSurfaceWindow, drawTitleBar } from './surface-window.js';
import { displayKeys, settingsShortcutSections } from './keymap.mjs';
import { upgradeSelects } from './select-picker.js';
import { applyTaskbarAutohide } from './taskbar.js';
import {
  PANEL_LAYOUTS, listPanelPlugins, getPanelLayout, getPanelSections,
  setPanelLayout, assignPanelPlugin,
} from './panel-registry.js';
import { mountLookControls, LOOK_GROUPS } from './appearance.js';
import { renderSystemPage } from './settings-system.js';
import {
  listSettingsPanels, mountSettingsPanel, unmountSettingsPanel,
} from './settings-registry.js';

// Static pages, handled directly by _renderNav()/_renderList().
const _ONBOARDING_PAGE_ID = '__onboarding__';

// A static, non-registry page: the taskbar, the clipboard, the screen.
const _DESKTOP_PAGE_ID = '__desktop__';

// Third static, non-registry page — same reasoning again: which plugin
// currently occupies each workspace panel section (core/panel-registry.js) is a core
// concern, not any one plugin's own settings. Previously there was no
// dedicated switcher UI at all (panel-registry.js's listPanelPlugins() was
// added for exactly this, but nothing consumed it yet) — plugins could
// only activate a panel from their own code. This page is that switcher, reusing the same accordion
// row shell as everything else in this file rather than introducing a new
// pattern — see _drawPanels().
const _PANELS_PAGE_ID = '__panels__';
// The Atmos session on Linux: the screen's scale (Appearance), the taskbar and the clipboard (Desktop).
let _inSession = false;
window.atmosCore?.powerAvailable?.().then(on => { _inSession = on === true; if (_overlay?.classList.contains('open')) _render(); }, () => {});

// Theme, fonts, glass, the wallpaper.
const _APPEARANCE_PAGE_ID = '__appearance__';
// Wi-Fi, Bluetooth, speakers, the microphone, power (settings-system.js, 18 Dec), in the Atmos session.
const _SYSTEM_PAGE_ID = '__system__';
// The keyboard's shortcuts (keymap.mjs): Desktop (in the session) and Atmos's.
const _HOTKEYS_PAGE_ID = '__hotkeys__';
// The extension manager: install, update and remove packages from sources
// (extension-manager.cjs in the main process), opened from the footer's
// Extensions button too.
const _EXTENSIONS_PAGE_ID = '__extensions__';
// Atmos's own capabilities (Audio, Wallpaper): always on. Every
// other plugin and service is on the Extensions page.

let _overlay    = null;
let _navEl      = null;
let _atmosEl    = null; // Atmos's version and updates, at the foot of the page list (_renderAtmos)
let _listEl     = null;
let _scrollEl   = null; // the page, heading and all, scrolls as one
let _pageHeaderEl = null; // the page's icon, name and a line on it (_renderPageHeader)
let _headerEl   = null;
let _headerActionsEl = null; // the page's own buttons, beside the search box
let _searchEl   = null;

// Refreshed on every open; search filtering uses this in-memory inventory.
let _extensions = { Plugins: [], Services: [] };
// "kind:id" of sandboxed extensions approved and loaded this session.
const _approvedThisSession = new Set();

// Which Core-owned page is currently showing. Persists across opens/closes
// within a session so re-opening Settings doesn't dump you back on the
// first page. Starts on Appearance.
let _activeCategory = _APPEARANCE_PAGE_ID;

// The search's text: every page's settings whose names have it are shown, page by page, while there's any.
let _searchTerm = '';
let _onboardingVisible = false;

// The pages that are plain rows, drawn once (each a .sm-page in #sm-pages; the one showing not hidden), their
// controls listening until Settings' window goes. The extension manager and the first run's picker are drawn
// again as they change, in #settings-menu-list (_renderList).
let _pagesEl = null;
let _systemBody = null;     // the System page's, until it's drawn
let _pagesDrawn = null;     // with or without Display (_inSession), once drawn
let _pagesCleanups = [];
const _pagesContext = {
  listen: (element, event, handler) => element.addEventListener(event, handler),
  onCleanup: fn => _pagesCleanups.push(fn),
};

// Shown in place of a plugin's own icon when it didn't register one — a
// generic puzzle-piece glyph, so a row never renders with a bare empty
// square. Plugins are free to pass their own `icon` to look distinct.
// Recentered via a translate — the raw path's ink sits from x:1–15 (not
// 5–19) within the 24x24 viewBox, so it renders visibly left-of-center
// inside its box without this offset.
const _FALLBACK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><g transform="translate(4,0)"><path d="M4 7h3a2 2 0 1 1 4 0h3a1 1 0 0 1 1 1v3a2 2 0 1 0 0 4v3a1 1 0 0 1-1 1h-3a2 2 0 1 0-4 0H4a1 1 0 0 1-1-1v-3a2 2 0 1 1 0-4V8a1 1 0 0 1 1-1z"/></g></svg>`;


const _HOTKEYS_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>`;
// Extensions (17 Dec: "Extentions icon could be improved"; a box until then): three apps' tiles and a plus where the
// fourth goes -- something added to Atmos.
const _PACKAGE_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><path d="M17 13.5v7M13.5 17h7"/></svg>`;

const _SEARCH_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`;

// Nav icon for the Desktop page.
const _DESKTOP_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/></svg>`;

// Nav icon for the Panels page — a distinct bottom strip rather than a
// left column, distinct from the workspace panel layout above.
const _PANELS_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="15" x2="21" y2="15"/></svg>`;
const _ONBOARDING_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>`;

// Nav icon for the Appearance page -- a paint brush.
const _SYSTEM_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 10a11 11 0 0 1 15 0"/><path d="M7.5 13.2a6.6 6.6 0 0 1 9 0"/><path d="M10.5 16.4a2.2 2.2 0 0 1 3 0"/><path d="M12 19.5h.01" stroke-width="2.4"/></svg>`;
const _APPEARANCE_NAV_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18.37 2.63 14 7l-1.5 4L9 13.5l-3.5 3.5 3.5 3.5L12.5 17l4-1.5 4.37-4.37a2.12 2.12 0 0 0-3-3z"/><path d="M9 13.5 3 21"/></svg>`;

// ── Atmos, at the top of the page list ───────────────────────────────────
const APP_NAME = 'ATMOS';


// Version comes from package.json's "version" field — the single source of
// truth electron-builder itself reads from — via app.getVersion() in the
// main process. Requested lazily (once, cached) so opening Settings never
// waits on it.
let _appVersion = null;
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
    .then(version => { _appVersion = version || null; })
    .catch(() => { _appVersion = null; })
    // The version arrives after the first paint: drawn again in place.
    .then(() => { if (_overlay) _renderAtmos(); });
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
  if (_overlay) return;
  _applyScale();
  window.addEventListener('resize', _applyScale);

  _overlay = document.createElement('div');
  _overlay.id = 'settings-menu';
  _overlay.innerHTML = `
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
  // (11 Nov: the × and the wordmark at the top gone, "just the search bar at the top", "atmos before the version").
  _atmosEl = document.createElement('section');
  _atmosEl.className = 'sm-atmos';
  _atmosEl.id = 'sm-atmos';
  _atmosEl.setAttribute('aria-label', 'Atmos version and updates');
  _atmosEl.innerHTML = `
    <div class="sm-atmos-version"><span class="sm-atmos-app">${APP_NAME}</span> <span class="sm-atmos-number">\u2014</span></div>
    <div class="sm-atmos-body" id="sm-atmos-body"></div>`;
  _overlay.querySelector('.sm-sidebar').append(_atmosEl);
  // Every drop-down here drawn as Appearance → Font is (select-picker.js), Chromium's own list never.
  upgradeSelects(_overlay);
  // Each slider's track filled in the accent up to its thumb (index.html: --fill), as it's drawn and as it moves.
  const fill = input => {
    const min = Number(input.min || 0), max = Number(input.max || 100), value = Number(input.value);
    input.style.setProperty('--fill', `${max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0}%`);
  };
  const fillAll = () => { for (const input of _overlay.querySelectorAll('input[type=range].crange')) fill(input); };
  _overlay.addEventListener('input', event => { if (event.target.matches?.('input[type=range].crange')) fill(event.target); });
  let fillQueued = false;
  new MutationObserver(() => {
    if (fillQueued) return;
    fillQueued = true;
    requestAnimationFrame(() => { fillQueued = false; fillAll(); });
  }).observe(_overlay, { childList: true, subtree: true });
  document.body.appendChild(_overlay);

  _navEl      = _overlay.querySelector('#sm-nav');
  _pagesEl    = _overlay.querySelector('#sm-pages');
  _listEl     = _overlay.querySelector('#settings-menu-list');
  _scrollEl   = _overlay.querySelector('#settings-menu-scroll');
  _pageHeaderEl = _overlay.querySelector('#sm-page-header');
  _headerEl   = _overlay.querySelector('.sm-main-header');
  _headerActionsEl = _overlay.querySelector('#sm-header-actions');
  _searchEl   = _overlay.querySelector('#sm-search-input');

  _overlay.querySelector('#settings-menu-backdrop').addEventListener('click', closeSettingsMenu);

  _searchEl.addEventListener('input', () => {
    _searchTerm = _searchEl.value.trim().toLowerCase();
    _applySearch();
  });
  // Esc in the search: its text gone first, then Settings (as anywhere else in it).
  _searchEl.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !_searchEl.value) return;
    event.preventDefault();
    event.stopPropagation();
    _searchEl.value = '';
    _searchTerm = '';
    _applySearch();
  });

  _wireAtmosActions();

  // Esc closes it over Atmos's window; its own window (7b) stays, as an app's does. The first run's picker is
  // closed by choosing (or skipping), not by Esc.
  onEscape({ priority: 70, isOpen: () => !_window && _overlay.classList.contains('open'),
    close: () => { if (!(_activeCategory === _ONBOARDING_PAGE_ID && _setup?.needed)) closeSettingsMenu(); } });
}

/** To a page (the search let go). */
function _goTo(page) {
  _activeCategory = page;
  if (_searchTerm || _searchEl?.value) {
    _searchTerm = '';
    _searchEl.value = '';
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
const _CODE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg>';
const _RELOAD_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5M20 3.5v5h-5"/></svg>';
const _GEAR_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
let _window = null;   // { win, doc } while it's open
let _opening = null;  // its window on its way

/** Shown in its own window: opened (drawn once its element is there: a frame moved between documents loads again), or brought forward. */
function _showInWindow(draw) {
  if (_window) {
    draw();
    void window.atmosCore?.surfaceWindow?.control?.('settings', 'focus')?.catch?.(() => false);
    return;
  }
  if (_opening) return;
  _opening = openSurfaceWindow('settings').then(surface => {
    _opening = null;
    if (!surface) { draw(); _overlay.classList.add('open'); return; } // none to be had: over Atmos's window, as before
    _window = surface;
    surface.doc.title = 'Settings';
    drawTitleBar(surface.doc, 'settings', { label: 'Settings', iconSvg: _GEAR_ICON });
    surface.doc.body.append(surface.doc.adoptNode(_overlay));
    _overlay.classList.add('open');
    draw();
    surface.onGone(() => {
      if (_window !== surface) return;
      _window = null;
      // Its pages' frames end with it; its element back here, closed, for next time.
      _clearPageCleanups();
      _unmountPages();
      _listEl.replaceChildren();
      _overlay.classList.remove('open');
      document.body.append(document.adoptNode(_overlay));
    });
  }, error => {
    _opening = null;
    console.error('[settings] its window didn\u2019t open:', error);
  });
}

// Every page: its name and its icon (data-tile names the page). 28 Oct ("cleaner, easier to use, easier to understand
// but keep it sleek"): named for what's on them -- Desktop (the taskbar and the
// clipboard: until then Sidebar, and Display's), Keyboard (Hotkeys), Files (Panels, in the session: Atmos Files is
// all there is) -- and what's built in at the foot of Extensions (it was System, a page of two rows). Display's
// scale is Appearance's ("the entire display menu is legit just an appearance").
const _PAGES = {
  [_ONBOARDING_PAGE_ID]: { label: 'Get Started', icon: _ONBOARDING_NAV_ICON, tile: 'onboarding' },
  [_APPEARANCE_PAGE_ID]: { label: 'Appearance', icon: _APPEARANCE_NAV_ICON, tile: 'appearance' },
  [_DESKTOP_PAGE_ID]: { label: 'Desktop', icon: _DESKTOP_NAV_ICON, tile: 'desktop' },
  [_SYSTEM_PAGE_ID]: { label: 'System', icon: _SYSTEM_NAV_ICON, tile: 'system' },
  [_PANELS_PAGE_ID]: { label: 'Files', icon: _PANELS_NAV_ICON, tile: 'panels' },
  [_HOTKEYS_PAGE_ID]: { label: 'Keyboard & Mouse', icon: _HOTKEYS_NAV_ICON, tile: 'hotkeys' },
  [_EXTENSIONS_PAGE_ID]: { label: 'Extensions', icon: _PACKAGE_NAV_ICON, tile: 'extensions' },
};
// A page's name here: Files is Panels where Atmos is one window (its workspace's layout is there too).
const _pageLabel = id => (id === _PANELS_PAGE_ID && !_inSession ? 'Panels' : _PAGES[id]?.label || '');
// Drawn again as they change, in #settings-menu-list: the rest are drawn once (_renderPages).
const _LIST_PAGES = new Set([_EXTENSIONS_PAGE_ID, _ONBOARDING_PAGE_ID]);

function _renderNav() {
  _navEl.innerHTML = '';

  // Appearance if a stale session value no longer names a page.
  const validPages = new Set([_APPEARANCE_PAGE_ID, _DESKTOP_PAGE_ID, _PANELS_PAGE_ID, _HOTKEYS_PAGE_ID, _EXTENSIONS_PAGE_ID]);
  if (_inSession) validPages.add(_SYSTEM_PAGE_ID);
  if (_onboardingVisible) validPages.add(_ONBOARDING_PAGE_ID);
  if (!_activeCategory || !validPages.has(_activeCategory)) {
    _activeCategory = _APPEARANCE_PAGE_ID;
  }

  const item = (id, extra = '') => {
    const { icon, tile } = _PAGES[id];
    const label = _pageLabel(id);
    const element = document.createElement('div');
    element.className = 'sm-nav-item' + (_activeCategory === id && !_searchTerm ? ' active' : '');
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

  if (_onboardingVisible) { item(_ONBOARDING_PAGE_ID); divider(); }
  item(_APPEARANCE_PAGE_ID);
  item(_DESKTOP_PAGE_ID);
  if (_inSession) item(_SYSTEM_PAGE_ID);
  item(_HOTKEYS_PAGE_ID);
  item(_PANELS_PAGE_ID);
  divider();
  const attention = _managerAttentionCount();
  item(_EXTENSIONS_PAGE_ID, attention ? `<span class="sm-nav-count sm-nav-attention">${attention}</span>` : '');
  _makeNavKeyboardFriendly();
}

/** A page's heading: its name (28 Oct: no tile, no line under it; the list says the rest). */
function _pageHeaderHtml(id) {
  return _PAGES[id] ? `<h1 class="sm-page-title">${escapeHtml(_pageLabel(id))}</h1>` : '';
}

/** The heading of the page drawn in #settings-menu-list (the extension manager, the first run's picker). */
function _renderPageHeader() {
  const id = _searchTerm ? _EXTENSIONS_PAGE_ID : _activeCategory;
  _pageHeaderEl.innerHTML = id === _ONBOARDING_PAGE_ID ? '' : _pageHeaderHtml(id);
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

// First run of an installed Atmos: the extensions that come with it, to
// choose from (extension-manager.cjs installFromSeed). null until asked.
let _setup = null;

function _renderOnboarding() {
  _headerEl.classList.add('sm-no-search');
  if (_setup === null && window.atmosCore?.extensionManager?.setup) {
    _setup = { loading: true };
    window.atmosCore.extensionManager.setup().then(result => { _setup = result || { needed: false }; }, () => { _setup = { needed: false }; })
      .finally(() => { if (_activeCategory === _ONBOARDING_PAGE_ID) _renderList(); });
  }
  if (_setup?.loading) { _listEl.innerHTML = '<div id="settings-menu-empty">Loading…</div>'; return; }
  const plugins = (_setup?.packages || []).filter(item => item.kind === 'plugin');
  if (_setup?.needed && plugins.length) { _renderPicker(plugins); return; }
  _listEl.innerHTML = `
    <div class="sm-onboarding">
      <div class="sm-onboarding-kicker">Your space is ready</div>
      <h1>Make Atmos yours.</h1>
      <p>Atmos starts clean. Add only the plugins and shared services you want; the core discovers them when it starts.</p>
      <div class="sm-onboarding-steps">
        <div><span>1</span><strong>Choose</strong><small>Pick an Atmos extension.</small></div>
        <div><span>2</span><strong>Install</strong><small>From Settings → Extensions, or its folder.</small></div>
        <div><span>3</span><strong>Restart</strong><small>Atmos activates it automatically.</small></div>
      </div>
      <div class="sm-onboarding-actions">
        <button type="button" data-open-extension-root="plugins">Open plugins folder</button>
        <button type="button" class="secondary" data-open-extension-root="services">Open services folder</button>
      </div>
    </div>`;
  _listEl.querySelectorAll('[data-open-extension-root]').forEach(button => {
    button.addEventListener('click', () => window.atmosCore?.openExtensionRoot(button.dataset.openExtensionRoot));
  });
}

/** What Atmos ships with (core/built-in-extensions.json; none since 28 Oct), already there before anything is chosen: names. */
function _pickerBuiltIn() {
  return (_setup?.builtIn || []).map(item => String(item?.displayName || item?.id || '')).filter(Boolean);
}

/** "Atmos Browser", "A and B", "A, B and C". */
function _namesText(names) {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The picker's way out: nothing more than what Atmos comes with. */
function _pickerSkipLabel() {
  const builtIn = _pickerBuiltIn();
  return builtIn.length ? `Just ${builtIn.length === 1 ? builtIn[0] : 'these'}` : 'Start with none';
}

/** The first-run picker: tick the plugins to install; what they need comes with them. */
function _renderPicker(plugins) {
  const builtIn = _pickerBuiltIn();
  const intro = builtIn.length
    ? `${escapeHtml(_namesText(builtIn))} ${builtIn.length === 1 ? 'is' : 'are'} built in. Tick what else you want beside ${builtIn.length === 1 ? 'it' : 'them'}; the services each one needs are installed with it. You can add or remove any of them later in Settings → Extensions.`
    : 'Atmos starts with nothing but its core. Tick what you want; the services each one needs are installed with it. You can add or remove any of them later in Settings → Extensions.';
  _listEl.innerHTML = `
    <div class="sm-onboarding sm-picker">
      <div class="sm-onboarding-kicker">Welcome to Atmos</div>
      <h1>Choose your extensions.</h1>
      <p>${intro}</p>
      <div class="sm-picker-list">
        ${plugins.map(item => `
          <label class="sm-card sm-picker-item">
            <input type="checkbox" value="${escapeHtml(`${item.kind}:${item.id}`)}">
            <span class="sm-card-text">
              <span class="sm-card-name">${escapeHtml(item.displayName || item.id)}</span>
              <span class="sm-card-detail">${escapeHtml(item.description || '')}</span>
              ${_needsHtml({ dependencies: item.dependencies })}
            </span>
          </label>`).join('')}
      </div>
      <div class="sm-onboarding-actions">
        <button type="button" data-picker="install" disabled>Install and restart</button>
        <button type="button" class="secondary" data-picker="skip">${escapeHtml(_pickerSkipLabel())}</button>
      </div>
      <div class="sm-picker-error"></div>
    </div>`;
  const install = _listEl.querySelector('[data-picker="install"]');
  const chosen = () => [..._listEl.querySelectorAll('.sm-picker-item input:checked')].map(input => {
    const [kind, id] = input.value.split(':');
    return { kind, id };
  });
  _listEl.querySelectorAll('.sm-picker-item input').forEach(input => input.addEventListener('change', () => { install.disabled = !chosen().length; }));
  const finish = async (list, button) => {
    _listEl.querySelectorAll('[data-picker]').forEach(item => { item.disabled = true; });
    button.textContent = list.length ? 'Downloading…' : 'Starting…';
    try {
      await window.atmosCore.extensionManager.finishSetup(list);
      _setup = { needed: false };
      if (list.length) return window.atmosCore.restartAtmos();
      _onboardingVisible = false;
      _activeCategory = _APPEARANCE_PAGE_ID;
      closeSettingsMenu();
    } catch (error) {
      _listEl.querySelector('.sm-picker-error').textContent = String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      _listEl.querySelectorAll('[data-picker]').forEach(item => { item.disabled = false; });
      button.textContent = list.length ? 'Install and restart' : _pickerSkipLabel();
    }
    return undefined;
  };
  install.addEventListener('click', () => finish(chosen(), install));
  _listEl.querySelector('[data-picker="skip"]').addEventListener('click', event => finish([], event.currentTarget));
}


// Atmos's version and updates, at the foot of the page list on every page (29 Oct; until then a fold under the
// wordmark): one line (2 Nov), the version, an icon that checks and a switch that updates automatically, each said by
// its tooltip; under it a newer version and what to do about it, no sandbox or no keyring if there's none. Drawn again as the version arrives and as the extension
// manager says what changed (_setManager, _managerRequest); what had the keyboard keeps it.

/** What shouldn't wait: 'sandbox', 'update', 'keyring', 'check' (couldn't), or null (the version in the accent). */
function _atmosAttention() {
  const summary = _manager?.summary;
  if (!summary) return null;
  if (summary.sandboxOff) return 'sandbox';
  if (summary.atmosUpdate) return 'update';
  if (summary.keyringMissing) return 'keyring';
  if (_manager.status?.checkedAt && summary.reached === false && !_managerBusy.has('check')) return 'check';
  return null;
}

function _renderAtmos() {
  if (!_atmosEl) return;
  const body = _atmosEl.querySelector('#sm-atmos-body');
  // What had the keyboard here (the check, the switch) keeps it.
  const doc = _atmosEl.ownerDocument;
  const focusables = () => [...body.querySelectorAll('input, button')];
  const focused = body.contains(doc.activeElement) ? focusables().indexOf(doc.activeElement) : -1;
  body.innerHTML = `
    <div class="sm-atmos-updates">${_sandboxHtml()}${_atmosUpdateHtml()}${_keyringHtml()}</div>`;
  if (focused >= 0) focusables()[focused]?.focus({ preventScroll: true });
  const attention = _atmosAttention();
  if (attention) _atmosEl.dataset.attention = attention;
  else delete _atmosEl.dataset.attention;
  _atmosEl.querySelector('.sm-atmos-number').textContent = _appVersion || '\u2014';
}

/** What's in it: listened for once, on the element it's drawn in. */
function _wireAtmosActions() {
  _atmosEl.addEventListener('click', event => {
    const button = event.target.closest?.('[data-manager-action]');
    if (button && _atmosEl.contains(button)) _onManagerAction(event, button);
  });
  _atmosEl.addEventListener('change', event => {
    if (!event.target.matches?.('.sm-manager-row[data-key="atmos-auto"] input[type="checkbox"]')) return;
    const on = event.target.checked;
    _managerRequest('atmos-auto', api => api.setAtmosAutoUpdate(on));
  });
}

// Settings → Hotkeys: every keyboard shortcut, from the same table the keys
// come from (keymap.mjs). The commands are in the command bar, each with
// what it does.
// Each combination one unbroken piece ("or" with the one it leads), so a long row wraps between them, never inside one.
function _keysHtml(display) {
  return displayKeys(display)
    .map((keys, i) => `<span class="sm-keys-combo">${i ? '<span class="sm-keys-or">or</span>' : ''}${keys.map(key => `<kbd>${escapeHtml(key)}</kbd>`).join('<span class="sm-keys-plus">+</span>')}</span>`)
    .join('');
}

/** Hotkeys: the keyboard's layout (in the session), then every shortcut: into `host` (its page). */
function _drawHotkeys(host) {
  const sections = settingsShortcutSections({ session: _inSession }).map(section => `
    <section class="sa-section" data-group="${escapeHtml(section.group)}">
      <div class="sa-heading">${escapeHtml(section.title)}</div>
      <div class="sa-card">${section.rows.map(row => `
        <div class="sa-row sm-keys-row" data-shortcut="${escapeHtml(row.id)}">
          <span class="sa-label">${escapeHtml(row.label)}</span>
          <span class="sa-control sm-keys">${_keysHtml(row.display)}</span>
        </div>`).join('')}</div>
    </section>`).join('');
  host.classList.add('sm-hotkeys');
  host.innerHTML = sections;
  if (_inSession && window.atmosCore?.keyboard) void _renderKeyboardSection(host);
  if (_inSession && window.atmosCore?.mouse) void _renderMouseSection(host);
}

// Settings → Hotkeys → Keyboard, in the Atmos session on Hyprland: the
// layout every keyboard types with, and its variant (keyboard-layout.cjs
// applies and saves them; until one is chosen, the system's, as the
// installer set it). Drawn above the shortcuts once the main process lists
// xkeyboard-config's layouts.
async function _renderKeyboardSection(page) {
  if (!page) return;
  const section = document.createElement('section');
  section.className = 'sa-section sm-keyboard';
  page.insertBefore(section, page.querySelector('.sa-section'));
  const state = await window.atmosCore.keyboard.get().catch(error => ({ ok: false, error: error.message }));
  if (!section.isConnected) return;
  if (!state.ok) { section.remove(); return; }
  // The system's own when it isn't one on offer (two layouts, "ru,us"): shown first, as it is.
  const offered = state.layouts.some(item => item.name === state.layout);
  const layouts = offered ? state.layouts : [{ name: state.layout, description: `${state.layout} (the system's)` }, ...state.layouts];
  const variantOptions = layout => [{ name: '', description: 'Standard' }, ...(state.variants[layout] || [])]
    .map(item => `<option value="${escapeHtml(item.name)}"${item.name === (layout === state.layout ? state.variant : '') ? ' selected' : ''}>${escapeHtml(item.description)}</option>`).join('');
  section.innerHTML = `
    <div class="sa-heading">Keyboard</div>
    <div class="sa-card">
    <div class="sa-row"><span class="sa-label">Layout</span>
      <span class="sa-control"><select class="sa-select sm-keyboard-layout" aria-label="Keyboard layout">${layouts.map(item => `<option value="${escapeHtml(item.name)}"${item.name === state.layout ? ' selected' : ''}>${escapeHtml(item.description)}</option>`).join('')}</select></span></div>
    <div class="sa-row"><span class="sa-label">Variant</span>
      <span class="sa-control"><select class="sa-select sm-keyboard-variant" aria-label="Keyboard variant">${variantOptions(state.layout)}</select></span></div>
    </div>
    <div class="sm-display-note sm-keyboard-note" role="status" hidden></div>`;
  const layout = section.querySelector('.sm-keyboard-layout'), variant = section.querySelector('.sm-keyboard-variant'), note = section.querySelector('.sm-keyboard-note');
  variant.disabled = !offered;
  const choose = async () => {
    layout.disabled = variant.disabled = true;
    const result = await window.atmosCore.keyboard.set({ layout: layout.value, variant: variant.value }).catch(error => ({ ok: false, error: error.message }));
    note.hidden = false;
    note.classList.toggle('is-error', !result.ok);
    const name = layout.selectedOptions[0]?.textContent || result.layout;
    // Said only when it isn't on now (29 Oct: no line saying what you just saw happen).
    note.textContent = result.ok ? (result.applied?.hyprland ? '' : `${name}: from your next login`) : result.error;
    note.hidden = !note.textContent;
    if (result.ok) { state.layout = result.layout; state.variant = result.variant; }
    else { layout.value = state.layout; variant.innerHTML = variantOptions(state.layout); }
    layout.disabled = false;
    variant.disabled = !state.layouts.some(item => item.name === layout.value);
  };
  layout.addEventListener('change', () => { variant.innerHTML = variantOptions(layout.value); void choose(); });
  variant.addEventListener('change', choose);
}

// Settings → Hotkeys → Mouse (17 Dec: "Maybe worth throwing mouse controls into settings too?"), in the Atmos session
// on Hyprland, under Keyboard: every mouse's speed, acceleration, wheel and buttons (mouse-settings.cjs applies and
// saves them); a touchpad's own rows only while one is there. Unchanged, the mouse is as it always was: raw, 1:1.
async function _renderMouseSection(page) {
  if (!page) return;
  const section = document.createElement('section');
  section.className = 'sa-section sm-mouse';
  const keyboard = page.querySelector('.sm-keyboard');
  page.insertBefore(section, keyboard ? keyboard.nextSibling : page.querySelector('.sa-section'));
  const cursor = window.atmosCore?.cursor;
  const [state, pointer] = await Promise.all([
    window.atmosCore.mouse.get().catch(error => ({ ok: false, error: error.message })),
    // The pointer's theme and size (cursor-theme.cjs: the XCursor themes in ~/.local/share/icons, ~/.icons and
    // /usr/share/icons), here since 17 Dec ("Cursor settings could move there too"; Desktop → Screen's until then).
    cursor ? cursor.get().catch(() => ({ ok: false })) : { ok: false },
  ]);
  if (!section.isConnected) return;
  if (!state.ok) { section.remove(); return; }
  const themes = pointer.ok ? (pointer.themes.includes(pointer.theme) ? pointer.themes : [pointer.theme, ...pointer.themes]) : [];
  const sizes = pointer.ok ? [...new Set([...pointer.sizes, pointer.size])].sort((a, b) => a - b) : [];
  const cursorRows = pointer.ok ? `<div class="sa-row"><span class="sa-label">Cursor</span>
      <span class="sa-control"><select class="sa-select sm-cursor-theme" aria-label="Cursor theme">${themes.map(name => `<option value="${escapeHtml(name)}"${name === pointer.theme ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></span></div>
    <div class="sa-row"><span class="sa-label">Cursor size</span>
      <span class="sa-control"><select class="sa-select sm-cursor-size" aria-label="Cursor size">${sizes.map(size => `<option value="${size}"${size === pointer.size ? ' selected' : ''}>${size}</option>`).join('')}</select></span></div>` : '';
  const slider = (key, label, { min, max }) => `<div class="sa-row"><span class="sa-label">${label}</span>
      <span class="sa-control"><span class="sa-slider"><input type="range" class="crange" data-mouse="${key}" min="${min}" max="${max}" step="5" aria-label="${label}"><output></output></span></span></div>`;
  const toggle = (key, label) => `<div class="sa-row"><span class="sa-label">${label}</span>
      <span class="sa-control"><label class="sm-toggle"><input type="checkbox" data-mouse="${key}" aria-label="${label}"><span class="sm-toggle-track"><span class="sm-toggle-thumb"></span></span></label></span></div>`;
  section.innerHTML = `
    <div class="sa-heading">Mouse</div>
    <div class="sa-card">
    ${cursorRows}
    ${slider('speed', 'Pointer speed', state.ranges.speed)}
    ${toggle('accel', 'Acceleration')}
    ${slider('scroll', 'Scroll speed', state.ranges.scroll)}
    ${toggle('natural', 'Inverted Scroll')}
    ${toggle('leftHanded', 'Swap buttons')}
    ${state.touchpad ? `${toggle('touchpadTap', 'Tap to click')}${toggle('touchpadNatural', 'Touchpad Inverted Scroll')}` : ''}
    </div>
    <div class="sm-display-note sm-mouse-note" role="status" hidden></div>`;
  const note = section.querySelector('.sm-mouse-note');
  const controls = [...section.querySelectorAll('[data-mouse]')];
  const show = () => {
    for (const control of controls) {
      const value = state[control.dataset.mouse];
      if (control.type === 'checkbox') control.checked = value === true;
      else { control.value = String(value); control.nextElementSibling.textContent = `${value}%`; }
    }
  };
  show();
  const change = async (key, value) => {
    const result = await window.atmosCore.mouse.set({ [key]: value }).catch(error => ({ ok: false, error: error.message }));
    if (result.ok) Object.assign(state, result);
    // Said only when it isn't on now, as Keyboard's.
    note.textContent = result.ok ? (result.applied?.hyprland ? '' : 'From your next login') : result.error;
    note.classList.toggle('is-error', !result.ok);
    note.hidden = !note.textContent;
    show();
  };
  if (pointer.ok) {
    const theme = section.querySelector('.sm-cursor-theme');
    const size = section.querySelector('.sm-cursor-size');
    const choose = async () => {
      theme.disabled = size.disabled = true;
      const result = await cursor.set({ theme: theme.value, size: Number(size.value) }).catch(error => ({ ok: false, error: error.message }));
      note.textContent = result.ok ? (result.applied?.hyprland ? '' : 'Cursor: from your next login') : result.error;
      note.classList.toggle('is-error', !result.ok);
      note.hidden = !note.textContent;
      if (!result.ok) { theme.value = pointer.theme; size.value = String(pointer.size); }
      else { pointer.theme = result.theme; pointer.size = result.size; }
      theme.disabled = size.disabled = false;
    };
    theme.addEventListener('change', choose);
    size.addEventListener('change', choose);
  }
  for (const control of controls) {
    if (control.type === 'checkbox') control.addEventListener('change', () => void change(control.dataset.mouse, control.checked));
    else {
      // Its value beside it as it moves; told on letting go, not at every step.
      control.addEventListener('input', () => { control.nextElementSibling.textContent = `${control.value}%`; });
      control.addEventListener('change', () => void change(control.dataset.mouse, Number(control.value)));
    }
  }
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

/** An on/off switch; only the switch itself toggles (not the whole card). */
function _toggleHtml(checked, label) {
  return `<label class="sm-toggle">
    <input type="checkbox" ${checked ? 'checked' : ''} aria-label="${escapeHtml(label)}">
    <span class="sm-toggle-track"><span class="sm-toggle-thumb"></span></span>
  </label>`;
}

// Settings → Desktop → Recording, in the Atmos session (7 Dec): the screen recorder's size, bitrate and limit
// (recording.cjs, read by linux/atmos-record at each start). Super+Shift+R or `record` starts and stops it.
const _RECORDING_SIZES = [['1440', '1440p'], ['1080', '1080p'], ['screen', 'The screen’s own']];
// A recording stops by itself at this size (7 Dec: one left running unnoticed reached 11 GB).
// Mbit/s, each with what a minute of it takes (19 Dec: "bitrate option"); Auto is by size as before (8/12/30).
const _RECORDING_BITRATES = Object.freeze([['auto', 'Auto'], ['8', '8 Mbit/s · 60 MB a minute'], ['12', '12 Mbit/s · 90 MB a minute'], ['20', '20 Mbit/s · 150 MB a minute'], ['30', '30 Mbit/s · 225 MB a minute'], ['50', '50 Mbit/s · 375 MB a minute']]);
const _RECORDING_LIMITS = Object.freeze([['5', '5 GB'], ['10', '10 GB'], ['20', '20 GB'], ['off', 'No limit']]);
async function _renderRecording(host) {
  const api = window.atmosCore?.recording;
  if (!api) return;
  const state = await api.get().catch(error => ({ ok: false, error: error.message }));
  if (!host.isConnected || !state.ok) return;
  host.innerHTML = `
    <section class="sa-section sm-recording">
      <div class="sa-heading">Recording</div>
      <div class="sa-card">
        <div class="sa-row"><span class="sa-label">Size</span>
          <span class="sa-control"><select class="sa-select sm-recording-size" aria-label="Recording size">${_RECORDING_SIZES.map(([value, label]) => `<option value="${value}"${value === state.size ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></span></div>
        <div class="sa-row"><span class="sa-label">Bitrate</span>
          <span class="sa-control"><select class="sa-select sm-recording-bitrate" aria-label="Recording bitrate">${_RECORDING_BITRATES.map(([value, label]) => `<option value="${value}"${value === state.bitrate ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></span></div>
        <div class="sa-row"><span class="sa-label">Stop at</span>
          <span class="sa-control"><select class="sa-select sm-recording-limit" aria-label="Stop a recording at this size">${_RECORDING_LIMITS.map(([value, label]) => `<option value="${value}"${value === state.limit ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select></span></div>
        <div class="sa-row"><span class="sa-label">Start and stop</span>
          <span class="sa-control sm-keys">${_keysHtml('Super+Shift+R')}</span></div>
      </div>
      <div class="sm-display-note sm-recording-note" role="status"${state.installed === false ? '' : ' hidden'}>${state.installed === false ? 'Needs Atmos’s session files from 2.0.10: run the README’s <code>sudo pacman -U</code> line once' : ''}</div>
    </section>`;
  const size = host.querySelector('.sm-recording-size');
  const bitrate = host.querySelector('.sm-recording-bitrate');
  const limit = host.querySelector('.sm-recording-limit');
  const note = host.querySelector('.sm-recording-note');
  const save = async change => {
    const result = await api.set(change).catch(error => ({ ok: false, error: error.message }));
    if (!result.ok || state.installed !== false) {
      note.hidden = result.ok;
      note.classList.toggle('is-error', !result.ok);
      note.textContent = result.ok ? '' : result.error;
    }
    if (result.ok) { state.size = result.size; state.bitrate = result.bitrate; state.limit = result.limit; }
    size.value = state.size;
    bitrate.value = state.bitrate;
    limit.value = state.limit;
  };
  limit.addEventListener('change', () => { void save({ limit: limit.value }); });
  size.addEventListener('change', () => { void save({ size: size.value }); });
  bitrate.addEventListener('change', () => { void save({ bitrate: bitrate.value }); });
}

// Settings → Desktop → Screen, in the Atmos session on Hyprland (29 Oct; until then Appearance's Scale and Cursor):
// the whole screen's scale (display-scale.cjs: at once through Hyprland, kept for the next login; Atmos's own zoom is
// separate), one of the choices or your own. The Cursor went to Hotkeys → Mouse (17 Dec). Only what a change
// couldn't do is said, under it.
async function _renderScreen(host) {
  const here = () => host.isConnected;
  const display = window.atmosCore?.display;
  const scale = display ? await display.get().catch(() => ({ ok: false })) : { ok: false };
  if (!here()) return;
  // Not on Hyprland (or it didn't answer).
  if (!scale.ok) { host.replaceChildren(); return; }
  const rows = [];
  if (scale.ok) {
    const { current, monitor } = scale;
    // Each as what this screen really does (175% on 4K is 167%), once each.
    const real = value => Math.round(value * 100);
    const choices = scale.choices.filter((choice, index, all) => all.findIndex(other => other.steps === choice.steps) === index);
    rows.push(`<div class="sa-row sm-scale-row"><span class="sa-label">Scale</span><span class="sa-control">
      <span class="sa-segmented sm-display-scales" role="radiogroup" aria-label="Scale">${choices.map(choice => `<button type="button" role="radio"${choice.percent === current ? ' class="active"' : ''} aria-checked="${choice.percent === current}" data-percent="${choice.percent}">${real(choice.scale)}%</button>`).join('')}</span>
      <input type="number" class="sa-input sm-display-custom-value" min="${scale.custom?.min ?? 100}" max="${scale.custom?.max ?? 300}" step="1" inputmode="numeric"
        value="${real(monitor.scale)}" aria-label="Scale of your own, in percent"></span></div>`);
  }
  host.innerHTML = `<section class="sa-section" data-section="screen" data-keywords="display scale">
    <div class="sa-heading">Screen</div><div class="sa-card">${rows.join('')}</div>
    <div class="sm-display-note" role="status" hidden></div></section>`;
  const note = host.querySelector('.sm-display-note');
  const say = (message, error = true) => { note.textContent = message || ''; note.hidden = !message; note.classList.toggle('is-error', !!message && error); };
  if (scale.ok) {
    // One of the scales, or your own (any whole percent Hyprland takes at login: display-scale.cjs).
    const choose = async percent => {
      if (percent === scale.current || percent === Math.round(scale.monitor.scale * 100)) return;
      host.querySelectorAll('[data-percent], .sm-display-custom-value').forEach(control => { control.disabled = true; });
      const result = await display.set(percent);
      if (!here()) return;
      if (result.ok) { void _renderScreen(host); return; }
      host.querySelectorAll('[data-percent], .sm-display-custom-value').forEach(control => { control.disabled = false; });
      say(result.error);
    };
    host.querySelectorAll('[data-percent]').forEach(button => button.addEventListener('click', () => choose(Number(button.dataset.percent))));
    const own = host.querySelector('.sm-display-custom-value');
    const useOwn = () => {
      const percent = Math.round(Number(own.value));
      if (!Number.isFinite(percent) || percent < Number(own.min) || percent > Number(own.max)) { own.setCustomValidity(`${own.min}% to ${own.max}%`); own.reportValidity(); return; }
      own.setCustomValidity('');
      void choose(percent);
    };
    own.addEventListener('change', useOwn);
    own.addEventListener('keydown', event => { if (event.key === 'Enter') useOwn(); });
  }
}

/**
 * Settings → Desktop, in the session: the taskbar's switches (display-scale.cjs keeps them, as the scale) and the
 * clipboard history (only with the shell's windows, where its flyout is), into `host`. Appearance's picture of the
 * desktop follows them (<html>'s data-taskbar-*).
 */
async function _renderDesktopSession(host) {
  const here = () => host.isConnected;
  const display = window.atmosCore?.display;
  const state = display ? await display.get() : { ok: false };
  if (!here() || !state.ok) return;
  host.innerHTML = `
    <section class="sa-section">
      <div class="sa-heading">Taskbar</div>
      <div class="sa-card">
      <div class="sa-row sm-display-autohide"><span class="sa-label">Hide automatically</span>
        <span class="sa-control">${_toggleHtml(state.autohide === true, 'Hide the taskbar automatically')}</span></div>
      <div class="sa-row sm-display-shell-restart" hidden><span class="sa-label">Needs a restart</span>
        <span class="sa-control"><button type="button" class="sa-btn">Restart Atmos</button></span></div>
      </div>
    </section>
    <section class="sa-section">
      <div class="sa-heading">Windows</div>
      <div class="sa-card">
      <div class="sa-row sm-display-window-grid" title="A window you drag or resize lines up as you let go. Hold Alt to leave it where it is."><span class="sa-label">Snap to grid</span>
        <span class="sa-control"><span class="sa-segmented" role="radiogroup" aria-label="Snap to grid">${[[0, 'Off'], [16, '16'], [32, '32'], [64, '64'], [128, '128']].map(([points, label]) => {
          const on = points === (state.windowGrid || 0);
          return `<button type="button" role="radio" data-window-grid="${points}" aria-checked="${on}"${on ? ' class="active"' : ''}>${label}</button>`;
        }).join('')}</span></span></div>
      </div>
    </section>
    <section class="sa-section">
      <div class="sa-heading">Glass</div>
      <div class="sa-card">
      <div class="sa-row sm-display-edge-light" title="Windows&#39; edges catch light from the pointer, brightest where they face it. Drawn by Atmos&#39;s compositor."><span class="sa-label">Edge light</span>
        <span class="sa-control"><span class="sa-segmented" role="radiogroup" aria-label="Edge light">${[{ id: '', label: 'Off', about: 'No light on windows\' edges' }, ...(state.edgeLightStyles || [])].map(style => {
          const on = style.id === '' ? state.edgeLight !== true : state.edgeLight === true && style.id === state.edgeLightStyle;
          return `<button type="button" role="radio" data-edge-light="${escapeHtml(style.id)}" title="${escapeHtml(style.about || '')}" aria-checked="${on}"${on ? ' class="active"' : ''}>${escapeHtml(style.label)}</button>`;
        }).join('')}</span></span></div>
      </div>
    </section>
    <section class="sa-section sm-display-clipboard" hidden>
      <div class="sa-heading">Clipboard</div>
      <div class="sa-card">
      <div class="sa-row sm-clipboard-on"><span class="sa-label">History</span>
        <span class="sa-control">${_toggleHtml(false, 'Clipboard history')}</span></div>
      <div class="sa-row sm-clipboard-keep"><span class="sa-label">Keep</span>
        <span class="sa-control"><select class="sa-select" aria-label="How many to keep"></select></span></div>
      <div class="sa-row sm-clipboard-forget"><span class="sa-label">Forget each</span>
        <span class="sa-control"><select class="sa-select" aria-label="When to forget each"></select></span></div>
      <div class="sa-row sm-clipboard-clear"><span class="sa-label">Clear history</span>
        <span class="sa-control"><button type="button" class="sa-btn">Clear</button></span></div>
      </div>
    </section>`;
  const autohide = host.querySelector('.sm-display-autohide input');
  autohide?.addEventListener('change', async () => {
    autohide.disabled = true;
    const result = await display.setAutohide(autohide.checked);
    if (result.ok) applyTaskbarAutohide(result.autohide);
    else autohide.checked = !autohide.checked;
    autohide.disabled = false;
  });
  const gridButtons = [...host.querySelectorAll('[data-window-grid]')];
  for (const button of gridButtons) button.addEventListener('click', async () => {
    gridButtons.forEach(item => { item.disabled = true; });
    const result = await display.setWindowGrid?.(Number(button.dataset.windowGrid));
    gridButtons.forEach(item => {
      item.disabled = false;
      if (!result?.ok) return;
      item.classList.toggle('active', item === button);
      item.setAttribute('aria-checked', String(item === button));
    });
  });
  // Edge light (11 Nov: "i love the pointer light effect on the edges of the window, but not the actual glow inside of
  // it"): windows' edges lit by the pointer (the compositor's src/atmos/rim.cpp), told at once. One row since 17 Dec
  // ("consolidate the edge light and style sections", "OFf works better"): Off, or one of edge-light-presets.cjs's
  // styles (Ambient, White), the switch and the style's list gone.
  const lightButtons = [...host.querySelectorAll('[data-edge-light]')];
  const pressLight = () => {
    for (const button of lightButtons) {
      const on = button.dataset.edgeLight === '' ? state.edgeLight !== true : state.edgeLight === true && button.dataset.edgeLight === state.edgeLightStyle;
      button.classList.toggle('active', on);
      button.setAttribute('aria-checked', String(on));
    }
  };
  for (const button of lightButtons) button.addEventListener('click', async () => {
    const id = button.dataset.edgeLight;
    lightButtons.forEach(item => { item.disabled = true; });
    if (id && id !== state.edgeLightStyle) {
      const styled = await display.setEdgeLightStyle?.(id);
      if (styled?.ok) state.edgeLightStyle = id;
    }
    const wanted = id !== '';
    if (wanted !== (state.edgeLight === true)) {
      const result = await display.setEdgeLight?.(wanted);
      if (result?.ok) state.edgeLight = wanted;
    }
    lightButtons.forEach(item => { item.disabled = false; });
    pressLight();
  });
  // The taskbar a window of its own, always (29 Oct: its switch cut). Restarting turns it on where it was off, and tries
  // it again where it gave way this login (shell-guard.cjs).
  host.querySelector('.sm-display-shell-restart button')?.addEventListener('click', async () => {
    await display.setShellWindows?.(true);
    void window.atmosCore?.restartAtmos?.();
  });
  if (state.shellWindows === false) host.querySelector('.sm-display-shell-restart').hidden = false;
  // It gave way this login (it stopped working): said here, with the restart that tries it again.
  // An update waiting for a log-out comes first: a restart doesn't help with that.
  void Promise.all([window.atmosCore?.updatePending?.().catch(() => null), window.atmosCore?.shellFellBack?.()]).then(([pending, why]) => {
    const restart = host?.querySelector('.sm-display-shell-restart');
    if (pending && restart) {
      if (pending.package) {
        // A button of its own: the one drawn restarts Atmos, which wouldn't help.
        restart.querySelector('.sa-label').textContent = 'Install the new window manager to finish updating, then log out and back in.';
        const button = Object.assign(document.createElement('button'), { type: 'button', className: 'sa-btn', textContent: 'Update' });
        button.addEventListener('click', () => void window.atmosCore?.installPackage?.());
        restart.querySelector('.sa-control').replaceChildren(button);
      } else {
        restart.querySelector('.sa-label').textContent = `Log out to finish updating (${pending.why}).`;
        restart.querySelector('.sa-control').hidden = true;
      }
      restart.hidden = false;
      return;
    }
    if (!why || !restart || state.shellWindows === false) return;
    restart.querySelector('.sa-label').textContent = `The taskbar's window stopped working (${why}).`;
    restart.hidden = false;
  }, () => {});
  // Clipboard history (Super+V): only with the shell's windows, where its flyout is.
  const clipboard = window.atmosCore?.clipboardHistory;
  void clipboard?.state().then(state => {
    const section = host?.querySelector('.sm-display-clipboard');
    if (!section || !state?.available || !here()) return;
    const on = section.querySelector('.sm-clipboard-on input');
    const clear = section.querySelector('.sm-clipboard-clear button');
    on.checked = state.on === true;
    clear.disabled = !state.on || !state.count;
    section.hidden = false;
    // How many and how long: the main process's choices (clipboard-history.cjs).
    const keep = section.querySelector('.sm-clipboard-keep select');
    const forget = section.querySelector('.sm-clipboard-forget select');
    const forgetWords = { hour: 'After an hour', day: 'After a day', week: 'After a week', never: 'Never' };
    keep.innerHTML = (state.keepChoices || []).map(value => `<option value="${value}"${value === state.keep ? ' selected' : ''}>${value} items</option>`).join('');
    forget.innerHTML = (state.forgetChoices || []).map(value => `<option value="${escapeHtml(value)}"${value === state.forget ? ' selected' : ''}>${escapeHtml(forgetWords[value] || value)}</option>`).join('');
    section.querySelector('.sm-clipboard-keep').hidden = !keep.options.length;
    section.querySelector('.sm-clipboard-forget').hidden = !forget.options.length;
    keep.addEventListener('change', () => void clipboard.setLimits?.({ keep: Number(keep.value) }).catch(() => {}));
    forget.addEventListener('change', () => void clipboard.setLimits?.({ forget: forget.value }).catch(() => {}));
    on.addEventListener('change', async () => {
      on.disabled = true;
      const result = await clipboard.setOn(on.checked).catch(() => null);
      if (!result?.ok) on.checked = !on.checked;
      clear.disabled = !on.checked;
      on.disabled = false;
    });
    clear.addEventListener('click', async () => {
      clear.disabled = true;
      await clipboard.clear().catch(() => {});
    });
  }, () => {});
}

/** The workspace's panels (one window's layout and what's in each section) and Atmos Files: into `host` (its card). */
function _drawPanels(host) {
  host.replaceChildren();
  // With the shell's windows each panel is a window of its own: no workspace to lay out (12 Oct: its
  // layouts and sections, unused, gone from here); what's left is Atmos Files'.
  const panels = surfaceWindowsHere() ? [] : listPanelPlugins();
  if (panels.length) {
    const activeLayout = getPanelLayout();
    host.insertAdjacentHTML('beforeend', `<section class="sa-section"><div class="sa-heading">Workspace</div>
      <div class="sa-card sm-workspace-card">
        <div class="sa-row"><span class="sa-label">Layout</span>
          <span class="sa-control"><select class="sa-select sm-panel-layout" aria-label="Workspace layout">${PANEL_LAYOUTS.map(layout => `
            <option value="${escapeHtml(layout.id)}"${layout.id === activeLayout ? ' selected' : ''}>${escapeHtml(layout.label)}</option>`).join('')}</select></span></div>
      </div></section>`);
    const card = host.querySelector('.sm-workspace-card');
    card.querySelector('.sm-panel-layout').addEventListener('change', event => {
      setPanelLayout(event.target.value);
      _drawPanels(host);
    });
    for (const section of getPanelSections()) {
      const row = document.createElement('div');
      row.className = 'sa-row';
      row.innerHTML = `<span class="sa-label">${escapeHtml(section.label)}</span><span class="sa-control"></span>`;
      const select = document.createElement('select');
      select.className = 'sa-select sm-panel-select';
      select.setAttribute('aria-label', `What ${section.label} shows`);
      if (section.id !== 'main' || activeLayout === 'freeform') select.add(new Option('Empty', ''));
      for (const panel of panels) select.add(new Option(panel.label || panel.id, panel.id));
      select.value = section.pluginId || '';
      select.addEventListener('change', () => {
        try { assignPanelPlugin(section.id, select.value || null); }
        catch (error) { console.error('[settings-menu] panel assignment failed:', error); }
        _drawPanels(host);
      });
      row.querySelector('.sa-control').append(select);
      card.append(row);
    }
  }
  _renderFilesSwitch(host);
}

/**
 * Settings → Panels: Atmos Files' switch (Linux). Off, Files isn't offered:
 * no rev/files, its window closes and its channels answer nothing
 * (files-prefs.cjs).
 */
function _renderFilesSwitch(list) {
  if (!window.atmosCore?.files) return;
  void filesAvailable().then(on => {
    if (!list.isConnected || list.querySelector('[data-key="atmos-files"]')) return;
    list.insertAdjacentHTML('beforeend', `<section class="sa-section">
      <div class="sa-heading">Atmos Files</div>
      <div class="sa-card sm-files-card">
        <div class="sa-row${on ? '' : ' disabled'}" data-key="atmos-files">
          <span class="sa-label">Atmos Files</span>
          <span class="sa-control">${_toggleHtml(on, 'Show Atmos Files')}</span>
        </div>
        <div class="sa-row${on ? '' : ' disabled'}" data-key="atmos-files-handler">
          <span class="sa-label">Open folders from other apps<small class="sm-card-detail"></small></span>
          <span class="sa-control">${_toggleHtml(false, 'Open folders from other apps in Atmos Files')}</span>
        </div>
        <div class="sa-row disabled" data-key="atmos-files-chooser">
          <span class="sa-label">Pick and save files with Atmos Files<small class="sm-card-detail"></small></span>
          <span class="sa-control">${_toggleHtml(false, 'Pick and save files with Atmos Files')}</span>
        </div>
      </div></section>`);
    const card = list.querySelector('[data-key="atmos-files"]');
    const handlerCard = list.querySelector('[data-key="atmos-files-handler"]');
    const handlerBox = handlerCard.querySelector('input[type="checkbox"]');
    const handlerDetail = handlerCard.querySelector('.sm-card-detail');
    const handlerText = handlerDetail.textContent;
    // What xdg-mime says now; why it can't be on (atmos-control not installed, Files off).
    const showHandler = state => {
      const filesOn = card.querySelector('input[type="checkbox"]').checked;
      handlerBox.checked = !!state?.on;
      handlerBox.disabled = !filesOn || state?.available === false;
      handlerCard.classList.toggle('disabled', !filesOn || !state?.on);
      handlerDetail.textContent = state?.error ? `That didn\u2019t work: ${state.message || state.error}`
        : state?.available === false ? 'Needs atmos-control (linux/install.sh)' : handlerText;
    };
    const readHandler = () => window.atmosCore.files.handler?.().then(showHandler, () => showHandler(null));
    void readHandler();
    // The file chooser (files-chooser.cjs): your portals.conf naming Atmos's backend; why it can't be on.
    const chooserCard = list.querySelector('[data-key="atmos-files-chooser"]');
    const chooserBox = chooserCard.querySelector('input[type="checkbox"]');
    const chooserDetail = chooserCard.querySelector('.sm-card-detail');
    const chooserText = chooserDetail.textContent;
    const showChooser = state => {
      const filesOn = card.querySelector('input[type="checkbox"]').checked;
      chooserBox.checked = !!state?.on;
      chooserBox.disabled = !filesOn || !state || (!state.on && (!state.installed || state.foreign || !state.desktop));
      chooserCard.classList.toggle('disabled', !filesOn || !state?.on);
      chooserDetail.textContent = state?.error ? `That didn\u2019t work: ${state.message || state.error}`
        : !state ? chooserText
        : !state.installed ? 'Needs Atmos\u2019s portal backend (linux/install.sh)'
        : state.foreign ? 'Your own portals config is in use'
        : state.on && state.restarted === false ? 'Log out and back in for open apps to use it'
        : chooserText;
    };
    const readChooser = () => window.atmosCore.files.chooser?.().then(showChooser, () => showChooser(null));
    void readChooser();
    chooserBox.addEventListener('change', async event => {
      chooserBox.disabled = true;
      showChooser(await window.atmosCore.files.setChooser(event.target.checked).catch(() => null));
    });
    card.querySelector('input[type="checkbox"]').addEventListener('change', async event => {
      const now = await setFilesEnabled(event.target.checked).catch(() => !event.target.checked);
      event.target.checked = now;
      card.classList.toggle('disabled', !now);
      void readHandler();
      void readChooser();
    });
    handlerBox.addEventListener('change', async event => {
      handlerBox.disabled = true;
      showHandler(await window.atmosCore.files.setHandler(event.target.checked).catch(() => null));
    });
  });
}

/**
 * An extension's own icon (its panel's, else its first surface's), drawn as
 * a mask in the text colour like everywhere else in Atmos. Only for one that
 * is running: Atmos serves nothing of an extension that isn't (one waiting
 * for approval, say), so those keep the puzzle piece.
 */
function _extensionIconHtml(extension) {
  const frame = extension?.frame;
  if (!extension?.active || !frame?.origin || !Array.isArray(frame.contributions)) return _FALLBACK_ICON;
  const withIcon = frame.contributions.find(item => item.surface === 'panel' && item.icon)
    || frame.contributions.find(item => item.icon);
  if (!withIcon) return _FALLBACK_ICON;
  const src = `${frame.origin}${frame.base}${String(withIcon.icon).split('/').map(encodeURIComponent).join('/')}`;
  const safe = src.replace(/['"()\\\s]/g, character => `%${character.charCodeAt(0).toString(16).padStart(2, '0')}`);
  return `<span class="atmos-extension-icon" aria-hidden="true" style="--atmos-extension-icon:url('${safe}')"></span>`;
}

function _extensionLabel(extension) {
  const declared = extension.manifest?.displayName || extension.manifest?.name;
  if (typeof declared === 'string' && declared.trim()) return declared.trim();
  return extension.id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

// Trust states that keep an extension from loading (see extension-trust.cjs).
const _UNTRUSTED = new Set(['pending', 'changed', 'blocked', 'tampered', 'incompatible']);

/** Whether a restart would load or unload this extension. */
/** A slot on the taskbar and nothing else (a clock): its switch is its place there, at once. */
const _isSlotOnly = extension => extension.frame?.slot?.only === true;

function _needsRestart(extension) {
  if (_isSlotOnly(extension) && !extension.enabled) return false;
  // Its approval removed this session: it stopped then, so nothing waits
  // for a restart, unless it was approved again since.
  if (extension.stoppedNow) return !extension.approvalChanged;
  // You removed it this session and it stopped then: a restart deletes it, or (cancelled) starts it again.
  if (extension.removedNow) return true;
  if (extension.approvalChanged || extension.developerRestart || _standInPending(extension)) return true;
  const wouldLoad = extension.enabled && !_UNTRUSTED.has(extension.status) && !(extension.dependencyProblems || []).length;
  return wouldLoad !== extension.active;
}

/**
 * Whether the developer stand-in setting differs from what this start
 * tried (main.js _describeStandIn): one chosen or cleared since.
 */
function _standInPending(extension) {
  const running = extension.standIn?.folder || null;
  const tried = running || extension.standInRefused?.folder || null;
  return extension.standInSetting ? extension.standInSetting !== tried : !!running;
}

/** An icon whose tooltip says it; a button when `attrs` says what a click does. */
function _markHtml(icon, title, { attrs = '', state = '' } = {}) {
  const text = escapeHtml(title);
  const common = `class="sm-mark"${state ? ` data-state="${state}"` : ''} title="${text}" aria-label="${text}"`;
  return attrs ? `<button type="button" ${common} ${attrs}>${icon}</button>` : `<span role="img" ${common}>${icon}</span>`;
}

/**
 * A developer folder in place of this extension's own copy (21 October
 * 2026): an icon beside its name, the tooltip saying which folder and that
 * it's unsigned, one click stopping it. Dim while it waits for a restart,
 * red if it couldn't load.
 */
function _developerMarkHtml(extension) {
  if (extension.status === 'developer') return _markHtml(_CODE_ICON, `Developer folder: ${extension.path || ''}`);
  if (!extension.mayStandIn) return '';
  const stop = 'data-trust-action="stand-in-clear"';
  if (_standInPending(extension)) {
    return extension.standInSetting
      ? _markHtml(_CODE_ICON, `Developer folder, unsigned, after a restart: ${extension.standInSetting}. Click to cancel.`, { attrs: stop, state: 'waiting' })
      : _markHtml(_CODE_ICON, 'Developer folder off after a restart', { state: 'waiting' });
  }
  if (extension.standIn) return _markHtml(_CODE_ICON, `Developer folder, unsigned: ${extension.standIn.folder}. Click to stop using it.`, { attrs: stop });
  if (extension.standInRefused && extension.standInSetting === extension.standInRefused.folder) {
    return _markHtml(_CODE_ICON, `${extension.standInRefused.folder} couldn\u2019t load: ${extension.standInRefused.reason}. Click to stop using it.`, { attrs: stop, state: 'alert' });
  }
  return '';
}

/** Why its row has a restart icon: a developer folder changing, or its main-process code changed since this start. */
function _restartReason(extension) {
  if (!extension.mayStandIn) return '';
  if (_standInPending(extension)) return 'Restart Atmos to apply';
  return extension.standIn && extension.developerMainChanged ? 'Main-process code changed: restart Atmos to run it' : '';
}

function _hasPendingRestart() {
  return [..._extensions.Plugins, ..._extensions.Services].some(_needsRestart);
}

const _SANDBOX_WARNING = 'It runs in its own sandboxed frame: it cannot see the rest of Atmos, '
  + 'your other extensions or your files, can use only what they share with sandboxed extensions, '
  + 'and can only connect to the sites listed above. It can still show you anything '
  + 'inside its own app, so only approve extensions from people you trust.';
const _FULL_ACCESS_WARNING = 'This extension has full access to your computer. It isn\u2019t sandboxed: it can read and change your files, '
  + 'run programs, and reach everything Atmos and your other extensions keep, keys and sign-ins too. '
  + 'Approve it only if you trust whoever made it.';
// Full access only to show web pages (extension-access.mjs fullAccessForWebOnly): its code stays in a frame.
const _WEB_ONLY_WARNING = 'It has full access only to show web pages, from any site, in a browser session of its own. '
  + 'Its own code runs in a sandboxed frame with an origin of its own: it can\u2019t read your files, run programs, '
  + 'or reach what Atmos and your other extensions keep. It can save what pages download to your Downloads folder '
  + 'and open those (documents, media and archives, never programs), open links and windows without asking, '
  + 'and use more of what the extensions it names share. Approve it only if you trust whoever made it.';

/** The warning under an approval: what being outside the sandbox, or in it, means for this one. */
function _accessWarning(extension) {
  if (extension.access !== 'full') return _SANDBOX_WARNING;
  return extension.webOnly ? _WEB_ONLY_WARNING : _FULL_ACCESS_WARNING;
}

function _permissionList(lines, highlight = []) {
  const added = new Set(highlight);
  return `<ul class="sm-permission-list">${(lines || []).map(line => (
    `<li${added.has(line) ? ' class="sm-permission-new"' : ''}>${escapeHtml(line)}${added.has(line) ? ' <span>new</span>' : ''}</li>`
  )).join('')}</ul>`;
}

/** The summary with what an update added (named host by host) after it, where the summary doesn't already say it. */
function _withAdded(summary, added) {
  const lines = [...(summary || [])];
  for (const line of added || []) if (!lines.includes(line)) lines.push(line);
  return lines;
}

/**
 * Who made it, as it says itself (only Atmos's files and keys get to say
 * Atmos: main.js _creatorOf).
 */
function _creatorOf(extension) {
  return extension.creator || '';
}

/**
 * Its signed or unsigned badge. Signed: the files are exactly what its
 * author's key signed. It says who made it as far as that key goes, never
 * that Atmos vouches for it. A developer folder has its icon instead.
 */
function _signatureBadge(extension) {
  if (extension.access === 'system' || extension.source === 'developer') return '';
  const signature = extension.authorSignature;
  if (extension.source !== 'bundled' && !signature) return '';
  if (signature?.status === 'invalid') return ' <span class="sm-tier-badge" data-tier="broken" title="Its files aren’t what its author signed">Signature broken</span>';
  const signed = extension.source === 'bundled' ? extension.status === 'verified' : signature.status === 'signed';
  const title = signed
    ? `Signed by its author${signature?.keyId ? ` (key ${signature.keyId})` : ''}`
    : 'Not signed: its author can’t be checked';
  return ` <span class="sm-tier-badge" data-tier="${signed ? 'signed' : 'unsigned'}" title="${escapeHtml(title)}">${signed ? 'Signed' : 'Unsigned'}</span>`;
}

/** Where an installed extension came from and whether it is signed, as lines (HTML). */
function _originLines(extension) {
  if (extension.source !== 'installed') return [];
  const lines = [];
  const origin = extension.origin;
  lines.push(origin?.repo
    ? `From github.com/${escapeHtml(origin.repo)}`
    : typeof origin?.file === 'string' ? `Added from a file${origin.file ? ` (${escapeHtml(origin.file)})` : ''}: it doesn’t update itself`
      : extension.authorSignature?.known ? 'From Atmos\u2019s own source' : 'Added by hand (not from a source)');
  const signature = extension.authorSignature;
  if (signature?.status === 'signed') lines.push(`Signed by its author, key ${escapeHtml(signature.keyId)}`);
  else if (signature) lines.push(`Not signed${signature.reason ? ` (${escapeHtml(signature.reason.replace(/^It is /, 'it is '))})` : ''}: Atmos can’t tell who made it, or whether an update comes from the same person`);
  return lines;
}

/** The author's key changed with this version: said where it matters. */
function _keyChangedHtml(extension, tag = 'div') {
  if (!extension.origin?.keyChanged) return '';
  const what = extension.authorSignature?.status === 'signed'
    ? 'This version is signed with a different key than the one before it.'
    : 'This version isn’t signed, though the one before it was.';
  return `<${tag} class="sm-trust-note sm-trust-caution">${what} If you didn’t expect that, the repository may have changed hands.</${tag}>`;
}

/** What it can use of the other extensions it declares (their "exports"). */
function _sharingHtml(extension) {
  const lines = extension.sharing || [];
  if (!lines.length) return '';
  return `<div class="sm-sharing-heading">From other extensions</div>${_permissionList(lines)}`;
}

/** What it shares with other extensions (its own "exports"), and with whom. */
function _sharesHtml(extension) {
  const lines = extension.shares || [];
  if (!lines.length) return '';
  return `<div class="sm-sharing-heading">Shares with other extensions</div>${_permissionList(lines)}`;
}

/** Holds something sensitive and shares with every extension: say so where it's seen. */
function _sharingRiskHtml(extension, tag = 'div') {
  if (!extension.sharingRisk) return '';
  return `<${tag} class="sm-trust-note sm-trust-caution">${escapeHtml(extension.sharingRisk)}</${tag}>`;
}

/** Version, signer and dependencies, shown in the row's details. */
function _packageDetailsHtml(extension, { inDetail = false } = {}) {
  const names = list => list.map(item => escapeHtml(item.name)).join(', ');
  const required = (extension.dependencies || []).filter(dep => !dep.optional);
  const optional = (extension.dependencies || []).filter(dep => dep.optional);
  const lines = [];
  const publisher = _creatorOf(extension);
  if (extension.version && !inDetail) lines.push(`Version ${escapeHtml(extension.version)}${publisher ? ` · ${escapeHtml(publisher)}` : ''}`);
  if (inDetail) { /* its page's Details: Version and From */ } else if (extension.standIn) {
    lines.push(`Unsigned developer folder, standing in for its own copy${extension.standIn.baseVersion ? ` (version ${escapeHtml(extension.standIn.baseVersion)})` : ''}`);
  } else if (extension.source === 'bundled') {
    lines.push(extension.status === 'verified' ? 'Bundled with Atmos, checked' : 'Bundled with Atmos (running from source)');
  }
  if (!inDetail) lines.push(..._originLines(extension));
  if (required.length && !inDetail) lines.push(`Needs ${names(required)}`);
  if (optional.length) lines.push(`Works better with ${names(optional)}${(extension.optionalMissing || []).length ? ` (not loaded: ${extension.optionalMissing.map(escapeHtml).join(', ')})` : ''}`);
  if ((extension.usedBy || []).length) lines.push(`Used by ${names(extension.usedBy)}`);
  return lines.length ? `<ul class="sm-permission-list sm-package-details">${lines.map(line => `<li>${line}</li>`).join('')}</ul>` : '';
}

/** Approval, status and permissions shown under an extension's row. */
function _extensionTrustHtml(extension, { inDetail = false } = {}) {
  const summary = extension.permissionSummary || [];
  const status = extension.status;
  // Removed this session and stopped then, and the removal cancelled since (main.js _stopRemovedNow).
  if (extension.removedNow) {
    return `<div class="sm-trust-note">Kept. It starts again when Atmos restarts.
      <button type="button" class="sm-trust-secondary" data-trust-action="restart">Restart now</button></div>`;
  }
  // Its approval was removed this session: it stopped then (main.js _stopNow).
  if (extension.stoppedNow) {
    return extension.approvalChanged
      ? `<div class="sm-trust-note">Approval removed. It has stopped, and it stays off until you approve it again.
      <button type="button" class="sm-trust-secondary" data-trust-action="approve">Approve again</button></div>`
      : `<div class="sm-trust-note">Approved again. It starts when Atmos restarts.
      <button type="button" class="sm-trust-secondary" data-trust-action="restart">Restart now</button></div>`;
  }
  if (extension.approvalChanged) {
    return `<div class="sm-trust-note">${status === 'approved' ? 'Approval removed.' : 'Approved.'} Restart Atmos to apply.
      <button type="button" class="sm-trust-secondary" data-trust-action="restart">Restart now</button></div>`;
  }
  if (status === 'tampered') {
    const repair = extension.source === 'installed' ? 'Remove it and install it again.' : 'Reinstall Atmos to repair it.';
    return `<div class="sm-trust-note sm-trust-alert">Not loaded: ${escapeHtml(extension.statusReason)}. ${repair}</div>`;
  }
  if (extension.enabled && (extension.dependencyProblems || []).length && !_UNTRUSTED.has(status)) {
    return `<div class="sm-trust-note sm-trust-alert">Not loaded: ${extension.dependencyProblems.map(escapeHtml).join('. ')}.</div>`;
  }
  if (status === 'blocked' || status === 'incompatible') {
    return `<div class="sm-trust-note sm-trust-alert">Not loaded: ${escapeHtml(extension.statusReason)}.</div>`;
  }
  if ((status === 'pending' || status === 'changed') && extension.enabled) {
    const title = status === 'pending'
      ? 'This extension asks to:'
      // Installed from a repository and changed since: an update.
      : extension.origin?.repo
        ? `Updated to ${escapeHtml(extension.version || 'a new version')} since you approved it${(extension.newPermissions || []).length ? ', and it now asks for more' : ''}. Review it again. It asks to:`
        : `${escapeHtml(extension.statusReason)}. Review it again. It asks to:`;
    const origin = _originLines(extension);
    return `
      <div class="sm-trust-note sm-trust-review">
        ${origin.length ? `<ul class="sm-permission-list sm-package-details">${origin.map(line => `<li>${line}</li>`).join('')}</ul>` : ''}
        ${_keyChangedHtml(extension, 'p')}
        <div>${title}</div>
        ${_permissionList(status === 'changed' ? _withAdded(summary, extension.newPermissions) : summary, status === 'changed' ? extension.newPermissions : [])}
        ${_sharingHtml(extension)}
        ${_sharesHtml(extension)}
        ${_sharingRiskHtml(extension, 'p')}
        <p class="sm-trust-warning">${_accessWarning(extension)}</p>
        <div class="sm-trust-actions">
          <button type="button" class="sm-restart-button" data-trust-action="approve">Approve</button>
          <button type="button" class="sm-trust-secondary" data-trust-action="keep-disabled">Keep disabled</button>
        </div>
        <div class="sm-trust-error" hidden></div>
      </div>`;
  }
  // A developer folder that loaded is said by its icon (_developerMarkHtml); one that didn't needs reading.
  const developer = extension.developerIgnored
    ? `<div class="sm-trust-note sm-trust-alert">The developer folder ${escapeHtml(extension.developerIgnored)} has this extension's id, so it wasn't loaded: it would have used this copy's data. Remove this copy to develop it, or rename the folder.</div>`
    : '';
  const fellBack = extension.fellBackFrom
    ? `<div class="sm-trust-note sm-trust-alert">Version ${escapeHtml(extension.fellBackFrom.version || '')} couldn't load, so ${escapeHtml(extension.version || 'the bundled version')} is running instead. ${escapeHtml(extension.fellBackFrom.reason || extension.fellBackFrom.status)}.</div>`
    : '';
  // Approved just now and loaded without a restart (_loadApprovedNow in main.js).
  const loadedNow = _approvedThisSession.has(`${extension.kind}:${extension.id}`) && extension.active
    ? '<div class="sm-trust-note">Approved. It\u2019s running now.</div>'
    : '';
  return `${developer}${fellBack}${loadedNow}${_keyChangedHtml(extension)}${_sharingRiskHtml(extension)}
    <${inDetail ? 'div' : 'details'} class="sm-permissions${inDetail ? ' sx-own-more' : ''}">
      ${inDetail ? '' : '<summary hidden>Details</summary>'}
      ${_packageDetailsHtml(extension, { inDetail })}
      ${inDetail ? '' : _permissionList(summary)}
      ${_sharingHtml(extension)}
      ${_sharesHtml(extension)}
      ${status === 'approved'
        ? '<button type="button" class="sm-trust-secondary" data-trust-action="revoke">Remove approval</button>'
        : ''}
      ${extension.mayStandIn && !extension.standInSetting
        ? '<button type="button" class="sm-trust-secondary" data-trust-action="stand-in">Let a developer folder stand in\u2026</button>'
        : ''}
      <div class="sm-trust-error" hidden></div>
    </${inDetail ? 'div' : 'details'}>`;
}

/**
 * Its version, who made it, and whether it's off or waits for a restart.
 * Approval and problems are said under the card, a developer folder by its
 * icons.
 */
function _cardDetail(extension, { stateOnly = false } = {}) {
  let state = '';
  if (extension.access !== 'system') {
    const blocked = _UNTRUSTED.has(extension.status) || (extension.dependencyProblems || []).length || extension.approvalChanged;
    if (!extension.enabled) state = extension.active && !_isSlotOnly(extension) ? 'off after a restart' : 'off';
    else if (!blocked && _needsRestart(extension) && !_restartReason(extension)) state = 'on after a restart';
  }
  return (stateOnly ? [state] : [extension.version, _creatorOf(extension), state]).filter(Boolean).map(escapeHtml).join(' · ');
}

/**
 * An installed extension's card: its switch, Remove where it can be
 * removed (`remove`), and its approval, problems and Details below.
 * `below` goes under the card (Remove's confirmation, optional extras).
 */
function _installedCardHtml(extension, { remove = '', below = '', removing = null, inDetail = false } = {}) {
  if (removing) return _removingCardHtml(extension, removing, remove, { inDetail });
  const key = `${extension.kind}:${extension.id}`;
  const label = _extensionLabel(extension);
  const system = extension.access === 'system';
  // Its settings page (28 Oct): in its own window, or under the card where Atmos has no windows for it.
  const settings = _settingsSurfaceOf(extension) ? `<button type="button" class="sm-trust-secondary" data-extension-settings title="${escapeHtml(label)}'s settings">Settings</button>` : '';
  const restartReason = _restartReason(extension);
  const restart = restartReason ? _markHtml(_RELOAD_ICON, restartReason, { attrs: 'data-trust-action="restart"' }) : '';
  // On its own page (the store): the switch and buttons under a word on whether it's on; its name and badge are above.
  const head = inDetail
    ? `<div class="sm-card-text">
          <div class="sm-card-name">${system ? 'Built in, always on' : !extension.enabled ? 'Off' : _isSlotOnly(extension) && extension.active ? 'On the taskbar' : 'On'}${_developerMarkHtml(extension)}</div>
          ${_cardDetail(extension, { stateOnly: true }) ? `<div class="sm-card-detail">${_cardDetail(extension, { stateOnly: true })}</div>` : ''}
        </div>`
    : `<div class="sm-icon">${_extensionIconHtml(extension)}</div>
        <div class="sm-card-text">
          <div class="sm-card-name">${escapeHtml(label)}${_developerMarkHtml(extension)}${_signatureBadge(extension)}</div>
          <div class="sm-card-detail">${_cardDetail(extension)}</div>
        </div>`;
  const trust = _extensionTrustHtml(extension, { inDetail });
  // An app with a slot on the taskbar too: shown there once you say.
  const slot = extension.frame?.slot;
  const onTaskbar = slot && !slot.only && extension.enabled && extension.active
    ? `<div class="sm-card-main sm-card-slot"><div class="sm-card-text"><div class="sm-card-name">Show on the taskbar</div></div>${_toggleHtml(slot.shown === true, `Show ${label} on the taskbar`)}</div>` : '';
  return `
    <div class="sm-card sm-extension-card sm-manager-row${extension.enabled ? '' : ' disabled'}${inDetail ? ' sx-own' : ''}" data-key="${escapeHtml(key)}">
      <div class="sm-card-main">
        ${head}
        <div class="sm-manager-actions">${restart}${settings}${remove}${system ? '' : _toggleHtml(extension.enabled, `Enable ${label}`)}</div>
      </div>
      ${onTaskbar}
      <div class="sm-extension-trust">${trust}</div>
      ${settings ? '<div class="sm-extension-settings sa-card" data-extension-settings-body hidden></div>' : ''}
      ${below}
      ${_managerErrorHtml(key)}
    </div>`;
}

/**
 * The card of an extension removed at the next start (`change`, its pending
 * removal): dimmed, saying so and whether it still runs until then, with
 * Undo (`undo`). No switch, settings or approval: none of them matter now.
 */
function _removingCardHtml(extension, change, undo, { inDetail = false } = {}) {
  const key = `${extension.kind}:${extension.id}`;
  const label = _extensionLabel(extension);
  const data = change.deleteData ? 'Its settings and data go with it.' : 'Its settings and data are kept.';
  // main.js _stopRemovedNow stops a sandboxed one at once; main-process code runs until the restart.
  const now = extension.removedNow && !extension.active ? 'It has stopped.'
    : extension.active ? 'It keeps running until then.' : '';
  const bundled = extension.bundledFallback === true ? ' The version that comes with Atmos is used again.' : '';
  return `
    <div class="sm-card sm-extension-card sm-manager-row sm-removing${inDetail ? ' sx-own' : ''}" data-key="${escapeHtml(key)}">
      <div class="sm-card-main">
        ${inDetail ? '' : `<div class="sm-icon">${_extensionIconHtml(extension)}</div>`}
        <div class="sm-card-text">
          <div class="sm-card-name">${inDetail ? 'Removing' : escapeHtml(label)}</div>
          <div class="sm-card-detail">Removed when Atmos restarts</div>
        </div>
        <div class="sm-manager-actions">${undo}</div>
      </div>
      <div class="sm-extension-trust"><div class="sm-trust-note">${[now, data].filter(Boolean).join(' ')}${bundled}</div></div>
      ${_managerErrorHtml(key)}
    </div>`;
}

/** An extension's settings page (its frame's), while it runs: { id } or null. */
function _settingsSurfaceOf(extension) {
  if (!extension?.enabled || extension.active === false || !Array.isArray(extension.frame?.contributions)) return null;
  return extension.frame.contributions.find(item => item.surface === 'settings') || null;
}

/** Approve, Keep disabled, Remove approval, Restart and the switch on the cards just drawn (in the sheet, or `host`). */
function _wireInstalledCards(host = _listEl) {
  const all = [..._extensions.Plugins, ..._extensions.Services];
  host.querySelectorAll('.sm-extension-card[data-key]').forEach(card => {
    const extension = all.find(item => `${item.kind}:${item.id}` === card.dataset.key);
    if (!extension) return;
    const { kind, id } = extension;
    // Settings: a window for them alone; with none (Atmos as one window), they're shown here, under it.
    card.querySelector('[data-extension-settings]')?.addEventListener('click', async () => {
      const surface = _settingsSurfaceOf(extension);
      const body = card.querySelector('[data-extension-settings-body]');
      if (!surface || !body) return;
      if (!body.hidden) { unmountSettingsPanel(surface.id); body.hidden = true; return; }
      const where = await Promise.resolve(window.atmosCore?.openExtensionSettings?.(kind, id)).catch(() => 'here');
      if (where === 'window') return;
      body.hidden = false;
      mountSettingsPanel(surface.id, body);
    });
    card.querySelectorAll('[data-trust-action]').forEach(button => button.addEventListener('click', async () => {
      const action = button.dataset.trustAction;
      const errorEl = card.querySelector('.sm-trust-error');
      button.disabled = true;
      try {
        if (action === 'restart') {
          window.atmosCore?.restartAtmos?.();
          return;
        }
        if (action === 'approve') {
          const result = await window.atmosCore?.approveExtension?.(kind, id, extension.fingerprint);
          if (result?.loaded?.length) {
            // Loaded at once (the frame host registers its surfaces, from
            // the main process's extensions:loaded): say so on its card.
            for (const item of result.loaded) _approvedThisSession.add(`${item.kind}:${item.id}`);
            await _refreshExtensions();
            return;
          }
          // Stopped this session: it starts at the next start; the card says so.
          if (extension.stoppedNow) { await _refreshExtensions(); return; }
          extension.approvalChanged = true;
        } else if (action === 'revoke') {
          const result = await window.atmosCore?.revokeExtensionApproval?.(kind, id);
          extension.approvalChanged = true;
          // Stopped at once (main.js _stopNow), with anything that needed it.
          if (result?.stopped?.length) { await _refreshExtensions(); return; }
        } else if (action === 'stand-in') {
          // main.js asks for the folder and the confirmation (the system's dialogs).
          const result = await window.atmosCore?.chooseStandIn?.(id);
          if (!result) { button.disabled = false; return; }
          await _refreshExtensions();
          return;
        } else if (action === 'stand-in-clear') {
          await window.atmosCore?.clearStandIn?.(id);
          await _refreshExtensions();
          return;
        } else if (action === 'keep-disabled') {
          await window.atmosCore?.setExtensionEnabled?.(kind, id, false);
          extension.enabled = false;
        }
        _redrawKeepingState();
      } catch (error) {
        button.disabled = false;
        console.warn(`[settings] ${action} failed for ${kind} '${id}':`, error.message);
        if (errorEl) {
          errorEl.hidden = false;
          errorEl.textContent = String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
        }
      }
    }));

    // Clicking the card (not its switch or buttons) shows or hides its details.
    const details = card.querySelector('.sm-extension-trust > details.sm-permissions');
    const main = card.querySelector('.sm-card-main');
    if (details && main) {
      const sync = () => {
        main.setAttribute('aria-expanded', String(details.open));
        card.classList.toggle('open', details.open);
      };
      main.setAttribute('role', 'button');
      main.tabIndex = 0;
      sync();
      details.addEventListener('toggle', sync);
      main.addEventListener('click', event => {
        if (event.target.closest('button, input, label, a, select, textarea')) return;
        details.open = !details.open;
      });
      main.addEventListener('keydown', event => {
        if (event.target !== main || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        details.open = !details.open;
      });
    }

    const onTaskbar = card.querySelector('.sm-card-slot input');
    onTaskbar?.addEventListener('change', async () => {
      onTaskbar.disabled = true;
      if (await window.atmosCore?.taskbar?.turnSlot?.(`${kind}:${id}`, onTaskbar.checked).catch(() => false)) extension.frame.slot.shown = onTaskbar.checked;
      else onTaskbar.checked = !onTaskbar.checked;
      onTaskbar.disabled = false;
    });

    const toggle = card.querySelector('.sm-card-main:not(.sm-card-slot) input[type="checkbox"]');
    toggle?.addEventListener('change', async () => {
      const nextEnabled = toggle.checked;
      toggle.disabled = true;
      try {
        await window.atmosCore?.setExtensionEnabled?.(kind, id, nextEnabled);
        extension.enabled = nextEnabled;
        if (_isSlotOnly(extension)) await _refreshExtensions(); // started or gone already
        else _redrawKeepingState();
      } catch (error) {
        toggle.checked = !nextEnabled;
        toggle.disabled = false;
        console.warn(`[settings] failed to update ${kind} '${id}':`, error.message);
      }
    });
  });
}

/** Whether the search box's text is in its name or id. */
function _matchesSearch(name, id) {
  return !_searchTerm || `${name} ${id}`.toLowerCase().includes(_searchTerm);
}


/**
 * The page drawn again as it changes (#settings-menu-list): the extension manager or the first run's picker, and
 * while there's a search, the extensions whose names have it.
 */
function _renderList() {
  const page = _searchTerm ? _EXTENSIONS_PAGE_ID : _activeCategory;
  if (!_LIST_PAGES.has(page) || !_listEl) return;
  _clearPageCleanups();
  _renderPageHeader();
  // Which page: how it's laid out (index.html).
  _listEl.dataset.page = page;
  _headerEl.classList.remove('sm-no-search');
  _headerActionsEl.innerHTML = '';
  if (page === _ONBOARDING_PAGE_ID) _renderOnboarding();
  else _renderExtensionManagerPage();
  if (_searchTerm) _listEl.closest('.sm-page').hidden = !_listEl.querySelector('.sm-extension-card, .sm-manager-row, .sx-card');
}

/**
 * The pages that are plain rows, each a .sm-page in #sm-pages, drawn once (again only if the session comes or goes):
 * Appearance (the Theme and the wallpaper; Bars, Windows), Desktop (the taskbar,
 * the clipboard, the screen), Keyboard and Files.
 */
function _renderPages() {
  const shape = `${_inSession}`;
  if (_pagesDrawn === shape) return;
  if (_pagesDrawn !== null) _unmountPages();
  _pagesDrawn = shape;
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

  // Appearance (29 Oct: "maybe we should just control three things"): the Theme and the wallpaper on the left, the
  // things Atmos draws on the right -- Bars, Windows -- each the same few rows. One column where the
  // window is narrow (index.html .sm-look).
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
  if (_inSession) {
    void _renderDesktopSession(session).then(() => {
      // The clipboard and the screen after it: the taskbar's section stays first.
      const clipboard = session.querySelector('.sm-display-clipboard');
      if (clipboard) desktop.append(clipboard);
      const screen = doc.createElement('div');
      desktop.append(screen);
      void _renderScreen(screen);
      const recording = doc.createElement('div');
      desktop.append(recording);
      void _renderRecording(recording);
    });
  }
  // Drawn once it's shown or searched (_drawSystem): it asks some 40 programs what's connected, and for updates.
  if (_inSession) _systemBody = page(_SYSTEM_PAGE_ID);
  _drawHotkeys(page(_HOTKEYS_PAGE_ID));
  _drawPanels(page(_PANELS_PAGE_ID));
}

function _unmountPages() {
  for (const cleanup of _pagesCleanups) { try { cleanup(); } catch (_error) { /* best effort */ } }
  _pagesCleanups = [];
  _pagesDrawn = _systemBody = null;
  _pagesEl?.replaceChildren();
}

/** The page showing: one of the pages drawn once, or the list page (drawn now). */
function _drawSystem() {
  if (!_systemBody || !(_searchTerm || _activeCategory === _SYSTEM_PAGE_ID)) return;
  const body = _systemBody;
  _systemBody = null;
  void renderSystemPage(body, _pagesContext, () => { if (_searchTerm && body.isConnected) _applySearch(); });
}

function _showPage() {
  if (!_overlay) return;
  _drawSystem();
  // While there's a search, which pages show is the search's (_applySearch).
  if (!_searchTerm) for (const section of _pagesEl.querySelectorAll(':scope > .sm-page')) section.hidden = section.dataset.page !== _activeCategory;
  const list = _LIST_PAGES.has(_activeCategory) || !!_searchTerm;
  _listEl.closest('.sm-page').hidden = !list;
  if (list) _renderList();
  else { _clearPageCleanups(); _listEl.replaceChildren(); _headerActionsEl.innerHTML = ''; }
  if (!_searchTerm) _scrollEl.scrollTop = 0;
}

/**
 * The search: every page's settings whose names (or their section's) have its text, page by page, the rest of each
 * page hidden; the extensions whose names have it too. None: the page you were on.
 */
function _applySearch() {
  if (!_overlay) return;
  const term = _searchTerm;
  _overlay.querySelector('#sm-main').toggleAttribute('data-searching', !!term);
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
    section.hidden = term ? !any : section.dataset.page !== _activeCategory;
  }
  _renderNav();
  _showPage();
  const extensionsFound = !!term && !_listEl.closest('.sm-page').hidden;
  _overlay.querySelector('.sm-search-none').hidden = !term || found || extensionsFound;
}

function _render() {
  _renderNav();
  _renderPages();
  _showPage();
  if (_searchTerm) _applySearch();
}

/**
 * Redraw the current page for a change that came from elsewhere (a
 * background update check, an extension list refresh) without losing what
 * the user was doing: typed text, focus, open Details and scroll position.
 */
function _redrawKeepingState() {
  const typed = [..._listEl.querySelectorAll('input[type="text"], input:not([type])')].map(input => input.value);
  const active = _listEl.ownerDocument.activeElement;
  const focused = active && _listEl.contains(active)
    ? [..._listEl.querySelectorAll('input, button, select')].indexOf(active) : -1;
  const openDetails = new Set([..._listEl.querySelectorAll('[data-key] details[open]')]
    .map(details => `${details.closest('[data-key]').dataset.key}|${[...details.closest('[data-key]').querySelectorAll('details')].indexOf(details)}`));
  const scroll = _scrollEl.scrollTop;
  _renderNav();
  _renderList();
  _listEl.querySelectorAll('input[type="text"], input:not([type])').forEach((input, index) => {
    if (typed[index] && !input.value) input.value = typed[index];
  });
  _listEl.querySelectorAll('[data-key]').forEach(card => card.querySelectorAll('details').forEach((details, index) => {
    if (openDetails.has(`${card.dataset.key}|${index}`)) details.open = true;
  }));
  _scrollEl.scrollTop = scroll;
  if (focused >= 0) _listEl.querySelectorAll('input, button, select')[focused]?.focus({ preventScroll: true });
}

async function _refreshExtensions() {
  try {
    const [plugins, services] = await Promise.all([
      window.atmosCore?.listPlugins?.() ?? [],
      window.atmosCore?.listServices?.() ?? [],
    ]);
    _extensions = { Plugins: plugins, Services: services };
    if (!_overlay?.classList.contains('open')) return;
    _redrawKeepingState();
  } catch (error) {
    console.warn('[settings] failed to discover extensions:', error.message);
  }
}

// ── Extension manager page ───────────────────────────────────────────────

// Latest { status, summary } from the main process (extensions:manager-*).
let _manager = null;
let _managerBusy = new Set();     // "kind:id" or 'check'/'source' while a request runs
let _managerError = null;          // { key, message } shown beside what failed
let _fileResults = null;           // the last Add from a file: [{ file, changes } or { file, error }]
let _confirmRemove = null;         // "kind:id" whose remove confirmation is open
let _managerSubscribed = false;

function _managerAttentionCount() {
  const summary = _manager?.summary;
  return summary ? (summary.updates || 0) + (summary.pending || 0) + (summary.problems?.length || 0) + (summary.approvals?.length || 0) : 0;
}

/** Settings on an extension's own card (from "Review" on the Extensions page, or elsewhere). */
export function openExtensionCard(kind, id) {
  _extensionsMode = 'installed';
  // Its own page in the store (6 Dec): its switch, approval and details are there.
  _storeTab = 'installed';
  _storeDetail = `${kind}:${id}`;
  _confirmRemove = null;
  // Every one is on Extensions (the extension manager), what's built in at its foot (28 Oct).
  const page = _EXTENSIONS_PAGE_ID;
  if (!_overlay?.classList.contains('open') && !_window) { _activeCategory = page; _searchTerm = ''; openSettingsMenu(); }
  else _goTo(page);
  const show = () => {
    const card = _listEl?.querySelector(`.sm-extension-card[data-key="${CSS.escape(`${kind}:${id}`)}"]`);
    if (!card) return false;
    card.scrollIntoView({ block: 'center' });
    card.classList.add('sm-card-highlight');
    setTimeout(() => card.classList.remove('sm-card-highlight'), 1600);
    return true;
  };
  // The list may still be arriving (openSettingsMenu refreshes it).
  if (!show()) setTimeout(show, 250);
}

/**
 * An extension's settings (28 Oct): Settings on its card, and its Settings pressed: its window shows them (its panel's,
 * or one for them alone), or with Atmos as one window, its card. Resolves once asked (false: it has none here).
 */
export async function openExtensionSettings(kind, id) {
  openExtensionCard(kind, id);
  for (let tries = 0; tries < 40; tries += 1) {
    const card = _listEl?.querySelector(`.sm-extension-card[data-key="${CSS.escape(`${kind}:${id}`)}"]`);
    const button = card?.querySelector('[data-extension-settings]');
    if (button) {
      if (card.querySelector('[data-extension-settings-body]')?.hidden !== false) button.click();
      return true;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return false;
}

function _setManager(payload) {
  if (!payload?.status) return;
  _manager = { status: payload.status, summary: payload.summary };
  if (!_overlay?.classList.contains('open')) return;
  _renderAtmos();
  if (_activeCategory === _EXTENSIONS_PAGE_ID) _redrawKeepingState();
  else _renderNav();
}

async function _loadManager() {
  const api = window.atmosCore?.extensionManager;
  if (!api) return;
  if (!_managerSubscribed) {
    _managerSubscribed = true;
    api.onChange(payload => {
      _setManager(payload);
      // Installed lists (versions, "Used by") may have changed too.
      void _refreshExtensions();
    });
  }
  try { _setManager(await api.status()); } catch (error) { console.warn('[settings] extension manager unavailable:', error.message); }
}

/** Run a manager request, showing it as busy and its error beside `key`. */
async function _managerRequest(key, run) {
  _managerBusy.add(key);
  _managerError = null;
  _renderAtmos();
  _renderList();
  try {
    const payload = await run(window.atmosCore.extensionManager);
    if (payload?.status) _setManager(payload);
    return payload;
  } catch (error) {
    _managerError = { key, message: String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') };
    return null;
  } finally {
    _managerBusy.delete(key);
    _renderAtmos();
    if (_activeCategory === _EXTENSIONS_PAGE_ID) _renderList();
  }
}

function _formatSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function _formatWhen(iso) {
  if (!iso) return 'not yet';
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(iso).toLocaleDateString();
}

function _managerErrorHtml(key) {
  return _managerError?.key === key ? `<div class="sm-trust-error">${escapeHtml(_managerError.message)}</div>` : '';
}


/**
 * What an extension needs, as chips: its required dependencies ("Needs"),
 * its optional ones ("Optional"), and for a service what uses it ("Used by").
 * `dependencies` is [{ name, optional }]; `usedBy` is [{ name }].
 */
function _needsHtml({ dependencies = [], usedBy = [] } = {}) {
  const chips = (items, extra = '') => items.map(item => `<span class="sm-manager-chip${extra}">${escapeHtml(item.name)}</span>`).join('');
  // System services (Audio, Wallpaper) are always there: not worth a chip.
  const required = dependencies.filter(dep => !dep.optional && !dep.system);
  const optional = dependencies.filter(dep => dep.optional && !dep.system);
  const parts = [];
  if (required.length) parts.push(`<span class="sm-manager-needs-label">Needs</span>${chips(required)}`);
  if (optional.length) parts.push(`<span class="sm-manager-needs-label">Optional</span>${chips(optional, ' optional')}`);
  if (usedBy.length) parts.push(`<span class="sm-manager-needs-label">Used by</span>${chips(usedBy, ' used-by')}`);
  return parts.length ? `<div class="sm-manager-needs">${parts.join('')}</div>` : '';
}

/** Rows split into Plugins and Services, each a list or grid of cards. */
function _groupByKind(items, render) {
  const out = [];
  for (const [kind, label] of [['plugin', 'Plugins'], ['service', 'Services']]) {
    const mine = items.filter(item => item.kind === kind);
    if (!mine.length) continue;
    out.push(`<div class="sm-manager-subheading">${label}<span>${mine.length}</span></div>`);
    out.push(`<div class="sm-card-group">${mine.map(render).join('')}</div>`);
  }
  return out.join('');
}

function _managerRow({ key, name, detail, actions = '', extra = '', needs = '' }) {
  const running = [..._extensions.Plugins, ..._extensions.Services].find(item => `${item.kind}:${item.id}` === key);
  return `
    <div class="sm-card sm-manager-row" data-key="${escapeHtml(key)}">
      <div class="sm-card-main sm-manager-main">
        <div class="sm-icon">${_extensionIconHtml(running)}</div>
        <div class="sm-card-text">
          <div class="sm-card-name">${name}</div>
          <div class="sm-card-detail">${detail}</div>
          ${needs}
        </div>
        <div class="sm-manager-actions">${actions}</div>
      </div>
      ${extra}
      ${_managerErrorHtml(key)}
    </div>`;
}

function _button(action, label, { key, primary = false, busyLabel = null } = {}) {
  const busy = key && _managerBusy.has(key);
  return `<button type="button" class="${primary ? 'sm-restart-button' : 'sm-trust-secondary'}" data-manager-action="${action}"${busy ? ' disabled' : ''}>${escapeHtml(busy && busyLabel ? busyLabel : label)}</button>`;
}

/**
 * Optional extensions a row's extension can use (its optional dependencies
 * that a source has and that aren't installed), each with its own Install.
 */
/** What an extension waiting for a restart needs and nothing brings (status.missing): said at once. */
function _missingHtml(key) {
  const item = (_manager?.status?.missing || []).find(entry => `${entry.kind}:${entry.id}` === key);
  if (!item) return '';
  return item.needs.map(dep => `<div class="sm-trust-note sm-trust-alert">${escapeHtml(item.name)} needs ${escapeHtml(dep.name)}${dep.range && dep.range !== '*' ? ` ${escapeHtml(dep.range)}` : ''} — add it from a file</div>`).join('');
}

/** Each file of the last Add from a file: what it added, or why it couldn't. */
function _fileResultsHtml() {
  if (!_fileResults?.length) return '';
  return `<div class="sm-manager-file-results">${_fileResults.map(result => (result.error
    ? `<div class="sm-trust-note sm-trust-alert">${escapeHtml(result.file)}: ${escapeHtml(result.error)}</div>`
    : `<div class="sm-trust-note">${escapeHtml(result.file)}: ${escapeHtml((result.changes || []).map(change => `${change.displayName || change.id} ${change.version}`).join(', '))}, ${(result.changes || []).every(change => change.now) ? 'installed' : 'installed at the next restart'}</div>`)).join('')}</div>`;
}

function _optionalOffersHtml(key) {
  const offers = _manager?.status?.optional?.[key] || [];
  return offers.map(offer => {
    const target = `${offer.kind}:${offer.id}`;
    const busy = _managerBusy.has(target);
    return `
      <div class="sm-trust-note sm-manager-optional" data-target="${escapeHtml(target)}">
        <span>Optional: ${escapeHtml(offer.displayName || offer.id)} ${escapeHtml(offer.version)}${offer.description ? ` · ${escapeHtml(offer.description)}` : ''}</span>
        <button type="button" class="sm-trust-secondary" data-manager-action="install-optional"${busy ? ' disabled' : ''}>${busy ? 'Downloading…' : 'Install'}</button>
        ${_managerErrorHtml(target)}
      </div>`;
  }).join('');
}

/**
 * What removing `extension` would leave unused: installed, removable
 * extensions it depends on (and so on down) that nothing else installed
 * uses, and that aren't already being removed.
 */
function _leftUnused(extension, installed, pendingByKey) {
  const byRef = new Map(installed.map(item => [`${item.kind}:${item.id}`, item]));
  const going = new Set([`${extension.kind}:${extension.id}`,
    ...[...pendingByKey.values()].filter(change => change.action === 'remove').map(change => `${change.kind}:${change.id}`)]);
  const out = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const ref of going) {
      for (const dep of byRef.get(ref)?.dependencies || []) {
        const target = byRef.get(dep.ref);
        if (!target || going.has(dep.ref) || !target.removable || target.access === 'system') continue;
        if ((target.usedBy || []).some(user => !going.has(user.ref) && byRef.has(user.ref))) continue;
        going.add(dep.ref);
        out.push(target);
        changed = true;
      }
    }
  }
  return out;
}

/**
 * Chromium's sandbox off (main.js, chromium-sandbox.cjs): Atmos Browser
 * opens no web pages, so say so, and why, first under the version.
 */
function _sandboxHtml() {
  const off = _manager?.summary?.sandboxOff;
  if (!off) return '';
  return `
    <div class="sm-atmos-update sm-manager-row" data-key="sandbox">
      <div class="sm-atmos-update-name">No sandbox: web pages are off</div>
      <div class="sm-atmos-update-detail">${escapeHtml(off.title)}. ${escapeHtml(off.detail)}</div>
    </div>`;
}

/**
 * Linux without a keyring Chromium can use (main.js _keyringMissing):
 * cookies and what extensions seal are kept under a fixed key, so say so,
 * once, under the version.
 */
function _keyringHtml() {
  const missing = _manager?.summary?.keyringMissing;
  if (!missing) return '';
  return `
    <div class="sm-atmos-update sm-manager-row" data-key="keyring">
      <div class="sm-atmos-update-name">No keyring</div>
      <div class="sm-atmos-update-detail">Cookies and saved sign-ins aren’t properly encrypted. The Atmos session unlocks a keyring at login.</div>
    </div>`;
}

/**
 * Atmos, under the version (foot of the page list): whether it's up to date, or the
 * newer version and what to do about it, and "Update automatically". A
 * newer version comes from a source's signed index; the AppImage downloads
 * it, checks it and puts it in its own place (atmos-update.cjs; its offer
 * outlasts a check that couldn't reach the source), any other copy offers
 * the download page (the main process opens it).
 */
function _atmosUpdateHtml() {
  if (!window.atmosCore?.extensionManager || !_manager) return '';
  const { status, summary } = _manager;
  const atmos = summary.atmos || {};
  const offer = summary.atmosUpdate;
  const current = escapeHtml(atmos.current || offer?.current || '');
  const mine = !!atmos.version && atmos.version === offer?.version;
  const page = offer?.download ? _button('atmos-page', 'Download page', { key: 'atmos-page', busyLabel: 'Opening…' }) : '';
  let name;
  let detail;
  let actions = '';
  const auto = atmos.canInstall ? `
    <div class="sm-atmos-auto sm-manager-row" data-key="atmos-auto" title="Update automatically">
      ${_toggleHtml(atmos.auto !== false, 'Update Atmos automatically')}
    </div>` : '';
  if (!offer) {
    const updated = atmos.justInstalled ? `Updated from ${atmos.justInstalled.from || 'an older version'} · ` : '';
    const firstError = (status.sources || []).find(source => source.error)?.error;
    const checking = _managerBusy.has('check');
    let state;
    if (checking) state = 'Checking…';
    else if (!status.checkedAt) state = 'Not checked yet';
    else if (summary.reached === false) state = `Couldn't check${firstError ? `: ${firstError}` : ''}`;
    else state = `Up to date · ${_formatWhen(status.checkedAt)}`;
    const title = `${updated}${state}${checking ? '' : '. Click to check.'}`;
    return `
      <div class="sm-atmos-status sm-manager-row" data-key="atmos">${_markHtml(_RELOAD_ICON, title, { attrs: `data-manager-action="check"${checking ? ' disabled' : ''}` })}</div>
      ${_managerErrorHtml('check')}
      ${auto}`;
  } else {
    const version = escapeHtml(offer.version);
    if (mine && atmos.phase === 'ready') {
      name = `Atmos ${version} is ready to install`;
      if (atmos.startFailed) detail = `It couldn't be put in place last time: ${escapeHtml(atmos.startFailed)}`;
      else if (atmos.failedBefore) detail = `The last try to install it didn't finish; you have ${current}.`;
      else if (atmos.installsOnQuit) detail = 'It installs when you quit Atmos, or restart now.';
      else detail = `Restart to install it. You have ${current}.`;
      const again = atmos.failedBefore || !!atmos.startFailed;
      actions = _button('install-atmos', again ? 'Try again' : 'Restart to update', { key: 'atmos', primary: true, busyLabel: 'Restarting…' })
        + (again ? page : '');
    } else if (mine && atmos.phase === 'downloading') {
      const progress = atmos.progress;
      if (progress?.total) {
        const percent = Math.floor((progress.bytes / progress.total) * 100);
        name = `Downloading Atmos ${version}…`;
        detail = `${percent}% of ${escapeHtml(_formatSize(progress.total))}. You have ${current}.`;
      } else {
        name = `Checking Atmos ${version}…`;
        detail = `The download, against the signed index. You have ${current}.`;
      }
    } else if (mine && atmos.phase === 'error') {
      name = `Atmos ${version} couldn't be downloaded`;
      detail = escapeHtml(atmos.error || 'Something went wrong');
      actions = _button('get-atmos', 'Try again', { key: 'atmos', primary: true, busyLabel: 'Downloading…' }) + page;
    } else if (mine && atmos.installable) {
      name = `Atmos ${version} is available`;
      detail = `You have ${current}. Atmos downloads it, checks it against the signed index, then installs it when you restart.`;
      actions = _button('get-atmos', 'Download', { key: 'atmos', primary: true, busyLabel: 'Downloading…' });
    } else {
      name = `Atmos ${version} is available`;
      detail = `You have ${current || 'an older version'}. Download the new installer and run it; your settings and extensions stay.`;
      actions = offer.download ? _button('download-atmos', 'Download', { key: 'atmos', primary: true, busyLabel: 'Opening…' }) : '';
    }
  }
  return `
    <div class="sm-atmos-update sm-manager-row" data-key="atmos">
      <div class="sm-atmos-update-name">${name}</div>
      <div class="sm-atmos-update-detail">${detail}</div>
      ${actions ? `<div class="sm-manager-actions">${actions}</div>` : ''}
      ${_managerErrorHtml('atmos')}${_managerErrorHtml('atmos-page')}
    </div>
    ${auto}`;
}

// ── Sources ──
let _addingSource = false; // the Add a source row is open

const _SOURCE_WEB_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/></svg>`;
const _SOURCE_FOLDER_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
const _SOURCE_ADD_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;

/** A source's error in a few words; the full message is its tooltip. */
function _sourceProblem(error) {
  const text = String(error || '');
  if (/CERT|certificate/i.test(text)) return 'Certificate not trusted';
  if (/NAME_NOT_RESOLVED|ENOTFOUND|NAME_RESOLUTION/i.test(text)) return 'Address not found';
  if (/INTERNET_DISCONNECTED|NETWORK_CHANGED|ENETUNREACH/i.test(text)) return 'Offline';
  if (/TIMED_OUT|timed out|stalled/i.test(text)) return 'Timed out';
  if (/ENOENT|no such file|not found/i.test(text)) return 'Not found';
  if (/signature|signed/i.test(text)) return 'Signature not valid';
  return "Couldn't be read";
}

const _SOURCE_REPO_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 8.2v7.6"/><path d="M18 10.2c0 4-6 3-11 6"/></svg>`;

function _sourceCardHtml(source) {
  const web = /^https?:/i.test(source.location);
  let title = source.name;
  let where = source.location;
  if (source.community) {
    title = source.repo;
    where = `github.com/${source.repo} · latest release`;
  } else if (web) {
    try {
      const url = new URL(source.location);
      title ||= url.hostname;
      where = `${url.hostname}${url.pathname.replace(/\/$/, '')}`;
    } catch { /* shown as written */ }
  } else {
    title ||= source.location.split(/[\\/]/).filter(Boolean).pop() || source.location;
  }
  const state = source.ok === true ? 'ok' : source.ok === false ? 'error' : 'idle';
  const label = state === 'ok' ? `${source.packages} package${source.packages === 1 ? '' : 's'}`
    : state === 'error' ? _sourceProblem(source.error) : 'Not checked yet';
  const origin = source.community ? 'GitHub' : source.origin === 'built-in' ? 'Built in' : source.origin === 'session' ? 'This session' : '';
  const refused = (source.refused || []).map(item => `${escapeHtml(item.id)} (${escapeHtml(item.reason)})`);
  return `
    <div class="sm-card sm-manager-source${state === 'error' ? ' sm-trust-alert' : ''}" data-location="${escapeHtml(source.location)}">
      <div class="sm-card-main">
        <div class="sm-icon">${source.community ? _SOURCE_REPO_ICON : web ? _SOURCE_WEB_ICON : _SOURCE_FOLDER_ICON}</div>
        <div class="sm-card-text">
          <div class="sm-card-name">${escapeHtml(title)}${origin ? ` <span class="sm-source-tag">${origin}</span>` : ''}</div>
          <div class="sm-card-detail" title="${escapeHtml(source.location)}">${escapeHtml(where)}</div>
        </div>
        <span class="sm-source-state ${state}"${state === 'error' ? ` title="${escapeHtml(source.error || '')}"` : ''}><i class="sm-source-dot ${state}"></i>${escapeHtml(label)}</span>
        ${source.origin === 'user' ? '<button type="button" class="sm-trust-secondary" data-manager-action="remove-source">Remove</button>' : ''}
      </div>
      ${refused.length ? `<div class="sm-trust-note sm-trust-caution">Not offered: ${refused.join(', ')}.</div>` : ''}
    </div>`;
}

// What Settings → Extensions lists: what's installed, or the sources.
let _extensionsMode = 'installed';
const _MODE_SOURCES_ICON = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>`;

const _FILE_ADD_ICON = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 12v6M9 15h6"/></svg>`;
const _FOLDER_DEVELOP_ICON = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="m10 11-2 2 2 2M14 11l2 2-2 2"/></svg>`;

/** Settings → Extensions switched to its sources: where packages come from, and adding one. */
function _renderSourcesList(status, sections) {
  const shown = status.sources.filter(source => _matchesSearch(source.name || '', source.location));
  sections.push(`
    <div class="sm-source-list">
      ${shown.map(_sourceCardHtml).join('')}
      ${_searchTerm && !shown.length ? `<div id="settings-menu-empty">No matches for "${escapeHtml(_searchEl.value.trim())}".</div>` : ''}
      ${_addingSource ? `
        <form class="sm-manager-add-source">
          <span class="sm-icon">${_SOURCE_ADD_ICON}</span>
          <input type="text" placeholder="github.com/owner/repo, a folder or an https:// address" aria-label="New source">
          ${_button('add-source', 'Add', { key: 'source', primary: true, busyLabel: 'Checking…' })}
          <button type="button" class="sm-trust-secondary" data-manager-action="cancel-add-source">Cancel</button>
        </form>
        ${_managerErrorHtml('source')}`
        : `<button type="button" class="sm-source-add" data-manager-action="show-add-source"><span class="sm-icon">${_SOURCE_ADD_ICON}</span>Add a source</button>`}
      <div class="sm-source-more">
        <button type="button" class="sm-source-add" data-manager-action="add-file"${_managerBusy.has('file') ? ' disabled' : ''}><span class="sm-icon">${_FILE_ADD_ICON}</span>${_managerBusy.has('file') ? 'Checking…' : 'Add from a file…'}</button>
        <button type="button" class="sm-source-add" data-manager-action="develop-folder"${_managerBusy.has('folder') ? ' disabled' : ''}><span class="sm-icon">${_FOLDER_DEVELOP_ICON}</span>Develop from a folder…</button>
      </div>
      ${_managerErrorHtml('file')}${_managerErrorHtml('folder')}${_fileResultsHtml()}
      <p class="sm-source-hint">A file installs now (an update, on restart) and doesn't update itself. Opening a .atmos file anywhere does the same. A folder loads now, without approval, until Atmos restarts.</p>
    </div>`);
  _listEl.innerHTML = sections.join('');
  _wireManagerActions();
}

// ── The store (6 Dec 2026: "like an app store essentially") ─────────────────
// Settings → Extensions as three tabs, Discover (what the sources offer), Installed and Updates, each extension a card
// with its banner, name, who made it and whether it's signed; a card opens the extension's own page (its banner,
// screenshots, About, links, and everything that was on its row: the switch, approval, Remove). Pictures come from
// extension.json's store fields (js/sdk/store.cjs), from the copy installed here or the source's index, checked; an
// extension without a banner gets a pattern of its own, by its id.
let _storeTab = 'discover';
let _storeDetail = null; // "kind:id" whose page is open
const _storeMedia = new Map(); // "kind:id|role|n|version" → data: address; null when it has none; false while asked

const _SIGNED_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>';
const _BACK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>';
const _CHECK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5M20 3.5v5h-5"/></svg>';
const _LINKS = [
  ['website', 'Website', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>'],
  ['source', 'Source code', '<path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>'],
  ['docs', 'Documentation', '<path d="M6 3h9l3 3v15H6z"/><path d="M9 11h6M9 15h6"/>'],
  ['support', 'Support its creator', '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>'],
  ['x', 'X', '<path d="M5 4l14 16M19 4 5 20"/>'],
  ['discord', 'Discord', '<path d="M7 7c3-1.3 7-1.3 10 0l2 9c-2 1.6-4 2.3-5 2.5l-1-2h-2l-1 2C9 18.3 7 17.6 5 16z"/><circle cx="9.5" cy="12.5" r="1"/><circle cx="14.5" cy="12.5" r="1"/>'],
];

function _hashOf(text) {
  let hash = 2166136261;
  for (const char of String(text)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash;
}

function _installedOf(key) {
  return [..._extensions.Plugins, ..._extensions.Services].find(item => `${item.kind}:${item.id}` === key) || null;
}

function _packageOf(key) {
  return (_manager?.status?.packages || []).find(item => `${item.kind}:${item.id}` === key) || null;
}

/** Links from an installed extension.json: https only, the kinds Settings knows. */
function _ownLinks(links) {
  if (!links || typeof links !== 'object' || Array.isArray(links)) return null;
  const out = {};
  for (const [kind] of _LINKS) {
    if (typeof links[kind] === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(links[kind])) out[kind] = links[kind];
  }
  return Object.keys(out).length ? out : null;
}

/** Whether it's signed, as the store's badge says it: { tier, title } or null (built in, a developer folder). */
function _storeTier(installed, pkg) {
  if (installed) {
    if (installed.access === 'system' || installed.source === 'developer') return null;
    const signature = installed.authorSignature;
    if (signature?.status === 'invalid') return { tier: 'broken', title: 'Its files aren’t what its creator signed' };
    if (installed.source === 'bundled') return installed.status === 'verified' ? { tier: 'signed', title: 'Comes with Atmos, signed' } : null;
    if (signature?.status === 'signed') return { tier: 'signed', title: `Signed by its creator (key ${signature.keyId})` };
    if (signature) return { tier: 'unsigned', title: 'Not signed: Atmos can’t tell who made it' };
    return null;
  }
  if (!pkg) return null;
  if (!pkg.community) return { tier: 'signed', title: 'From Atmos’s own source, signed' };
  return pkg.keyId
    ? { tier: 'signed', title: `Signed by its creator (key ${pkg.keyId}); checked when it downloads` }
    : { tier: 'unsigned', title: 'Not signed: Atmos can’t tell who made it' };
}

/** One extension as the store shows it, from the copy installed here and what a source offers. */
function _storeItem(key) {
  const installed = _installedOf(key);
  const pkg = _packageOf(key);
  if (!installed && !pkg) return null;
  const [kind, id] = key.split(':');
  const manifest = installed?.manifest && !installed.manifest.invalid ? installed.manifest : null;
  const store = pkg?.store || null;
  const ownShots = Array.isArray(manifest?.screenshots) ? Math.min(manifest.screenshots.length, 4) : 0;
  const publisher = pkg && !pkg.community && pkg.publisher === 'atmos' ? 'Atmos' : (pkg?.publisher || pkg?.repo || '');
  return {
    key, kind, id, installed, pkg,
    name: installed ? _extensionLabel(installed) : (pkg.displayName || id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')),
    line: (typeof manifest?.description === 'string' && manifest.description) || pkg?.description || '',
    about: (typeof manifest?.about === 'string' && manifest.about.trim()) || store?.about || '',
    links: _ownLinks(manifest?.links) || store?.links || {},
    by: ((installed && _creatorOf(installed)) || publisher).replace(/^atmos$/, 'Atmos'),
    version: installed?.version || manifest?.version || pkg?.version || '',
    hasBanner: !!(manifest?.banner || store?.banner),
    hasIcon: !!(manifest?.icon || store?.icon),
    screenshots: Math.max(ownShots, store?.screenshots?.length || 0),
    tier: _storeTier(installed, pkg),
  };
}

function _mediaRef(item, role, n = 0) {
  return `${item.key}|${role}|${n}|${item.version}`;
}

function _tierBadgeHtml(tier) {
  if (!tier) return '';
  const label = tier.tier === 'signed' ? 'Signed' : tier.tier === 'broken' ? 'Signature broken' : 'Unsigned';
  return `<span class="sx-badge" data-tier="${tier.tier}" title="${escapeHtml(tier.title)}">${tier.tier === 'signed' ? _SIGNED_ICON : ''}${label}</span>`;
}

/** A word or two on a card: on, off, waiting, an update. */
function _storeState(item, pendingByKey) {
  const change = pendingByKey.get(item.key);
  if (change) return change.action === 'remove' ? 'Removed on restart' : 'On restart';
  if (item.pkg?.action === 'update') return 'Update';
  const ext = item.installed;
  if (!ext) return '';
  if (_UNTRUSTED.has(ext.status) && ext.enabled) return ext.status === 'pending' || ext.status === 'changed' ? 'Needs approval' : 'Not loaded';
  if (ext.access === 'system') return 'Built in';
  return ext.enabled ? 'Installed' : 'Off';
}

function _bannerHtml(item, cls = 'sx-banner') {
  const media = item.hasBanner ? ` data-store-media="${escapeHtml(_mediaRef(item, 'banner'))}"` : '';
  return `<div class="${cls} sx-pattern-${_hashOf(item.id) % 6}"${media}></div>`;
}

function _storeCardHtml(item, pendingByKey, { wide = false } = {}) {
  const state = _storeState(item, pendingByKey);
  const head = `
    <div class="sx-card-head">
      <button type="button" class="sx-name" data-store-open-link>${escapeHtml(item.name)}</button>
      ${_tierBadgeHtml(item.tier)}
      ${state ? `<span class="sx-state">${escapeHtml(state)}</span>` : ''}
    </div>
    ${item.by ? `<div class="sx-by">by ${escapeHtml(item.by)}</div>` : ''}`;
  if (wide) {
    return `
      <article class="sx-card sx-featured" data-store-open="${escapeHtml(item.key)}">
        ${_bannerHtml(item)}
        <div class="sx-card-body">
          <div class="sx-kicker">Featured</div>
          ${head}
          <p class="sx-about">${escapeHtml(item.line)}</p>
        </div>
      </article>`;
  }
  return `
    <article class="sx-card" data-store-open="${escapeHtml(item.key)}">
      ${_bannerHtml(item)}
      <div class="sx-card-body">${head}<div class="sx-line">${escapeHtml(item.line)}</div></div>
    </article>`;
}

function _storeGridHtml(items, pendingByKey) {
  return `<div class="sx-grid">${items.map(item => _storeCardHtml(item, pendingByKey)).join('')}</div>`;
}

function _aboutHtml(text) {
  return String(text).split(/\n\s*\n/).map(part => part.trim()).filter(Boolean)
    .map(part => `<p class="sx-about">${escapeHtml(part).replace(/\n/g, '<br>')}</p>`).join('');
}

/** What it needs, by name. */
function _needsNames(item) {
  const deps = item.pkg?.dependencies || [];
  const named = Array.isArray(deps) ? deps.filter(dep => !dep.optional).map(dep => dep.name || dep.id) : [];
  if (named.length) return named.join(', ');
  const own = (item.installed?.dependencies || []).filter(dep => !dep.optional).map(dep => dep.name || dep.id);
  return own.length ? own.join(', ') : 'Nothing else';
}

function _whereFrom(item) {
  const ext = item.installed;
  if (ext?.access === 'system' || ext?.source === 'core') return 'Built into Atmos';
  if (ext?.source === 'developer' || ext?.standIn) return 'Developer folder, unsigned';
  if (ext?.source === 'bundled') return 'Comes with Atmos';
  const origin = ext?.origin;
  if (origin?.repo) return `github.com/${origin.repo}`;
  if (typeof origin?.file === 'string') return 'A file';
  if (item.pkg?.community) return item.pkg.repo ? `github.com/${item.pkg.repo}` : 'A source you added';
  if (item.pkg || ext?.authorSignature?.known) return 'Atmos’s own source';
  return 'Added by hand';
}

const _ACCESS_ICONS = {
  full: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9zM9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
  programs: '<path d="m4 17 6-5-6-5M12 19h8"/>',
  files: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  network: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  device: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  windows: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  dialog: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15h4M14 15h3"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  clipboard: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1"/>',
  playing: '<path d="M9 17.5V6l10-2v11.5"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  other: '<circle cx="12" cy="12" r="2"/>',
};
// The permission lines Atmos writes (extension-permissions.cjs, extension-trust.cjs) as a short name and an icon.
const _ACCESS_SHORT = new Map([
  ['Runs code in Atmos’s main process, with full access to your computer', ['full', 'Full access to your computer']],
  ['Full access to your computer: it runs outside the sandbox', ['full', 'Full access to your computer']],
  ['Run other programs on your computer', ['programs', 'Runs other programs']],
  ['Read and write files on your computer', ['files', 'Your files']],
  ['Open network connections or run a local server', ['network', 'Network connections']],
  ['Read information about your computer', ['device', 'Computer details']],
  ['Read Atmos app details and folders', ['folder', 'Atmos’s folders']],
  ['Control Atmos windows', ['windows', 'Atmos windows']],
  ['Show open and save dialogs', ['dialog', 'Open and save dialogs']],
  ['Open files, folders and links in other apps', ['open', 'Opens things in other apps']],
  ['Use the clipboard from the main process', ['clipboard', 'Clipboard']],
  ['Read the clipboard', ['clipboard', 'Reads the clipboard']],
  ['Make network requests from the main process', ['network', 'Network requests']],
  ['Connect to any website or server', ['network', 'Any website']],
  ['Encrypt data with your system’s secure storage', ['lock', 'Secure storage']],
  ['Read files in folders you choose', ['folder', 'Folders you choose: read']],
  ['See what’s playing in any app, and control it', ['playing', 'Sees and controls what’s playing']],
  ['Read and change files in folders you choose', ['folder', 'Folders you choose: read and change']],
]);
/** What it can reach, one row each: an icon and a few words, the whole sentence on hover. */
function _accessHtml(lines) {
  const rows = lines.map(line => {
    const [kind, short] = _ACCESS_SHORT.get(line) || [/^Connect to /.test(line) ? 'network' : 'other', line];
    const icon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${_ACCESS_ICONS[kind]}</svg>`;
    return `<li title="${escapeHtml(line)}"${kind === 'full' ? ' class="sx-access-full"' : ''}>${icon}<span>${escapeHtml(short)}</span></li>`;
  });
  return `<ul class="sx-access">${rows.join('')}</ul>`;
}

/** An extension's own page. `controls(extension)`: its Remove button and confirmation (as on its card before). */
function _storeDetailHtml(item, pendingByKey, controls) {
  const ext = item.installed;
  const pkg = item.pkg;
  const change = pendingByKey.get(item.key);
  const iconFallback = ext ? _extensionIconHtml(ext) : _FALLBACK_ICON;
  const icon = `
    <div class="sx-hero-icon">
      ${item.hasIcon ? `<img alt="" hidden data-store-media="${escapeHtml(_mediaRef(item, 'icon'))}">` : ''}
      <span class="sx-icon-fallback">${iconFallback}</span>
    </div>`;
  const links = _LINKS.filter(([kind]) => item.links[kind])
    .map(([kind, label, path]) => `<button type="button" class="sx-link" data-store-link="${escapeHtml(item.links[kind])}" title="${escapeHtml(`${label}: ${item.links[kind]}`)}" aria-label="${escapeHtml(label)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg></button>`).join('');
  const shots = Array.from({ length: item.screenshots }, (_, n) => `<button type="button" class="sx-shot" data-store-shot aria-label="Screenshot ${n + 1}, larger"><img alt="" hidden data-store-media="${escapeHtml(_mediaRef(item, 'screenshot', n))}"></button>`).join('');

  // What can be done: install, update, wait for a restart, or (installed) everything its card had.
  let action = '';
  if (change && !(change.action === 'remove' && ext)) {
    action = `
      <div class="sx-action" data-key="${escapeHtml(item.key)}">
        <div class="sx-action-note">${change.action === 'remove' ? 'Removed when Atmos restarts.' : `${change.reason === 'update' ? 'Updates to' : 'Installs'} ${escapeHtml(change.version || '')} when Atmos restarts.`}</div>
        <div class="sx-action-buttons">
          <button type="button" class="sm-restart-button" data-manager-action="restart">Restart now</button>
          ${_button('cancel', 'Cancel', { key: item.key })}
        </div>
        ${_managerErrorHtml(item.key)}
      </div>`;
  } else if (!ext && pkg) {
    action = `
      <div class="sx-action" data-key="${escapeHtml(item.key)}">
        <div class="sx-action-buttons">${_button('install', 'Install', { key: item.key, primary: true, busyLabel: 'Downloading…' }).replace('class="sm-restart-button"', 'class="sm-restart-button sx-primary"')}</div>
        ${pkg.community ? '<div class="sx-action-note">You approve what it asks for before it runs.</div>' : ''}
        ${_needsHtml({ dependencies: pkg.dependencies })}
        ${_optionalOffersHtml(item.key)}
        ${_managerErrorHtml(item.key)}
      </div>`;
  }
  const update = ext && pkg?.action === 'update' && !change
    ? `<div class="sx-action" data-key="${escapeHtml(item.key)}">
        <div class="sx-action-buttons">${_button('install', `Update to ${pkg.version}`, { key: item.key, primary: true, busyLabel: 'Downloading…' }).replace('class="sm-restart-button"', 'class="sm-restart-button sx-primary"')}</div>
        ${pkg.community ? '<div class="sx-action-note">It asks for your approval again.</div>' : ''}
        ${_managerErrorHtml(item.key)}
      </div>` : '';
  const own = ext ? _installedCardHtml(ext, { ...controls(ext), inDetail: true }) : '';

  const facts = [
    ['Version', ext && pkg?.action === 'update' ? `${ext.version || ''} → ${pkg.version}` : item.version],
    ['Size', pkg?.size ? _formatSize(pkg.size) : ''],
    ['Kind', ext && _isSlotOnly(ext) ? 'Taskbar' : item.kind === 'plugin' ? 'App' : 'Service'],
    ['From', _whereFrom(item)],
    ['Needs', _needsNames(item)],
  ].filter(([, value]) => value);
  const asks = ext ? (ext.permissionSummary || []) : (pkg?.asks || []);
  return `
    <div class="sx-detail">
      <div class="sx-hero">
        ${_bannerHtml(item, 'sx-hero-banner')}
        <button type="button" class="sx-back" data-store-back>${_BACK_ICON}Extensions</button>
        ${icon}
      </div>
      <div class="sx-detail-body">
        <div class="sx-detail-main">
          <div class="sx-title-row"><h2 class="sx-title">${escapeHtml(item.name)}</h2>${_tierBadgeHtml(item.tier)}</div>
          <div class="sx-by-row">${item.by ? `<span>by ${escapeHtml(item.by)}</span>` : ''}${links ? `<span class="sx-links">${links}</span>` : ''}</div>
          ${shots ? `<div class="sx-shots">${shots}</div>` : ''}
          <h3 class="sx-heading">About</h3>
          ${_aboutHtml(item.about || item.line || 'Its creator hasn’t said more about it.')}
        </div>
        <aside class="sx-side">
          ${update}${action}${own}
          <div class="sx-heading">Details</div>
          <dl class="sx-facts">${facts.map(([label, value]) => `<dt>${label}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>
          ${asks.length ? `<div class="sx-heading">${ext ? 'Access' : 'It asks for'}</div>${_accessHtml(asks)}` : ''}
          ${ext && asks.some(line => / in folders you choose$/.test(line)) ? `<div class="sx-heading">Folders it can reach</div><ul class="sx-given" data-store-folders="${escapeHtml(item.key)}"><li class="sx-given-none">…</li></ul>` : ''}
        </aside>
      </div>
    </div>`;
}

/** The pictures the page just drawn shows: each asked for once, put in place as it comes. */
function _loadStoreMedia() {
  const api = window.atmosCore?.extensionManager;
  if (!api?.media || !_listEl) return;
  const apply = (node, url) => {
    // An icon drawn in currentColor (an SVG): in the text colour, as a panel's is.
    const glyph = node.tagName === 'IMG' && node.closest('.sx-hero-icon') && url.startsWith('data:image/svg+xml;base64,') && atob(url.slice(26)).includes('currentColor');
    if (glyph) {
      const mark = document.createElement('span');
      mark.className = 'atmos-extension-icon';
      mark.style.setProperty('--atmos-extension-icon', `url("${url}")`);
      node.closest('.sx-hero-icon').querySelector('.sx-icon-fallback').replaceChildren(mark);
    } else if (node.tagName === 'IMG') {
      node.src = url;
      node.hidden = false;
      node.closest('.sx-hero-icon')?.classList.add('sx-has-media');
    } else {
      node.style.backgroundImage = `url("${url}")`;
      node.classList.add('sx-has-media');
    }
  };
  _listEl.querySelectorAll('[data-store-media]').forEach(node => {
    const ref = node.dataset.storeMedia;
    const known = _storeMedia.get(ref);
    if (typeof known === 'string') { apply(node, known); return; }
    if (known !== undefined) return;
    const [key, role, n] = ref.split('|');
    const [kind, id] = key.split(':');
    _storeMedia.set(ref, false);
    Promise.resolve(api.media(kind, id, role, Number(n))).then(url => {
      const ok = typeof url === 'string' && url.startsWith('data:image/');
      _storeMedia.set(ref, ok ? url : null);
      if (ok) _listEl?.querySelectorAll(`[data-store-media="${CSS.escape(ref)}"]`).forEach(found => apply(found, url));
    }, () => _storeMedia.set(ref, null));
  });
}

/** The folders an installed extension was given (atmos.folders), each with Take back. */
function _loadGivenFolders() {
  const api = window.atmosCore?.extensionManager;
  const list = _listEl?.querySelector('[data-store-folders]');
  if (!list || !api?.givenFolders) return;
  const [kind, id] = list.dataset.storeFolders.split(':');
  const draw = folders => {
    if (!list.isConnected) return;
    list.innerHTML = folders.length
      ? folders.map(folder => `<li title="${escapeHtml(folder.path)}"><span class="sx-given-path">${escapeHtml(_homeShort(folder.path))}</span><button type="button" class="sx-given-forget" data-given-forget="${escapeHtml(folder.path)}">Take back</button></li>`).join('')
      : '<li class="sx-given-none">None yet: it asks when it needs one.</li>';
    list.querySelectorAll('[data-given-forget]').forEach(button => button.addEventListener('click', async () => {
      button.disabled = true;
      await api.forgetGivenFolder(kind, id, button.dataset.givenForget).catch(() => {});
      draw(await api.givenFolders(kind, id).catch(() => []));
    }));
  };
  Promise.resolve(api.givenFolders(kind, id)).then(folders => draw(Array.isArray(folders) ? folders : []), () => draw([]));
}
/** A path with a home folder (/home/you) as ~. */
const _homeShort = where => String(where).replace(/^\/home\/[^/]+(?=\/|$)/, '~');

function _openStoreDetail(key) {
  _storeDetail = key;
  _confirmRemove = null;
  _managerError = null;
  _renderList();
  if (_scrollEl) _scrollEl.scrollTop = 0;
}

/** The cards, tabs, links and pictures of the page just drawn. */
function _wireStore() {
  _listEl.querySelectorAll('[data-store-open]').forEach(card => card.addEventListener('click', event => {
    if (event.target.closest('a, input, label, select, textarea, button:not([data-store-open-link])')) return;
    _openStoreDetail(card.dataset.storeOpen);
  }));
  _listEl.querySelectorAll('[data-store-back]').forEach(button => button.addEventListener('click', () => {
    _storeDetail = null;
    _confirmRemove = null;
    _renderList();
  }));
  _listEl.querySelectorAll('[data-store-link]').forEach(button => button.addEventListener('click', () => {
    void window.atmosCore?.web?.openExternal?.(button.dataset.storeLink);
  }));
  _listEl.querySelectorAll('[data-store-shot]').forEach(button => button.addEventListener('click', () => {
    const open = !button.classList.contains('sx-shot-open');
    _listEl.querySelectorAll('.sx-shot-open').forEach(other => other.classList.remove('sx-shot-open'));
    button.classList.toggle('sx-shot-open', open);
  }));
  _headerActionsEl.querySelectorAll('[data-store-tab]').forEach(button => button.addEventListener('click', () => {
    _storeTab = button.dataset.storeTab;
    _storeDetail = null;
    _extensionsMode = 'installed';
    _confirmRemove = null;
    _renderList();
  }));
  _headerActionsEl.querySelector('[data-store-sources]')?.addEventListener('click', () => {
    _extensionsMode = _extensionsMode === 'sources' ? 'installed' : 'sources';
    _storeDetail = null;
    _searchTerm = '';
    _searchEl.value = '';
    _renderList();
  });
  _loadStoreMedia();
  _loadGivenFolders();
}

function _renderExtensionManagerPage() {
  _headerEl.classList.remove('sm-no-search');
  if (!window.atmosCore?.extensionManager) {
    _listEl.innerHTML = '<div id="settings-menu-empty">The extension manager is not available.</div>';
    return;
  }
  if (!_manager) {
    _listEl.innerHTML = '<div id="settings-menu-empty">Loading…</div>';
    return;
  }
  const { status, summary } = _manager;
  const pendingByKey = new Map(status.pending.map(change => [`${change.kind}:${change.id}`, change]));
  const installedExtensions = [..._extensions.Plugins, ..._extensions.Services];
  const sections = [];
  const sourcesMode = _extensionsMode === 'sources';
  const sourceTrouble = status.sources.some(source => source.ok === false);

  // What's installed, as Installed lists it: apps, then the services no app needs (29 Oct: one an app needs comes
  // and goes with it, its page says so; a search finds it).
  const needed = extension => (extension.usedBy || []).some(user => !user.optional);
  const mine = [..._extensions.Plugins, ..._extensions.Services.filter(item => item.access !== 'system' && (_searchTerm || !needed(item)))];
  const updates = status.packages.filter(item => item.action === 'update' && !pendingByKey.has(`${item.kind}:${item.id}`));
  const matches = item => _matchesSearch(item.name, item.id) || (_searchTerm && _matchesSearch(item.line || '', ''));

  // Beside the search box: restart when changes wait, the tabs, check now (when it last did, on hover), and the
  // sources (with a dot when one has a problem).
  const tab = (id, label) => `<button type="button" role="tab" data-store-tab="${id}" aria-selected="${!sourcesMode && _storeTab === id}">${label}</button>`;
  _headerActionsEl.innerHTML = `
    ${status.pending.length || _hasPendingRestart() ? '<button type="button" class="sm-restart-button" data-manager-action="restart">Restart to apply</button>' : ''}
    <span class="sx-tabs" role="tablist" aria-label="Extensions">
      ${tab('discover', 'Discover')}
      ${tab('installed', `Installed <span class="sx-count">${mine.length}</span>`)}
      ${tab('updates', `Updates${updates.length ? ` <span class="sx-pill">${updates.length}</span>` : ''}`)}
    </span>
    <button type="button" class="sx-icon-button" data-manager-action="check" title="${_managerBusy.has('check') ? 'Checking…' : `Check for updates${status.checkedAt ? ` (checked ${escapeHtml(_formatWhen(status.checkedAt))})` : ''}`}" aria-label="Check for updates"${_managerBusy.has('check') ? ' disabled' : ''}>${_CHECK_ICON}</button>
    <button type="button" class="sx-icon-button" data-store-sources aria-pressed="${sourcesMode}" title="${sourceTrouble ? 'Sources, files and folders: a source has a problem' : 'Sources, files and folders'}" aria-label="Sources, files and folders">${_MODE_SOURCES_ICON}${sourceTrouble ? '<i class="sm-source-dot error"></i>' : ''}</button>`;
  sections.push(_managerErrorHtml('check'));

  if (sourcesMode) {
    _renderSourcesList(status, sections);
    _wireStore();
    return;
  }

  // Remove, and its confirmation, as each installed extension's page shows them.
  const controls = extension => {
    const key = `${extension.kind}:${extension.id}`;
    const change = pendingByKey.get(key);
    if (change?.action === 'remove') return { remove: _button('cancel', 'Undo', { key }), below: '', removing: change };
    if (!extension.removable || change) return { remove: '', below: '' };
    if (_confirmRemove !== key) return { remove: _button('ask-remove', 'Remove', { key }), below: _optionalOffersHtml(key) };
    const bundled = extension.bundledFallback === true;
    const unused = _leftUnused(extension, installedExtensions, pendingByKey);
    return {
      remove: '',
      below: `
        <div class="sm-trust-note sm-trust-review sm-manager-confirm">
          <div>Remove ${escapeHtml(_extensionLabel(extension))} when Atmos restarts?${bundled ? ' The version that comes with Atmos is used again.' : ''}</div>
          <label class="sm-manager-choice"><input type="radio" name="remove-data-${escapeHtml(key)}" value="keep" checked> Keep its settings and data</label>
          <label class="sm-manager-choice"><input type="radio" name="remove-data-${escapeHtml(key)}" value="delete"> Delete its settings and data</label>
          ${unused.length ? `<div class="sm-manager-also">Nothing else uses these; remove them too:</div>
            ${unused.map(item => `<label class="sm-manager-choice"><input type="checkbox" data-also-remove="${escapeHtml(`${item.kind}:${item.id}`)}" checked> ${escapeHtml(_extensionLabel(item))}</label>`).join('')}` : ''}
          <div class="sm-trust-actions">
            ${_button('remove', 'Remove', { key, primary: true })}
            <button type="button" class="sm-trust-secondary" data-manager-action="keep">Cancel</button>
          </div>
        </div>`,
    };
  };

  // An extension's own page.
  const detail = _storeDetail ? _storeItem(_storeDetail) : null;
  if (_storeDetail && !detail) _storeDetail = null;
  if (detail) {
    sections.push(_storeDetailHtml(detail, pendingByKey, controls));
    _listEl.innerHTML = sections.join('');
    _wireInstalledCards();
    _wireManagerActions();
    _wireStore();
    return;
  }

  // What needs you, on every tab: approvals (extensions copied in by hand wait without showing anything), problems,
  // updates that failed, the last Add from a file, and what waits for a restart.
  if (summary.approvals?.length) {
    sections.push(`<div class="sm-manager-heading">Waiting for your approval</div><div class="sm-card-group">`);
    for (const item of summary.approvals) {
      sections.push(_managerRow({
        key: `${item.kind}:${item.id}`,
        name: escapeHtml(item.name),
        detail: item.status === 'changed' ? 'Changed since you approved it' : 'Off until you approve it',
        actions: _button('review', 'Review', { key: `${item.kind}:${item.id}`, primary: true }),
      }));
    }
    sections.push('</div>');
  }
  if (summary.problems.length) {
    sections.push(`<div class="sm-manager-heading">Needs attention</div>`);
    for (const problem of summary.problems) {
      sections.push(`<div class="sm-trust-note sm-trust-alert sm-manager-problem">${escapeHtml(problem.name)}: ${escapeHtml(problem.reason)}</div>`);
    }
  }
  for (const record of (status.applied || []).filter(item => item.failed)) {
    const what = record.reason ? `didn't start (${escapeHtml(record.reason)})` : "couldn't load";
    sections.push(`<div class="sm-trust-note sm-trust-alert sm-manager-problem">The update of ${escapeHtml(record.id)} to ${escapeHtml(record.version)} ${what}${record.running ? `; ${escapeHtml(record.running.version || '')} is running instead` : record.reason ? '; the version before it runs from the next start' : ''}.</div>`);
  }
  sections.push(_fileResultsHtml());
  const carded = new Set(mine.map(extension => `${extension.kind}:${extension.id}`));
  const waiting = status.pending.filter(change => !(change.action === 'remove' && carded.has(`${change.kind}:${change.id}`)));
  if (waiting.length) {
    sections.push(`<div class="sm-manager-heading">Waiting for a restart</div><div class="sm-card-group">`);
    for (const change of waiting) {
      const key = `${change.kind}:${change.id}`;
      const what = change.action === 'remove'
        ? `Remove${change.deleteData ? ', and delete its data' : ', keeping its data'}`
        : `${change.reason === 'update' ? 'Update to' : change.reason === 'dependency' ? 'Install (needed by another extension)' : change.reason === 'recommended' ? 'Install (comes with another extension)' : 'Install'} ${change.version}`;
      const fromRepo = change.community?.repo ? ` · from ${escapeHtml(change.community.repo)}, review after the restart`
        : change.community?.source === 'file' ? ' · from a file, review after the restart' : '';
      sections.push(_managerRow({
        key,
        name: escapeHtml(change.displayName || change.id),
        detail: `${escapeHtml(what)}${fromRepo}${change.error ? ` · failed last time: ${escapeHtml(change.error)}` : ''}`,
        actions: _button('cancel', 'Cancel', { key }),
        extra: change.action === 'install' ? `${_missingHtml(key)}${_optionalOffersHtml(key)}` : '',
      }));
    }
    sections.push('</div>');
  }

  let shown = 0;
  const byName = (a, b) => a.name.localeCompare(b.name);
  if (_searchTerm) {
    // A search (here, or Settings's own) looks through everything: installed and offered alike.
    const keys = new Set([...mine.map(item => `${item.kind}:${item.id}`), ...status.packages.filter(item => item.installedAccess !== 'system').map(item => `${item.kind}:${item.id}`)]);
    const found = [...keys].map(_storeItem).filter(Boolean).filter(matches).sort(byName);
    shown = found.length;
    if (found.length) sections.push(_storeGridHtml(found, pendingByKey));
  } else if (_storeTab === 'installed') {
    const items = mine.map(extension => _storeItem(`${extension.kind}:${extension.id}`)).filter(Boolean).sort(byName);
    shown = items.length;
    if (items.length) sections.push(_storeGridHtml(items, pendingByKey));
    else sections.push('<div class="sx-empty">Nothing installed yet. Discover has what your sources offer.</div>');
    // Not what's built into Atmos (Wallpaper): always on, nothing to add or remove (6 Dec).
  } else if (_storeTab === 'updates') {
    if (updates.length) {
      sections.push(_groupByKind(updates, item => {
        const key = `${item.kind}:${item.id}`;
        return _managerRow({
          key,
          name: `<button type="button" class="sx-name" data-store-open-row="${escapeHtml(key)}">${escapeHtml(item.displayName || item.id)}</button>`,
          detail: `${escapeHtml(item.installedVersion)} → ${escapeHtml(item.version)} · ${escapeHtml(_formatSize(item.size))}${item.community ? ` · ${escapeHtml(item.repo)} · asks for approval again` : ''}`,
          actions: _button('install', 'Update', { key, primary: true, busyLabel: 'Downloading…' }),
        });
      }));
    } else {
      sections.push(`<div class="sx-empty">Everything is up to date.${status.checkedAt ? ` Checked ${escapeHtml(_formatWhen(status.checkedAt))}.` : ''}</div>`);
    }
    shown = updates.length;
  } else {
    // Discover: what the sources offer, installed or not (the card says which), one of them wide when an index
    // features it.
    const offered = status.packages.filter(item => item.installedAccess !== 'system')
      .map(item => _storeItem(`${item.kind}:${item.id}`)).filter(Boolean).sort(byName);
    const featured = (status.featured || []).map(id => offered.find(item => item.id === id)).find(Boolean) || null;
    if (featured) sections.push(_storeCardHtml(featured, pendingByKey, { wide: true }));
    const rest = offered.filter(item => item !== featured);
    if (rest.length) {
      if (featured) sections.push('<div class="sm-manager-heading sx-section">All extensions</div>');
      sections.push(_storeGridHtml(rest, pendingByKey));
    }
    if (!offered.length) {
      sections.push(status.checkedAt
        ? '<div class="sx-empty">Your sources offer no extensions yet. Add a source, or an extension from a file, with the button at the top right.</div>'
        : '<div class="sx-empty">Checking your sources…</div>');
    }
    shown = offered.length;
  }
  if (_searchTerm && !shown) {
    sections.push(`<div id="settings-menu-empty">No matches for "${escapeHtml(_searchEl.value.trim())}".</div>`);
  }

  _listEl.innerHTML = sections.join('');
  _listEl.querySelectorAll('[data-store-open-row]').forEach(button => button.addEventListener('click', () => _openStoreDetail(button.dataset.storeOpenRow)));
  _wireInstalledCards();
  _wireManagerActions();
  _wireStore();
}

/** The manager's buttons, switches and forms on the page just drawn (Extensions, or Atmos's own). */
function _wireManagerActions() {
  _headerActionsEl.querySelectorAll('[data-extensions-mode]').forEach(button => button.addEventListener('click', () => {
    if (_extensionsMode === button.dataset.extensionsMode) return;
    _extensionsMode = button.dataset.extensionsMode;
    _searchTerm = '';
    _searchEl.value = '';
    _renderList();
  }));
  _listEl.querySelector('.sm-manager-add-source')?.addEventListener('submit', event => {
    event.preventDefault();
    _listEl.querySelector('.sm-manager-add-source [data-manager-action="add-source"]')?.click();
  });

  [..._listEl.querySelectorAll('[data-manager-action]'), ..._headerActionsEl.querySelectorAll('[data-manager-action]')]
    .forEach(button => button.addEventListener('click', event => _onManagerAction(event, button)));
}

/** A manager button pressed: on a page, or in Atmos's own block above the page list. */
function _onManagerAction(event, button) {
  event.preventDefault();
  const action = button.dataset.managerAction;
  const row = button.closest('[data-key]');
  const key = row?.dataset.key;
  const [kind, id] = (key || '').split(':');
  if (action === 'restart') return window.atmosCore?.restartAtmos?.();
  if (action === 'review') return openExtensionCard(kind, id);
  if (action === 'check') return _managerRequest('check', api => api.checkForUpdates());
  if (action === 'download-atmos') return _managerRequest('atmos', api => api.openAtmosDownload());
  if (action === 'atmos-page') return _managerRequest('atmos-page', api => api.openAtmosDownload());
  if (action === 'get-atmos') return _managerRequest('atmos', api => api.downloadAtmosUpdate());
  if (action === 'install-atmos') return _managerRequest('atmos', api => api.installAtmosUpdate());
  if (action === 'install') return _managerRequest(key, api => api.install(kind, id));
  if (action === 'install-optional') {
    const target = button.closest('[data-target]')?.dataset.target || '';
    const [targetKind, targetId] = target.split(':');
    return _managerRequest(target, api => api.install(targetKind, targetId));
  }
  // A removal undone: its card is drawn again as it is now (stopped this session, if it was).
  if (action === 'cancel') return _managerRequest(key, api => api.cancel(kind, id)).then(payload => (payload ? _refreshExtensions() : null));
  if (action === 'ask-remove') { _confirmRemove = key; _managerError = null; return _renderList(); }
  if (action === 'keep') { _confirmRemove = null; return _renderList(); }
  if (action === 'remove') {
    const deleteData = row.querySelector('input[value="delete"]')?.checked === true;
    const also = [...row.querySelectorAll('input[data-also-remove]:checked')].map(input => input.dataset.alsoRemove.split(':'));
    // The extension first, so what only it needed is free to go.
    return _managerRequest(key, async api => {
      let payload = await api.remove(kind, id, { deleteData });
      for (const [alsoKind, alsoId] of also) payload = await api.remove(alsoKind, alsoId, { deleteData });
      return payload;
    }).then(async payload => {
      if (payload) _confirmRemove = null;
      // Whether it stopped at once (main.js _stopRemovedNow): the cards say.
      if (payload) await _refreshExtensions();
      _renderList();
    });
  }
  if (action === 'remove-source') {
    const location = button.closest('[data-location]')?.dataset.location;
    return _managerRequest('source', api => api.removeSource(location));
  }
  // Atmos asks which file or folder; once added, the list shows it (waiting for a restart, or running).
  if (action === 'add-file' || action === 'develop-folder') {
    const key = action === 'add-file' ? 'file' : 'folder';
    if (action === 'add-file') _fileResults = null;
    return _managerRequest(key, api => (action === 'add-file' ? api.addFromFile() : api.developFolder())).then(payload => {
      if (!payload || payload.canceled) return;
      if (action === 'add-file') {
        _fileResults = payload.results || null;
        // Nothing added: stay beside the button, where each file's reason shows.
        if (!(payload.changes || []).length) return _renderList();
      }
      _extensionsMode = 'installed';
      _renderList();
    });
  }
  if (action === 'show-add-source') {
    _addingSource = true;
    _managerError = null;
    _renderList();
    return _listEl.querySelector('.sm-manager-add-source input')?.focus();
  }
  if (action === 'cancel-add-source') { _addingSource = false; _managerError = null; return _renderList(); }
  if (action === 'add-source') {
    const input = _listEl.querySelector('.sm-manager-add-source input');
    const value = input?.value || '';
    return _managerRequest('source', api => api.addSource(value)).then(payload => {
      if (payload) { _addingSource = false; _renderList(); }
      else {
        const again = _listEl.querySelector('.sm-manager-add-source input');
        if (again) { again.value = value; again.focus(); }
      }
    });
  }
  return undefined;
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
    if (!_atmosEl?.isConnected) return false;
    _atmosEl.classList.remove('sm-atmos-highlight');
    void _atmosEl.offsetWidth;
    _atmosEl.classList.add('sm-atmos-highlight');
    setTimeout(() => _atmosEl.classList.remove('sm-atmos-highlight'), 1600);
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
  files: _PANELS_PAGE_ID, extensions: _EXTENSIONS_PAGE_ID, display: _DESKTOP_PAGE_ID, scale: _DESKTOP_PAGE_ID, screen: _DESKTOP_PAGE_ID, cursor: _DESKTOP_PAGE_ID,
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
  if (_overlay?.classList.contains('open') || _window) { openSettingsMenu(); _goTo(page); return; }
  _activeCategory = page;
  _searchTerm = '';
  if (_searchEl) _searchEl.value = '';
  openSettingsMenu();
}

export function openSettingsMenu() {
  _build();
  _loadVersion();
  const draw = () => {
    _render();
    _renderAtmos();
    _refreshExtensions();
    void _loadManager();
  };
  // Its own window in the Atmos session; opened again while it's open, that window comes forward.
  if (surfaceWindowsHere()) { _showInWindow(draw); return; }
  draw();
  _overlay.classList.add('open');
}

export function openOnboardingSettings() {
  _onboardingVisible = true;
  _activeCategory = _ONBOARDING_PAGE_ID;
  openSettingsMenu();
}

export function closeSettingsMenu() {
  if (_window) { _window.win.close(); return; }
  _overlay?.classList.remove('open');
}

export function toggleSettingsMenu() {
  if (_overlay?.classList.contains('open')) closeSettingsMenu();
  else openSettingsMenu();
}

export function isSettingsMenuOpen() {
  return !!_window || !!_opening || !!_overlay?.classList.contains('open');
}

/** Whether Settings is (or is becoming) a window of its own (7b), not over Atmos's window. */
export const settingsInWindow = () => !!_window || !!_opening;
