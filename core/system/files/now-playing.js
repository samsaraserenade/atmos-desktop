/**
 * What Files is playing, said to the system (Now Playing, the media keys, a phone): without it, they're told the
 * window's name. A `kind` ('song', 'video') has the file's name at once and its tags once they're read, null when it
 * stops, and a song its `cover` (a PNG's bytes) when there's one; a video looked at is what's said while it's there, then the song again.
 */
import { displayOf, extensionOf } from './model.js';

const nameOf = name => { const shown = displayOf(name), end = extensionOf(name); return end ? shown.slice(0, -end.length - 1) : shown; };

const said = { song: null, video: null };

export function sayPlaying(kind, name, tags = null, cover = null) {
  for (const { src } of said[kind]?.artwork || []) URL.revokeObjectURL(src);
  const artwork = cover ? [{ src: URL.createObjectURL(new Blob([cover], { type: 'image/png' })), type: 'image/png' }] : [];
  said[kind] = name === null ? null : { title: tags?.title || nameOf(name), artist: tags?.artist || '', album: tags?.album || '', artwork };
  const now = said.video || said.song;
  navigator.mediaSession.metadata = now && new MediaMetadata(now);
}
