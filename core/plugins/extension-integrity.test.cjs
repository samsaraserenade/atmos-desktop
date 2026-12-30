'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHasher, listFiles, compareFiles, sha256 } = require('./extension-integrity.cjs');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-integrity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// `files`: { rel: content }, or [[rel, content]] for a name an object literal can't hold ("__proto__").
function writeTree(root, files) {
  for (const [rel, content] of Array.isArray(files) ? files : Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
}

/** Whether this system lets the test make symbolic links (Windows may not). */
function canLink(dir) {
  try {
    fs.symlinkSync(path.join(dir, 'nowhere'), path.join(dir, '.probe'));
    fs.unlinkSync(path.join(dir, '.probe'));
    return true;
  } catch { return false; }
}

test('V21: a file called __proto__ is hashed like any other, so changing it needs approval again', t => {
  const ext = tempDir(t);
  writeTree(ext, [['extension.json', '{}'], ['panel.js', 'import "./__proto__";'], ['__proto__', 'harmless'], ['constructor', 'c'], ['prototype', 'p']]);
  const hasher = createHasher(null);
  const before = hasher.hashTree(ext);
  assert.deepEqual(Object.keys(before.files).sort(), ['__proto__', 'constructor', 'extension.json', 'panel.js', 'prototype']);
  assert.equal(before.files.__proto__, sha256(Buffer.from('harmless')));
  fs.writeFileSync(path.join(ext, '__proto__'), 'steal()');
  const after = hasher.hashTree(ext);
  assert.notEqual(after.digest, before.digest, 'a new fingerprint');
  assert.equal(compareFiles(after.files, before.files), 'changed __proto__');
  // Read back from JSON (an approval, integrity.json, a signature), as a plain object.
  assert.equal(compareFiles(after.files, JSON.parse(JSON.stringify(before.files))), 'changed __proto__');
});

test('V21: every other tree\'s fingerprint is what it was (a plain object\'s order, numeric names first)', t => {
  const ext = tempDir(t);
  writeTree(ext, { 'extension.json': '{}', 'b.js': 'b', 'a/c.js': 'c', 10: 'ten', 2: 'two', 'ünï.txt': 'u' });
  // How hashTree worked it out before.
  const plain = {};
  for (const rel of listFiles(ext)) plain[rel] = sha256(fs.readFileSync(path.join(ext, rel)));
  const digest = sha256(Buffer.from(Object.entries(plain).map(([rel, hash]) => `${rel}\0${hash}`).join('\n')));
  const tree = createHasher(null).hashTree(ext);
  assert.equal(tree.digest, digest);
  assert.deepEqual(Object.keys(tree.files), Object.keys(plain));
  assert.equal(JSON.stringify(tree.files), JSON.stringify(plain), 'written out the same');
});

test('V21: compareFiles counts own keys only: "constructor" added is added, not changed', () => {
  assert.equal(compareFiles({ 'a.js': '1', constructor: '2' }, { 'a.js': '1' }), 'added constructor');
  assert.equal(compareFiles({ 'a.js': '1' }, { 'a.js': '1', toString: '2' }), 'missing toString');
  assert.equal(compareFiles({ 'a.js': '1' }, { 'a.js': '1' }), null);
});

test('V21: a link that stays inside is listed under its own name and hashed as what it points to; others aren\'t', t => {
  const dir = tempDir(t);
  if (!canLink(dir)) { t.skip('no symbolic links here'); return; }
  const ext = path.join(dir, 'ext');
  writeTree(ext, { 'extension.json': '{}', 'real.js': 'export default 1;', 'lib/util.js': 'u', 'data.txt': 'd' });
  writeTree(dir, { 'secret.txt': 'outside' });
  fs.symlinkSync(path.join(ext, 'real.js'), path.join(ext, 'panel.js'));
  fs.symlinkSync('lib', path.join(ext, 'shared'));                         // a folder inside
  fs.symlinkSync(path.join(dir, 'secret.txt'), path.join(ext, 'out.txt')); // out of the folder: never served
  fs.symlinkSync(dir, path.join(ext, 'up'));
  fs.symlinkSync(path.join(ext, 'gone.js'), path.join(ext, 'dangling.js'));
  fs.symlinkSync('.', path.join(ext, 'lib', 'again'));                      // back to a folder it's in
  fs.symlinkSync('..', path.join(ext, 'lib', 'root'));
  assert.deepEqual(listFiles(ext), ['data.txt', 'extension.json', 'lib/util.js', 'panel.js', 'real.js', 'shared/util.js']);
  const hasher = createHasher(null);
  const tree = hasher.hashTree(ext);
  assert.equal(tree.files['panel.js'], sha256(Buffer.from('export default 1;')));
  assert.equal(tree.files['shared/util.js'], sha256(Buffer.from('u')));
  // Pointed somewhere else inside after approval: a new fingerprint.
  fs.unlinkSync(path.join(ext, 'panel.js'));
  fs.symlinkSync(path.join(ext, 'data.txt'), path.join(ext, 'panel.js'));
  assert.equal(compareFiles(hasher.hashTree(ext).files, tree.files), 'changed panel.js');
  // A link added after approval: one too.
  fs.symlinkSync('real.js', path.join(ext, 'settings.js'));
  assert.match(compareFiles(hasher.hashTree(ext).files, tree.files), /added settings\.js/);
});

test('V21: a root reached through a link lists the same; links can\'t name endless paths', t => {
  const dir = tempDir(t);
  if (!canLink(dir)) { t.skip('no symbolic links here'); return; }
  const ext = path.join(dir, 'ext');
  writeTree(ext, { 'extension.json': '{}', 'sub/a.js': 'a' });
  fs.symlinkSync(path.join(ext, 'sub'), path.join(ext, 'alias'));
  fs.symlinkSync(ext, path.join(dir, 'ext-link'));
  assert.deepEqual(listFiles(path.join(dir, 'ext-link')), listFiles(ext));
  assert.deepEqual(listFiles(ext), ['alias/a.js', 'extension.json', 'sub/a.js']);
  // Each folder holding two links to the next: 2^16 paths. Listing stops (Atmos then says it couldn't check the files).
  const deep = path.join(dir, 'deep');
  writeTree(deep, { 'extension.json': '{}' });
  for (let level = 0; level < 16; level += 1) {
    const here = path.join(deep, `d${level}`);
    fs.mkdirSync(here);
    writeTree(here, { 'x.js': String(level) });
    if (level > 0) for (const name of ['l', 'r']) fs.symlinkSync(here, path.join(deep, `d${level - 1}`, name));
  }
  assert.throws(() => listFiles(deep), /more than \d+ files and folders through symbolic links/);
});

test('V21: a signature covers a file called __proto__ (written and read back as JSON)', t => {
  const { signExtension, verifyExtension, trustedKeyEntry, loadTrustedKeys } = require('./extension-signing.cjs');
  const dir = tempDir(t);
  const ext = path.join(dir, 'clock');
  writeTree(ext, [['extension.json', JSON.stringify({ version: '1.0.0', publisher: 'atmos' })], ['boot.js', ''], ['__proto__', 'one']]);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const keyFile = path.join(dir, 'keys.json');
  fs.writeFileSync(keyFile, JSON.stringify({ format: 1, keys: [trustedKeyEntry(publicKey)] }));
  const trustedKeys = loadTrustedKeys([keyFile], () => {});
  const hasher = createHasher(null);
  const document = signExtension(ext, { kind: 'plugin', id: 'clock', privateKey, hasher });
  assert.ok(Object.keys(document.payload.files).includes('__proto__'));
  const opts = { kind: 'plugin', id: 'clock', manifest: { version: '1.0.0', publisher: 'atmos' }, trustedKeys, hasher };
  assert.equal(verifyExtension(ext, opts).status, 'verified');
  fs.writeFileSync(path.join(ext, '__proto__'), 'two');
  const result = verifyExtension(ext, opts);
  assert.equal(result.status, 'tampered');
  assert.match(result.reason, /changed __proto__/);
});

test('the hash cache: a same-size edit with its modification time put back is hashed again; files no longer seen are pruned', t => {
  const dir = tempDir(t);
  const root = path.join(dir, 'ext');
  const cacheFile = path.join(dir, 'hash-cache.json');
  writeTree(root, { 'panel.js': 'aaaa', 'node_modules/x/index.js': 'bbbb' });
  const first = createHasher(cacheFile).hashTree(root);
  // Hashed from the cache the next time, from any file, not only node_modules.
  const hasher = createHasher(cacheFile);
  hasher.hashTree(root);
  hasher.save();
  const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  assert.ok(cached[path.join(root, 'panel.js')], 'every file is cached');
  for (const rel of ['panel.js', 'node_modules/x/index.js']) {
    const full = path.join(root, rel);
    const { atime, mtime } = fs.statSync(full);
    fs.writeFileSync(full, 'cccc');
    fs.utimesSync(full, atime, mtime);
  }
  const again = createHasher(cacheFile).hashTree(root);
  assert.notEqual(again.files['panel.js'], first.files['panel.js']);
  assert.notEqual(again.files['node_modules/x/index.js'], first.files['node_modules/x/index.js']);
  assert.equal(again.files['panel.js'], sha256(Buffer.from('cccc')));
  // A pruning save after hashing only one tree drops the files of the others.
  const other = path.join(dir, 'other');
  writeTree(other, { 'boot.js': 'dddd' });
  const pruner = createHasher(cacheFile);
  pruner.hashTree(other);
  pruner.save({ prune: true });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(cacheFile, 'utf8'))), [path.join(other, 'boot.js')]);
});
