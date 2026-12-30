/**
 * The Location hub as the desktop window sees it while the hub lives in the
 * background window: the same calls as
 * location-hub.js's, through the relay (frame-relay.js). Reads go there;
 * what the Location service publishes goes there, and is kept here, so a
 * background window started again (after a crash) is told it again; the
 * hub's changes come back as pushes, for the frames following it here.
 */
export function createLocationClient({ running, request, onPush }) {
  const watchers = new Set();
  let published;          // what the Location service last said (undefined: nothing yet)
  const send = (op, caller, args) => request('hub', caller, 'hub:location', { op, args });

  onPush('hub:location', value => {
    for (const fn of [...watchers]) {
      try { fn(value); } catch (error) { console.error('[location] watcher failed:', error); }
    }
  });
  onPush('host:ready', () => {
    if (published !== undefined) void send('publish', 'service:location', { value: published }).catch(() => {});
  });

  return {
    /** The location, as the hub has it; null if it can't be reached. `caller`: the extension reading it. */
    get: (caller = 'service:location') => send('get', caller, { running: running() }).catch(() => null),
    publish(value) {
      published = value ?? null;
      return send('publish', 'service:location', { value: published }).catch(() => null);
    },
    subscribe(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    forget() {
      published = undefined;
      void send('forget', 'service:location', null).catch(() => {});
    },
  };
}
