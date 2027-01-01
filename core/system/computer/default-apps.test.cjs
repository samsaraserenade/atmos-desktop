'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('./default-apps.cjs');

test('gio mime: the default and the registered apps', () => {
  const text = 'Default application for “image/png”: imv.desktop\nRegistered applications:\n\timv.desktop\n\tbrave-browser.desktop\nRecommended applications:\n\timv.desktop\n';
  assert.deepEqual(A.readGioMime(text), { default: 'imv.desktop', registered: ['imv.desktop', 'brave-browser.desktop'] });
  assert.deepEqual(A.readGioMime('No default applications for “audio/flac”\n'), { default: null, registered: [] });
});

test('default apps: listed apps only, set for every type of the group that lists it, never one gio doesn\'t list', async () => {
  const calls = [];
  const mime = { 'image/png': 'Default application for “image/png”: brave-browser.desktop\nRegistered applications:\n\timv.desktop\n\tbrave-browser.desktop\n\tkrita_png.desktop\n', 'image/jpeg': 'Registered applications:\n\timv.desktop\n' };
  const run = async (file, args) => { calls.push(args); return args.length === 3 ? { code: 0, stdout: mime[args[2]] || '', stderr: '' } : { code: 0, stdout: '', stderr: '' }; };
  const apps = A.createDefaultApps({ run, exists: () => true,
    entryFor: id => ({ name: id.replace('.desktop', '') }), listed: id => id !== 'krita_png.desktop', runsIt: id => id === 'wine.desktop' });
  const pictures = (await apps.get()).groups.find(group => group.id === 'pictures');
  assert.deepEqual(pictures.apps.map(app => app.id), ['imv.desktop', 'brave-browser.desktop'], 'the hidden helper left out, most types first');
  assert.equal(pictures.current, 'brave-browser.desktop');
  calls.length = 0;
  await apps.set('pictures', 'imv.desktop');
  assert.deepEqual(calls.filter(args => args.length === 4), [['mime', '--', 'image/png', 'imv.desktop'], ['mime', '--', 'image/jpeg', 'imv.desktop']]);
  assert.match((await apps.set('pictures', 'evil.desktop')).error, /doesn’t open/);
  assert.match((await apps.set('nope', 'imv.desktop')).error, /Not something/);
});
