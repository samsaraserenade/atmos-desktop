/**
 * The pages the browser draws itself, where a web page would be: the
 * new-tab page, History, and what shows instead of a page that failed (a
 * certificate that isn't trusted, a page that couldn't load or stopped).
 * They follow Atmos's look and sit on its glass.
 */
import atmos from 'atmos-sdk';
import { h, icon, siteIcon, tabLabel } from './dom.js';
import { renderSettings } from './settings-view.js';
import { hostOf, siteName, displayUrl } from '../address.js';

const DAY = 24 * 60 * 60 * 1000;

/** Open `url` from one of these pages: here, or in a tab behind this one. */
function opener(engine, tab) {
  return (url, { newTab = false } = {}) => {
    if (newTab) engine.newTab({ url, private: tab.private, after: tab.id, opener: tab.id, select: false });
    else void engine.go(tab.id, url);
  };
}

/** A page as a row of the new tab's lists: its icon, title and site (a time for History), removed with ×. */
function siteRow({ url, title, favicon, time = null }, { onOpen, onMenu, remove }) {
  const removeButton = h('button', { class: 'br-icon-button br-row-remove', title: remove.label, 'aria-label': remove.label }, icon('close'));
  const element = h('div', { class: 'br-row', role: 'link', tabindex: '0', title: `${title || url}\n${url}` },
    time ? h('span', { class: 'br-row-time', text: time }) : null,
    h('span', { class: 'br-row-icon' }, siteIcon(favicon)),
    h('span', { class: 'br-row-title', text: title || siteName(url) }),
    h('span', { class: 'br-row-host', text: hostOf(url) }),
    removeButton);
  removeButton.addEventListener('click', event => { event.stopPropagation(); void remove.run(); });
  element.addEventListener('click', event => onOpen(url, { newTab: event.ctrlKey || event.metaKey }));
  element.addEventListener('keydown', event => { if (event.key === 'Enter') onOpen(url, { newTab: event.ctrlKey || event.metaKey }); });
  element.addEventListener('auxclick', event => { if (event.button === 1) onOpen(url, { newTab: true }); });
  element.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); }); // its own middle click: no autoscroll
  element.addEventListener('contextmenu', event => { event.preventDefault(); onMenu?.(event.clientX, event.clientY); });
  return element;
}

// How many of each the new tab lists.
const BOOKMARK_ROWS = 12;
const TOP_ROWS = 8;
const RECENT_ROWS = 10;

/** "14:02" today, "Yesterday", or "3 Oct". */
const shortTime = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const shortDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
function whenVisited(time, now = Date.now()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (time >= start.getTime()) return shortTime.format(time);
  if (time >= start.getTime() - DAY) return 'Yesterday';
  return shortDay.format(time);
}

// Whether each card is open, per viewer (this frame's own storage).
const SHORTCUTS_OPEN_KEY = 'br:ntp-shortcuts-open';
const SETTINGS_OPEN_KEY = 'br:ntp-settings-open';
const BOOKMARKS_OPEN_KEY = 'br:ntp-bookmarks-open';
const TOP_OPEN_KEY = 'br:ntp-most-visited-open';
const HISTORY_OPEN_KEY = 'br:ntp-history-open';
// Open or folded as last left; `fallback` until it's ever been either (the lists open, the rest folded).
const wasOpen = (key, fallback = false) => { try { const kept = localStorage.getItem(key); return kept === null ? fallback : kept === '1'; } catch { return fallback; } };
const rememberOpen = (key, open) => { try { localStorage.setItem(key, open ? '1' : '0'); } catch { /* per viewer only */ } };

/** A card of the new tab's, folded: its header (icon, title, a count or summary, a chevron), then what it holds. */
function card({ className, iconName, title, aside, key, body, open = false }) {
  const asideEl = h('span', { class: 'br-ntp-card-aside', text: aside || '' });
  const element = h('details', { class: `br-ntp-card ${className}`, open: wasOpen(key, open) },
    h('summary', {}, icon(iconName), h('span', { class: 'br-ntp-card-title', text: title }), asideEl, h('span', { class: 'br-ntp-card-chevron' }, icon('down'))),
    body);
  element.addEventListener('toggle', () => rememberOpen(key, element.open));
  return { element, setAside: text => { asideEl.textContent = text; } };
}

/**
 * Atmos Browser's shortcuts, from Atmos's own table (keymap.mjs, through the
 * SDK's atmos.shortcuts): the same rows as Settings → Hotkeys' "Atmos
 * Browser", folded away until opened. None on an Atmos before SDK 1.8.
 */
function shortcutsCard() {
  const section = (atmos.shortcuts?.list?.('browser') || [])[0];
  if (!section?.rows?.length) return null;
  const keysOf = row => row.keys.flatMap((way, index) => [
    index ? h('span', { class: 'br-keys-or', text: 'or' }) : null,
    ...way.flatMap((key, at) => [at ? h('span', { class: 'br-keys-plus', text: '+' }) : null, h('kbd', { text: key })]),
  ]);
  return card({
    className: 'br-ntp-shortcuts', iconName: 'keyboard', title: 'Browser shortcuts', aside: String(section.rows.length), key: SHORTCUTS_OPEN_KEY,
    body: h('div', { class: 'br-ntp-shortcuts-grid' }, ...section.rows.map(row => h('div', { class: 'br-ntp-shortcut', dataset: { shortcut: row.id } },
      h('span', { class: 'br-ntp-shortcut-label', text: row.label }),
      h('span', { class: 'br-ntp-shortcut-keys' }, ...keysOf(row))))),
  }).element;
}

/** The settings card's summary: the search engine, and whether ads are blocked. */
function settingsSummary(engine) {
  const name = engine.searchEngines().find(item => item.id === engine.searchEngine())?.name || '';
  return [name, engine.options().blockAds === false ? 'ads allowed' : 'ads blocked'].filter(Boolean).join(' · ');
}

// ── New tab ──────────────────────────────────────────────────────────────────
// No search box of its own: the address bar is right above it, and a new
// tab puts the keyboard there. Cards, from the top left, each folded or open
// as last left (1.5.1: the lists were headings and rows, the rest cards):
// your bookmarks, the sites you visit most and what you visited last (open
// until folded; a private tab: bookmarks only), then the browser's settings
// (settings-view.js, in columns; not in a private tab) and its shortcuts.
// `ntp.openSettings` (the panel's) asks for the settings open, with the
// keyboard, as it shows (rev/browser-settings, the menu's Settings); taken
// once.
export function renderNewTab(container, tab, { engine, follow, ntp = {} }) {
  const open = opener(engine, tab);
  const bookmarksEl = h('div', { class: 'br-ntp-list', dataset: { list: 'bookmarks' } });
  const topEl = h('div', { class: 'br-ntp-list', dataset: { list: 'most-visited' } });
  const recentEl = h('div', { class: 'br-ntp-list', dataset: { list: 'history' } });
  const statEl = h('div', { class: 'br-ntp-stat', hidden: true });
  const allHistory = h('button', { class: 'atmos-button br-ntp-card-action', text: 'All history' });
  allHistory.addEventListener('click', () => engine.openHistory());
  const bookmarksCard = card({ className: 'br-ntp-bookmarks', iconName: 'bookmark', title: 'Bookmarks', key: BOOKMARKS_OPEN_KEY, open: true, body: h('div', { class: 'br-ntp-card-body' }, bookmarksEl) });
  const topCard = tab.private ? null : card({ className: 'br-ntp-most-visited', iconName: 'globe', title: 'Most visited', key: TOP_OPEN_KEY, open: true, body: h('div', { class: 'br-ntp-card-body' }, topEl) });
  const historyCard = tab.private ? null : card({ className: 'br-ntp-history', iconName: 'history', title: 'History', key: HISTORY_OPEN_KEY, open: true, body: h('div', { class: 'br-ntp-card-body' }, recentEl, allHistory) });
  // The settings: a card like the shortcuts', drawn the first time it opens.
  let settingsView = null;
  let asked = 0; // when the settings were asked for, with the keyboard
  const settingsBody = h('div', { class: 'br-ntp-settings-body' });
  const settings = tab.private ? null : card({
    className: 'br-ntp-settings', iconName: 'settings', title: 'Browser settings', aside: settingsSummary(engine), key: SETTINGS_OPEN_KEY, body: settingsBody,
  });
  const drawSettings = () => {
    if (!settings?.element.open || settingsView) return;
    settingsView = renderSettings(settingsBody, { engine, follow });
  };
  settings?.element.addEventListener('toggle', drawSettings);
  const stopSummary = settings ? follow(change => { if (change.type === 'settings') settings.setAside(settingsSummary(engine)); }) : null;
  const openSettings = () => {
    if (!settings) return;
    asked = Date.now();
    settings.element.open = true;
    drawSettings();
    settings.element.scrollIntoView({ block: 'start', behavior: 'smooth' });
    // The summary at once; the first control once the settings are drawn (a moment after).
    settings.element.querySelector('summary').focus({ preventScroll: true });
    setTimeout(() => {
      if (settings.element.contains(document.activeElement)) settingsBody.querySelector('select, input, button')?.focus({ preventScroll: true });
    }, 80);
  };

  const column = h('div', { class: 'br-internal-column' },
    tab.private ? h('div', { class: 'br-private-note' }, icon('private'), h('div', {},
      h('strong', { text: 'A private tab' }),
      'Pages you open here have a session of their own: sign-ins, cookies and site data here are separate from your other tabs, and nothing is kept once the last private tab closes. No history is kept. Files you download stay.')) : null,
    statEl,
    bookmarksCard.element,
    topCard?.element || null,
    historyCard?.element || null,
    settings?.element || null,
    shortcutsCard());
  const page = h('div', { class: 'br-internal br-ntp', dataset: { atmosGlass: 'panel' } }, column);
  container.replaceChildren(page);
  drawSettings();
  if (ntp.openSettings) { ntp.openSettings = false; openSettings(); }

  const menuFor = (url, removeItem) => (x, y) => atmos.contextMenu.open(x, y, [
    { id: 'open-new', label: 'Open in new tab', run: () => open(url, { newTab: true }) },
    removeItem,
  ]);
  let seq = 0;
  async function fill() {
    const mine = ++seq;
    const [marks, top, recent, blocker] = await Promise.all([
      engine.bookmarks.list(),
      tab.private ? [] : engine.history.topSites(TOP_ROWS),
      tab.private ? [] : engine.history.search('', { limit: RECENT_ROWS }),
      engine.adblockStatus().catch(() => null),
    ]);
    if (mine !== seq) return;
    bookmarksCard.setAside(marks.length ? String(marks.length) : '');
    // Everything the blocker has stopped, in all (Brave's new tab has it too).
    const total = blocker?.enabled ? blocker.total || 0 : 0;
    statEl.hidden = !total;
    if (total) statEl.replaceChildren(icon('shield'), h('span', { text: `${total.toLocaleString()} ${total === 1 ? 'ad or tracker' : 'ads and trackers'} blocked so far` }));
    const rows = (items, make, empty) => (items.length ? items.map(make) : [h('div', { class: 'br-empty', text: empty })]);
    bookmarksEl.replaceChildren(...rows([...marks].slice(0, BOOKMARK_ROWS), item => {
      const remove = { label: 'Remove bookmark', run: () => engine.bookmarks.remove(item.id) };
      return siteRow({ ...item, favicon: engine.iconFor(item.url) }, { onOpen: open, remove, onMenu: menuFor(item.url, { id: 'remove', ...remove }) });
    }, 'Pages you bookmark (☆ in the address bar, or Ctrl+D) show here.'));
    if (tab.private) return;
    topEl.replaceChildren(...rows([...top], item => {
      const remove = { label: 'Remove from history', run: () => engine.history.remove(item.url) };
      return siteRow({ ...item, favicon: engine.iconFor(item.url) }, { onOpen: open, remove, onMenu: menuFor(item.url, { id: 'forget', ...remove }) });
    }, 'The sites you visit most will show here.'));
    recentEl.replaceChildren(...rows([...recent], item => {
      const remove = { label: 'Remove from history', run: () => engine.history.remove(item.url) };
      return siteRow({ ...item, favicon: engine.iconFor(item.url), time: whenVisited(item.lastVisit) }, { onOpen: open, remove, onMenu: menuFor(item.url, { id: 'forget', ...remove }) });
    }, 'Pages you visit show here.'));
  }
  void fill();
  return {
    refresh: fill,
    /** rev/browser-settings or the menu's Settings, with this new tab showing. */
    openSettings,
    /** Whether the settings were just asked for, with the keyboard (the address bar mustn't take it). */
    settingsAsked: () => Date.now() - asked < 1000,
    dispose() {
      seq += 1;
      settingsView?.dispose();
      stopSummary?.();
    },
  };
}

// ── History ──────────────────────────────────────────────────────────────────
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function dayLabel(time, now = Date.now()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (time >= start.getTime()) return `Today — ${dayFormat.format(time)}`;
  if (time >= start.getTime() - DAY) return `Yesterday — ${dayFormat.format(time)}`;
  return dayFormat.format(time);
}

export function renderHistory(container, tab, { engine }) {
  const open = opener(engine, tab);
  const input = h('input', { type: 'search', placeholder: 'Search history', spellcheck: 'false', 'aria-label': 'Search history' });
  const clearButton = h('button', { class: 'atmos-button br-heading-action', text: 'Clear browsing data…' });
  const listEl = h('div', {});
  const more = h('button', { class: 'br-button small', text: 'Show more', hidden: true });
  const column = h('div', { class: 'br-internal-column' },
    h('div', { class: 'br-heading' }, 'History', clearButton),
    h('div', { class: 'br-history-bar' }, h('div', { class: 'br-ntp-search' }, icon('search'), input)),
    listEl, h('div', { class: 'br-actions' }, more));
  container.replaceChildren(h('div', { class: 'br-internal', dataset: { atmosGlass: 'panel' } }, column));
  let limit = 300;
  let seq = 0;

  clearButton.addEventListener('click', () => {
    const rect = clearButton.getBoundingClientRect();
    const since = ms => () => engine.history.clear({ since: Date.now() - ms });
    void atmos.contextMenu.open(rect.left, rect.bottom + 4, [
      { type: 'heading', label: 'Clear history' },
      { id: 'hour', label: 'The last hour', run: since(60 * 60 * 1000) },
      { id: 'day', label: 'The last 24 hours', run: since(DAY) },
      { id: 'week', label: 'The last 7 days', run: since(7 * DAY) },
      { id: 'all', label: 'All history', hold: true, tone: 'danger', run: () => engine.clearData({ history: true }) },
      { type: 'separator' },
      { type: 'heading', label: 'Also' },
      { id: 'cookies', label: 'Cookies and site data (signs you out)', hold: true, tone: 'danger', run: () => engine.clearData({ cookies: true }) },
      { id: 'cache', label: 'Cached files', run: () => engine.clearData({ cache: true }) },
    ]);
  });

  async function fill() {
    const mine = ++seq;
    const entries = await engine.history.search(input.value, { limit: limit + 1 });
    if (mine !== seq) return;
    const shown = [...entries].slice(0, limit);
    more.hidden = entries.length <= limit;
    if (!shown.length) {
      listEl.replaceChildren(h('div', { class: 'br-empty', text: input.value ? 'Nothing in your history matches.' : 'Pages you visit in ordinary tabs show here. Private tabs keep no history.' }));
      return;
    }
    const groups = [];
    for (const entry of shown) {
      const label = dayLabel(entry.lastVisit);
      if (groups.at(-1)?.label !== label) groups.push({ label, entries: [] });
      groups.at(-1).entries.push(entry);
    }
    listEl.replaceChildren(...groups.map(group => h('div', { class: 'br-history-day' },
      h('div', { class: 'br-heading', text: group.label }),
      ...group.entries.map(entry => {
        const remove = h('button', { class: 'br-icon-button br-row-remove', title: 'Remove from history', 'aria-label': 'Remove from history' }, icon('close'));
        const row = h('div', { class: 'br-row', title: displayUrl(entry.url) },
          h('span', { class: 'br-row-time', text: timeFormat.format(entry.lastVisit) }),
          h('span', { class: 'br-row-icon' }, siteIcon(engine.iconFor(entry.url))),
          h('span', { class: 'br-row-title', text: entry.title || displayUrl(entry.url) }),
          h('span', { class: 'br-row-host', text: hostOf(entry.url) }),
          remove);
        remove.addEventListener('click', event => { event.stopPropagation(); void engine.history.remove(entry.url); });
        row.addEventListener('click', event => open(entry.url, { newTab: event.ctrlKey || event.metaKey }));
        row.addEventListener('auxclick', event => { if (event.button === 1) open(entry.url, { newTab: true }); });
        row.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); }); // its own middle click: no autoscroll
        row.addEventListener('contextmenu', event => {
          event.preventDefault();
          void atmos.contextMenu.open(event.clientX, event.clientY, [
            { id: 'open', label: 'Open', run: () => open(entry.url) },
            { id: 'open-new', label: 'Open in new tab', run: () => open(entry.url, { newTab: true }) },
            { id: 'copy', label: 'Copy link', run: () => atmos.clipboard.writeText(entry.url) },
            { type: 'separator' },
            { id: 'remove', label: 'Remove from history', run: () => engine.history.remove(entry.url) },
          ]);
        });
        return row;
      }))));
  }
  let typing = null;
  input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { limit = 300; void fill(); }, 120); });
  more.addEventListener('click', () => { limit += 300; void fill(); });
  void fill();
  return { refresh: fill, dispose() { seq += 1; clearTimeout(typing); } };
}

// ── When a page can't be shown ───────────────────────────────────────────────
const FRIENDLY = {
  '-105': 'The site’s name couldn’t be found. Check the address, or your connection.',
  '-102': 'The site refused to connect.',
  '-106': 'You seem to be offline.',
  '-109': 'The site can’t be reached.',
  '-118': 'The site took too long to answer.',
  '-7': 'The site took too long to answer.',
  '-21': 'Your network changed while the page was loading.',
  '-100': 'The connection was closed unexpectedly.',
  '-101': 'The connection was reset.',
  '-107': 'The site’s secure connection failed (an SSL protocol error).',
  '-113': 'The site uses a security setup this browser doesn’t accept.',
  '-137': 'The site’s name couldn’t be found. Check the address, or your connection.',
  '-310': 'The site redirected too many times.',
  '-111': 'The connection through your proxy failed.',
  '-130': 'Your proxy server isn’t answering.',
  '-15': 'The page couldn’t be reached from this network.',
  '-324': 'The site sent nothing back.',
  '-6': 'That file or page wasn’t found.',
  '-20': 'This page was blocked.',
  '-27': 'This page was blocked by the browser’s rules for what may load.',
  '-301': 'This address isn’t something Atmos Browser opens.',
  // A site that signs you in with a certificate on this computer (a work or ID card's): Atmos sends none.
  '-110': 'The site wants a certificate from this computer to sign you in (a work or ID-card one), and Atmos Browser doesn’t send them.',
  '-117': 'The site wants a certificate from this computer to sign you in (a work or ID-card one), and Atmos Browser doesn’t send them.',
};

export function renderProblem(container, tab, { engine }) {
  const error = tab.error || {};
  const host = siteName(error.url || tab.url) || 'This page';
  const actions = h('div', { class: 'br-actions' });
  const button = (label, run, primary = false) => {
    const element = h('button', { class: `br-button${primary ? ' primary' : ''}`, text: label });
    element.addEventListener('click', run);
    actions.append(element);
  };
  let iconName = 'warning';
  let title = '';
  const lines = [];
  if (error.kind === 'certificate') {
    title = 'This connection isn’t private';
    lines.push(`${host}’s certificate isn’t trusted, so the page might not be the real ${host}. Someone could be trying to read or change what you send.`);
    lines.push('Atmos Browser doesn’t open sites with certificate problems.');
    if (tab.canGoBack) button('Go back', () => engine.back(tab.id), true);
    else button('Close tab', () => engine.closeTab(tab.id), true);
  } else if (error.kind === 'crashed') {
    iconName = 'file';
    title = 'This page stopped working';
    lines.push(error.description === 'oom' ? 'It ran out of memory.' : 'Something went wrong while showing it.');
    button('Reload', () => engine.reload(tab.id), true);
  } else {
    iconName = 'globe';
    title = 'This page couldn’t load';
    lines.push(`${host}: ${FRIENDLY[String(error.code)] || 'Something went wrong on the way.'}`);
    button('Try again', () => engine.reload(tab.id), true);
    const typed = tab.typed?.text;
    if (typed) button(`Search for “${typed.length > 40 ? `${typed.slice(0, 40)}…` : typed}”`, () => engine.navigate(tab.id, `? ${typed}`));
    // An address typed without http(s):// went to https; the site may only have http.
    if (typed && !/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) && String(error.url || '').startsWith('https:') && [-102, -107, -113, -118, -7, -100, -101, -324].includes(error.code)) {
      button('Try http:// (not secure)', () => engine.go(tab.id, String(error.url).replace(/^https:/, 'http:')));
    }
  }
  const column = h('div', { class: 'br-internal-column' },
    h('div', { class: 'br-interstitial-icon' }, icon(iconName)),
    h('h1', { text: title }),
    ...lines.map(line => h('p', { text: line })),
    error.description || error.code ? h('p', { class: 'br-detail', text: [error.description, error.code ? `(${error.code})` : ''].filter(Boolean).join(' ') }) : null,
    actions);
  container.replaceChildren(h('div', { class: `br-internal br-interstitial ${error.kind || ''}`, dataset: { atmosGlass: 'panel' } }, column));
  return { refresh() {}, dispose() {} };
}

export { tabLabel };
