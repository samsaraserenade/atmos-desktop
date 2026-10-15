'use strict';
// node-pty (the Terminal panel's, Linux only) can't break the Windows build:
// it comes only through packages/terminal-pty, an optional dependency marked
// "os": ["linux"], so npm installs neither on Windows and electron-builder
// finds nothing there to compile; the Windows installer leaves both out
// anyway; and Atmos loads it only on Linux, when a terminal opens.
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

test('the Windows installer leaves it out, and Atmos loads it only on Linux', () => {
  for (const name of ['atmos-terminal-pty', 'node-pty', 'node-addon-api']) {
    assert.ok(pkg.build.win.files.includes(`!node_modules/${name}\${/*}`), name);
  }
  const main = fs.readFileSync(path.join(repo, 'core', 'main.js'), 'utf8');
  assert.doesNotMatch(main, /require\('node-pty'\)/, 'through the wrapper only');
  const requires = [...main.matchAll(/require\('atmos-terminal-pty'\)/g)];
  assert.equal(requires.length, 1);
  const before = main.slice(Math.max(0, requires[0].index - 400), requires[0].index);
  assert.match(before, /process\.platform !== 'linux'\) throw/, 'behind the Linux check, when a terminal opens');
  assert.match(fs.readFileSync(path.join(repo, 'core', 'preload.js'), 'utf8'), /terminal: process\.platform === 'linux' \?/);
});
