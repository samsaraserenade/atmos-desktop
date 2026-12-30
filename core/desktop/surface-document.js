/**
 * The documents of this page's child windows (Settings', step 7b), by kind, while each is open, for what asks
 * which window a click was in.
 */
const _surfaces = new Map();

/** The document a child window of `kind` shows, or null. */
export const surfaceDocument = kind => _surfaces.get(kind) || null;

/** A child window of `kind` opened (its document), or gone (null). */
export function setSurfaceDocument(kind, doc) {
  if (doc) _surfaces.set(kind, doc);
  else _surfaces.delete(kind);
}
