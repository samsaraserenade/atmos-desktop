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
const ATMOS = ['Settings', 'Plugins'];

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
  assert.deepEqual(titles(suggest('', { panels: PANELS, power: true })), ['Settings', 'Power'], 'without the shell\'s windows too');
  const session = { panels: PANELS, power: true, restack: true };
  assert.deepEqual(suggest('', session).rows.at(-1).enter, { run: { command: 'power', target: null } });
  assert.equal(titles(suggest('power', session))[0], 'Power');
  for (const [typed, title] of [['lock', 'Power'], ['sleep', 'Power'], ['restart', 'Power'], ['shut', 'Power']]) assert.equal(titles(suggest(typed, session))[0], title, 'still found by typing');
  assert.deepEqual(titles(suggest('')), ATMOS, 'no apps at all: the commands, not an empty list');
  assert.equal(suggest('fin', { panels: PANELS }).rows[0].app, true, 'an app, typed');
  assert.equal(suggest('theme', { panels: PANELS }).rows.some(row => row.app), false, 'a command isn\'t one');
});

test('the rail: choosing among apps and commands by name; what a command offers, or anything to read, is a list', async () => {
  const { suggest } = await load();
  assert.equal(suggest('', { panels: PANELS }).rail, true, 'nothing typed');
  assert.equal(suggest('se', { panels: PANELS }).rail, true, 'a name');
  assert.ok(!suggest('', {}).rail, 'no apps: every command, to read');
  assert.deepEqual({ rows: suggest('zzzz', { panels: PANELS }).rows, rail: suggest('zzzz', { panels: PANELS }).rail }, { rows: [], rail: true }, 'nothing matches: an empty rail, so what was there shrinks away');
  assert.ok(!suggest('settings zzz', { panels: PANELS }).rail, 'a note');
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

test('without apps, nothing typed lists Atmos\'s commands in order; rev/ finds nothing', async () => {
  const { suggest } = await load();
  const rows = suggest('').rows;
  assert.deepEqual(titles({ rows }), ATMOS);
  for (const text of ['rev/', '/', 'rev/settings']) assert.deepEqual(suggest(text, { panels: PANELS }).rows, [], text);
  // Enter runs a command that needs nothing more; one that needs a panel gets a space.
  assert.deepEqual(rows.find(row => row.title === 'Plugins').enter, { run: { command: 'plugins', target: null } });
  assert.deepEqual(rows.find(row => row.title === 'Settings').enter, { run: { command: 'settings', target: null } });
  assert.deepEqual(rows.find(row => row.title === 'Settings').tab, { complete: 'settings ' });
  assert.ok(!titles(suggest('switch', { panels: PANELS })).some(title => /switch/i.test(title)), 'an app\'s name does it');
  assert.deepEqual(suggest('switch', { panels: PANELS, outside: true }).rows[0].enter, { complete: 'switch ' }, 'atmos switch');
  assert.ok(rows.filter(row => row.title).every(row => row.sub === undefined || row.sub === ''), 'one line each');
});

test('a panel Atmos has a command for is one row, the command\'s, with the panel\'s icon', async () => {
  const { suggest } = await load();
  const panels = [{ id: 'terminal', label: 'Terminal', icon: '<svg></svg>' }, { id: 'browser', label: 'Browser', icon: '<svg></svg>' }];
  const all = [...suggest('term', { panels, terminal: true }).rows, ...suggest('brow', { panels, terminal: true }).rows];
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
  for (const text of ['update plugins', 'remove plugins', 'update plugins', 'upd plug']) {
    assert.deepEqual(suggest(text).rows[0].enter, plugins, text);
  }
  assert.deepEqual(titles(suggest('install plugins')), ['Plugins']);
  assert.deepEqual(titles(suggest('dark theme')), ['Settings \u2192 Appearance'], 'the page it is on');
  assert.deepEqual(titles(suggest('nope nope')), []);
  assert.deepEqual(titles(suggest('browser panel', { panels: PANELS })), [], 'every word has to match');
  assert.deepEqual(titles(suggest('settings keyboard'))[0], 'Devices', 'a page, as before');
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
  assert.deepEqual(titles(suggest('s', { panels: PANELS })), ['Settings'], 'one letter: commands only');
  assert.deepEqual(titles(suggest('ins', { panels: PANELS })), ['Plugins'], 'by what it says it does');
  assert.deepEqual(titles(suggest('des', { panels: PANELS })), ['Settings → Desktop'], 'the sidebar on Settings → Desktop since 28 Oct');
  const finance = suggest('fin', { panels: PANELS, activePanel: 'browser' });
  assert.deepEqual(titles(finance), ['Finance']);
  assert.deepEqual(finance.rows[0].enter, { run: { command: 'switch', target: 'portfolio-tracker' } });
  assert.deepEqual(finance.rows[0].tab, { complete: 'Finance' });
  assert.deepEqual(titles(suggest('music', { panels: PANELS })), ['Music'], 'without the prefix');
  assert.deepEqual(titles(suggest('appear', { panels: PANELS })), ['Settings → Appearance']);
  assert.deepEqual(suggest('appear').rows[0].enter, { run: { command: 'settings', target: 'appearance' } });
  assert.deepEqual(titles(suggest('zz', { panels: PANELS })), []);
});

test('atmos switch lists the panels, those starting with the text first; the one showing says so', async () => {
  const { suggest } = await load();
  assert.deepEqual(titles(suggest('switch ', { panels: PANELS, outside: true })), ['Browser', 'Finance', 'Music', 'Chat']);
  assert.deepEqual(titles(suggest('switch m', { panels: PANELS, outside: true })), ['Music', 'Chat'], 'Music starts with m; so does matrix-chat, Chat\'s id');
  assert.deepEqual(titles(suggest('switch chat', { panels: PANELS, outside: true })), ['Chat']);
  assert.deepEqual(titles(suggest('switch player', { panels: PANELS, outside: true })), ['Music'], 'a word of the id (audio-player)');
  assert.deepEqual(titles(suggest('switch usi', { panels: PANELS, outside: true })), ['note: No panel is called “usi”.'], 'not the middle of a word');
  assert.deepEqual(titles(suggest('switch tracker', { panels: PANELS, outside: true })), ['Finance'], 'by id too');
  const rows = suggest('switch ', { panels: PANELS, outside: true, activePanel: 'audio-player' }).rows;
  assert.equal(rows.find(row => row.title === 'Music').sub, 'Showing now');
  assert.equal(rows.find(row => row.title === 'Chat').sub, '');
  assert.deepEqual(titles(suggest('switch nope', { panels: PANELS, outside: true })), ['note: No panel is called “nope”.']);
});

test('settings opens Settings, or a page of it', async () => {
  const { suggest, SETTINGS_PAGES } = await load();
  const all = suggest('settings ');
  assert.deepEqual(titles(all), SETTINGS_PAGES.map(page => page.label), 'its pages, by name');
  assert.deepEqual(suggest('settings').rows[0].enter, { run: { command: 'settings', target: null } });
  const appearance = suggest('settings appearance');
  assert.deepEqual(titles(appearance), ['Appearance']);
  assert.deepEqual(appearance.rows[0].enter, { run: { command: 'settings', target: 'appearance' } });
  assert.deepEqual(titles(suggest('settings ext')), ['Plugins']);
  assert.deepEqual(titles(suggest('settings nope')), ['note: Settings has no page called “nope”.']);
  assert.deepEqual(SETTINGS_PAGES.map(page => page.id), ['appearance', 'desktop', 'system', 'devices', 'extensions', 'atmos']);
  // By what's on it, and the names it had.
  for (const word of ['hotkeys', 'keyboard', 'mouse', 'monitor', 'display', 'microphone']) assert.deepEqual(titles(suggest(`settings ${word}`)), ['Devices'], word);
  // Every keyboard shortcut, on a page of its own.
  const keyboard = suggest('settings key');
  assert.deepEqual(titles(keyboard), ['Devices']);
  assert.deepEqual(keyboard.rows[0].enter, { run: { command: 'settings', target: 'devices' } });
  // Atmos's version and updates: on System, no page of their own, still found by name.
  const atmos = suggest('settings atmos');
  assert.deepEqual(titles(atmos), ['Atmos']);
  assert.match(atmos.rows[0].sub, /version and updates/);
  // Atmos Browser's settings are on its new tab: said where, not a page that isn't there.
  assert.deepEqual(titles(suggest('settings browser')), ['note: Atmos Browser (a plugin of its own, when it’s installed) has its settings on a page of its own, from its menu.']);
});

test('a command that takes nothing more runs whatever follows; an unknown one says so', async () => {
  const { suggest } = await load();
  const plugins = suggest('plugins zzz');
  assert.deepEqual(titles(plugins), ['Plugins']);
  assert.deepEqual(plugins.rows[0].enter, { run: { command: 'plugins', target: null } });
  assert.deepEqual(suggest('extensions ').rows[0].enter, { run: { command: 'plugins', target: null } });
  assert.deepEqual(titles(suggest('teleport home')), []);
});

test('what\'s typed is never markup: rows carry it as text for the bar to escape', async () => {
  const { suggest } = await load();
  assert.deepEqual(suggest('<img').rows, []);
  assert.equal(suggest('switch <img src=x>', { panels: PANELS, outside: true }).rows[0].note, 'No panel is called “<img src=x>”.');
});

test('the launcher opens things (31 Dec): what has a key, a menu or Settings is left to the atmos command', async () => {
  const { suggest } = await load();
  const session = { panels: [{ id: 'weather', label: 'Weather', icon: '<svg/>' }],
    power: true, restack: true, screenshot: true, terminal: true, files: true, scale: { choices: [{ percent: 100, label: '100%' }], current: 100 }, audio: { outputs: [], volume: null } };
  const at = text => suggest(text, session);
  for (const text of ['theme', 'colour', 'font', 'wallpaper', 'volume', 'scale', 'screenshot', 'record', 'sort', 'reload', 'switch']) {
    assert.ok(at(text).rows.every(row => row.title.startsWith('Settings \u2192 ') || row.title === 'Sound output'), `${text}: ${titles(at(text))}`);
    assert.ok(suggest(text, { ...session, outside: true }).rows.some(row => row.enter), `atmos ${text}`);
  }
  for (const [text, page] of [['theme', 'Appearance'], ['font', 'Appearance'], ['wallpaper', 'Appearance'], ['volume', 'Devices'], ['scale', 'Devices']]) assert.equal(titles(at(text))[0], `Settings \u2192 ${page}`, 'the page it\'s on');
  assert.deepEqual([titles(at('weather')), at('weather').rows[0].enter.run.target], [['Weather'], 'weather'], 'an app opens');
  assert.equal(titles(at('output'))[0], 'Sound output', 'nothing is quicker for that');
});

test('nothing is listed twice: every one, two and three letters, no two rows to one place', async () => {
  const { suggest } = await load();
  const audio = { outputs: [], volume: null };
  const panels = [...PANELS, { id: 'terminal', label: 'Terminal' }, { id: 'files', label: 'Files' }, { id: 'device-monitor', label: 'Device Monitor' }];
  // Two names for one page: Plugins, and Settings \u2192 Plugins.
  const place = ({ command, target }) => (command === 'plugins' ? 'settings:extensions' : `${command}:${target}`);
  const letters = [...'abcdefghijklmnopqrstuvwxyz'];
  const starts = [...letters, ...letters.flatMap(one => letters.map(two => one + two)), ...letters.flatMap(one => letters.flatMap(two => letters.map(three => one + two + three))), 'plugins', 'update plugins', 'settings', 'sound'];
  for (const text of starts) {
    const places = suggest(text, { panels, audio, power: true, restack: true, terminal: true, files: true }).rows.filter(row => row.enter?.run).map(row => place(row.enter.run));
    assert.equal(new Set(places).size, places.length, `${text}: ${places}`);
  }
});

test('sound output: on the strip, each by what it is', async () => {
  const { suggest } = await load();
  const outputs = ['Headphones', 'HDMI / DisplayPort', 'Speakers'].map((label, index) => ({ sink: index, label, detail: 'Card', current: index === 2 }));
  const { rows, rail } = suggest('output ', { audio: { outputs, volume: null } });
  assert.deepEqual([rail, rows.map(row => row.glyph)], [true, ['headphones', 'monitor', 'volume2']]);
});

test('Atmos\'s own commands without a key: the wallpaper, reloading', async () => {
  const { suggest: suggested } = await load();
  const suggest = (text, facts = {}) => suggested(text, { outside: true, ...facts });
  assert.deepEqual(suggest('reload', { outside: true }).rows[0].enter, { run: { command: 'reload', target: null } }, 'atmos reload');
  assert.ok(!titles(suggest('reload', { restack: true, outside: false })).includes('Reload Atmos'), 'not in the launcher');
  const wallpaper = suggest('wallpaper ');
  assert.deepEqual(titles(wallpaper), ['Choose', 'Paste']);
  assert.deepEqual(wallpaper.rows[0].enter, { run: { command: 'wallpaper', target: 'choose' } }, 'on its own: the picker');
  assert.deepEqual(titles(suggest('wallpaper p')), ['Paste']);
  assert.deepEqual(suggest('wallpaper p').rows[0].enter, { run: { command: 'wallpaper', target: 'paste' } });
  assert.deepEqual(titles(suggest('wallpaper x')), ['note: Wallpaper takes choose or paste, or an adjustment and a number (blur 20, brightness 80).']);
  assert.deepEqual(suggest('wall').rows[0].enter, { run: { command: 'wallpaper', target: null } }, 'Enter on the name: the picker (command-bar.js)');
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
});

test('terminal: only where the terminal is; plain shows it, new opens a tab', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('Terminal'), 'not on Windows');
  const at = text => suggest(text, { terminal: true });
  assert.ok(titles(at('')).includes('Terminal'));
  assert.deepEqual(at('term').rows[0].enter, { run: { command: 'terminal', target: null } }, 'Enter on the name shows it');
  assert.deepEqual(titles(at('terminal ')), ['Terminal'], 'no list to go in for');
  assert.equal(at('terminal').rows[0].more, undefined, '…so no arrow');
  assert.deepEqual(at('terminal n').rows.map(row => row.enter), [{ run: { command: 'terminal', target: 'new' } }]);
  assert.deepEqual(titles(at('terminal zz')), ['note: Terminal takes new, or nothing.']);
});

test('files: only where Atmos Files is; plain opens it, a path from / or ~ opens a tab there', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('Files'), 'not on Windows, nor switched off');
  const at = text => suggest(text, { files: true });
  assert.ok(titles(at('')).includes('Files'));
  assert.deepEqual(at('fil').rows[0].enter, { run: { command: 'files', target: null } }, 'Enter on the name opens it');
  assert.deepEqual(titles(at('files ')), ['Files'], 'nothing inside to choose: Files itself');
  assert.equal(at('files').rows[0].more, undefined, '…so no arrow');
  // Inside what has a picture for each: the strip again, not a menu (31 Dec). What has to be read is a list.
  const session = text => suggest(text, { power: true, restack: true, screenshot: true, themes: { list: [{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }, { id: 'amoled', label: 'AMOLED' }], current: 'dark' }, audio: { outputs: [], volume: { percent: 40, muted: false } } });
  for (const text of ['power ', 'settings ']) {
    const { rail, rows } = session(text);
    assert.equal(rail, true, text);
    assert.equal(new Set(rows.map(row => row.glyph)).size, rows.length, `${text}: each its own icon`);
  }
  assert.ok(!session('settings zzz').rail, 'a note is read');
  assert.deepEqual(at('files ~/Documents').rows.map(row => row.enter), [{ run: { command: 'files', target: '~/Documents' } }]);
  assert.deepEqual(at('files /mnt/games').rows.map(row => row.enter), [{ run: { command: 'files', target: '/mnt/games' } }]);
  assert.deepEqual(titles(at('files Documents')), ["note: Files takes a folder's path, from / or ~, or nothing."]);
});

test('screenshot (snip): only in the session; region by default, or a mode', async () => {
  const { suggest: suggested } = await load();
  const suggest = (text, facts = {}) => suggested(text, { outside: true, ...facts });
  assert.ok(!titles(suggest('', {})).includes('Screenshot'));
  const at = text => suggest(text, { screenshot: true });
  assert.deepEqual(at('screen').rows[0].enter, { run: { command: 'screenshot', target: null } }, 'Enter on the name: a region');
  assert.equal(at('snip').rows[0].title, 'Screenshot');
  assert.deepEqual(titles(at('screenshot ')), ['Region', 'Window', 'Screen']);
  assert.deepEqual(at('screenshot sc').rows.map(row => row.enter), [{ run: { command: 'screenshot', target: 'screen' } }]);
  assert.deepEqual(titles(at('screenshot zz')), ['note: Screenshot takes region, window or screen.']);
});

test('record: the screen recorder, only in the session, as screenshot is; Enter starts or stops it', async () => {
  const { suggest: suggested } = await load();
  const suggest = (text, facts = {}) => suggested(text, { outside: true, ...facts });
  assert.ok(!titles(suggest('record', {})).includes('Record the screen'));
  const at = text => suggest(text, { screenshot: true });
  for (const text of ['record', 'rec', 'recording', 'video']) assert.equal(at(text).rows[0].title, 'Record the screen', text);
  assert.deepEqual(at('record').rows[0].enter, { run: { command: 'record', target: null } });
});

const THEMES = { list: [{ id: 'atmos-dark', label: 'Dark' }, { id: 'atmos-light', label: 'Light' }, { id: 'amoled', label: 'AMOLED' }], current: 'atmos-dark' };

test('theme: lists the themes; a name, or its start, switches', async () => {
  const { suggest: suggested } = await load();
  const suggest = (text, facts = {}) => suggested(text, { outside: true, ...facts });
  assert.deepEqual(suggest('theme', { themes: THEMES }).rows[0].enter, { complete: 'theme ' }, 'Enter on the name lists them; nothing changes');
  const all = suggest('theme ', { themes: THEMES });
  assert.deepEqual(titles(all), ['Dark', 'Light', 'AMOLED']);
  assert.equal(all.rows[0].sub, 'The theme now');
  assert.ok(all.rows.every(row => row.enter.run.command === 'theme'), 'each changes a setting');
  assert.deepEqual(suggest('theme amo', { themes: THEMES }).rows[0].enter, { run: { command: 'theme', target: 'amoled' } });
  assert.deepEqual(suggest('theme light', { themes: THEMES }).rows[0].enter, { run: { command: 'theme', target: 'atmos-light' } });
  assert.deepEqual(suggest('theme dark', { themes: { ...THEMES, current: 'atmos-light' } }).rows[0].enter, { run: { command: 'theme', target: 'atmos-dark' } });
  assert.deepEqual(suggest('theme dark', { themes: { ...THEMES, current: 'amoled' } }).rows[0].enter, { run: { command: 'theme', target: 'atmos-dark' } }, 'dark is Dark, on AMOLED too');
  assert.deepEqual(titles(suggest('theme sepia', { themes: THEMES })), ['note: There\'s no theme called “sepia”.']);
});

test('colour: one of the theme\'s colours, then a colour with or without its #, or reset', async () => {
  const { suggest: suggested } = await load();
  const suggest = (text, facts = {}) => suggested(text, { outside: true, ...facts });
  const colours = { positive: '#34d399', negative: '#f87171', tint: '#ffffff' };
  const of = text => suggest(text, { colours });
  assert.deepEqual(titles(of('colour ')), ['Positive', 'Negative', 'Accent']);
  assert.equal(of('colour ').rows[0].sub, '#34d399', 'as it is now');
  for (const typed of ['colour positive efeff2', 'color positive #EFEFF2', 'colours pos efeff2']) assert.deepEqual(of(typed).rows[0].enter, { run: { command: 'colour', target: 'positive:#efeff2' } }, typed);
  assert.deepEqual(of('colour accent fff').rows[0].enter, { run: { command: 'colour', target: 'tint:#ffffff' } });
  assert.deepEqual(of('colour negative reset').rows[0].enter, { run: { command: 'colour', target: 'negative:reset' } });
  for (const typed of ['colour negative efeff', 'colour negative red', 'colour negative efeff2 more', 'colour sepia']) assert.ok(of(typed).rows[0].note, typed);
});

test('one letter: the apps whose name starts so, those last opened first, before Atmos\'s settings (25 Dec: t is Terminal, not Theme)', async () => {
  const { suggest } = await load();
  const panels = [['atmos-finance', 'Sable'], ['terminal', 'Terminal'], ['files', 'Files'], ['atmos-music-player', 'Music'], ['atmos-weather', 'Weather'], ['atmos-browser', 'Browser']].map(([id, label]) => ({ id, label, icon: '<svg/>' }));
  const first = letter => titles(suggest(letter, { panels, terminal: true, files: true, power: true })).slice(0, 2);
  assert.deepEqual(first('t'), ['Terminal']);
  assert.deepEqual(first('f'), ['Files']);
  assert.deepEqual(first('w'), ['Weather']);
  assert.deepEqual(first('m'), ['Music']);
  assert.deepEqual(first('s'), ['Sable', 'Settings']);
  assert.ok(!titles(suggest('a', { panels })).includes('Music'), 'by the name you see, not its id');
});

test('font: searches the fonts by name, those starting so first, a dozen at a time', async () => {
  const { suggest: suggested, FONT_ROWS } = await load();
  const suggest = (text, facts = {}) => suggested(text, { outside: true, ...facts });
  const list = [{ id: 'system:Noto Sans Mono', label: 'Noto Sans Mono' }, { id: 'system:JetBrains Mono', label: 'JetBrains Mono' }, { id: 'system:Monoid', label: 'Monoid' },
    ...Array.from({ length: 30 }, (_, i) => ({ id: `system:Font ${i}`, label: `Font ${i}` }))];
  const fonts = { list, current: 'system:JetBrains Mono' };
  assert.deepEqual(titles(suggest('font mono', { fonts })), ['Monoid', 'Noto Sans Mono', 'JetBrains Mono'], 'starting so first, then containing it');
  const jet = suggest('font jetbrains', { fonts }).rows[0];
  assert.deepEqual(jet.enter, { run: { command: 'font', target: 'system:JetBrains Mono' } });
  assert.equal(jet.sub, 'The font now');
  const many = suggest('font font', { fonts }).rows;
  assert.equal(many.filter(row => row.enter).length, FONT_ROWS);
  assert.equal(many.at(-1).note, `${30 - FONT_ROWS} more: type more of the name.`);
  assert.deepEqual(titles(suggest('font zz', { fonts })), ['note: No font is called “zz”.']);
  assert.deepEqual(titles(suggest('font mono', { fonts: { list: null } })), ['note: Reading the installed fonts…']);
});

test('scale: only where Settings → Appearance sets it; Settings\' choices', async () => {
  const { suggest: suggested } = await load();
  const suggest = (text, facts = {}) => suggested(text, { outside: true, ...facts });
  assert.equal(suggest('sca').rows.some(row => row.enter?.run?.command === 'scale'), false, 'not listed without the display');
  const scale = { choices: [100, 125, 150, 175, 200].map(percent => ({ percent, label: `${percent}%` })), current: 125 };
  assert.deepEqual(titles(suggest('scale ', { scale })), ['100%', '125%', '150%', '175%', '200%']);
  assert.equal(suggest('scale ', { scale }).rows[1].sub, 'The scale now');
  assert.deepEqual(suggest('scale', { scale }).rows[0].enter, { complete: 'scale ' });
  assert.deepEqual(suggest('font', { fonts: { list: [] } }).rows[0].enter, { complete: 'font ' });
  assert.deepEqual(suggest('scale 15', { scale }).rows.map(row => row.enter), [{ run: { command: 'scale', target: '150' } }]);
  assert.deepEqual(suggest('scale 175%', { scale }).rows[0].enter, { run: { command: 'scale', target: '175' } });
  assert.deepEqual(titles(suggest('scale 300', { scale })), ['note: The scale takes 100, 125, 150, 175, 200.']);
});

test('output: only where the sound can be set; a swap is Enter, Enter', async () => {
  const { suggest, commandList } = await load();
  assert.equal(suggest('outp').rows.some(row => row.title === 'Sound output'), false, 'not listed outside the session');
  assert.equal(commandList([], {}).some(command => ['output', 'volume'].includes(command.name)), false);
  const audio = {
    volume: { percent: 40, muted: false },
    outputs: [
      { sink: 'card.analog', port: 'lineout', label: 'Line Out', detail: 'Built-in Audio', current: true },
      { sink: 'card.analog', port: 'headphones', label: 'Headphones', detail: 'Built-in Audio', current: false },
      { sink: 'card.hdmi', port: null, label: 'HDMI', detail: 'Monitor', current: false },
    ],
  };
  assert.deepEqual(suggest('output', { audio }).rows[0].enter, { complete: 'output ' }, 'Enter on the name lists them: nothing changes without one');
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

test('volume: Mute first, then the levels, quietest first; or a level typed', async () => {
  const { suggest: suggested } = await load();
  const suggest = (text, facts = {}) => suggested(text, { outside: true, ...facts });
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

test('intro: only with the shell\'s windows; Enter plays it', async () => {
  const { suggest } = await load();
  const at = text => suggest(text, { restack: true });
  assert.deepEqual(at('intro').rows[0].enter, { run: { command: 'intro', target: null } });
  assert.ok(!suggest('').rows.some(row => row.title === 'Preview the shutdown animation'), 'not without them');
});

test('sort (order, its name until 31 Dec 2026): Sort Windows, first for its name in full or in part, and its undo', async () => {
  const { suggest: suggested } = await load();
  const suggest = (text, facts = {}) => suggested(text, { outside: true, ...facts });
  const at = text => suggest(text, { restack: true }).rows;
  for (const text of ['sort', 'sort windows', 'sort ', 'Sort Win', 'order', 'order windows']) assert.deepEqual(at(text)[0].enter, { run: { command: 'sort', target: null } }, text);
  for (const text of ['sort undo', 'order undo']) assert.deepEqual(at(text)[0].enter, { run: { command: 'sort', target: 'undo' } });
  assert.ok(!suggest('sort', {}).rows.some(row => row.enter?.run?.command === 'sort'), 'not without the shell\u2019s windows');
});

test('restack (reset-windows): only with the shell\'s windows; Enter runs it', async () => {
  const { suggest } = await load();
  assert.ok(!titles(suggest('', {})).includes('Put Atmos\u2019s windows right'));
  const at = text => suggest(text, { restack: true });
  assert.ok(titles(at('')).includes('Put Atmos\u2019s windows right'));
  assert.deepEqual(at('restack').rows[0].enter, { run: { command: 'restack', target: null } });
  assert.deepEqual(at('reset-w').rows[0].enter, { run: { command: 'restack', target: null } });
});

test('Power without the shell\'s windows (updated, not logged out yet): no screen to open, so what\'s inside it', async () => {
  const { suggest } = await load();
  const at = text => suggest(text, { panels: PANELS, power: true });
  assert.ok(titles(at('')).includes('Power'));
  for (const text of ['power', 'restart', 'shutdown']) assert.match(at(text).rows[0].enter.complete, /^\w+ $/, text);
  const inside = at(at('power').rows[0].enter.complete);
  assert.deepEqual(titles(inside), ['Lock', 'Sleep', 'Restart', 'Shut down', 'Log out']);
  assert.deepEqual(inside.rows[2].enter, { run: { command: 'power', target: 'reboot' } });
  for (const text of ['restart ', 'lock ']) assert.ok(at(text).rows.length, text);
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
  assert.equal(icon('plugins', 'Plugins'), 'glyph plugins', 'no app of its own: its glyph');
});

test('a sum: its answer and nothing else, copied by Enter', async () => {
  const { suggest } = await load();
  const { rows, rail } = suggest('62,000*2', { panels: PANELS });
  assert.deepEqual(rows.map(row => [row.title, row.glyph, row.enter]), [['124,000', 'equal', { run: { command: 'copy', target: '124000' } }]]);
  assert.equal(rail, true);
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
  assert.ok(at('brightness').includes('Settings \u2192 System'));
  assert.ok(at('me').includes('VLC media player'), 'a word of its name');
  assert.ok(at('tv').includes('VLC media player'), 'a whole word');
  assert.ok(!at('vi').includes('VLC media player'));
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
