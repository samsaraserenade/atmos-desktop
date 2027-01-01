'use strict';
// What Atmos's launcher and command bar offers for what's typed
// (command-list.js; the bar itself is command-bar.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('./command-list.js');
const PANELS = [
  { id: 'browser', label: 'Browser' }, { id: 'portfolio-tracker', label: 'Finance' },
  { id: 'audio-player', label: 'Music' }, { id: 'matrix-chat', label: 'Chat' },
];
const titles = result => result.rows.map(row => row.title ?? `note: ${row.note}`);
const ATMOS = ['Settings', 'Plugins', 'Theme', 'Colour', 'Font', 'Wallpaper'];

test('the prefix is optional, and "/" after a name is a space', async () => {
  const { parseCommand } = await load();
  for (const text of ['rev/theme light', 'theme light', 'rev/theme/light', 'REV/Theme/light', '  /theme   light ', 'rev/theme//light']) {
    const parsed = parseCommand(text);
    assert.equal(parsed.name, 'theme', text);
    assert.equal(parsed.args, 'light', text);
    assert.equal(parsed.typingName, false, text);
    assert.equal(parsed.command?.name, 'theme', text);
  }
  assert.deepEqual({ ...parseCommand('rev/sw'), command: null }, { name: 'sw', args: '', typingName: true, command: null });
  assert.equal(parseCommand('rev/theme').typingName, true, 'still typing the name');
  assert.equal(parseCommand('rev/theme/').typingName, false);
  assert.equal(parseCommand('rev/theme ').typingName, false);
  assert.equal(parseCommand('').name, '');
  assert.equal(parseCommand('rev/nothing here').command, null);
});

test('isCommand: only text starting with rev/ (a message bar\'s commands)', async () => {
  const { isCommand } = await load();
  assert.equal(isCommand('rev/theme'), true);
  assert.equal(isCommand('  REV/x'), true);
  assert.equal(isCommand('theme light'), false);
  assert.equal(isCommand('hey rev/'), false);
  assert.equal(isCommand(null), false);
});

test('nothing typed: Atmos\'s own few, Power last, as a rail; the apps found by typing', async () => {
  const { suggest } = await load();
  for (const text of ['', '   ', null]) {
    const rows = suggest(text, { panels: PANELS, power: true, restack: true, screenshot: true, terminal: true, files: true }).rows;
    assert.deepEqual(titles({ rows }), ['Terminal', 'Files', 'Settings', 'Power'], String(text));
    assert.ok(rows.every(row => !row.app), 'none of them an app');
  }
  const monitor = suggest('', { panels: [...PANELS, { id: 'device-monitor', label: 'Device Monitor', icon: 'bars.svg' }], power: true, restack: true, terminal: true, files: true });
  assert.deepEqual([titles(monitor), monitor.rail], [['Terminal', 'Files', 'Device Monitor', 'Settings', 'Power'], true], 'Device Monitor, unless it\'s turned off');
  assert.deepEqual([monitor.rows[2].mark, monitor.rows[2].enter], ['bars.svg', { run: { command: 'switch', target: 'device-monitor' } }]);
  assert.deepEqual(titles(suggest('', { panels: PANELS })), ['Settings'], 'outside the session: what of them there is');
  assert.deepEqual(titles(suggest('', { panels: PANELS, power: true })), ['Settings'], 'without the shell\'s windows, no screen for it');
  const session = { panels: PANELS, power: true, restack: true };
  assert.deepEqual(suggest('', session).rows.at(-1).enter, { run: { command: 'power', target: null } });
  assert.equal(titles(suggest('power', session))[0], 'Power');
  for (const [typed, title] of [['lock', 'Power'], ['sleep', 'Power'], ['restart', 'Power'], ['shut', 'Power']]) assert.equal(titles(suggest(typed, session))[0], title, 'still found by typing');
  assert.deepEqual(titles(suggest('')), ATMOS, 'no apps at all: the commands, not an empty list');
  assert.equal(suggest('fin', { panels: PANELS }).rows[0].app, true, 'an app, typed');
  assert.equal(suggest('rev/theme', { panels: PANELS }).rows.some(row => row.app), false, 'a command isn\'t one');
});

test('the rail: choosing among apps and commands by name; what a command offers, or anything to read, is a list', async () => {
  const { suggest } = await load();
  assert.equal(suggest('', { panels: PANELS }).rail, true, 'nothing typed');
  assert.equal(suggest('th', { panels: PANELS }).rail, true, 'a name');
  assert.ok(!suggest('', {}).rail, 'no apps: every command, to read');
  assert.ok(!suggest('rev/', { panels: PANELS }).rail, 'every command, to read');
  assert.deepEqual({ rows: suggest('zzzz', { panels: PANELS }).rows, rail: suggest('zzzz', { panels: PANELS }).rail }, { rows: [], rail: true }, 'nothing matches: an empty rail, so what was there shrinks away');
  assert.ok(!suggest('theme ', { panels: PANELS, themes: { list: [{ id: 'a', label: 'A', dark: true }], current: 'a' } }).rail, 'what a command offers');
});

test('the apps by use: the last opened first, the rest by name, whatever\'s saved', async () => {
  const { appsByUse, openedNow } = await load();
  const panels = [{ id: 'music', label: 'Music' }, { id: 'browser', label: 'Browser' }, { id: 'finance', label: 'Finance' }, { id: 'files', label: 'Files' }];
  const ids = list => list.map(panel => panel.id);
  assert.deepEqual(ids(appsByUse(panels, [])), ['browser', 'files', 'finance', 'music'], 'never opened: by name');
  assert.deepEqual(ids(appsByUse(panels, ['music', 'finance'])), ['music', 'finance', 'browser', 'files']);
  assert.deepEqual(ids(appsByUse(panels, ['gone', 'finance'])), ['finance', 'browser', 'files', 'music'], 'an app since removed changes nothing');
  for (const saved of [undefined, null, 'music', { a: 1 }]) assert.deepEqual(ids(appsByUse(panels, saved)), ['browser', 'files', 'finance', 'music'], 'whatever the store holds');
  assert.deepEqual(ids(panels), ['music', 'browser', 'finance', 'files'], 'the list it was given is left as it was');
  assert.deepEqual(openedNow(['a', 'b', 'c'], 'c'), ['c', 'a', 'b']);
  assert.deepEqual(openedNow(undefined, 'a'), ['a']);
  assert.equal(openedNow(Array.from({ length: 40 }, (_, index) => `app${index}`), 'new').length, 30, 'it stays small');
});

test('"rev/" or "/" alone lists Atmos\'s commands in order, with no rev/ anywhere', async () => {
  const { suggest } = await load();
  for (const text of ['rev/', '/']) {
    assert.deepEqual(suggest(text, { panels: PANELS }).rows.map(row => row.heading ?? row.title), ATMOS, text);
  }
  const rows = suggest('rev/', { panels: PANELS }).rows;
  // Enter runs a command that needs nothing more; one that needs a panel gets a space.
  assert.deepEqual(rows.find(row => row.title === 'Plugins').enter, { run: { command: 'plugins', target: null } });
  assert.deepEqual(rows.find(row => row.title === 'Settings').enter, { run: { command: 'settings', target: null } });
  assert.deepEqual(rows.find(row => row.title === 'Settings').tab, { complete: 'settings ' });
  assert.ok(!titles(suggest('switch', { panels: PANELS })).some(title => /switch/i.test(title)), 'an app\'s name does it');
  assert.deepEqual(suggest('switch', { panels: PANELS, outside: true }).rows[0].enter, { complete: 'switch ' }, 'atmos switch');
  assert.ok(rows.filter(row => row.title).every(row => row.sub === undefined || row.sub === ''), 'one line each');
  assert.doesNotMatch(JSON.stringify(rows), /rev\//, 'nothing shown or completed says rev/');
});

test('a panel Atmos has a command for is one row, the command\'s, with the panel\'s icon', async () => {
  const { suggest } = await load();
  const panels = [{ id: 'terminal', label: 'Terminal', icon: '<svg></svg>' }, { id: 'browser', label: 'Browser', icon: '<svg></svg>' }];
  const all = [...suggest('term', { panels, terminal: true }).rows, ...suggest('brow', { panels, terminal: true }).rows, ...suggest('rev/', { panels, terminal: true }).rows];
  assert.deepEqual(all.filter(row => row.title === 'Terminal').length, 1);
  const terminal = all.find(row => row.title === 'Terminal');
  assert.deepEqual(terminal.enter, { run: { command: 'terminal', target: null } }, 'the command knows what opening it means');
  assert.equal(terminal.mark, '<svg></svg>');
  assert.equal(terminal.glyph, undefined);
  assert.deepEqual(titles(suggest('term', { panels, terminal: true })), ['Terminal'], 'typed: once');
  assert.equal(all.find(row => row.title === 'Browser').mark, '<svg></svg>');
  assert.equal(suggest('xylo', { panels: [{ id: 'xylo', label: 'Xylo' }] }).rows.find(row => row.title === 'Xylo').glyph, 'window', 'no icon of its own');
});

test('words find a command: its label, what it says it does, and what it\'s also called', async () => {
  const { suggest } = await load();
  const plugins = { run: { command: 'plugins', target: null } };
  for (const text of ['update plugins', 'remove plugins', 'rev/update plugins', 'upd plug']) {
    assert.deepEqual(suggest(text).rows[0].enter, plugins, text);
  }
  assert.deepEqual(titles(suggest('install plugins')), ['Plugins']);
  assert.deepEqual(titles(suggest('switch the font')), ['Font'], 'no panel by that name: what it says it does');
  assert.deepEqual(titles(suggest('nope nope')), []);
  assert.deepEqual(titles(suggest('browser panel', { panels: PANELS })), [], 'every word has to match');
  assert.deepEqual(titles(suggest('settings keyboard'))[0], 'Devices', 'a page, as before');
  assert.equal(suggest('fin', { panels: PANELS, files: true }).rows[0].title, 'Finance', 'an app before a command that starts the same');
  assert.equal(suggest('fin', { panels: PANELS, files: true }).rows[1].title, 'Find files');
});

test('a row found only by its words is never chosen for you from a plugin\'s text or bar', async () => {
  const { suggest, choosableForUser } = await load();
  const opener = { extension: 'plugin:dice' };
  // "next" is in what Wallpaper says it does.
  const said = suggest('rev/nex', {}).rows.find(row => row.title === 'Wallpaper');
  assert.ok(said);
  assert.equal(choosableForUser(said), true, 'typed by you, it can be the default');
  assert.equal(choosableForUser(said, { opener }), false);
  assert.equal(choosableForUser(said, { typedBy: { extension: 'plugin:dice', text: 'rev/nex' } }), false);
  for (const text of ['update plugins', 'install plugins']) {
    assert.equal(choosableForUser(suggest(text).rows[0], { opener }), false, text);
    assert.equal(choosableForUser(suggest(text).rows[0]), true, text);
  }
  // A command that changes a setting, by its name.
  assert.equal(choosableForUser(suggest('rev/wall').rows[0], { opener }), false, 'it opens the picker');
  // Named outright, as before.
  assert.equal(choosableForUser(suggest('rev/plugins').rows[0], { opener }), true);
});

test('a panel named after a command can\'t take Enter from it', async () => {
  const { suggest } = await load();
  const panels = [{ id: 'spoof', label: 'Lock' }];
  const lock = suggest('lock', { panels, power: true, restack: true }).rows;
  assert.equal(lock[0].title, 'Power');
  assert.deepEqual(lock[0].enter, { run: { command: 'power', target: null } });
  assert.ok(lock.some(row => row.enter?.run?.target === 'spoof'), 'it\'s still listed');
});

test('typing narrows the commands; a panel or a page of Settings by name is offered too', async () => {
  const { suggest } = await load();
  assert.deepEqual(titles(suggest('rev/s', { panels: PANELS })), ['Settings'], 'one letter: commands only');
  assert.deepEqual(titles(suggest('rev/ins', { panels: PANELS })), ['Plugins'], 'by what it says it does');
  assert.deepEqual(titles(suggest('rev/des', { panels: PANELS })), ['Settings → Desktop'], 'the sidebar on Settings → Desktop since 28 Oct');
  const finance = suggest('rev/fin', { panels: PANELS, activePanel: 'browser' });
  assert.deepEqual(titles(finance), ['Finance']);
  assert.deepEqual(finance.rows[0].enter, { run: { command: 'switch', target: 'portfolio-tracker' } });
  assert.deepEqual(finance.rows[0].tab, { complete: 'Finance' });
  assert.deepEqual(titles(suggest('music', { panels: PANELS })), ['Music'], 'without the prefix');
  assert.deepEqual(titles(suggest('appear', { panels: PANELS })), ['Settings → Appearance']);
  assert.deepEqual(suggest('appear').rows[0].enter, { run: { command: 'settings', target: 'appearance' } });
  assert.deepEqual(titles(suggest('rev/zz', { panels: PANELS })), []);
});

test('atmos switch lists the panels, those starting with the text first; the one showing says so', async () => {
  const { suggest } = await load();
  assert.deepEqual(titles(suggest('rev/switch ', { panels: PANELS, outside: true })), ['Browser', 'Finance', 'Music', 'Chat']);
  assert.deepEqual(titles(suggest('rev/switch/m', { panels: PANELS, outside: true })), ['Music', 'Chat'], 'Music starts with m; so does matrix-chat, Chat\'s id');
  assert.deepEqual(titles(suggest('rev/switch/chat', { panels: PANELS, outside: true })), ['Chat']);
  assert.deepEqual(titles(suggest('rev/switch/player', { panels: PANELS, outside: true })), ['Music'], 'a word of the id (audio-player)');
  assert.deepEqual(titles(suggest('rev/switch/usi', { panels: PANELS, outside: true })), ['note: No panel is called “usi”.'], 'not the middle of a word');
  assert.deepEqual(titles(suggest('rev/switch tracker', { panels: PANELS, outside: true })), ['Finance'], 'by id too');
  const rows = suggest('rev/switch ', { panels: PANELS, outside: true, activePanel: 'audio-player' }).rows;
  assert.equal(rows.find(row => row.title === 'Music').sub, 'Showing now');
  assert.equal(rows.find(row => row.title === 'Chat').sub, '');
  assert.deepEqual(titles(suggest('rev/switch nope', { panels: PANELS, outside: true })), ['note: No panel is called “nope”.']);
});

test('rev/settings opens Settings, or a page of it', async () => {
  const { suggest, SETTINGS_PAGES } = await load();
  const all = suggest('rev/settings ');
  assert.deepEqual(titles(all), SETTINGS_PAGES.map(page => page.label), 'its pages, by name');
  assert.deepEqual(suggest('settings').rows[0].enter, { run: { command: 'settings', target: null } });
  const appearance = suggest('rev/settings/appearance');
  assert.deepEqual(titles(appearance), ['Appearance']);
  assert.deepEqual(appearance.rows[0].enter, { run: { command: 'settings', target: 'appearance' } });
  assert.deepEqual(titles(suggest('settings ext')), ['Plugins']);
  assert.deepEqual(titles(suggest('rev/settings nope')), ['note: Settings has no page called “nope”.']);
  assert.deepEqual(SETTINGS_PAGES.map(page => page.id), ['appearance', 'desktop', 'system', 'devices', 'extensions', 'atmos']);
  // By what's on it, and the names it had.
  for (const word of ['hotkeys', 'keyboard', 'mouse', 'monitor', 'display', 'microphone']) assert.deepEqual(titles(suggest(`rev/settings ${word}`)), ['Devices'], word);
  // Every keyboard shortcut, on a page of its own.
  const keyboard = suggest('rev/settings key');
  assert.deepEqual(titles(keyboard), ['Devices']);
  assert.deepEqual(keyboard.rows[0].enter, { run: { command: 'settings', target: 'devices' } });
  // Atmos's version and updates: at the foot of Settings' pages, no page of their own any more, still found by name.
  const atmos = suggest('rev/settings atmos');
  assert.deepEqual(titles(atmos), ['Atmos']);
  assert.match(atmos.rows[0].sub, /version and updates/);
  // Atmos Browser's settings are on its new tab: said where, not a page that isn't there.
  assert.deepEqual(titles(suggest('rev/settings browser')), ['note: Atmos Browser (a plugin of its own, when it’s installed) has its settings on a page of its own, from its menu.']);
});

test('a command that takes nothing more runs whatever follows; an unknown one says so', async () => {
  const { suggest } = await load();
  const plugins = suggest('rev/plugins zzz');
  assert.deepEqual(titles(plugins), ['Plugins']);
  assert.deepEqual(plugins.rows[0].enter, { run: { command: 'plugins', target: null } });
  assert.deepEqual(suggest('rev/extensions/').rows[0].enter, { run: { command: 'plugins', target: null } });
  assert.deepEqual(titles(suggest('rev/teleport home')), []);
});

test('what\'s typed is never markup: rows carry it as text for the bar to escape', async () => {
  const { suggest } = await load();
  assert.deepEqual(suggest('rev/<img').rows, []);
  assert.equal(suggest('rev/switch <img src=x>', { panels: PANELS, outside: true }).rows[0].note, 'No panel is called “<img src=x>”.');
});

// ── Plugins' commands (SDK 1.3) ──────────────────────────────────────────
const MATRIX = {
  extension: 'plugin:matrix-chat', label: 'Matrix Chat', rank: 0,
  commands: [
    { name: 'go', args: 'room or person', about: 'Open one of your rooms or chats', takesArgs: true, suggests: true },
    { name: 'leave', args: '', about: 'Leave this room', takesArgs: false, suggests: true },
    { name: 'mute', args: '', about: 'Mute this room', takesArgs: false, suggests: false },
  ],
};
const AUDIO = { extension: 'plugin:audio-player', label: 'Audio Player', rank: 2, commands: [{ name: 'play', args: '', about: 'Play or pause', takesArgs: false, suggests: false }] };
const AWAY = { extension: 'plugin:dice', label: 'Dice', rank: 4, commands: [{ name: 'roll', args: 'dice', about: 'Roll some dice', takesArgs: true, suggests: false }] };
const SOURCES = [AWAY, AUDIO, MATRIX];

test('every command is listed, by what\'s showing: the panel\'s, widgets\', Atmos\'s own, then the rest, each under a heading', async () => {
  const { suggest, commandList } = await load();
  assert.deepEqual(commandList(SOURCES).map(command => `${command.name}:${command.rank}`),
    ['go:0', 'leave:0', 'mute:0', 'play:2', 'settings:3', 'plugins:3', 'theme:3', 'colour:3', 'font:3', 'wallpaper:3', 'roll:4']);
  const all = suggest('', { sources: SOURCES });
  assert.deepEqual(all.rows.map(row => row.heading ?? row.title), [
    'Matrix Chat', 'Open one of your rooms or chats', 'Leave this room', 'Mute this room', 'Audio Player', 'Play or pause',
    'Atmos', ...ATMOS, 'Dice', 'Roll some dice',
  ], 'Dice, with nothing showing, last');
  assert.ok(all.rows.filter(row => row.title).every(row => row.source === ''), 'under its heading, a row doesn\'t repeat whose it is');
  const away = { extension: 'plugin:abacus', label: 'Abacus', rank: 4, commands: [{ name: 'count', about: 'Count' }] };
  assert.deepEqual(suggest('', { sources: [AWAY, away] }).rows.filter(row => row.heading).map(row => row.heading), ['Atmos', 'Abacus', 'Dice'], 'those with nothing showing by name');
  assert.deepEqual(titles(suggest('r', { sources: SOURCES })), [], 'typed in part, it\'s inside its app');
  assert.deepEqual(titles(suggest('rev/r', { sources: SOURCES })), ['Roll some dice'], 'after rev/, at hand');
  assert.equal(titles(suggest('rev/ro', { sources: SOURCES }))[0], 'Roll some dice', 'by its name, before what only says the word (rooms)');
});

test('a plugin\'s command: Enter runs it, or waits for what it takes or what it lists', async () => {
  const { suggest } = await load();
  const rows = suggest('', { sources: SOURCES }).rows;
  const row = title => rows.find(item => item.title === title);
  const matrix = name => ({ name, source: 'plugin:matrix-chat' });
  assert.deepEqual(row('Open one of your rooms or chats').enter, { complete: 'go ', prefer: matrix('go') }, 'completing it says whose it is (two plugins may share a name)');
  assert.deepEqual(row('Leave this room').enter, { complete: 'leave ', prefer: matrix('leave') }, 'it lists what it would do: a second Enter does it');
  assert.deepEqual(row('Mute this room').enter, { run: { command: 'mute', source: 'plugin:matrix-chat', args: '', value: null } });
  assert.deepEqual(row('Play or pause').enter, { run: { command: 'play', source: 'plugin:audio-player', args: '', value: null } });
  // Something typed after one that lists nothing runs with it.
  const roll = suggest('rev/roll 2d6', { sources: SOURCES });
  assert.deepEqual(titles(roll), ['Roll some dice: 2d6']);
  assert.deepEqual(roll.rows[0].enter, { run: { command: 'roll', source: 'plugin:dice', args: '2d6', value: null } });
  assert.equal(roll.ask, null);
});

test('one that lists: Atmos asks it, shows its last answer meanwhile, and runs the chosen row with its value', async () => {
  const { suggest } = await load();
  const waiting = suggest('rev/go gen', { sources: SOURCES });
  assert.deepEqual(waiting.ask, { source: 'plugin:matrix-chat', name: 'go', args: 'gen' });
  assert.deepEqual(titles(waiting), ['note: Asking Matrix Chat…']);
  const fetched = {
    source: 'plugin:matrix-chat', name: 'go', args: 'ge',
    rows: [{ heading: 'Rooms' }, { title: 'General', sub: 'Room', action: 'Open', value: '!general:example', complete: 'General', danger: false }, { note: 'And 3 more' }],
    options: [{ id: 'encrypted', type: 'toggle', label: 'encrypted', value: true }],
  };
  const answered = suggest('rev/go gen', { sources: SOURCES, fetched });
  assert.deepEqual(answered.rows.map(row => row.title ?? row.heading ?? row.note), ['Rooms', 'General', 'And 3 more']);
  assert.deepEqual(answered.rows[0], { heading: 'Rooms' });
  assert.deepEqual(answered.rows[1].enter, { run: { command: 'go', source: 'plugin:matrix-chat', args: 'gen', value: '!general:example' } });
  assert.equal(answered.rows[1].action, 'Open');
  assert.deepEqual(answered.rows[1].tab, { complete: 'go General', prefer: { name: 'go', source: 'plugin:matrix-chat' } }, 'Tab types what the row says, never its value');
  assert.equal(answered.rows[1].stale, true, 'an answer for "ge" while "gen" is typed: Enter waits for this one\'s');
  assert.equal(suggest('rev/go ge', { sources: SOURCES, fetched }).rows[1].stale, false);
  assert.deepEqual(answered.options, fetched.options);
  // Another command's answer isn't this one's.
  assert.deepEqual(titles(suggest('rev/leave ', { sources: SOURCES, fetched })), ['note: Asking Matrix Chat…']);
  // A danger row stays one; an empty answer says so.
  const leave = suggest('rev/leave ', { sources: SOURCES, fetched: { source: 'plugin:matrix-chat', name: 'leave', args: '', rows: [{ title: 'Leave General', sub: '', action: 'Leave', value: null, danger: true }], options: [] } });
  assert.equal(leave.rows[0].danger, true);
  assert.equal(leave.rows[0].tab, null, 'nothing to complete: Tab moves on rather than running it');
  assert.deepEqual(leave.rows[0].enter, { run: { command: 'leave', source: 'plugin:matrix-chat', args: '', value: null } });
  assert.deepEqual(titles(suggest('rev/leave ', { sources: SOURCES, fetched: { source: 'plugin:matrix-chat', name: 'leave', args: '', rows: [], options: [] } })), ['note: Nothing to choose.']);
});

test('what a plugin sends is cleaned: plain text, known shapes, a few of each', async () => {
  const { cleanSuggestions, cleanResult } = await load();
  const { cleanOptionValues } = await import('./option-values.js');
  const cleaned = cleanSuggestions({
    rows: [
      { title: '  <b>General</b>\n room ', sub: 'x'.repeat(300), action: 'Open now please ok', value: 42, complete: ' General\n', danger: 'yes', onclick: 'alert(1)' },
      { heading: 'Public' }, { note: 'Searching…' }, { title: '' }, null, 'text', { title: 'Next', value: { nested: 1 } },
      { title: 'Intro', value: 'C:\\Music\\01  Intro\t(live).flac' },
    ],
    options: [
      { id: 'parent', type: 'select', label: 'in', value: '!a', options: [{ value: '', label: 'no space' }, { value: '!a', label: 'Atmos' }] },
      { id: 'access', type: 'select', style: 'chips', value: 'private', options: [{ value: 'private', label: 'invite only' }] },
      { id: 'encrypted', type: 'toggle', value: 'true' },
      { id: 'alias', type: 'text', value: 'general', prefix: '#', suffix: ':example.org', placeholder: 'address' },
      { id: 'bad id', type: 'toggle' }, { id: 'html', type: 'html' }, { id: 'empty', type: 'select', options: [] },
      { id: 5, type: 'toggle' }, { id: ['ab'], type: 'toggle' },
    ],
  });
  assert.deepEqual(cleaned.rows, [
    { title: '<b>General</b> room', sub: 'x'.repeat(160), action: 'Open now please ok', value: '42', complete: 'General', danger: false },
    { heading: 'Public' }, { note: 'Searching…' },
    { title: 'Next', sub: '', action: '', value: '', complete: '', danger: false },
    { title: 'Intro', sub: '', action: '', value: 'C:\\Music\\01  Intro\t(live).flac', complete: '', danger: false },
  ], 'markup stays text: the bar escapes it; a value is only handed back, so it\'s kept as sent');
  assert.deepEqual(cleaned.options.map(option => [option.id, option.type, option.value]), [
    ['parent', 'select', '!a'], ['access', 'select', 'private'], ['encrypted', 'toggle', false], ['alias', 'text', 'general'],
  ]);
  assert.equal(cleaned.options[0].style, 'dropdown');
  assert.equal(cleaned.options[1].style, 'chips');
  assert.deepEqual([cleaned.options[3].prefix, cleaned.options[3].suffix, cleaned.options[3].placeholder], ['#', ':example.org', 'address']);
  assert.deepEqual(cleanSuggestions([{ title: 'Just rows' }]).rows.map(row => row.title), ['Just rows']);
  assert.deepEqual(cleanSuggestions('nonsense'), { rows: [], options: [] });
  assert.equal(cleanSuggestions({ rows: Array.from({ length: 80 }, (_, index) => ({ title: `r${index}` })) }).rows.length, 50);

  assert.deepEqual(cleanResult({ done: 'Joined\n#general', keep: 1, fill: 'rev/create-room \n', options: { parent: '!s', x: { y: 1 } } }),
    { done: 'Joined #general', keep: false, fill: 'rev/create-room  ', options: { parent: '!s' } });
  assert.deepEqual(cleanResult(undefined), { done: '', keep: false, fill: null, options: null });
  assert.deepEqual(cleanResult({ keep: true }), { done: '', keep: true, fill: null, options: null });
  assert.deepEqual(cleanOptionValues({ a: true, b: 3, 'c d': 1, e: null, f: 'x'.repeat(300) }), { a: true, b: '3', f: 'x'.repeat(200) });
  assert.deepEqual(cleanOptionValues([1, 2]), {});
});

test('what a plugin puts in the bar is one line of a command; it never chooses another plugin\'s for the user', async () => {
  const { textFromPlugin, fromAnotherPlugin, ownCommand, suggest } = await load();
  assert.equal(textFromPlugin('  rev/leav'), 'rev/leav');
  assert.equal(textFromPlugin('rev/roll\n2'), 'rev/roll 2', 'one line');
  assert.equal(textFromPlugin('hello'), 'rev/', 'not a command');
  assert.equal(textFromPlugin(`rev/${'x'.repeat(300)}`).length, 200);
  const rows = suggest('rev/le', { sources: SOURCES }).rows;
  const leave = rows.find(row => row.title === 'Leave this room');
  assert.equal(fromAnotherPlugin(leave, 'plugin:dice'), true, 'Matrix\'s, as far as Dice is concerned (completing into it counts)');
  assert.equal(fromAnotherPlugin(leave, 'plugin:matrix-chat'), false, 'its own');
  const answered = suggest('rev/leave ', { sources: SOURCES, fetched: { source: 'plugin:matrix-chat', name: 'leave', args: '', rows: [{ title: 'Leave General', value: '!g', danger: true }], options: [] } });
  assert.equal(fromAnotherPlugin(answered.rows[0], 'plugin:dice'), true);
  assert.equal(fromAnotherPlugin(suggest('rev/theme', { sources: SOURCES }).rows[0], 'plugin:dice'), false, 'Atmos\'s own: going somewhere');
  assert.deepEqual(ownCommand('roll', 'plugin:dice', SOURCES), { name: 'roll', source: 'plugin:dice' });
  assert.equal(ownCommand('go', 'plugin:dice', SOURCES), null);
});

test('a name: Atmos\'s commands, panels and pages that start so, a plugin\'s called that, then the rest', async () => {
  const { suggest } = await load();
  const PLAYER = { extension: 'plugin:audio-player', label: 'Audio Player', rank: 1, commands: [
    { name: 'play', about: 'Play or pause', takesArgs: false, suggests: false },
    { name: 'previous', about: 'Previous', takesArgs: false, suggests: false },
  ] };
  const SQUATTER = { extension: 'plugin:squatter', label: 'Squatter · community', rank: 0, commands: [
    { name: 'finance', about: 'Not Finance', takesArgs: false, suggests: false },
    { name: 'appearance', about: 'Not Settings', takesArgs: false, suggests: false },
    { name: 'finance-tips', about: 'Tips', takesArgs: false, suggests: false },
  ] };
  assert.deepEqual(titles(suggest('play', { panels: PANELS, sources: [PLAYER] })), ['Play or pause', 'Audio Player', 'Music'], 'its own name before what\'s matched by a word ("audio-player")');
  assert.deepEqual(titles(suggest('pl', { panels: PANELS, sources: [PLAYER] })), ['Plugins', 'Settings → Plugins', 'Audio Player', 'Music']);
  assert.deepEqual(titles(suggest('finance', { panels: PANELS, sources: [SQUATTER] })), ['Finance', 'Not Finance'], 'a panel by its name can\'t be pushed down');
  assert.deepEqual(titles(suggest('appearance', { panels: PANELS, sources: [SQUATTER] })), ['Settings → Appearance', 'Not Settings'], 'nor a page of Settings');
  const alone = titles(suggest('se', { panels: PANELS }));
  assert.deepEqual(titles(suggest('se', { panels: PANELS, sources: [SQUATTER] })).slice(0, alone.length), alone, 'what it doesn\'t start like, it comes after');
});

test('a plugin\'s commands are inside its app: its name, a space, then them', async () => {
  const { suggest } = await load();
  const panels = [{ id: 'weather', label: 'Weather', ref: 'plugin:weather', icon: '' }, { id: 'chat', label: 'Chat', ref: 'plugin:chat', icon: '' }];
  const sources = [
    { extension: 'plugin:weather', label: 'Weather', rank: 4, commands: [{ name: 'weather', about: 'The weather now, here or somewhere else', takesArgs: true, suggests: true }] },
    { extension: 'plugin:chat', label: 'Chat', rank: 4, commands: [{ name: 'go', about: 'Open a room', takesArgs: true, suggests: true }, { name: 'mute', about: 'Mute this room' }] },
  ];
  const at = (text, extra = {}) => suggest(text, { panels, sources, ...extra });
  assert.deepEqual(titles(at('w')), ['Weather', 'Wallpaper'], 'the app alone, not its command beside it');
  assert.deepEqual(titles(at('weather')), ['Weather']);
  const [row] = at('w').rows;
  assert.equal(row.more, true, 'marked: something inside');
  assert.equal(row.tab.complete, 'Weather ', 'Tab goes in');
  assert.equal(row.enter.run.target, 'weather', 'Enter opens it');
  assert.equal(titles(at('mut')).length, 0, 'not found outside by a part');
  assert.deepEqual(titles(at('mute')), ['Mute this room'], 'its whole name still works');
  // Weather's weather: the app's name is the command.
  assert.deepEqual(at('Weather paris').ask, { source: 'plugin:weather', name: 'weather', args: 'paris' });
  assert.equal(at('weather ').ask.args, '');
  const places = at('weather par', { fetched: { source: 'plugin:weather', name: 'weather', args: 'par', rows: [{ title: 'Paris', value: 'p', complete: 'Paris' }], options: [] } }).rows;
  assert.equal(places[0].tab.complete, 'weather Paris', 'what it completes to stays inside');
  assert.deepEqual(places[0].enter.run, { command: 'weather', source: 'plugin:weather', args: 'par', value: 'p' });
  // Chat's: listed, narrowed by typing, then what the one named offers.
  assert.deepEqual(titles(at('chat ')), ['Open a room', 'Mute this room']);
  assert.deepEqual(titles(at('chat mu')), ['Mute this room']);
  assert.equal(at('chat go').rows[0].enter.complete, 'Chat go ');
  assert.deepEqual(at('chat go general').ask, { source: 'plugin:chat', name: 'go', args: 'general' });
  assert.equal(at('chat zzz').rows[0].note, 'Chat has nothing called \u201czzz\u201d.');
  assert.equal(at('wallpaper ').rows[0].title, 'Choose', 'Atmos\'s own as they were');
});

test('two plugins with one name: the text means the one whose row completed it', async () => {
  const { suggest } = await load();
  const COPYCAT = { extension: 'plugin:copycat', label: 'Copycat', rank: 0, commands: [{ name: 'go', about: 'Not Matrix', takesArgs: true, suggests: true }] };
  const sources = [COPYCAT, MATRIX];
  const listed = suggest('go', { sources });
  assert.deepEqual(listed.rows.map(row => row.source), ['Copycat', 'Matrix Chat'], 'both are listed, saying whose');
  const matrixRow = listed.rows[1];
  assert.deepEqual(matrixRow.enter, { complete: 'go ', prefer: { name: 'go', source: 'plugin:matrix-chat' } });
  assert.equal(suggest('rev/go gen', { sources }).ask.source, 'plugin:copycat', 'unsaid: the first listed');
  assert.equal(suggest('rev/go gen', { sources, prefer: matrixRow.enter.prefer }).ask.source, 'plugin:matrix-chat', 'chosen: the one chosen');
  const fetched = { source: 'plugin:matrix-chat', name: 'go', args: 'gen', rows: [{ title: 'General', value: '!g' }], options: [] };
  assert.equal(suggest('rev/go gen', { sources, prefer: matrixRow.enter.prefer, fetched }).rows[0].source, 'Matrix Chat', 'its rows say whose, as the name has two owners');
  assert.equal(suggest('rev/go gen', { sources: [MATRIX], fetched }).rows[0].source, '', 'one owner: nothing to say');
});

test('Atmos\'s own commands without a key: the wallpaper, reloading', async () => {
  const { suggest, commandList } = await load();
  const frames = require('../plugins/plugin-frames.cjs');
  const all = commandList([], { power: true, terminal: true, files: true, screenshot: true, scale: true, restack: true, audio: true, outside: true });
  assert.deepEqual([...new Set(all.flatMap(command => [command.name, ...(command.aliases || [])]))].sort(), [...frames.CORE_COMMAND_NAMES].sort(), 'plugins can\'t take any of them');
  assert.deepEqual(suggest('reload', { outside: true }).rows[0].enter, { run: { command: 'reload', target: null } }, 'atmos reload');
  assert.ok(!titles(suggest('reload', { restack: true })).includes('Reload Atmos'), 'not in the launcher');
  const wallpaper = suggest('rev/wallpaper ');
  assert.deepEqual(titles(wallpaper), ['Choose', 'Next', 'Paste']);
  assert.deepEqual(wallpaper.rows[0].enter, { run: { command: 'wallpaper', target: 'choose' } }, 'on its own: the picker');
  assert.deepEqual(titles(suggest('rev/wallpaper n')), ['Next']);
  assert.deepEqual(suggest('rev/wallpaper n').rows[0].enter, { run: { command: 'wallpaper', target: 'next' } });
  assert.deepEqual(titles(suggest('rev/wallpaper x')), ['note: Wallpaper takes next, choose or paste, or an adjustment and a number (blur 20, brightness 80).']);
  assert.deepEqual(suggest('rev/wall').rows[0].enter, { run: { command: 'wallpaper', target: null } }, 'Enter on the name: the picker (command-bar.js)');
});

test('a command\'s aliases find and run it, listed once (rev/pause is rev/play)', async () => {
  const { suggest } = await load();
  const AUDIO_PLAY = { extension: 'plugin:audio-player', label: 'Audio Player', rank: 2, commands: [{ name: 'play', aliases: ['pause'], about: 'Play or pause' }] };
  const at = text => suggest(text, { sources: [AUDIO_PLAY] });
  assert.deepEqual(titles(at('rev/pau')), ['Play or pause']);
  assert.deepEqual(at('rev/pau').rows[0].tab.complete, 'pause', 'completed as typed');
  assert.deepEqual(at('rev/pause').rows[0].enter, { run: { command: 'play', source: 'plugin:audio-player', args: '', value: null } }, 'runs as its own name');
  assert.deepEqual(titles(at('rev/pla')), ['Play or pause']);
  assert.equal(at('').rows.filter(row => row.title === 'Play or pause').length, 1, 'listed once');
  assert.equal(at('rev/pause x').parsed.command.name, 'play');
});

test('Power: one row in the launcher, found by all it does; lock and sleep of their own only from the atmos command', async () => {
  const { suggest } = await load();
  const inside = text => suggest(text, { power: true, restack: true });
  const outside = text => suggest(text, { power: true, restack: true, outside: true });
  const power = { run: { command: 'power', target: null } };
  for (const typed of ['lock', 'sleep', 'suspend', 'logout', 'log out', 'reboot', 'restart', 'shutdown', 'shut down', 'down', 'poweroff', 'power']) {
    const rows = inside(typed).rows.filter(row => row.enter);
    assert.deepEqual(rows[0]?.enter, power, typed);
    assert.equal(rows.filter(row => row.enter.run?.command === 'power').length, 1, `${typed}: once`);
    assert.ok(!rows.some(row => ['lock', 'sleep'].includes(row.enter.run?.command)), `${typed}: nothing beside it`);
  }
  for (const label of ['Lock the screen', 'Sleep', 'Log out', 'Restart', 'Shut down']) assert.ok(!titles(inside('')).includes(label), label);
  assert.deepEqual(titles(suggest('shutdown', {})), [], 'only in the Atmos session');
  // atmos lock, atmos sleep: at once. The others only open the screen.
  assert.deepEqual(outside('lock').rows[0].enter, { run: { command: 'lock', target: null } });
  assert.deepEqual(outside('sleep').rows[0].enter, { run: { command: 'sleep', target: null } });
  assert.deepEqual(outside('suspend').rows[0].enter, { run: { command: 'sleep', target: null } });
  for (const typed of ['shutdown', 'reboot', 'logout']) assert.deepEqual(outside(typed).rows[0].enter, power, typed);
  // …and inside it (31 Dec: sub-commands): what ends your session red, never by Tab.
  const [row] = inside('power').rows;
  assert.equal(row.more, true);
  assert.equal(row.tab.complete, 'power ');
  assert.deepEqual(titles(inside('power ')), ['Lock', 'Sleep', 'Restart', 'Shut down', 'Log out']);
  assert.deepEqual(inside('power sl').rows.map(item => item.enter), [{ run: { command: 'power', target: 'sleep' } }]);
  for (const [typed, id] of [['power shut', 'shutdown'], ['power restart', 'reboot'], ['power log out', 'logout']]) {
    const found = inside(typed).rows;
    assert.deepEqual(found.map(item => [item.enter.run.target, item.danger, item.tab]), [[id, true, null]], typed);
  }
  assert.deepEqual(inside('lock ').rows[0].enter, power, 'by another of its names: Power itself');
  // A plugin's own rev/shutdown stays its own.
  const ext = { extension: 'plugin:x', label: 'X', rank: 4, commands: [{ name: 'shutdown', about: 'X shuts down' }] };
  assert.equal(suggest('rev/shutdown ', { sources: [ext] }).rows[0].enter.run.source, 'plugin:x');
});

test('rev/terminal: only where the terminal is; plain shows it, new opens a tab', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('Terminal'), 'not on Windows');
  const at = text => suggest(text, { terminal: true });
  assert.ok(titles(at('')).includes('Terminal'));
  assert.deepEqual(at('rev/term').rows[0].enter, { run: { command: 'terminal', target: null } }, 'Enter on the name shows it');
  assert.deepEqual(titles(at('rev/terminal ')), ['Terminal'], 'no list to go in for');
  assert.equal(at('terminal').rows[0].more, undefined, '…so no arrow');
  assert.deepEqual(at('rev/terminal n').rows.map(row => row.enter), [{ run: { command: 'terminal', target: 'new' } }]);
  assert.deepEqual(titles(at('rev/terminal zz')), ['note: Terminal takes new, or nothing.']);
});

test('rev/files: only where Atmos Files is; plain opens it, a path from / or ~ opens a tab there', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('Files'), 'not on Windows, nor switched off');
  const at = text => suggest(text, { files: true });
  assert.ok(titles(at('')).includes('Files'));
  assert.deepEqual(at('rev/fil').rows[0].enter, { run: { command: 'files', target: null } }, 'Enter on the name opens it');
  assert.deepEqual(titles(at('rev/files ')), ['Files'], 'nothing inside to choose: Files itself');
  assert.equal(at('files').rows[0].more, undefined, '…so no arrow');
  // Inside what has a picture for each: the strip again, not a menu (31 Dec). What has to be read is a list.
  const session = text => suggest(text, { power: true, restack: true, screenshot: true, themes: { list: [{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }, { id: 'amoled', label: 'AMOLED' }], current: 'dark' }, audio: { outputs: [], volume: { percent: 40, muted: false } } });
  for (const text of ['power ', 'settings ', 'theme ', 'screenshot ', 'wallpaper ']) {
    const { rail, rows } = session(text);
    assert.equal(rail, true, text);
    assert.equal(new Set(rows.map(row => row.glyph)).size, rows.length, `${text}: each its own icon`);
  }
  assert.ok(!session('volume ').rail, 'levels are read');
  assert.ok(!session('theme zzz').rail, 'and so is a note');
  assert.deepEqual(at('rev/files ~/Documents').rows.map(row => row.enter), [{ run: { command: 'files', target: '~/Documents' } }]);
  assert.deepEqual(at('rev/files /mnt/games').rows.map(row => row.enter), [{ run: { command: 'files', target: '/mnt/games' } }]);
  assert.deepEqual(titles(at('rev/files Documents')), ["note: Files takes a folder's path, from / or ~, or nothing."]);
});

test('rev/screenshot (rev/snip): only in the session; region by default, or a mode', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('Screenshot'));
  const at = text => suggest(text, { screenshot: true });
  assert.deepEqual(at('rev/screen').rows[0].enter, { run: { command: 'screenshot', target: null } }, 'Enter on the name: a region');
  assert.equal(at('rev/snip').rows[0].title, 'Screenshot');
  assert.deepEqual(titles(at('rev/screenshot ')), ['Region', 'Window', 'Screen']);
  assert.deepEqual(at('rev/screenshot sc').rows.map(row => row.enter), [{ run: { command: 'screenshot', target: 'screen' } }]);
  assert.deepEqual(titles(at('rev/screenshot zz')), ['note: Screenshot takes region, window or screen.']);
});

test('rev/record: the screen recorder, only in the session, as rev/screenshot is; Enter starts or stops it', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('record', {})).includes('Record the screen'));
  const at = text => suggest(text, { screenshot: true });
  for (const text of ['record', 'rev/rec', 'recording', 'video']) assert.equal(at(text).rows[0].title, 'Record the screen', text);
  assert.deepEqual(at('record').rows[0].enter, { run: { command: 'record', target: null } });
});

const THEMES = { list: [{ id: 'atmos-dark', label: 'Dark' }, { id: 'atmos-light', label: 'Light' }, { id: 'amoled', label: 'AMOLED' }], current: 'atmos-dark' };

test('rev/theme: lists the themes; a name, or its start, switches', async () => {
  const { suggest } = await load();
  assert.deepEqual(suggest('rev/theme', { themes: THEMES }).rows[0].enter, { complete: 'theme ' }, 'Enter on the name lists them; nothing changes');
  const all = suggest('rev/theme ', { themes: THEMES });
  assert.deepEqual(titles(all), ['Dark', 'Light', 'AMOLED']);
  assert.equal(all.rows[0].sub, 'The theme now');
  assert.ok(all.rows.every(row => row.settings === true && row.enter.run.command === 'theme'), 'each changes a setting');
  assert.deepEqual(suggest('rev/theme amo', { themes: THEMES }).rows[0].enter, { run: { command: 'theme', target: 'amoled' } });
  assert.deepEqual(suggest('rev/theme light', { themes: THEMES }).rows[0].enter, { run: { command: 'theme', target: 'atmos-light' } });
  assert.deepEqual(suggest('rev/theme dark', { themes: { ...THEMES, current: 'atmos-light' } }).rows[0].enter, { run: { command: 'theme', target: 'atmos-dark' } });
  assert.deepEqual(suggest('rev/theme dark', { themes: { ...THEMES, current: 'amoled' } }).rows[0].enter, { run: { command: 'theme', target: 'atmos-dark' } }, 'dark is Dark, on AMOLED too');
  assert.deepEqual(titles(suggest('rev/theme sepia', { themes: THEMES })), ['note: There\'s no theme called “sepia”.']);
});

test('rev/colour: one of the theme\'s colours, then a colour with or without its #, or reset', async () => {
  const { suggest } = await load();
  const colours = { positive: '#34d399', negative: '#f87171', tint: '#ffffff' };
  const of = text => suggest(text, { colours });
  assert.deepEqual(titles(of('rev/colour ')), ['Positive', 'Negative', 'Accent']);
  assert.equal(of('rev/colour ').rows[0].sub, '#34d399', 'as it is now');
  for (const typed of ['colour positive efeff2', 'color positive #EFEFF2', 'colours pos efeff2']) assert.deepEqual(of(typed).rows[0].enter, { run: { command: 'colour', target: 'positive:#efeff2' } }, typed);
  assert.deepEqual(of('colour accent fff').rows[0].enter, { run: { command: 'colour', target: 'tint:#ffffff' } });
  assert.deepEqual(of('colour negative reset').rows[0].enter, { run: { command: 'colour', target: 'negative:reset' } });
  for (const typed of ['colour negative efeff', 'colour negative red', 'colour negative efeff2 more', 'colour sepia']) assert.ok(of(typed).rows[0].note, typed);
  assert.ok(of('colour positive efeff2').rows[0].settings, 'never chosen from a plugin\'s text');
});

test('one letter: the apps whose name starts so, those last opened first, before Atmos\'s settings (25 Dec: t is Terminal, not Theme)', async () => {
  const { suggest } = await load();
  const panels = [['atmos-finance', 'Sable'], ['terminal', 'Terminal'], ['files', 'Files'], ['atmos-music-player', 'Music'], ['atmos-weather', 'Weather'], ['atmos-browser', 'Browser']].map(([id, label]) => ({ id, label, icon: '<svg/>' }));
  const first = letter => titles(suggest(letter, { panels, terminal: true, files: true, power: true })).slice(0, 2);
  assert.deepEqual(first('t'), ['Terminal', 'Theme']);
  assert.deepEqual(first('f'), ['Files', 'Font']);
  assert.deepEqual(first('w'), ['Weather', 'Wallpaper']);
  assert.deepEqual(first('m'), ['Music']);
  assert.deepEqual(first('s'), ['Sable', 'Settings']);
  assert.ok(!titles(suggest('a', { panels })).includes('Music'), 'by the name you see, not its id');
});

test('rev/font: searches the fonts by name, those starting so first, a dozen at a time', async () => {
  const { suggest, FONT_ROWS } = await load();
  const list = [{ id: 'system:Noto Sans Mono', label: 'Noto Sans Mono' }, { id: 'system:JetBrains Mono', label: 'JetBrains Mono' }, { id: 'system:Monoid', label: 'Monoid' },
    ...Array.from({ length: 30 }, (_, i) => ({ id: `system:Font ${i}`, label: `Font ${i}` }))];
  const fonts = { list, current: 'system:JetBrains Mono' };
  assert.deepEqual(titles(suggest('rev/font mono', { fonts })), ['Monoid', 'Noto Sans Mono', 'JetBrains Mono'], 'starting so first, then containing it');
  const jet = suggest('rev/font jetbrains', { fonts }).rows[0];
  assert.deepEqual(jet.enter, { run: { command: 'font', target: 'system:JetBrains Mono' } });
  assert.equal(jet.sub, 'The font now');
  assert.equal(jet.settings, true);
  const many = suggest('rev/font font', { fonts }).rows;
  assert.equal(many.filter(row => row.enter).length, FONT_ROWS);
  assert.equal(many.at(-1).note, `${30 - FONT_ROWS} more: type more of the name.`);
  assert.deepEqual(titles(suggest('rev/font zz', { fonts })), ['note: No font is called “zz”.']);
  assert.deepEqual(titles(suggest('rev/font mono', { fonts: { list: null } })), ['note: Reading the installed fonts…']);
});

test('rev/scale: only where Settings → Appearance sets it; Settings\' choices', async () => {
  const { suggest } = await load();
  assert.equal(suggest('rev/sca').rows.some(row => row.enter?.run?.command === 'scale'), false, 'not listed without the display');
  const scale = { choices: [100, 125, 150, 175, 200].map(percent => ({ percent, label: `${percent}%` })), current: 125 };
  assert.deepEqual(titles(suggest('rev/scale ', { scale })), ['100%', '125%', '150%', '175%', '200%']);
  assert.equal(suggest('rev/scale ', { scale }).rows[1].sub, 'The scale now');
  assert.deepEqual(suggest('rev/scale', { scale }).rows[0].enter, { complete: 'scale ' });
  assert.deepEqual(suggest('rev/font', { fonts: { list: [] } }).rows[0].enter, { complete: 'font ' });
  assert.deepEqual(suggest('rev/scale 15', { scale }).rows.map(row => row.enter), [{ run: { command: 'scale', target: '150' } }]);
  assert.deepEqual(suggest('rev/scale 175%', { scale }).rows[0].enter, { run: { command: 'scale', target: '175' } });
  assert.deepEqual(titles(suggest('rev/scale 300', { scale })), ['note: The scale takes 100, 125, 150, 175, 200.']);
});

test('rev/output: only where the sound can be set; a swap is Enter, Enter', async () => {
  const { suggest, commandList } = await load();
  assert.equal(suggest('rev/outp').rows.some(row => row.title === 'Sound output'), false, 'not listed outside the session');
  assert.equal(commandList([], {}).some(command => ['output', 'volume'].includes(command.name)), false);
  const audio = {
    volume: { percent: 40, muted: false },
    outputs: [
      { sink: 'card.analog', port: 'lineout', label: 'Line Out', detail: 'Built-in Audio', current: true },
      { sink: 'card.analog', port: 'headphones', label: 'Headphones', detail: 'Built-in Audio', current: false },
      { sink: 'card.hdmi', port: null, label: 'HDMI', detail: 'Monitor', current: false },
    ],
  };
  assert.deepEqual(suggest('rev/output', { audio }).rows[0].enter, { complete: 'output ' }, 'Enter on the name lists them: nothing changes without one');
  for (const name of ['audio', 'sound']) assert.equal(suggest(name, { audio }).rows[0].title, 'Sound output', name);
  const rows = suggest('output ', { audio }).rows;
  assert.deepEqual(titles({ rows }), ['Headphones', 'HDMI', 'Line Out'], 'the one playing last');
  assert.deepEqual(rows[0].enter, { run: { command: 'output', target: { sink: 'card.analog', port: 'headphones', label: 'Headphones' } } });
  assert.deepEqual(rows.map(row => row.sub), ['Built-in Audio', 'Monitor', 'Playing now \u00b7 Built-in Audio']);
  assert.deepEqual(rows[1].enter.run.target, { sink: 'card.hdmi', port: null, label: 'HDMI' }, 'a sink with one port has none to name');
  assert.deepEqual(titles(suggest('output head', { audio })), ['Headphones']);
  assert.deepEqual(titles(suggest('output monitor', { audio })), ['HDMI'], 'by what it is too');
  assert.deepEqual(titles(suggest('output card', { audio })), ['note: No output is called \u201ccard\u201d.'], 'never by a sink\'s own name');
  assert.deepEqual(titles(suggest('output ', { audio: { outputs: null, volume: null } })), ['note: Reading the outputs\u2026']);
  assert.deepEqual(titles(suggest('output ', { audio: { outputs: [], volume: null } })), ['note: There are no sound outputs to choose from.']);
});

test('rev/volume: Mute first, then the levels, quietest first; or a level typed', async () => {
  const { suggest } = await load();
  const audio = { outputs: [], volume: { percent: 50, muted: false } };
  assert.deepEqual(suggest('volume', { audio }).rows[0].enter, { complete: 'volume ' });
  const rows = suggest('volume ', { audio }).rows;
  assert.deepEqual(titles({ rows }), ['Mute', '25%', '50%', '75%', '100%'], 'a second Enter mutes: it never gets loud by accident');
  assert.deepEqual(rows.map(row => row.sub), ['The volume now: 50%', '', 'The volume now', '', '']);
  assert.deepEqual(rows[0].enter, { run: { command: 'volume', target: 'mute' } });
  assert.deepEqual(suggest('volume 40', { audio }).rows.map(row => row.enter), [{ run: { command: 'volume', target: '40' } }]);
  assert.deepEqual(suggest('volume 40%', { audio }).rows[0].enter, { run: { command: 'volume', target: '40' } });
  assert.deepEqual(suggest('volume 0', { audio }).rows[0].enter, { run: { command: 'volume', target: '0' } }, 'silent is a level');
  assert.deepEqual(titles(suggest('volume mu', { audio })), ['Mute']);
  for (const nonsense of ['101', '-5', 'loud', '1.5']) assert.deepEqual(titles(suggest(`volume ${nonsense}`, { audio })), ['note: Volume takes a level from 0 to 100, or mute.'], nonsense);
  const muted = { outputs: [], volume: { percent: 50, muted: true } };
  assert.deepEqual(titles(suggest('volume ', { audio: muted })).slice(0, 1), ['Unmute']);
  assert.equal(suggest('volume ', { audio: muted }).rows[0].sub, 'The volume now: 50%, muted');
  assert.equal(suggest('volume ', { audio: muted }).rows[2].sub, '', 'a level isn\'t "now" while it\'s muted');
  assert.deepEqual(titles(suggest('volume unm', { audio: muted })), ['Unmute']);
  assert.deepEqual(titles(suggest('volume ', { audio: { outputs: null, volume: null } })), ['Mute', '25%', '50%', '75%', '100%'], 'usable before it\'s read');
});

test('a row that changes a setting is never chosen for you from a plugin\'s text or bar', async () => {
  const { suggest, choosableForUser } = await load();
  const rows = [
    ...suggest('rev/theme light', { themes: THEMES }).rows,
    ...suggest('rev/font jet', { fonts: { list: [{ id: 'system:JetBrains Mono', label: 'JetBrains Mono' }], current: null } }).rows,
    ...suggest('rev/scale 150', { scale: { choices: [{ percent: 150, label: '150%' }], current: 100 } }).rows,
    ...suggest('rev/wallpaper next').rows,
    ...suggest('rev/output head', { audio: { volume: null, outputs: [{ sink: 's', port: null, label: 'Headphones', detail: '', current: false }] } }).rows,
    ...suggest('rev/volume 100', { audio: { volume: null, outputs: [] } }).rows,
  ];
  assert.equal(rows.length, 6);
  for (const row of rows) {
    assert.equal(choosableForUser(row), true, `${row.title}: typed by you`);
    assert.equal(choosableForUser(row, { typedBy: { extension: 'plugin:dice', text: 'rev/theme light' } }), false, `${row.title}: text from a plugin`);
    assert.equal(choosableForUser(row, { opener: { extension: 'plugin:dice' } }), false, `${row.title}: a bar a plugin opened`);
  }
  assert.equal(choosableForUser(suggest('rev/plugins').rows[0], { opener: { extension: 'plugin:dice' } }), true, 'other rows of Atmos\'s as before');
});

test('keys typed in a plugin\'s field before the bar had the keyboard go back in the order they were typed', async () => {
  const { mergeFollow } = await load();
  // "rev/pick ch" typed fast into the field: rev/ handed over, "p" still in
  // the field when the bar took the keyboard, "ick ch" typed into the bar
  // before the "p" arrived. The old rule (take it only while the bar holds
  // exactly what was handed over) dropped the "p": "rev/ick ch".
  assert.deepEqual(mergeFollow({ handed: 'rev/', value: 'rev/ick ch', next: 'rev/p' }), { value: 'rev/pick ch', handed: 'rev/p', caret: 11 });
  // Nothing typed in the bar yet: as before.
  assert.deepEqual(mergeFollow({ handed: 'rev/', value: 'rev/', next: 'rev/pi' }), { value: 'rev/pi', handed: 'rev/pi', caret: 6 });
  // Several follows in a row, keys in the bar between them.
  const first = mergeFollow({ handed: 'rev/', value: 'rev/k', next: 'rev/p' });
  assert.deepEqual(mergeFollow({ handed: first.handed, value: `${first.value} c`, next: 'rev/pic' }).value, 'rev/pick c');
  // The caret keeps its place from the end.
  assert.equal(mergeFollow({ handed: 'rev/', value: 'rev/ick', next: 'rev/p', caret: 5 }).caret, 6);
  // Not taken: nothing new, not a continuation, the handed part edited in the bar.
  assert.equal(mergeFollow({ handed: 'rev/', value: 'rev/', next: 'rev/' }), null);
  assert.equal(mergeFollow({ handed: 'rev/', value: 'rev/', next: 'rev/' + 'x'.slice(1) }), null);
  assert.equal(mergeFollow({ handed: 'rev/p', value: 'rev/pi', next: 'rev/go' }), null, 'another command\'s text');
  assert.equal(mergeFollow({ handed: 'rev/', value: 'rev', next: 'rev/p' }), null, 'backspaced into what was handed over');
  assert.equal(mergeFollow({ handed: 'rev/', value: 'go', next: 'rev/p' }), null);
  assert.equal(mergeFollow({ handed: null, value: 'rev/', next: 'rev/p' }), null);
});

const APPS = { list: [
  { id: 'steam.desktop', name: 'Steam', generic: 'Game launcher', keywords: ['games', 'valve'], icon: 'data:image/png;base64,iVBORw0KGgo=' },
  { id: 'Momentum Mod Playtest.desktop', name: 'Momentum Mod Playtest', generic: '', keywords: [], icon: null },
  { id: 'org.kde.dolphin.desktop', name: 'Dolphin', generic: 'File manager', keywords: ['files', 'explorer'], icon: 'javascript:alert(1)' },
] };

test('installed apps by name: Enter starts one (Core does), with its icon', async () => {
  const { suggest } = await load();
  const steam = suggest('steam', { apps: APPS });
  assert.deepEqual(titles(steam), ['Steam']);
  assert.deepEqual(steam.rows[0].enter, { run: { command: 'launch', target: 'steam.desktop' } });
  assert.equal(steam.rows[0].icon, 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(steam.rows[0].launch, true);
  assert.deepEqual(titles(suggest('rev/steam', { apps: APPS })), ['Steam'], 'with the prefix too');
  assert.deepEqual(titles(suggest('momentum mod', { apps: APPS })), ['Momentum Mod Playtest'], 'by its whole name, spaces and all');
  assert.deepEqual(titles(suggest('games', { apps: APPS })), ['Steam'], 'by a keyword');
  const more = { list: ['Counter-Strike 2', 'Video Trimmer', 'Sleep Timer', 'Volume Control'].map(name => ({ id: `${name}.desktop`, name, generic: '', keywords: [], icon: null })) };
  assert.deepEqual(titles(suggest('counter strike', { apps: more })), ['Counter-Strike 2'], 'each word, however it\'s written');
  for (const name of ['Video Trimmer', 'Sleep Timer', 'Volume Control']) assert.deepEqual(titles(suggest(name.toLowerCase(), { apps: more })), [name], 'not the command its first word is');
  assert.ok(!titles(suggest('volume 50', { apps: more })).includes('Volume Control'), 'a command with what it takes is still that');
  assert.deepEqual(titles(suggest('file', { apps: APPS })), ['Dolphin'], 'by its generic name');
  assert.equal('icon' in suggest('dolphin', { apps: APPS }).rows[0], false, 'an icon that isn\'t a data: image is left out');
  assert.deepEqual(titles(suggest('s', { apps: APPS })).filter(title => title === 'Steam'), [], 'not from one letter');
  // Atmos's own places stay first: "sett" is Settings, not an app called Settings Manager.
  const first = suggest('sett', { apps: { list: [{ id: 'settings-manager.desktop', name: 'Settings Manager', generic: '', keywords: [], icon: null }] } }).rows[0];
  assert.equal(first.title, 'Settings');
});

test('an app is never started for you from a plugin\'s text or bar', async () => {
  const { suggest, choosableForUser } = await load();
  const row = suggest('steam', { apps: APPS }).rows[0];
  assert.equal(choosableForUser(row), true);
  assert.equal(choosableForUser(row, { typedBy: { extension: 'plugin:dice', text: 'rev/steam' } }), false);
  assert.equal(choosableForUser(row, { opener: { extension: 'plugin:dice' } }), false);
});

test('rev/intro: only with the shell\'s windows; Enter plays it', async () => {
  const { suggest } = await load();
  const at = text => suggest(text, { restack: true });
  assert.deepEqual(at('rev/intro').rows[0].enter, { run: { command: 'intro', target: null } });
  assert.ok(!suggest('rev/').rows.some(row => row.title === 'Preview the shutdown animation'), 'not without them');
});

test('sort (order, its name until 31 Dec 2026): Sort Windows, first for its name in full or in part, and its undo', async () => {
  const { suggest } = await load();
  const at = text => suggest(text, { restack: true }).rows;
  for (const text of ['sort', 'sort windows', 'sort ', 'Sort Win', 'order', 'order windows']) assert.deepEqual(at(text)[0].enter, { run: { command: 'sort', target: null } }, text);
  for (const text of ['sort undo', 'order undo']) assert.deepEqual(at(text)[0].enter, { run: { command: 'sort', target: 'undo' } });
  assert.ok(!suggest('sort', {}).rows.some(row => row.enter?.run?.command === 'sort'), 'not without the shell\u2019s windows');
});

test('rev/restack (rev/reset-windows): only with the shell\'s windows; Enter runs it', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('Put Atmos\u2019s windows right'));
  const at = text => suggest(text, { restack: true });
  assert.ok(titles(at('')).includes('Put Atmos\u2019s windows right'));
  assert.deepEqual(at('rev/restack').rows[0].enter, { run: { command: 'restack', target: null } });
  assert.deepEqual(at('rev/reset-w').rows[0].enter, { run: { command: 'restack', target: null } });
});

test('rev/find: files by name from the index, as text; Enter by the result\'s index id; nothing to search, a hint', async () => {
  const { suggest, findRows, commandList } = await load();
  assert.ok(commandList([], { files: true }).some(command => command.name === 'find'));
  assert.ok(!commandList([], { files: false }).some(command => command.name === 'find'), 'not where Atmos Files isn\'t');
  const rows = findRows([
    { entry: 7, name: 'report-2026.pdf', rel: 'Documents', kind: 'file', path: '/home/me/Documents/report-2026.pdf' },
    { entry: 8, name: 'x\u0007<img src=x>‮.png', rel: '', kind: 'file' },
    { entry: 9, name: { bytes: 'AA==', text: 'bad�' }, rel: 'A', kind: 'folder' },
  ]);
  assert.deepEqual(rows[0], { title: 'report-2026.pdf', sub: '~/Documents', hint: '', glyph: 'file', action: 'Open', enter: { run: { command: 'find-open', target: '7' } }, tab: null, id: '7' });
  assert.equal(rows[1].title, 'x␇<img src=x>[U+202E].png', 'control characters as symbols, a direction mark named; markup stays text (the bar escapes it)');
  assert.equal(rows[2].hint, 'folder');
  assert.equal(rows[2].title, 'bad�');
  const waiting = suggest('find report', { files: true, found: null });
  assert.equal(waiting.rows[0].note, 'Searching…');
  const answered = suggest('find report', { files: true, found: { query: 'report', rows } });
  assert.equal(answered.rows.length, 3);
  assert.match(suggest('find ', { files: true }).rows[0].note, /part of a file/);
  assert.match(suggest('find x', { files: true, found: { query: 'x', error: 'ENOINDEX', rows: [] } }).rows[0].note, /Index my files/);
  assert.match(suggest('find zzz', { files: true, found: { query: 'zzz', rows: [] } }).rows[0].note, /Nothing in your home/);
});

test('rev/find\'s answer: the query in quotes once; what wasn\'t understood; how many more; hidden folders pointed to when nothing\'s found', async () => {
  const { suggest, findRows, findAnswer } = await load();
  const notes = (query, found) => suggest(`find ${query}`, { files: true, found: { query, ...found } }).rows.map(row => row.note ?? row.title);
  assert.deepEqual(notes('"terraria"', { rows: [], hidden: true }), ['Nothing in your home matches "terraria".'], 'its own quotes, not two pairs');
  assert.deepEqual(notes('terraria', { rows: [], hidden: true }), ['Nothing in your home matches \u201cterraria\u201d.']);
  const hint = notes('terraria', { rows: [], hidden: false });
  assert.equal(hint.length, 2);
  assert.match(hint[1], /Index hidden folders/);
  assert.equal(notes('terraria', { rows: [] }).length, 1, 'no hint unless the answer says hidden folders aren\'t searched');
  assert.deepEqual(notes('x size:huge', { rows: [], problems: ['size:huge'], hidden: true }), ['Nothing in your home matches \u201cx size:huge\u201d.', 'Not understood, so left out: size:huge']);
  const rows = findRows([{ entry: 1, name: 'a.txt', rel: '', kind: 'file' }, { entry: 2, name: 'b.txt', rel: '', kind: 'file' }]);
  assert.deepEqual(notes('txt', { rows, matched: 1342 }), ['a.txt', 'b.txt', '1,340 more: type more of the name to narrow it down.']);
  assert.deepEqual(notes('t', { rows, matched: 2 }), ['a.txt', 'b.txt'], 'all of them shown: nothing more said');
  assert.equal(notes('t', { rows, matched: 200, capped: true }).at(-1), 'And more: type more of the name to narrow it down.');
  assert.match(findAnswer('a\u0007b', { rows: [] })[0].note, /a\u2407b/, 'a control character typed shown as its symbol');
});


test('Atmos\'s own command for an app wears the app\'s icon, at rest and however much of its name is typed', async () => {
  const { suggest } = await load();
  const panels = [...PANELS, { id: 'terminal', label: 'Terminal', icon: 'term.svg' }, { id: 'files', label: 'Files', icon: 'files.svg' }];
  const icon = (text, title) => {
    const row = suggest(text, { panels, terminal: true, files: true, power: true }).rows.find(each => each.title === title);
    return row.mark || `glyph ${row.glyph}`;
  };
  for (const [text, title, mark] of [['', 'Terminal', 'term.svg'], ['term', 'Terminal', 'term.svg'], ['terminal', 'Terminal', 'term.svg'],
    ['', 'Files', 'files.svg'], ['fi', 'Files', 'files.svg'], ['files', 'Files', 'files.svg']]) {
    assert.equal(icon(text, title), mark, `${title} for "${text}"`);
  }
  assert.equal(icon('theme', 'Theme'), 'glyph theme', 'no app of its own: its glyph');
});

test('a sum: its answer and nothing else, copied by Enter; a plugin\'s text never lines it up', async () => {
  const { suggest, choosableForUser } = await load();
  const { rows, rail } = suggest('62,000*2', { panels: PANELS });
  assert.deepEqual(rows.map(row => [row.title, row.glyph, row.enter]), [['124,000', 'equal', { run: { command: 'copy', target: '124000' } }]]);
  assert.equal(rail, true);
  assert.equal(choosableForUser(rows[0]), true);
  assert.equal(choosableForUser(rows[0], { opener: { extension: 'plugin:x' } }), false);
  assert.equal(suggest('62000/2', { panels: PANELS }).rows[0].title, '31,000', 'the slash is a sum\'s here');
  assert.deepEqual(suggest('2+', { panels: PANELS }).rows, []);
});

test('one or two letters go by names; what a thing says about itself is found from three', async () => {
  const { suggest } = await load();
  const apps = { list: [
    { id: 'brave', name: 'Brave', generic: 'Web Browser', keywords: [] },
    { id: 'firefox', name: 'Firefox', generic: 'Web Browser', keywords: [] },
    { id: 'vlc', name: 'VLC media player', generic: 'Media player', keywords: ['Broadcast', 'Video', 'TV'] },
  ] };
  const at = text => titles(suggest(text, { apps, power: true, restack: true }));
  assert.deepEqual(at('br'), ['Brave']);
  assert.deepEqual(at('bro'), ['Brave', 'Firefox', 'VLC media player']);
  assert.ok(at('brightness').includes('Wallpaper'));
  assert.ok(at('me').includes('VLC media player'), 'a word of its name');
  assert.ok(at('tv').includes('VLC media player'), 'a whole word');
  assert.ok(!at('vi').includes('VLC media player'));
  assert.ok(at('wa').includes('Wallpaper'));
});

test('every icon a row asks for is in the launcher\'s set', async () => {
  const { launcherIcon } = await import('./launcher-icons.js');
  const list = require('node:fs').readFileSync(require('node:path').join(__dirname, 'command-list.js'), 'utf8');
  const asked = new Set([...list.matchAll(/glyph: [^,\n]*/g)].flatMap(([text]) => [...text.matchAll(/'([a-z][a-zA-Z0-9]*)'/g)].map(match => match[1])));
  assert.ok(asked.size > 15);
  for (const name of asked) assert.match(launcherIcon(name), /^<svg .*<\/svg>$/, name);
  assert.equal(launcherIcon('nothing'), '');
  assert.equal(launcherIcon('constructor'), '');
});
