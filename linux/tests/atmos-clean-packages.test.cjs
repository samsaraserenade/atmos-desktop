'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const script = path.join(__dirname, '..', 'programs', 'atmos-clean-packages');

function cache(t, installed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-clean-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pkg = path.join(dir, 'pkg');
  fs.mkdirSync(pkg);
  fs.writeFileSync(path.join(dir, 'pacman'), `#!/bin/sh\nprintf '${installed}'\n`, { mode: 0o755 });
  return {
    pkg, add(name, day, bytes = 100) { const file = path.join(pkg, name); fs.writeFileSync(file, 'x'.repeat(bytes)); fs.utimesSync(file, day * 86400, day * 86400); },
    run: (...args) => spawnSync(script, [...args, pkg], { encoding: 'utf8', env: { PATH: process.env.PATH, ATMOS_PACMAN: path.join(dir, 'pacman') } }),
    left: () => fs.readdirSync(pkg).sort(),
  };
}

test('keeps what\'s installed and the newest other; older ones and the uninstalled go, with their signatures', t => {
  const c = cache(t, 'foo 1:3.0-1\\nfoo-bar 2.0-1\\n');
  c.add('foo-1.0-1-x86_64.pkg.tar.zst', 1); c.add('foo-1.0-1-x86_64.pkg.tar.zst.sig', 1, 7);
  c.add('foo-2.0-1-x86_64.pkg.tar.zst', 2);
  c.add('foo-1:3.0-1-x86_64.pkg.tar.zst', 3);
  c.add('foo-bar-2.0-1-any.pkg.tar.zst', 1);
  c.add('gone-1.0-1-any.pkg.tar.zst', 9);
  c.add('not a package.pkg.tar.zst', 1); c.add('notes.txt', 1);
  assert.equal(c.run('--size').stdout, '207 2\n');
  assert.equal(c.left().length, 8, 'its size only read');
  assert.equal(c.run().status, 0);
  assert.deepEqual(c.left(), ['foo-1:3.0-1-x86_64.pkg.tar.zst', 'foo-2.0-1-x86_64.pkg.tar.zst', 'foo-bar-2.0-1-any.pkg.tar.zst', 'not a package.pkg.tar.zst', 'notes.txt']);
  assert.equal(c.run('--size').stdout, '0 0\n');
});

test('installed is older than what\'s cached (a downgrade): it stays', t => {
  const c = cache(t, 'foo 1.0-1\\n');
  for (const n of [1, 2, 3]) c.add(`foo-${n}.0-1-any.pkg.tar.zst`, n);
  c.run();
  assert.deepEqual(c.left(), ['foo-1.0-1-any.pkg.tar.zst', 'foo-3.0-1-any.pkg.tar.zst']);
});

test('pacman listing nothing: nothing goes', t => {
  const c = cache(t, '');
  c.add('foo-1.0-1-any.pkg.tar.zst', 1);
  assert.equal(c.run().status, 1);
  assert.equal(c.left().length, 1);
});
