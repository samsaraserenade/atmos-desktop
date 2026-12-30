'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMediaKeys } = require('./media-keys.cjs');

const name = id => `org.mpris.MediaPlayer2.${id}`;
/** A session bus with these players ({ id: state }); `calls`: what was asked of whom. */
function bus(players) {
  const calls = [];
  const execFile = (_file, args, _options, done) => {
    const [verb, who, , , what] = args.slice(2);
    if (verb === 'list') return done(null, ['org.freedesktop.DBus 1 busd', ...Object.keys(players).map(id => `${name(id)}   12 player`)].join('\n'));
    if (verb === 'get-property') { const state = players[who.slice(name('').length)]; return state ? done(null, `s "${state}"\n`) : done(new Error('none')); }
    calls.push(`${who.slice(name('').length)} ${what}`);
    return done(null, '');
  };
  return { calls, keys: createMediaKeys({ execFile }) };
}

test('the player that\'s playing takes the key', async () => {
  const { calls, keys } = bus({ spotify: 'Paused', 'chromium.instance7': 'Playing', playerctld: 'Playing' });
  assert.equal(await keys.press('play-pause'), name('chromium.instance7'));
  await keys.press('next');
  await keys.press('previous');
  assert.deepEqual(calls, ['chromium.instance7 PlayPause', 'chromium.instance7 Next', 'chromium.instance7 Previous']);
});

test('none playing: the one paused last goes on again', async () => {
  const players = { firefox: 'Paused', spotify: 'Playing' };
  const { calls, keys } = bus(players);
  await keys.press('play-pause');
  players.spotify = 'Paused';
  await keys.press('play-pause');
  assert.deepEqual(calls, ['spotify PlayPause', 'spotify PlayPause']);
});

test('no player, or not a media key: nothing', async () => {
  const { calls, keys } = bus({ playerctld: 'Playing', vlc: 'Stopped' });
  assert.equal(await keys.press('play-pause'), null);
  assert.equal(await keys.press('reload'), null);
  assert.deepEqual(calls, []);
});
