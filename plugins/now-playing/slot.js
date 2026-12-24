// What the slot shows for what's playing: the song while it plays, fainter once it's paused, gone after a while.
export const RESTS_MS = 5 * 60 * 1000;

// 'Mac Miller - Self Care' by Mac Miller: the title without the name the line under it already says.
function songOf({ title, artist }) {
  if (!artist || !title?.toLowerCase().startsWith(artist.toLowerCase())) return title;
  return title.slice(artist.length).match(/^\s+[-–—]\s+(\S.*)$/)?.[1] ?? title;
}

/**
 * `state` ({ heard, since }) is carried from one call to the next: `heard`, whether anything has
 * played yet (a tab left paused at start isn't news), `since`, when it stopped.
 * Returns { slot, state, again }: `again`, how long until it should be looked at once more, or null.
 */
export function slotFor(players, state = {}, now = Date.now()) {
  const first = players[0];
  if (!first) return { slot: null, state: {}, again: null };
  const song = songOf(first);
  const shows = { text: song || first.app, sub: song ? first.artist || first.app : '', title: [song, first.artist, first.app].filter(Boolean).join(' · '), image: first.cover ?? null };
  if (first.playing) return { slot: shows, state: { heard: true, since: null }, again: null };
  if (!state.heard) return { slot: null, state, again: null };
  const since = state.since ?? now, left = RESTS_MS - (now - since);
  return left > 0 ? { slot: { ...shows, dim: true }, state: { heard: true, since }, again: left } : { slot: null, state: { heard: true, since }, again: null };
}
