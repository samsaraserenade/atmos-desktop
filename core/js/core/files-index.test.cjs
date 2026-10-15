'use strict';
// Atmos Files' index (docs/ATMOS_FILES.md, Phase 1): the facts, the store,
// the walk, the process and the main process's switch. Small trees made
// here, under the OS's temp folder, and removed by the test that made them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');
const F = require('./files-index-facts.cjs');
const { openStore, textOf } = require('./files-index-store.cjs');
const { createPass } = require('./files-index-scan.cjs');
const { run, watchBudgetOf } = require('./files-index-worker.cjs');
const { createFileIndex, FILES } = require('./files-index.cjs');
const { EXTENSIONS: SEARCH_KINDS } = require('./files-search-worker.cjs');

const bytes = text => Buffer.from(text, 'utf8').toString('latin1');

/** A temp folder for one test, removed when it ends: { dir, file(rel, text), mkdir(rel) }. */
function tempTree(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-index-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    file(rel, text = 'x') { const full = path.join(dir, rel); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text); return full; },
    mkdir(rel) { const full = path.join(dir, rel); fs.mkdirSync(full, { recursive: true }); return full; },
  };
}

/** A whole pass over `root` into `store`. */
function scan(store, root, options = {}) {
  const pass = createPass({ fs, store, root: bytes(root), rootDev: fs.lstatSync(root).dev, ...options });
  store.begin();
  while (!pass.step(1000)) { /* on */ }
  store.commit();
  return pass.counts;
}
/** Every indexed path under the root, relative, as text, sorted; with its kind. */
function listed(store, root) {
  const rows = store.db.prepare('SELECT id, kind FROM entries WHERE parent IS NOT NULL').all();
  return rows.map(row => `${textOf(Buffer.from(store.pathOf(row.id).slice(bytes(root).length + 1), 'latin1').toString('latin1'))}${row.kind === 1 ? '/' : row.kind === 2 ? '@' : ''}`).sort();
}
const idOf = (store, root, rel) => {
  const rows = store.db.prepare('SELECT id FROM entries').all();
  return rows.find(row => store.pathOf(row.id) === bytes(path.join(root, rel)))?.id ?? null;
};

// ── Facts ─────────────────────────────────────────────────────────────────
test('facts: a type from the extension only (unverified), size buckets, year and month, ages from one table', () => {
  assert.equal(F.typeOf('Photo.JPG'), 'image');
  assert.equal(F.typeOf('song.flac'), 'audio');
  assert.equal(F.typeOf('main.ts'), 'code', 'TypeScript, not a video stream');
  assert.equal(F.typeOf('.bashrc'), 'other', 'a dot file has no extension');
  assert.equal(F.typeOf('README'), 'other');
  assert.equal(F.typeOf('archive.tar.gz'), 'archive');
  for (const [kind, type] of [['images', 'image'], ['videos', 'video'], ['audio', 'audio'], ['documents', 'document']]) {
    for (const extension of SEARCH_KINDS[kind]) assert.equal(F.typeOf(`x.${extension}`), type, `${extension}: the same kind as Files' search says`);
  }
  assert.deepEqual([0, 1, 9999, 10e3, 999999, 1e6, 99e6, 100e6, 999e6, 1e9].map(F.sizeOf), ['empty', 'tiny', 'tiny', 'small', 'small', 'medium', 'medium', 'large', 'large', 'huge']);
  assert.deepEqual(F.yearMonth(new Date(2026, 9, 11, 12).getTime()), ['2026', '2026-10']);
  const now = new Date(2026, 9, 11, 15, 0).getTime();
  const day = 864e5;
  assert.equal(F.ageOf(new Date(2026, 9, 11, 0, 5).getTime(), now), 'today');
  assert.equal(F.ageOf(now + 1e6, now), 'today', 'a time in the future');
  assert.equal(F.ageOf(new Date(2026, 9, 10, 23, 0).getTime(), now), 'week');
  assert.equal(F.ageOf(now - 8 * day, now), 'month');
  assert.equal(F.ageOf(now - 40 * day, now), 'year');
  assert.equal(F.ageOf(now - 400 * day, now), 'older');
  // The ranges cover every time once.
  const ranges = F.ageRanges(now);
  for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i][2], ranges[i - 1][1]);
  const facts = F.factsOf({ name: 'a.png', top: 'Pictures', mtime: now, size: 2e6 }, now);
  assert.deepEqual(facts, [['type', 'image', 'names'], ['folder', 'Pictures', 'folder'], ['year', '2026', 'names'], ['month', '2026-10', 'names'], ['age', 'today', 'names'], ['size', 'medium', 'names']]);
});

test('the skip list is data: dependencies always; build output only in a project or beside a manifest', () => {
  for (const name of ['node_modules', '.venv', '__pycache__', '.next', 'dist-newstyle']) assert.ok(F.skipDir(name), name);
  for (const name of ['target', 'venv', 'build', 'dist']) {
    assert.equal(F.skipDir(name), false, `${name}: a folder of yours`);
    assert.ok(F.skipDir(name, { inProject: true }), `${name} in a project`);
    assert.ok(F.skipDir(name, { besideManifest: true }), `${name} beside a manifest`);
  }
  assert.ok(Object.isFrozen(F.SKIP) && Object.isFrozen(F.SKIP.always) && Object.isFrozen(F.SKIP.inProject) && Object.isFrozen(F.SKIP.manifests));
  assert.ok(F.isManifest('Cargo.toml') && F.isManifest('package.json') && F.isManifest('pyproject.toml'));
  assert.ok(!F.isManifest('Makefile') && !F.isManifest('requirements.txt'), 'too common beside folders of yours');
  assert.equal(F.skipDir('Music'), false);
});

// ── The walk ──────────────────────────────────────────────────────────────
test('a first pass: files, folders and links; hidden, skipped and excluded folders not walked; links never followed', t => {
  const tree = tempTree(t);
  tree.file('Pictures/a.png'); tree.file('Pictures/trip/b.jpg'); tree.file('notes.txt');
  tree.file('.hidden/secret.txt'); tree.file('Music/.dotfile');
  tree.file('code/node_modules/dep/index.js'); tree.file('code/target/debug/x'); tree.file('code/venv/bin/python'); tree.file('code/Cargo.toml');
  tree.file('Music/build/mix.flac'); // "build" with no manifest beside it and no project: a folder of yours
  tree.file('Atmos/own/data.json');
  tree.file('outside/far.txt');
  fs.symlinkSync(path.join(tree.dir, 'outside'), path.join(tree.dir, 'Pictures', 'linked'));
  fs.symlinkSync('..', path.join(tree.dir, 'Pictures', 'loop'));
  const store = openStore(':memory:');
  t.after(() => store.close());
  const counts = scan(store, tree.dir, { exclude: [bytes(path.join(tree.dir, 'Atmos', 'own'))] });
  assert.deepEqual(listed(store, tree.dir), [
    'Atmos/', 'Music/', 'Music/build/', 'Music/build/mix.flac', 'Pictures/', 'Pictures/a.png', 'Pictures/linked@', 'Pictures/loop@', 'Pictures/trip/', 'Pictures/trip/b.jpg',
    'code/', 'code/Cargo.toml', 'notes.txt', 'outside/', 'outside/far.txt',
  ]);
  assert.equal(counts.added, 15);
  const stats = store.stats();
  assert.equal(stats.files, 6);
  assert.equal(stats.links, 2);
  const png = idOf(store, tree.dir, 'Pictures/trip/b.jpg');
  assert.deepEqual(store.factsOf(png).map(([key, value, source]) => `${key}:${value}:${source}`).filter(fact => !/^(year|month|age)/.test(fact)), ['folder:Pictures:folder', 'size:tiny:names', 'type:image:names']);
  assert.equal(store.factsOf(idOf(store, tree.dir, 'notes.txt')).find(([key]) => key === 'folder')[1], '~', 'a file in the root itself');
  assert.equal(store.factsOf(idOf(store, tree.dir, 'Pictures/linked')).length, 0, 'a link has no facts');
});

test('another drive is never walked onto (its device differs)', t => {
  const tree = tempTree(t);
  tree.file('mnt/windows/C/pagefile.sys'); tree.file('Documents/a.pdf');
  const other = path.join(tree.dir, 'mnt', 'windows');
  // A stand-in fs: the "drive" reports another device.
  const fake = { ...fs, lstatSync(where, options) { const stat = fs.lstatSync(where, options); if (Buffer.from(where).toString() === other) return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { dev: stat.dev + 1 }); return stat; } };
  const store = openStore(':memory:');
  t.after(() => store.close());
  const pass = createPass({ fs: fake, store, root: bytes(tree.dir), rootDev: fs.lstatSync(tree.dir).dev });
  store.begin(); while (!pass.step(1000)) { /* on */ } store.commit();
  assert.equal(pass.counts.otherDrives, 1);
  assert.deepEqual(listed(store, tree.dir), ['Documents/', 'Documents/a.pdf', 'mnt/']);
});

test('git: a folder holding .git is one project; its files in_repo, left out of the counts unless asked; worktrees marked; the outermost wins; never the root', t => {
  const tree = tempTree(t);
  tree.mkdir('.git'); // the root itself (a dotfiles repo): not a project
  tree.file('Pictures/a.png');
  tree.mkdir('src/app/.git'); tree.file('src/app/main.js', 'x'.repeat(100)); tree.file('src/app/doc/readme.md');
  tree.file('src/app/sub/dist/bundle.js'); // build output inside a project, no manifest beside it: skipped
  tree.file('src/app/vendor/lib/.git', 'gitdir: x'); tree.file('src/app/vendor/lib/lib.c'); // nested: part of app
  tree.file('src/app-wt/.git', 'gitdir: /x/worktrees/app-wt'); tree.file('src/app-wt/main.js');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  const projects = store.db.prepare('SELECT rel, worktree FROM repos ORDER BY rel').all().map(row => ({ ...row }));
  assert.deepEqual(projects, [{ rel: 'src/app', worktree: 0 }, { rel: 'src/app-wt', worktree: 1 }]);
  const app = idOf(store, tree.dir, 'src/app');
  assert.deepEqual(store.factsOf(app), [['project', 'src/app', 'folder']]);
  assert.equal(store.get(idOf(store, tree.dir, 'src/app/vendor/lib/lib.c')).repo, app, 'a nested checkout counts in the outer one');
  const stats = store.stats();
  assert.equal(stats.filesInRepos, 4);
  assert.equal(stats.filesOutside, 1);
  assert.equal(stats.projects, 2);
  assert.equal(stats.worktrees, 1);
  assert.deepEqual(stats.counts.type, { image: 1 }, 'files in projects are left out by default');
  assert.deepEqual(store.stats({ includeRepos: true }).counts.type, { image: 1, code: 3, document: 1 });
});

test('changes: added, changed, removed; a project made and unmade', t => {
  const tree = tempTree(t);
  tree.file('Documents/a.txt'); tree.file('work/x.c');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  tree.file('Documents/b.txt'); tree.file('Documents/a.txt', 'x'.repeat(20000));
  // y.c made before x.c goes, so it can't be given x.c's inode (ext4 on
  // GitHub's runners reused it, and the index rightly took it for x.c moved).
  tree.file('work/y.c');
  fs.rmSync(path.join(tree.dir, 'work', 'x.c'));
  tree.mkdir('work/.git');
  const counts = scan(store, tree.dir);
  assert.equal(counts.added, 2);
  assert.equal(counts.removed, 1);
  assert.deepEqual(listed(store, tree.dir), ['Documents/', 'Documents/a.txt', 'Documents/b.txt', 'work/', 'work/y.c']);
  assert.equal(store.factsOf(idOf(store, tree.dir, 'Documents/a.txt')).find(([key]) => key === 'size')[1], 'small', 'its facts follow its size');
  assert.equal(store.stats().filesInRepos, 1);
  fs.rmSync(path.join(tree.dir, 'work', '.git'), { recursive: true });
  scan(store, tree.dir);
  assert.equal(store.stats().filesInRepos, 0, 'no .git, no project');
  assert.equal(store.stats().projects, 0);
});

test('a rename or move keeps the row and its facts (device and inode), a folder its whole subtree; the top-level folder follows', t => {
  const tree = tempTree(t);
  tree.file('Music/album/song.mp3'); tree.file('Music/loose.mp3'); tree.mkdir('Videos');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  const song = idOf(store, tree.dir, 'Music/album/song.mp3');
  const album = idOf(store, tree.dir, 'Music/album');
  const loose = idOf(store, tree.dir, 'Music/loose.mp3');
  store.addFact(song, 'genre', 'racing', 'user');
  store.addFact(loose, 'mood', 'calm', 'user');
  fs.renameSync(path.join(tree.dir, 'Music', 'loose.mp3'), path.join(tree.dir, 'Music', 'renamed.mp3'));
  fs.renameSync(path.join(tree.dir, 'Music', 'album'), path.join(tree.dir, 'Videos', 'moved-album'));
  const counts = scan(store, tree.dir);
  assert.equal(counts.moved, 2);
  assert.equal(counts.removed, 0);
  assert.equal(idOf(store, tree.dir, 'Music/renamed.mp3'), loose);
  assert.equal(idOf(store, tree.dir, 'Videos/moved-album'), album);
  assert.equal(idOf(store, tree.dir, 'Videos/moved-album/song.mp3'), song, 'the subtree moved with its folder');
  assert.ok(store.factsOf(song).some(fact => fact.join(':') === 'genre:racing:user'));
  assert.ok(store.factsOf(loose).some(fact => fact.join(':') === 'mood:calm:user'));
  assert.equal(store.factsOf(song).find(([key]) => key === 'folder')[1], 'Videos', 'its top-level folder now');
});

test('a move found in either order: the new place listed before or after the old one', t => {
  const tree = tempTree(t);
  tree.file('a/x.txt'); tree.mkdir('z');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  const x = idOf(store, tree.dir, 'a/x.txt');
  store.addFact(x, 'tag', 'keep', 'user');
  fs.renameSync(path.join(tree.dir, 'a', 'x.txt'), path.join(tree.dir, 'z', 'x.txt'));
  scan(store, tree.dir);
  assert.equal(idOf(store, tree.dir, 'z/x.txt'), x);
  fs.renameSync(path.join(tree.dir, 'z', 'x.txt'), path.join(tree.dir, 'a', 'x.txt'));
  scan(store, tree.dir);
  assert.equal(idOf(store, tree.dir, 'a/x.txt'), x);
  assert.ok(store.factsOf(x).some(fact => fact.join(':') === 'tag:keep:user'));
});

test('a file replaced at the same name (an editor saving through a new file) keeps its row and facts', t => {
  const tree = tempTree(t);
  const file = tree.file('Documents/report.odt', 'one');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  const id = idOf(store, tree.dir, 'Documents/report.odt');
  store.addFact(id, 'project', 'thesis', 'user');
  fs.writeFileSync(`${file}.new`, 'two, longer');
  fs.renameSync(`${file}.new`, file);
  scan(store, tree.dir);
  assert.equal(idOf(store, tree.dir, 'Documents/report.odt'), id);
  assert.equal(store.get(id).ino, fs.lstatSync(file).ino);
  assert.ok(store.factsOf(id).some(fact => fact.join(':') === 'project:thesis:user'));
});

test('pruning (big indexes only): an unchanged folder is not listed again; what that misses', t => {
  const tree = tempTree(t);
  const file = tree.file('Documents/a.txt', 'one');
  tree.file('Music/b.mp3');
  // Folders changed a while ago (one changed just now isn't trusted: it's listed again).
  const old = (Date.now() - 60e3) / 1000;
  for (const folder of ['Documents', 'Music', '.']) fs.utimesSync(path.join(tree.dir, folder), old, old);
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  // A file edited in place: its folder's mtime doesn't change.
  fs.writeFileSync(file, 'x'.repeat(50000));
  tree.file('Music/c.mp3'); // a new file: its folder's mtime does
  const counts = scan(store, tree.dir, { prune: true });
  assert.ok(counts.pruned >= 1);
  assert.deepEqual(listed(store, tree.dir), ['Documents/', 'Documents/a.txt', 'Music/', 'Music/b.mp3', 'Music/c.mp3']);
  assert.equal(store.get(idOf(store, tree.dir, 'Documents/a.txt')).size, 3, 'the edit is missed by a pruned pass…');
  scan(store, tree.dir);
  assert.equal(store.get(idOf(store, tree.dir, 'Documents/a.txt')).size, 50000, '…and seen by a full one');
});

test('caps: entries and depth; a pass stopped and resumed from where it was', t => {
  const tree = tempTree(t);
  for (let i = 0; i < 6; i++) tree.file(`f${i}/x.txt`);
  tree.file('deep/1/2/3/4/5/far.txt');
  const store = openStore(':memory:');
  t.after(() => store.close());
  const counts = scan(store, tree.dir, { caps: { maxEntries: 5, maxDepth: 64, maxPassMs: 1e9 } });
  assert.equal(counts.capped, true);
  assert.equal(store.count(), 5, 'the root and four more');
  const store2 = openStore(':memory:');
  t.after(() => store2.close());
  const deep = scan(store2, tree.dir, { caps: { maxEntries: 1e6, maxDepth: 3, maxPassMs: 1e9 } });
  assert.ok(deep.tooDeep >= 1);
  assert.equal(listed(store2, tree.dir).includes('deep/1/2/3/4/5/far.txt'), false);
  // Resumed: one folder a step, stopped after two, the rest from what was pending.
  const store3 = openStore(':memory:');
  t.after(() => store3.close());
  let clock = 0;
  const first = createPass({ fs, store: store3, root: bytes(tree.dir), rootDev: fs.lstatSync(tree.dir).dev, now: () => (clock += 10) });
  first.step(1); first.step(1);
  const pending = first.pending();
  assert.ok(pending.length > 0);
  const rest = createPass({ fs, store: store3, root: bytes(tree.dir), rootDev: fs.lstatSync(tree.dir).dev, from: pending });
  while (!rest.step(1000)) { /* on */ }
  assert.equal(listed(store3, tree.dir).filter(name => name.endsWith('.txt')).length, 7);
});

test('ages move on as time passes (refreshAges), and the vals nobody uses go', t => {
  const tree = tempTree(t);
  const file = tree.file('a.txt');
  const day = 864e5;
  const then = Date.now() - 3 * day;
  fs.utimesSync(file, then / 1000, then / 1000);
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  const id = idOf(store, tree.dir, 'a.txt');
  const age = () => store.factsOf(id).find(([key]) => key === 'age')[1];
  assert.equal(age(), 'week');
  assert.equal(store.refreshAges(Date.now() + 10 * day), 1);
  assert.equal(age(), 'month');
  assert.equal(store.refreshAges(Date.now() + 10 * day), 0, 'nothing left to move');
  store.pruneVals();
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM vals WHERE key = 'age'").get().n, 1);
});

test('a deleted file\'s name is zeroed in the index file (secure_delete), never left in its free pages', t => {
  const tree = tempTree(t);
  const data = tempTree(t);
  tree.file('Documents/keep.txt'); tree.file('Documents/zz-private-diary-2026.txt');
  const file = path.join(data.dir, 'index.sqlite');
  const store = openStore(file);
  t.after(() => store.close());
  assert.equal(store.db.prepare('PRAGMA secure_delete').get().secure_delete, 1);
  scan(store, tree.dir);
  store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  assert.ok(fs.readFileSync(file).includes('zz-private-diary-2026'), 'there while the file is');
  fs.rmSync(path.join(tree.dir, 'Documents', 'zz-private-diary-2026.txt'));
  scan(store, tree.dir);
  store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM entries').get().n, 3);
  assert.ok(!fs.readFileSync(file).includes('zz-private-diary-2026'), 'not a byte of it left');
});

test('the name index (trigram FTS) only when asked: made, kept current, dropped', t => {
  const tree = tempTree(t);
  tree.file('Music/Sunset Drive.flac'); tree.file('Documents/tax-2025.pdf');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  assert.equal(store.hasFts(), false, 'off by default');
  assert.throws(() => store.db.prepare("SELECT rowid FROM names_fts WHERE names_fts MATCH 'unse'").all());
  store.setFts(true);
  const find = text => store.db.prepare('SELECT rowid FROM names_fts WHERE names_fts MATCH ?').all(`"${text}"`).map(row => row.rowid);
  assert.deepEqual(find('unset'), [idOf(store, tree.dir, 'Music/Sunset Drive.flac')]);
  tree.file('Music/sunsets.mp3');
  scan(store, tree.dir);
  assert.equal(find('unset').length, 2, 'new names indexed as they come');
  fs.rmSync(path.join(tree.dir, 'Documents', 'tax-2025.pdf'));
  scan(store, tree.dir);
  assert.deepEqual(find('tax-'), [], 'gone names leave it');
  store.setFts(false);
  assert.equal(store.hasFts(), false);
  tree.file('Music/after.mp3');
  scan(store, tree.dir); // no triggers left behind
});

test('a name that isn\'t UTF-8 is indexed by its bytes', t => {
  const tree = tempTree(t);
  const odd = Buffer.concat([Buffer.from(path.join(tree.dir, 'caf')), Buffer.from([0xe9]), Buffer.from('.txt')]);
  fs.writeFileSync(odd, 'x');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  const row = store.db.prepare('SELECT id FROM entries WHERE parent IS NOT NULL').get();
  assert.equal(store.pathOf(row.id), odd.toString('latin1'));
});

// ── The process ───────────────────────────────────────────────────────────
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return true; await new Promise(resolve => setTimeout(resolve, 20)); }
  return false;
};

test('the index running: a first pass, then a watch\'s change seen; switching the name index on between passes', async t => {
  const tree = tempTree(t);
  const data = tempTree(t);
  tree.file('Pictures/a.png');
  const statuses = [];
  const index = run({ root: bytes(tree.dir), file: path.join(data.dir, 'index.sqlite'), exclude: [] }, message => statuses.push(message.status));
  t.after(() => index.stop());
  assert.ok(await until(() => index.status.state === 'ready' && index.status.watch.mode === 'live'));
  assert.equal(index.status.stats.files, 1);
  assert.equal(index.status.stats.counts, undefined, 'the status is numbers only: no folder or project names');
  assert.ok(index.status.stats.files >= 0 && JSON.stringify(index.status).indexOf('Pictures') === -1);
  assert.equal(index.status.watch.watches, 2, 'the root and Pictures');
  tree.file('Pictures/b.png');
  assert.ok(await until(() => index.status.stats?.files === 2), 'the new file, through its folder\'s watch');
  assert.equal(index.status.lastPass.kind, 'changes');
  // A folder made since: watched at once (not at the next full pass), so what's put in it is seen too.
  tree.mkdir('Pictures/new');
  assert.ok(await until(() => index.status.stats?.folders === 3 && index.status.watch.watches === 3));
  tree.file('Pictures/new/c.png');
  assert.ok(await until(() => index.status.stats?.files === 3), 'a file in the new folder, through its own watch');
  index.message({ type: 'options', fts: true });
  assert.ok(await until(() => index.status.fts === true));
  assert.ok(statuses.length >= 3);
});

test('watches: past the budget, or none left, every watch is let go and the timer takes over (said in the status)', async t => {
  const tree = tempTree(t);
  const data = tempTree(t);
  tree.file('a/x'); tree.file('b/y');
  const few = run({ root: bytes(tree.dir), file: path.join(data.dir, 'one.sqlite'), watchBudget: 1 }, () => {});
  t.after(() => few.stop());
  assert.ok(await until(() => few.status.state === 'ready'));
  assert.deepEqual(few.status.watch, { mode: 'timer', watches: 0, budget: 1, reason: 'too-many-folders' });
  let made = 0;
  const closed = [];
  const none = run({ root: bytes(tree.dir), file: path.join(data.dir, 'two.sqlite') }, () => {}, {
    watch: () => { if (++made > 1) throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); return { close: () => closed.push(1), on() {} }; },
  });
  t.after(() => none.stop());
  assert.ok(await until(() => none.status.state === 'ready'));
  assert.equal(none.status.watch.reason, 'no-watches-left');
  assert.equal(closed.length, 1, 'the one it had is given back');
});

test('the watch budget: 100,000, or half the system\'s inotify watches if that\'s less (read once); unreadable, 100,000', async t => {
  assert.equal(watchBudgetOf(() => '524288\n'), 100_000);
  assert.equal(watchBudgetOf(() => '130054\n'), 65_027);
  assert.equal(watchBudgetOf(() => '8192'), 4096);
  assert.equal(watchBudgetOf(() => { throw Object.assign(new Error('no /proc'), { code: 'ENOENT' }); }), 100_000);
  for (const text of ['', 'lots', '-1', '0', '1e400']) assert.equal(watchBudgetOf(() => text), 100_000, JSON.stringify(text));
  // The index's own: what the system allows, halved.
  const tree = tempTree(t);
  const data = tempTree(t);
  tree.file('a/x'); tree.file('b/y');
  let reads = 0;
  const index = run({ root: bytes(tree.dir), file: path.join(data.dir, 'index.sqlite') }, () => {}, { watchLimit: () => { reads++; return '4\n'; } });
  t.after(() => index.stop());
  assert.ok(await until(() => index.status.state === 'ready'));
  assert.deepEqual(index.status.watch, { mode: 'timer', watches: 0, budget: 2, reason: 'too-many-folders' }, 'the root, a and b: more than 2');
  assert.equal(reads, 1);
});

test('as a process: its files 0600; the switch off stops it and deletes the index, and only the index', async t => {
  const tree = tempTree(t);
  const data = tempTree(t);
  tree.file('Documents/a.txt');
  const dir = path.join(data.dir, 'atmos', 'files-index');
  fs.mkdirSync(path.dirname(dir), { mode: 0o700 });
  let prefs = { on: false, includeRepos: false, fts: false };
  const statuses = [];
  const lowered = [];
  const children = [];
  const index = createFileIndex({
    fs,
    fork: () => {
      const child = fork(require.resolve('./files-index-worker.cjs'), [], { stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } });
      children.push(child);
      return { pid: child.pid, post: message => child.send(message), onMessage: fn => child.on('message', fn), onExit: fn => child.once('exit', fn), kill: () => child.kill('SIGKILL') };
    },
    lowerIo: pid => lowered.push(pid),
    dir, root: bytes(tree.dir),
    prefs: { get: () => ({ ...prefs }), set: change => { prefs = { ...prefs, ...change.index }; } },
    onStatus: status => statuses.push(status),
  });
  t.after(() => { for (const child of children) try { child.kill('SIGKILL'); } catch { /* gone */ } });
  assert.equal(index.boot(), false, 'off by default: nothing started');
  assert.equal(fs.existsSync(dir), false);
  await index.setOn(true);
  assert.ok(await until(() => index.status().state === 'ready'));
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, 'index.sqlite')).mode & 0o777, 0o600);
  assert.equal(index.status().stats.files, 1);
  assert.deepEqual(lowered, [children[0].pid]);
  const reply = await index.request('stats');
  assert.equal(reply.ok, true);
  // The questions (files-query.cjs), answered by its process.
  const rings = await index.request('rings', { includeRepos: false });
  assert.deepEqual(rings.value.rings.find(ring => ring.key === 'type').values.map(value => [value.value, value.count]), [['document', 1]]);
  const page = await index.request('files', { filters: [{ key: 'type', value: 'document' }] });
  assert.equal(page.value.rows[0].path, bytes(path.join(tree.dir, 'Documents', 'a.txt')));
  assert.equal((await index.request('resolve', { id: page.value.rows[0].id })).value.path, page.value.rows[0].path);
  assert.equal((await index.request('files', { filters: [] })).code, 'EINVAL', 'a question out of bounds');
  assert.equal((await index.request('drop table')).code, 'EINVAL', 'only the questions it knows');
  // Something else in its folder is never touched.
  fs.writeFileSync(path.join(dir, 'not-the-index.txt'), 'mine');
  await index.setOn(false);
  assert.equal(children[0].exitCode !== null || children[0].signalCode !== null, true, 'its process gone');
  for (const name of FILES) assert.equal(fs.existsSync(path.join(dir, name)), false, `${name} deleted`);
  assert.equal(fs.readFileSync(path.join(dir, 'not-the-index.txt'), 'utf8'), 'mine');
  assert.equal(index.status().state, 'off');
  fs.rmSync(path.join(dir, 'not-the-index.txt'));
  // Left over while it was off (a crash, say): deleted as Atmos starts.
  fs.writeFileSync(path.join(dir, 'index.sqlite'), 'old');
  index.boot();
  assert.equal(fs.existsSync(dir), false, 'its folder too, once empty');
});

test('the index\'s folder: a link in its place is refused', t => {
  const data = tempTree(t);
  const elsewhere = data.mkdir('elsewhere');
  const dir = path.join(data.dir, 'atmos', 'files-index');
  fs.mkdirSync(path.dirname(dir));
  fs.symlinkSync(elsewhere, dir);
  const index = createFileIndex({ fs, fork: () => { throw new Error('not started'); }, dir, root: '/', prefs: { get: () => ({ on: true }), set() {} } });
  assert.throws(() => index.start(), { code: 'ENOTDIR' });
});
