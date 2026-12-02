'use strict';
/**
 * Atmos's player (29 Nov 2026: Music moving into Files, step 2): what plays,
 * in what order, kept here in the main process; the sound itself is one
 * <audio> in a page of Atmos's own (player-engine.js, in the hidden
 * background window), which only plays what it's told and says what
 * happens. Files' windows show it (the player bar) and steer it; the media
 * keys go straight to it.
 *
 *   queue      songs (their real paths, checked as audio by their first
 *              bytes when queued: `check`), the one playing, the order
 *              (shuffled, the one playing first), repeat off | all | one
 *   the sound  each song by a media token for the engine's page only
 *              (`urlFor`, files-media.cjs), made when it's about to play;
 *              one that fails (gone, a token run out after a long pause)
 *              made again once at its place, else skipped
 *   tags       the playing song's title, artist and album, read in the
 *              sandbox (`tagsOf`), and the songs' around it a few at a time
 *   said       every change to the windows (`broadcast`), the position at
 *              most four times a second
 *
 *   kept      the queue, its order, the song and where in it (`save`, a few
 *              seconds after each change, and every 15 s of playing), put
 *              back paused when Atmos starts (`restore`)
 *
 * createPlayer({ check, urlFor, tagsOf, engine, broadcast, prefs, save, now })
 */
const MAX_QUEUE = 5000;
const RESTART_AFTER = 3;   // seconds in: Previous starts the song again
const STATE_EVERY_MS = 250;
const REPEATS = Object.freeze(['off', 'all', 'one']);

/** An order for `count` songs with `first` at the start: the rest shuffled (Fisher–Yates). */
function shuffled(count, first, random = Math.random) {
  const rest = [];
  for (let i = 0; i < count; i++) if (i !== first) rest.push(i);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  return first >= 0 && first < count ? [first, ...rest] : rest;
}

const SAVE_AFTER_MS = 2000;
const SAVE_PLAYING_MS = 15000;

function createPlayer({ check, urlFor, tagsOf = async () => null, engine, broadcast, prefs = {}, save = () => {}, now = Date.now, random = Math.random, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let songs = [];          // [{ real, path, name, tags }]
  let order = [];          // indexes into songs, in play order
  let at = -1;             // place in `order`
  let playing = false, position = 0, duration = 0, loading = false;
  let volume = Number.isFinite(prefs.volume) ? Math.min(1, Math.max(0, prefs.volume)) : 0.8;
  let shuffle = prefs.shuffle === true;
  let repeat = REPEATS.includes(prefs.repeat) ? prefs.repeat : 'off';
  let retried = -1;        // the song made again once after it failed
  let generation = 0;      // each load's; the engine's reports carry it
  let sentAt = 0, stateTimer = null;
  let saveTimer = null, savedAt = 0, savedKey = '';
  const onPrefs = prefs.onChange || (() => {});

  const current = () => (at >= 0 && at < order.length ? songs[order[at]] : null);
  const state = () => ({
    queue: songs.map(song => ({ path: song.path, name: song.name, ...(song.tags ? { title: song.tags.title, artist: song.tags.artist || song.tags.albumArtist, album: song.tags.album, cover: song.tags.cover ?? null, duration: song.tags.duration ?? null } : {}) })),
    order: [...order], at, index: at >= 0 ? order[at] : -1,
    playing, loading, position, duration, volume, shuffle, repeat,
  });
  // What's kept: the songs (as Files named them), the order, the place, the position.
  const snapshot = () => ({ paths: songs.map(song => song.path), order: [...order], at, position: Math.floor(position) });
  function keep({ soon = false } = {}) {
    const key = `${songs.length}:${at}:${order.length}:${songs[order[at]]?.path ?? ''}`;
    // The position alone, while playing: every 15 s. Anything else: a moment after it settles.
    if (key === savedKey && soon && now() - savedAt < SAVE_PLAYING_MS) return;
    if (saveTimer) clearTimer(saveTimer);
    saveTimer = setTimer(() => { saveTimer = null; savedAt = now(); savedKey = key; save(snapshot()); }, SAVE_AFTER_MS);
  }
  function say({ soon = false } = {}) {
    keep({ soon });
    if (soon && now() - sentAt < STATE_EVERY_MS) {
      if (!stateTimer) stateTimer = setTimer(() => { stateTimer = null; say(); }, STATE_EVERY_MS);
      return;
    }
    if (stateTimer) { clearTimer(stateTimer); stateTimer = null; }
    sentAt = now();
    broadcast(state());
  }
  const keepPrefs = () => onPrefs({ volume, shuffle, repeat });

  // The tags of the song playing and the next few, read once each.
  async function readTags(index) {
    const song = songs[index];
    if (!song || song.tags || song.reading) return;
    song.reading = true;
    const read = await tagsOf(song.real).catch(() => null);
    song.reading = false;
    if (songs[index] !== song) return;
    song.tags = read || {};
    say();
  }
  function tagsAround() {
    for (let step = 0; step < 4 && at + step < order.length; step++) void readTags(order[at + step]);
  }

  /** The song at place `place` in the order loaded and (with `play`) played; its position `from`. */
  async function load(place, { play = true, from = 0 } = {}) {
    const mine = ++generation;
    at = place;
    const song = current();
    position = from; duration = 0;
    if (!song) { playing = false; loading = false; engine({ type: 'stop' }); say(); return; }
    loading = true; playing = play;
    say();
    let url;
    try { url = await urlFor(song.real); } catch { url = null; }
    if (mine !== generation) return;
    if (!url) { failed(mine); return; }
    engine({ type: 'load', url, generation: mine, play, from, volume });
    tagsAround();
  }
  function failed(mine) {
    if (mine !== generation) return;
    // Once more at its place (a token that ran out while paused), else the next one.
    if (retried !== at) { retried = at; void load(at, { play: playing, from: position }); return; }
    retried = -1;
    if (at + 1 < order.length) void load(at + 1, { play: true });
    else { playing = false; loading = false; engine({ type: 'stop' }); say(); }
  }

  const self = {
    state,
    /**
     * A kept queue (`saved`: snapshot()) put back, paused at its place: its
     * songs checked again (one gone is left out), the order mended to those
     * left. Nothing when something already plays.
     */
    async restore(saved) {
      if (songs.length || !saved || !Array.isArray(saved.paths) || !saved.paths.length) return false;
      const list = saved.paths.slice(0, MAX_QUEUE);
      const checked = await Promise.all(list.map(value => check(value).catch(() => null)));
      if (songs.length) return false; // something was played meanwhile
      const kept = new Map(); // old index -> new index
      const found = [];
      checked.forEach((song, i) => { if (song) { kept.set(i, found.length); found.push(song); } });
      if (!found.length) return false;
      songs = found;
      const was = Array.isArray(saved.order) ? saved.order : [];
      order = was.filter(i => kept.has(i)).map(i => kept.get(i));
      if (order.length !== songs.length) order = songs.map((_, i) => i);
      const playingBefore = was[saved.at];
      at = kept.has(playingBefore) ? order.indexOf(kept.get(playingBefore)) : 0;
      position = kept.has(playingBefore) && Number.isFinite(saved.position) ? Math.max(0, saved.position) : 0;
      void load(at, { play: false, from: position });
      return true;
    },
    /**
     * Songs to play (values as Files' window names them), from the one at
     * `start`: each checked (`check(value)` → { real, path, name }, or
     * throws: not audio, not one Files may read), those that fail left out.
     * { played, skipped }.
     */
    async play(values, start = 0) {
      const list = Array.isArray(values) ? values.slice(0, MAX_QUEUE) : [];
      const checked = await Promise.all(list.map(value => check(value).catch(() => null)));
      const found = checked.map((song, i) => (song ? { ...song, at: i } : null)).filter(Boolean);
      // The song asked for isn't audio (a fake .mp3): nothing played, the queue as it was.
      if (!found.length || (start >= 0 && start < list.length && checked[start] === null)) return { played: 0, skipped: list.length };
      const first = Math.max(0, found.findIndex(song => song.at >= start));
      songs = found.map(({ at: _at, ...song }) => song);
      order = shuffle ? shuffled(songs.length, first, random) : songs.map((_, i) => i);
      retried = -1;
      await load(shuffle ? 0 : first);
      return { played: songs.length, skipped: list.length - songs.length };
    },
    /** Songs added after the queue (or played, when nothing is): { added }. */
    async add(values) {
      if (!songs.length) { const { played } = await self.play(values); return { added: played }; }
      const list = Array.isArray(values) ? values.slice(0, Math.max(0, MAX_QUEUE - songs.length)) : [];
      const checked = (await Promise.all(list.map(value => check(value).catch(() => null)))).filter(Boolean);
      for (const song of checked) { songs.push(song); order.push(songs.length - 1); }
      say();
      return { added: checked.length };
    },
    toggle() {
      if (!current()) return;
      playing = !playing;
      engine({ type: playing ? 'play' : 'pause' });
      say();
    },
    pause() { if (playing) self.toggle(); },
    next() { if (at + 1 < order.length) void load(at + 1); else if (repeat === 'all' && order.length) void load(0); },
    previous() {
      if (position > RESTART_AFTER || at <= 0) { self.seek(0); return; }
      void load(at - 1);
    },
    /** The song at `index` of the queue (as listed), played. */
    jump(index) {
      const place = order.indexOf(Number(index));
      if (place >= 0) void load(place);
    },
    seek(seconds) {
      if (!current() || !Number.isFinite(seconds)) return;
      position = Math.max(0, duration ? Math.min(seconds, duration) : seconds);
      engine({ type: 'seek', to: position });
      say();
    },
    setVolume(value) {
      if (!Number.isFinite(value)) return;
      volume = Math.min(1, Math.max(0, value));
      engine({ type: 'volume', volume });
      keepPrefs();
      say();
    },
    setShuffle(on) {
      shuffle = !!on;
      const index = at >= 0 ? order[at] : -1;
      // The one playing stays; what comes after it is shuffled or put back in order.
      if (songs.length) {
        order = shuffle ? shuffled(songs.length, index, random) : songs.map((_, i) => i);
        at = index >= 0 ? order.indexOf(index) : -1;
      }
      keepPrefs();
      say();
    },
    setRepeat(mode) {
      if (!REPEATS.includes(mode)) return;
      repeat = mode;
      keepPrefs();
      say();
    },
    /** The queue emptied, the sound stopped. */
    clear() {
      songs = []; order = []; at = -1; playing = false; position = 0; duration = 0; loading = false;
      generation++;
      engine({ type: 'stop' });
      say();
    },
    /** A media key (play-pause, next, previous, stop): true if the player took it. */
    mediaKey(key) {
      if (!current()) return false;
      if (key === 'play-pause') self.toggle();
      else if (key === 'next') self.next();
      else if (key === 'previous') self.previous();
      else if (key === 'stop') self.pause();
      else return false;
      return true;
    },
    /** What the engine says: { type: loaded | time | playing | paused | ended | error, generation, … }. */
    report(event) {
      if (!event || event.generation !== generation) return;
      if (event.type === 'loaded') { loading = false; duration = Number(event.duration) || 0; retried = -1; say(); }
      else if (event.type === 'time') { position = Number(event.position) || 0; if (Number(event.duration) > 0) duration = Number(event.duration); say({ soon: true }); }
      else if (event.type === 'playing') { playing = true; loading = false; say(); }
      else if (event.type === 'paused') { if (!loading) { playing = false; say(); } }
      else if (event.type === 'ended') {
        if (repeat === 'one') void load(at);
        else if (at + 1 < order.length) void load(at + 1);
        else if (repeat === 'all' && order.length) void load(0);
        else { playing = false; position = duration; say(); }
      } else if (event.type === 'error') failed(event.generation);
    },
    /** The engine's page started (again, after a crash): what was playing, loaded at its place, paused. */
    engineReady() {
      if (current()) void load(at, { play: false, from: position });
    },
  };
  return self;
}

module.exports = { createPlayer, shuffled, REPEATS };
