'use strict';
// rev/ commands: what Atmos's command bar offers for what's typed
// (command-list.js; the bar itself is command-bar.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('./command-list.js');
const PANELS = [
  { id: 'browser', label: 'Browser' }, { id: 'portfolio-tracker', label: 'Finance' },
  { id: 'audio-player', label: 'Music' }, { id: 'matrix-chat', label: 'Chat' },
];
const titles = result => result.rows.map(row => row.title ?? `note: ${row.note}`);

test('the prefix is optional, and "/" after a name is a space', async () => {
  const { parseCommand } = await load();
  for (const text of ['rev/switch finance', 'switch finance', 'rev/switch/finance', 'REV/Switch/finance', '  /switch   finance ', 'rev/switch//finance']) {
    const parsed = parseCommand(text);
    assert.equal(parsed.name, 'switch', text);
    assert.equal(parsed.args, 'finance', text);
    assert.equal(parsed.typingName, false, text);
    assert.equal(parsed.command?.name, 'switch', text);
  }
  assert.deepEqual({ ...parseCommand('rev/sw'), command: null }, { name: 'sw', args: '', typingName: true, command: null });
  assert.equal(parseCommand('rev/switch').typingName, true, 'still typing the name');
  assert.equal(parseCommand('rev/switch/').typingName, false);
  assert.equal(parseCommand('rev/switch ').typingName, false);
  assert.equal(parseCommand('').name, '');
  assert.equal(parseCommand('rev/nothing here').command, null);
});

test('isCommand: only text starting with rev/ (a message bar\'s commands)', async () => {
  const { isCommand } = await load();
  assert.equal(isCommand('rev/switch'), true);
  assert.equal(isCommand('  REV/x'), true);
  assert.equal(isCommand('switch finance'), false);
  assert.equal(isCommand('hey rev/'), false);
  assert.equal(isCommand(null), false);
});

test('nothing typed lists Atmos\'s commands in order', async () => {
  const { suggest } = await load();
  for (const text of ['', 'rev/', '/']) {
    assert.deepEqual(titles(suggest(text, { panels: PANELS })), ['rev/sidebar', 'rev/sidebar-side', 'rev/settings', 'rev/extensions', 'rev/switch', 'rev/widget', 'rev/theme', 'rev/font', 'rev/wallpaper', 'rev/reload'], text);
  }
  const rows = suggest('', { panels: PANELS }).rows;
  // Enter runs a command that needs nothing more; one that needs a panel gets a space.
  assert.deepEqual(rows.find(row => row.title === 'rev/sidebar').enter, { run: { command: 'sidebar', target: null } });
  assert.deepEqual(rows.find(row => row.title === 'rev/settings').enter, { run: { command: 'settings', target: null } });
  assert.deepEqual(rows.find(row => row.title === 'rev/settings').tab, { complete: 'rev/settings ' });
  assert.deepEqual(rows.find(row => row.title === 'rev/switch').enter, { complete: 'rev/switch ' });
  assert.equal(rows.find(row => row.title === 'rev/switch').hint, 'panel');
});

test('typing narrows the commands; a panel or a page of Settings by name is offered too', async () => {
  const { suggest } = await load();
  assert.deepEqual(titles(suggest('rev/s', { panels: PANELS })), ['rev/sidebar', 'rev/sidebar-side', 'rev/settings', 'rev/switch'], 'one letter: commands only');
  assert.deepEqual(titles(suggest('rev/si', { panels: PANELS })), ['rev/sidebar', 'rev/sidebar-side', 'Settings → Sidebar']);
  const finance = suggest('rev/fin', { panels: PANELS, activePanel: 'browser' });
  assert.deepEqual(titles(finance), ['Finance']);
  assert.deepEqual(finance.rows[0].enter, { run: { command: 'switch', target: 'portfolio-tracker' } });
  assert.deepEqual(finance.rows[0].tab, { complete: 'rev/switch Finance' });
  assert.deepEqual(titles(suggest('music', { panels: PANELS })), ['Music'], 'without the prefix');
  assert.deepEqual(titles(suggest('appear', { panels: PANELS })), ['Settings → Appearance']);
  assert.deepEqual(suggest('appear').rows[0].enter, { run: { command: 'settings', target: 'appearance' } });
  assert.deepEqual(titles(suggest('rev/zz', { panels: PANELS })), ['note: There\'s no rev/zz.']);
});

test('rev/switch lists the panels, those starting with the text first; the one showing says so', async () => {
  const { suggest } = await load();
  assert.deepEqual(titles(suggest('rev/switch ', { panels: PANELS })), ['Browser', 'Finance', 'Music', 'Chat']);
  assert.deepEqual(titles(suggest('rev/switch/m', { panels: PANELS })), ['Music', 'Chat'], 'Music starts with m; so does matrix-chat, Chat\'s id');
  assert.deepEqual(titles(suggest('rev/switch/chat', { panels: PANELS })), ['Chat']);
  assert.deepEqual(titles(suggest('rev/switch/player', { panels: PANELS })), ['Music'], 'a word of the id (audio-player)');
  assert.deepEqual(titles(suggest('rev/switch/usi', { panels: PANELS })), ['note: No panel is called “usi”.'], 'not the middle of a word');
  assert.deepEqual(titles(suggest('rev/switch tracker', { panels: PANELS })), ['Finance'], 'by id too');
  const rows = suggest('rev/switch ', { panels: PANELS, activePanel: 'audio-player' }).rows;
  assert.equal(rows.find(row => row.title === 'Music').sub, 'Showing now');
  assert.equal(rows.find(row => row.title === 'Chat').sub, 'Switch to this panel');
  assert.deepEqual(titles(suggest('rev/switch nope', { panels: PANELS })), ['note: No panel is called “nope”.']);
});

test('rev/settings opens Settings, or a page of it', async () => {
  const { suggest, SETTINGS_PAGES } = await load();
  const all = suggest('rev/settings ');
  assert.deepEqual(titles(all), ['Settings', ...SETTINGS_PAGES.map(page => `Settings → ${page.label}`)]);
  assert.deepEqual(all.rows[0].enter, { run: { command: 'settings', target: null } });
  const appearance = suggest('rev/settings/appearance');
  assert.deepEqual(titles(appearance), ['Settings → Appearance']);
  assert.deepEqual(appearance.rows[0].enter, { run: { command: 'settings', target: 'appearance' } });
  assert.deepEqual(titles(suggest('settings ext')), ['Settings → Extensions']);
  assert.deepEqual(titles(suggest('rev/settings nope')), ['note: Settings has no page called “nope”.']);
  assert.deepEqual(SETTINGS_PAGES.map(page => page.id), ['atmos', 'appearance', 'sidebar', 'panels', 'hotkeys', 'extensions', 'system']);
  // Every keyboard shortcut, on a page of its own.
  const hotkeys = suggest('rev/settings hot');
  assert.deepEqual(titles(hotkeys), ['Settings → Hotkeys']);
  assert.deepEqual(hotkeys.rows[0].enter, { run: { command: 'settings', target: 'hotkeys' } });
  // Atmos's version and updates: at the top of Settings, no page of their own any more, still found by name.
  const atmos = suggest('rev/settings atmos');
  assert.deepEqual(titles(atmos), ['Settings → Atmos']);
  assert.match(atmos.rows[0].sub, /version and updates/);
  // Atmos Browser's settings are on its new tab: said where, not a page that isn't there.
  assert.deepEqual(titles(suggest('rev/settings browser')), ['note: Atmos Browser’s settings are on its new tab (the “Browser settings” card), or rev/browser-settings.']);
});

test('a command that takes nothing more runs whatever follows; an unknown one says so', async () => {
  const { suggest } = await load();
  const sidebar = suggest('rev/sidebar now');
  assert.deepEqual(titles(sidebar), ['rev/sidebar']);
  assert.deepEqual(sidebar.rows[0].enter, { run: { command: 'sidebar', target: null } });
  assert.deepEqual(suggest('rev/extensions/').rows[0].enter, { run: { command: 'extensions', target: null } });
  assert.deepEqual(titles(suggest('rev/teleport home')), ['note: There\'s no rev/teleport. Clear it to see every command.']);
});

test('what\'s typed is never markup: rows carry it as text for the bar to escape', async () => {
  const { suggest } = await load();
  assert.equal(suggest('rev/<img').rows[0].note, 'There\'s no rev/<img.', 'the bar escapes notes and titles (command-bar.js uses escapeHtml)');
  assert.equal(suggest('rev/switch <img src=x>', { panels: PANELS }).rows[0].note, 'No panel is called “<img src=x>”.');
});

// ── Extensions' commands (SDK 1.3) ──────────────────────────────────────────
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
    ['go:0', 'leave:0', 'mute:0', 'play:2', 'sidebar:3', 'sidebar-side:3', 'settings:3', 'extensions:3', 'switch:3', 'widget:3', 'theme:3', 'font:3', 'wallpaper:3', 'reload:3', 'roll:4']);
  const all = suggest('', { sources: SOURCES });
  assert.deepEqual(all.rows.map(row => row.heading ?? row.title), [
    'Matrix Chat', 'rev/go', 'rev/leave', 'rev/mute', 'Audio Player', 'rev/play',
    'Atmos', 'rev/sidebar', 'rev/sidebar-side', 'rev/settings', 'rev/extensions', 'rev/switch', 'rev/widget', 'rev/theme', 'rev/font', 'rev/wallpaper', 'rev/reload', 'Dice', 'rev/roll',
  ], 'Dice, with nothing showing, last');
  assert.ok(all.rows.filter(row => row.title).every(row => row.source === ''), 'under its heading, a row doesn\'t repeat whose it is');
  const away = { extension: 'plugin:abacus', label: 'Abacus', rank: 4, commands: [{ name: 'count', about: 'Count' }] };
  assert.deepEqual(suggest('', { sources: [AWAY, away] }).rows.filter(row => row.heading).map(row => row.heading), ['Atmos', 'Abacus', 'Dice'], 'those with nothing showing by name');
  assert.deepEqual(titles(suggest('r', { sources: SOURCES })), ['rev/reload', 'rev/roll'], 'typed, it\'s there (Atmos\'s own first)');
  assert.deepEqual(titles(suggest('rev/ro', { sources: SOURCES })), ['rev/roll']);
});

test('an extension\'s command: Enter runs it, or waits for what it takes or what it lists', async () => {
  const { suggest } = await load();
  const rows = suggest('', { sources: SOURCES }).rows;
  const row = title => rows.find(item => item.title === title);
  const matrix = name => ({ name, source: 'plugin:matrix-chat' });
  assert.deepEqual(row('rev/go').enter, { complete: 'rev/go ', prefer: matrix('go') }, 'completing it says whose it is (two extensions may share a name)');
  assert.deepEqual(row('rev/leave').enter, { complete: 'rev/leave ', prefer: matrix('leave') }, 'it lists what it would do: a second Enter does it');
  assert.deepEqual(row('rev/mute').enter, { run: { command: 'mute', source: 'plugin:matrix-chat', args: '', value: null } });
  assert.deepEqual(row('rev/play').enter, { run: { command: 'play', source: 'plugin:audio-player', args: '', value: null } });
  // Something typed after one that lists nothing runs with it.
  const roll = suggest('rev/roll 2d6', { sources: SOURCES });
  assert.deepEqual(titles(roll), ['rev/roll 2d6']);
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
  assert.deepEqual(answered.rows[1].tab, { complete: 'rev/go General', prefer: { name: 'go', source: 'plugin:matrix-chat' } }, 'Tab types what the row says, never its value');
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

test('what an extension sends is cleaned: plain text, known shapes, a few of each', async () => {
  const { cleanSuggestions, cleanResult, cleanOptionValues } = await load();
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

test('what an extension puts in the bar is one line of a command; it never chooses another extension\'s for the user', async () => {
  const { textFromExtension, fromAnotherExtension, ownCommand, suggest } = await load();
  assert.equal(textFromExtension('  rev/leav'), 'rev/leav');
  assert.equal(textFromExtension('rev/roll\n2'), 'rev/roll 2', 'one line');
  assert.equal(textFromExtension('hello'), 'rev/', 'not a command');
  assert.equal(textFromExtension(`rev/${'x'.repeat(300)}`).length, 200);
  const rows = suggest('rev/le', { sources: SOURCES }).rows;
  const leave = rows.find(row => row.title === 'rev/leave');
  assert.equal(fromAnotherExtension(leave, 'plugin:dice'), true, 'Matrix\'s, as far as Dice is concerned (completing into it counts)');
  assert.equal(fromAnotherExtension(leave, 'plugin:matrix-chat'), false, 'its own');
  const answered = suggest('rev/leave ', { sources: SOURCES, fetched: { source: 'plugin:matrix-chat', name: 'leave', args: '', rows: [{ title: 'Leave General', value: '!g', danger: true }], options: [] } });
  assert.equal(fromAnotherExtension(answered.rows[0], 'plugin:dice'), true);
  assert.equal(fromAnotherExtension(suggest('rev/switch', { sources: SOURCES }).rows[0], 'plugin:dice'), false, 'Atmos\'s own: going somewhere');
  assert.deepEqual(ownCommand('roll', 'plugin:dice', SOURCES), { name: 'roll', source: 'plugin:dice' });
  assert.equal(ownCommand('go', 'plugin:dice', SOURCES), null);
});

test('a name: Atmos\'s commands, panels and pages that start so, an extension\'s called that, then the rest', async () => {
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
  assert.deepEqual(titles(suggest('play', { panels: PANELS, sources: [PLAYER] })), ['rev/play', 'Music'], 'its own name before a panel matched by a word ("audio-player")');
  assert.deepEqual(titles(suggest('pl', { panels: PANELS, sources: [PLAYER] })), ['Music', 'rev/play']);
  assert.deepEqual(titles(suggest('finance', { panels: PANELS, sources: [SQUATTER] })), ['Finance', 'rev/finance', 'rev/finance-tips'], 'a panel by its name can\'t be pushed down');
  assert.deepEqual(titles(suggest('appearance', { panels: PANELS, sources: [SQUATTER] })), ['Settings → Appearance', 'rev/appearance'], 'nor a page of Settings');
  assert.deepEqual(titles(suggest('se', { panels: PANELS, sources: [SQUATTER] })), titles(suggest('se', { panels: PANELS })), 'what it doesn\'t start like, it leaves alone');
});

test('two extensions with one name: the text means the one whose row completed it', async () => {
  const { suggest } = await load();
  const COPYCAT = { extension: 'plugin:copycat', label: 'Copycat', rank: 0, commands: [{ name: 'go', about: 'Not Matrix', takesArgs: true, suggests: true }] };
  const sources = [COPYCAT, MATRIX];
  const listed = suggest('go', { sources });
  assert.deepEqual(listed.rows.map(row => row.source), ['Copycat', 'Matrix Chat'], 'both are listed, saying whose');
  const matrixRow = listed.rows[1];
  assert.deepEqual(matrixRow.enter, { complete: 'rev/go ', prefer: { name: 'go', source: 'plugin:matrix-chat' } });
  assert.equal(suggest('rev/go gen', { sources }).ask.source, 'plugin:copycat', 'unsaid: the first listed');
  assert.equal(suggest('rev/go gen', { sources, prefer: matrixRow.enter.prefer }).ask.source, 'plugin:matrix-chat', 'chosen: the one chosen');
  const fetched = { source: 'plugin:matrix-chat', name: 'go', args: 'gen', rows: [{ title: 'General', value: '!g' }], options: [] };
  assert.equal(suggest('rev/go gen', { sources, prefer: matrixRow.enter.prefer, fetched }).rows[0].source, 'Matrix Chat', 'its rows say whose, as the name has two owners');
  assert.equal(suggest('rev/go gen', { sources: [MATRIX], fetched }).rows[0].source, '', 'one owner: nothing to say');
});

test('Atmos\'s own commands without a key: the sidebar\'s side, the wallpaper, reloading', async () => {
  const { suggest, CORE_COMMANDS } = await load();
  const frames = require('./extension-frames.cjs');
  assert.deepEqual(CORE_COMMANDS.map(command => command.name), [...frames.CORE_COMMAND_NAMES], 'extensions can\'t take any of them');
  assert.deepEqual(suggest('rev/sidebar-side').rows[0].enter, { run: { command: 'sidebar-side', target: null } });
  assert.deepEqual(suggest('rev/reload').rows[0].enter, { run: { command: 'reload', target: null } });
  const wallpaper = suggest('rev/wallpaper ');
  assert.deepEqual(titles(wallpaper), ['rev/wallpaper choose', 'rev/wallpaper next', 'rev/wallpaper paste']);
  assert.deepEqual(wallpaper.rows[0].enter, { run: { command: 'wallpaper', target: 'choose' } }, 'on its own: the picker');
  assert.deepEqual(titles(suggest('rev/wallpaper n')), ['rev/wallpaper next']);
  assert.deepEqual(suggest('rev/wallpaper n').rows[0].enter, { run: { command: 'wallpaper', target: 'next' } });
  assert.deepEqual(titles(suggest('rev/wallpaper x')), ['note: rev/wallpaper takes next, choose or paste.']);
  assert.deepEqual(suggest('rev/wall').rows[0].enter, { run: { command: 'wallpaper', target: null } }, 'Enter on the name: the picker (command-bar.js)');
});

const WIDGETS = [
  { id: 'portfolio-balance', label: 'Performance', enabled: true, open: false, docked: null, away: false },
  { id: 'spot', label: 'Spot', enabled: true, open: true, docked: 'top', away: false },
  { id: 'now-playing', label: 'Now Playing', enabled: false, open: false, docked: null, away: false },
];

test('rev/widget: a widget by name, then what to do with it, offered by its state', async () => {
  const { suggest } = await load();
  const at = text => suggest(text, { widgets: WIDGETS });
  assert.deepEqual(titles(at('rev/widget ')), ['Performance', 'Spot', 'Now Playing', 'All widgets']);
  assert.deepEqual(at('rev/widget per').rows[0].enter, { run: { command: 'widget', target: 'portfolio-balance:show' } }, 'Enter shows it');
  assert.deepEqual(at('rev/widget per').rows[0].tab, { complete: 'rev/widget Performance ' });
  assert.deepEqual(titles(at('rev/widget performance ')),
    ['Show: Performance', 'Unfold: Performance', 'Fold: Performance', 'Dock to top: Performance', 'Dock to bottom: Performance', 'Hide: Performance'], 'folded: unfold first');
  assert.deepEqual(titles(at('rev/widget spot ')),
    ['Show: Spot', 'Fold: Spot', 'Unfold: Spot', 'Undock: Spot', 'Dock to bottom: Spot', 'Hide: Spot'], 'open and docked to the top');
  assert.deepEqual(titles(at('rev/widget now playing ')), ['Show: Now Playing'], 'hidden: only bringing it back');
  assert.deepEqual(at('rev/widget perf fold').rows[0].enter, { run: { command: 'widget', target: 'portfolio-balance:fold' } }, 'the start of a name only one has');
  assert.deepEqual(at('rev/widget spot d').rows.map(row => row.enter.run.target), ['spot:bottom']);
  assert.deepEqual(titles(at('rev/widget all ')), ['Fold all', 'Unfold all']);
  assert.deepEqual(at('rev/widget all unf').rows[0].enter, { run: { command: 'widget', target: 'all:unfold' } });
  assert.deepEqual(titles(at('rev/widget spot zz')), ['note: Spot can’t “zz”. Clear it to see what it can do.']);
  assert.deepEqual(titles(at('rev/widget zz')), ['note: No widget is called “zz”.']);
  assert.deepEqual(titles(at('rev/perf')), ['Sidebar → Performance'], 'a widget by name, as a panel or a page');
  assert.deepEqual(at('rev/perf').rows[0].enter, { run: { command: 'widget', target: 'portfolio-balance:show' } });
});

test('a command\'s aliases find and run it, listed once (rev/pause is rev/play)', async () => {
  const { suggest } = await load();
  const AUDIO_PLAY = { extension: 'plugin:audio-player', label: 'Audio Player', rank: 2, commands: [{ name: 'play', aliases: ['pause'], about: 'Play or pause' }] };
  const at = text => suggest(text, { sources: [AUDIO_PLAY] });
  assert.deepEqual(titles(at('rev/pau')), ['rev/pause']);
  assert.equal(at('rev/pau').rows[0].sub, 'Play or pause · rev/play');
  assert.deepEqual(at('rev/pause').rows[0].enter, { run: { command: 'play', source: 'plugin:audio-player', args: '', value: null } }, 'runs as its own name');
  assert.deepEqual(titles(at('rev/pla')), ['rev/play']);
  assert.equal(at('rev/pla').rows[0].sub, 'Play or pause · rev/pause');
  assert.equal(at('').rows.filter(row => row.title === 'rev/play' || row.title === 'rev/pause').length, 1, 'listed once');
  assert.equal(at('rev/pause x').parsed.command.name, 'play');
});

test('the power commands: only in the Atmos session, and those that end things in two steps', async () => {
  const { suggest } = await load();
  const outside = text => suggest(text, {});
  const inside = text => suggest(text, { power: true });
  for (const name of ['lock', 'sleep', 'logout', 'reboot', 'shutdown']) {
    assert.ok(!titles(outside('')).includes(`rev/${name}`), `no rev/${name} outside the session`);
    assert.ok(titles(inside('')).includes(`rev/${name}`), `rev/${name} in the session`);
  }
  assert.deepEqual(titles(outside('rev/shutdown')), ['note: There\'s no rev/shutdown.']);
  // Lock and sleep run at once.
  assert.deepEqual(inside('rev/lock').rows[0].enter, { run: { command: 'lock', target: null } });
  assert.deepEqual(inside('rev/susp').rows[0].enter, { run: { command: 'sleep', target: null } }, 'rev/suspend is rev/sleep');
  // Shut down, restart and log out: Enter on the name lists one red row, which runs it.
  for (const [typed, name, title] of [['rev/shutdown', 'shutdown', 'Shut down now'], ['rev/restart', 'reboot', 'Restart now'], ['rev/logout', 'logout', 'Log out now']]) {
    const first = inside(typed).rows[0];
    assert.equal(first.danger, undefined, `${typed}: the name itself isn't destructive`);
    assert.deepEqual(first.enter, { complete: `rev/${typed.slice(4)} ` }, `${typed}: Enter asks`);
    for (const then of [first.enter.complete, `${first.enter.complete}now please`]) {
      const rows = inside(then).rows;
      assert.equal(rows.length, 1, then);
      assert.equal(rows[0].title, title, then);
      assert.equal(rows[0].danger, true, then);
      assert.equal(rows[0].tab, null, `${then}: Tab never lands on it`);
      assert.deepEqual(rows[0].enter, { run: { command: name, target: null } }, then);
    }
  }
  // An extension's own rev/shutdown stays its own.
  const ext = { extension: 'plugin:x', label: 'X', rank: 4, commands: [{ name: 'shutdown', about: 'X shuts down' }] };
  assert.equal(suggest('rev/shutdown ', { sources: [ext] }).rows[0].enter.run.source, 'plugin:x');
});

test('rev/terminal: only where the terminal is; plain shows it, new opens a tab', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('rev/terminal'), 'not on Windows');
  const at = text => suggest(text, { terminal: true });
  assert.ok(titles(at('')).includes('rev/terminal'));
  assert.deepEqual(at('rev/term').rows[0].enter, { run: { command: 'terminal', target: null } }, 'Enter on the name shows it');
  assert.deepEqual(titles(at('rev/terminal ')), ['Terminal', 'New terminal tab']);
  assert.deepEqual(at('rev/terminal n').rows.map(row => row.enter), [{ run: { command: 'terminal', target: 'new' } }]);
  assert.deepEqual(titles(at('rev/terminal zz')), ['note: rev/terminal takes new, or nothing.']);
});

test('rev/files: only where Atmos Files is; plain opens it, a path from / or ~ opens a tab there', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('rev/files'), 'not on Windows, nor switched off');
  const at = text => suggest(text, { files: true });
  assert.ok(titles(at('')).includes('rev/files'));
  assert.deepEqual(at('rev/fil').rows[0].enter, { run: { command: 'files', target: null } }, 'Enter on the name opens it');
  assert.deepEqual(titles(at('rev/files ')), ['Atmos Files']);
  assert.deepEqual(at('rev/files ~/Documents').rows.map(row => row.enter), [{ run: { command: 'files', target: '~/Documents' } }]);
  assert.deepEqual(at('rev/files /mnt/games').rows.map(row => row.enter), [{ run: { command: 'files', target: '/mnt/games' } }]);
  assert.deepEqual(titles(at('rev/files Documents')), ["note: rev/files takes a folder's path, from / or ~, or nothing."]);
});

test('rev/screenshot (rev/snip): only in the session; region by default, or a mode', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('rev/screenshot'));
  const at = text => suggest(text, { screenshot: true });
  assert.deepEqual(at('rev/screen').rows[0].enter, { run: { command: 'screenshot', target: null } }, 'Enter on the name: a region');
  assert.equal(at('rev/snip').rows[0].title, 'rev/snip');
  assert.deepEqual(titles(at('rev/screenshot ')), ['Screenshot: Region', 'Screenshot: Window', 'Screenshot: Screen']);
  assert.deepEqual(at('rev/screenshot sc').rows.map(row => row.enter), [{ run: { command: 'screenshot', target: 'screen' } }]);
  assert.deepEqual(titles(at('rev/screenshot zz')), ['note: rev/screenshot takes region, window or screen.']);
});

const THEMES = { list: [{ id: 'atmos-dark', label: 'Atmos Dark', dark: true }, { id: 'amoled', label: 'AMOLED Black', dark: true }, { id: 'atmos-light', label: 'Atmos Light', dark: false }], current: 'atmos-dark' };

test('rev/theme: lists the themes; a name, or dark or light, switches', async () => {
  const { suggest } = await load();
  assert.deepEqual(suggest('rev/theme', { themes: THEMES }).rows[0].enter, { complete: 'rev/theme ' }, 'Enter on the name lists them; nothing changes');
  const all = suggest('rev/theme ', { themes: THEMES });
  assert.deepEqual(titles(all), ['Atmos Dark', 'AMOLED Black', 'Atmos Light']);
  assert.equal(all.rows[0].sub, 'The theme now');
  assert.ok(all.rows.every(row => row.settings === true && row.enter.run.command === 'theme'), 'each changes a setting');
  assert.deepEqual(suggest('rev/theme amo', { themes: THEMES }).rows[0].enter, { run: { command: 'theme', target: 'amoled' } });
  assert.deepEqual(suggest('rev/theme light', { themes: THEMES }).rows[0].enter, { run: { command: 'theme', target: 'atmos-light' } });
  assert.deepEqual(suggest('rev/theme dark', { themes: { ...THEMES, current: 'atmos-light' } }).rows[0].enter, { run: { command: 'theme', target: 'atmos-dark' } });
  assert.deepEqual(suggest('rev/theme dark', { themes: { ...THEMES, current: 'amoled' } }).rows[0].enter, { run: { command: 'theme', target: 'amoled' } }, 'dark keeps the dark theme you\'re on');
  assert.deepEqual(titles(suggest('rev/theme sepia', { themes: THEMES })), ['note: There\'s no theme called “sepia”. rev/theme lists them.']);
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

test('rev/scale: only where Settings → Display sets it; Settings\' choices', async () => {
  const { suggest } = await load();
  assert.equal(suggest('rev/sca').rows.some(row => row.enter?.run?.command === 'scale'), false, 'not listed without the display');
  const scale = { choices: [100, 125, 150, 175, 200].map(percent => ({ percent, label: `${percent}%` })), current: 125 };
  assert.deepEqual(titles(suggest('rev/scale ', { scale })), ['100%', '125%', '150%', '175%', '200%']);
  assert.equal(suggest('rev/scale ', { scale }).rows[1].sub, 'The scale now');
  assert.deepEqual(suggest('rev/scale', { scale }).rows[0].enter, { complete: 'rev/scale ' });
  assert.deepEqual(suggest('rev/font', { fonts: { list: [] } }).rows[0].enter, { complete: 'rev/font ' });
  assert.deepEqual(suggest('rev/scale 15', { scale }).rows.map(row => row.enter), [{ run: { command: 'scale', target: '150' } }]);
  assert.deepEqual(suggest('rev/scale 175%', { scale }).rows[0].enter, { run: { command: 'scale', target: '175' } });
  assert.deepEqual(titles(suggest('rev/scale 300', { scale })), ['note: rev/scale takes 100, 125, 150, 175, 200.']);
});

test('a row that changes a setting is never chosen for you from an extension\'s text or bar', async () => {
  const { suggest, choosableForUser } = await load();
  const rows = [
    ...suggest('rev/theme light', { themes: THEMES }).rows,
    ...suggest('rev/font jet', { fonts: { list: [{ id: 'system:JetBrains Mono', label: 'JetBrains Mono' }], current: null } }).rows,
    ...suggest('rev/scale 150', { scale: { choices: [{ percent: 150, label: '150%' }], current: 100 } }).rows,
    ...suggest('rev/wallpaper next').rows,
  ];
  assert.equal(rows.length, 4);
  for (const row of rows) {
    assert.equal(choosableForUser(row), true, `${row.title}: typed by you`);
    assert.equal(choosableForUser(row, { typedBy: { extension: 'plugin:dice', text: 'rev/theme light' } }), false, `${row.title}: text from an extension`);
    assert.equal(choosableForUser(row, { opener: { extension: 'plugin:dice' } }), false, `${row.title}: a bar an extension opened`);
  }
  assert.equal(choosableForUser(suggest('rev/switch').rows[0], { opener: { extension: 'plugin:dice' } }), true, 'other rows of Atmos\'s as before');
});

test('keys typed in an extension\'s field before the bar had the keyboard go back in the order they were typed', async () => {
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
  assert.deepEqual(titles(suggest('file', { apps: APPS })), ['Dolphin'], 'by its generic name');
  assert.equal('icon' in suggest('dolphin', { apps: APPS }).rows[0], false, 'an icon that isn\'t a data: image is left out');
  assert.deepEqual(titles(suggest('s', { apps: APPS })).filter(title => title === 'Steam'), [], 'not from one letter');
  // Atmos's own places stay first: "sett" is Settings, not an app called Settings Manager.
  const first = suggest('sett', { apps: { list: [{ id: 'settings-manager.desktop', name: 'Settings Manager', generic: '', keywords: [], icon: null }] } }).rows[0];
  assert.equal(first.title, 'rev/settings');
});

test('an app is never started for you from an extension\'s text or bar', async () => {
  const { suggest, choosableForUser } = await load();
  const row = suggest('steam', { apps: APPS }).rows[0];
  assert.equal(choosableForUser(row), true);
  assert.equal(choosableForUser(row, { typedBy: { extension: 'plugin:dice', text: 'rev/steam' } }), false);
  assert.equal(choosableForUser(row, { opener: { extension: 'plugin:dice' } }), false);
});

test('rev/restack (rev/reset-windows): only with the shell\'s windows; Enter runs it', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('rev/restack'));
  const at = text => suggest(text, { restack: true });
  assert.ok(titles(at('')).includes('rev/restack'));
  assert.deepEqual(at('rev/restack').rows[0].enter, { run: { command: 'restack', target: null } });
  assert.equal(at('rev/reset-w').rows[0].title, 'rev/reset-windows');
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
  assert.deepEqual(rows[0], { title: 'report-2026.pdf', sub: '~/Documents', hint: '', action: 'Open', enter: { run: { command: 'find-open', target: '7' } }, tab: null, id: '7' });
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

test('Q22: a community extension\'s name is marked where the bar shows it (its heading, its rows\' source, its panel), from its source\'s record', async () => {
  const { suggest } = await load();
  const WALLET = { extension: 'plugin:wallet', label: 'Atmos Wallet', community: true, rank: 1, commands: [
    { name: 'pay', about: 'Pay', takesArgs: true, suggests: false },
    { name: 'go', about: 'Not Matrix', takesArgs: true, suggests: true },
  ] };
  const all = suggest('', { sources: [WALLET, AWAY] });
  assert.deepEqual(all.rows.filter(row => row.heading).map(row => [row.heading, row.community === true]), [['Atmos Wallet', true], ['Atmos', false], ['Dice', false]],
    'the heading is the name as it is, marked beside it; Atmos\'s and an official one\'s never');
  assert.ok(all.rows.filter(row => row.title).every(row => row.community === undefined), 'rows under a heading don\'t repeat whose, nor the mark');
  const typed = suggest('rev/pay', { sources: [WALLET, AWAY] });
  assert.deepEqual(typed.rows.map(row => [row.title, row.source, row.community]), [['rev/pay', 'Atmos Wallet', true]]);
  assert.equal(suggest('rev/pay 3', { sources: [WALLET] }).rows[0].community, true, 'its own row as it runs');
  assert.equal(suggest('rev/ro', { sources: [WALLET, AWAY] }).rows[0].community, undefined, 'an official one\'s: no mark');
  // Two with one name: the rows of each say whose, the community one's marked.
  const fetched = { source: 'plugin:wallet', name: 'go', args: 'x', rows: [{ title: 'Somewhere', value: '1' }], options: [] };
  const answered = suggest('rev/go x', { sources: [WALLET, MATRIX], prefer: { name: 'go', source: 'plugin:wallet' }, fetched });
  assert.deepEqual(answered.rows.map(row => [row.source, row.community]), [['Atmos Wallet', true]]);
  // A community extension's panel, by name.
  const panels = [...PANELS, { id: 'atmos-settings', label: 'Settings', community: true }];
  const switched = suggest('rev/switch ', { panels });
  assert.deepEqual(switched.rows.map(row => [row.title, row.community === true]), [['Browser', false], ['Finance', false], ['Music', false], ['Chat', false], ['Settings', true]]);
});
