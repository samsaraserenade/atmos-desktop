/**
 * Checking the sources again when a check didn't reach one (main.js
 * _checkForUpdates). Atmos checks 5 s after it starts, then twice a day; at
 * login the network may not be up yet, and then Settings said "Couldn't
 * check" for 12 hours (10 October 2026). Now a check that didn't reach a
 * source that names Atmos versions is tried again a few times, less and less
 * often (1, 2, 5 and 15 minutes after), and at once when the network comes
 * up (in the Atmos session on Linux: NetworkManager says so, through the
 * tray's `nmcli monitor`, main.js _watchNetwork). One that reaches a source
 * starts the count again.
 */
'use strict';

const RETRY_DELAYS_MS = Object.freeze([60 * 1000, 2 * 60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000]);
// The network comes up in steps (a link, then an address, then DNS): one check, a moment after.
const NETWORK_SETTLE_MS = 3000;

/**
 * check(): runs a check (main.js _checkForUpdates, which reports back with
 * afterCheck). Returns { afterCheck(reached), network(state), stop() }.
 */
function createUpdateRetry({ check, setTimer = setTimeout, clearTimer = clearTimeout, delays = RETRY_DELAYS_MS, settleMs = NETWORK_SETTLE_MS }) {
  let failures = 0;      // checks in a row that reached nothing
  let reached = null;    // the last check's answer: null before the first
  let timer = null;
  let lastNetwork = null;
  let stopped = false;

  const later = (ms) => {
    if (timer) clearTimer(timer);
    timer = setTimer(() => { timer = null; if (!stopped) check(); }, ms);
  };

  return {
    /** A check finished: `ok` whether it reached a source that names Atmos versions. */
    afterCheck(ok) {
      if (stopped) return;
      reached = ok === true;
      if (reached) {
        failures = 0;
        if (timer) { clearTimer(timer); timer = null; }
        return;
      }
      if (failures < delays.length) later(delays[failures]);
      failures += 1;
    },
    /** The network's state as the tray reads it ('connected', 'connecting', 'disconnected', 'unknown'). */
    network(state) {
      if (stopped) return;
      const was = lastNetwork;
      lastNetwork = state;
      // Connected again (or at last), with the last check having failed: try now, and a few more times after.
      if (state === 'connected' && was !== 'connected' && reached === false) {
        failures = 0;
        later(settleMs);
      }
    },
    stop() {
      stopped = true;
      if (timer) clearTimer(timer);
      timer = null;
    },
  };
}

module.exports = { createUpdateRetry, RETRY_DELAYS_MS, NETWORK_SETTLE_MS };
