/**
 * How one plugin names another: "plugin:<id>", or its id alone in "dependencies".
 *
 * Until Atmos 2.0.30 some were called services ("service:<id>"). Those there are kept that name where Atmos keeps
 * things (approvals, data, signatures: renaming them would lose what people have), so "plugin:location" is written and
 * "service:location" is what's looked up. Nothing new is a service. MIT licence, like the rest of the SDK.
 */
const SERVICES = new Set(['fullscreen-viewer', 'location', 'trading', 'wallpaper']);
/** Gone, but plugins from then name them in "dependencies" by their id alone. */
const FORMER = new Set(['audio', 'charting', 'currency', 'market-data', 'media-metadata', 'now-playing']);

/** The name Atmos keeps `ref` under: "plugin:location" → "service:location". Anything else as it is. */
export function keptRef(ref) {
  return typeof ref === 'string' && ref.startsWith('plugin:') && SERVICES.has(ref.slice(7)) ? `service:${ref.slice(7)}` : ref;
}

/** What an id alone means in "dependencies": a plugin, or one of the services there were. */
export function refOfId(id) {
  return `${SERVICES.has(id) || FORMER.has(id) ? 'service' : 'plugin'}:${id}`;
}
