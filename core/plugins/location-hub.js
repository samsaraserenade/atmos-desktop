/**
 * The user's location, on its way from the Location service to the
 * plugins that read it (atmos.location, "invokes": ["service:location"]).
 *
 * Location is a plugin (services/location): its Settings page sets the place,
 * kept in its atmos.state. This reads it there, checked, for readers, who need
 * only their declared permission, and tells those following it when it
 * changes. Nothing of Location's runs for that, and nothing here is saved.
 */

const MAX_LABEL = 100;

/** { lat, lon, label, mode }, or null: what a reader may know of the location. */
export function cleanLocation(value) {
  if (!value || typeof value !== 'object') return null;
  const { lat, lon } = value;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const label = typeof value.label === 'string'
    ? value.label.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL) || null
    : null;
  return { lat, lon, label, mode: value.mode === 'manual' ? 'manual' : 'auto' };
}

/** `read()`: the place Location keeps now (null: none, or Location isn't on). */
export function createLocationHub({ read }) {
  let told = 'null';
  const watchers = new Set();
  const now = async () => cleanLocation(await read());
  return {
    get: now,
    /** What Location keeps may have changed: those following hear it if it did. */
    async changed() {
      const value = await now(), json = JSON.stringify(value);
      if (json === told) return;
      told = json;
      for (const fn of [...watchers]) {
        try { fn(value && { ...value }); } catch (error) { console.error('[location] watcher failed:', error); }
      }
    },
    /** fn(location) on every change. Returns the unsubscribe. */
    subscribe(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
  };
}
