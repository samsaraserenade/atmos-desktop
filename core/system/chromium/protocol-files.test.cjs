'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mimeFor, readServableFile, readFileAtMost, MIME_BY_EXT } = require('./protocol-files.cjs');

test('mimeFor: by extension, any case; unknown types are opaque bytes', () => {
  assert.equal(mimeFor('a/panel.js'), 'text/javascript; charset=utf-8');
  assert.equal(mimeFor('A/STYLE.CSS'), 'text/css; charset=utf-8');
  assert.equal(mimeFor('x.wasm'), 'application/wasm');
  assert.equal(mimeFor('x.exe'), 'application/octet-stream');
  assert.equal(mimeFor('Makefile'), 'application/octet-stream');
  assert.equal(mimeFor('.js'), 'application/octet-stream'); // a dotfile, not a script
  // Every text type says its charset (the protocols send raw bytes).
  for (const [ext, type] of Object.entries(MIME_BY_EXT)) {
    if (/^text\/|json/.test(type)) assert.match(type, /charset=utf-8$/, ext);
  }
  assert.throws(() => { MIME_BY_EXT['.exe'] = 'text/html'; });
});

test('readServableFile: a file’s bytes, or null for what isn’t one', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'protocol-files-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'ext', 'dir'), { recursive: true });
  fs.writeFileSync(path.join(root, 'ext', 'a.txt'), 'inside');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'outside');
  const ext = path.join(root, 'ext');
  assert.equal(String(await readServableFile(path.join(ext, 'a.txt'), ext)), 'inside');
  assert.equal(String(await readServableFile(path.join(ext, 'a.txt'))), 'inside');
  assert.equal(await readServableFile(path.join(ext, 'missing.txt'), ext), null);
  assert.equal(await readServableFile(path.join(ext, 'a.txt', 'below'), ext), null); // ENOTDIR
  assert.equal(await readServableFile(path.join(ext, 'dir'), ext), null);
  assert.equal(await readServableFile(ext, ext), null); // the root itself
  assert.equal(await readServableFile(path.join(root, 'secret.txt'), ext), null);
  let linked = true;
  try {
    fs.symlinkSync(path.join(root, 'secret.txt'), path.join(ext, 'link.txt'));
    fs.symlinkSync(root, path.join(ext, 'up'));
    fs.symlinkSync(path.join(ext, 'a.txt'), path.join(ext, 'dir', 'same.txt'));
  } catch { linked = false; }
  if (linked) {
    assert.equal(await readServableFile(path.join(ext, 'link.txt'), ext), null);
    assert.equal(await readServableFile(path.join(ext, 'up', 'secret.txt'), ext), null);
    // A link that stays inside is fine.
    assert.equal(String(await readServableFile(path.join(ext, 'dir', 'same.txt'), ext)), 'inside');
    // Without a root there is no containment check (atmos-app:// resolves its own paths).
    assert.equal(String(await readServableFile(path.join(ext, 'link.txt'))), 'outside');
  }
  // A root that is itself reached through a link still contains its files.
  if (linked) {
    fs.symlinkSync(ext, path.join(root, 'ext-link'));
    assert.equal(String(await readServableFile(path.join(root, 'ext-link', 'a.txt'), path.join(root, 'ext-link'))), 'inside');
  }
});

test('V21: what a link inside an extension serves is what its fingerprint hashed under that name', async t => {
  const { createHasher, listFiles, sha256 } = require('../../plugins/extension-integrity.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'protocol-files-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ext = path.join(root, 'ext');
  fs.mkdirSync(path.join(ext, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(ext, 'real.js'), 'export default 1;');
  fs.writeFileSync(path.join(ext, 'lib', 'util.js'), 'u');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'outside');
  try {
    fs.symlinkSync(path.join(ext, 'real.js'), path.join(ext, 'panel.js'));
    fs.symlinkSync(path.join(ext, 'lib'), path.join(ext, 'shared'));
    fs.symlinkSync(path.join(root, 'secret.txt'), path.join(ext, 'out.txt'));
  } catch { t.skip('no symbolic links here'); return; }
  const { files } = createHasher(null).hashTree(ext);
  for (const rel of listFiles(ext)) {
    const served = await readServableFile(path.join(ext, ...rel.split('/')), ext);
    assert.equal(sha256(served), files[rel], rel);
  }
  assert.ok(files['panel.js'] && files['shared/util.js'], 'the links are in it');
  // What isn't in it isn't served.
  assert.equal(files['out.txt'], undefined);
  assert.equal(await readServableFile(path.join(ext, 'out.txt'), ext), null);
});

test('V22: readFileAtMost: a small file\u2019s bytes; one too big, or not a file, never read', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'protocol-files-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (name, content) => { fs.writeFileSync(path.join(root, name), content); return path.join(root, name); };
  assert.equal(String(readFileAtMost(file('icon.svg', '<svg/>'), 100)), '<svg/>');
  assert.equal(readFileAtMost(file('exact.svg', 'x'.repeat(100)), 100).length, 100);
  assert.equal(readFileAtMost(file('empty.svg', ''), 100).length, 0);
  assert.equal(readFileAtMost(file('big.svg', 'x'.repeat(101)), 100), null);
  assert.equal(readFileAtMost(path.join(root, 'missing.svg'), 100), null);
  assert.equal(readFileAtMost(path.join(root, 'icon.svg', 'below'), 100), null);
  assert.equal(readFileAtMost(root, 100), null, 'a folder');
  // A device that never ends is never read (it read whole: the main process held up for good).
  if (fs.existsSync('/dev/zero')) assert.equal(readFileAtMost('/dev/zero', 100), null);
  // Nor a pipe, which no one writes to: opening it would wait.
  let piped = false;
  try { require('child_process').execFileSync('mkfifo', [path.join(root, 'pipe.svg')]); piped = true; } catch { /* no mkfifo here */ }
  if (piped) assert.equal(readFileAtMost(path.join(root, 'pipe.svg'), 100), null);
});
