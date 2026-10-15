/**
 * The portfolio's summary for the terminal greeting (`atmos-control
 * portfolio`, linux/atmos-control): the total in US dollars, its change over
 * 24 hours, and when the server last updated the figures. Nothing else: no
 * sources, holdings, addresses or server. The engine works it out with each
 * publish (src/host/mirror.js) and main.cjs writes it to
 * <userData>/finance/portfolio-summary.json; private mode ("Hide balances")
 * removes it. Pure, so tests/portfolio-summary.test.cjs runs it alone.
 */

const DAY_MS = 24 * 60 * 60_000;

/**
 * The change over 24 hours, in percent, by the Balance widget's DAY rule
 * (balance.js _periodChange): the newest point against the newest one at
 * or before a day earlier. `history` is the server's [{ t, value, currency }],
 * oldest first; `toGbp(value, currency)` converts when the two points'
 * currencies differ. null without a day of history or with a zero baseline.
 */
export function change24h(history, toGbp = null) {
  if (!Array.isArray(history) || history.length < 2) return null;
  const last = history[history.length - 1];
  if (!Number.isFinite(last?.t) || !Number.isFinite(last?.value)) return null;
  let index = -1;
  for (let lo = 0, hi = history.length - 1; lo <= hi;) {
    const mid = (lo + hi) >> 1;
    if (history[mid].t <= last.t - DAY_MS) { index = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const baseline = history[index];
  if (!baseline || !Number.isFinite(baseline.value)) return null;
  let [from, to] = [baseline.value, last.value];
  if ((baseline.currency || 'USD') !== (last.currency || 'USD')) {
    if (typeof toGbp !== 'function') return null;
    [from, to] = [toGbp(from, baseline.currency || 'USD'), toGbp(to, last.currency || 'USD')];
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  }
  return from ? ((to - from) / Math.abs(from)) * 100 : null;
}

/**
 * What the greeting should have:
 *   { state: 'hide' }   private mode, or no server: the file is removed
 *   { state: 'wait' }   still loading, or no rates yet: the file is left as it is
 *   { state: 'show', summary: { valueUsd, change24hPct, updatedAt } }
 *
 * `total` is totals.js getTotal(); `toUsd(gbp)` converts its total;
 * `lastUpdates` are the portfolios' lastUpdate times (ms).
 */
export function portfolioSummary({ privateMode, connected, total, toUsd, lastUpdates, history, toGbp }) {
  if (privateMode || !connected) return { state: 'hide' };
  if (!total?.ready || !(total.liveCount > 0) || total.pendingCount > 0) return { state: 'wait' };
  const valueUsd = typeof toUsd === 'function' ? toUsd(total.gbp) : NaN;
  const updatedAt = Math.max(...(lastUpdates || []).map(Number).filter(Number.isFinite));
  if (!Number.isFinite(valueUsd) || Math.abs(valueUsd) >= 1e15 || !Number.isFinite(updatedAt)) return { state: 'wait' };
  const change = change24h(history, toGbp);
  return {
    state: 'show',
    summary: {
      // Cents and hundredths: plain decimals in JSON, never an exponent.
      valueUsd: Math.round(valueUsd * 100) / 100,
      change24hPct: Number.isFinite(change) && Math.abs(change) < 1e6 ? Math.round(change * 100) / 100 : null,
      updatedAt: Math.round(updatedAt),
    },
  };
}
