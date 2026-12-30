'use strict';
/**
 * What's playing on the computer, and its controls (atmos.nowPlaying, SDK
 * 1.27, for an extension declaring "nowPlaying"): every player on the session
 * bus under MPRIS, the standard Linux players share (Spotify, VLC, a page in
 * Firefox or Chrome; Atmos's own among them: Chromium puts Music and
 * Browser's pages there).
 *
 *   setOn(on)              watch the players, or let go of them. Nothing runs
 *                          while no extension asks: watching is one `busctl
 *                          monitor`, and a read when it says something changed.
 *   players()              resolves [player], the one playing first
 *   control(id, action, value)   'toggle', 'next', 'previous' or 'seek' (seconds)
 *   pidOf(id)              its program, for bringing its window forward
 *
 * A player: { id, app, title, artist, album, cover, playing, position,
 * duration, rate, at, can }: seconds, `position` as it was `at` (Date.now()),
 * `can` the controls that work now. `id` means nothing outside Atmos: no bus
 * name, path or address reaches an extension.
 */
const { PLAYER, OBJECT, INTERFACE, BUSCTL } = require('./media-keys.cjs');

const ROOT = 'org.mpris.MediaPlayer2';
const PROPERTIES = 'org.freedesktop.DBus.Properties';
const SETTLE_MS = 120;
const MAX_PLAYERS = 16;
const MATCHES = [
  `type='signal',path='${OBJECT}',interface='${PROPERTIES}',member='PropertiesChanged'`,
  `type='signal',path='${OBJECT}',interface='${INTERFACE}',member='Seeked'`,
  `type='signal',sender='org.freedesktop.DBus',member='NameOwnerChanged',arg0namespace='${ROOT}'`,
];
const TRACK = /^\/[A-Za-z0-9_/]{0,400}$/;

/** One line of plain text. */
const line = (value, max = 200) => [...String(value ?? '').slice(0, max * 4).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim()].slice(0, max).join('');
const seconds = micro => (Number.isFinite(Number(micro)) && Number(micro) > 0 ? Number(micro) / 1e6 : 0);

/** busctl's JSON ({ type, data } at every value) as plain values. */
function plain(value) {
  if (Array.isArray(value)) return value.map(plain);
  if (!value || typeof value !== 'object') return value;
  if (typeof value.type === 'string' && Object.hasOwn(value, 'data')) return plain(value.data);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
}

/** A player from its two interfaces' properties, or null when it has nothing on. */
function readPlayer(root, player, at) {
  const about = player?.Metadata && typeof player.Metadata === 'object' ? player.Metadata : {};
  const state = player?.PlaybackStatus;
  const title = line(about['xesam:title']), artist = line([].concat(about['xesam:artist'] ?? []).slice(0, 8).map(item => line(item)).filter(Boolean).join(', '));
  if (!['Playing', 'Paused'].includes(state) || (state === 'Paused' && !title)) return null;
  const duration = seconds(about['mpris:length']), able = player.CanControl !== false;
  const can = !able ? [] : [
    player.CanPause || player.CanPlay ? 'toggle' : '', player.CanGoPrevious ? 'previous' : '', player.CanGoNext ? 'next' : '',
    player.CanSeek && duration && TRACK.test(about['mpris:trackid'] ?? '') ? 'seek' : '',
  ].filter(Boolean);
  return {
    app: line(root?.Identity, 60), title, artist, album: line(about['xesam:album']), playing: state === 'Playing',
    position: seconds(player.Position), duration, rate: Number(player.Rate) > 0 ? Number(player.Rate) : 1, at, can,
    art: typeof about['mpris:artUrl'] === 'string' ? about['mpris:artUrl'].slice(0, 4096) : '', track: String(about['mpris:trackid'] ?? ''),
  };
}

/**
 * `cover(url)`: the picture a player names, as a data: URL, or null;
 * `nameFor(player, pid)`: what to call it when its own name won't do (Atmos's
 * pages all say "Atmos"); `tell(players)`: they changed.
 */
function createNowPlaying({
  spawn = require('child_process').spawn, execFile = require('child_process').execFile, cover = async () => null, nameFor = () => null,
  tell = () => {}, timers = { setTimeout, clearTimeout }, now = Date.now, warn = console.warn,
} = {}) {
  let on = false, monitor = null, settle = null, reading = null, again = false, failures = 0;
  let found = [];              // [{ name, id, pid, since, player }]
  let counter = 0, last = '';
  const known = new Map();     // bus name -> { id, pid, since }

  const bus = (...args) => new Promise(resolve => {
    execFile(BUSCTL, ['--user', '--timeout=1', '--json=short', ...args], { timeout: 2000, maxBuffer: 1 << 20 }, (error, out) => {
      if (error) { resolve(null); return; }
      try { resolve(plain(JSON.parse(String(out) || '{}'))); } catch { resolve(null); }
    });
  });
  const call = (name, where, method, ...args) => bus('call', name, OBJECT, where, method, ...args);

  async function read() {
    const listed = await bus('call', 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames');
    const names = (Array.isArray(listed?.[0]) ? listed[0] : []).filter(name => PLAYER.test(name)).slice(0, MAX_PLAYERS);
    for (const name of [...known.keys()]) if (!names.includes(name)) known.delete(name);
    const all = await Promise.all(names.map(async name => {
      const [root, player] = await Promise.all([call(name, PROPERTIES, 'GetAll', 's', ROOT), call(name, PROPERTIES, 'GetAll', 's', INTERFACE)]);
      const shown = readPlayer(root?.[0], player?.[0], now());
      if (!shown) return null;
      if (!known.has(name)) {
        const pid = await bus('call', 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'GetConnectionUnixProcessID', 's', name);
        known.set(name, { id: `p${++counter}`, pid: Number(pid?.[0]) || 0, since: 0 });
      }
      const mine = known.get(name);
      if (shown.playing && !mine.playing) mine.since = now();
      mine.playing = shown.playing;
      const { art, track, ...given } = shown;
      return { name, track, since: mine.since, pid: mine.pid, player: { id: mine.id, ...given, app: line(nameFor(given, mine.pid), 60) || given.app, cover: art ? await cover(art).catch(() => null) : null } };
    }));
    // The one playing first; then the one that played last.
    found = all.filter(Boolean).sort((a, b) => b.player.playing - a.player.playing || b.since - a.since);
    return found.map(item => item.player);
  }

  /** Read now; one read at a time, and once more if something changed meanwhile. */
  function refresh() {
    timers.clearTimeout(settle); settle = null;
    if (reading) { again = true; return reading; }
    reading = read().then(list => {
      const said = JSON.stringify(list.map(({ at, position, ...rest }) => ({ ...rest, start: rest.playing ? Math.round((at / 1000 - position / rest.rate)) : Math.round(position) })));
      if (on && said !== last) { last = said; tell(list); }
      return list;
    }).finally(() => { reading = null; if (again) { again = false; if (on) soon(); } });
    return reading;
  }
  function soon() { if (on && settle === null) settle = timers.setTimeout(() => { settle = null; void refresh(); }, SETTLE_MS); }

  function watch() {
    const child = spawn(BUSCTL, ['--user', '--json=short', ...MATCHES.flatMap(match => ['--match', match]), 'monitor'], { stdio: ['ignore', 'pipe', 'ignore'] });
    monitor = child;
    child.stdout.on('data', () => { failures = 0; soon(); });
    child.on('error', () => {});
    child.on('close', () => {
      if (monitor !== child) return;
      monitor = null;
      if (!on) return;
      // Gone by itself (the bus restarted): again in a moment, longer each time.
      failures += 1;
      if (failures === 3) warn('[now-playing] the session bus can\u2019t be watched: what\u2019s playing may be late');
      timers.setTimeout(() => { if (on && !monitor) { watch(); void refresh(); } }, Math.min(60000, 1000 * 2 ** failures));
    });
  }

  return {
    setOn(wanted) {
      if (wanted === on) return;
      on = wanted;
      if (on) { watch(); void refresh(); return; }
      timers.clearTimeout(settle); settle = null;
      const child = monitor; monitor = null;
      child?.kill();
      known.clear(); found = []; last = '';
    },
    /** As they were last read; read now where nobody's watching yet. */
    players: () => refresh(),
    async control(id, action, value) {
      const at = found.find(item => item.player.id === id);
      if (!at || !at.player.can.includes(action)) return false;
      const method = { toggle: 'PlayPause', next: 'Next', previous: 'Previous' }[action];
      if (method) return (await call(at.name, INTERFACE, method)) !== null;
      const to = Number(value);
      if (!Number.isFinite(to)) return false;
      const micro = Math.round(Math.max(0, Math.min(to, at.player.duration)) * 1e6);
      return (await call(at.name, INTERFACE, 'SetPosition', 'ox', at.track, String(micro))) !== null;
    },
    pidOf: id => found.find(item => item.player.id === id)?.pid || null,
  };
}

module.exports = { createNowPlaying, readPlayer, plain };
