/**
 * Checking the sources again when a check didn't reach one (main.js
 * _checkForUpdates). Atmos checks 5 s after it starts, then twice a day; at
 * login the network may not be up yet, and then Settings said "Couldn't
 * check" for 12 hours (10 October 2026). Now a check that didn't reach a
 * source that names Atmos versions is tried again a few times, less and less
 * often (1, 2, 5 and 15 minutes after), then hourly (main.js). One that
 * reaches a source starts the count again.
 */
'use strict';

const RETRY_DELAYS_MS = Object.freeze([60 * 1000, 2 * 60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000]);

/**
 * check(): runs a check (main.js _checkForUpdates, which reports back with
 * afterCheck). Returns { afterCheck(reached), stop() }.
 */
function createUpdateRetry({ check, setTimer = setTimeout, clearTimer = clearTimeout, delays = RETRY_DELAYS_MS }) {
  let failures = 0;      // checks in a row that reached nothing
  let timer = null;
  let stopped = false;

  const later = (ms) => {
    if (timer) clearTimer(timer);
    timer = setTimer(() => { timer = null; if (!stopped) check(); }, ms);
  };

  return {
    /** A check finished: `ok` whether it reached a source that names Atmos versions. */
    afterCheck(ok) {
      if (stopped) return;
      if (ok === true) {
        failures = 0;
        if (timer) { clearTimer(timer); timer = null; }
        return;
      }
      if (failures < delays.length) later(delays[failures]);
      failures += 1;
    },
    /** The network's state as the tray reads it ('connected', 'connecting', 'disconnected', 'unknown'). */
    stop() {
      stopped = true;
      if (timer) clearTimer(timer);
      timer = null;
    },
  };
}

module.exports = { createUpdateRetry, RETRY_DELAYS_MS };
