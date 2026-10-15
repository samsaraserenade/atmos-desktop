/**
 * Atmos SDK 1.4 — the only way a framed extension talks to Atmos.
 *
 *   import atmos from 'atmos-sdk';
 *
 *   document.body.textContent = `Hello from ${atmos.extension.id}`;
 *   const saved = await atmos.state.get();
 *   await atmos.state.update({ visits: (saved.visits ?? 0) + 1 });
 *
 * Every call goes through a message port to Atmos Core, which checks it
 * against the permissions in the extension's extension.json. The frame has
 * no other route to Atmos: it cannot see the Atmos page, other extensions'
 * frames or Electron. See ATMOS_CORE_INTEGRATION.md, section 4, and the
 * typings beside this file (atmos-sdk.d.ts).
 *
 * What SDK 1.x promises (semver: a later 1.x only adds):
 *
 *   stable        extension, surface (type, id, presentation, setMenu,
 *                 setGlass, trackGlass), state, events, appearance,
 *                 contextMenu, clipboard, panel, invoke, listen, call,
 *                 expose, library, wallpaper, audio, fetch, location,
 *                 lifecycle, commands (1.3), nowPlaying (1.4),
 *                 shortcuts (1.8), files (1.9; save 1.10), midi (1.10),
 *                 ready, SDK_VERSION
 *   experimental  notifications (not yet seen working on Windows)
 *   first-party   drawer, surface.onKey, background(), legacy.*, web,
 *                 nowPlaying.sessions/control (the Now Playing service's),
 *                 location.publish/takeEarlier/forgetEarlier/allowDetect
 *                 (the Location service's) — for
 *                 official extensions; Atmos refuses them to community
 *                 ones, and they may change in a minor version
 *
 * The SDK itself is MIT-licensed (LICENSE beside this file).
 */

export const SDK_VERSION = '1.11.0';

let port = null;
let nextId = 1;
let init = null;
const queue = [];
const pending = new Map();
const topics = new Map();       // topic -> Set<fn>
let exposed = null;             // methods offered by a service's boot frame
let menuActions = new Map();    // the open context menu's item id -> run()
const headerActions = new Map(); // sidebar header menu item id -> run()
const commandHandlers = new Map(); // rev/ command name -> { run, suggest } (atmos.commands.handle)
let openHandler = null;             // what takes files opened in Atmos Files (atmos.files.onOpen)
let stopBar = null;                 // the frame's bar for the command bar, while one is declared (atmos.commands.bar)

let resolveReady;
/** Resolves once the frame is connected to Atmos. Entry files run after it. */
export const ready = new Promise(resolve => { resolveReady = resolve; });

function send(message) {
  if (port) port.postMessage(message);
  else queue.push(message);
}

/** A request Atmos answers. */
function ask(method, ...args) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    send({ id, method, args });
  });
}

/** A message Atmos doesn't answer. */
function notify(method, ...args) {
  send({ method, args });
}

function subscribe(topic, fn) {
  if (typeof fn !== 'function') throw new TypeError('atmos: listener must be a function');
  if (!topics.has(topic)) topics.set(topic, new Set());
  topics.get(topic).add(fn);
  return () => topics.get(topic)?.delete(fn);
}

function publish(topic, payload) {
  for (const fn of [...(topics.get(topic) || [])]) {
    try { fn(payload); } catch (error) { console.error(`[atmos-sdk] ${topic} listener failed:`, error); }
  }
}

function toError(error) {
  const name = error?.name;
  const message = error?.message || 'Atmos request failed';
  if (name === 'AbortError' || name === 'TimeoutError') return new DOMException(message, name);
  const out = name === 'TypeError' ? new TypeError(message) : name === 'RangeError' ? new RangeError(message) : new Error(message);
  if (name) out.name = name;
  return out;
}

async function answerCall(message) {
  try {
    const method = exposed && Object.hasOwn(exposed, message.method) ? exposed[message.method] : null;
    if (typeof method !== 'function') throw new Error(`'${message.method}' is not exposed`);
    // `this.caller`: the extension calling, as Atmos checked it ('plugin:<id>' or 'service:<id>').
    const context = Object.freeze({ caller: typeof message.caller === 'string' ? message.caller : null });
    send({ callReply: message.call, result: await method.apply(context, message.args || []) });
  } catch (error) {
    send({ callReply: message.call, error: { name: error?.name, message: error?.message } });
  }
}

/** Atmos's command bar asks this frame to run a command, or what to list for it. */
/** Atmos hands this frame files opened in Atmos Files (atmos.files.onOpen). */
async function answerOpen(message) {
  try {
    if (typeof openHandler !== 'function') throw new Error('This frame takes no files');
    const files = (Array.isArray(message.files) ? message.files : []).map(file => Object.freeze({
      path: String(file?.path ?? ''), name: String(file?.name ?? ''), type: String(file?.type ?? ''),
      // The album cover in its folder, readable with it (main.cjs: context.opened), or null.
      cover: typeof file?.cover?.path === 'string' ? Object.freeze({ path: file.cover.path, type: String(file.cover.type ?? '') }) : null,
    }));
    const result = await openHandler(Object.freeze({ files: Object.freeze(files) }));
    send({ openReply: message.open, result: result !== false });
  } catch (error) {
    send({ openReply: message.open, error: { name: error?.name, message: error?.message } });
  }
}

async function answerCommand(message) {
  try {
    const handler = commandHandlers.get(message.name);
    const fn = message.action === 'suggest' ? handler?.suggest : handler?.run;
    if (typeof fn !== 'function') throw new Error(`rev/${message.name} isn't handled in this frame`);
    send({ commandReply: message.command, result: await fn({ ...(message.input || {}) }) });
  } catch (error) {
    send({ commandReply: message.command, error: { name: error?.name, message: error?.message } });
  }
}

function onMessage(event) {
  const message = event.data;
  if (!message || typeof message !== 'object') return;
  if (message.reply !== undefined) {
    const call = pending.get(message.reply);
    pending.delete(message.reply);
    if (!call) return;
    if (message.error) call.reject(toError(message.error));
    else call.resolve(message.result);
  } else if (message.call !== undefined) {
    answerCall(message);
  } else if (message.command !== undefined) {
    answerCommand(message);
  } else if (message.open !== undefined) {
    answerOpen(message);
  } else if (message.topic) {
    if (message.topic === 'appearance') applyAppearance(message.payload);
    if (message.topic === 'measure') { measureSize?.(); return; }
    if (message.topic === 'keyboardBack') { keyboardBack(); return; }
    if (message.topic === 'drawerVisible') { setDrawerVisible(message.payload); return; }
    if (message.topic === 'drawer') drawerState = Object.freeze({ ...drawerState, ...message.payload });
    if (message.topic === 'surfaceMenu') {
      const { id, value, isSelect } = menuChoice(message.payload);
      try { isSelect ? headerActions.get(id)?.(value) : headerActions.get(id)?.(); } catch (error) { console.error('[atmos-sdk] header menu action failed:', error); }
    }
    if (message.topic === 'menu') {
      // A plain row once; a control (toggle, range…) on every change while
      // the menu stays open. The actions are dropped when the menu closes.
      const { id, value, isSelect } = menuChoice(message.payload);
      const run = menuActions.get(id);
      try { isSelect ? run?.(value) : run?.(); } catch (error) { console.error('[atmos-sdk] menu action failed:', error); }
    }
    publish(message.topic, message.payload);
  }
}

/** A menu choice: an item's id, or { id, value } from a select row. */
function menuChoice(payload) {
  return payload && typeof payload === 'object'
    ? { id: payload.id, value: payload.value, isSelect: true }
    : { id: payload, isSelect: false };
}

/** What an Atmos menu item may carry across to Core: plain data only. */
function plainMenuItem(item, index, actions) {
  const id = item.id ?? `item-${index}`;
  if (typeof item.run === 'function') actions.set(id, item.run);
  const plain = { id, label: item.label, type: item.type };
  if (typeof item.icon === 'string') plain.icon = item.icon;
  if (typeof item.checked === 'boolean') plain.checked = item.checked;
  if (typeof item.closeOnChange === 'boolean') plain.closeOnChange = item.closeOnChange;
  if (item.hold === true) plain.hold = true;
  if (item.tone === 'danger') plain.tone = 'danger';
  if (item.type === 'select') {
    plain.value = item.value;
    plain.options = (item.options || []).map(option => ({ value: option.value, label: option.label }));
  }
  if (item.type === 'range' || item.type === 'number') {
    for (const name of ['min', 'max', 'step', 'value', 'suffix', 'zeroLabel']) {
      if (item[name] !== undefined) plain[name] = item[name];
    }
  }
  if (item.type === 'text') {
    plain.value = String(item.value ?? '');
    if (typeof item.placeholder === 'string') plain.placeholder = item.placeholder;
    if (Number.isFinite(item.maxLength)) plain.maxLength = item.maxLength;
  }
  if (item.type === 'colors') plain.values = [...(item.values || [])];
  if (item.type === 'buttons') {
    plain.buttons = (item.buttons || []).map((button, buttonIndex) => {
      const buttonId = button.id ?? `${id}-${buttonIndex}`;
      if (typeof button.run === 'function') actions.set(buttonId, button.run);
      const out = { id: buttonId, label: button.label };
      if (typeof button.icon === 'string') out.icon = button.icon;
      if (typeof button.title === 'string') out.title = button.title;
      return out;
    });
  }
  return plain;
}

function applyAppearance(appearance) {
  if (!appearance) return;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(appearance.vars || {})) {
    if (/^--[a-z0-9-]+$/.test(name)) root.style.setProperty(name, String(value));
  }
  if (appearance.theme) root.dataset.appTheme = appearance.theme;
  if (appearance.colorScheme) root.style.colorScheme = appearance.colorScheme;
  if ('font' in appearance) loadAppFont(appearance.font);
}

// A font the user imported in Appearance: --app-font-family names it, but
// this document has to register the font itself.
let appFontId = null;
let appFontFace = null;
function loadAppFont(font) {
  const id = font?.id ?? null;
  if (id === appFontId) return;
  appFontId = id;
  if (appFontFace) { document.fonts.delete(appFontFace); appFontFace = null; }
  if (!id || typeof font.family !== 'string') return;
  ask('appearance.fontData', id).then(dataUrl => {
    if (appFontId !== id || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return;
    const face = new FontFace(font.family, `url(${dataUrl})`);
    appFontFace = face;
    document.fonts.add(face);
    return face.load();
  }).catch(error => console.warn('[atmos-sdk] could not load the app font:', error.message));
}

let measureSize = null; // Core asks again when the frame's container changes

/** Whether the body has something visible in it (for the 0 px warning). */
function hasVisibleContent() {
  for (const element of document.body.querySelectorAll('*')) {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return true;
  }
  return false;
}

/** How much bigger a sidebar widget's frame draws than its own CSS says. */
const SIDEBAR_ZOOM = 1.15;

function watchSize(type) {
  let last = -1;
  let queued = false;
  let warned = false;
  let warnTimer = null;
  const report = () => {
    queued = false;
    const height = Math.ceil(document.body.getBoundingClientRect().height);
    if (height !== last) { last = height; notify('surface.resize', height); }
    // A frame measured at 0 px with something in it is invisible (all of
    // it positioned out of the flow, say). Say so once, after it settles.
    clearTimeout(warnTimer);
    if (height === 0 && !warned) {
      warnTimer = setTimeout(() => {
        if (warned || Math.ceil(document.body.getBoundingClientRect().height) !== 0 || !hasVisibleContent()) return;
        warned = true;
        console.warn(`[atmos-sdk] This ${type === 'settings' ? 'settings page' : 'widget'} measures 0 px tall, so Atmos shows nothing of it. `
          + 'Its height is the height of <body>\'s content; content that is position: absolute or fixed, or floated, doesn\'t count. '
          + 'See ATMOS_CORE_INTEGRATION.md § 2, "Files and surfaces".');
      }, 1000);
    }
  };
  // Chromium stops rendering a frame it considers hidden (a collapsed
  // sidebar section, the closed sidebar), and ResizeObserver waits for
  // rendering. DOM changes, loads and Core's requests still arrive, and
  // measuring forces layout, so those keep the height current meanwhile.
  const soon = () => { if (!queued) { queued = true; queueMicrotask(report); } };
  new ResizeObserver(report).observe(document.body);
  new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  document.addEventListener('load', soon, true);
  document.fonts?.addEventListener?.('loadingdone', soon);
  measureSize = report;
  report();
}

/** Whether a key event is one of Atmos's (init.atmosKeys: keymap.mjs's match rules). */
function isAtmosKey(event) {
  const ctrl = event.ctrlKey || event.metaKey;
  return (init?.atmosKeys || []).some(m => ctrl === !!m.ctrl && event.altKey === !!m.alt
    && (m.shift === undefined || event.shiftKey === m.shift)
    && ((m.codes || []).includes(event.code)
      || (m.keys || []).some(k => k === event.key || (k.length === 1 && k === String(event.key).toLowerCase()))));
}

const sendKey = event => notify('ui.key', {
  key: event.key, code: event.code,
  ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey,
});

function forwardKeys() {
  // Atmos's own keys (Alt+` the switcher, Alt+\ the command bar, Ctrl+`
  // Settings, Ctrl+Shift+` the sidebar) are taken first, before anything of
  // the extension's sees them (this runs before its code loads, and the
  // window's capture phase comes first), even while typing: an extension
  // can't take them, and none of them types anything.
  window.addEventListener('keydown', event => {
    if (event.isComposing || !isAtmosKey(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    sendKey(event);
  }, true);
  // Alt coming up, for a switcher held from here (Atmos took the keyboard at
  // Alt+`, but a quick tap can come up before it did).
  window.addEventListener('keyup', event => { if (event.key === 'Alt') notify('ui.altup'); }, true);
  // The rest that aren't typing go on to Atmos, after the extension: listening
  // on window (bubbling) runs after its own document listeners, so a key it
  // handled (preventDefault) stays its own.
  window.addEventListener('keydown', event => {
    if (event.defaultPrevented) return;
    const typing = event.target?.closest?.('input, textarea, select, [contenteditable]');
    const control = event.target?.closest?.('button, a[href], [role="button"], summary');
    const shortcut = event.ctrlKey || event.metaKey || event.altKey || /^F\d+$/.test(event.key);
    // A key an official extension's background frame declared (none now),
    // outside fields and buttons: Atmos's then, not the frame's (it doesn't
    // also scroll), unless the frame's own code took it above.
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const global = plain && !typing && !control && (init?.globalKeys || []).includes(event.code);
    if (global) event.preventDefault();
    if (!(shortcut || global || (event.key === 'Escape' && !typing))) return;
    sendKey(event);
  });
  // Atmos closes its menus when the pointer is used elsewhere.
  document.addEventListener('pointerdown', () => notify('ui.pointerdown'), true);
  // Which element had the keyboard here, for when Atmos gives it back (its
  // command bar closing): focus leaving the frame doesn't come back to it by
  // itself. Moved to nothing inside the frame, there's nothing to give back.
  document.addEventListener('focusin', event => { keyboardWasAt = event.target; }, true);
  document.addEventListener('focusout', () => setTimeout(() => {
    if (document.hasFocus() && (!document.activeElement || document.activeElement === document.body)) keyboardWasAt = null;
  }, 0), true);
}

let keyboardWasAt = null;
const handOvers = new Set(); // field()s that just handed rev/ over: ended when the keyboard comes back
let barOpenings = 0;         // asks to open the bar from here, not yet answered

/**
 * Ask Atmos to open its command bar with text. Until it answers, a
 * keyboardBack is for a bar that closed before this ask reached it (the two
 * come down one port, in order): not for the bar this opens.
 */
function openBar(...args) {
  barOpenings += 1;
  const answered = () => { barOpenings -= 1; };
  return ask('commands.open', ...args).then(
    value => { answered(); return value; },
    error => { answered(); throw error; },
  );
}

/** Atmos gave this frame the keyboard back: to the element that had it. */
function keyboardBack() {
  // An earlier bar's, arriving late (this frame was busy): taking the
  // keyboard back now would close the bar it has just opened.
  if (barOpenings > 0) return;
  // The bar has closed: what's typed now is the field's own again.
  for (const end of [...handOvers]) end();
  const now = document.activeElement;
  if ((!now || now === document.body) && keyboardWasAt?.isConnected && typeof keyboardWasAt.focus === 'function') {
    keyboardWasAt.focus({ preventScroll: true });
  }
}

// ── Drawer panels ────────────────────────────────────────────────────────────
let drawerState = null;

function setDrawerVisible(px) {
  if (Number.isFinite(px)) document.documentElement.style.setProperty('--atmos-drawer-visible-h', `${Math.max(0, px)}px`);
}

function armDrawer() {
  // Wheel and swipes outside the frame's own scrolling areas move the
  // drawer, as they do on the workspace around it.
  const scrolls = target => target?.closest?.('[data-atmos-drawer-scroll]');
  document.addEventListener('wheel', event => {
    if (event.ctrlKey || drawerState?.locked || scrolls(event.target)) return;
    notify('drawer.wheel', event.deltaY, event.deltaMode);
  }, { passive: true });
  let touchY = null;
  document.addEventListener('touchstart', event => {
    touchY = scrolls(event.target) ? null : event.touches[0]?.clientY ?? null;
  }, { passive: true });
  document.addEventListener('touchend', event => {
    if (touchY === null || drawerState?.locked) return;
    const dy = touchY - (event.changedTouches[0]?.clientY ?? touchY);
    touchY = null;
    if (dy > 20) drawer.expand();
    else if (dy < -20) drawer.collapse();
  }, { passive: true });
}

/**
 * Links leave through Atmos: a click on a link to an http(s) or mailto
 * address, and window.open with one, become links.open, so Atmos opens
 * them (in Atmos Browser or the system browser). A community extension's
 * frames can't open windows themselves; a link that didn't come from a
 * click in this frame asks the user first. A handler that already called
 * preventDefault() keeps the click.
 */
function routeLinks() {
  const external = value => {
    try {
      const url = new URL(String(value), location.href);
      return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:' ? url.href : null;
    } catch { return null; }
  };
  const onClick = event => {
    if (event.defaultPrevented || event.button > 1) return;
    const link = event.target?.closest?.('a[href]');
    const url = link && !link.hasAttribute('download') ? external(link.href) : null;
    if (!url) return;
    event.preventDefault();
    ask('links.open', url).catch(() => {});
  };
  document.addEventListener('click', onClick);
  document.addEventListener('auxclick', onClick);
  const open = window.open;
  window.open = function (url, ...rest) {
    const target = url == null ? null : external(url);
    if (!target) return open.call(window, url, ...rest);
    ask('links.open', target).catch(() => {});
    return null;
  };
}

/**
 * Internal, for /__atmos/frame.js: the surface's entry file failed to load.
 * Core is told, so an update that can't start falls back to the version it
 * replaced.
 */
export function __loadFailed(error) {
  notify('frame.loadFailed', String(error?.message || error || '').slice(0, 200));
}

/** Internal: called by /__atmos/frame.js before the entry file loads. */
export function __connect() {
  return new Promise(resolve => {
    window.addEventListener('message', function connect(event) {
      if (event.source !== window.parent || event.data?.type !== 'atmos:connect' || !event.ports?.[0]) return;
      window.removeEventListener('message', connect);
      port = event.ports[0];
      port.onmessage = onMessage;
      init = event.data.init;
      Object.assign(extension, init.extension);
      Object.freeze(extension);
      Object.assign(surface, init.surface);
      document.documentElement.dataset.atmosSurface = surface.type;
      // A sidebar widget's content a size up (12 Oct: its text read small beside the headers Atmos
      // draws): the whole frame, so every widget's own sizes keep their proportions. Its height is
      // measured as drawn (watchSize), so its section fits it.
      if (surface.type === 'sidebar') document.documentElement.style.zoom = String(SIDEBAR_ZOOM);
      applyAppearance(init.appearance);
      for (const message of queue.splice(0)) port.postMessage(message);
      if (surface.type === 'boot') {
        // Lets this extension's own views find this frame (see background()).
        Object.defineProperty(window, '__atmosBackground', { value: `${extension.kind}:${extension.id}` });
      }
      if (surface.type === 'sidebar' || surface.type === 'settings') watchSize(surface.type);
      forwardKeys();
      routeLinks();
      if (surface.drawer) {
        drawerState = Object.freeze({ ...surface.drawer });
        if (!drawerState.locked) { armDrawer(); setDrawerVisible(drawerState.visible); }
      }
      resolveReady(init);
      resolve(init);
    });
    // Tell Core this frame is listening; it replies with a private port.
    window.parent.postMessage({ type: 'atmos:frame-ready' }, '*');
  });
}

// ── Stable ───────────────────────────────────────────────────────────────────

/** Which extension this frame belongs to: { id, kind, tier, version }. */
export const extension = {};

/**
 * This frame's surface: { type: 'panel'|'sidebar'|'settings'|'boot', id,
 * presentation: 'full'|'tile'|'window'|null ('window' also in a panel's
 * own window, the Atmos session), glass, drawer, titlebar }. A
 * layout change recreates the frame, so `presentation` is fixed for its
 * lifetime. `titlebar` (new, unreleased): whether Atmos's window header lies over
 * the top of a full panel or a top tile, the space a panel leaves at its
 * top; false in the Atmos session on Linux, which has no header, and in a
 * panel's own window. `windowControls` (first-party, unreleased): { width,
 * height } when the panel is its window's title bar (Atmos Browser's window
 * in the Atmos session): Core's window buttons stand over its top right, that
 * wide and tall; keep clear of them, and say where the row is empty
 * (setDragRegions) so the window can be dragged there.
 */
export const surface = {
  /**
   * Sidebar widgets: the items Atmos adds to this widget's header menu
   * (right-click on its title); same item shapes as contextMenu.open().
   * Call again whenever they change (a `checked` flag, say).
   */
  setMenu(items) {
    headerActions.clear();
    return ask('surface.setMenu', (items || []).map((item, index) => plainMenuItem(item, index, headerActions)));
  },
  /**
   * Panels declaring "glass": true — Core draws the frosted material under
   * the frame (a frame's own backdrop-filter can't blur the wallpaper).
   * regions: [{ x, y, width, height, material: 'panel'|'shell', radius }]
   * in this frame's pixels. Leave those areas transparent in the frame.
   */
  setGlass: regions => ask('surface.setGlass', regions),
  /**
   * First-party (unreleased): a panel that is its window's title bar
   * (surface.windowControls): where its top row is empty, in this frame's
   * pixels ([{ x, y, width, height }]): dragging there moves the window, a
   * double-click maximises it. [] clears it.
   */
  setDragRegions: regions => ask('surface.setDragRegions', regions),
  /**
   * The same, kept up to date for you: every element with a
   * data-atmos-glass="panel|shell" attribute (optionally
   * data-atmos-glass-inset="top right bottom left", in px, and its CSS
   * border-radius) becomes a region, re-measured whenever the page's
   * layout changes. Returns a function that stops tracking.
   */
  trackGlass() {
    let queued = false;
    let last = '';
    const measure = () => {
      queued = false;
      const regions = [];
      for (const element of document.querySelectorAll('[data-atmos-glass]')) {
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height || !element.isConnected) continue;
        const [top = 0, right = 0, bottom = 0, left = 0] = (element.dataset.atmosGlassInset || '')
          .split(/\s+/).filter(Boolean).map(Number).map(value => (Number.isFinite(value) ? value : 0));
        regions.push({
          x: rect.left + left, y: rect.top + top,
          width: rect.width - left - right, height: rect.height - top - bottom,
          material: element.dataset.atmosGlass === 'shell' ? 'shell' : 'panel',
          radius: parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0,
        });
      }
      const next = JSON.stringify(regions);
      if (next === last) return;
      last = next;
      ask('surface.setGlass', regions).catch(error => console.warn('[atmos] setGlass:', error.message));
    };
    const queue = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(measure);
    };
    const resize = new ResizeObserver(queue);
    const observed = new Set();
    const watch = () => {
      for (const element of document.querySelectorAll('[data-atmos-glass]')) {
        if (!observed.has(element)) { observed.add(element); resize.observe(element); }
      }
      for (const element of observed) if (!element.isConnected) { observed.delete(element); resize.unobserve(element); }
    };
    const mutations = new MutationObserver(() => { watch(); queue(); });
    mutations.observe(document.documentElement, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['data-atmos-glass', 'data-atmos-glass-inset', 'class', 'hidden'],
    });
    window.addEventListener('resize', queue);
    document.addEventListener('scroll', queue, true);
    watch();
    queue();
    return () => {
      mutations.disconnect();
      resize.disconnect();
      window.removeEventListener('resize', queue);
      document.removeEventListener('scroll', queue, true);
      ask('surface.setGlass', []).catch(() => {});
    };
  },
  /**
   * First-party. Boot frames: a key declared on the boot contribution
   * ("keys": ["Space"]) was pressed: fn({ code }).
   */
  onKey: fn => subscribe('key', fn),
};

/**
 * Persisted state for this extension, shared by all of its frames and saved
 * in a file of its own. Keep it small (under 1 MB); use IndexedDB in the
 * frame for larger data.
 */
export const state = Object.freeze({
  get: () => ask('state.get'),
  set: value => ask('state.set', value),
  update: patch => ask('state.update', patch),
  onChange: fn => subscribe('state', fn),
});

/**
 * Events. Plain names are this extension's own (`<id>:<name>` for others);
 * listening to another extension's events requires declaring it in
 * "invokes", and it sharing them ("exports.events"). Emitting is only
 * possible in the extension's own namespace.
 */
export const events = Object.freeze({
  emit: (name, payload) => ask('events.emit', name, payload),
  on(name, fn) {
    const unsubscribe = subscribe(`event:${name}`, fn);
    const subscribed = ask('events.subscribe', name);
    subscribed.catch(error => { unsubscribe(); console.error(`[atmos-sdk] cannot listen to '${name}':`, error.message); });
    return () => { unsubscribe(); notify('events.unsubscribe', name); };
  },
});

/** Current theme: { theme, colorScheme, vars, font }. Frames are themed automatically. */
export const appearance = Object.freeze({
  get: () => ask('appearance.get'),
  onChange: fn => subscribe('appearance', fn),
});

/**
 * Show an Atmos context menu at frame coordinates. Items are
 *   { id, label, run?, checked?, hold?, tone?, icon? }   a row
 *   { id, label, type: 'select', value, options: [{ value, label }], run(value) }
 *   { type: 'toggle' | 'range' | 'number' | 'text' | 'colors', …, run(value) }
 *   { type: 'buttons', buttons: [{ id, label, icon?, title?, run }] }
 *   { type: 'separator' | 'heading' | 'meta', label? }
 * Resolves with the chosen id ({ id, value } for a control), or null when
 * dismissed.
 */
export const contextMenu = Object.freeze({
  async open(x, y, items) {
    // Each menu has its own actions: a menu closing later must not drop
    // the actions of one opened since.
    const actions = new Map();
    menuActions = actions;
    try {
      return await ask('contextMenu.open', x, y, (items || []).map((item, index) => plainMenuItem(item, index, actions)));
    } finally {
      actions.clear();
    }
  },
  /** Close the menu this frame has open, if any (when what it points at scrolls away, say). */
  close: () => ask('contextMenu.close'),
});

/**
 * The clipboard, only just after you used this frame (1.11). Right after a
 * click or a key in it, the frame writes it itself: Chromium lets only the
 * frame with the keyboard do that, within 5 s of a click or key of its own.
 * An action chosen from this frame's Atmos menu (contextMenu.open, setMenu)
 * runs while the Atmos page has the keyboard, so Atmos writes it then, just
 * after the choice. Anything else (a timer, a background frame, a click in
 * another frame) is refused with a NotAllowedError, and nothing is written.
 */
async function writeClipboard(data) {
  if (document.hasFocus()) {
    try {
      if (data.image == null) await navigator.clipboard.writeText(data.text);
      else {
        const parts = { 'image/png': data.image };
        if (data.text != null) parts['text/plain'] = new Blob([data.text], { type: 'text/plain' });
        await navigator.clipboard.write([new ClipboardItem(parts)]);
      }
      return;
    } catch {
      // No click or key here just now (or not a PNG): Atmos says why, or writes it for a menu's choice.
    }
  }
  return ask('clipboard.write', data);
}

export const clipboard = Object.freeze({
  writeText: text => writeClipboard({ text: String(text) }),
  /** A PNG Blob, optionally with plain text beside it. */
  writeImage: (png, text) => writeClipboard(text == null ? { image: png } : { image: png, text: String(text) }),
});

/** This extension's panel. */
export const panel = Object.freeze({
  show: () => ask('panel.show'),
});

/** Call another extension's main-process IPC handler: invoke('service:x', 'channel', ...args). */
export function invoke(target, channel, ...args) {
  return ask('invoke', target, channel, ...args);
}

/**
 * Listen to events a main.cjs sends with context.send(target, channel, ...):
 * listen('plugin:<own id>', 'channel', (...args) => {}). Another extension's
 * events need it in "permissions.invokes". Returns an unsubscribe function.
 */
export function listen(target, channel, fn) {
  if (typeof fn !== 'function') throw new TypeError('atmos.listen: listener must be a function');
  const key = `${target} ${channel}`;
  const deliver = args => fn(...(Array.isArray(args) ? args : []));
  const unsubscribe = subscribe(`main:${key}`, deliver);
  ask('main.subscribe', target, channel).catch(error => {
    unsubscribe();
    console.error(`[atmos-sdk] cannot listen to ${target} '${channel}':`, error.message);
  });
  return () => {
    unsubscribe();
    if (!topics.get(`main:${key}`)?.size) notify('main.unsubscribe', target, channel);
  };
}

/** Call a method a service exposes from its boot frame: call('service:x', 'method', ...args). */
export function call(target, method, ...args) {
  return ask('call', target, method, ...args);
}

/**
 * From boot.js: offer methods to call(). The extension's own panel and
 * widgets can always call them ('plugin:<own id>'); other extensions need
 * the target in "permissions.invokes", and the method in "exports.methods".
 * A method declared with `function` reads who calls as `this.caller`
 * ('plugin:<id>', as Atmos checked it).
 */
export function expose(methods) {
  if (!methods || typeof methods !== 'object') throw new TypeError('atmos.expose: methods must be an object');
  exposed = methods;
  return ask('services.expose', Object.keys(methods).filter(name => typeof methods[name] === 'function'));
}

/** URL of a library service's module, for import(): await import(await library('service:plotting', 'index.js')). */
export function library(target, file) {
  return ask('library.url', target, file);
}

/**
 * The background layer's Wallpaper service. Needs "invokes": ["service:wallpaper"].
 *   set(file)      an image File/Blob becomes Atmos's wallpaper; Atmos keeps
 *                  the one it replaced, and Settings says whose it is
 *   restore()      put back the one this extension's image replaced;
 *                  resolves false when the image showing isn't its own
 *   get()          { thumbnail, canRestore, mode, opacity }: thumbnail is a
 *                  small JPEG data URL of the current image (null when there
 *                  is none); canRestore, whether restore() would do anything;
 *                  mode and opacity are deprecated (SDK 1.7): always
 *                  'wallpaper' and 100, Atmos having no see-through window
 *   onChange(fn)   the same, whenever the image changes
 */
export const wallpaper = Object.freeze({
  set: file => ask('wallpaper.set', file),
  restore: () => ask('wallpaper.restore'),
  get: () => ask('wallpaper.get'),
  onChange(fn) {
    const unsubscribe = subscribe('wallpaper', fn);
    ask('wallpaper.subscribe').catch(error => { unsubscribe(); console.error('[atmos-sdk] cannot follow the wallpaper:', error.message); });
    return unsubscribe;
  },
});

/**
 * The background layer's Audio service: this extension's own playback
 * channel, living in Atmos for the whole session (it keeps playing whatever
 * frames come and go). Needs "invokes": ["service:audio"].
 *
 *   load(source, { id, position, play, loop })  source: a Blob/File, or an
 *        atmos-resource:// URL from a provider the extension registers;
 *        id: your own label for it (a track key), reported back as `id`;
 *        loop: start over at the end, without a gap and without 'ended'
 *   play() pause() seek(seconds) setVolume(0–1) stop()
 *   state()       { type, id, source, loop, playing, currentTime, duration,
 *                 volume, ended, error } (source: the same label as id, its
 *                 name before SDK 1.1)
 *   onChange(fn)  the same on every change, in every frame of the extension
 *                 (type: source, loaded, play, pause, time, ended, volume, error)
 */
export const audio = Object.freeze({
  load: (source, options) => ask('audio.load', source, options),
  play: () => ask('audio.play'),
  pause: () => ask('audio.pause'),
  seek: seconds => ask('audio.seek', seconds),
  setVolume: value => ask('audio.volume', value),
  stop: () => ask('audio.stop'),
  state: () => ask('audio.state'),
  onChange(fn) {
    const unsubscribe = subscribe('audio', fn);
    ask('audio.subscribe').catch(error => { unsubscribe(); console.error('[atmos-sdk] cannot follow audio:', error.message); });
    return unsubscribe;
  },
});

// ── atmos.fetch() ────────────────────────────────────────────────────────────
let nextFetch = 1;

function abortReason(signal) {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

/** The main process's answer as a Response, like fetch()'s own. */
function toResponse({ url, status, statusText, headers, body, redirected }) {
  const noBody = status === 101 || status === 103 || status === 204 || status === 205 || status === 304;
  const clean = new Headers();
  for (const [name, value] of headers || []) {
    try { clean.append(name, value); } catch { /* not a header Response allows */ }
  }
  let response;
  try {
    response = new Response(noBody ? null : body, { status, statusText, headers: clean });
  } catch {
    response = new Response(noBody ? null : body, { status: status >= 200 && status <= 599 ? status : 502, headers: clean });
  }
  Object.defineProperties(response, { url: { value: url }, redirected: { value: redirected === true } });
  return response;
}

/**
 * fetch(), made by Atmos for the frame: for APIs the frame can't read
 * itself because they send no CORS headers. Same arguments and result as
 * fetch(). Only https://, only hosts in "permissions.network", never a
 * private or local address; no cookies; 30 s, 5 MB up and 10 MB down per
 * request. Rejects with a TypeError for network failures (like fetch()),
 * an AtmosPermissionError for an undeclared host, and an AbortError when
 * `signal` aborts it.
 */
async function atmosFetch(input, init = undefined) {
  // Request does what fetch() does with its arguments: resolves the URL,
  // checks the method, and turns the body into bytes with a content type.
  const request = new Request(input, init);
  const signal = request.signal;
  if (signal.aborted) throw abortReason(signal);
  const body = request.body === null ? null : await request.arrayBuffer();
  const id = nextFetch++;
  let stop = null;
  const aborted = new Promise((_, reject) => {
    stop = () => { notify('fetch.abort', id); reject(abortReason(signal)); };
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    const result = await Promise.race([
      ask('fetch', { id, url: request.url, method: request.method, headers: [...request.headers], body, redirect: request.redirect }),
      aborted,
    ]);
    return toResponse(result);
  } finally {
    signal.removeEventListener('abort', stop);
    aborted.catch(() => {});
  }
}
export { atmosFetch as fetch };

// ── atmos.location ───────────────────────────────────────────────────────────
/**
 * The user's location as set in Atmos (Settings → Appearance → Location),
 * read-only. Needs "invokes": ["service:location"].
 *   get()          { lat, lon, label, mode } or null when none is set
 *   onChange(fn)   the same (or null) whenever the user changes it
 */
const locationApi = Object.freeze({
  get: () => ask('location.get'),
  onChange(fn) {
    const unsubscribe = subscribe('location', fn);
    ask('location.subscribe').catch(error => { unsubscribe(); console.error('[atmos-sdk] cannot follow the location:', error.message); });
    return unsubscribe;
  },
  // 1.4, the Location service's own (official): where you are, for readers;
  // the location Atmos kept before 0.21, and clearing it once saved; and
  // leave to detect it, after a click on its Detect button.
  publish: location => ask('location.publish', location ?? null),
  takeEarlier: () => ask('location.takeEarlier'),
  forgetEarlier: () => ask('location.forgetEarlier'),
  allowDetect: () => ask('location.allowDetect'),
});
export { locationApi as location };

// ── atmos.lifecycle ──────────────────────────────────────────────────────────
// A frame lives exactly as long as its surface: Core removes it when the
// panel is switched away, the widget hidden, the layout changed. Anything it
// hands to something that outlives it (a listener on another frame's
// object, a timer in a shared worker, an open request) is cleaned up here.
const lifecycleController = new AbortController();
const lifecycleCleanups = new Set();
const lifecycleTimers = new Set();
if (typeof addEventListener === 'function') {
  addEventListener('pagehide', () => {
    if (lifecycleController.signal.aborted) return;
    lifecycleController.abort(new DOMException('The frame is going away.', 'AbortError'));
    for (const handle of lifecycleTimers) { clearTimeout(handle); clearInterval(handle); }
    lifecycleTimers.clear();
    for (const fn of [...lifecycleCleanups].reverse()) {
      try { fn(); } catch (error) { console.error('[atmos-sdk] cleanup failed:', error); }
    }
    lifecycleCleanups.clear();
  });
}

function onCleanup(fn) {
  if (typeof fn !== 'function') throw new TypeError('atmos.lifecycle.onCleanup: expected a function');
  if (lifecycleController.signal.aborted) { fn(); return () => {}; }
  const entry = () => fn();
  lifecycleCleanups.add(entry);
  return () => lifecycleCleanups.delete(entry);
}

/**
 * The frame's lifetime.
 *   signal                       aborts as the frame goes (pass it to
 *                                fetch(), addEventListener, your own work)
 *   onCleanup(fn)                run fn as the frame goes (last added runs
 *                                first); returns a function that cancels it
 *   listen(target, type, fn, options)
 *                                addEventListener, removed as the frame
 *                                goes; returns a function that removes it
 *   setTimeout / setInterval     cleared as the frame goes
 */
export const lifecycle = Object.freeze({
  signal: lifecycleController.signal,
  onCleanup,
  listen(target, type, fn, options = {}) {
    if (!target?.addEventListener) throw new TypeError('atmos.lifecycle.listen: target is not an EventTarget');
    const base = typeof options === 'boolean' ? { capture: options } : { ...options };
    const signal = base.signal ? AbortSignal.any([base.signal, lifecycleController.signal]) : lifecycleController.signal;
    target.addEventListener(type, fn, { ...base, signal });
    // Another realm's target (a background frame's object) may outlive this
    // frame's signal, so remove it explicitly too.
    const remove = onCleanup(() => target.removeEventListener(type, fn, base));
    return () => { remove(); target.removeEventListener(type, fn, base); };
  },
  setTimeout(fn, delay, ...args) {
    const handle = setTimeout((...values) => { lifecycleTimers.delete(handle); fn(...values); }, delay, ...args);
    lifecycleTimers.add(handle);
    return handle;
  },
  setInterval(fn, delay, ...args) {
    const handle = setInterval(fn, delay, ...args);
    lifecycleTimers.add(handle);
    return handle;
  },
});

// ── atmos.commands (SDK 1.3) ─────────────────────────────────────────────────
/**
 * rev/ commands in Atmos's command bar (Ctrl+\, or rev/ typed into a field
 * that hands it over). Declare each in extension.json:
 *
 *   "contributes": { "commands": [
 *     { "name": "go", "args": "room or person", "about": "Open a room", "takesArgs": true, "suggests": true }
 *   ] }
 *
 * The bar lists the commands of what's showing (your panel, your widgets)
 * first, and the rest as they're typed. What's typed after a command's name
 * goes to your extension only.
 *
 *   handle(name, run, { suggest })   run({ args, value, options }) when it's
 *       chosen: args is what follows the name; value, the suggestion
 *       chosen; options, the values of the options you offered. Return
 *       nothing (the bar closes), or
 *         { done: 'text' }              closes, saying so
 *         { keep: true, done? }         stays open, saying so
 *         { fill: 'rev/…', options? }   the bar takes this text (and options)
 *       or throw: the bar shows the error.
 *       suggest({ args, options }), for a command declaring "suggests": true,
 *       lists choices as args are typed: rows, or { rows, options }, where
 *         row      { title, sub?, action?, value?, complete?, danger? } | { heading } | { note }
 *                  (complete: what Tab types after the name; without it Tab moves on)
 *         option   { id, type: 'select' | 'toggle' | 'text', label?, value,
 *                    options?: [{ value, label }], prefix?, suffix?, placeholder? }
 *       Returns a function that stops handling it. Handle each command in the
 *       frame that can do it: a boot frame's handlers work while nothing of
 *       yours is showing.
 *   bar(element)   panels: the bar at the bottom of your panel (54 px high:
 *       ui.css's .atmos-bar). The command bar opens over it (Atmos keeps it
 *       measured); panels without one get a bar of Atmos's own. One per
 *       frame: another replaces it. Returns stop().
 *   field(input, { options })   a text field of yours that also takes
 *       commands (a message bar): rev/ typed into it opens the command bar
 *       with what's typed, keys typed before the bar has the keyboard follow
 *       it, and Enter in that moment sends nothing. Put rev/… in it yourself
 *       and announce it (an input event) to hand that over too. Returns
 *       stop().
 *   open(text, options)   open the command bar with text (rev/go general):
 *       only while your frame has focus and the user just did something.
 *       While a command's name you typed is in the bar, Atmos chooses none
 *       of another extension's rows for the user.
 *   refresh()      ask for your suggestions again (results arrived late).
 */
const FOLLOW_MS = 1000; // field(): how long keys typed after the hand-over still follow it
const commandsApi = Object.freeze({
  handle(name, run, { suggest } = {}) {
    if (typeof name !== 'string' || !name) throw new TypeError('atmos.commands.handle(name, run): name is a command declared in extension.json');
    if (typeof run !== 'function') throw new TypeError('atmos.commands.handle(name, run): run must be a function');
    if (suggest !== undefined && typeof suggest !== 'function') throw new TypeError('atmos.commands.handle(name, run, { suggest }): suggest must be a function');
    const handler = { run, suggest };
    commandHandlers.set(name, handler);
    ask('commands.handle', name, { suggests: typeof suggest === 'function' }).catch(error => {
      if (commandHandlers.get(name) === handler) commandHandlers.delete(name);
      console.error(`[atmos-sdk] cannot handle rev/${name}:`, error.message);
    });
    return () => {
      if (commandHandlers.get(name) !== handler) return;
      commandHandlers.delete(name);
      notify('commands.unhandle', name);
    };
  },
  bar(element) {
    if (!element?.getBoundingClientRect) throw new TypeError('atmos.commands.bar(element): an element of this frame');
    // A frame has one bar: a new one (the next room's, say) takes over from the last.
    stopBar?.();
    let last = '';
    let queued = false;
    let stopped = false;
    const report = () => {
      queued = false;
      if (stopped) return;
      const rect = element.isConnected ? element.getBoundingClientRect() : null;
      const box = rect && rect.width > 0 && rect.height > 0
        ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
        : null;
      const next = JSON.stringify(box);
      if (next === last) return;
      last = next;
      notify('commands.bar', box);
    };
    const queue = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(report);
    };
    const resize = new ResizeObserver(queue);
    resize.observe(element);
    resize.observe(document.documentElement);
    const mutations = new MutationObserver(queue);
    mutations.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    window.addEventListener('resize', queue);
    document.addEventListener('scroll', queue, true);
    let forget = null;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (stopBar === stop) stopBar = null;
      forget?.(); // nothing of this bar (or its element) stays behind for the frame's end
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener('resize', queue);
      document.removeEventListener('scroll', queue, true);
      notify('commands.bar', null);
    };
    stopBar = stop;
    forget = onCleanup(stop);
    report();
    return stop;
  },
  field(element, { options } = {}) {
    if (!element || typeof element.addEventListener !== 'function' || !('value' in element)) {
      throw new TypeError('atmos.commands.field(input): a text field of this frame');
    }
    const preset = options && typeof options === 'object' ? options : null;
    let handed = null;   // { text, until }: rev/ handed over a moment ago
    const endHandOver = () => { handed = null; handOvers.delete(endHandOver); };
    let clearing = false;
    const clear = () => {
      clearing = true;
      element.value = '';
      // The field's own listeners see it emptied (a mention list, a search).
      try { element.dispatchEvent(new Event('input', { bubbles: true })); } finally { clearing = false; }
    };
    const onInput = event => {
      if (clearing || event.isComposing) return;
      const value = String(element.value ?? '');
      if (handed && performance.now() < handed.until) {
        // Typed before the bar had the keyboard: it follows what was handed over.
        if (!value) return;
        handed.text = `${handed.text}${value}`.slice(0, 200);
        clear();
        ask('commands.open', handed.text, null, true).catch(() => {
          // Not taken (typed in the bar meanwhile, or it closed): the keys stay here.
          endHandOver();
          element.value = `${element.value}${value}`;
        });
        return;
      }
      endHandOver();
      if (!/^\s*rev\//i.test(value)) return;
      const text = value.trimStart().slice(0, 200);
      handed = { text, until: performance.now() + FOLLOW_MS };
      handOvers.add(endHandOver);
      clear();
      openBar(text, preset, false).catch(error => {
        endHandOver();
        // The bar didn't open (the frame lost focus, say): the text stays; Enter can try again.
        if (!element.value) element.value = text;
        console.warn('[atmos-sdk] the command bar did not open:', error.message);
      });
    };
    // Enter typed before the bar had the keyboard isn't the field's (a message sent).
    const onKeydown = event => {
      if (!handed || performance.now() >= handed.until || event.key !== 'Enter') return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    element.addEventListener('input', onInput);
    element.addEventListener('keydown', onKeydown, true);
    let stopped = false;
    let forget = null;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      forget?.();
      endHandOver();
      element.removeEventListener('input', onInput);
      element.removeEventListener('keydown', onKeydown, true);
    };
    forget = onCleanup(stop);
    return stop;
  },
  open: (text = '', options = undefined) => openBar(String(text ?? ''), options && typeof options === 'object' ? options : null),
  refresh: () => notify('commands.refresh'),
});
export { commandsApi as commands };

// ── Experimental ─────────────────────────────────────────────────────────────

/**
 * System notifications (the Notification API doesn't work in frames).
 * Needs "notifications" in "permissions.browser". Experimental: not yet
 * seen working on Windows.
 *   show({ title, body?, tag?, silent? })  resolves true once shown, false
 *                                          where the system has none
 *   onClick(({ tag }) => ...)              the user clicked one of this
 *                                          extension's notifications; Atmos
 *                                          comes to the front first. Every
 *                                          frame of the extension hears it.
 */
export const notifications = Object.freeze({
  show: options => ask('notifications.show', options),
  onClick: fn => subscribe('notificationClick', fn),
});

// ── First-party ──────────────────────────────────────────────────────────────
// For official extensions. Atmos refuses them to community ones (a drawer and
// boot keys aren't given to them; background() and legacy.* are refused),
// and they may change in a minor version.

/**
 * A panel declared with "drawer": { "bar": 54 } lives in a drawer that
 * slides up from the bottom of the full workspace; Atmos moves it. The frame
 * lays out the bar (bar px high) at the top of its document, or at the
 * bottom when the bar is docked, and the browser in the rest. While the
 * drawer moves, --atmos-drawer-visible-h on :root is the visible height
 * of the browser.
 *
 * Wheel and swipes in the frame move the drawer, except over elements marked
 * data-atmos-drawer-scroll (which scroll themselves). Escape twice closes it.
 * With "keys": true, characters typed on the workspace while the drawer is
 * open arrive through onKey(fn({ key })) and the frame takes focus.
 * In a tile or floating window the drawer is pinned open (state.locked) and
 * the commands do nothing.
 *
 *   state        { open, expanded, placement, barPlacement, locked, bar }
 *                (pinned open, --atmos-drawer-visible-h is unset: use
 *                 var(--atmos-drawer-visible-h, calc(100vh - <bar>px)))
 *   onChange(fn) open/expanded/bar placement changes
 */
export const drawer = Object.freeze({
  get state() { return drawerState; },
  onChange: fn => subscribe('drawer', () => fn(drawerState)),
  onKey: fn => subscribe('drawerKey', fn),
  open: () => ask('drawer.command', 'open'),
  close: () => ask('drawer.command', 'close'),
  /** Raise fully open. */
  expand: () => ask('drawer.command', 'expand'),
  /** Back down to just the bar. */
  collapse: () => ask('drawer.command', 'collapse'),
  /** 'top' (bar leads the drawer) or 'bottom' (bar docked, browser revealed upward). */
  setBarPlacement: placement => ask('drawer.command', 'bar', placement),
  /** 0 = fully open, 1 = bar only, 2 = hidden. Atmos remembers it; for carrying over an old position. */
  setPlacement: placement => ask('drawer.command', 'placement', placement),
});

/**
 * One-off migration for first-party extensions that moved into a frame:
 * read a database they stored in the Atmos page, listed in the manifest's
 * "legacyStorage": { "indexedDB": [...] }. Resolves with
 * { version, stores: { name: [[key, value], ...] } } or null.
 */
export const legacy = Object.freeze({
  readIndexedDB: name => ask('legacy.readIndexedDB', name),
  /** A state namespace listed in "legacyStorage": { "state": [...] }. Resolves its saved data or null. */
  readState: namespace => ask('legacy.readState', namespace),
  /** Keys listed in "legacyStorage": { "localStorage": [...] } ("prefix*" entries return every matching key). Resolves { key: value|null }. */
  readLocalStorage: keys => ask('legacy.readLocalStorage', keys),
  /** Delete the page databases listed in "legacyStorage": { "deleteIndexedDB": [...] } ("prefix*" allowed). Resolves the names deleted. */
  deleteIndexedDB: () => ask('legacy.deleteIndexedDB'),
});

/**
 * First-party extensions only: the `window` of this extension's own boot
 * frame, so a panel or widget can use live objects the boot frame holds
 * (a network client, say) instead of copying them through call(). An
 * extension's frames share one origin, so this is a same-origin window in
 * the same process. Anything read from it belongs to that realm, where
 * `instanceof` checks against this frame's classes fail.
 * Resolves once the boot frame is up (waiting up to `timeout` ms), or
 * rejects.
 */
function findBackground() {
  const key = `${extension.kind}:${extension.id}`;
  let frames;
  try { frames = window.parent.frames; } catch { return null; }
  for (let index = 0; index < frames.length; index++) {
    try {
      const candidate = frames[index];
      if (candidate !== window && candidate.__atmosBackground === key) return candidate;
    } catch { /* another origin */ }
  }
  return null;
}

export async function background({ timeout = 15000 } = {}) {
  await ready;
  if (extension.tier === 'third-party') throw new Error('background() is for first-party extensions');
  if (surface.type === 'boot') return window;
  const deadline = Date.now() + timeout;
  for (;;) {
    const found = findBackground();
    if (found) return found;
    if (Date.now() >= deadline) throw new Error('This extension\'s background frame is not running');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/**
 * First-party (SDK 1.2): web pages, for an official extension declaring
 * "web": true in its permissions (Atmos Browser). Core shows each open tab's
 * page in the extension's panel, where the panel says (setSurface), in the
 * browser's own session and under Core's policy: navigation, pop-ups,
 * permissions and downloads are Core's to decide. A tab id is the
 * extension's own name for a tab (1–64 letters, digits, - or _).
 *
 *   open(tabId, { url, private })   a page for the tab (loads url)
 *   close(tabId, { sleep })         its page goes (the tab is the extension's to keep);
 *                                   sleep: only if the page lets go (resolves false
 *                                   and keeps it when it objects: unsaved changes)
 *   show(tabId | null)              which tab's page the panel shows
 *   navigate/back/forward/reload/stop/zoom/find/stopFind/print/mute/edit/download/copyImage/focus/state
 *   wallpaper(tabId, url)           the image at url as Atmos's wallpaper (Core fetches it)
 *   media(tabId, action, value)     what plays in the page (1.4): toggle, next, previous, seek
 *   shield(tabId, on)               the site's shield: block its ads and trackers, or not
 *   blocked(tabId)                  what was blocked on the tab's page
 *   setSurface({ x, y, width, height, over })   the panel: where the page goes, in
 *                                   this frame's pixels; `over` are rectangles the
 *                                   frame draws over the page (the page shows through
 *                                   the rest). null: nowhere
 *   onEvent(fn)                     what the pages do: { type, tabId, … }
 *   downloads, permissions, external, adblock, options, setOptions, clearData
 */
const webAsk = (tabId, name, ...args) => ask('web.do', tabId, name, ...args);
export const web = Object.freeze({
  open: (tabId, options = {}) => ask('web.open', tabId, options),
  close: (tabId, options = {}) => ask('web.close', tabId, { sleep: options.sleep === true }),
  show: tabId => ask('web.show', tabId ?? null),
  list: () => ask('web.list'),
  navigate: (tabId, url) => webAsk(tabId, 'navigate', url),
  back: tabId => webAsk(tabId, 'back'),
  forward: tabId => webAsk(tabId, 'forward'),
  reload: (tabId, options = {}) => webAsk(tabId, 'reload', { hard: options.hard === true }),
  stop: tabId => webAsk(tabId, 'stop'),
  /** 'in', 'out' or 'reset'; kept per site. Resolves the new factor. */
  zoom: (tabId, direction) => webAsk(tabId, 'zoom', direction),
  /** Resolves a request id; results arrive as { type: 'find' } events. '' stops. */
  find: (tabId, text, options = {}) => webAsk(tabId, 'find', text, { forward: options.forward !== false, findNext: options.findNext === true }),
  stopFind: tabId => webAsk(tabId, 'stopFind'),
  print: tabId => webAsk(tabId, 'print'),
  mute: (tabId, muted) => webAsk(tabId, 'mute', muted === true),
  /** 'undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll'. */
  edit: (tabId, action) => webAsk(tabId, 'edit', action),
  /** Saves what `url` points at, through the browser's downloads. */
  download: (tabId, url) => webAsk(tabId, 'download', url),
  /** Copies the image at x, y in the page (a context-menu event's point). */
  copyImage: (tabId, x, y) => webAsk(tabId, 'copyImage', x, y),
  /** The image at `url` (a context-menu event's srcURL) as Atmos's wallpaper, the user's own: Core fetches it (no cookies, public addresses) and checks it's an image. */
  wallpaper: (tabId, url) => webAsk(tabId, 'wallpaper', url),
  focus: tabId => webAsk(tabId, 'focus'),
  state: tabId => webAsk(tabId, 'state'),
  /** 1.4: what plays in the page: 'toggle', 'next', 'previous', 'seek' (value: seconds). Its 'media' events say which it takes. */
  media: (tabId, action, value) => webAsk(tabId, 'media', action, value ?? null),
  /** The site's shield: true blocks its ads and trackers (the default), false allows them. Kept per site. */
  shield: (tabId, on) => webAsk(tabId, 'shield', on !== false),
  /** { count, hosts: [{ host, count }] }: what was blocked on the tab's page. */
  blocked: tabId => webAsk(tabId, 'blocked'),
  setSurface: rect => ask('web.setSurface', rect),
  onEvent(fn) {
    const off = subscribe('web', fn);
    ask('web.subscribe').catch(error => console.warn('[atmos] web.onEvent:', error.message));
    return off;
  },
  downloads: Object.freeze({
    list: () => ask('web.downloads'),
    open: id => ask('web.download', id, 'open'),
    show: id => ask('web.download', id, 'show'),
    cancel: id => ask('web.download', id, 'cancel'),
    pause: id => ask('web.download', id, 'pause'),
    resume: id => ask('web.download', id, 'resume'),
    remove: id => ask('web.download', id, 'remove'),
  }),
  permissions: Object.freeze({
    /** The user's answer to a { type: 'permission-request' } event. */
    respond: (requestId, { allow = false, remember = true } = {}) => ask('web.permissionRespond', requestId, { allow, remember }),
    list: () => ask('web.siteSettings'),
    /** 'allow', 'block', or null to forget. */
    set: (origin, name, value) => ask('web.siteSetting', origin, name, value),
  }),
  external: Object.freeze({
    /** The user's answer to an { type: 'external-request' } event (a mailto: link, say). */
    respond: (requestId, allow) => ask('web.externalRespond', requestId, allow === true),
  }),
  /** The ad and tracker blocker: { enabled, state, error, updatedAt, rules, total, lists }. */
  adblock: Object.freeze({
    status: () => ask('web.adblock'),
    /** Check every list now; resolves the status after. */
    update: () => ask('web.adblockUpdate'),
  }),
  /** { openLinks, askWhereToSave, blockAds } */
  options: () => ask('web.options'),
  setOptions: patch => ask('web.setOptions', patch),
  /** { cookies, cache, siteSettings }: the ordinary session's (private tabs keep nothing). */
  clearData: what => ask('web.clearData', what),
});

// ── atmos.nowPlaying (1.4) ──────────────────────────────────────────────────
/**
 * What this extension is playing, shown in Atmos's Now Playing widget (the
 * Now Playing service). Needs "invokes": ["service:now-playing"]. Atmos
 * shows the session you started last; with several, dots switch between
 * them. Atmos checks every field: text is shown as text, artwork is an
 * image (no SVG, nothing it would fetch), and a control reaches only this
 * extension, and only one listed in `actions`.
 *
 *   set(session, key?)   { title, artist?, album?, from?, artwork?, duration?,
 *                        position?, playing, actions?, volume? }: artwork a
 *                        PNG/JPEG/WebP/GIF Blob or data: URL (1 MB at most);
 *                        duration and position in seconds (set again when
 *                        playback jumps; Atmos moves the position on while
 *                        playing); actions some of toggle, next, previous,
 *                        seek, volume; volume 0–100. `key` names one of
 *                        several (a tab, say): 'main' by default
 *   clear(key?)          that session ends; no key: all of this extension's
 *   onControl(fn)        fn({ key, action, value }) when you use the widget:
 *                        value is seconds for seek, 0–100 for volume
 *
 * A session ends by itself when the extension's frames stop.
 */
const nowPlayingApi = Object.freeze({
  set: (session, key) => ask('nowPlaying.set', session, key ?? null),
  clear: key => ask('nowPlaying.clear', key ?? null),
  onControl: fn => {
    if (typeof fn !== 'function') throw new TypeError('atmos.nowPlaying.onControl(fn)');
    return subscribe('nowPlaying.control', fn);
  },
  /** The Now Playing service only: fn(sessions) now and whenever one changes. */
  sessions(fn) {
    if (typeof fn !== 'function') throw new TypeError('atmos.nowPlaying.sessions(fn)');
    const unsubscribe = subscribe('nowPlaying.sessions', fn);
    ask('nowPlaying.sessions').catch(error => { unsubscribe(); console.error('[atmos-sdk] cannot follow Now Playing:', error.message); });
    return unsubscribe;
  },
  /** The Now Playing service only: ask a session's extension to do something it takes. */
  control: (id, action, value) => ask('nowPlaying.control', id, action, value ?? null),
});

export { nowPlayingApi as nowPlaying };

/**
 * atmos.shortcuts (1.8): Atmos's keyboard shortcuts as Settings → Hotkeys
 * lists them, to show in an extension's own page (Atmos Browser's new tab
 * shows its own). Read only: what's drawn, nothing that changes a key or
 * says anything about other extensions; Atmos sends the same rows to every
 * frame as it connects, so nothing is asked.
 *
 *   list(group?)   [{ group, title, rows: [{ id, label, display, keys }] }]:
 *                  'atmos' (anywhere in Atmos) and 'browser' (in Atmos
 *                  Browser); a group's name: that one only ([] for none).
 *                  `keys`: each way to press it, as key names
 *                  ('Ctrl+L, F6' → [['Ctrl', 'L'], ['F6']]). Copies: change
 *                  them as you like.
 */
const shortcutText = (value, max = 300) => (typeof value === 'string' ? value.slice(0, max) : '');
const shortcutsApi = Object.freeze({
  list(group) {
    if (group !== undefined && typeof group !== 'string') throw new TypeError('atmos.shortcuts.list(group?)');
    const sections = Array.isArray(init?.shortcuts) ? init.shortcuts : [];
    return sections
      .filter(section => group === undefined || section?.group === group)
      .map(section => ({
        group: shortcutText(section?.group, 40),
        title: shortcutText(section?.title, 80),
        rows: (Array.isArray(section?.rows) ? section.rows : []).map(row => ({
          id: shortcutText(row?.id, 80),
          label: shortcutText(row?.label),
          display: shortcutText(row?.display, 80),
          keys: (Array.isArray(row?.keys) ? row.keys : []).map(way => (Array.isArray(way) ? way.map(key => shortcutText(key, 40)) : [])),
        })),
      }));
  },
});

export { shortcutsApi as shortcuts };

/**
 * atmos.files (1.9): files you open in Atmos Files, handed to the extension
 * that opens their type. Declare the types in extension.json
 * "permissions": { "opens": ["audio/*"] } (a MIME type, or a kind with
 * "/*": audio, video, image, text; official extensions only).
 *
 *   onOpen(handler)   handler({ files: [{ path, name, type }] }), the one
 *       opened first, then the others of its folder in the order Files
 *       shows them; resolve false to say you didn't take them. `path` is
 *       the file's real path: your main.cjs reads exactly these files
 *       through context.opened (has, open, keep, list), for as long as you
 *       keep them (context.opened.keep with the ones you still use), never
 *       their folder; Atmos lets them go when it, or you, restart. Returns
 *       stop(). One handler a frame; your boot frame's is asked first.
 */
/** Data to write, as a Blob (text, bytes, a Blob). */
function asBlob(data, type) {
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data;
  if (typeof data === 'string') return new Blob([data], { type: type || 'text/plain' });
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return new Blob([data], { type: type || 'application/octet-stream' });
  throw new TypeError('write(data): data must be a Blob, an ArrayBuffer, a typed array or text');
}

/*
 * save({ name?, type?, data? }) (1.10): a file you name in Atmos's save
 *     dialog, which opens only right after a click or a key in this frame
 *     (a NotAllowedError otherwise, and from a background frame). Resolves
 *     null if you cancel; else { name, write(data) }: write it once,
 *     within ten minutes (render a song after choosing where it goes).
 *     With `data`, written at once: resolves { name } or null. `name` is
 *     the file's name as you chose it; where it went stays yours.
 */
const filesApi = Object.freeze({
  async save(options = {}) {
    const { name, type, data } = options && typeof options === 'object' ? options : {};
    const blob = data === undefined ? null : asBlob(data, type);
    const chosen = await ask('files.save', { name: name ?? null, type: type ?? (blob?.type || null) });
    if (!chosen) return null;
    let written = false;
    const write = async content => {
      if (written) throw new Error('This file was written already: save another');
      written = true;
      return ask('files.write', chosen.token, asBlob(content, type));
    };
    if (blob) { await write(blob); return Object.freeze({ name: chosen.name }); }
    return Object.freeze({ name: chosen.name, write });
  },
  onOpen(handler) {
    if (typeof handler !== 'function') throw new TypeError('atmos.files.onOpen(handler): handler must be a function');
    openHandler = handler;
    ask('files.onOpen').catch(error => {
      if (openHandler === handler) openHandler = null;
      console.error('[atmos-sdk] cannot take opened files:', error.message);
    });
    return () => {
      if (openHandler !== handler) return;
      openHandler = null;
      notify('files.offOpen');
    };
  },
});

export { filesApi as files };

/**
 * atmos.midi (1.10): what MIDI keyboards and controllers play, for an
 * extension declaring "midi" in extension.json "permissions.browser".
 * Channel messages only (notes, pressure, controls, program changes, pitch
 * bend), input only: never system-exclusive or other system messages. Atmos
 * opens MIDI itself; a frame gets no Web MIDI of its own.
 *   onMessage(fn)       fn({ data: [status, data1, data2?], input, at }) for
 *                       each message; returns stop()
 *   inputs()            resolves [{ id, name, manufacturer, state }] ([] where
 *                       the system has no MIDI)
 *   onInputsChange(fn)  a device plugged in or out: fn(inputs)
 */
const midiApi = Object.freeze({
  onMessage(fn) {
    if (typeof fn !== 'function') throw new TypeError('atmos.midi.onMessage(fn): fn must be a function');
    const stop = subscribe('midi', fn);
    ask('midi.listen').catch(error => { stop(); console.error('[atmos-sdk] cannot hear MIDI:', error.message); });
    return stop;
  },
  inputs: () => ask('midi.inputs'),
  onInputsChange(fn) {
    if (typeof fn !== 'function') throw new TypeError('atmos.midi.onInputsChange(fn): fn must be a function');
    const stop = subscribe('midiInputs', fn);
    ask('midi.listen').catch(error => { stop(); console.error('[atmos-sdk] cannot hear MIDI:', error.message); });
    return stop;
  },
});

export { midiApi as midi };

const atmos = Object.freeze({
  SDK_VERSION, ready, extension, surface, state, events, appearance, contextMenu, clipboard, panel,
  invoke, listen, call, expose, library, wallpaper, audio, fetch: atmosFetch, location: locationApi, lifecycle,
  commands: commandsApi, nowPlaying: nowPlayingApi, shortcuts: shortcutsApi, files: filesApi, midi: midiApi,
  notifications,
  drawer, legacy, background, web,
});
export default atmos;
