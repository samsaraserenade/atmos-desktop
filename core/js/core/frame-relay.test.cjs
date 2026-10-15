'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFrameRelay, MAX_PAYLOAD, MAX_LARGE, CORE_KINDS } = require('./frame-relay.cjs');
const { createWindowRoles, ROLE } = require('./window-roles.cjs');
const { createInvokeAuthorizer } = require('./invoke-authorizer.cjs');

/** Two page windows (desktop: any extension; background: Location only), and what each was sent. */
function setup({ timeoutMs = 1000 } = {}) {
  const contents = id => ({ id, sent: [], once() {}, isDestroyed: () => false, getURL: () => 'atmos-app://local/index.html' });
  const desktop = contents(1);
  const background = contents(2);
  const stranger = contents(3);
  const roles = createWindowRoles({ fromAtmosPage: event => event.sender !== stranger });
  roles.assign(desktop, { role: ROLE.desktop });
  roles.assign(background, { role: ROLE.background, extensions: ['service:location'] });
  const homes = { 'service:location': background, 'hub:location': background, 'hub:now-playing': desktop, 'plugin:finance': desktop, 'window:background': background, 'window:desktop': desktop };
  const timers = [];
  const relay = createFrameRelay({
    roles, timeoutMs,
    // 4c: every extension's state, and its panel, in the desktop window.
    homeOf: (target, kind) => ((kind === 'state' || kind === 'panel') && /^(plugin|service):/.test(target) ? desktop : homes[target] || null),
    send: (to, message) => to.sent.push(message),
    setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; },
    clearTimer: timer => { if (timer) timer.cleared = true; },
    // What main.js says each declares: Weather reads the location, Finance
    // calls one method of the Location service, which reads its old namespace.
    mayUse: (caller, service) => caller === 'plugin:weather' && service === 'service:location',
    authorizeCall: (caller, target, method) => (caller === 'plugin:finance' && target === 'service:location' && method === 'snapshot' ? null : `${caller} may not`),
    mayReadLegacy: (caller, namespace) => caller === 'service:location' && namespace === 'location',
  });
  return { relay, desktop, background, stranger, timers };
}
const from = sender => ({ sender });

test('a request goes to the window holding its target, and its reply comes back', async () => {
  const { relay, desktop, background } = setup();
  const answer = relay.request(from(desktop), { kind: 'ping', caller: 'plugin:finance', target: 'service:location', payload: 'hello' });
  assert.equal(background.sent.length, 1);
  const sent = background.sent[0];
  assert.deepEqual({ ...sent, id: undefined }, { id: undefined, kind: 'ping', caller: 'plugin:finance', target: 'service:location', payload: 'hello' });
  assert.equal(relay.reply(from(background), { id: sent.id, ok: true, result: { pong: 'hello' } }), true);
  assert.deepEqual(await answer, { pong: 'hello' });
  assert.equal(relay.pendingCount(), 0);
});

test('the caller is one the sending window may speak for', async () => {
  const { relay, desktop, background, stranger } = setup();
  await assert.rejects(relay.request(from(background), { kind: 'ping', caller: 'plugin:finance', target: 'plugin:finance', payload: null }), /may not speak for plugin:finance/);
  await assert.rejects(relay.request(from(stranger), { kind: 'ping', caller: 'plugin:finance', target: 'service:location', payload: null }), /not an Atmos window/);
  assert.equal(desktop.sent.length + background.sent.length, 0, 'nothing sent');
  // The background window speaks for what it holds.
  const answer = relay.request(from(background), { kind: 'ping', caller: 'service:location', target: 'plugin:finance', payload: null });
  assert.equal(desktop.sent.length, 1);
  relay.reply(from(desktop), { id: desktop.sent[0].id, ok: true, result: 'pong' });
  assert.equal(await answer, 'pong');
});

test('only the kinds it knows, in their shapes, to targets that exist elsewhere', async () => {
  const { relay, desktop, background } = setup();
  const ask = message => relay.request(from(desktop), { kind: 'ping', caller: 'plugin:finance', target: 'service:location', payload: null, ...message });
  await assert.rejects(ask({ kind: 'eval' }), /no such kind/);
  await assert.rejects(ask({ kind: '__proto__' }), /no such kind/);
  await assert.rejects(ask({ kind: 'constructor' }), /no such kind/);
  await assert.rejects(ask({ caller: 'core', kind: 'eval' }), /no such kind/);
  await assert.rejects(ask({ caller: 'plugin:../x' }), /no caller/);
  await assert.rejects(ask({ target: 'hub:everything' }), /no such target/);
  await assert.rejects(ask({ target: 'plugin:not-running' }), /isn't running/);
  await assert.rejects(ask({ target: 'plugin:finance' }), /is in this window/);
  await assert.rejects(ask({ payload: 'x'.repeat(65) }), /payload refused/);
  await assert.rejects(ask({ payload: { nested: true } }), /payload refused/);
  const cyclic = {}; cyclic.self = cyclic;
  await assert.rejects(ask({ payload: cyclic }), /payload refused/);
  assert.equal(background.sent.length, 0);
});

test('a reply is taken only from the window asked, once', async () => {
  const { relay, desktop, background, stranger } = setup();
  const answer = relay.request(from(desktop), { kind: 'ping', caller: 'plugin:finance', target: 'hub:location', payload: null });
  const { id } = background.sent[0];
  assert.equal(relay.reply(from(desktop), { id, ok: true, result: 'forged' }), false, 'not the window asked');
  assert.equal(relay.reply(from(stranger), { id, ok: true, result: 'forged' }), false);
  assert.equal(relay.reply(from(background), { id: id + 1, ok: true, result: 'x' }), false, 'no such request');
  assert.equal(relay.reply(from(background), { id, ok: false, error: 'no location yet' }), true);
  await assert.rejects(answer, /no location yet/);
  assert.equal(relay.reply(from(background), { id, ok: true, result: 'late' }), false, 'answered already');
});

test('a reply too big, or not data, fails the request', async () => {
  const { relay, desktop, background } = setup();
  const answer = relay.request(from(desktop), { kind: 'ping', caller: 'plugin:finance', target: 'service:location', payload: null });
  relay.reply(from(background), { id: background.sent[0].id, ok: true, result: 'x'.repeat(MAX_PAYLOAD + 1) });
  await assert.rejects(answer, /reply refused/);
});

test('no answer: it fails after a while; the window gone: it fails at once', async () => {
  const { relay, desktop, background, timers } = setup();
  const slow = relay.request(from(desktop), { kind: 'ping', caller: 'plugin:finance', target: 'service:location', payload: null });
  timers[0].fn();
  await assert.rejects(slow, /didn't answer/);
  const gone = relay.request(from(desktop), { kind: 'ping', caller: 'plugin:finance', target: 'service:location', payload: null });
  relay.windowGone(background);
  await assert.rejects(gone, /went away/);
  assert.equal(relay.pendingCount(), 0);
});

test('Core\'s own ping, window to window; "core" only for its own kinds, and window targets for ping alone', async () => {
  const { relay, desktop, background } = setup();
  const answer = relay.request(from(background), { kind: 'ping', caller: 'core', target: 'window:desktop', payload: 'x' });
  relay.reply(from(desktop), { id: desktop.sent[0].id, ok: true, result: 'pong' });
  assert.equal(await answer, 'pong');
  await assert.rejects(relay.request(from(desktop), { kind: 'ping', caller: 'core', target: 'window:shell', payload: null }), /no such target/);
  await assert.rejects(relay.request(from(desktop), { kind: 'ping', caller: 'core', target: 'window:desktop', payload: null }), /is in this window/);
  // "core" sends only its ping (either window), the command bar's commands and the keyboard's keys (the desktop's); window targets are ping's alone.
  assert.deepEqual(JSON.parse(JSON.stringify(CORE_KINDS)), { ping: null, command: ['desktop'], key: ['desktop'] });
  await assert.rejects(relay.request(from(desktop), { kind: 'call', caller: 'core', target: 'service:location', payload: { method: 'x', args: [] } }), /no caller/);
  await assert.rejects(relay.request(from(desktop), { kind: 'call', caller: 'plugin:finance', target: 'window:background', payload: { method: 'x', args: [] } }), /no such target/);
});

test('the background page\'s import map is index.html\'s, character for character (the page CSP allows it by hash)', () => {
  const fs = require('fs'), path = require('path');
  const map = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8').match(/<script type="importmap">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(map('index.html'));
  assert.equal(map('background.html'), map('index.html'));
  // A panel's own window (step 5), with the same page CSP.
  assert.equal(map('panel.html'), map('index.html'));
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', '..', 'panel.html'), 'utf8').replace(/<script type="importmap">[\s\S]*?<\/script>/, ''), /<script>(?!<)/, 'no other inline script');
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', '..', 'background.html'), 'utf8').replace(/<script type="importmap">[\s\S]*?<\/script>/, ''), /<script>(?!<)/, 'no other inline script');
});

test('a hub\'s operations, only those it has, in their shapes, from those who may', async () => {
  const { relay, desktop, background } = setup();
  const ask = (caller, payload) => relay.request(from(desktop), { kind: 'hub', caller, target: 'hub:location', payload });
  void ask('plugin:weather', { op: 'get', args: { running: true } });
  void ask('service:location', { op: 'publish', args: { value: { lat: 51.5, lon: -0.1, label: 'London' } } });
  void ask('service:location', { op: 'publish', args: { value: null } });
  void ask('service:location', { op: 'forget', args: null });
  assert.deepEqual(background.sent.map(message => `${message.caller} ${message.payload.op}`),
    ['plugin:weather get', 'service:location publish', 'service:location publish', 'service:location forget']);
  for (const [caller, payload, why] of [
    ['plugin:weather', { op: 'publish', args: { value: null } }, 'only the Location service publishes'],
    ['plugin:weather', { op: 'forget', args: null }, 'nor forgets'],
    ['plugin:weather', { op: 'eval', args: null }, 'no such op'],
    ['plugin:weather', { op: '__proto__', args: null }, 'nor that'],
    ['plugin:weather', { op: 'get', args: { running: 'yes' } }, 'running a boolean'],
    ['plugin:weather', { op: 'get', args: { running: true, extra: 1 } }, 'nothing more'],
    ['plugin:weather', { op: 'get', args: { running: true }, more: 1 }, 'nothing beside op and args'],
    ['service:location', { op: 'publish', args: { value: [1, 2] } }, 'a location is an object or null'],
  ]) await assert.rejects(ask(caller, payload), /payload refused/, why);
  await assert.rejects(relay.request(from(desktop), { kind: 'hub', caller: 'plugin:weather', target: 'hub:audio', payload: { op: 'get', args: { running: true } } }), /payload refused/, 'a hub with no ops yet');
  await assert.rejects(relay.request(from(desktop), { kind: 'hub', caller: 'plugin:weather', target: 'plugin:finance', payload: { op: 'get', args: { running: true } } }), /payload refused/, 'only hubs');
});

test('a push: from the hubs\' window only, its topics in their shapes, to every other window', () => {
  const contents = id => ({ id, sent: [], once() {}, isDestroyed: () => false });
  const desktop = contents(1), background = contents(2), panel = contents(3);
  const roles = createWindowRoles({ fromAtmosPage: () => true });
  roles.assign(desktop, { role: ROLE.desktop });
  roles.assign(background, { role: ROLE.background, extensions: [] });
  roles.assign(panel, { role: ROLE.desktop });
  const relay = createFrameRelay({ roles, homeOf: () => null, pushTargets: () => [desktop, background, panel], send: (to, message, how) => to.sent.push([how, message]) });
  assert.equal(relay.push({ sender: background }, { topic: 'hub:location', payload: { lat: 1, lon: 2, label: null, mode: 'manual' } }), 2);
  assert.deepEqual(desktop.sent, [['push', { topic: 'hub:location', payload: { lat: 1, lon: 2, label: null, mode: 'manual' } }]]);
  assert.equal(background.sent.length, 0, 'not back to itself');
  assert.equal(relay.push({ sender: desktop }, { topic: 'hub:location', payload: null }), 0, 'only the hubs\' window pushes');
  assert.equal(relay.push({ sender: background }, { topic: 'everything', payload: null }), 0);
  assert.equal(relay.push({ sender: background }, { topic: 'hub:location', payload: [1] }), 0);
  assert.equal(relay.push({ sender: background }, { topic: 'host:ready', payload: null }), 2);
});

test('4c: a service call goes to the window holding the boot frame that exposed it, as { method, args }', async () => {
  const { relay, desktop, background } = setup();
  const answer = relay.request(from(desktop), { kind: 'call', caller: 'plugin:finance', target: 'service:location', payload: { method: 'snapshot', args: [1, 'a'] } });
  assert.deepEqual(background.sent[0].payload, { method: 'snapshot', args: [1, 'a'] });
  relay.reply(from(background), { id: background.sent[0].id, ok: true, result: { ok: 1 } });
  assert.deepEqual(await answer, { ok: 1 });
  for (const payload of [{ method: '', args: [] }, { method: 'x' }, { method: 'x', args: {} }, { method: 'x', args: [], extra: 1 }, { method: 'x'.repeat(101), args: [] }]) {
    await assert.rejects(relay.request(from(desktop), { kind: 'call', caller: 'plugin:finance', target: 'service:location', payload }), /payload refused/);
  }
  await assert.rejects(relay.request(from(desktop), { kind: 'call', caller: 'plugin:finance', target: 'hub:location', payload: { method: 'get', args: [] } }), /payload refused/, 'a hub is no service');
  await assert.rejects(relay.request(from(background), { kind: 'call', caller: 'plugin:finance', target: 'plugin:finance', payload: { method: 'x', args: [] } }), /may not speak for/, 'the background window speaks only for its own');
});

test('4c: an extension\'s state, its own only, is the desktop window\'s; the Location service alone takes the location kept before', async () => {
  const { relay, desktop, background } = setup();
  const ask = (caller, target, payload) => relay.request(from(background), { kind: 'state', caller, target, payload });
  void ask('service:location', 'service:location', { op: 'get' });
  void ask('service:location', 'service:location', { op: 'set', value: { a: 1 }, tag: 't1' });
  void ask('service:location', 'service:location', { op: 'update', patch: { b: 2 }, tag: null });
  void ask('service:location', 'service:location', { op: 'legacy', namespace: 'location' });
  void ask('service:location', 'service:location', { op: 'take-earlier' });
  void ask('service:location', 'service:location', { op: 'forget-earlier' });
  assert.deepEqual(desktop.sent.map(message => message.payload.op), ['get', 'set', 'update', 'legacy', 'take-earlier', 'forget-earlier']);
  assert.equal(background.sent.length, 0);
  for (const [payload, why] of [
    [{ op: 'set', value: [1] }, 'state is an object'],
    [{ op: 'set', value: { a: 1 }, extra: 1 }, 'nothing more'],
    [{ op: 'update', patch: null }, 'a patch is an object'],
    [{ op: 'legacy', namespace: '../x' }, 'a namespace is a name'],
    [{ op: 'eval' }, 'no such op'],
    [{ op: '__proto__' }, 'nor that'],
  ]) await assert.rejects(ask('service:location', 'service:location', payload), /payload refused/, why);
  await assert.rejects(relay.request(from(desktop), { kind: 'state', caller: 'plugin:finance', target: 'service:location', payload: { op: 'get' } }), /payload refused/, 'another\'s state');
  await assert.rejects(relay.request(from(desktop), { kind: 'state', caller: 'plugin:finance', target: 'plugin:finance', payload: { op: 'take-earlier' } }), /payload refused/, 'only the Location service');
});

test('4c: commands and keys are Core\'s, from the desktop window, to the boot frame\'s window; a panel shown only its own', async () => {
  const { relay, desktop, background } = setup();
  void relay.request(from(desktop), { kind: 'command', caller: 'core', target: 'service:location', payload: { action: 'run', name: 'play', input: { text: '' } } });
  void relay.request(from(desktop), { kind: 'key', caller: 'core', target: 'service:location', payload: { code: 'Space' } });
  assert.deepEqual(background.sent.map(message => message.kind), ['command', 'key']);
  await assert.rejects(relay.request(from(background), { kind: 'command', caller: 'core', target: 'plugin:finance', payload: { action: 'run', name: 'play', input: null } }), /may not speak for core/, 'not from the background window');
  await assert.rejects(relay.request(from(desktop), { kind: 'command', caller: 'plugin:finance', target: 'service:location', payload: { action: 'run', name: 'play', input: null } }), /payload refused/, 'Core\'s only');
  await assert.rejects(relay.request(from(desktop), { kind: 'command', caller: 'core', target: 'service:location', payload: { action: 'eval', name: 'play', input: null } }), /payload refused/);
  await assert.rejects(relay.request(from(desktop), { kind: 'command', caller: 'core', target: 'service:location', payload: { action: 'run', name: '../x', input: null } }), /payload refused/);
  await assert.rejects(relay.request(from(desktop), { kind: 'key', caller: 'core', target: 'service:location', payload: { code: 'Space Bar' } }), /payload refused/);
  void relay.request(from(background), { kind: 'panel', caller: 'service:location', target: 'service:location', payload: { op: 'show' } });
  assert.equal(desktop.sent.at(-1).kind, 'panel');
  await assert.rejects(relay.request(from(desktop), { kind: 'panel', caller: 'plugin:finance', target: 'service:location', payload: { op: 'show' } }), /payload refused/, 'not another\'s panel');
});

test('4c: Now Playing\'s sessions and controls, for the Now Playing service only', async () => {
  const { relay, desktop } = setup();
  const ask = (caller, payload) => relay.request(from(desktop), { kind: 'hub', caller, target: 'hub:now-playing', payload });
  // From the desktop window to itself: refused as in this window, after the shape is checked.
  await assert.rejects(ask('service:now-playing', { op: 'sessions', args: null }), /is in this window/);
  await assert.rejects(ask('service:now-playing', { op: 'control', args: { id: 's1', action: 'toggle', value: null } }), /is in this window/);
  await assert.rejects(ask('plugin:finance', { op: 'sessions', args: null }), /payload refused/, 'the service only');
  await assert.rejects(ask('service:now-playing', { op: 'control', args: { id: 's1', action: 'toggle', value: 'x' } }), /payload refused/);
  await assert.rejects(ask('service:now-playing', { op: 'set', args: {} }), /payload refused/, 'a session set takes its id and the session');
});

test('6c: Now Playing\'s hub is the background window\'s: an extension elsewhere says what it plays there, stamped by the main process, and hears its controls back alone', async () => {
  const contents = id => ({ id, sent: [], once() {}, isDestroyed: () => false, getURL: () => 'atmos-app://local/panel.html' });
  const desktop = contents(1), browser = contents(2), finance = contents(3), background = contents(4);
  const roles = createWindowRoles({ fromAtmosPage: () => true });
  roles.assign(desktop, { role: ROLE.desktop });
  roles.assign(browser, { role: ROLE.panel, extensions: ['plugin:browser'], panel: 'browser' });
  roles.assign(finance, { role: ROLE.panel, extensions: ['plugin:finance'], panel: 'finance' });
  roles.assign(background, { role: ROLE.background, extensions: ['service:now-playing', 'plugin:audio-player'] });
  const invokes = { 'plugin:browser': ['service:now-playing'], 'plugin:finance': [] };
  const relay = createFrameRelay({
    roles, homeOf: (target, kind) => (kind === 'hub' ? background : desktop),
    pushTargets: () => [desktop, browser, finance, background], send: (to, message) => to.sent.push(message),
    mayUse: (caller, service) => (invokes[caller] || []).includes(service),
    callerInfo: caller => ({ name: caller === 'plugin:browser' ? 'Atmos Browser' : caller, community: false }),
  });
  const ask = (sender, caller, payload) => relay.request(from(sender), { kind: 'hub', caller, target: 'hub:now-playing', payload });
  const set = ask(browser, 'plugin:browser', { op: 'set', args: { sessionId: 'tab-3', session: { title: 'A song', playing: true, artwork: 'https://example.com/a.jpg' }, clicked: false } });
  const sent = background.sent.at(-1);
  assert.equal(sent.payload.op, 'set');
  assert.equal(sent.caller, 'plugin:browser', 'stamped with the window\'s own extension');
  assert.deepEqual(sent.info, { name: 'Atmos Browser', community: false }, 'who it is, from the main process');
  relay.reply(from(background), { id: sent.id, ok: true, result: null });
  assert.equal(await set, null);
  await assert.rejects(ask(browser, 'plugin:finance', { op: 'set', args: { sessionId: 'x', session: {} } }), /may not speak for plugin:finance/);
  await assert.rejects(ask(finance, 'plugin:finance', { op: 'set', args: { sessionId: 'x', session: {} } }), /doesn't invoke service:now-playing/, 'only an extension that declares the service');
  await assert.rejects(ask(browser, 'plugin:browser', { op: 'set', args: { sessionId: 'x', session: 'a Blob' } }), /payload refused/);
  await assert.rejects(ask(browser, 'plugin:browser', { op: 'set', args: { sessionId: 'x', session: {}, clicked: 'yes' } }), /payload refused/);
  await assert.rejects(ask(browser, 'plugin:browser', { op: 'sessions', args: null }), /payload refused/, 'every session is the Now Playing service\'s to see');
  const clear = ask(browser, 'plugin:browser', { op: 'clear', args: { sessionId: null } });
  relay.reply(from(background), { id: background.sent.at(-1).id, ok: true, result: null });
  assert.equal(await clear, null);
  // Its controls: from the background window, to the windows that speak for it (the desktop window speaks for all).
  const control = { ref: 'plugin:browser', control: { key: 'tab-3', action: 'toggle', value: null } };
  assert.equal(relay.push({ sender: background }, { topic: 'now-playing:control', payload: control }), 2);
  assert.deepEqual(browser.sent.at(-1), { topic: 'now-playing:control', payload: control });
  assert.equal(finance.sent.length, 0);
  assert.equal(relay.push({ sender: desktop }, { topic: 'now-playing:control', payload: control }), 0, 'the hub\'s to say');
  assert.equal(relay.push({ sender: background }, { topic: 'now-playing:control', payload: { ref: 'plugin:browser', control: 'x' } }), 0);
  // The sessions, for the Now Playing service's widget: only where it has frames.
  assert.equal(relay.push({ sender: background }, { topic: 'hub:now-playing', payload: [{ id: 's', artwork: 'data:image/jpeg;base64,AAAA' }] }), 1);
  assert.equal(desktop.sent.at(-1).topic, 'hub:now-playing');
  assert.equal(relay.push({ sender: desktop }, { topic: 'hub:now-playing', payload: [] }), 0);
});

test('4c: pushes: state from the desktop window to those that speak for it; events both ways; the background window\'s own topics', () => {
  const contents = id => ({ id, sent: [], once() {}, isDestroyed: () => false });
  const desktop = contents(1), background = contents(2), shell = contents(3);
  const roles = createWindowRoles({ fromAtmosPage: () => true });
  roles.assign(desktop, { role: ROLE.desktop });
  roles.assign(background, { role: ROLE.background, extensions: ['service:location'] });
  roles.assign(shell, { role: ROLE.shell, extensions: [] });
  const relay = createFrameRelay({ roles, homeOf: () => null, pushTargets: () => [desktop, background], send: (to, message, how) => to.sent.push([how, message]) });
  assert.equal(relay.push({ sender: desktop }, { topic: 'state', payload: { ref: 'service:location', value: { a: 1 }, tag: 't' } }), 1);
  assert.deepEqual(background.sent.at(-1)[1].payload.value, { a: 1 });
  assert.equal(relay.push({ sender: desktop }, { topic: 'state', payload: { ref: 'plugin:finance', value: { a: 1 }, tag: null } }), 0, 'not to a window that doesn\'t speak for it');
  assert.equal(relay.push({ sender: background }, { topic: 'state', payload: { ref: 'service:location', value: {}, tag: null } }), 0, 'state is the desktop\'s to tell');
  assert.equal(relay.push({ sender: background }, { topic: 'event', payload: { name: 'location:changed', payload: { x: 1 } } }), 1);
  assert.equal(relay.push({ sender: desktop }, { topic: 'event', payload: { name: 'location:pick', payload: null } }), 1);
  assert.equal(relay.push({ sender: desktop }, { topic: 'event', payload: { name: 'now-playing:pick', payload: null } }), 0, 'not to a window that doesn\'t speak for its owner');
  assert.equal(relay.push({ sender: desktop }, { topic: 'event', payload: { name: 'no owner', payload: null } }), 0);
  assert.equal(relay.push({ sender: shell }, { topic: 'event', payload: { name: 'a:b', payload: null } }), 0, 'the shell\'s windows say none');
  assert.equal(relay.push({ sender: desktop }, { topic: 'hub:now-playing', payload: [] }), 0, 'the hub is the background window\'s (6c)');
  assert.equal(relay.push({ sender: desktop }, { topic: 'hub:wallpaper', payload: null }), 1, 'the wallpaper changed: read it again');
  assert.equal(relay.push({ sender: background }, { topic: 'hub:wallpaper', payload: null }), 0);
  assert.equal(relay.push({ sender: desktop }, { topic: 'hub:location', payload: null }), 0, 'the Location hub is the background window\'s');
});

test('step 5: an extension\'s events reach only the windows that speak for it; a panel window says its own', () => {
  const contents = id => ({ id, sent: [], once() {}, isDestroyed: () => false });
  const desktop = contents(1), background = contents(2), finance = contents(3), terminal = contents(4);
  const roles = createWindowRoles({ fromAtmosPage: () => true });
  roles.assign(desktop, { role: ROLE.desktop });
  roles.assign(background, { role: ROLE.background, extensions: ['plugin:finance', 'service:location'] });
  roles.assign(finance, { role: ROLE.panel, extensions: ['plugin:finance'], panel: 'finance' });
  roles.assign(terminal, { role: ROLE.panel, extensions: [], panel: 'terminal' });
  const relay = createFrameRelay({ roles, homeOf: () => null, pushTargets: () => [desktop, background, finance, terminal], send: (to, message, how) => to.sent.push([how, message]) });
  assert.equal(relay.push({ sender: finance }, { topic: 'event', payload: { name: 'finance:e2e', payload: 1 } }), 2, 'the desktop and background windows');
  assert.equal(terminal.sent.length, 0, 'not the Terminal\'s window');
  assert.equal(relay.push({ sender: desktop }, { topic: 'event', payload: { name: 'location:changed', payload: null } }), 1, 'Location\'s only where its frames are');
  assert.equal(relay.push({ sender: desktop }, { topic: 'state', payload: { ref: 'plugin:finance', value: {}, tag: null } }), 2);
  assert.equal(relay.push({ sender: finance }, { topic: 'state', payload: { ref: 'plugin:finance', value: {}, tag: null } }), 0, 'state is the desktop\'s to tell');
});

test('step 6b: an app in its own window (Matrix Chat\'s) sets the wallpaper through the desktop\'s service: an image as base64, up to 32 MB as text', async () => {
  const contents = id => ({ id, sent: [], once() {}, isDestroyed: () => false, getURL: () => 'atmos-app://local/panel.html' });
  const desktop = contents(1), matrix = contents(2);
  const roles = createWindowRoles({ fromAtmosPage: () => true });
  roles.assign(desktop, { role: ROLE.desktop });
  roles.assign(matrix, { role: ROLE.panel, extensions: ['plugin:matrix-chat'], panel: 'matrix-chat' });
  const relay = createFrameRelay({ roles, homeOf: () => desktop, send: (to, message) => to.sent.push(message), mayUse: (caller, service) => caller === 'plugin:matrix-chat' && service === 'service:wallpaper' });
  const ask = (caller, payload) => relay.request(from(matrix), { kind: 'hub', caller, target: 'hub:wallpaper', payload });
  const big = 'A'.repeat(5 * 1024 * 1024);
  const set = ask('plugin:matrix-chat', { op: 'set', args: { name: 'chat-image-background', type: 'image/png', data: big } });
  assert.equal(desktop.sent.at(-1).payload.args.data.length, big.length, 'a few MB of image');
  relay.reply(from(desktop), { id: desktop.sent.at(-1).id, ok: true, result: null });
  assert.equal(await set, null);
  await assert.rejects(ask('plugin:matrix-chat', { op: 'set', args: { name: 'x', type: 'text/html', data: 'AAAA' } }), /payload refused/, 'images only');
  await assert.rejects(ask('plugin:matrix-chat', { op: 'set', args: { name: 'x', type: 'image/png', data: '<svg onload=x>' } }), /payload refused/, 'base64 only');
  await assert.rejects(ask('plugin:browser', { op: 'restore', args: null }), /may not speak for plugin:browser/);
  const restore = ask('plugin:matrix-chat', { op: 'restore', args: null });
  relay.reply(from(desktop), { id: desktop.sent.at(-1).id, ok: true, result: true });
  assert.equal(await restore, true);
  await assert.rejects(ask('plugin:matrix-chat', { op: 'set', args: { name: 'x', type: 'image/png', data: 'A'.repeat(MAX_LARGE) } }), /payload refused/, 'past 32 MB');
  await assert.rejects(relay.request(from(matrix), { kind: 'hub', caller: 'plugin:matrix-chat', target: 'hub:location', payload: { op: 'get', args: { running: true, extra: 'A'.repeat(MAX_PAYLOAD) } } }), /payload refused/, 'other hubs keep 1 MB');
});

test('a service call\'s answer and an event may be large (Finance\'s snapshot, several MB; 8 October: refused past 1 MB, the charts empty); state stays at 1 MB', async () => {
  const { relay, desktop, background } = setup();
  const big = { history: Array.from({ length: 60000 }, (_, i) => ({ t: 1700000000000 + i * 1800000, v: 1800 + i, spot: 1800 + i, perp: 0, currency: 'USD' })) };
  assert.ok(JSON.stringify(big).length > 3 * 1024 * 1024, 'a few MB');
  const answer = relay.request(from(desktop), { kind: 'call', caller: 'plugin:finance', target: 'service:location', payload: { method: 'snapshot', args: [] } });
  assert.equal(relay.reply(from(background), { id: background.sent[0].id, ok: true, result: big }), true);
  assert.equal((await answer).history.length, 60000);
  const tooBig = relay.request(from(desktop), { kind: 'call', caller: 'plugin:finance', target: 'service:location', payload: { method: 'snapshot', args: [] } });
  relay.reply(from(background), { id: background.sent[1].id, ok: true, result: 'x'.repeat(MAX_LARGE + 1) });
  await assert.rejects(tooBig, /reply refused/, 'past 32 MB, still refused');
  await assert.rejects(relay.request(from(background), { kind: 'state', caller: 'service:location', target: 'service:location', payload: { op: 'set', value: { x: 'x'.repeat(MAX_PAYLOAD) } } }), /payload refused/, 'state: 1 MB');
  // An event that large is pushed too.
  const contents = id => ({ id, sent: [], once() {}, isDestroyed: () => false });
  const one = contents(1), two = contents(2);
  const roles = createWindowRoles({ fromAtmosPage: () => true });
  roles.assign(one, { role: ROLE.background, extensions: ['plugin:finance'] });
  roles.assign(two, { role: ROLE.desktop });
  const pusher = createFrameRelay({ roles, homeOf: () => null, pushTargets: () => [one, two], send: (to, message) => to.sent.push(message) });
  assert.equal(pusher.push({ sender: one }, { topic: 'event', payload: { name: 'finance:engine', payload: big } }), 1);
  assert.equal(two.sent[0].payload.payload.history.length, 60000);
});

/**
 * The shell's windows as they run the official extensions: the desktop
 * window; the background window with the boot frames (Finance's, Matrix
 * Chat's, Audio Player's, Now Playing's, Location's); and a window of
 * each app or panel. Each extension's "invokes", "exports" and old
 * namespaces as they ship, checked by the real invoke-authorizer.cjs.
 */
function shipped() {
  const contents = id => ({ id, sent: [], once() {}, isDestroyed: () => false, getURL: () => 'atmos-app://local/panel.html' });
  const desktop = contents(1), background = contents(2), browser = contents(3), music = contents(4), finance = contents(5), weather = contents(6), hearth = contents(7);
  const roles = createWindowRoles({ fromAtmosPage: () => true });
  roles.assign(desktop, { role: ROLE.desktop });
  roles.assign(background, { role: ROLE.background, extensions: ['plugin:finance', 'plugin:matrix-chat', 'plugin:audio-player', 'service:now-playing', 'service:location'] });
  roles.assign(browser, { role: ROLE.panel, extensions: ['plugin:browser'], panel: 'browser' });
  roles.assign(music, { role: ROLE.panel, extensions: ['plugin:audio-player'], panel: 'audio-player' });
  roles.assign(finance, { role: ROLE.panel, extensions: ['plugin:finance'], panel: 'finance' });
  roles.assign(weather, { role: ROLE.panel, extensions: ['plugin:weather'], panel: 'weather' });
  roles.assign(hearth, { role: ROLE.panel, extensions: ['plugin:hearth'], panel: 'hearth' });
  const official = (kind, id, invokes = [], extra = {}) => ({ kind, id, tier: 'first-party', invokes, ...extra });
  const catalog = Object.fromEntries([
    official('plugin', 'browser', ['service:now-playing']),
    official('plugin', 'audio-player', ['service:audio', 'service:media-metadata', 'service:wallpaper', 'service:now-playing'], { exports: {} }),
    official('plugin', 'finance', ['service:charting', 'service:currency', 'service:market-data'], { exports: {}, legacy: ['portfolio-tracker', 'markets', 'watchlist', 'currency'] }),
    official('plugin', 'matrix-chat', ['service:audio', 'service:wallpaper', 'service:fullscreen-viewer'], { exports: {} }),
    official('service', 'now-playing', [], { exports: { methods: { showing: 'official', control: 'official' } } }),
    official('service', 'location', [], { exports: {} }),
    official('plugin', 'weather', ['service:location']),
    { kind: 'plugin', id: 'hearth', tier: 'third-party', invokes: ['service:audio', 'service:now-playing', 'service:wallpaper', 'plugin:matrix-chat'], legacy: ['matrix'] },
  ].map(entry => [`${entry.kind}:${entry.id}`, entry]));
  const stopped = new Set();
  const invokes = createInvokeAuthorizer({
    actsFor: () => true,
    entryOf: ref => catalog[ref] || null,
    isActive: entry => !stopped.has(`${entry.kind}:${entry.id}`),
    trustOf: entry => ({ permissions: { invokes: entry.invokes }, exports: entry.exports }),
  });
  const homes = { 'hub:location': background, 'hub:now-playing': background };
  const relay = createFrameRelay({
    roles,
    homeOf: (target, kind) => homes[target] || (kind === 'state' ? desktop : background),
    pushTargets: () => [desktop, background, browser, music, finance, weather, hearth],
    send: (to, message) => to.sent.push(message),
    mayUse: (caller, service) => (catalog[caller]?.invokes || []).includes(service),
    authorizeCall: invokes.authorizeCall,
    mayReadLegacy: (caller, namespace) => catalog[caller]?.tier === 'first-party' && (catalog[caller].legacy || []).includes(namespace),
  });
  const ask = (sender, kind, caller, target, payload) => relay.request(from(sender), { kind, caller, target, payload });
  return { relay, ask, stopped, desktop, background, browser, music, finance, weather, hearth };
}

test('V5: a call to another extension is only one its window\'s bridge would make: running, declared, and a method shared with it', async () => {
  const { ask, stopped, background, browser, music, finance, hearth } = shipped();
  const call = (sender, caller, target, method) => ask(sender, 'call', caller, target, { method, args: [] });
  // What the official extensions do: each app's window to its own boot frame, and Music's to Now Playing's.
  void call(finance, 'plugin:finance', 'plugin:finance', 'snapshot');
  void call(browser, 'plugin:browser', 'plugin:browser', 'engineSnapshot');
  void call(music, 'plugin:audio-player', 'plugin:audio-player', 'play');
  void call(music, 'plugin:audio-player', 'service:now-playing', 'showing');
  void call(music, 'plugin:audio-player', 'service:now-playing', 'control');
  assert.deepEqual(background.sent.map(message => `${message.caller} ${message.target} ${message.payload.method}`), [
    'plugin:finance plugin:finance snapshot', 'plugin:browser plugin:browser engineSnapshot', 'plugin:audio-player plugin:audio-player play',
    'plugin:audio-player service:now-playing showing', 'plugin:audio-player service:now-playing control',
  ]);
  // A window taken over, past its bridge.
  await assert.rejects(call(browser, 'plugin:browser', 'plugin:matrix-chat', 'matrixSnapshot'), /not permitted to call plugin:matrix-chat/, 'Matrix\'s rooms and recovery key');
  await assert.rejects(call(browser, 'plugin:browser', 'plugin:matrix-chat', 'matrixCall'), /not permitted/);
  await assert.rejects(call(browser, 'plugin:browser', 'plugin:finance', 'snapshot'), /not permitted to call plugin:finance/, 'the whole portfolio');
  await assert.rejects(call(music, 'plugin:audio-player', 'service:now-playing', 'everything'), /doesn't share its 'everything' method with other extensions/);
  await assert.rejects(call(hearth, 'plugin:hearth', 'service:now-playing', 'showing'), /doesn't share its 'showing' method with community extensions/, 'Now Playing shares with official extensions only');
  await assert.rejects(call(hearth, 'plugin:hearth', 'plugin:matrix-chat', 'matrixSnapshot'), /doesn't share its 'matrixSnapshot' method with community/, 'declared, but Matrix shares nothing');
  await assert.rejects(call(browser, 'plugin:finance', 'plugin:matrix-chat', 'matrixSnapshot'), /may not speak for plugin:finance/);
  stopped.add('plugin:audio-player');
  await assert.rejects(call(music, 'plugin:audio-player', 'service:now-playing', 'showing'), /plugin:audio-player is not running/);
  assert.equal(background.sent.length, 5, 'none of these sent');
});

test('V5: the location is read only by an extension that declares the Location service, and goes only where one is', async () => {
  const { relay, ask, desktop, background, browser, music, finance, weather, hearth } = shipped();
  const get = (sender, caller) => ask(sender, 'hub', caller, 'hub:location', { op: 'get', args: { running: true } });
  void get(weather, 'plugin:weather');
  void get(desktop, 'service:location');
  assert.deepEqual(background.sent.map(message => message.caller), ['plugin:weather', 'service:location'], 'the Location service may ask too');
  await assert.rejects(get(browser, 'plugin:browser'), /plugin:browser doesn't invoke service:location/);
  await assert.rejects(get(hearth, 'plugin:hearth'), /doesn't invoke service:location/);
  // Where you are, from the hub: the desktop window (every extension), and Weather's.
  assert.equal(relay.push(from(background), { topic: 'hub:location', payload: { lat: 51.5, lon: -0.1, label: 'London', mode: 'manual' } }), 2);
  assert.equal(desktop.sent.at(-1).topic, 'hub:location');
  assert.equal(weather.sent.at(-1).topic, 'hub:location');
  for (const other of [browser, music, finance, hearth]) assert.equal(other.sent.length, 0);
  // That it (re)started still goes to every window.
  assert.equal(relay.push(from(background), { topic: 'host:ready', payload: null }), 6);
});

test('V5: what Atmos\'s page saved before is read only by an official extension, for the namespaces it declares', async () => {
  const { ask, desktop, background, browser, finance, hearth } = shipped();
  const legacy = (sender, caller, namespace) => ask(sender, 'state', caller, caller, { op: 'legacy', namespace });
  void legacy(background, 'plugin:finance', 'portfolio-tracker');
  void legacy(finance, 'plugin:finance', 'watchlist');
  assert.deepEqual(desktop.sent.map(message => message.payload.namespace), ['portfolio-tracker', 'watchlist']);
  await assert.rejects(legacy(finance, 'plugin:finance', 'matrix'), /plugin:finance may not read 'matrix'/, 'one it doesn\'t declare');
  await assert.rejects(legacy(browser, 'plugin:browser', 'portfolio-tracker'), /may not read/, 'another\'s');
  await assert.rejects(legacy(hearth, 'plugin:hearth', 'matrix'), /may not read/, 'a community extension, whatever it declares');
  assert.equal(desktop.sent.length, 2);
  // Its own state as before.
  void ask(hearth, 'state', 'plugin:hearth', 'plugin:hearth', { op: 'get' });
  assert.equal(desktop.sent.at(-1).payload.op, 'get');
});

test('V5: an extension\'s event comes only from a window that speaks for it', () => {
  const { relay, desktop, background, browser, music, finance } = shipped();
  const event = (sender, name) => relay.push(from(sender), { topic: 'event', payload: { name, payload: { forged: false } } });
  // Each window says its own: Finance's engine from the background window, Music's album from its window.
  assert.equal(event(background, 'finance:engine'), 2, 'the desktop window, and Finance\'s');
  assert.equal(finance.sent.at(-1).payload.name, 'finance:engine');
  assert.equal(event(music, 'audio-player:album-selected'), 2, 'the desktop and background windows');
  assert.equal(event(desktop, 'now-playing:pick'), 1, 'the desktop window speaks for every extension');
  // A window taken over, saying another's.
  const before = [desktop, background, browser, music, finance].map(item => item.sent.length);
  assert.equal(event(browser, 'finance:engine'), 0, 'Finance\'s numbers from Browser\'s window');
  assert.equal(event(browser, 'FINANCE:engine'), 0);
  assert.equal(event(music, 'now-playing:pick'), 0);
  assert.equal(event(background, 'browser:engine-change'), 0, 'the background window speaks for its boot frames only');
  assert.deepEqual([desktop, background, browser, music, finance].map(item => item.sent.length), before);
});
