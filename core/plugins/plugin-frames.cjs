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
 *             settings, boot) runs in its own sandboxed <iframe> and talks
 *             to Core only through the Atmos SDK bridge. "runtime": "frame"
 *             in a manifest is what every plugin gets now, and ignored.
 *
 * Origins
 *   atmos-ext://first-party         shared by framed plugins with full access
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
 * frames of one plugin share both, different sandboxed plugins
 * never do, and none can reach the Atmos page. Each frame document carries
 * a Content-Security-Policy built from the plugin's declared network
 * permissions, so undeclared hosts are refused by the browser itself.
 */

const crypto = require('crypto');
const path = require('path');
const { isAtmos } = require('./atmos-name.cjs');
const { normalizePermissions } = require('./plugin-permissions.cjs');
const { windowWishes } = require('./plugin-windows.cjs');
const { IGNORED_NAMES } = require('./plugin-integrity.cjs');

const SCHEME = 'atmos-ext';
const FIRST_PARTY_HOST = 'first-party';
const SURFACES = ['panel', 'settings', 'boot'];
const CONVENTIONAL_ENTRY = { panel: 'panel.js', settings: 'settings.js', boot: 'boot.js' };
// Folders that are never served to a frame, whatever the plugin.
const UNSERVED_DIRS = new Set(['data', 'tests', 'backups', '_to_delete', '.git']);
// Names the integrity list passes over (plugin-integrity.cjs): never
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
  // Nor does "webrtc": it's in the Connection-Allowlist header (frameConnections).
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
 * A plugin with full access that keeps secrets in its frames' storage
 * (keys, tokens) asks for an origin of its own with "isolation": "origin", so
 * the others with full access — which share one origin, and so one storage
 * partition and one set of windows — can't read its storage or script its
 * frames.
 */
function isIsolated(entry) {
  return entry.access === 'full' && entry.manifest?.isolation === 'origin';
}

function frameHost(entry) {
  if (entry.access === 'sandboxed') return `${entry.kind}-${entry.id}`;
  return isIsolated(entry) ? `${FIRST_PARTY_HOST}-${entry.kind}-${entry.id}` : FIRST_PARTY_HOST;
}

function frameOrigin(entry) {
  return `${SCHEME}://${frameHost(entry)}`;
}

/** URL path of a plugin file inside its frame origin. */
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
 * The Content-Security-Policy for one plugin's frame documents.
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

/**
 * The Connection-Allowlist header (Chromium 152) for the same documents: the
 * hosts above again, held below the page, where it also covers what CSP
 * doesn't: WebRTC (V6), blocked unless "webrtc" is declared, in blank frames
 * of the plugin's own too, and names looked up ahead (dns-prefetch).
 * A WebSocket counts as http(s). Redirects are left to CSP, which checks each
 * hop; the header alone would refuse them all.
 */
function frameConnections({ permissions, libraryOrigins = [] }) {
  const p = normalizePermissions(permissions);
  const hosts = p.network.includes('*') ? ['*://*:*/*'] : p.network.flatMap(host => [`https://${host}/*`, `http://${host}/*`]);
  const allowed = ['response-origin', ...[...libraryOrigins.map(origin => `${origin}/*`), ...hosts].map(pattern => `"${pattern}"`)];
  return `(${allowed.join(' ')}); redirects=allow; webrtc=${p.browser.includes('webrtc') ? 'allow' : 'block'}`;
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
// tags). A plugin's name with them can pass for another's, or Atmos's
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

/** A relative, forward-slash path inside the plugin, or null. */
function safeRelative(value) {
  if (typeof value !== 'string' || !value || value.length > 200) return null;
  const normalized = path.posix.normalize(value.replace(/\\/g, '/'));
  if (normalized.startsWith('../') || normalized === '..' || path.posix.isAbsolute(normalized)) return null;
  if (normalized.split('/').some(part => UNSERVED_DIRS.has(part) || part.startsWith('.') || UNHASHED_NAMES.has(part.toLowerCase()))) return null;
  return normalized;
}

/**
 * What a framed plugin contributes, from manifest "contributes" or, when
 * absent, the conventional entry files. Every label is plain text and every
 * icon is a file inside the plugin, so nothing a plugin declares is
 * ever inserted into the Atmos page as markup.
 */
function describeContributions(entry, files) {
  if (isLibrary(entry)) return [];
  const manifest = entry.manifest && !entry.manifest.invalid ? entry.manifest : {};
  const declared = manifest.contributes && typeof manifest.contributes === 'object' ? manifest.contributes : null;
  const has = file => files.includes(file);
  const wishes = windowWishes(entry);
  const baseLabel = plainLabel(manifest.displayName, titleCase(entry.id));
  const out = [];
  const add = (surface, def, index) => {
    const entryFile = safeRelative(def?.entry ?? CONVENTIONAL_ENTRY[surface]);
    if (!entryFile || !has(entryFile)) return;
    const icon = safeRelative(def?.icon);
    // A plugin with full access that moved into frames may keep the id a panel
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
      // Its panel is its window's title bar; where its boot frame runs (plugin-windows.cjs).
      titleBar: surface === 'panel' && wishes.titleBar,
      runsIn: surface === 'boot' ? wishes.runsIn : null,
      // Whether it may be put to sleep when idle (plugin-frame-sleep.js): a boot frame, whose work is out of
      // sight, only if it says so; any other hidden one, but an app's, whose engine works with it.
      sleeps: surface === 'boot' ? (def?.sleeps === true || def?.starts === 'when-asked') && wishes.runsIn !== 'window' : !wishes.runsIn,
      // Whether it waits to be started until something asks it (a command, a call, a key), then sleeps again.
      whenAsked: surface === 'boot' && def?.starts === 'when-asked' && wishes.runsIn !== 'window',
      // Keys a boot frame hears wherever they are pressed in Atmos (outside
      // text fields): KeyboardEvent.code values such as "Space". Full access.
      keys: surface === 'boot' && entry.access !== 'sandboxed' && Array.isArray(def?.keys)
        ? def.keys.filter(code => typeof code === 'string' && /^[A-Za-z0-9]{1,20}$/.test(code)).slice(0, 8)
        : [],
      // Where Settings shows a settings contribution: the Appearance page,
      // every plugin's. (Settings → Browser, for Atmos Browser's, went
      // when its settings moved to its new tab, Atmos Browser 1.4.0; an
      // older copy's show on Appearance.)
      category: surface !== 'settings' ? '' : 'Appearance',
    });
  };
  for (const surface of SURFACES) {
    const value = declared ? declared[surface] : (has(CONVENTIONAL_ENTRY[surface]) ? {} : undefined);
    if (value === undefined || value === false) continue;
    add(surface, value === true ? {} : value);
  }
  return out;
}

// ── Commands (SDK 1.3) ───────────────────────────────────────────────────────
// rev/ commands a plugin adds to Atmos's command bar, declared in
// "contributes.commands" so Atmos can list them while the plugin's frames
// are away and show them before a sandboxed plugin is approved. Core's
// own names can't be taken.
// Every name and alias of command-list.js's own commands, whether they're
// listed on this computer or not (command-list.test.cjs checks they agree).
const CORE_COMMAND_NAMES = Object.freeze([
  'settings', 'plugins', 'extensions', 'switch', 'theme', 'colour', 'color', 'colours', 'colors', 'font', 'wallpaper', 'reload',
  'output', 'audio', 'sound', 'volume', 'scale', 'terminal', 'files', 'find', 'locate',
  'screenshot', 'snip', 'record', 'recording', 'video', 'sort', 'order', 'restack', 'reset-windows', 'intro',
  'power', 'lock', 'sleep', 'suspend', 'logout', 'log-out', 'reboot', 'restart', 'shutdown', 'poweroff', 'power-off',
]);
const COMMAND_NAME = /^[a-z][a-z0-9-]{0,29}$/;
const MAX_COMMANDS = 30;

/** Text for the bar: one line, no markup characters, at most `max` long. */
function commandText(value, max) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').replace(/[<>&"'`\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
}

/**
 * A plugin's commands as the bar uses them:
 *   [{ name, args, about, takesArgs, suggests }]
 *   name       what follows rev/ (lowercase letters, digits, -; not one of Atmos's)
 *   args       a hint for what it takes ("room or person")
 *   about      a line saying what it does
 *   takesArgs  Enter on the command waits for something typed after it
 *   suggests   the plugin lists choices as you type (atmos.commands.handle's suggest)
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

/**
 * A plugin's slot on the taskbar ("contributes.taskbar", SDK 1.26: true,
 * or { label, icon, click, popup, popupWidth }), or null: { label, icon, click, popup }.
 * What it shows, its frame says (atmos.taskbar.set); whether it's there, the
 * user (taskbar-slots.cjs). `popup` (SDK 1.27): { entry, width }, the script
 * of the small panel a click opens above it, or null; `click` (SDK 1.27): a
 * click is its frame's own (atmos.taskbar.onClick), and opens nothing.
 */
function describeSlot(entry, files) {
  if (isLibrary(entry)) return null;
  const manifest = entry.manifest && !entry.manifest.invalid ? entry.manifest : {};
  const def = manifest.contributes && typeof manifest.contributes === 'object' ? manifest.contributes.taskbar : null;
  if (def !== true && (!def || typeof def !== 'object' || Array.isArray(def))) return null;
  const icon = safeRelative(def.icon);
  const popup = safeRelative(def.popup);
  return {
    // Never Atmos's own name: its button is on the same bar.
    label: [def.label, manifest.displayName].map(name => plainLabel(name, '')).find(name => name && !isAtmos(name)) || titleCase(entry.id),
    icon: icon && icon.endsWith('.svg') && files.includes(icon) ? icon : null,
    click: def.click === true,
    popup: def.click !== true && popup && popup.endsWith('.js') && files.includes(popup)
      ? { entry: popup, width: Number.isFinite(def.popupWidth) ? Math.max(200, Math.min(480, Math.round(def.popupWidth))) : 320 } : null,
  };
}

/** Whether a slot is all it is (a clock): sandboxed, with no panel, widget or command. Its switch in Settings is then its place on the taskbar. */
function isSlotOnly(entry, files) {
  return entry.kind === 'plugin' && entry.access === 'sandboxed' && !!describeSlot(entry, files) && !describeCommands(entry).length
    && describeContributions(entry, files).every(item => item.surface === 'boot' || item.surface === 'settings');
}

const IMPORT_MAP = JSON.stringify({ imports: { 'atmos-sdk': '/__atmos/sdk.js' } });
const IMPORT_MAP_HASH = sha256Base64(IMPORT_MAP);

// ── WebRTC (V6) ──────────────────────────────────────────────────────────────
// A plugin that doesn't declare "webrtc" can't connect with it
// (frameConnections). It's also taken out of its documents by Core's guard,
// so code that looks for it finds it isn't there
// (sdk/no-webrtc.js), their first script, before any of its own. The
// plugin writes the rest of its HTML, so the guard can't be one of its
// own files: Core puts it there as it serves each document.
const NO_WEBRTC = '<script src="/__atmos/no-webrtc.js"></script>';

/**
 * Whether a plugin keeps WebRTC in its frames: it declared "webrtc".
 * Anything that can't be read keeps the guard.
 */
function keepsWebRTC(permissions) {
  try { return normalizePermissions(permissions).browser.includes('webrtc'); } catch { return false; }
}

/**
 * An HTML file of the plugin's own, with the guard as its first script:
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
 * `webrtc`: the plugin declared it, so no guard.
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
  frameCsp, frameConnections, framePermissionsPolicy, describeContributions, describeCommands, describeSlot, isSlotOnly, CORE_COMMAND_NAMES, frameDocument,
  keepsWebRTC, guardDocument, safeRelative, plainLabel, withoutInvisibles,
};
