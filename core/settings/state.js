/**
 * What Settings' parts share. settings-menu.js draws the window and its page list, and puts here the few of its
 * functions the pages ask for, so none of them imports it.
 */

export const EXTENSIONS_PAGE_ID = '__extensions__';

export const view = {
  overlay: null,         // all of Settings, built once
  window: null,          // { win, doc } while it's a window of its own
  listEl: null,          // where Extensions is drawn, again as it changes
  scrollEl: null,        // the page, heading and all, scrolls as one
  headerActionsEl: null, // that page's own buttons
  searchEl: null,
  atmosEl: null,         // Atmos's version and updates, at the foot of the page list (atmos.js)
  appVersion: null,
  page: '__appearance__', // the page showing, kept from one open to the next
  searchTerm: '',        // every page's settings whose names have it are shown, while there's any
  extensions: { Plugins: [], Services: [] }, // what's installed, read at every open
  // From settings-menu.js:
  open: null,
  goTo: null,
  renderNav: null,
  renderList: null,
  redraw: null,          // the page showing, keeping what was typed, open and focused
  renderAtmos: null,
};

/** Settings → Extensions: what the extension manager last said, and where you are on the page. */
export const manager = {
  latest: null,          // { status, summary } (extensions:manager-*)
  busy: new Set(),       // "kind:id" or 'check'/'source' while a request runs
  error: null,           // { key, message } shown beside what failed
  subscribed: false,
  fileResults: null,     // the last Add from a file: [{ file, changes } or { file, error }]
  confirmRemove: null,   // "kind:id" whose remove confirmation is open
  addingSource: false,   // the Add a source row is open
  mode: 'installed',     // or 'sources'
  tab: 'discover',       // or 'installed', 'updates'
  detail: null,          // "kind:id" whose page is open
};

// "kind:id" of sandboxed extensions approved and loaded this session.
export const approvedThisSession = new Set();

/** Whether the search box's text is in its name or id. */
export function matchesSearch(name, id) {
  return !view.searchTerm || `${name} ${id}`.toLowerCase().includes(view.searchTerm);
}
