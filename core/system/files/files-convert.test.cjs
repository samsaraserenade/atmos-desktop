'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('./host/files-tools.cjs');

const ids = list => list.map(([id]) => id);

test('what a file can become: every format and size offered is one the main process makes, by the name it says', async () => {
  const { sizesFor, newName } = await import('./convert.js');
  const own = { width: 3840, height: 2160 };
  for (const kind of Object.keys(T.PRESETS)) {
    for (const preset of T.PRESETS[kind]) {
      const sizes = sizesFor(kind, preset.id, own);
      assert.equal(sizes.length > 0, preset.sized !== false, `${kind}/${preset.id}`);
      for (const id of sizes.length ? ids(sizes) : [null]) {
        assert.ok(T.convertCommand('mov', preset, id), `${kind}/${preset.id}/${id}`);
        assert.equal(newName('a film.v2.MOV', preset.id, id), T.convertedName('a film.v2.MOV', preset, id));
      }
    }
  }
});

test('its sizes: a picture\'s in pixels, none too small; a video\'s only smaller ones; a GIF of a video never large', async () => {
  const { sizesFor } = await import('./convert.js');
  assert.deepEqual(sizesFor('motion', 'gif', { width: 800, height: 800 }).map(([, label]) => label), ['800 × 800', '400 × 400', '200 × 200']);
  assert.deepEqual(ids(sizesFor('image', 'png', { width: 40, height: 40 })), [null, 'half']);
  assert.deepEqual(sizesFor('video', 'mp4', { width: 3840, height: 2160 }).map(([, label]) => label), ['4K', '1080p', '720p', '480p']);
  assert.deepEqual(ids(sizesFor('video', 'mp4', { width: 720, height: 1280 })), [null, '480']);
  assert.deepEqual(ids(sizesFor('video', 'gif', { width: 1920, height: 1080 })), ['720', '480', '360']);
  assert.deepEqual(ids(sizesFor('video', 'gif', { width: 320, height: 240 })), [null]);
  assert.deepEqual(sizesFor('image', 'png', null).map(([, label]) => label), ['Full', 'Half', 'Quarter'], 'several at once');
});

test('Convert is for files of one kind: GIFs their own, with other pictures as pictures', async () => {
  const { convertKind } = await import('./convert.js');
  const files = (...names) => names.map(name => ({ name, kind: 'file' }));
  assert.equal(convertKind(files('a.gif', 'b.GIF')), 'motion');
  assert.equal(convertKind(files('a.gif', 'b.png')), 'image');
  assert.equal(convertKind(files('a.mp4')), 'video');
  assert.equal(convertKind(files('a.flac', 'b.mp3')), 'audio');
  assert.equal(convertKind(files('a.png', 'b.mp4')), null);
  assert.equal(convertKind(files('a.txt')), null);
});
