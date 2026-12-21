'use strict';
// The taskbar tray's pure parts (taskbar-model.js), and that the taskbar is
// Atmos's own: no extension, frame or web page reaches it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const load = () => import('./taskbar-model.js');

test('the taskbar is Atmos\'s own: no extension, frame or web page reaches it', () => {
  const core = path.join(__dirname, '..', '..');
  const read = file => fs.readFileSync(path.join(core, file), 'utf8');
  for (const file of ['js/core/extension-bridge.js', 'js/core/web-host.cjs', 'js/core/web-layer.js', 'js/sdk/atmos-sdk.js']) {
    assert.doesNotMatch(read(file), /taskbar|atmosCore\??\.tray|tray:(network|volume|set-volume|toggle-mute|outputs|set-output)/, file);
  }
  const users = ['core', 'files', 'terminal'].flatMap(dir => fs.readdirSync(path.join(core, 'js', dir)).map(file => `${dir}/${file}`)).filter(file => /\.(m?js|cjs)$/.test(file) && !file.includes('.test.'))
    .filter(file => /atmosCore\??\.tray\b/.test(read(`js/${file}`)));
  assert.deepEqual(users, ['core/command-bar.js'], 'the launcher\'s rev/volume and rev/output');
  const main = read('main.js');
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

test('your order: the apps you placed as you placed them, one opened since at the end; a drag past the middle of the next', async () => {
  const { arrangeEntries, moveKey } = await load();
  const { dropIndex } = await import('../sdk/tab-drag.js');
  const entries = ['class:foot', 'class:steam', 'panel:browser', 'class:firefox'].map(key => ({ key }));
  assert.deepEqual(arrangeEntries(entries, ['panel:browser', 'class:gone', 'class:foot']).map(entry => entry.key), ['panel:browser', 'class:foot', 'class:steam', 'class:firefox'],
    'the ones in your order by it (one not there passed over), the rest after as they came');
  assert.deepEqual(arrangeEntries(entries).map(entry => entry.key), entries.map(entry => entry.key), 'no order: as they came');
  assert.deepEqual(arrangeEntries(null, ['x']), []);
  // Four icons 40 apart, their middles at 20, 60, 100, 140; the second (60) dragged.
  const centres = [20, 60, 100, 140];
  assert.equal(dropIndex(centres, 1, 70), 1, 'not past the next one\'s middle: where it was');
  assert.equal(dropIndex(centres, 1, 101), 2, 'past it: after it');
  assert.equal(dropIndex(centres, 1, 500), 3, 'the end');
  assert.equal(dropIndex(centres, 1, 19), 0, 'before the first');
  assert.deepEqual(moveKey(['a', 'b', 'c', 'd'], 'b', 2), ['a', 'c', 'b', 'd']);
  assert.deepEqual(moveKey(['a', 'b', 'c', 'd'], 'd', 0), ['d', 'a', 'b', 'c']);
  assert.deepEqual(moveKey(['a', 'b'], 'a', 9), ['b', 'a'], 'past the end: last');
});

test('the taskbar draws pinned apps that aren\'t running in their place, and a drag keeps your order', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const taskbar = read('shell/taskbar.js');
  assert.match(taskbar, /data-kind="pinned" data-id="\$\{escapeHtml\(pin\.key\)\}" data-key="\$\{escapeHtml\(pin\.key\)\}"/);
  assert.match(taskbar, /if \(entry\.dataset\.kind === 'pinned'\) \{ closePopover\(\); void core\?\.taskbar\?\.launch\(entry\.dataset\.key\); return; \}/);
  assert.match(taskbar, /const arranged = arrangeEntries\(entries, yours\);/);
  assert.match(taskbar, /void core\?\.taskbar\?\.arrange\(yours\.filter\(key => !key\.startsWith\('window:'\)\)\)/, 'a window by itself is no app to keep a place for');
  assert.match(taskbar, /if \(drag\?\.dragging\) return;/, 'not drawn again under the pointer');
  assert.match(fs.readFileSync(path.join(__dirname, '..', '..', 'css', 'shell.css'), 'utf8'), /\.taskbar-entry\.is-closed::after \{ display:none; \}/, 'no running mark');
  const flyout = read('shell/flyout.js');
  assert.match(flyout, /data\.pinned \? item\('data-pin="false"', 'Unpin from taskbar'\) : data\.pinnable \? item\('data-pin="true"', 'Pin to taskbar'\) : ''/);
});
