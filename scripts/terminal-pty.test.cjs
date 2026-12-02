'use strict';
// node-pty (the Terminal panel's) is the tree's one native module. It comes
// only through packages/terminal-pty, an optional dependency (a wrapper left
// from when a Windows build had to skip it), and Atmos loads it lazily, when
// a terminal opens.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const repo = path.join(__dirname, '..');
const pkg = require('../package.json');
const lock = require('../package-lock.json');

test('node-pty only through a Linux-only optional package', () => {
  assert.equal(pkg.dependencies['node-pty'], undefined, 'never a dependency of its own');
  assert.equal((pkg.optionalDependencies || {})['node-pty'], undefined);
  assert.equal(pkg.optionalDependencies['atmos-terminal-pty'], 'file:packages/terminal-pty');
  const wrapper = require('../packages/terminal-pty/package.json');
  assert.deepEqual(wrapper.os, ['linux']);
  assert.ok(wrapper.dependencies['node-pty']);
  // The lockfile, which npm ci follows, says the same.
  assert.deepEqual(lock.packages['packages/terminal-pty'].os, ['linux']);
  assert.equal(lock.packages['node_modules/atmos-terminal-pty'].link, true);
  assert.equal(lock.packages['node_modules/node-pty'].optional, true);
  assert.equal(lock.packages[''].optionalDependencies['atmos-terminal-pty'], 'file:packages/terminal-pty');
  // Nothing else in the tree is native (has a build step npm would run).
  const native = Object.entries(lock.packages).filter(([, entry]) => entry.hasInstallScript && !entry.dev).map(([name]) => name);
  assert.deepEqual(native, ['node_modules/node-pty']);
});

test('Atmos loads it through the wrapper, in one place', () => {
  const main = fs.readFileSync(path.join(repo, 'core', 'main.js'), 'utf8');
  assert.doesNotMatch(main, /require\('node-pty'\)/, 'through the wrapper only');
  assert.equal([...main.matchAll(/require\('atmos-terminal-pty'\)/g)].length, 1);
});
