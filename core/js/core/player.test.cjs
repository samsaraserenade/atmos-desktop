'use strict';
// Atmos's player (player.cjs): the queue, the order, what the engine is told and what it says.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlayer, shuffled } = require('./player.cjs');

function setup({ prefs = {}, bad = [] } = {}) {
  const told = [], said = [], kept = [];
  const player = createPlayer({
    check: async value => { if (bad.includes(value)) throw Object.assign(new Error('no'), { code: 'ENOTAUDIO' }); return { real: `/real${value}`, path: value, name: value.split('/').pop() }; },
    urlFor: async real => `atmos-files://media/${Buffer.from(real).toString('hex').slice(0, 8)}`,
    tagsOf: async real => ({ title: `T ${real}`, artist: 'A' }),
    engine: command => told.push(command),
    broadcast: state => said.push(state),
    prefs: { ...prefs, onChange: value => kept.push(value) },
    random: () => 0.5,
    now: () => 0, setTimer: () => 1, clearTimer: () => {},
  });
  const last = () => told.at(-1);
  const loaded = () => told.filter(command => command.type === 'load');
  return { player, told, said, kept, last, loaded };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('play: the songs checked (what isn\'t audio left out), from the one asked; the engine told to load it', async () => {
  const { player, loaded } = setup({ bad: ['/m/notes.txt'] });
  const result = await player.play(['/m/a.mp3', '/m/notes.txt', '/m/b.mp3', '/m/c.mp3'], 2);
  assert.deepEqual(result, { played: 3, skipped: 1 });
  const state = player.state();
  assert.deepEqual(state.queue.map(song => song.name), ['a.mp3', 'b.mp3', 'c.mp3']);
  assert.equal(state.queue[state.index].name, 'b.mp3', 'the one asked for (its place among those kept)');
  assert.equal(loaded().length, 1);
  assert.equal(loaded()[0].play, true);
  assert.match(loaded()[0].url, /^atmos-files:\/\/media\//);
  assert.deepEqual(await player.play(['/m/notes.txt']), { played: 0, skipped: 1 });
});

test('ended: the next song; the last ends the queue, or (repeat all) starts it again; repeat one plays it again', async () => {
  const { player, loaded } = setup();
  await player.play(['/a.mp3', '/b.mp3']);
  const gen = () => loaded().at(-1).generation;
  player.report({ type: 'ended', generation: gen() });
  await flush();
  assert.equal(player.state().index, 1);
  player.report({ type: 'ended', generation: gen() });
  await flush();
  assert.equal(player.state().playing, false, 'the end of the queue');
  assert.equal(loaded().length, 2);
  player.setRepeat('all');
  player.report({ type: 'ended', generation: gen() });
  await flush();
  assert.equal(player.state().index, 0);
  player.setRepeat('one');
  player.report({ type: 'ended', generation: gen() });
  await flush();
  assert.equal(player.state().index, 0);
  assert.equal(loaded().length, 4);
  // A report from a song before (an old generation) is passed over.
  player.report({ type: 'ended', generation: gen() - 1 });
  await flush();
  assert.equal(loaded().length, 4);
});

test('previous: the song again past 3 s, else the one before; next, jump; toggle and the media keys', async () => {
  const { player, last, loaded } = setup();
  await player.play(['/a.mp3', '/b.mp3', '/c.mp3'], 1);
  player.report({ type: 'time', position: 10, duration: 100, generation: loaded().at(-1).generation });
  player.previous();
  assert.deepEqual(last(), { type: 'seek', to: 0 });
  player.report({ type: 'time', position: 1, duration: 100, generation: loaded().at(-1).generation });
  player.previous();
  await flush();
  assert.equal(player.state().index, 0);
  player.jump(2);
  await flush();
  assert.equal(player.state().index, 2);
  player.toggle();
  assert.deepEqual(last(), { type: 'pause' });
  assert.equal(player.mediaKey('play-pause'), true);
  assert.deepEqual(last(), { type: 'play' });
  player.clear();
  assert.equal(player.mediaKey('play-pause'), false, 'nothing queued: the key isn\'t the player\'s');
});

test('shuffle: the one playing stays first, the rest shuffled; off, back in order at the same song', async () => {
  const { player } = setup({ prefs: { shuffle: true } });
  await player.play(['/1.mp3', '/2.mp3', '/3.mp3', '/4.mp3'], 2);
  let state = player.state();
  assert.equal(state.index, 2, 'the song asked for plays first');
  assert.equal(state.order[0], 2);
  assert.deepEqual([...state.order].sort(), [0, 1, 2, 3]);
  player.setShuffle(false);
  state = player.state();
  assert.deepEqual(state.order, [0, 1, 2, 3]);
  assert.equal(state.index, 2);
  assert.equal(state.at, 2);
  assert.deepEqual(shuffled(4, 1, () => 0).slice(0, 1), [1]);
});

test('volume, shuffle and repeat kept (prefs); volume told to the engine, held to 0–1', async () => {
  const { player, kept, last } = setup({ prefs: { volume: 0.3 } });
  assert.equal(player.state().volume, 0.3);
  player.setVolume(1.7);
  assert.deepEqual(last(), { type: 'volume', volume: 1 });
  player.setRepeat('nonsense');
  player.setRepeat('all');
  assert.deepEqual(kept.at(-1), { volume: 1, shuffle: false, repeat: 'all' });
});

test('a song that fails: made again once at its place (a token run out), then skipped', async () => {
  const { player, loaded } = setup();
  await player.play(['/a.mp3', '/b.mp3']);
  player.report({ type: 'error', generation: loaded().at(-1).generation });
  await flush();
  assert.equal(player.state().index, 0, 'once more');
  assert.equal(loaded().length, 2);
  player.report({ type: 'error', generation: loaded().at(-1).generation });
  await flush();
  assert.equal(player.state().index, 1, 'then the next');
});

test('tags read for the song playing and the next few; the engine starting again gets what was playing, paused', async () => {
  const { player, loaded } = setup();
  await player.play(['/a.mp3', '/b.mp3']);
  await flush(); await flush();
  assert.equal(player.state().queue[0].title, 'T /real/a.mp3');
  player.report({ type: 'time', position: 42, duration: 100, generation: loaded().at(-1).generation });
  player.engineReady();
  await flush();
  assert.equal(loaded().at(-1).from, 42);
  assert.equal(loaded().at(-1).play, false);
});

test('the song asked for isn\'t audio: nothing played, the queue left as it was', async () => {
  const { player, loaded } = setup({ bad: ['/m/fake.mp3'] });
  await player.play(['/m/a.mp3', '/m/b.mp3']);
  assert.deepEqual(await player.play(['/m/a.mp3', '/m/fake.mp3', '/m/b.mp3'], 1), { played: 0, skipped: 3 });
  assert.deepEqual(await player.play(['/m/fake.mp3', '/m/a.mp3'], 0), { played: 0, skipped: 2 });
  assert.equal(player.state().queue.length, 2);
  assert.equal(loaded().length, 1);
});

test('the queue kept (a moment after a change) and put back paused at its song and place, gone songs left out', async () => {
  const saves = [];
  const timers = [];
  const make = bad => createPlayer({
    check: async value => { if (bad.includes(value)) throw new Error('gone'); return { real: `/r${value}`, path: value, name: value }; },
    urlFor: async real => `u:${real}`, engine: () => {}, broadcast: () => {},
    save: snapshot => saves.push(snapshot), now: () => 0, setTimer: fn => { timers.push(fn); return timers.length; }, clearTimer: () => {},
  });
  const first = make([]);
  await first.play(['/a', '/b', '/c'], 1);
  first.report({ type: 'time', position: 42.7, duration: 100, generation: 1 });
  timers.splice(0).forEach(fn => fn());
  const kept = saves.at(-1);
  assert.deepEqual(kept.paths, ['/a', '/b', '/c']);
  assert.equal(kept.at, 1);
  // Started again, /a gone: /b still the one, at 42 s, paused.
  const second = make(['/a']);
  assert.equal(await second.restore(kept), true);
  const state = second.state();
  assert.deepEqual(state.queue.map(song => song.path), ['/b', '/c']);
  assert.equal(state.queue[state.index].path, '/b');
  assert.equal(state.position, 42);
  assert.equal(state.playing, false);
  assert.equal(await second.restore(kept), false, 'not over a queue');
});
