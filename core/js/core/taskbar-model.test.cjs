'use strict';
// The taskbar tray's pure parts (taskbar-model.js), and that the taskbar is
// Atmos's own: no extension, frame or web page reaches it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const load = () => import('./taskbar-model.js');

test('the speaker for a volume: muted, none, low, high (one icon set)', async () => {
  const { volumeIcon } = await import('./taskbar-icons.js');
  const lines = icon => (icon.match(/<(line|path)/g) || []).length;
  assert.equal(lines(volumeIcon({ percent: 0, muted: false })), 0);
  assert.equal(lines(volumeIcon({ percent: 30, muted: false })), 1);
  assert.equal(lines(volumeIcon({ percent: 80, muted: false })), 1, 'one path, both waves');
  assert.notEqual(volumeIcon({ percent: 80, muted: false }), volumeIcon({ percent: 30, muted: false }));
  assert.equal(lines(volumeIcon({ percent: 80, muted: true })), 2, 'the cross');
});

test('a month: six weeks from the locale\'s first day, today marked', async () => {
  const { calendarMonth, firstDayOfWeek } = await load();
  assert.equal(firstDayOfWeek('en-GB'), 1, 'Monday in the UK');
  assert.equal(firstDayOfWeek('en-US'), 7, 'Sunday in the US');
  // October 2026 starts on a Thursday.
  const uk = calendarMonth(2026, 9, new Date(2026, 9, 7), 'en-GB');
  assert.equal(uk.days.length, 42);
  assert.deepEqual(uk.weekdays, ['M', 'T', 'W', 'T', 'F', 'S', 'S']);
  assert.deepEqual(uk.days.slice(0, 4).map(day => [day.date, day.inMonth]), [[28, false], [29, false], [30, false], [1, true]]);
  assert.deepEqual(uk.days.filter(day => day.today).map(day => day.date), [7]);
  const us = calendarMonth(2026, 9, new Date(2026, 9, 7), 'en-US');
  assert.equal(us.weekdays[0], 'S');
  assert.deepEqual(us.days.slice(0, 5).map(day => day.date), [27, 28, 29, 30, 1]);
  assert.equal(calendarMonth(2026, 1, new Date(2000, 0, 1), 'en-GB').days.filter(day => day.today).length, 0, 'not this month: none marked');
});

test('the taskbar is Atmos\'s own: no extension, frame or web page reaches it', () => {
  const core = path.join(__dirname, '..', '..');
  const read = file => fs.readFileSync(path.join(core, file), 'utf8');
  for (const file of ['js/core/extension-bridge.js', 'js/core/web-host.cjs', 'js/core/web-layer.js', 'js/sdk/atmos-sdk.js']) {
    assert.doesNotMatch(read(file), /taskbar|atmosCore\??\.tray|tray:(network|volume|set-volume|toggle-mute|outputs|set-output)/, file);
  }
  const users = fs.readdirSync(path.join(core, 'js', 'core')).filter(file => /\.(m?js|cjs)$/.test(file) && !file.includes('.test.'))
    .filter(file => /atmosCore\??\.tray\b/.test(read(`js/core/${file}`)));
  assert.deepEqual(users, ['taskbar-tray.js']);
  const main = read('main.js');
  const channels = [...main.matchAll(/(?:_page|ipcMain)\.(?:handle|on)\('(tray:[^']+)'/g)].map(match => [match[1], match[0].split('(')[0]]);
  assert.deepEqual(channels.map(([name]) => name), ['tray:network', 'tray:volume', 'tray:set-volume', 'tray:toggle-mute', 'tray:outputs', 'tray:set-output']);
  assert.ok(channels.every(([, how]) => how === '_page.handle'), 'all through the gate');
});

test('the shell taskbar groups an app\'s windows under one entry, as Windows does', async () => {
  const { groupWindows } = await load();
  const win = (address, cls, extra = {}) => ({ kind: 'native', address, class: cls, title: `${cls} ${address}`, workspace: { id: 1, name: '1' }, ...extra });
  const steam = win('0x1', 'steam', { title: 'Steam', app: 'Steam', icon: 'data:image/png;base64,AA==' });
  const friends = win('0x2', 'steam', { title: 'Friends List', app: 'Steam' });
  const game = win('0x3', 'steam_app_669270', { title: 'Momentum Mod' });
  const foot = win('0x4', 'foot', { active: true });
  const atmos = { kind: 'atmos', address: '0xa', class: 'atmos', title: 'ATMOS' };
  let { order, groups } = groupWindows([foot, atmos, game, friends, steam], ['0x1', '0x3']);
  assert.deepEqual(order, ['0x1', '0x3', '0x4', '0x2'], 'opening order kept; new ones after; Atmos\'s own left out');
  assert.deepEqual(groups.map(group => group.key), ['class:steam', 'class:steam_app_669270', 'class:foot'], 'one per app, in the order its first window opened (a Proton game apart from Steam)');
  assert.deepEqual(groups[0].windows.map(window => window.title), ['Steam', 'Friends List']);
  assert.equal(groups[0].label, 'Steam · 2 windows');
  assert.equal(groups[0].icon, 'data:image/png;base64,AA==', 'the icon any of its windows has');
  assert.equal(groups[1].label, 'Momentum Mod', 'one window: its title');
  assert.equal(groups[2].active, true);
  assert.equal(groups[0].active, false);
  ({ groups } = groupWindows([{ ...steam, class: 'Steam' }, friends], order));
  assert.equal(groups.length, 1, 'class in any case');
  ({ groups } = groupWindows([{ ...steam, workspace: { id: -98, name: 'special:atmos-minimised' } }, friends], order));
  assert.equal(groups[0].minimised, false, 'dim only when all are minimised');
  ({ groups } = groupWindows([{ ...steam, workspace: { name: 'special:atmos-minimised' } }, { ...friends, workspace: { name: 'special:atmos-minimised' } }], order));
  assert.equal(groups[0].minimised, true);
  ({ groups } = groupWindows([win('0x5', ''), win('0x6', '')]));
  assert.equal(groups.length, 2, 'windows with no class aren\'t lumped together');
  assert.deepEqual(groupWindows(null), { order: [], groups: [] });
  // An Atmos app's window (Music's): its group says so, so its icon (Atmos's own, monochrome) is drawn in the text colour, not as a black image.
  ({ groups } = groupWindows([{ kind: 'panel', panel: 'audio-player', address: '0x9', class: 'atmos', title: 'Music', icon: 'data:image/svg+xml;base64,AA==', workspace: { id: 1, name: '1' } }, steam]));
  assert.deepEqual(groups.map(group => [group.key, group.kind]), [['panel:audio-player', 'panel'], ['class:steam', 'native']]);
  assert.deepEqual(groups.map(group => group.community), [false, false], 'none marked');
});

test('Q22: a community extension\'s panel window\'s entry is marked, from the window model\'s record; another program\'s window never', async () => {
  const { groupWindows } = await load();
  const at = { workspace: { id: 1, name: '1' } };
  const wallet = { kind: 'panel', panel: 'community:wallet', address: '0x1', class: 'atmos', title: 'Atmos Wallet?', community: true, ...at };
  const finance = { kind: 'panel', panel: 'finance', address: '0x2', class: 'atmos', title: 'Finance', ...at };
  // A native window can say anything in its title, and the model never gives it `community`; even if it did, it isn't marked.
  const native = { kind: 'native', address: '0x3', class: 'foot', title: 'Wallet · Community', community: true, ...at };
  const { groups } = groupWindows([wallet, finance, native]);
  assert.deepEqual(groups.map(group => [group.key, group.community]), [['panel:community:wallet', true], ['panel:finance', false], ['class:foot', false]]);
  assert.equal(groups[0].label, 'Atmos Wallet?', 'its name as it is; the mark is drawn beside it, not put in it');
});
