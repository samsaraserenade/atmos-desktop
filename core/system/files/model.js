/**
 * Atmos Files' window: what it computes without the page (sorting, names,
 * paths, keys, selection), pure, for files-model.test.cjs.
 *
 * Paths and names come from the main process as a string (UTF-8) or
 * { bytes: base64, text } (files-paths.cjs toIpc); the helpers here join
 * and compare them as bytes, so a name that isn't UTF-8 still works.
 */

import { AUDIO_EXTENSIONS as AUDIO_LIST } from './audio-types.mjs';

const encoder = new TextEncoder();
const strict = new TextDecoder('utf-8', { fatal: true });
const lossy = new TextDecoder('utf-8');

function base64Bytes(text) {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index++) out[index] = raw.charCodeAt(index);
  return out;
}
function bytesBase64(bytes) {
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw);
}

/** A path or name's bytes. */
export const bytesOf = value => (typeof value === 'string' ? encoder.encode(value) : base64Bytes(value?.bytes || ''));
/** Bytes back as a path or name: text when it's UTF-8, else { bytes, text }. */
function fromBytes(bytes) {
  try { return strict.decode(bytes); } catch { return { bytes: bytesBase64(bytes), text: lossy.decode(bytes) }; }
}
/** A key for a path or name (equal bytes, equal keys). */
export const keyOf = value => (typeof value === 'string' ? `s:${value}` : `b:${value?.bytes || ''}`);
export const samePath = (a, b) => keyOf(a) === keyOf(b);
/** The sidebar's Places (`rows`, each with its `key`) in your order, `keys`. One it doesn't have yet: last, above the Trash if that's last. */
export function inOrder(rows, keys) {
  const known = keys.map(key => rows.find(row => row.key === key)).filter(Boolean);
  const end = known.at(-1)?.key === 'trash' ? known.length - 1 : known.length;
  return known.length ? known.toSpliced(end, 0, ...rows.filter(row => !known.includes(row))) : rows;
}
/** Seconds as a song's time: 0:07, 12:30, 1:02:03. */
export function clockOf(seconds) {
  const whole = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(whole / 60), rest = String(whole % 60).padStart(2, '0');
  return minutes < 60 ? `${minutes}:${rest}` : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${rest}`;
}
/** An item's key: its whole path when it has one (search results, from many folders), else its name (a folder's). */
export const itemKey = item => (item?.path !== undefined ? keyOf(item.path) : keyOf(item?.name));

// Control characters made visible (Unicode's Control Pictures), and the
// direction overrides and isolates named, so a name can't hide or reverse
// what follows it (a "‮fdp.exe" that reads "exe.pdf").
const BIDI = /[‪-‮⁦-⁩‎‏؜]/g;
/** What to show of a name or path. */
export function displayOf(value) {
  const text = typeof value === 'string' ? value : value?.text ?? '';
  return text
    .replace(/[\u0000-\u001f]/g, char => String.fromCharCode(0x2400 + char.charCodeAt(0)))
    .replace(/\u007f/g, '␡')
    .replace(BIDI, char => `[U+${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);
}

/** `dir`/`name`. */
export function joinPath(dir, name) {
  if (typeof dir === 'string' && typeof name === 'string') return dir === '/' ? `/${name}` : `${dir}/${name}`;
  const a = bytesOf(dir), b = bytesOf(name);
  const slash = a.length === 1 && a[0] === 0x2f ? 0 : 1;
  const out = new Uint8Array(a.length + slash + b.length);
  out.set(a, 0);
  if (slash) out[a.length] = 0x2f;
  out.set(b, a.length + slash);
  return fromBytes(out);
}
/** The folder a path is in ('/' for '/'). */
export function parentOf(where) {
  if (typeof where === 'string') {
    const cut = where.lastIndexOf('/');
    return cut <= 0 ? '/' : where.slice(0, cut);
  }
  const bytes = bytesOf(where);
  const cut = bytes.lastIndexOf(0x2f);
  return cut <= 0 ? '/' : fromBytes(bytes.slice(0, cut));
}
/** A path's last name ('/' for '/'). */
export function baseOf(where) {
  if (typeof where === 'string') return where === '/' ? '/' : where.slice(where.lastIndexOf('/') + 1);
  const bytes = bytesOf(where);
  return fromBytes(bytes.slice(bytes.lastIndexOf(0x2f) + 1));
}
/** Whether `child` is `parent` or inside it. */
export function isInside(child, parent) {
  const a = bytesOf(child), b = bytesOf(parent);
  if (b.length === 1 && b[0] === 0x2f) return a[0] === 0x2f;
  if (a.length < b.length) return false;
  for (let index = 0; index < b.length; index++) if (a[index] !== b[index]) return false;
  return a.length === b.length || a[b.length] === 0x2f;
}

/**
 * The path bar's pieces: [{ label, path, home? }], your home and what's in
 * it shown from "Home", the rest from "/".
 */
export function segments(where, home) {
  const out = [];
  let base = '/';
  let rest = where;
  if (home && isInside(where, home)) {
    out.push({ label: 'Home', path: home, home: true });
    base = home;
    if (samePath(where, home)) return out;
    rest = fromBytes(bytesOf(where).slice(bytesOf(home).length + 1));
  } else {
    out.push({ label: '/', path: '/', root: true });
    if (samePath(where, '/')) return out;
    rest = fromBytes(bytesOf(where).slice(1));
  }
  const parts = [];
  let start = 0;
  const bytes = bytesOf(rest);
  for (let index = 0; index <= bytes.length; index++) {
    if (index === bytes.length || bytes[index] === 0x2f) { parts.push(fromBytes(bytes.slice(start, index))); start = index + 1; }
  }
  let at = base;
  for (const part of parts) {
    at = joinPath(at, part);
    out.push({ label: displayOf(part), path: at });
  }
  return out;
}

// ── Kinds and types ──────────────────────────────────────────────────────────
const KINDS = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'tif', 'tiff', 'svg', 'heic', 'heif', 'ico', 'jxl', 'raw', 'cr2', 'nef', 'dng', 'psd', 'xcf', 'kra'],
  video: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'm2ts', 'ogv', '3gp'],
  audio: ['mp3', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'm4b', 'aac', 'wav', 'wma', 'aiff', 'alac', 'ape', 'mka'],
  pdf: ['pdf'],
  ebook: ['epub', 'mobi', 'azw', 'azw3', 'djvu', 'cbz', 'cbr', 'fb2'],
  archive: ['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', '7z', 'rar', 'iso', 'img', 'dmg', 'cab', 'lz', 'lzma', 'deb', 'rpm', 'pkg'],
  document: ['doc', 'docx', 'odt', 'rtf', 'pages', 'tex', 'md', 'markdown', 'org', 'rst'],
  spreadsheet: ['xls', 'xlsx', 'ods', 'csv', 'tsv', 'numbers'],
  presentation: ['ppt', 'pptx', 'odp', 'key'],
  code: ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json', 'py', 'rs', 'go', 'c', 'h', 'cpp', 'hpp', 'cs', 'java', 'kt', 'rb', 'php', 'lua', 'sh', 'bash', 'zsh', 'fish', 'html', 'css', 'scss', 'xml', 'yaml', 'yml', 'toml', 'ini', 'conf', 'sql', 'swift', 'zig', 'nix', 'vue', 'svelte'],
  text: ['txt', 'log', 'nfo', 'srt', 'vtt', 'ass', 'sub'],
  font: ['ttf', 'otf', 'woff', 'woff2', 'pfb'],
  program: ['desktop', 'appimage', 'exe', 'msi', 'bat', 'cmd', 'jar', 'flatpakref', 'run', 'bin', 'AppImage'],
};
const KIND_BY_EXT = new Map();
for (const [kind, list] of Object.entries(KINDS)) for (const ext of list) KIND_BY_EXT.set(ext.toLowerCase(), kind);

/** A name's extension, lowercased ('' for none, or a dotfile's). */
/** A program whose own icon and name Files reads (files-programs.cjs): an AppImage or a jar. */
export function isProgramWithIcon(entry) {
  return entry?.kind === 'file' && ['appimage', 'jar'].includes(extensionOf(entry.name));
}
/**
 * What a program is called (6 Dec): its own name (an AppImage's .desktop Name=, a jar's manifest), else its file's
 * name without the extension and a trailing version ("SKlauncher-3.2.18.jar": SKlauncher). Null when there's nothing
 * better than the file's name.
 */
export function programTitle(fileName, program) {
  if (program?.name) return program.name;
  if (!program) return null;
  const stem = String(fileName).replace(/\.(appimage|jar)$/i, '').replace(/[-_ ]v?\d+(\.\d+)+([-.+]\w+)*$/i, '');
  return stem || null;
}

export function extensionOf(name) {
  const text = typeof name === 'string' ? name : name?.text ?? '';
  const dot = text.lastIndexOf('.');
  return dot > 0 && dot < text.length - 1 ? text.slice(dot + 1).toLowerCase() : '';
}
// Where Open sends a file (files-open.cjs route, the same lists; the main
// process checks the content again): Atmos's viewer for the images and
// videos Chromium draws, else its app (audio too: Files has no player).
const VIEWER_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico', 'apng', 'mp4', 'm4v', 'webm', 'mkv', 'mov', 'ogv']);
// Audio: the one list (audio-types.mjs); opened by its app, its tags on Space.
const AUDIO_EXTENSIONS = new Set(AUDIO_LIST);
export const OPEN_ROUTES = Object.freeze({ viewer: [...VIEWER_EXTENSIONS], audio: [...AUDIO_EXTENSIONS] });
/**
 * The viewer's set (the images and videos of `visible`, as shown) and where
 * `key` (the itemKey of what was opened) is in it now: { set, start }, or
 * null when it isn't there (renamed, removed or filtered out while its
 * media was asked for). By key, never by object: a refresh lists new
 * objects, and an object not found must never fall back to the first.
 */
export function viewerSet(visible, key) {
  const set = visible.filter(entry => openRoute(entry) === 'viewer');
  const start = set.findIndex(entry => itemKey(entry) === key);
  return start < 0 ? null : { set, start };
}

// What can be the wallpaper (wallpaper-source.cjs TYPES; the main process checks the file's first bytes too).
const WALLPAPER_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'mp4', 'webm']);
/** Whether Set as Wallpaper is offered for an entry: a file (or a link to one), not hidden, of a type the wallpaper takes. */
export function canBeWallpaper(entry) {
  if (entry.kind !== 'file' && !(entry.kind === 'link' && entry.target === 'file')) return false;
  const text = typeof entry.name === 'string' ? entry.name : entry.name?.text ?? '';
  return !text.startsWith('.') && WALLPAPER_EXTENSIONS.has(extensionOf(entry.name));
}
/** Whether an entry is a folder to go into (a folder, or a link to one). */
export const isFolder = entry => entry.kind === 'folder' || (entry.kind === 'link' && entry.target === 'folder');
/** Where Open sends an entry: 'folder' | 'viewer' | 'audio' | 'package' (Atmos's own, in the preview) | 'system' (a broken link, a special file: 'none'). */
export function openRoute(entry) {
  if (isFolder(entry)) return 'folder';
  if ((entry.kind === 'link' && entry.target !== 'file') || entry.kind === 'other') return 'none';
  const ext = extensionOf(entry.name);
  if (VIEWER_EXTENSIONS.has(ext)) return 'viewer';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (ext === 'atmos') return 'package';
  return 'system';
}

/** The icon an entry gets. */
export function kindOf(entry) {
  if (isFolder(entry)) return entry.kind === 'link' ? 'folder-link' : 'folder';
  if (entry.kind === 'link' && entry.target === 'broken') return 'broken';
  if (entry.kind === 'other' || entry.target === 'other') return 'special';
  const kind = KIND_BY_EXT.get(extensionOf(entry.name));
  if (kind) return kind;
  return entry.exec ? 'program' : 'file';
}
// Names of their own: the kinds of program a file can be (what the dialog that won't run them says), and code by its language.
const TYPE_NAMES = { atmos: 'Atmos package', desktop: 'Launcher', appimage: 'AppImage program', exe: 'Windows program', msi: 'Windows installer', bat: 'Windows script', cmd: 'Windows script', jar: 'Java program', flatpakref: 'Flatpak link', run: 'Installer', bin: 'Program', sh: 'Shell script', bash: 'Shell script', zsh: 'Shell script', fish: 'Shell script', py: 'Python script', pl: 'Perl script', rb: 'Ruby script',
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', json: 'JSON', html: 'HTML', css: 'CSS', scss: 'SCSS', xml: 'XML', yaml: 'YAML', yml: 'YAML', toml: 'TOML',
  c: 'C', h: 'C header', cpp: 'C++', hpp: 'C++ header', cs: 'C#', rs: 'Rust', go: 'Go', java: 'Java', kt: 'Kotlin', php: 'PHP', lua: 'Lua', md: 'Markdown' };
const TYPE_WORDS = { image: 'image', video: 'video', audio: 'audio', pdf: 'PDF document', ebook: 'e-book', archive: 'archive', document: 'document', spreadsheet: 'spreadsheet', presentation: 'presentation', code: 'code', text: 'text', font: 'font', program: 'program' };
/** The Type column: "Folder", "PNG image", "Link (broken)", "File". */
export function typeLabel(entry) {
  if (isFolder(entry)) return entry.kind === 'link' ? 'Link to folder' : 'Folder';
  if (entry.kind === 'link' && entry.target === 'broken') return 'Link (broken)';
  if (entry.kind === 'other' || entry.target === 'other') return 'Special file';
  const ext = extensionOf(entry.name);
  const kind = KIND_BY_EXT.get(ext);
  if (TYPE_NAMES[ext]) return TYPE_NAMES[ext];
  if (kind === 'pdf') return 'PDF document';
  if (kind) return `${ext.toUpperCase()} ${TYPE_WORDS[kind]}`;
  if (entry.exec) return 'Program';
  return ext ? `${ext.toUpperCase()} file` : 'File';
}

// ── Sorting ─────────────────────────────────────────────────────────────────
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/**
 * A comparator for sort { key: name | modified | size | type, descending }; folders first, ties by name.
 * Search results also sort by relevance (the name whole, then its start, then elsewhere; then the
 * shorter path; folders not first) and by folder (where each is, from where the search began).
 */
export function comparator({ key = 'name', descending = false, mixed = false } = {}) {
  const byName = (a, b) => collator.compare(displayOf(a.name), displayOf(b.name)) || (keyOf(a.name) < keyOf(b.name) ? -1 : keyOf(a.name) > keyOf(b.name) ? 1 : 0);
  const pathLength = item => bytesOf(item.path ?? item.name).length;
  const by = {
    name: byName,
    modified: (a, b) => (a.mtime ?? 0) - (b.mtime ?? 0),
    size: (a, b) => sizeKey(a) - sizeKey(b),
    type: (a, b) => collator.compare(a.typeLabel || typeLabel(a), b.typeLabel || typeLabel(b)),
    folder: (a, b) => collator.compare(displayOf(a.rel ?? ''), displayOf(b.rel ?? '')),
    relevance: (a, b) => ((a.rank ?? 2) - (b.rank ?? 2)) || (pathLength(a) - pathLength(b)),
  }[key] || byName;
  const sign = descending ? -1 : 1;
  if (key === 'relevance') return (a, b) => sign * by(a, b) || byName(a, b) || (keyOf(a.path) < keyOf(b.path) ? -1 : 1);
  const grouped = !(mixed && key !== 'name' && key !== 'type');
  return (a, b) => (grouped ? isFolder(b) - isFolder(a) : 0) || sign * by(a, b) || byName(a, b) || (a.path !== undefined && keyOf(a.path) < keyOf(b.path) ? -1 : 0);
}
/** What Size sorts by: a file's size, a folder's total from the index (0 when unknown). */
const sizeKey = item => (isFolder(item) ? item.total ?? 0 : item.size ?? 0);

// ── Search (0e) ─────────────────────────────────────────────────────────────
/** The kinds a search can keep to, and how recent: [value, label] (value null: any). */
export const SEARCH_TYPES = Object.freeze([[null, 'Any kind'], ['images', 'Images'], ['videos', 'Videos'], ['audio', 'Audio'], ['documents', 'Documents'], ['folders', 'Folders']]);
export const SEARCH_WITHIN = Object.freeze([[null, 'Any time'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year']]);
/** "Modified within" as the time it starts (ms): today from midnight, the week from 7 days ago, and so on; null for any time. */
export function sinceOf(within, now = new Date()) {
  if (!within) return null;
  if (within === 'today') return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const days = { week: 7, month: 31, year: 366 }[within];
  return days ? now.getTime() - days * 24 * 3600 * 1000 : null;
}
/** A search location: { kind: 'search', path, query, type, within }; equal when all are. */
export const sameSearch = (a, b) => a.kind === 'search' && b.kind === 'search' && samePath(a.path, b.path) && a.query === b.query && (a.type ?? null) === (b.type ?? null) && (a.within ?? null) === (b.within ?? null)
  && !!a.fast === !!b.fast;

// What sorting and filtering need of an entry, worked out once per entry
// (not on both sides of every comparison: 100k entries is ~1.7M of them),
// and kept while the entry is (a folder's chunks, a filter's keystrokes and
// a change elsewhere in the folder re-sort the same objects).
const _facts = new WeakMap();
function factsOf(entry) {
  let facts = _facts.get(entry);
  if (!facts) {
    const shown = displayOf(entry.name);
    facts = { entry, shown, key: keyOf(entry.name), lower: null, type: null, rel: null, pathKey: null, pathLength: null, folder: isFolder(entry) ? 1 : 0 };
    _facts.set(entry, facts);
  }
  return facts;
}
/** What names are compared by: lower case, and é one way (a Mac may write it as e and an accent). */
const plainText = text => text.normalize('NFC').toLocaleLowerCase();
const lowerOf = facts => (facts.lower ??= plainText(facts.shown));

/**
 * comparator() over factsOf() records: the same order, each name's display
 * form and key worked out once. (comparator() stays for single comparisons.)
 */
function factsComparator({ key = 'name', descending = false, mixed = false } = {}) {
  const byName = (a, b) => collator.compare(a.shown, b.shown) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const pathKey = facts => (facts.pathKey ??= keyOf(facts.entry.path));
  const pathLength = facts => (facts.pathLength ??= bytesOf(facts.entry.path ?? facts.entry.name).length);
  const by = {
    name: byName,
    modified: (a, b) => (a.entry.mtime ?? 0) - (b.entry.mtime ?? 0),
    size: (a, b) => sizeKey(a.entry) - sizeKey(b.entry),
    type: (a, b) => collator.compare(a.type ??= a.entry.typeLabel || typeLabel(a.entry), b.type ??= b.entry.typeLabel || typeLabel(b.entry)),
    folder: (a, b) => collator.compare(a.rel ??= displayOf(a.entry.rel ?? ''), b.rel ??= displayOf(b.entry.rel ?? '')),
    relevance: (a, b) => ((a.entry.rank ?? 2) - (b.entry.rank ?? 2)) || (pathLength(a) - pathLength(b)),
  }[key] || byName;
  const sign = descending ? -1 : 1;
  if (key === 'relevance') return (a, b) => sign * by(a, b) || byName(a, b) || (pathKey(a) < pathKey(b) ? -1 : 1);
  // Search results sorted by size or date: files and folders together (the biggest is the biggest); else folders first.
  const grouped = !(mixed && key !== 'name' && key !== 'type');
  return (a, b) => (grouped ? b.folder - a.folder : 0) || sign * by(a, b) || byName(a, b) || (a.entry.path !== undefined && pathKey(a) < pathKey(b) ? -1 : 0);
}

/** What a tab shows: hidden ones only if asked, the filter as a case-blind part of the name, sorted. */
export function visibleEntries(entries, { hidden = false, filter = '', sort } = {}) {
  const needle = plainText(filter.trim());
  const kept = [];
  for (const entry of entries) {
    if (!hidden && entry.hidden) continue;
    const facts = factsOf(entry);
    if (needle && !lowerOf(facts).includes(needle)) continue;
    kept.push(facts);
  }
  return kept.sort(factsComparator(sort)).map(facts => facts.entry);
}

// Share the preview's walks with the status bar. Keep only entries still selected;
// a refreshed listing supplies new entries even if their names haven't changed.
export function selectionSizes(measure) {
  let current, previous = [], walks = new Map();
  return items => {
    if (current && items.length === previous.length && items.every((item, i) => item === previous[i])) return current;
    previous = items;
    const kept = new Map();
    for (const item of items) if (walks.has(item)) kept.set(item, walks.get(item));
    walks = kept;
    function info(item) {
      if (!kept.has(item)) kept.set(item, measure(item).catch(() => null));
      return kept.get(item);
    }
    async function total() {
      if (current !== selection) return null;
      let bytes = 0, partial = false;
      for (const item of items) {
        if (!isFolder(item)) { bytes += item.size || 0; continue; }
        if (item.kind === 'link') continue;
        const result = await info(item);
        if (current !== selection) return null;
        bytes += result?.bytes || 0;
        if (!result || result.capped) partial = true;
      }
      selection.known = `${partial ? 'at least ' : ''}${formatSize(bytes)}`;
      return selection.known;
    }
    let pending;
    // `known`: the total once it's measured, for a line drawn again with the same things chosen.
    const selection = { info, known: null, size: () => pending ??= total() };
    current = selection;
    return selection;
  };
}

// ── Words ───────────────────────────────────────────────────────────────────
/** 1 KB is 1024 bytes, as Windows says it. */
export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes / 1024, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
/** "Today 14:05", "Yesterday 09:12", "3 Oct 2026". */
export function formatDate(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return '';
  const date = new Date(ms);
  const today = new Date(now);
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (ms >= day && ms < day + 86400000) return `Today ${time}`;
  if (ms >= day - 86400000 && ms < day) return `Yesterday ${time}`;
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
/** "1 item", "12 items". */
export const countLabel = (count, one = 'item', many = 'items') => `${count.toLocaleString()} ${count === 1 ? one : many}`;

const ERRORS = {
  EACCES: 'Atmos Files can’t change things there',
  EPERM: 'You don’t have permission',
  ENOENT: 'It isn’t there any more',
  EEXIST: 'Something of that name is already there',
  ENOTDIR: 'That isn’t a folder',
  EINSIDE: 'It’s inside the folder it would replace',
  EINVAL: 'That name or place won’t do',
  ENAMETOOLONG: 'The name is too long',
  ENOSPC: 'The disk is full',
  EDQUOT: 'The disk is full',
  EUNWRITTEN: 'The drive went away, or failed, before all of it was written. Copy it again',
  EROFS: 'That drive is read-only',
  EBUSY: 'It’s in use',
  ECHANGED: 'It changed since',
  ENOTTEXT: 'That isn\u2019t text',
  ETOOBIG: 'It\u2019s too big (2 MB at most)',
  ENOTRASH: 'That drive has no Trash',
  ENOUTF8: 'Its name can’t be copied (it isn’t UTF-8); move it instead',
  ECOPY: 'It couldn’t be copied; nothing half copied was left behind',
  EPARTIAL: 'Some of it couldn’t be copied: what could is in the folder marked “(incomplete)”',
  EBARE: 'It’s copied, but that drive didn’t keep its date or permissions',
  ECANCELED: 'Cancelled',
  SKIPPED: 'Skipped',
  ENOAPP: 'No app opens this kind of file',
  ENOINFO: 'The Trash has no record of where it came from',
  ELIMIT: 'Too many at once',
  EXDEV: 'It’s on another drive',
  ENOTLOCAL: 'Only files on this computer can be dropped here (not links or text)',
  ENOGIVE: 'That’s Atmos’s own (its settings or cache): it stays where it is',
  ENOTWALLPAPER: 'Only a PNG, JPEG, GIF, WebP, AVIF or BMP image, or an MP4 or WebM video, can be the wallpaper',
  EFBIG: 'It’s too large to be the wallpaper (an image of at most 128 MB)',
  EWALLPAPER: 'The wallpaper couldn’t be set',
  // The tools (files-tools.cjs).
  ENOTSUP: 'That doesn’t work for this kind of file',
  ENOTMEDIA: 'It isn’t a picture, a video or a song Atmos Files can read',
  ENOTAUDIO: 'It isn’t a picture, a video or a song Atmos Files can read',
  ECONVERT: 'ffmpeg couldn’t convert it',
  EARCHIVE: 'It isn’t an archive Atmos Files can read, or it’s damaged',
  EZIP: 'It couldn’t be zipped',
  EPASSWORD: 'It has a password, which Atmos Files can’t open yet',
  ENOSANDBOX: 'Atmos Files’ sandbox can’t start here (bubblewrap), so nothing was read',
  ETIMEDOUT: 'It took too long, so it was stopped',
  ENOWINE: 'Wine isn’t installed',
  ENOEXEC: 'It can’t be run from where it is: copy it to your home folder first',
};
// ── Drag and drop ──────────────────────────────────────────────────────────
/**
 * A drop's copy or move: Ctrl copies, Shift moves; otherwise a move on the
 * same drive and a copy onto another. `sameDevice` true, false, or null
 * when not known yet (then null: the drop asks Atmos first).
 */
export function dropMode({ sameDevice = null, ctrl = false, shift = false } = {}) {
  if (ctrl) return 'copy';
  if (shift) return 'move';
  return sameDevice === true ? 'move' : sameDevice === false ? 'copy' : null;
}
// What a file:// URI keeps as it is (GLib's set, so other apps read the same path).
const URI_KEPT = /[A-Za-z0-9\-._~!$&'()*+,;=:@/]/;
/** A path as a file:// URI (its bytes percent-encoded): what dragging out to another app hands it. */
export function fileUri(where) {
  let out = 'file://';
  for (const byte of bytesOf(where)) {
    const char = String.fromCharCode(byte);
    out += byte < 0x80 && URI_KEPT.test(char) ? char : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}
/** A dropped text/uri-list's URIs (comments and blank lines left out; at most `max`). */
export function uriList(text, max = 10000) {
  return String(text || '').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#')).slice(0, max + 1);
}

/** Words for a main-process code. */
export const errorText = code => ERRORS[code] || 'That didn’t work';

/** "New folder", or "New folder (2)" and so on if that's taken. */
export function newFolderName(taken) {
  const names = new Set([...taken].map(name => displayOf(name).toLocaleLowerCase()));
  if (!names.has('new folder')) return 'New folder';
  for (let n = 2; ; n++) if (!names.has(`new folder (${n})`)) return `New folder (${n})`;
}

/** "New file.txt", or "New file (2).txt" … : a name not taken in `taken` (New file: always a text file, 18 Dec). */
export function newFileName(taken) {
  const names = new Set([...taken].map(name => displayOf(name).toLocaleLowerCase()));
  if (!names.has('new file.txt')) return 'New file.txt';
  for (let n = 2; ; n++) if (!names.has(`new file (${n}).txt`)) return `New file (${n}).txt`;
}

/** The part of a name a rename selects first: before its extension (all of it for a folder or a dotfile). */
export function stemLength(text, folder) {
  if (folder) return text.length;
  const dot = text.lastIndexOf('.');
  return dot > 0 ? dot : text.length;
}

// ── Moving through the items ────────────────────────────────────────────────
/**
 * Where the keyboard goes from `index` (-1: none yet) on `key`, in a view of
 * `count` items one under another, `page` a screen.
 */
export function step(index, key, { count, page = 10 }) {
  if (!count) return -1;
  const last = count - 1;
  if (index < 0) return key === 'End' ? last : 0;
  switch (key) {
    case 'ArrowDown': return Math.min(last, index + 1);
    case 'ArrowUp': return Math.max(0, index - 1);
    case 'Home': return 0;
    case 'End': return last;
    case 'PageDown': return Math.min(last, index + page);
    case 'PageUp': return Math.max(0, index - page);
    default: return index;
  }
}

/** The keys from `from` to `to` (indexes into `order`), for a Shift range. */
export function range(order, from, to) {
  const [a, b] = from <= to ? [from, to] : [to, from];
  return order.slice(Math.max(0, a), b + 1);
}

/**
 * Box selection (a rectangle drawn from a row's empty part or the space below the rows): the rows it
 * touches, as [first, last] indexes, or null for none. `top` and `bottom` are the box's edges in the list's
 * own coordinates (scrolled content, not the screen); rows are `row` tall from `offset` on, `count` of them.
 * Computed from the numbers alone: rows not drawn (a long folder's, scrolled past) count the same.
 */
export function rowsInBox(top, bottom, { row, offset = 0, count }) {
  const [a, b] = top <= bottom ? [top, bottom] : [bottom, top];
  if (!count || !(row > 0)) return null;
  const first = Math.max(0, Math.floor((a - offset) / row));
  // A row touched only at its top edge isn't in (a box from the space below to a row's bottom edge: that row only).
  const last = Math.min(count - 1, Math.max(Math.floor((a - offset) / row), Math.ceil((b - offset) / row) - 1));
  return first > last || last < 0 || first > count - 1 ? null : [first, last];
}

/** A box selection's way with the selection there before it: Shift adds to it, Ctrl turns what it touches over, else it replaces it. */
export function boxMode({ ctrl = false, shift = false } = {}) {
  return shift ? 'add' : ctrl ? 'toggle' : 'replace';
}

/** The selection a box makes: `base` (the keys chosen when it began), the `keys` it touches now, its `mode` (boxMode). */
export function boxSelection(base, keys, mode) {
  if (mode === 'replace') return new Set(keys);
  const next = new Set(base);
  for (const key of keys) {
    if (mode === 'toggle' && base.has(key)) next.delete(key); else next.add(key);
  }
  return next;
}

/** Type-to-find: the first item from `start` on (wrapping) whose shown name starts with `prefix`, or -1. */
export function findByPrefix(items, prefix, start = 0) {
  const needle = plainText(prefix);
  if (!needle || !items.length) return -1;
  for (let offset = 0; offset < items.length; offset++) {
    const index = (start + offset) % items.length;
    if (plainText(displayOf(items[index].name)).startsWith(needle)) return index;
  }
  return -1;
}

/**
 * The file index's state for the status line (files-index.cjs status), or
 * null when there's nothing to say: { text, title }. Its first build, a
 * pause in live updates (too many folders to watch, or no watches left: the
 * index is then checked on a timer), an error.
 */
export function indexLine(status) {
  if (!status?.on) return null;
  const n = value => Number(value || 0).toLocaleString();
  if (status.state === 'error') return { text: 'Index stopped', title: 'The file index stopped with an error. Switch it off and on on your drive’s page in Files to start again.' };
  if (status.state === 'scanning' && !status.stats) return { text: `Indexing\u2026 ${n(status.pass?.seen)}`, title: 'Atmos is making a list of the files in your home folder (names, sizes and dates).' };
  if (status.watch?.mode === 'timer') {
    const why = status.watch.reason === 'too-many-folders' ? 'there are more folders than Atmos may watch' : 'the system has no file watches left';
    return { text: 'Index: live updates paused', title: `Live updates are paused because ${why}. The index is checked every few minutes instead.` };
  }
  return null;
}

/**
 * What a list from the file index says when the main process left some of
 * its rows out (gone, moved, or not somewhere Files shows): "412 shown of
 * 418", counts only, never which. Null when none were left out.
 */
export function indexListNote({ shown = 0, dropped = 0 } = {}) {
  if (!(dropped > 0)) return null;
  const n = value => Number(value).toLocaleString();
  return `${n(shown)} shown of ${n(shown + dropped)}`;
}

/**
 * A name cut into its parts for marking where a search's words are:
 * [{ text, match }], from `ranges` ([[start, end], …] in the name's text).
 * The name as one plain part when the ranges don't fit it (a name shown
 * otherwise than its text, as a control character's symbol is the same
 * length but a direction mark's isn't). Drawn as text only.
 */
export function highlightParts(text, ranges, original = text) {
  if (!Array.isArray(ranges) || !ranges.length || typeof text !== 'string' || text.length !== String(original).length) return [{ text, match: false }];
  const parts = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (!(Number.isInteger(start) && Number.isInteger(end) && start >= at && end > start && end <= text.length)) return [{ text, match: false }];
    if (start > at) parts.push({ text: text.slice(at, start), match: false });
    parts.push({ text: text.slice(start, end), match: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}

/**
 * A file chooser's filter (files-pick.cjs: globs only; mime types were
 * turned into globs in the main process) as a test of a name: '*', '?',
 * '[..]' and '[!..]', case-insensitive, the whole name. No globs: every name.
 *
 * Matched by walking the glob, not as a regular expression: a glob is the
 * requesting app's, and "*a*a*a*a*b" as a regex backtracks exponentially on
 * a long name, while a range such as "[z-a]" made the regex throw and the
 * picker with it (a backwards range now matches nothing).
 *
 * Made once for a filter: each glob's tokens, each set's ranges sorted and
 * merged; and each name's characters in both cases once, not at every step
 * (a set's ranges were scanned in three cases at each: a folder of long
 * names took 27 s). Each name's answer is kept while the filter is the one
 * shown, as the folder is drawn again (a sort, a selection).
 */
export function globTest(globs) {
  if (!Array.isArray(globs) || !globs.length) return () => true;
  const matchers = globs.filter(glob => typeof glob === 'string').map(globTokens);
  const answers = new Map(); // a name's text -> whether it's shown
  return name => {
    const text = displayOf(name);
    let shown = answers.get(text);
    if (shown === undefined) {
      const chars = charsOf(text);
      shown = matchers.some(tokens => globMatches(tokens, chars));
      if (answers.size >= MAX_GLOB_ANSWERS) answers.clear();
      answers.set(text, shown);
    }
    return shown;
  };
}
const MAX_GLOB_ANSWERS = 100000;

/** A name as the tokens read it: { text, codes, lower, upper }, each character (a UTF-16 unit) as a number and in each case. */
function charsOf(text) {
  const codes = new Uint16Array(text.length), lower = new Array(text.length), upper = new Array(text.length);
  for (let at = 0; at < text.length; at++) { codes[at] = text.charCodeAt(at); lower[at] = text[at].toLowerCase(); upper[at] = text[at].toUpperCase(); }
  return { text, codes, lower, upper };
}

const STAR = 0, ANY = 1, CHAR = 2, SET = 3;

/** A glob as tokens, each { kind, char, set }: a star, '?', a character (lower case: taken in any case), or a set (`setOf`). */
function globTokens(glob) {
  const tokens = [];
  const add = (kind, char = null, set = null) => tokens.push({ kind, char, set });
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === '*') { if (tokens.at(-1)?.kind !== STAR) add(STAR); continue; }
    if (char === '?') { add(ANY); continue; }
    if (char === '[') {
      const end = glob.indexOf(']', i + 2);
      if (end !== -1) {
        let members = glob.slice(i + 1, end);
        const negated = members.startsWith('!');
        if (negated) members = members.slice(1);
        const ranges = [];
        for (let j = 0; j < members.length; j++) {
          if (members[j + 1] === '-' && j + 2 < members.length) { ranges.push([members[j], members[j + 2]]); j += 2; } else ranges.push([members[j], members[j]]);
        }
        add(SET, null, setOf(ranges, negated));
        i = end;
        continue;
      }
    }
    add(CHAR, char.toLowerCase());
  }
  return tokens;
}

/**
 * A set's ranges ([[from, to]...]) as it's matched: { ranges, negated,
 * ascii }. The ranges sorted and merged where they overlap (a backwards one
 * holds nothing), so a character is looked for by halves; `ascii`, each
 * ASCII character's answer once it's worked out (1 taken, -1 not).
 */
function setOf(ranges, negated) {
  const merged = [];
  for (const [from, to] of ranges.filter(([from, to]) => from <= to).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const last = merged.at(-1);
    if (last && from <= last[1]) { if (to > last[1]) last[1] = to; } else merged.push([from, to]);
  }
  return { ranges: merged, negated, ascii: new Int8Array(128) };
}

/** Whether `char` (one character, or what its case makes of it) is in one of the sorted, separate ranges. */
function inRanges(ranges, char) {
  let low = 0, high = ranges.length - 1, found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (ranges[middle][0] <= char) { found = middle; low = middle + 1; } else high = middle - 1;
  }
  return found >= 0 && char <= ranges[found][1];
}

/** Whether the character at `at` is what a token (not a star) asks for: a set takes it, or it in lower or upper case. */
function tokenTakes(token, chars, at) {
  if (token.kind === ANY) return true;
  if (token.kind === CHAR) return chars.lower[at] === token.char;
  const set = token.set;
  const code = chars.codes[at];
  if (code < 128 && set.ascii[code]) return set.ascii[code] > 0;
  const inSet = inRanges(set.ranges, chars.text[at]) || inRanges(set.ranges, chars.lower[at]) || inRanges(set.ranges, chars.upper[at]);
  const takes = set.negated ? !inSet : inSet;
  if (code < 128) set.ascii[code] = takes ? 1 : -1;
  return takes;
}

/** The whole of a name (`chars`) against the tokens: greedy, back to the last star on a miss (at most glob × name steps). */
function globMatches(tokens, chars) {
  const length = chars.text.length;
  let at = 0, next = 0, star = -1, starAt = 0;
  while (at < length) {
    const token = tokens[next];
    if (token && token.kind !== STAR && tokenTakes(token, chars, at)) { next++; at++; } else if (token?.kind === STAR) { star = next++; starAt = at; } else if (star >= 0) { next = star + 1; at = ++starAt; } else return false;
  }
  while (tokens[next]?.kind === STAR) next++;
  return next === tokens.length;
}

// An app id as the portal gives one (a Flatpak's "org.example.App", a snap's "snap.name"): letters, digits, '.', '_' and '-'.
const APP_ID = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,254}$/;

/**
 * Who asks the file chooser, and for what: "org.example.App asks to open a
 * file". The app id is the portal's, not the app's own words (its title is,
 * so the title never says who asks); anything that isn't plainly an id (a
 * space, a mark that turns text round) is "An app". Drawn as text only.
 */
export function pickAsker({ kind, app, multiple = false, directory = false } = {}) {
  const who = typeof app === 'string' && APP_ID.test(app) ? app : 'An app';
  const what = kind === 'save' ? 'save a file' : kind === 'save-files' ? 'save files' : directory ? 'choose a folder' : multiple ? 'open files' : 'open a file';
  return `${who} asks to ${what}`;
}

/**
 * The chooser's first moments each time it's shown (a request's, or shown
 * again): keys and clicks (PICK_QUIET_EVENTS) are ignored for
 * PICK_QUIET_MS, so an app can't time a request to land under your typing
 * (Enter choosing, a name typed to find). `begin()` as it's shown;
 * `holds()` while it lasts. `now`: the page's clock.
 */
export const PICK_QUIET_MS = 400;
export const PICK_QUIET_EVENTS = Object.freeze(['keydown', 'keypress', 'keyup', 'beforeinput', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'dragstart']);
export function quietTime(ms = PICK_QUIET_MS, now = () => performance.now()) {
  let until = -Infinity;
  return { begin: () => { until = now() + ms; }, holds: () => now() < until };
}
