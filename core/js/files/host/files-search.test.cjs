'use strict';
// Atmos Files' search (files-search.cjs, files-search-worker.cjs, 0e): by
// name, in a process of its own; never through a link, never into another
// drive, hidden files only when asked, Atmos's own folders never; capped,
// cancelled at once (its process gone, by PID). The window's side: e2e files.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const { matcher, search } = require('./files-search-worker.cjs');
const { createFilesHost } = require('./files-host.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const owner = { key: 21 };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (check, ms = 10000) => {
  const t0 = Date.now();
  while (!check()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise(resolve => setTimeout(resolve, 10)); }
};
/** A tree: { 'a/b/c.txt': 'text', 'd/': null (a folder) }. */
function plant(root, tree) {
  for (const [where, body] of Object.entries(tree)) {
    const full = path.join(root, where);
    if (where.endsWith('/')) fs.mkdirSync(full, { recursive: true });
    else { fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, body ?? ''); }
  }
}
const latin1 = text => Buffer.from(text, 'utf8').toString('latin1');
/** The walk run here (not in a process) on `root`: { items, summary }. */
function walk(root, ask = {}) {
  const items = [];
  let summary = null;
  search({ root: latin1(root), rootDev: fs.statSync(root).dev, query: 'report', exclude: [], ...ask }, message => {
    if (message.type === 'batch') items.push(...message.items);
    else summary = message.summary;
  });
  return { items, summary, names: items.map(item => Buffer.from(item.path, 'latin1').toString('utf8').slice(root.length + 1)).sort() };
}

test('by name: a case-blind part of it, ranked (the whole name, its start, elsewhere); * and ? as a glob, nothing else special', () => {
  const m = matcher('Report');
  assert.deepEqual(['report', 'Report.pdf', 'old-REPORT.txt', 'repo'].map(name => m.test(name)), [0, 1, 2, -1]);
  const g = matcher('*.PDF');
  assert.deepEqual(['a.pdf', 'b.pdf.txt', 'x.Pdf'].map(name => g.test(name)), [2, -1, 2]);
  assert.deepEqual(['ab1.txt', 'ab12.txt'].map(name => matcher('ab?.txt').test(name)), [2, -1]);
  // No regex: its characters are themselves.
  assert.deepEqual(['a+b', 'aab', 'a.b(1)', 'axb(1)'].map(name => matcher('a+b').test(name) >= 0 || matcher('a.b(1)').test(name) >= 0), [true, false, true, false]);
  assert.equal(matcher('[ab]').test('[ab].txt'), 1);
});

test('the walk: every folder under it, breadth first; a link never walked into (a loop is harmless); hidden only when asked; excluded never', () => {
  const root = fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-search-')));
  plant(root, {
    'report.pdf': '', 'Docs/Report 2026.odt': '', 'Docs/old/annual-report.txt': '', 'Docs/notes.txt': '',
    '.hidden/report-secret.txt': '', '.report-dotfile': '', 'Atmos/config/report-settings.json': '', 'Deep/a/b/c/d/e/report-deep.txt': '',
  });
  fs.symlinkSync(root, path.join(root, 'Docs', 'loop'));           // a link back up: never followed
  fs.symlinkSync(path.join(root, 'report.pdf'), path.join(root, 'report-link'));
  const plain = walk(root, { exclude: [latin1(path.join(root, 'Atmos', 'config'))] });
  assert.deepEqual(plain.names, ['Deep/a/b/c/d/e/report-deep.txt', 'Docs/Report 2026.odt', 'Docs/old/annual-report.txt', 'report-link', 'report.pdf']);
  assert.equal(plain.items.find(item => item.name === 'report-link').kind, 'link', 'a link is found as itself');
  assert.deepEqual(Object.fromEntries(plain.items.map(item => [item.name, item.rank])), { 'report.pdf': 1, 'report-link': 1, 'Report 2026.odt': 1, 'annual-report.txt': 2, 'report-deep.txt': 1 });
  assert.equal(plain.items.find(item => item.name === 'annual-report.txt').rel, 'Docs/old');
  assert.equal(plain.items.find(item => item.name === 'report.pdf').rel, '');
  assert.match(plain.items[0].id, /^\d+:\d+$/);
  const hidden = walk(root, { hidden: true, exclude: [latin1(path.join(root, 'Atmos', 'config'))] });
  assert.ok(hidden.names.includes('.hidden/report-secret.txt') && hidden.names.includes('.report-dotfile'), 'hidden: found when asked');
  assert.ok(!hidden.names.some(name => name.startsWith('Atmos/config')), 'excluded: never');
  assert.ok(walk(root).names.includes('Atmos/config/report-settings.json'), '(only because it was excluded)');
  // Caps: depth, results.
  assert.ok(!walk(root, { maxDepth: 3 }).names.some(name => name.includes('report-deep')));
  assert.equal(walk(root, { maxDepth: 3 }).summary.tooDeep, true);
  const capped = walk(root, { maxResults: 2 });
  assert.deepEqual([capped.items.length, capped.summary.capped], [2, true]);
});

test('kind and time: images, videos, audio, documents, folders; modified since; a folder that can\'t be read counted, not fatal', { skip: process.getuid?.() === 0 && 'root reads everything' }, () => {
  const root = fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-search-kinds-')));
  plant(root, { 'trip.jpg': '', 'trip.mp4': '', 'trip.flac': '', 'trip.pdf': '', 'trip/': null, 'trip.zip': '', 'locked/trip-inside.jpg': '' });
  const kinds = ask => walk(root, { query: 'trip', ...ask }).names;
  assert.deepEqual(kinds({ type: 'images' }), ['locked/trip-inside.jpg', 'trip.jpg']);
  assert.deepEqual(kinds({ type: 'videos' }), ['trip.mp4']);
  assert.deepEqual(kinds({ type: 'audio' }), ['trip.flac']);
  assert.deepEqual(kinds({ type: 'documents' }), ['trip.pdf']);
  assert.deepEqual(kinds({ type: 'folders' }), ['trip']);
  const old = new Date('2020-01-01');
  fs.utimesSync(path.join(root, 'trip.pdf'), old, old);
  assert.ok(!kinds({ since: Date.now() - 24 * 3600 * 1000 }).includes('trip.pdf'));
  fs.chmodSync(path.join(root, 'locked'), 0o000);
  try {
    const { names, summary } = walk(root, { query: 'trip' });
    assert.equal(summary.unreadable, 1);
    assert.ok(names.includes('trip.jpg') && !names.includes('locked/trip-inside.jpg'));
  } finally { fs.chmodSync(path.join(root, 'locked'), 0o755); }
});

/** A Files host over a home of its own (never the real one). */
function host() {
  const root = fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-search-host-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.config', 'atmos'), { recursive: true });
  fs.mkdirSync(path.join(home, '.cache', 'atmos'), { recursive: true });
  const files = createFilesHost({
    fs, spawn, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(home, '.config', 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome: path.join(home, '.config'),
  });
  return { home, files };
}
/** A search through the host, its batches and end collected. */
function run(files, tab, ask) {
  const out = { items: [], batches: 0, summary: null, id: null, pid: null };
  out.started = files.searchStart(owner, tab, ask, (id, items) => { out.batches++; out.items.push(...items); }, (id, summary) => { out.summary = summary; }).then(answer => Object.assign(out, answer));
  return out;
}

test('through the host, in a process of its own: 6,000 files, the right ones found in batches; Atmos\'s own folders never searched', { timeout: 60000 }, async () => {
  const { home, files } = host();
  const tree = {};
  for (let a = 0; a < 30; a++) for (let b = 0; b < 200; b++) tree[`Projects/p${a}/f${b}.txt`] = '';
  for (let a = 0; a < 7; a++) tree[`Projects/p${a * 4}/budget-${a}.ods`] = '';
  tree['.config/atmos/budget-secret.ods'] = '';
  tree['.cache/atmos/budget-cached.ods'] = '';
  plant(home, tree);
  const found = run(files, 't1', { path: home, query: 'budget', hidden: true });
  await found.started;
  await until(() => found.summary);
  assert.ok(found.summary.visited > 6000);
  assert.deepEqual(found.items.map(item => item.name).sort(), Array.from({ length: 7 }, (_, a) => `budget-${a}.ods`));
  assert.ok(found.items.every(item => item.path.startsWith(path.join(home, 'Projects'))), 'Atmos\'s data and cache never searched, even with hidden files shown');
  assert.ok(!alive(found.pid) || await until(() => !alive(found.pid)).then(() => true), 'its process gone once done');
  await assert.rejects(files.searchStart(owner, 't1', { path: path.join(home, '.config', 'atmos'), query: 'x' }, () => {}, () => {}), { code: 'EACCES' });
  await assert.rejects(files.searchStart(owner, 't1', { path: '/proc', query: 'x' }, () => {}, () => {}), { code: 'EACCES' });
  for (const bad of [{ path: home, query: '' }, { path: home, query: 'x'.repeat(201) }, { path: home, query: 'a\nb' }, { path: home, query: 'x', type: 'executables' }, { path: home, query: 'x', since: 'yesterday' }, { path: 'relative', query: 'x' }]) {
    await assert.rejects(files.searchStart(owner, 't1', bad, () => {}, () => {}), { code: /EINVAL|ENOENT/ }, JSON.stringify(bad).slice(0, 60));
  }
});

test('the test gate: the walk waits at it before each folder, never past its time; unset, nothing is looked at', () => {
  const root = fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-search-gate-')));
  plant(root, { 'report.txt': '', 'Docs/report-2.txt': '' });
  const gate = path.join(root, 'gate');
  fs.writeFileSync(gate, '');
  const items = [];
  let summary = null;
  const started = Date.now();
  search({ root: latin1(root), rootDev: fs.statSync(root).dev, query: 'report', exclude: [], maxMs: 300 }, message => {
    if (message.type === 'batch') items.push(...message.items); else summary = message.summary;
  }, Date.now, gate);
  assert.ok(Date.now() - started >= 280, 'held at the gate');
  assert.deepEqual([items.length, summary.timedOut], [0, true], 'held before the first folder, then out of time');
  // No gate (as outside tests): the file there means nothing.
  assert.equal(walk(root).names.length, 2);
});

test('cancelled at once: by the window, by a new search in the tab, by the window going; each one\'s process gone (by PID)', { timeout: 60000 }, async t => {
  const { home, files } = host();
  plant(home, { 'Small/d1/x.txt': '', 'Small/d2/x.txt': '' });
  // Every search here held at the gate (files-search-worker.cjs) until it's cancelled: still running, however fast the walk.
  const gate = path.join(tempDir(path.join(os.tmpdir(), 'atmos-search-gate-')), 'gate');
  fs.writeFileSync(gate, '');
  process.env.ATMOS_TEST_SEARCH_GATE = gate;
  t.after(() => { delete process.env.ATMOS_TEST_SEARCH_GATE; });
  const pids = [];
  const first = run(files, 't1', { path: home, query: 'x.txt' });
  await first.started;
  pids.push(first.pid);
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.ok(alive(first.pid) && first.summary === null, 'still searching');
  files.searchCancel(owner, first.id);
  await until(() => !alive(first.pid), 3000);
  assert.equal(first.summary.cancelled, true);
  const second = run(files, 't1', { path: home, query: 'x.txt' });
  await second.started;
  const third = run(files, 't1', { path: home, query: 'e1' });
  await third.started;
  pids.push(second.pid, third.pid);
  await until(() => !alive(second.pid), 3000);
  assert.equal(second.summary.cancelled, true, 'a new search in the tab ends the last');
  files.closeOwner(owner);
  await until(() => pids.every(pid => !alive(pid)), 3000);
  assert.deepEqual(files.searchesRunning(), []);
});

test('thumbnails for search results: by their whole paths, from many folders', async () => {
  const { home } = host();
  const png = (w, h) => {
    const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1'); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0); return Buffer.concat([head, data, crc]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc((w * 3 + 1) * h))), chunk('IEND', Buffer.alloc(0))]);
  };
  plant(home, { 'A/one.png': png(300, 200), 'B/C/two.png': png(200, 300) });
  const files = createFilesHost({
    fs, spawn, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(home, '.config', 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome: path.join(home, '.config'),
    sandbox: { run: async () => ({ ok: true, status: 0, stdout: png(128, 85) }) },
  });
  const pushed = new Map();
  const asked = [path.join(home, 'A', 'one.png'), path.join(home, 'B', 'C', 'two.png'), '/proc/self/environ', 'relative.png'];
  await files.thumbs(owner, 't9', null, asked, (name, url) => pushed.set(name, url));
  await until(() => pushed.size === 2);
  assert.deepEqual([...pushed.keys()].sort(), asked.slice(0, 2).sort(), 'said by their whole paths');
  assert.ok([...pushed.values()].every(url => /^atmos-files:\/\/thumb\//.test(url)));
});
