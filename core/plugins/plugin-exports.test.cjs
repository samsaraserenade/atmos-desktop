'use strict';
// What plugins share with each other ("exports" in extension.json).
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeExports, exportDetails, describeExports, sharingRisk, levelAllows, reachOf, describePermissions } = require('./plugin-permissions.cjs');

test('exports: missing shares nothing; names map to "full" or "all" ("official", its old name, still read)', () => {
  assert.deepEqual(normalizeExports(undefined), { ipc: {}, events: {}, methods: {}, config: {} });
  assert.deepEqual(normalizeExports({ ipc: { 'read-tags': 'full' }, methods: { greet: 'all' } }).ipc, { 'read-tags': 'full' });
  assert.throws(() => normalizeExports([]), /must be an object/);
  assert.throws(() => normalizeExports({ files: {} }), /unknown exports "files"/);
  assert.throws(() => normalizeExports({ ipc: ['read'] }), /exports\.ipc must be an object/);
  assert.throws(() => normalizeExports({ ipc: { read: true } }), /must be "full", "all" or \{/);
  assert.throws(() => normalizeExports({ ipc: { read: 'everyone' } }), /must be "full" or "all"/);
  assert.throws(() => normalizeExports({ ipc: { '../x': 'all' } }), /invalid name/);
});

test('exports: a name may say what it gives ({ with, description }), which only Settings uses', () => {
  const block = {
    methods: { palette: { with: 'all', description: '  The sky\'s   colours now,\nwithout your location ' }, paint: 'full' },
    events: { sky: { with: 'full' } },
  };
  assert.deepEqual(normalizeExports(block), { ipc: {}, events: { sky: 'full' }, methods: { palette: 'all', paint: 'full' }, config: {} });
  assert.equal(exportDetails(block).methods.palette.description, 'The sky\'s colours now, without your location');
  assert.equal(exportDetails(block).events.sky.description, null);
  assert.throws(() => normalizeExports({ methods: { a: { with: 'all', desc: 'x' } } }), /unknown "desc"/);
  assert.throws(() => normalizeExports({ methods: { a: { description: 'x' } } }), /\.with must be/);
  assert.throws(() => normalizeExports({ methods: { a: { with: 'all', description: '' } } }), /1–200 characters/);
  assert.throws(() => normalizeExports({ methods: { a: { with: 'all', description: 'x'.repeat(201) } } }), /1–200 characters/);
  // Reach is decided by the level alone.
  const target = { kind: 'plugin', id: 'skyloom', exports: block };
  assert.deepEqual(reachOf({ kind: 'plugin', id: 'other', access: 'sandboxed', invokes: ['plugin:skyloom'] }, target).methods, ['palette']);
});

test('exports: its own card says what it shares, with whom and what for', () => {
  assert.equal(describeExports(undefined), null);
  assert.deepEqual(describeExports({}), []);
  assert.deepEqual(describeExports({
    methods: { snapshot: { with: 'all', description: 'The sky now' }, paint: 'full' },
    events: { sky: 'all' },
    ipc: { 'read-tags': 'full' },
  }), [
    'Any plugin can call snapshot(): The sky now',
    'Any plugin can hear its sky events',
    'Plugins with full access can call paint()',
    'Plugins with full access can use its read-tags handler',
  ]);
  assert.deepEqual(describeExports({ ipc: { b: 'full', a: 'full', c: { with: 'full', description: 'The rest' } }, methods: { y: 'all', x: 'all' } }), [
    'Any plugin can call x(), y()',
    'Plugins with full access can use its handlers a, b',
    'Plugins with full access can use its c handler: The rest',
  ]);
});

test('exports: holding something sensitive and sharing with every plugin is flagged', () => {
  const shares = { methods: { snapshot: 'all' }, events: { sky: 'all' } };
  assert.equal(sharingRisk({ invokes: ['service:location'] }, shares),
    'It can know your location, and shares sky events and snapshot() with any plugin, so what it shares could pass that on.');
  assert.match(sharingRisk({ browser: ['media', 'clipboard-read'] }, { methods: { a: 'all' } }), /^It can read the clipboard and use your camera or microphone, and shares a\(\)/);
  // Nothing sensitive, shared with official plugins only, or nothing shared: no flag.
  assert.equal(sharingRisk({ network: ['api.example.com'] }, shares), null);
  assert.equal(sharingRisk({ invokes: ['service:location'] }, { methods: { snapshot: 'full' } }), null);
  assert.equal(sharingRisk({ invokes: ['service:location'] }, undefined), null);
  assert.equal(sharingRisk({ invokes: ['service:location'] }, { methods: 'bad' }), null);
});

test('exports: "full" reaches system and full-access plugins, "all" sandboxed ones too', () => {
  assert.equal(levelAllows('full', 'system'), true);
  assert.equal(levelAllows('full', 'full'), true);
  assert.equal(levelAllows('full', 'sandboxed'), false);
  assert.equal(levelAllows('all', 'sandboxed'), true);
  assert.equal(levelAllows(undefined, 'full'), false);
});

test('reach: own plugin everything, undeclared nothing, declared what is shared with its access', () => {
  const target = {
    kind: 'service', id: 'media-metadata',
    exports: { ipc: { 'read-file-bytes': 'full', 'read-tags': 'all' }, events: { changed: 'all' } },
  };
  const own = { kind: 'service', id: 'media-metadata', access: 'full', invokes: [] };
  assert.equal(reachOf(own, target), null);

  const official = { kind: 'plugin', id: 'audio-player', access: 'full', invokes: ['service:media-metadata'] };
  assert.deepEqual(reachOf(official, target), { ipc: ['read-file-bytes', 'read-tags'], events: ['changed'], methods: [], config: [] });

  const community = { kind: 'plugin', id: 'hello', access: 'sandboxed', invokes: ['service:media-metadata'] };
  assert.deepEqual(reachOf(community, target), { ipc: ['read-tags'], events: ['changed'], methods: [], config: [] });

  const undeclared = { kind: 'plugin', id: 'hello', access: 'full', invokes: [] };
  assert.deepEqual(reachOf(undeclared, target), { ipc: [], events: [], methods: [], config: [] });

  const malformed = { ...target, exports: { ipc: { read: 'everyone' } } };
  assert.deepEqual(reachOf(official, malformed), { ipc: [], events: [], methods: [], config: [] });
});

test('the approval text says a plugin uses what others share, not that it can call them', () => {
  assert.ok(describePermissions({ invokes: ['service:media-metadata'] }).includes('Use what media-metadata shares with other plugins'));
});

test('reach: an official plugin with no "exports" yet shares everything with official ones, nothing with community ones', () => {
  const { reaches } = require('./plugin-permissions.cjs');
  const legacy = { kind: 'service', id: 'market-data', exports: undefined };
  const finance = { kind: 'plugin', id: 'finance', access: 'full', invokes: ['service:market-data'] };
  const community = { kind: 'plugin', id: 'hello', access: 'sandboxed', invokes: ['service:market-data'] };
  const all = reachOf(finance, legacy);
  assert.deepEqual(all.ipc, ['*']);
  assert.equal(reaches(all.ipc, 'subscribe'), true);
  assert.deepEqual(reachOf(community, legacy), { ipc: [], events: [], methods: [], config: [] });
  // An empty block is a choice: nothing shared, even with official plugins.
  assert.deepEqual(reachOf(finance, { ...legacy, exports: {} }).ipc, []);
  assert.equal(reaches([], 'subscribe'), false);
});

test('exports.config: values others may read, said in plain words; a plugin with no "exports" shares none, even with full access', () => {
  const teams = { kind: 'plugin', id: 'teams', exports: { config: { teams: 'all', key: 'full' } } };
  const reader = access => ({ kind: 'plugin', id: 'scores', access, invokes: ['plugin:teams'] });
  assert.deepEqual(reachOf(reader('sandboxed'), teams).config, ['teams']);
  assert.deepEqual(reachOf(reader('full'), teams).config, ['key', 'teams']);
  assert.deepEqual(reachOf(reader('full'), { kind: 'plugin', id: 'teams' }).config, []);
  assert.deepEqual(describeExports(teams.exports), ['Any plugin can read its saved teams', 'Plugins with full access can read its saved key']);
});
