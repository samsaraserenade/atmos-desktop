/**
 * Audio Player's engine, running in its boot frame for the whole session.
 *
 * Owns what is Audio Player's own: the playlist, shuffle and repeat, the
 * library (library.js), the waveform of the current track and restoring the
 * last session. The sound itself comes from Atmos's Audio service
 * (atmos.audio): this engine tells it what to load, play and pause, and
 * hears back when a track ends.
 *
 * The panel and widgets are views: they call the methods exposed below
 * (atmos.call('plugin:audio-player', …)), follow the 'engine' event for the
 * playlist and settings, and follow atmos.audio directly for time and
 * play/pause. What plays also goes to Atmos's Now Playing widget
 * (atmos.nowPlaying), which sends its controls back here.
 */
import atmos from 'atmos-sdk';
import { audioState, save, flush } from './state.js';
import {
  loadWaveformCache, saveWaveformCache, loadTracks, saveTracks, loadLibraryMeta, saveLibraryMeta,
} from './store.js';
import {
  getAlbums, resolveFile, getFilePath, reconnectFolders, mergeCompilations, setLibrary, library,
  onLibraryUpdate, addFolder, removeFolderByPath, removePickedFolder, rescanFolder, rescanFolders, scanForNewFolders,
  rescanLibrary, getLibraryStatus, invalidateAlbumsCache, picToDataUrl,
} from './library.js';
import { persistCover } from './cover-writer.js';
import { audioFs } from './fs-bridge.js';
import { createWaveformLoader } from './waveform-loader.js';
import { restorePlayback } from './restore-playback.js';
import { handleCommands } from './commands.js';
import { nextIndex } from './queue.js';

const audio = atmos.audio;

/** [{ name, key, source }]: source is a resource URL or a File opened from disk. */
let playlist = [];
let playbackRevision = 0;
let now = { playing: false, currentTime: 0, duration: 0, source: null };

// ── Snapshot for the views ──────────────────────────────────────────────────

let snapshotQueued = false;
let snapshotRevision = 0;

export function snapshot() {
  return {
    revision: snapshotRevision,
    playlist: playlist.map(track => ({ name: track.name, key: track.key || null })),
    trackIdx: audioState.trackIdx,
    trackKey: audioState.trackKey,
    shuffleOn: audioState.shuffleOn,
    repeatMode: audioState.repeatMode,
    vol: audioState.vol,
    playing: now.playing,
    currentTime: now.currentTime,
    duration: now.duration,
  };
}

function announce() {
  if (snapshotQueued) return;
  snapshotQueued = true;
  queueMicrotask(() => {
    snapshotQueued = false;
    snapshotRevision++;
    atmos.events.emit('engine', snapshot());
    publishNowPlaying();
    keepOpened();
  });
}

// Files opened in Atmos Files (1.4.0): readable only while they're queued.
// As the queue changes, main.cjs is told which are still in it, and lets go
// of the rest (opened-keep: it can only shrink).
let keptOpened = null;
function keepOpened() {
  const paths = playlist.filter(track => track.opened).map(track => track.path);
  const key = paths.join('\n');
  if (key === keptOpened) return;
  keptOpened = key;
  audioFs.keepOpened(paths).catch(error => console.warn('[audio-player] opened files:', error?.message));
}

// ── Now Playing (SDK 1.4) ───────────────────────────────────────────────────
// What plays, for Atmos's Now Playing widget (the Now Playing service). Set
// again when the track, play/pause, length or volume changes, or the
// position jumps (a seek): the widget moves the position on itself, so the
// audio's time ticks aren't sent on.
const NOW_PLAYING_ACTIONS = ['toggle', 'next', 'previous', 'seek', 'volume'];
// What Atmos takes as artwork (a cover kept as some other kind of image isn't sent).
const ARTWORK = /^data:image\/(?:png|jpeg|webp|gif);base64,/;
let published = null; // { fingerprint, position, at, playing }
let albumOf = { trackKey: undefined, album: null };

function albumFor(track) {
  if (albumOf.trackKey !== track.key) {
    albumOf = { trackKey: track.key, album: track.key ? getAlbums().find(album => album.tracks.some(item => item.key === track.key)) || null : null };
  }
  return albumOf.album;
}

let rejectedCover = null; // a cover Atmos turned down (too large a picture, say): sent without it
let untitledKey = null;   // a track whose name Atmos found nothing to show in: sent as "Untitled"

function publishNowPlaying() {
  if (!atmos.nowPlaying) return;
  const track = playlist[audioState.trackIdx] || null;
  if (!track) {
    if (published) { published = null; atmos.nowPlaying.clear().catch(() => {}); }
    return;
  }
  // A song opened from Atmos Files: what its tags and cover said (fillOpened, openedCover).
  const album = albumFor(track) || (track.opened ? track.meta || null : null);
  const cover = typeof album?.cover === 'string' && ARTWORK.test(album.cover) && album.cover.length < 1_300_000 && album.cover !== rejectedCover ? album.cover : null;
  // Not loaded yet (a queue restored at start): where it will start.
  const position = Math.max(0, Number(now.source ? now.currentTime : audioState.trackPos) || 0);
  const duration = Number(now.duration) > 0 ? Number(now.duration) : null;
  const playing = !!now.playing;
  const volume = Math.max(0, Math.min(100, Number(audioState.vol) || 0));
  const fingerprint = [track.key || track.name, album?.artist || '', album?.album || '', cover?.length || 0, duration, playing, volume].join('|');
  const expected = published ? published.position + (published.playing ? (Date.now() - published.at) / 1000 : 0) : null;
  if (published?.fingerprint === fingerprint && Math.abs(position - expected) < 2) return;
  const mine = published = { fingerprint, position, at: Date.now(), playing };
  atmos.nowPlaying.set({
    // A name with nothing to show (a file called ".mp3") would be refused.
    title: (track.key || track.name) !== untitledKey && /[\p{L}\p{N}\p{S}\p{P}]/u.test(track.name || '') ? track.name : 'Untitled',
    artist: album?.artist || null,
    album: album?.album || null,
    artwork: cover,
    duration,
    position: duration == null ? position : Math.min(position, duration),
    playing,
    actions: NOW_PLAYING_ACTIONS,
    volume,
  }).catch(error => {
    if (published !== mine) return;
    // What Atmos turned down is sent again at once without it: a cover it
    // won't show, a name with nothing to show. Anything else waits for the
    // next change (sending the same again would only be refused again).
    if (cover && /artwork/i.test(error.message)) { rejectedCover = cover; published = null; publishNowPlaying(); return; }
    if (/has a title/.test(error.message) && untitledKey !== (track.key || track.name)) { untitledKey = track.key || track.name; published = null; publishNowPlaying(); return; }
    console.warn('[audio-player] Now Playing:', error.message);
  });
}

/** The Now Playing widget's controls, for this extension's session. */
function onNowPlayingControl({ action, value }) {
  if (action === 'toggle') void togglePlay();
  else if (action === 'next') void playNext();
  else if (action === 'previous') void playPrev();
  else if (action === 'seek' && Number.isFinite(value)) void seek(value);
  else if (action === 'volume' && Number.isFinite(value)) setVolume(value);
}

// ── Waveform ────────────────────────────────────────────────────────────────

let waveCache = {};
let waveform = { key: null, data: null, max: 1 };
let currentWaveKey = null;
let decodeContext = null;

const waveformLoader = createWaveformLoader({
  // Decoding needs no sound output: an offline context does it quietly.
  getContext: () => (decodeContext ||= new OfflineAudioContext(1, 1, 44100)),
  getCached: key => waveCache[key],
  store: (key, data) => {
    waveCache[key] = Array.from(data);
    saveWaveformCache(waveCache);
  },
  publish: (data, max) => {
    waveform = { key: currentWaveKey, data: data ? Array.from(data) : null, max };
    atmos.events.emit('waveform', waveform);
  },
});

function decodeWaveform(track) {
  currentWaveKey = track ? (track.key || track.name) : null;
  if (!track) return waveformLoader.load(null);
  return waveformLoader.load(track.source, track.key || null);
}

/** Drop cached waveforms of tracks no longer in the library. */
function pruneWaveformCache() {
  if (!Object.keys(waveCache).length) return;
  const live = new Set();
  getAlbums().forEach(album => album.tracks.forEach(track => live.add(track.key)));
  let changed = false;
  for (const key of Object.keys(waveCache)) {
    if (!live.has(key)) { delete waveCache[key]; changed = true; }
  }
  if (changed) saveWaveformCache(waveCache);
}

// ── Playback ────────────────────────────────────────────────────────────────

/** The next song (queue.js): `ended` when the one playing ended by itself. */
function getNextIndex({ ended = false } = {}) {
  return nextIndex({ index: audioState.trackIdx, length: playlist.length, repeatMode: audioState.repeatMode, shuffleOn: audioState.shuffleOn, ended });
}

export async function loadTrack(index, { play = true, position = 0 } = {}) {
  playbackRevision++;
  const track = playlist[index];
  if (!track) return false;
  audioState.trackIdx = index;
  audioState.trackPos = position || 0;
  audioState.trackKey = track.key || null;
  save('trackIdx', 'trackPos', 'trackKey');
  announce();
  decodeWaveform(track);
  if (track.opened) void openedCover(track);
  try {
    await audio.load(track.source, { id: track.key || track.name, position, play });
  } catch (error) {
    console.error('[audio-player] could not load', track.name, error);
    return false;
  }
  return true;
}

export async function togglePlay() {
  playbackRevision++;
  if (!now.playing && playlist.length) {
    // Nothing loaded yet (a restored queue, say): load where it was.
    if (!now.source) return loadTrack(audioState.trackIdx, { play: true, position: audioState.trackPos || 0 });
    await audio.play();
  } else if (now.playing) {
    await audio.pause();
  }
  return true;
}

export const play = () => (now.playing ? true : togglePlay());
export const pause = () => audio.pause();

/** Restart the track if more than 3s in, otherwise go to the previous one. */
export function playPrev() {
  if (!playlist.length) return false;
  if (now.currentTime > 3) { audio.seek(0); return true; }
  return loadTrack((audioState.trackIdx - 1 + playlist.length) % playlist.length);
}

export function playNext() {
  const next = getNextIndex();
  return next === null ? false : loadTrack(next);
}

/** For rev/ commands (commands.js): what's playing, and how much is queued. */
export function status() {
  return { playing: !!now.playing, track: playlist[audioState.trackIdx]?.name || null, queued: playlist.length, position: Number(now.currentTime) || 0 };
}

export function seek(seconds) {
  if (!Number.isFinite(seconds)) return;
  audioState.trackPos = seconds;
  return audio.seek(seconds);
}

let volumeTimer = null;
export function setVolume(value) {
  const volume = Math.max(0, Math.min(100, Number(value) || 0));
  audioState.vol = volume;
  audio.setVolume(volume / 100);
  clearTimeout(volumeTimer);
  volumeTimer = setTimeout(() => save('vol'), 300);
  announce();
  return volume;
}

export function toggleShuffle() {
  audioState.shuffleOn = !audioState.shuffleOn;
  save('shuffleOn');
  announce();
  return audioState.shuffleOn;
}

export function cycleRepeat() {
  audioState.repeatMode = audioState.repeatMode === 'none' ? 'all' : audioState.repeatMode === 'all' ? 'one' : 'none';
  save('repeatMode');
  announce();
  return audioState.repeatMode;
}

// ── Playlists from the library ──────────────────────────────────────────────

function albumTracks(album) {
  return album.tracks
    .map((track, index) => ({ track, index, source: resolveFile(track.key) }))
    .filter(entry => entry.source);
}

function albumByKey(albumKey) {
  return getAlbums().find(album => album.key === albumKey) || null;
}

/** Play an album from one of its tracks. Resolves false when none can be found on disk. */
export async function playAlbum(albumKey, startIndex = 0) {
  const revision = ++playbackRevision;
  const album = albumByKey(albumKey);
  if (!album) return false;
  const valid = albumTracks(album);
  if (revision !== playbackRevision) return false;
  if (!valid.length) {
    console.warn(`[audio-player] no playable files resolved for '${album.album}'`);
    return false;
  }
  let index = valid.findIndex(entry => entry.index === startIndex);
  if (index < 0) index = 0;
  playlist = valid.map(({ track, source }) => ({ name: track.title, key: track.key, source }));
  return loadTrack(index);
}

export function queueAlbum(albumKey) {
  const album = albumByKey(albumKey);
  if (!album) return false;
  const tracks = albumTracks(album).map(({ track, source }) => ({ name: track.title, key: track.key, source }));
  if (!tracks.length) return false;
  playlist.push(...tracks);
  announce();
  return true;
}

/** A library track (its album becomes the playlist), or a queue entry by key or name. */
export function playTrack(key, name = null) {
  if (key) {
    const album = getAlbums().find(candidate => candidate.tracks.some(track => track.key === key));
    if (album) return playAlbum(album.key, album.tracks.findIndex(track => track.key === key));
  }
  const index = playlist.findIndex(track => (key && track.key === key) || track.name === name);
  return index >= 0 ? loadTrack(index) : false;
}

export function queueTrack(key) {
  const track = getAlbums().flatMap(album => album.tracks).find(candidate => candidate.key === key);
  const source = track && resolveFile(track.key);
  if (!source) return false;
  playlist.push({ name: track.title, key: track.key, source });
  announce();
  return true;
}

const baseName = file => String(file).split(/[/\\]/).pop().replace(/\.[^/.]+$/, '') || 'Track';
/** A picked file's playlist entry: by its path (main.cjs choose-files made it readable), or a Blob from before. */
const pickedTrack = entry => (typeof entry?.path === 'string'
  ? { name: entry.name || baseName(entry.path), key: null, source: audioFs.mediaUrl(entry.path), path: entry.path }
  : { name: String(entry?.name || 'Track').replace(/\.[^/.]+$/, ''), key: null, source: entry });

/**
 * Files chosen in the native file dialog ("Open file"), by path, become the
 * playlist: paths, not Files, so they can come from a view in another
 * window (only plain data goes between windows).
 */
export async function playPaths(paths) {
  playbackRevision++;
  const list = (Array.isArray(paths) ? paths : []).filter(item => typeof item === 'string' && item).map(path => ({ path, name: baseName(path) }));
  if (!list.length) return false;
  playlist = list.map(pickedTrack);
  saveTracks(list);
  return loadTrack(0);
}

/**
 * Files opened in Atmos Files (atmos.files.onOpen, SDK 1.9): the queue,
 * the one opened first then the others of its folder in Files' order, and
 * the first plays. Whatever played is replaced, as a file opened elsewhere
 * does. Not saved for the next start: they're readable only while queued
 * and Atmos runs, so the saved queue is emptied.
 */
export async function playOpened(files) {
  const list = (Array.isArray(files) ? files : []).filter(file => typeof file?.path === 'string' && file.path.startsWith('/'));
  if (!list.length) return false;
  playbackRevision++;
  playlist = list.map(file => ({
    name: baseName(file.name || file.path), key: null, source: audioFs.mediaUrl(file.path), path: file.path, opened: true,
    cover: typeof file.cover?.path === 'string' ? file.cover.path : null, meta: null,
  }));
  saveTracks([]);
  announce();
  void fillOpened(playlist);
  return loadTrack(0);
}

/**
 * Their titles, artists and albums, read through what Atmos handed over
 * (main.cjs opened-tags: never by path), 64 at a time; the queue and Now
 * Playing show them as they come. Nothing if the queue changed meanwhile.
 */
async function fillOpened(list) {
  for (let at = 0; at < list.length && playlist === list; at += 64) {
    const chunk = list.slice(at, at + 64);
    const read = await audioFs.openedTags(chunk.map(track => track.path)).catch(() => null);
    if (!Array.isArray(read) || playlist !== list) return;
    chunk.forEach((track, index) => {
      const tags = read[index]?.tags;
      if (!tags) return;
      if (typeof tags.title === 'string' && tags.title.trim()) track.name = tags.title.trim();
      track.meta = { ...track.meta, artist: tags.artist || null, album: tags.album || null };
    });
    announce();
  }
}

/** Its picture when it plays: its own, else the album cover handed with it (main.cjs opened-cover), as Now Playing's artwork. */
async function openedCover(track) {
  if (track.coverAsked) return;
  track.coverAsked = true;
  const picture = await audioFs.openedCover(track.path, track.cover).catch(() => null);
  const cover = picture ? await picToDataUrl(picture) : null;
  if (!cover || !playlist.includes(track)) return;
  track.meta = { ...track.meta, cover };
  announce();
}

/** Files chosen with a file input become the playlist (a view in this window only: Files don't go between windows). */
export async function playFiles(files) {
  playbackRevision++;
  const list = [...(files || [])].filter(file => file instanceof Blob);
  if (!list.length) return false;
  playlist = list.map(file => ({ name: String(file.name || 'Track').replace(/\.[^/.]+$/, ''), key: null, source: file }));
  saveTracks(list);
  return loadTrack(0);
}

// ── Restoring the last session ──────────────────────────────────────────────

function restoreFiles(files, trackIdx, trackPos) {
  if (!files?.length) return;
  playlist = files.filter(entry => entry instanceof Blob || typeof entry?.path === 'string').map(pickedTrack);
  if (!playlist.length) return;
  const index = Math.max(0, Math.min(trackIdx || 0, playlist.length - 1));
  return loadTrack(index, { play: false, position: trackPos > 0 ? trackPos : 0 });
}

async function restoreLibraryTrack(trackKey, trackPos, isCurrent) {
  const album = getAlbums().find(candidate => candidate.tracks.some(track => track.key === trackKey));
  if (!album) return;
  const valid = albumTracks(album);
  const index = valid.findIndex(entry => entry.track.key === trackKey);
  if (index < 0 || !isCurrent()) return;
  playlist = valid.map(({ track, source }) => ({ name: track.title, key: track.key, source }));
  // Seek to the saved position but don't play: the user resumes.
  await loadTrack(index, { play: false, position: trackPos > 0 ? trackPos : 0 });
}

async function restore() {
  const saved = { trackKey: audioState.trackKey, trackIdx: audioState.trackIdx, trackPos: audioState.trackPos };
  const revision = playbackRevision;
  const reportError = error => console.error('[audio-player] startup restore:', error);
  await restorePlayback({
    saved,
    loadCache: async () => { waveCache = { ...await loadWaveformCache(), ...waveCache }; },
    async restoreLibrary() {
      const { albums, folders } = await loadLibraryMeta();
      if (albums) mergeCompilations(albums);
      setLibrary({ albums, folders });
      await reconnectFolders();
    },
    loadFiles: loadTracks,
    restoreFiles,
    restoreLibraryTrack,
    isCurrent: () => revision === playbackRevision,
    reportError,
  }).catch(reportError);
  announce();
}

// ── Library and covers (asked for by the views) ─────────────────────────────

function mediaPathForAlbum(albumKey) {
  const album = albumByKey(albumKey);
  return album ? album.tracks.map(track => getFilePath(track.key)).find(Boolean) || null : null;
}

function albumFolder(albumKey) {
  const filePath = mediaPathForAlbum(albumKey);
  return filePath ? filePath.replace(/[/\\][^/\\]+$/, '') : null;
}

async function saveCover(albumKey, embedBase64, mimeType, thumbDataUrl) {
  const album = albumByKey(albumKey);
  if (!album) throw new Error('That album is no longer in the library.');
  const result = await persistCover(album.tracks.map(track => getFilePath(track.key)), embedBase64, mimeType);
  if (library.albums[albumKey]) {
    library.albums[albumKey].cover = thumbDataUrl;
    invalidateAlbumsCache();
  }
  await saveLibraryAndAnnounce();
  return result;
}

// library.js announces its own changes; a cover edit is saved here.
async function saveLibraryAndAnnounce() {
  await saveLibraryMeta(library.albums, library.folders);
  atmos.events.emit('library-changed', { revision: Date.now() });
}

// ── Start ───────────────────────────────────────────────────────────────────

// What the views show of playback (playing, the time), told as an event:
// they may be in another window than the Audio service this plays through.
// The time at most once a second (the views move it on themselves).
let playbackToldAt = 0;
const playbackNow = () => ({ playing: !!now.playing, currentTime: Number(now.currentTime) || 0, duration: Number(now.duration) || 0, source: now.source ?? null });
function tellPlayback(type) {
  const at = Date.now();
  if (type === 'time' && at - playbackToldAt < 1000) return;
  playbackToldAt = at;
  void atmos.events.emit('playback', playbackNow())?.catch?.(() => {});
}

export async function start() {
  audio.onChange(value => {
    const previous = now;
    now = value;
    tellPlayback(value.type);
    if (value.type === 'ended') {
      // The end of the queue with repeat off: back to the first song, stopped.
      const next = getNextIndex({ ended: true });
      void (next === null ? loadTrack(0, { play: false }) : loadTrack(next));
      return;
    }
    if (value.type === 'pause' && value.currentTime > 0) {
      audioState.trackPos = value.currentTime;
      save('trackPos');
    }
    if (value.playing !== previous.playing || value.type === 'source' || value.type === 'loaded') announce();
    else publishNowPlaying(); // a seek or the volume: only if Now Playing should hear it
  });
  now = await audio.state();
  await audio.setVolume((Number(audioState.vol) || 0) / 100);

  // Save the position now and then while playing, and when Atmos closes.
  setInterval(() => {
    if (now.playing && now.currentTime > 0) {
      audioState.trackPos = now.currentTime;
      save('trackPos');
    }
  }, 5000);
  addEventListener('pagehide', () => {
    if (now.currentTime > 0) audioState.trackPos = now.currentTime;
    save('trackPos');
    void flush();
  });

  onLibraryUpdate(() => { pruneWaveformCache(); albumOf = { trackKey: undefined, album: null }; announce(); });
  atmos.nowPlaying?.onControl(onNowPlayingControl);

  // Space anywhere in Atmos outside a text field (boot "keys" in extension.json).
  // rev/play, rev/next and the rest, from Atmos's command bar.
  handleCommands({ togglePlay, playNext, playPrev, playTrack, playAlbum, status });

  // What Atmos handed over before this engine started (a restart) is let go;
  // then files opened in Atmos Files play here ("opens": ["audio/*"]).
  keepOpened();
  atmos.files?.onOpen(async ({ files }) => (await playOpened(files)) !== false);

  await atmos.expose({
    snapshot,
    waveform: () => waveform,
    togglePlay, play, pause, playPrev, playNext, seek, setVolume, toggleShuffle, cycleRepeat,
    loadIndex: index => loadTrack(Number(index)),
    playAlbum, queueAlbum, playTrack, queueTrack, playFiles, playPaths,
    playback: playbackNow,
    filePath: key => getFilePath(key),
    albumFolder,
    mediaPathForAlbum,
    saveCover,
    libraryStatus: getLibraryStatus,
    addFolder, removeFolder: removeFolderByPath, removePickedFolder, rescanFolder, rescanFolders, scanForNewFolders, rescanLibrary,
  });

  await restore();
}
