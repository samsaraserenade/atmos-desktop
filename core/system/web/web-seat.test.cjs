'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWebSeat, WEB_SCHEME } = require('./web-seat.cjs');
const { activatesUser, shortcutFor } = require('../chromium/user-input.cjs');

const window = () => ({ webContents: Object.assign(new EventEmitter(), { getZoomFactor: () => 2 }) });
const event = () => ({ prevented: false, preventDefault() { this.prevented = true; } });
function extension(t, engine) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-seat-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  if (engine !== null) { fs.mkdirSync(path.join(root, 'web')); fs.writeFileSync(path.join(root, 'web', 'engine.cjs'), engine); }
  return root;
}

test('no engine: no web page, no <webview>, links to the system\'s browser, no page file; where the mouse went down still known', async () => {
  const web = createWebSeat({ requireCore: require, options: {} });
  assert.equal(web.here, false);
  assert.equal(web.isWebSession({}), false);
  assert.equal(web.openLink('https://example.com'), false);
  assert.equal(web.pageFile('/system/web/web-layer.js'), null);
  const asked = event();
  web.attachWebview({}, asked, {}, {});
  assert.equal(asked.prevented, true);
  await web.closePages({});
  await web.forgetExtensionData('plugin:a');
  assert.equal(web.atmosPointerDown(), null);
  const win = window();
  web.setWindow(win);
  win.webContents.emit('before-mouse-event', {}, { type: 'mouseMove', x: 1, y: 1 });
  assert.equal(web.atmosPointerDown(), null);
  win.webContents.emit('before-mouse-event', {}, { type: 'mouseDown', x: 20, y: 40 });
  assert.deepEqual({ ...web.atmosPointerDown(), at: 0 }, { x: 10, y: 20, at: 0 });
});

test('an extension\'s engine: given Atmos\'s modules and options, asked for everything, its one page file served and no other', t => {
  const root = extension(t, `module.exports = (core, options) => { const calls = []; options.calls = calls; calls.push(core('x')); return { routeShell: () => calls.push('route'),
    isWebSession: s => s === 'web', applyPolicy: c => calls.push(c), attachWebview: (...a) => calls.push(a.length), openLink: u => u === 'mine', setWindow: () => calls.push('window'), addWindow() {}, closePages() {}, forgetExtensionData() {} }; };`);
  const options = {}, web = createWebSeat({ requireCore: name => `core ${name}`, options });
  assert.equal(web.plug(root), true);
  assert.equal(web.plug('/another'), true, 'the first stays');
  const asked = event();
  web.attachWebview({}, asked, {}, {});
  web.applyPolicy('contents');
  web.setWindow(window());
  assert.deepEqual(options.calls, ['core x', 'route', 4, 'contents', 'window']);
  assert.equal(asked.prevented, false, 'the engine decides');
  assert.equal(web.isWebSession('web'), true);
  assert.equal(web.openLink('mine'), true);
  assert.equal(web.pageFile('/system/web/web-layer.js'), path.join(root, 'web', 'web-layer.js'));
  for (const other of ['/system/web/web-host.cjs', '/system/web/../web/web-layer.js', '/web-layer.js']) assert.equal(web.pageFile(other), null, other);
});

test('removed with its data, by the time its engine is gone: Atmos clears it, and only for the extension whose it was', async t => {
  const userData = extension(t, null), at = (...parts) => path.join(userData, ...parts);
  fs.mkdirSync(at('browser')); fs.mkdirSync(at('Partitions', 'atmos-browser'), { recursive: true }); fs.mkdirSync(at('Partitions', 'other'));
  const web = createWebSeat({ requireCore: require, options: { userData } });
  assert.equal(await web.forgetExtensionData('plugin:browser'), false, 'nobody\u2019s');
  fs.writeFileSync(at('browser', 'owner.json'), '{"ref":"plugin:browser"}');
  assert.equal(await web.forgetExtensionData('plugin:other'), false);
  assert.ok(fs.existsSync(at('Partitions', 'atmos-browser')));
  assert.equal(await web.forgetExtensionData('plugin:browser'), true);
  assert.deepEqual([fs.existsSync(at('browser')), fs.readdirSync(at('Partitions'))], [false, ['other']]);
});

test('one that brings none, or doesn\'t start: said, and Atmos goes on without', t => {
  const said = [], web = createWebSeat({ requireCore: require, options: {}, warn: text => said.push(text) });
  assert.equal(web.plug(extension(t, null)), false);
  assert.equal(web.plug(extension(t, 'throw new Error("boom")')), false);
  assert.equal(web.here, false);
  assert.match(said[0], /update it/);
  assert.match(said[1], /boom/);
});

test('its scheme is privileged for a secure page and nothing more; what counts as using a page', () => {
  assert.deepEqual(WEB_SCHEME, { scheme: 'atmos-decoder', privileges: { standard: true, secure: true } });
  assert.equal(activatesUser({ type: 'mouseDown' }), true);
  assert.equal(activatesUser({ type: 'keyDown', key: 'a' }), true);
  for (const key of ['Escape', 'Shift', '']) assert.equal(activatesUser({ type: 'keyDown', key }), false, key);
  assert.equal(activatesUser({ type: 'keyDown', key: 'a', isAutoRepeat: true }), false);
  assert.equal(shortcutFor({ type: 'keyUp', key: 'a' }), null);
});
