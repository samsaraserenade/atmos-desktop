'use strict';
// node-pty (the Terminal's) is the tree's one native module, and Atmos loads
// it lazily, when a terminal opens.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const lock = require('../../package-lock.json');

test('node-pty is the one native module', () => {
  const native = Object.entries(lock.packages).filter(([, entry]) => entry.hasInstallScript && !entry.dev).map(([name]) => name);
  assert.deepEqual(native, ['node_modules/node-pty']);
});

test('Atmos loads it in one place', () => {
  const main = ['main.js', 'system/terminal/terminal-main.cjs'].map(file => fs.readFileSync(path.join(__dirname, '..', '..', 'core', file), 'utf8')).join('\n');
  assert.equal([...main.matchAll(/require\('node-pty'\)/g)].length, 1);
});
