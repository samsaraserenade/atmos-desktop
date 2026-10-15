'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFilesPrefs, cleanPrefs, MAX_VIEWS } = require('./files-prefs.cjs');

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-files-prefs-')), 'files-prefs.json');

test('Atmos Files\' settings: on, hidden files hidden, by name, until changed; kept in its file', () => {
  const where = file();
  const prefs = createFilesPrefs(where);
  assert.deepEqual(prefs.get(), { enabled: true, hidden: false, sort: { key: 'name', descending: false }, views: {}, handler: { on: false, previous: null }, index: { on: false, includeRepos: false, fts: false } });
  prefs.set({ hidden: true, sort: { key: 'size', descending: true }, view: { path: '/home/me/Pictures', view: 'list' } });
  assert.deepEqual(createFilesPrefs(where).get(), { enabled: true, hidden: true, sort: { key: 'size', descending: true }, views: { '/home/me/Pictures': 'list' }, handler: { on: false, previous: null }, index: { on: false, includeRepos: false, fts: false } });
  prefs.set({ enabled: false });
  assert.equal(createFilesPrefs(where).enabled(), false);
});

test('what isn\'t a setting is passed over, as it\'s set and as it\'s read back', () => {
  const prefs = createFilesPrefs(file());
  prefs.set({ hidden: 'yes', sort: { key: 'rm -rf' }, view: { path: 'relative', view: 'grid' }, extra: 1 });
  prefs.set({ view: { path: '/x', view: 'gallery' } });
  assert.deepEqual(prefs.get(), { enabled: true, hidden: false, sort: { key: 'name', descending: false }, views: {}, handler: { on: false, previous: null }, index: { on: false, includeRepos: false, fts: false } });
  assert.deepEqual(cleanPrefs({ enabled: 'no', views: { '/a': 'grid', b: 'grid', '/c': 'huge' }, sort: null }), { enabled: true, hidden: false, sort: { key: 'name', descending: false }, views: { '/a': 'grid' }, handler: { on: false, previous: null }, index: { on: false, includeRepos: false, fts: false } });
});

test('folders\' views: the most recent MAX_VIEWS kept', () => {
  const prefs = createFilesPrefs(file());
  for (let n = 0; n < MAX_VIEWS + 3; n++) prefs.set({ view: { path: `/f${n}`, view: 'grid' } });
  prefs.set({ view: { path: '/f5', view: 'compact' } });
  const views = prefs.get().views;
  assert.equal(Object.keys(views).length, MAX_VIEWS);
  assert.ok(!('/f0' in views) && !('/f2' in views) && '/f3' in views && views['/f5'] === 'compact');
  assert.equal(Object.keys(views).at(-1), '/f5', 'the newest last');
});
