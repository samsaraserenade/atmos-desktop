// What plays besides Music, for Music's window (src/elsewhere.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElsewhere, SHOWS_TO } from '../src/elsewhere.js';

const music = { id: 'plugin:audio-player|main', title: 'Song', source: { id: 'plugin:audio-player', name: 'Music' }, playing: true, playingSince: 300, lastActive: 300, actions: ['toggle', 'next'], artwork: null };
const video = { id: 'plugin:browser|t1', title: 'A video', artist: 'A channel', source: { id: 'plugin:browser', name: 'Atmos Browser' }, playing: true, playingSince: 200, lastActive: 200, actions: ['toggle', 'seek'], artwork: 'data:image/png;base64,AAAA', artworkKey: 'k1' };
const tick = () => new Promise(resolve => setImmediate(resolve));

function make(extra = {}) {
  const controls = [];
  const made = [];
  const elsewhere = createElsewhere({
    control: async (id, action) => { controls.push([id, action]); },
    artwork: async input => { made.push(input); return 'data:image/jpeg;base64,SMALL'; },
    setTimer: (fn, ms) => setTimeout(fn, Math.min(ms, 30)), ...extra,
  });
  return { elsewhere, controls, made };
}

test('Music\'s window is shown what plays besides Music (never Music\'s own), as plain text with small image data', async () => {
  const { elsewhere, made } = make();
  elsewhere.update([music, video]);
  await tick();
  const { revision, session } = await elsewhere.showing(SHOWS_TO, -1);
  assert.deepEqual(session, { id: video.id, title: 'A video', artist: 'A channel', album: '', from: 'Atmos Browser', playing: true, actions: ['toggle'], artwork: 'data:image/jpeg;base64,SMALL' });
  assert.deepEqual(made, [video.artwork], 'made small once, from the image Atmos gave');
  elsewhere.update([music, { ...video, title: 'A video' }]);
  await tick();
  assert.equal(made.length, 1, 'the same artwork isn\'t made again');
  assert.ok(revision > 0);
  elsewhere.update([music]);
  await tick();
  assert.equal((await elsewhere.showing(SHOWS_TO, revision)).session, null, 'Music alone: nothing from elsewhere');
});

test('it waits for a change when asked with the revision it has, and wakes at once on one', async () => {
  const { elsewhere } = make({ setTimer: setTimeout });
  elsewhere.update([video]);
  await tick();
  const first = await elsewhere.showing(SHOWS_TO, -1);
  const waiting = elsewhere.showing(SHOWS_TO, first.revision);
  let answered = false;
  void waiting.then(() => { answered = true; });
  await tick();
  assert.equal(answered, false, 'nothing changed: still waiting');
  elsewhere.update([{ ...video, playing: false, playingSince: null }]);
  const next = await waiting;
  assert.equal(next.session.playing, false);
  assert.ok(next.revision > first.revision);
});

test('nobody but Music: refused; controls only for the session shown, and only what it takes', async () => {
  const { elsewhere, controls } = make();
  elsewhere.update([video]);
  await tick();
  await assert.rejects(elsewhere.showing('plugin:spy', -1), /Only Music/);
  await assert.rejects(elsewhere.showing(null, -1), /Only Music/);
  await assert.rejects(elsewhere.control('plugin:spy', video.id, 'toggle'), /Only Music/);
  await assert.rejects(elsewhere.control(SHOWS_TO, 'plugin:browser|t2', 'toggle'), /isn’t what’s shown/);
  await assert.rejects(elsewhere.control(SHOWS_TO, video.id, 'next'), /can’t do that/);
  assert.equal(await elsewhere.control(SHOWS_TO, video.id, 'toggle'), true);
  assert.deepEqual(controls, [[video.id, 'toggle']]);
});
