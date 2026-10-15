import { atmos, SELF, invokeFinance as invoke } from './host/frame.js';
import { excludedGroupKeys, excludedHoldingKeys, excludedSourceIds, historyScopeKey } from './portfolio-scope.js';

const HISTORY_TIERS = [
  { resolution: '1d', from: 0, until: 365 * 24 * 60 * 60_000 },
  { resolution: '1h', until: 30 * 24 * 60 * 60_000 },
  { resolution: '5m', until: 2 * 24 * 60 * 60_000 },
  { resolution: 'raw', until: 0 },
];

async function fetchJson(route) {
  return (await fetchAnswer(route)).data;
}

/** { data, connection }: the answer, and the pairing that gave it (main.cjs's id). */
async function fetchAnswer(route) {
  const result = await invoke('vps:fetch', route);
  // "VPS unavailable: no answer in 20 s", "…: its address didn't resolve (DNS)".
  if (!result?.ok) {
    const error = new Error(result?.status ? `VPS HTTP ${result.status}` : `VPS unavailable${result?.error ? `: ${result.error}` : ''}`);
    // No server paired yet: nothing went wrong, there's just nothing to read.
    if (result?.configured === false) error.unconfigured = true;
    throw error;
  }
  try { return { data: JSON.parse(result.body), connection: result.connection ?? null }; }
  catch { throw new Error('VPS returned invalid data'); }
}

/** { configured, address?, protected?, id? } from main.cjs (id: this pairing's). The token never leaves the main process. */
export async function getConnection() {
  return (await invoke('vps:status')) || { configured: false };
}

/** request: { code } (a pairing code) or { baseUrl, token }. */
export const testServer = request => invoke('vps:test', request);
export const connectServer = request => invoke('vps:connect', request);
export const disconnectServer = () => invoke('vps:disconnect');
/** Ask the engine frame to re-read the saved connection and restart. */
export const requestEngineReconnect = () => atmos.call(SELF, 'reconnect');

// Re-read this much before the newest point on each refresh, in case a
// sample reached the server late.
const RECENT_OVERLAP_MS = 10 * 60_000;
// Further behind than this (the computer slept, say), reload the whole history.
const RECENT_MAX_SPAN_MS = 24 * 60 * 60_000;
// And this long after the last full load, so older samples settle into the
// coarser tiers and whatever the server corrected shows up. Views are still
// sent only what differs.
const FULL_RELOAD_MS = 6 * 60 * 60_000;

/** `to` null: up to the server's newest sample, whatever the two clocks say. */
function historyRoute(from, to, resolution, exclusions, excludedSources, excludedGroups) {
  const params = new URLSearchParams({ from: String(from), ...(to === null ? {} : { to: String(to) }), resolution });
  for (const key of exclusions) params.append('exclude', key);
  for (const sourceId of excludedSources) params.append('excludeSource', sourceId);
  for (const key of excludedGroups) params.append('excludeGroup', key);
  return `/v1/history?${params}`;
}

/** Points as Finance keeps them, one per timestamp, oldest first. */
function historyPoints(batches) {
  const byTime = new Map();
  for (const batch of batches) {
    for (const point of batch.points || []) {
      const timestamp = Number(point.t);
      const value = Number(point.v);
      if (Number.isFinite(timestamp) && Number.isFinite(value)) {
        byTime.set(timestamp, {
          t: timestamp,
          value,
          spot: point.spot != null && Number.isFinite(Number(point.spot)) ? Number(point.spot) : null,
          perp: point.perp != null && Number.isFinite(Number(point.perp)) ? Number(point.perp) : null,
          currency: point.currency || 'USD',
          errorCount: Math.max(0, Number(point.errorCount) || 0),
          // Present on every point once the VPS backend tracks cash/invested
          // history (added alongside per-symbol quantity/price tracking).
          // Older backend versions simply won't send these, and callers that
          // don't know about them keep working unchanged.
          invested: Number.isFinite(Number(point.invested)) ? Number(point.invested) : null,
          cash: Number.isFinite(Number(point.cash)) ? Number(point.cash) : null,
          investedRatio: Number.isFinite(Number(point.investedRatio)) ? Number(point.investedRatio) : null,
          cashRatio: Number.isFinite(Number(point.cashRatio)) ? Number(point.cashRatio) : null,
        });
      }
    }
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

/** The whole history, coarser the older it is. */
async function loadHistory(exclusions = excludedHoldingKeys(), excludedSources = excludedSourceIds(), excludedGroups = excludedGroupKeys(), now = Date.now()) {
  const boundaries = [
    0,
    now - HISTORY_TIERS[0].until,
    now - HISTORY_TIERS[1].until,
    now - HISTORY_TIERS[2].until,
    now,
  ];
  const batches = await Promise.all(HISTORY_TIERS.map((tier, index) => {
    const from = Math.max(0, boundaries[index]);
    const to = Math.max(from, boundaries[index + 1] - (index < HISTORY_TIERS.length - 1 ? 1 : 0));
    return fetchJson(historyRoute(from, to, tier.resolution, exclusions, excludedSources, excludedGroups));
  }));
  return historyPoints(batches);
}

/** Every sample from `from` on. `truncated` when the server held some back. */
async function loadRecentHistory(from, exclusions, excludedSources, excludedGroups) {
  const batch = await fetchJson(historyRoute(from, null, 'raw', exclusions, excludedSources, excludedGroups));
  return { points: historyPoints([batch]), truncated: batch.truncated === true };
}

/**
 * The value of some of your holdings over time (one coin's, for its chart):
 * the total less the total without them, which the server works out as it
 * does when they're hidden. Both are read for the same times, so they line
 * up point for point. In the portfolio's scope: what's hidden stays out.
 * `keys` are scope keys ("source|holding"); grouped holdings can't be left
 * out on their own, so they're never counted here. With `from`, only the
 * samples from then on (`truncated` when the server held some back).
 *
 * @returns {Promise<{ points: Array<{t: number, value: number, currency: string}>, truncated: boolean }>}
 */
export async function loadHoldingsValueHistory(keys, { from = null } = {}) {
  const exclusions = excludedHoldingKeys();
  const excludedSources = excludedSourceIds();
  const excludedGroups = excludedGroupKeys();
  const without = [...new Set([...exclusions, ...keys])];
  const now = Date.now();
  const read = list => (from === null
    ? loadHistory(list, excludedSources, excludedGroups, now).then(points => ({ points, truncated: false }))
    : loadRecentHistory(from, list, excludedSources, excludedGroups));
  const [all, less] = await Promise.all([read(exclusions), read(without)]);
  const lessAt = new Map(less.points.map(point => [point.t, point.value]));
  return {
    points: all.points.filter(point => lessAt.has(point.t))
      .map(point => ({ t: point.t, value: Math.max(0, point.value - lessAt.get(point.t)), currency: point.currency })),
    truncated: all.truncated || less.truncated,
  };
}

/**
 * Point-in-time holdings: quantity, price and value per symbol per source,
 * across a time range. Backed by the VPS's /v1/holdings-history, which
 * retains every poll rather than only the latest snapshot. Call this on
 * demand (e.g. when a chart/table actually needs a historical breakdown) --
 * it is intentionally not part of the 60s refresh loops below, since most
 * of the time nothing is asking for history.
 *
 * @param {{from?: number, to?: number, source?: string, symbol?: string}} options
 * @returns {Promise<Array<{ts_ms: number, source_id: string, symbol: string, kind: string, quantity: number, price: number, value: number, currency: string}>>}
 */
export async function fetchHoldingsHistory({ from, to, source, symbol } = {}) {
  return (await fetchHoldingsPage({ from, to, source, symbol })).points;
}

/**
 * fetchHoldingsHistory with what the server says of its answer: at most so
 * many rows, the oldest polls first or (order 'desc') the newest, whole
 * polls only, `truncated` when more were left out. `polls` are the times of
 * every poll the page covers, so one with no rows held nothing. `order` is
 * what the server did: one from 0.9.1 or before sends the oldest first,
 * whatever was asked, may cut its last poll and names no polls (null).
 * `connection` is the pairing that answered (vps:status's id).
 *
 * @returns {Promise<{ points: Array, polls: number[] | null, truncated: boolean, order: 'asc' | 'desc', connection: string | null }>}
 */
export async function fetchHoldingsPage({ from, to, source, symbol, order } = {}) {
  const params = new URLSearchParams();
  if (Number.isFinite(from)) params.set('from', String(Math.trunc(from)));
  if (Number.isFinite(to)) params.set('to', String(Math.trunc(to)));
  if (source) params.set('source', String(source));
  if (symbol) params.set('symbol', String(symbol));
  if (order === 'desc') params.set('order', 'desc');
  const query = params.toString();
  const { data, connection } = await fetchAnswer(`/v1/holdings-history${query ? `?${query}` : ''}`);
  return {
    connection,
    points: Array.isArray(data.points) ? data.points : [],
    polls: Array.isArray(data.polls) ? data.polls : null,
    truncated: data.truncated === true,
    order: data.order === 'desc' ? 'desc' : 'asc',
  };
}

/**
 * Engine: read the portfolio every minute, and the history: in full at the
 * start, whenever what the portfolio includes changes, and every six hours
 * (setHistory), otherwise only the newest samples (mergeHistory(from,
 * points): replace everything at or after `from` with `points`).
 */
export async function startVpsPortfolio(context, { publish, remove, setStatus, setHistory, mergeHistory }) {
  const remoteIds = new Set();
  let pending = null;
  let historyPending = null;
  let historyPendingScope = '';

  let stopped = false;
  const refresh = () => {
    if (stopped) return Promise.resolve();
    if (pending) return pending;
    pending = fetchJson('/v1/portfolio').then(data => {
      if (stopped) return;
      const holdingsBySource = new Map();
      for (const holding of data.holdings || []) {
        const id = String(holding.source_id || '');
        if (!id) continue;
        const list = holdingsBySource.get(id) || [];
        list.push({
          id: holding.holding_id || `${holding.symbol}:${holding.kind}`,
          symbol: holding.symbol,
          value: Number(holding.value) || 0,
          kind: holding.kind === 'cash' ? 'cash' : 'invested',
          currency: holding.currency || 'USD',
          // Units held and the price used to value them, kept separate so a
          // later change can be attributed to a price move vs an actual
          // change in units (a deposit, withdrawal, or swap) -- not present
          // from older backend versions, in which case both stay null.
          quantity: Number.isFinite(Number(holding.quantity)) ? Number(holding.quantity) : null,
          price: Number.isFinite(Number(holding.price)) ? Number(holding.price) : null,
          // Opaque per-holding extras (funding rate, leverage, liquidation
          // price, ...) a specific collector attaches for its own UI to
          // read back -- this plugin's generic paths (composition, daily
          // attribution) never look at it, only src/totals.js's
          // getFuturesPositions() does. Absent from older backend versions
          // and from any holding that simply has nothing extra to report.
          meta: (holding.meta && typeof holding.meta === 'object') ? holding.meta : null,
        });
        holdingsBySource.set(id, list);
      }

      const nextIds = new Set();
      for (const source of data.sources || []) {
        const id = String(source.source_id || '');
        if (!id) continue;
        nextIds.add(id);
        const errors = Math.max(0, Number(source.error_count) || 0);
        publish(id, {
          label: source.label || id,
          value: Number(source.value) || 0,
          currency: source.currency || data.currency || 'USD',
          holdings: holdingsBySource.get(id) || [],
          spot: source.spot, perp: source.perp,
          lastUpdate: Number(source.updated_at_ms) || Number(data.timestamp) || Date.now(),
          errorCount: errors,
          stale: errors > 0,
          // What failed in its last read, and when its values were last read
          // in full (server 0.11; before, [] and null).
          failed: Array.isArray(source.failed) ? source.failed.map(String) : [],
          confirmedAt: Number(source.confirmed_at_ms) || null,
        });
        setStatus(id, errors > 0 ? 'partial' : 'ok');
      }
      for (const id of remoteIds) if (!nextIds.has(id)) remove(id);
      remoteIds.clear();
      for (const id of nextIds) remoteIds.add(id);
    }).catch(error => {
      for (const id of remoteIds) setStatus(id, 'error');
      console.warn('[portfolio-vps] refresh failed:', error.message);
    }).finally(() => { pending = null; });
    return pending;
  };

  // What the history the engine has covers: { scope, lastT, fullAt } (lastT null: it is empty).
  let loaded = null;
  const refreshHistory = () => {
    const exclusions = excludedHoldingKeys();
    const excludedSources = excludedSourceIds();
    const excludedGroups = excludedGroupKeys();
    const scope = historyScopeKey();
    if (historyPending) {
      if (historyPendingScope === scope) return historyPending;
      return historyPending.then(() => refreshHistory());
    }
    historyPendingScope = scope;
    // Only the newest samples, when the history is for this scope and recent
    // enough; otherwise all of it (an empty history costs nothing to reload).
    const startedAt = Date.now();
    const recentFrom = loaded?.scope === scope && loaded.lastT !== null && startedAt - loaded.fullAt < FULL_RELOAD_MS
      ? Math.max(0, loaded.lastT - RECENT_OVERLAP_MS)
      : null;
    let reloadInFull = false;
    const load = recentFrom !== null && startedAt - recentFrom < RECENT_MAX_SPAN_MS
      ? loadRecentHistory(recentFrom, exclusions, excludedSources, excludedGroups).then(({ points, truncated }) => {
        if (stopped) return;
        if (truncated) { loaded = null; reloadInFull = true; return; }
        mergeHistory(recentFrom, points);
        loaded = { ...loaded, lastT: points.at(-1)?.t ?? loaded.lastT };
      })
      : loadHistory(exclusions, excludedSources, excludedGroups).then(points => {
        if (stopped) return;
        setHistory(points);
        loaded = { scope, lastT: points.at(-1)?.t ?? null, fullAt: startedAt };
      });
    historyPending = load
      .catch(error => console.warn('[portfolio-vps] history load failed:', error.message))
      .finally(() => { historyPending = null; historyPendingScope = ''; });
    return historyPending.then(() => (reloadInFull ? refreshHistory() : undefined));
  };

  await Promise.allSettled([refreshHistory(), refresh()]);
  // Refresh the history independently so a transient launch failure cannot
  // leave the desktop chart empty until the next app restart, and so VPS
  // samples continue to arrive in an open chart. After the first load, a
  // refresh reads only the newest samples.
  const timers = [setInterval(refresh, 60_000), setInterval(refreshHistory, 60_000)];
  // stop(): the user disconnected or switched servers.
  const stop = () => { stopped = true; timers.forEach(clearInterval); };
  context?.onCleanup?.(stop);
  return { ids: remoteIds, refresh, refreshHistory, stop };
}
