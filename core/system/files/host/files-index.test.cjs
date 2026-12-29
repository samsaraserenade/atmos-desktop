'use strict';
// Atmos Files' index (docs/ATMOS_FILES.md): the facts, the store,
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
const { createNames } = require('./files-index-names.cjs');
const { run, watchBudgetOf, codeOf } = require('./files-index-worker.cjs');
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

test('hidden names: out unless asked for; asked for, version control\'s and the Trash\'s still out, and apps\' caches inside hidden folders', () => {
  assert.equal(F.skipHidden('.config'), true);
  assert.equal(F.skipHidden('.config', true), false);
  assert.equal(F.skipHidden('.bashrc', true), false);
  for (const name of ['.git', '.hg', '.svn', '.Trash', '.Trash-1000']) assert.equal(F.skipHidden(name, true), true, name);
  assert.equal(F.skipHidden('Music'), false);
  assert.equal(F.skipDir('Cache'), false, 'a folder of yours called Cache');
  for (const name of ['Cache', 'GPUCache', 'Service Worker', 'shadercache']) assert.ok(F.skipDir(name, { inHidden: true }), name);
  assert.equal(F.skipDir('Worlds', { inHidden: true }), false);
  assert.ok(Object.isFrozen(F.SKIP.hidden) && Object.isFrozen(F.SKIP.inHidden));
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

test('hidden folders indexed when asked: games\' and apps\' data found; .git, the Trash and apps\' caches not; asked no more, gone again', t => {
  const tree = tempTree(t);
  tree.file('Music/a.flac'); tree.file('.bashrc');
  tree.file('.local/share/Terraria/Worlds/w.wld');
  tree.file('.config/discord/settings.json'); tree.file('.config/discord/Cache/data_0'); tree.file('.config/discord/GPUCache/x');
  tree.file('Cache/mine.txt');
  tree.file('code/.git/HEAD'); tree.file('code/main.c');
  tree.file('.Trash-1000/files/thrown.txt');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir, { hidden: true });
  assert.deepEqual(listed(store, tree.dir), [
    '.bashrc', '.config/', '.config/discord/', '.config/discord/settings.json', '.local/', '.local/share/', '.local/share/Terraria/', '.local/share/Terraria/Worlds/', '.local/share/Terraria/Worlds/w.wld',
    'Cache/', 'Cache/mine.txt', 'Music/', 'Music/a.flac', 'code/', 'code/main.c',
  ]);
  assert.ok(store.project(idOf(store, tree.dir, 'code')), 'still a project: .git is looked for, just not indexed');
  // Hidden names out again: the next pass removes them.
  const counts = scan(store, tree.dir);
  assert.deepEqual(listed(store, tree.dir), ['Cache/', 'Cache/mine.txt', 'Music/', 'Music/a.flac', 'code/', 'code/main.c']);
  assert.equal(counts.removed, 3, '.bashrc, and .config and .local with all under them');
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
  fs.renameSync(path.join(tree.dir, 'Music', 'loose.mp3'), path.join(tree.dir, 'Music', 'renamed.mp3'));
  fs.renameSync(path.join(tree.dir, 'Music', 'album'), path.join(tree.dir, 'Videos', 'moved-album'));
  const counts = scan(store, tree.dir);
  assert.equal(counts.moved, 2);
  assert.equal(counts.removed, 0);
  assert.equal(idOf(store, tree.dir, 'Music/renamed.mp3'), loose);
  assert.equal(idOf(store, tree.dir, 'Videos/moved-album'), album);
  assert.equal(idOf(store, tree.dir, 'Videos/moved-album/song.mp3'), song, 'the subtree moved with its folder');
  assert.equal(store.factsOf(song).find(([key]) => key === 'folder')[1], 'Videos', 'its top-level folder now');
});

test('a watch\'s names: only those looked at; whatever can change the folder itself takes a listing', t => {
  const tree = tempTree(t);
  tree.file('rec/a.gz', 'a'); tree.file('rec/b.gz', 'b'); tree.file('rec/c.gz', 'c'); tree.file('rec/d.gz', 'd');
  tree.file('rec/build/out.o');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  const rec = idOf(store, tree.dir, 'rec');
  const named = (...names) => scan(store, tree.dir, { from: [rec], names: new Map([[rec, new Set(names)]]), recurse: 'new' });

  // Changed, with another changed that nobody named: left for the hourly pass (the watch would have said).
  tree.file('rec/a.gz', 'aaaa'); tree.file('rec/b.gz', 'bbbb');
  let counts = named('a.gz');
  assert.deepEqual([counts.named, counts.listed, counts.seen, counts.changed], [1, 0, 1, 1]);
  assert.equal(store.get(idOf(store, tree.dir, 'rec/a.gz')).size, 4);
  assert.equal(store.get(idOf(store, tree.dir, 'rec/b.gz')).size, 1, 'not named: not looked at');
  assert.equal(store.factsOf(idOf(store, tree.dir, 'rec/a.gz')).find(([key]) => key === 'type')[1], store.factsOf(idOf(store, tree.dir, 'rec/c.gz')).find(([key]) => key === 'type')[1]);

  // A new file, and one gone.
  tree.file('rec/e.gz');
  fs.rmSync(path.join(tree.dir, 'rec', 'c.gz'));
  counts = named('e.gz', 'c.gz');
  assert.deepEqual([counts.listed, counts.added, counts.removed], [0, 1, 1]);
  assert.ok(idOf(store, tree.dir, 'rec/e.gz') && !idOf(store, tree.dir, 'rec/c.gz'));

  // A rename, in either order of the names: the same row, so its facts and id stay.
  const kept = idOf(store, tree.dir, 'rec/d.gz');
  fs.renameSync(path.join(tree.dir, 'rec', 'd.gz'), path.join(tree.dir, 'rec', 'f.gz'));
  counts = named('d.gz', 'f.gz');
  assert.deepEqual([counts.listed, counts.moved, counts.removed], [0, 1, 0]);
  assert.equal(idOf(store, tree.dir, 'rec/f.gz'), kept);
  fs.renameSync(path.join(tree.dir, 'rec', 'f.gz'), path.join(tree.dir, 'rec', 'g.gz'));
  counts = named('g.gz', 'f.gz');
  assert.deepEqual([counts.listed, counts.moved, counts.removed], [0, 1, 0]);
  assert.equal(idOf(store, tree.dir, 'rec/g.gz'), kept);

  // A name nothing's known by, and nothing's there (the folder's own name, as libuv says for a change to the folder itself).
  counts = named('rec');
  assert.deepEqual([counts.named, counts.listed, counts.seen, counts.added, counts.removed], [1, 0, 0, 0, 0]);

  // A folder made: walked into, and named so the worker watches it.
  tree.file('rec/new/inside.txt');
  counts = named('new');
  assert.deepEqual([counts.named, counts.listed], [0, 2]);
  assert.ok(idOf(store, tree.dir, 'rec/new/inside.txt'));
  // A folder gone, with everything under it.
  fs.rmSync(path.join(tree.dir, 'rec', 'new'), { recursive: true });
  counts = named('new');
  assert.equal(counts.named, 0);
  assert.ok(!idOf(store, tree.dir, 'rec/new') && !idOf(store, tree.dir, 'rec/new/inside.txt'));

  // A manifest made: build output beside it is skipped now, which only a listing can see.
  assert.ok(idOf(store, tree.dir, 'rec/build/out.o'));
  tree.file('rec/package.json', '{}');
  counts = named('package.json');
  assert.equal(counts.named, 0);
  assert.ok(!idOf(store, tree.dir, 'rec/build'), 'no longer walked');
  fs.rmSync(path.join(tree.dir, 'rec', 'package.json'));
  assert.equal(named('package.json').named, 0);

  // .git made: a project, and everything in it its files, which only a listing can see. And gone again.
  tree.mkdir('rec/.git');
  counts = named('.git');
  assert.equal(counts.named, 0);
  assert.equal(store.get(rec).repo, rec);
  assert.equal(store.get(idOf(store, tree.dir, 'rec/a.gz')).repo, rec);
  // In a project: a new file is its file, without a listing.
  tree.file('rec/h.gz');
  counts = named('h.gz');
  assert.equal(counts.named, 1);
  assert.equal(store.get(idOf(store, tree.dir, 'rec/h.gz')).repo, rec);
  fs.rmSync(path.join(tree.dir, 'rec', '.git'), { recursive: true });
  named('.git');
  assert.equal(store.get(idOf(store, tree.dir, 'rec/a.gz')).repo, null);

  // A hidden name, not indexed: nothing; a file become a link: its row made again.
  tree.file('rec/.hidden');
  counts = named('.hidden');
  assert.deepEqual([counts.named, counts.seen, counts.added], [1, 0, 0]);
  assert.equal(idOf(store, tree.dir, 'rec/.hidden'), null);
  fs.rmSync(path.join(tree.dir, 'rec', 'g.gz'));
  fs.symlinkSync('a.gz', path.join(tree.dir, 'rec', 'g.gz'));
  counts = named('g.gz');
  assert.deepEqual([counts.listed, counts.removed, counts.added], [0, 1, 1]);
  assert.equal(store.get(idOf(store, tree.dir, 'rec/g.gz')).kind, 2);

  // A folder's mtime isn't taken as listed: a pruned pass still lists it.
  const listedAt = store.get(rec).mtime;
  tree.file('rec/i.gz');
  named('i.gz');
  assert.equal(store.get(rec).mtime, listedAt);
});

test('the index running: a watch\'s names reach the pass; no name, or too many, and the folder is listed', async t => {
  const tree = tempTree(t);
  const data = tempTree(t);
  tree.file('rec/a.gz', 'a'); tree.file('rec/b.gz', 'b');
  const watches = new Map();
  let clock = 1_000_000;
  const index = run({ root: bytes(tree.dir), file: path.join(data.dir, 'index.sqlite') }, () => {}, {
    now: () => clock,
    watch: (where, fn) => { watches.set(where, fn); return { close() {} }; },
  });
  t.after(() => index.stop());
  assert.ok(await until(() => index.status.state === 'ready' && index.status.watch.watches === 2));
  const rec = watches.get(bytes(path.join(tree.dir, 'rec')));
  const pass = async fire => {
    const was = index.status.lastPass;
    fire();
    clock += 5000;
    assert.ok(await until(() => index.status.lastPass !== was && index.status.state === 'ready'));
    return index.status.lastPass;
  };

  // Written to: looked at by name, and only the bytes are out of date, for a minute at most.
  const bytesBefore = index.status.stats.bytesOutside;
  tree.file('rec/a.gz', 'aaaa');
  let last = await pass(() => rec('change', Buffer.from('a.gz')));
  assert.deepEqual([last.kind, last.named, last.listed, last.seen, last.changed], ['changes', 1, 0, 1, 1]);
  assert.equal(index.status.stats.bytesOutside, bytesBefore, 'written to, totals not counted again');
  clock += 60_000;
  tree.file('rec/a.gz', 'aaaaaa');
  await pass(() => rec('change', Buffer.from('a.gz')));
  assert.equal(index.status.stats.bytesOutside, bytesBefore + 5, 'a minute on, they are');

  // A file made: seen at once, the totals a minute later at most.
  tree.file('rec/c.gz');
  last = await pass(() => rec('rename', Buffer.from('c.gz')));
  assert.deepEqual([last.named, last.listed, last.added], [1, 0, 1]);
  assert.equal(index.status.stats.files, 2);

  // A name that isn't UTF-8 comes through as its bytes.
  const odd = Buffer.from([0x66, 0xe9, 0x2e, 0x67, 0x7a]);
  fs.writeFileSync(Buffer.concat([Buffer.from(path.join(tree.dir, 'rec') + '/'), odd]), 'x');
  last = await pass(() => rec('rename', odd));
  assert.deepEqual([last.named, last.listed, last.added], [1, 0, 1]);

  // The watch couldn't say: the whole folder.
  tree.file('rec/d.gz');
  last = await pass(() => rec('rename', null));
  assert.deepEqual([last.named, last.listed, last.added], [0, 1, 1]);

  // More at once than are worth looking up one by one: the whole folder, and a null among them stays that way.
  tree.file('rec/e.gz');
  last = await pass(() => { for (let i = 0; i < 1002; i++) rec('change', Buffer.from(`n${i}`)); });
  assert.deepEqual([last.named, last.listed, last.added], [0, 1, 1]);
  tree.file('rec/f.gz');
  last = await pass(() => { rec('change', null); rec('change', Buffer.from('a.gz')); });
  assert.deepEqual([last.named, last.listed, last.added], [0, 1, 1]);
});

test('a move found in either order: the new place listed before or after the old one', t => {
  const tree = tempTree(t);
  tree.file('a/x.txt'); tree.mkdir('z');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  const x = idOf(store, tree.dir, 'a/x.txt');
  fs.renameSync(path.join(tree.dir, 'a', 'x.txt'), path.join(tree.dir, 'z', 'x.txt'));
  scan(store, tree.dir);
  assert.equal(idOf(store, tree.dir, 'z/x.txt'), x);
  fs.renameSync(path.join(tree.dir, 'z', 'x.txt'), path.join(tree.dir, 'a', 'x.txt'));
  scan(store, tree.dir);
  assert.equal(idOf(store, tree.dir, 'a/x.txt'), x);
});

test('a file replaced at the same name (an editor saving through a new file) keeps its row', t => {
  const tree = tempTree(t);
  const file = tree.file('Documents/report.odt', 'one');
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  const id = idOf(store, tree.dir, 'Documents/report.odt');
  fs.writeFileSync(`${file}.new`, 'two, longer');
  fs.renameSync(`${file}.new`, file);
  scan(store, tree.dir);
  assert.equal(idOf(store, tree.dir, 'Documents/report.odt'), id);
  assert.equal(store.get(id).ino, fs.lstatSync(file).ino);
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
  assert.equal(scan(store, tree.dir, { caps: { maxEntries: 5, maxDepth: 64, maxPassMs: 1e9 } }).capped, true, 'full from before: still full');
  assert.equal(store.count(), 5);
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

test('an index with the old second list of names (names_fts): dropped as it opens, everything else kept', t => {
  const tree = tempTree(t);
  const data = tempTree(t);
  tree.file('Music/Sunset Drive.flac');
  const file = path.join(data.dir, 'index.sqlite');
  let store = openStore(file);
  scan(store, tree.dir);
  store.db.exec("CREATE VIRTUAL TABLE names_fts USING fts5(name, content='', contentless_delete=1, tokenize='trigram'); CREATE TRIGGER names_fts_add AFTER INSERT ON entries BEGIN INSERT INTO names_fts(rowid, name) VALUES (new.id, CAST(new.name AS TEXT)); END;");
  const was = store.count();
  store.close();
  store = openStore(file);
  t.after(() => store.close());
  assert.deepEqual(store.db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'names_fts%'").all(), []);
  assert.equal(store.count(), was);
  tree.file('Music/after.mp3');
  scan(store, tree.dir); // no trigger left behind
  assert.equal(store.count(), was + 1);
});

test('the names list: each in its own case, also where lower case is longer, past Latin-1, and over many chunks', t => {
  const tree = tempTree(t);
  const all = ['IMG_Beach.PNG', '\u0130stanbul Trip.txt', '\u65e5\u8a18.md', 'plain.txt', 'camelCaseName.js', 'Caf\u00e9.TXT'];
  for (const name of all) tree.file(name);
  const store = openStore(':memory:');
  t.after(() => store.close());
  scan(store, tree.dir);
  for (const chunkChars of [16, 1 << 18]) {
    const names = createNames(store, { chunkChars });
    names.rebuild();
    for (const name of all) {
      const slot = names.slotOf(idOf(store, tree.dir, name));
      assert.equal(names.row(slot).text, name);
      assert.equal(names.row(slot).name, name.toLowerCase());
      assert.equal(names.pathOf(slot), store.pathOf(names.row(slot).id));
    }
  }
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

test('the index running: a first pass, then a watch\'s change seen', async t => {
  const tree = tempTree(t);
  const data = tempTree(t);
  tree.file('Pictures/a.png');
  const statuses = [];
  const index = run({ root: bytes(tree.dir), file: path.join(data.dir, 'index.sqlite'), exclude: [] }, message => statuses.push(message.status));
  t.after(() => index.stop());
  assert.equal(index.status.stats, null, 'the first ever: none yet (Files says "Indexing…")');
  assert.ok(await until(() => index.status.state === 'ready' && index.status.watch.mode === 'live'));
  assert.equal(index.status.stats.files, 1);
  assert.equal(index.status.stats.counts, undefined, 'the status is numbers only: no folder or project names');
  assert.ok(index.status.stats.files >= 0 && JSON.stringify(index.status).indexOf('Pictures') === -1);
  assert.equal(index.status.watch.watches, 2, 'the root and Pictures');
  tree.file('Pictures/b.png');
  assert.ok(await until(() => index.status.lastPass?.kind === 'changes' && index.status.lastPass.added === 1), 'the new file, through its folder\'s watch');
  assert.equal(index.status.lastPass.kind, 'changes');
  // A folder made since: watched at once (not at the next full pass), so what's put in it is seen too.
  tree.mkdir('Pictures/new');
  assert.ok(await until(() => index.status.watch.watches === 3));
  const madeIn = index.status.lastPass;
  tree.file('Pictures/new/c.png');
  assert.ok(await until(() => index.status.lastPass !== madeIn && index.status.lastPass.added === 1), 'a file in the new folder, through its own watch');
  index.message({ type: 'options', includeRepos: true }); // the counts again at once
  assert.equal(index.status.stats.files, 3);
  assert.ok(statuses.length >= 3);
});

test('the index running: hidden names let in and out between passes (a whole pass each time, kept in the index), and only resumed the same way', async t => {
  const tree = tempTree(t);
  const data = tempTree(t);
  tree.file('Music/a.flac'); tree.file('.local/share/Terraria/w.wld');
  const file = path.join(data.dir, 'index.sqlite');
  const index = run({ root: bytes(tree.dir), file, exclude: [], pruneAbove: 0 }, () => {});
  let open = index;
  t.after(() => open.stop());
  assert.ok(await until(() => index.status.state === 'ready'));
  assert.equal(index.status.stats.files, 1);
  index.message({ type: 'options', hidden: true });
  assert.ok(await until(() => index.status.state === 'ready' && index.status.stats.files === 2), 'in: every folder listed though big indexes prune');
  assert.equal(index.status.lastPass.kind, 'full', 'not pruned');
  index.message({ type: 'options', hidden: false });
  assert.ok(await until(() => index.status.state === 'ready' && index.status.stats.files === 1), 'out again');
  index.stop();
  // Started again the other way (the setting changed while it wasn't running): a whole pass first.
  const store = openStore(file);
  assert.equal(store.meta('hidden'), 'false');
  // A pass stopped part way with hidden names out (as an index from before them kept it: a plain list) isn't resumed with them in.
  store.setMeta('pending', JSON.stringify([idOf(store, tree.dir, 'Music')]));
  store.close();
  const again = run({ root: bytes(tree.dir), file, exclude: [], hidden: true, pruneAbove: 0 }, () => {});
  open = again;
  assert.deepEqual([again.status.state, again.status.stats?.files], ['scanning', 1], 'the list kept is there while it\'s checked');
  assert.ok(await until(() => again.status.state === 'ready' && again.status.stats?.files === 2));
  assert.equal(again.status.lastPass.kind, 'full', 'from the root, not resumed');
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

test('the watch budget: 50,000, or a quarter of the system\'s inotify watches if that\'s less (read once); unreadable, 50,000', async t => {
  assert.equal(watchBudgetOf(() => '524288\n'), 50_000);
  assert.equal(watchBudgetOf(() => '130054\n'), 32_513);
  assert.equal(watchBudgetOf(() => '65536\n'), 16_384, 'a common limit: three quarters left for every other app');
  assert.equal(watchBudgetOf(() => '8192'), 2048);
  assert.equal(watchBudgetOf(() => { throw Object.assign(new Error('no /proc'), { code: 'ENOENT' }); }), 50_000);
  for (const text of ['', 'lots', '-1', '0', '1e400']) assert.equal(watchBudgetOf(() => text), 50_000, JSON.stringify(text));
  // The index's own: what the system allows, a quarter.
  const tree = tempTree(t);
  const data = tempTree(t);
  tree.file('a/x'); tree.file('b/y');
  let reads = 0;
  const index = run({ root: bytes(tree.dir), file: path.join(data.dir, 'index.sqlite') }, () => {}, { watchLimit: () => { reads++; return '8\n'; } });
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
  let prefs = { on: false, includeRepos: false };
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
  // An entry by its id, answered by its process.
  const { value: [found] } = await index.request('search', { query: 'a.txt' }).then(answer => ({ value: answer.value.rows || answer.value.items || [] }));
  assert.equal((await index.request('resolve', { id: found.id })).value.path, bytes(path.join(tree.dir, 'Documents', 'a.txt')));
  assert.equal((await index.request('resolve', { id: 'x' })).code, 'EINVAL', 'a question out of bounds');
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

/** createFileIndex with a stand-in process: each fork() a fake child the test ends or speaks for. */
function fakeIndex(t, { on = true } = {}) {
  const data = tempTree(t);
  const dir = path.join(data.dir, 'atmos', 'files-index');
  const children = [];
  const timers = [];
  let clock = 0;
  let prefs = { on };
  const warnings = [];
  const index = createFileIndex({
    fs, dir, root: '/',
    fork: () => {
      const child = { pid: 100 + children.length, posted: [], killed: false, exit: null, message: null };
      child.post = message => child.posted.push(message);
      child.onMessage = fn => { child.message = fn; };
      child.onExit = fn => { child.exit = fn; };
      child.kill = () => { child.killed = true; setImmediate(() => child.exit?.()); };
      children.push(child);
      return child;
    },
    prefs: { get: () => ({ ...prefs }), set: change => { prefs = { ...prefs, ...change.index }; } },
    now: () => clock,
    setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
    clearTimer: timer => { if (timer) timer.cleared = true; },
    warn: message => warnings.push(message),
  });
  return { dir, index, children, timers, warnings, tick: ms => { clock += ms; }, setPrefs: next => { prefs = { ...prefs, ...next }; } };
}
const live = timers => timers.filter(timer => !timer.cleared);

test('the index\'s process ending by itself: started again, later each time it keeps ending; never once stopped or off', async t => {
  const { index, children, timers, tick, setPrefs } = fakeIndex(t);
  assert.equal(index.start(), true);
  children[0].exit();
  assert.deepEqual(live(timers).map(timer => timer.ms), [5000], 'five seconds');
  live(timers)[0].fn(); timers.length = 0;
  assert.equal(children.length, 2, 'started again');
  tick(1000);
  children[1].exit();
  assert.deepEqual(live(timers).map(timer => timer.ms), [30000], 'ended again at once: longer');
  live(timers)[0].fn(); timers.length = 0;
  tick(11 * 60 * 1000);
  children[2].exit();
  assert.deepEqual(live(timers).map(timer => timer.ms), [5000], 'it had run well: the first wait again');
  await index.stop();
  assert.equal(live(timers).length, 0, 'stopped: no restart');
  index.start();
  setPrefs({ on: false });
  children.at(-1).exit();
  assert.equal(live(timers).length, 0, 'off: no restart');
});

test('a damaged index file (SQLite: corrupt, not a database): deleted and made again, once in ten minutes at most', async t => {
  const { dir, index, children, warnings, tick } = fakeIndex(t);
  index.start();
  fs.writeFileSync(path.join(dir, 'index.sqlite'), 'not a database');
  fs.writeFileSync(path.join(dir, 'index.sqlite-wal'), 'x');
  children[0].message({ type: 'status', status: { state: 'error', error: 'ECORRUPT' } });
  await until(() => children.length === 2);
  assert.equal(children[0].killed, true, 'the old process stopped');
  assert.equal(fs.existsSync(path.join(dir, 'index.sqlite')), false, 'the file deleted');
  assert.equal(fs.existsSync(path.join(dir, 'index.sqlite-wal')), false);
  assert.equal(children[1].posted[0].type, 'start', 'a new one started');
  assert.match(warnings.join('\n'), /damaged/);
  tick(60 * 1000);
  children[1].message({ type: 'status', status: { state: 'error', error: 'ECORRUPT' } });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(children.length, 2, 'not again within ten minutes');
  assert.equal(index.status().error, 'ECORRUPT', 'said in the status');
});

test('the worker says ECORRUPT for a file that isn\'t a database', t => {
  const tree = tempTree(t);
  const file = path.join(tree.dir, 'index.sqlite');
  fs.writeFileSync(file, 'this is no database, only text standing where the index should be'.repeat(80));
  let thrown = null;
  try { run({ root: bytes(tree.dir), file, exclude: [] }, () => {}); } catch (error) { thrown = error; }
  assert.ok(thrown, 'it couldn\'t open');
  assert.equal(codeOf(thrown), 'ECORRUPT');
  assert.equal(codeOf(Object.assign(new Error('x'), { code: 'ERR_SQLITE_ERROR', errcode: 11 | (1 << 8) })), 'ECORRUPT', 'an extended corrupt code');
  assert.equal(codeOf(Object.assign(new Error('x'), { code: 'ERR_SQLITE_ERROR', errcode: 5 })), 'ERR_SQLITE_ERROR', 'busy is not damage');
  assert.equal(codeOf(Object.assign(new Error('x'), { code: 'ENOSPC' })), 'ENOSPC');
  assert.equal(codeOf(null), 'EFAIL');
});
