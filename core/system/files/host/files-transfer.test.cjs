'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawn, execFileSync } = require('node:child_process');
const P = require('./files-paths.cjs');
const { createTrash } = require('./files-trash.cjs');
const { createTransfers, numbered, wcharOf } = require('./files-transfer.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const owner = { key: 1 };
const hasXattr = (() => { try { execFileSync('setfattr', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

function setup({ fsp = fs.promises, spawnFn = spawn, procIo = () => null, flush = undefined } = {}) {
  const root = fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-files-transfer-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, 'src'), { recursive: true });
  fs.mkdirSync(path.join(home, 'dest'));
  const policy = P.createPolicy({ writable: [P.fromBuffer(Buffer.from(home))] });
  const trash = createTrash({ fsp: fs.promises, uid: process.getuid(), dataHome: path.join(home, '.local', 'share'), mountOf: () => null });
  const transfers = createTransfers({ fsp, spawn: spawnFn, policy, paths: P, trash, procIo, flush });
  return { root, home, src: path.join(home, 'src'), dest: path.join(home, 'dest'), transfers, trash };
}

test('numbered names: before the plugin for a file, at the end for a folder or a dotfile', () => {
  assert.equal(numbered('photo.jpg', 2, false), 'photo (2).jpg');
  assert.equal(numbered('archive.tar.gz', 3, false), 'archive.tar (3).gz');
  assert.equal(numbered('my.folder', 2, true), 'my.folder (2)');
  assert.equal(numbered('.bashrc', 2, false), '.bashrc (2)');
  assert.ok(numbered('a'.repeat(300) + '.txt', 2, false).length <= 255);
  assert.equal(wcharOf('rchar: 10\nwchar: 4096\nsyscr: 1\n'), 4096);
  assert.equal(wcharOf(null), null);
});

test('copy: a folder with its modes, times, symlinks and extended attributes (tags), with progress', { skip: !hasXattr && 'setfattr not installed' }, async () => {
  const { src, dest, transfers } = setup({ procIo: () => 'wchar: 3\n' });
  const tree = path.join(src, 'Game');
  fs.mkdirSync(path.join(tree, 'saves'), { recursive: true });
  fs.writeFileSync(path.join(tree, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(tree, 'saves', 'slot1'), 'x'.repeat(5000));
  fs.symlinkSync('../run.sh', path.join(tree, 'saves', 'link'));
  fs.utimesSync(path.join(tree, 'run.sh'), new Date(2020, 0, 1), new Date(2020, 0, 1));
  execFileSync('setfattr', ['-n', 'user.xdg.tags', '-v', 'genre:racing,series:forza', path.join(tree, 'saves', 'slot1')]);

  const plan = await transfers.plan(owner, [tree], dest, 'copy');
  assert.deepEqual(plan.items.map(({ name, folder, conflict }) => ({ name, folder, conflict })), [{ name: 'Game', folder: true, conflict: false }]);
  const progress = [];
  const { results, journal } = await transfers.run(owner, plan.id, {}, update => progress.push(update));
  assert.deepEqual(results.map(({ ok }) => ok), [true]);
  const copy = path.join(dest, 'Game');
  assert.equal(fs.statSync(path.join(copy, 'run.sh')).mode & 0o777, 0o755);
  assert.equal(fs.statSync(path.join(copy, 'run.sh')).mtime.getFullYear(), 2020);
  assert.equal(fs.readlinkSync(path.join(copy, 'saves', 'link')), '../run.sh');
  assert.equal(execFileSync('getfattr', ['--only-values', '-n', 'user.xdg.tags', path.join(copy, 'saves', 'slot1')]).toString(), 'genre:racing,series:forza');
  assert.equal(fs.readFileSync(path.join(tree, 'saves', 'slot1'), 'utf8').length, 5000, 'the original stays');
  assert.equal(journal.items[0].kind, 'copy');
  assert.equal(journal.items[0].id, P.identity(fs.lstatSync(copy)));
  assert.ok(progress.length >= 1);
  assert.equal(progress.at(-1).total, 5000 + 10);
});

test('copy onto itself: beside it as "name (2)", never asked', async () => {
  const { src, transfers } = setup();
  fs.writeFileSync(path.join(src, 'notes.txt'), 'n');
  const plan = await transfers.plan(owner, [path.join(src, 'notes.txt')], src, 'copy');
  assert.equal(plan.items[0].conflict, false);
  const { results } = await transfers.run(owner, plan.id);
  assert.equal(results[0].to, path.join(src, 'notes (2).txt'));
  assert.equal(fs.readFileSync(path.join(src, 'notes (2).txt'), 'utf8'), 'n');
});

test('what\'s in the way: skipped, kept both, or replaced (the old one to the Trash, never overwritten)', async () => {
  const { src, dest, transfers, trash } = setup();
  for (const name of ['a', 'b', 'c']) {
    fs.writeFileSync(path.join(src, name), `new ${name}`);
    fs.writeFileSync(path.join(dest, name), `old ${name}`);
  }
  const plan = await transfers.plan(owner, ['a', 'b', 'c'].map(name => path.join(src, name)), dest, 'copy');
  assert.ok(plan.items.every(item => item.conflict));
  const { results, journal } = await transfers.run(owner, plan.id, { each: { [path.join(dest, 'b')]: 'keep-both', [path.join(dest, 'c')]: 'replace' } });
  assert.deepEqual(results.map(({ ok, code }) => [ok, code || null]), [[false, 'SKIPPED'], [true, null], [true, null]]);
  assert.equal(fs.readFileSync(path.join(dest, 'a'), 'utf8'), 'old a');
  assert.equal(fs.readFileSync(path.join(dest, 'b'), 'utf8'), 'old b');
  assert.equal(fs.readFileSync(path.join(dest, 'b (2)'), 'utf8'), 'new b');
  assert.equal(fs.readFileSync(path.join(dest, 'c'), 'utf8'), 'new c');
  const replaced = journal.items.find(item => item.replaced).replaced;
  assert.equal(fs.readFileSync(path.join(replaced.trash, 'files', replaced.name), 'utf8'), 'old c');
  assert.equal((await trash.list([{ dir: replaced.trash, top: null }])).length, 1);
});

test('replacing a folder with something inside it: refused, the folder untouched; a source gone meanwhile trashes nothing', async () => {
  const { src, dest, transfers, trash, home } = setup();
  for (const mode of ['move', 'copy']) {
    const outer = path.join(src, 'x');
    fs.mkdirSync(path.join(outer, 'x'), { recursive: true });
    fs.writeFileSync(path.join(outer, 'keep.txt'), 'k');
    const plan = await transfers.plan(owner, [path.join(outer, 'x')], src, mode);
    assert.equal(plan.items[0].conflict, true);
    const { results, journal } = await transfers.run(owner, plan.id, { all: 'replace' });
    assert.deepEqual([results[0].ok, results[0].code, journal], [false, 'EINSIDE', null], mode);
    assert.equal(fs.readFileSync(path.join(outer, 'keep.txt'), 'utf8'), 'k');
  }
  fs.writeFileSync(path.join(src, 'a'), 'new');
  fs.writeFileSync(path.join(dest, 'a'), 'old');
  const plan = await transfers.plan(owner, [path.join(src, 'a')], dest, 'copy');
  fs.unlinkSync(path.join(src, 'a'));
  const { results } = await transfers.run(owner, plan.id, { all: 'replace' });
  assert.equal(results[0].ok, false);
  assert.equal(fs.readFileSync(path.join(dest, 'a'), 'utf8'), 'old');
  assert.equal((await trash.list([{ dir: path.join(home, '.local', 'share', 'Trash'), top: null }])).length, 0);
});

test('a paste that fails after what was there went to the Trash can still be undone', async () => {
  const fsp = { ...fs.promises, rename: async () => { throw Object.assign(new Error('no'), { code: 'EIO' }); }, link: async () => { throw Object.assign(new Error('no'), { code: 'EIO' }); } };
  const { src, dest, transfers } = setup({ fsp });
  fs.writeFileSync(path.join(src, 'a'), 'new');
  fs.writeFileSync(path.join(dest, 'a'), 'old');
  const plan = await transfers.plan(owner, [path.join(src, 'a')], dest, 'move');
  const { results, journal } = await transfers.run(owner, plan.id, { all: 'replace' });
  assert.equal(results[0].ok, false);
  assert.equal(journal.items[0].kind, 'replaced');
  assert.equal(journal.items[0].replaced.original, path.join(dest, 'a'));
});

test('progress ends full when items are skipped (keep the one there) or fail: their bytes count as done', async () => {
  const { src, dest, transfers } = setup();
  const sizes = { a: 1000, b: 300, c: 20, d: 7 };
  for (const [name, size] of Object.entries(sizes)) fs.writeFileSync(path.join(src, name), 'x'.repeat(size));
  fs.writeFileSync(path.join(dest, 'a'), 'old a');
  fs.writeFileSync(path.join(dest, 'c'), 'old c');
  const plan = await transfers.plan(owner, Object.keys(sizes).map(name => path.join(src, name)), dest, 'copy');
  // d is another file after the plan: it fails (ECHANGED) without being copied.
  fs.renameSync(path.join(src, 'd'), path.join(src, 'd.before'));
  fs.writeFileSync(path.join(src, 'd'), 'another file');
  const progress = [];
  // a and c are in the way: no answer for them is "skip" (the dialog's Keep the one there).
  const { results } = await transfers.run(owner, plan.id, {}, update => progress.push(update));
  assert.deepEqual(results.map(({ ok, code }) => [ok, code || null]), [[false, 'SKIPPED'], [true, null], [false, 'SKIPPED'], [false, 'ECHANGED']]);
  const total = 1000 + 300 + 20 + 7;
  assert.ok(progress.every(update => update.total === total && update.done <= total));
  assert.deepEqual(progress.at(-1), { done: total, total, item: 'd' }, 'the bar reaches the end');
  assert.ok(progress.some(update => update.item === 'a' && update.done === 1000), 'a skipped: its bytes counted at once');
  assert.ok(progress.every((update, n) => n === 0 || update.done >= progress[n - 1].done), 'never goes back');
});

test('move on one drive: a rename (the same file); a folder into itself refused; a plan is its window\'s', async () => {
  const { src, dest, transfers } = setup();
  fs.mkdirSync(path.join(src, 'album'));
  const before = P.identity(fs.lstatSync(path.join(src, 'album')));
  const plan = await transfers.plan(owner, [path.join(src, 'album')], dest, 'move');
  await assert.rejects(transfers.run({ key: 2 }, plan.id), { code: 'EINVAL' });
  const again = await transfers.plan(owner, [path.join(src, 'album')], dest, 'move');
  const { results, journal } = await transfers.run(owner, again.id);
  assert.ok(results[0].ok);
  assert.equal(P.identity(fs.lstatSync(path.join(dest, 'album'))), before);
  assert.deepEqual(journal.items[0], { kind: 'move', from: path.join(src, 'album'), to: path.join(dest, 'album'), id: before, replaced: null });

  await assert.rejects(transfers.plan(owner, [path.join(dest, 'album')], path.join(dest, 'album'), 'copy'), { code: 'EINVAL' });
  fs.mkdirSync(path.join(dest, 'album', 'inner'));
  await assert.rejects(transfers.plan(owner, [path.join(dest, 'album')], path.join(dest, 'album', 'inner'), 'move'), { code: 'EINVAL' });
});

test('move to another drive: copied, then the original to the Trash', async () => {
  // The destination looks like another device to the plan.
  let destDir = null;
  const fsp = { ...fs.promises, stat: async (where, ...rest) => {
    const stat = await fs.promises.stat(where, ...rest);
    return Buffer.from(where).toString() === destDir ? { ...stat, dev: stat.dev + 1, isDirectory: () => true } : stat;
  } };
  const { src, dest, transfers } = setup({ fsp });
  destDir = dest;
  fs.writeFileSync(path.join(src, 'film.mkv'), 'film');
  const plan = await transfers.plan(owner, [path.join(src, 'film.mkv')], dest, 'move');
  const { results, journal } = await transfers.run(owner, plan.id);
  assert.ok(results[0].ok);
  assert.ok(!fs.existsSync(path.join(src, 'film.mkv')));
  assert.equal(fs.readFileSync(path.join(dest, 'film.mkv'), 'utf8'), 'film');
  const [item] = journal.items;
  assert.equal(item.kind, 'move-across');
  assert.equal(fs.readFileSync(path.join(item.trashed.trash, 'files', item.trashed.name), 'utf8'), 'film');
});

test('to a drive that can be pulled out: done only once it\'s written; pulled before, it\'s said and a move keeps its original', async () => {
  let destDir = null, pulled = false;
  const fsp = { ...fs.promises, stat: async (where, ...rest) => {
    const stat = await fs.promises.stat(where, ...rest);
    return Buffer.from(where).toString() === destDir ? { ...stat, dev: stat.dev + 1, isDirectory: () => true } : stat;
  } };
  let original = null, waited = 0;
  const flush = async (into, begun) => {
    begun();
    waited++;
    assert.equal(into, destDir);
    assert.ok(fs.existsSync(original), 'the original is still there while the drive writes');
    if (pulled) throw Object.assign(new Error('gone'), { code: 'EUNWRITTEN' });
  };
  const { src, dest, transfers } = setup({ fsp, flush });
  destDir = dest;
  original = path.join(src, 'film.mkv');
  fs.writeFileSync(original, 'film');
  pulled = true;
  const lost = await transfers.run(owner, (await transfers.plan(owner, [original], dest, 'move')).id);
  assert.deepEqual([lost.results[0].ok, lost.results[0].code], [false, 'EUNWRITTEN']);
  assert.equal(fs.readFileSync(original, 'utf8'), 'film', 'kept');
  fs.rmSync(path.join(dest, 'film.mkv'));
  pulled = false;
  const said = [];
  const good = await transfers.run(owner, (await transfers.plan(owner, [original], dest, 'move')).id, {}, progress => said.push(progress));
  assert.equal(good.results[0].ok, true);
  assert.equal(said.at(-1).finishing, true);
  assert.ok(!fs.existsSync(original), 'to the Trash, once it\'s written');
  assert.equal(good.journal.items[0].kind, 'move-across');
  assert.equal(waited, 2);
});

test('cancel: cp stopped (by its own handle), and nothing half made is left', async () => {
  let child = null;
  const fakeSpawn = (file, args) => {
    assert.equal(file, 'cp');
    assert.deepEqual(args.slice(0, 5), ['-a', '--reflink=auto', '--update=none-fail', '-T', '--']);
    child = new EventEmitter();
    child.pid = 4242;
    child.kill = signal => { child.killed = signal; setImmediate(() => child.emit('close', null)); };
    assert.match(path.basename(args[6]), /^\.atmos-copy-[0-9a-f]+\.part$/, 'never under the real name while it\u2019s made');
    fs.writeFileSync(args[6], 'half');
    return child;
  };
  const { src, dest, transfers } = setup({ spawnFn: fakeSpawn });
  fs.writeFileSync(path.join(src, 'big.iso'), 'whole');
  const plan = await transfers.plan(owner, [path.join(src, 'big.iso')], dest, 'copy');
  const running = transfers.run(owner, plan.id);
  while (!child) await new Promise(resolve => setImmediate(resolve));
  transfers.cancel(owner);
  const { results } = await running;
  assert.equal(child.killed, 'SIGTERM');
  assert.deepEqual(results.map(({ ok, code }) => [ok, code]), [[false, 'ECANCELED']]);
  assert.deepEqual(fs.readdirSync(dest), []);
  assert.equal(fs.readFileSync(path.join(src, 'big.iso'), 'utf8'), 'whole');
});

test('an item whose path isn\'t UTF-8 isn\'t copied (cp takes text), but moves on its drive', async () => {
  const { src, dest, transfers } = setup();
  const raw = Buffer.concat([Buffer.from(`${src}/`), Buffer.from([0x66, 0xff])]);
  fs.writeFileSync(raw, 'odd');
  const sent = P.toIpc(raw.toString('latin1'));
  const copy = await transfers.plan(owner, [sent], dest, 'copy');
  assert.equal((await transfers.run(owner, copy.id)).results[0].code, 'ENOUTF8');
  const move = await transfers.plan(owner, [sent], dest, 'move');
  assert.ok((await transfers.run(owner, move.id)).results[0].ok);
  assert.equal(fs.readFileSync(Buffer.concat([Buffer.from(`${dest}/`), Buffer.from([0x66, 0xff])]), 'utf8'), 'odd');
});

test('a move takes only what Files may change; a copy may read from anywhere it reads', async () => {
  const { dest, transfers, root } = setup();
  const outside = path.join(root, 'outside.txt');
  fs.writeFileSync(outside, 'o');
  await assert.rejects(transfers.plan(owner, [outside], dest, 'move'), { code: 'EACCES' });
  const plan = await transfers.plan(owner, [outside], dest, 'copy');
  assert.ok((await transfers.run(owner, plan.id)).results[0].ok);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'o');
  await assert.rejects(transfers.plan(owner, [path.join(dest, 'outside.txt')], root, 'copy'), { code: 'EACCES' });
});

/** A cp that makes `make(to)` and ends with status 1. */
const failingCp = make => (file, args) => {
  const child = new EventEmitter();
  child.pid = 4242;
  make(args.at(-1));
  setImmediate(() => child.emit('close', 1));
  return child;
};

test('a file whose copy fails half way: nothing left of it, and what it would replace never moved', async () => {
  const { src, dest, transfers } = setup({ spawnFn: failingCp(to => fs.writeFileSync(to, 'ha')) });
  for (const name of ['a', 'b']) fs.writeFileSync(path.join(src, name), 'half of this');
  fs.writeFileSync(path.join(dest, 'a'), 'old');
  const plan = await transfers.plan(owner, [path.join(src, 'a'), path.join(src, 'b')], dest, 'copy');
  const { results, journal } = await transfers.run(owner, plan.id, { all: 'replace' });
  assert.deepEqual(results.map(({ ok, code, partial }) => [ok, code, partial]), [[false, 'ECOPY', false], [false, 'ECOPY', false]]);
  assert.deepEqual(fs.readdirSync(dest), ['a']);
  assert.equal(fs.readFileSync(path.join(dest, 'a'), 'utf8'), 'old');
  assert.equal(journal, null);
});

test('a full disk is said as that', async () => {
  const fsp = { ...fs.promises, statfs: async () => ({ bavail: 0, bsize: 4096 }) };
  const { src, dest, transfers } = setup({ fsp, spawnFn: failingCp(to => fs.writeFileSync(to, 'ha')) });
  fs.writeFileSync(path.join(src, 'a'), 'half of this');
  const plan = await transfers.plan(owner, [path.join(src, 'a')], dest, 'copy');
  assert.equal((await transfers.run(owner, plan.id)).results[0].code, 'ENOSPC');
  assert.deepEqual(fs.readdirSync(dest), []);
});

test('a folder with a file cp can\'t read: the rest kept as "(incomplete)", a move\'s original untouched, undo clears it', { skip: process.getuid() === 0 && 'root reads everything' }, async () => {
  const { undoEntry } = require('./files-journal.cjs');
  const { src, dest, transfers, trash } = setup();
  const album = path.join(src, 'album');
  fs.mkdirSync(album);
  fs.writeFileSync(path.join(album, 'one'), '1');
  fs.writeFileSync(path.join(album, 'locked'), '2', { mode: 0 });
  const plan = await transfers.plan(owner, [album], dest, 'copy');
  const { results, journal } = await transfers.run(owner, plan.id);
  assert.deepEqual([results[0].ok, results[0].code, results[0].partial, results[0].to], [false, 'EPARTIAL', true, path.join(dest, 'album (incomplete)')]);
  assert.deepEqual(fs.readdirSync(dest), ['album (incomplete)']);
  assert.equal(fs.readFileSync(path.join(dest, 'album (incomplete)', 'one'), 'utf8'), '1');
  const undone = await undoEntry(journal, {
    idOf: async where => (fs.existsSync(where) ? P.identity(fs.lstatSync(where)) : null),
    rename: async () => {}, mayChange: () => true,
    trash: async where => trash.trash(where, fs.lstatSync(where)),
    restore: (...args) => trash.restore(...args),
  });
  assert.deepEqual(undone.failed, []);
  assert.deepEqual(fs.readdirSync(dest), []);
});

test('every byte copied but not its date or permissions: the copy stays, under its name, and it\'s said', async () => {
  const { src, dest, transfers } = setup({ spawnFn: failingCp(to => fs.writeFileSync(to, 'whole')) });
  fs.writeFileSync(path.join(src, 'a'), 'whole');
  const plan = await transfers.plan(owner, [path.join(src, 'a')], dest, 'copy');
  const { results, journal } = await transfers.run(owner, plan.id);
  assert.deepEqual([results[0].ok, results[0].code], [false, 'EBARE']);
  assert.deepEqual(fs.readdirSync(dest), ['a']);
  assert.equal(journal.items[0].kind, 'copy');
});

test('something of that name made while it was copied is left alone: the copy goes beside it', async () => {
  let taken = null;
  const { src, dest, transfers } = setup({ spawnFn: (...args) => { fs.writeFileSync(taken, 'theirs'); return spawn(...args); } });
  taken = path.join(dest, 'a.txt');
  fs.writeFileSync(path.join(src, 'a.txt'), 'mine');
  const plan = await transfers.plan(owner, [path.join(src, 'a.txt')], dest, 'copy');
  const { results } = await transfers.run(owner, plan.id);
  assert.deepEqual([results[0].ok, results[0].to], [true, path.join(dest, 'a (2).txt')]);
  assert.equal(fs.readFileSync(taken, 'utf8'), 'theirs');
});

test('cancelled before cp has begun: nothing is copied, and what it would replace stays', async () => {
  let spawned = 0;
  const { src, dest, transfers } = setup({ spawnFn: (...args) => { spawned++; return spawn(...args); } });
  fs.writeFileSync(path.join(src, 'a'), 'new');
  fs.writeFileSync(path.join(dest, 'a'), 'old');
  const plan = await transfers.plan(owner, [path.join(src, 'a')], dest, 'copy');
  const running = transfers.run(owner, plan.id, { all: 'replace' });
  transfers.cancel(owner);
  const { results, journal } = await running;
  assert.deepEqual([results[0].ok, results[0].code, spawned, journal], [false, 'ECANCELED', 0, null]);
  assert.equal(fs.readFileSync(path.join(dest, 'a'), 'utf8'), 'old');
});

test('a long name numbered is cut between characters, so its copy can be made', async () => {
  const { src, transfers } = setup();
  const name = '\u65e5'.repeat(84); // 252 bytes
  fs.writeFileSync(path.join(src, name), 'x');
  const plan = await transfers.plan(owner, [path.join(src, name)], src, 'copy');
  const { results } = await transfers.run(owner, plan.id);
  assert.equal(results[0].ok, true);
  assert.ok(fs.existsSync(path.join(src, `${'\u65e5'.repeat(83)} (2)`)));
});
