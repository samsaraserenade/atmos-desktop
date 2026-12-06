'use strict';
// What an extension may do comes from what it declares (core/js/sdk/
// extension-access.mjs), and every gate asks that one rule, so they give the
// same answer.
const test = require('node:test');
const assert = require('node:assert/strict');
const { installProblem } = require('./extension-trust.cjs');
const { ACCESS_LEVELS: CATALOG_LEVELS } = require('./extension-catalog.cjs');
const rule = require('../sdk/extension-access.mjs');

test('the rule: the catalog\'s levels; anything else is held to its sandbox', () => {
  assert.deepEqual([...rule.ACCESS_LEVELS], [...CATALOG_LEVELS]);
  assert.deepEqual(CATALOG_LEVELS.filter(rule.isSandboxed), ['sandboxed']);
  for (const access of [undefined, null, '', 'community', 'System']) {
    assert.equal(rule.isSandboxed(access), true, String(access));
  }
});

test('full access is what an extension declares, never who made it', () => {
  const full = options => rule.declaresFullAccess({ kind: 'plugin', id: 'x', ...options });
  assert.equal(full({ manifest: {} }), false, 'the default is the sandbox');
  assert.equal(full({ manifest: { permissions: { network: ['a.example'], browser: ['midi'], invokes: ['service:x'], overlay: true } } }), false, 'what its frames can be held to');
  assert.equal(full({ manifest: {}, hasMain: true }), true, 'main-process code');
  assert.equal(full({ manifest: { library: true } }), true, 'a library runs inside whatever imports it');
  for (const permissions of [{ node: ['fs'] }, { electron: ['app'] }, { ipc: true }, { provides: ['x'] }, { web: true }]) {
    assert.equal(full({ manifest: { permissions } }), true, JSON.stringify(permissions));
  }
  for (const permissions of [{ node: [] }, { ipc: false }, { web: false }]) {
    assert.equal(full({ manifest: { permissions } }), false, `asks for nothing: ${JSON.stringify(permissions)}`);
  }
  assert.equal(rule.declaresFullAccess({ kind: 'service', id: 'location', manifest: {} }), true, 'what Core gives by id');
  assert.equal(rule.declaresFullAccess({ kind: 'plugin', id: 'location', manifest: {} }), false, 'only that service');
  assert.equal(full({ manifest: { publisher: 'atmos', tier: 'first-party', isolation: 'origin' } }), false, 'nothing it says about itself');
  assert.equal(full({ manifest: { invalid: true, library: true } }), false, 'an extension.json that can\'t be read');
  // What can never be approved is only what can't be read.
  assert.match(installProblem({ manifest: null }), /no extension\.json/);
  assert.match(installProblem({ manifest: { invalid: true, error: 'x' } }), /invalid/);
  assert.match(installProblem({ manifest: { permissions: { network: 'nope' } } }), /permissions are invalid/);
  assert.equal(installProblem({ manifest: { permissions: { ipc: true, web: true } } }), null);
});

test('why it has full access; and full access only to show web pages, said as that', () => {
  const reasons = options => rule.fullAccessReasons({ kind: 'plugin', id: 'x', ...options });
  assert.deepEqual(reasons({ manifest: {} }), []);
  assert.deepEqual(reasons({ manifest: { permissions: { web: true } } }), ['web']);
  assert.deepEqual(reasons({ manifest: { library: true, permissions: { node: ['fs'], web: true } }, hasMain: true }), ['main', 'library', 'node', 'web']);
  assert.deepEqual(rule.fullAccessReasons({ kind: 'service', id: 'location', manifest: { invalid: true } }), ['provider']);
  const webOnly = (manifest, hasMain = false) => rule.fullAccessForWebOnly({ kind: 'plugin', id: 'x', manifest, hasMain });
  // Atmos Browser's shape: web pages, its frames in an origin of their own.
  assert.equal(webOnly({ isolation: 'origin', permissions: { web: true, network: ['a.example'], invokes: ['service:x'] } }), true);
  assert.equal(webOnly({ permissions: { web: true } }), false, 'frames in the shared origin can read the others\' storage');
  assert.equal(webOnly({ isolation: 'origin', permissions: { web: true } }, true), false, 'main-process code');
  assert.equal(webOnly({ isolation: 'origin', permissions: { web: true, ipc: true } }), false, 'another reason');
  assert.equal(webOnly({ isolation: 'origin', library: true, permissions: { web: true } }), false, 'a library');
  assert.equal(webOnly({ isolation: 'origin', legacyStorage: { state: ['x'] }, permissions: { web: true } }), false, 'reads what the Atmos page kept');
  assert.equal(webOnly({ isolation: 'origin', permissions: {} }), false, 'sandboxed: not full access at all');
});
