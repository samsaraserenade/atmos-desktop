/**
 * The engine as the widgets and the settings page see it: possibly in
 * another window (Atmos's own window, while the panel and the engine have a
 * window of their own), so through Atmos: what they read is a copy, plain
 * data, kept fresh by the engine's 'engine-change' event (boot.js
 * engineSnapshot), and what they ask goes to the engine by name
 * (engineCall). The same names the views used on the engine itself
 * (engine-client.js); what changes something answers as a promise.
 */
import atmos from 'atmos-sdk';

const SELF = 'plugin:browser';
let copy = {
  tabs: [], selectedId: null, closedCount: 0, settings: {}, options: {}, searchEngines: [], searchEngine: '',
  adblock: null, bookmarks: [], icons: {},
};
const ask = (name, ...args) => atmos.call(SELF, 'engineCall', name, args);

async function refresh() {
  copy = await atmos.call(SELF, 'engineSnapshot');
}
await refresh();

// Changes: the copy read again (one read for a burst), then each follower told.
const followers = new Set();
let reading = null;
let again = false;
async function changed(event) {
  if (reading) { again = true; return; }
  reading = refresh().catch(error => console.warn('[browser] the engine couldn’t be read:', error.message));
  await reading;
  reading = null;
  if (again) { again = false; await changed(event); return; }
  for (const fn of [...followers]) {
    try { fn(event); } catch (error) { console.error('[browser] a view failed to follow the engine:', error); }
  }
}
atmos.events.on('engine-change', event => { void changed(event); });

export const engine = {
  ready: Promise.resolve(),
  tabs: () => copy.tabs,
  tab: id => copy.tabs.find(tab => tab.id === id) || null,
  selected: () => copy.tabs.find(tab => tab.id === copy.selectedId) || null,
  selectedId: () => copy.selectedId,
  closedCount: () => copy.closedCount,
  settings: () => ({ ...copy.settings }),
  options: () => ({ ...copy.options }),
  searchEngines: () => copy.searchEngines,
  searchEngine: () => copy.searchEngine,
  adblock: () => (copy.adblock ? { ...copy.adblock } : null),
  iconFor: url => copy.icons?.[url] || null,
  newTab: options => ask('newTab', options ?? {}),
  selectTab: id => ask('selectTab', id),
  closeTab: id => ask('closeTab', id),
  closeOtherTabs: id => ask('closeOtherTabs', id),
  reopenClosed: () => ask('reopenClosed'),
  duplicateTab: id => ask('duplicateTab', id),
  reload: id => ask('reload', id),
  mute: (id, muted) => ask('mute', id, muted),
  go: (id, url) => ask('go', id, url),
  toggleBookmark: id => ask('toggleBookmark', id),
  clearData: what => ask('clearData', what),
  setSettings: patch => ask('setSettings', patch),
  setOptions: patch => ask('setOptions', patch),
  sitePermissions: () => ask('sitePermissions'),
  setSitePermission: (origin, name, value) => ask('setSitePermission', origin, name, value),
  updateFilters: () => ask('updateFilters'),
  adblockStatus: () => ask('adblockStatus'),
  bookmarks: {
    list: async () => { copy.bookmarks = await ask('bookmarks.list'); return copy.bookmarks; },
    rename: (id, title) => ask('bookmarks.rename', id, title),
    move: (id, index) => ask('bookmarks.move', id, index),
    remove: id => ask('bookmarks.remove', id),
  },
};

const live = new Set();
addEventListener('pagehide', () => { for (const remove of [...live]) remove(); });

/** Follow the engine's changes (fn(event)), until this frame goes. Returns the remover. */
export function follow(fn) {
  followers.add(fn);
  const remove = () => { followers.delete(fn); live.delete(remove); };
  live.add(remove);
  return remove;
}
