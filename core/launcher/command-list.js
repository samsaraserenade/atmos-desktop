/**
 * rev/ commands: what Atmos's command bar (command-bar.js) offers for what's
 * typed. Pure: parsing, matching and cleaning what plugins send, so it can
 * be tested on its own.
 *
 * In Atmos's own bar everything typed is a command, so the prefix is
 * optional ("theme light"); a message bar that also takes commands
 * (Matrix Chat's) needs it to tell the two apart ("rev/theme light").
 * After a command's name, "/" and a space are the same: rev/theme/light.
 *
 * Commands are Atmos's own (CORE_COMMANDS) and those plugins declare in
 * "contributes.commands" (SDK 1.3), all listed, by what's showing: the
 * panel the bar is for, other panels, Atmos's own, then
 * plugins with nothing showing (by name), each under a heading. Nothing
 * typed lists the apps alone; "rev/" or "/" alone, those commands.
 */
import { cleanOptionValues, OPTION_ID } from './option-values.js';
import { ICON_DATA } from '../shared/icons.js';
import { sumAnswer } from './sum.js';

export const PREFIX = 'rev/';

/** What the empty field says. */
export const PLACEHOLDER = 'Search apps and commands';

/** Atmos's own commands, in the order the bar lists them. */
export const CORE_COMMANDS = Object.freeze([
  { name: 'settings', label: 'Settings', glyph: 'settings', args: 'page', about: 'Open Settings, or one of its pages', optionalArgs: true },
  { name: 'plugins', label: 'Plugins', glyph: 'plugins', about: 'Install, update and remove plugins', aliases: ['extensions'] },
  // These change a setting (Settings' own setters, saved as Settings saves
  // them): `settings` rows are never chosen for you from a plugin's text
  // or in a bar a plugin opened (choosableForUser).
  // Enter on a name lists its choices (takesArgs): nothing changes without one.
  { name: 'theme', label: 'Theme', glyph: 'theme', args: 'theme|dark|light', about: 'Switch the theme', takesArgs: true, settings: true },
  { name: 'colour', label: 'Colour', glyph: 'colour', args: 'positive efeff2', about: 'Positive, negative or accent, then a colour like efeff2, or reset', takesArgs: true, settings: true, aliases: ['color', 'colours', 'colors'] },
  { name: 'font', label: 'Font', glyph: 'font', args: 'font', about: 'Switch the font (type part of its name)', takesArgs: true, settings: true },
  { name: 'wallpaper', label: 'Wallpaper', glyph: 'image', args: 'next|choose|paste|blur 20…', about: 'Choose a wallpaper, the next one in its folder, or paste one; or adjust it (blur, brightness…)', optionalArgs: true, settings: true },
].map(Object.freeze));

/**
 * Power: the Ctrl+Alt+Delete screen (pages/leave.js; where the shell's windows are, to draw it), which has lock,
 * sleep, restart, shut down and log out on it. The launcher lists it alone, found by any of their names
 * (31 Dec 2026: each had a row of its own, beside it), and they're inside it: `power sleep`. Those that end what
 * you're doing are red, and never run by an Enter pressed before they could be read (command-bar.js seenLongEnough).
 */
const POWER_INSIDE = Object.freeze([
  { id: 'lock', label: 'Lock', about: 'Super+L', glyph: 'lock' },
  { id: 'sleep', label: 'Sleep', about: 'Locked, and quick to wake', glyph: 'sleep', also: 'suspend' },
  { id: 'reboot', label: 'Restart', about: 'Restart the computer', glyph: 'restart', also: 'reboot', danger: true },
  { id: 'shutdown', label: 'Shut down', about: 'Turn the computer off', glyph: 'leave', also: 'shutdown poweroff off', danger: true },
  { id: 'logout', label: 'Log out', about: 'Back to the login screen', glyph: 'logout', also: 'logout', danger: true },
].map(Object.freeze));
const POWER_COMMAND = Object.freeze({ name: 'power', label: 'Power', glyph: 'leave', about: 'Lock, sleep, restart, shut down or log out (Ctrl+Alt+Delete)', optionalArgs: true, aliases: ['lock', 'sleep', 'suspend', 'logout', 'log-out', 'reboot', 'restart', 'shutdown', 'poweroff', 'power-off'] });

/** `atmos lock` and `atmos sleep`, for scripts and keybinds: done at once (power.cjs), and never listed in the launcher (`suggest`'s `outside`). */
export const POWER_COMMANDS = Object.freeze([
  { name: 'lock', label: 'Lock the screen', about: 'Lock the screen (Super+L)' },
  { name: 'sleep', label: 'Sleep', about: 'Lock the screen and put the computer to sleep', aliases: ['suspend'] },
].map(Object.freeze));

/** `atmos reload`, the same way: for working on Atmos (Ctrl+R on the desktop does it too). In the launcher it was one slip from Restart. */
const RELOAD_COMMAND = Object.freeze({ name: 'reload', label: 'Reload Atmos', about: 'Reload Atmos' });

/** `atmos switch sable`, the same way. In the launcher an app's name alone does it. */
const SWITCH_COMMAND = Object.freeze({ name: 'switch', label: 'Switch to an app', args: 'app', about: 'Show another app', takesArgs: true });

/** What the bar shows with nothing typed: commands, and an app Atmos comes with by its panel; those of them that are here (power only in the Atmos session). */
const AT_REST = Object.freeze(['terminal', 'files', 'device-monitor', 'settings', 'power']);

/** rev/terminal: Atmos's Terminal panel, listed only where it is (Linux; `suggest`'s `terminal`). */
const TERMINAL_COMMAND = Object.freeze({ name: 'terminal', noInside: true, label: 'Terminal', glyph: 'terminal', args: 'new', about: 'Open the terminal, or a new tab in it', optionalArgs: true });

/** rev/files: Atmos Files, listed only where it is (Linux; `suggest`'s `files`); a folder's path opens a tab there. */
const FILES_COMMAND = Object.freeze({ name: 'files', noInside: true, label: 'Files', glyph: 'folder', args: 'folder', about: 'Open Atmos Files, or a folder in it', optionalArgs: true });

/**
 * rev/find: fast search (the file index): files in your home by name, as
 * Files' search box finds them (files:index-search, every result checked by
 * the main process); Enter opens one (checked again, files:index-open),
 * Shift+Enter shows it in its folder. Listed where Atmos Files is.
 */
const FIND_COMMAND = Object.freeze({ name: 'find', label: 'Find files', glyph: 'search', args: 'name', about: 'Find files in your home by name (ext:png, in:Music, -draft…)', takesArgs: true, aliases: ['locate'] });

const INTRO_COMMAND = Object.freeze({ name: 'intro', label: 'Preview the shutdown animation', glyph: 'play', about: 'Play it, and come back' });
/**
 * rev/restack: Atmos's windows put right (main.js shell:restack), with the
 * shell's windows (`suggest`'s `restack`): re-stacked, back on the screen,
 * nothing held, so a stuck window never needs a log-out.
 */
const RESTACK_COMMAND = Object.freeze({ name: 'restack', label: 'Put Atmos\u2019s windows right', glyph: 'windows', about: 'Put Atmos\u2019s windows right: on top as they should be, back on the screen, nothing stuck', aliases: ['reset-windows'] });

/** sort (order until 31 Dec 2026, and still): your windows side by side, none over another, and `sort undo` back (main.js shell:order-windows), with the shell's windows. */
const ORDER_COMMAND = Object.freeze({ name: 'sort', label: 'Sort Windows', glyph: 'sort', args: 'undo', about: 'Put your windows side by side, none over another (Super+S)', aliases: ['order'], optionalArgs: true });
const ORDER_CHOICES = Object.freeze([
  { id: 'windows', label: 'Sort Windows', about: ORDER_COMMAND.about },
  { id: 'undo', label: 'Undo Sort Windows', about: 'Put them back where they were' },
].map(Object.freeze));

/** rev/record: the screen recorder (linux/programs/atmos-record), in the Atmos session on Linux, as rev/screenshot is. */
const RECORD_COMMAND = Object.freeze({ name: 'record', label: 'Record the screen', glyph: 'video', about: 'Start or stop recording the screen (Super+Shift+R)', aliases: ['recording', 'video'] });
/** rev/screenshot: the snipping tool, in the Atmos session on Linux (`suggest`'s `screenshot`). */
const SCREENSHOT_COMMAND = Object.freeze({ name: 'screenshot', label: 'Screenshot', glyph: 'camera', args: 'region|window|screen', about: 'Take a screenshot (Super+Shift+S)', optionalArgs: true, aliases: ['snip'] });
const SCREENSHOT_MODES = Object.freeze([
  { id: 'region', glyph: 'region', label: 'Region', about: 'Drag an area, or click a window' },
  { id: 'window', glyph: 'window', label: 'Window', about: 'Click a window' },
  { id: 'screen', glyph: 'monitor', label: 'Screen', about: 'The whole screen' },
].map(Object.freeze));

/** What `rev/wallpaper <what>` does; on its own, Enter chooses (the picker). */
const WALLPAPER_ACTIONS = Object.freeze([
  { id: 'choose', glyph: 'image', label: 'Choose', about: 'Pick an image file' },
  { id: 'next', glyph: 'next', label: 'Next', about: 'The next image in the current wallpaper\u2019s folder' },
  { id: 'paste', glyph: 'paste', label: 'Paste', about: 'Use the image you copied' },
].map(Object.freeze));

/** `wallpaper blur 30`: its adjustments (core/system/wallpaper/adjustments.js says each, which the wallpaper keeps
 * within), by the name Settings shows; a number, or +/- that much from where it is. */
const WALLPAPER_ADJUSTMENTS = Object.freeze([
  ['blur', 'Blur', '0–50px'], ['saturation', 'Saturation', '0–200%'],
  ['brightness', 'Brightness', '10–100%'], ['hue', 'Hue', '−180–180°'],
].map(([id, label, range]) => Object.freeze({ id, label, range })));

/** rev/scale: the display scale, where Settings → Desktop sets it (the Atmos session on Hyprland; `suggest`'s `scale`). */
const SCALE_COMMAND = Object.freeze({ name: 'scale', label: 'Display scale', glyph: 'monitor', args: '125|150…', about: 'Set the display scale (Settings → Desktop)', takesArgs: true, settings: true });

/**
 * rev/output and rev/volume: the system's sound, in the launcher (3 Nov 2026:
 * there's no volume on the taskbar), where it can be set (the Atmos session on
 * Linux; `suggest`'s `audio`). Both change a setting, so a plugin can't
 * line one up for your next Enter (choosableForUser).
 */
const OUTPUT_COMMAND = Object.freeze({ name: 'output', label: 'Sound output', glyph: 'volume2', args: 'device', about: 'Play sound through another device (speakers, headphones\u2026)', takesArgs: true, settings: true, aliases: ['audio', 'sound'] });
const VOLUME_COMMAND = Object.freeze({ name: 'volume', label: 'Volume', glyph: 'volume2', args: '0-100|mute', about: 'Set the volume, or mute it', takesArgs: true, settings: true });
/** What rev/volume offers before you type a level: quietest first, so nothing gets loud by a second Enter. */
const VOLUME_LEVELS = Object.freeze([25, 50, 75, 100]);

/** How many fonts rev/font lists at once: type more of a name for the rest. */
export const FONT_ROWS = 12;
/** How many installed apps a name lists at once. */
const APP_ROWS = 8;

/**
 * Whether a word that's about a thing, not its name, is meant by `text`: from three letters, one that starts so; with
 * fewer, only that word (tv). "br" is Browser, not VLC for its "broadcast" nor Wallpaper for its "brightness".
 */
const saysSo = text => word => (text.length >= 3 ? word.startsWith(text) : word === text);

/**
 * Installed apps (desktop-entries.cjs) for what's typed: { starts, words },
 * those whose name starts with it, then those with a word of the name, the
 * generic name or a keyword that does. `apps`: { list: [{ id, name,
 * generic, keywords, icon }] } or null (not Linux, or not read yet).
 */
function appMatches(query, apps) {
  const text = lower(query).trim();
  if (!apps?.list || text.length < 2) return { starts: [], words: [] };
  const starts = [], others = [];
  const about = saysSo(text);
  for (const app of apps.list) {
    const name = lower(app.name);
    if (name.startsWith(text)) starts.push(app);
    else if (words(app.name).some(word => word.startsWith(text)) || [...words(app.generic), ...(app.keywords || []).flatMap(words)].some(about) || name.includes(` ${text}`) || wordsMatch(text, text.length >= 3 ? [app.name, app.generic] : [app.name])) others.push(app);
  }
  return { starts, words: others };
}

function appRow(app) {
  return {
    title: app.name, sub: app.generic || '', action: 'Open', app: true,
    ...(typeof app.icon === 'string' && ICON_DATA.test(app.icon) ? { icon: app.icon } : { glyph: 'window' }),
    // Started by Core only (apps:launch); never chosen for you from a plugin's text.
    enter: runs('launch', app.id), tab: null, launch: true,
  };
}

/**
 * Whether the bar may choose `row` for the user (the default row, or by
 * Tab); ↑↓ and a click choose any. `typedBy`: { plugin, text } when text
 * a plugin put there is in the bar; `opener`: { plugin } when a
 * plugin opened it. Never then: another plugin's row while a command
 * name it typed is in the bar; a destructive row; and a row that changes a
 * setting (rev/theme, rev/colour, rev/font, rev/scale, rev/wallpaper, rev/output, rev/volume), so a plugin
 * can't line one up for your next Enter; nor a row found only by its words
 * ("next" in what Wallpaper says it does): that's no command it named.
 */
export function choosableForUser(row, { typedBy = null, opener = null } = {}) {
  if (typedBy && parseCommand(typedBy.text).name && fromAnotherPlugin(row, typedBy.extension)) return false;
  if (row?.danger && [opener, typedBy].some(by => by && fromAnotherPlugin(row, by.extension))) return false;
  if ((row?.settings || row?.launch || row?.loose) && (opener || typedBy)) return false;
  return true;
}

/**
 * Settings' pages, as `rev/settings <page>` names them. "Atmos" isn't a page
 * any more: Atmos's version and updates are at the top of the page list,
 * shown by it. Atmos Browser's settings are on its new tab (SETTINGS_ELSEWHERE).
 */
export const SETTINGS_PAGES = Object.freeze([
  { id: 'appearance', label: 'Appearance', glyph: 'brush' },
  { id: 'desktop', label: 'Desktop', glyph: 'window', about: 'The taskbar, windows, glass, the clipboard' },
  { id: 'system', label: 'System', glyph: 'wifi', about: 'Wi-Fi, Bluetooth, power, default apps, storage and this PC' },
  { id: 'devices', label: 'Devices', glyph: 'keyboard', about: 'Audio, monitor, mouse, keyboard and its shortcuts',
    also: 'audio sound output input microphone speakers headphones monitor display screen mouse cursor keyboard layout shortcuts hotkeys' },
  { id: 'extensions', label: 'Plugins', glyph: 'plugins' },
  { id: 'atmos', label: 'Atmos', glyph: 'info', about: 'Its version and updates, at the foot of Settings’ pages' },
].map(Object.freeze));

/** What Settings used to have that's elsewhere now: `rev/settings <name>` says where. */
const SETTINGS_ELSEWHERE = Object.freeze([
  { id: 'browser', label: 'Browser', note: 'Atmos Browser (a plugin of its own, when it’s installed) has its settings on a page of its own, from its menu.' },
].map(Object.freeze));

// Where Atmos's own commands sit among plugins' (see commandList()).
const CORE_RANK = 3;

/** Whether a message bar holds a command (text starting with rev/). */
export function isCommand(text) {
  return /^\s*rev\//i.test(String(text || ''));
}

/**
 * Split "rev/theme/light" (or "theme light", or "/theme light")
 * into { name: 'theme', args: 'light', typingName, command }.
 * typingName is true until something follows the name, while the list of
 * commands is still being narrowed.
 */
export function parseCommand(text, commands = CORE_COMMANDS) {
  const body = String(text || '').trimStart().replace(/^rev\//i, '').replace(/^\//, '');
  const match = /^([^\s/]*)([\s/]+([\s\S]*))?$/.exec(body) || [];
  const name = (match[1] || '').toLowerCase();
  return {
    name,
    args: (match[3] || '').trim(),
    typingName: match[2] === undefined,
    // A command's own name first, then one it's also called (rev/pause: rev/play).
    command: commands.find(item => item.name === name) || commands.find(item => item.aliases?.includes(name)) || null,
  };
}

const lower = value => String(value || '').toLowerCase();

/** Commands whose names start with what's typed. */
function matchCommands(name, commands = CORE_COMMANDS) {
  const query = lower(name);
  return commands.filter(item => item.name.startsWith(query) || item.aliases?.some(alias => alias.startsWith(query)));
}

const words = value => lower(value).split(/[^a-z0-9]+/).filter(Boolean);

/** Whether every word typed starts a word of one of `fields`: "atmos reload", "install plugins". */
function wordsMatch(query, fields) {
  const typed = words(query);
  if (!typed.length) return false;
  const known = fields.flatMap(words);
  return typed.every(word => known.some(other => other.startsWith(word)));
}

/** What a command is found by, past its name. */
const commandWords = item => [item.label, item.about, item.name, ...(item.aliases || [])];

/** What a command is called in the list: its label, or what it says it does, or its name. */
const titleOf = item => item.label || item.about || item.name;

/** Rows that do the same thing, once: a panel and the command that opens it. */
function uniqueRows(rows) {
  const seen = new Set();
  return rows.filter(row => {
    const key = `${row.title}\u0000${JSON.stringify(row.enter ?? null)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Targets ({ id, label }) whose label or id starts with the query, then
 * those with a word that does ("chat" finds matrix-chat), each in their own
 * order. Not the middle of a word: "si" isn't Music.
 */
function matchTargets(query, targets) {
  const { starts, wordStarts } = targetMatches(query, targets);
  return [...starts, ...wordStarts];
}

/** `target.also`: what else finds it, from three letters. */
function targetMatches(query, targets) {
  const text = lower(query).trim();
  if (!text) return { starts: [...targets], wordStarts: [] };
  const starts = [], wordStarts = [];
  for (const target of targets) {
    const label = lower(target.label), id = lower(target.id);
    if (label.startsWith(text) || id.startsWith(text)) starts.push(target);
    else if ([...words(label), ...words(id), ...(text.length >= 3 ? words(target.also) : [])].some(word => word.startsWith(text))) wordStarts.push(target);
  }
  return { starts, wordStarts };
}

/**
 * Every command in the order the bar lists them, each with `source` (the
 * plugin's "plugin:<id>", or null for Atmos's own), `sourceLabel`,
 * `rank`. `sources` is what plugin-frame-host.js extensionCommandSources()
 * gives: [{ plugin, label, rank, commands }]; `power`, `terminal` and
 * `screenshot`, whether Power, rev/terminal and rev/screenshot are listed;
 * `outside`, for the `atmos` command: lock, sleep, switch and reload too.
 */
export function commandList(sources = [], { power = false, terminal = false, files = false, screenshot = false, scale = false, restack = false, audio = false, outside = false } = {}) {
  const of = source => (source.commands || []).map(command => ({ ...command, source: source.extension, sourceLabel: source.label, rank: source.rank }));
  // By what's showing; plugins equally far away by name.
  const sorted = [...sources].sort((a, b) => a.rank - b.rank || String(a.label).localeCompare(String(b.label)));
  return [
    ...sorted.filter(source => source.rank < CORE_RANK).flatMap(of),
    ...[...CORE_COMMANDS, ...(outside ? [SWITCH_COMMAND, RELOAD_COMMAND] : []), ...(audio ? [OUTPUT_COMMAND, VOLUME_COMMAND] : []), ...(scale ? [SCALE_COMMAND] : []), ...(terminal ? [TERMINAL_COMMAND] : []), ...(files ? [FILES_COMMAND, FIND_COMMAND] : []), ...(screenshot ? [SCREENSHOT_COMMAND, RECORD_COMMAND] : []), ...(power && outside ? POWER_COMMANDS : []), ...(restack ? [ORDER_COMMAND, ...(power ? [POWER_COMMAND] : []), RESTACK_COMMAND, INTRO_COMMAND] : [])].map(command => ({ ...command, source: null, sourceLabel: null, rank: CORE_RANK })),
    ...sorted.filter(source => source.rank > CORE_RANK).flatMap(of),
  ];
}

const runs = (command, target = null) => ({ run: { command, target } });
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;
/** A name as the bar shows it (text: its markup escapes it): control characters as their symbols, a direction mark named. */
const findName = text => String(text ?? '').replace(CONTROL_CHARACTERS, char => (char === '\u007f' ? '\u2421' : String.fromCharCode(0x2400 + char.charCodeAt(0)))).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, char => `[U+${char.charCodeAt(0).toString(16).toUpperCase()}]`);
/**
 * rev/find's rows from files:index-search's answer (`items`: entries the
 * main process checked): its name, where it is under your home, Enter
 * opening it by its index id (checked again there), Shift+Enter its folder.
 */
export function findRows(items) {
  return (Array.isArray(items) ? items : []).slice(0, 12).map(item => {
    const name = typeof item?.name === 'string' ? item.name : item?.name?.text ?? '';
    const rel = typeof item?.rel === 'string' ? item.rel : item?.rel?.text ?? '';
    return {
      title: findName(name), sub: rel ? `~/${findName(rel)}` : '~', hint: item.kind === 'folder' ? 'folder' : '', glyph: item.kind === 'folder' ? 'folder' : 'file',
      action: 'Open', enter: runs('find-open', String(item.entry)), tab: null, id: String(item.entry),
    };
  });
}
/**
 * rev/find's answer as the bar lists it (`answer`: { rows, matched, capped,
 * problems, hidden } from files:index-search): its rows, then how many more
 * it found and what it didn't understand; or, found nothing, why there may
 * be nothing (hidden folders not indexed).
 */
export function findAnswer(query, answer) {
  const rows = Array.isArray(answer?.rows) ? answer.rows : [];
  const notes = [];
  const problems = Array.isArray(answer?.problems) ? answer.problems.filter(text => typeof text === 'string') : [];
  if (problems.length) notes.push({ note: `Not understood, so left out: ${problems.map(findName).join('  ')}` });
  if (!rows.length) {
    // As typed: in quotes of its own unless it has some.
    const asked = findName(query.includes('"') ? query : `\u201c${query}\u201d`);
    notes.unshift({ note: `Nothing in your home matches ${asked}.` });
    if (answer?.hidden === false) notes.push({ note: 'Hidden folders (games, apps\u2019 data) aren\u2019t searched: in Files, click a drive, then Index hidden folders.' });
    return notes;
  }
  const more = Number.isSafeInteger(answer?.matched) ? answer.matched - rows.length : 0;
  if (more > 0) notes.push({ note: `${answer.capped ? 'And more' : `${more.toLocaleString('en')} more`}: type more of the name to narrow it down.` });
  return [...rows, ...notes];
}
const runsPlugin = (command, source, args = '', value = null) => ({ run: { command: command.name, source, args, value } });
// `prefer`: the command the text is for when two share its name (the one whose row completed it).
const completes = (text, prefer = null) => (prefer ? { complete: text, prefer } : { complete: text });
const ownedBy = item => (item.source ? { name: item.name, source: item.source } : null);

/** The apps, those last opened from the launcher first, then the rest by name. `recent`: their ids, latest first. */
export function appsByUse(panels, recent) {
  const place = new Map((Array.isArray(recent) ? recent : []).map((id, index) => [id, index]));
  const rank = panel => place.get(panel.id) ?? Infinity;
  return [...panels].sort((a, b) => (rank(a) === rank(b) ? String(a.label).localeCompare(String(b.label)) : rank(a) - rank(b)));
}

const RECENT_APPS = 30;
/** `recent` with `id` now the latest. */
export function openedNow(recent, id) {
  return [id, ...(Array.isArray(recent) ? recent : []).filter(other => other !== id)].slice(0, RECENT_APPS);
}

/** `inside`: it has commands of its own, after its name and a space (insideApp). */
function panelRow(panel, activePanel, inside = false) {
  return {
    app: true,
    title: panel.label || panel.id,
    sub: panel.id === activePanel ? 'Showing now' : '',
    ...(panel.icon ? { mark: panel.icon } : { glyph: 'window' }),
    action: 'Open',
    enter: runs('switch', panel.id),
    tab: completes(`${panel.label || panel.id}${inside ? ' ' : ''}`),
    ...(inside ? { more: true } : {}),
  };
}

function pageRow(page) {
  return {
    title: `Settings → ${page.label}`,
    sub: page.about || '',
    glyph: page.glyph || 'settings',
    action: 'Open',
    enter: runs('settings', page.id),
    tab: completes(`settings ${page.label}`),
  };
}

/**
 * Every command, under a heading for each plugin (Atmos's under
 * "Atmos"), when they come from more than one; rows under a heading don't
 * repeat whose they are.
 */
function grouped(commands) {
  const groups = [];
  for (const item of commands) {
    const key = item.source || '';
    if (groups.at(-1)?.key !== key) groups.push({ key, label: item.sourceLabel || 'Atmos', items: [] });
    groups.at(-1).items.push(item);
  }
  if (groups.length < 2) return commands.map(commandRow);
  // The heading says whose; the rows under it don't again.
  return groups.flatMap(group => [{ heading: group.label }, ...group.items.map(item => {
    const row = { ...commandRow(item), source: '' };
    return row;
  })]);
}

/** The name a command completes to: its own, or the alias being typed (pause). */
function shownName(item, typed = '') {
  if (!typed || item.name.startsWith(typed)) return item.name;
  return item.aliases?.find(alias => alias.startsWith(typed)) || item.name;
}

function commandRow(item, typed = '') {
  const name = shownName(item, typed);
  // Something to type, or choices to pick from (rev/leave's "Leave X"):
  // Enter gives it a space. The rest run.
  const more = item.takesArgs || (item.source && item.suggests);
  // A real choice inside: Files takes a path and Terminal `new`, typed, and neither has a list worth going in for.
  const inside = more || (item.optionalArgs && !item.noInside);
  return {
    title: titleOf(item),
    glyph: item.glyph || 'command',
    ...(item.settings ? { settings: true } : {}),
    source: item.sourceLabel || '',
    enter: more ? completes(`${name} `, ownedBy(item)) : item.source ? runsPlugin(item, item.source) : runs(item.name),
    tab: completes(`${name}${inside ? ' ' : ''}`, ownedBy(item)),
    ...(inside ? { more: true } : {}),
  };
}

/** Rows inside an app: what they'd write in the bar, after the app's name (`chat go general`). */
const after = (label, rows) => rows.map(row => ({
  ...row,
  ...(row.enter?.complete !== undefined ? { enter: { ...row.enter, complete: `${label} ${row.enter.complete}` } } : {}),
  ...(row.tab?.complete !== undefined ? { tab: { ...row.tab, complete: `${label} ${row.tab.complete}` } } : {}),
}));

/**
 * The plugins with commands, by the name you see: [{ ref, label, panel, commands }] (`panel`: its app, or null).
 * A plugin's commands are inside its app (31 Dec 2026: "Sub-Commands"), not beside it: `weather `, `chat go general`.
 */
function appsWithCommands(sources, panels) {
  return sources.filter(source => source.commands?.length).map(source => {
    const panel = panels.find(each => each.ref === source.extension) || null;
    return { ref: source.extension, label: panel?.label || source.label || '', panel, commands: source.commands.map(item => ({ ...item, source: source.extension, sourceLabel: source.label })) };
  }).filter(app => app.label);
}

/** The list with `prefer` (a name and its plugin) first among those of its name, so the text resolves to it. */
function preferring(commands, prefer) {
  if (!prefer) return commands;
  const chosen = item => item.name === prefer.name && item.source === prefer.source;
  return [...commands.filter(chosen), ...commands.filter(item => !chosen(item))];
}

/**
 * rev/theme: every theme with nothing typed, else those whose name starts so.
 * `themes`: { list: [{ id, label }], current }.
 */
const THEME_GLYPHS = Object.freeze({ dark: 'sleep', light: 'theme', amoled: 'black' });
function themeRows(args, themes) {
  const rows = matchTargets(args, themes?.list || []).map(theme => ({
    title: theme.label, sub: theme.id === themes?.current ? 'The theme now' : '', glyph: THEME_GLYPHS[theme.id],
    action: 'Use', enter: runs('theme', theme.id), tab: completes(`theme ${theme.label}`), settings: true,
  }));
  return rows.length ? rows : [{ note: `There's no theme called “${args}”.` }];
}

/** The theme's colours you can set, by their name in Settings → Appearance. */
const COLOUR_NAMES = Object.freeze([{ id: 'positive', label: 'Positive' }, { id: 'negative', label: 'Negative' }, { id: 'tint', label: 'Accent' }]);

/**
 * rev/colour: one of those, then a colour ("efeff2", "#efeff2", "fff") or "reset" for the theme's own. In a shell a # starts
 * a comment, so it's never needed. `colours`: { positive, negative, tint } as they are now, '#rrggbb'.
 */
function colourRows(args, colours) {
  const [word = '', value = '', ...more] = lower(args).split(/\s+/).filter(Boolean);
  const named = COLOUR_NAMES.filter(item => lower(item.label).startsWith(word));
  if (!named.length) return [{ note: `There’s no colour called “${word}”: positive, negative or accent.` }];
  if (!value) return named.map(item => ({ title: item.label, sub: colours?.[item.id] || '', glyph: 'colour', action: 'Set', enter: completes(`colour ${lower(item.label)} `), tab: completes(`colour ${lower(item.label)} `), settings: true }));
  const { id, label } = named[0], row = (title, target) => [{ title, sub: `${colours?.[id] || ''} now`.trim(), glyph: 'colour', action: 'Set', enter: runs('colour', `${id}:${target}`), settings: true }];
  if (value === 'reset' && !more.length) return row(`${label}: the theme’s own`, 'reset');
  const hex = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/.exec(value)?.[1];
  if (!hex || more.length) return [{ note: `${label} takes six letters and numbers, like efeff2, or reset.` }];
  return row(`${label}: #${hex.length === 3 ? [...hex].map(x => x + x).join('') : hex}`, `#${hex.length === 3 ? [...hex].map(x => x + x).join('') : hex}`);
}

/**
 * rev/font: the fonts whose name has what's typed in it (those starting so
 * first), at most FONT_ROWS. `fonts`: { list: [{ id, label }] or null while
 * the installed fonts are still being read, current }.
 */
function fontRows(args, fonts) {
  if (!fonts?.list) return [{ note: 'Reading the installed fonts…' }];
  const query = lower(args).trim();
  const named = query ? fonts.list.filter(font => lower(font.label).includes(query)) : fonts.list;
  const ranked = [...named.filter(font => lower(font.label).startsWith(query)), ...named.filter(font => !lower(font.label).startsWith(query))];
  if (!ranked.length) return [{ note: `No font is called “${args}”.` }];
  const rows = ranked.slice(0, FONT_ROWS).map(font => ({
    title: font.label, sub: font.id === fonts.current ? 'The font now' : '',
    action: 'Use', enter: runs('font', font.id), tab: completes(`font ${font.label}`), settings: true,
  }));
  if (ranked.length > FONT_ROWS) rows.push({ note: `${ranked.length - FONT_ROWS} more: type more of the name.` });
  return rows;
}

/**
 * rev/scale: the scales Settings → Desktop offers, those starting with
 * what's typed. `scale`: { choices: [{ percent, label }], current (percent or null) }.
 */
function scaleRows(args, scale) {
  const query = lower(args).trim().replace(/%$/, '');
  const choices = (scale?.choices || []).filter(choice => Number.isInteger(choice.percent) && String(choice.percent).startsWith(query));
  const rows = choices.map(choice => ({
    title: choice.label || `${choice.percent}%`, sub: choice.percent === scale.current ? 'The scale now' : '',
    action: 'Use', enter: runs('scale', String(choice.percent)), tab: completes(`scale ${choice.percent}`), settings: true,
  }));
  return rows.length ? rows : [{ note: `The scale takes ${(scale?.choices || []).map(choice => choice.percent).join(', ') || 'a percentage'}.` }];
}

/**
 * rev/output: the outputs to play through, those named by what's typed (their
 * names, never a sink's own), the ones not playing first: with two, Enter on
 * "output" and Enter again swaps them. `audio.outputs`: sound.cjs's
 * [{ sink, port, label, detail, current }].
 */
function outputRows(args, audio) {
  if (!audio?.outputs) return [{ note: 'Reading the outputs\u2026' }];
  if (!audio.outputs.length) return [{ note: 'There are no sound outputs to choose from.' }];
  const named = matchTargets(args, audio.outputs.map(output => ({ ...output, id: output.detail || output.label })));
  const rows = [...named.filter(output => !output.current), ...named.filter(output => output.current)].map(output => ({
    title: output.label, sub: [output.current ? 'Playing now' : '', output.detail].filter(Boolean).join(' \u00b7 '),
    glyph: 'volume2', action: 'Use', enter: runs('output', { sink: output.sink, port: output.port ?? null, label: output.label }), tab: completes(`output ${output.label}`), settings: true,
  }));
  return rows.length ? rows : [{ note: `No output is called \u201c${args}\u201d.` }];
}

/**
 * rev/volume: Mute (or Unmute), then the levels; a number typed, that level.
 * `audio.volume`: { percent, muted } or null.
 */
function volumeRows(args, audio) {
  const volume = audio?.volume ?? null;
  const query = lower(args).trim().replace(/%$/, '');
  const level = percent => ({
    title: `${percent}%`, sub: percent === volume?.percent && !volume.muted ? 'The volume now' : '',
    glyph: 'volume2', action: 'Set', enter: runs('volume', String(percent)), tab: completes(`volume ${percent}`), settings: true,
  });
  const mute = {
    title: volume?.muted ? 'Unmute' : 'Mute', sub: volume ? `The volume now: ${volume.percent}%${volume.muted ? ', muted' : ''}` : '',
    glyph: volume?.muted ? 'volume2' : 'volumeX', action: volume?.muted ? 'Unmute' : 'Mute', enter: runs('volume', 'mute'), tab: completes('volume mute'), settings: true,
  };
  if (!query) return [mute, ...VOLUME_LEVELS.map(level)];
  if ('mute'.startsWith(query) || 'unmute'.startsWith(query)) return [mute];
  if (/^[0-9]{1,3}$/.test(query) && Number(query) <= 100) return [level(Number(query))];
  return [{ note: 'Volume takes a level from 0 to 100, or mute.' }];
}

/**
 * What the bar lists for `text`:
 *   { parsed, rows, ask, options }
 *   rows     { title, hint, sub, source, action, danger, stale, enter, tab }
 *            where enter and tab are { run: { command, target } } (Atmos's),
 *            { run: { command, source, args, value } } (a plugin's) or
 *            { complete: text, prefer? }, and tab may be null (nothing to
 *            complete: Tab moves on); stale: a plugin's row answering
 *            what was typed before (Enter waits for the answer to this);
 *            or { heading } / { note }
 *   ask      { source, name, args }: the plugin to ask what to list
 *            (its command declares "suggests"), or null
 *   options  the options that plugin offers, as it last said
 *
 *   panels        [{ id, label }] the panels there are (panel-registry.js)
 *   activePanel   the id of the one showing
 *   pages         Settings' pages (SETTINGS_PAGES)
 *   sources       plugins' commands (commandList())
 *   fetched       the plugin's last answer for its command:
 *                 { source, name, args, rows, options } (cleanSuggestions())
 *   prefer        { name, source }: which command the text means when two
 *                 plugins declare its name (the row that completed it)
 *   power         whether Power is listed (the Atmos session on Linux)
 *   outside       from the `atmos` command: lock, sleep, switch and reload too
 *   terminal      whether rev/terminal is listed (Linux)
 *   files         whether rev/files is listed (Linux, Atmos Files switched on)
 *   screenshot    whether rev/screenshot is listed (the Atmos session on Linux)
 *   audio         { outputs, volume }: the sound as sound.cjs says, each
 *                 null until it's read; rev/output and rev/volume are listed with it
 */
export function suggest(text, { panels = [], activePanel = null, pages = SETTINGS_PAGES, sources = [], fetched = null, prefer = null, power = false, outside = false, terminal = false, files = false, screenshot = false, restack = false, themes = null, colours = null, fonts = null, scale = null, apps = null, found = null, audio = null } = {}) {
  const commands = commandList(sources, { power, terminal, files, screenshot, scale: !!scale, restack, audio: !!audio, outside });
  const parsed = parseCommand(text, preferring(commands, prefer));
  const result = rows => ({ parsed, rows, ask: null, options: [] });
  // A rail of icons, if they all have one: apps and commands by name, and what's inside one when each has a picture of
  // its own (Power, Settings, Theme). What has to be read (files, fonts, sound outputs, a note) is a list.
  const railed = rows => ({ ...result(rows), rail: rows.every(row => row.icon || row.mark || row.glyph) });
  // A panel Atmos has a command for (Terminal, Files) is that command's row:
  // the command knows what opening it means. The panel's icon stays.
  const ownCommandOf = panel => commands.find(item => !item.source && item.label === panel.label) || null;
  // Atmos's own command for a panel (terminal, files, settings) wears the panel's icon, listed at rest or found by
  // typing all of its name, as it does found by a part.
  const ownRow = (item, typed = '') => {
    const row = commandRow(item, typed);
    const panel = !item.source && panels.find(each => each.label === item.label);
    if (!panel?.icon) return row;
    const { glyph, ...rest } = row;
    return { ...rest, app: true, mark: panel.icon };
  };
  const panelEntry = panel => {
    const item = ownCommandOf(panel);
    if (!item) return appRowOf(panel);
    const { glyph, ...row } = commandRow(item);
    return { ...row, app: true, ...(panel.icon ? { mark: panel.icon } : { glyph }) };
  };
  // Typed by its name in the launcher, a plugin's commands are inside its app; after rev/ or / (a plugin's own field) all are at hand.
  const plain = !/^\s*(rev\/|\/)/i.test(String(text || ''));
  const withCommands = plain ? appsWithCommands(sources, panels) : [];
  const appRowOf = panel => panelRow(panel, activePanel, withCommands.some(app => app.panel === panel));
  const inside = insideApp(text);
  if (inside) return inside;

  /** What's typed after an app's name and a space, or null: its commands, or what the one named offers. */
  function insideApp(typed) {
    const body = String(typed || '').trimStart();
    const app = withCommands.find(each => lower(body).startsWith(`${lower(each.label)} `));
    // Atmos's own command by that word keeps it, and so does an installed app whose name starts with all of it.
    if (!app || commands.some(item => !item.source && (item.name === parsed.name || item.aliases?.includes(parsed.name)))) return null;
    const rest = body.slice(app.label.length + 1).trimStart();
    if (rest.trim() && appMatches(body, apps).starts.length) return null;
    const isCalled = (item, name) => item.name === name || !!item.aliases?.includes(name);
    const ask = (item, args) => suggest(`rev/${item.name} ${args}`, { panels, activePanel, pages, sources, fetched, power, terminal, files, screenshot, prefer: { name: item.name, source: item.source } });
    const [, word, more] = /^(\S+)\s+([\s\S]*)$/.exec(rest) || [];
    const chosen = word && app.commands.find(item => isCalled(item, lower(word)));
    if (chosen) { const answer = ask(chosen, more); return { ...answer, rows: after(app.label, answer.rows) }; }
    // One called what the app is (Weather's weather): the app's name is the command.
    const own = app.commands.find(item => isCalled(item, lower(app.label)));
    const listed = app.commands.filter(item => item !== own && (!rest.trim() || item.name.startsWith(lower(rest.trim())) || wordsMatch(rest, commandWords(item))));
    const rows = after(app.label, listed.map(item => ({ ...commandRow(item), source: '' })));
    if (own) { const answer = ask(own, rest); return { ...answer, rows: [...answer.rows, ...rows] }; }
    return result(rows.length ? rows : [{ note: `${app.label} has nothing called \u201c${rest.trim()}\u201d.` }]);
  }
  // A sum: its answer alone, which Enter copies (sum.js).
  const answer = sumAnswer(text);
  if (answer) return railed([{ title: answer.shown, glyph: 'equal', action: 'Copy', enter: runs('copy', answer.copy), tab: null, loose: true }]);
  if (parsed.typingName) {
    // Nothing typed: Atmos's own few, a rail of
    // icons, the computer's own last; typing finds the rest, apps among them. "rev/" or "/" alone: every command, by
    // what's showing (the panel the bar is for first), each plugin's under its name. Switching to a panel is what
    // the apps are, so it's found by typing and not listed.
    if (!parsed.name) {
      if (panels.length && !String(text || '').trim()) {
        const first = AT_REST.map(name => {
          const item = commands.find(each => !each.source && each.name === name);
          if (item) return ownRow(item);
          const panel = panels.find(each => each.id === name);
          return panel ? appRowOf(panel) : null;
        }).filter(Boolean);
        if (first.length) return railed(first);
      }
      return result(grouped(commands.filter(item => item.source || !panels.some(panel => panel.label === item.label))));
    }
    // A name: Atmos's command of that name; a panel whose name starts so
    // (finance); Atmos's other commands that start so; a page of Settings that
    // does (appearance); a plugin's command called that; a panel or page
    // with a word that starts so ("chat" finds matrix-chat); then
    // plugins' commands that start so; lastly anything that says it in so
    // many words (install: Plugins). A plugin can't take Enter from
    // Atmos's command of that name by naming a panel after it, nor push Atmos's
    // own places down by naming a command after one.
    const isNamed = item => item.name === parsed.name || !!item.aliases?.includes(parsed.name);
    // A plugin's: by its whole name alone, and not when that's its app's.
    const listed = plain ? commands.filter(item => !item.source || (isNamed(item) && !withCommands.some(app => app.ref === item.source && lower(app.label) === parsed.name))) : commands;
    const found = matchCommands(parsed.name, listed);
    // A plugin with commands and no app of its own: its name, to go inside.
    const bare = withCommands.filter(app => !app.panel && (lower(app.label).startsWith(parsed.name) || (parsed.name.length >= 2 && wordsMatch(parsed.name, [app.label]))))
      .map(app => ({ title: app.label, glyph: 'command', enter: completes(`${app.label} `), tab: completes(`${app.label} `), more: true }));
    const named = parsed.name.length >= 2;
    // An app from its first letter.
    const panelHits = named ? targetMatches(parsed.name, panels)
      : { starts: panels.filter(panel => lower(panel.label).startsWith(parsed.name)), wordStarts: [] };
    const pageHits = named ? targetMatches(parsed.name, pages) : { starts: [], wordStarts: [] };
    // Installed apps by name ("steam"): after Atmos's own places and the
    // commands of that name, before the looser matches.
    const appHits = appMatches(parsed.name, apps);
    const appRows = [...appHits.starts, ...appHits.words].slice(0, APP_ROWS).map(appRow);
    const appStarts = appRows.slice(0, appHits.starts.length);
    const said = named ? listed.filter(item => !found.includes(item) && (wordsMatch(parsed.name, [item.label, item.name]) || commandWords(item).flatMap(words).some(saysSo(parsed.name)))) : [];
    const rows = uniqueRows([
      ...found.filter(item => !item.source && isNamed(item)).map(item => ownRow(item, parsed.name)),
      ...panelHits.starts.map(panelEntry),
      ...found.filter(item => !item.source && !isNamed(item)).map(item => ownRow(item, parsed.name)),
      ...pageHits.starts.map(pageRow),
      ...found.filter(item => item.source && isNamed(item)).map(item => commandRow(item, parsed.name)),
      ...appStarts,
      ...bare,
      ...panelHits.wordStarts.map(panelEntry),
      ...pageHits.wordStarts.map(pageRow),
      ...found.filter(item => item.source && !isNamed(item)).map(item => commandRow(item, parsed.name)),
      ...appRows.slice(appHits.starts.length),
      ...said.map(item => ({ ...commandRow(item), loose: true })),
    ]);
    return railed(rows); // none: nothing shown
  }
  const { command, args } = parsed;
  // An app whose name starts with all of it ("video trimmer", "sleep timer") is what's meant, not the command its first word is.
  const named = command && args ? appMatches(`${parsed.name} ${args}`, apps).starts : [];
  if (named.length) return railed(named.slice(0, APP_ROWS).map(appRow));
  if (!command) {
    // Not a command: words. A panel, a command, a page, or an app by its whole name ("momentum mod", "atmos reload").
    const whole = `${parsed.name} ${args}`.trim();
    const hits = appMatches(whole, apps);
    const found = uniqueRows([
      ...panels.filter(panel => wordsMatch(whole, [panel.label, panel.id])).map(panelEntry),
      ...commands.filter(item => (!plain || !item.source) && wordsMatch(whole, commandWords(item))).map(item => commandRow(item)),
      ...pages.filter(page => wordsMatch(whole, ['settings', page.label, page.about])).map(pageRow),
      ...[...hits.starts, ...hits.words].slice(0, APP_ROWS).map(appRow),
    ]).map(row => ({ ...row, loose: true }));
    return railed(found);
  }

  if (command.source) {
    if (!command.suggests) {
      return result([{
        title: `${titleOf(command)}${args ? `: ${args}` : ''}`, glyph: 'command', source: command.sourceLabel || '',
        action: 'Run', enter: runsPlugin(command, command.source, args), tab: completes(`${command.name} ${args}`, ownedBy(command)),
      }]);
    }
    const ask = { source: command.source, name: command.name, args };
    // Its last answer for this command stands until the next arrives.
    const answer = fetched && fetched.source === command.source && fetched.name === command.name ? fetched : null;
    if (!answer) return { parsed, rows: [{ note: `Asking ${command.sourceLabel || 'the plugin'}…` }], ask, options: [] };
    // An answer for what was typed before shows until this one's comes; Enter waits for it.
    const stale = answer.args !== args;
    // Whose these are, when another plugin has a command of this name too.
    const shared = commands.filter(item => item.name === command.name).length > 1;
    const rows = answer.rows.map(row => (row.heading !== undefined || row.note !== undefined ? row : {
      title: row.title, sub: row.sub, source: shared ? command.sourceLabel || '' : '', action: row.action || 'Run', danger: row.danger === true, stale,
      enter: runsPlugin(command, command.source, args, row.value),
      // Tab puts what the row says to type in the bar (go General); a row without, Tab passes over.
      tab: row.complete ? completes(`${command.name} ${row.complete}`, ownedBy(command)) : null,
    }));
    return { parsed, rows: rows.length ? rows : [{ note: 'Nothing to choose.' }], ask, options: answer.options };
  }

  if (command.name === 'power') {
    // By another of its names (`lock `) it's Power itself.
    const inside = parsed.name === 'power' ? matchTargets(args, POWER_INSIDE) : [];
    if (!inside.length) return parsed.name === 'power' ? result([{ note: 'Power takes lock, sleep, restart, shut down or log out.' }]) : railed([ownRow(command)]);
    return railed(inside.map(({ id, label, about, glyph, danger = false }) => ({
      title: label, sub: about, glyph, action: label, danger, enter: runs('power', id), tab: danger ? null : completes(`power ${label.toLowerCase()}`),
    })));
  }
  if (command.name === 'screenshot') {
    const found = matchTargets(args, SCREENSHOT_MODES).map(mode => ({
      title: mode.label, sub: mode.about, glyph: mode.glyph, action: 'Take',
      enter: runs('screenshot', mode.id), tab: completes(`screenshot ${mode.id}`),
    }));
    return railed(found.length ? found : [{ note: 'Screenshot takes region, window or screen.' }]);
  }
  if (command.name === 'sort') {
    const typed = args.trim().toLowerCase();
    const found = ORDER_CHOICES.filter(choice => choice.id.startsWith(typed)).map(choice => ({
      title: choice.label, sub: choice.about, glyph: ORDER_COMMAND.glyph, action: choice.id === 'undo' ? 'Undo' : 'Sort',
      enter: runs('sort', choice.id === 'undo' ? 'undo' : null), tab: completes(`sort ${choice.id}`),
    }));
    return result(found.length ? found : [{ note: 'Sort takes undo, or nothing.' }]);
  }
  if (command.name === 'terminal') {
    if (!args) return railed([ownRow(command)]);
    return result('new'.startsWith(lower(args).trim()) ? [{ title: 'New terminal tab', glyph: 'terminal', action: 'New', enter: runs('terminal', 'new'), tab: completes('terminal new') }]
      : [{ note: 'Terminal takes new, or nothing.' }]);
  }
  if (command.name === 'find') {
    const query = args.trim();
    if (!query) return result([{ note: 'Type part of a file\u2019s name (words in any order; "a phrase", -not, *.png, ext:, type:, size:>10mb, modified:<7d, in:, project:).' }]);
    const answer = found?.query === query ? found : null;
    if (found?.error === 'ENOINDEX') return result([{ note: 'Turn on Index my files (Atmos Files \u2192 your drive) to find files by name here.' }]);
    if (!answer) return result(found?.rows?.length ? found.rows.map(row => ({ ...row, stale: true })) : [{ note: 'Searching\u2026' }]);
    if (answer.error) return result([{ note: 'That isn\u2019t a search Atmos can run.' }]);
    return result(findAnswer(query, answer));
  }
  if (command.name === 'files') {
    // A path (from / or ~) is passed on as typed: the main process checks it; the bar lists no folders.
    // ("/" also parts a command from its args, so the path is read from the text itself, after the name.)
    const where = String(text).trimStart().replace(/^rev\//i, '').replace(/^\//, '').slice(parsed.name.length).trim();
    if (!where) return railed([ownRow(command)]);
    if (where.startsWith('/') || where === '~' || where.startsWith('~/')) {
      return result([{ title: `Open \u201c${where}\u201d`, sub: 'In Atmos Files, in a new tab', action: 'Open', enter: runs('files', where), tab: null }]);
    }
    return result([{ note: "Files takes a folder's path, from / or ~, or nothing." }]);
  }
  if (command.name === 'switch') {
    const found = matchTargets(args, panels);
    if (found.length) return result(found.map(panel => panelRow(panel, activePanel)));
    const said = commands.filter(item => wordsMatch(args, commandWords(item))).map(item => ({ ...commandRow(item), loose: true }));
    return result(said.length ? said : [{ note: `No panel is called “${args}”.` }]);
  }
  if (command.name === 'settings') {
    const found = matchTargets(args, pages).map(page => ({ ...pageRow(page), title: page.label }));
    const elsewhere = args ? matchTargets(args, SETTINGS_ELSEWHERE).map(item => ({ note: item.note })) : [];
    return railed(found.length || elsewhere.length ? [...found, ...elsewhere] : [{ note: `Settings has no page called “${args}”.` }]);
  }
  if (command.name === 'wallpaper') {
    const [word = '', amount = '', ...more] = args.toLowerCase().split(/\s+/).filter(Boolean);
    const adjustment = !more.length && word ? WALLPAPER_ADJUSTMENTS.find(item => item.id === word || (word.length >= 3 && item.id.startsWith(word))) : null;
    if (adjustment) {
      const number = /^[+-]?\d{1,3}$/.test(amount.replace(/(%|px|°|deg)$/, '')) ? amount.replace(/(%|px|°|deg)$/, '') : null;
      if (!number) return result([{ note: `${adjustment.label}: a number (${adjustment.range}), or +10 / -10 from where it is.` }]);
      const said = /^[+-]/.test(number) ? `${adjustment.label} ${number}` : `${adjustment.label} to ${number}`;
      return result([{ title: `Wallpaper: ${said}`, sub: `Its adjustments (${adjustment.range})`, glyph: 'image', action: 'Set',
        enter: runs('wallpaper', `adjust:${adjustment.id}:${number}`), settings: true }]);
    }
    const found = matchTargets(args, WALLPAPER_ACTIONS).map(action => ({
      title: action.label, sub: action.about, glyph: action.glyph, action: action.label,
      enter: runs('wallpaper', action.id), tab: completes(`wallpaper ${action.id}`), settings: true,
    }));
    return railed(found.length ? found : [{ note: 'Wallpaper takes next, choose or paste, or an adjustment and a number (blur 20, brightness 80).' }]);
  }
  if (command.name === 'theme') return railed(themeRows(args, themes));
  if (command.name === 'colour') return result(colourRows(args, colours));
  if (command.name === 'font') return result(fontRows(args, fonts));
  if (command.name === 'scale') return result(scaleRows(args, scale));
  if (command.name === 'output') return result(outputRows(args, audio));
  if (command.name === 'volume') return result(volumeRows(args, audio));
  // Takes nothing: words after its name are a search ("reload atmos"), if they find anything; else it runs.
  if (args) {
    const said = commands.filter(item => wordsMatch(`${parsed.name} ${args}`, commandWords(item)));
    if (said.length) return result(said.map(item => ({ ...commandRow(item), loose: true })));
  }
  return result([{ title: titleOf(command), glyph: command.glyph || 'command', action: 'Run', enter: runs(command.name), tab: completes(command.name) }]);
}

/**
 * Text a plugin puts in the bar (atmos.commands.open or .field, or a
 * result's `fill`): one line, at most 200 characters, a command (rev/…),
 * else just rev/. What the bar then chooses for the user is limited
 * (`fromAnotherPlugin`): never another plugin's command.
 */
export function textFromPlugin(text) {
  const value = String(text ?? '').replace(/[\r\n]+/g, ' ').trimStart().slice(0, 200);
  return isCommand(value) ? value : PREFIX;
}

/**
 * Keys typed in a plugin's field before the bar had the keyboard
 * (atmos.commands.field) follow it as `next`: the field's text so far (what
 * was handed over, then what came after). They can arrive after keys typed
 * straight into the bar, since the frame's message comes the long way round,
 * yet they were typed first: the frame gets keys only until the keyboard
 * moves to the bar. So they go back in that order, after what was handed
 * over and before what was typed in the bar.
 *
 *   handed  the text handed over so far
 *   value   the bar's text now; caret, where its caret is
 *
 * Returns { value, handed, caret }, or null when they can't be taken:
 * nothing new, not a continuation of what was handed over, or the handed
 * part changed in the bar meanwhile (the keys then stay in the field).
 */
export function mergeFollow({ handed, value, next, caret = String(value ?? '').length }) {
  if (typeof handed !== 'string' || typeof value !== 'string' || typeof next !== 'string') return null;
  if (next === handed || !next.startsWith(handed) || !value.startsWith(handed)) return null;
  const typedHere = value.slice(handed.length);
  const merged = `${next}${typedHere}`;
  const fromEnd = Math.max(0, value.length - Math.min(Math.max(caret, 0), value.length));
  return { value: merged, handed: next, caret: Math.max(next.length, merged.length - fromEnd) };
}

/**
 * Whether a row runs (or completes into) a command of a plugin other
 * than `source`. While the bar holds part of a command name a plugin
 * typed there (and, if it's destructive, in a bar a plugin opened or
 * put any text in), such a row is never chosen for the user: they pick it
 * themselves.
 */
export function fromAnotherPlugin(row, source) {
  const owner = row?.enter?.run?.source ?? row?.enter?.prefer?.source ?? null;
  return !!owner && owner !== source;
}

/** { name, source } when `source` declares a command called `name`, else null. */
export function ownCommand(name, source, sources = []) {
  const declares = sources.some(entry => entry.extension === source && (entry.commands || []).some(command => command.name === name));
  return declares ? { name, source } : null;
}

// ── What plugins send back (frames are not trusted) ─────────────────────

/** One line of text, at most `max` long: what a frame sends is only ever shown as text. */
function line(value, max) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** A value Atmos only hands back (never shows): kept as sent, a string at most `max` long. */
function opaque(value, max) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' ? value.slice(0, max) : '';
}


function cleanOption(option) {
  if (!option || typeof option !== 'object' || typeof option.id !== 'string' || !OPTION_ID.test(option.id) || !['select', 'toggle', 'text'].includes(option.type)) return null;
  const out = { id: option.id, type: option.type, label: line(option.label, 40) };
  if (option.type === 'toggle') out.value = option.value === true;
  else out.value = line(option.value ?? '', 200);
  if (option.type === 'select') {
    out.options = (Array.isArray(option.options) ? option.options : []).slice(0, 30)
      .map(choice => ({ value: line(choice?.value ?? '', 200), label: line(choice?.label ?? choice?.value ?? '', 60) }));
    if (!out.options.length) return null;
    out.style = option.style === 'chips' ? 'chips' : 'dropdown';
  }
  if (option.type === 'text') {
    out.prefix = line(option.prefix, 12);
    out.suffix = line(option.suffix, 40);
    out.placeholder = line(option.placeholder, 40);
  }
  return out;
}

/**
 * A plugin's suggestions, as the bar may draw them: rows (at most 50)
 * of { title, sub, action, value, complete, danger }, { heading } or
 * { note }, and
 * options (at most 8) of { id, type, label, value, options, style, prefix,
 * suffix, placeholder }. Plain text throughout; anything else is dropped.
 */
export function cleanSuggestions(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.rows) ? value.rows : [];
  const rows = [];
  for (const row of list.slice(0, 50)) {
    if (!row || typeof row !== 'object') continue;
    if (typeof row.heading === 'string') { rows.push({ heading: line(row.heading, 60) }); continue; }
    if (typeof row.note === 'string') { rows.push({ note: line(row.note, 240) }); continue; }
    const title = line(row.title, 120);
    if (!title) continue;
    rows.push({
      title, sub: line(row.sub, 160), action: line(row.action, 20),
      // What comes back to run() when it's chosen: never shown, so kept as sent (a file path's spaces).
      value: row.value === undefined || row.value === null ? null : opaque(row.value, 500),
      complete: line(row.complete, 120),
      danger: row.danger === true,
    });
  }
  const options = (Array.isArray(value?.options) ? value.options : []).slice(0, 8).map(cleanOption).filter(Boolean);
  return { rows, options };
}

/**
 * What running a plugin's command came back with:
 *   { done, keep, fill, options }   done: a line to show; keep: the bar stays
 *   open; fill: text for the bar (null for none); options: values to preset.
 */
export function cleanResult(value) {
  if (!value || typeof value !== 'object') return { done: '', keep: false, fill: null, options: null };
  return {
    done: line(value.done, 200),
    keep: value.keep === true,
    fill: typeof value.fill === 'string' ? value.fill.replace(/[\r\n]+/g, ' ').slice(0, 200) : null,
    options: value.options && typeof value.options === 'object' ? cleanOptionValues(value.options) : null,
  };
}
