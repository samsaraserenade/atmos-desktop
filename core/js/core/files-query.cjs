'use strict';
/**
 * Atmos Files' index (docs/ATMOS_FILES.md, Phase 1, stage 2), its
 * questions: facets in, counts and files out. Plain Node over the index's
 * store (files-index-store.cjs): no Electron, no window, no file opened, so
 * the same answers can serve the orbit (through files-index-worker.cjs) and
 * later a read-only FUSE view (`~/Views/<key>:<value>/`, not built; the
 * seam is described in the doc).
 *
 *   rings({ includeRepos, now })          every facet (ring) with its values
 *                                         (planets): count, bytes, recent
 *   planet({ key, value }, { includeRepos, now })
 *                                         one value: its count and its moons
 *                                         (the values most often found with
 *                                         it), counted over a capped sample
 *   files({ filters, offset, limit, sort, includeRepos })
 *                                         the files matching every filter, a
 *                                         page at a time
 *   resolve(id)                           one entry's row and path
 *
 * "Count files in code projects" (includeRepos) is one switch for every
 * answer: off, files inside a project are left out of every ring but the
 * project ring, of every planet and moon, and of every file list (except a
 * project's own). What comes out is what the index holds, never checked
 * against the disk: the main process checks each path before anything is
 * done with it (files-host.cjs indexRows).
 */
const F = require('./files-index-facts.cjs');

const LIMITS = Object.freeze({
  maxFilters: 4,        // facets in one question (how deep a planet's moons are followed)
  maxKey: 64,           // characters
  maxValue: 1024,       // characters
  perRing: 24,          // planets a ring answers with (the biggest; the rest counted)
  moons: 24,            // moons a planet answers with
  moonSample: 50_000,   // files of a planet its moons are counted over
  maxPage: 500,         // files a page
  maxOffset: 100_000,   // how far into a list a page may start
});
const RING_KEYS = Object.freeze(['type', 'folder', 'project', 'year', 'month', 'age', 'size']);
const SORTS = Object.freeze({ recent: 'e.mtime DESC, e.id', name: 'e.name, e.id', size: 'e.size DESC, e.id' });
const RECENT_MS = 7 * 24 * 60 * 60 * 1000;
const KEY = /^[a-z][a-z0-9_-]{0,63}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** One facet as asked: { key, value }, checked (a known key's shape, lengths, no control characters), or throws EINVAL. */
function checkFacet(facet) {
  const key = facet?.key, value = facet?.value;
  if (typeof key !== 'string' || !KEY.test(key)) throw fail('EINVAL', 'Not a facet');
  if (typeof value !== 'string' || !value || value.length > LIMITS.maxValue || CONTROL.test(value) || !value.isWellFormed()) throw fail('EINVAL', 'Not a facet');
  return { key, value };
}
/** A question's facets: 1–maxFilters of them, each checked, none twice. */
function checkFilters(filters) {
  if (!Array.isArray(filters) || filters.length < 1 || filters.length > LIMITS.maxFilters) throw fail('EINVAL', 'Not a question');
  const out = filters.map(checkFacet);
  if (new Set(out.map(facet => `${facet.key}\0${facet.value}`)).size !== out.length) throw fail('EINVAL', 'Not a question');
  return out;
}
const intIn = (value, min, max, fallback) => (Number.isSafeInteger(value) && value >= min && value <= max ? value : fallback);

function createQuery(store) {
  const { db } = store;
  const repoOf = rel => db.prepare('SELECT id FROM repos WHERE rel = ?').get(rel)?.id ?? null;
  const valOf = (key, value) => db.prepare('SELECT id FROM vals WHERE key = ? AND value = ?').get(key, value)?.id ?? null;
  const inRepos = includeRepos => (includeRepos ? '' : 'AND e.repo IS NULL');

  /**
   * The SQL and its parameters for "files matching every filter": a
   * project filter by the entries' repo column, the others by facts.
   * Files in projects are in only when counted (includeRepos) or when a
   * project is itself one of the filters. Null when a filter names
   * nothing the index has (no file can match).
   */
  function where(filters, includeRepos) {
    const clauses = ['e.kind = 0'];
    const params = [];
    let project = false;
    for (const { key, value } of filters) {
      if (key === 'project') {
        const id = repoOf(value);
        if (id === null) return null;
        clauses.push('e.repo = ?'); params.push(id);
        project = true;
      } else {
        const val = valOf(key, value);
        if (val === null) return null;
        clauses.push('EXISTS (SELECT 1 FROM facts x WHERE x.entry = e.id AND x.val = ?)'); params.push(val);
      }
    }
    if (!includeRepos && !project) clauses.push('e.repo IS NULL');
    return { sql: clauses.join(' AND '), params };
  }

  return {
    LIMITS,
    /** Every ring: { total: { files, bytes, recent }, rings: [{ key, values: [{ value, count, bytes, recent }], more, others, shown }] }. */
    rings({ includeRepos = false, now = Date.now() } = {}) {
      const since = now - RECENT_MS;
      const total = db.prepare(`SELECT count(*) AS files, coalesce(sum(e.size), 0) AS bytes, coalesce(sum(e.mtime >= ?), 0) AS recent FROM entries e WHERE e.kind = 0 ${inRepos(includeRepos)}`).get(since);
      const rings = [];
      for (const key of RING_KEYS) {
        const rows = key === 'project'
          ? db.prepare(`SELECT r.rel AS value, count(e.id) AS count, coalesce(sum(e.size), 0) AS bytes, coalesce(sum(e.mtime >= ?), 0) AS recent
              FROM repos r JOIN entries e ON e.repo = r.id AND e.kind = 0 GROUP BY r.id ORDER BY count DESC, value`).all(since)
          : db.prepare(`SELECT v.value AS value, count(*) AS count, coalesce(sum(e.size), 0) AS bytes, coalesce(sum(e.mtime >= ?), 0) AS recent
              FROM vals v JOIN facts f ON f.val = v.id JOIN entries e ON e.id = f.entry
              WHERE v.key = ? AND e.kind = 0 ${inRepos(includeRepos)} GROUP BY v.id ORDER BY count DESC, value`).all(since, key);
        const values = rows.slice(0, LIMITS.perRing).map(row => ({ value: row.value, count: row.count, bytes: row.bytes, recent: row.recent }));
        const rest = rows.slice(LIMITS.perRing);
        // A ring with fewer than two values says nothing to compare: the orbit leaves it out (shown).
        rings.push({ key, values, more: rest.length, others: rest.reduce((sum, row) => sum + row.count, 0), shown: rows.length >= 2 });
      }
      return { total: { files: total.files, bytes: total.bytes, recent: total.recent }, includeRepos, rings };
    },

    /** One planet: { key, value, count, bytes, recent, moons: [{ key, value, count }], sampled }. */
    planet(facet, { includeRepos = false, now = Date.now() } = {}) {
      const { key, value } = checkFacet(facet);
      const found = where([{ key, value }], includeRepos);
      const empty = { key, value, count: 0, bytes: 0, recent: 0, moons: [], sampled: false };
      if (!found) return empty;
      const since = now - RECENT_MS;
      const sums = db.prepare(`SELECT count(*) AS count, coalesce(sum(e.size), 0) AS bytes, coalesce(sum(e.mtime >= ?), 0) AS recent FROM entries e WHERE ${found.sql}`).get(since, ...found.params);
      if (!sums.count) return empty;
      // Moons: over the first moonSample of its files, the other values they carry most often.
      const sample = `SELECT e.id FROM entries e WHERE ${found.sql} LIMIT ${LIMITS.moonSample}`;
      const facts = db.prepare(`WITH s AS (${sample}) SELECT v.key AS key, v.value AS value, count(*) AS count
          FROM s JOIN facts f ON f.entry = s.id JOIN vals v ON v.id = f.val
          WHERE v.key <> ? GROUP BY v.id ORDER BY count DESC, v.key, v.value LIMIT ${LIMITS.moons}`).all(...found.params, key);
      // A project is a moon too (its files counted), when files in projects count or the planet is one.
      const projects = key === 'project' || !includeRepos ? [] : db.prepare(`WITH s AS (${sample}) SELECT r.rel AS value, count(*) AS count
          FROM s JOIN entries e ON e.id = s.id JOIN repos r ON r.id = e.repo GROUP BY r.id ORDER BY count DESC LIMIT ${LIMITS.moons}`).all(...found.params);
      const moons = [...facts.map(row => ({ key: row.key, value: row.value, count: row.count })), ...projects.map(row => ({ key: 'project', value: row.value, count: row.count }))]
        .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key) || a.value.localeCompare(b.value)).slice(0, LIMITS.moons);
      return { key, value, count: sums.count, bytes: sums.bytes, recent: sums.recent, moons, sampled: sums.count > LIMITS.moonSample };
    },

    /** A page of files matching every filter: { total, offset, rows: [{ id, path, size, mtime, dev, ino }] } (paths as byte strings, unchecked). */
    files({ filters, offset = 0, limit = 100, sort = 'recent', includeRepos = false } = {}) {
      const checked = checkFilters(filters);
      const from = intIn(offset, 0, LIMITS.maxOffset, null);
      const count = intIn(limit, 1, LIMITS.maxPage, null);
      if (from === null || count === null || !Object.hasOwn(SORTS, sort)) throw fail('EINVAL', 'Not a page');
      const found = where(checked, includeRepos);
      if (!found) return { total: 0, offset: from, rows: [] };
      const total = db.prepare(`SELECT count(*) AS n FROM entries e WHERE ${found.sql}`).get(...found.params).n;
      const rows = db.prepare(`SELECT e.id, e.size, e.mtime, e.dev, e.ino FROM entries e WHERE ${found.sql} ORDER BY ${SORTS[sort]} LIMIT ? OFFSET ?`).all(...found.params, count, from);
      return { total, offset: from, rows: rows.map(row => ({ id: row.id, path: store.pathOf(row.id), size: row.size, mtime: row.mtime, dev: row.dev, ino: row.ino })) };
    },

    /** One entry by its id: { id, path, kind, size, mtime, dev, ino } (unchecked), or null. */
    resolve(id) {
      if (!Number.isSafeInteger(id) || id < 1) throw fail('EINVAL', 'Not an entry');
      const row = store.get(id);
      if (!row) return null;
      return { id: row.id, path: store.pathOf(row.id), kind: row.kind, size: row.size, mtime: row.mtime, dev: row.dev, ino: row.ino };
    },
  };
}

// ── The main process's side: what the index's process answered, checked before Files' window sees it ──
// (The process is Atmos's own, but what it read is your file system's: values are names of yours.)
const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
const valueOk = value => typeof value === 'string' && value.length > 0 && value.length <= LIMITS.maxValue && value.isWellFormed() && !CONTROL.test(value);
/** rings() as answered: only known rings, well-formed values (text: shown as text), counts as numbers. */
function cleanRings(reply) {
  const rings = Array.isArray(reply?.rings) ? reply.rings : [];
  return {
    total: { files: count(reply?.total?.files), bytes: count(reply?.total?.bytes), recent: count(reply?.total?.recent) },
    includeRepos: reply?.includeRepos === true,
    rings: RING_KEYS.map(key => {
      const ring = rings.find(each => each?.key === key);
      const values = (Array.isArray(ring?.values) ? ring.values : []).slice(0, LIMITS.perRing).filter(each => valueOk(each?.value))
        .map(each => ({ value: each.value, count: count(each.count), bytes: count(each.bytes), recent: count(each.recent) }));
      return { key, values, more: count(ring?.more), others: count(ring?.others), shown: values.length + count(ring?.more) >= 2 };
    }),
  };
}
/** planet() as answered: the facet asked, its numbers, and moons with known keys and well-formed values. */
function cleanPlanet(reply, asked) {
  const moons = (Array.isArray(reply?.moons) ? reply.moons : []).slice(0, LIMITS.moons)
    .filter(moon => typeof moon?.key === 'string' && KEY.test(moon.key) && moon.key !== asked.key && valueOk(moon.value))
    .map(moon => ({ key: moon.key, value: moon.value, count: count(moon.count) }));
  return { key: asked.key, value: asked.value, count: count(reply?.count), bytes: count(reply?.bytes), recent: count(reply?.recent), moons, sampled: reply?.sampled === true };
}

module.exports = { LIMITS, RING_KEYS, SORTS, createQuery, checkFacet, checkFilters, cleanRings, cleanPlanet, KEYS: F.KEYS };
