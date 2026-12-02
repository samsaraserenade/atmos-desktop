'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const frames = require('./extension-frames.cjs');

const entry = (access, extra = {}) => ({ id: 'hello', kind: 'plugin', access, manifest: {}, ...extra });

test('runtime: system services in the page, first-party libraries in their consumers, everything else in frames', () => {
  assert.equal(frames.resolveRuntime(entry('system', { manifest: { runtime: 'frame' } })), 'page');
  assert.equal(frames.resolveRuntime(entry('sandboxed', { manifest: { runtime: 'page' } })), 'frame');
  assert.equal(frames.resolveRuntime(entry('full')), 'frame', 'no page runtime for extensions any more');
  assert.equal(frames.resolveRuntime(entry('full', { manifest: { runtime: 'page' } })), 'frame');
  assert.equal(frames.resolveRuntime(entry('full', { kind: 'service', manifest: { library: true } })), 'library');
  assert.equal(frames.resolveRuntime(entry('sandboxed', { kind: 'service', manifest: { library: true } })), 'frame');
});

test('origins: one per third-party extension, one shared by first-party', () => {
  assert.equal(frames.frameOrigin(entry('sandboxed')), 'atmos-ext://plugin-hello');
  assert.equal(frames.frameOrigin(entry('sandboxed', { kind: 'service' })), 'atmos-ext://service-hello');
  assert.equal(frames.frameOrigin(entry('full')), 'atmos-ext://first-party');
});

test('isolation: a first-party extension may ask for an origin of its own', () => {
  const isolated = entry('full', { manifest: { runtime: 'frame', isolation: 'origin' } });
  assert.equal(frames.frameOrigin(isolated), 'atmos-ext://first-party-plugin-hello');
  assert.equal(frames.frameOrigin(entry('full', { kind: 'service', manifest: { isolation: 'origin' } })), 'atmos-ext://first-party-service-hello');
  // Only first-party: a third-party extension is isolated already, and can't pick a first-party host.
  assert.equal(frames.frameOrigin(entry('sandboxed', { manifest: { isolation: 'origin' } })), 'atmos-ext://plugin-hello');
  assert.equal(frames.frameOrigin(entry('full', { manifest: { isolation: 'yes' } })), 'atmos-ext://first-party');
});

test('isolation: only declared, isolated extensions clean up the shared origin', () => {
  const legacyStorage = { sharedOriginIndexedDB: ['matrix-js-sdk*', 'exact-name', 'ab*', '*', 'x*y'] };
  assert.deepEqual(frames.sharedOriginCleanupPatterns(entry('full', { manifest: { isolation: 'origin', legacyStorage } })), ['matrix-js-sdk*', 'exact-name']);
  assert.deepEqual(frames.sharedOriginCleanupPatterns(entry('full', { manifest: { legacyStorage } })), []);
  assert.deepEqual(frames.sharedOriginCleanupPatterns(entry('sandboxed', { manifest: { isolation: 'origin', legacyStorage } })), []);
});

test('isolation: deleting shared copies runs as a remove request to the shared origin\'s frame', () => {
  const script = frames.storageHostScript({ from: 'atmos-ext://first-party', remove: { indexedDB: ['matrix-js-sdk*'], localStorage: [] } });
  assert.match(script, /"matrix-js-sdk\*"/);
  assert.match(script, /atmosMove: 'remove'/);
  assert.doesNotThrow(() => new Function(`return ${script}`));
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

test('WebRTC: the guard comes first in a document, unless the extension declared "webrtc" (V6)', () => {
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
  // A document that mustn't run scripts (an SVG of an extension without it).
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

test('settings show on the Appearance page, every extension\'s (Atmos Browser\'s are on its new tab since 1.4.0)', () => {
  const files = ['settings.js'];
  const category = (access, permissions) => frames.describeContributions(entry(access, { manifest: { permissions } }), files)
    .find(c => c.surface === 'settings').category;
  assert.equal(category('full', {}), 'Appearance');
  assert.equal(category('full', { web: true }), 'Appearance', 'an older Atmos Browser\'s settings: on Appearance, not lost');
  assert.equal(category('sandboxed', { web: true }), 'Appearance');
  assert.equal(category('sandboxed', {}), 'Appearance');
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

test('an effect (SDK 1.12) is shown only with "overlay", community extensions\' too, and only one', () => {
  const files = ['effect.js', 'fx/rain.js'];
  const surfaces = (manifest, access = 'sandboxed') => frames.describeContributions(entry(access, { manifest }), files).map(item => `${item.surface}:${item.entry}`);
  assert.deepEqual(surfaces({ contributes: { effect: { label: 'Rain' } }, permissions: { overlay: true } }), ['effect:effect.js']);
  assert.deepEqual(surfaces({ contributes: { effect: { entry: 'fx/rain.js' } }, permissions: { overlay: true } }), ['effect:fx/rain.js']);
  assert.deepEqual(surfaces({ contributes: { effect: {} } }), [], 'not declared: not shown');
  assert.deepEqual(surfaces({ contributes: { effect: {} }, permissions: { overlay: 'yes' } }), [], 'a permissions block that isn\'t valid: not shown');
  assert.deepEqual(surfaces({ permissions: { overlay: true } }), ['effect:effect.js'], 'by convention, effect.js');
  assert.deepEqual(surfaces({}), [], 'effect.js without "overlay": not shown');
  assert.deepEqual(surfaces({ contributes: { effect: [{}, {}] }, permissions: { overlay: true } }), ['effect:effect.js'], 'one effect, not a list');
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
  assert.deepEqual(ids('sandboxed'), ['hello'], 'third-party ids always come from the extension');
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

test('paths outside the extension or in private folders are refused', () => {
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
  return import(pathToFileURL(path.join(__dirname, 'extension-bridge.js')).href);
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
  const { createExtensionBridge } = await bridgeModule();
  const h = harness({
    id: 'hello', kind: 'plugin', access: 'sandboxed', permissions: { invokes: ['service:plotting', 'service:helper'] },
    // What the others share with it (worked out in the main process).
    frame: { reach: { 'service:helper': { ipc: ['lookup'], events: ['ready'], methods: [] } } },
  });
  const bridge = createExtensionBridge({ extension: h.extension, surface: h.surface, post: m => h.posted.push(m), deps: h.deps });
  const call = (method, ...args) => request(bridge, h.posted, method, ...args);

  await call('state.update', { a: 1 });
  await call('state.update', { b: 2 });
  assert.deepEqual(await call('state.get'), { a: 1, b: 2 });
  await assert.rejects(call('state.set', [1, 2]), /must be an object/);
  await assert.rejects(call('state.set', { big: 'x'.repeat(1024 * 1024) }), /larger than 1 MB/);

  await assert.rejects(call('invoke', 'plugin:notes', 'x'), /not permitted to invoke plugin:notes/);
  assert.deepEqual(await call('invoke', 'plugin:hello', 'own', 1), { caller: 'plugin:hello', kind: 'plugin', id: 'hello', channel: 'own', args: [1] });
  await assert.rejects(call('invoke', 'notes', 'x'), /is not an extension/);
  // Another extension's handlers: only those it shares, and the call says who's asking.
  assert.deepEqual(await call('invoke', 'service:helper', 'lookup', 2), { caller: 'plugin:hello', kind: 'service', id: 'helper', channel: 'lookup', args: [2] });
  await assert.rejects(call('invoke', 'service:helper', 'read-any-file', '/etc/passwd'), /doesn't share its 'read-any-file' handler with sandboxed extensions/);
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
  const { createExtensionBridge } = await bridgeModule();
  const serviceHarness = harness({ id: 'helper', kind: 'service', access: 'sandboxed', permissions: {} }, { type: 'boot' });
  const service = createExtensionBridge({ extension: serviceHarness.extension, surface: serviceHarness.surface, post: m => serviceHarness.posted.push(m), deps: serviceHarness.deps });
  await request(service, serviceHarness.posted, 'services.expose', ['greet']);
  const registered = serviceHarness.services.get('service:helper');
  assert.deepEqual(registered.methods, ['greet']);

  // A caller that declared the service reaches it; the frame answers.
  const caller = harness({ id: 'hello', kind: 'plugin', access: 'sandboxed', permissions: { invokes: ['service:helper'] }, frame: { reach: { 'service:helper': { ipc: [], events: [], methods: ['greet', 'secret'] } } } });
  caller.deps.services = serviceHarness.services;
  const callerBridge = createExtensionBridge({ extension: caller.extension, surface: caller.surface, post: m => caller.posted.push(m), deps: caller.deps });
  const pending = request(callerBridge, caller.posted, 'call', 'service:helper', 'greet', 'Sam');
  await new Promise(resolve => setImmediate(resolve));
  const outgoing = serviceHarness.posted.find(m => m.call !== undefined);
  assert.deepEqual([outgoing.method, outgoing.args], ['greet', ['Sam']]);
  await service.receive({ callReply: outgoing.call, result: 'Hello, Sam' });
  assert.equal(await pending, 'Hello, Sam');
  await assert.rejects(request(callerBridge, caller.posted, 'call', 'service:helper', 'secret'), /does not expose 'secret'/);

  const stranger = harness({ id: 'other', kind: 'plugin', access: 'sandboxed', permissions: {} });
  stranger.deps.services = serviceHarness.services;
  const strangerBridge = createExtensionBridge({ extension: stranger.extension, surface: stranger.surface, post: m => stranger.posted.push(m), deps: stranger.deps });
  await assert.rejects(request(strangerBridge, stranger.posted, 'call', 'service:helper', 'greet'), /not permitted to call/);

  // Declared, but the service doesn't share that method with it.
  const unshared = harness({ id: 'nosy', kind: 'plugin', access: 'sandboxed', permissions: { invokes: ['service:helper'] }, frame: { reach: { 'service:helper': { ipc: [], events: [], methods: [] } } } });
  unshared.deps.services = serviceHarness.services;
  const unsharedBridge = createExtensionBridge({ extension: unshared.extension, surface: unshared.surface, post: m => unshared.posted.push(m), deps: unshared.deps });
  await assert.rejects(request(unsharedBridge, unshared.posted, 'call', 'service:helper', 'greet'), /doesn't share its 'greet' method/);

  service.dispose();
  assert.equal(serviceHarness.services.has('service:helper'), false);
});

test('storage moves: only isolated extensions that declare what they take, as names or long-enough prefixes', () => {
  const isolated = legacyStorage => entry('full', { manifest: { isolation: 'origin', legacyStorage } });
  assert.deepEqual(frames.sharedOriginMove(isolated({ sharedOrigin: { indexedDB: ['finance-assets', 'x*', '*'], localStorage: ['finance:state:*', 'finance:state:*'] } })),
    { indexedDB: ['finance-assets'], localStorage: ['finance:state:*'] });
  assert.equal(frames.sharedOriginMove(isolated({})), null, 'nothing declared: nothing to move');
  assert.equal(frames.sharedOriginMove(isolated({ sharedOrigin: { indexedDB: [] } })), null);
  assert.equal(frames.sharedOriginMove(entry('full', { manifest: { legacyStorage: { sharedOrigin: { indexedDB: ['a-db'] } } } })), null, 'not isolated: it stays');
  assert.equal(frames.sharedOriginMove(entry('sandboxed', { manifest: { isolation: 'origin', legacyStorage: { sharedOrigin: { indexedDB: ['a-db'] } } } })), null);
});

test('storage moves: an extension whose move failed runs from the shared origin that session', () => {
  const finance = entry('full', { manifest: { isolation: 'origin' } });
  assert.equal(frames.frameOrigin(finance), 'atmos-ext://first-party-plugin-hello');
  assert.equal(frames.frameOrigin({ ...finance, originFallback: true }), 'atmos-ext://first-party');
  assert.equal(frames.frameOrigin(entry('sandboxed', { originFallback: true })), 'atmos-ext://plugin-hello', 'third-party origins never change');
});

test('storage moves: Core serves its move pages with a policy that allows only its own script', () => {
  assert.match(frames.moveDocument('import'), /src="\/__atmos\/move\.js" data-role="import"/);
  assert.match(frames.moveDocument('anything'), /data-role="export"/);
  assert.equal(frames.moveCsp('import'), "default-src 'none'; script-src 'self'");
  assert.match(frames.moveCsp('export'), /frame-src atmos-ext:/);
  const script = frames.storageHostScript({ from: 'atmos-ext://first-party', to: 'atmos-ext://first-party-plugin-x', spec: { indexedDB: ['a'], localStorage: [] } });
  assert.match(script, /"atmos-ext:\/\/first-party-plugin-x"/);
  assert.doesNotThrow(() => new Function(`return ${script}`), 'the host script parses');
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
  assert.deepEqual(frames.CORE_COMMAND_NAMES, ['settings', 'extensions', 'switch', 'theme', 'font', 'wallpaper', 'reload']);
});

test('bridge: a frame\'s calls to a main.cjs say which frame; Core hears when it goes (R17)', async () => {
  const { createExtensionBridge } = await bridgeModule();
  const h = harness({ id: 'hello', kind: 'plugin', access: 'official', permissions: {} });
  const stamps = [];
  const closed = [];
  h.deps.invokeMain = async (stamp, kind, id, channel) => { stamps.push(stamp); return channel; };
  h.deps.frameClosed = frame => closed.push(frame);
  const open = () => {
    const posted = [];
    const bridge = createExtensionBridge({ extension: h.extension, surface: h.surface, post: m => posted.push(m), deps: h.deps });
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

test('inputs and outputs (SDK 1.13): each checked for its type and kind of value; at most 16 and 8; a library none', () => {
  const of = (contributes, extra = {}) => frames.describeBindings({ id: 'clock-face', kind: 'plugin', access: 'sandboxed', manifest: { displayName: 'Clock <b>', contributes }, ...extra });
  const described = of({
    inputs: [
      { id: 'speed', type: 'number', min: 0, max: 10, step: 0.5, unit: 'x', value: 3 },
      { id: 'accent', type: 'color', value: '#ABCDEF', label: 'Accent "colour"' },
      { id: 'mode', type: 'choice', options: [{ value: 'day' }, { value: 'night', label: 'Night' }, { value: 'day' }, { value: 'bad value' }], value: 'dusk' },
      { id: 'background', type: 'glass', value: { opacity: 1 } },
      { id: 'compact', type: 'toggle', value: 'yes' },
      { id: 'shadow', type: 'shadow' }, { id: 'Bad', type: 'number' }, { id: 'speed', type: 'toggle' },
      { id: 'lonely', type: 'choice', options: [{ value: 'one' }] },
      { id: 'huge', type: 'number', min: 5, max: 1, value: 99 },
    ],
    outputs: [{ id: 'hour', type: 'number', min: 0, max: 23 }],
  });
  assert.equal(described.label, 'Clock b');
  assert.deepEqual(described.inputs, [
    { id: 'speed', type: 'number', label: 'Speed', min: 0, max: 10, step: 0.5, unit: 'x', value: 3 },
    { id: 'accent', type: 'colour', label: 'Accent colour', value: '#abcdef' },
    { id: 'mode', type: 'choice', label: 'Mode', options: [{ value: 'day', label: 'day' }, { value: 'night', label: 'Night' }], value: 'day' },
    { id: 'background', type: 'glass', label: 'Background' },
    { id: 'compact', type: 'toggle', label: 'Compact', value: false },
    { id: 'huge', type: 'number', label: 'Huge', min: 5, max: 105, step: 1, unit: '', value: 99 },
  ]);
  assert.deepEqual(described.outputs, [{ id: 'hour', type: 'number', label: 'Hour', min: 0, max: 23, step: 1, unit: '', value: 0 }]);
  const many = of({ inputs: Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, type: 'toggle' })), outputs: Array.from({ length: 10 }, (_, i) => ({ id: `o${i}`, type: 'toggle' })) });
  assert.equal(many.inputs.length, 16);
  assert.equal(many.outputs.length, 8);
  assert.deepEqual(of({}, { kind: 'service', manifest: { library: true, contributes: { inputs: [{ id: 'a', type: 'toggle' }] } } }).inputs, [], 'a library has no frames to tell');
  assert.deepEqual(of(undefined), { label: 'Clock b', inputs: [], outputs: [] });
});
