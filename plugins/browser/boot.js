/**
 * Atmos Browser's background frame: the engine (src/engine.js), alive for
 * the whole session, so tabs stay open while the panel is switched away
 * and links from the rest of Atmos have somewhere to go. It answers the
 * browser's rev/ commands too (src/commands.js).
 *
 * The panel is a frame on the same origin, in the same window, so it uses
 * the engine directly (atmos.background() → window.__browserEngine;
 * src/ui/engine-client.js). The widgets and the settings page may be in
 * another window (Atmos's own, the panel and this engine in a window of
 * their own): they read and ask through Atmos (engineSnapshot, engineCall,
 * the 'engine-change' event; src/ui/engine-remote.js).
 */
import atmos from 'atmos-sdk';
import { createEngine } from './src/engine.js';
import { handleCommands } from './src/commands.js';
import { openStore, memoryStore } from './src/store.js';
import engines from './src/search-engines.json' with { type: 'json' };

let store;
try {
  store = await openStore();
} catch (error) {
  // History and bookmarks can't be kept this session; browsing still works.
  console.warn('[browser] the browser database could not open; nothing will be kept this session:', error?.message || error);
  store = memoryStore();
}

const engine = createEngine({ atmos, store, engines });
Object.defineProperty(window, '__browserEngine', { value: engine });

// The views in another window (the widgets and the settings page, in Atmos's
// own window while the panel and this engine have a window of their own):
// what they read, as plain data, and what they may ask, by name
// (src/ui/engine-remote.js). Each change is told as an event.
const REMOTE_CALLS = new Set([
  'newTab', 'selectTab', 'closeTab', 'closeOtherTabs', 'reopenClosed', 'duplicateTab', 'reload', 'mute', 'go', 'toggleBookmark',
  'clearData', 'setSettings', 'setOptions', 'sitePermissions', 'setSitePermission', 'updateFilters', 'adblockStatus',
  'bookmarks.list', 'bookmarks.rename', 'bookmarks.move', 'bookmarks.remove',
]);
async function snapshot() {
  const bookmarks = await engine.bookmarks.list();
  const icons = {};
  for (const url of [...bookmarks.map(item => item.url), ...engine.tabs().map(tab => tab.url)]) {
    const icon = engine.iconFor(url);
    if (icon) icons[url] = icon;
  }
  return {
    tabs: engine.tabs(), selectedId: engine.selectedId(), closedCount: engine.closedCount(),
    settings: engine.settings(), options: engine.options(), searchEngines: engine.searchEngines(), searchEngine: engine.searchEngine(),
    adblock: engine.adblock(), bookmarks, icons,
  };
}
await atmos.expose({
  engineSnapshot: () => snapshot(),
  async engineCall(name, args) {
    if (!REMOTE_CALLS.has(name)) throw new Error(`the browser doesn't do ${String(name).slice(0, 40)} from there`);
    const [group, method] = name.includes('.') ? name.split('.') : [null, name];
    const target = group ? engine[group] : engine;
    const result = await target[method](...(Array.isArray(args) ? args : []));
    return result === undefined ? null : JSON.parse(JSON.stringify(result));
  },
});
engine.subscribe(event => { void atmos.events.emit('engine-change', event ?? null)?.catch?.(() => {}); });
await engine.ready;
// rev/new-tab, rev/tab and rev/close-tab in Atmos's command bar.
handleCommands(engine);
