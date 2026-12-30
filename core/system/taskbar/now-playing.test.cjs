'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createNowPlaying, readPlayer } = require('./now-playing.cjs');

const SONG = { 'xesam:title': 'Song', 'xesam:artist': ['A', 'B'], 'xesam:album': 'Al', 'mpris:length': 60000000, 'mpris:trackid': '/t/1', 'mpris:artUrl': 'https://x/y.jpg' };
const PLAYING = { PlaybackStatus: 'Playing', CanControl: true, CanPause: true, CanGoNext: true, CanGoPrevious: false, CanSeek: true, Position: 5000000, Rate: 1, Metadata: SONG };
const wrap = value => (Array.isArray(value) ? { type: 'as', data: value } : value && typeof value === 'object' ? { type: 'a{sv}', data: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, wrap(item)])) } : { type: 's', data: value });

/** A session bus: `players` { name: { app, pid, ...properties } }. */
function bus(players) {
  const w = { players, calls: [], monitors: [], told: [], queue: [], time: 1000 };
  const execFile = (_file, args, _options, done) => {
    const [name, , , method, ...rest] = args.slice(args.indexOf('call') + 1);
    const answer = data => setImmediate(done, null, JSON.stringify({ type: 'x', data }));
    if (method === 'ListNames') return answer([[...Object.keys(w.players).map(id => `org.mpris.MediaPlayer2.${id}`), 'org.freedesktop.DBus', 'org.mpris.MediaPlayer2.playerctld']]);
    if (method === 'GetConnectionUnixProcessID') return answer([w.players[rest[1].slice(23)].pid]);
    const player = w.players[name.slice(23)];
    if (!player) return setImmediate(done, new Error('gone'));
    if (method === 'GetAll') return answer([rest[1].endsWith('.Player') ? wrap(player).data : { Identity: { type: 's', data: player.app } }]);
    w.calls.push([name.slice(23), method, ...rest]);
    return answer([]);
  };
  const spawn = () => { const child = new EventEmitter(); child.stdout = new EventEmitter(); child.kill = () => { child.killed = true; child.emit('close'); }; w.monitors.push(child); return child; };
  w.now = createNowPlaying({
    execFile, spawn, tell: list => w.told.push(list), cover: async url => `cover of ${url}`, nameFor: (_player, pid) => (pid === 7 ? 'Music' : null), now: () => w.time, warn() {},
    timers: { setTimeout: fn => { w.queue.push(fn); return fn; }, clearTimeout: fn => { w.queue = w.queue.filter(item => item !== fn); } },
  });
  w.changed = async () => { w.monitors.at(-1).stdout.emit('data', 'x'); w.monitors.at(-1).stdout.emit('data', 'x'); for (const fn of w.queue.splice(0)) fn(); await w.now.players(); };
  return w;
}

test('a player as an extension sees it: plain, in seconds, no bus name, path or address in it', async () => {
  const w = bus({ spotify: { app: 'Spotify', pid: 5, ...PLAYING } });
  const [player] = await w.now.players();
  assert.deepEqual(player, { id: 'p1', app: 'Spotify', title: 'Song', artist: 'A, B', album: 'Al', playing: true, position: 5, duration: 60, rate: 1, at: 1000, can: ['toggle', 'next', 'seek'], cover: 'cover of https://x/y.jpg' });
  assert.equal(w.now.pidOf('p1'), 5);
});

test('what isn\'t on isn\'t there; controls that don\'t work aren\'t offered', () => {
  assert.equal(readPlayer({}, { ...PLAYING, PlaybackStatus: 'Stopped' }, 0), null);
  assert.equal(readPlayer({}, { ...PLAYING, PlaybackStatus: 'Paused', Metadata: {} }, 0), null);
  assert.equal(readPlayer({}, null, 0), null);
  assert.deepEqual(readPlayer({}, { ...PLAYING, CanControl: false }, 0).can, []);
  assert.deepEqual(readPlayer({}, { ...PLAYING, Metadata: { ...SONG, 'mpris:trackid': '--no' } }, 0).can, ['toggle', 'next']);
  assert.equal(readPlayer({}, { ...PLAYING, Metadata: { 'xesam:title': 'a\u202eb\nc' } }, 0).title, 'ab c');
});

test('watched only while asked for: told of changes, not of the song moving on; let go of after', async () => {
  const w = bus({ spotify: { app: 'Spotify', pid: 5, ...PLAYING } });
  assert.equal(w.monitors.length, 0);
  w.now.setOn(true);
  await w.now.players();
  assert.equal(w.told.length, 1);
  w.time = 4000; w.players.spotify.Position = 8000000;
  await w.changed();
  assert.equal(w.told.length, 1, 'three seconds on: nothing new');
  w.players.spotify.Position = 40000000;
  await w.changed();
  assert.equal(w.told.length, 2, 'a jump');
  w.players = {};
  await w.changed();
  assert.deepEqual(w.told.at(-1), []);
  w.now.setOn(false);
  assert.equal(w.monitors[0].killed, true);
  assert.equal(w.monitors.length, 1);
});

test('the one playing first, then the last that played; Atmos\'s own by its app\'s name', async () => {
  const w = bus({ vlc: { app: 'VLC', pid: 5, ...PLAYING }, 'chromium.instance7': { app: 'atmos', pid: 7, ...PLAYING, PlaybackStatus: 'Paused' } });
  assert.deepEqual((await w.now.players()).map(player => player.app), ['VLC', 'Music']);
  w.players.vlc.PlaybackStatus = 'Paused'; w.players['chromium.instance7'].PlaybackStatus = 'Playing'; w.time = 2000;
  assert.deepEqual((await w.now.players()).map(player => player.app), ['Music', 'VLC']);
});

test('a control goes to that player, and only one it can do; a seek within the song', async () => {
  const w = bus({ spotify: { app: 'Spotify', pid: 5, ...PLAYING } });
  await w.now.players();
  assert.equal(await w.now.control('p1', 'toggle'), true);
  assert.equal(await w.now.control('p1', 'seek', 999), true);
  for (const [id, action, value] of [['p1', 'previous'], ['p2', 'next'], ['p1', 'constructor'], ['p1', 'seek', 'x']]) assert.equal(await w.now.control(id, action, value), false);
  assert.deepEqual(w.calls, [['spotify', 'PlayPause'], ['spotify', 'SetPosition', 'ox', '/t/1', '60000000']]);
});
