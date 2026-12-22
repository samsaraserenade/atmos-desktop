'use strict';
/**
 * The keyboard's play/pause, next and previous keys (hyprland.lua, through
 * session-control.cjs), sent to whatever is playing: every player on the
 * desktop, Atmos's own among them (Files' song, Music, a page in Browser:
 * Chromium puts them there), is on the session bus under MPRIS.
 *
 *   press('play-pause' | 'next' | 'previous')   resolves the player it went to, or null
 *
 * The one playing takes it; with none playing, the one a key last went to,
 * else any that's paused. Presses go one at a time, in order.
 */
const BUSCTL = '/usr/bin/busctl';
const PLAYER = /^org\.mpris\.MediaPlayer2\.(?!playerctld$)[A-Za-z0-9_.-]{1,200}$/; // playerctld only stands for another
const OBJECT = '/org/mpris/MediaPlayer2';
const INTERFACE = 'org.mpris.MediaPlayer2.Player';
const METHODS = Object.freeze({ 'play-pause': 'PlayPause', next: 'Next', previous: 'Previous' });

function createMediaKeys({ execFile = require('child_process').execFile } = {}) {
  let last = null;
  let queue = Promise.resolve();
  const bus = (...args) => new Promise(resolve => {
    execFile(BUSCTL, ['--user', '--timeout=1', ...args], { timeout: 2000, maxBuffer: 1 << 20 }, (error, stdout) => resolve(error ? null : String(stdout)));
  });

  async function send(key) {
    const names = String(await bus('list', '--no-legend') || '').split('\n').map(line => line.split(/\s+/)[0]).filter(name => PLAYER.test(name));
    const players = await Promise.all(names.map(async name => ({ name, state: /"(\w+)"/.exec(await bus('get-property', name, OBJECT, INTERFACE, 'PlaybackStatus') || '')?.[1] })));
    const among = state => { const found = players.filter(player => player.state === state); return found.find(player => player.name === last) || found[0]; };
    const player = among('Playing') || players.find(each => each.name === last) || among('Paused');
    if (!player) return null;
    last = player.name;
    await bus('call', player.name, OBJECT, INTERFACE, METHODS[key]);
    return player.name;
  }
  return {
    press(key) {
      if (!Object.hasOwn(METHODS, key)) return Promise.resolve(null);
      return (queue = queue.then(() => send(key), () => send(key)));
    },
  };
}

module.exports = { createMediaKeys, PLAYER, OBJECT, INTERFACE, BUSCTL };
