/**
 * The viewer's media (files:media's answers: an address by token), kept per
 * item only while its token is good. The main process lets a token go
 * MEDIA_IDLE_MS after it was last read or kept, and an owner's least used
 * once it has MEDIA_MAX (files-media.cjs); an address kept past either
 * shows nothing. So an entry is asked for again when:
 *
 *   stale     not renewed (made, shown, or kept by files:media-keep, which
 *             says which it renewed) within FRESH_MS, well inside the idle
 *             limit
 *   evicted   a new one would take the owner past MEDIA_MAX: the least
 *             recently used goes here as it does there
 *   failed    its address didn't load (`drop`): gone there for a reason
 *             this can't see (the computer asleep, a token let go)
 *
 * Pure (no page), for files-model.test.cjs: `ask()` is files:media,
 * `now` the clock.
 */
export const MEDIA_IDLE_MS = 10 * 60 * 1000; // files-media.cjs IDLE_MS
export const MEDIA_MAX = 64;                  // files-media.cjs MAX_PER_OWNER
export const FRESH_MS = MEDIA_IDLE_MS / 2;

const tokenOf = url => String(url).split('/').pop();

export function createMediaCache({ now = () => Date.now(), freshMs = FRESH_MS, max = MEDIA_MAX } = {}) {
  const entries = new Map(); // key -> { promise, state: 'asking' | 'live' | 'error', url, token, used }

  // Room for one more in the main process: the least recently used of ours go, as they go there.
  function makeRoom() {
    const held = [...entries].filter(([, entry]) => entry.state !== 'error').sort((a, b) => a[1].used - b[1].used);
    for (const [key] of held.slice(0, Math.max(0, held.length - max + 1))) entries.delete(key);
  }
  function settle(key, entry, answer) {
    if (answer?.url) Object.assign(entry, { state: 'live', url: answer.url, token: tokenOf(answer.url), used: now() });
    else entry.state = 'error';
    // A newer ask for the same key (this one dropped meanwhile) wins.
    return entries.get(key) === entry || !entries.has(key) ? answer : entries.get(key).promise;
  }

  return {
    /**
     * The media for `key`: { url, kind, token } or { error }. The kept one
     * while it's good (or still being asked for, or an error: that stays),
     * else `ask()` again.
     */
    get(key, ask) {
      const kept = entries.get(key);
      if (kept && (kept.state !== 'live' || now() - kept.used <= freshMs)) return kept.promise;
      entries.delete(key);
      makeRoom();
      const entry = { state: 'asking', url: null, token: null, used: now() };
      entries.set(key, entry);
      entry.promise = Promise.resolve().then(ask).then(
        answer => ({ ...answer, token: tokenOf(answer.url) }),
        error => ({ error: error?.code || 'EFAIL' }),
      ).then(answer => settle(key, entry, answer));
      return entry.promise;
    },
    /** An answer already in hand (Open's first). */
    put(key, answer) {
      entries.delete(key);
      makeRoom();
      const entry = { state: 'asking', url: null, token: null, used: now() };
      entries.set(key, entry);
      entry.promise = Promise.resolve({ ...answer, token: tokenOf(answer.url) }).then(value => settle(key, entry, value));
      return entry.promise;
    },
    /** Its token, while it's held and live (for files:media-keep). */
    token: key => (entries.get(key)?.state === 'live' ? entries.get(key).token : null),
    /** The address it holds for `key`, live, or null. */
    url: key => (entries.get(key)?.state === 'live' ? entries.get(key).url : null),
    /** These were read there now (shown): renewed. */
    renewed(keys) {
      for (const key of keys) {
        const entry = entries.get(key);
        if (entry?.state === 'live') entry.used = now();
      }
    },
    /** files:media-keep was sent `sent` and renewed `kept` of them: those renewed, the others gone there, so here. */
    kept(sent, kept) {
      for (const [key, entry] of entries) {
        if (entry.state !== 'live' || !sent.includes(entry.token)) continue;
        if (kept.includes(entry.token)) entry.used = now(); else entries.delete(key);
      }
    },
    /** Forget `key` (its address failed): the next get asks again. */
    drop(key) { entries.delete(key); },
    has: key => entries.has(key),
    get size() { return entries.size; },
  };
}
