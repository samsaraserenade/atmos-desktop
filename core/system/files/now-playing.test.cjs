'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('what plays is said by its tags, else its file\'s name; a video over a song, then the song again', async () => {
  const session = { metadata: null };
  Object.defineProperty(globalThis, 'navigator', { value: { mediaSession: session }, configurable: true });
  globalThis.MediaMetadata = class { constructor(said) { Object.assign(this, said); } };
  const { sayPlaying } = await import('./now-playing.js');
  const said = () => session.metadata && { ...session.metadata };
  sayPlaying('song', '01. a song.v2.mp3');
  assert.deepEqual(said(), { title: '01. a song.v2', artist: '', album: '', artwork: [] });
  sayPlaying('song', '01. a song.v2.mp3', { title: 'A Song', artist: 'Someone', album: null });
  assert.deepEqual(said(), { title: 'A Song', artist: 'Someone', album: '', artwork: [] });
  sayPlaying('song', 'x.mp3', null, new Uint8Array([1]));
  assert.match(said().artwork[0].src, /^blob:/);
  sayPlaying('song', 'x.mp3', { title: 'A Song' });
  assert.deepEqual(said().artwork, [], 'the next one never keeps the last one\'s cover');
  sayPlaying('video', 'clip.mp4');
  assert.equal(said().title, 'clip');
  sayPlaying('video', null);
  assert.equal(said().title, 'A Song');
  sayPlaying('song', null);
  assert.equal(said(), null);
});
