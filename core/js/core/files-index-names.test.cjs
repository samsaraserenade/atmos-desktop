'use strict';
// Atmos Files' fast search: the names list (files-index-names.cjs) and the
// index's process answering searches as the disk changes. Small trees made
// here under the OS's temp folder, removed after.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openStore } = require('./files-index-store.cjs');
const { createPass } = require('./files-index-scan.cjs');
const { createNames } = require('./files-index-names.cjs');
const Q = require('./files-search-query.cjs');
const { run } = require('./files-index-worker.cjs');

const latin1 = text => Buffer.from(text, 'utf8').toString('latin1');
const DAY = 864e5;

function tree(t, files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-names-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, { size = 1, daysAgo = 100 } = {}] of Object.entries(files)) {
    const full = path.join(dir, rel);
    if (rel.endsWith('/')) { fs.mkdirSync(full, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'x'.repeat(size));
    const when = (Date.now() - daysAgo * DAY) / 1000;
    fs.utimesSync(full, when, when);
  }
  return dir;
}
function indexed(t, files) {
  const dir = tree(t, files);
  const store = openStore(':memory:');
  t.after(() => store.close());
  const pass = createPass({ fs, store, root: latin1(dir), rootDev: fs.lstatSync(dir).dev });
  store.begin(); while (!pass.step(1000)) { /* on */ } store.commit();
  const names = createNames(store);
  names.rebuild();
  const find = (query, options) => names.search(Q.parseQuery(query), options).slots.map(slot => names.relOf(slot));
  return { dir, store, names, find };
}

const HOME = {
  'report': {}, 'report-2026.pdf': { daysAgo: 1 }, 'Documents/old-report.txt': {}, 'Documents/Deep/Deeper/report.txt': {},
  'Documents/support.doc': {}, 'Pictures/Beach/IMG_0042.jpg': { size: 20 * 1024 ** 2, daysAgo: 2 }, 'Pictures/SummerBeach.png': { size: 3000, daysAgo: 400 },
  'Music/Live/beach boys.flac': {}, 'code/app/.git/HEAD': {}, 'code/app/report.js': {}, 'Downloads/draft report.pdf': {},
};

test('ranking: the whole name, its start, word starts, a part; then the shorter path, then the newer', t => {
  const { find } = indexed(t, HOME);
  assert.deepEqual(find('report'), [
    'report',                            // the whole name
    'report-2026.pdf',                   // its start, the shortest path
    'code/app/report.js',                // its start (in a project, but files in projects count by default here)
    'Documents/Deep/Deeper/report.txt',  // its start, a longer path
    'Documents/old-report.txt',          // a word start
    'Downloads/draft report.pdf',        // a word start
  ]);
  const port = find('port');
  assert.equal(port[0], 'report', 'all a part of the name: the shortest path first');
  assert.ok(port.includes('Documents/support.doc') && port.length === 7);
  const apart = find('report', { includeRepos: false });
  assert.ok(apart.indexOf('code/app/report.js') > apart.indexOf('Documents/Deep/Deeper/report.txt'), 'a code project\'s files after the rest of their access, when they don\'t count');
});

test('words in any order, phrases, excludes, globs; folders found too', t => {
  const { find } = indexed(t, HOME);
  assert.deepEqual(find('2026 report'), ['report-2026.pdf']);
  assert.deepEqual(find('"draft report"'), ['Downloads/draft report.pdf']);
  assert.deepEqual(find('report -draft -old -deep -2026'), ['report', 'code/app/report.js', 'Documents/Deep/Deeper/report.txt'], '"-deep" is about the name, not the folders');
  assert.deepEqual(find('*.png'), ['Pictures/SummerBeach.png']);
  assert.deepEqual(find('img_????.jpg'), ['Pictures/Beach/IMG_0042.jpg']);
  assert.ok(find('beach').includes('Pictures/Beach'), 'a folder is a result too');
  assert.deepEqual(find('nothing-called-this'), []);
});

test('filters: ext, type, size, modified, in (a name or a path), project', t => {
  const { find, dir } = indexed(t, HOME);
  assert.deepEqual(find('ext:png,flac').sort(), ['Music/Live/beach boys.flac', 'Pictures/SummerBeach.png']);
  assert.deepEqual(find('type:image').sort(), ['Pictures/Beach/IMG_0042.jpg', 'Pictures/SummerBeach.png']);
  assert.deepEqual(find('beach type:audio'), ['Music/Live/beach boys.flac']);
  assert.deepEqual(find('size:>10mb'), ['Pictures/Beach/IMG_0042.jpg']);
  assert.deepEqual(find('beach size:<10kb type:image'), ['Pictures/SummerBeach.png']);
  assert.deepEqual(find('modified:<7d'), ['report-2026.pdf', 'Pictures/Beach/IMG_0042.jpg'], 'filters alone: the newest first');
  assert.deepEqual(find('report in:documents').sort(), ['Documents/Deep/Deeper/report.txt', 'Documents/old-report.txt']);
  assert.deepEqual(find('report in:~/Documents/Deep'), ['Documents/Deep/Deeper/report.txt']);
  assert.deepEqual(find(`report in:${dir}/Downloads`), ['Downloads/draft report.pdf']);
  assert.deepEqual(find('report in:/etc'), [], 'outside your home: nothing');
  assert.deepEqual(find('report in:nowhere'), []);
  assert.deepEqual(find('project:app'), ['code/app/report.js']);
  assert.deepEqual(find('project:code/app report'), ['code/app/report.js']);
});

test('at most the limit; enough names starting with the first word, and the rest aren\'t looked at (said: "at least")', t => {
  const files = {};
  for (let i = 0; i < 260; i++) files[`many/file-${String(i).padStart(3, '0')}.txt`] = {};
  files['many/profile.txt'] = {};
  const { names, find } = indexed(t, files);
  const found = names.search(Q.parseQuery('fil'), { limit: 200 }); // (a short first word: the names starting with it first)
  assert.equal(found.slots.length, 200);
  assert.equal(found.matched, 260, 'those starting with it');
  assert.equal(found.capped, true);
  assert.ok(!found.slots.some(slot => names.relOf(slot) === 'many/profile.txt'), 'a part of a name can\'t beat its start');
  assert.ok(find('fil', { limit: 300 }).includes('many/profile.txt'), 'with room, the parts of names too');
  const ranked = find('fil', { limit: 3 });
  assert.equal(ranked.length, 3);
  assert.ok(ranked.every(rel => rel.startsWith('many/file-')), 'the best three of the heap');
});

test('folders removed at once: everything under each goes, however deep, and nothing else', t => {
  const files = { 'keep/report.txt': {} };
  for (let n = 0; n < 6; n++) { files[`gone${n}/a/b/report-${n}.txt`] = {}; files[`gone${n}/report-top-${n}.txt`] = {}; }
  const { dir, store, names, find } = indexed(t, files);
  const idOf = rel => store.db.prepare('SELECT id FROM entries').all().find(row => store.pathOf(row.id) === latin1(path.join(dir, rel)))?.id;
  const removed = new Set([0, 2, 3, 5].map(n => idOf(`gone${n}`)));
  for (const id of removed) store.remove(id);
  names.apply(new Set(), removed);
  assert.deepEqual(find('report').sort(), ['gone1/a/b/report-1.txt', 'gone1/report-top-1.txt', 'gone4/a/b/report-4.txt', 'gone4/report-top-4.txt', 'keep/report.txt']);
  assert.deepEqual(find('b').sort(), ['gone1/a/b', 'gone4/a/b'], 'the removed folders\' own subfolders too');
});

// One pass over the disk, its changes noted as the index's process notes them (files-index-worker.cjs), then applied (to one list or several).
function passApplied(store, names, dir) {
  const touched = new Set(), removed = new Set(), inserted = new Set();
  const logged = Object.create(store);
  for (const method of ['insert', 'update', 'setRepo', 'move', 'setProject', 'clearProject']) {
    logged[method] = (...args) => {
      const result = store[method](...args);
      touched.add(method === 'insert' ? result : args[0]);
      if (method === 'insert') inserted.add(result);
      return result;
    };
  }
  logged.remove = id => { store.remove(id); removed.add(id); };
  const pass = createPass({ fs, store: logged, root: latin1(dir), rootDev: fs.lstatSync(dir).dev });
  store.begin(); while (!pass.step(1000)) { /* on */ } store.commit();
  for (const each of [names].flat()) each.apply(touched, removed, inserted);
  return { touched, removed };
}

test('a folder moved out of one deleted in the same pass keeps everything under it', t => {
  const { dir, store, names, find } = indexed(t, { 'A/B/inner/deep-file.txt': {}, 'A/B/b-file.txt': {}, 'A/a-file.txt': {}, 'C/c-file.txt': {} });
  // mv A/B C/ && rm -r A, seen in one pass: B moves (touched) before A goes (removed).
  fs.renameSync(path.join(dir, 'A', 'B'), path.join(dir, 'C', 'B'));
  fs.rmSync(path.join(dir, 'A'), { recursive: true });
  const { touched, removed } = passApplied(store, names, dir);
  assert.ok(touched.size && removed.size, 'a move and a removal in the one pass');
  const moved = ['C/B/b-file.txt', 'C/B/inner/deep-file.txt', 'C/c-file.txt'];
  assert.deepEqual(find('file').sort(), moved);
  assert.deepEqual(find('inner'), ['C/B/inner']);
  assert.deepEqual(find('file in:~/C/B').sort(), moved.slice(0, 2));
  names.rebuild();
  assert.deepEqual(find('file').sort(), moved, 'as the list made again from the store says');
});

test('ids the store gives again in the same pass: the new rows found, the old ones and what was under them gone', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const root = store.root('/home/me', { dev: 1, ino: 1 }).id;
  const add = (parent, name, kind = 0) => store.insert({ parent, name, kind, size: 1, mtime: 0, dev: 1, ino: 1 });
  const keep = add(root, 'keep', 1);
  add(keep, 'k.txt');
  const old = add(root, 'Old', 1);
  const x = add(old, 'x-old.txt');
  const g = add(old, 'G', 1);
  add(g, 'h-old.txt');
  const names = createNames(store);
  names.rebuild();
  const find = query => names.search(Q.parseQuery(query), { limit: 200 }).slots.map(slot => names.relOf(slot)).sort();
  // Old and what's in it were made last: removed, SQLite gives their ids out again, two of them
  // to rows of the same names as those that had them (G now a folder elsewhere, empty).
  store.remove(old);
  const added = [['new-a.txt', 0], ['x-old.txt', 0], ['G', 1]].map(([name, kind]) => add(keep, name, kind));
  assert.deepEqual(added, [old, x, g], 'the removed rows\' ids are the new rows\'');
  names.apply(new Set(added), new Set([old]), new Set(added));
  assert.deepEqual(find('new'), ['keep/new-a.txt']);
  assert.deepEqual(find('old'), ['keep/x-old.txt'], 'what was in the old G went with it');
  assert.deepEqual(find('g'), ['keep/G']);
  assert.deepEqual(find('k'), ['keep', 'keep/k.txt']);
});

test('a path deeper than the list follows is null, never cut short', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const root = store.root('/home/me', { dev: 1, ino: 1 }).id;
  const chain = [];
  for (let depth = 1, parent = root; depth <= 70; depth++) { parent = store.insert({ parent, name: `d${depth}`, kind: 1, dev: 1, ino: depth + 1 }); chain.push(parent); }
  const names = createNames(store);
  names.rebuild();
  const slotOf = depth => names.search(Q.parseQuery(`d${depth}`), { limit: 200 }).slots.find(slot => names.row(slot).id === chain[depth - 1]);
  assert.equal(names.relOf(slotOf(65)), Array.from({ length: 65 }, (_, i) => `d${i + 1}`).join('/'));
  assert.equal(names.pathOf(slotOf(65)), store.pathOf(chain[64]));
  assert.equal(names.relOf(slotOf(66)), null);
  assert.equal(names.pathOf(slotOf(66)), null, 'the store\'s pathOf then');
  assert.deepEqual(names.search(Q.parseQuery('d70 in:~/d1/d2'), { limit: 200 }).slots.length, 0, 'not under a path it can\'t say');
});

test('the names in chunks (one string can\'t pass V8\'s limit): the same results, at any chunk size, and as the disk changes', t => {
  const { dir, store, names } = indexed(t, { ...HOME, 'Été/Ünïcode report.txt': {}, 'many/': {} });
  const lists = [names, ...[1, 16, 64].map(chunkChars => { const each = createNames(store, { chunkChars }); each.rebuild(); return each; })];
  assert.equal(lists[0].stats().chunks, 1);
  assert.ok(lists.slice(1).every(each => each.stats().chunks > 1 && each.stats().blobChars === names.stats().blobChars));
  const QUERIES = ['report', 'port', 're', 'rep', 'beach', '2026 report', '"draft report"', 'report -draft -old', '*.png', 'img_????.jpg', 'ext:png,flac', 'type:image',
    'report in:documents', 'report in:~/Documents/Deep', 'project:app', 'modified:<7d', 'été', 'ünïcode', 'b', 'nothing-called-this'];
  const same = when => {
    for (const query of QUERIES) {
      const [want, ...others] = lists.map(each => { const found = each.search(Q.parseQuery(query), { limit: 3 }); return { found: found.slots.map(slot => each.relOf(slot)), matched: found.matched, capped: found.capped }; });
      for (const got of others) assert.deepEqual(got, want, `${when}: ${query}`);
    }
  };
  same('built');
  assert.deepEqual(lists[1].search(Q.parseQuery('report'), { limit: 200 }).slots.map(slot => lists[1].row(slot).name).sort(), ['draft report.pdf', 'old-report.txt', 'report', 'report-2026.pdf', 'report.js', 'report.txt', 'ünïcode report.txt']);
  // Names added (past the chunks there were), renamed and removed.
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(dir, 'many', `report-${i}.txt`), 'x');
  fs.renameSync(path.join(dir, 'report-2026.pdf'), path.join(dir, 'Report 2027.pdf'));
  fs.rmSync(path.join(dir, 'Music'), { recursive: true });
  passApplied(store, lists, dir);
  same('changed');
  assert.equal(lists[0].search(Q.parseQuery('report'), { limit: 200 }).matched, 47);
  for (const each of lists) each.rebuild();
  same('made again');
});

test('a result\'s path from memory is the store\'s, byte for byte; a name that isn\'t UTF-8 is left to the store', t => {
  const { dir, store, names } = indexed(t, { 'zz-top.txt': {}, 'Zz Folder/zz-inner.md': {}, 'Zz Folder/Été/zz-déjà.txt': {}, 'a/b/c/d/e/zz-deep.txt': {} });
  // A name that isn't UTF-8, added and indexed again.
  fs.writeFileSync(Buffer.concat([Buffer.from(path.join(dir, 'Zz Folder', 'zz-')), Buffer.from([0xff]), Buffer.from('.bin')]), 'x');
  const pass = createPass({ fs, store, root: latin1(dir), rootDev: fs.lstatSync(dir).dev });
  store.begin(); while (!pass.step(1000)) { /* on */ } store.commit();
  names.rebuild();
  const slots = names.search(Q.parseQuery('zz'), { limit: 200 }).slots;
  assert.ok(slots.length >= 6, String(slots.length));
  let fromMemory = 0;
  for (const slot of slots) {
    const id = names.row(slot).id;
    const mine = names.pathOf(slot);
    if (mine === null) { assert.ok(store.pathOf(id).includes('\xff'), 'only the name that isn\'t UTF-8 is left to the store'); continue; }
    assert.equal(mine, store.pathOf(id));
    fromMemory++;
  }
  assert.equal(fromMemory, slots.length - 1);
});

test('ranking: what\'s hidden, or in a hidden folder, after what isn\'t, in the same access (a better access still first)', t => {
  const dir = tree(t, { '.local/share/Terraria/terraria.cfg': {}, 'Games/terraria notes.txt': {}, 'Games/Terraria/': {}, '.terraria': {} });
  const store = openStore(':memory:');
  t.after(() => store.close());
  const pass = createPass({ fs, store, root: latin1(dir), rootDev: fs.lstatSync(dir).dev, hidden: true });
  store.begin(); while (!pass.step(1000)) { /* on */ } store.commit();
  const names = createNames(store);
  names.rebuild();
  const find = query => names.search(Q.parseQuery(query)).slots.map(slot => names.relOf(slot));
  assert.deepEqual(find('terraria'), [
    'Games/Terraria',                   // the whole name
    '.local/share/Terraria',            // the whole name, in a hidden folder
    'Games/terraria notes.txt',         // its start
    '.local/share/Terraria/terraria.cfg', // its start, in a hidden folder
    '.terraria',                        // a word start (after the dot), hidden itself
  ]);
});

test('the index\'s process answers searches, and the names list follows the disk (added, renamed, a folder moved and one deleted)', async t => {
  const dir = tree(t, { 'Documents/plan.txt': {}, 'Projects/Old/notes.md': {}, 'Projects/Old/sub/deep.md': {} });
  const data = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-names-data-')));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const replies = new Map();
  const index = run({ root: latin1(dir), file: path.join(data, 'index.sqlite') }, message => { if (message.type === 'reply') replies.set(message.id, message); });
  t.after(() => index.stop());
  let asked = 0;
  const ask = async query => {
    const id = ++asked;
    index.message({ type: 'request', id, op: 'search', args: { query } });
    for (let i = 0; i < 200 && !replies.has(id); i++) await new Promise(resolve => setTimeout(resolve, 10));
    const reply = replies.get(id);
    return reply.ok ? reply.value.items.map(item => Buffer.from(item.path, 'latin1').toString('utf8').slice(dir.length + 1)) : reply.code;
  };
  const until = async (check, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return true; await new Promise(resolve => setTimeout(resolve, 30)); } return false; };
  assert.ok(await until(() => index.status.state === 'ready' && index.status.watch.mode === 'live'));
  assert.deepEqual(await ask('plan'), ['Documents/plan.txt']);
  // Added: seen through its folder's watch.
  fs.writeFileSync(path.join(dir, 'Documents', 'plan-b.txt'), 'b');
  assert.ok(await until(async () => (await ask('plan')).length === 2), 'a new file');
  // Renamed: the old name gone, the new one found.
  fs.renameSync(path.join(dir, 'Documents', 'plan.txt'), path.join(dir, 'Documents', 'roadmap.txt'));
  assert.ok(await until(async () => (await ask('roadmap')).length === 1 && (await ask('plan')).length === 1));
  // A folder moved: what's in it found at its new place (in: by the new path).
  fs.renameSync(path.join(dir, 'Projects', 'Old'), path.join(dir, 'Documents', 'Archive'));
  const moved = await until(async () => JSON.stringify(await ask('deep in:~/Documents/Archive')) === JSON.stringify(['Documents/Archive/sub/deep.md']));
  assert.ok(moved, JSON.stringify({ deep: await ask('deep'), archive: await ask('archive'), inArchive: await ask('deep in:archive') }));
  // A folder deleted: everything in it gone from the list.
  fs.rmSync(path.join(dir, 'Documents', 'Archive'), { recursive: true });
  assert.ok(await until(async () => (await ask('deep')).length === 0 && (await ask('notes')).length === 0));
  assert.equal(await ask('x'.repeat(300)), 'EINVAL', 'a question out of bounds');
  const reply = await (async () => { const id = ++asked; index.message({ type: 'request', id, op: 'search', args: { query: 'roadmap' } }); await until(() => replies.has(id)); return replies.get(id).value; })();
  assert.deepEqual(reply.items[0].ranges, [[0, 7]], 'where the word is, to mark');
  assert.ok(Number.isFinite(reply.ms));
});

test('the list failing to be made again is said in the status, the index\'s process lives on, and the next pass makes it', async t => {
  const dir = tree(t, { 'Documents/plan.txt': {} });
  const data = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-names-data-')));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  // Too long for V8 (the review's V44), as it would be at the end of a pass.
  let fail = false;
  const makeNames = store => {
    const names = createNames(store);
    return { ...names, rebuild() { if (fail) throw new RangeError('Invalid string length'); return names.rebuild(); } };
  };
  const replies = new Map();
  // namesBatch 0: every pass's changes are a big batch, so the list is made again as each ends.
  const index = run({ root: latin1(dir), file: path.join(data, 'index.sqlite'), namesBatch: 0 }, message => { if (message.type === 'reply') replies.set(message.id, message); }, { makeNames });
  t.after(() => index.stop());
  const until = async (check, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (check()) return true; await new Promise(resolve => setTimeout(resolve, 20)); } return false; };
  let asked = 0;
  const ask = query => { const id = ++asked; index.message({ type: 'request', id, op: 'search', args: { query } }); return replies.get(id).value.items.length; };
  assert.ok(await until(() => index.status.state === 'ready'));
  assert.equal(ask('plan'), 1);
  fail = true;
  fs.writeFileSync(path.join(dir, 'Documents', 'plan-b.txt'), 'b');
  index.message({ type: 'rescan' });
  assert.ok(await until(() => index.status.state === 'error'), index.status.state);
  assert.equal(index.status.error, 'EFAIL');
  fail = false;
  index.message({ type: 'rescan' });
  assert.ok(await until(() => index.status.state === 'ready'));
  assert.equal(ask('plan'), 2, 'made again, with what the failed pass found');
});

test('sorted by size: the biggest of every match (not the first page re-sorted), folders by everything under them', t => {
  const files = {};
  for (let i = 0; i < 300; i++) files[`many/file-${String(i).padStart(3, '0')}.txt`] = { size: 10 };
  files['many/zz-file-huge.bin'] = { size: 50000 };           // not "starting with" the word: past the first pass's cap
  files['Videos/Trip/a.mp4'] = { size: 30000 };
  files['Videos/Trip/b.mp4'] = { size: 25000 };
  files['Videos/Other/c.mp4'] = { size: 1000 };
  const { names, find } = indexed(t, files);
  // Relevance: the first 200 names starting with "fil"; the huge one isn't among them.
  assert.ok(!find('fil', { limit: 200 }).includes('many/zz-file-huge.bin'));
  // By size: it's first, whatever the word's pass would have kept.
  const bySize = names.search(Q.parseQuery('fil'), { limit: 200, order: { key: 'size', descending: true } });
  assert.equal(names.relOf(bySize.slots[0]), 'many/zz-file-huge.bin');
  assert.equal(bySize.capped, false);
  assert.equal(bySize.matched, 301, 'every match counted');
  // Everything, by size (nothing typed but the sort): folders by their totals among the files.
  const all = names.search(Q.parseQuery(''), { limit: 5, order: { key: 'size', descending: true } }).slots.map(slot => [names.relOf(slot), names.sizeOf(slot)]);
  assert.deepEqual(all.slice(0, 4), [['Videos', 56000], ['Videos/Trip', 55000], ['many', 53000], ['many/zz-file-huge.bin', 50000]]);
  // Ascending, by name, by modified: in order too.
  const smallest = names.search(Q.parseQuery('mp4'), { limit: 3, order: { key: 'size', descending: false } }).slots.map(slot => names.relOf(slot));
  assert.deepEqual(smallest, ['Videos/Other/c.mp4', 'Videos/Trip/b.mp4', 'Videos/Trip/a.mp4']);
});

test('folder totals follow the disk: a file added, a folder removed', async t => {
  const dir = tree(t, { 'Music/a.flac': { size: 4000 }, 'Music/Live/b.flac': { size: 6000 }, 'Docs/x.txt': { size: 10 } });
  const data = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-names-data-')));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const replies = new Map();
  const index = run({ root: latin1(dir), file: path.join(data, 'index.sqlite') }, message => { if (message.type === 'reply') replies.set(message.id, message); });
  t.after(() => index.stop());
  let asked = 0;
  const request = async (op, args) => {
    const id = ++asked;
    index.message({ type: 'request', id, op, args });
    for (let i = 0; i < 200 && !replies.has(id); i++) await new Promise(resolve => setTimeout(resolve, 10));
    return replies.get(id);
  };
  const totals = async where => Object.fromEntries(((await request('folder-totals', { path: latin1(where) })).value || []).map(item => [item.name, item.total]));
  const until = async (check, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return true; await new Promise(resolve => setTimeout(resolve, 30)); } return false; };
  assert.ok(await until(() => index.status.state === 'ready' && index.status.watch.mode === 'live'));
  assert.deepEqual(await totals(dir), { Music: 10000, Docs: 10 });
  assert.deepEqual(await totals(path.join(dir, 'Music')), { Live: 6000 });
  assert.equal((await request('folder-totals', { path: '/etc' })).value, null, 'outside the index: nothing');
  assert.equal((await request('folder-totals', { path: latin1(path.join(dir, 'Nope')) })).value, null);
  fs.writeFileSync(path.join(dir, 'Music', 'Live', 'c.flac'), 'x'.repeat(2000));
  assert.ok(await until(async () => (await totals(dir)).Music === 12000), JSON.stringify(await totals(dir)));
  fs.rmSync(path.join(dir, 'Music', 'Live'), { recursive: true });
  assert.ok(await until(async () => (await totals(dir)).Music === 4000), JSON.stringify(await totals(dir)));
  // A search's folders carry their totals; sorted by size with nothing typed: everything.
  const found = (await request('search', { query: '', order: { key: 'size', descending: true } })).value.items;
  const music = found.find(item => Buffer.from(item.path, 'latin1').toString('utf8') === path.join(dir, 'Music'));
  assert.equal(music?.total, 4000);
  assert.ok(found.slice(0, 2).includes(music), 'with its file, the biggest');
  assert.equal(found.find(item => item.kind === 0)?.total, null, 'a file has no total');
});

test('albums: every folder of songs under a place (itself too), its first song and a cover picture beside them', t => {
  const { names, store } = indexed(t, {
    'Music/Radiohead/OK Computer/01 Airbag.mp3': {}, 'Music/Radiohead/OK Computer/02 Paranoid.flac': {}, 'Music/Radiohead/OK Computer/cover.jpg': {}, 'Music/Radiohead/OK Computer/scan.png': {},
    'Music/Radiohead/Kid A/02 Kid A.mp3': {}, 'Music/Radiohead/Kid A/01 Everything.mp3': {}, 'Music/Radiohead/Kid A/back.jpg': {},
    'Music/loose.ogg': {}, 'Music/notes.txt': {}, 'Music/.hidden/x.mp3': {}, 'Documents/song.mp3': {},
  });
  const music = store.db.prepare("SELECT id FROM entries WHERE name = CAST('Music' AS BLOB)").get()?.id ?? [...Array(200).keys()].map(id => store.get(id)).find(row => row && Buffer.from(row.name).toString() === 'Music').id;
  const pathOf = id => { const slot = names.slotOf(id); return slot < 0 ? null : names.relOf(slot); };
  const found = names.albumsUnder(music).map(album => [pathOf(album.folder), pathOf(album.first), album.cover === null ? null : pathOf(album.cover), album.tracks]);
  assert.deepEqual(found, [
    ['Music', 'Music/loose.ogg', null, 1],
    ['Music/Radiohead/Kid A', 'Music/Radiohead/Kid A/01 Everything.mp3', 'Music/Radiohead/Kid A/back.jpg', 2],
    ['Music/Radiohead/OK Computer', 'Music/Radiohead/OK Computer/01 Airbag.mp3', 'Music/Radiohead/OK Computer/cover.jpg', 2],
  ]);
});
