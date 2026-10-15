'use strict';
/**
 * Atmos Files' watching (docs/ATMOS_FILES.md, Phase 0): one folder per
 * open tab, not its subfolders (inotify through fs.watch). What changes is
 * gathered for DEBOUNCE_MS and said once: the names that changed, or `all`
 * (too many at once, or the watch was lost: the tab lists again).
 *
 * When inotify can't watch (out of watches: ENOSPC; a file system without
 * it), the folder's own modification time is checked every POLL_MS instead.
 * Network and FUSE drives that don't tell inotify are checked again when
 * the window is focused (the window asks: files:refresh).
 */
const { fsPath, fromBuffer } = require('./files-paths.cjs');

const DEBOUNCE_MS = 150;
const POLL_MS = 2000;
const MAX_NAMES = 500; // more changed at once: list again

/**
 * createWatch({ fs, setTimer, clearTimer }).watch(dir, onChange):
 * onChange({ names } | { all: true }); returns { close() }. `dir` a byte string.
 */
function createWatch({ fs, setTimer = setTimeout, clearTimer = clearTimeout }) {
  return {
    watch(dir, onChange) {
      let closed = false, timer = null, names = new Set(), all = false;
      let watcher = null, poller = null, lastMtime = null;
      const flush = () => {
        timer = null;
        if (closed) return;
        const change = all || names.size > MAX_NAMES ? { all: true } : { names: [...names] };
        names = new Set();
        all = false;
        onChange(change);
      };
      const changed = name => {
        if (closed) return;
        if (name === null) all = true; else names.add(name);
        if (!timer) timer = setTimer(flush, DEBOUNCE_MS);
      };
      const poll = () => {
        poller = null;
        if (closed) return;
        fs.stat(fsPath(dir), (error, stat) => {
          if (closed) return;
          const mtime = error ? null : stat.mtimeMs;
          if (lastMtime !== null && mtime !== lastMtime) changed(null);
          lastMtime = mtime;
          poller = setTimer(poll, POLL_MS);
        });
      };
      const startPolling = () => {
        try { watcher?.close(); } catch { /* gone */ }
        watcher = null;
        if (!poller && !closed) poll();
      };
      try {
        watcher = fs.watch(fsPath(dir), { persistent: false, encoding: 'buffer' }, (_event, name) => changed(name ? fromBuffer(name) : null));
        watcher.on('error', () => { changed(null); startPolling(); });
      } catch {
        startPolling();
      }
      return {
        polling: () => !!poller || (!watcher && !closed),
        close() {
          closed = true;
          try { watcher?.close(); } catch { /* gone */ }
          if (timer) clearTimer(timer);
          if (poller) clearTimer(poller);
        },
      };
    },
  };
}

module.exports = { DEBOUNCE_MS, POLL_MS, MAX_NAMES, createWatch };
