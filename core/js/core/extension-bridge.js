/**
 * The Core side of the Atmos SDK: one bridge per extension frame.
 *
 * A frame's only route to Atmos is the MessagePort Core hands it when it
 * starts (see extension-frame-host.js). Core, not the frame, decides which
 * extension a port belongs to, so a frame cannot claim to be someone else.
 * Every request is checked here against that extension's declared
 * permissions before anything happens.
 *
 * Kept free of DOM and registry imports so it can be tested on its own:
 * everything it touches arrives through `deps`.
 */

import { cleanOptionValues } from './command-list.js';

const MAX_STATE_BYTES = 1024 * 1024;
const MENU_TYPES = new Set([undefined, 'separator', 'heading', 'meta', 'select', 'toggle', 'range', 'number', 'text', 'colors', 'buttons']);
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

class BridgeError extends Error {
  constructor(message, name = 'AtmosPermissionError') {
    super(message);
    this.name = name;
  }
}

function plainObject(value, what) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BridgeError(`${what} must be an object`, 'TypeError');
  return value;
}

function checkSize(value) {
  let json;
  try { json = JSON.stringify(value); } catch { throw new BridgeError('state must be JSON-serialisable', 'TypeError'); }
  if (json.length > MAX_STATE_BYTES) throw new BridgeError('state is larger than 1 MB; keep large data in IndexedDB', 'RangeError');
  return JSON.parse(json);
}

const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);
/**
 * What's wrong with an effect's window art (surface.setWindowArt), or null.
 * main.js checks it again (window-art.cjs cleanArt) before any of it is drawn.
 */
function windowArtProblem(art) {
  if (!Array.isArray(art)) return 'a list of art';
  if (art.length > 64) return 'at most 64 windows\' art';
  for (const one of art) {
    if (!one || typeof one !== 'object') return 'each art an object';
    const { id, scale, width, height, palette, pixels } = one;
    if (!Number.isInteger(id) || id < 1) return 'id: a window\'s id from surface.onWindows';
    if (!Number.isInteger(scale) || scale < 1 || scale > 8) return 'scale: 1 to 8 points a pixel';
    if (!Number.isInteger(width) || width < 1 || width > 1024) return 'width: 1 to 1024 pixels';
    if (!Number.isInteger(height) || height < 1 || height > 32) return 'height: 1 to 32 pixels';
    if (height * scale > 96) return 'at most 96 points high (height × scale)';
    if (!Array.isArray(palette) || palette.length < 1 || palette.length > 16) return 'palette: 1 to 16 colours';
    if (!palette.every(colour => typeof colour === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(colour))) return 'palette: colours as #rrggbb or #rrggbbaa';
    const bytes = pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray || Array.isArray(pixels);
    if (!bytes || pixels.length !== width * height) return 'pixels: a Uint8Array of width × height';
    for (let i = 0; i < pixels.length; i++) {
      if (!Number.isInteger(pixels[i]) || pixels[i] < 0 || pixels[i] >= palette.length) return 'pixels: each an index into the palette';
    }
  }
  return null;
}

/**
 * Menu items a frame may put in an Atmos menu: plain data, known types only.
 * Core draws every control; an icon is an SVG string Core sanitises before
 * drawing (see extension-frame-host.js).
 */
function cleanMenuItems(items) {
  return items.slice(0, 50).filter(item => MENU_TYPES.has(item?.type)).map(item => {
    const clean = {
      id: String(item.id ?? '').slice(0, 80),
      label: String(item.label ?? '').slice(0, 120),
      type: item.type,
    };
    if (typeof item.icon === 'string' && item.icon.length <= 4000) clean.icon = item.icon;
    if (typeof item.closeOnChange === 'boolean') clean.closeOnChange = item.closeOnChange;
    // A plain row may show a tick; Core draws it.
    if ((item.type === undefined || item.type === 'toggle') && typeof item.checked === 'boolean') clean.checked = item.checked;
    // A plain row may ask for a press and hold, and be drawn as destructive.
    if (item.type === undefined && item.hold === true) clean.hold = true;
    if (item.type === undefined && item.tone === 'danger') clean.tone = 'danger';
    if (item.type === 'select') {
      clean.value = String(item.value ?? '').slice(0, 120);
      clean.options = (Array.isArray(item.options) ? item.options : []).slice(0, 50).map(option => ({
        value: String(option?.value ?? '').slice(0, 120),
        label: String(option?.label ?? option?.value ?? '').slice(0, 120),
      }));
    }
    if (item.type === 'range' || item.type === 'number') {
      clean.min = finiteOr(item.min, 0);
      clean.max = finiteOr(item.max, 100);
      clean.step = finiteOr(item.step, 1);
      clean.value = finiteOr(item.value, clean.min);
      if (typeof item.suffix === 'string') clean.suffix = item.suffix.slice(0, 8);
      if (item.type === 'range' && typeof item.zeroLabel === 'string') clean.zeroLabel = item.zeroLabel.slice(0, 20);
    }
    if (item.type === 'text') {
      clean.value = String(item.value ?? '').slice(0, 500);
      if (typeof item.placeholder === 'string') clean.placeholder = item.placeholder.slice(0, 80);
      if (Number.isFinite(item.maxLength)) clean.maxLength = Math.max(1, Math.min(500, Math.round(item.maxLength)));
    }
    if (item.type === 'buttons') {
      clean.buttons = (Array.isArray(item.buttons) ? item.buttons : []).slice(0, 12).map(button => {
        const plain = {
          id: String(button?.id ?? '').slice(0, 80),
          label: String(button?.label ?? '').slice(0, 40),
        };
        if (typeof button?.title === 'string') plain.title = button.title.slice(0, 120);
        if (typeof button?.icon === 'string' && button.icon.length <= 4000) plain.icon = button.icon;
        return plain;
      });
    }
    if (item.type === 'colors') {
      clean.values = (Array.isArray(item.values) ? item.values : []).slice(0, 6).map(value => (HEX_COLOR.test(value) ? value : '#ffffff'));
    }
    return clean;
  });
}

/** Wallpaper calls go to the system service, location reads through Core to the Location service; declared like any other. */
const WALLPAPER = 'service:wallpaper';
const LOCATION = 'service:location';

/**
 * Whether `host` is covered by a normalised "permissions.network" list
 * (the main process's hostAllowed() in extension-permissions.cjs, which
 * decides; this only fails early with a clearer message).
 */
function hostAllowed(host, network) {
  const name = String(host || '').toLowerCase().replace(/\.$/, '');
  return !!name && (network || []).some(entry => entry === '*' || entry === name || (entry.startsWith('*.') && name.endsWith(entry.slice(1))));
}
const FETCH_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const MAX_FETCH_BODY = 5 * 1024 * 1024;
// In flight from one frame at once (the main process runs 6 per extension
// and queues 24 more); beyond this a frame is refused before its request
// is copied any further.
const MAX_FETCHES_PER_FRAME = 32;
let _bridgeSerial = 0;
// With the serial, names a frame to the main process (R17): unique across
// reloads of the page.
const _pageSession = Math.random().toString(36).slice(2, 8);

// Web pages (atmos.web): what a frame may ask Core to do to one of its tabs.
const WEB_COMMANDS = new Set(['navigate', 'back', 'forward', 'reload', 'stop', 'zoom', 'find', 'stopFind', 'print', 'mute', 'edit', 'download', 'copyImage', 'wallpaper', 'focus', 'state', 'shield', 'blocked', 'media']);
const WEB_MEDIA_ACTIONS = new Set(['toggle', 'next', 'previous', 'seek']);
const MAX_WEB_URL = 8192;
const MAX_DOWNLOAD_URL = 2_000_000; // "Save image as…" or "Set as Wallpaper" on a data: image
const WEB_TAB_ID = /^[A-Za-z0-9_-]{1,64}$/;
function tabIdOf(value) {
  if (typeof value !== 'string' || !WEB_TAB_ID.test(value)) throw new BridgeError('a tab id is 1–64 letters, digits, - or _', 'TypeError');
  return value;
}

/** Where a panel's bottom bar is, in the frame's pixels (atmos.commands.bar). */
function cleanBarRect(rect) {
  if (rect === null) return null;
  plainObject(rect, 'bar rect');
  const box = {
    x: Math.round(finiteOr(rect.x, 0)), y: Math.round(finiteOr(rect.y, 0)),
    width: Math.max(0, Math.min(10000, Math.round(finiteOr(rect.width, 0)))),
    height: Math.max(0, Math.min(200, Math.round(finiteOr(rect.height, 0)))),
  };
  return box.width > 0 && box.height > 0 ? box : null;
}

// How long after you choose from a frame's own Atmos menu Atmos writes the
// clipboard for it: as long as Chromium lets a frame write it itself after
// a click in it (its transient activation), so a "Copy" that fetches first
// (Matrix Chat's full-size image) still copies.
export const MENU_COPY_MS = 5000;

// How long another extension's call to a service's method may wait for its
// answer: a service that never answers can't hang its callers for ever
// (each call waiting is kept until then). An extension's calls to its own
// background frame wait as long as they take (Finance's lab runs long ones).
export const SERVICE_CALL_MS = 120_000;

/**
 * Why Atmos won't write the clipboard for a frame now (V7), or null when it
 * will. Right after a click or key in it, a frame writes the clipboard
 * itself (the SDK does): Chromium lets only the frame with the keyboard do
 * that, and only within 5 s of a click or key of its own, which no other
 * frame can lend it. What Atmos writes is for a choice in that frame's own
 * Atmos menu, which runs while Atmos's page has the keyboard: within
 * MENU_COPY_MS of the choice (`menuChosenAt`), while the window the menu
 * was in still has your click or key (`userActive`: that page's
 * navigator.userActivation, which no frame's script can set). Which frame
 * has the keyboard proves nothing: any frame can take it with focus(), no
 * click of its own needed, just after you clicked in another (checked in
 * Electron 44). Never for a background frame, which nobody clicks in.
 */
export function clipboardRefusal({ surface, name, menuChosenAt = null, userActive = false, now = Date.now() }) {
  if (surface?.type === 'boot') return 'a background frame can’t write the clipboard: copy from a panel, widget or settings page';
  // An effect (SDK 1.12) is never clicked or typed in either.
  if (surface?.type === 'effect') return 'an effect can’t write the clipboard: copy from a panel, widget or settings page';
  const chosenJustNow = Number.isFinite(menuChosenAt) && now - menuChosenAt >= 0 && now - menuChosenAt < MENU_COPY_MS;
  return userActive === true && chosenJustNow ? null : `the clipboard is written only after you click or type in ${name}`;
}

/**
 * Whether Atmos copies text for a frame because you just ran one of its
 * commands (the command bar's Enter, a media key): within MENU_COPY_MS of
 * Core asking the frame to run it (`commandRunAt`), as a menu's choice
 * counts. Only Core asks a frame to run a command (requestCommand), so no
 * frame's script can make one count. A background frame too, since that's
 * where an extension's commands usually run; the main process writes it
 * then, as the background window never has the keyboard. Text only: a
 * picture would be decoded in the main process.
 */
export function commandCopyAllowed({ commandRunAt = null, now = Date.now() }) {
  return Number.isFinite(commandRunAt) && now - commandRunAt >= 0 && now - commandRunAt < MENU_COPY_MS;
}

function parseTarget(target) {
  const match = typeof target === 'string' && target.match(/^(plugin|service):([a-z0-9][a-z0-9-]*)$/);
  if (!match) throw new BridgeError(`'${target}' is not an extension (use "plugin:<id>" or "service:<id>")`, 'TypeError');
  return { kind: match[1], id: match[2] };
}

/**
 * @param {object} options
 * @param {{id, kind, access, permissions}} options.extension
 * @param {{type, contribution}} options.surface
 * @param {(message: object) => void} options.post   sends to the frame
 * @param {object} options.deps  Core services (see extension-frame-host.js)
 */
export function createExtensionBridge({ extension, surface, post, deps }) {
  const self = `${extension.kind}:${extension.id}`;
  const invokes = new Set(extension.permissions?.invokes || []);
  const subscriptions = new Map(); // event name -> unsubscribe
  const mainListeners = new Map();  // "target channel" -> unsubscribe
  const outgoingCalls = new Map(); // call id -> { resolve, reject, timer }
  const commandRequests = new Map(); // command request id -> { resolve, reject, timer }
  let nextCommand = 1;
  const fetches = new Set();       // this frame's atmos.fetch() requests in flight
  const serial = ++_bridgeSerial;  // request ids are per frame; this makes them per page
  const frameId = `${_pageSession}-${serial}`;
  let calledMain = false;          // told the main process of this frame (invoke)
  let nextCall = 1;
  let disposed = false;
  let windowArtSet = false;
  const waitingCalls = new Set(); // calls waiting for their service to start: cancelled if the frame goes
  let wallpaperWatch = null;
  let locationWatch = null;
  let webWatch = null;
  let menuChosenAt = null;         // when you last chose from this frame's own Atmos menu (clipboard.write)
  const menuChosen = () => { menuChosenAt = Date.now(); };
  let commandRunAt = null;         // when Core last asked this frame to run one of its commands (clipboard.write)
  const displayName = String(extension.manifest?.displayName ?? '').trim() || extension.id;

  // The Location service itself: it says where you are.
  const requireLocationService = () => {
    if (self !== LOCATION || extension.access === 'sandboxed') {
      throw new BridgeError(`only Atmos's Location service sets the location`);
    }
  };

  /** Web pages: an extension that declares "web": true, and Core's web layer to show them. */
  const requireWeb = () => {
    if (extension.access === 'sandboxed' || extension.permissions?.web !== true) {
      throw new BridgeError(`${self} may not show web pages; that takes "web": true in its permissions`);
    }
    if (!deps.web) throw new BridgeError('web pages are unavailable here', 'Error');
    return deps.web;
  };

  const may = target => target === self || invokes.has(target);
  const requireMidi = () => {
    if (!(extension.permissions?.browser || []).includes('midi')) {
      throw new BridgeError(`${self} may not hear MIDI devices; declare it in extension.json "permissions.browser" ("midi")`);
    }
  };
  // Folders you choose (atmos.folders, SDK 1.20): "folders": "read" or "write" declared. The main process
  // checks it again, and that every path is inside a folder you picked for this extension (extension-folders.cjs).
  const requireFolders = (write = false) => {
    const level = extension.permissions?.folders;
    if (level !== 'read' && level !== 'write') {
      throw new BridgeError(`${self} may not reach folders; declare it in extension.json "permissions" ("folders": "read" or "write")`);
    }
    if (write && level !== 'write') throw new BridgeError(`${self} may only read its folders; changing files takes "folders": "write"`);
    if (!deps.folders) throw new BridgeError('folders aren\u2019t available here', 'Error');
    return deps.folders;
  };
  // The local AI model (atmos.ai, SDK 1.21): "ai": true declared. The main process checks it again.
  // "control": the harmless part of the launcher, run for the extension (command-bar.js runTyped, with these alone).
  const requireControl = () => {
    if (extension.permissions?.control !== true) throw new BridgeError(`${self} may not change Atmos for you; declare it in extension.json "permissions" ("control": true)`);
  };
  const requireAi = () => {
    if (extension.permissions?.ai !== true) throw new BridgeError(`${self} may not use the local AI model; declare it in extension.json "permissions" ("ai": true)`);
    if (!deps.ai) throw new BridgeError('the local AI model isn\u2019t available here', 'Error');
    return deps.ai;
  };
  const aiStream = value => {
    if (typeof value !== 'string' || !/^[a-z0-9]{1,32}$/.test(value)) throw new BridgeError('ai: a stream from atmos.ai', 'TypeError');
    return value;
  };
  const folderPath = (value, what) => {
    if (typeof value !== 'string' || !value.startsWith('/') || value.length > 4096 || value.includes('\0')) throw new BridgeError(`${what}: a path from atmos.folders`, 'TypeError');
    return value;
  };
  const answered = result => {
    if (result?.refused) throw new BridgeError(result.refused, result.name || 'NotAllowedError');
    return result;
  };
  const requireTarget = (target, what) => {
    const parsed = parseTarget(target);
    if (!may(target)) {
      throw new BridgeError(`${self} is not permitted to ${what} ${target}; declare it in extension.json "permissions.invokes"`);
    }
    return parsed;
  };
  // What another extension shares with this one (its "exports", filtered
  // by this extension's access in the main process): { ipc, events, methods,
  // resources }. Everything of its own is open to it.
  const reach = extension.frame?.reach || {};
  // ["*"]: everything (an official target that doesn't list its exports yet).
  const shares = (target, kind, name) => {
    const list = reach[target]?.[kind] || [];
    return target === self || list.includes('*') || list.includes(name);
  };
  const whom = extension.access === 'sandboxed' ? 'sandboxed extensions' : 'other extensions';
  const NOUNS = { ipc: 'handler', events: 'events', methods: 'method' };
  const requireShared = (target, kind, name) => {
    if (!shares(target, kind, name)) {
      throw new BridgeError(`${target} doesn't share its '${name}' ${NOUNS[kind]} with ${whom} ("exports.${kind}" in its extension.json)`);
    }
  };
  const fullEventName = name => {
    if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9:._-]*$/i.test(name)) throw new BridgeError('event names use letters, numbers and - _ . :', 'TypeError');
    const colon = name.indexOf(':');
    if (colon === -1) return `${extension.id}:${name}`;
    const owner = name.slice(0, colon);
    if (owner === extension.id) return name;
    const declared = [`plugin:${owner}`, `service:${owner}`].filter(may);
    if (!declared.length) {
      throw new BridgeError(`${self} is not permitted to listen to '${owner}' events; declare it in "permissions.invokes"`);
    }
    const event = name.slice(colon + 1);
    if (!declared.some(target => shares(target, 'events', event))) requireShared(declared[0], 'events', event);
    return name;
  };

  const handlers = {
    'state.get': () => deps.state.get(extension),
    'state.set': value => deps.state.set(extension, checkSize(plainObject(value, 'state')), bridge),
    'state.update': async patch => {
      plainObject(patch, 'state patch');
      if (deps.state.update) return deps.state.update(extension, patch, bridge, checkSize);
      const next = { ...(await deps.state.get(extension)), ...patch };
      return deps.state.set(extension, checkSize(next), bridge);
    },

    'events.emit': (name, payload) => {
      if (typeof name !== 'string' || name.includes(':')) throw new BridgeError('extensions emit only their own events (no "<id>:" prefix)', 'TypeError');
      deps.events.emit(fullEventName(name), payload);
    },
    'events.subscribe': name => {
      if (subscriptions.has(name)) return;
      const unsubscribe = deps.events.on(fullEventName(name), payload => post({ topic: `event:${name}`, payload }));
      subscriptions.set(name, unsubscribe);
    },
    'events.unsubscribe': name => {
      subscriptions.get(name)?.();
      subscriptions.delete(name);
    },

    'appearance.get': () => deps.appearance(),
    'appearance.fontData': id => deps.appFontData?.(String(id)) ?? null,

    // SDK 1.13. Its inputs and outputs on Settings' board (extension.json
    // "contributes.inputs", "contributes.outputs"): what's wired into its
    // inputs, else their own values; one of its outputs given a value, which
    // goes along whatever you wired it to. Nothing else of Atmos's is read
    // this way.
    'bindings.inputs': () => deps.bindings?.inputs(extension) ?? { inputs: {}, vars: {} },
    'bindings.set': (output, value) => {
      const outputs = extension.frame?.bindings?.outputs || [];
      if (typeof output !== 'string' || !outputs.some(item => item.id === output)) {
        throw new BridgeError(`'${String(output).slice(0, 40)}' isn't one of ${self}'s outputs; declare it in extension.json "contributes.outputs"`, 'Error');
      }
      if (!deps.bindings) throw new BridgeError('inputs and outputs are unavailable here', 'Error');
      return deps.bindings.set(extension, output, value);
    },

    // Where Core should draw glass under a panel that declares "glass":
    // [{ x, y, width, height, material: 'panel'|'shell', radius }], in the
    // frame's own pixels. [] clears it.
    'surface.setGlass': regions => {
      if (surface.type !== 'panel' || !surface.glass) throw new BridgeError('only panels declaring "glass" have Core-drawn glass', 'Error');
      if (!Array.isArray(regions)) throw new BridgeError('setGlass(regions)', 'TypeError');
      const clean = regions.slice(0, 24).map(region => ({
        x: Math.round(finiteOr(region?.x, 0)),
        y: Math.round(finiteOr(region?.y, 0)),
        width: Math.max(0, Math.round(finiteOr(region?.width, 0))),
        height: Math.max(0, Math.round(finiteOr(region?.height, 0))),
        material: region?.material === 'shell' ? 'shell' : 'panel',
        radius: Math.max(0, Math.min(40, Math.round(finiteOr(region?.radius, 0)))),
      })).filter(region => region.width > 0 && region.height > 0);
      deps.setGlass(clean);
    },
    // SDK 1.12. An effect's pixel art on the apps' windows' tops (Weather's
    // settled snow): [{ id, scale, width, height, palette, pixels }], drawn by
    // Atmos with each window (window-art.cjs, its compositor's src/atmos/artwork.cpp).
    // Replaces the previous set; [] clears it. Resolves whether Atmos draws it
    // (false: not the Atmos session, or on sway; the effect draws it itself).
    'surface.setWindowArt': art => {
      if (surface.type !== 'effect') throw new BridgeError('only an effect puts art on windows', 'Error');
      const problem = windowArtProblem(art);
      if (problem) throw new BridgeError(`setWindowArt: ${problem}`, problem.startsWith('at most') ? 'RangeError' : 'TypeError');
      windowArtSet = art.length > 0;
      return Promise.resolve(deps.setWindowArt?.(art)).then(drawn => drawn === true, () => false);
    },
    // A panel that is its window's title bar (surface.windowControls; Atmos
    // Browser's tabs, Music's title row) says where its top row is empty:
    // [{ x, y, width, height }] in its own pixels. [] clears it. Sandboxed
    // ones too (19 Dec: Music sandboxed lost its drag): it only moves its own
    // window, and the host keeps the regions to the row Core's buttons stand in.
    'surface.setDragRegions': regions => {
      if (surface.type !== 'panel') throw new BridgeError('only a panel that is its window\'s title bar has drag regions', 'Error');
      if (!Array.isArray(regions)) throw new BridgeError('setDragRegions(regions)', 'TypeError');
      const clean = regions.slice(0, 8).map(region => ({
        x: Math.round(finiteOr(region?.x, 0)),
        y: Math.round(finiteOr(region?.y, 0)),
        width: Math.max(0, Math.round(finiteOr(region?.width, 0))),
        height: Math.max(0, Math.round(finiteOr(region?.height, 0))),
      })).filter(region => region.width > 0 && region.height > 0);
      deps.setDragRegions(clean);
    },
    // The background layer's Wallpaper service lives in the page; talking
    // to it is declared like any other extension ("invokes": ["service:wallpaper"]).
    'wallpaper.set': file => {
      requireTarget(WALLPAPER, 'set the wallpaper through');
      if (!(typeof Blob !== 'undefined' && file instanceof Blob) || !/^image\//.test(file.type || '')) {
        throw new BridgeError('wallpaper.set(file) needs an image File or Blob', 'TypeError');
      }
      return deps.wallpaper.set(file, self);
    },
    // Put back what this extension's wallpaper replaced; false when the
    // wallpaper showing isn't its own (the user or another extension changed it).
    'wallpaper.restore': () => {
      requireTarget(WALLPAPER, 'restore the wallpaper through');
      return deps.wallpaper.restore(self);
    },
    'wallpaper.get': () => {
      requireTarget(WALLPAPER, 'read the wallpaper of');
      return deps.wallpaper.get(self);
    },
    'wallpaper.subscribe': () => {
      requireTarget(WALLPAPER, 'follow the wallpaper of');
      if (!wallpaperWatch) wallpaperWatch = deps.wallpaper.subscribe(value => post({ topic: 'wallpaper', payload: value }), self);
    },

    // The Location service, read-only ("invokes": ["service:location"]):
    // { lat, lon, label, mode }, or null when the user hasn't set one (or
    // the service isn't installed).
    'location.get': () => {
      requireTarget(LOCATION, 'read the location from');
      return deps.location.get(self);
    },
    // The Location service (services/location) itself: what it
    // keeps, published for readers; the location Atmos kept before it; and
    // its Detect button, which lets its frame use the browser's location
    // for a moment.
    'location.publish': value => {
      requireLocationService();
      deps.location.publish(value ?? null);
    },
    'location.takeEarlier': () => {
      requireLocationService();
      return deps.location.takeEarlier();
    },
    'location.forgetEarlier': async () => {
      requireLocationService();
      await deps.location.forgetEarlier();
    },
    'location.allowDetect': async () => {
      requireLocationService();
      try { return await deps.location.allowDetect(); }
      catch (error) { throw new BridgeError(error.message, 'Error'); }
    },
    'location.subscribe': () => {
      requireTarget(LOCATION, 'follow the location from');
      if (!locationWatch) locationWatch = deps.location.subscribe(value => post({ topic: 'location', payload: value }));
    },

    // atmos.fetch(): an HTTP request the main process makes for the frame,
    // to a declared host (see extension-fetch.cjs, which checks it all
    // again). The SDK has turned the frame's arguments into a plain request.
    'fetch': async request => {
      const { id, url, method, headers, body, redirect } = plainObject(request, 'fetch request');
      if (!Number.isInteger(id) || id < 1) throw new BridgeError('fetch request id', 'TypeError');
      let parsed;
      try { parsed = new URL(url); } catch { throw new BridgeError(`'${String(url).slice(0, 200)}' is not a URL`, 'TypeError'); }
      if (parsed.protocol !== 'https:') throw new BridgeError(`atmos.fetch() only reaches https:// addresses (${parsed.protocol}//${parsed.host})`, 'TypeError');
      if (!hostAllowed(parsed.hostname.replace(/^\[|\]$/g, ''), extension.permissions?.network)) {
        throw new BridgeError(`${self} may not connect to ${parsed.hostname}; declare it in extension.json "permissions.network"`);
      }
      if (typeof method !== 'string' || !FETCH_METHODS.has(method)) throw new BridgeError(`atmos.fetch() doesn't send ${method} requests`, 'TypeError');
      if (!Array.isArray(headers) || !headers.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(part => typeof part === 'string'))) {
        throw new BridgeError('fetch headers must be [name, value] pairs', 'TypeError');
      }
      if (body != null && !(body instanceof ArrayBuffer)) throw new BridgeError('a fetch body arrives as an ArrayBuffer', 'TypeError');
      if (body && body.byteLength > MAX_FETCH_BODY) throw new BridgeError('a request body is at most 5 MB', 'TypeError');
      if (!deps.fetch) throw new BridgeError('atmos.fetch() is unavailable', 'Error');
      if (fetches.size >= MAX_FETCHES_PER_FRAME) {
        throw new BridgeError(`too many atmos.fetch() requests at once (at most ${MAX_FETCHES_PER_FRAME} from one frame)`, 'TypeError');
      }
      const requestId = `${serial}:${id}`;
      fetches.add(requestId);
      try {
        const answer = await deps.fetch(self, requestId, {
          url: parsed.href, method, headers, body: body ? new Uint8Array(body) : null,
          redirect: ['follow', 'error', 'manual'].includes(redirect) ? redirect : 'follow',
        });
        if (answer?.error) throw new BridgeError(answer.error.message, answer.error.name || 'TypeError');
        const { body: bytes, ...rest } = answer.result;
        return { ...rest, body: bytes ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : null };
      } finally {
        fetches.delete(requestId);
      }
    },
    'fetch.abort': id => {
      const requestId = `${serial}:${id}`;
      if (fetches.has(requestId)) deps.fetchAbort?.(self, requestId);
    },

    'contextMenu.open': (x, y, items) => {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Array.isArray(items)) throw new BridgeError('contextMenu.open(x, y, items)', 'TypeError');
      const clean = cleanMenuItems(items);
      // Controls (toggles, ranges, selects…) report each change as it
      // happens; a plain row is reported once, when chosen. Either is your
      // choice in this frame's menu, after which Atmos writes the clipboard
      // for it (a "Copy" row).
      return deps.openMenu(x, y, clean, change => { menuChosen(); post({ topic: 'menu', payload: change }); }).then(choice => {
        if (typeof choice === 'string') { menuChosen(); post({ topic: 'menu', payload: choice }); }
        return choice;
      });
    },

    // Close a menu this frame opened (one it didn't open stays).
    'contextMenu.close': () => { deps.closeOwnMenu?.(); },

    // Events a main.cjs sends with context.send(): the extension's own, or
    // those of an extension it declares in "invokes".
    'main.subscribe': (target, channel) => {
      const { kind, id } = requireTarget(target, 'listen to');
      if (typeof channel !== 'string' || !/^[a-z0-9][a-z0-9:._-]*$/i.test(channel)) throw new BridgeError('listen(target, channel, fn)', 'TypeError');
      requireShared(target, 'events', channel);
      const key = `${target} ${channel}`;
      if (mainListeners.has(key)) return;
      if (!deps.onMain) throw new BridgeError('main-process events are unavailable', 'Error');
      mainListeners.set(key, deps.onMain(kind, id, channel, (...args) => post({ topic: `main:${key}`, payload: args })));
    },
    'main.unsubscribe': (target, channel) => {
      const key = `${target} ${channel}`;
      mainListeners.get(key)?.();
      mainListeners.delete(key);
    },

    'invoke': (target, channel, ...args) => {
      const { kind, id } = requireTarget(target, 'invoke');
      if (typeof channel !== 'string') throw new BridgeError('invoke(target, channel, ...args)', 'TypeError');
      requireShared(target, 'ipc', channel);
      // Stamped with this extension, so the main process can check it too,
      // and this frame, which it hears about again when the frame goes:
      // every call comes through the page, so the page is all it sees.
      calledMain = true;
      return deps.invokeMain({ caller: self, frame: frameId }, kind, id, channel, ...args);
    },

    'call': async (target, method, ...args) => {
      requireTarget(target, 'call');
      if (typeof method !== 'string') throw new BridgeError('call(target, method, ...args)', 'TypeError');
      requireShared(target, 'methods', method);
      // A background frame may still be starting; wait for it rather than
      // fail, unless this frame goes meanwhile: then the call is never made.
      let service = deps.services.get(target);
      if (!service && deps.awaitService) {
        service = await new Promise((resolve, reject) => {
          const cancel = () => reject(new BridgeError(`${self}'s frame went away`, 'Error'));
          waitingCalls.add(cancel);
          deps.awaitService(target).then(resolve, reject).finally(() => waitingCalls.delete(cancel));
        });
      }
      if (disposed) throw new BridgeError(`${self}'s frame went away`, 'Error');
      if (!service) throw new BridgeError(`${target} is not running or exposes nothing`, 'Error');
      if (!service.methods.includes(method)) throw new BridgeError(`${target} does not expose '${method}'`, 'Error');
      // Who calls, as Atmos knows it (this frame's extension): the method reads it as this.caller.
      return service.call(method, args, self);
    },

    'services.expose': methods => {
      if (surface.type !== 'boot') throw new BridgeError('only boot.js can expose methods', 'Error');
      if (!Array.isArray(methods) || !methods.every(name => typeof name === 'string')) throw new BridgeError('expose(methods)', 'TypeError');
      deps.services.set(self, { methods: [...methods], call: callFrame, owner: bridge });
    },

    'library.url': (target, file) => {
      const { kind, id } = requireTarget(target, 'import');
      const base = kind === 'service' ? deps.libraryBase(id) : null;
      if (!base) throw new BridgeError(`${target} is not a library service`, 'Error');
      if (typeof file !== 'string' || !/^[\w./-]+$/.test(file) || file.split('/').includes('..')) {
        throw new BridgeError('library file must be a relative path', 'TypeError');
      }
      return `${base}${file}`;
    },

    // The clipboard, written by the Atmos page for a choice in this frame's
    // own Atmos menu (a menu's "Copy"), just after it: the choice runs while
    // the page has the keyboard, so the frame can't write it itself then.
    // Anything else is refused (clipboardRefusal): right after a click or
    // key in it, the frame writes it itself, as Chromium allows. Text, a PNG
    // image, or both.
    'clipboard.write': data => {
      const { text, image } = plainObject(data, 'clipboard data');
      if (text != null && (typeof text !== 'string' || text.length > 1_000_000)) throw new BridgeError('clipboard text must be a string', 'TypeError');
      if (image != null && !(typeof Blob !== 'undefined' && image instanceof Blob && image.type === 'image/png')) {
        throw new BridgeError('clipboard image must be a PNG Blob', 'TypeError');
      }
      if (text == null && image == null) throw new BridgeError('clipboard.write({ text?, image? }) needs one of them', 'TypeError');
      const refused = clipboardRefusal({ surface, name: displayName, menuChosenAt, userActive: deps.userActive?.() === true });
      // Just after you ran one of its commands: Atmos copies the text, through the main process.
      if (refused && commandCopyAllowed({ commandRunAt })) {
        if (text == null) throw new BridgeError('a command copies text only', 'NotAllowedError');
        if (!deps.commandClipboardWrite) throw new BridgeError('the clipboard isn’t available here', 'Error');
        return deps.commandClipboardWrite(text);
      }
      if (refused) throw new BridgeError(refused, 'NotAllowedError');
      if (!deps.clipboardWrite) throw new BridgeError('the clipboard isn’t available here', 'Error');
      return deps.clipboardWrite({ text: text ?? null, image: image ?? null });
    },

    // A link to open (the SDK sends link clicks and window.open here):
    // http(s) or mailto only. Extensions with full access' open; a sandboxed one's
    // opens after a click in its frame and otherwise asks (main.js).
    'links.open': url => {
      if (typeof url !== 'string' || !url || url.length > MAX_WEB_URL) throw new BridgeError('links.open(url): url must be text', 'TypeError');
      if (!/^(https?:|mailto:)/i.test(url)) throw new BridgeError('links.open(url): only http(s) and mailto links open', 'TypeError');
      if (!deps.openLink) return false;
      return deps.openLink(url);
    },

    // What MIDI keyboards and controllers play (atmos.midi, SDK 1.10): channel
    // messages only, input only, for an extension declaring "midi" in
    // "permissions.browser". The page opens MIDI; the frame never does.
    'midi.listen': () => { requireMidi(); return deps.midi ? deps.midi.listen() : false; },
    'midi.inputs': () => { requireMidi(); return deps.midi ? deps.midi.inputs() : []; },

    // A file you name (atmos.files.save, SDK 1.10): Atmos's save dialog, right
    // after a click or key in this frame (main.js checks the timing); then
    // its bytes, once. The frame never learns the path. Never from a
    // background frame, which nobody clicks in (it would take a permission).
    'files.save': async options => {
      if (surface.type === 'boot') throw new BridgeError('a background frame can’t open a save dialog: save from a panel, widget or settings page', 'NotAllowedError');
      if (surface.type === 'effect') throw new BridgeError('an effect can’t open a save dialog: save from a panel, widget or settings page', 'NotAllowedError');
      const { name, type } = options == null ? {} : plainObject(options, 'files.save options');
      if (name != null && (typeof name !== 'string' || name.length > 255)) throw new BridgeError('files.save({ name }): name must be text', 'TypeError');
      if (type != null && (typeof type !== 'string' || type.length > 100)) throw new BridgeError('files.save({ type }): type must be a MIME type', 'TypeError');
      if (!deps.saveFile) throw new BridgeError('saving files isn\u2019t available here', 'Error');
      const chosen = await deps.saveFile({ name: name ?? '', type: type ?? '' });
      if (chosen?.refused) throw new BridgeError(chosen.refused, 'NotAllowedError');
      return chosen ? { token: String(chosen.token), name: String(chosen.name) } : null;
    },
    // Its bytes, in two steps: their size first, which the main process
    // checks with the token (this extension's, still fresh) and its cap, and
    // answers once no other write of this extension's is in flight; only
    // then is the Blob read and its bytes sent. So no bytes leave the frame
    // for a token nobody was given, or for too big a Blob.
    'files.write': async (token, data) => {
      if (typeof token !== 'string' || !token) throw new BridgeError('write(data) belongs to a file atmos.files.save() chose', 'TypeError');
      if (!(typeof Blob !== 'undefined' && data instanceof Blob)) throw new BridgeError('write(data): data must be a Blob, bytes or text', 'TypeError');
      if (!deps.writeFile) throw new BridgeError('saving files isn\u2019t available here', 'Error');
      const ready = await deps.writeFile(token, data.size);
      if (ready?.refused) throw new BridgeError(ready.refused, 'NotAllowedError');
      const written = await deps.writeFile(token, new Uint8Array(await data.arrayBuffer()));
      if (written?.refused) throw new BridgeError(written.refused, 'NotAllowedError');
      return { name: String(written?.name ?? '') };
    },

    // A file you pick to open (atmos.files.open, SDK 1.20): the system's open
    // dialog, right after a click or key in this frame, like a save; its
    // bytes come back, the frame never learns where it was. Any extension.
    'files.open': async options => {
      if (surface.type === 'boot' || surface.type === 'effect') throw new BridgeError('only a panel, widget or settings page can open a file dialog', 'NotAllowedError');
      const { types } = options == null ? {} : plainObject(options, 'files.open options');
      const kinds = types == null ? [] : Array.isArray(types) ? types : null;
      if (!kinds || kinds.length > 20 || !kinds.every(type => typeof type === 'string' && /^[a-z]+\/[a-z0-9.+*-]+$/i.test(type))) throw new BridgeError('files.open({ types }): MIME types like "image/png" or "image/*"', 'TypeError');
      if (!deps.openFile) throw new BridgeError('opening files isn\u2019t available here', 'Error');
      const chosen = answered(await deps.openFile({ types: kinds }));
      return chosen ? { name: String(chosen.name), type: String(chosen.type || ''), bytes: chosen.bytes } : null;
    },

    'folders.pick': async () => {
      if (surface.type === 'boot' || surface.type === 'effect') throw new BridgeError('only a panel, widget or settings page can ask for a folder', 'NotAllowedError');
      return answered(await requireFolders().pick()) ?? null;
    },
    'folders.list': async () => answered(await requireFolders().call('list')),
    'folders.forget': async folder => answered(await requireFolders().call('forget', folderPath(folder, 'folders.forget(path)'))),
    'folders.walk': async (folder, options) => {
      const { extensions } = options == null ? {} : plainObject(options, 'folders.walk options');
      if (extensions != null && !(Array.isArray(extensions) && extensions.length <= 100 && extensions.every(e => typeof e === 'string' && /^\.?[a-z0-9]{1,10}$/i.test(e)))) {
        throw new BridgeError('folders.walk(path, { extensions }): a list like ["mp3", "flac"]', 'TypeError');
      }
      return answered(await requireFolders().call('walk', folderPath(folder, 'folders.walk(path)'), { extensions: extensions ?? null }));
    },
    'folders.read': async (file, options) => {
      const { offset, length } = options == null ? {} : plainObject(options, 'folders.read options');
      if (offset != null && !Number.isSafeInteger(offset)) throw new BridgeError('folders.read(path, { offset }): a whole number', 'TypeError');
      if (length != null && !(Number.isSafeInteger(length) && length >= 0)) throw new BridgeError('folders.read(path, { length }): a whole number', 'TypeError');
      return answered(await requireFolders().call('read', folderPath(file, 'folders.read(path)'), { offset: offset ?? 0, length: length ?? null }));
    },
    'folders.stat': async file => answered(await requireFolders().call('stat', folderPath(file, 'folders.stat(path)'))),
    // Its bytes in two steps, as files.write: the size first (checked with the path and the cap), then the bytes.
    'folders.write': async (file, data) => {
      const folders = requireFolders(true);
      folderPath(file, 'folders.write(path)');
      if (!(typeof Blob !== 'undefined' && data instanceof Blob)) throw new BridgeError('folders.write(path, data): data must be a Blob, bytes or text', 'TypeError');
      answered(await folders.call('may-write', file, data.size));
      return answered(await folders.call('write', file, new Uint8Array(await data.arrayBuffer())));
    },
    'folders.reveal': async file => answered(await requireFolders().call('reveal', folderPath(file, 'folders.reveal(path)'))),

    // atmos.ai (SDK 1.21): the answer streams to this frame as "ai:<stream>" while it's written.
    // Through the main process, which checks "control" again and has the desktop's launcher run it (any window).
    'control.run': async text => {
      requireControl();
      if (typeof text !== 'string' || !text.trim() || text.length > 500 || /[\u0000-\u001f\u007f]/.test(text)) throw new BridgeError('control.run(text): one line, 500 characters at most', 'TypeError');
      const answer = await window.atmosCore.extensionControl(extension.kind, extension.id, 'run', text);
      return { ok: answer?.ok === true, text: String(answer?.text || '') };
    },
    'control.download': async (url, name) => {
      requireControl();
      if (typeof url !== 'string' || !/^https:\/\//.test(url) || url.length > 2000 || /[\s\u0000-\u001f\u007f]/.test(url)) throw new BridgeError('control.download(url, name?): an https:// address', 'TypeError');
      if (name != null && (typeof name !== 'string' || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name))) throw new BridgeError('control.download(url, name?): name is up to 80 characters', 'TypeError');
      const answer = await window.atmosCore.extensionControl(extension.kind, extension.id, 'download', name ? `${url}\n${name}` : url);
      return { ok: answer?.ok === true, text: String(answer?.text || '') };
    },
    'control.picture': async file => {
      requireControl();
      if (typeof file !== 'string' || !/^(\/|~\/)/.test(file) || file.length > 4096 || /[\u0000-\u001f\u007f]/.test(file)) throw new BridgeError('control.picture(path): a path (absolute, or ~/ for home) to a picture', 'TypeError');
      const answer = await window.atmosCore.extensionControl(extension.kind, extension.id, 'picture', file);
      return { ok: answer?.ok === true, text: String(answer?.text || '') };
    },
    'control.find': async query => {
      requireControl();
      if (typeof query !== 'string' || !query.trim() || query.length > 200 || /[\u0000-\u001f\u007f]/.test(query)) throw new BridgeError('control.find(query): what to look for, 200 characters at most', 'TypeError');
      const answer = await window.atmosCore.extensionControl(extension.kind, extension.id, 'find', query);
      return { ok: answer?.ok === true, text: String(answer?.text || '') };
    },
    'control.read': async file => {
      requireControl();
      if (typeof file !== 'string' || !/^(\/|~\/)/.test(file) || file.length > 4096 || /[\u0000-\u001f\u007f]/.test(file)) throw new BridgeError('control.read(path): a path (absolute, or ~/ for home) to a text file', 'TypeError');
      const answer = await window.atmosCore.extensionControl(extension.kind, extension.id, 'read', file);
      return { ok: answer?.ok === true, text: String(answer?.text || '') };
    },
    'control.wallpaper': async file => {
      requireControl();
      if (typeof file !== 'string' || !/^(\/|~\/)/.test(file) || file.length > 4096 || /[\u0000-\u001f\u007f]/.test(file)) throw new BridgeError('control.wallpaper(path): a path (absolute, or ~/ for home) to an image or video', 'TypeError');
      const answer = await window.atmosCore.extensionControl(extension.kind, extension.id, 'wallpaper', file);
      return { ok: answer?.ok === true, text: String(answer?.text || '') };
    },
    'ai.status': async () => answered(await requireAi().call('status')),
    'ai.cancel': async stream => answered(await requireAi().call('cancel', aiStream(stream))),
    'ai.search': async (query, count) => {
      if (typeof query !== 'string' || !query.trim() || query.length > 400) throw new BridgeError('ai.search(query): text, 400 characters at most', 'TypeError');
      return answered(await requireAi().call('search', query, Number.isSafeInteger(count) ? count : null));
    },
    'ai.read': async url => {
      if (typeof url !== 'string' || !/^https?:\/\//.test(url) || url.length > 4096) throw new BridgeError('ai.read(url): an http(s) address', 'TypeError');
      return answered(await requireAi().call('read', url));
    },
    'ai.voices': async () => answered(await requireAi().call('voices')),
    'ai.speak': async (text, voice) => {
      if (typeof text !== 'string' || !text.trim() || text.length > 2000) throw new BridgeError('ai.speak(text): text, 2000 characters at most', 'TypeError');
      return answered(await requireAi().call('speak', text, typeof voice === 'string' ? voice : null));
    },
    'ai.chat': async (stream, messages, options) => {
      const ai = requireAi();
      const id = aiStream(stream);
      if (!Array.isArray(messages) || !messages.length || messages.length > 400) throw new BridgeError('ai.chat(messages): a list of { role, content }', 'TypeError');
      let size = 0;
      let pictures = 0;
      const shape = 'ai.chat(messages): each { role: "system" | "user" | "assistant" | "tool", content: text, or [{ type: "text", text } | { type: "image", data: bytes, mediaType }] }, an assistant one may carry toolCalls [{ id, name, arguments }], a tool one its toolCallId';
      const clean = messages.map(message => {
        const { role, content, toolCalls, toolCallId } = plainObject(message, 'ai.chat message');
        if (!['system', 'user', 'assistant', 'tool'].includes(role)) throw new BridgeError(shape, 'TypeError');
        // A tool's answer, and the assistant's turn that asked for tools: plain text and short ids only.
        if (role === 'tool') {
          if (typeof content !== 'string' || typeof toolCallId !== 'string' || toolCallId.length > 80) throw new BridgeError(shape, 'TypeError');
          size += content.length;
          return { role, content, toolCallId };
        }
        if (role === 'assistant' && toolCalls != null) {
          if (!Array.isArray(toolCalls) || toolCalls.length > 8 || typeof content !== 'string') throw new BridgeError(shape, 'TypeError');
          const calls = toolCalls.map(call => {
            const { id: callId, name, arguments: args } = plainObject(call, 'ai.chat tool call');
            if (typeof callId !== 'string' || callId.length > 80 || typeof name !== 'string' || !/^[a-z_][a-z0-9_]{0,63}$/i.test(name) || typeof args !== 'string' || args.length > 20000) throw new BridgeError(shape, 'TypeError');
            return { id: callId, name, arguments: args };
          });
          size += content.length;
          return { role, content, toolCalls: calls };
        }
        if (typeof content === 'string') { size += content.length; return { role, content }; }
        if (!Array.isArray(content) || !content.length || content.length > 20) throw new BridgeError(shape, 'TypeError');
        return { role, content: content.map(part => {
          const item = plainObject(part, 'ai.chat content part');
          if (item.type === 'text' && typeof item.text === 'string') { size += item.text.length; return { type: 'text', text: item.text }; }
          if (item.type === 'image' && item.data instanceof Uint8Array && /^image\/(png|jpeg|webp|gif)$/.test(String(item.mediaType))) {
            if (++pictures > 6) throw new BridgeError('ai.chat(messages): six pictures at most', 'RangeError');
            if (item.data.byteLength > 12 * 1024 * 1024) throw new BridgeError('ai.chat(messages): a picture is 12 MB at most', 'RangeError');
            return { type: 'image', data: item.data, mediaType: item.mediaType };
          }
          throw new BridgeError(shape, 'TypeError');
        }) };
      });
      if (size > 2_000_000) throw new BridgeError('ai.chat(messages): too much text (2 million characters at most)', 'RangeError');
      const { think, maxTokens, temperature, tools } = options == null ? {} : plainObject(options, 'ai.chat options');
      // Tools the model may ask for (the extension runs them): { name, description, parameters (a JSON schema) }.
      let offered = null;
      if (tools != null) {
        if (!Array.isArray(tools) || tools.length > 16) throw new BridgeError('ai.chat({ tools }): up to 16 { name, description, parameters }', 'TypeError');
        offered = tools.map(tool => {
          const { name, description, parameters } = plainObject(tool, 'ai.chat tool');
          if (typeof name !== 'string' || !/^[a-z_][a-z0-9_]{0,63}$/i.test(name) || typeof description !== 'string' || description.length > 2000) throw new BridgeError('ai.chat({ tools }): each { name, description, parameters }', 'TypeError');
          const schema = parameters == null ? { type: 'object', properties: {} } : JSON.parse(JSON.stringify(plainObject(parameters, 'ai.chat tool parameters')));
          if (JSON.stringify(schema).length > 8000) throw new BridgeError('ai.chat({ tools }): parameters too large', 'RangeError');
          return { name, description, parameters: schema };
        });
      }
      if (maxTokens != null && !(Number.isSafeInteger(maxTokens) && maxTokens > 0 && maxTokens <= 32768)) throw new BridgeError('ai.chat({ maxTokens }): a whole number up to 32768', 'TypeError');
      if (temperature != null && !(typeof temperature === 'number' && temperature >= 0 && temperature <= 2)) throw new BridgeError('ai.chat({ temperature }): a number from 0 to 2', 'TypeError');
      return answered(await ai.chat(id, clean, { think: think === true, maxTokens: maxTokens ?? null, temperature: temperature ?? null, tools: offered },
        (text, kind) => post({ topic: `ai:${id}`, payload: { text: String(text), kind: kind === 'think' ? 'think' : 'text' } })));
    },

    // System notifications. Chromium refuses the Notification API inside
    // frames, so Core shows them for the frame. Needs "notifications" in
    // "permissions.browser"; Atmos's main process checks it again.
    'notifications.show': options => {
      if (!(extension.permissions?.browser || []).includes('notifications')) {
        throw new BridgeError(`${self} may not show notifications; declare "notifications" in extension.json "permissions.browser"`);
      }
      const { title, body, tag, silent } = plainObject(options, 'notification');
      if (typeof title !== 'string' || !title.trim()) throw new BridgeError('notifications.show({ title, body? }) needs a title', 'TypeError');
      if (!deps.notify) throw new BridgeError('notifications are unavailable', 'Error');
      return deps.notify({
        title: title.slice(0, 120),
        body: typeof body === 'string' ? body.slice(0, 500) : '',
        tag: typeof tag === 'string' ? tag.slice(0, 200) : '',
        silent: silent === true,
      });
    },

    'frame.loadFailed': message => {
      deps.frameLoadFailed?.(extension, surface.type, typeof message === 'string' ? message.slice(0, 200) : '');
    },

    'panel.show': () => {
      if (!deps.showPanel?.(extension)) throw new BridgeError(`${self} has no panel`, 'Error');
    },

    // Web pages (Atmos Browser): extensions with full access declaring "web": true.
    // Core's web layer and the main process decide what a page may do; these
    // only check who asks and the shape of what they send.
    'web.open': (tabId, options) => {
      const { url, private: isPrivate } = options && typeof options === 'object' ? options : {};
      if (url !== undefined && (typeof url !== 'string' || url.length > MAX_WEB_URL)) throw new BridgeError('web.open(tabId, { url }): url must be text', 'TypeError');
      return requireWeb().open(tabIdOf(tabId), { url: url || 'about:blank', private: isPrivate === true });
    },
    'web.close': (tabId, options) => requireWeb().close(tabIdOf(tabId), { sleep: options?.sleep === true }),
    'web.show': tabId => requireWeb().show(tabId === null ? null : tabIdOf(tabId)),
    'web.do': (tabId, name, ...args) => {
      const web = requireWeb();
      if (!WEB_COMMANDS.has(name)) throw new BridgeError(`unknown web command '${String(name).slice(0, 40)}'`, 'TypeError');
      if (name === 'navigate' || name === 'download' || name === 'wallpaper') {
        if (typeof args[0] !== 'string' || args[0].length > (name === 'navigate' ? MAX_WEB_URL : MAX_DOWNLOAD_URL)) throw new BridgeError(`web.${name}(tabId, url): url must be text`, 'TypeError');
      }
      if (name === 'find' && args[0] != null && typeof args[0] !== 'string') throw new BridgeError('web.find(tabId, text)', 'TypeError');
      if (name === 'copyImage' && !(Number.isFinite(args[0]) && Number.isFinite(args[1]))) throw new BridgeError('web.copyImage(tabId, x, y)', 'TypeError');
      if (name === 'shield' && typeof args[0] !== 'boolean') throw new BridgeError('web.shield(tabId, on): on is true or false', 'TypeError');
      if (name === 'media') {
        if (!WEB_MEDIA_ACTIONS.has(args[0])) throw new BridgeError('web.media(tabId, action): toggle, next, previous or seek', 'TypeError');
        if (args[0] === 'seek' && !(Number.isFinite(args[1]) && args[1] >= 0)) throw new BridgeError('web.media(tabId, \'seek\', seconds)', 'TypeError');
      }
      return web.do(tabIdOf(tabId), name, ...args.slice(0, 2));
    },
    'web.list': () => requireWeb().list(),
    'web.setSurface': rect => {
      const web = requireWeb();
      if (surface.type !== 'panel') throw new BridgeError('only a panel shows web pages', 'Error');
      if (rect === null) return web.clearSurface();
      const clean = box => ({
        x: Math.round(finiteOr(box?.x, 0)), y: Math.round(finiteOr(box?.y, 0)),
        width: Math.max(0, Math.round(finiteOr(box?.width, 0))), height: Math.max(0, Math.round(finiteOr(box?.height, 0))),
      });
      return web.setSurface({
        ...clean(rect),
        over: (Array.isArray(rect?.over) ? rect.over : []).slice(0, 8).map(clean).filter(box => box.width > 0 && box.height > 0),
      });
    },
    'web.subscribe': () => {
      const web = requireWeb();
      if (!webWatch) webWatch = web.subscribe(payload => post({ topic: 'web', payload }));
    },
    'web.downloads': () => requireWeb().downloads(),
    'web.download': (id, action) => {
      if (typeof id !== 'string' || !['open', 'show', 'cancel', 'remove', 'pause', 'resume'].includes(action)) throw new BridgeError('web.downloads.<action>(id)', 'TypeError');
      return requireWeb().download(id, action);
    },
    'web.permissionRespond': (id, answer) => {
      if (typeof id !== 'string') throw new BridgeError('web.permissions.respond(requestId, { allow, remember })', 'TypeError');
      return requireWeb().respondPermission(id, { allow: answer?.allow === true, remember: answer?.remember !== false });
    },
    'web.externalRespond': (id, allow) => {
      if (typeof id !== 'string') throw new BridgeError('web.external.respond(requestId, allow)', 'TypeError');
      return requireWeb().respondExternal(id, allow === true);
    },
    'web.siteSettings': () => requireWeb().siteSettings(),
    'web.siteSetting': (origin, name, value) => {
      if (typeof origin !== 'string' || typeof name !== 'string' || ![null, 'allow', 'block'].includes(value)) {
        throw new BridgeError('web.permissions.set(origin, name, "allow" | "block" | null)', 'TypeError');
      }
      return requireWeb().setSiteSetting(origin, name, value);
    },
    'web.options': () => requireWeb().options(),
    // The ad and tracker blocker: its lists and totals, and updating them now.
    'web.adblock': () => requireWeb().adblock(),
    'web.adblockUpdate': () => requireWeb().adblockUpdate(),
    'web.setOptions': patch => requireWeb().setOptions(plainObject(patch, 'web options')),
    'web.clearData': what => {
      const { cookies, cache, siteSettings } = plainObject(what, 'what to clear');
      return requireWeb().clearData({ cookies: cookies === true, cache: cache === true, siteSettings: siteSettings === true });
    },

    // One-off copy of data an extension with full access stored in the Atmos page
    // before it moved into a frame. Only databases its manifest lists.
    // An entry is a database name (all of it), or { name, keys } for only
    // the records whose (string) keys match: exact, or "prefix*".
    'legacy.readIndexedDB': name => {
      const declared = extension.manifest?.legacyStorage?.indexedDB;
      const entry = Array.isArray(declared)
        ? declared.find(item => item === name || (item && typeof item === 'object' && item.name === name))
        : null;
      if (extension.access === 'sandboxed' || !entry || typeof name !== 'string') {
        throw new BridgeError(`${self} may only read legacy databases listed in "legacyStorage.indexedDB"`);
      }
      const keys = typeof entry === 'object' ? (Array.isArray(entry.keys) ? entry.keys.filter(key => typeof key === 'string' && key && key !== '*') : []) : null;
      return deps.readLegacyIndexedDB(name, keys);
    },

    // Delete databases an extension with full access left in the Atmos page when
    // it moved into a frame and starts afresh there, listed in
    // "legacyStorage.deleteIndexedDB" (a name, or "prefix*" of at least 4
    // characters). Resolves the names deleted.
    'legacy.deleteIndexedDB': () => {
      const declared = extension.manifest?.legacyStorage?.deleteIndexedDB;
      const patterns = Array.isArray(declared)
        ? declared.filter(item => typeof item === 'string' && (!item.includes('*') || (item.indexOf('*') === item.length - 1 && item.length > 4)))
        : [];
      if (extension.access === 'sandboxed' || !patterns.length) {
        throw new BridgeError(`${self} may only delete legacy databases listed in "legacyStorage.deleteIndexedDB"`);
      }
      return deps.deleteLegacyIndexedDB(patterns);
    },

    // A state namespace the extension (or its old in-page ids) kept in the
    // Atmos page, listed in "legacyStorage.state". Resolves its saved data or null.
    'legacy.readState': namespace => {
      const declared = extension.manifest?.legacyStorage?.state;
      if (extension.access === 'sandboxed' || !Array.isArray(declared) || !declared.includes(namespace)) {
        throw new BridgeError(`${self} may only read legacy state namespaces listed in "legacyStorage.state"`);
      }
      return deps.readLegacyState(namespace);
    },

    // Same, for localStorage keys listed in "legacyStorage.localStorage".
    // A declared entry ending in "*" is a prefix; asking for it returns
    // every key that starts with it. Resolves { key: value } (null for a
    // key that was never stored).
    'legacy.readLocalStorage': keys => {
      const declared = extension.manifest?.legacyStorage?.localStorage;
      const wanted = Array.isArray(keys) ? keys : [keys];
      const allowed = key => typeof key === 'string' && declared.includes(key) && (!key.includes('*') || (key.endsWith('*') && key.indexOf('*') === key.length - 1 && key.length > 4));
      if (extension.access === 'sandboxed' || !Array.isArray(declared) || !wanted.every(allowed)) {
        throw new BridgeError(`${self} may only read legacy localStorage keys listed in "legacyStorage.localStorage"`);
      }
      return deps.readLegacyLocalStorage(wanted);
    },

    // rev/ commands (SDK 1.3): only those the extension declares in
    // "contributes.commands"; Core asks the frame to run them (requestCommand).
    'commands.handle': (name, meta) => {
      if (typeof name !== 'string' || !(extension.frame?.commands || []).some(command => command.name === name)) {
        throw new BridgeError(`rev/${String(name).slice(0, 40)} isn't a command ${self} declares ("contributes.commands" in its extension.json)`, 'TypeError');
      }
      deps.commands?.handle(name, { suggests: meta?.suggests === true });
    },
    'commands.unhandle': name => { if (typeof name === 'string') deps.commands?.unhandle(name); },
    // Where the panel's bottom bar is, so the command bar opens over it.
    'commands.bar': rect => {
      if (surface.type !== 'panel') throw new BridgeError('only a panel has a bar for the command bar', 'Error');
      deps.commands?.setBar(cleanBarRect(rect));
    },
    // rev/ typed into a field of the frame: Atmos's bar takes over, with the
    // text so far. Only from the frame the user is typing in; `follow`, keys
    // typed there before the bar had the keyboard (atmos.commands.field).
    'commands.open': (text, options, follow) => {
      if (typeof text !== 'string') throw new BridgeError('commands.open(text)', 'TypeError');
      if (!deps.commands?.open) throw new BridgeError('the command bar is unavailable here', 'Error');
      if (options != null) plainObject(options, 'options');
      return deps.commands.open(text.slice(0, 200), cleanOptionValues(options), follow === true);
    },
    'commands.refresh': () => deps.commands?.refresh(),

    // Notifications (no reply expected).
    'surface.resize': height => deps.resize?.(Math.max(0, Math.min(4000, Number(height) || 0))),
    'ui.key': init => deps.dispatchKey?.(init),
    // Alt came up in the frame (a held switcher, Alt+`, switches).
    'ui.altup': () => deps.altUp?.(),
    'ui.pointerdown': () => deps.closeMenus?.(),
  };

  /**
   * Ask the frame to run one of its commands, or what to list for it
   * (action 'run' or 'suggest'). Rejects if it doesn't answer in time.
   */
  function requestCommand(action, name, input, timeout = 15000) {
    return new Promise((resolve, reject) => {
      if (disposed) { reject(new BridgeError(`${self}'s frame went away`, 'Error')); return; }
      // You ran it: its clipboard.write in the next moments copies (commandCopyAllowed).
      if (action === 'run') commandRunAt = Date.now();
      const id = nextCommand++;
      const timer = setTimeout(() => {
        commandRequests.delete(id);
        reject(new BridgeError(`${self} didn't answer`, 'TimeoutError'));
      }, timeout);
      commandRequests.set(id, { resolve, reject, timer });
      post({ command: id, action, name, input });
    });
  }

  function callFrame(method, args, caller = null) {
    return new Promise((resolve, reject) => {
      if (disposed) { reject(new BridgeError('service stopped', 'Error')); return; }
      const call = nextCall++;
      const timer = typeof caller === 'string' && caller !== self ? setTimeout(() => {
        outgoingCalls.delete(call);
        reject(new BridgeError(`${self} didn't answer ${method}() within ${SERVICE_CALL_MS / 1000} s`, 'TimeoutError'));
      }, SERVICE_CALL_MS) : null;
      outgoingCalls.set(call, { resolve, reject, timer });
      post({ call, method, args, caller: typeof caller === 'string' ? caller : null });
    });
  }

  async function receive(message) {
    if (disposed || !message || typeof message !== 'object') return;
    if (message.commandReply !== undefined || message.openReply !== undefined) {
      const replyTo = message.commandReply ?? message.openReply;
      const pending = commandRequests.get(replyTo);
      commandRequests.delete(replyTo);
      if (!pending) return;
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new BridgeError(String(message.error.message || 'The command failed').slice(0, 300), 'Error'));
      else pending.resolve(message.result);
      return;
    }
    if (message.callReply !== undefined) {
      const pending = outgoingCalls.get(message.callReply);
      outgoingCalls.delete(message.callReply);
      if (!pending) return;
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new BridgeError(message.error.message, message.error.name || 'Error'));
      else pending.resolve(message.result);
      return;
    }
    const handler = Object.hasOwn(handlers, message.method) ? handlers[message.method] : null;
    const args = Array.isArray(message.args) ? message.args : [];
    const reply = message.id;
    try {
      if (!handler) throw new BridgeError(`unknown request '${message.method}'`, 'Error');
      const result = await handler(...args);
      if (reply !== undefined) post({ reply, result });
    } catch (error) {
      if (reply !== undefined) post({ reply, error: { name: error?.name || 'Error', message: error?.message || String(error) } });
      else console.warn(`[extension-bridge] ${self} ${message.method} failed:`, error?.message);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const unsubscribe of subscriptions.values()) unsubscribe();
    subscriptions.clear();
    for (const unsubscribe of mainListeners.values()) unsubscribe?.();
    mainListeners.clear();
    wallpaperWatch?.();
    wallpaperWatch = null;
    locationWatch?.();
    locationWatch = null;
    webWatch?.();
    webWatch = null;
    // An effect that goes takes its art off the windows.
    if (windowArtSet) { windowArtSet = false; Promise.resolve(deps.setWindowArt?.([])).catch(() => {}); }
    // A panel that goes takes its page with it (the tab stays open).
    if (surface.type === 'panel' && deps.web) { try { deps.web.clearSurface(); } catch { /* not a web panel */ } }
    for (const requestId of fetches) deps.fetchAbort?.(self, requestId);
    fetches.clear();
    for (const pending of outgoingCalls.values()) { clearTimeout(pending.timer); pending.reject(new BridgeError('service stopped', 'Error')); }
    outgoingCalls.clear();
    for (const cancel of waitingCalls) cancel();
    waitingCalls.clear();
    for (const pending of commandRequests.values()) {
      clearTimeout(pending.timer);
      pending.reject(new BridgeError(`${self}'s frame went away`, 'Error'));
    }
    commandRequests.clear();
    if (deps.services.get(self)?.owner === bridge) deps.services.delete(self);
    if (calledMain) deps.frameClosed?.(frameId);
  }

  const bridge = { extension, surface, receive, post, dispose, requestCommand };
  return bridge;
}
