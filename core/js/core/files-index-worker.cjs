'use strict';
/**
 * Atmos Files' index (docs/ATMOS_FILES.md, Phase 1), its own process
 * (main.js: an Electron utility process; tests: Node's fork, or run() in
 * the test's own process). Not the Files window, not the main process's
 * thread. It alone opens the index file. At the lowest priority it can give
 * itself (nice 19; the main process adds ionice idle by its pid), with no
 * network and nothing in its environment but PATH.
 *
 * Messages from the main process (files-index.cjs):
 *   { type: 'start', spec }      spec: root (real path, byte string), file
 *                                (the index), exclude (real paths), fts,
 *                                includeRepos, hidden, pruneAbove, rescanMs,
 *                                watchBudget, namesBatch, caps
 *   { type: 'options', fts?, includeRepos?, hidden? }   hidden: hidden files
 *                                and folders indexed (files-index-scan.cjs);
 *                                changed, a whole pass at once (none pruned)
 *   { type: 'rescan' }           a pass now
 *   { type: 'request', id, op, args }   answered { type: 'reply', id, ok, value | code }:
 *                                op stats, rings, planet, files, resolve (files-query.cjs),
 *                                search (fast search; #tags too), tags (every tag and its
 *                                count), set-tags ({ items: [{ dev, ino, tags }] }: what
 *                                Files just wrote on those files, mirrored)
 * To it:
 *   { type: 'status', status }   progress and totals (numbers only, never a
 *                                name), at most every 250 ms
 *
 * Kept current three ways: a full pass (every entry lstat'ed) at start and
 * every `rescanMs` (an hour: the watches see changes as they come; every
 * DEGRADED_RESCAN_MS when they can't); inotify (fs.watch) on every folder indexed, whose
 * changes look again at just the names it said changed (a whole folder when it
 * can't say, or when more than NAMES_MAX changed); and, above `pruneAbove` entries, the
 * timer's passes skip folders whose mtime hasn't changed (a file edited in
 * place in such a folder is then seen only by its watch). Watches cost one
 * of the user's inotify watches a folder (fs.inotify.max_user_watches,
 * shared with every app): at most `watchBudget` (50,000, or a quarter of
 * the system's limit if that's less: watchBudgetOf); past it, or when the
 * kernel says there are none left, every watch is let go and the timer's
 * passes come every DEGRADED_RESCAN_MS instead (the status says so).
 *
 * Your tags (files-tags.cjs) are the files' own (user.xdg.tags); the index
 * mirrors them. Files tells it what it writes (set-tags); and between passes
 * it reads them off the files it hasn't read yet, a few hundred at a time
 * (one getfattr each time), from the lowest entry id up: every entry once,
 * then each new one (a file copied or moved in, a new index after a move to
 * another disk). A tag added by another program to a file already read is
 * seen when that file is next new to the index.
 */
const fs = require('fs');
const os = require('os');
const { openStore } = require('./files-index-store.cjs');
const { createPass, CAPS } = require('./files-index-scan.cjs');
const { createQuery } = require('./files-query.cjs');
const { createNames } = require('./files-index-names.cjs');
const Q = require('./files-search-query.cjs');
const TAGS = require('./files-tags.cjs');
const { execFileSync } = require('child_process');

const STEP_MS = 50;
const STATUS_MS = 250;
const SETTLE_MS = 400;            // a watch's changes gathered this long before they're looked at…
const SETTLE_MAX_MS = 3000;       // …but never longer
const NAMES_MAX = 1000;           // a folder's changes past this many between passes: all of it listed instead
const DEGRADED_RESCAN_MS = 5 * 60 * 1000;
const STATS_MS = 60_000;          // the status's totals when only sizes changed: this often (see stepPass)
// namesBatch: a step's changes past this many, the names list is made again when the pass ends instead.
const DEFAULTS = Object.freeze({ pruneAbove: 500_000, rescanMs: 60 * 60 * 1000, watchBudget: 50_000, namesBatch: 20_000 });
const WATCH_LIMIT = '/proc/sys/fs/inotify/max_user_watches';
const TAG_BATCH = 400;            // files whose tags are read at once between passes…
const TAG_GAP_MS = 30;            // …and the pause between two batches
const MAX_TAGGED_RESULTS = 1000;  // a search with #tags: this many at most (200 otherwise)

/**
 * An error's code for the status: ECORRUPT when SQLite says the index file
 * is damaged or isn't a database (SQLITE_CORRUPT, SQLITE_NOTADB: the main
 * process deletes it and starts a new one), else its own code, or EFAIL.
 */
function codeOf(error) {
  if (error?.code === 'ERR_SQLITE_ERROR' && [11, 26].includes(Number(error.errcode) & 0xff)) return 'ECORRUPT';
  return typeof error?.code === 'string' ? error.code : 'EFAIL';
}

/**
 * How many folders the index may watch: DEFAULTS.watchBudget, or a quarter
 * of the user's inotify watches if that's less (every other app shares
 * them: an IDE, a sync client, Files' own folder watches). `read()` the limit's text; unreadable, the default.
 */
function watchBudgetOf(read = () => fs.readFileSync(WATCH_LIMIT, 'utf8')) {
  let limit;
  try { limit = Number(String(read()).trim()); } catch { return DEFAULTS.watchBudget; }
  return Number.isSafeInteger(limit) && limit > 0 ? Math.min(DEFAULTS.watchBudget, Math.floor(limit / 4)) : DEFAULTS.watchBudget;
}

/** The index, running: run(spec, post, { now, watch, watchLimit, makeNames }) → { message(m), stop() }. */
function run(spec, post, { now = Date.now, watch = (path, fn) => fs.watch(Buffer.from(path, 'latin1'), { persistent: false, encoding: 'buffer' }, fn), watchLimit, makeNames = createNames, readTags = paths => TAGS.readMany(paths, { execFileSync }) } = {}) {
  // The watch budget: the spec's (tests), or this system's, read once as the index starts.
  const options = { ...DEFAULTS, ...spec, watchBudget: spec.watchBudget ?? watchBudgetOf(watchLimit), caps: { ...CAPS, ...(spec.caps || {}) } };
  const store = openStore(options.file);
  const rootStat = fs.lstatSync(Buffer.from(options.root, 'latin1'));
  const rootDev = rootStat.dev;
  let includeRepos = options.includeRepos === true;
  let hidden = options.hidden === true;
  // The index made with hidden names in or out (kept in it): the other way now, the first pass walks everything.
  let walkAll = store.meta('hidden') !== String(hidden);
  store.setFts(options.fts === true);
  const query = createQuery(store);
  // Fast search's names list (files-index-names.cjs): made now, kept current from each pass's changes.
  const names = makeNames(store);
  names.rebuild();
  let namesStale = false;
  const changes = { touched: new Set(), removed: new Set(), inserted: new Set() };
  // The store as a pass sees it: every change it makes noted, for the names list.
  const logged = Object.create(store);
  for (const method of ['insert', 'update', 'setRepo', 'move', 'setProject', 'clearProject']) {
    logged[method] = (...args) => {
      const result = store[method](...args);
      changes.touched.add(method === 'insert' ? result : args[0]);
      if (method === 'insert') changes.inserted.add(result);
      return result;
    };
  }
  logged.remove = id => { store.remove(id); changes.removed.add(id); };
  function applyChanges() {
    if (!changes.touched.size && !changes.removed.size) return;
    // A big batch (a first build): the list made again once the pass ends.
    if (namesStale || changes.touched.size + changes.removed.size > options.namesBatch) namesStale = true;
    else names.apply(changes.touched, changes.removed, changes.inserted);
    changes.touched.clear(); changes.removed.clear(); changes.inserted.clear();
  }
  // The rings, kept until the index changes (or a minute passes: "recent" moves on).
  let ringsCache = null; // { includeRepos, at, value }
  const RINGS_FRESH_MS = 60_000;

  const status = {
    fts: store.hasFts(), state: 'starting', pass: null, lastPass: null, stats: null, rss: 0,
    watch: { mode: 'starting', watches: 0, budget: options.watchBudget, reason: null },
  };
  let statusAt = 0, statusTimer = null, statsAt = 0;
  function report(force = false) {
    const due = now() - statusAt >= STATUS_MS;
    if (!force && !due) {
      if (!statusTimer) statusTimer = setTimeout(() => { statusTimer = null; report(true); }, STATUS_MS);
      return;
    }
    statusAt = now();
    status.rss = process.memoryUsage().rss;
    post({ type: 'status', status: structuredClone(status) });
  }

  // ── Passes: one at a time; what's asked meanwhile waits its turn ────────
  let running = null;      // the pass in progress
  let wantFull = false;
  const dirty = new Map(); // folder id a watch said changed -> the names it said (a Set of byte strings), or null: all of it
  let settleTimer = null, settleSince = 0;
  let stopped = false;
  let wantFts = null;     // the name index to make or drop when no pass is running

  // A pass stopped part way (the time cap, Atmos quit): where it was, to resume from, with hidden names
  // in or out as it walked them; only resumed the same way (else from the root). An index from before
  // hidden names could be in kept a plain list of folder ids.
  const pendingOf = ({ pass, hidden: walked }) => JSON.stringify({ hidden: walked, from: pass.pending() });
  function resumeFrom() {
    let was;
    try { was = JSON.parse(store.meta('pending') ?? 'null'); } catch { return null; }
    if (Array.isArray(was)) was = { hidden: false, from: was };
    return was && was.hidden === hidden && Array.isArray(was.from) ? was.from : null;
  }

  function startPass(kind) {
    // Hidden names just let in or out: every folder listed again (none pruned).
    const whole = kind === 'full' && walkAll;
    const resume = resumeFrom();
    const prune = kind === 'full' && !whole && store.count() > options.pruneAbove;
    const from = kind === 'changes' ? [...dirty.keys()] : resume;
    const names = kind === 'changes' ? new Map(dirty) : null;
    dirty.clear(); // a full pass looks at them too
    const pass = createPass({ fs, store: logged, root: options.root, rootDev, exclude: options.exclude || [], caps: options.caps, now, prune, from, names, recurse: kind === 'changes' ? 'new' : 'all', hidden });
    running = { kind: resume && kind === 'full' ? 'resumed' : prune ? 'pruned' : kind, pass, startedAt: now(), whole, hidden };
    status.state = 'scanning';
    status.pass = { kind: running.kind, ...pass.counts };
    report(true);
    setImmediate(stepPass);
  }

  function stepPass() {
    if (stopped || !running) return;
    const { pass } = running;
    let done;
    try {
      store.begin();
      done = pass.step(STEP_MS);
      store.setMeta('pending', done || running.kind === 'changes' ? null : pendingOf(running));
      store.commit();
      applyChanges();
      // A big batch's list made again as its pass ends: here, so a failure is said like any other.
      if (done && namesStale) { names.rebuild(); namesStale = false; }
    } catch (error) {
      store.rollback();
      namesStale = true; // the list may be half made: made again at the next pass's end, the store's paths till then
      status.state = 'error';
      status.error = codeOf(error);
      running = null;
      report(true);
      return;
    }
    status.pass = { kind: running.kind, ...pass.counts };
    if (!done) { report(); setImmediate(stepPass); return; }
    const finished = running;
    running = null;
    if (pass.counts.timedOut) {
      // The time cap: what's left resumes at the next pass.
      store.setMeta('pending', pendingOf(finished));
    }
    const counted = pass.counts;
    if (counted.added || counted.changed || counted.moved || counted.removed) ringsCache = null;
    if (counted.added) tagsDone = false;
    if (finished.kind !== 'changes') {
      // Walked everything as `hidden` says (not cut short by the time cap): the index is that way now.
      if (finished.whole && !counted.timedOut) {
        store.setMeta('hidden', String(finished.hidden));
        if (finished.hidden === hidden) walkAll = false;
      }
      if (store.refreshAges(now())) ringsCache = null;
      store.pruneVals();
      store.setMeta('lastPassAt', now());
    }
    status.lastPass = { kind: finished.kind, ms: now() - finished.startedAt, at: now(), ...pass.counts };
    // The totals scan every row (65 ms at 370,000 entries). Files only written to (a recording, a log, every
    // few seconds all day) change nothing there but the bytes, which can wait a minute.
    if (finished.kind !== 'changes' || counted.added || counted.moved || counted.removed || now() - statsAt >= STATS_MS) {
      status.stats = store.stats({ includeRepos, counts: false });
      statsAt = now();
    }
    status.state = 'ready';
    if (finished.kind !== 'changes') syncWatches();
    else watchFolders(pass.newFolders()); // folders made since: watched at once, not at the next full pass
    report(true);
    next();
  }

  function next() {
    if (stopped || running) return;
    if (wantFts !== null) { store.setFts(wantFts); wantFts = null; status.fts = store.hasFts(); status.stats = store.stats({ includeRepos, counts: false }); report(true); }
    if (wantFull) { wantFull = false; startPass('full'); return; }
    if (dirty.size && !settleTimer) startPass('changes');
    else if (!running && !tagTimer && !tagsDone) tagTimer = setTimeout(readTagsStep, TAG_GAP_MS);
  }

  // ── Your tags (files-tags.cjs) ───────────────────────────────────────────
  let tagTimer = null;
  let tagsDone = false; // every entry read up to the last one; a pass that adds some starts it again
  /** What Files wrote ([{ dev, ino, tags }]), mirrored on the entries with that identity: how many were found. */
  function setTags(items) {
    if (!Array.isArray(items) || items.length > 1000) throw Object.assign(new Error('Not tags'), { code: 'EINVAL' });
    let found = 0;
    store.begin();
    try {
      for (const item of items) {
        if (!Number.isSafeInteger(item?.dev) || !Number.isSafeInteger(item?.ino)) continue;
        const tags = TAGS.cleanTags(item.tags);
        for (const row of store.byInode(item.dev, item.ino)) { if (row.kind === 2) continue; store.setTags(row.id, tags); found++; }
      }
      store.commit();
    } catch (error) { store.rollback(); throw error; }
    return { found };
  }
  /** A batch of entries not read yet (files and folders, by id): their tags read off them, mirrored. */
  function readTagsStep() {
    tagTimer = null;
    if (stopped || running) return;
    // Where it got to, unless the index started over under it: a new root (the home on another disk: a
    // move to a new drive makes every entry new, numbered from 1 again) or numbers below the mark (24 Nov:
    // a move left the mark at 776,268 over entries numbered up to 383,317, so no tag was ever read).
    const root = store.db.prepare('SELECT dev, ino FROM entries WHERE parent IS NULL').get();
    const rootKey = root ? `${root.dev}:${root.ino}` : '';
    let from = Number(store.meta('tagsReadTo') ?? 0) || 0;
    const top = store.db.prepare('SELECT coalesce(max(id), 0) AS id FROM entries').get().id;
    if (store.meta('tagsReadRoot') !== rootKey || from > top) { from = 0; store.setMeta('tagsReadRoot', rootKey); store.setMeta('tagsReadTo', 0); }
    const rows = store.db.prepare('SELECT id FROM entries WHERE id > ? AND kind IN (0, 1) ORDER BY id LIMIT ?').all(from, TAG_BATCH);
    if (!rows.length) { tagsDone = true; return; }
    const paths = new Map();
    for (const { id } of rows) { const where = store.pathOf(id); if (where) paths.set(id, where); }
    let found;
    try { found = readTags([...paths.values()]); } catch { found = new Map(); }
    store.begin();
    try {
      for (const [id, where] of paths) {
        const tags = found.get(where) || [];
        if (tags.length || store.tagsOf(id).length) store.setTags(id, tags);
      }
      store.setMeta('tagsReadTo', rows.at(-1).id);
      store.commit();
    } catch (error) {
      store.rollback();
      status.error = codeOf(error);
      tagsDone = true;
      return;
    }
    tagTimer = setTimeout(readTagsStep, TAG_GAP_MS);
    tagTimer.unref?.();
  }

  // ── Watches ──────────────────────────────────────────────────────────────
  const watchers = new Map(); // folder id -> fs.FSWatcher
  let degraded = null;
  function giveUpWatches(reason) {
    for (const watcher of watchers.values()) { try { watcher.close(); } catch { /* gone */ } }
    watchers.clear();
    degraded = reason;
    status.watch = { mode: 'timer', watches: 0, budget: options.watchBudget, reason };
    schedule();
  }
  function changed(id, name) {
    if (stopped) return;
    const names = dirty.get(id);
    if (name == null || names === null || names?.size >= NAMES_MAX) dirty.set(id, null);
    else if (names) names.add(name.toString('latin1'));
    else dirty.set(id, new Set([name.toString('latin1')]));
    if (!settleSince) settleSince = now();
    clearTimeout(settleTimer);
    const wait = Math.max(0, Math.min(SETTLE_MS, SETTLE_MAX_MS - (now() - settleSince)));
    settleTimer = setTimeout(() => { settleTimer = null; settleSince = 0; next(); }, wait);
  }
  function syncWatches() {
    const folders = store.db.prepare('SELECT id FROM entries WHERE kind = 1').all().map(row => row.id);
    // Too many folders before, few enough now: live again. (No watches left: not tried again until the
    // index starts again, so it never takes the last ones from other apps on every pass.)
    if (degraded === 'too-many-folders' && folders.length <= options.watchBudget) { degraded = null; schedule(); }
    if (degraded) return;
    if (folders.length > options.watchBudget) { giveUpWatches('too-many-folders'); return; }
    const wanted = new Set(folders);
    for (const [id, watcher] of watchers) if (!wanted.has(id)) { try { watcher.close(); } catch { /* gone */ } watchers.delete(id); }
    watchFolders(folders);
  }
  function watchFolders(folders) {
    if (degraded) return;
    if (watchers.size + folders.filter(id => !watchers.has(id)).length > options.watchBudget) { giveUpWatches('too-many-folders'); return; }
    for (const id of folders) {
      if (watchers.has(id)) continue;
      const path = store.pathOf(id);
      if (path == null) continue;
      try {
        const watcher = watch(path, (type, name) => changed(id, name));
        watcher.on?.('error', () => { watchers.delete(id); try { watcher.close(); } catch { /* gone */ } });
        watchers.set(id, watcher);
      } catch (error) {
        if (error?.code === 'ENOSPC' || error?.code === 'EMFILE') { giveUpWatches('no-watches-left'); return; }
        // A folder gone since: its parent's watch will say so.
      }
    }
    status.watch = { mode: 'live', watches: watchers.size, budget: options.watchBudget, reason: null };
  }

  // ── Fast search (files-search-query.cjs over the names list) ─────────────
  /** { items: [{ id, path, kind, size, mtime, dev, ino, ranges }], matched, capped, problems, ms } (paths unchecked: the main process checks them). */
  function search(args) {
    const started = process.hrtime.bigint();
    const spec = Q.parseQuery(args.query, { now: now() });
    const { include, exclude } = spec.tags;
    const none = { items: [], matched: 0, capped: false, problems: spec.problems, ms: 0 };
    const order = args.order && ['size', 'modified', 'name'].includes(args.order.key) ? { key: args.order.key, descending: args.order.descending === true } : null;
    // Nothing asked: nothing, unless sorted (everything indexed by size, newest, by name: "*" or an empty box).
    if (!order && !spec.terms.length && !spec.excludes.length && !Object.keys(spec.filters).length && !include.length && !exclude.length) return none;
    const most = include.length || exclude.length ? MAX_TAGGED_RESULTS : 200;
    const limit = Number.isSafeInteger(args.limit) && args.limit > 0 && args.limit <= most ? args.limit : most;
    // #tags: only what has every one asked (smallest first), none of those after '-#'.
    let allow = null, deny = null;
    for (const set of include.map(tag => store.tagged(tag)).sort((a, b) => a.size - b.size)) {
      allow = allow ? new Set([...allow].filter(id => set.has(id))) : set;
      if (!allow.size) return none;
    }
    for (const tag of exclude) for (const id of store.tagged(tag)) (deny ??= new Set()).add(id);
    const found = names.search(spec, { limit, includeRepos: args.includeRepos === true, allow, deny, order });
    const items = [];
    for (const slot of found.slots) {
      const named = names.row(slot);
      const row = store.get(named.id);
      if (!row) continue;
      // Where the words are in its name, for the window to mark (only when lower case kept its length).
      const ranges = named.text.length === named.name.length ? Q.rangesOf(spec, named.name) : [];
      // Its path from the names list, which follows the store after every
      // step of a pass (a SQL query per folder up otherwise: a third of a
      // search's time); the store's own when the list is waiting on a big
      // batch, or can't say the path exactly.
      const path = (!namesStale && names.pathOf(slot)) || store.pathOf(row.id);
      const total = row.kind === store.KIND.folder ? names.sizeOf(slot) : null;
      items.push({ id: row.id, path, kind: row.kind, size: row.size, total, mtime: row.mtime, dev: row.dev, ino: row.ino, ranges });
    }
    return { items, matched: found.matched, capped: found.capped, problems: spec.problems, ms: Number(process.hrtime.bigint() - started) / 1e6 };
  }

  // ── Folder sizes ─────────────────────────────────────────────────────────
  /**
   * The folders directly in the folder at `where` (a byte string under the
   * root), each with the bytes of everything indexed under it:
   * [{ name (byte string), total }], or null when it isn't indexed.
   */
  /** The id of the indexed folder at `where` (a byte string under the root), or null. */
  function folderIdOf(where) {
    if (typeof where !== 'string' || !where.startsWith('/')) return null;
    const root = store.db.prepare('SELECT id, name FROM entries WHERE parent IS NULL').get();
    if (!root) return null;
    const rootPath = Buffer.from(root.name).toString('latin1');
    if (where !== rootPath && !where.startsWith(rootPath === '/' ? '/' : `${rootPath}/`)) return null;
    let id = root.id;
    for (const name of where.slice(rootPath.length).split('/').filter(Boolean)) {
      const row = store.child(id, name);
      if (!row || row.kind !== store.KIND.folder) return null;
      id = row.id;
    }
    return id;
  }
  /**
   * The albums under the folder at `where` (files-index-names.cjs
   * albumsUnder): [{ folder, first, cover, tracks }] each a row
   * ({ id, path, kind, size, mtime, dev, ino }; cover null) for the main
   * process to check, or null when that folder isn't indexed.
   */
  function albums(where) {
    const id = folderIdOf(where);
    if (id === null) return null;
    const rowOf = entry => {
      if (entry == null) return null;
      const row = store.get(entry);
      if (!row) return null;
      const slot = names.slotOf(entry);
      const path = (!namesStale && slot >= 0 && names.pathOf(slot)) || store.pathOf(entry);
      return { id: row.id, path, kind: row.kind, size: row.size, mtime: row.mtime, dev: row.dev, ino: row.ino };
    };
    return names.albumsUnder(id).map(album => ({ folder: rowOf(album.folder), first: rowOf(album.first), cover: rowOf(album.cover), tracks: album.tracks }))
      .filter(album => album.folder && album.first);
  }
  function folderTotals(where) {
    const id = folderIdOf(where);
    if (id === null) return null;
    return store.childFolders(id).map(({ id: child, name }) => {
      const slot = names.slotOf(child);
      return { name, total: slot >= 0 ? names.sizeOf(slot) : null };
    }).filter(item => item.total !== null);
  }

  // ── The timer ────────────────────────────────────────────────────────────
  let timer = null;
  function schedule() {
    clearInterval(timer);
    timer = setInterval(() => { wantFull = true; next(); }, degraded ? Math.min(DEGRADED_RESCAN_MS, options.rescanMs) : options.rescanMs);
    timer.unref?.();
  }
  schedule();

  wantFull = true;
  next();

  return {
    message(message) {
      if (message?.type === 'options') {
        // The name index made or dropped between passes (next()); the counts again at once.
        if (typeof message.fts === 'boolean') wantFts = message.fts;
        if (typeof message.includeRepos === 'boolean') includeRepos = message.includeRepos;
        // Hidden names in or out: a whole pass (after the one running, if any).
        if (typeof message.hidden === 'boolean' && message.hidden !== hidden) { hidden = message.hidden; walkAll = true; wantFull = true; }
        if (!running) { status.stats = store.stats({ includeRepos, counts: false }); next(); }
        report(true);
      } else if (message?.type === 'rescan') {
        wantFull = true;
        next();
      } else if (message?.type === 'request' && Number.isSafeInteger(message.id)) {
        let reply;
        try {
          const args = message.args && typeof message.args === 'object' ? message.args : {};
          const repos = args.includeRepos === true;
          if (message.op === 'stats') reply = { ok: true, value: store.stats({ includeRepos: repos }) };
          else if (message.op === 'rings') {
            if (!ringsCache || ringsCache.includeRepos !== repos || now() - ringsCache.at > RINGS_FRESH_MS) ringsCache = { includeRepos: repos, at: now(), value: query.rings({ includeRepos: repos, now: now() }) };
            reply = { ok: true, value: ringsCache.value };
          } else if (message.op === 'planet') reply = { ok: true, value: query.planet(args.facet, { includeRepos: repos, now: now() }) };
          else if (message.op === 'files') reply = { ok: true, value: query.files({ filters: args.filters, offset: args.offset, limit: args.limit, sort: args.sort, includeRepos: repos }) };
          else if (message.op === 'resolve') reply = { ok: true, value: query.resolve(args.id) };
          else if (message.op === 'search') reply = { ok: true, value: search(args) };
          else if (message.op === 'folder-totals') reply = { ok: true, value: folderTotals(args.path) };
          else if (message.op === 'albums') reply = { ok: true, value: albums(args.path) };
          else if (message.op === 'tags') reply = { ok: true, value: store.tagCounts() };
          else if (message.op === 'set-tags') reply = { ok: true, value: setTags(args.items) };
          else reply = { ok: false, code: 'EINVAL' };
        } catch (error) { reply = { ok: false, code: codeOf(error) }; }
        post({ type: 'reply', id: message.id, ...reply });
      }
    },
    stop() {
      stopped = true;
      clearInterval(timer); clearTimeout(settleTimer); clearTimeout(statusTimer); clearTimeout(tagTimer);
      for (const watcher of watchers.values()) { try { watcher.close(); } catch { /* gone */ } }
      watchers.clear();
      store.close();
    },
    get status() { return status; },
  };
}

// Run as a process: start once, then messages until it's killed.
if (require.main === module || process.parentPort) {
  process.umask(0o077); // the index and its -wal and -shm: 0600
  try { os.setPriority(0, 19); } catch { /* as it is */ }
  const port = process.parentPort
    ? { on: fn => process.parentPort.on('message', event => fn(event.data)), post: message => process.parentPort.postMessage(message) }
    : { on: fn => process.on('message', fn), post: message => process.send(message) };
  let index = null;
  port.on(message => {
    if (message?.type === 'start' && !index) {
      try { index = run(message.spec, port.post); }
      catch (error) { port.post({ type: 'status', status: { state: 'error', error: codeOf(error) } }); }
    } else if (index) index.message(message);
  });
}

module.exports = { watchBudgetOf, codeOf, run };
