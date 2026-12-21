'use strict';
// Atmos Files' index, hostile (docs/ATMOS_FILES.md, Phase 1, stage 2): the
// index is a convenience, never an authority. A real index of a small home
// is built, then its database edited by hand so its rows lie: '..' names,
// names with '/' in them, paths into Atmos's own folders, a file swapped for
// a link after it was indexed, a folder swapped for a link to one outside,
// a deleted file, a forged inode, a huge name, names with control
// characters and markup. Every way stage 2 lets a row reach Files (a
// planet's files, open by entry id) checks it in the main process; every
// path the window could then hand back (thumbnails, the viewer, Set as
// Wallpaper, drag and drop, Open) is checked as a typed path is. A name is
// passed on as the exact text it is (shown as text, never markup).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createFilesHost } = require('./files-host.cjs');
const { openStore } = require('./files-index-store.cjs');
const { createPass } = require('./files-index-scan.cjs');
const { createQuery, cleanRings, cleanPlanet } = require('./files-query.cjs');
const { plainPath } = require('./files-index-results.cjs');

const owner = { key: 9 };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const latin1 = text => Buffer.from(text, 'utf8').toString('latin1');
const blob = text => Buffer.from(text, 'utf8');

function setup(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-index-hostile-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const outside = path.join(root, 'outside');
  const write = (rel, data, base = home) => { const full = path.join(base, rel); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, data); return full; };
  write('Pictures/a.png', PNG);
  write('Pictures/swapped.png', PNG);
  write('Pictures/gone.png', PNG);
  write('Documents/b.txt', 'b');
  write('Documents/report.png', PNG);
  // A real file whose name has a control character and markup: indexed and passed on as that exact text.
  const markup = 'x\u0007<img src=x onerror=alert(1)>‮<b>.png';
  write(`Pictures/${markup}`, PNG);
  // Atmos's own folders, with things in them the index never holds.
  write('.config/atmos/extension-approvals.json', '{"secret":true}');
  write('.cache/thumbnails/normal/0123456789abcdef0123456789abcdef.png', PNG);
  write('.cache/atmos/weather.json', '{}');
  write('secret-outside.png', PNG, outside);
  const host = createFilesHost({
    fs, spawn, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(home, '.config', 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome: path.join(home, '.config'), cacheHome: path.join(home, '.cache'),
    // Open never reaches gio here: what it would open is recorded.
    execFile: (file, args, options, done) => { opened.push([file, ...args]); (typeof options === 'function' ? options : done)(null, 'image/png\n', ''); },
  });
  const opened = [];
  // The index, made as the index's process makes it, in its own folder.
  const indexDir = path.join(home, '.local', 'share', 'atmos', 'files-index');
  fs.mkdirSync(indexDir, { recursive: true, mode: 0o700 });
  const store = openStore(path.join(indexDir, 'index.sqlite'));
  t.after(() => store.close());
  const pass = createPass({ fs, store, root: latin1(home), rootDev: fs.lstatSync(home).dev });
  store.begin(); while (!pass.step(1000)) { /* on */ } store.commit();
  return { root, home, outside, host, store, query: createQuery(store), opened, markup };
}

const idOf = (store, full) => store.db.prepare('SELECT id FROM entries').all().map(row => row.id).find(id => store.pathOf(id) === latin1(full)) ?? null;
/** A row put in by hand: under `parent`, named `name` (bytes), claiming `stat`'s device and inode; type:image, so a planet lists it. */
function forge(store, parent, name, stat, kind = 0) {
  const id = Number(store.db.prepare('INSERT INTO entries(parent, name, kind, size, mtime, dev, ino, repo) VALUES (?, ?, ?, 1, 0, ?, ?, NULL)').run(parent, name, kind, stat.dev, stat.ino).lastInsertRowid);
  if (kind === 0) store.addFact(id, 'type', 'image', 'names');
  return id;
}

test('a hostile index: every row checked in the main process before Files sees it, exactly as a typed path and more', async t => {
  const { home, outside, host, store, query, opened, markup } = setup(t);
  const rootId = store.db.prepare('SELECT id FROM entries WHERE parent IS NULL').get().id;
  const pictures = idOf(store, path.join(home, 'Pictures'));
  const legit = path.join(home, 'Pictures', 'a.png');
  const aStat = fs.lstatSync(legit);
  const forged = {};
  // '..' as a name, '.' as a name, and a name with '/' and '..' in it.
  forged.dotdot = forge(store, pictures, blob('..'), aStat);
  forged.dot = forge(store, pictures, blob('.'), aStat);
  forged.climb = forge(store, pictures, blob('../../outside/secret-outside.png'), fs.lstatSync(path.join(outside, 'secret-outside.png')));
  // An absolute path as a name (the root's child): '//…' when joined.
  forged.absolute = forge(store, rootId, blob(path.join(home, '.config', 'atmos', 'extension-approvals.json')), fs.lstatSync(path.join(home, '.config', 'atmos', 'extension-approvals.json')));
  // Rows that are true paths, with the true device and inode, but into Atmos's own folders.
  const chain = (rels, stat) => {
    let parent = rootId;
    const names = rels.split('/');
    for (const name of names.slice(0, -1)) parent = store.db.prepare('SELECT id FROM entries WHERE parent = ? AND name = ?').get(parent, blob(name))?.id ?? forge(store, parent, blob(name), { dev: 0, ino: 0 }, 1);
    return forge(store, parent, blob(names.at(-1)), stat);
  };
  for (const [key, rel] of [['config', '.config/atmos/extension-approvals.json'], ['thumbnail', '.cache/thumbnails/normal/0123456789abcdef0123456789abcdef.png'], ['cache', '.cache/atmos/weather.json'], ['index', '.local/share/atmos/files-index/index.sqlite']]) {
    forged[key] = chain(rel, fs.lstatSync(path.join(home, rel)));
  }
  // A huge name (past NAME_MAX), a name with a NUL.
  forged.huge = forge(store, pictures, blob('a'.repeat(300)), aStat);
  forged.nul = forge(store, pictures, Buffer.from('a.png\0x'), aStat);
  // A real file, a forged inode.
  forged.wrongInode = forge(store, pictures, blob('a.png '), aStat); // not even its name
  store.db.prepare('UPDATE entries SET ino = ino + 12345 WHERE id = ?').run(idOf(store, path.join(home, 'Documents', 'report.png')));
  forged.reportInode = idOf(store, path.join(home, 'Documents', 'report.png'));
  store.addFact(forged.reportInode, 'type', 'image', 'names');
  // Indexed, then swapped for a link (to a file outside) or deleted.
  const swapped = path.join(home, 'Pictures', 'swapped.png');
  forged.swapped = idOf(store, swapped);
  fs.rmSync(swapped); fs.symlinkSync(path.join(outside, 'secret-outside.png'), swapped);
  forged.gone = idOf(store, path.join(home, 'Pictures', 'gone.png'));
  fs.rmSync(path.join(home, 'Pictures', 'gone.png'));
  // A folder swapped for a link to one outside holding the very same file (same device and inode): the link in the way.
  const docs = path.join(home, 'Documents');
  forged.viaLink = idOf(store, path.join(docs, 'b.txt'));
  store.addFact(forged.viaLink, 'type', 'image', 'names');
  fs.renameSync(docs, path.join(outside, 'Documents'));
  fs.symlinkSync(path.join(outside, 'Documents'), docs);
  assert.equal(fs.statSync(path.join(docs, 'b.txt')).ino, store.get(forged.viaLink).ino, 'the same file, through a link');

  // ── A planet's files (files:index-files): the index's page, then indexRows ──
  const page = query.files({ filters: [{ key: 'type', value: 'image' }], limit: 500 });
  assert.ok(page.rows.length >= Object.keys(forged).length, 'the hostile rows are in what the index answers');
  const { items, dropped } = await host.indexRows(page.rows);
  const names = items.map(item => item.name).sort();
  assert.deepEqual(names, ['a.png', markup].sort(), 'only what is there, as indexed, where Files shows things');
  assert.equal(dropped, page.rows.length - 2);
  for (const item of items) {
    assert.ok(typeof item.path === 'string' && item.path.startsWith(path.join(home, 'Pictures') + '/'));
    assert.match(item.id, /^\d+:\d+$/);
  }
  // The markup name is passed on as its exact text: nothing stripped, nothing turned into markup.
  assert.equal(items.find(item => item.name !== 'a.png').name, markup);

  // ── Open by entry id (files:index-open): resolve, check, then open as any path ──
  for (const [what, id] of Object.entries(forged)) {
    const row = query.resolve(id);
    await assert.rejects(host.openIndexed(row), error => ['ENOENT', 'EACCES', 'EINVAL'].includes(error.code), `open by id: ${what}`);
  }
  assert.equal(opened.length, 0, 'nothing reached gio');
  await assert.rejects(host.openIndexed(null), { code: 'ENOENT' });
  await assert.rejects(host.openIndexed({ id: 1, path: 42, dev: 1, ino: 1 }), { code: 'ENOENT' });
  await host.openIndexed(query.resolve(idOf(store, legit)));
  assert.equal(opened.length >= 1, true, 'the real one opens');

  // ── What the window could hand back from a row's path: each checked as a typed path ──
  const raw = id => store.pathOf(id);
  const ipc = bytes => (Buffer.from(bytes, 'latin1').toString('utf8'));
  // These take paths, never the index: what a path does there is what it does typed. The index's
  // check above is what keeps its rows out (a link a row became is refused there, and the window
  // never gets it); given the link's path by hand, the viewer shows what it leads to, as for a link
  // in any folder.
  const typed = await host.media(owner, swapped);
  const fromRow = await host.media(owner, ipc(raw(forged.swapped)));
  assert.deepEqual([fromRow.kind, fromRow.type], [typed.kind, typed.type], 'the same as typed');
  await assert.rejects(host.media(owner, ipc(raw(forged.gone))), { code: 'ENOENT' });
  await assert.rejects(host.media(owner, ipc(raw(forged.nul))), { code: 'EINVAL' });
  // Set as Wallpaper: the same.
  await assert.rejects(host.wallpaper(ipc(raw(forged.gone))), { code: 'ENOENT' });
  await assert.rejects(host.wallpaper(ipc(raw(forged.huge))), error => ['ENAMETOOLONG', 'ENOENT'].includes(error.code));
  // Drag and drop inside Files: Atmos's own data is never given away; an item must still be what was shown.
  await assert.rejects(host.dropSources(owner, { items: [{ path: ipc(raw(forged.config)), id: `${fs.lstatSync(path.join(home, '.config/atmos/extension-approvals.json')).dev}:0` }] }, path.join(home, 'Pictures')), error => ['ENOGIVE', 'ECHANGED', 'EINVAL', 'ENOENT'].includes(error.code));
  const configFile = path.join(home, '.config', 'atmos', 'extension-approvals.json');
  await assert.rejects(host.dropSources(owner, { items: [{ path: configFile, id: `${fs.lstatSync(configFile).dev}:${fs.lstatSync(configFile).ino}` }] }, path.join(home, 'Pictures')), { code: 'ENOGIVE' }, 'Atmos\'s own data: never given away, its identity right or not');
  await assert.rejects(host.dropSources(owner, { uris: [`file://${path.join(home, '.cache', 'thumbnails', 'normal', '0123456789abcdef0123456789abcdef.png')}`] }, path.join(home, 'Pictures')), { code: 'ENOGIVE' });
  // Thumbnails by whole path (as for search results): a link gets none, nothing missing is made.
  const pushed = [];
  const answered = await host.thumbs(owner, 'hostile', null, [ipc(raw(forged.swapped)), ipc(raw(forged.gone)), ipc(raw(forged.nul)), ipc(raw(forged.dotdot))], (name, url) => pushed.push([name, url]));
  assert.ok(answered.every(answer => answer.url === null), 'no thumbnail for a link, a missing file or a bad path');
});

test('hidden folders indexed (Settings\' switch, the main process\'s own): a real row in one passes; Atmos\'s own folders never do; switched off, none in one passes', async t => {
  const { home, host, store, query, opened } = setup(t);
  const rootId = store.db.prepare('SELECT id FROM entries WHERE parent IS NULL').get().id;
  const save = path.join(home, '.local', 'share', 'Terraria', 'w.wld');
  fs.mkdirSync(path.dirname(save), { recursive: true });
  fs.writeFileSync(save, 'world');
  const chain = (rel, stat) => {
    let parent = rootId;
    const names = rel.split('/');
    for (const [at, name] of names.slice(0, -1).entries()) parent = store.db.prepare('SELECT id FROM entries WHERE parent = ? AND name = ?').get(parent, blob(name))?.id ?? forge(store, parent, blob(name), fs.lstatSync(path.join(home, ...names.slice(0, at + 1))), 1);
    return forge(store, parent, blob(names.at(-1)), stat);
  };
  const world = chain('.local/share/Terraria/w.wld', fs.lstatSync(save));
  const own = ['.config/atmos/extension-approvals.json', '.cache/thumbnails/normal/0123456789abcdef0123456789abcdef.png', '.cache/atmos/weather.json', '.local/share/atmos/files-index/index.sqlite']
    .map(rel => chain(rel, fs.lstatSync(path.join(home, rel))));
  const rows = [world, ...own].map(id => query.resolve(id));
  // Off (the default): nothing with a hidden name on its way.
  assert.deepEqual((await host.indexRows(rows)).items, []);
  await assert.rejects(host.openIndexed(rows[0]), { code: 'ENOENT' });
  // On: the save, and only it.
  const { items, dropped } = await host.indexRows(rows, { hidden: true });
  assert.deepEqual(items.map(item => item.rel + '/' + item.name), ['.local/share/Terraria/w.wld']);
  assert.equal(dropped, own.length, 'Atmos\'s own data, caches and index: never, hidden names in or not');
  for (const row of rows.slice(1)) await assert.rejects(host.openIndexed(row, { hidden: true }), error => ['ENOENT', 'EACCES'].includes(error.code));
  assert.equal(opened.length, 0);
  // Shown in its folder (rev/find's Shift+Enter): the folder, it chosen; checked the same way first.
  assert.deepEqual(await host.showIndexed(rows[0], { hidden: true }), { folder: path.dirname(save), select: 'w.wld' });
  await assert.rejects(host.showIndexed(rows[0]), { code: 'ENOENT' });
  await assert.rejects(host.showIndexed(rows[1], { hidden: true }), { code: 'ENOENT' });
});

test('hostile values: rings and planets keep only well-formed text and numbers; a hostile question never reaches the index', () => {
  const rings = cleanRings({
    total: { files: -5, bytes: 'lots', recent: 3 },
    rings: [
      { key: 'type', values: [{ value: 'image', count: 3 }, { value: 'bad\u0000name', count: 1 }, { value: 'x'.repeat(5000), count: 1 }, { value: '<script>alert(1)</script>', count: 2 }, { value: 42, count: 1 }] },
      { key: 'evil', values: [{ value: 'a', count: 1 }, { value: 'b', count: 1 }] },
      { key: 'year', values: [{ value: '2026', count: 9 }] },
    ],
  });
  assert.deepEqual(rings.total, { files: 0, bytes: 0, recent: 3 });
  assert.deepEqual(rings.rings.map(ring => ring.key), ['type', 'folder', 'project', 'year', 'month', 'age', 'size'], 'only the known rings');
  assert.deepEqual(rings.rings[0].values.map(value => value.value), ['image', '<script>alert(1)</script>'], 'markup kept as text (shown as text); NUL, huge and non-text dropped');
  assert.equal(rings.rings.find(ring => ring.key === 'year').shown, false, 'one value: not a ring to show');
  assert.equal(rings.rings[0].shown, true);
  const planet = cleanPlanet({ count: 2, moons: [{ key: 'type', value: 'image', count: 1 }, { key: 'BAD KEY', value: 'x', count: 1 }, { key: 'folder', value: 'Pictures\n', count: 1 }, { key: 'folder', value: 'Pictures', count: 2 }] }, { key: 'type', value: 'image' });
  assert.deepEqual(planet.moons, [{ key: 'folder', value: 'Pictures', count: 2 }]);
  const { checkFacet, checkFilters } = require('./files-query.cjs');
  for (const facet of [null, { key: 'type' }, { key: 'Type', value: 'x' }, { key: 'type', value: '' }, { key: 'type', value: 'a\u0000' }, { key: 'type', value: 'x'.repeat(2000) }, { key: 'type', value: '\ud800' }, { key: "type'; DROP TABLE entries; --", value: 'x' }]) {
    assert.throws(() => checkFacet(facet), { code: 'EINVAL' }, JSON.stringify(facet));
  }
  assert.throws(() => checkFilters([]), { code: 'EINVAL' });
  assert.throws(() => checkFilters(Array(5).fill(0).map((_, i) => ({ key: 'type', value: `v${i}` }))), { code: 'EINVAL' }, 'at most four facets deep');
  assert.throws(() => checkFilters([{ key: 'type', value: 'a' }, { key: 'type', value: 'a' }]), { code: 'EINVAL' });
});

test('plain paths: what a row\'s path must look like', () => {
  for (const good of ['/home/me/a.png', '/a']) assert.ok(plainPath(good), good);
  for (const bad of ['', 'relative/a', '/home/me/../root', '/home/./me', '/home//me', '/home/me/', `/${'a'.repeat(256)}`, '/a\0b', `/${'a/'.repeat(2100)}a`, null, 7]) assert.equal(plainPath(bad), false, String(bad).slice(0, 40));
});

test('a hostile index, through fast search: every result the names list gives is checked as a typed path is, folders and links too', async t => {
  const { home, outside, host, store, markup } = setup(t);
  const { createNames } = require('./files-index-names.cjs');
  const Q = require('./files-search-query.cjs');
  const rootId = store.db.prepare('SELECT id FROM entries WHERE parent IS NULL').get().id;
  const pictures = idOf(store, path.join(home, 'Pictures'));
  const aStat = fs.lstatSync(path.join(home, 'Pictures', 'a.png'));
  const configDir = path.join(home, '.config', 'atmos');
  // Forged: '..' and slash names, a folder row for Atmos's own config (its true device and inode), a row
  // claiming a folder that's a file and a link that's a file, a 300-byte name; then a file swapped for a link.
  forge(store, pictures, blob('..'), aStat);
  forge(store, pictures, blob('../../outside'), fs.lstatSync(outside), 1);
  const config = forge(store, rootId, blob('.config'), fs.lstatSync(path.join(home, '.config')), 1);
  forge(store, config, blob('atmos'), fs.lstatSync(configDir), 1);
  forge(store, pictures, blob('a.png'.padEnd(6, ' ')), aStat, 1); // a "folder" that's a.png's inode
  forge(store, pictures, blob('pretend-link'), aStat, 2);
  forge(store, pictures, blob('a'.repeat(300)), aStat);
  const swapped = path.join(home, 'Pictures', 'swapped.png');
  fs.rmSync(swapped); fs.symlinkSync(path.join(outside, 'secret-outside.png'), swapped);
  const names = createNames(store);
  names.rebuild();
  // Everything the list has (a filter alone: every name), as the index's process answers a search.
  const rowsFor = query => names.search(Q.parseQuery(query), { limit: 200 }).slots.map(slot => {
    const row = store.get(names.row(slot).id);
    return { id: row.id, path: store.pathOf(row.id), kind: row.kind, size: row.size, mtime: row.mtime, dev: row.dev, ino: row.ino, ranges: [] };
  });
  const everything = [...rowsFor('modified:<100000d'), ...rowsFor('modified:>100000d')];
  assert.ok(everything.length >= 15, 'the forged rows are among what the list answers');
  const { items, dropped } = await host.indexRows(everything);
  const shown = items.map(item => `${item.kind}:${item.path.slice(home.length + 1)}`).sort();
  assert.deepEqual(shown, [
    'file:Documents/b.txt', 'file:Documents/report.png', 'file:Pictures/a.png', 'file:Pictures/gone.png'.replace('gone', 'gone'),
    `file:Pictures/${markup}`, 'folder:Documents', 'folder:Pictures',
  ].filter(entry => fs.existsSync(path.join(home, entry.slice(entry.indexOf(':') + 1)))).sort(), 'only what\'s really there, as the index says it is, where Files shows things');
  assert.ok(!shown.some(entry => entry.includes('.config') || entry.includes('swapped') || entry.includes('..') || entry.includes('pretend')));
  assert.equal(dropped, everything.length - items.length);
  // Open from a search (rev/find, Enter in Files): each forged row refused before anything opens.
  for (const row of everything.filter(row => !items.some(item => item.entry === row.id))) {
    await assert.rejects(host.openIndexed(row), error => ['ENOENT', 'EACCES', 'EINVAL'].includes(error.code));
  }
});
