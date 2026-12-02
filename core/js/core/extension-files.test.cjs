'use strict';
// An extension's files as main.js lists them (extension-files.cjs): walked once, unreadable subfolders passed over.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { walkRelativeFiles, createExtensionFiles, UNLISTED_DIRS } = require('./extension-files.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

function folder(files) {
  const root = tempDir(path.join(os.tmpdir(), 'atmos-ext-files-'));
  for (const name of files) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), '');
  }
  return root;
}

test('every file but dependencies, dot-folders and the folders never served', () => {
  const root = folder(['panel.js', 'extension.json', 'src/a.js', 'src/deep/b.js', '.git/HEAD', 'node_modules/x/i.js',
    'data/cache.json', 'tests/a.test.cjs', 'backups/old.json', '_to_delete/x', '.hidden-file']);
  assert.deepEqual(walkRelativeFiles(root).sort(), ['.hidden-file', 'extension.json', 'panel.js', 'src/a.js', 'src/deep/b.js']);
  for (const name of ['node_modules', 'data', 'tests', 'backups', '_to_delete']) assert.ok(UNLISTED_DIRS.has(name), name);
});

test('a subfolder that can\'t be read is passed over and said; the folder itself unreadable throws', () => {
  const root = folder(['panel.js', 'locked/x.js', 'open/y.js']);
  const warned = [];
  const readdir = (dir, options) => {
    if (dir === path.join(root, 'locked')) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return fs.readdirSync(dir, options);
  };
  assert.deepEqual(walkRelativeFiles(root, { readdir, warn: line => warned.push(line) }).sort(), ['open/y.js', 'panel.js']);
  assert.equal(warned.length, 1);
  assert.match(warned[0], /locked: EACCES$/);
  assert.throws(() => walkRelativeFiles(path.join(root, 'gone')), /ENOENT/);
});

test('each entry walked once until forgotten; a plugin is told of its top-level files, a service of all', () => {
  const root = folder(['panel.js', 'src/a.js']);
  let walks = 0;
  const files = createExtensionFiles({ readdir: (dir, options) => { if (dir === root) walks++; return fs.readdirSync(dir, options); } });
  const plugin = { kind: 'plugin', path: root };
  const service = { kind: 'service', path: root };
  assert.deepEqual(files.listedFiles(plugin), ['panel.js']);
  assert.deepEqual(files.listedFiles(service).sort(), ['panel.js', 'src/a.js']);
  files.filesOf(plugin);
  assert.equal(walks, 2, 'one walk per entry');
  fs.writeFileSync(path.join(root, 'sidebar.js'), '');
  assert.deepEqual(files.listedFiles(plugin), ['panel.js'], 'kept until forgotten');
  files.forget(plugin);
  assert.deepEqual(files.listedFiles(plugin).sort(), ['panel.js', 'sidebar.js']);
  assert.throws(() => files.filesOf(plugin).push('x'), TypeError, 'the cached list is frozen');
});
