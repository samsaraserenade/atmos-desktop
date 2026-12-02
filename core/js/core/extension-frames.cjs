'use strict';
/**
 * Framed extensions: where they run, what their frames may load, and what
 * each frame is told about itself.
 *
 * Runtimes
 *   page    — the system services (core/system): part of Core, their code
 *             runs in the Atmos page. Nothing else does.
 *   library — a library service (always full access): its modules run inside the
 *             frames that import them (atmos.library()); it has no frames.
 *   frame   — every other extension: each surface (panel,
 *             settings, boot, effect) runs in its own sandboxed <iframe> and talks
 *             to Core only through the Atmos SDK bridge. "runtime": "frame"
 *             in a manifest is what every extension gets now, and ignored.
 *
 * Origins
 *   atmos-ext://first-party         shared by framed extensions with full access
 *   atmos-ext://first-party-plugin-<id>
 *                                   one with full access and "isolation":
 *                                   "origin" (one that keeps secrets, such as
 *                                   keys, in its storage)
 *   atmos-ext://plugin-<id>         one per sandboxed plugin
 *   atmos-ext://service-<id>        one per sandboxed service
 *
 * ("first-party" in those names is what your data is stored under, from when
 * there was such a thing: changing it would lose it.)
 *
 * An origin is a storage partition (localStorage, IndexedDB) and a process:
 * frames of one extension share both, different sandboxed extensions
 * never do, and none can reach the Atmos page. Each frame document carries
 * a Content-Security-Policy built from the extension's declared network
 * permissions, so undeclared hosts are refused by the browser itself.
 */

const crypto = require('crypto');
const path = require('path');
const { normalizePermissions } = require('./extension-permissions.cjs');
const { IGNORED_NAMES } = require('./extension-integrity.cjs');

const SCHEME = 'atmos-ext';
const FIRST_PARTY_HOST = 'first-party';
// "effect" (SDK 1.12): drawn over your windows in Atmos's effects window, with "overlay" (extension-permissions.cjs).
const SURFACES = ['panel', 'settings', 'boot', 'effect'];
const CONVENTIONAL_ENTRY = { panel: 'panel.js', settings: 'settings.js', boot: 'boot.js', effect: 'effect.js' };
// Folders that are never served to a frame, whatever the extension.
const UNSERVED_DIRS = new Set(['data', 'tests', 'backups', '_to_delete', '.git']);
// Names the integrity list passes over (extension-integrity.cjs): never
// hashed, so never served either. Any case, as the list is read.
const UNHASHED_NAMES = new Set([...IGNORED_NAMES].map(name => name.toLowerCase()));
// Permissions Policy features a frame is delegated for its browser permissions.
const FRAME_FEATURES = {
  geolocation: ['geolocation'],
  'clipboard-read': ['clipboard-read'],
  media: ['camera', 'microphone'],
  'display-capture': ['display-capture'],
  // "midi" gives a frame nothing here: Web MIDI comes only with system-exclusive
  // messages, so Atmos's page opens it and passes on channel messages (atmos.midi).
  // Nor does "webrtc": no policy covers it. Without it, its documents start
  // with Core's guard instead (frameDocument, guardDocument).
};
const BASELINE_FEATURES = ['autoplay', 'clipboard-write', 'fullscreen'];

/**
 * A library service ("library": true) is code its consumers import; it has
 * no lifecycle, UI or state of its own, so it contributes no surfaces and
 * no boot frame, whatever files it ships (ATMOS_CORE_INTEGRATION.md,
 * "Services and libraries").
 */
function isLibrary(entry) {
  return entry.kind === 'service' && entry.manifest?.library === true;
}

function resolveRuntime(entry) {
  if (entry.access === 'system') return 'page';
  if (entry.access !== 'sandboxed' && isLibrary(entry)) return 'library';
  return 'frame';
}

/**
 * An extension with full access that keeps secrets in its frames' storage
 * (keys, tokens) asks for an origin of its own with "isolation": "origin", so
 * the others with full access — which share one origin, and so one storage
 * partition and one set of windows — can't read its storage or script its
 * frames.
 */
function isIsolated(entry) {
  return entry.access === 'full' && entry.manifest?.isolation === 'origin';
}

/**
 * An isolated extension whose data couldn't be moved out of the shared
 * origin this start (entry.originFallback, set by main.js) runs from the
 * shared origin once more, where its data still is.
 */
function frameHost(entry) {
  if (entry.access === 'sandboxed') return `${entry.kind}-${entry.id}`;
  return isIsolated(entry) && !entry.originFallback ? `${FIRST_PARTY_HOST}-${entry.kind}-${entry.id}` : FIRST_PARTY_HOST;
}

const STORAGE_PATTERN = item => typeof item === 'string' && item.length > 0 && item.length <= 100
  && (!item.includes('*') || (item.indexOf('*') === item.length - 1 && item.length > 4));

/**
 * What an isolated extension kept in the shared origin and takes
 * with it to its own ("legacyStorage.sharedOrigin": { "indexedDB": [...],
 * "localStorage": [...] }, exact names or "prefix*" of at least four
 * characters): Core copies it across once, before the extension's frames
 * start there, and deletes the shared copies at a later start. Null when
 * there is nothing to move.
 */
function sharedOriginMove(entry) {
  if (!isIsolated(entry)) return null;
  const declared = entry.manifest?.legacyStorage?.sharedOrigin;
  if (!declared || typeof declared !== 'object') return null;
  const list = value => (Array.isArray(value) ? [...new Set(value.filter(STORAGE_PATTERN))] : []);
  const move = { indexedDB: list(declared.indexedDB), localStorage: list(declared.localStorage) };
  return move.indexedDB.length || move.localStorage.length ? move : null;
}

/**
 * Run in Core's hidden storage page (atmos-app://local/__atmos/storage.html):
 * opens the shared origin's frame and, for a copy, the extension's own, and
 * has them copy `spec` across (or, with `remove`, delete those patterns from
 * the shared origin). Resolves what the export frame reports.
 */
function storageHostScript({ from, to = null, spec = null, remove = null }) {
  return `(async (from, to, spec, remove) => {
    const load = src => new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      const timer = setTimeout(() => reject(new Error('a storage frame did not load')), 20000);
      frame.onload = () => { clearTimeout(timer); resolve(frame); };
      frame.src = src;
      document.body.append(frame);
    });
    const exporter = await load(from + '/__atmos/move.html?role=export');
    const result = new Promise((resolve, reject) => window.addEventListener('message', event => {
      if (event.source !== exporter.contentWindow || !event.data?.atmosMoveResult) return;
      if (event.data.error) reject(new Error(event.data.error)); else resolve(event.data.result);
    }));
    if (remove) {
      exporter.contentWindow.postMessage({ atmosMove: 'remove', ...remove }, from);
      return result;
    }
    const importer = await load(to + '/__atmos/move.html?role=import');
    const channel = new MessageChannel();
    importer.contentWindow.postMessage({ atmosMove: 'port' }, to, [channel.port2]);
    exporter.contentWindow.postMessage({ atmosMove: 'export', spec }, from, [channel.port1]);
    return result;
  })(${JSON.stringify(from)}, ${JSON.stringify(to)}, ${JSON.stringify(spec)}, ${JSON.stringify(remove)})`;
}

/** The Core pages that copy an extension's storage from one origin to another (extension-origin-move.js). */
function moveDocument(role) {
  return '<!doctype html>\n<html><head><meta charset="utf-8"><title></title>'
    + `<script src="/__atmos/move.js" data-role="${role === 'import' ? 'import' : 'export'}"></script>`
    + '</head><body></body></html>\n';
}

function moveCsp(role) {
  return role === 'import'
    ? "default-src 'none'; script-src 'self'"
    : `default-src 'none'; script-src 'self'; frame-src ${SCHEME}:`;
}

/**
 * Database names (or "prefix*" of at least 4 characters) an isolated
 * extension left in the shared origin before it moved out,
 * from "legacyStorage.sharedOriginIndexedDB". Core deletes them once.
 */
function sharedOriginCleanupPatterns(entry) {
  if (!isIsolated(entry)) return [];
  const declared = entry.manifest?.legacyStorage?.sharedOriginIndexedDB;
  return Array.isArray(declared) ? declared.filter(STORAGE_PATTERN) : [];
}

function frameOrigin(entry) {
  return `${SCHEME}://${frameHost(entry)}`;
}

/** URL path of an extension file inside its frame origin. */
function extensionPath(entry, file = '') {
  return `/${entry.kind}s/${entry.id}/${file}`;
}

/** CSP sources for declared network hosts: http(s) and ws(s) for each. */
function networkSources(network) {
  if (network.includes('*')) return ['https:', 'http:', 'wss:', 'ws:'];
  const sources = [];
  for (const host of network) {
    for (const scheme of ['https', 'http', 'wss', 'ws']) sources.push(`${scheme}://${host}`);
  }
  return sources;
}

function sha256Base64(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('base64');
}

/**
 * The Content-Security-Policy for one extension's frame documents.
 * `libraryOrigins` are other frame origins whose library modules it may
 * import (declared with "invokes": ["service:<id>"]).
 */
function frameCsp({ permissions, inlineScriptHashes = [], libraryOrigins = [], scripts = true }) {
  const p = normalizePermissions(permissions);
  const net = networkSources(p.network);
  const directives = {
    'default-src': ["'none'"],
    'script-src': !scripts ? ["'none'"]
      : ["'self'", ...(p.browser.includes('wasm') ? ["'wasm-unsafe-eval'"] : []), ...libraryOrigins, ...inlineScriptHashes.map(hash => `'sha256-${hash}'`)],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', ...net],
    'media-src': ["'self'", 'data:', 'blob:', ...net],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", ...net],
    'worker-src': ["'self'", 'blob:'],
    'frame-src': ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
  };
  return Object.entries(directives).map(([name, values]) => `${name} ${[...new Set(values)].join(' ')}`).join('; ');
}

/** Value for the <iframe allow="…"> attribute. */
function framePermissionsPolicy(permissions) {
  const p = normalizePermissions(permissions);
  const features = new Set(BASELINE_FEATURES);
  for (const name of p.browser) for (const feature of FRAME_FEATURES[name] || []) features.add(feature);
  return [...features].join('; ');
}

// What can't be seen and has no use in a name (Unicode's default-ignorable
// characters): zero-width spaces, the soft hyphen, word joiners, invisible
// operators, fillers, the bidi controls, tags (but for a flag's, 🏴 and its
// tags). An extension's name with them can pass for another's, or Atmos's
// ("\u200bAtmos Browser"). Kept: the zero-width joiner and non-joiner
// (Persian, Indic scripts and emoji need them), the left-to-right and
// right-to-left marks, and variation selectors (an emoji's look, a
// Mongolian letter's form).
const INVISIBLE = /(\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F})|\p{Default_Ignorable_Code_Point}/gu;
const KEPT_INVISIBLE = /^[\u061c\u180b-\u180d\u180f\u200c-\u200f\ufe00-\ufe0f\u{E0100}-\u{E01EF}]$/u;

/** `text` without the characters that can't be seen and have no use in a name (INVISIBLE). */
function withoutInvisibles(text) {
  return String(text ?? '').replace(INVISIBLE, (found, flag) => (flag || KEPT_INVISIBLE.test(found) ? found : ''));
}

/** Text Core may place in its own UI: no markup characters, nothing unseen, bounded length. */
function plainLabel(value, fallback) {
  const text = typeof value === 'string' ? withoutInvisibles(value.replace(/[<>&"'`\u0000-\u001f]/g, '')).trim().slice(0, 60) : '';
  return text || fallback;
}

function titleCase(id) {
  return id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/** A relative, forward-slash path inside the extension, or null. */
function safeRelative(value) {
  if (typeof value !== 'string' || !value || value.length > 200) return null;
  const normalized = path.posix.normalize(value.replace(/\\/g, '/'));
  if (normalized.startsWith('../') || normalized === '..' || path.posix.isAbsolute(normalized)) return null;
  if (normalized.split('/').some(part => UNSERVED_DIRS.has(part) || part.startsWith('.') || UNHASHED_NAMES.has(part.toLowerCase()))) return null;
  return normalized;
}

/**
 * What a framed extension contributes, from manifest "contributes" or, when
 * absent, the conventional entry files. Every label is plain text and every
 * icon is a file inside the extension, so nothing an extension declares is
 * ever inserted into the Atmos page as markup.
 */
function describeContributions(entry, files) {
  if (isLibrary(entry)) return [];
  const manifest = entry.manifest && !entry.manifest.invalid ? entry.manifest : {};
  const declared = manifest.contributes && typeof manifest.contributes === 'object' ? manifest.contributes : null;
  const has = file => files.includes(file);
  const baseLabel = plainLabel(manifest.displayName, titleCase(entry.id));
  const out = [];
  const add = (surface, def, index) => {
    const entryFile = safeRelative(def?.entry ?? CONVENTIONAL_ENTRY[surface]);
    if (!entryFile || !has(entryFile)) return;
    const icon = safeRelative(def?.icon);
    // An extension with full access that moved into frames may keep the id a panel
    // had before ("legacyId"), so saved layouts still find it.
    const legacyId = entry.access !== 'sandboxed' && typeof def?.legacyId === 'string'
      && /^[a-z0-9][a-z0-9-]{0,59}$/.test(def.legacyId) ? def.legacyId : null;
    out.push({
      surface,
      id: legacyId ?? entry.id,
      entry: entryFile,
      label: plainLabel(def?.label, baseLabel),
      icon: icon && has(icon) ? icon : null,
      order: Number.isFinite(def?.order) ? def.order : 0,
      default: surface === 'panel' && def?.default === true,
      // Core draws the panel's frosted glass under the frame where the frame
      // says (atmos.surface.setGlass), following the panel's blur and opacity.
      glass: surface === 'panel' && def?.glass === true,
      // Keys a boot frame hears wherever they are pressed in Atmos (outside
      // text fields): KeyboardEvent.code values such as "Space". Full access.
      keys: surface === 'boot' && entry.access !== 'sandboxed' && Array.isArray(def?.keys)
        ? def.keys.filter(code => typeof code === 'string' && /^[A-Za-z0-9]{1,20}$/.test(code)).slice(0, 8)
        : [],
      // Where Settings shows a settings contribution: the Appearance page,
      // every extension's. (Settings → Browser, for Atmos Browser's, went
      // when its settings moved to its new tab, Atmos Browser 1.4.0; an
      // older copy's show on Appearance.)
      category: surface !== 'settings' ? '' : 'Appearance',
    });
  };
  // An effect is drawn over your windows only with "overlay", which the person approves.
  let overlay = false;
  try { overlay = normalizePermissions(manifest.permissions).overlay; } catch { overlay = false; }
  for (const surface of SURFACES) {
    const value = declared ? declared[surface] : (has(CONVENTIONAL_ENTRY[surface]) ? {} : undefined);
    if (value === undefined || value === false) continue;
    if (surface === 'effect' && !overlay) continue;
    add(surface, value === true ? {} : value);
  }
  return out;
}

// ── Commands (SDK 1.3) ───────────────────────────────────────────────────────
// rev/ commands an extension adds to Atmos's command bar, declared in
// "contributes.commands" so Atmos can list them while the extension's frames
// are away and show them before a sandboxed extension is approved. Core's
// own names can't be taken.
// command-list.js CORE_COMMANDS' names (command-list.test.cjs checks they agree).
const CORE_COMMAND_NAMES = Object.freeze(['settings', 'extensions', 'switch', 'theme', 'font', 'wallpaper', 'reload']);
const COMMAND_NAME = /^[a-z][a-z0-9-]{0,29}$/;
const MAX_COMMANDS = 30;

/** Text for the bar: one line, no markup characters, at most `max` long. */
function commandText(value, max) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').replace(/[<>&"'`\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
}

/**
 * An extension's commands as the bar uses them:
 *   [{ name, args, about, takesArgs, suggests }]
 *   name       what follows rev/ (lowercase letters, digits, -; not one of Atmos's)
 *   args       a hint for what it takes ("room or person")
 *   about      a line saying what it does
 *   takesArgs  Enter on the command waits for something typed after it
 *   suggests   the extension lists choices as you type (atmos.commands.handle's suggest)
 *   aliases    other names typed for it (SDK 1.6: rev/pause for rev/play), at most 3,
 *              never Atmos's names nor another of its own commands' names
 */
function describeCommands(entry) {
  if (isLibrary(entry)) return [];
  const manifest = entry.manifest && !entry.manifest.invalid ? entry.manifest : {};
  const declared = manifest.contributes && typeof manifest.contributes === 'object' ? manifest.contributes.commands : null;
  if (!Array.isArray(declared)) return [];
  const seen = new Set();
  const out = [];
  const nameOf = def => (typeof def?.name === 'string' ? def.name.trim().toLowerCase() : '');
  const ownNames = new Set(declared.map(nameOf));
  const aliased = new Set();
  for (const def of declared) {
    if (out.length >= MAX_COMMANDS) break;
    const name = typeof def?.name === 'string' ? def.name.trim().toLowerCase() : '';
    if (!COMMAND_NAME.test(name) || CORE_COMMAND_NAMES.includes(name) || seen.has(name)) continue;
    seen.add(name);
    out.push({
      name,
      args: commandText(def.args, 40),
      about: commandText(def.about, 120),
      takesArgs: def.takesArgs === true,
      suggests: def.suggests === true,
      ...aliasesOf(def),
    });
  }
  return out;

  function aliasesOf(def) {
    const aliases = [];
    for (const raw of Array.isArray(def.aliases) ? def.aliases : []) {
      const alias = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      if (aliases.length >= 3 || !COMMAND_NAME.test(alias) || CORE_COMMAND_NAMES.includes(alias) || ownNames.has(alias) || aliased.has(alias)) continue;
      aliased.add(alias);
      aliases.push(alias);
    }
    return aliases.length ? { aliases } : {};
  }
}

// ── Inputs and outputs (SDK 1.13) ────────────────────────────────────────────
// What an extension takes and gives on Settings' board (22 Oct: bindings.js):
// "contributes.inputs", each a value it reads (atmos.bindings.inputs()) --
// its own until you wire something into it -- and "contributes.outputs", each
// a value it gives (atmos.bindings.set) that you wire to whatever takes one.
// It never reads anything else of Atmos's this way: only what you wire in.
const BINDING_ID = /^[a-z][a-z0-9-]{0,39}$/;
const BINDING_TYPES = Object.freeze(['number', 'colour', 'toggle', 'choice', 'glass']);
const BINDING_UNITS = Object.freeze(['', 'px', '%', 'deg', 's', 'ms', 'x']);
const OPTION_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const MAX_INPUTS = 16;
const MAX_OUTPUTS = 8;
const finiteIn = (value, low, high) => typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;

/** One input or output as Settings and the bridge take it, or null. */
function describeBinding(def, label) {
  const id = typeof def?.id === 'string' ? def.id.trim() : '';
  const type = def?.type === 'color' ? 'colour' : def?.type;
  if (!BINDING_ID.test(id) || !BINDING_TYPES.includes(type)) return null;
  const out = { id, type, label: plainLabel(def.label, label(id)) };
  if (type === 'number') {
    const min = finiteIn(def.min, -1e6, 1e6) ? def.min : 0;
    const max = finiteIn(def.max, -1e6, 1e6) && def.max > min ? def.max : min + 100;
    const step = finiteIn(def.step, 1e-6, max - min) ? def.step : Math.min(1, max - min);
    Object.assign(out, { min, max, step, unit: BINDING_UNITS.includes(def.unit) ? def.unit : '' });
    out.value = finiteIn(def.value, min, max) ? def.value : min;
  } else if (type === 'colour') {
    out.value = typeof def.value === 'string' && /^#[0-9a-f]{6}$/i.test(def.value) ? def.value.toLowerCase() : '#ffffff';
  } else if (type === 'toggle') {
    out.value = def.value === true;
  } else if (type === 'choice') {
    const seen = new Set();
    out.options = (Array.isArray(def.options) ? def.options : []).filter(option => {
      const value = typeof option?.value === 'string' ? option.value : '';
      if (!OPTION_VALUE.test(value) || seen.has(value)) return false;
      seen.add(value);
      return true;
    }).slice(0, 32).map(option => ({ value: option.value, label: plainLabel(option.label, option.value) }));
    if (out.options.length < 2) return null;
    out.value = out.options.some(option => option.value === def.value) ? def.value : out.options[0].value;
  }
  // A glass input has no value of its own: unwired, the panels' glass (bindings.js inherit).
  return out;
}

/**
 * An extension's inputs and outputs: { label, inputs: [...], outputs: [...] }, each { id, type, label, and its
 * kind of value: min, max, step, unit (a number), options (a choice), value (where it starts) }. At most 16
 * inputs and 8 outputs; one of an id already taken, a type Atmos doesn't have, or a choice of fewer than two
 * is left out.
 */
function describeBindings(entry) {
  const none = { label: '', inputs: [], outputs: [] };
  if (isLibrary(entry)) return none;
  const manifest = entry.manifest && !entry.manifest.invalid ? entry.manifest : {};
  const declared = manifest.contributes && typeof manifest.contributes === 'object' ? manifest.contributes : {};
  const label = id => titleCase(id);
  const list = (defs, max) => {
    const seen = new Set();
    const out = [];
    for (const def of Array.isArray(defs) ? defs : []) {
      if (out.length >= max) break;
      const binding = describeBinding(def, label);
      if (!binding || seen.has(binding.id)) continue;
      seen.add(binding.id);
      out.push(binding);
    }
    return out;
  };
  return { label: plainLabel(manifest.displayName, titleCase(entry.id)), inputs: list(declared.inputs, MAX_INPUTS), outputs: list(declared.outputs, MAX_OUTPUTS) };
}

const IMPORT_MAP = JSON.stringify({ imports: { 'atmos-sdk': '/__atmos/sdk.js' } });
const IMPORT_MAP_HASH = sha256Base64(IMPORT_MAP);

// ── WebRTC (V6) ──────────────────────────────────────────────────────────────
// CSP doesn't cover WebRTC: a peer connection's STUN and TURN servers can be
// any host, whatever "network" lists. So an extension that doesn't declare
// "webrtc" has it taken out of its documents by Core's guard
// (sdk/no-webrtc.js), their first script, before any of its own. The
// extension writes the rest of its HTML, so the guard can't be one of its
// own files: Core puts it there as it serves each document.
const NO_WEBRTC = '<script src="/__atmos/no-webrtc.js"></script>';

/**
 * Whether an extension keeps WebRTC in its frames: it declared "webrtc".
 * Anything that can't be read keeps the guard.
 */
function keepsWebRTC(permissions) {
  try { return normalizePermissions(permissions).browser.includes('webrtc'); } catch { return false; }
}

/**
 * An HTML file of the extension's own, with the guard as its first script:
 * after a doctype at its start (so the page keeps its mode), else before
 * everything. Before everything also means no byte-order mark is read: a
 * UTF-16 one would otherwise turn the guard into other characters. The
 * page is served as UTF-8 (protocol-files.cjs), and the guard is ASCII.
 */
function guardDocument(bytes) {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('latin1');
  // The tokenizer ends a doctype at its first ">", whatever quotes it has.
  const doctype = head.match(/^(?:\xEF\xBB\xBF)?[\t\n\f\r ]*<!doctype[\t\n\f\r ][^>]*>/i);
  const at = doctype ? doctype[0].length : 0;
  return Buffer.concat([bytes.subarray(0, at), Buffer.from(NO_WEBRTC, 'latin1'), bytes.subarray(at)]);
}

/**
 * The HTML document every frame starts from; the SDK loads the entry.
 * `webrtc`: the extension declared it, so no guard.
 */
function frameDocument({ webrtc = false } = {}) {
  return '<!doctype html>\n<html><head><meta charset="utf-8">'
    + (webrtc ? '' : NO_WEBRTC)
    + `<script type="importmap">${IMPORT_MAP}</script>`
    + '<link rel="stylesheet" href="/__atmos/frame.css">'
    + '<script type="module" src="/__atmos/frame.js"></script>'
    + '</head><body></body></html>\n';
}

module.exports = {
  SCHEME, FIRST_PARTY_HOST, IMPORT_MAP_HASH,
  isLibrary, resolveRuntime, frameHost, frameOrigin, extensionPath,
  sharedOriginCleanupPatterns, sharedOriginMove, moveDocument, moveCsp, storageHostScript,
  frameCsp, framePermissionsPolicy, describeContributions, describeCommands, describeBindings, CORE_COMMAND_NAMES, frameDocument,
  keepsWebRTC, guardDocument, safeRelative, plainLabel, withoutInvisibles,
};
