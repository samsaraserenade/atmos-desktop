/**
 * The song Files plays:
 * one at a time,
 * the window's, not a tab's or the preview's. Its row in the list is its
 * player (view.js setSong); away from it, the status line has it. No queue:
 * at its end it stops.
 *
 *   const song = createSong({ api, onChange(full) { … } });
 *   await song.open(path, name)   plays it (the one playing: paused, or on
 *                                 again); resolves false if it can't be
 *                                 (`from` seconds in, if it's told)
 *   toggle(), seek(seconds), stop()
 *   now       { path, name, playing, at, length } or null
 *   token     its media token (files-media.cjs), to keep when others are let go
 *
 * onChange(false) is only the time moving on.
 */
import { samePath } from './model.js';
import { sayPlaying } from './now-playing.js';

const KEEP_MS = 60 * 1000; // its token renewed (a long one paused never runs out)

export function createSong({ api, onChange }) {
  const audio = new Audio();
  let song = null; // { path, name, token }
  let keep = 0;
  let turn = 0;    // which one was asked for last

  const now = () => (song ? {
    path: song.path, name: song.name, playing: !audio.paused, at: audio.currentTime || 0,
    length: Number.isFinite(audio.duration) ? audio.duration : 0,
  } : null);
  function stop() {
    turn += 1;
    if (!song) return;
    song = null;
    sayPlaying('song', null);
    clearInterval(keep);
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    onChange(true);
  }
  async function toggle() {
    if (!song) return false;
    if (!audio.paused) { audio.pause(); return true; }
    try { await audio.play(); return true; } catch { return false; }
  }
  async function open(path, name, { from = 0 } = {}) {
    if (song && samePath(song.path, path)) return toggle();
    const mine = ++turn;
    let media;
    try { media = await api.media(path); } catch { return false; }
    if (mine !== turn) return true; // another asked for since
    if (media.kind !== 'audio') return false;
    clearInterval(keep);
    const token = media.url.split('/').pop();
    song = { path, name, token };
    keep = setInterval(() => { api.mediaKeep([token]).catch(() => {}); }, KEEP_MS);
    audio.src = media.url;
    if (from) audio.currentTime = from;
    sayPlaying('song', name);
    const tags = api.audioInfo(path).catch(() => null), cover = api.audioCover(path, true).catch(() => null);
    void tags.then(read => { if (mine === turn && song) sayPlaying('song', name, read); return cover.then(bytes => { if (bytes && mine === turn && song) sayPlaying('song', name, read, bytes); }); });
    onChange(true);
    try { await audio.play(); return true; } catch {
      if (mine !== turn) return true;
      stop();
      return false;
    }
  }

  for (const type of ['play', 'pause', 'durationchange']) audio.addEventListener(type, () => { if (song) onChange(true); });
  for (const type of ['timeupdate', 'seeking']) audio.addEventListener(type, () => { if (song) onChange(false); });
  audio.addEventListener('ended', stop);
  audio.addEventListener('error', () => { if (song && audio.getAttribute('src')) stop(); });

  return {
    open, toggle, stop,
    seek(seconds) { if (song && Number.isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(audio.duration, seconds)); },
    get now() { return now(); },
    get token() { return song?.token || null; },
  };
}
