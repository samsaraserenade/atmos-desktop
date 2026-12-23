'use strict';
/**
 * Atmos Files' index (docs/ATMOS_FILES.md, Phase 1), the walk: a folder's
 * listing (readdir with d_type) and an lstat of each entry, compared with
 * what the index holds (files-index-store.cjs) and the differences written.
 * Synchronous, in steps (step(budgetMs)) so the process running it
 * (files-index-worker.cjs) can report progress, answer, and be stopped
 * between them.
 *
 *   createPass({ fs, store, root, rootDev, exclude, caps, now, prune, from, hidden })
 *     root      the folder indexed (a real path, a byte string)
 *     exclude   real paths never walked into (Atmos's own data and caches,
 *               the index's own folder)
 *     prune     a folder whose mtime hasn't changed since it was last
 *               listed isn't listed again (its subfolders still are):
 *               for big indexes only (files-index-worker.cjs), as an
 *               edit inside a file doesn't change its folder's mtime
 *     from      folder ids to start from instead of the root (a watch's
 *               changes; a pass that was stopped, resumed); with
 *               `recurse: 'new'` only folders new or moved are walked into
 *     names     folder id -> the names a watch said changed in it (a Set of
 *               byte strings), for `from`'s folders: only those are looked
 *               at (visitNamed), not everything the folder holds
 *     hidden    hidden files and folders (dot names) indexed too, but
 *               SKIP.hidden's (.git…) and the Trash's
 *
 * Never followed: a link (recorded as one, by name). Never entered: a
 * folder on another device than the root's, one in SKIP (build output only
 * inside a project or beside a manifest), one in `exclude`. A hidden name
 * (a dot name) is passed over unless `hidden` (F.skipHidden). A row whose name is gone from its folder
 * waits for the end of the pass: if its device and inode turn up elsewhere
 * first, the row moves there (its facts and everything under it with it);
 * otherwise it's deleted then.
 */
const F = require('./files-index-facts.cjs');
const { KIND, textOf, bytesOf } = require('./files-index-store.cjs');

const CAPS = Object.freeze({ maxEntries: 5_000_000, maxDepth: 64, maxPassMs: 20 * 60 * 1000 });
const RACY_MS = 2000;
const isInside = (child, parent) => child === parent || child.startsWith(parent === '/' ? '/' : `${parent}/`);
const kindOf = stat => (stat.isFile() ? KIND.file : stat.isDirectory() ? KIND.folder : stat.isSymbolicLink() ? KIND.link : -1);

function createPass({ fs, store, root, rootDev, exclude = [], caps = CAPS, now = Date.now, prune = false, from = null, names = null, recurse = 'all', hidden = false }) {
  const startedAt = now();
  const counts = { folders: 0, listed: 0, named: 0, pruned: 0, seen: 0, added: 0, changed: 0, moved: 0, removed: 0, otherDrives: 0, unreadable: 0, tooDeep: 0, capped: false, timedOut: false };
  const pendingGone = new Map(); // id -> { parent, name } as it was when found gone
  const newFolders = [];         // folders added in this pass (a watch's changes: watched from now on)
  let entryCount = null; // rows in the index, once one is to be added
  const lstat = path => fs.lstatSync(Buffer.from(path, 'latin1'), { bigint: false });

  // A folder to visit: { id, path, depth, top, repo, force }.
  // top: the top-level folder's name under the root ('~' at the root);
  // repo: the project it's in (or null); force: facts and repo set again
  // for everything in it (it moved, or became or stopped being a project).
  const stack = [];
  const contextOf = id => {
    const path = store.pathOf(id);
    if (path == null || !isInside(path, root)) return null;
    const rel = path === root ? '' : path.slice(root === '/' ? 1 : root.length + 1);
    const parts = rel ? rel.split('/') : [];
    const row = store.get(id);
    return { id, path, depth: parts.length, top: parts.length ? textOf(parts[0]) : '~', repo: row?.repo ?? null, force: false };
  };
  if (from) {
    for (const id of from) { const ctx = contextOf(id); if (ctx) { ctx.names = names?.get(id) ?? null; stack.push(ctx); } }
  } else {
    const stat = lstat(root);
    const row = store.root(root, stat);
    stack.push({ id: row.id, path: root, depth: 0, top: '~', repo: null, force: false });
  }

  const relText = path => textOf(path === root ? '' : path.slice(root === '/' ? 1 : root.length + 1));
  const factsFor = (name, top, stat) => F.factsOf({ name: textOf(name), top, mtime: stat.mtimeMs, size: stat.size }, now());

  // Whether a row's stored path no longer holds it (so it may move where its inode is now).
  function stale(row) {
    if (pendingGone.has(row.id)) return true;
    const path = store.pathOf(row.id);
    if (path == null) return true;
    try { const stat = lstat(path); return stat.ino !== row.ino || stat.dev !== row.dev; } catch { return true; }
  }

  /** One entry found in its folder compared with its row (`existing`, if any), and the differences written. */
  function compare(ctx, name, stat, kind, existing, repo, force) {
    counts.seen++;
    const top = ctx.depth === 0 ? (kind === KIND.folder ? textOf(name) : '~') : ctx.top;
    if (existing && existing.ino === stat.ino && existing.dev === stat.dev && existing.kind === kind) {
      const changed = existing.size !== stat.size || existing.mtime !== Math.floor(stat.mtimeMs);
      if (kind !== KIND.folder && changed) { store.update(existing.id, { kind, size: stat.size, mtime: Math.floor(stat.mtimeMs), dev: stat.dev, ino: stat.ino }); counts.changed++; }
      if (force && existing.repo !== repo && kind !== KIND.folder) store.setRepo(existing.id, repo);
      if (kind === KIND.file && (changed || force)) store.setFacts(existing.id, factsFor(name, top, stat));
      if (kind === KIND.folder && (recurse === 'all' || force)) push(ctx, existing.id, name, repo, force);
      return;
    }
    if (existing && existing.kind === kind) {
      // Replaced at the same name (an editor saving through a new file, say): the same row, so its facts stay.
      store.update(existing.id, { kind, size: kind === KIND.folder ? 0 : stat.size, mtime: kind === KIND.folder ? -1 : Math.floor(stat.mtimeMs), dev: stat.dev, ino: stat.ino });
      if (existing.repo !== repo && kind !== KIND.folder) store.setRepo(existing.id, repo);
      counts.changed++;
      if (kind === KIND.file) store.setFacts(existing.id, factsFor(name, top, stat));
      if (kind === KIND.folder) push(ctx, existing.id, name, repo, true);
      return;
    }
    if (existing) { store.remove(existing.id); counts.removed++; } // a file became a folder, or the other way
    // New here: a row of the same inode found gone elsewhere moves here (keeping its facts); else a new row.
    const candidate = store.byInode(stat.dev, stat.ino).find(other => other.kind === kind && other.id !== ctx.id && stale(other));
    let id;
    if (candidate) {
      store.move(candidate.id, ctx.id, name);
      pendingGone.delete(candidate.id);
      if (kind !== KIND.folder) store.update(candidate.id, { kind, size: stat.size, mtime: Math.floor(stat.mtimeMs), dev: stat.dev, ino: stat.ino });
      store.setRepo(candidate.id, kind === KIND.folder && store.project(candidate.id) && repo === null ? candidate.id : repo);
      id = candidate.id;
      counts.moved++;
    } else {
      entryCount ??= store.count(); // every row read: only once something's new
      if (entryCount >= caps.maxEntries) { counts.capped = true; return; }
      id = store.insert({ parent: ctx.id, name, kind, size: kind === KIND.folder ? 0 : stat.size, mtime: kind === KIND.folder ? -1 : Math.floor(stat.mtimeMs), dev: stat.dev, ino: stat.ino, repo });
      entryCount++;
      counts.added++;
    }
    if (kind === KIND.file) store.setFacts(id, factsFor(name, top, stat));
    if (kind === KIND.folder) { push(ctx, id, name, repo, !!candidate); if (!candidate) newFolders.push(id); }
  }

  /**
   * Only the names a watch said changed (3 November: a recorder writing into
   * a folder of 35,000 files had the whole folder listed and lstat'ed every 3
   * seconds, a tenth of a core all day, to find a hundred changes a minute).
   * False, with nothing written, when it takes a listing after all: a name
   * that can change what the folder is or what's skipped in it (.git makes it
   * a project, a manifest decides on build output), or a folder, which has
   * more to it than its own row. The folder's mtime stays as it was, so a
   * pruned pass (files-index-worker.cjs) still lists it.
   */
  function visitNamed(ctx, row) {
    const found = [];
    for (const name of ctx.names) {
      if (name === '.git' || F.isManifest(name)) return false;
      if (F.skipHidden(name, hidden)) continue;
      let stat = null;
      try {
        stat = lstat(ctx.path === '/' ? `/${name}` : `${ctx.path}/${name}`);
      } catch (error) {
        if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') return false;
      }
      const existing = store.child(ctx.id, name);
      if (stat?.isDirectory() || existing?.kind === KIND.folder) return false;
      found.push({ name, stat, existing });
    }
    counts.named++;
    for (const { name, stat, existing } of found) {
      const kind = stat ? kindOf(stat) : -1;
      if (kind >= 0) compare(ctx, name, stat, kind, existing, row.repo ?? null, false);
      else if (existing) pendingGone.set(existing.id, { parent: ctx.id, name });
    }
    return true;
  }

  function visit(ctx) {
    counts.folders++;
    let dirStat;
    try { dirStat = lstat(ctx.path); } catch { counts.unreadable++; return; }
    if (!dirStat.isDirectory() || dirStat.dev !== rootDev) return;
    const row = store.get(ctx.id);
    if (!row) return;
    const isRoot = ctx.depth === 0;

    if (ctx.names && visitNamed(ctx, row)) return;

    if (prune && !ctx.force && row.mtime === Math.floor(dirStat.mtimeMs)) {
      // Unchanged since last listed: its files aren't looked at; its subfolders are.
      counts.pruned++;
      for (const child of store.childFolders(ctx.id)) push(ctx, child.id, child.name, row.repo ?? null, false);
      return;
    }

    let dirents;
    try { dirents = fs.readdirSync(Buffer.from(ctx.path, 'latin1'), { withFileTypes: true, encoding: 'buffer' }); } catch { counts.unreadable++; return; }
    counts.listed++;

    // A project: a folder (not the root) holding .git, not inside another project (the outermost wins).
    let git = null;
    for (const dirent of dirents) if (dirent.name.length === 4 && dirent.name.toString('latin1') === '.git') git = dirent.isFile() ? 'worktree' : 'repo';
    const wasProject = !!store.project(ctx.id);
    const inherited = ctx.repo != null && ctx.repo !== ctx.id ? ctx.repo : null;
    const isProject = !isRoot && git !== null && inherited === null;
    let repo = inherited;
    if (isProject) {
      store.setProject(ctx.id, relText(ctx.path), git === 'worktree');
      repo = ctx.id;
    } else if (wasProject) {
      store.clearProject(ctx.id);
    }
    if (row.repo !== repo) store.setRepo(ctx.id, repo);
    const force = ctx.force || isProject !== wasProject || row.repo !== repo;

    // Build output (SKIP.inProject) is skipped inside a project, or beside a manifest.
    const besideManifest = dirents.some(dirent => !dirent.isDirectory() && F.isManifest(dirent.name.toString('latin1')));
    // Inside a hidden folder (only when they're indexed): apps' caches there skipped too.
    const inHidden = hidden && !isRoot && ctx.path.slice(root === '/' ? 1 : root.length + 1).split('/').some(F.HIDDEN);
    const skipContext = { inProject: repo !== null, besideManifest, inHidden };
    const stored = store.children(ctx.id);
    const present = new Set();
    for (const dirent of dirents) {
      const name = dirent.name.toString('latin1');
      if (F.skipHidden(name, hidden)) continue;
      const full = ctx.path === '/' ? `/${name}` : `${ctx.path}/${name}`;
      let stat;
      try { stat = lstat(full); } catch { continue; } // gone since listed
      const kind = kindOf(stat);
      if (kind < 0) continue; // a pipe, socket or device: not indexed
      if (kind === KIND.folder) {
        if (F.skipDir(name, skipContext) || exclude.some(folder => isInside(full, folder))) continue;
        if (stat.dev !== rootDev) { counts.otherDrives++; continue; }
      }
      present.add(name);
      compare(ctx, name, stat, kind, stored.get(name), repo, force);
    }
    // What's no longer here: gone at the end of the pass, unless it turns up elsewhere first.
    for (const [name, child] of stored) if (!present.has(name)) pendingGone.set(child.id, { parent: ctx.id, name });
    // Changed within the last RACY_MS: another change in the same clock tick wouldn't move the
    // mtime, so it's not trusted for pruning (listed again next time), as git does.
    store.setMtime(ctx.id, now() - dirStat.mtimeMs < RACY_MS ? -1 : Math.floor(dirStat.mtimeMs));
  }

  function push(ctx, id, name, repo, force) {
    if (ctx.depth + 1 >= caps.maxDepth) { counts.tooDeep++; return; }
    const path = ctx.path === '/' ? `/${name}` : `${ctx.path}/${name}`;
    stack.push({ id, path, depth: ctx.depth + 1, top: ctx.depth === 0 ? textOf(name) : ctx.top, repo, force });
  }

  function finish() {
    for (const [id, was] of pendingGone) {
      const row = store.get(id);
      // Still where it was found gone (it didn't move, nor was renamed): deleted, with everything under it.
      if (row && row.parent === was.parent && bytesOf(row.name) === was.name) { store.remove(id); counts.removed++; }
    }
    pendingGone.clear();
  }

  return {
    counts,
    newFolders: () => newFolders.slice(),
    /** Folders still to visit (their ids), for a pass stopped and resumed later. */
    pending: () => stack.map(ctx => ctx.id),
    /** Visits folders for up to `budgetMs`. Resolves true when the pass is done. */
    step(budgetMs = 50) {
      const until = now() + budgetMs;
      while (stack.length) {
        if (now() - startedAt > caps.maxPassMs) { counts.timedOut = true; return true; }
        visit(stack.pop());
        if (now() >= until) return false;
      }
      finish();
      return true;
    },
    elapsed: () => now() - startedAt,
  };
}

module.exports = { CAPS, createPass };
