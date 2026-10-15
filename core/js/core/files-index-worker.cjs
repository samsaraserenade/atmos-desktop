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
 *                                includeRepos, pruneAbove, rescanMs,
 *                                watchBudget, namesBatch, caps
 *   { type: 'options', fts?, includeRepos? }
 *   { type: 'rescan' }           a pass now
 *   { type: 'request', id, op, args }   answered { type: 'reply', id, ok, value | code }:
 *                                op stats, rings, planet, files, resolve (files-query.cjs)
 * To it:
 *   { type: 'status', status }   progress and totals (numbers only, never a
 *                                name), at most every 250 ms
 *
 * Kept current three ways: a full pass (every entry lstat'ed) at start and
 * every `rescanMs`; inotify (fs.watch) on every folder indexed, whose
 * changes rescan just those folders; and, above `pruneAbove` entries, the
 * timer's passes skip folders whose mtime hasn't changed (a file edited in
 * place in such a folder is then seen only by its watch). Watches cost one
 * of the user's inotify watches a folder (fs.inotify.max_user_watches,
 * shared with every app): at most `watchBudget` (100,000, or half the
 * system's limit if that's less: watchBudgetOf); past it, or when the
 * kernel says there are none left, every watch is let go and the timer's
 * passes come every DEGRADED_RESCAN_MS instead (the status says so).
 */
const fs = require('fs');
const os = require('os');
const { openStore } = require('./files-index-store.cjs');
const { createPass, CAPS } = require('./files-index-scan.cjs');
const { createQuery } = require('./files-query.cjs');
const { createNames } = require('./files-index-names.cjs');
const Q = require('./files-search-query.cjs');

const STEP_MS = 50;
const STATUS_MS = 250;
const SETTLE_MS = 400;            // a watch's changes gathered this long before they're looked at…
const SETTLE_MAX_MS = 3000;       // …but never longer
const DEGRADED_RESCAN_MS = 5 * 60 * 1000;
// namesBatch: a step's changes past this many, the names list is made again when the pass ends instead.
const DEFAULTS = Object.freeze({ pruneAbove: 500_000, rescanMs: 15 * 60 * 1000, watchBudget: 100_000, namesBatch: 20_000 });
const WATCH_LIMIT = '/proc/sys/fs/inotify/max_user_watches';

/**
 * How many folders the index may watch: DEFAULTS.watchBudget, or half the
 * user's inotify watches if that's less (every other app shares them: an
 * IDE, a sync client). `read()` the limit's text; unreadable, the default.
 */
function watchBudgetOf(read = () => fs.readFileSync(WATCH_LIMIT, 'utf8')) {
  let limit;
  try { limit = Number(String(read()).trim()); } catch { return DEFAULTS.watchBudget; }
  return Number.isSafeInteger(limit) && limit > 0 ? Math.min(DEFAULTS.watchBudget, Math.floor(limit / 2)) : DEFAULTS.watchBudget;
}

/** The index, running: run(spec, post, { now, watch, watchLimit, makeNames }) → { message(m), stop() }. */
function run(spec, post, { now = Date.now, watch = (path, fn) => fs.watch(Buffer.from(path, 'latin1'), { persistent: false, encoding: 'buffer' }, fn), watchLimit, makeNames = createNames } = {}) {
  // The watch budget: the spec's (tests), or this system's, read once as the index starts.
  const options = { ...DEFAULTS, ...spec, watchBudget: spec.watchBudget ?? watchBudgetOf(watchLimit), caps: { ...CAPS, ...(spec.caps || {}) } };
  const store = openStore(options.file);
  const rootStat = fs.lstatSync(Buffer.from(options.root, 'latin1'));
  const rootDev = rootStat.dev;
  let includeRepos = options.includeRepos === true;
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
  let statusAt = 0, statusTimer = null;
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
  const dirty = new Set(); // folder ids a watch said changed
  let settleTimer = null, settleSince = 0;
  let stopped = false;
  let wantFts = null;     // the name index to make or drop when no pass is running

  function startPass(kind) {
    const pending = store.meta('pending');
    const resume = pending ? JSON.parse(pending) : null;
    const prune = kind === 'full' && store.count() > options.pruneAbove;
    const from = kind === 'changes' ? [...dirty] : resume;
    dirty.clear(); // a full pass looks at them too
    const pass = createPass({ fs, store: logged, root: options.root, rootDev, exclude: options.exclude || [], caps: options.caps, now, prune, from, recurse: kind === 'changes' ? 'new' : 'all' });
    running = { kind: resume && kind === 'full' ? 'resumed' : prune ? 'pruned' : kind, pass, startedAt: now() };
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
      store.setMeta('pending', done || running.kind === 'changes' ? null : JSON.stringify(pass.pending()));
      store.commit();
      applyChanges();
      // A big batch's list made again as its pass ends: here, so a failure is said like any other.
      if (done && namesStale) { names.rebuild(); namesStale = false; }
    } catch (error) {
      store.rollback();
      namesStale = true; // the list may be half made: made again at the next pass's end, the store's paths till then
      status.state = 'error';
      status.error = typeof error?.code === 'string' ? error.code : 'EFAIL';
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
      store.setMeta('pending', JSON.stringify(pass.pending()));
    }
    const counted = pass.counts;
    if (counted.added || counted.changed || counted.moved || counted.removed) ringsCache = null;
    if (finished.kind !== 'changes') {
      if (store.refreshAges(now())) ringsCache = null;
      store.pruneVals();
      store.setMeta('lastPassAt', now());
    }
    status.lastPass = { kind: finished.kind, ms: now() - finished.startedAt, at: now(), ...pass.counts };
    status.stats = store.stats({ includeRepos, counts: false });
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
  function changed(id) {
    if (stopped) return;
    dirty.add(id);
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
        const watcher = watch(path, () => changed(id));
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
    if (!spec.terms.length && !spec.excludes.length && !Object.keys(spec.filters).length) return { items: [], matched: 0, capped: false, problems: spec.problems, ms: 0 };
    const limit = Number.isSafeInteger(args.limit) && args.limit > 0 && args.limit <= 200 ? args.limit : 200;
    const found = names.search(spec, { limit, includeRepos: args.includeRepos === true });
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
      items.push({ id: row.id, path, kind: row.kind, size: row.size, mtime: row.mtime, dev: row.dev, ino: row.ino, ranges });
    }
    return { items, matched: found.matched, capped: found.capped, problems: spec.problems, ms: Number(process.hrtime.bigint() - started) / 1e6 };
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
          else reply = { ok: false, code: 'EINVAL' };
        } catch (error) { reply = { ok: false, code: typeof error?.code === 'string' ? error.code : 'EFAIL' }; }
        post({ type: 'reply', id: message.id, ...reply });
      }
    },
    stop() {
      stopped = true;
      clearInterval(timer); clearTimeout(settleTimer); clearTimeout(statusTimer);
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
      catch (error) { port.post({ type: 'status', status: { state: 'error', error: typeof error?.code === 'string' ? error.code : 'EFAIL' } }); }
    } else if (index) index.message(message);
  });
}

module.exports = { DEFAULTS, watchBudgetOf, run };
