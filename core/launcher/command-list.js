/**
 * What the launcher (command-bar.js) offers for what's typed: apps, Settings' pages, installed apps, sums and Atmos's
 * own commands; and, from the `atmos` command, those the launcher leaves out. Pure, so it can be tested on its own.
 *
 * It opens things: something gets a row only if nothing else is quicker to it. Plugins add none (their apps are found
 * by name); until 31 Dec 2026 they added commands, typed after "rev/".
 */
import { ICON_DATA } from '../shared/icons.js';
import { sumAnswer } from './sum.js';

/** What the empty field says. */
export const PLACEHOLDER = 'Search apps and commands';

/** Atmos's own commands, in the order the bar lists them. */
export const CORE_COMMANDS = Object.freeze([
  { name: 'settings', label: 'Settings', glyph: 'settings', args: 'page', about: 'Open Settings, or one of its pages', optionalArgs: true },
  { name: 'plugins', label: 'Plugins', glyph: 'plugins', about: 'Install, update and remove plugins', aliases: ['extensions'] },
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
/** Without the shell's windows there's no such screen to open: Power is what's inside it. */
const POWER_LIST = Object.freeze({ ...POWER_COMMAND, optionalArgs: false, takesArgs: true });

/** `atmos lock` and `atmos sleep`, for scripts and keybinds: done at once (power.cjs), and never listed in the launcher (`suggest`'s `outside`). */
export const POWER_COMMANDS = Object.freeze([
  { name: 'lock', label: 'Lock the screen', about: 'Lock the screen (Super+L)' },
  { name: 'sleep', label: 'Sleep', about: 'Lock the screen and put the computer to sleep', aliases: ['suspend'] },
].map(Object.freeze));

/** `atmos reload`, the same way: for working on Atmos (Ctrl+R on the desktop does it too). In the launcher it was one slip from Restart. */
const RELOAD_COMMAND = Object.freeze({ name: 'reload', label: 'Reload Atmos', about: 'Reload Atmos' });

/** `atmos switch sable`, the same way. In the launcher an app's name alone does it. */
const SWITCH_COMMAND = Object.freeze({ name: 'switch', label: 'Switch to an app', args: 'app', about: 'Show another app', takesArgs: true });

/**
 * What the launcher leaves out, for the `atmos` command alone (31 Dec 2026). The launcher has what it's the fastest way
 * to: apps, files, Settings' pages, sums, sound output, Power. These have a key, a menu or Settings, and a list of
 * their own choices would make it a second Settings.
 */
const OUTSIDE_COMMANDS = Object.freeze([
  // These change a setting (Settings' own setters, saved as Settings saves them).
  // Enter on a name lists its choices (takesArgs): nothing changes without one.
  { name: 'theme', label: 'Theme', args: 'theme|dark|light', about: 'Switch the theme', takesArgs: true },
  { name: 'colour', label: 'Colour', args: 'positive efeff2', about: 'Positive, negative or accent, then a colour like efeff2, or reset', takesArgs: true, aliases: ['color', 'colours', 'colors'] },
  { name: 'font', label: 'Font', args: 'font', about: 'Switch the font (type part of its name)', takesArgs: true },
  { name: 'wallpaper', label: 'Wallpaper', args: 'choose|paste|blur 20…', about: 'Choose a wallpaper or paste one; or adjust it (blur, brightness…)', optionalArgs: true },
].map(Object.freeze));

/** What the bar shows with nothing typed: commands, and an app Atmos comes with by its panel; those of them that are here (power only in the Atmos session). */
const AT_REST = Object.freeze(['terminal', 'files', 'device-monitor', 'settings', 'power']);

/** terminal: Atmos's Terminal panel, listed only where it is (Linux; `suggest`'s `terminal`). */
const TERMINAL_COMMAND = Object.freeze({ name: 'terminal', noInside: true, label: 'Terminal', glyph: 'terminal', args: 'new', about: 'Open the terminal, or a new tab in it', optionalArgs: true });

/** files: Atmos Files, listed only where it is (Linux; `suggest`'s `files`); a folder's path opens a tab there. */
const FILES_COMMAND = Object.freeze({ name: 'files', noInside: true, label: 'Files', glyph: 'folder', args: 'folder', about: 'Open Atmos Files, or a folder in it', optionalArgs: true });

const INTRO_COMMAND = Object.freeze({ name: 'intro', label: 'Preview the shutdown animation', glyph: 'play', about: 'Play it, and come back' });
/**
 * restack: Atmos's windows put right (main.js shell:restack), with the
 * shell's windows (`suggest`'s `restack`): re-stacked, back on the screen,
 * nothing held, so a stuck window never needs a log-out.
 */
const RESTACK_COMMAND = Object.freeze({ name: 'restack', label: 'Put Atmos\u2019s windows right', glyph: 'windows', about: 'Put Atmos\u2019s windows right: on top as they should be, back on the screen, nothing stuck', aliases: ['reset-windows'] });

/** sort (order until 31 Dec 2026, and still): your windows side by side, none over another, and `sort undo` back (main.js shell:order-windows), with the shell's windows. */
const ORDER_COMMAND = Object.freeze({ name: 'sort', label: 'Sort Windows', args: 'undo', about: 'Put your windows side by side, none over another (Super+S)', aliases: ['order'], optionalArgs: true });
const ORDER_CHOICES = Object.freeze([
  { id: 'windows', label: 'Sort Windows', about: ORDER_COMMAND.about },
  { id: 'undo', label: 'Undo Sort Windows', about: 'Put them back where they were' },
].map(Object.freeze));

/** record: the screen recorder (linux/programs/atmos-record), in the Atmos session on Linux, as screenshot is. */
const RECORD_COMMAND = Object.freeze({ name: 'record', label: 'Record the screen', about: 'Start or stop recording the screen (Super+Shift+R)', aliases: ['recording', 'video'] });
/** screenshot: the snipping tool, in the Atmos session on Linux (`suggest`'s `screenshot`). */
const SCREENSHOT_COMMAND = Object.freeze({ name: 'screenshot', label: 'Screenshot', args: 'region|window|screen', about: 'Take a screenshot (Super+Shift+S)', optionalArgs: true, aliases: ['snip'] });
const SCREENSHOT_MODES = Object.freeze([
  { id: 'region', label: 'Region', about: 'Drag an area, or click a window' },
  { id: 'window', label: 'Window', about: 'Click a window' },
  { id: 'screen', label: 'Screen', about: 'The whole screen' },
].map(Object.freeze));

/** What `wallpaper <what>` does; on its own, Enter chooses (the picker). */
const WALLPAPER_ACTIONS = Object.freeze([
  { id: 'choose', label: 'Choose', about: 'Pick an image file' },
  { id: 'paste', label: 'Paste', about: 'Use the image you copied' },
].map(Object.freeze));

/** `wallpaper blur 30`: its adjustments (core/system/wallpaper/adjustments.js says each, which the wallpaper keeps
 * within), by the name Settings shows; a number, or +/- that much from where it is. */
const WALLPAPER_ADJUSTMENTS = Object.freeze([
  ['blur', 'Blur', '0–50px'], ['saturation', 'Saturation', '0–200%'],
  ['brightness', 'Brightness', '10–100%'], ['hue', 'Hue', '−180–180°'],
].map(([id, label, range]) => Object.freeze({ id, label, range })));

/** scale: the display scale, where Settings → Desktop sets it (the Atmos session on Hyprland; `suggest`'s `scale`). */
const SCALE_COMMAND = Object.freeze({ name: 'scale', label: 'Display scale', args: '125|150…', about: 'Set the display scale (Settings → Desktop)', takesArgs: true });

/**
 * output and volume: the system's sound, in the launcher (3 Nov 2026:
 * there's no volume on the taskbar), where it can be set (the Atmos session on
 * Linux; `suggest`'s `audio`).
 */
const OUTPUT_COMMAND = Object.freeze({ name: 'output', label: 'Sound output', glyph: 'volume2', args: 'device', about: 'Play sound through another device (speakers, headphones\u2026)', takesArgs: true, aliases: ['audio', 'sound'] });
const VOLUME_COMMAND = Object.freeze({ name: 'volume', label: 'Volume', args: '0-100|mute', about: 'Set the volume, or mute it', takesArgs: true });
/** What volume offers before you type a level: quietest first, so nothing gets loud by a second Enter. */
const VOLUME_LEVELS = Object.freeze([25, 50, 75, 100]);

/** How many fonts font lists at once: type more of a name for the rest. */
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
    title: app.name, sub: app.generic || '', app: true,
    ...(typeof app.icon === 'string' && ICON_DATA.test(app.icon) ? { icon: app.icon } : { glyph: 'window' }),
    // Started by Core only (apps:launch).
    enter: runs('launch', app.id), tab: null,
  };
}

/**
 * Settings' pages, as `settings <page>` names them. "Atmos" isn't a page
 * any more: Atmos's version and updates are at the top of the page list,
 * shown by it. Atmos Browser's settings are on its new tab (SETTINGS_ELSEWHERE).
 */
export const SETTINGS_PAGES = Object.freeze([
  { id: 'appearance', label: 'Appearance', glyph: 'brush', about: 'Theme, colours, font, wallpaper',
    also: 'theme dark light amoled colour color accent font wallpaper background blur opacity glass edge light shadow' },
  { id: 'desktop', label: 'Desktop', glyph: 'window', about: 'The taskbar, windows, the clipboard',
    also: 'taskbar windows grid clipboard notifications recording' },
  { id: 'system', label: 'System', glyph: 'wifi', about: 'Wi-Fi, Bluetooth, power, default apps and updates',
    also: 'wifi network internet bluetooth battery brightness default apps updates' },
  { id: 'devices', label: 'Devices', glyph: 'keyboard', about: 'Audio, monitor, mouse, keyboard and its shortcuts',
    also: 'audio sound volume output input microphone speakers headphones monitor display screen scale mouse cursor keyboard layout shortcuts hotkeys' },
  { id: 'extensions', label: 'Plugins', glyph: 'plugins' },
  { id: 'atmos', label: 'Atmos', glyph: 'info', about: 'Its version and updates, on System' },
].map(Object.freeze));

/** What Settings used to have that's elsewhere now: `settings <name>` says where. */
const SETTINGS_ELSEWHERE = Object.freeze([
  { id: 'browser', label: 'Browser', note: 'Atmos Browser (a plugin of its own, when it’s installed) has its settings on a page of its own, from its menu.' },
].map(Object.freeze));

/**
 * Split "theme light" into { name: 'theme', args: 'light', typingName, command }.
 * typingName is true until something follows the name, while the list is still being narrowed.
 */
export function parseCommand(text, commands = CORE_COMMANDS) {
  const [, word = '', rest] = /^(\S*)(\s+[\s\S]*)?$/.exec(String(text || '').trimStart()) || [];
  const name = word.toLowerCase();
  return {
    name,
    args: (rest || '').trim(),
    typingName: rest === undefined,
    // A command's own name first, then one it's also called.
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
 * Atmos's commands, those that are here: `power`, `terminal`… say whether each is;
 * `outside`, for the `atmos` command: what the launcher leaves out too (OUTSIDE_COMMANDS says why).
 */
export function commandList({ power = false, terminal = false, files = false, screenshot = false, scale = false, restack = false, audio = false, outside = false } = {}) {
  return [
    ...CORE_COMMANDS,
    ...(outside ? [...OUTSIDE_COMMANDS, SWITCH_COMMAND, RELOAD_COMMAND] : []),
    ...(audio ? [OUTPUT_COMMAND] : []), ...(audio && outside ? [VOLUME_COMMAND] : []),
    ...(scale && outside ? [SCALE_COMMAND] : []),
    ...(terminal ? [TERMINAL_COMMAND] : []), ...(files ? [FILES_COMMAND] : []),
    ...(screenshot && outside ? [SCREENSHOT_COMMAND, RECORD_COMMAND] : []),
    ...(power && outside ? POWER_COMMANDS : []),
    ...(power && !restack ? [POWER_LIST] : []),
    ...(restack ? [...(outside ? [ORDER_COMMAND] : []), ...(power ? [POWER_COMMAND] : []), RESTACK_COMMAND, INTRO_COMMAND] : []),
  ];
}

const runs = (command, target = null) => ({ run: { command, target } });
const completes = text => ({ complete: text });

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

function panelRow(panel, activePanel) {
  return {
    app: true,
    title: panel.label || panel.id,
    sub: panel.id === activePanel ? 'Showing now' : '',
    ...(panel.icon ? { mark: panel.icon } : { glyph: 'window' }),
    enter: runs('switch', panel.id),
    tab: completes(panel.label || panel.id),
  };
}

function pageRow(page) {
  return {
    title: `Settings → ${page.label}`,
    sub: page.about || '',
    glyph: page.glyph || 'settings',
    enter: runs('settings', page.id),
    tab: completes(`settings ${page.label}`),
  };
}

/** The name a command completes to: its own, or the alias being typed (pause). */
function shownName(item, typed = '') {
  if (!typed || item.name.startsWith(typed)) return item.name;
  return item.aliases?.find(alias => alias.startsWith(typed)) || item.name;
}

function commandRow(item, typed = '') {
  const name = shownName(item, typed);
  // Something to type: Enter gives it a space. The rest run.
  const more = item.takesArgs;
  // A real choice inside: Files takes a path and Terminal `new`, typed, and neither has a list worth going in for.
  const inside = more || (item.optionalArgs && !item.noInside);
  return {
    title: titleOf(item),
    glyph: item.glyph || 'command',
    enter: more ? completes(`${name} `) : runs(item.name),
    tab: completes(`${name}${inside ? ' ' : ''}`),
    ...(inside ? { more: true } : {}),
  };
}

/**
 * theme: every theme with nothing typed, else those whose name starts so.
 * `themes`: { list: [{ id, label }], current }.
 */
function themeRows(args, themes) {
  const rows = matchTargets(args, themes?.list || []).map(theme => ({
    title: theme.label, sub: theme.id === themes?.current ? 'The theme now' : '',
    enter: runs('theme', theme.id), tab: completes(`theme ${theme.label}`),
  }));
  return rows.length ? rows : [{ note: `There's no theme called “${args}”.` }];
}

/** The theme's colours you can set, by their name in Settings → Appearance. */
const COLOUR_NAMES = Object.freeze([{ id: 'positive', label: 'Positive' }, { id: 'negative', label: 'Negative' }, { id: 'tint', label: 'Accent' }]);

/**
 * colour: one of those, then a colour ("efeff2", "#efeff2", "fff") or "reset" for the theme's own. In a shell a # starts
 * a comment, so it's never needed. `colours`: { positive, negative, tint } as they are now, '#rrggbb'.
 */
function colourRows(args, colours) {
  const [word = '', value = '', ...more] = lower(args).split(/\s+/).filter(Boolean);
  const named = COLOUR_NAMES.filter(item => lower(item.label).startsWith(word));
  if (!named.length) return [{ note: `There’s no colour called “${word}”: positive, negative or accent.` }];
  if (!value) return named.map(item => ({ title: item.label, sub: colours?.[item.id] || '', enter: completes(`colour ${lower(item.label)} `), tab: completes(`colour ${lower(item.label)} `) }));
  const { id, label } = named[0], row = (title, target) => [{ title, sub: `${colours?.[id] || ''} now`.trim(), enter: runs('colour', `${id}:${target}`) }];
  if (value === 'reset' && !more.length) return row(`${label}: the theme’s own`, 'reset');
  const hex = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/.exec(value)?.[1];
  if (!hex || more.length) return [{ note: `${label} takes six letters and numbers, like efeff2, or reset.` }];
  return row(`${label}: #${hex.length === 3 ? [...hex].map(x => x + x).join('') : hex}`, `#${hex.length === 3 ? [...hex].map(x => x + x).join('') : hex}`);
}

/**
 * font: the fonts whose name has what's typed in it (those starting so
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
    enter: runs('font', font.id), tab: completes(`font ${font.label}`),
  }));
  if (ranked.length > FONT_ROWS) rows.push({ note: `${ranked.length - FONT_ROWS} more: type more of the name.` });
  return rows;
}

/**
 * scale: the scales Settings → Desktop offers, those starting with
 * what's typed. `scale`: { choices: [{ percent, label }], current (percent or null) }.
 */
function scaleRows(args, scale) {
  const query = lower(args).trim().replace(/%$/, '');
  const choices = (scale?.choices || []).filter(choice => Number.isInteger(choice.percent) && String(choice.percent).startsWith(query));
  const rows = choices.map(choice => ({
    title: choice.label || `${choice.percent}%`, sub: choice.percent === scale.current ? 'The scale now' : '',
    enter: runs('scale', String(choice.percent)), tab: completes(`scale ${choice.percent}`),
  }));
  return rows.length ? rows : [{ note: `The scale takes ${(scale?.choices || []).map(choice => choice.percent).join(', ') || 'a percentage'}.` }];
}

/** An output's icon, by what its name says it is. */
const outputGlyph = name => (/head(phone|set)|earbud|airpod|buds/i.test(name) ? 'headphones' : /hdmi|displayport|monitor|\btv\b/i.test(name) ? 'monitor' : 'volume2');

/**
 * output: the outputs to play through, those named by what's typed (their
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
    glyph: outputGlyph(`${output.label} ${output.detail || ''}`), enter: runs('output', { sink: output.sink, port: output.port ?? null, label: output.label }), tab: completes(`output ${output.label}`),
  }));
  return rows.length ? rows : [{ note: `No output is called \u201c${args}\u201d.` }];
}

/**
 * volume: Mute (or Unmute), then the levels; a number typed, that level.
 * `audio.volume`: { percent, muted } or null.
 */
function volumeRows(args, audio) {
  const volume = audio?.volume ?? null;
  const query = lower(args).trim().replace(/%$/, '');
  const level = percent => ({
    title: `${percent}%`, sub: percent === volume?.percent && !volume.muted ? 'The volume now' : '',
    enter: runs('volume', String(percent)), tab: completes(`volume ${percent}`),
  });
  const mute = {
    title: volume?.muted ? 'Unmute' : 'Mute', sub: volume ? `The volume now: ${volume.percent}%${volume.muted ? ', muted' : ''}` : '',
    enter: runs('volume', 'mute'), tab: completes('volume mute'),
  };
  if (!query) return [mute, ...VOLUME_LEVELS.map(level)];
  if ('mute'.startsWith(query) || 'unmute'.startsWith(query)) return [mute];
  if (/^[0-9]{1,3}$/.test(query) && Number(query) <= 100) return [level(Number(query))];
  return [{ note: 'Volume takes a level from 0 to 100, or mute.' }];
}

/**
 * What's listed for `text`: { parsed, rows, rail }
 *   rows     { title, sub, danger, enter, tab } or { note }, where enter and tab are
 *            { run: { command, target } } or { complete: text }, and tab may be null (Tab moves on)
 *   rail     whether they're drawn as the strip of icons
 *
 *   panels        [{ id, label, icon }] the apps there are (panel-registry.js); activePanel, the one showing
 *   pages         Settings' pages (SETTINGS_PAGES)
 *   apps          { list }: the installed apps, or null until they're read
 *   power, terminal, files, screenshot, restack   whether each is here
 *   outside       from the `atmos` command
 *   audio         { outputs, volume }: the sound as sound.cjs says, each null until it's read
 */
export function suggest(text, { panels = [], activePanel = null, pages = SETTINGS_PAGES, power = false, outside = false, terminal = false, files = false, screenshot = false, restack = false, themes = null, colours = null, fonts = null, scale = null, apps = null, audio = null } = {}) {
  const commands = commandList({ power, terminal, files, screenshot, scale: !!scale, restack, audio: !!audio, outside });
  const parsed = parseCommand(text, commands);
  const result = rows => ({ parsed, rows, rail: false });
  // A rail of icons, if they all have one: apps and commands by name, and what's inside one when each has a picture of
  // its own (Power, Settings, sound outputs). What has to be read (files, a note) is a list.
  const railed = rows => ({ ...result(rows), rail: rows.every(row => row.icon || row.mark || row.glyph) });
  // A panel Atmos has a command for (Terminal, Files) is that command's row:
  // the command knows what opening it means. The panel's icon stays.
  const ownCommandOf = panel => commands.find(item => item.label === panel.label) || null;
  // Atmos's own command for a panel (terminal, files, settings) wears the panel's icon, listed at rest or found by
  // typing all of its name, as it does found by a part.
  const ownRow = (item, typed = '') => {
    const row = commandRow(item, typed);
    const panel = panels.find(each => each.label === item.label);
    if (!panel?.icon) return row;
    const { glyph, ...rest } = row;
    return { ...rest, app: true, mark: panel.icon };
  };
  const panelEntry = panel => {
    const item = ownCommandOf(panel);
    if (!item) return panelRow(panel, activePanel);
    const { glyph, ...row } = commandRow(item);
    return { ...row, app: true, ...(panel.icon ? { mark: panel.icon } : { glyph }) };
  };
  // Plugins is a command, and that page of Settings: once, by its own name.
  const pagesHere = pages.filter(page => page.id !== 'extensions');
  // A sum: its answer alone, which Enter copies (sum.js).
  const answer = sumAnswer(text);
  if (answer) return railed([{ title: answer.shown, glyph: 'equal', enter: runs('copy', answer.copy), tab: null }]);
  if (parsed.typingName) {
    // Nothing typed: Atmos's own few, a rail of icons, the computer's own last; typing finds the rest, apps among them.
    if (!parsed.name) {
      if (panels.length && !String(text || '').trim()) {
        const first = AT_REST.map(name => {
          const item = commands.find(each => each.name === name);
          if (item) return ownRow(item);
          const panel = panels.find(each => each.id === name);
          return panel ? panelRow(panel, activePanel) : null;
        }).filter(Boolean);
        if (first.length) return railed(first);
      }
      return result(commands.map(item => ownRow(item)));
    }
    // A name: Atmos's command of that name; an app whose name starts so; Atmos's other commands that start so; a page of
    // Settings that does; installed apps; then a word that starts so ("chat" finds matrix-chat); lastly anything that
    // says it in so many words (install: Plugins). A plugin can't take Enter from Atmos's command of that name by
    // naming its app after it.
    const isNamed = item => item.name === parsed.name || !!item.aliases?.includes(parsed.name);
    const found = matchCommands(parsed.name, commands);
    const named = parsed.name.length >= 2;
    // An app from its first letter.
    const panelHits = named ? targetMatches(parsed.name, panels)
      : { starts: panels.filter(panel => lower(panel.label).startsWith(parsed.name)), wordStarts: [] };
    const pageHits = named ? targetMatches(parsed.name, pagesHere) : { starts: [], wordStarts: [] };
    // Installed apps by name ("steam"): after Atmos's own places and the
    // commands of that name, before the looser matches.
    const appHits = appMatches(parsed.name, apps);
    const appRows = [...appHits.starts, ...appHits.words].slice(0, APP_ROWS).map(appRow);
    const appStarts = appRows.slice(0, appHits.starts.length);
    const said = named ? commands.filter(item => !found.includes(item) && (wordsMatch(parsed.name, [item.label, item.name]) || commandWords(item).flatMap(words).some(saysSo(parsed.name)))) : [];
    const rows = uniqueRows([
      ...found.filter(item => isNamed(item)).map(item => ownRow(item, parsed.name)),
      ...panelHits.starts.map(panelEntry),
      ...found.filter(item => !isNamed(item)).map(item => ownRow(item, parsed.name)),
      ...pageHits.starts.map(pageRow),
      ...appStarts,
      ...panelHits.wordStarts.map(panelEntry),
      ...pageHits.wordStarts.map(pageRow),
      ...appRows.slice(appHits.starts.length),
      ...said.map(item => commandRow(item)),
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
      ...commands.filter(item => wordsMatch(whole, commandWords(item))).map(item => commandRow(item)),
      ...pagesHere.filter(page => wordsMatch(whole, ['settings', page.label, page.about, page.also])).map(pageRow),
      ...[...hits.starts, ...hits.words].slice(0, APP_ROWS).map(appRow),
    ]);
    return railed(found);
  }

  if (command.name === 'power') {
    // By another of its names (`lock `) it's Power itself.
    const inside = parsed.name === 'power' ? matchTargets(args, POWER_INSIDE) : [];
    if (!inside.length) return parsed.name === 'power' ? result([{ note: 'Power takes lock, sleep, restart, shut down or log out.' }]) : railed([ownRow(command)]);
    return railed(inside.map(({ id, label, about, glyph, danger = false }) => ({
      title: label, sub: about, glyph, danger, enter: runs('power', id), tab: danger ? null : completes(`power ${label.toLowerCase()}`),
    })));
  }
  if (command.name === 'screenshot') {
    const found = matchTargets(args, SCREENSHOT_MODES).map(mode => ({
      title: mode.label, sub: mode.about,
      enter: runs('screenshot', mode.id), tab: completes(`screenshot ${mode.id}`),
    }));
    return result(found.length ? found : [{ note: 'Screenshot takes region, window or screen.' }]);
  }
  if (command.name === 'sort') {
    const typed = args.trim().toLowerCase();
    const found = ORDER_CHOICES.filter(choice => choice.id.startsWith(typed)).map(choice => ({
      title: choice.label, sub: choice.about,
      enter: runs('sort', choice.id === 'undo' ? 'undo' : null), tab: completes(`sort ${choice.id}`),
    }));
    return result(found.length ? found : [{ note: 'Sort takes undo, or nothing.' }]);
  }
  if (command.name === 'terminal') {
    if (!args) return railed([ownRow(command)]);
    return result('new'.startsWith(lower(args).trim()) ? [{ title: 'New terminal tab', glyph: 'terminal', enter: runs('terminal', 'new'), tab: completes('terminal new') }]
      : [{ note: 'Terminal takes new, or nothing.' }]);
  }
  if (command.name === 'files') {
    // A path (from / or ~) is passed on as typed: the main process checks it; the bar lists no folders.
    const where = args;
    if (!where) return railed([ownRow(command)]);
    if (where.startsWith('/') || where === '~' || where.startsWith('~/')) {
      return result([{ title: `Open \u201c${where}\u201d`, sub: 'In Atmos Files, in a new tab', enter: runs('files', where), tab: null }]);
    }
    return result([{ note: "Files takes a folder's path, from / or ~, or nothing." }]);
  }
  if (command.name === 'switch') {
    const found = matchTargets(args, panels);
    if (found.length) return result(found.map(panel => panelRow(panel, activePanel)));
    const said = commands.filter(item => wordsMatch(args, commandWords(item))).map(item => commandRow(item));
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
      return result([{ title: `Wallpaper: ${said}`, sub: `Its adjustments (${adjustment.range})`,
        enter: runs('wallpaper', `adjust:${adjustment.id}:${number}`) }]);
    }
    const found = matchTargets(args, WALLPAPER_ACTIONS).map(action => ({
      title: action.label, sub: action.about,
      enter: runs('wallpaper', action.id), tab: completes(`wallpaper ${action.id}`),
    }));
    return result(found.length ? found : [{ note: 'Wallpaper takes choose or paste, or an adjustment and a number (blur 20, brightness 80).' }]);
  }
  if (command.name === 'theme') return result(themeRows(args, themes));
  if (command.name === 'colour') return result(colourRows(args, colours));
  if (command.name === 'font') return result(fontRows(args, fonts));
  if (command.name === 'scale') return result(scaleRows(args, scale));
  if (command.name === 'output') return railed(outputRows(args, audio));
  if (command.name === 'volume') return result(volumeRows(args, audio));
  // Takes nothing: words after its name are a search ("reload atmos"), if they find anything; else it runs.
  if (args) {
    const said = commands.filter(item => wordsMatch(`${parsed.name} ${args}`, commandWords(item)));
    if (said.length) return result(said.map(item => commandRow(item)));
  }
  return result([{ title: titleOf(command), glyph: command.glyph || 'command', enter: runs(command.name), tab: completes(command.name) }]);
}
