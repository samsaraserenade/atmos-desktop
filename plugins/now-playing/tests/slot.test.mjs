import test from 'node:test';
import assert from 'node:assert/strict';
import { slotFor, RESTS_MS } from '../slot.js';

const song = { app: 'Spotify', title: 'Song', artist: 'Band', playing: true, position: 10, at: 0, rate: 1, duration: 60 };
assert.equal(slotFor([{ ...song, cover: 'data:x' }]).slot.image, 'data:x');

test('the song while it plays; paused, fainter, then gone; a tab paused since the start, never', () => {
  assert.equal(slotFor([{ ...song, playing: false }]).slot, null);
  const on = slotFor([song], {}, 0);
  assert.deepEqual(on.slot, { text: 'Song', sub: 'Band', title: 'Song · Band · Spotify', image: null });
  const paused = slotFor([{ ...song, playing: false }], on.state, 1000);
  assert.equal(paused.slot.dim, true);
  assert.equal(paused.again, RESTS_MS);
  assert.equal(slotFor([{ ...song, playing: false }], paused.state, 1000 + RESTS_MS).slot, null);
  assert.equal(slotFor([], on.state).slot, null);
});
test('no title: the app; no artist: the app under it', () => {
  assert.deepEqual(slotFor([{ ...song, title: '', artist: '' }]).slot, { text: 'Spotify', sub: '', title: 'Spotify', image: null });
  assert.equal(slotFor([{ ...song, artist: '' }]).slot.sub, 'Spotify');
});
test('the artist said once: not in the title too, when the title starts with it and a dash', () => {
  const text = (title, artist) => slotFor([{ ...song, title, artist }]).slot.text;
  assert.equal(text('Mac Miller - Self Care', 'Mac Miller'), 'Self Care');
  assert.equal(text('MAC MILLER – Self Care', 'Mac Miller'), 'Self Care');
  for (const title of ['Self Care', 'Mac Miller', 'Mac Miller - ', 'Mac Millers - Song', 'Mac Miller Live']) assert.equal(text(title, 'Mac Miller'), title);
});
