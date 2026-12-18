/**
 * The Terminal panel: a shell in Atmos, Atmos's own (not an extension's),
 * on Linux. xterm.js draws it in the Atmos page (core/vendor/xterm); the
 * shells run in the main process (terminal-host.cjs), reached through
 * window.atmosCore.terminal, which only this page has.
 *
 *   Tabs        one shell each, your login shell in your home folder;
 *               Ctrl+Shift+T a new one, Ctrl+Shift+W closes it,
 *               Ctrl+PageUp / Ctrl+PageDown move between them
 *   Clipboard   Ctrl+Shift+C copies the selection, Ctrl+Shift+V pastes
 *   Links       a click on a web address or a link a program made (OSC 8)
 *               opens it in the browser; on a path that's there, shows it in
 *               Files. Ctrl+click too, the only way in a program that takes the
 *               mouse (terminal-model.js linkPress)
 *   Keys        Atmos's own (Alt+`, Alt+\, Ctrl+`, Ctrl+Shift+`) are taken
 *               before the terminal sees them (shortcuts.js); everything
 *               else, Ctrl+R and Ctrl+C included, is the shell's
 *
 * The tabs and their shells stay while other panels show: switching away
 * only takes the panel's element out of the page; it comes back as it was.
 * rev/terminal shows it (rev/terminal new: a new tab).
 *
 * In the Atmos session with the shell's windows it's a window of its own
 * (panel.html): mountTerminal() there, and
 * the shells are that window's (the main process gives them to it alone).
 */
import { registerPanelPlugin, activatePanelPlugin, getActivePanelPluginId, isWindowedPanel } from './panel-registry.js';
import { getAppTheme, onAppearanceChange } from './appearance.js';
import { escapeHtml } from './escape-html.js';
import { TERMINAL_ICON } from './terminal-icon.mjs';
import { terminalTheme, tabKeyAction, tabLabel, zoomedSize, pasteText, linksIn, linkTarget, linkPress } from './terminal-model.js';

export const TERMINAL_PANEL_ID = 'terminal';

const api = window.atmosCore?.terminal || null;
const ICON = TERMINAL_ICON;
const PLUS = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>';
const CLOSE = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>';
const FONT = "'Noto Sans Mono', 'DejaVu Sans Mono', 'Liberation Mono', monospace";

let xterm = null;          // the loaded modules: { Terminal, FitAddon }
let root = null;           // the panel's element, kept across switches
let tabsEl = null, viewEl = null;
const tabs = [];           // { id, term, fit, el, title, number }
let active = null;         // the tab showing
let opened = 0;            // tabs opened, for their numbers
let started = false;       // the first tab asked for (Atmos may mount the panel twice as it starts)
const early = new Map();   // id -> output that came before its tab was ready

/** Whether this Atmos has the terminal (Linux). */
export const terminalAvailable = () => !!api;

async function loadXterm() {
  if (xterm) return xterm;
  if (!document.querySelector('link[data-xterm]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('../../vendor/xterm/xterm.css', import.meta.url).href;
    link.dataset.xterm = '';
    document.head.append(link);
  }
  const [{ Terminal }, { FitAddon }] = await Promise.all([
    import('../../vendor/xterm/xterm.mjs'),
    import('../../vendor/xterm/addon-fit.mjs'),
  ]);
  xterm = { Terminal, FitAddon };
  return xterm;
}

/** In a panel's own window, its glass drawn under it (panel.css; js/shell/look.js sets data-glass). */
const inOwnWindow = location.pathname === '/panel.html';
const seeThrough = () => inOwnWindow && document.documentElement.dataset.glass !== 'off' && document.documentElement.dataset.appTheme !== 'amoled';

/** Atmos's colours, as the theme is now (its CSS variables). */
function currentTheme() {
  const style = getComputedStyle(document.documentElement);
  // A panel's window draws with the theme the desktop window sends (js/shell/look.js): light or dark by its colour
  // scheme (a theme of your own too).
  const theme = document.documentElement.dataset.appTheme || getAppTheme();
  const colours = terminalTheme({
    light: document.documentElement.style.colorScheme === 'light' || theme === 'atmos-light',
    ink: style.getPropertyValue('--ink-rgb'),
    // On AMOLED the window's own colour (black with its tint): 18 Dec, the text drawn black inside a tinted window
    // read as a frame round it ("terminla is super ugly whats this border?").
    background: (theme === 'amoled' && style.getPropertyValue('--panel-tint-rgb').trim()) || style.getPropertyValue('--workspace-rgb'),
  });
  // Its own window's glass (panel.html): nothing drawn behind the text.
  if (seeThrough()) colours.background = 'rgba(0, 0, 0, 0)';
  return colours;
}

function ensureRoot() {
  if (root) return root;
  root = document.createElement('div');
  root.className = 'terminal-panel';
  root.tabIndex = -1;
  root.innerHTML = `
    <div class="terminal-tabs" role="tablist" aria-label="Terminals"></div>
    <div class="terminal-views"></div>`;
  tabsEl = root.querySelector('.terminal-tabs');
  viewEl = root.querySelector('.terminal-views');
  root.addEventListener('keydown', event => {
    // No tab (the panel in the desktop's page, its last closed): Enter or Ctrl+Shift+T opens one.
    if (!tabs.length && (event.key === 'Enter' || tabKeyAction(event) === 'new')) { event.preventDefault(); void newTab(); }
  });
  tabsEl.addEventListener('pointerdown', startHold);
  tabsEl.addEventListener('click', event => {
    // The click that ends a drag along the strip isn't a click on the tab.
    if (dragEnded) { dragEnded = false; return; }
    const close = event.target.closest('[data-close]');
    const button = event.target.closest('.terminal-tab')?.querySelector('[data-tab]');
    if (close) closeTab(Number(close.dataset.close));
    else if (button) show(tabs.find(tab => tab.id === Number(button.dataset.tab)));
  });
  new ResizeObserver(() => fitActive()).observe(viewEl);
  return root;
}

// ── Dragging a tab along the strip (18 Dec 2026: "Smooth reordering would work with the terminal too") ──
// As Atmos Browser's: the tab held follows the pointer, the others slide aside for it; let go, every tab glides from
// where it's drawn to its place.
const SLIDE = 'transform .16s cubic-bezier(.2, .7, .2, 1)';
let held = null;          // { tab, el, x, pointer, moved, els, from, to, rects, step }
let dragEnded = false;
function startHold(event) {
  const el = event.target.closest('.terminal-tab');
  if (event.button !== 0 || !el || event.target.closest('.terminal-tab-close')) return;
  const tab = tabs.find(item => item.id === Number(el.querySelector('[data-tab]')?.dataset.tab));
  if (!tab) return;
  held = { tab, el, x: event.clientX, pointer: event.pointerId, moved: false };
  el.setPointerCapture(event.pointerId);
  el.addEventListener('pointermove', moveHold);
  el.addEventListener('pointerup', endHold);
  el.addEventListener('pointercancel', endHold);
}
function moveHold(event) {
  if (!held || held.pointer !== event.pointerId) return;
  const dx = event.clientX - held.x;
  if (!held.moved) {
    if (Math.abs(dx) < 6) return;
    held.moved = true;
    held.els = [...tabsEl.querySelectorAll('.terminal-tab')];
    held.from = held.els.indexOf(held.el);
    held.to = held.from;
    held.rects = held.els.map(el => el.getBoundingClientRect());
    held.step = held.rects[held.from].width + (parseFloat(getComputedStyle(tabsEl).columnGap) || 2);
    tabsEl.classList.add('is-dragging');
    held.el.classList.add('dragging');
  }
  const first = held.rects[0], last = held.rects.at(-1), own = held.rects[held.from];
  const shift = Math.max(first.left - own.left, Math.min(last.left - own.left, dx));
  held.el.style.transform = `translateX(${shift}px)`;
  const middle = own.left + shift + own.width / 2;
  const to = held.rects.filter((rect, index) => index !== held.from && middle > rect.left + rect.width / 2).length;
  held.to = to;
  held.els.forEach((el, index) => {
    if (el === held.el) return;
    const moves = held.from < to ? (index > held.from && index <= to ? -held.step : 0) : (index >= to && index < held.from ? held.step : 0);
    el.style.transform = moves ? `translateX(${moves}px)` : '';
  });
}
function endHold(event) {
  if (!held || held.pointer !== event.pointerId) return;
  const done = held;
  held = null;
  for (const type of ['pointermove', 'pointerup', 'pointercancel']) done.el.removeEventListener(type, type === 'pointermove' ? moveHold : endHold);
  if (!done.moved) return;
  dragEnded = true;
  setTimeout(() => { dragEnded = false; }, 0);
  const before = new Map(done.els.map(el => [el.querySelector('[data-tab]')?.dataset.tab, el.getBoundingClientRect().left]));
  tabsEl.classList.remove('is-dragging');
  const to = event.type === 'pointerup' ? done.to : done.from;
  if (to !== done.from && tabs.includes(done.tab)) { tabs.splice(tabs.indexOf(done.tab), 1); tabs.splice(Math.min(to, tabs.length), 0, done.tab); }
  renderTabs();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const el of tabsEl.querySelectorAll('.terminal-tab')) {
    const was = before.get(el.querySelector('[data-tab]')?.dataset.tab);
    const delta = was === undefined ? 0 : was - el.getBoundingClientRect().left;
    if (Math.abs(delta) < 1) continue;
    el.style.transition = 'none';
    el.style.transform = `translateX(${delta}px)`;
    void el.offsetWidth;
    el.style.transition = SLIDE;
    el.style.transform = '';
    el.addEventListener('transitionend', () => { el.style.transition = ''; }, { once: true });
  }
}

function renderTabs() {
  if (held?.moved) return; // a tab held: drawn again once it's let go
  const buttons = tabs.map(tab => `
    <div class="terminal-tab${tab === active ? ' active' : ''}" role="tab" aria-selected="${tab === active}">
      <span class="terminal-tab-icon">${ICON}</span>
      <button type="button" class="terminal-tab-name" data-tab="${tab.id}" title="${escapeHtml(tab.title)}">${escapeHtml(tabLabel(tab))}</button>
      <button type="button" class="terminal-tab-close" data-close="${tab.id}" aria-label="Close" title="Close (Ctrl+Shift+W)">${CLOSE}</button>
    </div>`).join('');
  tabsEl.innerHTML = `${buttons}<button type="button" class="terminal-tab-new" aria-label="New terminal" title="New terminal (Ctrl+Shift+T)">${PLUS}</button>`;
  tabsEl.querySelector('.terminal-tab-new').addEventListener('click', () => { void newTab(); });
}

function fitActive() {
  if (!active || !active.el.isConnected) return;
  try { active.fit.fit(); } catch { /* not laid out yet */ }
}

function show(tab) {
  if (!tab) return;
  active = tab;
  for (const other of tabs) other.el.hidden = other !== tab;
  renderTabs();
  fitActive();
  tab.term.focus();
}

async function copySelection(term) {
  const text = term.getSelection();
  if (text) api.copy(text);
}

async function paste(term) {
  const text = pasteText(await api.paste());
  if (text) term.paste(text);
}

/** A link followed: the web through Atmos's guard (app-navigation.cjs), to the browser; a file:// one to Files. */
function openLink(uri) {
  const target = linkTarget(uri);
  if (target?.kind === 'web') window.open(target.href, '_blank', 'noopener');
  else if (target?.kind === 'file') api.show(uri);
}

// How long a press on a link waits, in case it's the start of a double click (selecting a word).
const DOUBLE_CLICK_MS = 250;
const LONGEST_LINE_ROWS = 64;

/** What's done with a press on one of `term`'s links (xterm tells of any button's release, drags too). */
function linkPresser(term, el) {
  let hadSelection = false;
  let waiting = null;
  // Before xterm's own, which clears the selection on the way down.
  el.addEventListener('mousedown', () => { hadSelection = term.hasSelection(); }, true);
  // xterm moves its hidden text box under the pointer on a right click, for a menu's Copy and
  // Paste. There's no such menu here, and it stays there, over whatever link was under it.
  el.addEventListener('contextmenu', event => event.stopPropagation(), true);
  return (event, open) => {
    clearTimeout(waiting);
    const how = linkPress({
      button: event.button, ctrl: event.ctrlKey, otherModifier: event.shiftKey || event.altKey || event.metaKey,
      clicks: event.detail, dragged: term.hasSelection(), hadSelection, mouseTaken: term.modes.mouseTrackingMode !== 'none',
    });
    if (how === 'now') open();
    else if (how === 'soon') waiting = setTimeout(open, DOUBLE_CLICK_MS);
  };
}

/** The text of the whole line at row `y` (1-based: a long one wraps over rows) and the cell of each of its characters. */
function logicalLine(term, y) {
  const buffer = term.buffer.active;
  let row = y - 1;
  while (row > 0 && buffer.getLine(row)?.isWrapped) row--;
  let text = '';
  const cells = [];
  for (let rows = 0; rows < LONGEST_LINE_ROWS; rows++, row++) {
    const line = buffer.getLine(row);
    if (!line || (rows > 0 && !line.isWrapped)) break;
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x);
      const width = cell?.getWidth();
      if (!width) continue; // the second half of a wide character
      const chars = cell.getChars() || ' ';
      for (let i = 0; i < chars.length; i++) cells.push({ x: x + 1, y: row + 1, width });
      text += chars;
    }
  }
  return { text, cells };
}

/** xterm asks what can be pressed in a line as the pointer reaches it: web addresses, and paths that are there. */
function linkProvider(tab, press) {
  return {
    provideLinks(y, done) {
      const { text, cells } = logicalLine(tab.term, y);
      const asLink = (found, open) => {
        const first = cells[found.start];
        const last = cells[found.end - 1];
        return {
          text: text.slice(found.start, found.end),
          range: { start: { x: first.x, y: first.y }, end: { x: last.x + last.width - 1, y: last.y } },
          activate: event => press(event, open),
        };
      };
      const links = linksIn(text);
      const web = links.filter(link => link.kind === 'web').map(link => asLink(link, () => openLink(link.target)));
      const paths = links.filter(link => link.kind === 'path');
      if (!paths.length) { done(web); return; }
      api.locate(tab.id, paths.map(link => link.target)).then(
        located => done([...web, ...paths.flatMap((link, index) => (located[index] ? [asLink(link, () => api.show(located[index]))] : []))]),
        () => done(web),
      );
    },
  };
}

// The text's size (Ctrl+= and Ctrl+-), every tab's, while Atmos runs.
let fontSize = 13;
function zoom(action) {
  const size = zoomedSize(fontSize, action);
  if (size === fontSize) return;
  fontSize = size;
  for (const tab of tabs) tab.term.options.fontSize = size;
  fitActive();
}

function onKey(tab, event) {
  if (event.type !== 'keydown') return true;
  const action = tabKeyAction(event);
  if (!action) return true;
  // The scrollback's keys: a full-screen program (less, an editor) has no scrollback of the terminal's, so they're its.
  const scrolling = ['page-up', 'page-down', 'top', 'bottom'].includes(action);
  if (scrolling && tab.term.buffer.active.type === 'alternate') return true;
  // Alt and a number with no such tab: the shell's.
  if (typeof action === 'object' && !tabs[action.tab - 1]) return true;
  event.preventDefault();
  if (typeof action === 'object') show(tabs[action.tab - 1]);
  else if (action === 'copy') void copySelection(tab.term);
  else if (action === 'paste') void paste(tab.term);
  else if (action === 'select-all') tab.term.selectAll();
  else if (action === 'new') void newTab();
  else if (action === 'close') closeTab(tab.id);
  else if (action === 'next' || action === 'previous') {
    const index = tabs.indexOf(tab);
    show(tabs[(index + (action === 'next' ? 1 : tabs.length - 1)) % tabs.length]);
  } else if (action === 'move-right' || action === 'move-left') {
    const index = tabs.indexOf(tab);
    const to = index + (action === 'move-right' ? 1 : -1);
    if (to >= 0 && to < tabs.length) { tabs.splice(index, 1); tabs.splice(to, 0, tab); renderTabs(); }
  } else if (action.startsWith('zoom-')) zoom(action);
  else if (action === 'page-up') tab.term.scrollPages(-1);
  else if (action === 'page-down') tab.term.scrollPages(1);
  else if (action === 'top') tab.term.scrollToTop();
  else if (action === 'bottom') tab.term.scrollToBottom();
  return false; // the terminal doesn't get it
}

/** A new tab with a new shell, shown. */
export async function newTab() {
  const { Terminal, FitAddon } = await loadXterm();
  ensureRoot();
  const el = document.createElement('div');
  el.className = 'terminal-view';
  viewEl.append(el);
  const term = new Terminal({ fontFamily: FONT, fontSize, lineHeight: 1.15, cursorBlink: true, scrollback: 5000, theme: currentTheme(), allowProposedApi: false, allowTransparency: inOwnWindow });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(el);
  const pressLink = linkPresser(term, el);
  // A link a program made (OSC 8: ls --hyperlink, gh…): its text can say anything, so
  // where it really goes shows on hover. xterm's own would ask in a dialog and open a window.
  term.options.linkHandler = {
    allowNonHttpProtocols: true, // file:// too: openLink decides what's followed
    activate: (event, uri) => pressLink(event, () => openLink(uri)),
    hover: (_event, uri) => { el.title = uri; },
    leave: () => { el.removeAttribute('title'); },
  };
  // A paste xterm would take itself (the middle button's selection, a
  // menu's Paste) is cleaned as Ctrl+Shift+V's is: caught here, before
  // xterm's own listener, which would pass it on as it is.
  el.addEventListener('paste', event => {
    event.preventDefault();
    event.stopPropagation();
    const text = pasteText(event.clipboardData?.getData('text/plain'));
    if (text) term.paste(text);
  }, true);
  try { fit.fit(); } catch { /* sized once shown */ }
  let id;
  try {
    ({ id } = await api.open({ cols: term.cols, rows: term.rows }));
  } catch (error) {
    term.write(`\r\nThe terminal couldn't start: ${String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}\r\n`);
    return null;
  }
  const tab = { id, term, fit, el, title: '', number: ++opened };
  tabs.push(tab);
  term.registerLinkProvider(linkProvider(tab, pressLink));
  term.onData(data => api.write(id, data));
  term.onResize(({ cols, rows }) => api.resize(id, cols, rows));
  term.onTitleChange(title => { tab.title = title; renderTabs(); });
  term.attachCustomKeyEventHandler(event => onKey(tab, event));
  term.textarea?.addEventListener('focus', () => api.focus(true));
  term.textarea?.addEventListener('blur', () => api.focus(false));
  const waiting = early.get(id);
  if (waiting) { term.write(waiting, () => api.ack?.(id, waiting.length)); early.delete(id); }
  show(tab);
  return tab;
}

/** Close a tab: its shell ends (closing it says so: onExit takes the tab away). */
function closeTab(id) {
  if (tabs.some(tab => tab.id === id)) api.close(id);
}

function removeTab(id) {
  const index = tabs.findIndex(tab => tab.id === id);
  if (index === -1) return;
  const [tab] = tabs.splice(index, 1);
  tab.term.dispose();
  tab.el.remove();
  if (active === tab) {
    active = null;
    if (tabs.length) show(tabs[Math.min(index, tabs.length - 1)]);
    else {
      api.focus(false);
      renderTabs();
      // The last closed: its window closes, as any terminal's (6 Dec, the user: the "No terminal is open" page
      // deleted). Kept running in the background, it opens a fresh tab when it's shown again (mountTerminal).
      if (inOwnWindow) void window.atmosCore?.panelWindow?.control('close');
      else root.focus(); // the desktop's panel: the keyboard here, for Enter or Ctrl+Shift+T
    }
  } else {
    renderTabs();
  }
}

/** Show the Terminal panel (rev/terminal); `newTab` opens one more. */
export async function showTerminal({ newTab: another = false } = {}) {
  if (!api) return;
  // A window of its own (step 5): opened or brought forward, with another tab if asked.
  if (isWindowedPanel(TERMINAL_PANEL_ID)) { await window.atmosCore?.panelWindow?.open(TERMINAL_PANEL_ID, { newTab: another }); return; }
  if (getActivePanelPluginId() !== TERMINAL_PANEL_ID) activatePanelPlugin(TERMINAL_PANEL_ID);
  if (another && tabs.length) await newTab();
  else active?.term.focus();
}

/** The shells' output and ends, and the theme's changes: once, wherever the Terminal is. */
let following = false;
function follow() {
  if (following) return;
  following = true;
  // Each piece acked once xterm has drawn it (its write callback): the shell waits while the screen catches up.
  api.onData((id, data) => {
    const tab = tabs.find(item => item.id === id);
    if (tab) tab.term.write(data, () => api.ack?.(id, data.length));
    else early.set(id, (early.get(id) || '') + data);
  });
  api.onExit(id => { early.delete(id); removeTab(id); });
  const retheme = () => { const theme = currentTheme(); for (const tab of tabs) tab.term.options.theme = theme; };
  onAppearanceChange(retheme);
  window.addEventListener('atmos:look-changed', retheme);
}

/** The Terminal as a window of its own (panel.html): in `el`, its first tab opened. */
export function mountTerminal(el) {
  if (!api) return false;
  follow();
  el.append(ensureRoot());
  if (!started) { started = true; void newTab(); }
  // Shown again after its last tab closed its window (kept running in the background): a fresh tab.
  window.addEventListener('focus', () => { if (started && !tabs.length) void newTab(); });
  return true;
}

/** Another tab, in the Terminal's own window (rev/terminal new). */
export function newTerminalTab() {
  if (api && started) void newTab();
}

/** Register the panel, on Linux (where the main process has the shells). */
export function registerTerminalPanel() {
  if (!api) return;
  follow();
  window.addEventListener('atmos:active-panel-changed', () => {
    if (getActivePanelPluginId() === TERMINAL_PANEL_ID) requestAnimationFrame(() => { fitActive(); active?.term.focus(); });
  });
  registerPanelPlugin(TERMINAL_PANEL_ID, {
    label: 'Terminal',
    icon: ICON,
    mount(surfaceEl) {
      surfaceEl.append(ensureRoot());
      if (!started) { started = true; void newTab(); }
      else requestAnimationFrame(() => { fitActive(); active?.term.focus(); });
    },
    // The element leaves with the panel; its tabs and shells stay.
    unmount() { api.focus(false); },
  });
}
