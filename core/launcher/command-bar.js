/**
 * Atmos's launcher: apps, Settings and a few things of the computer's, by typing what you want. Alt+\ (from anywhere:
 * Atmos's page, a plugin's frame, a web page in Atmos Browser) opens it; Alt+\ or Esc closes it. Where it opens:
 *
 *   taskbar   in this page's own taskbar, when the shell's windows are off.
 *   window    with the shell's windows (the Atmos session on Hyprland), a window of its own above the taskbar
 *       (launcher/bar.js), over any app, with the keyboard while it's open (shell-host.cjs showBar, hideBar). This
 *       page keeps the logic; the window has the field and draws the list (command-bar-view.js) from what it's sent.
 *
 * What's offered for what's typed is command-list.js. ↑↓ choose, Enter runs, Tab completes, Esc clears and then
 * closes. A destructive row runs only once it has been in the list a moment.
 */
import { PLACEHOLDER, SETTINGS_PAGES, POWER_COMMANDS, suggest, appsByUse, openedNow } from './command-list.js';
import { registerCoreStateNamespace, scheduleSave } from '../shared/persist.js';
import { activatePanelPlugin, getActivePanelPluginId, isWindowedPanel, listPanelPlugins } from '../desktop/panel-registry.js';
import { getAppFont, getAppTheme, getThemeColours, listAppFonts, listAppThemes, setAppFont, setAppTheme, setThemeColour } from '../theme/appearance.js';
import { onShortcut } from '../keys/shortcuts.js';
import { showTerminal, terminalAvailable, TERMINAL_PANEL_ID } from '../system/terminal/terminal-panel.js';
import { showFiles, filesAvailable, FILES_PANEL_ID } from '../system/files/files-panel.js';
import { surfaceWindowsHere } from '../desktop/surface-window.js';
import { runScreenshot, screenshotAvailable } from '../desktop/screenshot.js';
import { inShell } from '../desktop/taskbar.js';
import { listMarkup } from './command-bar-view.js';
import { giveKeyboardBack } from '../plugins/plugin-frame-host.js';

// Where the keyboard goes as the bar closes for a panel: Atmos's window to
// the front only for a panel shown in it; one with a window of its own comes
// forward itself, over the other apps, which stay where they are (12 Oct:
// raising the desktop window, which covers the screen, hid them all).
const focusFor = panelId => (isWindowedPanel(panelId) ? 'none' : 'desktop');

const FLASH_MS = 3200;
const DANGER_SEEN_MS = 500;       // a destructive row runs only once it has been in the list this long

const footer = document.getElementById('sidebar-footer');
const brand = footer?.querySelector('.sidebar-footer-brand');
const wordmark = footer?.querySelector('.sidebar-footer-name');

let footerInput = null;  // the taskbar's field (taskbar mode)
let input = null;        // whichever of the two is in use
let listEl = null;
let flashEl = null;
let flashTimer = null;
let rows = [];
let activeIndex = -1;
let railRows = false;  // suggest() says these are a rail (its window draws them so, the best match next to the typing)
let chosenKey = null;    // the row the user chose (↑↓, a click), kept while what's read arrives; not a default
const dangerSince = new Map(); // row key -> when that destructive row first showed
let open = false;
let mode = 'taskbar'; // 'taskbar' (this page's) | 'window' (its own)
let previousFocus = null;
// The `font` list (the installed fonts and the imported ones) and scale's
// choices (Settings → Appearance's, in the Atmos session on Hyprland): read as
// the bar opens, the list repainted when they come.
let fontList = null;
let scaleChoices = null;
let appList = null; // the installed apps (Linux): typed by name, Enter starts one
const readApps = () => window.atmosCore?.apps?.list?.().then(list => { appList = Array.isArray(list) ? list : null; if (open) paint(); }, () => {});
/** The fonts and the scale: for the `atmos` command alone (command-list.js OUTSIDE_COMMANDS). */
function readSettingsLists() {
  return Promise.all([
    listAppFonts().then(list => { fontList = list; }, () => {}),
    window.atmosCore?.display?.get?.().then(reply => {
      scaleChoices = reply?.ok ? { choices: (reply.choices || []).map(choice => ({ percent: choice.percent, label: `${choice.percent}%` })), current: reply.current ?? null } : null;
    }, () => { scaleChoices = null; }),
  ]);
}
// The sound's facts, for `output` and `volume` (sound.cjs), in the Atmos session
// on Linux: read as the bar opens, the last ones standing until the new ones come.
let audio = null;
function readAudio() {
  const tray = window.atmosCore?.tray;
  if (!tray) { audio = null; return Promise.resolve(); }
  audio ??= { outputs: null, volume: null };
  return Promise.all([
    tray.outputs().then(list => { audio = { ...audio, outputs: Array.isArray(list) ? list : [] }; if (open) paint(); }, () => { audio = { ...audio, outputs: [] }; if (open) paint(); }),
    tray.volume().then(value => { audio = { ...audio, volume: value || null }; if (open) paint(); }, () => {}),
  ]);
}
let status = null;       // { text, heldFor }: a destructive row waiting for another Enter

const settingsMenu = () => import('../settings/settings-menu.js');

// The bar's own window (mode 'window'): what's typed there arrives here
// (shell-link 'bar-input') and is kept in this stand-in for the field; what
// this page puts in the field is sent back, and taken there only if nothing
// has been typed since (`rev`, the window's count of its own edits).
const link = inShell ? window.atmosCore?.shellLink || null : null;
const remote = {
  value: '', selectionStart: 0, selectionEnd: 0, rev: 0,
  focus() {}, blur() {}, setAttribute() {},
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
};
const caretOf = field => Math.max(0, Math.min(field.selectionEnd ?? field.value.length, field.value.length));
/** What this page put in the field, to the bar's window. */
function sendValue() {
  if (mode === 'window' && open) link?.send('bar', { type: 'value', value: remote.value, caret: caretOf(remote), base: remote.rev });
}

// The apps opened from the launcher, latest first: Enter on nothing typed opens the last one.
const launcherState = registerCoreStateNamespace('launcher', { version: 1, defaults: { recentApps: [] } });

function panels() {
  return appsByUse(listPanelPlugins().map(panel => ({ id: panel.id, label: panel.label || panel.id, icon: panel.icon || '' })), launcherState.recentApps);
}

function wire(element) {
  element.type = 'text';
  element.autocomplete = 'off';
  element.spellcheck = false;
  element.placeholder = PLACEHOLDER;
  element.setAttribute('aria-label', 'Search apps and commands');
  element.setAttribute('role', 'combobox');
  element.setAttribute('aria-expanded', 'false');
  element.setAttribute('aria-controls', 'command-bar-list');
  element.addEventListener('input', () => typed(element));
  element.addEventListener('keydown', onKeydown);
  // Focus going anywhere else (a click on the page, another window) closes it.
  element.addEventListener('blur', () => setTimeout(() => {
    if (!open || document.activeElement === input || listEl?.contains(document.activeElement)) return;
    closeBar({ restoreFocus: false });
  }, 0));
  return element;
}

/** Something typed in the field (`element`: the page's, or the bar window's stand-in). */
function typed(element) {
  activeIndex = 0;
  chosenKey = null;
  status = null;
  paint();
}

function ensureFooterInput() {
  if (footerInput || !brand) return footerInput;
  footerInput = wire(document.createElement('input'));
  footerInput.className = 'sidebar-command-input';
  footerInput.id = 'sidebar-command-input';
  brand.append(footerInput);
  return footerInput;
}

/**
 * Where the list goes: above the taskbar.
 */
function position() {
  if (mode === 'window' || !listEl) return;
  const rect = footer.getBoundingClientRect();
  // Above the taskbar, from its left, opening upwards.
  Object.assign(listEl.style, { left: '8px', width: `${Math.min(720, innerWidth - 16)}px`, top: '', bottom: `${innerHeight - rect.top}px`, maxHeight: '' });
}

function actionable() {
  return rows.map((row, index) => (row.enter ? index : -1)).filter(index => index !== -1);
}

/** Which row is which, as what's read arrives: its title and what it does. */
function rowKey(row) {
  const run = row?.enter?.run;
  return row ? `${row.title}\u0000${run?.target ?? row.enter?.complete ?? ''}` : null;
}

/** Whether a destructive row has been in the list long enough to run (not a double Enter, nor a click on a row just redrawn there). */
function seenLongEnough(row) {
  if (!row?.danger) return true;
  const since = dangerSince.get(rowKey(row));
  return since !== undefined && performance.now() - since >= DANGER_SEEN_MS;
}

/** What the list shows, as data: drawn here (listMarkup) or by the bar's own window. */
const onRail = () => mode === 'window' && railRows && !status;

function listState() {
  return {
    rail: onRail(),
    rows: rows.map(row => ({
      note: row.note, title: row.title, sub: row.sub,
      icon: row.icon, glyph: row.glyph, mark: row.mark, app: !!row.app, more: !!row.more, danger: !!row.danger,
    })),
    activeIndex, status: status ? { text: status.text } : null,
  };
}

/** What suggest() matches a line against, as it is now. */
function facts() {
  return {
    panels: panels(), activePanel: getActivePanelPluginId(), pages: SETTINGS_PAGES,
    power: true, terminal: terminalAvailable(), files: filesAvailable(), screenshot: screenshotAvailable(),
    restack: inShell,
    themes: { list: listAppThemes(), current: getAppTheme() }, colours: getThemeColours(), fonts: { list: fontList, current: getAppFont() }, scale: scaleChoices,
    apps: appList ? { list: appList } : null,
    audio,
  };
}

/** The `wallpaper` command's `target` to the wallpaper (core/system/wallpaper/boot.js); its answer comes in `said` and `now`. */
function tellWallpaper(target) {
  const adjust = /^adjust:([a-z]+):([+-]?\d{1,3})$/.exec(target || '');
  const action = adjust ? 'adjust' : ['choose', 'paste'].includes(target) ? target : 'choose';
  const detail = { action, ...(adjust && { input: adjust[1], amount: adjust[2] }), said: null };
  window.dispatchEvent(new CustomEvent('atmos:wallpaper', { detail }));
  return detail;
}

function paint() {
  if (!open) return;
  const result = suggest(input.value, facts());
  rows = result.rows;
  railRows = !!result.rail;
  // The row the user chose stays chosen as what's read arrives; otherwise the first (typing starts again at the top).
  const choosable = actionable();
  const kept = chosenKey ? rows.findIndex((row, index) => choosable.includes(index) && rowKey(row) === chosenKey) : -1;
  if (kept === -1) chosenKey = null;
  activeIndex = kept !== -1 ? kept : choosable[0] ?? -1;
  // "Press Enter again" is about one row: gone or no longer chosen, so is it.
  if (status?.heldFor && status.heldFor !== rowKey(rows[activeIndex])) status = null;
  // When each destructive row first showed (it runs only once it's been seen).
  const showing = new Set(rows.filter(row => row.danger).map(rowKey));
  for (const key of [...dangerSince.keys()]) if (!showing.has(key)) dangerSince.delete(key);
  for (const key of showing) if (!dangerSince.has(key)) dangerSince.set(key, performance.now());
  if (mode === 'window') {
    link.send('bar', { type: 'list', state: listState() });
    return;
  }
  if (!listEl) {
    listEl = document.createElement('div');
    listEl.id = 'command-bar-list';
    listEl.className = 'command-bar-list';
    listEl.setAttribute('role', 'listbox');
    // Choosing with the mouse keeps the field's focus and caret.
    listEl.addEventListener('mousedown', event => event.preventDefault());
    listEl.addEventListener('click', onListClick);
    // Focus leaving the bar altogether closes it, as from the field.
    listEl.addEventListener('focusout', () => setTimeout(() => {
      if (open && document.activeElement !== input && !listEl?.contains(document.activeElement)) closeBar({ restoreFocus: false });
    }, 0));
    document.body.append(listEl);
  }
  listEl.innerHTML = listMarkup(listState());
  input.setAttribute('aria-expanded', 'true');
  position();
  listEl.querySelector('.command-bar-item.active')?.scrollIntoView({ block: 'nearest' });
}

function fill(text) {
  input.value = text;
  input.setSelectionRange(text.length, text.length);
  sendValue();
  activeIndex = 0;
  chosenKey = null;
  paint();
}

function enter() {
  if (activeIndex === -1) return;
  // A destructive row runs once it has been seen (not on a double Enter).
  if (!seenLongEnough(rows[activeIndex])) { hold(); return; }
  choose(activeIndex, 'enter');
}

/** A destructive row chosen too soon: say so, rather than nothing (while it's the one chosen). */
function hold(how = 'enter') {
  status = { text: how === 'click' ? 'Click it again to do it.' : 'Press Enter again to do it.', heldFor: rowKey(rows[activeIndex]) };
  paint();
}

function choose(index, key) {
  const row = rows[index];
  const step = key === 'tab' ? row?.tab : row?.enter;
  if (!step) return;
  if (step.complete !== undefined) {
    fill(step.complete);
    return;
  }
  if (step.run) run(step.run);
}

/** volume's choice: 'mute' toggles; a level sets it and takes the mute off (there's no icon to say it's still on). */
async function setVolume(target) {
  const tray = window.atmosCore?.tray;
  if (target === 'mute') return tray.toggleMute();
  const value = await tray.setVolume(Number(target));
  return value?.muted ? tray.toggleMute() : value;
}

/** Do one of Atmos's commands. The bar closes first. */
function run({ command, target }) {
  const app = command === 'switch' ? target : command === 'terminal' ? TERMINAL_PANEL_ID : command === 'files' ? FILES_PANEL_ID : null;
  if (app) {
    launcherState.recentApps = openedNow(launcherState.recentApps, app);
    scheduleSave();
  }
  // A sum's answer (sum.js).
  if (command === 'copy') {
    const where = barRect();
    closeBar();
    window.atmosCore?.commandCopy?.(String(target)).then(done => flash(done ? 'Copied' : 'It couldn\u2019t be copied', where), error => flash(error.message, where));
    return;
  }
  if (command === 'wallpaper') {
    // The wallpaper service (core/system/wallpaper/boot.js) listens. Paste
    // reads the clipboard, which wants the page focused: the bar's field
    // had it, so the keyboard isn't handed back first.
    const where = barRect();
    closeBar({ restoreFocus: target !== 'paste' });
    Promise.resolve(tellWallpaper(target).said).then(said => { if (said) flash(said, where); }, () => {});
    return;
  }
  // An installed app: Core starts it (main.js apps:launch; Hyprland, on Hyprland).
  if (command === 'launch') {
    const where = barRect();
    // The app's window takes the keyboard as it opens; till then, where it was.
    closeBar({ restoreFocus: false, focus: 'back' });
    window.atmosCore?.apps?.launch?.(String(target))
      .then(reply => { if (reply && reply.ok === false) flash(reply.error || 'It didn\u2019t start', where); })
      .catch(error => flash(error.message, where));
    return;
  }
  // Settings' own setters: saved as Settings saves them (persist.js, the main process's store).
  // Never without a choice (an Enter on the name lists them: takesArgs).
  if (['theme', 'colour', 'font', 'scale', 'output', 'volume'].includes(command) && !target) return;
  if (command === 'theme') {
    closeBar();
    setAppTheme(String(target));
    return;
  }
  if (command === 'colour') {
    closeBar();
    const [id, hex] = String(target).split(':');
    setThemeColour(id, hex === 'reset' ? null : hex);
    return;
  }
  if (command === 'font') {
    closeBar();
    setAppFont(String(target));
    return;
  }
  if (command === 'scale') {
    const where = barRect();
    closeBar();
    window.atmosCore?.display?.set?.(Number(target))
      .then(reply => { if (reply && reply.ok === false) flash(reply.error || 'That didn\u2019t work', where); })
      .catch(error => flash(error.message, where));
    return;
  }
  // The sound: what it did, said where the bar was (nothing on the taskbar says it now).
  if (command === 'output') {
    const where = barRect();
    closeBar();
    window.atmosCore?.tray?.setOutput?.(target.sink, target.port)
      .then(reply => flash(reply ? `Playing through ${target.label}` : 'That output couldn\u2019t be chosen.', where))
      .catch(error => flash(error.message, where));
    return;
  }
  if (command === 'volume') {
    const where = barRect();
    closeBar();
    setVolume(target)
      .then(value => flash(!value ? 'The volume couldn\u2019t be set.' : value.muted ? 'Muted' : `Volume ${value.percent}%`, where))
      .catch(error => flash(error.message, where));
    return;
  }
  // `power sleep`, or `atmos sleep`.
  const power = command === 'power' ? target : POWER_COMMANDS.some(item => item.name === command) ? command : null;
  if (power) {
    // Said where the bar was if it can't be done (atmos-lock not installed, say).
    const where = barRect();
    closeBar({ restoreFocus: false, focus: 'back' });
    window.atmosCore?.power?.(power)
      .then(reply => { if (reply && !reply.ok) flash(reply.error || 'That didn’t work', where); })
      .catch(error => flash(error.message, where));
    return;
  }
  if (command === 'power') {
    closeBar({ restoreFocus: false, focus: 'back' });
    window.atmosCore?.powerScreen?.().catch(error => console.warn('[commands] power:', error.message));
    return;
  }
  if (command === 'record') {
    // The bar goes first, so it isn't in the video; atmos-record's label says it started.
    const where = barRect();
    closeBar({ restoreFocus: false, focus: 'back' });
    window.atmosCore?.recording?.toggle()
      .then(reply => { if (reply && !reply.ok) flash(reply.error || 'The recorder didn’t start', where); })
      .catch(error => flash(error.message, where));
    return;
  }
  if (command === 'screenshot') {
    // The bar goes first: it would be in the picture.
    closeBar({ restoreFocus: false, focus: 'back' });
    setTimeout(() => { void runScreenshot(target || 'region'); }, 150);
    return;
  }
  if (command === 'terminal') {
    closeBar({ restoreFocus: false, focus: focusFor(TERMINAL_PANEL_ID) });
    showTerminal({ newTab: target === 'new' }).catch(error => console.warn('[commands] terminal:', error.message));
    return;
  }
  if (command === 'files') {
    closeBar({ restoreFocus: false, focus: focusFor(FILES_PANEL_ID) });
    showFiles({ path: target || null }).catch(error => console.warn('[commands] files:', error.message));
    return;
  }
  if (command === 'reload') {
    closeBar({ restoreFocus: false });
    window.atmosCore?.reloadAtmos?.();
    return;
  }
  if (command === 'intro') {
    closeBar({ focus: 'back' });
    void window.atmosCore?.playIntro?.();
    return;
  }
  if (command === 'restack') {
    const where = barRect();
    closeBar({ focus: 'none' });
    Promise.resolve(window.atmosCore?.restackWindows?.()).then(said => flash(typeof said === 'string' ? said : 'Atmos\u2019s windows put right.', where), () => flash('Atmos\u2019s windows couldn\u2019t be put right.', where));
    return;
  }
  if (command === 'sort') {
    const where = barRect();
    closeBar({ focus: 'back' });
    // Seen as it happens: only what can't be is said.
    orderWindows(target).then(done => { if (!done.ok || /already|beside/.test(done.text)) flash(done.text, where); });
    return;
  }
  if (command === 'switch') {
    closeBar({ focus: focusFor(target) });
    try { activatePanelPlugin(target); }
    catch (error) { console.warn('[commands] switch failed:', error.message); }
    return;
  }
  if (command === 'settings' || command === 'plugins') {
    // Settings' own window comes forward itself; else it's drawn in Atmos's.
    closeBar({ restoreFocus: false, focus: surfaceWindowsHere() ? 'none' : 'desktop' });
    settingsMenu()
      .then(menu => (command === 'plugins' ? menu.openPluginManager() : target ? menu.openSettingsPage(target) : menu.openSettingsMenu()))
      .catch(error => console.warn('[commands] settings failed to load:', error.message));
  }
}

/** Where the bar is now (for what's shown after it closes). */
function barRect() {
  if (mode === 'window') return { window: true };
  const rect = footer?.getBoundingClientRect();
  return rect && rect.width ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null;
}

/** What a command said it did, shown for a moment where the bar was. */
function flash(text, rect, ms = FLASH_MS) {
  if (!rect) return;
  // The bar's window shows it (without the keyboard), then goes.
  if (rect.window) { link?.send('bar', { type: 'flash', text: String(text).slice(0, 600), ms }); return; }
  flashEl?.remove();
  clearTimeout(flashTimer);
  flashEl = document.createElement('div');
  flashEl.className = 'command-bar-flash';
  flashEl.setAttribute('role', 'status');
  flashEl.textContent = text;
  Object.assign(flashEl.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  document.body.append(flashEl);
  const shown = flashEl;
  flashTimer = setTimeout(() => {
    shown.classList.add('is-leaving');
    setTimeout(() => shown.remove(), 300);
  }, ms);
}

function onKeydown(event) {
  if (event.isComposing || event.target !== input) return;
  const choosable = actionable();
  const move = step => {
    if (!choosable.length) return;
    const at = choosable.indexOf(activeIndex);
    activeIndex = at === -1 ? choosable[step > 0 ? 0 : choosable.length - 1] : choosable[(at + step + choosable.length) % choosable.length];
    chosenKey = rowKey(rows[activeIndex]);
    paint();
  };
  const handled = () => { event.preventDefault(); event.stopPropagation(); };
  // The rail rises from the typing, the best match first: ↑ is on to the next.
  if (event.key === 'ArrowDown') { handled(); move(onRail() ? -1 : 1); }
  else if (event.key === 'ArrowUp') { handled(); move(onRail() ? 1 : -1); }
  else if (event.key === 'Enter') { handled(); enter(); }
  else if (event.key === 'Tab') {
    handled();
    // Completes what the row says to type; a row with nothing to complete, Tab moves on (Shift+Tab back).
    if (rows[activeIndex]?.tab) choose(activeIndex, 'tab');
    else move(event.shiftKey ? -1 : 1);
  }
  else if (event.key === 'Escape') {
    handled();
      if (input.value) { status = null; fill(''); } else closeBar();
  }
}

/** A row clicked: it runs, a destructive one once it has been there a moment. */
function clicked(index) {
  activeIndex = index;
  chosenKey = rowKey(rows[index]);
  if (!seenLongEnough(rows[index])) { hold('click'); return; }
  choose(index, 'enter');
}

function onListClick(event) {
  const item = event.target.closest('[data-index]');
  if (item) clicked(Number(item.dataset.index));
}

export function isCommandBarOpen() { return open; }

/** Open the bar, with nothing typed. */
export function openCommandBar() {
  if (!open) {
    void readApps();
    readAudio();
    // What the last command said has had its moment.
    clearTimeout(flashTimer);
    flashEl?.remove();
    flashEl = null;
    // In the Atmos session it's always the taskbar's (taskbar.js), or its own window with the shell's windows.
    mode = link ? 'window' : 'taskbar';
    const focused = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    previousFocus = focused;
    if (mode === 'window') {
      input = remote;
      remote.rev = 0;
    } else {
      if (!ensureFooterInput()) return;
      input = footerInput;
      footer.classList.add('is-commanding');
    }
    open = true;
    status = null;
    // Settings covers the workspace: the bar is for going somewhere else (not its own window: that stays, as an app's).
    settingsMenu().then(menu => { if (menu.isSettingsMenuOpen() && !menu.settingsInWindow()) menu.closeSettingsMenu(); }).catch(() => {});
  }
  input.value = '';
  input.focus();
  input.setSelectionRange(0, 0);
  activeIndex = 0;
  chosenKey = null;
  if (mode === 'window') {
    remote.rev = 0;
    link.send('bar', { type: 'open', value: '', caret: 0 });
  }
  paint();
}

/**
 * Close the bar. `restoreFocus`: the keyboard back where it was. With the
 * bar's own window, `focus` says where the keyboard goes as it goes away:
 * 'back' (the window that had it), 'desktop' (a command acting in this
 * window: a panel, Settings) or 'none' (it went elsewhere).
 */
export function closeBar({ restoreFocus = true, focus = restoreFocus ? 'back' : 'desktop' } = {}) {
  if (!open) return;
  if (mode === 'window') link?.send('bar', { type: 'close', focus });
  open = false;
  rows = [];
  status = null;
  chosenKey = null;
  dangerSince.clear();
  listEl?.remove();
  listEl = null;
  input?.setAttribute('aria-expanded', 'false');
  if (input) input.value = '';
  if (mode === 'taskbar') footer?.classList.remove('is-commanding');
  const back = previousFocus;
  previousFocus = null;
  if (restoreFocus && back?.isConnected && typeof back.focus === 'function') {
    back.focus();
    // A frame's own field gets the keyboard back too.
    if (back.tagName === 'IFRAME') giveKeyboardBack(back);
  } else if (document.activeElement === input) input.blur();
}

export function toggleCommandBar() {
  if (open) closeBar(); else openCommandBar();
}

// Alt+\ from anywhere, even while typing (shortcuts.js; keymap.mjs): the
// key types nothing then.
onShortcut('command-bar', () => toggleCommandBar());
// Super tapped alone, in the Atmos session (hyprland.lua, atmos-control launcher): the same.
window.atmosCore?.onLauncher?.(() => toggleCommandBar());

/** The launcher's `sort`, or `order undo`: { ok, text }, once they're there. */
async function orderWindows(target) {
  try { return await window.atmosCore.orderWindows(target === 'undo'); }
  catch (error) { console.warn('[commands] order:', error.message); return { ok: false, text: 'The windows couldn\u2019t be ordered.' }; }
}

/**
 * A line from the `atmos` command (linux/programs/atmos): what's typed, matched as the bar matches it (suggest), and the best
 * row run as Enter runs it, without the bar. Atmos's own commands and installed apps; a row that wants a choice first ("theme" alone) says what it offers instead.
 * Answers { ok, text }: what ran, or why nothing did.
 */
async function runTyped(text) {
  // What the bar reads as it opens, read now (the apps typed by name, the fonts, the scale, the sound).
  await Promise.all([readApps(), readSettingsLists(), readAudio()]);
  const result = suggest(String(text), { ...facts(), outside: true });
  const row = result.rows.find(item => item.enter);
  if (!row) return { ok: false, text: `Nothing matches “${text}”` };
  const step = row.enter;
  if (step.run) {
    if (step.run.command === 'copy') return { ok: true, text: row.title }; // a sum: said, not copied
    if (row.danger) return { ok: false, text: `${row.title}: that one is only done from the launcher` };
    // The wallpaper says whether it changed (core/system/wallpaper/boot.js: what went wrong, or nothing): waited for,
    // so "done" means done.
    if (step.run.command === 'wallpaper') {
      const detail = tellWallpaper(step.run.target);
      const said = await Promise.resolve(detail.said).catch(error => error?.message || 'The wallpaper didn’t change');
      if (said || (detail.action === 'adjust' && !detail.now)) return { ok: false, text: String(said || 'The wallpaper didn’t change') };
      return { ok: true, text: detail.now ? `Wallpaper: ${detail.now}` : `Wallpaper: ${row.title}` };
    }
    if (step.run.command === 'sort') return orderWindows(step.run.target);
    // What's chosen already ("The theme now" beside it in the launcher): nothing to do, and said so.
    if (/^The \w+ now$/.test(row.sub || '')) return { ok: true, text: `${row.title}: already on` };
    run(step.run);
    return { ok: true, text: [row.title, row.sub].filter(Boolean).join(' · ') };
  }
  // It wants a choice: what it offers, so the next try can name one.
  const offers = result.rows.filter(item => item !== row && item.enter?.run).map(item => item.title).slice(0, 20);
  const choices = offers.length ? offers : suggest(`${String(text).trim()} `, { outside: true, themes: { list: listAppThemes(), current: getAppTheme() }, colours: getThemeColours(), fonts: { list: fontList, current: getAppFont() }, scale: scaleChoices, audio, power: true, apps: null, panels: panels() })
    .rows.filter(item => item.enter?.run).map(item => item.title).slice(0, 20);
  return { ok: false, text: choices.length ? `${row.title} needs a choice: ${choices.join(', ')}` : `${row.title} needs more: ${row.sub || 'say what'}` };
}
// A line for the bar from the main process: the `atmos` command's (system/command/command-main.cjs).
window.atmosCore?.onCli?.((id, text) => {
  runTyped(text).then(answer => window.atmosCore.cliReply(id, answer.ok, answer.text),
    error => window.atmosCore.cliReply(id, false, error?.message || 'That didn’t work'));
});
// The bar's own window (mode 'window'): what's typed, pressed and clicked
// there, as the page's own field and list would have it.
link?.onMessage((topic, payload) => {
  if (topic !== 'bar-input' || !open || mode !== 'window') return;
  const event = { shiftKey: payload.shift === true, isComposing: false, target: input, preventDefault() {}, stopPropagation() {} };
  if (payload.type === 'input') {
    remote.value = payload.value;
    remote.setSelectionRange(payload.caret, payload.caret);
    remote.rev = payload.rev;
    typed(remote);
  } else if (payload.type === 'key') {
    onKeydown({ ...event, key: payload.key });
  } else if (payload.type === 'click') {
    const row = rows[payload.index];
    if (row && row.note === undefined) clicked(payload.index);
  } else if (payload.type === 'dismiss') {
    // A click beside the list: closed, the keyboard back where it was.
    closeBar();
  } else if (payload.type === 'blur') {
    // The keyboard went to another window (a click there): it stays there.
    closeBar({ restoreFocus: false, focus: 'none' });
  }
});
window.addEventListener('resize', position);
// The taskbar's Atmos button: what Super does (open, or close).
wordmark?.addEventListener('click', () => { toggleCommandBar(); });
