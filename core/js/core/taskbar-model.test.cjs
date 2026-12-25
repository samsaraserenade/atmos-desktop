'use strict';
// The taskbar tray's pure parts (taskbar-model.js), and that the taskbar is
// Atmos's own: an extension reaches its slot there and nothing else, a web page nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const load = () => import('./taskbar-model.js');

test('the taskbar is Atmos\'s own: an extension says a few words in its slot (22 Dec 2026), and nothing else of it is reached', () => {
  const core = path.join(__dirname, '..', '..');
  const read = file => fs.readFileSync(path.join(core, file), 'utf8');
  for (const file of ['system/web/web-host.cjs', 'system/web/web-layer.js']) assert.doesNotMatch(read(file), /taskbar/, file);
  assert.deepEqual([...read('js/core/extension-bridge.js').matchAll(/'(taskbar\.[^']+)'/g)].map(match => match[1]), ['taskbar.set'], 'one request');
  assert.deepEqual([...read('js/core/extension-frame-host.js').matchAll(/atmosCore\??\.taskbar\??\.(\w+)/g)].map(match => match[1]), ['saySlot', 'onSlotClick'], 'what it says, and a click on it heard');
  for (const file of ['js/core/extension-bridge.js', 'system/web/web-host.cjs', 'system/web/web-layer.js', 'js/sdk/atmos-sdk.js']) {
    assert.doesNotMatch(read(file), /atmosCore\??\.tray|tray:(network|volume|set-volume|toggle-mute|outputs|set-output)/, file);
  }
  const users = ['js/core', 'system/files', 'system/terminal'].flatMap(dir => fs.readdirSync(path.join(core, dir)).map(file => `${dir}/${file}`)).filter(file => /\.(m?js|cjs)$/.test(file) && !file.includes('.test.'))
    .filter(file => /atmosCore\??\.tray\b/.test(read(file)));
  assert.deepEqual(users, ['js/core/command-bar.js'], 'the launcher\'s rev/volume and rev/output');
  const main = read('system/devices/devices-main.cjs');
  const channels = [...main.matchAll(/(?:_page|ipcMain)\.(?:handle|on)\('(tray:[^']+)'/g)].map(match => [match[1], match[0].split('(')[0]]);
  assert.deepEqual(channels.map(([name]) => name), ['tray:volume', 'tray:set-volume', 'tray:toggle-mute', 'tray:outputs', 'tray:set-output']);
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

test('where a dragged item goes: past the middle of its neighbour; a wide and a narrow one pass each other, to the ends', async () => {
  const { dropIndex } = await import('../sdk/tab-drag.js');
  const row = (...widths) => { let left = 0; return widths.map(width => { const rect = { left, width }; left += width; return rect; }); };
  const even = row(40, 40, 40, 40);
  assert.deepEqual([0, 30, 41, 80, -30, -40].map(shift => dropIndex(even, 1, shift)), [1, 1, 2, 3, 1, 0]);
  const slots = row(50, 90, 180); // "4°", the clock, a clock in words
  assert.deepEqual([0, 60, 75, 200, 270].map(shift => dropIndex(slots, 0, shift)), [0, 0, 1, 1, 2], 'the narrow one to the right');
  assert.deepEqual([0, -60, -92, -120, -140].map(shift => dropIndex(slots, 2, shift)), [2, 2, 1, 1, 0], 'the wide one to the left');
  assert.equal(dropIndex(row(180, 50), 0, 50), 1, 'the wide one past a narrow last, as far as it goes');
});

test('a drag along the taskbar keeps your order', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const taskbar = read('shell/taskbar.js');
  assert.match(taskbar, /const arranged = arrangeEntries\(entries, yours\);/);
  assert.match(taskbar, /void core\?\.taskbar\?\.arrange\(yours\.filter\(key => !key\.startsWith\('window:'\)\)\)/, 'a window by itself is no app to keep a place for');
  assert.match(taskbar, /if \(drag\?\.dragging\) return;/, 'not drawn again under the pointer');
});

test('a slot dragged: which place it is over, by thirds, the left\'s reaching past the apps', async () => {
  const { sideAt } = await load();
  assert.deepEqual([100, 900, 1100, 1500, 2100, 2900].map(x => sideAt(x, 3000, 300)), ['left', 'left', 'centre', 'centre', 'right', 'right']);
  assert.equal(sideAt(1300, 3000, 1300), 'left', 'just after many apps');
  assert.equal(sideAt(1450, 3000, 1300), 'centre');
  assert.equal(sideAt(1900, 3000, 2900), 'centre', 'the apps past the middle: the centre can still be reached');
});

test('a slot passes its neighbour, wide or narrow, and doesn\'t flicker back', async () => {
  const { passes } = await load();
  for (const [own, other] of [[60, 60], [60, 250], [250, 60]]) {
    let left = 0;
    while (!passes({ left, width: own }, { left: own, width: other }, 1)) left += 1;
    assert.ok(left + own <= own + other, 'before its far edge');
    assert.equal(passes({ left, width: own }, { left: 0, width: other }, -1), false, 'passed: the other one is where it was, and it stays passed');
  }
});
