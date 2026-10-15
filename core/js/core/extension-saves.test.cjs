'use strict';
// Files extensions save (extension-saves.cjs, atmos.files.save): a token for
// the extension that chose the file, its size asked about before any bytes
// cross, and one write in flight for each extension.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSaveTargets, TARGET_MS, MAX_BYTES } = require('./extension-saves.cjs');

const SONG = 'plugin:ove';
const bytes = n => new Uint8Array(n);
const pending = async promise => {
  let settled = false;
  promise.then(() => { settled = true; }, () => { settled = true; });
  await new Promise(resolve => setImmediate(resolve));
  return !settled;
};

test('a file chosen: its size, then that many bytes, once', async () => {
  const saves = createSaveTargets();
  const token = saves.add(SONG, '/home/me/Music/Song.wav');
  assert.match(token, /^[0-9a-f]{32}$/, '128 bits');
  assert.deepEqual(await saves.ready(SONG, token, 4), { ready: true });
  const target = saves.take(SONG, token, bytes(4));
  assert.equal(target.path, '/home/me/Music/Song.wav');
  target.release();
  assert.match((await saves.ready(SONG, token, 4)).refused, /written already/, 'once');
  assert.match(saves.take(SONG, token, bytes(4)).refused, /written already/);
  assert.deepEqual(await saves.ready(SONG, saves.add(SONG, '/home/me/Empty.txt'), 0), { ready: true }, 'an empty file is a file');
});

test('a token nobody was given, or another extension\'s, is refused before any bytes are read', async () => {
  const saves = createSaveTargets();
  const token = saves.add(SONG, '/home/me/Music/Song.wav');
  for (const [ref, asked] of [[SONG, 'f'.repeat(32)], [SONG, ''], [SONG, null], [SONG, 42], ['plugin:other', token]]) {
    assert.match((await saves.ready(ref, asked, 4)).refused, /chosen too long ago, or written already/, `${ref} ${asked}`);
    assert.match(saves.take(ref, asked, bytes(4)).refused, /chosen too long ago, or written already/);
  }
  assert.deepEqual(await saves.ready(SONG, token, 4), { ready: true }, 'still its own, after the others asked');
});

test('too big, or no size: refused before the bytes are read; bytes need their size asked about first', async () => {
  const saves = createSaveTargets({ maxBytes: 10 });
  const big = saves.add(SONG, '/a');
  assert.deepEqual(await saves.ready(SONG, big, 11), { refused: 'a file is 1 GB at most' });
  assert.match((await saves.ready(SONG, big, 1)).refused, /written already/, 'used up, as a write too big always was');
  for (const size of [-1, 1.5, NaN, '4', null, Infinity]) {
    await assert.rejects(saves.ready(SONG, saves.add(SONG, '/b'), size), TypeError, String(size));
  }
  const unasked = saves.add(SONG, '/c');
  assert.match(saves.take(SONG, unasked, bytes(1)).refused, /size wasn’t asked about first/);
  assert.match((await saves.ready(SONG, unasked, 1)).refused, /written already/, 'used up');
  const more = saves.add(SONG, '/d');
  await saves.ready(SONG, more, 4);
  assert.match(saves.take(SONG, more, bytes(5)).refused, /size wasn’t asked about first/, 'more bytes than it said');
  const text = saves.add(SONG, '/e');
  await saves.ready(SONG, text, 4);
  assert.throws(() => saves.take(SONG, text, 'abcd'), TypeError);
  assert.deepEqual(await saves.ready(SONG, saves.add(SONG, '/f'), 1), { ready: true }, 'a refused write lets the next one through');
  assert.equal(MAX_BYTES, 1024 * 1024 * 1024, '1 GB in Atmos');
});

test('chosen too long ago: refused', async () => {
  let clock = 0;
  const saves = createSaveTargets({ now: () => clock });
  const token = saves.add(SONG, '/a');
  clock = TARGET_MS + 1;
  assert.match((await saves.ready(SONG, token, 1)).refused, /chosen too long ago/);
});

test('one write in flight for each extension: the next is answered once it\'s written', async () => {
  const saves = createSaveTargets();
  const first = saves.add(SONG, '/a'), second = saves.add(SONG, '/b'), theirs = saves.add('plugin:other', '/c');
  assert.deepEqual(await saves.ready(SONG, first, 1), { ready: true });
  const waiting = saves.ready(SONG, second, 1);
  assert.equal(await pending(waiting), true, 'its bytes aren\'t asked for yet');
  assert.deepEqual(await saves.ready('plugin:other', theirs, 1), { ready: true }, 'another extension\'s isn\'t held up');
  assert.match((await saves.ready(SONG, first, 1)).refused, /written already/, 'one token, one write');
  const target = saves.take(SONG, first, bytes(1));
  assert.equal(await pending(waiting), true, 'still being written');
  target.release();
  assert.deepEqual(await waiting, { ready: true });
});

test('bytes that never come: the next write is let through after a while', async () => {
  const saves = createSaveTargets({ writeMs: 20 });
  const gone = saves.add(SONG, '/a'), next = saves.add(SONG, '/b');
  await saves.ready(SONG, gone, 1);
  const started = Date.now();
  const awake = setTimeout(() => {}, 1000); // its timer doesn't keep a process up by itself
  assert.deepEqual(await saves.ready(SONG, next, 1), { ready: true });
  clearTimeout(awake);
  assert.ok(Date.now() - started >= 15);
});
