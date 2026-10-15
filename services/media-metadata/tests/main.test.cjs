'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const activate = require('../main.cjs');
const { createCapability } = activate;

test('covers are written only into audio files: never a key, nor a link named like a song', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'media-metadata-')));
  const key = path.join(dir, 'id_ed25519');
  fs.writeFileSync(key, 'secret');
  fs.symlinkSync(key, path.join(dir, 'fake.mp3'));
  const capability = createCapability();
  assert.throws(() => capability.writeCoverArt(key, 'AAAA', 'image/png'), /audio file/);
  assert.throws(() => capability.writeCoverArt(path.join(dir, 'fake.mp3'), 'AAAA', 'image/png'), /audio file/);
  assert.throws(() => capability.writeCoverArt('relative.mp3', 'AAAA', 'image/png'), /absolute/);
  assert.throws(() => capability.writeCoverArt(path.join(dir, 'missing.ogg'), 'AAAA', 'image/png'), /ENOENT/);
  assert.equal(fs.readFileSync(key, 'utf8'), 'secret');
});

test('1.0.5: nothing reads files any more: no read-file-bytes handler, export or capability method', async () => {
  const handlers = new Map();
  let provided = null;
  await activate({ handle: (name, fn) => handlers.set(name, fn), provide: (name, value) => { provided = [name, value]; } });
  assert.deepEqual([...handlers.keys()], ['write-cover-art']);
  assert.equal(provided[0], 'media-metadata');
  assert.deepEqual(Object.keys(provided[1]), ['writeCoverArt']);
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'extension.json'), 'utf8'));
  assert.deepEqual(manifest.exports.ipc, { 'write-cover-art': 'official' });
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'jsmediatags.min.js')), false, 'its tag parser went with it');
});

test('1.0.5: the library\'s readTags is a stand-in: {} for any file, and it never asks the main process', async () => {
  const metadata = await import('../renderer.js');
  const asked = [];
  metadata.setInvoke((channel, ...args) => { asked.push(channel); return Promise.resolve({ ok: true }); });
  assert.deepEqual(await metadata.readTags('/music/song.mp3'), {});
  assert.deepEqual(await metadata.readTags('/home/me/.ssh/id_ed25519'), {});
  assert.deepEqual(asked, []);
  // Covers still go through.
  assert.deepEqual(await metadata.writeCoverArt('/music/song.mp3', 'AAAA', 'image/png'), { ok: true });
  assert.deepEqual(asked, ['write-cover-art']);
});
