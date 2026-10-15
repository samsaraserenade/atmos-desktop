'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// Absent when this file is loaded outside Electron (the unit tests).
let safeStorage = null;
try { safeStorage = require('electron').safeStorage; } catch { /* not in Electron */ }

// The watchlist reaches CoinGecko through here (src/network.js): cached, and
// the last good response is served while it rate-limits.
const NETWORK_HOSTS = new Set(['api.coingecko.com']);
const NETWORK_CACHE_MS = 30_000;
const NETWORK_STALE_MS = 15 * 60_000;

// ── Portfolio server connection ────────────────────────────────────────────
// Finance reads the portfolio from a server the user runs (backend/) or a
// hosted one. The address and token live only here in the main process:
// sealed with the system's secure storage in <userData>/finance/connection.bin
// (DPAPI on Windows, Keychain on macOS, the secret service on Linux). The
// renderer learns whether a server is set and its address, never the token.

const PAIRING_PREFIX = 'atmos-finance:';
const PROTECTED = 1;
const PLAIN = 0;

function isTailscaleIpv4(hostname) {
  const parts = String(hostname).split('.').map(Number);
  return parts.length === 4
    && parts.every(part => Number.isInteger(part) && part >= 0 && part <= 255)
    && parts[0] === 100
    && parts[1] >= 64
    && parts[1] <= 127;
}

function isLoopback(hostname) {
  return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(String(hostname).toLowerCase());
}

/**
 * Why a request with the token can't go to `baseUrl` now, or null. Plain
 * http:// to a Tailscale address is private only through the tunnel: with
 * Tailscale down it would go out over whatever network this computer is
 * on, token and all. So it goes only while this computer has a Tailscale
 * address of its own (100.64.0.0/10 on any interface, on Linux as on
 * Windows). https:// and this computer itself are unaffected.
 */
function tailscaleRefusal(baseUrl, interfaces = os.networkInterfaces()) {
  const url = new URL(baseUrl);
  if (url.protocol !== 'http:' || !isTailscaleIpv4(url.hostname)) return null;
  const own = Object.values(interfaces || {}).flat()
    .some(entry => (entry?.family === 'IPv4' || entry?.family === 4) && isTailscaleIpv4(entry.address));
  return own ? null : 'Tailscale isn’t connected';
}

/**
 * A server address and token Finance will use: https:// anywhere, or plain
 * http:// only to this computer or a Tailscale address (both private links).
 * The address is the server's root: no path, query, fragment or credentials.
 */
function requireServer(baseUrl, token) {
  let url;
  try { url = new URL(String(baseUrl || '').trim()); }
  catch { throw new TypeError('That isn’t a server address'); }
  const privateHttp = url.protocol === 'http:' && (isTailscaleIpv4(url.hostname) || isLoopback(url.hostname));
  if (url.protocol !== 'https:' && !privateHttp) {
    throw new TypeError('Use an https:// address, or http:// only on Tailscale or this computer');
  }
  if (url.username || url.password) throw new TypeError('The address must not contain a user name or password');
  if (url.pathname !== '/' || url.search || url.hash) throw new TypeError('Use the server’s address without a path');
  const secret = String(token || '').trim();
  if (secret.length < 32 || !/^[\x21-\x7e]+$/.test(secret)) throw new TypeError('The token is too short or contains spaces');
  return { baseUrl: url.origin, token: secret };
}

/** `atmos-finance:` + base64url JSON { url, token }, as printed by the server's `pairing` command. */
function parsePairingCode(code) {
  const value = String(code || '').replace(/\s+/g, '');
  if (!value.startsWith(PAIRING_PREFIX)) throw new TypeError('A pairing code starts with atmos-finance:');
  let decoded;
  try { decoded = JSON.parse(Buffer.from(value.slice(PAIRING_PREFIX.length), 'base64url').toString('utf8')); }
  catch { throw new TypeError('That pairing code is damaged; copy it again'); }
  return requireServer(decoded?.url, decoded?.token);
}

function createPairingCode(baseUrl, token) {
  const server = requireServer(baseUrl, token);
  return PAIRING_PREFIX + Buffer.from(JSON.stringify({ url: server.baseUrl, token: server.token })).toString('base64url');
}

function requireVpsRoute(value, baseUrl) {
  const route = String(value || '');
  if (!route.startsWith('/v1/')) throw new TypeError('Unsupported portfolio VPS route');
  const url = new URL(route, baseUrl + '/');
  if (url.origin !== new URL(baseUrl).origin
      || !['/v1/portfolio', '/v1/history', '/v1/holdings-history'].includes(url.pathname)) {
    throw new TypeError('Unsupported portfolio VPS route');
  }
  return url;
}

/**
 * The saved connection. `legacyFile` is the plain portfolio-vps.json earlier
 * versions read; it is moved into the sealed file once and deleted.
 */
function createConnectionStore({ file, legacyFile, storage = safeStorage, fsImpl = fs }) {
  let cached = null;

  function write(server) {
    const json = JSON.stringify({ baseUrl: server.baseUrl, token: server.token });
    const canProtect = !!storage?.isEncryptionAvailable?.();
    const body = canProtect
      ? Buffer.concat([Buffer.from([PROTECTED]), storage.encryptString(json)])
      : Buffer.concat([Buffer.from([PLAIN]), Buffer.from(json, 'utf8')]);
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    fsImpl.writeFileSync(temporary, body, { mode: 0o600 });
    fsImpl.renameSync(temporary, file);
    cached = { ...server, protected: canProtect };
    return cached;
  }

  function readSealed() {
    let stored;
    try { stored = fsImpl.readFileSync(file); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    const json = stored[0] === PROTECTED ? storage.decryptString(stored.subarray(1))
      : stored[0] === PLAIN ? stored.subarray(1).toString('utf8')
      : null;
    if (json == null) throw new Error('connection file is not recognised');
    const saved = JSON.parse(json);
    const server = requireServer(saved.baseUrl, saved.token);
    // Secure storage became available since it was saved plainly: seal it now.
    if (stored[0] === PLAIN && storage?.isEncryptionAvailable?.()) return write(server);
    return { ...server, protected: stored[0] === PROTECTED };
  }

  function migrateLegacy() {
    let raw;
    try { raw = fsImpl.readFileSync(legacyFile, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    const legacy = JSON.parse(raw);
    const saved = write(requireServer(legacy.baseUrl, legacy.token));
    // Only remove the old file once the sealed copy reads back the same.
    const check = readSealed();
    if (check?.baseUrl === saved.baseUrl && check?.token === saved.token) fsImpl.rmSync(legacyFile, { force: true });
    return check;
  }

  return {
    /** { baseUrl, token, protected } or null. */
    get() {
      // "Nothing saved" isn't cached: a file put in place later is still found.
      if (cached) return cached;
      try { cached = readSealed() ?? migrateLegacy(); }
      catch (error) {
        console.warn('[finance] saved portfolio server is unreadable:', error.message);
        cached = null;
      }
      return cached;
    },
    save(server) { return write(requireServer(server.baseUrl, server.token)); },
    clear() {
      cached = null;
      fsImpl.rmSync(file, { force: true });
      fsImpl.rmSync(legacyFile, { force: true });
    },
  };
}

// The portfolio server is a small machine (the service is capped at a
// quarter of a CPU): a burst of requests from every Finance frame at once
// (the history in tiers, a coin's chart, the widgets) is sent a few at a
// time, each timed from when it's sent, so the ones waiting behind a slow
// answer don't time out with it.
const VPS_AT_ONCE = 3;
const VPS_TIMEOUT_MS = 20_000;
const VPS_SLOW_MS = 5_000;

/** run() a few at a time, in the order asked. */
function createRequestQueue(limit = VPS_AT_ONCE) {
  let active = 0;
  const waiting = [];
  const next = () => {
    if (active >= limit || !waiting.length) return;
    active++;
    const { run, resolve, reject } = waiting.shift();
    Promise.resolve().then(run).then(resolve, reject).finally(() => { active--; next(); });
  };
  return {
    run: fn => new Promise((resolve, reject) => { waiting.push({ run: fn, resolve, reject }); next(); }),
    get active() { return active; },
    get waiting() { return waiting.length; },
  };
}

/** Why a request got no answer, in plain words (Node's fetch puts the reason in error.cause). */
function describeNetworkError(error) {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return `no answer in ${VPS_TIMEOUT_MS / 1000} s`;
  const code = error?.cause?.code || error?.code || '';
  const reasons = {
    ENOTFOUND: 'its address didn’t resolve (DNS)',
    EAI_AGAIN: 'its address didn’t resolve (DNS)',
    ECONNREFUSED: 'it refused the connection (is the service running?)',
    ECONNRESET: 'the connection was reset',
    ETIMEDOUT: 'connecting timed out',
    UND_ERR_CONNECT_TIMEOUT: 'connecting timed out',
    EHOSTUNREACH: 'it can’t be reached (is Tailscale up?)',
    ENETUNREACH: 'it can’t be reached (no network)',
    UND_ERR_SOCKET: 'the connection dropped',
    UND_ERR_HEADERS_TIMEOUT: `no answer in ${VPS_TIMEOUT_MS / 1000} s`,
  };
  return reasons[code] || (code ? `${code}` : error?.message || 'unreachable');
}

/** Plain-language reason for a failed request. */
function describeFailure(status, error) {
  if (status === 401 || status === 403) return 'The server refused the token';
  if (status === 404) return 'That address doesn’t look like an Atmos portfolio server';
  if (status) return `The server answered with an error (HTTP ${status})`;
  return error?.name === 'TimeoutError' ? 'The server didn’t answer in time' : 'Couldn’t reach the server';
}

/** Ask a server who it is: /v1/info, or /v1/portfolio on servers from before /v1/info. */
async function probeServer(server, fetchImpl = fetch, interfaces = os.networkInterfaces()) {
  const refused = tailscaleRefusal(server.baseUrl, interfaces);
  if (refused) return { ok: false, error: refused };
  const request = route => fetchImpl(new URL(route, server.baseUrl + '/'), {
    headers: { Accept: 'application/json', Authorization: `Bearer ${server.token}` },
    signal: AbortSignal.timeout(12_000),
  });
  try {
    let response = await request('/v1/info');
    if (response.status === 404) {
      response = await request('/v1/portfolio');
      if (!response.ok) return { ok: false, error: describeFailure(response.status) };
      const portfolio = await response.json();
      return { ok: true, version: null, sources: (portfolio.sources || []).length, lastUpdate: portfolio.timestamp ?? null };
    }
    if (!response.ok) return { ok: false, error: describeFailure(response.status) };
    const info = await response.json();
    if (info?.name !== 'atmos-portfolio') return { ok: false, error: describeFailure(404) };
    return { ok: true, version: info.version ?? null, sources: Number(info.sources) || 0, lastUpdate: info.lastUpdate ?? null };
  } catch (error) {
    return { ok: false, error: describeFailure(0, error) };
  }
}

/** The server a renderer asked about: a pairing code, or an address and token. */
// ── The terminal greeting's summary ───────────────────────────────────────
// `atmos-control portfolio` (linux/atmos-control) prints the total from
// <userData>/finance/portfolio-summary.json: the engine frame sends it here
// (src/portfolio-summary.js) as { valueUsd, change24hPct, updatedAt } and
// nothing else is ever written to it. Plain text, yours alone (0600 in a
// 0700 folder), replaced whole (a temporary file renamed over it). Removed
// in private mode, when the server is disconnected or another is paired,
// and when Atmos quits.

const SUMMARY_KEYS = ['valueUsd', 'change24hPct', 'updatedAt'];
const SUMMARY_MAX_BYTES = 256;
const SUMMARY_MIN_INTERVAL_MS = 10_000;
const APP_PAGE = 'atmos-app://local/';

/**
 * Whether an IPC call comes from one of Finance's frames. Core lets only a
 * window of the Atmos page call, for the extension its bridge stamped
 * (invoke-authorizer.cjs; Finance shares no handler, so only Finance
 * itself), and says which frame (event.callerFrame). Checked again here:
 * a frame, still there, in a window at atmos-app://local/.
 */
function fromFinanceFrame(event) {
  const frame = event?.callerFrame;
  if (!frame || typeof frame.id !== 'string' || !frame.id || frame.isDestroyed?.() !== false) return false;
  const sender = event.sender;
  try {
    if (!sender || sender.isDestroyed?.()) return false;
    return String(event.senderFrame?.url || sender.getURL?.() || '').startsWith(APP_PAGE);
  } catch {
    return false;
  }
}

/** The summary as written, or a TypeError: exactly its three keys, plain finite numbers in range. */
function requireSummary(value) {
  let json;
  try { json = JSON.stringify(value); } catch { json = null; }
  if (typeof json !== 'string' || json.length > SUMMARY_MAX_BYTES) throw new TypeError('summary is too large');
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError('summary is not an object');
  const keys = Object.keys(value).sort();
  if (keys.join() !== [...SUMMARY_KEYS].sort().join()) throw new TypeError('summary has other keys');
  const { valueUsd, change24hPct, updatedAt } = value;
  if (typeof valueUsd !== 'number' || !Number.isFinite(valueUsd) || Math.abs(valueUsd) >= 1e15) throw new TypeError('valueUsd is not a number');
  if (change24hPct !== null && (typeof change24hPct !== 'number' || !Number.isFinite(change24hPct) || Math.abs(change24hPct) >= 1e6)) throw new TypeError('change24hPct is not a number');
  if (!Number.isInteger(updatedAt) || updatedAt <= 0 || updatedAt >= 1e14) throw new TypeError('updatedAt is not a time');
  // Cents and hundredths, so the file holds plain decimals (never an exponent).
  return { valueUsd: Math.round(valueUsd * 100) / 100, change24hPct: change24hPct === null ? null : Math.round(change24hPct * 100) / 100, updatedAt };
}

/**
 * The summary file: write(summary) at most once per `minIntervalMs` (a
 * later one waits, and only the newest is written), clear() at once.
 */
function createSummaryStore({ file, fsImpl = fs, now = Date.now, minIntervalMs = SUMMARY_MIN_INTERVAL_MS, timers = { setTimeout, clearTimeout } }) {
  let lastWrite = -Infinity;
  let waiting = null; // { summary, timer }

  function put(summary) {
    const dir = path.dirname(file);
    fsImpl.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fsImpl.chmodSync(dir, 0o700);
    const temporary = path.join(dir, `.${path.basename(file)}.${process.pid}.tmp`);
    try {
      fsImpl.writeFileSync(temporary, `${JSON.stringify(summary)}\n`, { mode: 0o600 });
      fsImpl.renameSync(temporary, file);
    } catch (error) {
      fsImpl.rmSync(temporary, { force: true });
      throw error;
    }
    lastWrite = now();
  }

  return {
    write(value) {
      const summary = requireSummary(value);
      const wait = lastWrite + minIntervalMs - now();
      if (wait <= 0 && !waiting) { put(summary); return 'written'; }
      if (waiting) { waiting.summary = summary; return 'waiting'; }
      waiting = { summary, timer: timers.setTimeout(() => {
        const { summary: newest } = waiting;
        waiting = null;
        try { put(newest); } catch (error) { console.warn('[finance] terminal summary not written:', error.code || error.message); }
      }, Math.max(0, wait)) };
      waiting.timer?.unref?.();
      return 'waiting';
    },
    clear() {
      if (waiting) { timers.clearTimeout(waiting.timer); waiting = null; }
      fsImpl.rmSync(file, { force: true });
    },
  };
}

function serverFromRequest(request = {}) {
  return request.code ? parsePairingCode(request.code) : requireServer(request.baseUrl, request.token);
}

module.exports = async function activate(context) {
  const { app } = context;
  const userData = app.getPath('userData');
  const connection = createConnectionStore({
    file: path.join(userData, 'finance', 'connection.bin'),
    legacyFile: path.join(userData, 'portfolio-vps.json'),
  });
  // Which pairing an answer came from: new on every Connect and Disconnect,
  // so frames drop what they kept from the server before (vps:status's id,
  // each vps:fetch answer's connection).
  let pairings = 0;
  const pairingId = () => `${Date.now().toString(36)}-${++pairings}`;
  let connectionId = pairingId();

  const summary = createSummaryStore({ file: path.join(userData, 'finance', 'portfolio-summary.json') });
  const clearSummary = () => {
    try { summary.clear(); } catch (error) { console.warn('[finance] terminal summary not removed:', error.code || error.message); }
  };
  context.handle('summary:write', (event, ...args) => {
    if (!fromFinanceFrame(event)) throw new Error('Not allowed');
    if (args.length !== 1) throw new TypeError('summary:write takes one summary');
    return summary.write(args[0]);
  });
  context.handle('summary:clear', event => {
    if (!fromFinanceFrame(event)) throw new Error('Not allowed');
    summary.clear();
    return 'cleared';
  });
  // Atmos quitting: the greeting shows no balance Finance isn't keeping current.
  app.once?.('will-quit', clearSummary);

  const networkCache = new Map();
  const networkPending = new Map();
  // Entries beyond the stale fallback window can never be served again.
  // Prune them opportunistically so variable GET URLs cannot make this
  // activation-scoped cache grow for the lifetime of the app.
  const pruneNetworkCache = now => {
    for (const [key, entry] of networkCache) {
      if (now - entry.savedAt >= NETWORK_STALE_MS) networkCache.delete(key);
    }
  };
  context.handle('network:fetch', async (_event, request = {}) => {
    const method = String(request.method || 'GET').toUpperCase();
    const url = new URL(String(request.url || ''));
    if (url.protocol !== 'https:' || !NETWORK_HOSTS.has(url.hostname)) {
      throw new TypeError('Network host is not allowed');
    }
    if (method !== 'GET') throw new TypeError('Network method is not allowed');

    const now = Date.now();
    pruneNetworkCache(now);
    const key = `${method} ${url.href}`;
    const cached = networkCache.get(key);
    if (method === 'GET' && cached && now - cached.savedAt < NETWORK_CACHE_MS) return cached.value;
    if (networkPending.has(key)) return networkPending.get(key);

    const pending = (async () => {
      try {
        const response = await fetch(url, {
          method,
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(12_000),
        });
        const value = {
          status: response.status,
          statusText: response.statusText,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        };
        if (method === 'GET' && response.ok) networkCache.set(key, { savedAt: Date.now(), value });
        if ((!response.ok || response.status === 429) && cached && Date.now() - cached.savedAt < NETWORK_STALE_MS) {
          return { ...cached.value, headers: { ...cached.value.headers, 'x-atmos-stale': '1' } };
        }
        return value;
      } catch (error) {
        if (cached && Date.now() - cached.savedAt < NETWORK_STALE_MS) {
          return { ...cached.value, headers: { ...cached.value.headers, 'x-atmos-stale': '1' } };
        }
        return { status: 502, statusText: 'Upstream request failed', headers: {}, body: JSON.stringify({ error: error.message }) };
      } finally {
        networkPending.delete(key);
      }
    })();
    networkPending.set(key, pending);
    return pending;
  });

  /** { configured, address?, protected? } — never the token. */
  context.handle('vps:status', () => {
    const server = connection.get();
    return server ? { configured: true, address: server.baseUrl, protected: server.protected, id: connectionId } : { configured: false };
  });

  /** Check a server without saving it. */
  context.handle('vps:test', async (_event, request) => {
    let server;
    try { server = serverFromRequest(request); }
    catch (error) { return { ok: false, error: error.message }; }
    return { ...(await probeServer(server)), address: server.baseUrl };
  });

  /** Check a server, then save it if it answers. */
  context.handle('vps:connect', async (_event, request) => {
    let server;
    try { server = serverFromRequest(request); }
    catch (error) { return { ok: false, error: error.message }; }
    const result = await probeServer(server);
    if (!result.ok) return { ...result, address: server.baseUrl };
    const saved = connection.save(server);
    connectionId = pairingId();
    clearSummary(); // the last server's figures
    return { ...result, address: saved.baseUrl, protected: saved.protected };
  });

  context.handle('vps:disconnect', () => {
    connection.clear();
    clearSummary();
    connectionId = pairingId();
    return { configured: false };
  });

  const vpsQueue = createRequestQueue();
  context.handle('vps:fetch', async (_event, route) => {
    let url;
    try {
      const server = connection.get();
      if (!server) return { ok: false, status: 0, body: '', configured: false, error: 'No portfolio server is set up' };
      const asked = connectionId;
      url = requireVpsRoute(route, server.baseUrl);
      return await vpsQueue.run(async () => {
        // Checked as it's sent, not as it's queued: Tailscale may go down in between.
        const refused = tailscaleRefusal(server.baseUrl);
        if (refused) return { ok: false, status: 0, body: '', error: refused };
        const started = Date.now();
        try {
          const response = await fetch(url, {
            headers: { Accept: 'application/json', Authorization: `Bearer ${server.token}` },
            signal: AbortSignal.timeout(VPS_TIMEOUT_MS),
          });
          const body = await response.text();
          const ms = Date.now() - started;
          // Only the path: the query names your holdings.
          if (ms >= VPS_SLOW_MS) console.warn(`[finance] the portfolio server took ${(ms / 1000).toFixed(1)} s for ${url.pathname} (${Math.round(body.length / 1024)} KB)`);
          return { ok: response.ok, status: response.status, body, connection: asked };
        } catch (error) {
          const reason = describeNetworkError(error);
          console.warn(`[finance] no answer from the portfolio server for ${url.pathname} after ${((Date.now() - started) / 1000).toFixed(1)} s: ${reason}`);
          return { ok: false, status: 0, body: '', error: reason };
        }
      });
    } catch (error) {
      return { ok: false, status: 0, body: '', error: error.message };
    }
  });
};

module.exports.isTailscaleIpv4 = isTailscaleIpv4;
module.exports.tailscaleRefusal = tailscaleRefusal;
module.exports.requireServer = requireServer;
module.exports.requireVpsRoute = requireVpsRoute;
module.exports.parsePairingCode = parsePairingCode;
module.exports.createPairingCode = createPairingCode;
module.exports.createConnectionStore = createConnectionStore;
module.exports.probeServer = probeServer;
module.exports.createRequestQueue = createRequestQueue;
module.exports.describeNetworkError = describeNetworkError;
module.exports.fromFinanceFrame = fromFinanceFrame;
module.exports.requireSummary = requireSummary;
module.exports.createSummaryStore = createSummaryStore;
