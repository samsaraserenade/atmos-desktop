'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createInvokeAuthorizer } = require('./invoke-authorizer.cjs');

// A small catalog: Finance (official) and Audio Player (official) and a
// community plugin, with what each declares and shares.
function setup(overrides = {}) {
  const entries = {
    'plugin:finance': { kind: 'plugin', id: 'finance', access: 'full' },
    'service:media-metadata': { kind: 'service', id: 'media-metadata', access: 'full' },
    'service:no-exports': { kind: 'service', id: 'no-exports', access: 'full' },
    'plugin:weather': { kind: 'plugin', id: 'weather', access: 'sandboxed' },
    'plugin:stopped': { kind: 'plugin', id: 'stopped', access: 'sandboxed' },
  };
  const trust = {
    'plugin:finance': { permissions: { invokes: ['service:media-metadata', 'service:no-exports'] } },
    'service:media-metadata': { permissions: { invokes: [] }, exports: { ipc: { 'read-tags': 'all', 'write-tags': 'official' }, methods: { cover: 'all', tags: 'official' } } },
    'service:no-exports': { permissions: { invokes: [] } },
    'plugin:weather': { permissions: { invokes: ['service:media-metadata', 'service:no-exports'] } },
    'plugin:stopped': { permissions: { invokes: ['service:media-metadata'] } },
    ...overrides.trust,
  };
  const pageEvent = { fromPage: true };
  const authorizer = createInvokeAuthorizer({
    // A window of Atmos's page; `only` narrows the plugins it may speak for
    // (window-roles.cjs: a panel window, its own plugin).
    actsFor: (event, ref) => event?.fromPage === true && (!event.only || event.only.includes(ref)),
    entryOf: ref => entries[ref] || null,
    isActive: entry => entry.id !== 'stopped',
    trustOf: entry => trust[`${entry.kind}:${entry.id}`] || null,
  });
  return { ...authorizer, entries, pageEvent };
}

const media = name => ({ kind: 'service', id: 'media-metadata', name });

test('only the Atmos page may call, never a frame or a web page', () => {
  const { authorize } = setup();
  assert.equal(authorize({ fromPage: false }, 'plugin:finance', media('read-tags')), 'Not allowed');
  assert.equal(authorize(null, 'plugin:finance', media('read-tags')), 'Not allowed');
  assert.equal(authorize(undefined, 'plugin:finance', media('read-tags')), 'Not allowed');
});

test('a window speaks only for the plugins its role allows (a panel window: its own)', () => {
  const { authorize } = setup();
  const financeWindow = { fromPage: true, only: ['plugin:finance'] };
  assert.equal(authorize(financeWindow, 'plugin:finance', media('read-tags')), null);
  assert.equal(authorize(financeWindow, 'plugin:weather', media('read-tags')), 'Not allowed', 'can\'t pass for another plugin');
  assert.equal(authorize(financeWindow, 'service:media-metadata', media('anything')), 'Not allowed', 'nor for the target itself');
});

test('the caller must be named, as a string stamped by Core’s bridge', () => {
  const { authorize, pageEvent } = setup();
  for (const caller of [undefined, null, 42, { toString: () => 'plugin:finance' }, ['plugin:finance']]) {
    assert.equal(authorize(pageEvent, caller, media('read-tags')), 'Not allowed', String(caller));
  }
});

test('a plugin may always call its own handlers', () => {
  const { authorize, pageEvent } = setup();
  assert.equal(authorize(pageEvent, 'service:media-metadata', media('anything')), null);
});

test('an unknown or stopped caller is refused', () => {
  const { authorize, pageEvent } = setup();
  assert.match(authorize(pageEvent, 'plugin:nobody', media('read-tags')), /not running/);
  assert.match(authorize(pageEvent, 'plugin:stopped', media('read-tags')), /not running/);
  assert.match(authorize(pageEvent, 'theme:finance', media('read-tags')), /not running/);
  assert.match(authorize(pageEvent, '', media('read-tags')), /not running/);
});

test('a target the caller didn’t declare in "invokes" is refused', () => {
  const { authorize, pageEvent } = setup();
  assert.match(authorize(pageEvent, 'plugin:finance', { kind: 'plugin', id: 'weather', name: 'x' }), /not permitted to invoke plugin:weather/);
  // A declared id of the other kind is not the same plugin.
  assert.match(authorize(pageEvent, 'plugin:finance', { kind: 'plugin', id: 'media-metadata', name: 'read-tags' }), /not permitted/);
});

test('a handler shared with everyone reaches community plugins; one shared with official ones doesn’t', () => {
  const { authorize, pageEvent } = setup();
  assert.equal(authorize(pageEvent, 'plugin:finance', media('read-tags')), null);
  assert.equal(authorize(pageEvent, 'plugin:finance', media('write-tags')), null);
  assert.equal(authorize(pageEvent, 'plugin:weather', media('read-tags')), null);
  assert.match(authorize(pageEvent, 'plugin:weather', media('write-tags')), /doesn't share its 'write-tags' handler with sandboxed plugins/);
  assert.match(authorize(pageEvent, 'plugin:finance', media('delete-everything')), /doesn't share its 'delete-everything' handler with other plugins/);
});

test('with no "exports" block: everything to official plugins, nothing to community ones', () => {
  const { authorize, pageEvent } = setup();
  const target = { kind: 'service', id: 'no-exports', name: 'anything' };
  assert.equal(authorize(pageEvent, 'plugin:finance', target), null);
  assert.match(authorize(pageEvent, 'plugin:weather', target), /sandboxed/);
});

test('a malformed "exports" block shares nothing, and a missing trust record grants nothing', () => {
  const { authorize, pageEvent } = setup({ trust: { 'service:media-metadata': { permissions: {}, exports: { ipc: { 'read-tags': 'everyone' } } } } });
  assert.match(authorize(pageEvent, 'plugin:finance', media('read-tags')), /doesn't share/);
  const bare = setup({ trust: { 'plugin:finance': null } });
  assert.match(bare.authorize(bare.pageEvent, 'plugin:finance', media('read-tags')), /not permitted/);
});

test('a handler name that only looks like a wildcard is just a name', () => {
  const { authorize, pageEvent } = setup();
  assert.match(authorize(pageEvent, 'plugin:weather', media('*')), /doesn't share/);
});

test('reachOf: what one plugin may use of another', () => {
  const { reachOf, entries } = setup();
  assert.deepEqual(reachOf(entries['plugin:weather'], 'service:media-metadata'), { ipc: ['read-tags'], events: [], methods: ['cover'], config: [] });
  assert.deepEqual(reachOf(entries['plugin:finance'], 'service:media-metadata'), { ipc: ['read-tags', 'write-tags'], events: [], methods: ['cover', 'tags'], config: [] });
  assert.deepEqual(reachOf(entries['plugin:finance'], 'service:no-exports'), { ipc: ['*'], events: ['*'], methods: ['*'], config: [] });
  assert.deepEqual(reachOf(entries['plugin:finance'], 'service:missing'), { ipc: [], events: [], methods: [], config: [] });
  assert.equal(reachOf(entries['plugin:finance'], 'plugin:finance'), null);
});

test('the target needn\u2019t be running for the check to pass (extension-host finds no handler then)', () => {
  const { authorize, pageEvent } = setup();
  assert.equal(authorize(pageEvent, 'plugin:weather', { kind: 'plugin', id: 'stopped', name: 'x' }), 'plugin:weather is not permitted to invoke plugin:stopped');
  const declared = setup({ trust: { 'plugin:weather': { permissions: { invokes: ['plugin:stopped'] } }, 'plugin:stopped': { permissions: { invokes: [] }, exports: { ipc: { x: 'all' } } } } });
  assert.equal(declared.authorize(declared.pageEvent, 'plugin:weather', { kind: 'plugin', id: 'stopped', name: 'x' }), null);
});

test('authorizeCall: a method another plugin exposed, through the relay, as its window\u2019s bridge checks it', () => {
  const { authorizeCall } = setup();
  // Its own, always (an app's window calling its boot frame).
  assert.equal(authorizeCall('plugin:finance', 'plugin:finance', 'snapshot'), null);
  assert.equal(authorizeCall('plugin:stopped', 'plugin:stopped', 'x'), null, 'as for its own handlers');
  // Another's: declared, and shared with the caller's access.
  assert.equal(authorizeCall('plugin:finance', 'service:media-metadata', 'tags'), null);
  assert.equal(authorizeCall('plugin:weather', 'service:media-metadata', 'cover'), null);
  assert.match(authorizeCall('plugin:weather', 'service:media-metadata', 'tags'), /doesn't share its 'tags' method with sandboxed plugins/);
  assert.match(authorizeCall('plugin:finance', 'service:media-metadata', 'read-tags'), /doesn't share its 'read-tags' method with other/, 'a handler is not a method');
  assert.equal(authorizeCall('plugin:finance', 'service:no-exports', 'anything'), null, 'no "exports": everything, to official plugins');
  assert.match(authorizeCall('plugin:weather', 'service:no-exports', 'anything'), /sandboxed/);
  assert.match(authorizeCall('plugin:weather', 'plugin:finance', 'snapshot'), /plugin:weather is not permitted to call plugin:finance/);
  assert.match(authorizeCall('plugin:stopped', 'service:media-metadata', 'cover'), /not running/);
  assert.match(authorizeCall('plugin:nobody', 'service:media-metadata', 'cover'), /not running/);
  for (const [caller, target, method] of [[null, 'plugin:finance', 'x'], ['plugin:finance', null, 'x'], ['plugin:weather', 'service:media-metadata', { toString: () => 'cover' }]]) {
    assert.equal(authorizeCall(caller, target, method), 'Not allowed');
  }
});
