'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createClean, driveOf, LEAST } = require('./files-clean.cjs');
const { removeTree } = require('./files-trash.cjs');

function setup(t, { sizes = {}, old = null } = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-clean-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cacheHome = path.join(home, '.cache');
  const cleaner = path.join(home, 'clean-packages');
  if (old) fs.writeFileSync(cleaner, '');
  const lstat = where => fs.promises.lstat(where).catch(() => null);
  const run = async (file, args) => (file === cleaner ? old : args.slice(args.indexOf('--') + 1).map(where => `${sizes[path.relative(home, where)] ?? 0}\t${where}\n`).join(''));
  return { home, clean: createClean({ run, lstat, remove: (where, stat) => removeTree({ fsp: fs.promises, uid: process.getuid() }, where, stat), home, cacheHome, uid: process.getuid(), cleaner }),
    folder(rel) { const where = path.join(home, rel); fs.mkdirSync(where, { recursive: true }); fs.writeFileSync(path.join(where, 'a'), 'x'); return where; } };
}

test('a drive\'s rows: biggest first, small ones left out, only what\'s on it', async t => {
  const { home, clean, folder } = setup(t, { sizes: { 'Trash/files': LEAST * 3, '.cache/pip': LEAST, '.npm/_cacache': LEAST }, old: `${LEAST * 9} 40\n` });
  folder('.cache/pip'); folder('.npm/_cacache');
  const trash = { dirs: [path.join(home, 'Trash/files')], count: 4 };
  assert.deepEqual(await clean.look('/', [], trash), [
    { id: 'packages', bytes: LEAST * 9, count: 40 }, { id: 'trash', bytes: LEAST * 3, count: 4 }, { id: 'downloads', bytes: LEAST * 2, names: ['pip', 'npm'] }]);
  assert.deepEqual(await clean.look('/mnt/usb', ['/mnt/usb'], { dirs: [], count: 0 }), [], 'another drive: none of yours');
  assert.equal(driveOf('/mnt/usb2/a', ['/mnt/usb', '/mnt/usb2']), '/mnt/usb2');
});

test('the Trash has its row whenever something\'s in it, however small; caches that small have none', async t => {
  const { home, clean, folder } = setup(t, { sizes: { 'Trash/files': 4096, '.cache/pip': LEAST - 1 } });
  folder('.cache/pip');
  const dirs = [path.join(home, 'Trash/files')];
  assert.deepEqual(await clean.look('/', [], { dirs, count: 1 }), [{ id: 'trash', bytes: 4096, count: 1 }]);
  assert.deepEqual(await clean.look('/', [], { dirs, count: 0 }), []);
});

test('downloads cleared: the tools\' folders alone; a link, and what it points to, left', async t => {
  const { home, clean, folder } = setup(t);
  const pip = folder('.cache/pip/deep'), models = folder('.cache/huggingface'), outside = folder('Documents/mine');
  fs.symlinkSync(outside, path.join(home, '.cache/uv'));
  fs.symlinkSync(outside, path.join(pip, 'link'));
  assert.deepEqual(await clean.clearDownloads('/', []), { failed: 0 });
  assert.equal(fs.existsSync(path.join(home, '.cache/pip')), false);
  assert.ok(fs.existsSync(path.join(models, 'a')) && fs.existsSync(path.join(outside, 'a')));
  assert.ok(fs.lstatSync(path.join(home, '.cache/uv')).isSymbolicLink());
});
