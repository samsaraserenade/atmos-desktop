/**
 * Which document the sidebar is in: this page's, or (in the Atmos session
 * with the shell's windows) the sidebar's own
 * window, a child window of this page (surface-window.js) that this page
 * draws. The sidebar's code looks its elements up here, and listens on it.
 * The other child windows' (Settings') are kept here too, for what asks
 * which window a click was in.
 */
let _doc = document;
const _followers = new Set();

/** The sidebar's document now. */
export const sidebarDocument = () => _doc;

/** The sidebar moved into `doc` (its own window, made or made again). */
export function setSidebarDocument(doc) {
  _doc = doc;
  for (const fn of [..._followers]) {
    try { fn(doc); } catch (error) { console.error('[sidebar] a listener failed to follow it:', error); }
  }
}

/** fn(doc) for the sidebar's document now and each one after (listeners on it). */
export function onSidebarDocument(fn) {
  _followers.add(fn);
  fn(_doc);
  return () => _followers.delete(fn);
}

// The page's other child windows' documents (Settings', step 7b), by kind, while each is open.
const _surfaces = new Map();

/** The document a child window of `kind` shows ('sidebar': the sidebar's, wherever it is), or null. */
export const surfaceDocument = kind => (kind === 'sidebar' ? _doc : _surfaces.get(kind) || null);

/** A child window of `kind` opened (its document), or gone (null). */
export function setSurfaceDocument(kind, doc) {
  if (doc) _surfaces.set(kind, doc);
  else _surfaces.delete(kind);
}
