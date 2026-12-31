/**
 * The Location hub as the windows other than the desktop's see it
 * (location-hub.js, which the desktop window has): reads go there through
 * the relay (frame-relay.js), and its changes come back as pushes, for the
 * frames following it here.
 */
export function createLocationClient({ request, onPush }) {
  const watchers = new Set();
  onPush('hub:location', value => {
    for (const fn of [...watchers]) {
      try { fn(value); } catch (error) { console.error('[location] watcher failed:', error); }
    }
  });
  return {
    /** The location; null if the hub can't be reached. `caller`: the plugin reading it. */
    get: caller => request('hub', caller, 'hub:location', { op: 'get', args: null }).catch(() => null),
    subscribe(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
  };
}
