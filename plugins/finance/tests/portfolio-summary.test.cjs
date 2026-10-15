// The terminal greeting's summary: what the engine works out
// (src/portfolio-summary.js) and how main.cjs takes it (who may send it,
// what it may hold, how often it's written, when it's removed). Made-up
// figures only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const main = require('../main.cjs');
const { fromFinanceFrame, requireSummary, createSummaryStore, createPairingCode } = main;
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'src', 'portfolio-summary.js')).href);

const HOUR = 60 * 60_000;
const NOW = Date.UTC(2026, 9, 9, 18, 0);
const tempDir = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-summary-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const point = (hoursAgo, value, currency = 'USD') => ({ t: NOW - hoursAgo * HOUR, value, currency });
const frame = (overrides = {}) => ({ id: 'page-7', isDestroyed: () => false, ...overrides });
const financeEvent = (overrides = {}) => ({
  callerFrame: frame(),
  sender: { isDestroyed: () => false, getURL: () => 'atmos-app://local/index.html' },
  senderFrame: { url: 'atmos-app://local/index.html' },
  ...overrides,
});

test('24h change: the newest point against the newest a day before it, as the DAY tile', async () => {
  const { change24h } = await load();
  assert.equal(change24h([point(30, 900), point(24, 1000), point(12, 1500), point(0, 1100)]), 10);
  assert.equal(change24h([point(26, 1000), point(23, 5000), point(0, 1100)]), 10, 'the point at or before 24 h, not after');
  assert.equal(change24h([point(24, 1000), point(0, 900)]), -10);
  assert.equal(change24h([point(23, 1000), point(0, 1100)]), null, 'less than a day of history');
  assert.equal(change24h([point(0, 1100)]), null);
  assert.equal(change24h([]), null);
  assert.equal(change24h(null), null);
  assert.equal(change24h([point(24, 0), point(0, 1100)]), null, 'a zero baseline has no percentage');
  assert.equal(change24h([point(24, -1000), point(0, -500)]), 50, 'a negative baseline: up is up');
  // Different currencies: compared in pounds, or not at all without a converter.
  const toGbp = (value, currency) => (currency === 'EUR' ? value * 0.8 : value * 0.75);
  assert.equal(change24h([point(24, 1000, 'EUR'), point(0, 1100, 'USD')], toGbp).toFixed(4), '3.1250');
  assert.equal(change24h([point(24, 1000, 'EUR'), point(0, 1100, 'USD')]), null);
});

test('summary: hidden in private mode and without a server; left alone while loading; three keys when shown', async () => {
  const { portfolioSummary } = await load();
  const ready = { ready: true, liveCount: 2, pendingCount: 0, gbp: 8000 };
  const base = { privateMode: false, connected: true, total: ready, toUsd: gbp => gbp * 1.25, lastUpdates: [NOW - 60_000, NOW - 5_000, null], history: [point(24, 9500), point(0, 10000)] };
  assert.deepEqual(portfolioSummary(base), { state: 'show', summary: { valueUsd: 10000, change24hPct: 5.26, updatedAt: NOW - 5_000 } });
  assert.deepEqual(portfolioSummary({ ...base, privateMode: true }), { state: 'hide' });
  assert.deepEqual(portfolioSummary({ ...base, connected: false }), { state: 'hide' });
  assert.deepEqual(portfolioSummary({ ...base, total: { ...ready, ready: false } }), { state: 'wait' }, 'no rates yet');
  assert.deepEqual(portfolioSummary({ ...base, total: { ...ready, pendingCount: 1 } }), { state: 'wait' }, 'a source still loading');
  assert.deepEqual(portfolioSummary({ ...base, total: { ...ready, liveCount: 0 } }), { state: 'wait' });
  assert.deepEqual(portfolioSummary({ ...base, lastUpdates: [] }), { state: 'wait' }, 'no time to say how old it is');
  assert.deepEqual(portfolioSummary({ ...base, toUsd: () => NaN }), { state: 'wait' });
  assert.deepEqual(portfolioSummary({ ...base, toUsd: () => 1e16 }), { state: 'wait' });
  assert.equal(portfolioSummary({ ...base, history: [] }).summary.change24hPct, null);
  assert.equal(portfolioSummary({ ...base, toUsd: () => 0 }).summary.valueUsd, 0);
  assert.equal(portfolioSummary({ ...base, toUsd: () => -1234.567 }).summary.valueUsd, -1234.57);
  assert.deepEqual(Object.keys(portfolioSummary(base).summary), ['valueUsd', 'change24hPct', 'updatedAt']);
  const json = JSON.stringify(portfolioSummary({ ...base, toUsd: () => 0.0000001 }).summary);
  assert.doesNotMatch(json, /\d[eE][+-]?\d/, 'plain decimals, never an exponent');
  assert.equal(JSON.parse(json).valueUsd, 0);
});

test('IPC sender: only a live frame of Finance, in a window of the Atmos page', () => {
  assert.equal(fromFinanceFrame(financeEvent()), true);
  assert.equal(fromFinanceFrame(financeEvent({ senderFrame: null })), true, 'the frame gone: the contents\' address answers');
  assert.equal(fromFinanceFrame(financeEvent({ callerFrame: null })), false, 'not from a frame (no stamp)');
  assert.equal(fromFinanceFrame(financeEvent({ callerFrame: frame({ isDestroyed: () => true }) })), false, 'a frame already gone');
  assert.equal(fromFinanceFrame(financeEvent({ callerFrame: { id: 'page-7' } })), false, 'not a frame Core made');
  assert.equal(fromFinanceFrame(financeEvent({ callerFrame: frame({ id: '' }) })), false);
  assert.equal(fromFinanceFrame(financeEvent({ senderFrame: { url: 'https://example.com/' } })), false, 'a web page');
  assert.equal(fromFinanceFrame(financeEvent({ senderFrame: { url: 'atmos-app://localhost.evil/' } })), false);
  assert.equal(fromFinanceFrame(financeEvent({ sender: { isDestroyed: () => true, getURL: () => 'atmos-app://local/' } })), false);
  assert.equal(fromFinanceFrame(financeEvent({ sender: null })), false);
  assert.equal(fromFinanceFrame({}), false);
  assert.equal(fromFinanceFrame(null), false);
});

test('payload: exactly the three keys, finite numbers in range, small', () => {
  const ok = { valueUsd: 12345.678, change24hPct: -1.234, updatedAt: NOW };
  assert.deepEqual(requireSummary(ok), { valueUsd: 12345.68, change24hPct: -1.23, updatedAt: NOW });
  assert.deepEqual(requireSummary({ ...ok, change24hPct: null }), { valueUsd: 12345.68, change24hPct: null, updatedAt: NOW });
  const bad = [
    null, 'x', [ok], { ...ok, extra: 1 }, { valueUsd: 1, updatedAt: NOW }, { ...ok, address: '0xabc' },
    { ...ok, valueUsd: NaN }, { ...ok, valueUsd: Infinity }, { ...ok, valueUsd: '12' }, { ...ok, valueUsd: 1e15 },
    { ...ok, change24hPct: NaN }, { ...ok, change24hPct: '1' }, { ...ok, change24hPct: 1e6 },
    { ...ok, updatedAt: 1.5 }, { ...ok, updatedAt: -1 }, { ...ok, updatedAt: 1e14 },
    Object.assign(Object.create({ inherited: 1 }), ok),
    { ...ok, valueUsd: 1, change24hPct: 1, updatedAt: NOW, ['x'.repeat(300)]: 1 },
  ];
  for (const value of bad) assert.throws(() => requireSummary(value), TypeError, JSON.stringify(value)?.slice(0, 80));
});

test('the store: 0600 in a 0700 folder, replaced whole, at most once in 10 s (the newest kept), cleared at once', t => {
  const dir = tempDir(t);
  const file = path.join(dir, 'finance', 'portfolio-summary.json');
  let now = NOW;
  const timers = [];
  const store = createSummaryStore({ file, now: () => now, timers: { setTimeout: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; }, clearTimeout: timer => { timer.cleared = true; } } });
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));

  assert.equal(store.write({ valueUsd: 100, change24hPct: 1, updatedAt: NOW }), 'written');
  assert.deepEqual(read(), { valueUsd: 100, change24hPct: 1, updatedAt: NOW });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['portfolio-summary.json'], 'no temporary file left');

  now += 2_000;
  assert.equal(store.write({ valueUsd: 200, change24hPct: 2, updatedAt: NOW + 1 }), 'waiting');
  assert.equal(store.write({ valueUsd: 300, change24hPct: 3, updatedAt: NOW + 2 }), 'waiting');
  assert.equal(timers.length, 1, 'one write waiting, however many asked');
  assert.equal(timers[0].ms, 8_000);
  assert.equal(read().valueUsd, 100, 'not yet');
  now += 8_000;
  timers[0].fn();
  assert.equal(read().valueUsd, 300, 'the newest');

  now += 1_000;
  store.write({ valueUsd: 400, change24hPct: null, updatedAt: NOW + 3 });
  store.clear();
  assert.equal(fs.existsSync(file), false);
  assert.equal(timers[1].cleared, true, 'a waiting write is dropped with it');
  store.clear(); // nothing there: fine

  // A folder made earlier with a wider mode is narrowed.
  fs.chmodSync(path.dirname(file), 0o755);
  now += 20_000;
  store.write({ valueUsd: 1, change24hPct: null, updatedAt: NOW + 4 });
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  assert.throws(() => store.write({ valueUsd: 1, change24hPct: null, updatedAt: NOW, token: 'x' }), TypeError);
});

test('IPC: summary:write and summary:clear answer only Finance\'s frames; disconnect, another server and quitting remove the file', async t => {
  const dir = tempDir(t);
  const file = path.join(dir, 'finance', 'portfolio-summary.json');
  const handlers = new Map();
  const quitting = [];
  await main({ app: { getPath: () => dir, once: (name, fn) => quitting.push([name, fn]) }, handle: (name, handler) => handlers.set(name, handler) });
  const write = (event, ...args) => handlers.get('summary:write')(event, ...args);
  const summary = { valueUsd: 4321.5, change24hPct: -0.5, updatedAt: NOW };
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });

  assert.throws(() => write({}, summary), /Not allowed/, 'the Atmos page itself, no frame');
  assert.throws(() => write(financeEvent({ senderFrame: { url: 'https://example.com/' } }), summary), /Not allowed/);
  assert.throws(() => handlers.get('summary:clear')({}), /Not allowed/);
  assert.equal(fs.existsSync(file), false, 'nothing written for them');
  assert.throws(() => write(financeEvent(), summary, 'more'), /one summary/);
  assert.throws(() => write(financeEvent(), { ...summary, wallet: '0x0' }), /other keys/);

  assert.equal(write(financeEvent(), summary), 'written');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), summary);
  assert.equal(handlers.get('summary:clear')(financeEvent()), 'cleared', 'Hide balances');
  assert.equal(fs.existsSync(file), false);

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const put = () => fs.writeFileSync(file, JSON.stringify(summary));
  put();
  await handlers.get('vps:disconnect')({});
  assert.equal(fs.existsSync(file), false, 'the server disconnected');

  put();
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ name: 'atmos-portfolio', version: '0.6.0', sources: 1, lastUpdate: 1 }) });
  assert.equal((await handlers.get('vps:connect')({}, { code: createPairingCode('https://portfolio.test', 't'.repeat(40)) })).ok, true);
  assert.equal(fs.existsSync(file), false, 'another server paired: the last one\'s figures go');

  put();
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  await handlers.get('vps:connect')({}, { code: createPairingCode('https://other.test', 't'.repeat(40)) });
  assert.equal(fs.existsSync(file), true, 'a server that refused changes nothing');

  assert.deepEqual(quitting.map(([name]) => name), ['will-quit']);
  quitting[0][1]();
  assert.equal(fs.existsSync(file), false, 'Atmos quitting');
  assert.ok(fs.existsSync(path.join(dir, 'finance', 'connection.bin')), 'the connection is left alone');
});
