'use strict';
// One word for all of them: "plugin:location" is written, and what Atmos keeps under "service:location" is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const { keptRef, refOfId } = require('./plugin-refs.mjs');
const { normalizePermissions, permissionsAdded } = require('../plugins/extension-permissions.cjs');
const { normalizeDependencies, resolveDependencies } = require('../plugins/extension-dependencies.cjs');

test('the services there were are found by either name; anything else is what it says', () => {
  assert.equal(keptRef('plugin:location'), 'service:location');
  assert.equal(keptRef('service:location'), 'service:location');
  assert.equal(keptRef('plugin:weather'), 'plugin:weather');
  assert.equal(keptRef('service:someones'), 'service:someones');
  assert.equal(keptRef('plugin:currency'), 'plugin:currency', 'free for a plugin of that name');
  assert.equal(keptRef(undefined), undefined);
  assert.deepEqual(['location', 'currency', 'weather'].map(refOfId), ['service:location', 'service:currency', 'plugin:weather']);
});

test('permissions: the new name asks for the same, so an update to it asks for nothing new', () => {
  const [before, now] = ['service:location', 'plugin:location'].map(name => ({ invokes: [name] }));
  assert.deepEqual(normalizePermissions(now), normalizePermissions(before));
  assert.deepEqual(normalizePermissions({ invokes: ['service:location', 'plugin:location'] }).invokes, ['service:location']);
  assert.deepEqual(Object.keys(permissionsAdded(normalizePermissions(before), normalizePermissions(now)) || {}), []);
});

test('dependencies: "plugin:location", "location" and "service:location" are one; another plugin by its id alone', () => {
  const list = names => normalizeDependencies({ dependencies: Object.fromEntries(names.map(name => [name, '^1.0.0'])) }).list.map(dep => dep.ref);
  assert.deepEqual(list(['plugin:location', 'location', 'service:location', 'notes', 'plugin:notes', 'market-data']),
    ['service:location', 'service:location', 'service:location', 'plugin:notes', 'plugin:notes', 'service:market-data']);
  const entries = [
    { kind: 'service', id: 'location', manifest: { version: '1.0.3' } },
    { kind: 'plugin', id: 'notes', manifest: { version: '1.2.0' } },
    { kind: 'plugin', id: 'sky', manifest: { dependencies: { 'plugin:location': '^1.0.0', notes: '^1.0.0' } } },
  ];
  assert.deepEqual(resolveDependencies(entries, () => true).get('plugin:sky'), { ok: true, problems: [], optionalMissing: [] });
});
