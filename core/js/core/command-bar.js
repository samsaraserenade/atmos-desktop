/**
 * Atmos's launcher and command bar: apps and commands, by typing what you
 * want (rev/ in front is taken, not needed). Alt+\ (from anywhere: Atmos's
 * page, an extension's frame, a web page in Atmos Browser) opens it; Alt+\
 * or Esc closes it. Where it opens:
 *
 *   panel (the default)  over the bottom bar of the panel you're in, when
 *       the panel says where its bar is (atmos.commands.bar), else as a bar
 *       of Atmos's own along the panel's bottom. The list rises above it,
 *       as wide as the panel.
 *   window    with the shell's windows (the Atmos session on Hyprland), a
 *       window of its own above the taskbar (js/shell/bar.js), over any
 *       app, with the keyboard while it's open (shell-host.cjs showBar,
 *       hideBar). This page keeps the logic; the window has the field and
 *       draws the list (command-bar-view.js) from what it's sent.
 *
 * Commands are Atmos's own and those extensions declare (SDK 1.3), listed
 * by what's showing; what's offered for what's typed is command-list.js.
 * An extension's command runs in its own frame (extension-frame-host.js
 * requestExtensionCommand): what's typed after its name goes to it alone,
 * and what it sends back is cleaned and shown as text. ↑↓ choose, Enter
 * runs (or completes a command that needs more), Tab completes, Esc clears
 * and then closes. Shift+Enter runs an extension's command and goes to its
 * panel; Alt+Enter runs it where you are (runExtensionCommand).
 *
 * A frame can open the bar with text (rev/ typed in a field of its own),
 * and keys typed there before the bar had the keyboard follow while nothing
 * has been typed in the bar. While part of a command's name in the bar came
 * from an extension, the bar chooses no row of another extension for the
 * user (as the default, or by Tab), and in a bar an extension opened or put
 * text in, no destructive row of another's at all: the user picks those
 * themselves (↑↓, a click). What a command answers belongs to the opening it was asked in:
 * an answer arriving after the bar closed, or for what was typed before,
 * never acts on what's there now, and a destructive row runs only once it
 * has been in the list a moment.
 */
import {
  PLACEHOLDER, SETTINGS_PAGES, POWER_COMMANDS, suggest, findRows, cleanSuggestions, cleanResult, cleanOptionValues, parseCommand,
  textFromExtension, ownCommand, choosableForUser as choosableFor, mergeFollow, appsByUse, openedNow,
} from './command-list.js';
import { registerCoreStateNamespace, scheduleSave } from '../persist.js';
import { activatePanelPlugin, getActivePanelPluginId, isWindowedPanel, listPanelPlugins } from './panel-registry.js';
import { getAppFont, getAppTheme, listAppFonts, listAppThemes, setAppFont, setAppTheme } from './appearance.js';
import { onShortcut } from './shortcuts.js';
import { showTerminal, terminalAvailable, TERMINAL_PANEL_ID } from '../../system/terminal/terminal-panel.js';
import { showFiles, filesAvailableNow, FILES_PANEL_ID } from '../../system/files/files-panel.js';
import { surfaceWindowsHere } from './surface-window.js';
import { runScreenshot, screenshotAvailable } from './screenshot.js';
import { inSession, inShell } from './taskbar.js';
import { listMarkup } from './command-bar-view.js';
import {
  commandBarTarget, extensionCommandSources, extensionPanelId, giveKeyboardBack, requestExtensionCommand, runExtensionCommand,
  showExtensionPanel,
} from './extension-frame-host.js';

// Where the keyboard goes as the bar closes for a panel: Atmos's window to
// the front only for a panel shown in it; one with a window of its own comes
// forward itself, over the other apps, which stay where they are (12 Oct:
// raising the desktop window, which covers the screen, hid them all).
const focusFor = panelId => (isWindowedPanel(panelId) ? 'none' : 'desktop');

const BAR_HEIGHT = 54;
const FLASH_MS = 3200;
const FLASH_OVER_FRAME_MS = 1600; // over a frame's own bar, which has the keyboard again
const FOLLOW_MS = 1500;           // keys typed in the frame that opened the bar, before it had the keyboard
const DANGER_SEEN_MS = 500;       // a destructive row runs only once it has been in the list this long

const footer = document.getElementById('sidebar-footer');
const brand = footer?.querySelector('.sidebar-footer-brand');
const wordmark = footer?.querySelector('.sidebar-footer-name');

let footerInput = null;  // the taskbar's field (taskbar mode)
let field = null;        // Atmos's bar over a panel (panel mode)
let fieldInput = null;
let input = null;        // whichever of the two is in use
let listEl = null;
let flashEl = null;
let flashTimer = null;
let rows = [];
let options = [];        // what the extension offers for its command (cleanSuggestions)
let activeIndex = -1;
let railRows = false;  // suggest() says these are a rail (its window draws them so, the best match next to the typing)
let chosenKey = null;    // the row the user chose (↑↓, a click), kept while answers arrive; not a default
let choiceLost = false;  // the row they chose isn't in the latest answer
const dangerSince = new Map(); // row key -> when that destructive row first showed
let open = false;
let session = 0;         // each opening; what's answered for an earlier one is dropped
let mode = 'panel'; // 'panel' | 'taskbar' (the session's taskbar) | 'window' (its own)
let previousFocus = null;
let opener = null;       // the frame that opened it with text: { iframe, extension, at, text }
let typedBy = null;      // { extension, text }: what's in the bar came from this extension (its start, and the command's name in it)
// Whether the power commands are listed: the main process says, once (the Atmos session on Linux).
let powerCommands = false;
window.atmosCore?.powerAvailable?.().then(on => { powerCommands = on === true; }, () => {});
// rev/font's list (the installed fonts and the imported ones) and rev/scale's
// choices (Settings → Appearance's, in the Atmos session on Hyprland): read as
// the bar opens, the list repainted when they come.
let fontList = null;
let scaleChoices = null;
let appList = null; // the installed apps (Linux): typed by name, Enter starts one
function readSettingsLists() {
  window.atmosCore?.apps?.list?.().then(list => { appList = Array.isArray(list) ? list : null; if (open) paint(); }, () => {});
  listAppFonts().then(list => { fontList = list; if (open) paint(); }, () => {});
  window.atmosCore?.display?.get?.().then(reply => {
    scaleChoices = reply?.ok ? { choices: (reply.choices || []).map(choice => ({ percent: choice.percent, label: `${choice.percent}%` })), current: reply.current ?? null } : null;
    if (open) paint();
  }, () => { scaleChoices = null; });
}
// rev/output's and rev/volume's facts (session-tray.cjs), in the Atmos session
// on Linux: read as the bar opens, the last ones standing until the new ones come.
let audio = null;
function readAudio() {
  const tray = window.atmosCore?.tray;
  if (!powerCommands || !tray) { audio = null; return; }
  audio ??= { outputs: null, volume: null };
  tray.outputs().then(list => { audio = { ...audio, outputs: Array.isArray(list) ? list : [] }; if (open) paint(); }, () => { audio = { ...audio, outputs: [] }; if (open) paint(); });
  tray.volume().then(value => { audio = { ...audio, volume: value || null }; if (open) paint(); }, () => {});
}
// rev/find (fast search): the last answer ({ query, rows, matched, capped, problems, hidden } or { query, error }), and what's being asked.
let found = null;
let findTimer = null;
let findSeq = 0;
let findAsked = null;
/** rev/find's question, a moment after typing (the newest only; the main process answers one at a time). */
function scheduleFind(query) {
  if (!query || query === found?.query || query === findAsked) return;
  clearTimeout(findTimer);
  findTimer = setTimeout(async () => {
    const seq = ++findSeq;
    findAsked = query;
    let answer;
    try {
      answer = await window.atmosCore.files.indexSearch(query, { limit: 12 });
    } catch (error) {
      answer = { error: /ENOINDEX/.test(String(error?.message)) ? 'ENOINDEX' : 'EFAIL' };
    }
    if (seq !== findSeq) return;
    // Answered, whether or not it's still wanted (18 Nov: let go only while open, a question still out as the bar
    // closed kept its words "being asked" for good, and the same words next time were never asked again).
    findAsked = null;
    if (!open || answer?.stale) return;
    found = answer?.error ? { query, error: answer.error, rows: found?.rows || [] }
      : { query, rows: findRows(answer.items), matched: answer.matched, capped: answer.capped === true, problems: answer.problems || [], hidden: answer.hidden };
    paint();
  }, 30);
}
let status = null;       // { text, error }
let busy = false;
// An extension's suggestions: the last answer, what's being asked, the
// options the user changed (sent back with each ask and the run), and
// options a frame preset for its own command.
let fetched = null;      // { source, name, args, key, rows, options }
let pendingKey = null;
let fetchTimer = null;
let fetchSeq = 0;        // the newest ask; older answers are dropped
let userOptions = {};
let optionsFor = '';
let presetOptions = null;
let presetSource = null; // whose presets they are: they apply to its commands only
let preferred = null;    // { name, source }: what the text means when two extensions share a name
let currentAsk = null;   // the extension command being typed: { source, name, args }
let enterWhenFresh = false; // Enter came before the answer for what's typed: run its first row then
let enterGo;                // …with the key it was: true Shift+Enter (and go there), false Alt+Enter (stay here)

const settingsMenu = () => import('./settings-menu.js');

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
  enterWhenFresh = false;
  // Typed over what an extension put there: what's left of it is still
  // its, until no part of a command's name is.
  if (typedBy && !element.value.startsWith(typedBy.text)) {
    const kept = sharedStart(typedBy.text, element.value);
    typedBy = parseCommand(kept).name ? { ...typedBy, text: kept } : null;
  }
  if (status && !status.error) status = null;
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

function ensureField() {
  if (field) return field;
  field = document.createElement('div');
  field.id = 'command-bar-field';
  field.className = 'command-bar-field';
  fieldInput = wire(document.createElement('input'));
  fieldInput.className = 'command-bar-input';
  fieldInput.id = 'command-bar-input';
  field.append(fieldInput);
  return field;
}

/** Atmos's bar over the panel the bar is for: on its own bar, or along its bottom (within the window). */
function placeField() {
  const target = commandBarTarget(previousFocus);
  let box = target.bar;
  if (!box) {
    const left = Math.max(0, target.area.left);
    const bottom = Math.min(target.area.top + target.area.height, innerHeight);
    box = { left, width: Math.min(target.area.left + target.area.width, innerWidth) - left, top: bottom - BAR_HEIGHT, height: BAR_HEIGHT };
  }
  field.classList.toggle('is-own', !target.bar);
  Object.assign(field.style, {
    left: `${Math.round(box.left)}px`, top: `${Math.round(box.top)}px`,
    width: `${Math.round(box.width)}px`, height: `${Math.round(Math.max(36, box.height))}px`,
  });
}

/**
 * Where the list goes: above the field, as wide (below it when the panel's
 * bar is near the top); on the taskbar,
 * above it.
 */
function position() {
  if (mode === 'window' || !listEl) return;
  const tallest = Math.min(420, innerHeight * 0.6);
  if (mode === 'panel') {
    if (field?.isConnected) placeField();
    const rect = field.getBoundingClientRect();
    const above = rect.top, below = innerHeight - rect.bottom;
    const down = above < 200 && below > above;
    listEl.classList.toggle('is-below', down);
    Object.assign(listEl.style, {
      left: `${rect.left}px`, width: `${rect.width}px`,
      top: down ? `${rect.bottom}px` : '', bottom: down ? '' : `${innerHeight - rect.top}px`,
      maxHeight: `${Math.max(120, Math.min(tallest, (down ? below : above) - 8))}px`,
    });
    return;
  }
  const rect = footer.getBoundingClientRect();
  // Above the taskbar, from its left, opening upwards.
  listEl.classList.remove('is-below');
  Object.assign(listEl.style, { left: '8px', width: `${Math.min(720, innerWidth - 16)}px`, top: '', bottom: `${innerHeight - rect.top}px`, maxHeight: '' });
}

function actionable() {
  return rows.map((row, index) => (row.enter ? index : -1)).filter(index => index !== -1);
}

/** Which row is which, across answers: its title, whose it is and what it does. */
function rowKey(row) {
  const run = row?.enter?.run;
  return row ? `${row.title}\u0000${run?.source ?? ''}\u0000${run?.value ?? run?.target ?? row.enter?.complete ?? ''}` : null;
}

/**
 * Whether the bar may choose this row for the user (as the default, or by
 * Tab); ↑↓ and a click choose any. Not another extension's row while a
 * command name an extension typed is in the bar (it could line one up for
 * the user's next Enter), nor another extension's destructive row whoever
 * typed its name, in a bar an extension opened or while text one put there
 * is in it (a bare rev/ handed over, or filled in by a result, just as you
 * were about to type "leave now").
 */
function choosableForUser(row) {
  // command-list.js: also never a row that changes a setting (rev/theme, rev/font…).
  return choosableFor(row, { typedBy, opener });
}

/** Whether a destructive row has been in the list long enough to run (not a double Enter, nor a click on a row just redrawn there). */
function seenLongEnough(row) {
  if (!row?.danger) return true;
  const since = dangerSince.get(rowKey(row));
  return since !== undefined && performance.now() - since >= DANGER_SEEN_MS;
}

/** The common start of two texts. */
function sharedStart(a, b) {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  return a.slice(0, index);
}

/** What a key or click with Shift or Alt asks of an extension's command: go there, stay here, or as it does. */
const goFrom = event => (event?.shiftKey ? true : event?.altKey ? false : undefined);

const optionValue = option => (Object.hasOwn(userOptions, option.id) ? userOptions[option.id] : option.value);

/** What the list shows, as data: drawn here (listMarkup) or by the bar's own window. */
const onRail = () => mode === 'window' && railRows && !status && !options.length;

function listState() {
  return {
    rail: onRail(),
    rows: rows.map(row => ({
      heading: row.heading, note: row.note, title: row.title, hint: row.hint, sub: row.sub, source: row.source,
      action: row.action, icon: row.icon, glyph: row.glyph, mark: row.mark, app: !!row.app, danger: !!row.danger, stale: !!row.stale,
    })),
    activeIndex, status: status ? { text: status.text, error: !!status.error } : null, busy,
    options, userOptions,
  };
}

function paint() {
  if (!open) return;
  const sources = extensionCommandSources(previousFocus);
  const result = suggest(input.value, {
    panels: panels(), activePanel: getActivePanelPluginId(), pages: SETTINGS_PAGES, sources, fetched, prefer: preferred,
    power: powerCommands, terminal: terminalAvailable(), files: filesAvailableNow(), screenshot: powerCommands && screenshotAvailable(),
    restack: inShell,
    themes: { list: listAppThemes(), current: getAppTheme() }, fonts: { list: fontList, current: getAppFont() }, scale: scaleChoices,
    apps: appList ? { list: appList } : null,
    found, audio,
  });
  if (result.parsed.command?.name === 'find' && !result.parsed.command.source) scheduleFind(result.parsed.args.trim());
  // The command a row chose stands while its name does.
  if (preferred && result.parsed.name !== preferred.name) preferred = null;
  rows = result.rows;
  railRows = !!result.rail;
  options = result.options || [];
  currentAsk = result.ask;
  if (result.ask) {
    // Options belong to one command: another resets them. A frame's presets
    // are for its own command only, never another extension's.
    const owner = `${result.ask.source} ${result.ask.name}`;
    if (owner !== optionsFor) {
      optionsFor = owner;
      userOptions = presetOptions && presetSource === result.ask.source ? presetOptions : {};
    }
    presetOptions = null;
    presetSource = null;
    scheduleFetch(result.ask);
  } else {
    optionsFor = '';
  }
  // The row the user chose stays chosen as answers arrive; otherwise the
  // first the bar may choose for them (typing starts again at the top).
  const choosable = actionable();
  const kept = chosenKey ? rows.findIndex((row, index) => choosable.includes(index) && rowKey(row) === chosenKey) : -1;
  choiceLost = !!chosenKey && kept === -1;
  if (choiceLost) chosenKey = null;
  activeIndex = kept !== -1 ? kept : (choosable.find(index => choosableForUser(rows[index])) ?? -1);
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
    // Choosing with the mouse keeps the field's focus and caret (not in an option's own field).
    listEl.addEventListener('mousedown', event => { if (!event.target.closest('select, input')) event.preventDefault(); });
    listEl.addEventListener('click', onListClick);
    listEl.addEventListener('change', onOptionChange);
    listEl.addEventListener('input', onOptionInput);
    listEl.addEventListener('keydown', onOptionKeydown);
    // Focus leaving the bar and its options altogether closes it, as from the field.
    listEl.addEventListener('focusout', () => setTimeout(() => {
      if (open && document.activeElement !== input && !listEl?.contains(document.activeElement)) closeBar({ restoreFocus: false });
    }, 0));
    document.body.append(listEl);
  }
  // An option's own field being typed in keeps its focus and caret through the redraw.
  const editing = listEl.contains(document.activeElement) && document.activeElement.dataset?.option
    ? { id: document.activeElement.dataset.option, start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd }
    : null;
  listEl.innerHTML = listMarkup(listState());
  input.setAttribute('aria-expanded', 'true');
  position();
  listEl.querySelector('.command-bar-item.active')?.scrollIntoView({ block: 'nearest' });
  if (editing) {
    const again = [...listEl.querySelectorAll('input[data-option]')].find(element => element.dataset.option === editing.id);
    if (again) { again.focus(); try { again.setSelectionRange(editing.start, editing.end); } catch { /* not a text field */ } }
  }
}

/**
 * Ask the extension what to list (a moment after typing stops), unless it's
 * what it last answered or is answering. Only the newest ask's answer counts.
 */
function scheduleFetch(ask, { force = false } = {}) {
  const key = JSON.stringify([ask.source, ask.name, ask.args, userOptions]);
  if (!force && (key === fetched?.key || key === pendingKey)) return;
  clearTimeout(fetchTimer);
  const quick = !fetched || fetched.source !== ask.source || fetched.name !== ask.name;
  const mine = session;
  // A new command at once; typing a moment after it stops; a refresh soon (and only one).
  fetchTimer = setTimeout(async () => {
    const seq = ++fetchSeq;
    pendingKey = key;
    let answer;
    try {
      answer = cleanSuggestions(await requestExtensionCommand(ask.source, ask.name, 'suggest', { args: ask.args, options: { ...userOptions } }));
    } catch (error) {
      answer = { rows: [{ note: error?.message || 'It didn’t answer.' }], options: [] };
    }
    if (seq !== fetchSeq || session !== mine || !open) return;
    pendingKey = null;
    fetched = { source: ask.source, name: ask.name, args: ask.args, key, ...answer };
    paint();
    // Enter came before this answer: now that it's for what's typed, its
    // first row (or the one chosen, if it's still there). A destructive row
    // isn't run unseen: it waits for another Enter, and says so.
    if (enterWhenFresh && !awaitingAnswer()) {
      enterWhenFresh = false;
      if (activeIndex === -1 || choiceLost) return;
      if (rows[activeIndex]?.danger) hold();
      else choose(activeIndex, 'enter', enterGo);
    }
  }, force ? 60 : quick ? 0 : 120);
}

/** Whether what's listed for the extension's command isn't yet its answer for what's typed now. */
function awaitingAnswer() {
  return !!currentAsk && (!fetched || fetched.source !== currentAsk.source || fetched.name !== currentAsk.name || fetched.args !== currentAsk.args);
}

function fill(text) {
  input.value = text;
  input.setSelectionRange(text.length, text.length);
  sendValue();
  activeIndex = 0;
  chosenKey = null;
  enterWhenFresh = false;
  if (typedBy && !text.startsWith(typedBy.text)) typedBy = null;
  paint();
}

/** Enter, in the bar or an option's field; `go` from Shift or Alt with it (goFrom). */
function enter(go) {
  // The list still answers what was typed before (or nothing yet): Enter
  // runs the answer for what's typed, once it's in. (Never a later answer:
  // one that only refreshes the list never runs anything.)
  if (awaitingAnswer()) { enterWhenFresh = true; enterGo = go; return; }
  if (activeIndex === -1) return;
  // A destructive row runs once it has been seen (not on a double Enter).
  if (!seenLongEnough(rows[activeIndex])) { hold(); return; }
  choose(activeIndex, 'enter', go);
}

/** A destructive row chosen too soon: say so, rather than nothing (while it's the one chosen). */
function hold(how = 'enter') {
  status = { text: how === 'click' ? 'Click it again to do it.' : 'Press Enter again to do it.', heldFor: rowKey(rows[activeIndex]) };
  paint();
}

function choose(index, key, go) {
  const row = rows[index];
  const step = key === 'tab' ? row?.tab : row?.enter;
  if (!step || busy) return;
  if (step.complete !== undefined) {
    if (step.prefer) preferred = step.prefer;
    fill(step.complete);
    return;
  }
  if (step.run?.source) runExtension(step.run, index, go);
  else if (step.run) run(step.run, go);
}

/** One of an extension's commands, in its frame; what it answers decides what the bar does next. */
async function runExtension({ command, source, args, value }, index, go) {
  const mine = session;
  activeIndex = index;
  chosenKey = rowKey(rows[index]);
  busy = true;
  status = null;
  paint();
  let reply;
  try {
    reply = cleanResult(await runExtensionCommand(source, command, { args: args || '', value: value ?? null, options: { ...userOptions } }, { go }));
  } catch (error) {
    // Closed meanwhile (and maybe opened again): what it says is for a bar that's gone.
    if (!open || session !== mine) return;
    busy = false;
    status = { text: error?.message || 'That didn’t work. Try again.', error: true };
    paint();
    return;
  }
  if (!open || session !== mine) return;
  busy = false;
  if (reply.fill !== null) {
    // A next step, typed by the extension: its options for its own commands,
    // and none of another's chosen for the user.
    const text = textFromExtension(reply.fill).replace(/^rev\//i, '');
    presetOptions = reply.options;
    presetSource = source;
    preferred = ownCommand(parseCommand(text).name, source, extensionCommandSources(previousFocus)) || preferred;
    optionsFor = '';
    fetched = null;
    status = reply.done ? { text: reply.done } : null;
    typedBy = { extension: source, text };
    fill(text);
    return;
  }
  if (reply.keep) {
    status = reply.done ? { text: reply.done } : null;
    fetched = null;
    paint();
    return;
  }
  const where = barRect();
  const back = previousFocus;
  if (go === true) {
    // Shift+Enter: done, so to its panel (the keyboard isn't given back to
    // the one the bar was over: that's going away).
    closeBar({ restoreFocus: false, focus: focusFor(extensionPanelId(source)) });
    showExtensionPanel(source);
    if (reply.done) flash(reply.done, where, FLASH_MS);
    return;
  }
  closeBar();
  if (reply.done) flash(reply.done, where, back?.tagName === 'IFRAME' ? FLASH_OVER_FRAME_MS : FLASH_MS);
}

/** Do one of Atmos's commands. The bar closes first. */
/** rev/volume's choice: 'mute' toggles; a level sets it and takes the mute off (there's no icon to say it's still on). */
async function setVolume(target) {
  const tray = window.atmosCore?.tray;
  if (target === 'mute') return tray.toggleMute();
  const value = await tray.setVolume(Number(target));
  return value?.muted ? tray.toggleMute() : value;
}

function run({ command, target }, go = false) {
  const app = command === 'switch' ? target : command === 'terminal' ? TERMINAL_PANEL_ID : command === 'files' ? FILES_PANEL_ID : null;
  if (app) {
    launcherState.recentApps = openedNow(launcherState.recentApps, app);
    scheduleSave();
  }
  if (command === 'find-open') {
    // A fast search's result, by its index id: checked again by the main process, then opened as Files
    // opens anything (a program never run); Shift+Enter, its folder in Atmos Files with it chosen.
    const where = barRect();
    // What it opens comes forward as it opens (an app's window, Files'); till then, where it was.
    closeBar({ restoreFocus: false, focus: 'back' });
    const id = Number(target);
    window.atmosCore.files.indexOpen(id, { show: go }).then(opened => {
      if (opened?.folder) { void showFiles({ path: opened.folder }); return; }
      if (opened && opened.ok === false) flash(opened.why === 'program' || opened.why === 'script' ? 'That\u2019s a program: Atmos doesn\u2019t run it from here.' : 'No app opens that.', where);
    }, error => flash(/ENOENT/.test(String(error?.message)) ? 'It isn\u2019t there any more.' : 'That couldn\u2019t be opened.', where));
    return;
  }
  if (command === 'wallpaper') {
    // The wallpaper service (core/system/wallpaper/boot.js) listens. Paste
    // reads the clipboard, which wants the page focused: the bar's field
    // had it, so the keyboard isn't handed back first.
    const where = barRect();
    closeBar({ restoreFocus: target !== 'paste' });
    const adjust = /^adjust:([a-z]+):([+-]?\d{1,3})$/.exec(target || '');
    const action = adjust ? 'adjust' : ['choose', 'next', 'paste'].includes(target) ? target : 'choose';
    const detail = adjust ? { action, input: adjust[1], amount: adjust[2], said: null } : { action, said: null };
    window.dispatchEvent(new CustomEvent('atmos:wallpaper', { detail }));
    Promise.resolve(detail.said).then(said => { if (said) flash(said, where); }, () => {});
    return;
  }
  // Settings' own setters: saved as Settings saves them (persist.js, the main process's store).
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
  // Never without a choice (an Enter on the name lists them: takesArgs).
  if (['theme', 'font', 'scale', 'output', 'volume'].includes(command) && !target) return;
  if (command === 'theme') {
    closeBar();
    setAppTheme(String(target));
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
  if (powerCommands && POWER_COMMANDS.some(item => item.name === command)) {
    // Said where the bar was if it can't be done (atmos-lock not installed, say).
    const where = barRect();
    closeBar({ restoreFocus: false, focus: 'back' });
    window.atmosCore?.power?.(command)
      .then(reply => { if (reply && !reply.ok) flash(reply.error || 'That didn’t work', where); })
      .catch(error => flash(error.message, where));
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
    // The bar goes first: slurp's selection is drawn over what's on screen.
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
  if (command === 'switch') {
    closeBar({ focus: focusFor(target) });
    try { activatePanelPlugin(target); }
    catch (error) { console.warn('[commands] switch failed:', error.message); }
    return;
  }
  if (command === 'settings' || command === 'extensions') {
    // Settings' own window (step 7b) comes forward itself; else it's drawn in Atmos's.
    closeBar({ restoreFocus: false, focus: surfaceWindowsHere() ? 'none' : 'desktop' });
    settingsMenu()
      .then(menu => (command === 'extensions' ? menu.openExtensionManager() : target ? menu.openSettingsPage(target) : menu.openSettingsMenu()))
      .catch(error => console.warn('[commands] settings failed to load:', error.message));
  }
}

/** Where the bar is now (for what's shown after it closes). */
function barRect() {
  if (mode === 'window') return { window: true };
  const rect = (mode === 'panel' ? field : footer)?.getBoundingClientRect();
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
  // ↑↓ reach every row; Tab only those the bar may choose for the user.
  const move = (step, among = choosable) => {
    if (!among.length) return;
    const at = among.indexOf(activeIndex);
    activeIndex = at === -1 ? among[step > 0 ? 0 : among.length - 1] : among[(at + step + among.length) % among.length];
    chosenKey = rowKey(rows[activeIndex]);
    paint();
  };
  const handled = () => { event.preventDefault(); event.stopPropagation(); };
  // The rail rises from the typing, the best match first: ↑ is on to the next.
  if (event.key === 'ArrowDown') { handled(); move(onRail() ? -1 : 1); }
  else if (event.key === 'ArrowUp') { handled(); move(onRail() ? 1 : -1); }
  else if (event.key === 'Enter') { handled(); enter(goFrom(event)); }
  else if (event.key === 'Tab') {
    handled();
    // Completes what the row says to type; a row with nothing to complete, Tab moves on (Shift+Tab back).
    if (rows[activeIndex]?.tab) choose(activeIndex, 'tab');
    else move(event.shiftKey ? -1 : 1, choosable.filter(index => choosableForUser(rows[index])));
  }
  else if (event.key === 'Escape') {
    handled();
    enterWhenFresh = false;
    if (input.value) { status = null; fill(''); } else closeBar();
  }
}

function onListClick(event) {
  const chip = event.target.closest('button[data-option]');
  if (chip) {
    const id = chip.dataset.option;
    const option = options.find(item => item.id === id);
    if (option?.type === 'toggle') userOptions = { ...userOptions, [id]: optionValue(option) !== true };
    else if (option) userOptions = { ...userOptions, [id]: chip.dataset.value };
    input.focus();
    paint();
    return;
  }
  // A row clicked runs as it's shown (an answer for what was typed before,
  // too: it's the one seen), a destructive one once it has been there a moment.
  const item = event.target.closest('[data-index]');
  if (item) {
    const index = Number(item.dataset.index);
    activeIndex = index;
    chosenKey = rowKey(rows[index]);
    if (!seenLongEnough(rows[index])) { hold('click'); return; }
    choose(index, 'enter', goFrom(event));
  }
}

function onOptionChange(event) {
  const id = event.target.dataset?.option;
  if (!id || event.target.tagName !== 'SELECT') return;
  userOptions = { ...userOptions, [id]: event.target.value };
  input.focus();
  paint();
}

function onOptionInput(event) {
  const id = event.target.dataset?.option;
  if (!id || event.target.tagName !== 'INPUT') return;
  userOptions = { ...userOptions, [id]: event.target.value.slice(0, 200) };
  event.target.size = Math.max(6, event.target.value.length);
  // Asked again once typing stops; the field keeps its focus through the redraw.
  if (currentAsk) scheduleFetch(currentAsk);
}

/** In an option's own field: Enter runs what's chosen, Esc goes back to the bar. */
function onOptionKeydown(event) {
  if (!event.target.dataset?.option || event.target.tagName !== 'INPUT') return;
  if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); enter(goFrom(event)); }
  else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); input.focus(); }
}

export function isCommandBarOpen() { return open; }

/**
 * Open the bar with `text`. `from` is where the keyboard was (an extension's
 * frame that asked, say), which decides the panel it's for; `options`, a
 * frame's preset option values, for `source`'s commands only.
 */
export function openCommandBar(text = '', { from = null, options: preset = null, source = null } = {}) {
  if (!open) {
    readSettingsLists();
    readAudio();
    // What the last command said has had its moment.
    clearTimeout(flashTimer);
    flashEl?.remove();
    flashEl = null;
    // In the Atmos session it's always the taskbar's (taskbar.js), or its own window with the shell's windows.
    mode = link ? 'window' : inSession ? 'taskbar' : 'panel';
    const focused = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    previousFocus = from || focused;
    if (mode === 'window') {
      input = remote;
      remote.rev = 0;
    } else if (mode === 'taskbar') {
      if (!ensureFooterInput()) return;
      input = footerInput;
      footer.classList.add('is-commanding');
    } else {
      document.body.append(ensureField());
      input = fieldInput;
      placeField();
    }
    open = true;
    session += 1;
    status = null;
    fetched = null;
    userOptions = {};
    optionsFor = '';
    // Settings covers the workspace: the bar is for going somewhere else (not its own window, 7b: that stays, as an app's).
    settingsMenu().then(menu => { if (menu.isSettingsMenuOpen() && !menu.settingsInWindow()) menu.closeSettingsMenu(); }).catch(() => {});
  }
  presetOptions = preset && Object.keys(preset).length ? cleanOptionValues(preset) : null;
  presetSource = presetOptions ? source : null;
  preferred = source ? ownCommand(parseCommand(text).name, source, extensionCommandSources(previousFocus)) : null;
  typedBy = source ? { extension: source, text } : null;
  opener = source && from ? { iframe: from, extension: source, at: performance.now(), text } : null;
  enterWhenFresh = false;
  input.value = text;
  input.focus();
  input.setSelectionRange(text.length, text.length);
  activeIndex = 0;
  chosenKey = null;
  if (mode === 'window') {
    remote.rev = 0;
    link.send('bar', { type: 'open', value: text, caret: text.length });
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
  busy = false;
  rows = [];
  options = [];
  status = null;
  clearTimeout(fetchTimer);
  clearTimeout(findTimer); // rev/find's question not yet sent: nobody's left to read its answer
  pendingKey = null;
  currentAsk = null;
  opener = null;
  typedBy = null;
  preferred = null;
  presetOptions = null;
  presetSource = null;
  enterWhenFresh = false;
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
    // A frame's own field (where rev/ was typed) gets the keyboard back too.
    if (back.tagName === 'IFRAME') giveKeyboardBack(back);
  } else if (document.activeElement === input) input.blur();
  // Atmos's bar over the panel goes once nothing needs its place (a flash may).
  if (mode === 'panel') field?.remove();
}

export function toggleCommandBar() {
  if (open) closeBar(); else openCommandBar();
}

// Alt+\ from anywhere, even while typing (shortcuts.js; keymap.mjs): the
// key types nothing then.
onShortcut('command-bar', () => toggleCommandBar());
// Super tapped alone, in the Atmos session (hyprland.lua, atmos-control launcher): the same.
window.atmosCore?.onLauncher?.(() => toggleCommandBar());

/**
 * A line from the `atmos` command (linux/atmos): what's typed, matched as the bar matches it (suggest), and the best
 * row run as Enter runs it, without the bar. Atmos's own commands and installed apps; not extensions' commands (they
 * answer in the bar), and a row that wants a choice first ("theme" alone) says what it offers instead.
 * Answers { ok, text }: what ran, or why nothing did.
 */
async function runTyped(text, { allow = null } = {}) {
  // What the bar reads as it opens, read now (the apps typed by name, the fonts, the scale, the sound).
  readSettingsLists();
  readAudio();
  if (!appList) appList = await window.atmosCore?.apps?.list?.().then(list => (Array.isArray(list) ? list : null), () => null) ?? null;
  if (!fontList) fontList = await listAppFonts().catch(() => null);
  const result = suggest(String(text).replace(/^rev\//i, ''), {
    panels: panels(), activePanel: getActivePanelPluginId(), pages: SETTINGS_PAGES, sources: [], fetched: null, prefer: null,
    power: powerCommands, terminal: terminalAvailable(), files: filesAvailableNow(), screenshot: powerCommands && screenshotAvailable(),
    restack: inShell,
    themes: { list: listAppThemes(), current: getAppTheme() }, fonts: { list: fontList, current: getAppFont() }, scale: scaleChoices,
    apps: appList ? { list: appList } : null,
    found: null, audio,
  });
  const row = result.rows.find(item => item.enter);
  if (!row) return { ok: false, text: `Nothing matches “${text}”` };
  const step = row.enter;
  if (step.run && !step.run.source) {
    if (allow && !allow.includes(step.run.command)) return { ok: false, text: `${row.title}: that isn’t something it may do for you` };
    if (row.danger) return { ok: false, text: `${row.title}: that one is only done from the launcher` };
    // The wallpaper says whether it changed (core/system/wallpaper/boot.js: what went wrong, or nothing): waited for,
    // so "done" means done.
    if (step.run.command === 'wallpaper') {
      const adjust = /^adjust:([a-z]+):([+-]?\d{1,3})$/.exec(step.run.target || '');
      const action = adjust ? 'adjust' : ['choose', 'next', 'paste'].includes(step.run.target) ? step.run.target : 'choose';
      const detail = adjust ? { action, input: adjust[1], amount: adjust[2], said: null } : { action, said: null };
      window.dispatchEvent(new CustomEvent('atmos:wallpaper', { detail }));
      const said = await Promise.resolve(detail.said).catch(error => error?.message || 'The wallpaper didn’t change');
      return said ? { ok: false, text: String(said) } : { ok: true, text: detail.now ? `Wallpaper: ${detail.now}` : action === 'next' ? 'The next wallpaper' : row.title.replace(/^Wallpaper: /, 'Wallpaper ') };
    }
    run(step.run, undefined);
    return { ok: true, text: [row.title, row.sub].filter(Boolean).join(' · ') };
  }
  if (step.run?.source) return { ok: false, text: `${row.title} is an extension’s command: run it from the launcher` };
  // It wants a choice: what it offers, so the next try can name one.
  const offers = result.rows.filter(item => item !== row && item.enter?.run).map(item => item.title).slice(0, 20);
  const choices = offers.length ? offers : suggest(`${String(text).trim()} `, { themes: { list: listAppThemes(), current: getAppTheme() }, fonts: { list: fontList, current: getAppFont() }, scale: scaleChoices, audio, power: powerCommands, apps: null, panels: panels() })
    .rows.filter(item => item.enter?.run).map(item => item.title).slice(0, 20);
  return { ok: false, text: choices.length ? `${row.title} needs a choice: ${choices.join(', ')}` : `${row.title} needs more: ${row.sub || 'say what'}` };
}
// A line for the bar from the main process (main.js _runTyped): the `atmos` command's (allow: null, the bar's own
// commands), or an extension's atmos.control.run (allow: only what "control" may do).
window.atmosCore?.onCli?.((id, text, allow) => {
  runTyped(text, { allow }).then(answer => window.atmosCore.cliReply(id, answer.ok, answer.text),
    error => window.atmosCore.cliReply(id, false, error?.message || 'That didn’t work'));
});
// rev/ typed into an extension's field (atmos.commands.open, .field): the
// bar takes over there, with the text (what it may then choose is limited:
// choosableForUser).
window.addEventListener('atmos:command-bar-open', event => {
  const { text = '', options: preset = null, from = null, extension = null } = event.detail || {};
  const typed = extension ? textFromExtension(text) : String(text);
  if (open) closeBar({ restoreFocus: false });
  openCommandBar(typed, { from, options: preset, source: extension });
});
// Keys typed in that field before the bar had the keyboard (atmos.commands.field):
// taken for a moment after it opened, while nothing has been typed in the bar.
window.addEventListener('atmos:command-bar-follow', event => {
  const detail = event.detail || {};
  if (!open || !opener || opener.iframe !== detail.from || performance.now() - opener.at > FOLLOW_MS) return;
  // The bar's own window has the field, and what's been typed there: it puts them together (bar.js).
  if (mode === 'window') {
    link.send('bar', { type: 'follow', handed: opener.text, next: textFromExtension(detail.text) });
    detail.accepted = true;
    return;
  }
  // Typed in the field before the keyboard got here, so before anything typed
  // here since: put back in that order (mergeFollow).
  const merged = mergeFollow({ handed: opener.text, value: input.value, next: textFromExtension(detail.text), caret: input.selectionEnd ?? input.value.length });
  if (!merged) return;
  input.value = merged.value;
  opener.text = merged.handed;
  typedBy = { extension: opener.extension, text: merged.handed };
  input.setSelectionRange(merged.caret, merged.caret);
  preferred = ownCommand(parseCommand(merged.value).name, opener.extension, extensionCommandSources(previousFocus)) || preferred;
  activeIndex = 0;
  chosenKey = null;
  detail.accepted = true;
  paint();
});
// The bar's own window (mode 'window'): what's typed, pressed and clicked
// there, as the page's own field and list would have it.
link?.onMessage((topic, payload) => {
  if (topic !== 'bar-input' || !open || mode !== 'window') return;
  const event = { shiftKey: payload.shift === true, altKey: payload.alt === true, isComposing: false, target: input, preventDefault() {}, stopPropagation() {} };
  if (payload.type === 'input') {
    remote.value = payload.value;
    remote.setSelectionRange(payload.caret, payload.caret);
    remote.rev = payload.rev;
    // Keys from an extension's field put together with what was typed here (bar.js mergeFollow).
    if (typeof payload.handed === 'string' && opener) {
      opener.text = payload.handed;
      typedBy = { extension: opener.extension, text: payload.handed };
      preferred = ownCommand(parseCommand(payload.value).name, opener.extension, extensionCommandSources(previousFocus)) || preferred;
    }
    typed(remote);
  } else if (payload.type === 'key') {
    onKeydown({ ...event, key: payload.key });
  } else if (payload.type === 'click') {
    const row = rows[payload.index];
    if (!row || row.heading !== undefined || row.note !== undefined) return;
    activeIndex = payload.index;
    chosenKey = rowKey(rows[payload.index]);
    if (!seenLongEnough(rows[payload.index])) { hold('click'); return; }
    choose(payload.index, 'enter', goFrom(event));
  } else if (payload.type === 'chip') {
    const option = options.find(item => item.id === payload.id);
    if (option?.type === 'toggle') userOptions = { ...userOptions, [payload.id]: optionValue(option) !== true };
    else if (option && payload.value !== null) userOptions = { ...userOptions, [payload.id]: payload.value };
    paint();
  } else if (payload.type === 'option') {
    const option = options.find(item => item.id === payload.id);
    if (!option) return;
    userOptions = { ...userOptions, [payload.id]: payload.value.slice(0, 200) };
    // A choice drawn again at once; a field typed in, asked again once typing stops.
    if (option.type === 'select') paint();
    else if (currentAsk) scheduleFetch(currentAsk);
  } else if (payload.type === 'option-key') {
    if (payload.key === 'Enter') enter(goFrom(event));
  } else if (payload.type === 'dismiss') {
    // A click beside the list: closed, the keyboard back where it was.
    closeBar();
  } else if (payload.type === 'blur') {
    // The keyboard went to another window (a click there): it stays there.
    closeBar({ restoreFocus: false, focus: 'none' });
  }
});
// An extension's suggestions changed (atmos.commands.refresh), or it began
// handling a command (its background frame started): ask again about what's typed.
window.addEventListener('atmos:command-bar-refresh', event => {
  if (!open || !currentAsk || currentAsk.source !== event.detail?.extension) return;
  scheduleFetch(currentAsk, { force: true });
});
// A panel's bar moved (atmos.commands.bar): the field and list follow.
window.addEventListener('atmos:command-bar-moved', () => { if (open) position(); });
window.addEventListener('resize', position);
// The taskbar's Atmos button: what Super does (open, or close).
wordmark?.addEventListener('click', () => { if (inSession) toggleCommandBar(); });
