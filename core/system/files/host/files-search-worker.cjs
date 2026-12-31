'use strict';
/**
 * Atmos Files' search (docs/ATMOS_FILES.md), the walk itself, in a
 * process of its own (main.js: Electron's utilityProcess; tests: Node's
 * fork): never the Files window, never the main process's own thread. The
 * main process (files-search.cjs) sends one message, { type: 'start', spec },
 * and gets back { type: 'batch', items, progress } as they're found and one
 * { type: 'done', summary }; then this process ends. Cancelling kills it.
 *
 *   spec   root (a real path, as a byte string), rootDev (its device),
 *          query (text), type (null | images | videos | audio | documents |
 *          folders), since (ms, or null), hidden (whether hidden files and
 *          folders count), exclude (real paths never looked in: Atmos's own
 *          data and caches, the thumbnail cache, /proc /sys /dev), caps
 *          (maxResults, maxDepth, maxMs, maxVisited)
 *
 * By file name only: the query as a case-insensitive part of the name, or
 * a glob when it has * or ? (the whole name; no other syntax). Breadth
 * first. Never follows a link (a link is found as itself, never walked
 * into); never crosses onto another file system (a folder on another device
 * than the root's is passed over); a folder that can't be read is counted
 * and passed over.
 *
 * For tests only, a gate: with ATMOS_TEST_SEARCH_GATE set to a file's path
 * (files-search.test.cjs, scripts/e2e/files.cjs; main.js and files-host.cjs
 * hand it on only when Atmos itself was started with it), the walk waits
 * before each folder while that file is there (never past maxMs), so a test
 * catches a search still running without a tree large enough to be slow.
 * Unset, as always outside tests, nothing is looked at.
 */
const fs = require('./disk-fs.cjs');

const GATE = process.env.ATMOS_TEST_SEARCH_GATE || null;
const pause = new Int32Array(new SharedArrayBuffer(4));
/** While the gate's file is there (and before `deadline`): wait, in steps of 20 ms. */
function waitAtGate(gate, deadline, now) {
  while (gate && fs.existsSync(gate) && now() < deadline) Atomics.wait(pause, 0, 0, 20);
}

const EXTENSIONS = Object.freeze({
  images: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'avif', 'heic', 'heif', 'tif', 'tiff', 'ico'],
  videos: ['mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'ogv', 'wmv', 'mpg', 'mpeg'],
  audio: ['mp3', 'flac', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'aac', 'wma', 'aiff'],
  documents: ['pdf', 'txt', 'md', 'rtf', 'odt', 'ods', 'odp', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'epub', 'tex', 'html', 'htm'],
});
const TYPES = Object.freeze([...Object.keys(EXTENSIONS), 'folders']);
const BATCH = 250;
const BATCH_MS = 120;

/** A name's matcher for `query`: { test(name) → rank | -1 } (0 the whole name, 1 its start, 2 elsewhere; a glob: 0 or 2). */
function matcher(query) {
  // Lower case, and é one way (a Mac may write it as e and an accent).
  const plain = text => text.normalize('NFC').toLocaleLowerCase();
  const wanted = plain(String(query));
  if (/[*?]/.test(wanted)) {
    const source = wanted.split('').map(char => (char === '*' ? '.*' : char === '?' ? '.' : char.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('');
    const rx = new RegExp(`^${source}$`, 's');
    return { glob: true, test: name => { const lower = plain(name); return rx.test(lower) ? (lower === wanted ? 0 : 2) : -1; } };
  }
  return {
    glob: false,
    test: name => {
      const lower = plain(name);
      if (lower === wanted) return 0;
      if (lower.startsWith(wanted)) return 1;
      return lower.includes(wanted) ? 2 : -1;
    },
  };
}

/** Whether `child` is `parent` or inside it (byte strings). */
const isInside = (child, parent) => child === parent || child.startsWith(parent === '/' ? '/' : `${parent}/`);
const extensionOf = name => { const dot = name.lastIndexOf('.'); return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''; };

/** The walk: post(message) for its batches and its end. Resolves the summary. `gate`: tests only (above). */
function search(spec, post, now = Date.now, gate = GATE) {
  const started = now();
  const { root, rootDev, query, type = null, since = null, hidden = false, exclude = [] } = spec;
  const maxResults = spec.maxResults ?? 5000, maxDepth = spec.maxDepth ?? 32, maxMs = spec.maxMs ?? 30000, maxVisited = spec.maxVisited ?? 2000000;
  const match = matcher(query);
  const extensions = type && EXTENSIONS[type] ? new Set(EXTENSIONS[type]) : null;
  let found = 0, visited = 0, unreadable = 0, otherDrives = 0, capped = false, timedOut = false, tooDeep = false;
  let batch = [], sentAt = now();
  const flush = () => {
    if (!batch.length) return;
    post({ type: 'batch', items: batch, progress: { found, visited, unreadable } });
    batch = [];
    sentAt = now();
  };
  const relOf = dir => (dir === root ? '' : dir.slice(root === '/' ? 1 : root.length + 1));
  let level = [root];
  for (let depth = 0; level.length && !capped && !timedOut; depth++) {
    const next = [];
    for (const dir of level) {
      waitAtGate(gate, started + maxMs, now);
      if (now() - started > maxMs || visited > maxVisited) { timedOut = true; break; }
      let entries;
      try { entries = fs.readdirSync(Buffer.from(dir, 'latin1'), { withFileTypes: true, encoding: 'buffer' }); } catch { unreadable++; continue; }
      for (const entry of entries) {
        visited++;
        const name = entry.name.toString('latin1');
        if (!hidden && name.startsWith('.')) continue;
        const full = dir === '/' ? `/${name}` : `${dir}/${name}`;
        if (exclude.some(folder => isInside(full, folder))) continue;
        const isDir = entry.isDirectory();
        let stat = null;
        if (isDir) {
          try { stat = fs.lstatSync(Buffer.from(full, 'latin1')); } catch { continue; }
          // Another file system (a drive mounted inside): not walked into, and not counted as found here.
          if (stat.dev !== rootDev) { otherDrives++; continue; }
          if (depth + 1 < maxDepth) next.push(full); else tooDeep = true;
        }
        // Matched on the name as text (UTF-8; a name that isn't stays comparable as what it decodes to).
        const rank = match.test(Buffer.from(name, 'latin1').toString('utf8'));
        if (rank < 0) continue;
        if (type === 'folders' ? !isDir : extensions ? (isDir || !extensions.has(extensionOf(name))) : false) continue;
        try { stat ??= fs.lstatSync(Buffer.from(full, 'latin1')); } catch { continue; }
        if (since !== null && stat.mtimeMs < since) continue;
        const kind = stat.isDirectory() ? 'folder' : stat.isFile() ? 'file' : stat.isSymbolicLink() ? 'link' : 'other';
        let target = null, size = stat.size;
        if (kind === 'link') {
          // What a link points to, only to show it (never walked into).
          try { const to = fs.statSync(Buffer.from(full, 'latin1')); target = to.isDirectory() ? 'folder' : to.isFile() ? 'file' : 'other'; size = to.size; } catch { target = 'broken'; }
        }
        found++;
        batch.push({
          path: full, name, rel: relOf(dir), rank, depth, kind, target, size, mtime: stat.mtimeMs,
          id: `${stat.dev}:${stat.ino}`, exec: kind === 'file' && (stat.mode & 0o111) !== 0, hidden: name.startsWith('.'),
        });
        if (found >= maxResults) { capped = true; break; }
        if (batch.length >= BATCH || now() - sentAt > BATCH_MS) flush();
      }
      if (capped) break;
    }
    level = next;
  }
  flush();
  const summary = { found, visited, unreadable, otherDrives, capped, timedOut, tooDeep, ms: now() - started };
  post({ type: 'done', summary });
  return summary;
}

// Run as a process: one search, then gone.
if (require.main === module || process.parentPort) {
  const port = process.parentPort
    ? { on: fn => process.parentPort.on('message', event => fn(event.data)), post: message => process.parentPort.postMessage(message) }
    : { on: fn => process.on('message', fn), post: message => process.send(message) };
  port.on(message => {
    if (message?.type !== 'start') return;
    try { search(message.spec, port.post); } catch (error) { port.post({ type: 'done', summary: { error: error.code || 'EFAIL' } }); }
    // Gone once said (the parent also kills it, whichever comes first).
    setTimeout(() => process.exit(0), 200);
  });
}

module.exports = { EXTENSIONS, TYPES, matcher, search };
