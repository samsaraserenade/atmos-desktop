'use strict';
// The Core side of the Atmos SDK, driven directly with fake Core services.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function loadBridge(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-bridge-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  // As in core: plugins/ beside launcher/ and sdk/, which the bridge imports from.
  fs.mkdirSync(path.join(dir, 'plugins'));
  fs.mkdirSync(path.join(dir, 'launcher'));
  fs.mkdirSync(path.join(dir, 'sdk'));
  fs.copyFileSync(path.join(__dirname, 'plugin-bridge.js'), path.join(dir, 'plugins', 'plugin-bridge.js'));
  fs.mkdirSync(path.join(dir, 'shared'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '../shared/icons.js'), path.join(dir, 'shared', 'icons.js'));
  fs.copyFileSync(path.join(__dirname, '../launcher/command-list.js'), path.join(dir, 'launcher', 'command-list.js'));
  fs.copyFileSync(path.join(__dirname, '../launcher/sum.js'), path.join(dir, 'launcher', 'sum.js'));
  fs.copyFileSync(path.join(__dirname, '..', 'sdk', 'plugin-access.mjs'), path.join(dir, 'sdk', 'plugin-access.mjs'));
  fs.copyFileSync(path.join(__dirname, '..', 'sdk', 'plugin-refs.mjs'), path.join(dir, 'sdk', 'plugin-refs.mjs'));
  return import(pathToFileURL(path.join(dir, 'plugins', 'plugin-bridge.js')).href);
}

function harness(createPluginBridge, { extension = {}, surface = { type: 'panel' }, deps = {} } = {}) {
  const posted = [];
  const bridge = createPluginBridge({
    extension: { id: 'probe', kind: 'plugin', access: 'full', permissions: {}, ...extension },
    surface,
    post: message => posted.push(message),
    deps: { services: new Map(), ...deps },
  });
  let id = 0;
  const request = async (method, ...args) => {
    const reply = ++id;
    await bridge.receive({ id: reply, method, args });
    return posted.find(message => message.reply === reply);
  };
  return { bridge, posted, request };
}

test('main-process events: own and declared plugins only, forwarded and cleaned up', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const listeners = new Map();
  const onMain = (kind, id, channel, fn) => {
    const key = `${kind}:${id} ${channel}`;
    listeners.set(key, fn);
    return () => listeners.delete(key);
  };
  const { bridge, posted, request } = harness(createPluginBridge, {
    extension: { permissions: { invokes: ['service:other'] }, frame: { reach: { 'service:other': { ipc: [], events: ['ready'], methods: [], resources: [] } } } },
    deps: { onMain },
  });

  assert.equal((await request('main.subscribe', 'plugin:probe', 'progress')).error, undefined);
  assert.equal((await request('main.subscribe', 'service:other', 'ready')).error, undefined);
  assert.match((await request('main.subscribe', 'service:other', 'private')).error.message, /doesn't share its 'private' events with other plugins/);
  const denied = await request('main.subscribe', 'plugin:notes', 'anything');
  assert.equal(denied.error.name, 'AtmosPermissionError');
  const badChannel = await request('main.subscribe', 'plugin:probe', '../x');
  assert.equal(badChannel.error.name, 'TypeError');
  assert.deepEqual([...listeners.keys()].sort(), ['plugin:probe progress', 'service:other ready']);

  listeners.get('plugin:probe progress')(1, { done: false });
  assert.deepEqual(posted.at(-1), { topic: 'main:plugin:probe progress', payload: [1, { done: false }] });

  await bridge.receive({ method: 'main.unsubscribe', args: ['service:other', 'ready'] });
  assert.deepEqual([...listeners.keys()], ['plugin:probe progress']);
  bridge.dispose();
  assert.equal(listeners.size, 0, 'a closed frame stops listening');
});

test('legacy localStorage: declared keys only, first-party only', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const readLegacyLocalStorage = keys => Object.fromEntries(keys.map(key => [key, key === 'a' ? '1' : null]));
  const manifest = { legacyStorage: { localStorage: ['a', 'b'] } };
  const { request } = harness(createPluginBridge, { extension: { manifest }, deps: { readLegacyLocalStorage } });
  assert.deepEqual((await request('legacy.readLocalStorage', ['a', 'b'])).result, { a: '1', b: null });
  assert.equal((await request('legacy.readLocalStorage', ['a', 'secret'])).error.name, 'AtmosPermissionError');
  const prefixed = harness(createPluginBridge, {
    extension: { manifest: { legacyStorage: { localStorage: ['app_recovery_*', 'x*y*', '*'] } } },
    deps: { readLegacyLocalStorage: keys => ({ asked: keys }) },
  });
  assert.deepEqual((await prefixed.request('legacy.readLocalStorage', ['app_recovery_*'])).result, { asked: ['app_recovery_*'] });
  assert.equal((await prefixed.request('legacy.readLocalStorage', ['x*y*'])).error.name, 'AtmosPermissionError', 'only a trailing *');
  assert.equal((await prefixed.request('legacy.readLocalStorage', ['*'])).error.name, 'AtmosPermissionError', 'no match-everything prefix');
  const thirdParty = harness(createPluginBridge, { extension: { manifest, access: 'sandboxed' }, deps: { readLegacyLocalStorage } });
  assert.equal((await thirdParty.request('legacy.readLocalStorage', ['a'])).error.name, 'AtmosPermissionError');
});

test('wallpaper: needs the Wallpaper service declared, and an image to set', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const set = [];
  const listeners = [];
  const owners = [];
  const deps = { wallpaper: {
    // Each call names the plugin making it: its image is its own, and only it can restore.
    set: (file, owner) => { set.push(file.type); owners.push(['set', owner]); },
    restore: async owner => { owners.push(['restore', owner]); return owner === 'plugin:probe'; },
    get: async owner => ({ mode: 'wallpaper', opacity: 100, thumbnail: 'data:image/jpeg;base64,x', canRestore: owner === 'plugin:probe' }),
    subscribe: (fn, owner) => { owners.push(['subscribe', owner]); listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); },
  } };
  const allowed = harness(createPluginBridge, { extension: { permissions: { invokes: ['service:wallpaper'] } }, deps });
  assert.equal((await allowed.request('wallpaper.set', new Blob(['x'], { type: 'image/png' }))).error, undefined);
  assert.equal((await allowed.request('wallpaper.set', new Blob(['x'], { type: 'text/html' }))).error.name, 'TypeError');
  assert.equal((await allowed.request('wallpaper.get')).result.mode, 'wallpaper');
  assert.equal((await allowed.request('wallpaper.restore')).result, true);
  await allowed.request('wallpaper.subscribe');
  await allowed.request('wallpaper.subscribe');
  assert.equal(listeners.length, 1);
  // A change as Atmos reports it (no see-through window since SDK 1.7: the wallpaper removed, say).
  listeners[0]({ mode: 'wallpaper', opacity: 100, thumbnail: null, canRestore: false });
  assert.deepEqual(allowed.posted.at(-1), { topic: 'wallpaper', payload: { mode: 'wallpaper', opacity: 100, thumbnail: null, canRestore: false } });
  allowed.bridge.dispose();
  assert.equal(listeners.length, 0);

  const denied = harness(createPluginBridge, { deps });
  assert.equal((await denied.request('wallpaper.set', new Blob(['x'], { type: 'image/png' }))).error.name, 'AtmosPermissionError');
  assert.equal((await denied.request('wallpaper.get')).error.name, 'AtmosPermissionError');
  assert.equal((await denied.request('wallpaper.restore')).error.name, 'AtmosPermissionError');
  // The old Background id no longer grants anything.
  const old = harness(createPluginBridge, { extension: { permissions: { invokes: ['plugin:background'] } }, deps });
  assert.equal((await old.request('wallpaper.set', new Blob(['x'], { type: 'image/png' }))).error.name, 'AtmosPermissionError');
  assert.deepEqual(set, ['image/png']);
  assert.deepEqual([...new Set(owners.map(([, owner]) => owner))], ['plugin:probe']);
});

test('menus: controls report every change, plain rows once; only known fields cross', async t => {
  const { createPluginBridge } = await loadBridge(t);
  let opened = null;
  const deps = {
    openMenu: (x, y, items, onChange) => {
      opened = items;
      onChange({ id: 'size', value: 120 });
      onChange({ id: 'size', value: 124 });
      return Promise.resolve('play');
    },
  };
  const { request, posted } = harness(createPluginBridge, { deps });
  const reply = await request('contextMenu.open', 10, 20, [
    { id: 'play', label: 'Play', icon: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>', onclick: 'x', hold: true, tone: 'danger' },
    { id: 'labels', label: 'Labels', type: 'toggle', checked: true },
    { id: 'size', label: 'Size', type: 'range', min: 60, max: 180, step: 4, value: 160, suffix: 'px', zeroLabel: 'Off', format: 'x' },
    { id: 'fps', label: 'Rate', type: 'number', min: 1, max: 1000, value: 'nope' },
    { id: 'name', label: 'Name', type: 'text', value: 42, placeholder: 'Room name', maxLength: 9999, pattern: 'x' },
    { id: 'grad', label: 'Gradient', type: 'colors', values: ['#ff0000', 'javascript:alert(1)'] },
    { id: 'evil', label: 'Evil', type: 'html' },
  ]);
  assert.equal(reply.result, 'play');
  assert.deepEqual(opened.map(item => item.id), ['play', 'labels', 'size', 'fps', 'name', 'grad']);
  assert.equal(opened[0].onclick, undefined);
  assert.equal(opened[0].icon.startsWith('<svg'), true);
  assert.deepEqual([opened[0].hold, opened[0].tone], [true, 'danger'], 'a row can ask for a hold and be drawn as destructive');
  assert.equal(opened[1].hold, undefined, 'only plain rows can ask for a hold');
  assert.equal(opened[1].checked, true);
  assert.deepEqual([opened[2].min, opened[2].max, opened[2].step, opened[2].value, opened[2].suffix, opened[2].zeroLabel, opened[2].format], [60, 180, 4, 160, 'px', 'Off', undefined]);
  assert.equal(opened[3].value, 1);
  assert.deepEqual([opened[4].value, opened[4].placeholder, opened[4].maxLength, opened[4].pattern], ['42', 'Room name', 500, undefined]);
  assert.deepEqual(opened[5].values, ['#ff0000', '#ffffff']);
  assert.deepEqual(posted.filter(message => message.topic === 'menu').map(message => message.payload), [
    { id: 'size', value: 120 }, { id: 'size', value: 124 }, 'play',
  ]);
});
test('menus: a button row carries plain buttons, and the chosen button\'s id comes back', async t => {
  const { createPluginBridge } = await loadBridge(t);
  let opened = null;
  const { request, posted } = harness(createPluginBridge, {
    deps: { openMenu: (x, y, items) => { opened = items; return Promise.resolve('react-2'); } },
  });
  const reply = await request('contextMenu.open', 0, 0, [{
    id: 'react', type: 'buttons', onclick: 'x',
    buttons: [{ id: 'react-1', label: '👍', onclick: 'x' }, { id: 'react-2', label: '❤️', title: 'Love', icon: '<svg/>' }],
  }]);
  assert.equal(reply.result, 'react-2');
  assert.equal(opened[0].onclick, undefined);
  assert.deepEqual(opened[0].buttons, [{ id: 'react-1', label: '👍' }, { id: 'react-2', label: '❤️', title: 'Love', icon: '<svg/>' }]);
  assert.equal(posted.filter(message => message.topic === 'menu').at(-1).payload, 'react-2');
});

test('clipboard: text or a PNG, written by the page for a menu\'s choice', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const written = [];
  const { request } = harness(createPluginBridge, {
    deps: { clipboardWrite: data => { written.push(data); }, userActive: () => true, openMenu: () => Promise.resolve('copy') },
  });
  await request('contextMenu.open', 0, 0, [{ id: 'copy', label: 'Copy' }]);
  assert.equal((await request('clipboard.write', { text: 'C:/Music/a.flac' })).error, undefined);
  const png = new Blob([new Uint8Array([137, 80])], { type: 'image/png' });
  assert.equal((await request('clipboard.write', { image: png })).error, undefined);
  assert.equal((await request('clipboard.write', { image: new Blob(['x'], { type: 'image/gif' }) })).error.name, 'TypeError');
  assert.equal((await request('clipboard.write', {})).error.name, 'TypeError');
  assert.equal((await request('clipboard.write', { text: 42 })).error.name, 'TypeError');
  assert.deepEqual(written.map(entry => [entry.text, entry.image?.type ?? null]), [['C:/Music/a.flac', null], [null, 'image/png']]);
});

// Any frame could have the clipboard written at any time, a community
// one with no permissions too (swapping an address you'd just copied), and
// clipboard history kept each write. Chromium lets a frame write it itself
// only with the keyboard and a click or key of its own in the last 5 s;
// Atmos writes it only for a choice in that frame's own menu, just after it.
test('clipboard: refused unless just after a choice in this frame\'s own menu, in a window that had your click or key', async t => {
  const { createPluginBridge, clipboardRefusal, MENU_COPY_MS } = await loadBridge(t);
  const panel = { type: 'panel' };
  const notNow = 'the clipboard is written only after you click or type in Weather';
  assert.equal(MENU_COPY_MS, 5000);
  assert.equal(clipboardRefusal({ surface: panel, name: 'Weather', menuChosenAt: 1000, userActive: true, now: 1000 }), null);
  assert.equal(clipboardRefusal({ surface: panel, name: 'Weather', menuChosenAt: 1000, userActive: true, now: 5999 }), null, 'a Copy that fetches first');
  assert.equal(clipboardRefusal({ surface: panel, name: 'Weather', menuChosenAt: 1000, userActive: true, now: 6000 }), notNow, 'too long after');
  assert.equal(clipboardRefusal({ surface: panel, name: 'Weather', menuChosenAt: 1000, userActive: false, now: 1000 }), notNow, 'its window had no click or key');
  assert.equal(clipboardRefusal({ surface: panel, name: 'Weather', menuChosenAt: null, userActive: true, now: 1000 }), notNow, 'no menu chosen');
  assert.equal(clipboardRefusal({ surface: panel, name: 'Weather', menuChosenAt: 2000, userActive: true, now: 1000 }), notNow, 'the clock went back');
  assert.equal(clipboardRefusal({ surface: { type: 'boot' }, name: 'Weather', menuChosenAt: 1000, userActive: true, now: 1000 }),
    'a background frame can’t write the clipboard: copy from a panel or settings page');

  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  let active = true;
  let choice = 'copy';
  const written = [];
  const deps = {
    clipboardWrite: data => { written.push(data.text); }, userActive: () => active,
    openMenu: (x, y, items, onChange) => { if (choice === 'size') { onChange({ id: 'size', value: 3 }); return Promise.resolve({ id: 'size', value: 3 }); } return Promise.resolve(choice); },
  };
  const community = { access: 'sandboxed', id: 'weather', manifest: { displayName: 'Weather' } };
  const { bridge, request, posted } = harness(createPluginBridge, { extension: community, deps });
  const copy = async text => (await request('clipboard.write', { text })).error;

  const refused = await copy('a timer');
  assert.deepEqual([refused.name, refused.message], ['NotAllowedError', notNow], 'nothing chosen: refused, with the plugin\'s name');
  await request('contextMenu.open', 0, 0, [{ id: 'copy', label: 'Copy' }]);
  assert.equal(await copy('chosen'), undefined, 'a choice in its menu');
  now += MENU_COPY_MS - 1;
  assert.equal(await copy('after a fetch'), undefined, 'still, just under 5 s on');
  now += 1;
  assert.equal((await copy('later'))?.name, 'NotAllowedError', '5 s on: refused');

  choice = null;
  await request('contextMenu.open', 0, 0, [{ id: 'copy', label: 'Copy' }]);
  assert.equal((await copy('dismissed'))?.name, 'NotAllowedError', 'a menu closed with nothing chosen is no choice');
  choice = 'size';
  await request('contextMenu.open', 0, 0, [{ id: 'size', label: 'Size', type: 'range' }]);
  assert.equal(await copy('control'), undefined, 'a control changed in its menu is a choice');
  active = false;
  assert.equal((await copy('no click'))?.name, 'NotAllowedError', 'its window\'s click or key gone (or never real)');
  active = true;

  // Another frame's choice, even its own plugin's, lends this one nothing.
  now += MENU_COPY_MS;
  const other = harness(createPluginBridge, { extension: community, deps });
  choice = 'copy';
  await other.request('contextMenu.open', 0, 0, [{ id: 'copy', label: 'Copy' }]);
  assert.equal((await copy('borrowed'))?.name, 'NotAllowedError', 'another frame\'s menu');
  assert.deepEqual(written, ['chosen', 'after a fetch', 'control'], 'nothing written when refused');

  // Never from a background frame (it opens no menus).
  const boot = harness(createPluginBridge, { extension: community, surface: { type: 'boot' }, deps });
  const fromBoot = (await boot.request('clipboard.write', { text: 'boot' })).error;
  assert.deepEqual([fromBoot.name, fromBoot.message], ['NotAllowedError', 'a background frame can’t write the clipboard: copy from a panel or settings page']);
  assert.equal(written.length, 3);

  // A plugin with no display name is named by its id.
  const plain = harness(createPluginBridge, { extension: { access: 'sandboxed', id: 'notes' }, deps });
  assert.equal((await plain.request('clipboard.write', { text: 'x' })).error.message, 'the clipboard is written only after you click or type in notes');
});

test('clipboard: the fake Atmos as Atmos: just after a click or a menu\'s choice, never from a background frame', async t => {
  const { createFakeAtmos } = await import(pathToFileURL(path.join(__dirname, '..', 'sdk', 'testing', 'fake-atmos.mjs')).href);
  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  const panel = createFakeAtmos();
  await assert.rejects(panel.clipboard.writeText('a timer'), { name: 'NotAllowedError', message: 'the clipboard is written only after you click or type in example' });
  panel.fake.click();
  await panel.clipboard.writeText('clicked');
  now += 5000;
  await assert.rejects(panel.clipboard.writeImage(new Blob(['x'], { type: 'image/png' })), { name: 'NotAllowedError' }, '5 s on');
  panel.fake.chooseFromMenu('copy');
  let copied = null;
  await panel.contextMenu.open(0, 0, [{ id: 'copy', label: 'Copy', run: () => { copied = panel.clipboard.writeText('chosen'); } }]);
  await copied;
  assert.deepEqual(panel.fake.clipboard.map(entry => entry.text), ['clicked', 'chosen']);

  const background = createFakeAtmos({ surface: { type: 'boot' } });
  background.fake.click();
  await assert.rejects(background.clipboard.writeText('boot'), { name: 'NotAllowedError' });
  assert.deepEqual(background.fake.clipboard, []);
});

test('legacy IndexedDB by key and legacy state namespaces: declared only', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const calls = [];
  const deps = {
    readLegacyIndexedDB: (name, keys) => { calls.push([name, keys]); return { stores: {} }; },
    readLegacyState: namespace => ({ from: namespace }),
  };
  const manifest = { legacyStorage: {
    indexedDB: ['whole-db', { name: 'shared_db', keys: ['mine:*', 'old-key', '*'] }],
    state: ['old-namespace'],
  } };
  const { request } = harness(createPluginBridge, { extension: { manifest }, deps });
  await request('legacy.readIndexedDB', 'whole-db');
  await request('legacy.readIndexedDB', 'shared_db');
  assert.deepEqual(calls, [['whole-db', null], ['shared_db', ['mine:*', 'old-key']]], 'a bare "*" never reads everything');
  assert.equal((await request('legacy.readIndexedDB', 'other_db')).error.name, 'AtmosPermissionError');
  assert.deepEqual((await request('legacy.readState', 'old-namespace')).result, { from: 'old-namespace' });
  assert.equal((await request('legacy.readState', 'someone-else')).error.name, 'AtmosPermissionError');
  const thirdParty = harness(createPluginBridge, { extension: { manifest, access: 'sandboxed' }, deps });
  assert.equal((await thirdParty.request('legacy.readState', 'old-namespace')).error.name, 'AtmosPermissionError');
});

test('legacy database deletion: declared names and long-enough prefixes only, first-party only', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const asked = [];
  const deps = { deleteLegacyIndexedDB: patterns => { asked.push(patterns); return ['old-cache::crypto']; } };
  const manifest = { legacyStorage: { deleteIndexedDB: ['old-cache::*', '*', 'ab*', 'a*b', 'exact-db'] } };
  const { request } = harness(createPluginBridge, { extension: { manifest }, deps });
  assert.deepEqual((await request('legacy.deleteIndexedDB')).result, ['old-cache::crypto']);
  assert.deepEqual(asked, [['old-cache::*', 'exact-db']]);
  const undeclared = harness(createPluginBridge, { deps });
  assert.equal((await undeclared.request('legacy.deleteIndexedDB')).error.name, 'AtmosPermissionError');
  const thirdParty = harness(createPluginBridge, { extension: { manifest, access: 'sandboxed' }, deps });
  assert.equal((await thirdParty.request('legacy.deleteIndexedDB')).error.name, 'AtmosPermissionError');
});

test('notifications: need the declared permission and a title; options are trimmed to plain values', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const shown = [];
  const notify = async options => { shown.push(options); return true; };

  const undeclared = harness(createPluginBridge, { deps: { notify } });
  const denied = await undeclared.request('notifications.show', { title: 'Hi' });
  assert.equal(denied.error.name, 'AtmosPermissionError');

  const { request } = harness(createPluginBridge, {
    extension: { permissions: { browser: ['notifications'] } },
    surface: { type: 'boot' },
    deps: { notify },
  });
  assert.equal((await request('notifications.show', { body: 'no title' })).error.name, 'TypeError');
  assert.equal((await request('notifications.show', 'Hi')).error.name, 'TypeError');
  const ok = await request('notifications.show', { title: 'x'.repeat(300), body: 'Hello', tag: 'room-1', silent: true, icon: 'file:///etc/passwd' });
  assert.equal(ok.result, true);
  assert.deepEqual(shown, [{ title: 'x'.repeat(120), body: 'Hello', tag: 'room-1', silent: true }]);
});

test('SDK 1.28: a panel closes its own window; no other frame of a plugin\'s can', async t => {
  const { createPluginBridge } = await loadBridge(t);
  let closed = 0;
  const deps = { closeWindow: () => { closed += 1; } };
  const panel = harness(createPluginBridge, { deps, surface: { type: 'panel' } });
  assert.equal((await panel.request('surface.closeWindow')).error, undefined);
  const settings = harness(createPluginBridge, { deps, surface: { type: 'settings' } });
  assert.match((await settings.request('surface.closeWindow')).error.message, /only a panel/);
  assert.equal(closed, 1);
});

test('glass: panels declaring it only; regions cleaned and bounded', async t => {
  const { createPluginBridge } = await loadBridge(t);
  let painted = null;
  const deps = { setGlass: regions => { painted = regions; } };
  const plain = harness(createPluginBridge, { surface: { type: 'panel' }, deps });
  assert.match((await plain.request('surface.setGlass', [])).error.message, /declaring "glass"/);
  const widget = harness(createPluginBridge, { surface: { type: 'settings', glass: true }, deps });
  assert.ok((await widget.request('surface.setGlass', [])).error);

  const { request } = harness(createPluginBridge, { surface: { type: 'panel', glass: true }, deps });
  assert.equal((await request('surface.setGlass', 'nope')).error.name, 'TypeError');
  const regions = [
    { x: 0.4, y: 10, width: 300.6, height: 200, material: 'panel', radius: 99, extra: '<b>' },
    { x: 0, y: 210, width: 300, height: 54, material: 'shell' },
    { x: 0, y: 0, width: 0, height: 10 },
    { x: 'a', y: null, width: 20, height: 20, material: 'lava' },
    ...Array.from({ length: 30 }, () => ({ x: 1, y: 1, width: 1, height: 1 })),
  ];
  assert.equal((await request('surface.setGlass', regions)).error, undefined);
  assert.deepEqual(painted.slice(0, 3), [
    { x: 0, y: 10, width: 301, height: 200, material: 'panel', radius: 40 },
    { x: 0, y: 210, width: 300, height: 54, material: 'shell', radius: 0 },
    { x: 0, y: 0, width: 20, height: 20, material: 'panel', radius: 0 },
  ]);
  assert.ok(painted.length <= 24);
});

test('menus: a frame closes only its own open menu', async t => {
  const { createPluginBridge } = await loadBridge(t);
  let closed = 0;
  const { request } = harness(createPluginBridge, { deps: { closeOwnMenu: () => { closed++; } } });
  assert.equal((await request('contextMenu.close')).error, undefined);
  assert.equal(closed, 1);
});

test('a service call waiting for its service to start is dropped if the frame goes meanwhile', async t => {
  const { createPluginBridge } = await loadBridge(t);
  let started;
  const calls = [];
  const service = { methods: ['save'], call: (method, args) => { calls.push([method, ...args]); return 'saved'; } };
  const { bridge, request } = harness(createPluginBridge, {
    extension: { permissions: { invokes: ['service:store'] }, frame: { reach: { 'service:store': { ipc: [], events: [], methods: ['save'], resources: [] } } } },
    deps: { awaitService: () => new Promise(resolve => { started = () => resolve(service); }) },
  });
  const pending = request('call', 'service:store', 'save', { draft: 1 });
  await new Promise(resolve => setImmediate(resolve));
  bridge.dispose(); // its frame closes while the service is still starting
  started();
  const reply = await pending;
  assert.deepEqual(calls, [], 'the call never reaches the service');
  assert.match(reply?.error?.message || '', /went away/);
});

test('another plugin\'s call to a service that never answers fails after a while; its own frame\'s calls wait', async t => {
  const { createPluginBridge, SERVICE_CALL_MS } = await loadBridge(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const services = new Map();
  // A service whose boot.js exposes a method and never answers it.
  const service = harness(createPluginBridge, { extension: { id: 'store', kind: 'service' }, surface: { type: 'boot' }, deps: { services } });
  await service.request('services.expose', ['save']);
  const reach = { 'service:store': { ipc: [], events: [], methods: ['save'], resources: [] } };
  const caller = harness(createPluginBridge, { extension: { permissions: { invokes: ['service:store'] }, frame: { reach } }, deps: { services } });
  const pending = caller.request('call', 'service:store', 'save', { draft: 1 });
  // Its own panel calling its own background frame (as Finance's lab does).
  const own = harness(createPluginBridge, { extension: { id: 'store', kind: 'service', frame: { reach } }, deps: { services } });
  let ownSettled = false;
  own.request('call', 'service:store', 'save', { draft: 2 }).then(() => { ownSettled = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.posted.filter(message => message.call).length, 2, 'both reach the service');
  t.mock.timers.tick(SERVICE_CALL_MS);
  const reply = await pending;
  assert.equal(reply.error?.name, 'TimeoutError');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ownSettled, false, 'the plugin\'s own call still waits');
  // A late answer to the timed-out call is dropped; the other is answered as ever.
  const [late, ownCall] = service.posted.filter(message => message.call).map(message => message.call);
  await service.bridge.receive({ callReply: late, result: 'too late' });
  await service.bridge.receive({ callReply: ownCall, result: 'saved' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ownSettled, true);
});

test('a service\'s method hears who calls (this frame\'s plugin, as Atmos knows it), never what the frame says', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const calls = [];
  const service = { methods: ['showing'], call: (method, args, caller) => { calls.push({ method, args, caller }); return 'ok'; } };
  const { request } = harness(createPluginBridge, {
    extension: { permissions: { invokes: ['service:media-metadata'] }, frame: { reach: { 'service:media-metadata': { ipc: [], events: [], methods: ['showing'], resources: [] } } } },
    deps: { services: new Map([['service:media-metadata', service]]) },
  });
  assert.equal((await request('call', 'service:media-metadata', 'showing', { caller: 'plugin:audio-player' })).result, 'ok');
  assert.deepEqual(calls, [{ method: 'showing', args: [{ caller: 'plugin:audio-player' }], caller: 'plugin:probe' }], 'its own plugin, whatever it passes');
});

test('fetch: declared https hosts only, stamped with the caller, abortable, cleaned up with the frame', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const calls = [];
  const aborted = [];
  let answer = { result: { url: 'https://api.test.example/x', status: 200, statusText: 'OK', headers: [['content-type', 'text/plain']], body: new Uint8Array([104, 105]), redirected: false } };
  const deps = {
    fetch: async (caller, requestId, request) => { calls.push({ caller, requestId, request }); return typeof answer === 'function' ? answer() : answer; },
    fetchAbort: (caller, requestId) => aborted.push([caller, requestId]),
  };
  const { bridge, request } = harness(createPluginBridge, {
    extension: { access: 'sandboxed', permissions: { network: ['api.test.example', '*.cdn.test.example'] } },
    deps,
  });
  const ask = (url, extra = {}) => request('fetch', { id: 7, url, method: 'GET', headers: [['accept', 'text/plain']], body: null, redirect: 'follow', ...extra });

  const ok = await ask('https://api.test.example/x');
  assert.equal(ok.error, undefined);
  assert.equal(ok.result.status, 200);
  assert.ok(ok.result.body instanceof ArrayBuffer);
  assert.equal(Buffer.from(ok.result.body).toString(), 'hi');
  assert.equal(calls[0].caller, 'plugin:probe');
  assert.match(calls[0].requestId, /^\d+:7$/);
  assert.equal((await ask('https://img.cdn.test.example/a.png')).error, undefined, '"*." covers subdomains');

  assert.equal((await ask('https://elsewhere.example/')).error.name, 'AtmosPermissionError');
  assert.equal((await ask('https://cdn.test.example/')).error.name, 'AtmosPermissionError', '"*.x" is not x itself');
  assert.equal((await ask('http://api.test.example/')).error.name, 'TypeError');
  assert.equal((await ask('atmos-app://local/')).error.name, 'TypeError');
  assert.equal((await ask('not a url')).error.name, 'TypeError');
  assert.equal((await ask('https://api.test.example/', { method: 'TRACE' })).error.name, 'TypeError');
  assert.equal((await ask('https://api.test.example/', { headers: [['a']] })).error.name, 'TypeError');
  assert.equal((await ask('https://api.test.example/', { body: 'text' })).error.name, 'TypeError');
  assert.equal(calls.length, 2, 'refused requests never reach the main process');

  answer = { error: { name: 'TypeError', message: 'api.test.example is on a private or local network' } };
  const refused = await ask('https://api.test.example/');
  assert.deepEqual(refused.error, { name: 'TypeError', message: 'api.test.example is on a private or local network' });

  // In flight: an abort goes through; a closed frame aborts what it left.
  const releases = [];
  answer = () => new Promise(resolve => { releases.push(resolve); });
  const slow = request('fetch', { id: 8, url: 'https://api.test.example/slow', method: 'GET', headers: [], body: null });
  await new Promise(resolve => setImmediate(resolve));
  await bridge.receive({ method: 'fetch.abort', args: [8] });
  await bridge.receive({ method: 'fetch.abort', args: [99] });
  assert.equal(aborted.length, 1);
  assert.match(aborted[0][1], /:8$/);
  const leftOver = request('fetch', { id: 9, url: 'https://api.test.example/slow', method: 'GET', headers: [], body: null });
  await new Promise(resolve => setImmediate(resolve));
  bridge.dispose();
  assert.equal(aborted.length, 3, 'both requests still in flight are aborted when the frame goes');
  for (const release of releases) release({ error: { name: 'AbortError', message: 'aborted' } });
  await Promise.allSettled([slow, leftOver]);
});

test('fetch: one frame has at most 32 requests in flight', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const releases = [];
  const deps = {
    fetch: () => new Promise(resolve => releases.push(resolve)),
    fetchAbort: () => {},
  };
  const { request } = harness(createPluginBridge, { extension: { access: 'sandboxed', permissions: { network: ['api.test.example'] } }, deps });
  const send = id => request('fetch', { id, url: 'https://api.test.example/', method: 'GET', headers: [], body: null });
  const first = Array.from({ length: 32 }, (_, index) => send(index + 1));
  while (releases.length < 32) await new Promise(resolve => setImmediate(resolve));
  const refused = await send(33);
  assert.equal(refused.error.name, 'TypeError');
  assert.match(refused.error.message, /too many atmos\.fetch\(\) requests/);
  for (const release of releases.splice(0)) release({ result: { url: 'https://api.test.example/', status: 204, statusText: '', headers: [], body: null, redirected: false } });
  await Promise.all(first);
  const again = send(34);
  while (!releases.length) await new Promise(resolve => setImmediate(resolve));
  releases[0]({ result: { url: 'https://api.test.example/', status: 204, statusText: '', headers: [], body: null, redirected: false } });
  assert.equal((await again).error, undefined, 'room again once they finish');
});

test('location: read-only, only with "invokes": ["service:location"]', async t => {
  const { createPluginBridge } = await loadBridge(t);
  let listener = null;
  const location = {
    get: async () => ({ lat: 51.5, lon: -0.12, label: 'London', mode: 'manual' }),
    subscribe: fn => { listener = fn; return () => { listener = null; }; },
  };
  const allowed = harness(createPluginBridge, { extension: { access: 'sandboxed', permissions: { invokes: ['service:location'] } }, deps: { location } });
  assert.deepEqual((await allowed.request('location.get')).result, { lat: 51.5, lon: -0.12, label: 'London', mode: 'manual' });
  await allowed.request('location.subscribe');
  listener({ lat: 48.85, lon: 2.35, label: 'Paris', mode: 'manual' });
  assert.deepEqual(allowed.posted.at(-1), { topic: 'location', payload: { lat: 48.85, lon: 2.35, label: 'Paris', mode: 'manual' } });
  allowed.bridge.dispose();
  assert.equal(listener, null, 'a closed frame stops following it');

  const denied = harness(createPluginBridge, { extension: { access: 'sandboxed', permissions: {} }, deps: { location } });
  const refusal = (await denied.request('location.get')).error;
  assert.equal(refusal.name, 'AtmosPermissionError');
  assert.match(refusal.message, /service:location/);
  assert.equal((await denied.request('location.subscribe')).error.name, 'AtmosPermissionError');
});

test('web pages: official plugins declaring "web" only; tab ids, commands and the surface checked', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const calls = [];
  const web = new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args]); return name === 'subscribe' ? () => calls.push(['unsubscribe']) : true; } });
  const official = harness(createPluginBridge, { extension: { permissions: { web: true } }, deps: { web } });
  assert.equal((await official.request('web.open', 'tab-1', { url: 'https://example.com/', private: true })).result, true);
  assert.deepEqual(calls.at(-1), ['open', 'tab-1', { url: 'https://example.com/', private: true }]);
  assert.equal((await official.request('web.open', 'bad id!', {})).error.name, 'TypeError', 'a tab id is letters, digits, - and _');
  await official.request('web.close', 'tab-1', { sleep: 'yes', evil: true });
  assert.deepEqual(calls.at(-1), ['close', 'tab-1', { sleep: false }], 'closing, or putting to sleep only when asked for exactly');
  await official.request('web.close', 'tab-1', { sleep: true });
  assert.deepEqual(calls.at(-1), ['close', 'tab-1', { sleep: true }]);
  assert.equal((await official.request('web.do', 'tab-1', 'executeJavaScript', 'alert(1)')).error.name, 'TypeError', 'only the listed commands');
  assert.equal((await official.request('web.do', 'tab-1', 'navigate', 42)).error.name, 'TypeError');
  assert.equal((await official.request('web.do', 'tab-1', 'copyImage', 'x', 1)).error.name, 'TypeError');
  assert.equal((await official.request('web.do', 'tab-1', 'wallpaper', { url: 'https://a.example/x.png' })).error.name, 'TypeError', 'Set as Wallpaper takes an address');
  assert.equal((await official.request('web.do', 'tab-1', 'wallpaper', `data:image/png;base64,${'A'.repeat(2_000_001)}`)).error.name, 'TypeError', 'not past a data: image\'s limit');
  await official.request('web.do', 'tab-1', 'wallpaper', 'https://a.example/x.png');
  assert.deepEqual(calls.at(-1), ['do', 'tab-1', 'wallpaper', 'https://a.example/x.png']);
  await official.request('web.do', 'tab-1', 'find', 'text', { forward: true }, 'extra');
  assert.deepEqual(calls.at(-1), ['do', 'tab-1', 'find', 'text', { forward: true }], 'at most two arguments cross');
  await official.request('web.setSurface', { x: 1.4, y: 2, width: -5, height: 10, over: [{ x: 0, y: 0, width: 5, height: 5 }, { x: 0, y: 0, width: 0, height: 9 }, ...Array(10).fill({ x: 1, y: 1, width: 1, height: 1 })], evil: true });
  assert.deepEqual(calls.at(-1), ['setSurface', { x: 1, y: 2, width: 0, height: 10, over: [{ x: 0, y: 0, width: 5, height: 5 }, ...Array(6).fill({ x: 1, y: 1, width: 1, height: 1 })] }]);
  assert.equal((await official.request('web.siteSetting', 'https://a.example', 'camera', 'maybe')).error.name, 'TypeError');
  await official.request('web.subscribe');
  official.bridge.dispose();
  assert.deepEqual(calls.slice(-2), [['unsubscribe'], ['clearSurface']], 'a closed panel stops listening and shows no page');

  const widget = harness(createPluginBridge, { extension: { permissions: { web: true } }, surface: { type: 'settings' }, deps: { web } });
  assert.match((await widget.request('web.setSurface', { x: 0, y: 0, width: 1, height: 1 })).error.message, /only a panel/);

  for (const extension of [{ permissions: {} }, { access: 'sandboxed', permissions: { web: true } }]) {
    const refused = harness(createPluginBridge, { extension, deps: { web } });
    const reply = await refused.request('web.open', 'tab-1', {});
    assert.equal(reply.error.name, 'AtmosPermissionError', JSON.stringify(extension));
    assert.match(reply.error.message, /may not show web pages/);
  }
});

test('links.open: http(s) and mailto only, handed to Core (which decides whether to ask)', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const opened = [];
  const { request } = harness(createPluginBridge, {
    extension: { access: 'sandboxed' },
    deps: { openLink: async url => { opened.push(url); return true; } },
  });
  assert.equal((await request('links.open', 'https://example.com/a')).result, true);
  assert.equal((await request('links.open', 'mailto:me@example.com')).result, true);
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'atmos-ext://plugin-x/', '', 42]) {
    assert.equal((await request('links.open', bad)).error.name, 'TypeError', String(bad));
  }
  assert.deepEqual(opened, ['https://example.com/a', 'mailto:me@example.com']);
  const noCore = harness(createPluginBridge, {});
  assert.equal((await noCore.request('links.open', 'https://example.com/')).result, false);
});

// Atmos's save dialog opens only just after a click or key in the asking
// frame (main.js checks it, in that frame's own window). Nobody clicks in a
// background frame: it never opens one, here or in the fake Atmos.
test('files.save: a panel or settings page asks Core; a background frame never does', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const asked = [];
  const saveFile = async options => { asked.push(options); return { token: 'a'.repeat(32), name: 'Song.wav' }; };
  for (const type of ['panel', 'settings']) {
    const { request } = harness(createPluginBridge, { extension: { access: 'sandboxed' }, surface: { type }, deps: { saveFile } });
    assert.deepEqual((await request('files.save', { name: 'Song', type: 'audio/wav' })).result, { token: 'a'.repeat(32), name: 'Song.wav' }, type);
  }
  assert.equal(asked.length, 2);
  const notNow = harness(createPluginBridge, { deps: { saveFile: async () => ({ refused: 'atmos.files.save() needs a click or a key in your frame just before' }) } });
  assert.equal((await notNow.request('files.save', {})).error.name, 'NotAllowedError', 'no click: Core refuses');
  for (const access of ['sandboxed', 'full']) {
    const boot = harness(createPluginBridge, { extension: { access }, surface: { type: 'boot' }, deps: { saveFile } });
    const refused = await boot.request('files.save', { name: 'Song', type: 'audio/wav' });
    assert.deepEqual([refused.error.name, refused.error.message], ['NotAllowedError', 'a background frame can’t open a save dialog: save from a panel or settings page'], access);
  }
  assert.equal(asked.length, 2, 'never asked Core');

  const { createFakeAtmos } = await import(pathToFileURL(path.join(__dirname, '..', 'sdk', 'testing', 'fake-atmos.mjs')).href);
  const panel = createFakeAtmos();
  panel.fake.click();
  assert.deepEqual({ ...await panel.files.save({ name: 'x', data: 'x' }) }, { name: 'x' });
  const background = createFakeAtmos({ surface: { type: 'boot' } });
  background.fake.click();
  await assert.rejects(background.files.save({ name: 'x', data: 'x' }), { name: 'NotAllowedError' }, 'the fake Atmos as Atmos');
  assert.deepEqual(background.fake.saved, []);
});

// A Blob of any size used to be read, and its bytes copied into the main
// process, before the token was checked there: now its size goes first.
test('files.write: the size first, checked with the token by Core; the Blob is read only then', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const sent = [];
  const writeFile = async (token, data) => {
    sent.push(typeof data === 'number' ? ['size', token, data] : ['bytes', token, [...data]]);
    if (token !== 'chosen') return { refused: 'that file was chosen too long ago, or written already: save it again' };
    return typeof data === 'number' ? (data > 8 ? { refused: 'a file is 1 GB at most' } : { ready: true }) : { name: 'Song.wav' };
  };
  const { request } = harness(createPluginBridge, { extension: { access: 'sandboxed' }, deps: { writeFile } });
  let reads = 0;
  const blob = content => {
    const made = new Blob([content]);
    const read = made.arrayBuffer.bind(made);
    made.arrayBuffer = () => { reads += 1; return read(); };
    return made;
  };
  assert.deepEqual((await request('files.write', 'chosen', blob('RIFF'))).result, { name: 'Song.wav' });
  assert.deepEqual(sent, [['size', 'chosen', 4], ['bytes', 'chosen', [82, 73, 70, 70]]]);
  assert.equal(reads, 1);

  sent.length = 0;
  const unknown = await request('files.write', 'made-up', blob('x'.repeat(4096)));
  assert.deepEqual([unknown.error.name, unknown.error.message], ['NotAllowedError', 'that file was chosen too long ago, or written already: save it again']);
  const big = await request('files.write', 'chosen', blob('too big a file'));
  assert.deepEqual([big.error.name, big.error.message], ['NotAllowedError', 'a file is 1 GB at most']);
  assert.deepEqual(sent, [['size', 'made-up', 4096], ['size', 'chosen', 14]], 'only their sizes went');
  assert.equal(reads, 1, 'neither Blob was read');
  assert.equal((await request('files.write', 'chosen', 'text')).error.name, 'TypeError', 'the SDK makes a Blob of text');
});

test('commands: only declared ones are handled, a panel says where its bar is, and the bar opens with clean text', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const calls = [];
  const commands = {
    handle: (name, meta) => calls.push(['handle', name, meta]),
    unhandle: name => calls.push(['unhandle', name]),
    setBar: rect => calls.push(['bar', rect]),
    open: (text, options, follow) => { calls.push(['open', text, options, follow]); return true; },
    refresh: () => calls.push(['refresh']),
  };
  const extension = { frame: { commands: [{ name: 'roll', args: '', about: 'Roll a die', takesArgs: false, suggests: true }] } };
  const { bridge, request } = harness(createPluginBridge, { extension, deps: { commands } });
  assert.equal((await request('commands.handle', 'roll', { suggests: true })).error, undefined);
  const undeclared = await request('commands.handle', 'flip', {});
  assert.equal(undeclared.error.name, 'TypeError');
  assert.match(undeclared.error.message, /rev\/flip isn't a command plugin:probe declares \("contributes\.commands"/);
  await bridge.receive({ method: 'commands.unhandle', args: ['roll'] });
  assert.equal((await request('commands.bar', { x: 0.4, y: 746.6, width: 990, height: 54, extra: 'x' })).error, undefined);
  assert.equal((await request('commands.bar', { x: 0, y: 0, width: 0, height: 54 })).error, undefined, 'an empty box is no bar');
  assert.equal((await request('commands.bar', 'nope')).error.name, 'TypeError');
  assert.equal((await request('commands.open', `rev/roll ${'x'.repeat(300)}`, { parent: '!space:example', encrypted: false, 'bad id!': 1, nested: { a: 1 } })).result, true);
  assert.equal((await request('commands.open', 42)).error.name, 'TypeError');
  assert.equal((await request('commands.open', 'rev/', 'not an object')).error.name, 'TypeError');
  assert.equal((await request('commands.open', 'rev/ro', null, true)).result, true, 'keys that followed (atmos.commands.field)');
  assert.equal((await request('commands.open', 'rev/ro', null, 'yes')).result, true, '…only when it says so exactly');
  await bridge.receive({ method: 'commands.refresh', args: [] });
  assert.deepEqual(calls, [
    ['handle', 'roll', { suggests: true }],
    ['unhandle', 'roll'],
    ['bar', { x: 0, y: 747, width: 990, height: 54 }],
    ['bar', null],
    ['open', `rev/roll ${'x'.repeat(191)}`, { parent: '!space:example', encrypted: false }, false],
    ['open', 'rev/ro', {}, true],
    ['open', 'rev/ro', {}, false],
    ['refresh'],
  ]);
  // Only a panel has a bar.
  const widget = harness(createPluginBridge, { extension, surface: { type: 'settings' }, deps: { commands } });
  assert.match((await widget.request('commands.bar', { x: 0, y: 0, width: 10, height: 10 })).error.message, /only a panel/);
});

test('commands: Core asks the frame to run or suggest, and hears back once; a frame that goes rejects what was asked', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const { bridge, posted } = harness(createPluginBridge, { extension: { frame: { commands: [{ name: 'roll' }] } } });
  const asked = bridge.requestCommand('run', 'roll', { args: '2d6', value: null, options: {} });
  const message = posted.at(-1);
  assert.deepEqual({ ...message, command: typeof message.command }, { command: 'number', action: 'run', name: 'roll', input: { args: '2d6', value: null, options: {} } });
  await bridge.receive({ commandReply: message.command, result: { done: 'Rolled 7' } });
  assert.deepEqual(await asked, { done: 'Rolled 7' });
  await bridge.receive({ commandReply: message.command, result: 'again' }); // a second answer is ignored

  const failing = bridge.requestCommand('suggest', 'roll', { args: '' });
  await bridge.receive({ commandReply: posted.at(-1).command, error: { name: 'Error', message: 'No dice here' } });
  await assert.rejects(failing, /No dice here/);

  const slow = bridge.requestCommand('suggest', 'roll', { args: '' }, 20);
  await assert.rejects(slow, error => error.name === 'TimeoutError' && /didn't answer/.test(error.message));

  const pending = bridge.requestCommand('run', 'roll', {});
  bridge.dispose();
  await assert.rejects(pending, /frame went away/);
  await assert.rejects(bridge.requestCommand('run', 'roll', {}), /frame went away/);
});

test('location (SDK 1.4): only the official Location service publishes, takes and clears what Atmos kept, or opens Detect', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const calls = [];
  const location = {
    get: async () => null, subscribe: () => () => {},
    publish: value => calls.push(['publish', value]),
    takeEarlier: () => ({ lat: 1, lon: 2, label: 'Earlier', mode: 'manual' }),
    forgetEarlier: () => calls.push(['forgetEarlier']),
    allowDetect: async () => { calls.push(['allowDetect']); return true; },
  };
  for (const extension of [
    { access: 'sandboxed', permissions: { invokes: ['service:location'] } },
    { id: 'location', kind: 'service', access: 'sandboxed' },
    { id: 'weather', kind: 'plugin', access: 'full', permissions: { invokes: ['service:location'] } },
  ]) {
    const other = harness(createPluginBridge, { extension, deps: { location } });
    for (const method of ['location.publish', 'location.takeEarlier', 'location.forgetEarlier', 'location.allowDetect']) {
      assert.match((await other.request(method, { lat: 0, lon: 0 })).error.message, /only Atmos's Location service/, `${extension.id ?? 'a community plugin'}: ${method}`);
    }
  }
  assert.deepEqual(calls, []);
  const service = harness(createPluginBridge, { extension: { id: 'location', kind: 'service', access: 'full' }, deps: { location } });
  assert.equal((await service.request('location.publish', { lat: 51.5, lon: -0.12 })).error, undefined);
  assert.deepEqual((await service.request('location.takeEarlier')).result, { lat: 1, lon: 2, label: 'Earlier', mode: 'manual' });
  assert.equal((await service.request('location.forgetEarlier')).error, undefined);
  assert.equal((await service.request('location.allowDetect')).result, true);
  assert.deepEqual(calls, [['publish', { lat: 51.5, lon: -0.12 }], ['forgetEarlier'], ['allowDetect']]);
  location.allowDetect = async () => { throw new Error('Detect works from a click on its button'); };
  assert.match((await service.request('location.allowDetect')).error.message, /click/);
});

test('just after you ran one of its commands, Atmos copies its text, from any frame, the background one too (Reckon\'s rev/calc)', async t => {
  const { createPluginBridge, commandCopyAllowed, MENU_COPY_MS } = await loadBridge(t);
  assert.equal(commandCopyAllowed({ commandRunAt: 1000, now: 1000 }), true);
  assert.equal(commandCopyAllowed({ commandRunAt: 1000, now: 1000 + MENU_COPY_MS - 1 }), true);
  assert.equal(commandCopyAllowed({ commandRunAt: 1000, now: 1000 + MENU_COPY_MS }), false, 'too long after');
  assert.equal(commandCopyAllowed({ commandRunAt: null, now: 1000 }), false, 'no command run');
  assert.equal(commandCopyAllowed({ commandRunAt: 2000, now: 1000 }), false, 'the clock went back');

  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  const copied = [];
  const deps = { commandClipboardWrite: text => { copied.push(text); return true; }, clipboardWrite: () => { throw new Error('never the page'); }, userActive: () => false };
  const community = { access: 'sandboxed', id: 'reckon', manifest: { displayName: 'Reckon' } };
  const { bridge, request } = harness(createPluginBridge, { extension: community, surface: { type: 'boot' }, deps });
  const copy = async data => (await request('clipboard.write', data)).error;

  assert.equal((await copy({ text: 'a timer' }))?.name, 'NotAllowedError', 'no command run: refused');
  bridge.requestCommand('suggest', 'calc', { args: '' }).catch(() => {});
  assert.equal((await copy({ text: 'listing' }))?.name, 'NotAllowedError', 'listing a command\'s rows is no run');
  bridge.requestCommand('run', 'calc', { args: '2^10' }).catch(() => {});
  assert.equal(await copy({ text: '1024' }), undefined, 'just after rev/calc: copied');
  assert.deepEqual(copied, ['1024'], 'by the main process (the background window never has the keyboard)');
  assert.equal((await copy({ image: new Blob([new Uint8Array([1])], { type: 'image/png' }) }))?.message, 'a command copies text only');
  now += MENU_COPY_MS;
  assert.equal((await copy({ text: 'later' }))?.name, 'NotAllowedError', '5 s on: refused');
  assert.deepEqual(copied, ['1024']);
  bridge.dispose();
});

// atmos.folders (SDK 1.20): only for "folders" declared; "read" never writes;
// picking only from a frame you click in; every call goes to Core, which
// checks the path (plugin-folders.cjs).
test('folders: declared or refused, read never writes, picked only from a frame you use', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const calls = [];
  const folders = {
    pick: async () => { calls.push(['pick']); return { path: '/home/you/Music', name: 'Music' }; },
    call: async (op, ...args) => { calls.push([op, ...args]); return op === 'read' ? { bytes: new Uint8Array([1, 2]), size: 9 } : op === 'may-write' ? { ready: true } : op === 'walk' ? [] : true; },
  };
  const none = harness(createPluginBridge, { extension: { access: 'sandboxed' }, deps: { folders } });
  const undeclared = await none.request('folders.list');
  assert.equal(undeclared.error.name, 'AtmosPermissionError');
  assert.match(undeclared.error.message, /declare it in plugin\.json "permissions" \("folders"/);

  const reader = harness(createPluginBridge, { extension: { access: 'sandboxed', permissions: { folders: 'read' } }, deps: { folders } });
  assert.deepEqual((await reader.request('folders.pick')).result, { path: '/home/you/Music', name: 'Music' });
  assert.deepEqual((await reader.request('folders.read', '/home/you/Music/a.mp3', { offset: -4 })).result, { bytes: new Uint8Array([1, 2]), size: 9 });
  assert.deepEqual((await reader.request('folders.walk', '/home/you/Music', { extensions: ['mp3'] })).result, []);
  assert.equal((await reader.request('folders.walk', '/home/you/Music', { extensions: ['../x'] })).error.name, 'TypeError');
  assert.equal((await reader.request('folders.read', 'relative.mp3')).error.name, 'TypeError');
  const written = await reader.request('folders.write', '/home/you/Music/a.mp3', new Blob(['x']));
  assert.match(written.error.message, /may only read its folders/);
  assert.ok(!calls.some(([op]) => op === 'write' || op === 'may-write'), 'a reader never reaches Core with a write');

  const boot = harness(createPluginBridge, { extension: { access: 'sandboxed', permissions: { folders: 'write' } }, surface: { type: 'boot' }, deps: { folders } });
  assert.equal((await boot.request('folders.pick')).error.name, 'NotAllowedError', 'a background frame never picks');

  // A writer: its size checked by Core before the Blob is read, then the bytes.
  const writer = harness(createPluginBridge, { extension: { access: 'sandboxed', permissions: { folders: 'write' } }, deps: { folders } });
  calls.length = 0;
  assert.equal((await writer.request('folders.write', '/home/you/Music/a.mp3', new Blob(['abc']))).result, true);
  assert.deepEqual(calls.map(([op, , extra]) => [op, op === 'may-write' ? extra : extra instanceof Uint8Array]), [['may-write', 3], ['write', true]]);
  // Core's refusal keeps its name.
  const refusing = harness(createPluginBridge, { extension: { access: 'sandboxed', permissions: { folders: 'read' } }, deps: { folders: { call: async () => ({ refused: 'that isn’t in a folder you were given' }) } } });
  const outside = await refusing.request('folders.read', '/etc/passwd');
  assert.deepEqual([outside.error.name, outside.error.message], ['NotAllowedError', 'that isn’t in a folder you were given']);
});

test('files.open: from a frame you use, types checked, Core’s answer passed on', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const openFile = async options => ({ name: 'cover.png', type: 'image/png', bytes: new Uint8Array([9]), asked: options });
  const { request } = harness(createPluginBridge, { extension: { access: 'sandboxed' }, deps: { openFile } });
  assert.deepEqual((await request('files.open', { types: ['image/*'] })).result, { name: 'cover.png', type: 'image/png', bytes: new Uint8Array([9]) });
  assert.equal((await request('files.open', { types: ['not a type'] })).error.name, 'TypeError');
  const boot = harness(createPluginBridge, { extension: { access: 'sandboxed' }, surface: { type: 'boot' }, deps: { openFile } });
  assert.equal((await boot.request('files.open', {})).error.name, 'NotAllowedError');
});

test('the taskbar slot: only a plugin that declares one, words only, null for nothing', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const said = [];
  const deps = { saySlot: value => said.push(value) };
  const { request } = harness(createPluginBridge, { extension: { frame: { slot: { label: 'Sky', icon: null } } }, deps });
  assert.equal((await request('taskbar.set', { text: '4°', html: '<b>' })).error, undefined);
  assert.equal((await request('taskbar.set', null)).error, undefined);
  assert.equal((await request('taskbar.set', 'x')).error.name, 'TypeError');
  assert.deepEqual(said, [{ text: '4°', sub: undefined, title: undefined, image: undefined, dim: false, tone: undefined }, null]);
  // In a picture of the screen: something else, or nothing; words only again, and never one inside another.
  assert.equal((await request('taskbar.set', { text: '$5', tone: 'up', whenCaptured: { text: '+2%', html: '<b>', whenCaptured: { text: '$5' } } })).error, undefined);
  assert.deepEqual(said[2].whenCaptured, { text: '+2%', sub: undefined, title: undefined, image: undefined, dim: false, tone: undefined });
  await request('taskbar.set', { text: '$5', whenCaptured: null });
  assert.equal(said[3].whenCaptured, null);
  assert.equal((await request('taskbar.set', { text: '$5', whenCaptured: 'x' })).error.name, 'TypeError');
  const without = harness(createPluginBridge, { extension: { frame: { slot: null } }, deps });
  assert.match((await without.request('taskbar.set', { text: 'hi' })).error.message, /has no slot on the taskbar/);
  assert.equal(said.length, 4);
});

test('what\'s playing: only with "nowPlaying", a player\'s id and the four controls', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const asked = [];
  const deps = { nowPlaying: (...args) => { asked.push(args); return args[0] === 'players' ? [{ id: 'p1' }] : true; } };
  const { request } = harness(createPluginBridge, { extension: { permissions: { nowPlaying: true } }, deps });
  assert.deepEqual((await request('nowPlaying.players')).result, [{ id: 'p1' }]);
  assert.equal((await request('nowPlaying.control', 'p1', 'next', 5)).result, true);
  assert.equal((await request('nowPlaying.control', 'p1', 'seek', 12.5)).result, true);
  assert.equal((await request('nowPlaying.open', 'p1')).result, true);
  assert.deepEqual(asked, [['players'], ['next', 'p1', null], ['seek', 'p1', 12.5], ['open', 'p1']]);
  for (const bad of [['nowPlaying.control', 'p1', 'quit'], ['nowPlaying.control', 'org.mpris.x', 'next'], ['nowPlaying.control', 'p1', 'seek', 'x'], ['nowPlaying.open', null]]) assert.equal((await request(...bad)).error.name, 'TypeError');
  const without = harness(createPluginBridge, { extension: { permissions: {} }, deps });
  assert.match((await without.request('nowPlaying.players')).error.message, /may not see what/);
  assert.equal(asked.length, 4);
});

test('a frame declares busy reasons for the sleep policy; bad shapes are refused', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const calls = [];
  const { request } = harness(createPluginBridge, { deps: { frameBusy: (reason, busy) => calls.push([reason, busy]) } });
  assert.equal((await request('frame.busy', 'unsaved-input', true)).error, undefined);
  assert.equal((await request('frame.busy', 'unsaved-input', false)).error, undefined);
  assert.equal((await request('frame.busy', 'download', true)).error, undefined);
  assert.equal((await request('frame.busy', 'Not Valid', true)).error.name, 'TypeError');
  assert.equal((await request('frame.busy', 'menu', 'yes')).error.name, 'TypeError');
  assert.deepEqual(calls, [['unsaved-input', true], ['unsaved-input', false], ['download', true]]);
});

test('"plugin:location" is the Location service, asked, called and listened to by that name (2.0.30)', async t => {
  const { createPluginBridge } = await loadBridge(t);
  const heard = new Map(), invoked = [];
  const { request, posted } = harness(createPluginBridge, {
    extension: { permissions: { invokes: ['service:location'] }, frame: { reach: { 'service:location': { ipc: ['find'], events: ['moved'], methods: ['where'] } } } },
    deps: {
      services: new Map([['service:location', { methods: ['where'], call: async () => 'here' }]]),
      invokeMain: async (_caller, kind, id, channel) => { invoked.push(`${kind}:${id} ${channel}`); return 'found'; },
      onMain: (kind, id, channel, fn) => { heard.set(`${kind}:${id} ${channel}`, fn); return () => heard.delete(`${kind}:${id} ${channel}`); },
    },
  });
  for (const name of ['plugin:location', 'service:location']) {
    assert.equal((await request('invoke', name, 'find')).result, 'found');
    assert.equal((await request('call', name, 'where')).result, 'here');
  }
  assert.deepEqual(invoked, ['service:location find', 'service:location find']);
  await request('main.subscribe', 'plugin:location', 'moved');
  heard.get('service:location moved')('there');
  assert.deepEqual(posted.filter(message => message.topic), [{ topic: 'main:plugin:location moved', payload: ['there'] }], 'heard under the name it asked by');
  await request('main.unsubscribe', 'plugin:location', 'moved');
  assert.equal(heard.size, 0);
  assert.ok((await request('invoke', 'plugin:trading', 'find')).error, 'one it never named is still refused');
});
