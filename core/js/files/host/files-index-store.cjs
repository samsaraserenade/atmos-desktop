'use strict';
/**
 * Atmos Files' index (docs/ATMOS_FILES.md, Phase 1), its storage: one
 * SQLite file (node:sqlite, built into Electron's Node: no native module),
 * opened only by the index's own process (files-index-worker.cjs). Three
 * layers, each usable alone:
 *
 *   names    entries: every file, folder and link under the root, by its
 *            parent and its name's exact bytes, with kind, size, mtime,
 *            device and inode (a rename or move keeps the row, and so its
 *            facts), and the project it's in (repo)
 *   facts    (file, key, value, source): vals holds each key:value once,
 *            facts links a file to it; planets are counts over these
 *   (views)  the counts the orbit draws (files-query.cjs, Stage 2)
 *
 * Optional: names_fts, a trigram full-text index of names (off unless
 * asked for; setFts). Nothing here reads a file's contents.
 */
const { DatabaseSync } = require('node:sqlite');
const F = require('./files-index-facts.cjs');

const SCHEMA_VERSION = 1;
const KIND = Object.freeze({ file: 0, folder: 1, link: 2 });
const SOURCE_ID = Object.freeze(Object.fromEntries(F.SOURCES.map((name, id) => [name, id])));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY,
  parent INTEGER REFERENCES entries(id) ON DELETE CASCADE,
  name BLOB NOT NULL,
  kind INTEGER NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  mtime INTEGER NOT NULL DEFAULT 0,
  dev INTEGER NOT NULL,
  ino INTEGER NOT NULL,
  repo INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS entries_place ON entries(parent, name);
CREATE INDEX IF NOT EXISTS entries_inode ON entries(dev, ino);
CREATE INDEX IF NOT EXISTS entries_repo ON entries(repo) WHERE repo IS NOT NULL;
CREATE TABLE IF NOT EXISTS repos (
  id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
  rel TEXT NOT NULL,
  worktree INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS vals (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  UNIQUE(key, value)
);
CREATE TABLE IF NOT EXISTS facts (
  val INTEGER NOT NULL REFERENCES vals(id),
  entry INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  source INTEGER NOT NULL,
  PRIMARY KEY (val, entry)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS facts_entry ON facts(entry);
`;

const FTS = `
CREATE VIRTUAL TABLE IF NOT EXISTS names_fts USING fts5(name, content='', contentless_delete=1, tokenize='trigram');
CREATE TRIGGER IF NOT EXISTS names_fts_add AFTER INSERT ON entries BEGIN
  INSERT INTO names_fts(rowid, name) VALUES (new.id, CAST(new.name AS TEXT));
END;
CREATE TRIGGER IF NOT EXISTS names_fts_drop AFTER DELETE ON entries BEGIN
  DELETE FROM names_fts WHERE rowid = old.id;
END;
CREATE TRIGGER IF NOT EXISTS names_fts_rename AFTER UPDATE OF name ON entries BEGIN
  DELETE FROM names_fts WHERE rowid = old.id;
  INSERT INTO names_fts(rowid, name) VALUES (new.id, CAST(new.name AS TEXT));
END;
`;

const utf8 = new TextDecoder('utf-8');
/** A name's bytes (Uint8Array from SQLite, or a byte string) as text, U+FFFD where they aren't UTF-8. */
const textOf = name => (typeof name === 'string' ? Buffer.from(name, 'latin1').toString('utf8') : utf8.decode(name));
/** A name from SQLite as a byte string (each byte a latin1 character, as files-paths.cjs). */
const bytesOf = name => Buffer.from(name.buffer, name.byteOffset, name.byteLength).toString('latin1');
const blobOf = bytes => Buffer.from(bytes, 'latin1');

/**
 * openStore(file): the index at `file` (':memory:' for tests), its schema
 * made or checked. A file of another schema version is emptied and made
 * again (it's an index: everything in it can be found again).
 */
function openStore(file) {
  const db = new DatabaseSync(file);
  // secure_delete: a deleted row is overwritten with zeros, so a deleted file's name doesn't stay in the file's free pages.
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -8000; PRAGMA secure_delete = ON;');
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version !== 0 && version !== SCHEMA_VERSION) {
    db.exec('PRAGMA foreign_keys = OFF; DROP TABLE IF EXISTS names_fts; DROP TABLE IF EXISTS facts; DROP TABLE IF EXISTS vals; DROP TABLE IF EXISTS repos; DROP TABLE IF EXISTS entries; DROP TABLE IF EXISTS meta; PRAGMA foreign_keys = ON;');
  }
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);

  const q = {
    meta: db.prepare('SELECT value FROM meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    root: db.prepare('SELECT * FROM entries WHERE parent IS NULL'),
    byId: db.prepare('SELECT * FROM entries WHERE id = ?'),
    children: db.prepare('SELECT * FROM entries WHERE parent = ?'),
    child: db.prepare('SELECT * FROM entries WHERE parent = ? AND name = ?'),
    childFolders: db.prepare('SELECT id, name FROM entries WHERE parent = ? AND kind = 1'),
    byInode: db.prepare('SELECT * FROM entries WHERE dev = ? AND ino = ?'),
    insert: db.prepare('INSERT INTO entries(parent, name, kind, size, mtime, dev, ino, repo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    update: db.prepare('UPDATE entries SET kind = ?, size = ?, mtime = ?, dev = ?, ino = ? WHERE id = ?'),
    setMtime: db.prepare('UPDATE entries SET mtime = ? WHERE id = ?'),
    setRepo: db.prepare('UPDATE entries SET repo = ? WHERE id = ?'),
    move: db.prepare('UPDATE entries SET parent = ?, name = ? WHERE id = ?'),
    remove: db.prepare('DELETE FROM entries WHERE id = ?'),
    count: db.prepare('SELECT count(*) AS n FROM entries'),
    val: db.prepare('SELECT id FROM vals WHERE key = ? AND value = ?'),
    addVal: db.prepare('INSERT INTO vals(key, value) VALUES (?, ?)'),
    dropDerived: db.prepare(`DELETE FROM facts WHERE entry = ? AND source <> ${SOURCE_ID.user}`),
    addFact: db.prepare('INSERT OR REPLACE INTO facts(val, entry, source) VALUES (?, ?, ?)'),
    factsOf: db.prepare('SELECT v.key, v.value, f.source FROM facts f JOIN vals v ON v.id = f.val WHERE f.entry = ? ORDER BY v.key, v.value'),
    dropTags: db.prepare(`DELETE FROM facts WHERE entry = ? AND source = ${SOURCE_ID.user} AND val IN (SELECT id FROM vals WHERE key = 'tag')`),
    tagsOf: db.prepare(`SELECT v.value FROM facts f JOIN vals v ON v.id = f.val WHERE f.entry = ? AND f.source = ${SOURCE_ID.user} AND v.key = 'tag' ORDER BY v.value`),
    tagged: db.prepare(`SELECT f.entry FROM facts f JOIN vals v ON v.id = f.val WHERE v.key = 'tag' AND v.value = ? AND f.source = ${SOURCE_ID.user}`),
    tagCounts: db.prepare(`SELECT v.value AS tag, count(*) AS count FROM facts f JOIN vals v ON v.id = f.val JOIN entries e ON e.id = f.entry
      WHERE v.key = 'tag' AND f.source = ${SOURCE_ID.user} AND e.kind IN (0, 1) GROUP BY f.val ORDER BY v.value`),
    repo: db.prepare('SELECT * FROM repos WHERE id = ?'),
    addRepo: db.prepare('INSERT INTO repos(id, rel, worktree) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET rel = excluded.rel, worktree = excluded.worktree'),
    dropRepo: db.prepare('DELETE FROM repos WHERE id = ?'),
  };
  const valIds = new Map(); // `${key}\0${value}` -> id

  function valId(key, value) {
    const cacheKey = `${key}\0${value}`;
    let id = valIds.get(cacheKey);
    if (id !== undefined) return id;
    id = q.val.get(key, value)?.id;
    if (id === undefined) id = Number(q.addVal.run(key, value).lastInsertRowid);
    valIds.set(cacheKey, id);
    return id;
  }

  let inTransaction = false;
  const store = {
    db,
    KIND,
    meta: key => q.meta.get(key)?.value ?? null,
    setMeta: (key, value) => { q.setMeta.run(key, value == null ? null : String(value)); },
    begin() { if (!inTransaction) { db.exec('BEGIN'); inTransaction = true; } },
    commit() { if (inTransaction) { db.exec('COMMIT'); inTransaction = false; } },
    rollback() { if (inTransaction) { db.exec('ROLLBACK'); inTransaction = false; } },

    /** The root row (the folder indexed: its whole path as its name), made if missing or replaced if the root moved. */
    root(path, stat) {
      const row = q.root.get();
      if (row && bytesOf(row.name) === path && row.dev === stat.dev && row.ino === stat.ino) return row;
      if (row) q.remove.run(row.id); // another root: the old one goes, everything under it with it
      const id = Number(q.insert.run(null, blobOf(path), KIND.folder, 0, -1, stat.dev, stat.ino, null).lastInsertRowid);
      return q.byId.get(id);
    },
    get: id => q.byId.get(id) ?? null,
    /** A folder's rows by name (byte strings). */
    children(parent) {
      const out = new Map();
      for (const row of q.children.all(parent)) out.set(bytesOf(row.name), row);
      return out;
    },
    /** A folder's row of that name (a byte string), or null. */
    child: (parent, name) => q.child.get(parent, blobOf(name)) ?? null,
    childFolders: parent => q.childFolders.all(parent).map(row => ({ id: row.id, name: bytesOf(row.name) })),
    byInode: (dev, ino) => q.byInode.all(dev, ino),
    /** A new row: its id. A folder's mtime is -1 until it has been listed. */
    insert: ({ parent, name, kind, size = 0, mtime = 0, dev, ino, repo = null }) => Number(q.insert.run(parent, blobOf(name), kind, size, mtime, dev, ino, repo).lastInsertRowid),
    update: (id, { kind, size, mtime, dev, ino }) => { q.update.run(kind, size, mtime, dev, ino, id); },
    setMtime: (id, mtime) => { q.setMtime.run(mtime, id); },
    setRepo: (id, repo) => { q.setRepo.run(repo, id); },
    /** A row moved or renamed: the same row (its facts, its subtree), somewhere else. */
    move: (id, parent, name) => { q.move.run(parent, blobOf(name), id); },
    /** A row gone, and everything under it, and their facts. */
    remove: id => { q.remove.run(id); },
    count: () => q.count.get().n,

    /** A row's whole path (a byte string), or null. */
    pathOf(id) {
      const names = [];
      for (let row = q.byId.get(id), hops = 0; row; row = row.parent == null ? null : q.byId.get(row.parent), hops++) {
        if (hops > 4096) return null;
        names.push(bytesOf(row.name));
        if (row.parent == null) return names.reverse().join('/').replace(/^\/+/, '/');
      }
      return null;
    },

    /** A file's derived facts replaced by `facts` ([[key, value, source]]); user facts kept. */
    setFacts(entry, facts) {
      q.dropDerived.run(entry);
      for (const [key, value, source] of facts) q.addFact.run(valId(key, value), entry, SOURCE_ID[source]);
    },
    /** One fact added (a test's user fact, later the "Tag…" menu). */
    addFact: (entry, key, value, source) => { q.addFact.run(valId(key, value), entry, SOURCE_ID[source]); },
    dropDerived: entry => { q.dropDerived.run(entry); },

    // ── Your tags (files-tags.cjs): user facts tag:<tag>, mirrored from the file's user.xdg.tags ──
    /** A file's or folder's tags made `tags` (cleaned lists only: the caller's). */
    setTags(entry, tags) {
      q.dropTags.run(entry);
      for (const tag of tags) q.addFact.run(valId('tag', tag), entry, SOURCE_ID.user);
    },
    tagsOf: entry => q.tagsOf.all(entry).map(row => row.value),
    /** The entries tagged `tag`: a Set of ids. */
    tagged: tag => new Set(q.tagged.all(tag).map(row => row.entry)),
    /** Every tag with how many files and folders carry it: [{ tag, count }], by name. */
    tagCounts: () => q.tagCounts.all().map(row => ({ tag: row.tag, count: row.count })),
    factsOf: entry => q.factsOf.all(entry).map(row => [row.key, row.value, F.SOURCES[row.source]]),

    /** A folder holding .git: a project (its fact project:<rel>, source folder). */
    setProject(id, rel, worktree) {
      q.addRepo.run(id, rel, worktree ? 1 : 0);
      q.setRepo.run(id, id);
      q.dropDerived.run(id);
      q.addFact.run(valId('project', rel), id, SOURCE_ID.folder);
    },
    clearProject(id) { q.dropRepo.run(id); q.dropDerived.run(id); },
    project: id => q.repo.get(id) ?? null,

    /**
     * The age facts brought up to `now`: each file whose mtime is now in
     * another range than its fact says moves to that one (ages only grow
     * older, so few move at a time). Returns how many moved.
     */
    refreshAges(now) {
      let moved = 0;
      const ids = F.AGES.map(age => valId('age', age));
      // Prepared once, not once a file (18 Nov: a day's files all move on after midnight, thousands of them).
      const dropAge = db.prepare(`DELETE FROM facts WHERE entry = ? AND val IN (${ids.join(',')})`);
      for (const [age, from, to] of F.ageRanges(now)) {
        const want = valId('age', age);
        const others = ids.filter(id => id !== want);
        const stale = db.prepare(`SELECT f.entry FROM facts f JOIN entries e ON e.id = f.entry WHERE f.val IN (${others.join(',')}) AND e.mtime >= ? AND e.mtime < ?`)
          .all(Number.isFinite(from) ? from : -8.64e15, Number.isFinite(to) ? to : 8.64e15);
        for (const { entry } of stale) {
          dropAge.run(entry);
          q.addFact.run(want, entry, SOURCE_ID.names);
          moved++;
        }
      }
      return moved;
    },
    /** Values no fact points at any more, gone. */
    pruneVals() {
      db.exec('DELETE FROM vals WHERE id NOT IN (SELECT DISTINCT val FROM facts)');
      valIds.clear();
    },

    /** The trigram name index on or off (off: dropped, and its space given back). */
    setFts(on) {
      const has = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'names_fts'").get();
      if (on && !has) {
        db.exec(FTS);
        db.exec('INSERT INTO names_fts(rowid, name) SELECT id, CAST(name AS TEXT) FROM entries');
      } else if (!on && has) {
        db.exec('DROP TRIGGER IF EXISTS names_fts_add; DROP TRIGGER IF EXISTS names_fts_drop; DROP TRIGGER IF EXISTS names_fts_rename; DROP TABLE names_fts;');
        db.exec('VACUUM');
      }
      return on;
    },
    hasFts: () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'names_fts'").get(),

    /**
     * Totals: entries by kind, files in projects and not, projects (and
     * how many are git worktrees), and (`counts`) the facts' counts for
     * files not in a project (or all files, `includeRepos`): those carry
     * values (folder and project names), so the status leaves them out.
     */
    stats({ includeRepos = false, counts: withCounts = true } = {}) {
      const kinds = Object.fromEntries(db.prepare('SELECT kind, count(*) AS n FROM entries GROUP BY kind').all().map(row => [row.kind, row.n]));
      const inRepo = db.prepare('SELECT count(*) AS n, coalesce(sum(size), 0) AS bytes FROM entries WHERE kind = 0 AND repo IS NOT NULL').get();
      const all = db.prepare('SELECT count(*) AS n, coalesce(sum(size), 0) AS bytes FROM entries WHERE kind = 0').get();
      const repos = db.prepare('SELECT count(*) AS n, coalesce(sum(worktree), 0) AS worktrees FROM repos').get();
      const counts = withCounts ? {} : undefined;
      if (withCounts) for (const row of db.prepare(`SELECT v.key, v.value, count(*) AS n FROM facts f JOIN vals v ON v.id = f.val JOIN entries e ON e.id = f.entry
          WHERE e.kind = 0 ${includeRepos ? '' : 'AND e.repo IS NULL'} GROUP BY f.val`).all()) {
        (counts[row.key] ??= {})[row.value] = row.n;
      }
      return {
        entries: (kinds[0] || 0) + (kinds[1] || 0) + (kinds[2] || 0),
        files: kinds[0] || 0, folders: kinds[1] || 0, links: kinds[2] || 0,
        filesInRepos: inRepo.n, bytesInRepos: inRepo.bytes, filesOutside: all.n - inRepo.n, bytesOutside: all.bytes - inRepo.bytes,
        projects: repos.n, worktrees: repos.worktrees, ...(withCounts ? { counts } : {}),
      };
    },
    close() { try { store.rollback(); } catch { /* none */ } db.close(); },
  };
  return store;
}

module.exports = { KIND, openStore, textOf, bytesOf };
