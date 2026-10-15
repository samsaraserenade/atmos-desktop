'use strict';
// Atmos Files' index, its questions (files-query.cjs; docs/ATMOS_FILES.md,
// Phase 1, stage 2): rings, planets and their moons, a planet's files; one
// switch (files in code projects) the same for every answer; the limits.
// A small tree made here under the OS's temp folder, removed after.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openStore } = require('./files-index-store.cjs');
const { createPass } = require('./files-index-scan.cjs');
const { createQuery, LIMITS, RING_KEYS } = require('./files-query.cjs');

const latin1 = text => Buffer.from(text, 'utf8').toString('latin1');
const DAY = 864e5;

function indexed(t, files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-query-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, { size = 1, daysAgo = 100 } = {}] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'x'.repeat(size));
    const when = (Date.now() - daysAgo * DAY) / 1000;
    fs.utimesSync(full, when, when);
  }
  const store = openStore(':memory:');
  t.after(() => store.close());
  const pass = createPass({ fs, store, root: latin1(dir), rootDev: fs.lstatSync(dir).dev });
  store.begin(); while (!pass.step(1000)) { /* on */ } store.commit();
  return { dir, store, query: createQuery(store) };
}
const ring = (answer, key) => answer.rings.find(each => each.key === key);
const valuesOf = (answer, key) => Object.fromEntries(ring(answer, key).values.map(each => [each.value, each.count]));

const TREE = {
  'Pictures/a.png': { daysAgo: 1 }, 'Pictures/b.jpg': { daysAgo: 2 }, 'Pictures/trip/c.jpg': { size: 20000, daysAgo: 400 },
  'Music/d.flac': { size: 2e6 }, 'Music/e.mp3': {},
  'Documents/f.pdf': {},
  'code/app/.git/HEAD': {}, 'code/app/main.js': { daysAgo: 0 }, 'code/app/logo.png': {}, 'code/app/README.md': {},
};

test('rings: every facet\'s values with counts, bytes and recent files; a ring of one value isn\'t shown; projects their own ring', t => {
  const { query } = indexed(t, TREE);
  const answer = query.rings();
  assert.deepEqual(answer.rings.map(each => each.key), [...RING_KEYS]);
  assert.deepEqual(answer.total, { files: 6, bytes: 20000 + 2e6 + 4, recent: 2 });
  assert.deepEqual(valuesOf(answer, 'type'), { image: 3, audio: 2, document: 1 });
  assert.deepEqual(valuesOf(answer, 'folder'), { Pictures: 3, Music: 2, Documents: 1 });
  assert.deepEqual(valuesOf(answer, 'project'), { 'code/app': 3 }, 'a project is counted by its own files');
  assert.equal(ring(answer, 'project').shown, false, 'one project: nothing to compare');
  assert.equal(ring(answer, 'type').shown, true);
  assert.equal(ring(answer, 'type').values.find(each => each.value === 'image').recent, 2);
  assert.deepEqual(valuesOf(answer, 'size'), { tiny: 4, small: 1, medium: 1 });
});

test('"Count files in code projects": one switch, the same in the sun, every ring, every planet, every moon and every list', t => {
  const { query } = indexed(t, TREE);
  const off = query.rings({ includeRepos: false });
  const on = query.rings({ includeRepos: true });
  assert.equal(off.total.files, 6);
  assert.equal(on.total.files, 9);
  assert.deepEqual(valuesOf(on, 'type'), { image: 4, audio: 2, document: 2, code: 1 });
  assert.deepEqual(valuesOf(on, 'folder'), { Pictures: 3, Music: 2, Documents: 1, code: 3 });
  assert.deepEqual(valuesOf(off, 'project'), valuesOf(on, 'project'), 'the project ring itself either way');
  // Every ring adds up to the sun's files (each file has one value of each key).
  for (const answer of [off, on]) for (const key of ['type', 'folder', 'year', 'month', 'age', 'size']) {
    assert.equal(Object.values(valuesOf(answer, key)).reduce((a, b) => a + b, 0), answer.total.files, `${key} adds up`);
  }
  assert.equal(query.planet({ key: 'type', value: 'image' }, { includeRepos: false }).count, 3);
  assert.equal(query.planet({ key: 'type', value: 'image' }, { includeRepos: true }).count, 4);
  assert.equal(query.files({ filters: [{ key: 'type', value: 'image' }] }).total, 3);
  assert.equal(query.files({ filters: [{ key: 'type', value: 'image' }], includeRepos: true }).total, 4);
  // A project's own files are its, whatever the switch says.
  assert.equal(query.files({ filters: [{ key: 'project', value: 'code/app' }] }).total, 3);
  assert.equal(query.files({ filters: [{ key: 'project', value: 'code/app' }, { key: 'type', value: 'image' }] }).total, 1);
  const moonsOn = query.planet({ key: 'type', value: 'image' }, { includeRepos: true }).moons;
  assert.ok(moonsOn.some(moon => moon.key === 'project' && moon.value === 'code/app' && moon.count === 1), 'the project a moon when its files count');
  assert.ok(!query.planet({ key: 'type', value: 'image' }).moons.some(moon => moon.key === 'project'));
});

test('a planet: its numbers and its moons (the values most found with it, never its own key)', t => {
  const { query } = indexed(t, TREE);
  const images = query.planet({ key: 'type', value: 'image' });
  assert.equal(images.count, 3);
  assert.equal(images.sampled, false);
  assert.ok(images.moons.every(moon => moon.key !== 'type'));
  assert.deepEqual(images.moons.find(moon => moon.key === 'folder'), { key: 'folder', value: 'Pictures', count: 3 });
  assert.ok(images.moons[0].count >= images.moons.at(-1).count, 'most found first');
  const project = query.planet({ key: 'project', value: 'code/app' });
  assert.equal(project.count, 3);
  assert.deepEqual(project.moons.find(moon => moon.key === 'type' && moon.value === 'code'), { key: 'type', value: 'code', count: 1 });
  assert.deepEqual(query.planet({ key: 'type', value: 'spreadsheet' }), { key: 'type', value: 'spreadsheet', count: 0, bytes: 0, recent: 0, moons: [], sampled: false });
});

test('files: a page at a time, sorted, never past the limits; a facet the index hasn\'t is no files', t => {
  const { query, dir } = indexed(t, TREE);
  const recent = query.files({ filters: [{ key: 'type', value: 'image' }], limit: 2 });
  assert.equal(recent.total, 3);
  assert.equal(recent.rows.length, 2);
  assert.equal(recent.rows[0].path, latin1(path.join(dir, 'Pictures', 'a.png')), 'newest first');
  const next = query.files({ filters: [{ key: 'type', value: 'image' }], limit: 2, offset: 2 });
  assert.deepEqual(next.rows.map(row => path.basename(row.path)), ['c.jpg']);
  assert.deepEqual(query.files({ filters: [{ key: 'type', value: 'image' }], sort: 'size' }).rows.map(row => path.basename(row.path))[0], 'c.jpg');
  assert.deepEqual(query.files({ filters: [{ key: 'type', value: 'image' }, { key: 'folder', value: 'Pictures' }, { key: 'age', value: 'older' }] }).rows.map(row => path.basename(row.path)), ['c.jpg']);
  assert.deepEqual(query.files({ filters: [{ key: 'type', value: 'spreadsheet' }] }), { total: 0, offset: 0, rows: [] });
  for (const bad of [{ limit: LIMITS.maxPage + 1 }, { limit: 0 }, { offset: LIMITS.maxOffset + 1 }, { offset: -1 }, { sort: 'random()' }, { limit: 1.5 }]) {
    assert.throws(() => query.files({ filters: [{ key: 'type', value: 'image' }], ...bad }), { code: 'EINVAL' }, JSON.stringify(bad));
  }
  assert.throws(() => query.files({ filters: [] }), { code: 'EINVAL' });
  const one = query.resolve(recent.rows[0].id);
  assert.equal(one.path, recent.rows[0].path);
  assert.equal(query.resolve(999999), null);
  assert.throws(() => query.resolve('1'), { code: 'EINVAL' });
});

test('a ring of many values answers its biggest, the rest counted', t => {
  const files = {};
  for (let i = 0; i < LIMITS.perRing + 5; i++) files[`F${String(i).padStart(2, '0')}/x.txt`] = {};
  const { query } = indexed(t, files);
  const folders = ring(query.rings(), 'folder');
  assert.equal(folders.values.length, LIMITS.perRing);
  assert.equal(folders.more, 5);
  assert.equal(folders.others, 5);
});
