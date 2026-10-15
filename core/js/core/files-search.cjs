'use strict';
/**
 * Atmos Files' search (docs/ATMOS_FILES.md, 0e), the main process's side:
 * what's asked checked here, the walk run in a process of its own
 * (files-search-worker.cjs), its results passed on in batches, and that
 * process killed the moment the search isn't wanted (another search in the
 * tab, cancel, the window gone) or runs past MAX_MS.
 *
 *   start(owner, tab, ask, { onBatch, onDone })  → { id }
 *     ask: { path (the folder to search under, as the window names it),
 *     query (1–200 characters of text), type (null | images | videos |
 *     audio | documents | folders), since (ms or null), hidden }
 *   cancel(owner, id), cancelTab(owner, tab), cancelOwner(owner)
 *
 * Never searched: Atmos's own data and caches, the thumbnail cache, /proc,
 * /sys and /dev (`exclude`), nor a folder on another drive than the one
 * searched from. A search started inside one of those is refused.
 */
const { TYPES } = require('./files-search-worker.cjs');

const CAPS = Object.freeze({ maxResults: 5000, maxDepth: 32, maxMs: 30000, maxVisited: 2000000 });
const KILL_GRACE_MS = 2000;   // past maxMs, the process is killed whatever it says
const MAX_PER_WINDOW = 4;     // searches running at once for one window (one a tab)
const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * createSearches({ fsp, paths, policy, exclude, fork, caps }): `exclude()`
 * the real folders never searched; `fork()` starts a worker process:
 * { pid, post(message), onMessage(fn), onExit(fn), kill() }.
 */
function createSearches({ fsp, paths, policy, exclude, fork, caps = CAPS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const running = new Map(); // id -> { owner, tab, child, timer, done }
  let nextId = 1;

  function stop(id, why = 'cancelled') {
    const job = running.get(id);
    if (!job) return false;
    running.delete(id);
    clearTimer(job.timer);
    try { job.child.kill(); } catch { /* gone */ }
    if (!job.done) { job.done = true; job.onDone?.(id, { cancelled: why === 'cancelled', timedOut: why === 'timeout', found: job.found }); }
    return true;
  }

  async function start(owner, tab, ask, { onBatch = () => {}, onDone = () => {} } = {}) {
    if (typeof tab !== 'string' || !tab) throw fail('EINVAL', 'No tab');
    const query = typeof ask?.query === 'string' ? ask.query.trim() : '';
    if (!query || query.length > 200 || /[\u0000-\u001f\u007f]/.test(query)) throw fail('EINVAL', 'Not a search');
    const type = ask.type == null ? null : String(ask.type);
    if (type !== null && !TYPES.includes(type)) throw fail('EINVAL', 'Not a kind of file');
    const since = ask.since == null ? null : Number(ask.since);
    if (since !== null && !Number.isFinite(since)) throw fail('EINVAL', 'Not a time');
    const { real } = await paths.resolveRead(fsp, policy, ask.path);
    const stat = await fsp.stat(paths.fsPath(real));
    if (!stat.isDirectory()) throw fail('ENOTDIR', 'Not a folder');
    const never = exclude();
    if (never.some(folder => paths.isInside(real, folder))) throw fail('EACCES', 'Atmos Files doesn’t search there');
    // One search a tab: a new one ends the last; and only a few a window.
    for (const [id, job] of running) if (job.owner === owner.key && job.tab === tab) stop(id);
    const mine = [...running].filter(([, job]) => job.owner === owner.key);
    for (const [id] of mine.slice(0, Math.max(0, mine.length - MAX_PER_WINDOW + 1))) stop(id);

    const id = `s${nextId++}`;
    const child = fork();
    const job = { owner: owner.key, tab, child, timer: null, done: false, found: 0, onDone };
    running.set(id, job);
    job.timer = setTimer(() => stop(id, 'timeout'), caps.maxMs + KILL_GRACE_MS);
    child.onMessage(message => {
      if (running.get(id) !== job) return;
      if (message?.type === 'batch' && Array.isArray(message.items)) {
        job.found += message.items.length;
        onBatch(id, message.items.map(item => ({
          ...item, path: paths.toIpc(item.path), name: paths.toIpc(item.name), rel: paths.toIpc(item.rel),
        })), message.progress || {});
      } else if (message?.type === 'done') {
        job.done = true;
        running.delete(id);
        clearTimer(job.timer);
        onDone(id, message.summary || {});
        try { child.kill(); } catch { /* gone already */ }
      }
    });
    child.onExit(() => {
      if (running.get(id) !== job) return;
      running.delete(id);
      clearTimer(job.timer);
      if (!job.done) { job.done = true; onDone(id, { error: 'EFAIL', found: job.found }); }
    });
    child.post({ type: 'start', spec: { root: real, rootDev: stat.dev, query, type, since, hidden: ask.hidden === true, exclude: never, ...caps } });
    return { id, pid: child.pid ?? null };
  }

  return {
    start,
    cancel: (owner, id) => (running.get(id)?.owner === owner.key ? stop(id) : false),
    cancelTab(owner, tab) { for (const [id, job] of running) if (job.owner === owner.key && job.tab === tab) stop(id); },
    cancelOwner(owner) { for (const [id, job] of running) if (job.owner === owner.key) stop(id); },
    running: () => [...running.values()].map(job => job.child.pid ?? null),
  };
}

/**
 * The search worker's test gate (files-search-worker.cjs) from Atmos's own
 * environment, for the worker's (which gets nothing else but PATH): handed
 * on only when it's set, to an absolute path. { ATMOS_TEST_SEARCH_GATE } or {}.
 */
function searchTestEnv(env) {
  const gate = env?.ATMOS_TEST_SEARCH_GATE;
  return typeof gate === 'string' && gate.startsWith('/') ? { ATMOS_TEST_SEARCH_GATE: gate } : {};
}

module.exports = { CAPS, createSearches, searchTestEnv };
