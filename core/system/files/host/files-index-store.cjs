'use strict';
/**
 * Atmos Files' index (docs/ATMOS_FILES.md), its storage: one
 * SQLite file (node:sqlite, built into Electron's Node: no native module),
 * opened only by the index's own process (files-index-worker.cjs):
 *
 *   entries  every file, folder and link under the root, by its parent and
 *            its name's exact bytes, with kind, size, mtime, device and
 *            inode (a rename or move keeps the row), and the project it's
 *            in (repo)
 *   repos    the folders holding .git, each with its path under the root
 *
 * Nothing here reads a file's contents.
 */
const { DatabaseSync } = require('node:sqlite');

const SCHEMA_VERSION = 1;
const KIND = Object.freeze({ file: 0, folder: 1, link: 2 });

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
  // An index from an older Atmos may have tables nothing reads (a second list of its names, facts about each file): gone, their space given back.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('names_fts', 'facts')").get()) {
    db.exec('DROP TRIGGER IF EXISTS names_fts_add; DROP TRIGGER IF EXISTS names_fts_drop; DROP TRIGGER IF EXISTS names_fts_rename; DROP TABLE IF EXISTS names_fts; DROP TABLE IF EXISTS facts; DROP TABLE IF EXISTS vals;');
    db.exec('VACUUM');
  }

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
    repo: db.prepare('SELECT * FROM repos WHERE id = ?'),
    addRepo: db.prepare('INSERT INTO repos(id, rel, worktree) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET rel = excluded.rel, worktree = excluded.worktree'),
    dropRepo: db.prepare('DELETE FROM repos WHERE id = ?'),
  };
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
    /** One entry by its id, unchecked against the disk: { id, path, kind, size, mtime, dev, ino }, or null. */
    resolve(id) {
      if (!Number.isSafeInteger(id) || id < 1) throw Object.assign(new Error('Not an entry'), { code: 'EINVAL' });
      const row = this.get(id);
      return row ? { id: row.id, path: this.pathOf(row.id), kind: row.kind, size: row.size, mtime: row.mtime, dev: row.dev, ino: row.ino } : null;
    },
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
    /** A row moved or renamed: the same row (and its subtree), somewhere else. */
    move: (id, parent, name) => { q.move.run(parent, blobOf(name), id); },
    /** A row gone, and everything under it. */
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

    /** A folder holding .git: a project. */
    setProject(id, rel, worktree) {
      q.addRepo.run(id, rel, worktree ? 1 : 0);
      q.setRepo.run(id, id);
    },
    clearProject(id) { q.dropRepo.run(id); },
    project: id => q.repo.get(id) ?? null,

    /** Totals: entries by kind, files in projects and not, and how many projects. */
    stats() {
      const kinds = Object.fromEntries(db.prepare('SELECT kind, count(*) AS n FROM entries GROUP BY kind').all().map(row => [row.kind, row.n]));
      const { n: inRepos } = db.prepare('SELECT count(*) AS n FROM entries WHERE kind = 0 AND repo IS NOT NULL').get();
      const outside = db.prepare('SELECT count(*) AS n, coalesce(sum(size), 0) AS bytes FROM entries WHERE kind = 0 AND repo IS NULL').get();
      return {
        entries: (kinds[0] || 0) + (kinds[1] || 0) + (kinds[2] || 0),
        files: kinds[0] || 0, folders: kinds[1] || 0, links: kinds[2] || 0,
        filesInRepos: inRepos, filesOutside: outside.n, bytesOutside: outside.bytes,
        projects: db.prepare('SELECT count(*) AS n FROM repos').get().n,
      };
    },
    close() { try { store.rollback(); } catch { /* none */ } db.close(); },
  };
  return store;
}

module.exports = { KIND, openStore, textOf, bytesOf };
