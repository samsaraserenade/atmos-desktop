'use strict';
/**
 * Atmos Browser's web policy: what web pages shown in Atmos may do.
 *
 * Pure (no Electron), so every rule here is unit-tested
 * (web-policy.test.cjs). web-host.cjs applies it to the browser's sessions
 * and to every web contents in them; the browser plugin drives pages
 * through atmos.web and can't change any of it.
 *
 *   sessions      web pages live in partitions of their own, never Atmos's
 *                 (the default session, where atmos-app:// and atmos-ext://
 *                 are served; no handler for them exists in these
 *                 partitions)
 *   preferences   sandboxed, context-isolated, web security on, no Node;
 *                 the only preload is Core's web-page-preload.cjs (Chrome's
 *                 window.chrome members, and the ad blocker's styles and
 *                 scriptlets over two channels Core answers only for the
 *                 page's own address): the page's own scripts can't reach it
 *   identity      Chrome's user agent (no Electron or Atmos token), and
 *                 the client hints Chromium sends with a navigation
 *   navigation    pages are http(s) and about:blank; frames inside them may
 *                 also be about:srcdoc, data: and blob:; Atmos's own schemes,
 *                 files and the browser's internals never; other schemes
 *                 (mailto:, magnet:…) only after asking, and a few that run
 *                 programs on Windows never; without Chromium's sandbox,
 *                 no page at all (noPages)
 *   permissions   denied unless the user allowed that site (the page's,
 *                 whichever of its frames asks); fullscreen (a tab's only),
 *                 pointer lock (a tab's, just after a click or key in it)
 *                 and writing the clipboard need no prompt (as in Chrome)
 *   activation    a pop-up only just after a click or key in the page, one
 *                 each; a download on its own once a page load, more after
 *                 a click (as Chrome's pop-up blocker and download limiter)
 *   downloads     a safe file name, and "Open" only for documents, media
 *                 and archives
 *   site icons    fetched without cookies, and never from a local address
 *                 a page isn't on
 */

// The shortcuts' table (an ES module; Node and Electron's main process
// require one without top-level await).
const keymap = require('../../js/core/keymap.mjs');

// Ordinary tabs: cookies, storage and cache kept on disk (Partitions/atmos-browser).
const PARTITION = 'persist:atmos-browser';
// Private tabs: in memory only, shared by the private tabs open at a time
// and cleared when the last one closes. The web layer asks for this one;
// each private browsing (from the first private tab to the last one
// closing) is given a session of its own, privatePartition(n), so nothing
// the network kept for one (HSTS, say, which clearing doesn't reach) is
// there for the next.
const PRIVATE_PARTITION = 'atmos-browser-private';
const PARTITIONS = Object.freeze([PARTITION, PRIVATE_PARTITION]);
/** The `n`th private browsing's own session, this run: in memory (no "persist:"). */
const privatePartition = n => `${PRIVATE_PARTITION}-${n}`;

/** What every tab's contents run with, whoever asked for what. */
const WEB_PREFERENCES = Object.freeze({
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  plugins: false,
  experimentalFeatures: false,
  enableBlinkFeatures: '',
  // FedCM (navigator.credentials.get({ identity })) exists in Electron but
  // has no dialog, so every request fails, and "Sign in with Google" on
  // other sites stops there. Without it, sites use a sign-in pop-up, as in
  // Firefox and Safari.
  disableBlinkFeatures: 'FedCm',
  navigateOnDragDrop: false,
  spellcheck: false,
  // A page's alert() and confirm() are Electron's dialogs over the Atmos
  // window, with no site named (Electron has no hook to add one). From the
  // second, a box stops that page showing more.
  safeDialogs: true,
  safeDialogsMessage: 'Don’t let this page show more dialogs',
  autoplayPolicy: 'document-user-activation-required',
  // A <webview>'s page is see-through by default (Electron): one that sets
  // no background would show Atmos's wallpaper. Opaque, it gets the
  // browser's own background for its colour scheme, as in Chrome.
  transparent: false,
  // A page's fullscreen fills its window and no more (DECISIONS, 9 November).
  // Electron asks the page and the window hosting it apart: each has this.
  disableHtmlFullscreenWindowResize: true,
});

/**
 * Chrome's own user agent for this Chromium, with no Electron or Atmos
 * token (sites that sniff for embedded browsers look for those).
 */
function chromeUserAgent(chromeVersion = process.versions.chrome) {
  const major = String(chromeVersion || '').split('.')[0] || '0';
  return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/**
 * The brands a page reads from navigator.userAgentData, in Chromium's
 * order: "Chromium" and a made-up "GREASE" brand, both chosen from the major
 * version (Chromium's algorithm, components/embedder_support; Electron adds
 * no brand of its own). The browser's e2e checks it against a real page.
 */
function uaBrands(chromeVersion = process.versions.chrome) {
  const seed = Number(String(chromeVersion || '').split('.')[0]) || 0;
  const chars = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
  const brands = [];
  brands[seed % 2] = { brand: `Not${chars[seed % chars.length]}A${chars[(seed + 1) % chars.length]}Brand`, version: ['8', '99', '24'][seed % 3] };
  brands[(seed + 1) % 2] = { brand: 'Chromium', version: String(seed) };
  return brands;
}

// Which requests get the client hints below: navigations to https and
// localhost. A page's own requests carry them already (Blink adds them),
// but Electron sends none with a navigation, where Chromium sends these
// three by default, one of the ways an embedded Chromium shows (Google's
// sign-in looks for them).
const CLIENT_HINTS_FILTER = Object.freeze({
  urls: Object.freeze(['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*']),
  types: Object.freeze(['mainFrame', 'subFrame']),
});

/** Request headers with the user agent client hints Chromium sends by default added, when they're missing. */
function withClientHints(headers = {}, chromeVersion = process.versions.chrome) {
  if (Object.keys(headers).some(name => /^sec-ch-ua$/i.test(name))) return headers;
  return {
    ...headers,
    'sec-ch-ua': uaBrands(chromeVersion).map(({ brand, version }) => `"${brand}";v="${version}"`).join(', '),
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Linux"',
  };
}

// ── Navigation ───────────────────────────────────────────────────────────────

// Never loaded, top-level or in a frame: Atmos's own schemes (and the ones it
// had: atmos-plugin:, atmos-service:, atmos-resource:), files, the browser's
// internals and script. (about: and data:/blob: are handled below.)
const REFUSED_SCHEMES = new Set([
  'atmos-app:', 'atmos-ext:', 'atmos-resource:', 'atmos-plugin:', 'atmos-service:', 'atmos-files:', 'atmos-wallpaper:',
  'file:', 'filesystem:', 'chrome:', 'chrome-extension:', 'chrome-untrusted:', 'chrome-search:', 'chrome-error:',
  'devtools:', 'javascript:', 'vbscript:', 'view-source:', 'blob:', 'data:', 'about:', 'ws:', 'wss:', 'ftp:',
  'electron:', 'app:', 'jar:', 'res:',
]);

// Other schemes are handed to another program after asking, except these,
// which on Windows run programs, search or open local files, or show help
// content that can run script.
const NEVER_EXTERNAL = new Set([
  'ms-msdt:', 'msdt:', 'search-ms:', 'search:', 'ms-search:', 'ms-officecmd:', 'ms-word:', 'ms-excel:',
  'ms-powerpoint:', 'ms-access:', 'ms-visio:', 'ms-project:', 'ms-publisher:', 'ms-spd:', 'ms-infopath:',
  'ms-settings:', 'ms-appinstaller:', 'ms-cxh:', 'ms-cxh-full:', 'ms-its:', 'mk:', 'its:', 'hcp:', 'ms-help:',
  'shell:', 'mhtml:', 'res:', 'ldap:', 'smb:', 'ms-quick-assist:', 'microsoft-edge:', 'microsoft-edge-holographic:',
  // On Linux, help viewers (Yelp: ghelp:, help:, man:, info:) open local
  // documents with script in them (CVE-2025-3155); no web page needs one.
  'ghelp:', 'help:', 'man:', 'info:',
  // Network shares the file manager mounts (WebDAV, NFS, AFP): a page could
  // have your computer connect to a server of its choosing.
  'dav:', 'nfs:', 'afp:',
]);

/**
 * The address handed to another program once the user said Open. A
 * mailto: loses its attach and attachment fields: mail programs that honour
 * them (Thunderbird, Evolution, KMail) would attach a local file the page
 * named. Everything else goes as it is, field by field (not re-encoded:
 * mail programs read "+" literally).
 */
function externalUrl(url) {
  const text = String(url);
  if (!/^mailto:/i.test(text)) return text;
  const query = text.indexOf('?');
  if (query < 0) return text;
  const hash = text.indexOf('#', query);
  const end = hash < 0 ? text.length : hash;
  const fields = text.slice(query + 1, end).split('&').filter(field => {
    let name = field.split('=')[0];
    try { name = decodeURIComponent(name); } catch { /* as written */ }
    return !/^\s*attach(ment)?\s*$/i.test(name);
  });
  return `${text.slice(0, query)}${fields.length ? `?${fields.join('&')}` : ''}${text.slice(end)}`;
}

function parseUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 8192) return null;
  try { return new URL(value); } catch { return null; }
}

/**
 * What to do with a navigation to `url`:
 *   { action: 'allow' }                    load it
 *   { action: 'external', scheme }         ask, then hand it to another program
 *   { action: 'refuse', reason }           never
 * `frame` is 'top' for the page itself, 'sub' for a frame inside it. A
 * frame never gets 'external': only a page the user is on asks.
 * `noPages`: Chromium's sandbox isn't running (chromium-sandbox.cjs), and
 * this is why: nothing that would load a document is allowed, with it as
 * the reason. about:blank (where a tab starts) still is, and other
 * programs' schemes still ask, as they load nothing here.
 */
function navigationPolicy(url, { frame = 'top', noPages = null } = {}) {
  const verdict = addressPolicy(url, frame);
  if (!noPages || verdict.action !== 'allow' || parseUrl(url).href.toLowerCase() === 'about:blank') return verdict;
  return { action: 'refuse', reason: String(noPages) };
}

function addressPolicy(url, frame) {
  const parsed = parseUrl(url);
  if (!parsed) return { action: 'refuse', reason: 'not a valid address' };
  const scheme = parsed.protocol.toLowerCase();
  if (scheme === 'http:' || scheme === 'https:') {
    if (!parsed.hostname) return { action: 'refuse', reason: 'an address without a host' };
    return { action: 'allow' };
  }
  if (scheme === 'about:') {
    const page = parsed.href.toLowerCase();
    if (page === 'about:blank') return { action: 'allow' };
    if (frame === 'sub' && page === 'about:srcdoc') return { action: 'allow' };
    return { action: 'refuse', reason: `${parsed.href} isn't a web page` };
  }
  if (frame === 'sub' && (scheme === 'data:' || scheme === 'blob:')) return { action: 'allow' };
  if (REFUSED_SCHEMES.has(scheme)) return { action: 'refuse', reason: `${scheme} addresses aren't opened in Atmos Browser` };
  // "C:\…" parses with the one-letter scheme "c:": it's a file on a drive.
  if (/^[a-z]:$/.test(scheme)) return { action: 'refuse', reason: 'files on this computer aren\'t opened in Atmos Browser' };
  if (frame !== 'top') return { action: 'refuse', reason: `a frame can't open ${scheme} links` };
  if (!/^[a-z][a-z0-9+.-]*:$/.test(scheme) || NEVER_EXTERNAL.has(scheme)) {
    return { action: 'refuse', reason: `${scheme} links aren't opened` };
  }
  return { action: 'external', scheme: scheme.slice(0, -1) };
}

/** A navigation Core starts itself (the address bar, a restored tab): http(s) or about:blank only (`noPages`: about:blank only). */
function isLoadable(url, { noPages = null } = {}) {
  return navigationPolicy(url, { frame: 'top', noPages }).action === 'allow';
}

/** The origin a site setting is kept under: http(s) only. */
function siteOf(url) {
  const parsed = parseUrl(url);
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return null;
  return parsed.origin;
}

/**
 * The page a request is for (its site's shield) and the document making it
 * (the ad blocker's $third-party and $domain): { pageUrl, sourceUrl }, each
 * '' when unknown. From the request: its `type` (Electron's resourceType),
 * `url`, `initiator` (initiatorOrigin: the origin of the document that made
 * it), `referrer`; and from the browser: its `frame` ({ url, topUrl,
 * parentUrl, isTop }, null without one: a service worker's requests) and
 * the tab's `contentsUrl`.
 *
 * The browser takes in a navigation's commit after the new page may already
 * be making requests: a page's first requests can find its frame still at
 * the page before (another site, whose shield and context would apply) or
 * at nothing yet (a new tab). The initiator is never behind, so for a
 * request from the top of the page, it is the page when the two disagree.
 */
function requestContext({ type, url, frame = null, contentsUrl: tabUrl = '', referrer = '', initiator = '' }) {
  if (type === 'mainFrame') return { pageUrl: url, sourceUrl: url };
  // The tab's address may be a function, read only when the frame doesn't
  // say (it's an IPC to the renderer's host for every request otherwise).
  let read = null;
  const contentsUrl = () => (typeof tabUrl === 'function' ? (read ??= String(tabUrl() ?? '')) : tabUrl);
  const web = value => (siteOf(value) ? value : '');
  const origin = siteOf(initiator);
  const asking = origin ? `${origin}/` : '';
  // A frame loading: in the context of the page around it.
  if (type === 'subFrame') {
    const pageUrl = web(frame?.topUrl) || web(contentsUrl()) || asking || web(referrer);
    return { pageUrl, sourceUrl: web(frame?.parentUrl) || pageUrl };
  }
  // The page's own document (or a worker of the site's, with no frame).
  if (!frame || frame.isTop) {
    const known = frame ? frame.url : contentsUrl();
    if (asking && siteOf(known) !== origin) return { pageUrl: asking, sourceUrl: asking };
    const pageUrl = web(known) || web(contentsUrl()) || web(referrer);
    return { pageUrl, sourceUrl: pageUrl };
  }
  // A frame's document: the page is the top frame's; the frame asks.
  const pageUrl = web(frame.topUrl) || web(contentsUrl());
  return { pageUrl, sourceUrl: asking || web(frame.url) || pageUrl };
}

// ── Permissions ──────────────────────────────────────────────────────────────

/** What a site may ask the user for; everything else is refused. */
const PROMPTED = Object.freeze(['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read']);
/** What needs no prompt, as in Chrome. */
const FREE = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);

/**
 * The user-facing permissions a Chromium permission request stands for:
 * [] for a free one, null for one that is always refused.
 * `details.mediaTypes` (a request) or `details.mediaType` (a check) says
 * which of camera and microphone "media" means.
 */
function permissionNames(permission, details = {}) {
  if (FREE.has(permission)) return [];
  if (permission === 'media') {
    const types = Array.isArray(details.mediaTypes) ? details.mediaTypes
      : typeof details.mediaType === 'string' && details.mediaType !== 'unknown' ? [details.mediaType] : ['video', 'audio'];
    const names = [];
    if (types.includes('video')) names.push('camera');
    if (types.includes('audio')) names.push('microphone');
    return names.length ? names : null;
  }
  if (permission === 'geolocation' || permission === 'notifications' || permission === 'clipboard-read') return [permission];
  return null;
}

/**
 * The site a permission is asked for and kept under: the page you're on
 * (the tab's top-level origin), whichever of its frames asks, as Chrome
 * does. A frame from another site gets as far as asking only when the page
 * delegated the permission to it (an iframe's allow="camera", which
 * Chromium checks before Atmos is asked), and the question then names the
 * page. Notifications never come from a frame of another origin (Chrome
 * refuses those too). `requestingUrl` is the asking frame's address,
 * `topUrl` the page's. Returns the origin, or null: refused.
 */
function permissionSite(permission, { requestingUrl = '', topUrl = '' } = {}) {
  const top = siteOf(topUrl);
  if (!top) return null;
  const asking = siteOf(requestingUrl);
  if (permission === 'notifications' && asking && asking !== top) return null;
  return top;
}

/**
 * A request: 'allow', 'deny' or 'ask'. `setting(name)` is what the user
 * chose for the site (permissionSite: 'allow', 'block' or undefined).
 * `tab`: whether a tab asks. Only a tab goes fullscreen: Core names the
 * site over it and takes it back with Escape (web-layer.js), which it
 * can't do over a pop-up window.
 * Pointer lock (a game hiding the cursor to steer with the mouse) is a
 * tab's too, and only within USER_ACTIVATION_MS of a click or key in that
 * page (`activated`), as Chrome has it: Chromium leaves that check to the
 * browser, so without it a page could take the mouse as it loads. Escape
 * gives it back (Chromium's own, the page doesn't get the key), and Core
 * says so over the page.
 */
function permissionDecision(permission, details, setting, { origin, tab = true, activated = false } = {}) {
  if (permission === 'fullscreen' && !tab) return 'deny';
  if (permission === 'pointerLock' && !(tab && activated)) return 'deny';
  const names = permissionNames(permission, details);
  if (names === null) return 'deny';
  if (!names.length) return 'allow';
  if (!origin) return 'deny';
  const chosen = names.map(name => setting(name));
  if (chosen.includes('block')) return 'deny';
  if (chosen.every(value => value === 'allow')) return 'allow';
  return 'ask';
}

/** A synchronous check (navigator.permissions, Notification.permission): only what the user allowed. */
function permissionCheck(permission, details, setting, { origin, tab = true } = {}) {
  if ((permission === 'fullscreen' || permission === 'pointerLock') && !tab) return false;
  const names = permissionNames(permission, details);
  if (names === null) return false;
  if (!names.length) return true;
  return !!origin && names.every(name => setting(name) === 'allow');
}

// ── What a page may do because you just used it ────────────────────────────

/** How long a click or key counts (Chrome's transient user activation). */
const USER_ACTIVATION_MS = 5000;
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'ScrollLock',
  'Fn', 'FnLock', 'Hyper', 'Super', 'Symbol', 'SymbolLock', 'OS']);

/**
 * Whether an input event Electron reports for a page is the user using it
 * (HTML's activation-triggering events, as Chromium has them): a mouse
 * button pressed, a tap, or a key pressed that the page gets (not one held
 * down and repeating, not Escape or a modifier alone, not the browser's
 * own shortcut). `input` is a before-input-event Input, a
 * before-mouse-event MouseInputEvent or an input-event InputEvent.
 */
function activatesUser(input) {
  if (!input || typeof input.type !== 'string') return false;
  if (input.type === 'mouseDown' || input.type === 'touchEnd' || input.type === 'gestureTap') return true;
  if (input.type !== 'keyDown' && input.type !== 'rawKeyDown') return false;
  const key = String(input.key || '');
  if (input.isAutoRepeat || !key || key === 'Escape' || MODIFIER_KEYS.has(key)) return false;
  return shortcutFor({ ...input, type: 'keyDown' }) === null;
}

/**
 * When each page (or the Atmos window) was last used, and what that use
 * has paid for: a pop-up opens only within USER_ACTIVATION_MS of a click
 * or key in the page that opens it, one per click (Chrome consumes the
 * activation the same way). `now` for the tests.
 */
function createActivations({ now = () => Date.now(), lifespan = USER_ACTIVATION_MS } = {}) {
  const pages = new Map(); // id -> { at, used: Set }
  const fresh = entry => !!entry && now() - entry.at < lifespan;
  return {
    /** The user clicked, tapped or pressed a key in `id`. */
    activate(id) { pages.set(id, { at: now(), used: new Set() }); },
    /** When `id` was last used (0: never). */
    lastAt: id => pages.get(id)?.at || 0,
    /** Whether `id` was used just now, and that use hasn't paid for `what` yet; if so it has now. */
    take(id, what) {
      const entry = pages.get(id);
      if (!fresh(entry) || entry.used.has(what)) return false;
      entry.used.add(what);
      return true;
    },
    forget(id) { pages.delete(id); },
  };
}

// ── "Leave site?" ────────────────────────────────────────────────────────────

/** After you answer Cancel, how long the same page's next "Leave site?" are answered Cancel without asking. */
const LEAVE_QUIET_MS = 30_000;
/** …unless you did something yourself this recently (a click or key in it, Back, the address bar). */
const LEAVE_ACTED_MS = 2_000;

/**
 * Whether to ask "Leave site?" for a page that objects to being left. A
 * page can start one navigation after another to bring it back as soon as
 * it's answered (and where the question can't be asked without waiting,
 * web-host.cjs, it holds all of Atmos while it's up). After a Cancel (`refusedAt`) the
 * page stays, without a question, for half a minute (Chrome's "prevent
 * this page from creating additional dialogs"), unless you just acted
 * yourself (`actedAt`, after that Cancel).
 */
function askBeforeLeaving({ refusedAt = 0, actedAt = 0, now = Date.now() } = {}) {
  if (!refusedAt || now - refusedAt >= LEAVE_QUIET_MS) return true;
  return actedAt > refusedAt && now - actedAt < LEAVE_ACTED_MS;
}

// ── Downloads ────────────────────────────────────────────────────────────────

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/i;
const MAX_NAME = 200;

function splitExtension(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot >= name.length - 16 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/**
 * A file name that is safe to save anywhere: no folders, no characters
 * Windows refuses, no reserved device names, no leading or trailing dots
 * and spaces, at most 200 characters with its extension kept. Falls back
 * to the last part of the address, then to "download".
 */
function downloadName(suggested, url = '') {
  const clean = value => String(value ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, '')
    // Other invisible format characters (zero-width spaces, BOM, soft
    // hyphen, tags) that make one name look like another; a zero-width
    // joiner stays between two emoji, where it joins them into one.
    .replace(/\p{Cf}/gu, (char, at, all) => (char === '\u200d' && /\p{Extended_Pictographic}\ufe0f?$/u.test(all.slice(0, at)) && /^\p{Extended_Pictographic}/u.test(all.slice(at + 1)) ? char : ''))
    .split(/[\\/]/).pop()
    .replace(/[<>:"|?*]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  let name = clean(suggested);
  if (!name) {
    const parsed = parseUrl(url);
    let last = '';
    try { last = decodeURIComponent((parsed?.pathname || '').split('/').pop() || ''); } catch { last = ''; }
    name = clean(last);
  }
  if (!name) name = 'download';
  if (WINDOWS_RESERVED.test(name.split('.')[0].trim())) name = `_${name}`;
  if (name.length > MAX_NAME) {
    const [base, extension] = splitExtension(name);
    name = `${base.slice(0, MAX_NAME - extension.length).replace(/[\s.]+$/, '')}${extension}`;
  }
  return name;
}

/** `name`, or "name (1).ext", "name (2).ext"… the first that `exists` says is free. */
function uniqueName(name, exists) {
  if (!exists(name)) return name;
  const [base, extension] = splitExtension(name);
  for (let n = 1; n < 10000; n += 1) {
    const candidate = `${base} (${n})${extension}`;
    if (!exists(candidate)) return candidate;
  }
  return `${base} (${Date.now()})${extension}`;
}

// What "Open" hands to the file's default program: documents, images,
// audio, video, text and archives. Everything else gets "Show in folder"
// only: programs and scripts, and the many Windows types that run or
// fetch something when opened (.rdp, .one, .msu, .wsb, .theme, .jnlp,
// .iqy…), web pages and SVG (the default browser runs their script),
// macro-enabled Office files, disk images. A list of what may open, not of
// what may not, so a type nobody thought of stays shut.
const OPENABLE_EXTENSIONS = new Set([
  'pdf', 'txt', 'text', 'log', 'md', 'csv', 'tsv', 'epub',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'odg',
  'png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'avif', 'bmp', 'ico', 'tif', 'tiff', 'heic', 'heif',
  'mp3', 'wav', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'wma', 'mid', 'midi',
  'mp4', 'm4v', 'webm', 'mkv', 'mov', 'avi', 'wmv', 'ogv', 'mpg', 'mpeg', '3gp',
  'zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst',
]);

/** Whether Atmos may open a downloaded file with its default program (OPENABLE_EXTENSIONS). */
function openableDownload(name) {
  const [, extension] = splitExtension(String(name || ''));
  return OPENABLE_EXTENSIONS.has(extension.replace(/^\./, '').toLowerCase());
}

// ── Keys ─────────────────────────────────────────────────────────────────────

/**
 * Atmos's and the browser's own shortcuts, taken before a page sees them
 * (Electron's before-input-event): a command name ('switcher', 'command-bar',
 * or one of the browser's), or null for keys that
 * belong to the page. The table is keymap.mjs, shared with Atmos's page, the
 * SDK and Settings. Single keys are never taken from a page.
 */
function shortcutFor(input) {
  if (!input || input.type !== 'keyDown') return null;
  const item = keymap.bindingFor(input);
  return item ? keymap.commandOf(item) : null;
}

/**
 * A mouse's own back and forward buttons (Electron's MouseInputEvent
 * button "back" / "forward"), as Chrome has them: the tab goes back or
 * forward when the button is released. Windows also reports these as an
 * app command on the window ("browser-backward"); that one isn't used, so a
 * press moves once, in the tab under the pointer.
 */
function mouseCommand(mouse) {
  if (!mouse || mouse.type !== 'mouseUp') return null;
  return mouse.button === 'back' || mouse.button === 'forward' ? mouse.button : null;
}

// ── Site icons ───────────────────────────────────────────────────────────────
//
// A site's icon is untrusted image data. It's decoded in a renderer of its
// own (web-host.cjs: sandboxed, in ICON_PARTITION, which has no network and
// nothing else in it), never in the browser's UI frames, which can do more
// than a page can, nor in the main process. What comes back is ICON_SIZE²
// raw pixels, checked here, which Core encodes as a PNG itself.

const ICON_PARTITION = 'atmos-browser-icons';
const ICON_SIZE = 32;
const ICON_MAX_BYTES = 256 * 1024;
// Set as Wallpaper's animations are decoded and made a video in a page of
// this scheme (web-host.cjs wallpaperVideo): WebCodecs' ImageDecoder and
// VideoEncoder are there only in a secure context, which about:blank isn't.
// main.js makes it privileged (standard and secure, and nothing more: no
// fetch, no CORS, no service workers), and only ICON_PARTITION's session
// serves it: one empty page whose policy loads nothing.
const DECODER_SCHEME = 'atmos-decoder';
const DECODER_URL = `${DECODER_SCHEME}://page/`;
const DECODER_PRIVILEGES = Object.freeze({ standard: true, secure: true });

/** An IPv4 address (as the URL parser writes one) in a range that isn't the public internet. */
function localIPv4(host) {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224
    || (a === 192 && b === 0 && c === 0); // IETF protocol assignments (DS-Lite's 192.0.0.0/29 among them)
}

/** An IPv6 address (brackets, a zone and a dotted IPv4 tail allowed) as its eight groups, or null. */
function ipv6Groups(text) {
  let address = String(text || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (dotted) {
    const v4 = dotted[2].split('.').map(Number);
    if (v4.some(part => part > 255)) return null;
    address = `${dotted[1]}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  return groups.every(group => /^[0-9a-f]{1,4}$/.test(group)) ? groups.map(group => parseInt(group, 16)) : null;
}

/**
 * An IPv6 address that isn't the public internet: loopback and unspecified,
 * unique-local, link-local, site-local, multicast, and every way of
 * writing an IPv4 address inside one (compatible, mapped, translated,
 * NAT64's well-known prefix, 6to4), judged as that IPv4 address.
 * Unparseable: local.
 */
function localIPv6(text) {
  const groups = ipv6Groups(text);
  if (!groups) return true;
  const [a, b, c, d, e, f, g, h] = groups;
  const v4 = (high, low) => localIPv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  const zeros = (...values) => values.every(value => value === 0);
  if (zeros(a, b, c, d, e, f)) return v4(g, h);                       // ::, ::1, ::a.b.c.d
  if (zeros(a, b, c, d, e) && f === 0xffff) return v4(g, h);          // ::ffff:a.b.c.d
  if (zeros(a, b, c, d) && e === 0xffff && f === 0) return v4(g, h);  // ::ffff:0:a.b.c.d
  if (a === 0x64 && b === 0xff9b && zeros(c, d, e, f)) return v4(g, h); // 64:ff9b::a.b.c.d
  if (a === 0x64 && b === 0xff9b && c === 1) return true;             // 64:ff9b:1::/48, NAT64 for local use (RFC 8215)
  if (a === 0x2002) return v4(b, c);                                  // 6to4
  return (a & 0xfe00) === 0xfc00 || (a & 0xffc0) === 0xfe80 || (a & 0xffc0) === 0xfec0 || (a & 0xff00) === 0xff00;
}

/** Whether an IP address (as a resolver reports it, v4 or v6) isn't on the public internet. */
function isLocalAddress(address) {
  const text = String(address || '');
  return /^\d+(?:\.\d+){3}$/.test(text) ? localIPv4(text) : localIPv6(text);
}

/** A host as iconFetchAllowed compares them: lower case, no trailing dot. */
const plainHost = parsed => parsed.hostname.toLowerCase().replace(/\.$/, '');

/**
 * Whether Core may fetch a page's icon from `iconUrl` for the page at
 * `pageUrl`. The fetch is Core's, not the page's: the rules on what a
 * page may reach don't apply to it, so the page mustn't be able to point
 * it at your network. http(s) only, and not a local address (loopback, a
 * private or link-local range, localhost, *.local, a name without a dot)
 * unless the page is on that same host (a local server's own icon, or an
 * intranet site's). A name that only resolves to a local address isn't
 * caught here: web-host.cjs resolves it first (iconLookup), then connects
 * to the addresses it checked, so the name resolving differently by then
 * (DNS rebinding) gains nothing. What that leaves: the page's own name
 * doing so, for a blind GET without cookies.
 */
function iconFetchAllowed(iconUrl, pageUrl) {
  const icon = parseUrl(iconUrl);
  if (!icon || (icon.protocol !== 'https:' && icon.protocol !== 'http:') || !icon.hostname || icon.username || icon.password) return false;
  const host = plainHost(icon);
  const page = parseUrl(pageUrl);
  if (page && (page.protocol === 'https:' || page.protocol === 'http:') && plainHost(page) === host) return true;
  if (host.startsWith('[')) return !localIPv6(host);
  if (/^\d+(?:\.\d+){3}$/.test(host)) return !localIPv4(host);
  return host.includes('.') && host !== 'localhost' && !host.endsWith('.localhost') && !host.endsWith('.local')
    && !host.endsWith('.internal') && !host.endsWith('.home.arpa') && !host.endsWith('.lan');
}

/** A public name, as iconFetchAllowed reads one: not an IP address, localhost, a .local name or one without a dot. */
function publicName(host) {
  if (!host || host.startsWith('[') || /^\d+(?:\.\d+){3}$/.test(host)) return false;
  return host.includes('.') && host !== 'localhost' && !host.endsWith('.localhost') && !host.endsWith('.local')
    && !host.endsWith('.internal') && !host.endsWith('.home.arpa') && !host.endsWith('.lan') && !host.endsWith('.test');
}

/**
 * Automatic https (Chrome's HTTPS-Upgrades): the https address to try first
 * for a page at `url`, or null. Only plain http on its usual port to a
 * public name (not an address on your network, which rarely has https, nor
 * a port of its own), without a user name, and not a site already found to
 * have no https (`httpOnly`, its host: web-host.cjs keeps them). The page
 * falls back to http, saying so, when https fails.
 */
function httpsUpgrade(url, httpOnly = new Set()) {
  const parsed = parseUrl(url);
  if (!parsed || parsed.protocol !== 'http:' || parsed.port || parsed.username || parsed.password) return null;
  const host = plainHost(parsed);
  if (!publicName(host) || httpOnly.has(host)) return null;
  parsed.protocol = 'https:';
  return parsed.href;
}

/**
 * Whether a failed page tried over https (automatic https) falls back to
 * http: the connection or its security failed (refused, reset, closed, a
 * TLS or certificate error, timed out). Not when the network itself is out
 * (offline, a name that doesn't resolve, the network changed): http would
 * fail as well, and the site would be remembered as having no https.
 */
function httpsFallbackError(code) {
  if (![-105, -106, -109, -137].includes(code) && code <= -100 && code > -300) return true;
  return false;
}

/**
 * Chrome's insecure download blocking: a download a secure page started
 * that comes, or passes on its way, over plain http (not from your own
 * machine). `chain` is the download's addresses, redirects included.
 */
function insecureDownload(chain, pageUrl) {
  const page = parseUrl(pageUrl);
  if (!page || page.protocol !== 'https:') return false;
  const links = chain || [];
  return links.some((link, index) => {
    // An http address Atmos itself upgraded (the next hop is the same over https) wasn't fetched over http.
    if (/^http:/i.test(link) && typeof links[index + 1] === 'string' && links[index + 1] === link.replace(/^http:/i, 'https:')) return false;
    const hop = parseUrl(link);
    if (!hop || hop.protocol !== 'http:') return false;
    const host = plainHost(hop);
    return !(host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]');
  });
}

/**
 * The name to resolve before fetching an icon iconFetchAllowed allowed,
 * whose addresses must all be public (isLocalAddress), or null: the page's
 * own host, or an address already judged.
 */
function iconLookup(iconUrl, pageUrl) {
  const icon = parseUrl(iconUrl);
  if (!icon) return null;
  const host = plainHost(icon);
  const page = parseUrl(pageUrl);
  if ((page && plainHost(page) === host) || host.startsWith('[') || /^\d+(?:\.\d+){3}$/.test(host)) return null;
  return host;
}

/**
 * The bytes of a `data:image/…` address (base64 or percent-encoded), or null:
 * { type, bytes }, at most `maxBytes`.
 */
function imageDataUrlBytes(url, maxBytes = ICON_MAX_BYTES) {
  if (typeof url !== 'string' || url.length > maxBytes * 1.4 + 200) return null;
  const match = url.match(/^data:(image\/[a-z0-9.+-]+)((?:;[a-z0-9-]+=[^;,]*)*)(;base64)?,(.*)$/is);
  if (!match) return null;
  let bytes;
  try {
    bytes = match[3] ? Buffer.from(match[4], 'base64') : Buffer.from(decodeURIComponent(match[4]), 'utf8');
  } catch { return null; }
  if (!bytes.length || bytes.length > maxBytes) return null;
  return { type: match[1].toLowerCase(), bytes };
}

/** How many frames a GIF's blocks hold, counted up to 2, or as far as it isn't cut short. */
function gifFrames(bytes) {
  if (bytes.length < 13) return 0;
  let at = 13;
  if (bytes[10] & 0x80) at += 3 * (2 << (bytes[10] & 7)); // its global colour table
  // Data sub-blocks: a length byte, then that much, until a 0.
  const skipBlocks = () => {
    while (at < bytes.length) {
      const length = bytes[at];
      at += 1 + length;
      if (!length) return true;
    }
    return false;
  };
  let frames = 0;
  while (at < bytes.length && frames < 2) {
    const kind = bytes[at];
    if (kind === 0x21) { at += 2; if (!skipBlocks()) break; continue; } // an extension: its label, then its blocks
    if (kind !== 0x2c || at + 10 > bytes.length) break;                // not an image (the trailer, or nonsense)
    const packed = bytes[at + 9];
    at += 10;
    if (packed & 0x80) at += 3 * (2 << (packed & 7));                  // its local colour table
    at += 1;                                                          // LZW's minimum code size
    frames += 1;
    if (!skipBlocks()) break;
  }
  return frames;
}

/**
 * Whether an image (its bytes, of `type` as wallpaper-source.cjs
 * imageTypeOf reads them) moves: a GIF of more than one frame, a PNG with
 * an animation control chunk (APNG), a WebP marked animated, an AVIF image
 * sequence. Set as Wallpaper draws a still image again (web-host.cjs
 * wallpaperPng) and makes an animation a video (wallpaperVideo): one frame
 * of it would be a still wallpaper.
 */
function animatedImage(bytes, type) {
  if (!Buffer.isBuffer(bytes)) return false;
  if (type === 'image/gif') return gifFrames(bytes) > 1;
  if (type === 'image/png') {
    for (let at = 8; at + 8 <= bytes.length;) {
      const kind = bytes.toString('latin1', at + 4, at + 8);
      if (kind === 'acTL') return true;
      if (kind === 'IDAT' || kind === 'IEND') return false;
      at += 12 + bytes.readUInt32BE(at);
    }
    return false;
  }
  if (type === 'image/webp') return bytes.length > 20 && bytes.toString('latin1', 12, 16) === 'VP8X' && (bytes[20] & 0x02) !== 0;
  if (type === 'image/avif') {
    // Its brands (the file type box's): an image sequence is "avis".
    const end = bytes.length >= 8 && bytes.toString('latin1', 4, 8) === 'ftyp' ? Math.min(bytes.readUInt32BE(0), bytes.length) : 0;
    for (let at = 8; at + 4 <= end; at += at === 8 ? 8 : 4) if (bytes.toString('latin1', at, at + 4) === 'avis') return true;
    return false;
  }
  return false;
}

// Set as Wallpaper on a page's animation: the video Core makes of it
// (web-host.cjs wallpaperVideo) is at most…
const WALLPAPER_VIDEO_MAX_MS = 60_000;                // …a minute long…
const WALLPAPER_VIDEO_MAX_FRAMES = 3600;              // …of 3,600 frames (60 a second, for that minute)…
const WALLPAPER_VIDEO_MAX_BYTES = 256 * 1024 * 1024;  // …and 256 MB, the file as Core writes it…
const WALLPAPER_VIDEO_LONG_SIDE = 3840;               // …and 4K, either way round: a larger one is scaled down
const WALLPAPER_VIDEO_SHORT_SIDE = 2160;
// VP9, profile 0 (4:2:0, 8 bits), level 5.1 (4K): Chromium encodes it in
// software, and decodes it on the GPU where it can (VA-API, NVIDIA's too).
const WALLPAPER_VIDEO_CODEC = 'vp09.00.51.08';

/**
 * The video's size for an animation `width` × `height`: its own, or scaled
 * down to fit 4K (3840 × 2160, or 2160 × 3840 for a tall one), its shape
 * kept; each side even, as 4:2:0 video's are.
 */
function wallpaperVideoSize(width, height) {
  const tall = height > width;
  const scale = Math.min(1, (tall ? WALLPAPER_VIDEO_SHORT_SIDE : WALLPAPER_VIDEO_LONG_SIDE) / width, (tall ? WALLPAPER_VIDEO_LONG_SIDE : WALLPAPER_VIDEO_SHORT_SIDE) / height);
  const even = side => Math.max(2, 2 * Math.round(side * scale / 2));
  return { width: even(width), height: even(height) };
}

/**
 * Its bitrate (the encoder's aim, not a limit): 0.15 bits a pixel at 30
 * frames a second, between 2 and 24 Mbit/s. A minute at 24 is 180 MB.
 */
function wallpaperVideoBitrate({ width, height }) {
  return Math.round(Math.min(24e6, Math.max(2e6, width * height * 30 * 0.15)));
}

/**
 * The encoded frames the decoder page gave back ([{ time, key, data }]:
 * each one's start in microseconds, as VideoEncoder's chunks have it,
 * whether it's a key frame, its bytes), lasting `duration` microseconds in
 * all, checked: at least one, at most WALLPAPER_VIDEO_MAX_FRAMES, a key
 * frame first at 0, each later than the one before (in whole
 * milliseconds) and before the end, none empty, WALLPAPER_VIDEO_MAX_BYTES
 * at most together, a minute at most. As webm.cjs webmVideo takes them:
 * { frames: [{ time (ms), key, data (a Buffer) }], duration (ms) }. Throws
 * what's wrong.
 */
function wallpaperVideoFrames(chunks, duration) {
  if (!Number.isSafeInteger(duration) || duration <= 0) throw new Error('it has no length');
  if (duration > WALLPAPER_VIDEO_MAX_MS * 1000) throw new Error('it lasts longer than a minute');
  if (!Array.isArray(chunks) || !chunks.length) throw new Error('no frames came back');
  if (chunks.length > WALLPAPER_VIDEO_MAX_FRAMES) throw new Error('too many frames came back');
  const total = Math.round(duration / 1000);
  const frames = [];
  let bytes = 0;
  for (const chunk of chunks) {
    const time = Number.isSafeInteger(chunk?.time) && chunk.time >= 0 ? Math.round(chunk.time / 1000) : NaN;
    if (!(time < total) || (frames.length ? time <= frames.at(-1).time : time !== 0)) throw new Error('its frames came back out of order');
    if (!ArrayBuffer.isView(chunk.data) || !chunk.data.byteLength) throw new Error('a frame came back empty');
    if (!frames.length && chunk.key !== true) throw new Error('its first frame isn’t a key frame');
    bytes += chunk.data.byteLength;
    if (bytes > WALLPAPER_VIDEO_MAX_BYTES) throw new Error('the video is too large');
    frames.push({ time, key: chunk.key === true, data: Buffer.from(chunk.data.buffer, chunk.data.byteOffset, chunk.data.byteLength) });
  }
  return { frames, duration: total };
}

/**
 * The decoder's answer, ICON_SIZE² pixels as RGBA (unpremultiplied, as a
 * canvas gives them), as premultiplied BGRA for nativeImage.createFromBitmap;
 * null for anything else.
 */
function iconBitmap(rgba, size = ICON_SIZE) {
  if (!Buffer.isBuffer(rgba) || rgba.length !== size * size * 4) return null;
  const out = Buffer.alloc(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    out[i] = Math.round((rgba[i + 2] * a) / 255);
    out[i + 1] = Math.round((rgba[i + 1] * a) / 255);
    out[i + 2] = Math.round((rgba[i] * a) / 255);
    out[i + 3] = a;
  }
  return out;
}

// ── What a page plays ───────────────────────────────────────────────────────
//
// A page's preload (web-page-preload.cjs) reports what plays in it: the
// Media Session's metadata the page set, and its media elements' state.
// All of it is the page's to make up, so Core takes only plain, bounded
// values, and fetches the artwork itself (as a site icon is fetched: no
// cookies, public addresses only) and draws it again as its own JPEG.

const ARTWORK_SIZE = 384;               // pixels a side, as Core draws it again
const ARTWORK_MAX_BYTES = 8 * 1024 * 1024;  // what Core fetches of one (drawn again at ARTWORK_SIZE: a large WebP is fine)
const MEDIA_ACTIONS = Object.freeze(['toggle', 'next', 'previous', 'seek']);

const mediaText = (value, max) => (typeof value === 'string'
  ? value.slice(0, max * 2).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null
  : null);
const seconds = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1e9 ? value : null);

/**
 * A page's report, as Core keeps it: { title, artist, album, artwork:
 * [{ src, sizes }], playing, position, duration, actions }, or null.
 */
function cleanMediaReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) return null;
  const artwork = [];
  for (const item of Array.isArray(report.artwork) ? report.artwork.slice(0, 10) : []) {
    const src = typeof item?.src === 'string' && item.src.length <= 4096 && /^(https?:|data:image\/)/i.test(item.src) ? item.src : null;
    if (src && !src.startsWith('data:') && !/^https?:\/\/[^\s]+$/i.test(src)) continue;
    if (src) artwork.push({ src, sizes: typeof item.sizes === 'string' ? item.sizes.slice(0, 100) : '' });
  }
  const duration = seconds(report.duration);
  const position = seconds(report.position);
  return {
    title: mediaText(report.title, 300),
    artist: mediaText(report.artist, 300),
    album: mediaText(report.album, 300),
    artwork,
    playing: report.playing === true,
    position: position == null ? null : duration == null ? position : Math.min(position, duration),
    duration: duration && duration > 0 ? duration : null,
    actions: MEDIA_ACTIONS.filter(action => Array.isArray(report.actions) && report.actions.includes(action)),
  };
}

/**
 * Which of a page's artwork to fetch: the smallest at least ARTWORK_SIZE a
 * side, else the largest; one without sizes counts as large enough only
 * when nothing says its size.
 */
function pickArtwork(artwork) {
  if (!Array.isArray(artwork) || !artwork.length) return null;
  const side = item => {
    const sizes = String(item.sizes || '').toLowerCase().split(/\s+/).map(size => /^(\d+)x(\d+)$/.exec(size)).filter(Boolean);
    return sizes.length ? Math.max(...sizes.map(match => Math.min(Number(match[1]), Number(match[2])))) : null;
  };
  const sized = artwork.map(item => ({ item, side: side(item) }));
  const known = sized.filter(entry => entry.side != null);
  if (!known.length) return artwork.at(-1).src;
  const bigEnough = known.filter(entry => entry.side >= ARTWORK_SIZE).sort((a, b) => a.side - b.side);
  return (bigEnough[0] || known.sort((a, b) => b.side - a.side)[0]).item.src;
}

// ── Zoom ─────────────────────────────────────────────────────────────────────

const ZOOM_FACTORS = Object.freeze([0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]);

/** The next zoom factor from `current`: 'in', 'out' or 'reset'. */
function nextZoom(current, direction) {
  if (direction === 'reset') return 1;
  const value = Number.isFinite(current) && current > 0 ? current : 1;
  if (direction === 'in') return ZOOM_FACTORS.find(factor => factor > value + 0.001) ?? ZOOM_FACTORS.at(-1);
  if (direction === 'out') return [...ZOOM_FACTORS].reverse().find(factor => factor < value - 0.001) ?? ZOOM_FACTORS[0];
  return value;
}

// ── <webview> attachment ─────────────────────────────────────────────────────

// Attributes a <webview> could use to change what its page runs with.
const CONTROLLED_PARAMS = ['preload', 'nodeintegration', 'nodeintegrationinsubframes', 'plugins', 'disablewebsecurity',
  'webpreferences', 'allowpopups', 'useragent', 'httpreferrer', 'enableblinkfeatures', 'disableblinkfeatures', 'enableremotemodule'];

/**
 * Whether a <webview> may attach, and with what. Only Core's web layer in
 * the Atmos page (the window's own page, atmos-app://local/) makes them:
 * in a browser partition, starting blank (Core navigates it afterwards,
 * through the same checks as the address bar). Whatever the element asked
 * for, the page runs with WEB_PREFERENCES.
 */
function webviewAttachment({ fromAtmosPage, params }) {
  if (!fromAtmosPage) return { ok: false, reason: 'only the Atmos page attaches web pages' };
  const partition = params?.partition;
  if (!PARTITIONS.includes(partition)) return { ok: false, reason: `not a browser partition (${partition || 'default'})` };
  const src = params?.src || 'about:blank';
  if (src !== 'about:blank') return { ok: false, reason: 'a web page starts blank' };
  const cleanParams = { ...params, src: 'about:blank', partition };
  for (const name of CONTROLLED_PARAMS) delete cleanParams[name];
  return { ok: true, webPreferences: { ...WEB_PREFERENCES, partition }, params: cleanParams };
}

module.exports = {
  PARTITION, PRIVATE_PARTITION, PARTITIONS, privatePartition, WEB_PREFERENCES, PROMPTED, ZOOM_FACTORS,
  ICON_PARTITION, ICON_SIZE, ICON_MAX_BYTES, imageDataUrlBytes, iconBitmap, iconFetchAllowed, iconLookup, isLocalAddress, animatedImage,
  DECODER_SCHEME, DECODER_URL, DECODER_PRIVILEGES,
  WALLPAPER_VIDEO_MAX_MS, WALLPAPER_VIDEO_MAX_FRAMES, WALLPAPER_VIDEO_MAX_BYTES, WALLPAPER_VIDEO_CODEC, wallpaperVideoSize, wallpaperVideoBitrate, wallpaperVideoFrames,
  chromeUserAgent, uaBrands, CLIENT_HINTS_FILTER, withClientHints, navigationPolicy, externalUrl, isLoadable, siteOf, requestContext,
  permissionNames, permissionSite, permissionDecision, permissionCheck,
  USER_ACTIVATION_MS, activatesUser, mouseCommand, createActivations, LEAVE_QUIET_MS, LEAVE_ACTED_MS, askBeforeLeaving,
  downloadName, uniqueName, openableDownload, httpsUpgrade, httpsFallbackError, insecureDownload,
  shortcutFor, nextZoom, webviewAttachment,
  ARTWORK_SIZE, ARTWORK_MAX_BYTES, MEDIA_ACTIONS, cleanMediaReport, pickArtwork,
};
