/**
 * rev/ commands: what Atmos's command bar (command-bar.js) offers for what's
 * typed. Pure: parsing, matching and cleaning what extensions send, so it can
 * be tested on its own.
 *
 * In Atmos's own bar everything typed is a command, so the prefix is
 * optional ("switch finance"); a message bar that also takes commands
 * (Matrix Chat's) needs it to tell the two apart ("rev/switch finance").
 * After a command's name, "/" and a space are the same: rev/switch/finance.
 *
 * Commands are Atmos's own (CORE_COMMANDS) and those extensions declare in
 * "contributes.commands" (SDK 1.3), all listed, by what's showing: the
 * panel the bar is for, other panels, widgets, Atmos's own, then
 * extensions with nothing showing (by name), each under a heading.
 */
export const PREFIX = 'rev/';

/** Atmos's own commands, in the order the bar lists them. */
export const CORE_COMMANDS = Object.freeze([
  { name: 'sidebar', about: 'Open or close the sidebar' },
  { name: 'sidebar-side', about: 'Move the sidebar to the other side' },
  { name: 'settings', args: 'page', about: 'Open Settings, or one of its pages', optionalArgs: true },
  { name: 'extensions', about: 'Install, update and remove extensions' },
  { name: 'switch', args: 'panel', about: 'Show another panel', takesArgs: true },
  { name: 'widget', args: 'widget [fold|hide|top|bottom…]', about: 'Show, fold, hide or dock a sidebar widget', takesArgs: true },
  // These change a setting (Settings' own setters, saved as Settings saves
  // them): `settings` rows are never chosen for you from an extension's text
  // or in a bar an extension opened (choosableForUser).
  // Enter on a name lists its choices (takesArgs): nothing changes without one.
  { name: 'theme', args: 'theme|dark|light', about: 'Switch the theme', takesArgs: true, settings: true },
  { name: 'font', args: 'font', about: 'Switch the font (type part of its name)', takesArgs: true, settings: true },
  { name: 'wallpaper', args: 'next|choose|paste', about: 'Choose a wallpaper, the next one in its folder, or paste one', optionalArgs: true, settings: true },
  { name: 'reload', about: 'Reload Atmos' },
].map(Object.freeze));

/**
 * The power commands, Atmos's own too, listed only in the Atmos session on
 * Linux (`suggest`'s `power`; power.cjs does them). Those that end what
 * you're doing (`confirm`) take two steps: Enter on the name lists one red
 * row ("Shut down now"), and that row runs it.
 */
export const POWER_COMMANDS = Object.freeze([
  { name: 'lock', about: 'Lock the screen (Super+L)' },
  { name: 'sleep', about: 'Lock the screen and put the computer to sleep', aliases: ['suspend'] },
  { name: 'logout', about: 'Close Atmos and go back to the login screen', aliases: ['log-out'], confirm: 'Log out now' },
  { name: 'reboot', about: 'Restart the computer', aliases: ['restart'], confirm: 'Restart now' },
  { name: 'shutdown', about: 'Shut down the computer', aliases: ['poweroff', 'power-off'], confirm: 'Shut down now' },
].map(Object.freeze));

/** rev/terminal: Atmos's Terminal panel, listed only where it is (Linux; `suggest`'s `terminal`). */
export const TERMINAL_COMMAND = Object.freeze({ name: 'terminal', args: 'new', about: 'Open the terminal, or a new tab in it', optionalArgs: true });

/** rev/files: Atmos Files, listed only where it is (Linux, switched on; `suggest`'s `files`); a folder's path opens a tab there. */
export const FILES_COMMAND = Object.freeze({ name: 'files', args: 'folder', about: 'Open Atmos Files, or a folder in it', optionalArgs: true });

/**
 * rev/find: fast search (the file index): files in your home by name, as
 * Files' search box finds them (files:index-search, every result checked by
 * the main process); Enter opens one (checked again, files:index-open),
 * Shift+Enter shows it in its folder. Listed where Atmos Files is.
 */
export const FIND_COMMAND = Object.freeze({ name: 'find', args: 'name', about: 'Find files in your home by name (ext:png, in:Music, -draft…)', takesArgs: true, aliases: ['locate'] });

/**
 * rev/restack: Atmos's windows put right (main.js shell:restack), with the
 * shell's windows (`suggest`'s `restack`): re-stacked, back on the screen,
 * nothing held, so a stuck window never needs a log-out.
 */
export const RESTACK_COMMAND = Object.freeze({ name: 'restack', about: 'Put Atmos\u2019s windows right: on top as they should be, back on the screen, nothing stuck', aliases: ['reset-windows'] });

/** rev/screenshot: the snipping tool, in the Atmos session on Linux (`suggest`'s `screenshot`). */
export const SCREENSHOT_COMMAND = Object.freeze({ name: 'screenshot', args: 'region|window|screen', about: 'Take a screenshot (Super+Shift+S)', optionalArgs: true, aliases: ['snip'] });
export const SCREENSHOT_MODES = Object.freeze([
  { id: 'region', label: 'Region', about: 'Drag an area, or click a window' },
  { id: 'window', label: 'Window', about: 'Click a window' },
  { id: 'screen', label: 'Screen', about: 'The whole screen' },
].map(Object.freeze));

/** What `rev/wallpaper <what>` does; on its own, Enter chooses (the picker). */
export const WALLPAPER_ACTIONS = Object.freeze([
  { id: 'choose', label: 'Choose', about: 'Pick an image file' },
  { id: 'next', label: 'Next', about: 'The next image in the current wallpaper\u2019s folder' },
  { id: 'paste', label: 'Paste', about: 'Use the image you copied' },
].map(Object.freeze));

/** rev/scale: the display scale, where Settings → Display sets it (the Atmos session on Hyprland; `suggest`'s `scale`). */
export const SCALE_COMMAND = Object.freeze({ name: 'scale', args: '125|150…', about: 'Set the display scale (Settings → Display)', takesArgs: true, settings: true });

/** How many fonts rev/font lists at once: type more of a name for the rest. */
export const FONT_ROWS = 12;
/** How many installed apps a name lists at once. */
export const APP_ROWS = 8;
const ICON_DATA = /^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;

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
  for (const app of apps.list) {
    const name = lower(app.name);
    if (name.startsWith(text)) starts.push(app);
    else if ([...words(app.name), ...words(app.generic), ...(app.keywords || []).flatMap(words)].some(word => word.startsWith(text)) || name.includes(` ${text}`)) others.push(app);
  }
  return { starts, words: others };
}

function appRow(app) {
  return {
    title: app.name, sub: app.generic || 'Open this app', action: 'Open',
    ...(typeof app.icon === 'string' && ICON_DATA.test(app.icon) ? { icon: app.icon } : {}),
    // Started by Core only (apps:launch); never chosen for you from an extension's text.
    enter: runs('launch', app.id), tab: null, launch: true,
  };
}

/**
 * Whether the bar may choose `row` for the user (the default row, or by
 * Tab); ↑↓ and a click choose any. `typedBy`: { extension, text } when text
 * an extension put there is in the bar; `opener`: { extension } when an
 * extension opened it. Never then: another extension's row while a command
 * name it typed is in the bar; a destructive row; and a row that changes a
 * setting (rev/theme, rev/font, rev/scale, rev/wallpaper), so an extension
 * can't line one up for your next Enter.
 */
export function choosableForUser(row, { typedBy = null, opener = null } = {}) {
  if (typedBy && parseCommand(typedBy.text).name && fromAnotherExtension(row, typedBy.extension)) return false;
  if (row?.danger && [opener, typedBy].some(by => by && fromAnotherExtension(row, by.extension))) return false;
  // Atmos's own destructive rows (Shut down now) likewise: any extension's text or bar.
  if (row?.danger && !row.enter?.run?.source && (opener || typedBy)) return false;
  if ((row?.settings || row?.launch) && (opener || typedBy)) return false;
  return true;
}

/**
 * What `rev/widget <widget> <what>` does, offered by the widget's state
 * (widgetActions()): a widget is { id, label, enabled, open, docked
 * ('top' | 'bottom' | null), away (shown beside other panels only) }.
 */
export function widgetActions(widget) {
  if (widget.id === ALL_WIDGETS) {
    return [
      { id: 'fold', label: 'Fold all', about: 'Close every widget to its header' },
      { id: 'unfold', label: 'Unfold all', about: 'Open every widget' },
    ];
  }
  if (!widget.enabled) {
    return [{ id: 'show', label: 'Show', about: 'Put it back in the sidebar, open' }];
  }
  // What changes something first (unfold a folded one, undock a docked one).
  const fold = { id: 'fold', label: 'Fold', about: 'Close it to its header' };
  const unfold = { id: 'unfold', label: 'Unfold', about: 'Open it in place' };
  const top = { id: 'top', label: 'Dock to top', about: 'Pin it above the others' };
  const bottom = { id: 'bottom', label: 'Dock to bottom', about: 'Pin it below the others' };
  const release = { id: 'release', label: 'Undock', about: 'Back among the others' };
  return [
    { id: 'show', label: 'Show', about: 'Open the sidebar on it' },
    ...(widget.open ? [fold, unfold] : [unfold, fold]),
    ...(widget.docked ? [release] : []),
    ...(widget.docked === 'top' ? [bottom] : widget.docked === 'bottom' ? [top] : [top, bottom]),
    { id: 'hide', label: 'Hide', about: 'Take it out of the sidebar (rev/widget brings it back)' },
  ];
}

/** The pseudo-widget every widget's fold and unfold apply to (`rev/widget all fold`). */
export const ALL_WIDGETS = 'all';
const allWidgets = Object.freeze({ id: ALL_WIDGETS, label: 'All widgets', enabled: true });

/**
 * `rev/widget` text after the name: { widget, rest } when it starts with a
 * widget's name (the longest that fits; "all" is every widget), else
 * { widget: null, rest: args }, a widget's name being typed.
 */
export function widgetArgs(args, widgets = []) {
  const text = lower(args).replace(/\s+/g, ' ').trimStart();
  let best = null;
  for (const widget of [{ ...allWidgets, label: 'all' }, allWidgets, ...widgets]) {
    for (const name of [lower(widget.label), lower(widget.id)]) {
      if (!name || !(text === name || text.startsWith(`${name} `))) continue;
      if (!best || name.length > best.name.length) best = { widget: widget.id === ALL_WIDGETS ? allWidgets : widget, name };
    }
  }
  if (best) return { widget: best.widget, rest: text.slice(best.name.length).trim() };
  // The start of a name only one widget has, then a space: rev/widget perf fold.
  const words = text.split(' ');
  for (let count = words.length - 1; count >= 1; count--) {
    const start = words.slice(0, count).join(' ');
    const { starts } = targetMatches(start, [...widgets, allWidgets]);
    if (starts.length === 1) return { widget: starts[0], rest: words.slice(count).join(' ').trim() };
  }
  return { widget: null, rest: String(args || '').trim() };
}

function widgetState(widget) {
  if (!widget.enabled) return 'Hidden: Enter puts it back';
  const parts = [widget.open ? 'Open' : 'Folded'];
  if (widget.docked) parts.push(`docked to the ${widget.docked}`);
  if (widget.away) parts.push('shown beside other panels');
  return parts.join(' · ');
}

function widgetRow(widget, { prefixed = false } = {}) {
  if (widget.id === ALL_WIDGETS) {
    return { title: prefixed ? 'Sidebar → All widgets' : 'All widgets', sub: 'Fold or unfold every widget', action: 'Choose', enter: completes(`${PREFIX}widget all `), tab: completes(`${PREFIX}widget all `) };
  }
  return {
    title: prefixed ? `Sidebar → ${widget.label}` : widget.label,
    sub: widgetState(widget),
    action: 'Show',
    enter: runs('widget', `${widget.id}:show`),
    tab: completes(`${PREFIX}widget ${widget.label} `),
  };
}

/**
 * Settings' pages, as `rev/settings <page>` names them. "Atmos" isn't a page
 * any more: Atmos's version and updates are at the top of the page list,
 * shown by it. Atmos Browser's settings are on its new tab (SETTINGS_ELSEWHERE).
 */
export const SETTINGS_PAGES = Object.freeze([
  { id: 'atmos', label: 'Atmos', about: 'Its version and updates, at the top of Settings' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'sidebar', label: 'Sidebar' },
  { id: 'panels', label: 'Panels' },
  { id: 'hotkeys', label: 'Hotkeys', about: 'Every keyboard shortcut' },
  { id: 'extensions', label: 'Extensions' },
  { id: 'system', label: 'System' },
].map(Object.freeze));

/** What Settings used to have that's elsewhere now: `rev/settings <name>` says where. */
export const SETTINGS_ELSEWHERE = Object.freeze([
  { id: 'browser', label: 'Browser', note: `Atmos Browser’s settings are on its new tab (the “Browser settings” card), or ${PREFIX}browser-settings.` },
].map(Object.freeze));

// Where Atmos's own commands sit among extensions' (see commandList()).
const CORE_RANK = 3;

/** Whether a message bar holds a command (text starting with rev/). */
export function isCommand(text) {
  return /^\s*rev\//i.test(String(text || ''));
}

/**
 * Split "rev/switch/finance" (or "switch finance", or "/switch finance")
 * into { name: 'switch', args: 'finance', typingName, command }.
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
export function matchCommands(name, commands = CORE_COMMANDS) {
  const query = lower(name);
  return commands.filter(item => item.name.startsWith(query) || item.aliases?.some(alias => alias.startsWith(query)));
}

const words = value => lower(value).split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Targets ({ id, label }) whose label or id starts with the query, then
 * those with a word that does ("chat" finds matrix-chat), each in their own
 * order. Not the middle of a word: "si" isn't Music.
 */
export function matchTargets(query, targets) {
  const { starts, wordStarts } = targetMatches(query, targets);
  return [...starts, ...wordStarts];
}

function targetMatches(query, targets) {
  const text = lower(query).trim();
  if (!text) return { starts: [...targets], wordStarts: [] };
  const starts = [], wordStarts = [];
  for (const target of targets) {
    const label = lower(target.label), id = lower(target.id);
    if (label.startsWith(text) || id.startsWith(text)) starts.push(target);
    else if ([...words(label), ...words(id)].some(word => word.startsWith(text))) wordStarts.push(target);
  }
  return { starts, wordStarts };
}

/**
 * Every command in the order the bar lists them, each with `source` (the
 * extension's "plugin:<id>", or null for Atmos's own), `sourceLabel`,
 * `sourceCommunity` (a community extension's: its name is marked, Q22) and
 * `rank`. `sources` is what extension-frame-host.js extensionCommandSources()
 * gives: [{ extension, label, rank, commands, community }]; `power`, `terminal` and
 * `screenshot`, whether the power commands (POWER_COMMANDS), rev/terminal
 * and rev/screenshot are listed.
 */
export function commandList(sources = [], { power = false, terminal = false, files = false, screenshot = false, scale = false, restack = false } = {}) {
  const of = source => (source.commands || []).map(command => ({ ...command, source: source.extension, sourceLabel: source.label, sourceCommunity: source.community === true, rank: source.rank }));
  // By what's showing; extensions equally far away by name.
  const sorted = [...sources].sort((a, b) => a.rank - b.rank || String(a.label).localeCompare(String(b.label)));
  return [
    ...sorted.filter(source => source.rank < CORE_RANK).flatMap(of),
    ...[...CORE_COMMANDS, ...(scale ? [SCALE_COMMAND] : []), ...(terminal ? [TERMINAL_COMMAND] : []), ...(files ? [FILES_COMMAND, FIND_COMMAND] : []), ...(screenshot ? [SCREENSHOT_COMMAND] : []), ...(restack ? [RESTACK_COMMAND] : []), ...(power ? POWER_COMMANDS : [])].map(command => ({ ...command, source: null, sourceLabel: null, sourceCommunity: false, rank: CORE_RANK })),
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
export function findRows(items, home = '') {
  return (Array.isArray(items) ? items : []).slice(0, 12).map(item => {
    const name = typeof item?.name === 'string' ? item.name : item?.name?.text ?? '';
    const rel = typeof item?.rel === 'string' ? item.rel : item?.rel?.text ?? '';
    return {
      title: findName(name), sub: rel ? `~/${findName(rel)}` : '~', hint: item.kind === 'folder' ? 'folder' : '',
      action: 'Open', enter: runs('find-open', String(item.entry)), tab: null, id: String(item.entry),
    };
  });
}
const runsExtension = (command, source, args = '', value = null) => ({ run: { command: command.name, source, args, value } });
// `prefer`: the command the text is for when two share its name (the one whose row completed it).
const completes = (text, prefer = null) => (prefer ? { complete: text, prefer } : { complete: text });
const ownedBy = item => (item.source ? { name: item.name, source: item.source } : null);
// A row whose extension is a community one (Q22): the bar draws the mark beside its `source`, or its title when it has none.
const marked = community => (community === true ? { community: true } : {});

function panelRow(panel, activePanel) {
  return {
    ...marked(panel.community),
    title: panel.label || panel.id,
    sub: panel.id === activePanel ? 'Showing now' : 'Switch to this panel',
    action: 'Switch',
    enter: runs('switch', panel.id),
    tab: completes(`${PREFIX}switch ${panel.label || panel.id}`),
  };
}

function pageRow(page) {
  return {
    title: `Settings → ${page.label}`,
    sub: page.about || 'Open this page of Settings',
    action: 'Open',
    enter: runs('settings', page.id),
    tab: completes(`${PREFIX}settings ${page.label}`),
  };
}

/**
 * Every command, under a heading for each extension (Atmos's under
 * "Atmos"), when they come from more than one; rows under a heading don't
 * repeat whose they are.
 */
function grouped(commands) {
  const groups = [];
  for (const item of commands) {
    const key = item.source || '';
    if (groups.at(-1)?.key !== key) groups.push({ key, label: item.sourceLabel || 'Atmos', community: item.sourceCommunity === true, items: [] });
    groups.at(-1).items.push(item);
  }
  if (groups.length < 2) return commands.map(commandRow);
  // The heading says whose (marked if a community extension's); the rows under it don't again.
  return groups.flatMap(group => [{ heading: group.label, ...marked(group.community) }, ...group.items.map(item => {
    const row = { ...commandRow(item), source: '' };
    delete row.community;
    return row;
  })]);
}

/** A command as a row while its name is being typed. */
/** The name a command is shown by: its own, or the alias being typed (rev/pause). */
function shownName(item, typed = '') {
  if (!typed || item.name.startsWith(typed)) return item.name;
  return item.aliases?.find(alias => alias.startsWith(typed)) || item.name;
}

function commandRow(item, typed = '') {
  const name = shownName(item, typed);
  // Something to type, or choices to pick from (rev/leave's "Leave X"):
  // Enter gives it a space. The rest run.
  // A power command that asks first: Enter gives it a space, which lists its red row.
  const more = item.takesArgs || !!item.confirm || (item.source && item.suggests);
  return {
    title: `${PREFIX}${name}`,
    hint: item.args || '',
    // Its other names, so either finds it: "Play or pause · rev/pause".
    sub: [item.about || '', ...[item.name, ...(item.aliases || [])].filter(other => other !== name).map(other => `${PREFIX}${other}`)].filter(Boolean).join(' · '),
    source: item.sourceLabel || '',
    ...marked(item.source ? item.sourceCommunity : false),
    enter: more ? completes(`${PREFIX}${name} `, ownedBy(item)) : item.source ? runsExtension(item, item.source) : runs(item.name),
    tab: completes(`${PREFIX}${name}${more || item.optionalArgs ? ' ' : ''}`, ownedBy(item)),
  };
}

/** The list with `prefer` (a name and its extension) first among those of its name, so the text resolves to it. */
function preferring(commands, prefer) {
  if (!prefer) return commands;
  const chosen = item => item.name === prefer.name && item.source === prefer.source;
  return [...commands.filter(chosen), ...commands.filter(item => !chosen(item))];
}

/**
 * What the bar lists for `text`:
 *   { parsed, rows, ask, options }
 *   rows     { title, hint, sub, source, community, action, danger, stale, enter, tab }
 *            where enter and tab are { run: { command, target } } (Atmos's),
 *            { run: { command, source, args, value } } (an extension's) or
 *            { complete: text, prefer? }, and tab may be null (nothing to
 *            complete: Tab moves on); stale: an extension's row answering
 *            what was typed before (Enter waits for the answer to this);
 *            or { heading } / { note }
 *   ask      { source, name, args }: the extension to ask what to list
 *            (its command declares "suggests"), or null
 *   options  the options that extension offers, as it last said
 *
 *   panels        [{ id, label }] the panels there are (panel-registry.js)
 *   activePanel   the id of the one showing
 *   pages         Settings' pages (SETTINGS_PAGES)
 *   widgets       the sidebar's widgets ([{ id, label, enabled, open, docked, away }])
 *   sources       extensions' commands (commandList())
 *   fetched       the extension's last answer for its command:
 *                 { source, name, args, rows, options } (cleanSuggestions())
 *   prefer        { name, source }: which command the text means when two
 *                 extensions declare its name (the row that completed it)
 *   power         whether the power commands are listed (the Atmos session on Linux)
 *   terminal      whether rev/terminal is listed (Linux)
 *   files         whether rev/files is listed (Linux, Atmos Files switched on)
 *   screenshot    whether rev/screenshot is listed (the Atmos session on Linux)
 */
/**
 * rev/theme: every theme with nothing typed; "dark" your dark theme (the one
 * you're on if it's dark, else Atmos Dark) and "light" the light one; else
 * those whose name starts so. `themes`: { list: [{ id, label, dark }], current }.
 */
function themeRows(args, themes) {
  const list = themes?.list || [];
  const current = list.find(theme => theme.id === themes?.current) || null;
  const query = lower(args).trim();
  const picked = [];
  if (query && 'dark'.startsWith(query)) picked.push(current?.dark ? current : list.find(theme => theme.dark));
  if (query && 'light'.startsWith(query)) picked.push(list.find(theme => !theme.dark));
  picked.push(...matchTargets(args, list));
  const rows = [...new Set(picked.filter(Boolean))].map(theme => ({
    title: theme.label, sub: theme.id === current?.id ? 'The theme now' : `Switch to ${theme.dark ? 'a dark' : 'a light'} theme`,
    action: 'Use', enter: runs('theme', theme.id), tab: completes(`${PREFIX}theme ${theme.label}`), settings: true,
  }));
  return rows.length ? rows : [{ note: `There's no theme called “${args}”. ${PREFIX}theme lists them.` }];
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
    title: font.label, sub: font.id === fonts.current ? 'The font now' : 'Use this font everywhere in Atmos',
    action: 'Use', enter: runs('font', font.id), tab: completes(`${PREFIX}font ${font.label}`), settings: true,
  }));
  if (ranked.length > FONT_ROWS) rows.push({ note: `${ranked.length - FONT_ROWS} more: type more of the name.` });
  return rows;
}

/**
 * rev/scale: the scales Settings → Display offers, those starting with
 * what's typed. `scale`: { choices: [{ percent, label }], current (percent or null) }.
 */
function scaleRows(args, scale) {
  const query = lower(args).trim().replace(/%$/, '');
  const choices = (scale?.choices || []).filter(choice => Number.isInteger(choice.percent) && String(choice.percent).startsWith(query));
  const rows = choices.map(choice => ({
    title: choice.label || `${choice.percent}%`, sub: choice.percent === scale.current ? 'The scale now' : 'The whole screen\u2019s scale, at once',
    action: 'Use', enter: runs('scale', String(choice.percent)), tab: completes(`${PREFIX}scale ${choice.percent}`), settings: true,
  }));
  return rows.length ? rows : [{ note: `${PREFIX}scale takes ${(scale?.choices || []).map(choice => choice.percent).join(', ') || 'a percentage'}.` }];
}

export function suggest(text, { panels = [], activePanel = null, pages = SETTINGS_PAGES, widgets = [], sources = [], fetched = null, prefer = null, power = false, terminal = false, files = false, screenshot = false, restack = false, themes = null, fonts = null, scale = null, apps = null, found = null } = {}) {
  const commands = commandList(sources, { power, terminal, files, screenshot, scale: !!scale, restack });
  const parsed = parseCommand(text, preferring(commands, prefer));
  const result = rows => ({ parsed, rows, ask: null, options: [] });
  if (parsed.typingName) {
    // Nothing typed yet: every command, by what's showing (the panel the
    // bar is for first), each extension's under its name.
    if (!parsed.name) return result(grouped(commands));
    // A name: Atmos's commands; a panel or a page of Settings whose name
    // starts so (rev/finance, rev/appearance); an extension's command called
    // that; a panel or page with a word that starts so (rev/play's Music,
    // "audio-player"); then extensions' commands that start so. An
    // extension can't push Atmos's own places down by naming a command
    // after one.
    const found = matchCommands(parsed.name, commands);
    const isNamed = item => item.name === parsed.name || !!item.aliases?.includes(parsed.name);
    const named = parsed.name.length >= 2;
    const panelHits = named ? targetMatches(parsed.name, panels) : { starts: [], wordStarts: [] };
    const pageHits = named ? targetMatches(parsed.name, pages) : { starts: [], wordStarts: [] };
    // Widgets by their label only, after everything else: a widget's name
    // never takes Enter from a command, a panel or a page.
    const widgetHits = named ? targetMatches(parsed.name, widgets.map(widget => ({ id: '', label: widget.label, widget }))) : { starts: [], wordStarts: [] };
    const asWidget = hit => widgetRow(hit.widget, { prefixed: true });
    // Installed apps by name ("steam"): after Atmos's own places and the
    // commands of that name, before the looser matches.
    const appHits = appMatches(parsed.name, apps);
    const appRows = [...appHits.starts, ...appHits.words].slice(0, APP_ROWS).map(appRow);
    const appStarts = appRows.slice(0, appHits.starts.length);
    const rows = [
      ...found.filter(item => !item.source).map(item => commandRow(item, parsed.name)),
      ...panelHits.starts.map(panel => panelRow(panel, activePanel)),
      ...pageHits.starts.map(pageRow),
      ...found.filter(item => item.source && isNamed(item)).map(item => commandRow(item, parsed.name)),
      ...appStarts,
      ...panelHits.wordStarts.map(panel => panelRow(panel, activePanel)),
      ...pageHits.wordStarts.map(pageRow),
      ...found.filter(item => item.source && !isNamed(item)).map(item => commandRow(item, parsed.name)),
      ...appRows.slice(appHits.starts.length),
      ...widgetHits.starts.map(asWidget),
      ...widgetHits.wordStarts.map(asWidget),
    ];
    return result(rows.length ? rows : [{ note: `There's no ${PREFIX}${parsed.name}.` }]);
  }
  const { command, args } = parsed;
  if (!command) {
    // Not a command: an app by its whole name ("momentum mod").
    const whole = `${parsed.name} ${args}`.trim();
    const hits = appMatches(whole, apps);
    const found = [...hits.starts, ...hits.words].slice(0, APP_ROWS).map(appRow);
    return result(found.length ? found : [{ note: `There's no ${PREFIX}${parsed.name}. Clear it to see every command.` }]);
  }

  if (command.source) {
    if (!command.suggests) {
      return result([{
        title: `${PREFIX}${command.name}${args ? ` ${args}` : ''}`, sub: command.about || '', source: command.sourceLabel || '', ...marked(command.sourceCommunity),
        action: 'Run', enter: runsExtension(command, command.source, args), tab: completes(`${PREFIX}${command.name} ${args}`, ownedBy(command)),
      }]);
    }
    const ask = { source: command.source, name: command.name, args };
    // Its last answer for this command stands until the next arrives.
    const answer = fetched && fetched.source === command.source && fetched.name === command.name ? fetched : null;
    if (!answer) return { parsed, rows: [{ note: `Asking ${command.sourceLabel || 'the extension'}…` }], ask, options: [] };
    // An answer for what was typed before shows until this one's comes; Enter waits for it.
    const stale = answer.args !== args;
    // Whose these are, when another extension has a command of this name too.
    const shared = commands.filter(item => item.name === command.name).length > 1;
    const rows = answer.rows.map(row => (row.heading !== undefined || row.note !== undefined ? row : {
      title: row.title, sub: row.sub, source: shared ? command.sourceLabel || '' : '', ...marked(shared && command.sourceCommunity), action: row.action || 'Run', danger: row.danger === true, stale,
      enter: runsExtension(command, command.source, args, row.value),
      // Tab puts what the row says to type in the bar (rev/go General); a row without, Tab passes over.
      tab: row.complete ? completes(`${PREFIX}${command.name} ${row.complete}`, ownedBy(command)) : null,
    }));
    return { parsed, rows: rows.length ? rows : [{ note: 'Nothing to choose.' }], ask, options: answer.options };
  }

  if (command.confirm) {
    // Whatever follows the name, the one row: it runs only when chosen.
    return result([{ title: command.confirm, sub: command.about, action: command.confirm.replace(/ now$/, ''), danger: true, enter: runs(command.name), tab: null }]);
  }
  if (command.name === 'screenshot') {
    const found = matchTargets(args, SCREENSHOT_MODES).map(mode => ({
      title: `Screenshot: ${mode.label}`, sub: mode.about, action: 'Take',
      enter: runs('screenshot', mode.id), tab: completes(`${PREFIX}screenshot ${mode.id}`),
    }));
    return result(found.length ? found : [{ note: `${PREFIX}screenshot takes region, window or screen.` }]);
  }
  if (command.name === 'terminal') {
    const rows = [
      { title: 'Terminal', sub: 'Show the Terminal panel', action: 'Open', enter: runs('terminal'), tab: completes(`${PREFIX}terminal `), id: '' },
      { title: 'New terminal tab', sub: 'Another shell, in a new tab', action: 'New', enter: runs('terminal', 'new'), tab: completes(`${PREFIX}terminal new`), id: 'new' },
    ].filter(row => !args || row.id.startsWith(lower(args)) && row.id).map(({ id, ...row }) => row);
    return result(rows.length ? rows : [{ note: `${PREFIX}terminal takes new, or nothing.` }]);
  }
  if (command.name === 'find') {
    const query = args.trim();
    if (!query) return result([{ note: 'Type part of a file\u2019s name (words in any order; "a phrase", -not, *.png, ext:, type:, size:>10mb, modified:<7d, in:, project:).' }]);
    const answer = found?.query === query ? found : null;
    if (found?.error === 'ENOINDEX') return result([{ note: 'Turn on Index my files (Settings \u2192 Panels \u2192 Atmos Files) to find files by name here.' }]);
    if (!answer) return result(found?.rows?.length ? found.rows.map(row => ({ ...row, stale: true })) : [{ note: 'Searching\u2026' }]);
    if (answer.error) return result([{ note: 'That isn\u2019t a search Atmos can run.' }]);
    return result(answer.rows.length ? answer.rows : [{ note: `Nothing in your home is called \u201c${query}\u201d.` }]);
  }
  if (command.name === 'files') {
    // A path (from / or ~) is passed on as typed: the main process checks it; the bar lists no folders.
    // ("/" also parts a command from its args, so the path is read from the text itself, after the name.)
    const where = String(text).trimStart().replace(/^rev\//i, '').replace(/^\//, '').slice(parsed.name.length).trim();
    if (!where) return result([{ title: 'Atmos Files', sub: 'Your files and folders', action: 'Open', enter: runs('files'), tab: completes(`${PREFIX}files `) }]);
    if (where.startsWith('/') || where === '~' || where.startsWith('~/')) {
      return result([{ title: `Open \u201c${where}\u201d`, sub: 'In Atmos Files, in a new tab', action: 'Open', enter: runs('files', where), tab: null }]);
    }
    return result([{ note: `${PREFIX}files takes a folder's path, from / or ~, or nothing.` }]);
  }
  if (command.name === 'switch') {
    const found = matchTargets(args, panels);
    return result(found.length ? found.map(panel => panelRow(panel, activePanel)) : [{ note: `No panel is called “${args}”.` }]);
  }
  if (command.name === 'settings') {
    const found = matchTargets(args, pages).map(pageRow);
    if (!args) found.unshift({ title: 'Settings', sub: 'Where you left it', action: 'Open', enter: runs('settings'), tab: completes(`${PREFIX}settings `) });
    const elsewhere = args ? matchTargets(args, SETTINGS_ELSEWHERE).map(item => ({ note: item.note })) : [];
    return result(found.length || elsewhere.length ? [...found, ...elsewhere] : [{ note: `Settings has no page called “${args}”.` }]);
  }
  if (command.name === 'widget') {
    const { widget, rest } = widgetArgs(args, widgets);
    if (!widget) {
      const found = matchTargets(args, [...widgets, allWidgets]).map(item => widgetRow(item));
      return result(found.length ? found : [{ note: widgets.length ? `No widget is called “${args}”.` : 'The sidebar has no widgets.' }]);
    }
    const actions = matchTargets(rest, widgetActions(widget));
    const name = widget.id === ALL_WIDGETS ? 'all' : widget.label;
    return result(actions.length ? actions.map(action => ({
      title: widget.id === ALL_WIDGETS ? action.label : `${action.label}: ${widget.label}`,
      sub: action.about, action: action.label.split(' ')[0],
      enter: runs('widget', `${widget.id}:${action.id}`),
      tab: completes(`${PREFIX}widget ${name} ${action.id}`),
    })) : [{ note: `${widget.label} can’t “${rest}”. Clear it to see what it can do.` }]);
  }
  if (command.name === 'wallpaper') {
    const found = matchTargets(args, WALLPAPER_ACTIONS).map(action => ({
      title: `${PREFIX}wallpaper ${action.id}`, sub: action.about, action: action.label,
      enter: runs('wallpaper', action.id), tab: completes(`${PREFIX}wallpaper ${action.id}`), settings: true,
    }));
    return result(found.length ? found : [{ note: `${PREFIX}wallpaper takes next, choose or paste.` }]);
  }
  if (command.name === 'theme') return result(themeRows(args, themes));
  if (command.name === 'font') return result(fontRows(args, fonts));
  if (command.name === 'scale') return result(scaleRows(args, scale));
  return result([{ title: `${PREFIX}${command.name}`, sub: command.about, action: 'Run', enter: runs(command.name), tab: completes(`${PREFIX}${command.name}`) }]);
}

/**
 * Text an extension puts in the bar (atmos.commands.open or .field, or a
 * result's `fill`): one line, at most 200 characters, a command (rev/…),
 * else just rev/. What the bar then chooses for the user is limited
 * (`fromAnotherExtension`): never another extension's command.
 */
export function textFromExtension(text) {
  const value = String(text ?? '').replace(/[\r\n]+/g, ' ').trimStart().slice(0, 200);
  return isCommand(value) ? value : PREFIX;
}

/**
 * Keys typed in an extension's field before the bar had the keyboard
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
 * Whether a row runs (or completes into) a command of an extension other
 * than `source`. While the bar holds part of a command name an extension
 * typed there (and, if it's destructive, in a bar an extension opened or
 * put any text in), such a row is never chosen for the user: they pick it
 * themselves.
 */
export function fromAnotherExtension(row, source) {
  const owner = row?.enter?.run?.source ?? row?.enter?.prefer?.source ?? null;
  return !!owner && owner !== source;
}

/** { name, source } when `source` declares a command called `name`, else null. */
export function ownCommand(name, source, sources = []) {
  const declares = sources.some(entry => entry.extension === source && (entry.commands || []).some(command => command.name === name));
  return declares ? { name, source } : null;
}

// ── What extensions send back (frames are not trusted) ─────────────────────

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

const OPTION_ID = /^[a-z0-9_-]{1,40}$/i;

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
 * An extension's suggestions, as the bar may draw them: rows (at most 50)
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

/** Option values: { id: text | true/false }, a few, as a frame presets them or a command's result sets them. */
export function cleanOptionValues(options) {
  const out = {};
  if (!options || typeof options !== 'object' || Array.isArray(options)) return out;
  for (const [id, value] of Object.entries(options).slice(0, 8)) {
    if (!OPTION_ID.test(id)) continue;
    if (typeof value === 'boolean') out[id] = value;
    else if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) out[id] = String(value).slice(0, 200);
  }
  return out;
}

/**
 * What running an extension's command came back with:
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
