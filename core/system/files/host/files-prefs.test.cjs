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
  assert.deepEqual(prefs.get(), { hidden: false, sort: { key: 'name', descending: false }, index: { on: false, includeRepos: false, hidden: false }, preview: { on: true, width: 380 }, list: { row: 30, columns: {} }, last: null, places: [] });
  prefs.set({ hidden: true, sort: { key: 'size', descending: true } });
  assert.deepEqual(createFilesPrefs(where).get(), { hidden: true, sort: { key: 'size', descending: true }, index: { on: false, includeRepos: false, hidden: false }, preview: { on: true, width: 380 }, list: { row: 30, columns: {} }, last: null, places: [] });
});

test('what isn\'t a setting is passed over, as it\'s set and as it\'s read back', () => {
  const prefs = createFilesPrefs(file());
  prefs.set({ hidden: 'yes', sort: { key: 'rm -rf' }, view: { path: '/x', view: 'grid' }, extra: 1 });
  prefs.set({ view: 'gallery', zoom: 9 });
  prefs.set({ zoom: 1.5 });
  assert.deepEqual(prefs.get(), { hidden: false, sort: { key: 'name', descending: false }, index: { on: false, includeRepos: false, hidden: false }, preview: { on: true, width: 380 }, list: { row: 30, columns: {} }, last: null, places: [] });
  assert.deepEqual(cleanPrefs({ enabled: 'no', view: 'huge', plain: 'immersive', views: { '/a': 'grid' }, sort: null }), { hidden: false, sort: { key: 'name', descending: false }, index: { on: false, includeRepos: false, hidden: false }, preview: { on: true, width: 380 }, list: { row: 30, columns: {} }, last: null, places: [] });
});

test('the views and sizes from before Files had one view: left out, read or set', () => {
  for (const view of ['sections', 'details', 'list', 'grid', 'immersive']) assert.equal('view' in cleanPrefs({ view, zoom: 3 }), false, view);
  assert.equal('zoom' in cleanPrefs({ zoom: 3 }), false);
  const prefs = createFilesPrefs(file());
  prefs.set({ view: 'details', zoom: 1 });
  assert.equal('view' in prefs.get() || 'zoom' in prefs.get(), false);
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
  prefs.set({ last: null, places: [] });
  assert.equal(prefs.get().last, null, 'forgotten');
  assert.equal(cleanPrefs({ last: '../etc' }).last, null);
});


test('the preview panel: on and its width kept, a width out of range back to 380', () => {
  const where = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'files-prefs-')), 'files-prefs.json');
  const prefs = createFilesPrefs(where);
  assert.deepEqual(prefs.set({ preview: { on: false } }).preview, { on: false, width: 380 });
  assert.equal(createFilesPrefs(where).get().preview.on, false, 'closed, it stays closed');
  assert.deepEqual(prefs.set({ preview: { on: true } }).preview, { on: true, width: 380 });
  assert.deepEqual(prefs.set({ preview: { width: 520 } }).preview, { on: true, width: 520 });
  assert.deepEqual(createFilesPrefs(where).get().preview, { on: true, width: 520 });
  assert.deepEqual(prefs.set({ preview: { width: 99999 } }).preview, { on: true, width: 380 });
  assert.deepEqual(prefs.set({ preview: 'yes' }).preview, { on: true, width: 380 });
});

test('the list: its row height and dragged column widths kept, anything out of range left out', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'files-prefs-list-'));
  const prefs = createFilesPrefs(path.join(dir, 'files.json'));
  assert.deepEqual(prefs.get().list, { row: 30, columns: {} });
  prefs.set({ list: { row: 48 } });
  prefs.set({ list: { columns: { modified: 200, size: 9999, type: 'wide', folder: 120 } } });
  assert.deepEqual(prefs.get().list, { row: 48, columns: { modified: 200, folder: 120 } });
  prefs.set({ list: { row: 500 } });
  assert.equal(prefs.get().list.row, 30);
  assert.deepEqual(createFilesPrefs(path.join(dir, 'files.json')).get().list.columns, { modified: 200, folder: 120 });
});

test('Places in your order: kept, each once, only words', () => {
  const where = file();
  const prefs = createFilesPrefs(where);
  assert.deepEqual(prefs.set({ places: ['trash', 's:/home/me/Work', 7, '', 'trash', 'home'] }).places, ['trash', 's:/home/me/Work', 'home']);
  assert.deepEqual(createFilesPrefs(where).get().places, ['trash', 's:/home/me/Work', 'home'], 'after a restart');
  assert.deepEqual(prefs.set({ hidden: true, places: 'home' }).places, ['trash', 's:/home/me/Work', 'home'], 'not a list: as it was');
});
