'use strict';
/**
 * Songs' tags kept between launches (main.cjs read-tags), by path, as long
 * as the file's modification time and size are the same: a rescan reads
 * only what changed. In Audio Player's folder (tag-cache.json), written a
 * moment after a change, whole, then put in place.
 *
 *   get(file, stat)          → { tags, hasPicture } or null (not kept, or the file changed)
 *   set(file, stat, value)
 *   noPicture(file, stat)    → true when it has no picture of its own (its
 *                              tags say none, or one was looked for and none
 *                              could be read) and hasn't changed since
 *   setNoPicture(file, stat) → so read-cover reads its tags again only once it changes
 *   flush()                  → the file written now (Atmos quitting)
 */
const FORMAT = 1;
const MAX_ENTRIES = 200000;

function createTagCache({ fs, path, file, delayMs = 2000, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let entries = new Map();
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved?.format === FORMAT && saved.entries && typeof saved.entries === 'object') {
      for (const [key, value] of Object.entries(saved.entries)) {
        if (value && Number.isFinite(value.m) && Number.isFinite(value.s) && ((value.t && typeof value.t === 'object') || value.n === 1)) entries.set(key, value);
      }
    }
  } catch { entries = new Map(); }
  let timer = null;
  const same = (entry, stat) => entry.m === Math.round(stat.mtimeMs) && entry.s === stat.size;

  function writeNow() {
    clearTimer(timer);
    timer = null;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ format: FORMAT, entries: Object.fromEntries(entries) }));
      fs.renameSync(`${file}.tmp`, file);
    } catch { /* kept for this run */ }
  }

  function keep(key, entry) {
    if (entries.size >= MAX_ENTRIES && !entries.has(key)) entries.delete(entries.keys().next().value);
    entries.set(key, entry);
    if (!timer) { timer = setTimer(writeNow, delayMs); timer?.unref?.(); }
  }

  return {
    get(key, stat) {
      const entry = entries.get(key);
      return entry?.t && same(entry, stat) ? { tags: { ...entry.t }, hasPicture: entry.p === 1 } : null;
    },
    set(key, stat, { tags, hasPicture }) {
      const before = entries.get(key);
      const noPicture = before?.n === 1 && same(before, stat) ? { n: 1 } : {};
      keep(key, { m: Math.round(stat.mtimeMs), s: stat.size, t: tags || {}, p: hasPicture ? 1 : 0, ...noPicture });
    },
    // A missing cover is asked for after every scan: without this, a file
    // with no picture (or one that can't be read) had its tag parsed each
    // time, however big.
    noPicture(key, stat) {
      const entry = entries.get(key);
      return Boolean(entry && same(entry, stat) && (entry.n === 1 || (entry.t && entry.p !== 1)));
    },
    setNoPicture(key, stat) {
      const entry = entries.get(key);
      keep(key, entry && same(entry, stat) ? { ...entry, n: 1 } : { m: Math.round(stat.mtimeMs), s: stat.size, n: 1 });
    },
    flush: () => { if (timer) writeNow(); },
    get size() { return entries.size; },
  };
}

module.exports = { createTagCache };
