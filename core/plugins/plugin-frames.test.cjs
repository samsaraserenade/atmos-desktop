'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const frames = require('./plugin-frames.cjs');

const entry = (access, extra = {}) => ({ id: 'hello', kind: 'plugin', access, manifest: {}, ...extra });

test('runtime: system services in the page, first-party libraries in their consumers, everything else in frames', () => {
  assert.equal(frames.resolveRuntime(entry('system', { manifest: { runtime: 'frame' } })), 'page');
  assert.equal(frames.resolveRuntime(entry('sandboxed', { manifest: { runtime: 'page' } })), 'frame');
  assert.equal(frames.resolveRuntime(entry('full')), 'frame', 'no page runtime for plugins any more');
  assert.equal(frames.resolveRuntime(entry('full', { manifest: { runtime: 'page' } })), 'frame');
  assert.equal(frames.resolveRuntime(entry('full', { kind: 'service', manifest: { library: true } })), 'library');
  assert.equal(frames.resolveRuntime(entry('sandboxed', { kind: 'service', manifest: { library: true } })), 'frame');
});

test('origins: one per third-party plugin, one shared by first-party', () => {
  assert.equal(frames.frameOrigin(entry('sandboxed')), 'atmos-ext://plugin-hello');
  assert.equal(frames.frameOrigin(entry('sandboxed', { kind: 'service' })), 'atmos-ext://service-hello');
  assert.equal(frames.frameOrigin(entry('full')), 'atmos-ext://first-party');
});

test('isolation: a first-party plugin may ask for an origin of its own', () => {
  const isolated = entry('full', { manifest: { runtime: 'frame', isolation: 'origin' } });
  assert.equal(frames.frameOrigin(isolated), 'atmos-ext://first-party-plugin-hello');
  assert.equal(frames.frameOrigin(entry('full', { kind: 'service', manifest: { isolation: 'origin' } })), 'atmos-ext://first-party-service-hello');
  // Only first-party: a third-party plugin is isolated already, and can't pick a first-party host.
  assert.equal(frames.frameOrigin(entry('sandboxed', { manifest: { isolation: 'origin' } })), 'atmos-ext://plugin-hello');
  assert.equal(frames.frameOrigin(entry('full', { manifest: { isolation: 'yes' } })), 'atmos-ext://first-party');
});

test('CSP allows only declared hosts and never other Atmos schemes', () => {
  const csp = frames.frameCsp({ permissions: { network: ['api.example.net', '*.cdn.example'] }, inlineScriptHashes: ['abc'] });
  const directive = name => csp.split('; ').find(part => part.startsWith(`${name} `));
  for (const source of ['https://api.example.net', 'http://api.example.net', 'wss://api.example.net', 'ws://api.example.net']) {
    assert.ok(directive('connect-src').split(' ').includes(source), source);
  }
  assert.match(directive('connect-src'), /https:\/\/\*\.cdn\.example/);
  assert.equal(directive('script-src'), "script-src 'self' 'sha256-abc'");
  assert.equal(directive('frame-src'), "frame-src 'none'");
  assert.doesNotMatch(csp, /atmos-(app|plugin|service|resource)/);
  assert.match(frames.frameCsp({ permissions: { network: ['*'] } }), /connect-src 'self' https: http: wss: ws:/);
  assert.match(frames.frameCsp({ permissions: {} }), /connect-src 'self';/);
  assert.match(frames.frameCsp({ permissions: {}, libraryOrigins: ['atmos-ext://first-party'] }), /script-src 'self' atmos-ext:\/\/first-party/);
});

test('the connections header allows the declared hosts and libraries, and WebRTC only when declared (V6)', () => {
  assert.equal(frames.frameConnections({ permissions: {} }), '(response-origin); redirects=allow; webrtc=block');
  assert.equal(frames.frameConnections({ permissions: { network: ['api.example.com', '*.example.org'] }, libraryOrigins: ['atmos-ext://first-party'] }),
    '(response-origin "atmos-ext://first-party/*" "https://*.example.org/*" "http://*.example.org/*" "https://api.example.com/*" "http://api.example.com/*"); redirects=allow; webrtc=block');
  assert.equal(frames.frameConnections({ permissions: { network: ['*'], browser: ['webrtc'] } }), '(response-origin "*://*:*/*"); redirects=allow; webrtc=allow');
});

test('WebRTC: the guard comes first in a document, unless the plugin declared "webrtc" (V6)', () => {
  const GUARD = '<script src="/__atmos/no-webrtc.js"></script>';
  const guarded = text => frames.guardDocument(Buffer.from(text, 'latin1')).toString('latin1');
  // After a doctype, so the page keeps its mode; whatever its quotes, a doctype ends at its first ">".
  assert.equal(guarded('<!doctype html>\n<script src="a.js"></script>'), `<!doctype html>${GUARD}\n<script src="a.js"></script>`);
  assert.equal(guarded('\xEF\xBB\xBF \n<!DOCTYPE html>x'), `\xEF\xBB\xBF \n<!DOCTYPE html>${GUARD}x`);
  assert.equal(guarded('<!DOCTYPE html PUBLIC "a>b">x'), `<!DOCTYPE html PUBLIC "a>${GUARD}b">x`);
  // Anything else: before everything, a UTF-16 byte-order mark included (it would turn the guard into other characters).
  assert.equal(guarded('<script src="a.js"></script>'), `${GUARD}<script src="a.js"></script>`);
  assert.equal(guarded('\xFF\xFE<\x00'), `${GUARD}\xFF\xFE<\x00`);
  assert.equal(guarded('<!-- x --><!doctype html>'), `${GUARD}<!-- x --><!doctype html>`);
  assert.equal(guarded(''), GUARD);
  // frame.html: the guard before the import map and the SDK, or not at all.
  const doc = frames.frameDocument();
  assert.equal(doc.indexOf('<script'), doc.indexOf(GUARD));
  assert.ok(!frames.frameDocument({ webrtc: true }).includes('no-webrtc'));
  assert.equal(frames.keepsWebRTC({ browser: ['webrtc'] }), true);
  for (const permissions of [undefined, {}, { browser: ['media'] }, { browser: ['nonsense'] }]) {
    assert.equal(frames.keepsWebRTC(permissions), false, JSON.stringify(permissions));
  }
  // A document that mustn't run scripts (an SVG of a plugin without it).
  assert.match(frames.frameCsp({ permissions: { browser: ['wasm'] }, scripts: false }), /script-src 'none';/);
});

test('frames are delegated only the browser features they declare', () => {
  assert.equal(frames.framePermissionsPolicy({}), 'autoplay; clipboard-write; fullscreen');
  assert.equal(frames.framePermissionsPolicy({ browser: ['geolocation', 'media'] }), 'autoplay; clipboard-write; fullscreen; geolocation; camera; microphone');
  assert.equal(frames.framePermissionsPolicy({ browser: ['midi'] }), 'autoplay; clipboard-write; fullscreen', 'no Web MIDI in a frame: atmos.midi');
});

test('contributions come from the manifest or convention, as plain text and files only', () => {
  const files = ['panel.js', 'sidebar.js', 'icon.svg', 'boot.js'];
  const conventional = frames.describeContributions(entry('sandboxed', { manifest: { displayName: 'Hi <b>there</b>' } }), files);
  assert.deepEqual(conventional.map(c => [c.surface, c.id, c.entry, c.label]), [
    ['panel', 'hello', 'panel.js', 'Hi bthere/b'],
    ['boot', 'hello', 'boot.js', 'Hi bthere/b'],
  ]);

  const declared = frames.describeContributions(entry('sandboxed', {
    manifest: {
      contributes: {
        panel: { label: 'Hello', icon: 'icon.svg', default: true },
        sidebar: [{ label: 'An old widget, ignored' }],
        settings: { entry: 'missing.js' },
        boot: false,
      },
    },
  }), files);
  assert.deepEqual(declared.map(c => [c.surface, c.id, c.entry, c.icon, c.default]), [
    ['panel', 'hello', 'panel.js', 'icon.svg', true],
  ]);
});

test('V40: a label has nothing in it that can\'t be seen, but what a name in any script needs', () => {
  assert.equal(frames.plainLabel('​Atmos Browser', 'Fallback'), 'Atmos Browser', 'an official one may say Atmos; the window title decides for community ones');
  assert.equal(frames.plainLabel('Rec­all⁠﻿', 'Fallback'), 'Recall');
  assert.equal(frames.plainLabel('​⁣\u{E0020}', 'Fallback'), 'Fallback', 'nothing to see: the fallback');
  assert.equal(frames.plainLabel('a‮draw', 'Fallback'), 'adraw', 'no bidi overrides');
  for (const name of ['می‌خوانم', '\u{1F469}‍\u{1F4BB} Code', '❤️ Notes', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} Games', 'Notes™', 'مرحبا‏!']) {
    assert.equal(frames.plainLabel(name, 'Fallback'), name, JSON.stringify(name));
  }
  const [panel] = frames.describeContributions(entry('sandboxed', { manifest: { displayName: '​⁠' } }), ['panel.js']);
  assert.equal(panel.label, 'Hello', 'an unseen name: the id\'s');
  assert.equal(frames.withoutInvisibles('a\u{E0041}b'), 'ab');
});

test('settings show on the Appearance page, every plugin\'s (Atmos Browser\'s are on its new tab since 1.4.0)', () => {
  const files = ['settings.js'];
  const category = (access, permissions) => frames.describeContributions(entry(access, { manifest: { permissions } }), files)
    .find(c => c.surface === 'settings').category;
  assert.equal(category('full', {}), 'Appearance');
  assert.equal(category('full', { web: true }), 'Appearance', 'an older Atmos Browser\'s settings: on Appearance, not lost');
  assert.equal(category('sandboxed', { web: true }), 'Appearance');
  assert.equal(category('sandboxed', {}), 'Appearance');
});

test('which frames may be put to sleep: a boot frame only when it says so, a panel but not an app\'s', () => {
  const files = ['panel.js', 'boot.js', 'settings.js'];
  const sleeps = boot => Object.fromEntries(frames.describeContributions(entry('full', { manifest: { contributes: { panel: true, settings: true, boot } } }), files).map(item => [item.surface, item.sleeps]));
  assert.deepEqual(sleeps(true), { panel: true, settings: true, boot: false });
  assert.deepEqual(sleeps({ sleeps: 'yes' }), { panel: true, settings: true, boot: false });
  assert.deepEqual(sleeps({ sleeps: true }), { panel: true, settings: true, boot: true });
  assert.deepEqual(sleeps({ runsIn: 'window', sleeps: true }), { panel: false, settings: false, boot: false });
  assert.deepEqual(sleeps({ runsIn: 'background' }), { panel: false, settings: false, boot: false });
  assert.equal(sleeps({ runsIn: 'background', sleeps: true }).boot, true, 'its own window is the only one that must not');
});

test('boot keys are first-party; panel keys and drawers are ignored', () => {
  const files = ['panel.js', 'boot.js'];
  const make = (access, panel) => frames.describeContributions(entry(access, { manifest: { contributes: { panel, boot: { keys: ['Space'] } } } }), files);
  const [panel, boot] = make('full', { shortcut: '#', shortcutToggles: true, drawer: { bar: 60, keys: true } });
  assert.equal(panel.shortcut, undefined, 'panel keys are gone (Atmos 0.19.1)');
  assert.equal(panel.shortcutToggles, undefined);
  assert.equal(panel.drawer, undefined, 'drawer panels are gone (SDK 1.19)');
  assert.deepEqual(boot.keys, ['Space']);
  assert.equal(panel.fileDrops, undefined, 'file drops are gone (SDK 1.0)');
  const [, thirdBoot] = make('sandboxed', {});
  assert.deepEqual(thirdBoot.keys, []);
});

test('panels ask for Core-drawn glass; an old manifest\'s sidebar widgets are ignored', () => {
  const files = ['panel.js', 'sidebar.js'];
  const manifest = { contributes: { panel: { glass: true }, sidebar: { label: 'Old' } } };
  const list = frames.describeContributions(entry('full', { manifest }), files);
  assert.deepEqual(list.map(item => item.surface), ['panel']);
  assert.equal(list[0].glass, true);
  assert.deepEqual(frames.describeContributions(entry('full', {}), files).map(item => item.surface), ['panel'], 'no sidebar.js by convention');
});

test('first-party surfaces may keep the id they had before frames', () => {
  const files = ['panel.js'];
  const manifest = { contributes: { panel: { legacyId: 'old-panel' } } };
  const ids = access => frames.describeContributions(entry(access, { manifest }), files).map(c => c.id);
  assert.deepEqual(ids('full'), ['old-panel']);
  assert.deepEqual(ids('sandboxed'), ['hello'], 'third-party ids always come from the plugin');
  const bad = frames.describeContributions(entry('full', { manifest: { contributes: { panel: { legacyId: 'Bad Id!' } } } }), files);
  assert.equal(bad[0].id, 'hello');
});

test('a library service contributes no surfaces or boot frame, whatever it ships', () => {
  const files = ['panel.js', 'sidebar.js', 'settings.js', 'boot.js', 'api.js'];
  const library = entry('sandboxed', { kind: 'service', manifest: { library: true, contributes: { panel: {}, boot: {} } } });
  assert.equal(frames.isLibrary(library), true);
  assert.deepEqual(frames.describeContributions(library, files), []);
  // "library" means nothing on a plugin.
  assert.equal(frames.isLibrary(entry('sandboxed', { manifest: { library: true } })), false);
});

test('paths outside the plugin or in private folders are refused', () => {
  assert.equal(frames.safeRelative('src/panel.js'), 'src/panel.js');
  assert.equal(frames.safeRelative('../other/panel.js'), null);
  assert.equal(frames.safeRelative('/etc/passwd'), null);
  assert.equal(frames.safeRelative('data/keys.json'), null);
  assert.equal(frames.safeRelative('src/../../x.js'), null);
  // Names the integrity list never hashes are never served, in any case.
  assert.equal(frames.safeRelative('Thumbs.db'), null);
  assert.equal(frames.safeRelative('icons/DESKTOP.INI'), null);
  assert.equal(frames.safeRelative('.git/config'), null);
});

async function bridgeModule() {
  return import(pathToFileURL(path.join(__dirname, 'plugin-bridge.js')).href);
}

function harness(extension, surface = { type: 'panel' }) {
  const posted = [];
  const store = {};
  const services = new Map();
  const listeners = new Map();
  const deps = {
    state: { get: () => ({ ...store }), set: (_ext, value) => { Object.keys(store).forEach(k => delete store[k]); Object.assign(store, value); } },
    events: {
      emit: (name, payload) => (listeners.get(name) || []).forEach(fn => fn(payload)),
      on: (name, fn) => { listeners.set(name, [...(listeners.get(name) || []), fn]); return () => {}; },
    },
    appearance: () => ({ vars: {} }),
    invokeMain: async (stamp, kind, id, channel, ...args) => ({ caller: stamp.caller, kind, id, channel, args }),
    services,
    libraryBase: id => (id === 'plotting' ? 'atmos-ext://first-party/services/plotting/' : null),
    openMenu: async () => 'x',
  };
  return { posted, store, services, deps, extension, surface };
}

async function request(bridge, posted, method, ...args) {
  const id = Math.random();
  await bridge.receive({ id, method, args });
  const reply = posted.find(message => message.reply === id);
  if (reply.error) throw Object.assign(new Error(reply.error.message), { name: reply.error.name });
  return reply.result;
}

test('bridge: state, events and permission checks', async () => {
  const { createPluginBridge } = await bridgeModule();
  const h = harness({
    id: 'hello', kind: 'plugin', access: 'sandboxed', permissions: { invokes: ['service:plotting', 'service:helper'] },
    // What the others share with it (worked out in the main process).
    frame: { reach: { 'service:helper': { ipc: ['lookup'], events: ['ready'], methods: [] } } },
  });
  const bridge = createPluginBridge({ extension: h.extension, surface: h.surface, post: m => h.posted.push(m), deps: h.deps });
  const call = (method, ...args) => request(bridge, h.posted, method, ...args);

  await call('state.update', { a: 1 });
  await call('state.update', { b: 2 });
  assert.deepEqual(await call('state.get'), { a: 1, b: 2 });
  await assert.rejects(call('state.set', [1, 2]), /must be an object/);
  await assert.rejects(call('state.set', { big: 'x'.repeat(1024 * 1024) }), /larger than 1 MB/);

  await assert.rejects(call('invoke', 'plugin:notes', 'x'), /not permitted to invoke plugin:notes/);
  assert.deepEqual(await call('invoke', 'plugin:hello', 'own', 1), { caller: 'plugin:hello', kind: 'plugin', id: 'hello', channel: 'own', args: [1] });
  await assert.rejects(call('invoke', 'notes', 'x'), /is not a plugin/);
  // Another plugin's handlers: only those it shares, and the call says who's asking.
  assert.deepEqual(await call('invoke', 'service:helper', 'lookup', 2), { caller: 'plugin:hello', kind: 'service', id: 'helper', channel: 'lookup', args: [2] });
  await assert.rejects(call('invoke', 'service:helper', 'read-any-file', '/etc/passwd'), /doesn't share its 'read-any-file' handler with sandboxed plugins/);
  await assert.rejects(call('invoke', 'service:plotting', 'x'), /doesn't share/);

  assert.equal(await call('library.url', 'service:plotting', 'api.js'), 'atmos-ext://first-party/services/plotting/api.js');
  await assert.rejects(call('library.url', 'service:plotting', '../../x.js'), /relative path/);
  await assert.rejects(call('library.url', 'service:helper', 'x.js'), /not a library/);

  await call('events.subscribe', 'ping');
  await call('events.emit', 'ping', 7);
  assert.deepEqual(h.posted.find(m => m.topic === 'event:ping'), { topic: 'event:ping', payload: 7 });
  await assert.rejects(call('events.emit', 'notes:changed', 1), /own events/);
  await assert.rejects(call('events.subscribe', 'notes:changed'), /not permitted to listen/);
  await call('events.subscribe', 'helper:ready');
  await assert.rejects(call('events.subscribe', 'helper:secrets'), /doesn't share its 'secrets' events/);
  await assert.rejects(call('main.subscribe', 'service:helper', 'secrets'), /doesn't share its 'secrets' events/);

  await assert.rejects(call('services.expose', ['x']), /only boot\.js can expose/);
  await assert.rejects(call('legacy.readIndexedDB', 'anything'), /legacy databases/);
  await assert.rejects(call('nope'), /unknown request/);
});

test('bridge: services expose methods from boot frames and callers need permission', async () => {
  const { createPluginBridge } = await bridgeModule();
  const serviceHarness = harness({ id: 'helper', kind: 'service', access: 'sandboxed', permissions: {} }, { type: 'boot' });
  const service = createPluginBridge({ extension: serviceHarness.extension, surface: serviceHarness.surface, post: m => serviceHarness.posted.push(m), deps: serviceHarness.deps });
  await request(service, serviceHarness.posted, 'services.expose', ['greet']);
  const registered = serviceHarness.services.get('service:helper');
  assert.deepEqual(registered.methods, ['greet']);

  // A caller that declared the service reaches it; the frame answers.
  const caller = harness({ id: 'hello', kind: 'plugin', access: 'sandboxed', permissions: { invokes: ['service:helper'] }, frame: { reach: { 'service:helper': { ipc: [], events: [], methods: ['greet', 'secret'] } } } });
  caller.deps.services = serviceHarness.services;
  const callerBridge = createPluginBridge({ extension: caller.extension, surface: caller.surface, post: m => caller.posted.push(m), deps: caller.deps });
  const pending = request(callerBridge, caller.posted, 'call', 'service:helper', 'greet', 'Sam');
  await new Promise(resolve => setImmediate(resolve));
  const outgoing = serviceHarness.posted.find(m => m.call !== undefined);
  assert.deepEqual([outgoing.method, outgoing.args], ['greet', ['Sam']]);
  await service.receive({ callReply: outgoing.call, result: 'Hello, Sam' });
  assert.equal(await pending, 'Hello, Sam');
  await assert.rejects(request(callerBridge, caller.posted, 'call', 'service:helper', 'secret'), /does not expose 'secret'/);

  const stranger = harness({ id: 'other', kind: 'plugin', access: 'sandboxed', permissions: {} });
  stranger.deps.services = serviceHarness.services;
  const strangerBridge = createPluginBridge({ extension: stranger.extension, surface: stranger.surface, post: m => stranger.posted.push(m), deps: stranger.deps });
  await assert.rejects(request(strangerBridge, stranger.posted, 'call', 'service:helper', 'greet'), /not permitted to call/);

  // Declared, but the service doesn't share that method with it.
  const unshared = harness({ id: 'nosy', kind: 'plugin', access: 'sandboxed', permissions: { invokes: ['service:helper'] }, frame: { reach: { 'service:helper': { ipc: [], events: [], methods: [] } } } });
  unshared.deps.services = serviceHarness.services;
  const unsharedBridge = createPluginBridge({ extension: unshared.extension, surface: unshared.surface, post: m => unshared.posted.push(m), deps: unshared.deps });
  await assert.rejects(request(unsharedBridge, unshared.posted, 'call', 'service:helper', 'greet'), /doesn't share its 'greet' method/);

  service.dispose();
  assert.equal(serviceHarness.services.has('service:helper'), false);
});

test('bridge: atmos.config is what another plugin shares, asked for by one that declares it', async () => {
  const { createPluginBridge } = await bridgeModule();
  const h = harness({ id: 'scores', kind: 'plugin', access: 'sandboxed', permissions: { invokes: ['plugin:teams', 'plugin:quiet', 'plugin:absent'] },
    frame: { reach: { 'plugin:teams': { ipc: [], events: [], methods: [], config: ['teams'] }, 'plugin:quiet': { ipc: [], events: [], methods: [], config: [] } } } });
  const asked = [], follows = new Map();
  h.deps.config = {
    get: async (target, reader) => { asked.push([target, reader]); return target === 'plugin:teams' ? { teams: ['a'] } : null; },
    subscribe: (target, reader, fn) => { follows.set(target, fn); return () => follows.delete(target); },
  };
  const bridge = createPluginBridge({ extension: h.extension, surface: h.surface, post: m => h.posted.push(m), deps: h.deps });
  const call = (method, ...args) => request(bridge, h.posted, method, ...args);
  assert.deepEqual(await call('config.get', 'plugin:teams'), { teams: ['a'] });
  assert.equal(await call('config.get', 'plugin:absent'), null, 'not installed: null, no error');
  assert.deepEqual(asked, [['plugin:teams', 'plugin:scores'], ['plugin:absent', 'plugin:scores']]);
  await assert.rejects(call('config.get', 'plugin:quiet'), /plugin:quiet shares no config with sandboxed plugins/);
  await assert.rejects(call('config.get', 'plugin:finance'), /not permitted to read the config of plugin:finance; declare it/);
  await assert.rejects(call('config.get', 'plugin:scores'), /own is atmos\.state/);
  assert.equal(await call('config.subscribe', 'plugin:teams'), 'plugin:teams');
  follows.get('plugin:teams')({ teams: ['b'] });
  assert.deepEqual(h.posted.at(-1), { topic: 'config:plugin:teams', payload: { teams: ['b'] } });
  bridge.dispose();
  assert.equal(follows.size, 0);
});

test('a boot frame that says so waits to be asked; an app whose engine needs its window doesn\'t', () => {
  const boot = (def, access = 'sandboxed') => frames.describeContributions(entry(access, { manifest: { contributes: { boot: def } } }), ['boot.js']).find(item => item.surface === 'boot');
  assert.deepEqual((({ whenAsked, sleeps }) => ({ whenAsked, sleeps }))(boot({ starts: 'when-asked' })), { whenAsked: true, sleeps: true });
  assert.equal(boot({ sleeps: true }).whenAsked, false);
  assert.equal(boot({ starts: 'login' }).whenAsked, false);
  assert.equal(boot(true).whenAsked, false);
  assert.equal(boot({ starts: 'when-asked', runsIn: 'window' }, 'full').whenAsked, false);
});

test('commands come from the manifest as plain text, never Atmos\'s own names, at most 30', () => {
  const declared = (commands, extra = {}) => frames.describeCommands(entry('sandboxed', { manifest: { contributes: { commands } }, ...extra }));
  assert.deepEqual(declared([
    { name: 'Go', args: 'room or <person>', about: 'Open one of\nyour rooms', takesArgs: true, suggests: true },
    { name: 'leave', about: 'Leave this room', suggests: 'yes' },
  ]), [
    { name: 'go', args: 'room or person', about: 'Open one of your rooms', takesArgs: true, suggests: true },
    { name: 'leave', args: '', about: 'Leave this room', takesArgs: false, suggests: false },
  ]);
  // Atmos's own names, bad names and repeats are left out.
  assert.deepEqual(declared([
    { name: 'switch' }, { name: 'settings' }, { name: 'theme' }, { name: 'extensions' },
    { name: 'two words' }, { name: '-x' }, { name: '9lives' }, { name: 'a'.repeat(31) }, { name: 42 }, null, 'go',
    { name: 'ok' }, { name: 'OK' },
  ]).map(command => command.name), ['ok']);
  assert.equal(declared(Array.from({ length: 40 }, (_, index) => ({ name: `c${index}` }))).length, 30);
  assert.equal(declared({ name: 'go' }).length, 0, 'not a list');
  assert.deepEqual(frames.describeCommands(entry('sandboxed')), []);
  assert.deepEqual(frames.describeCommands(entry('full', { kind: 'service', manifest: { library: true, contributes: { commands: [{ name: 'go' }] } } })), [], 'a library has no frames to run them');
  assert.equal(declared([{ name: 'x', about: 'y'.repeat(200) }])[0].about.length, 120);
  const aliased = declared([
    { name: 'play', aliases: ['pause', 'PAUSE', 'play', 'next', 'theme', 'Bad Name', 'resume', 'toggle', 'stop'] },
    { name: 'next', aliases: ['pause'] },
  ]);
  assert.deepEqual(aliased.map(command => command.aliases), [['pause', 'resume', 'toggle'], undefined],
    'its own and other commands\' names, Atmos\'s, bad ones and repeats dropped; at most 3');
  assert.deepEqual(declared(frames.CORE_COMMAND_NAMES.map(name => ({ name }))), [], 'none of Atmos\'s');
});

test('bridge: a frame\'s calls to a main.cjs say which frame; Core hears when it goes (R17)', async () => {
  const { createPluginBridge } = await bridgeModule();
  const h = harness({ id: 'hello', kind: 'plugin', access: 'official', permissions: {} });
  const stamps = [];
  const closed = [];
  h.deps.invokeMain = async (stamp, kind, id, channel) => { stamps.push(stamp); return channel; };
  h.deps.frameClosed = frame => closed.push(frame);
  const open = () => {
    const posted = [];
    const bridge = createPluginBridge({ extension: h.extension, surface: h.surface, post: m => posted.push(m), deps: h.deps });
    return { bridge, call: (method, ...args) => request(bridge, posted, method, ...args) };
  };
  const one = open();
  const two = open();
  assert.equal(await one.call('invoke', 'plugin:hello', 'own'), 'own');
  await one.call('invoke', 'plugin:hello', 'own');
  await two.call('invoke', 'plugin:hello', 'own');
  assert.equal(stamps[0].caller, 'plugin:hello');
  assert.equal(typeof stamps[0].frame, 'string');
  assert.equal(stamps[1].frame, stamps[0].frame, 'one id per frame');
  assert.notEqual(stamps[2].frame, stamps[0].frame);
  one.bridge.dispose();
  one.bridge.dispose();
  assert.deepEqual(closed, [stamps[0].frame], 'once');
  open().bridge.dispose();
  assert.equal(closed.length, 1, 'a frame that never called a main.cjs: nothing to tell');
});

test('an effect (gone in SDK 1.24) is passed over; the rest of its plugin is shown', () => {
  const shown = manifest => frames.describeContributions(entry('sandboxed', { manifest }), ['effect.js', 'panel.js']).map(item => item.surface);
  assert.deepEqual(shown({ contributes: { effect: { label: 'Rain' }, panel: {} }, permissions: { overlay: true } }), ['panel']);
  assert.deepEqual(shown({ permissions: { overlay: true } }), ['panel'], 'by convention too');
});

test('inputs and outputs (gone in SDK 1.25) are passed over: a plugin that declares and requires them loads', async () => {
  const manifest = { apiVersion: 3, requires: { 'settings.bindings': 1 }, contributes: { panel: {}, inputs: [{ id: 'accent', type: 'colour' }], outputs: [{ id: 'level', type: 'number' }] } };
  assert.deepEqual(frames.describeContributions(entry('sandboxed', { manifest }), ['panel.js']).map(item => item.surface), ['panel']);
  const { checkPluginCompatibility } = await import('./capabilities.js').catch(() => import(`data:text/javascript,${encodeURIComponent(require('node:fs').readFileSync(require('node:path').join(__dirname, 'capabilities.js'), 'utf8'))}`));
  assert.equal(checkPluginCompatibility(manifest, 'probe').compatible, true);
});

test('a slot on the taskbar: declared, its name plain text, its icon an SVG of its own', () => {
  const of = (taskbar, extra = {}, files = ['icon.svg', 'icon.png', 'popup.js']) => frames.describeSlot(entry('sandboxed', { manifest: { displayName: 'Sky', contributes: { taskbar } }, ...extra }), files);
  assert.deepEqual(of(true), { label: 'Sky', icon: null, click: false, popup: null });
  assert.deepEqual(of({ label: 'Weather', icon: 'icon.svg' }), { label: 'Weather', icon: 'icon.svg', click: false, popup: null });
  assert.deepEqual(of({ click: true, popup: 'popup.js' }), { label: 'Sky', icon: null, click: true, popup: null }, 'a click is one thing');
  assert.deepEqual(of({ popup: 'popup.js' }).popup, { entry: 'popup.js', width: 320 });
  assert.equal(of({ popup: 'popup.js', popupWidth: 9000 }).popup.width, 480);
  for (const popup of ['gone.js', '../popup.js', 'icon.svg', true]) assert.equal(of({ popup }).popup, null);
  for (const icon of ['icon.png', '../icon.svg', 'gone.svg', 7]) assert.equal(of({ icon }).icon, null);
  for (const none of [undefined, false, null, 'yes', []]) assert.equal(of(none), null);
  assert.equal(of(true, { kind: 'service', manifest: { library: true, contributes: { taskbar: true } } }), null, 'a library has no frame to say anything');
});

test('a slot and nothing else: sandboxed, with no panel or command; settings of its own are fine', () => {
  const of = (contributes, files = ['boot.js'], extra = {}) => frames.isSlotOnly(entry('sandboxed', { kind: 'plugin', manifest: { displayName: 'Sky', contributes }, ...extra }), files);
  assert.equal(of({ taskbar: true, boot: true }), true);
  assert.equal(of({ taskbar: true, boot: true, settings: true }, ['boot.js', 'settings.js']), true);
  assert.equal(of({ taskbar: true, boot: true, panel: true }, ['boot.js', 'panel.js']), false);
  assert.equal(of({ taskbar: true, boot: true, commands: [{ name: 'sky', label: 'Sky' }] }), false);
  assert.equal(of({ boot: true }), false);
  assert.equal(of({ taskbar: true, boot: true }, ['boot.js'], { access: 'full' }), false);
});

test('a taskbar box is never called Atmos', () => {
  const label = (taskbar, displayName) => frames.describeSlot({ kind: 'plugin', id: 'my-box', manifest: { displayName, contributes: { taskbar } } }, []).label;
  assert.equal(label({ label: 'Atmos' }, 'Boxes'), 'Boxes');
  assert.equal(label(true, 'ATMOS'), 'My Box');
  assert.equal(label({ label: 'Atmos Weather' }), 'Atmos Weather');
});
