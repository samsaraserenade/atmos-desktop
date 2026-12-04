'use strict';
/**
 * Each window's picture for Alt+Tab and the workspaces (js/shell/switcher.js), as
 * Windows shows them (11 Nov: "closer to windows … where it shows the actual
 * window"). grim takes one window by Hyprland's id for it (stableId, which
 * ext-foreign-toplevel-list gives it: grim -T), whole and alone, whatever is
 * over it, as a JPEG at full size: about 40 ms, in its own process. grim's
 * own scaling (-s) took 140, so it's shrunk where it's drawn instead
 * (createImageBitmap, off the page's thread), and never here, where a
 * nativeImage resize would hold up the main process mid Alt+Tab.
 *
 * The last picture of each window is kept, so the switcher opens with them
 * at once and each is replaced as its new one comes. A window gone from the
 * list is forgotten. One opening at a time: what was asked for an earlier
 * one is no longer told once it's closed.
 */
const { spawn: spawnChild } = require('child_process');

const STABLE_ID = /^[0-9a-f]{1,16}$/i;
const MAX_BYTES = 32 * 1024 * 1024;
const TIMEOUT_MS = 800;

/** One window's JPEG (a Buffer), or null: not there, not drawn in time, grim missing. */
function grimCapture(stableId, { spawn = spawnChild, timeoutMs = TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  return new Promise(resolve => {
    if (!STABLE_ID.test(String(stableId))) { resolve(null); return; }
    let child;
    try { child = spawn('/usr/bin/grim', ['-T', String(stableId), '-t', 'jpeg', '-q', '85', '-'], { stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { resolve(null); return; }
    const parts = [];
    let size = 0;
    let done = false;
    const finish = value => { if (done) return; done = true; clearTimer(timer); resolve(value); };
    const stop = () => { try { child.kill('SIGKILL'); } catch { /* gone */ } finish(null); };
    // A window that isn't drawn (minimised, its workspace away) may never give a frame.
    const timer = setTimer(stop, timeoutMs);
    child.stdout?.on('data', chunk => { size += chunk.length; if (size > MAX_BYTES) stop(); else parts.push(chunk); });
    child.on('error', () => finish(null));
    child.on('close', code => finish(code === 0 && size > 0 ? Buffer.concat(parts) : null));
  });
}

/**
 * `open(ids, tell)`: an opening's entries, each a window's stableId or null
 * (an entry with no window of its own). `tell(index, jpeg)` is called with
 * each kept picture at once, then with each new one as it comes, while this
 * opening lasts. `close()` ends it.
 */
function createWindowPreviews({ capture = grimCapture, concurrency = 4 } = {}) {
  const kept = new Map(); // stableId → its last JPEG
  let opening = 0;
  return {
    open(ids, tell) {
      const mine = ++opening;
      const listed = ids.map(id => (typeof id === 'string' && STABLE_ID.test(id) ? id : null));
      const live = new Set(listed.filter(Boolean));
      for (const id of [...kept.keys()]) if (!live.has(id)) kept.delete(id);
      listed.forEach((id, index) => { if (id && kept.has(id)) tell(index, kept.get(id)); });
      const queue = listed.flatMap((id, index) => (id ? [[id, index]] : []));
      let next = 0;
      const work = async () => {
        while (next < queue.length && mine === opening) {
          const [id, index] = queue[next++];
          let jpeg = null;
          try { jpeg = await capture(id); } catch { jpeg = null; }
          if (!jpeg) continue;
          kept.set(id, jpeg);
          if (mine === opening) tell(index, jpeg);
        }
      };
      for (let at = 0; at < Math.min(concurrency, queue.length); at++) void work();
      return mine;
    },
    close() { opening++; },
    kept: () => kept.size,
  };
}

module.exports = { grimCapture, createWindowPreviews, STABLE_ID };
