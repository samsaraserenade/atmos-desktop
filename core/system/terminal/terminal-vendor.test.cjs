'use strict';
// xterm.js as the Atmos page loads it (core/system/terminal/xterm) is the version
// installed (@xterm/xterm, @xterm/addon-fit), copied whole: after updating
// either, `npm run vendor:xterm`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const repo = path.join(__dirname, '..', '..', '..');
const { FILES, OUT } = require(path.join(repo, 'scripts', 'build', 'vendor-xterm.cjs'));
const installed = fs.existsSync(path.join(repo, 'node_modules', '@xterm', 'xterm', 'package.json'));

test('the vendored xterm.js is the installed one', { skip: !installed && 'xterm.js not installed (npm install)' }, () => {
  for (const [from, to] of FILES) {
    const source = fs.readFileSync(path.join(repo, 'node_modules', from), 'utf8').replace(/\n\/\/# sourceMappingURL=\S+\s*$/, '\n');
    assert.equal(fs.readFileSync(path.join(OUT, to), 'utf8'), source, `${to}: run npm run vendor:xterm`);
  }
  const version = name => require(path.join(repo, 'node_modules', name, 'package.json')).version;
  assert.equal(fs.readFileSync(path.join(OUT, 'VERSION'), 'utf8'), `@xterm/xterm ${version('@xterm/xterm')}\n@xterm/addon-fit ${version('@xterm/addon-fit')}\n`);
});

test('the page can load it: no workers, WebAssembly or string-compiled code (the page\'s CSP has none)', () => {
  for (const file of ['xterm.mjs', 'addon-fit.mjs']) {
    assert.doesNotMatch(fs.readFileSync(path.join(OUT, file), 'utf8'), /new Worker\(|WebAssembly\.|new Function\(|\beval\(/, file);
  }
});
