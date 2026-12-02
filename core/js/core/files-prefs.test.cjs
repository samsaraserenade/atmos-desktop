'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFilesPrefs, cleanPrefs } = require('./files-prefs.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const file = () => path.join(tempDir(path.join(os.tmpdir(), 'atmos-files-prefs-')), 'files-prefs.json');

test('Atmos Files\' settings: on, hidden files hidden, by name, until changed; kept in its file', () => {
  const where = file();
  const prefs = createFilesPrefs(where);
  assert.deepEqual(prefs.get(), { enabled: true, hidden: false, sort: { key: 'name', descending: false }, view: 'sections', zoom: 2, handler: { on: false, previous: null }, index: { on: false, includeRepos: false, fts: false, hidden: false }, player: { volume: 0.8, shuffle: false, repeat: 'off' }, last: null });
  prefs.set({ hidden: true, sort: { key: 'size', descending: true }, view: 'details', zoom: 4 });
  assert.deepEqual(createFilesPrefs(where).get(), { enabled: true, hidden: true, sort: { key: 'size', descending: true }, view: 'details', zoom: 4, handler: { on: false, previous: null }, index: { on: false, includeRepos: false, fts: false, hidden: false }, player: { volume: 0.8, shuffle: false, repeat: 'off' }, last: null });
  prefs.set({ enabled: false });
  assert.equal(createFilesPrefs(where).enabled(), false);
});

test('what isn\'t a setting is passed over, as it\'s set and as it\'s read back', () => {
  const prefs = createFilesPrefs(file());
  prefs.set({ hidden: 'yes', sort: { key: 'rm -rf' }, view: { path: '/x', view: 'grid' }, extra: 1 });
  prefs.set({ view: 'gallery', zoom: 9 });
  prefs.set({ zoom: 1.5 });
  assert.deepEqual(prefs.get(), { enabled: true, hidden: false, sort: { key: 'name', descending: false }, view: 'sections', zoom: 2, handler: { on: false, previous: null }, index: { on: false, includeRepos: false, fts: false, hidden: false }, player: { volume: 0.8, shuffle: false, repeat: 'off' }, last: null });
  assert.deepEqual(cleanPrefs({ enabled: 'no', view: 'huge', plain: 'immersive', views: { '/a': 'grid' }, sort: null }), { enabled: true, hidden: false, sort: { key: 'name', descending: false }, view: 'sections', zoom: 2, handler: { on: false, previous: null }, index: { on: false, includeRepos: false, fts: false, hidden: false }, player: { volume: 0.8, shuffle: false, repeat: 'off' }, last: null });
});

test('the view you chose (sections or details) and the zoom: one for every folder, the last chosen kept', () => {
  const where = file();
  const prefs = createFilesPrefs(where);
  for (const view of ['details', 'sections', 'details']) prefs.set({ view });
  for (const zoom of [0, 3, 1]) prefs.set({ zoom });
  assert.equal(createFilesPrefs(where).get().view, 'details');
  assert.equal(createFilesPrefs(where).get().zoom, 1);
});

test('the five views before 30 Nov (list, grid, compact, immersive, albums) read as sections', () => {
  for (const view of ['list', 'grid', 'compact', 'immersive', 'albums']) assert.equal(cleanPrefs({ view, plain: 'grid' }).view, 'sections', view);
  assert.equal('plain' in cleanPrefs({ plain: 'grid' }), false);
});

test('the folder you were last in: kept for next time; nothing that isn\'t an absolute path', () => {
  const where = file();
  const prefs = createFilesPrefs(where);
  prefs.set({ last: '/home/me/Projects/atmos' });
  assert.equal(createFilesPrefs(where).get().last, '/home/me/Projects/atmos', 'after a restart');
  for (const bad of ['relative/path', '', 42, '/a\nb', `/${'x'.repeat(5000)}`]) {
    prefs.set({ last: bad });
    assert.equal(prefs.get().last, '/home/me/Projects/atmos', JSON.stringify(bad).slice(0, 20));
  }
  prefs.set({ last: null });
  assert.equal(prefs.get().last, null, 'forgotten');
  assert.equal(cleanPrefs({ last: '../etc' }).last, null);
});

