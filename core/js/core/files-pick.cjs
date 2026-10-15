'use strict';
/**
 * Atmos Files as the file chooser (docs/ATMOS_FILES.md, "The file
 * chooser"): what a request to pick or save files is, checked, whatever
 * asked (the portal helper, linux/atmos-portal, for any app; Atmos's own
 * dialogs go the same way); and the pure parts of answering one. Plain
 * Node, no Electron.
 *
 * A request (one JSON line on Atmos's picker socket, files-picker.cjs):
 *   { kind: 'open' | 'save' | 'save-files', app, title, multiple, directory,
 *     acceptLabel, filters: [{ name, globs: ['*.png'], mimes: ['image/*'] }],
 *     currentFilter, currentName, currentFolder, files }
 * Anything else, or too big, is refused (EINVAL). Mime types are turned
 * into globs here (shared-mime-info's globs2, `mimeGlobs`), so the window
 * only ever matches names (core/js/files/model.js `globTest`).
 */
const path = require('path');

const MAX_TEXT = 200;      // a title, a label, a filter's name
const MAX_FILTERS = 32;
const MAX_PATTERNS = 64;   // in one filter
const MAX_FILES = 256;     // save-files' names
const MAX_NAME = 255;      // bytes (NAME_MAX)
const MAX_PATH = 4096;     // bytes (PATH_MAX)
const KINDS = Object.freeze(['open', 'save', 'save-files']);
// C0 controls and DEL: never in a label shown, a name to save, or a glob.
const CONTROL = /[\u0000-\u001f\u007f]/;
const fail = message => Object.assign(new Error(message), { code: 'EINVAL' });

const text = (value, max = MAX_TEXT) => (typeof value === 'string' && !CONTROL.test(value) && value.length <= max ? value : null);
const bytesOf = value => Buffer.byteLength(value, 'utf8');

/** A name to save as: one name, no '/', not '.' or '..', at most NAME_MAX bytes; else null. */
function fileName(value) {
  const name = text(value, MAX_NAME);
  if (!name || name.includes('/') || name === '.' || name === '..' || bytesOf(name) > MAX_NAME || !name.isWellFormed()) return null;
  return name;
}

/** An absolute folder the request suggests, normalised; else null (it's only a suggestion). */
function folderPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.includes('\0') || bytesOf(value) > MAX_PATH || !value.isWellFormed()) return null;
  const normal = path.posix.normalize(value);
  return normal.length > 1 && normal.endsWith('/') ? normal.slice(0, -1) : normal;
}

const GLOB = /^[^/\u0000-\u001f\u007f]{1,128}$/;
const MIME = /^[a-z0-9][a-z0-9.+-]{0,63}\/(\*|[a-z0-9][a-z0-9.+_-]{0,127})$/i;

/**
 * shared-mime-info's globs2 text ("weight:type:glob" lines) as two maps:
 * `types` (`image/png`) and `families` (`image`) to their globs, each in the
 * file's order, once each, at most MAX_PATTERNS.
 */
function indexGlobs2(globs2) {
  const types = new Map();
  const families = new Map();
  const add = (map, key, glob) => {
    let globs = map.get(key);
    if (!globs) map.set(key, globs = new Set());
    if (globs.size < MAX_PATTERNS) globs.add(glob);
  };
  for (const line of String(globs2).split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [, type, glob] = line.split(':');
    if (!type || !glob || !GLOB.test(glob)) continue;
    const [family, sub] = type.toLowerCase().split('/');
    add(families, family, glob);
    // A type with no '/' is in no family's type ("image/undefined" isn't one).
    if (sub !== undefined) add(types, `${family}/${sub}`, glob);
  }
  return { types, families };
}

// The last globs2 indexed, and its index: main.js reads the file once, so
// it's the same text at every request. Scanning the whole file for each type
// stalled the shell (a request's 2,048 types: 1.3 s).
let indexed = { text: null, index: null };
const globsIndex = globs2 => {
  const text = String(globs2);
  if (indexed.text !== text) indexed = { text, index: indexGlobs2(text) };
  return indexed.index;
};

/**
 * Globs for a mime type (`image/png`, or `image/*` for the whole family)
 * from shared-mime-info's globs2 text ("weight:type:glob" lines), or [].
 */
function mimeGlobs(mime, globs2 = '') {
  if (!MIME.test(mime)) return [];
  const [family, sub] = mime.toLowerCase().split('/');
  const { types, families } = globsIndex(globs2);
  return [...((sub === '*' ? families.get(family) : types.get(`${family}/${sub}`)) || [])];
}

/** One filter: { name, globs }, its mime types turned into globs; null when it has neither. */
function cleanFilter(raw, globs2) {
  if (!raw || typeof raw !== 'object') return null;
  const name = text(raw.name);
  if (!name) return null;
  const globs = new Set();
  for (const glob of Array.isArray(raw.globs) ? raw.globs.slice(0, MAX_PATTERNS) : []) if (typeof glob === 'string' && GLOB.test(glob)) globs.add(glob);
  for (const mime of Array.isArray(raw.mimes) ? raw.mimes.slice(0, MAX_PATTERNS) : []) {
    if (typeof mime === 'string') for (const glob of mimeGlobs(mime, globs2)) if (globs.size < MAX_PATTERNS) globs.add(glob);
  }
  return globs.size ? { name, globs: [...globs] } : null;
}

/**
 * A request as Atmos answers it (see above), or throws EINVAL. `globs2`:
 * shared-mime-info's, for mime filters. Each filter kept has its place in
 * the list as asked (`from`): one left out moves the rest up, and the
 * asker counts in its own list (the current filter it asks for, the one
 * the answer gives back: files-picker.cjs).
 */
function cleanRequest(raw, { globs2 = '' } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail('Not a request');
  if (!KINDS.includes(raw.kind)) throw fail('Not a kind of request');
  const filters = (Array.isArray(raw.filters) ? raw.filters.slice(0, MAX_FILTERS) : [])
    .map((filter, from) => { const clean = cleanFilter(filter, globs2); return clean && Object.freeze({ ...clean, from }); })
    .filter(Boolean);
  const current = filters.findIndex(filter => filter.from === raw.currentFilter);
  const currentFilter = current !== -1 ? current : (filters.length ? 0 : null);
  const files = raw.kind === 'save-files' && Array.isArray(raw.files) ? raw.files.slice(0, MAX_FILES).map(fileName).filter(Boolean) : [];
  if (raw.kind === 'save-files' && !files.length) throw fail('Nothing to save');
  const directory = raw.directory === true && raw.kind === 'open';
  return Object.freeze({
    kind: raw.kind,
    app: text(raw.app, 255) || '',
    title: text(raw.title) || (raw.kind === 'open' ? (directory ? 'Choose a folder' : 'Open') : raw.kind === 'save' ? 'Save as' : 'Save files'),
    multiple: raw.multiple === true && raw.kind === 'open',
    directory,
    acceptLabel: text(raw.acceptLabel, 40) || (raw.kind === 'open' ? (directory ? 'Choose' : 'Open') : 'Save'),
    filters: Object.freeze(filters),
    currentFilter,
    currentName: raw.kind === 'save' ? fileName(raw.currentName) : null,
    currentFolder: folderPath(raw.currentFolder),
    files: Object.freeze(files),
  });
}

/** A file:// URI for a path (a byte string, latin1 per byte, as Files keeps them): each byte that isn't plain, percent-encoded. */
function uriOf(bytes) {
  let out = 'file://';
  for (const byte of Buffer.from(bytes, 'latin1')) {
    const char = String.fromCharCode(byte);
    out += /[A-Za-z0-9\-._~/!$&'()*+,;=:@]/.test(char) ? char : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

module.exports = { KINDS, cleanRequest, cleanFilter, mimeGlobs, fileName, folderPath, uriOf };
