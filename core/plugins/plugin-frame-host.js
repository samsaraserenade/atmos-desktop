/**
 * Runs every plugin (the system services aside, which are part of Core)
 * inside sandboxed iframes and plugs their surfaces
 * into Core's ordinary registries, so layouts, tiles, windows
 * and Settings treat them like any other plugin.
 *
 *   panel     registerPanelPlugin → a frame filling the panel surface
 *   settings  registerSettingsPanel → a frame in the settings body
 *   boot      registerBootHook    → a hidden frame that lives all session
 *
 * Each frame gets a private MessagePort on connect; its requests go through
 * plugin-bridge.js. Frames of one plugin share one origin (storage and
 * process); see core/plugins/plugin-frames.cjs for origins and CSP.
 *
 * In the Atmos session with the shell's windows this module runs in more than
 * one window: the desktop window, with the panels, widgets and settings
 * pages; the hidden background window, with the boot frames the main process
 * gave it (plugins/background-main.cjs _bootFrameHome); and (step 5) a panel's own window
 * (panel.html), with that one panel. They reach each other through the relay
 * (frame-relay.js): a service call, a command or a key goes to the window
 * holding the boot frame; every plugin's state stays the desktop window's,
 * and its changes and the plugins' events are told to the other window.
 */

import { readSavedNamespace, forgetStateNamespaces } from '../shared/persist.js';
import { emit, on } from '../shared/events.js';
import { openMenu, closeOpenMenu, openMenuOwner } from '../shared/context-menu.js';
import {
  registerPanelPlugin, unregisterPanelPlugin, activatePanelPlugin, isPanelPluginRegistered, ensureDefaultPanelPlugin,
} from '../desktop/panel-registry.js';
import { channelMessage } from '../sdk/midi-filter.mjs';
import { surfaceDocument } from '../desktop/surface-document.js';
import { registerSettingsPanel, unregisterSettingsPanel } from '../settings/settings-registry.js';
import { registerBootHook, runBootHooks, unregisterBootHook } from '../boot/boot-registry.js';
import { onAppearanceChange, appearanceState, getAppFont, importedFontData } from '../theme/appearance.js';
import { onSemanticColorChange } from '../theme/semantic-colors.js';
import { checkPluginCompatibility } from './capabilities.js';
import { getCapability, onCapabilityChange } from './renderer-capabilities.js';
import { createPluginBridge } from './plugin-bridge.js';
import { createLocationHub } from './location-hub.js';
import { createLocationClient } from './location-client.js';
import { relayAvailable, relayRequest, onPush, onRelay, relayPush } from './frame-relay.js';
import { forgetEarlierLocation, takeEarlierLocation } from './location-legacy.js';
import { atmosKeysForFrames, shortcutsForFrames, takenFromFrames } from '../keys/keymap.mjs';
import { createFrameSleepPolicy } from './plugin-frame-sleep.js';

// allow-popups: a link a frame opens in a new window (target="_blank") goes
// to Atmos's window-open handler, which never opens a window: it hands
// http(s) and mailto links to the system browser and drops the rest.
// allow-pointer-lock: a frame may capture the mouse (a game's mouse look) after a click in it; Esc always
// lets go, and Chromium says so over the page. Granted to every frame, as fullscreen is (BASELINE_BROWSER).
const FULL_ACCESS_FRAME = 'allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-popups';
// A sandboxed plugin's frames can't open windows themselves: their links
// and window.open reach Atmos through the SDK (links.open), which asks you
// first unless you just clicked in that frame (main.js, plugin-links.cjs).
const SANDBOXED_FRAME = 'allow-scripts allow-same-origin allow-forms allow-pointer-lock';
// The theme's, as frames get them, with the menus' glass and the panels' (appearance.js).
const THEME_VARS = Object.freeze([
  '--ink-rgb', '--app-font-family', '--window-radius',
  '--color-positive', '--color-negative', '--color-neutral',
  '--shell-blur', '--shell-opacity', '--surface-rgb', '--default-panel-blur', '--default-panel-opacity', '--panel-tint-rgb',
]);
const BOOT_TIMEOUT_MS = 10000;
// The SDK frames get (core/sdk/atmos-sdk.js SDK_VERSION; a test keeps them equal).
export const SDK_VERSION = '1.31.0';

const _states = new Map();   // "kind:id" -> { plugin, value }: each plugin's atmos.state
const _frames = new Map();   // "kind:id" -> Set<frame record>
const _framed = new Map();   // "kind:id" -> the plugin, as loadFramedPlugins() got it
const _incompatible = new Set(); // "kind:id" of those made for another Atmos (never run here)
const SERVICE_WAIT_MS = 15000;
const _exposed = new Map();        // "kind:id" -> { methods, call, owner }
const _serviceWaiters = new Map(); // "kind:id" -> [resolve]
// Keys background frames declared ("keys": ["Space"]): theirs anywhere outside a field.
const _globalKeyCodes = new Set();
const _withBootFrame = new Set();  // "kind:id" of framed plugins that have a boot.js
const _stopped = new Set();        // "kind:id" stopped this session: its approval was removed, or you removed it (stopPlugins)
const _removedStops = new Set();   // of those, the ones you removed (main.js _stopRemovedNow)
const _forgottenStops = new Set(); // of those, developer folders you stopped developing (Settings)
const _keyRemovers = new Map();    // "kind:id" -> takes its boot frame's keys off the document (_takeBootKeys)
// Methods exposed by boot frames. Callers that arrive before a boot frame
// has started wait for it (awaitService) instead of failing.
const _services = {
  get: target => _exposed.get(target),
  has: target => _exposed.has(target),
  set(target, value) {
    _exposed.set(target, value);
    for (const resolve of _serviceWaiters.get(target) || []) resolve(value);
    _serviceWaiters.delete(target);
  },
  delete: target => _exposed.delete(target),
};

/**
 * A service held by the other window (step 4c): its methods are checked
 * there, so every name passes here, and each call goes through the relay
 * as `caller`. Arguments and results are plain data on the way.
 */
function _remoteService(target, caller) {
  return {
    methods: { includes: () => true },
    call: (method, args) => relayRequest('call', caller, target, { method, args: _plainCopy(args) ?? [] }),
  };
}

/** The service `target` exposes, for `caller`: here, or (step 4c) through the relay. */
function _countedService(target, service) {
  return {
    methods: service.methods,
    call: (method, args, caller) => {
      const controller = _controllerForPlugin(target);
      controller?.beginRequest();
      return Promise.resolve().then(() => service.call(method, args, caller)).finally(() => controller?.endRequest());
    },
  };
}

function _serviceFor(target, caller) {
  if (_exposed.has(target)) return Promise.resolve(_countedService(target, _exposed.get(target)));
  // A sleeping boot frame that exposes this service comes back for the call.
  const boot = _bootFrames.get(target);
  if (boot?.asleep) {
    return Promise.race([boot.wake(), new Promise(resolve => setTimeout(resolve, 2000))])
      .then(() => _serviceFor(target, caller));
  }
  if (_relayed && caller) {
    if (_inShellDesktop && _elsewhere.has(target)) return Promise.resolve(_remoteService(target, caller));
    // The background window holds only its boot frames, an app's window its own (Atmos Browser's), a panel's window none: anything else is elsewhere.
    if (_awayFromDesktop && !_withBootFrame.has(target)) return Promise.resolve(_remoteService(target, caller));
  }
  return _awaitService(target);
}

function _awaitService(target) {
  if (_exposed.has(target)) return Promise.resolve(_exposed.get(target));
  if (!_withBootFrame.has(target)) return Promise.resolve(null);
  // A waiter that times out leaves the list, and one that's answered stops its timer (18 Nov: a boot frame
  // that never exposes anything kept one waiter per call for the whole session, and a 15 s timer per call).
  return new Promise(resolve => {
    if (!_serviceWaiters.has(target)) _serviceWaiters.set(target, []);
    const waiters = _serviceWaiters.get(target);
    const timer = setTimeout(() => {
      const list = _serviceWaiters.get(target);
      const at = list ? list.indexOf(answer) : -1;
      if (at >= 0) list.splice(at, 1);
      if (list && !list.length) _serviceWaiters.delete(target);
      resolve(_exposed.get(target) || null);
    }, SERVICE_WAIT_MS);
    const answer = value => { clearTimeout(timer); resolve(value); };
    waiters.push(answer);
  });
}
let _libraryBases = new Map(); // service id -> URL base
let _hiddenHost = null;
// A panel's own window whose panel draws its title bar (Atmos Browser's:
// its tabs in that row, Chrome's way): Core's window buttons over its top
// right ({ width, height }), and where its row is empty, to drag the window
// by (panel-window.js draws those). Null elsewhere.
let _windowControls = null;
let _dragRegionsTo = null;
let _closeWindow = null; // a panel's own window: closed as its close button does

const key = extension => `${extension.kind}:${extension.id}`;

// ── Sleeping idle frames ──────────────────────────────────────────────────
// Each frame has a controller that can dispose its bridge and iframe and
// later build them again from the same surface, with atmos.state still in
// Core. Hidden panel frames, and boot frames that say they may ("sleeps"),
// sleep after the idle threshold (plugin-frame-sleep.js decides); a
// visible or focused frame, a busy one, one whose plugin has a request in
// flight, and every one in a page that's playing sound stays.
const _frameControllers = new Map(); // sleep key -> controller
let _frameSerial = 0;
const _sleepPolicy = createFrameSleepPolicy({
  onSleep: sleepKey => _frameControllers.get(sleepKey)?.sleep(),
});

let _sounding = false; // this page plays sound (Chromium can't say which frame)
window.atmosCore?.onSound?.(on => {
  _sounding = on === true;
  for (const controller of _frameControllers.values()) controller.setBusy('sound', _sounding);
});

let _windowAway = false; // this panel's window is minimised: Chromium still calls its page visible
window.atmosCore?.panelWindow?.onAway?.(away => { _windowAway = away; _refreshFrameVisibility(); });

/** The threshold for idle frames to sleep, in milliseconds (tests and diagnostics). */
export function setPluginFrameSleepThreshold(ms) {
  return _sleepPolicy.setIdleMs(ms);
}

/** What the sleep policy tracks now (tests and diagnostics). */
export function listPluginFrameSleep() {
  return _sleepPolicy.list();
}

function _frameContainerVisible(controller) {
  if (controller.surfaceType === 'boot') return false;
  if (_windowAway || document.visibilityState === 'hidden') return false;
  const element = controller.container;
  if (!element || !element.isConnected || element.closest('[hidden]')) return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.top < innerHeight - 1 && rect.bottom > 1 && rect.left < innerWidth - 1 && rect.right > 1;
}

function _frameContainerFocused(controller) {
  const iframe = controller.record?.iframe;
  return !!iframe && !_windowAway && document.hasFocus() && document.activeElement === iframe;
}

function _refreshFrameVisibility() {
  for (const controller of _frameControllers.values()) {
    if (controller.disposed) continue;
    if (controller.asleep) {
      if (controller.surfaceType !== 'boot' && _frameContainerVisible(controller)) void controller.wake();
      continue;
    }
    _sleepPolicy.setVisible(controller.sleepKey, _frameContainerVisible(controller));
    _sleepPolicy.setFocused(controller.sleepKey, _frameContainerFocused(controller));
  }
}

function _controllerOfRecord(record) {
  return record?.sleepKey ? _frameControllers.get(record.sleepKey) || null : null;
}

function _controllerForPlugin(extensionKey) {
  const boot = _bootFrames.get(extensionKey);
  if (boot && !boot.disposed) return boot;
  for (const controller of _frameControllers.values()) {
    if (controller.extensionKey === extensionKey && !controller.disposed) return controller;
  }
  return null;
}

document.addEventListener('visibilitychange', _refreshFrameVisibility);
window.addEventListener('focus', _refreshFrameVisibility);
window.addEventListener('blur', _refreshFrameVisibility);
document.addEventListener('focusin', _refreshFrameVisibility);
document.addEventListener('focusout', _refreshFrameVisibility);
window.addEventListener('resize', _refreshFrameVisibility);

// ── Which window this is (step 4c) ────────────────────────────────────────
// The background window holds boot frames only; the desktop window, in the
// session with the shell's windows, starts every frame but the boot frames
// the background window holds (`_elsewhere`), and reaches those through the
// relay.
const _inBackground = location.pathname === '/background.html';
const _inPanelWindow = location.pathname === '/panel.html' || location.pathname === '/slot.html';
const _inShellDesktop = !_inBackground && !_inPanelWindow && document.documentElement.dataset.shell !== undefined && relayAvailable();
// A window other than the desktop: its frames' state is the desktop window's, its services elsewhere.
const _awayFromDesktop = _inBackground || _inPanelWindow;
const _relayed = _awayFromDesktop || _inShellDesktop;
let _elsewhere = new Set();       // desktop: "kind:id" whose boot frame the background window holds
const _bootFrames = new Map();    // background: "kind:id" -> its boot frame
let _registered;                  // resolves once the plugins are registered (relay handlers wait for it)
const _registeredNow = new Promise(resolve => { _registered = resolve; });
const _plainCopy = value => {
  try {
    const text = JSON.stringify(value === undefined ? null : value);
    return text === undefined ? undefined : JSON.parse(text);
  } catch { return undefined; }
};

const _isTyping = target => !!target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
// Core's own markup for a ticked menu row (frames send plain data only).
const MENU_TICK = '<span class="ctx-ico" style="color:var(--color-positive, #34d399)" aria-hidden="true">✓</span>';

// Menu icons arrive from frames as SVG text; only plain shapes survive.
const ICON_TAGS = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon']);
const ICON_ATTRS = new Set([
  'viewBox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'opacity',
  'fill-opacity', 'stroke-opacity', 'fill-rule', 'clip-rule', 'transform', 'aria-hidden', 'xmlns',
]);
const _iconCache = new Map();

/**
 * A frame's menu icon as safe SVG markup ('' when it isn't a plain SVG).
 * The icon is rebuilt from the parsed one, element by element, so only
 * allowed shapes and attributes are serialised: comments, CDATA and
 * processing instructions (which the HTML parser reads differently from
 * the XML one, and could end early into real markup) never reach the
 * menu's innerHTML. Markup that carries them is refused outright.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
function sanitizeMenuIcon(markup) {
  if (typeof markup !== 'string' || !markup.trim().startsWith('<svg') || markup.length > 4000) return '';
  if (_iconCache.has(markup)) return _iconCache.get(markup);
  let out = '';
  try {
    if (/<[!?]/.test(markup)) throw new Error('markup');
    const source = /\sxmlns=/.test(markup) ? markup : markup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
    const root = doc.documentElement;
    if (root?.localName === 'svg' && root.namespaceURI === SVG_NS && !doc.getElementsByTagName('parsererror').length) {
      const rebuild = node => {
        const copy = document.createElementNS(SVG_NS, node.localName);
        for (const attr of node.attributes) {
          if (attr.namespaceURI || !ICON_ATTRS.has(attr.name) || attr.name === 'xmlns') continue;
          if (/url\s*\(|javascript:|expression\s*\(/i.test(attr.value)) continue;
          copy.setAttribute(attr.name, attr.value);
        }
        for (const child of node.children) {
          if (child.namespaceURI === SVG_NS && ICON_TAGS.has(child.localName)) copy.appendChild(rebuild(child));
        }
        return copy;
      };
      const clean = rebuild(root);
      clean.setAttribute('class', 'ctx-ico');
      out = new XMLSerializer().serializeToString(clean);
    }
  } catch { out = ''; }
  if (_iconCache.size > 200) _iconCache.clear();
  _iconCache.set(markup, out);
  return out;
}

/**
 * A frame's cleaned menu item as a Core menu row. Choosing a plain row calls
 * choose(); a control (toggle, range, number, text, select, colours) calls
 * change(value) on every change (a text field on Enter). A ticked row gets a tick icon, or in a
 * menu a "✓ " before its label.
 */
function toCoreMenuItem(item, { choose, change, tickInLabel = false }) {
  const icon = sanitizeMenuIcon(item.icon);
  switch (item.type) {
    case 'separator':
    case 'heading':
      return item;
    case 'meta':
      return { ...item, icon };
    case 'buttons':
      return {
        ...item,
        buttons: (item.buttons || []).map(button => ({
          ...button, icon: sanitizeMenuIcon(button.icon), run: () => choose(button.id),
        })),
      };
    case 'range':
      return {
        ...item, icon, run: change,
        format: value => (value === 0 && item.zeroLabel ? item.zeroLabel : `${value}${item.suffix || ''}`),
      };
    case 'toggle':
    case 'number':
    case 'text':
    case 'select':
    case 'colors':
      return { ...item, icon, run: change };
    default: {
      const { checked, ...row } = item;
      if (tickInLabel) return { ...row, icon, label: `${checked ? '✓ ' : ''}${row.label}`, run: choose };
      return { ...row, icon: checked ? MENU_TICK : icon, run: choose };
    }
  }
}

function _appearance() {
  const style = getComputedStyle(document.documentElement);
  const vars = {};
  for (const name of THEME_VARS) {
    const value = style.getPropertyValue(name).trim();
    if (value) vars[name] = value;
  }
  const font = _activeImportedFont();
  return {
    theme: document.documentElement.dataset.appTheme || null,
    colorScheme: document.documentElement.style.colorScheme || 'dark',
    vars,
    // A font imported in Appearance is only in this page's document.fonts;
    // frames fetch it once by id (appearance.fontData) and register it.
    font: font ? { id: font.id, family: font.label } : null,
  };
}

function _activeImportedFont() {
  const id = getAppFont();
  return (appearanceState.customFonts || []).find(font => font.id === id) || null;
}

/** The active imported app font's data URL, for a frame registering it. */
function _appFontData(id) {
  const font = _activeImportedFont();
  return font && font.id === id ? importedFontData(id) : null;
}

// An image set as the wallpaper from another window (an app's own), at most.
const WALLPAPER_RELAY_BYTES = 20 * 1024 * 1024;

function _broadcast(extensionKey, topic, payload, except = null) {
  for (const record of _frames.get(extensionKey) || []) {
    if (record.bridge && record.bridge !== except) record.bridge.post({ topic, payload });
  }
  for (const controller of _frameControllers.values()) {
    if (controller.extensionKey !== extensionKey || !controller.asleep) continue;
    // One that waits to be asked reads what changed when it next starts; only its place on the taskbar asks.
    if (controller.whenAsked && !topic.startsWith('taskbar.')) continue;
    void controller.wake().then(awake => { if (awake) controller.post({ topic, payload }); });
  }
}

function _broadcastAll(topic, payload) {
  const keys = new Set(_frames.keys());
  for (const controller of _frameControllers.values()) keys.add(controller.extensionKey);
  for (const extensionKey of keys) _broadcast(extensionKey, topic, payload);
}

// ── MIDI (atmos.midi, SDK 1.10) ──
// Chromium gives Web MIDI only with system-exclusive messages, so frames
// never get it (their permissions policy has no "midi"). This page opens
// MIDI itself, once something listens, and hands the frames here of each
// plugin declaring "midi" what keyboards and controllers send: channel
// messages alone, input only (sdk/midi-filter.mjs). Main grants this page MIDI
// only while a plugin declaring it runs, and only in a window that holds
// a frame of one (the desktop window, its panel's, or the background window
// with its boot frame).
let _midiAccess = null;            // Promise<MIDIAccess | null>
const _midiListeners = new Set();  // "kind:id" of the plugins listening here
const _midiInputs = access => [...access.inputs.values()].map(input => ({
  id: String(input.id ?? '').slice(0, 80), name: String(input.name || 'MIDI input').slice(0, 80),
  manufacturer: String(input.manufacturer || '').slice(0, 80), state: input.state === 'connected' ? 'connected' : 'disconnected',
}));
function _midiOpen() {
  if (_midiAccess) return _midiAccess;
  const asked = navigator.requestMIDIAccess ? navigator.requestMIDIAccess() : Promise.reject(new Error('this Atmos has no Web MIDI'));
  _midiAccess = asked.then(access => {
    const wire = () => {
      for (const input of access.inputs.values()) {
        input.onmidimessage = event => {
          const data = channelMessage(event.data);
          if (!data) return;
          const payload = { data, input: String(input.name || 'MIDI input').slice(0, 80), at: event.timeStamp };
          for (const k of _midiListeners) _broadcast(k, 'midi', payload);
        };
      }
    };
    wire();
    access.onstatechange = () => {
      wire();
      const inputs = _midiInputs(access);
      for (const k of _midiListeners) _broadcast(k, 'midiInputs', inputs);
    };
    return access;
  }).catch(error => {
    console.warn('[extension-frames] MIDI isn\u2019t available:', error.message);
    _midiAccess = null;
    return null;
  });
  return _midiAccess;
}

let _appearanceQueued = false;
function _queueAppearanceBroadcast() {
  if (_appearanceQueued) return;
  _appearanceQueued = true;
  // Once for a burst of changes, on the next frame; a window that isn't drawing (minimised, not yet
  // shown) never has one, so a moment later at most: its frames are right when it shows.
  const send = () => {
    if (!_appearanceQueued) return;
    _appearanceQueued = false;
    _broadcastAll('appearance', _appearance());
  };
  requestAnimationFrame(send);
  setTimeout(send, 100);
}
onAppearanceChange(_queueAppearanceBroadcast);
// In a panel's own window the look comes from the desktop page (pages/look.js), not this
// page's Appearance: its frames hear each change too (the theme, the glass), as the Terminal does.
window.addEventListener('atmos:look-changed', _queueAppearanceBroadcast);
// A developer folder changed (--dev-plugin): take its new permissions
// and reload its frames. Surfaces added or removed need a restart
// (Settings says so).
let _reloads = 0;
window.atmosCore?.onDeveloperChange?.(({ kind, id, restart, extension: fresh }) => {
  const extensionKey = `${kind}:${id}`;
  const current = _framed.get(extensionKey);
  if (current && fresh?.frame) {
    current.manifest = fresh.manifest;
    current.permissions = fresh.permissions;
    current.frame = { ...current.frame, allow: fresh.frame.allow, reach: fresh.frame.reach, commands: fresh.frame.commands || [], slot: fresh.frame.slot || null };
  }
  if (restart) console.warn(`[extensions] ${extensionKey}'s surfaces changed: restart Atmos to apply them`);
  _reloads += 1;
  const reload = ({ iframe }) => {
    const url = new URL(iframe.src);
    url.searchParams.set('reload', String(_reloads));
    if (current?.frame?.allow) iframe.setAttribute('allow', current.frame.allow);
    iframe.src = url.href;
  };
  // Its background frame first, the others once that's a new page: one that reached the old one
  // (atmos.background()) would go on showing what had just ended.
  const frames = [...(_frames.get(extensionKey) || [])];
  const background = frames.find(record => record.type === 'boot');
  const others = frames.filter(record => record !== background);
  if (!background) { others.forEach(reload); return; }
  let waiting = true;
  const rest = () => {
    if (!waiting) return;
    waiting = false;
    for (const record of others) if (record.iframe.isConnected) reload(record);
  };
  background.iframe.addEventListener('load', rest, { once: true });
  setTimeout(rest, 5000);
  reload(background);
});

// Sandboxed plugins approved while Atmos runs (main.js _loadApprovedNow):
// start them now rather than at the next start.
window.atmosCore?.onPluginsLoaded?.(list => {
  // One approved while Atmos runs runs in the desktop window until the next start (main.js _backgroundPlugins).
  if (_awayFromDesktop) return;
  import('./plugin-list.js').then(module => module.forgetInstalledLists()).catch(() => {});
  loadApprovedPlugins(Array.isArray(list) ? list : [])
    .then(count => console.log(`[extension-frames] ${count} approved plugin${count === 1 ? '' : 's'} loaded`))
    .catch(error => console.error('[extension-frames] approved plugins failed to load:', error));
});

// Sandboxed plugins whose approval was just removed (main.js _stopNow).
window.atmosCore?.onPluginsStopped?.((refs, info) => {
  import('./plugin-list.js').then(module => module.forgetInstalledLists()).catch(() => {});
  const count = stopPlugins(Array.isArray(refs) ? refs : [], { reason: info?.reason });
  console.log(`[extension-frames] ${count} plugin${count === 1 ? '' : 's'} stopped`);
});

// A click on a notification a frame showed goes to every frame of its plugin.
window.atmosCore?.onPluginNotificationClick?.((kind, id, tag) => {
  _broadcast(`${kind}:${id}`, 'notificationClick', { tag });
});
window.atmosCore?.onPluginNotificationFocusPanel?.((kind, id) => {
  if (_awayFromDesktop) return;
  const extension = _framed.get(`${kind}:${id}`);
  if (extension) _showPanel(extension);
});
onSemanticColorChange(_queueAppearanceBroadcast);

// A pointer press inside a frame never reaches this document, so Core's
// menus would stay open; close them when focus moves into a frame. A menu
// that frame itself just opened stays: the first right-click into a frame
// moves focus there too, sometimes only after its menu has opened.
window.addEventListener('blur', () => {
  const focused = document.activeElement;
  if (focused?.tagName === 'IFRAME' && openMenuOwner() !== focused) closeOpenMenu();
});

// ── atmos.state: one file per plugin (core/plugins/plugin-state.cjs) ──
// The page keeps the working copy of each plugin's state; changes are
// written to its own file shortly after they happen, and at once as the page
// unloads. Nothing is shared between plugins, so one can't overwrite
// another's settings.
const STATE_WRITE_DELAY_MS = 250;
// The desktop window's alone (the background window's frames reach it through the relay, step 4c).
const _stateApi = _awayFromDesktop ? null : window.atmosCore?.extensionState ?? null;
let _savedStates = {};
const _stateReady = (async () => {
  try { _savedStates = (await _stateApi?.loadAll?.()) || {}; }
  catch (error) { console.warn('[extensions] saved plugin state could not be read:', error.message); }
})();
const _stateTimers = new Map(); // "kind:id" -> timer

function _stateFor(extension) {
  const k = key(extension);
  if (!_states.has(k)) {
    let value;
    if (Object.hasOwn(_savedStates, k)) {
      value = _savedStates[k];
      // Its own file is in use, so the copy the Atmos page's saved blob had
      // (before Atmos 0.12) can go.
      forgetStateNamespaces([extension.id, `${extension.kind}-${extension.id}`]);
    } else {
      // First use since 0.12: take what the Atmos page saved for it (the
      // same namespace id, or kind-qualified after a clash), and write its
      // file. The blob's copy stays until a later start. Not the Location
      // service's: the `location` namespace is the location Atmos kept
      // itself before 0.21, which the service takes over by asking
      // (location-legacy.js), and clears.
      value = k === LOCATION_SERVICE ? {}
        : readSavedNamespace(extension.id) ?? readSavedNamespace(`${extension.kind}-${extension.id}`) ?? {};
      if (!value || typeof value !== 'object' || Array.isArray(value)) value = {};
      _states.set(k, { extension, value });
      _writeState(k, 0);
      return _states.get(k);
    }
    _states.set(k, { extension, value });
  }
  return _states.get(k);
}

// A change stays unsaved until its write succeeds: a failed one is tried
// again, after 5 s and then less often (one that's always refused, at most
// every 5 minutes), and at the latest as the page goes; never forgotten.
const STATE_RETRY_MS = 5000;
const STATE_RETRY_MAX_MS = 5 * 60_000;
const _stateUnsaved = new Set();
const _stateFailures = new Map(); // "kind:id" -> writes failed in a row
const _retryDelay = k => Math.min(STATE_RETRY_MS * 2 ** (_stateFailures.get(k) || 0), STATE_RETRY_MAX_MS);
function _stateFailed(k) {
  const delay = _retryDelay(k);
  _stateFailures.set(k, (_stateFailures.get(k) || 0) + 1);
  if (!_stateTimers.has(k)) _writeState(k, delay);
}

function _writeState(k, delay = STATE_WRITE_DELAY_MS) {
  _stateUnsaved.add(k);
  clearTimeout(_stateTimers.get(k));
  _stateTimers.set(k, setTimeout(() => {
    _stateTimers.delete(k);
    const record = _states.get(k);
    if (!record || !_stateApi) return;
    _stateApi.save(record.extension.kind, record.extension.id, record.value).then(() => {
      _stateFailures.delete(k);
      // A change made meanwhile has a write of its own on the way.
      if (!_stateTimers.has(k)) _stateUnsaved.delete(k);
    }, error => {
      console.warn(`[extensions] ${k}'s state could not be saved; trying again in ${Math.round(_retryDelay(k) / 1000)} s:`, error.message);
      _stateFailed(k);
    });
  }, delay));
}

/** Write a plugin's state now, if a change is unsaved; resolves once it's on disk. */
async function _saveStateNow(k) {
  if (!_stateUnsaved.has(k)) return;
  clearTimeout(_stateTimers.get(k));
  _stateTimers.delete(k);
  const record = _states.get(k);
  if (!record || !_stateApi) return;
  try {
    await _stateApi.save(record.extension.kind, record.extension.id, record.value);
    _stateFailures.delete(k);
    if (!_stateTimers.has(k)) _stateUnsaved.delete(k);
  } catch (error) {
    _stateFailed(k);
    throw error;
  }
}

/** Write what is still unsaved, synchronously (the page is going away). */
function _flushStates() {
  for (const timer of _stateTimers.values()) clearTimeout(timer);
  _stateTimers.clear();
  for (const k of [..._stateUnsaved]) {
    const record = _states.get(k);
    if (record && _stateApi && _stateApi.saveSync(record.extension.kind, record.extension.id, record.value) !== false) _stateUnsaved.delete(k);
  }
}
window.addEventListener('pagehide', _flushStates);
window.addEventListener('beforeunload', _flushStates);

function _replaceState(extension, value, from, tag = null) {
  const record = _stateFor(extension), before = record.value;
  record.value = structuredClone(value);
  _writeState(key(extension));
  _broadcast(key(extension), 'state', structuredClone(record.value), from);
  // Its frames in the other windows hear it too (the main process tells only
  // those that speak for it; `tag`: the change was one of theirs, so not its sender).
  if (_inShellDesktop) relayPush('state', { ref: key(extension), value: _plainCopy(record.value), tag });
  _configChanged(key(extension), before);
}

// ── What plugins share of their config ("exports.config", atmos.config) ──
// A plugin's shared values are some of its atmos.state, which the window that
// keeps every plugin's state gives out: the plugin itself need not run.
const _configWatchers = new Map(); // "reader target" -> Set(fn), for the frames here
/** What `reader` may see of `target`'s state (as the main process worked out: its "reach"), or null: not here, or off. */
function _configOf(target, reader, value = undefined) {
  const names = _framed.get(reader)?.frame?.reach?.[target]?.config || [], extension = _framed.get(target);
  if (!extension || !names.length || _stopped.has(target) || _incompatible.has(target)) return null;
  const state = value ?? _stateFor(extension).value;
  return _plainCopy(Object.fromEntries(names.filter(name => Object.hasOwn(state, name)).map(name => [name, state[name]])));
}
function _tellConfig(target, reader, value) {
  for (const fn of [..._configWatchers.get(`${reader} ${target}`) || []]) {
    try { fn(structuredClone(value)); } catch (error) { console.error('[extension-frames] config listener failed:', error); }
  }
}
/** `target`'s state changed from `before` (null: it stopped): each plugin that reads something of it is told, if that changed. */
function _configChanged(target, before) {
  if (_awayFromDesktop) return;
  for (const [reader, extension] of _framed) {
    if (reader === target || !extension.frame?.reach?.[target]?.config?.length) continue;
    const value = _configOf(target, reader);
    if (before && JSON.stringify(value) === JSON.stringify(_configOf(target, reader, before))) continue;
    _tellConfig(target, reader, value);
    if (_inShellDesktop) relayPush('config', { ref: target, to: reader, value });
  }
  if (target === LOCATION_SERVICE) void _location.changed();
}
if (_awayFromDesktop) onPush('config', ({ ref, to, value } = {}) => _tellConfig(ref, to, value ?? null));

// The same limit as the bridge's (plugin-bridge.js checkSize): a change from the other window is checked here.
const MAX_STATE_CHARS = 1024 * 1024;
function _checkStateSize(value) {
  if (JSON.stringify(value).length > MAX_STATE_CHARS) throw new RangeError('state is larger than 1 MB');
  return value;
}

// The background window's state calls (step 4c): the desktop window keeps
// every plugin's state; a change made here comes back as a push, which
// this window's frames hear (but the one that made it).
const _stateTags = new Map(); // tag -> the bridge whose change it was
let _nextTag = 1;
function _tagFor(from) {
  if (!from) return null;
  const tag = `t${_nextTag++}`;
  _stateTags.set(tag, from);
  setTimeout(() => _stateTags.delete(tag), 60000);
  return tag;
}
const _relayedState = {
  get: extension => relayRequest('state', key(extension), key(extension), { op: 'get' }),
  set: (extension, value, from) => relayRequest('state', key(extension), key(extension), { op: 'set', value: _plainCopy(value), tag: _tagFor(from) }),
  // Merged in the desktop window, in one step there (which checks its size).
  update: (extension, patch, from) => relayRequest('state', key(extension), key(extension), { op: 'update', patch: _plainCopy(patch), tag: _tagFor(from) }),
};
if (_awayFromDesktop) {
  onPush('state', ({ ref, value, tag } = {}) => {
    const except = tag ? _stateTags.get(tag) : null;
    if (tag) _stateTags.delete(tag);
    _broadcast(ref, 'state', value, except);
  });
}

// A plugin's events (atmos.events) reach its frames in the other window
// too: told there as plain data; one that isn't (a Blob) stays in its window.
function _emitEvent(name, payload) {
  emit(name, payload);
  if (!_relayed) return;
  // The main process tells only the windows that speak for its owner.
  const plainPayload = _plainCopy(payload);
  if (plainPayload === undefined) return;
  relayPush('event', { name, payload: plainPayload });
}
if (_relayed) onPush('event', message => { if (typeof message?.name === 'string') emit(message.name, message.payload); });

const _deps = {
  state: _awayFromDesktop ? _relayedState : {
    async get(extension) {
      await _stateReady;
      return structuredClone(_stateFor(extension).value);
    },
    async set(extension, value, from) {
      await _stateReady;
      _replaceState(extension, value, from);
    },
    // Merged here, in one step, so two frames' updates can't undo each other.
    async update(extension, patch, from, check = value => value) {
      await _stateReady;
      _replaceState(extension, check({ ..._stateFor(extension).value, ...patch }), from);
    },
  },
  events: { emit: _emitEvent, on },
  config: {
    async get(target, reader) {
      if (_awayFromDesktop) return relayRequest('config', reader, target, null);
      await _registeredNow;
      await _stateReady;
      return _configOf(target, reader);
    },
    subscribe(target, reader, fn) {
      const k = `${reader} ${target}`;
      if (!_configWatchers.has(k)) _configWatchers.set(k, new Set());
      _configWatchers.get(k).add(fn);
      return () => { const all = _configWatchers.get(k); all?.delete(fn); if (!all?.size) _configWatchers.delete(k); };
    },
  },
  appearance: _appearance,
  appFontData: _appFontData,
  // `owner` is the calling plugin ("plugin:<id>"): the image it sets is
  // recorded as its own, so Atmos keeps what it replaced and only it (or
  // the user, in Settings) can put that back.
  // In a window other than the desktop (an app's own: Matrix Chat's "set
  // as wallpaper"), the image goes to the desktop window's Wallpaper
  // service through the relay, as bytes (a Blob can't go between windows).
  wallpaper: {
    async set(file, owner) {
      if (_awayFromDesktop) {
        if (file.size > WALLPAPER_RELAY_BYTES) throw new Error('an image set as the wallpaper from here is 20 MB at most');
        const bytes = new Uint8Array(await file.arrayBuffer());
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        await relayRequest('hub', owner, 'hub:wallpaper', { op: 'set', args: { name: String(file.name || 'wallpaper').slice(0, 200), type: file.type, data: btoa(text) } });
        return;
      }
      const wallpaper = await _whenCapability('visual.wallpaper', 'Wallpaper');
      if (!wallpaper?.setWallpaperFor) throw new Error('the Wallpaper service is not running');
      const named = file instanceof File ? file : new File([file], 'wallpaper', { type: file.type });
      await wallpaper.setWallpaperFor(owner, _displayName(owner), named);
    },
    async restore(owner) {
      if (_awayFromDesktop) return relayRequest('hub', owner, 'hub:wallpaper', { op: 'restore', args: null });
      const wallpaper = await _whenCapability('visual.wallpaper', 'Wallpaper');
      return wallpaper.restorePrevious(owner);
    },
    get: owner => (_awayFromDesktop ? relayRequest('hub', owner, 'hub:wallpaper', { op: 'get', args: null }) : _wallpaperSummary(owner)),
    /** Calls fn with the summary now and whenever the image or mode changes. */
    subscribe(fn, owner) {
      // Another window: read again each time the desktop window says it changed.
      if (_awayFromDesktop) {
        let alive = true;
        let reading = 0;
        const read = () => {
          const mine = ++reading;
          relayRequest('hub', owner, 'hub:wallpaper', { op: 'get', args: null })
            .then(summary => { if (alive && mine === reading) fn(summary); }, () => {});
        };
        const off = onPush('hub:wallpaper', read);
        read();
        return () => { alive = false; off(); };
      }
      let last = '';
      let alive = true;
      const follow = wallpaper => wallpaper.subscribe(state => {
        const signature = `${state.mode}|${state.opacity}|${state.image}|${state.setBy === owner && !!state.previous}`;
        if (signature === last) return;
        last = signature;
        _wallpaperSummary(owner).then(summary => { if (alive && signature === last) fn(summary); });
      });
      const wallpaper = getCapability('visual.wallpaper');
      if (wallpaper?.subscribe) {
        const off = follow(wallpaper);
        return () => { alive = false; off?.(); };
      }
      // Asked before the Wallpaper service's boot hook ran (a frame's first calls can come a moment early, as
      // _whenCapability says): followed once it's there (18 Nov: it was never followed, the frame told nothing).
      let off = null;
      const stopWaiting = onCapabilityChange('visual.wallpaper', value => {
        if (!value?.subscribe || off || !alive) return;
        queueMicrotask(() => stopWaiting());
        off = follow(value);
      }, { immediate: false });
      return () => { alive = false; stopWaiting(); off?.(); };
    },
  },
  // Stamped with the calling plugin, which the main process checks
  // again, and its frame ({ caller, frame }); then that the frame went.
  invokeMain: (stamp, kind, id, channel, ...args) => window.atmosCore.invokePluginAs(stamp, kind, id, channel, ...args),
  frameClosed: frame => window.atmosCore.frameClosed?.(frame),
  // A frame whose entry file didn't load: an update that can't start falls back (R4).
  frameLoadFailed: (extension, type, message) => {
    const reason = `its ${type === 'boot' ? 'background' : type} frame failed to load${message ? ` (${message})` : ''}`;
    window.atmosCore?.extensionManager?.frameFailed?.(extension.kind, extension.id, reason)?.catch?.(() => {});
  },
  onMain: (kind, id, channel, fn) => window.atmos.extensionOn(kind, id, channel, fn),
  services: _services,
  awaitService: _awaitService,
  libraryBase: id => _libraryBases.get(id) || null,
  closeMenus: () => closeOpenMenu(),
  // atmos.fetch(): made by the main process for the frame (the bridge has
  // checked the host; the main process checks everything again). _mountFrame
  // keeps the frame awake while one is pending.
  fetch: (caller, requestId, request) => window.atmosCore.extensionFetch(caller, requestId, request),
  fetchAbort: (caller, requestId) => window.atmosCore.abortPluginFetch?.(caller, requestId),
  // atmos.location: the place the Location service keeps (location-hub.js); the bridge checks who may read it.
  location: {
    get: caller => _location.get(caller),
    /** Calls fn with the location whenever it changes. Returns the unsubscribe. */
    subscribe: fn => _location.subscribe(fn),
    /** Location 1.0.3 and older said it here; it's read from what they keep. */
    publish() {},
    /** The location Atmos kept before 0.21 (location-legacy.js): the desktop window's. */
    takeEarlier: () => (_inBackground ? relayRequest('state', LOCATION_SERVICE, LOCATION_SERVICE, { op: 'take-earlier' }) : takeEarlierLocation()),
    /**
     * The service has saved it: Atmos's copy goes, once the service's state
     * is on disk (a crash in between would otherwise lose both).
     */
    async forgetEarlier() {
      if (_inBackground) { await relayRequest('state', LOCATION_SERVICE, LOCATION_SERVICE, { op: 'forget-earlier' }); return; }
      await _saveStateNow(LOCATION_SERVICE);
      forgetEarlierLocation();
    },
    /**
     * Its Detect button was pressed: the service's frame may use the
     * browser's location for a moment (location-gate.cjs). Only after a
     * real click in its frame, which the main process saw land there.
     */
    async allowDetect() {
      if (_awayFromDesktop || !(await _clickedJustNow(LOCATION_SERVICE))) throw new Error('Detect works from a click on its button');
      return (await window.atmosCore?.allowLocationDetect?.()) === true;
    },
  },
  readLegacyIndexedDB: _readLegacyIndexedDB,
  deleteLegacyIndexedDB: _deleteLegacyIndexedDB,
  readLegacyState: namespace => readSavedNamespace(namespace),
  readLegacyLocalStorage(keys) {
    const out = {};
    for (const name of keys) {
      try {
        if (name.endsWith('*')) {
          const prefix = name.slice(0, -1);
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key?.startsWith(prefix)) out[key] = localStorage.getItem(key);
          }
        } else {
          out[name] = localStorage.getItem(name);
        }
      } catch { if (!name.endsWith('*')) out[name] = null; }
    }
    return out;
  },
};

// The Location service (services/location): the place in its atmos.state, which
// the desktop window keeps, goes to readers from there; nothing of it runs. The
// other windows' frames ask through the relay.
const LOCATION_SERVICE = 'service:location';
const _locationRunning = () => _framed.get(LOCATION_SERVICE)?.access !== undefined && _framed.get(LOCATION_SERVICE).access !== 'sandboxed'
  && !_stopped.has(LOCATION_SERVICE) && !_incompatible.has(LOCATION_SERVICE);
const _location = _awayFromDesktop
  ? createLocationClient({ request: relayRequest, onPush })
  : createLocationHub({
    async read() {
      await _registeredNow;
      await _stateReady;
      return _locationRunning() ? _stateFor(_framed.get(LOCATION_SERVICE)).value.location : null;
    },
  });
if (_inShellDesktop) _location.subscribe(value => relayPush('hub:location', value));

/**
 * What a frame may know about the wallpaper: its mode and a small copy of
 * the image (the page's own blob: URL means nothing inside a frame).
 */
async function _wallpaperSummary(owner = null) {
  const wallpaper = getCapability('visual.wallpaper');
  if (!wallpaper) return null;
  const state = wallpaper.getState();
  return {
    mode: state.mode,
    opacity: state.opacity,
    thumbnail: await wallpaper.getThumbnail?.(320) ?? null,
    // This plugin set the image showing, and Atmos kept the one before.
    canRestore: owner !== null && state.setBy === owner && !!state.previous,
  };
}

/**
 * Whose a command is, as the command bar says: the name cleaned of
 * characters that don't show (a blank name is its id in words). A community
 * plugin's is marked as one beside it (its source's `community`; the
 * bar draws Core's mark, Q22), so none passes for Atmos or another.
 */
function _commandLabel(ref) {
  const clean = _displayName(ref).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const id = String(ref).split(':')[1] || String(ref);
  return clean || id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

const USED_RECENTLY_MS = 5000;
/**
 * Whether you just clicked in this extension: the Atmos window's last
 * mouse-button press, as Chromium reported it to the main process (a frame
 * can't make one up, as it can take the focus), was on one of its frames a
 * moment ago.
 */
async function _clickedJustNow(ref) {
  // Nothing is clicked in the hidden window; a panel's window has no Location of its own.
  if (_awayFromDesktop) return false;
  const press = await window.atmosCore?.lastClick?.().catch(() => null);
  if (!press || !(press.ago >= 0 && press.ago < USED_RECENTLY_MS)) return false;
  // In the window it was in: Atmos's, or one of its page's own (Settings', 7b).
  const hit = (press.surface ? surfaceDocument(press.surface) : document)?.elementFromPoint(press.x, press.y);
  return hit instanceof HTMLIFrameElement && [...(_frames.get(ref) || [])].some(record => record.iframe === hit);
}

/** What Settings calls a plugin ("plugin:<id>"): its displayName, else its id in words. */
function _displayName(ref) {
  const extension = _framed.get(ref);
  const declared = extension?.manifest?.displayName;
  if (typeof declared === 'string' && declared.trim()) return declared.trim();
  const id = String(ref).split(':')[1] || String(ref);
  return id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/**
 * A system service's capability, waiting for it to start if need be. Frames
 * are created before Core runs its boot hooks (which start Audio and
 * Wallpaper), so a frame's first call can arrive a moment early; it waits
 * rather than failing. Rejects after `timeout` ms with "the X service is
 * not running".
 */
function _whenCapability(name, label, timeout = 10000) {
  const now = getCapability(name);
  if (now) return Promise.resolve(now);
  return new Promise((resolve, reject) => {
    let off = () => {};
    const timer = setTimeout(() => { off(); reject(new Error(`the ${label} service is not running`)); }, timeout);
    off = onCapabilityChange(name, value => {
      if (!value) return;
      clearTimeout(timer);
      queueMicrotask(() => off());
      resolve(value);
    }, { immediate: false });
  });
}

/** Every record of every store in one of the Atmos page's own databases. */
/** Whether a record key matches one of `patterns` (exact, or "prefix*"). */
function _keyMatches(key, patterns) {
  if (typeof key !== 'string') return false;
  return patterns.some(pattern => pattern.endsWith('*') ? key.startsWith(pattern.slice(0, -1)) : key === pattern);
}

/** Every record (or, with `keys`, the matching records) of every store in one of the Atmos page's own databases. */
async function _readLegacyIndexedDB(name, keys = null) {
  const known = await indexedDB.databases?.() ?? [];
  if (!known.some(db => db.name === name)) return null; // never opened: don't create it
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const stores = {};
    for (const storeName of db.objectStoreNames) {
      stores[storeName] = await new Promise((resolve, reject) => {
        const records = [];
        const cursor = db.transaction(storeName, 'readonly').objectStore(storeName).openCursor();
        cursor.onsuccess = () => {
          const current = cursor.result;
          if (!current) { resolve(records); return; }
          if (!keys || _keyMatches(current.key, keys)) records.push([current.key, current.value]);
          current.continue();
        };
        cursor.onerror = () => reject(cursor.error);
      });
    }
    return { version: db.version, stores };
  } finally {
    db.close();
  }
}

/** Delete the Atmos page's own databases whose names match `patterns` (exact or "prefix*"). Resolves the names deleted. */
async function _deleteLegacyIndexedDB(patterns) {
  const known = await indexedDB.databases?.() ?? [];
  const names = known.map(db => db.name).filter(name => _keyMatches(name, patterns));
  for (const name of names) {
    await new Promise(resolve => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
  }
  return names;
}

/**
 * Whether a frame has the keyboard: it's its page's focus, and its window
 * has the keyboard. A frame stays its page's activeElement after its window
 * loses the keyboard (to another window, or another app).
 */
const _hasKeyboard = iframe => iframe.ownerDocument.activeElement === iframe && iframe.ownerDocument.hasFocus();

/**
 * What the main process is told of a frame that asks to do something only
 * just after you used it (open a link, a save dialog): whether it has the
 * keyboard, which window it's in, whose clicks and keys count (this page's
 * own, null, or one of its child windows, 'settings':
 * surface-window.js, which has input of its own), and its box in that
 * window, where the click must have been (a frame that took the keyboard
 * after a click elsewhere wasn't clicked).
 */
function _askingFrom(iframe) {
  const doc = iframe.ownerDocument;
  const surface = doc === document ? null : ['settings'].find(kind => surfaceDocument(kind) === doc) || 'unknown';
  const box = iframe.getBoundingClientRect();
  return { focused: _hasKeyboard(iframe), surface, rect: { x: box.x, y: box.y, width: box.width, height: box.height } };
}

/**
 * Write the clipboard as `view`, the window a frame is in: this page's, or
 * one of its child windows (Settings'), which has the
 * keyboard and the click there, so this page's own would be refused
 * ("Document is not focused"). Text, a PNG, or both.
 */
function _writeClipboard(view, { text, image }) {
  if (!view) return Promise.reject(new Error('the frame went away'));
  if (!image) return view.navigator.clipboard.writeText(text);
  const parts = { 'image/png': image };
  if (text != null) parts['text/plain'] = new view.Blob([text], { type: 'text/plain' });
  return view.navigator.clipboard.write([new view.ClipboardItem(parts)]);
}

function _dispatchKey(init) {
  document.dispatchEvent(new KeyboardEvent('keydown', {
    key: String(init?.key ?? ''), code: String(init?.code ?? ''),
    ctrlKey: !!init?.ctrlKey, shiftKey: !!init?.shiftKey, altKey: !!init?.altKey, metaKey: !!init?.metaKey,
    bubbles: true, cancelable: true,
  }));
}

/**
 * Create one frame for a surface of a plugin inside `container`.
 * Returns { element, ready, dispose }.
 */
function _mountFrame(extension, surface, container, { presentation = null, hidden = false } = {}, controller = null) {
  const { origin, base, allow } = extension.frame;
  const iframe = document.createElement('iframe');
  iframe.className = `atmos-extension-frame atmos-extension-frame-${surface.type}`;
  iframe.setAttribute('sandbox', extension.access === 'sandboxed' ? SANDBOXED_FRAME : FULL_ACCESS_FRAME);
  iframe.setAttribute('allow', allow);
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.title = `${surface.label || extension.id}`;
  iframe.dataset.extension = key(extension);
  if (hidden) iframe.setAttribute('aria-hidden', 'true');
  iframe.src = `${origin}/__atmos/frame.html?ext=${encodeURIComponent(key(extension))}&surface=${surface.type}`;

  const record = {
    iframe, bridge: null, port: null, presentation,
    // For the command bar (command-bar.js): what kind of surface it is and
    // where, the commands it handles and its panel's bottom bar.
    type: surface.type, container, extensionKey: key(extension),
    commands: new Map(), // name -> { suggests }
    bar: null,           // { x, y, width, height } in the frame's pixels
    sleepKey: controller?.sleepKey ?? null,
  };
  let resolveReady;
  const ready = new Promise(resolve => { resolveReady = resolve; });

  const deps = {
    ..._deps,
    // A service another plugin exposed, here or (step 4c) in the other window, called as this plugin.
    awaitService: target => _serviceFor(target, key(extension)),
    // Atmos's page's saved blob is the desktop window's.
    readLegacyState: namespace => (_awayFromDesktop
      ? relayRequest('state', key(extension), key(extension), { op: 'legacy', namespace: String(namespace) })
      : readSavedNamespace(namespace)),
    // atmos.panel.show(): not while this frame runs a command "here" (Alt+Enter).
    // From the background window, the desktop window shows it (its panel is there).
    showPanel: target => {
      // A panel's own window: it's showing (its window to the front is the
      // main process's to do, on a click). An app's engine there (Atmos
      // Browser's, its window maybe hidden): the desktop window shows it, as
      // from the background window (it isn't while a command runs "here").
      // A slot's small panel isn't it: the desktop window shows it.
      if (_inPanelWindow && surface.type !== 'popup' && !(surface.type === 'boot' && key(target) === key(extension))) return key(target) === key(extension);
      if (!_inBackground && !_inPanelWindow) return _showPanel(target, record);
      if (!target?.frame?.contributions?.some(item => item.surface === 'panel')) return false;
      void relayRequest('panel', key(target), key(target), { op: 'show' }).catch(error => console.warn(`[extension-frames] ${key(target)}'s panel:`, error.message));
      return true;
    },
    // Only a frame the user is typing in may drive Atmos's UI, and only with
    // keys a handler here takes (keymap.mjs): a frame's script can make keys
    // up. A full screen from F11 is the main process's to check as well
    // (panel-window-host.cjs control).
    dispatchKey(init) {
      if (_hasKeyboard(iframe) && takenFromFrames(init, _globalKeyCodes)) _dispatchKey(init);
    },
    openMenu(x, y, items, onChange) {
      if (surface.type === 'boot') return Promise.reject(new Error('background frames cannot open menus'));
      const rect = iframe.getBoundingClientRect();
      controller?.setBusy('menu', true);
      return new Promise(resolve => {
        // The menu closes before a row's run() is called, so a dismissal is
        // only settled after any click has had its chance to be recorded.
        // Resolves with the plain row chosen, the last control change, or null.
        let chosen = null;
        openMenu(rect.left + x, rect.top + y, items.map(item => toCoreMenuItem(item, {
          choose: (id = item.id) => { chosen = id; },
          change: value => {
            chosen = { id: item.id, value };
            onChange?.(chosen);
          },
        })), {
          owner: iframe, doc: iframe.ownerDocument,
          onClose: () => setTimeout(() => {
            controller?.setBusy('menu', false);
            resolve(chosen);
          }),
        });
      });
    },
    closeOwnMenu() {
      if (openMenuOwner() === iframe) closeOpenMenu();
    },
    // The clipboard for a choice in this frame's menu (the bridge checks it
    // was one, just now): only while the window the frame and its menu are
    // in had your click or key in the last 5 s (Chromium's activation, which
    // no frame's script can make), and written as that window.
    userActive: () => iframe.ownerDocument.defaultView?.navigator.userActivation?.isActive === true,
    clipboardWrite: data => _writeClipboard(iframe.ownerDocument.defaultView, data),
    // Just after you ran one of its commands (plugin-bridge.js commandCopyAllowed): text, by the main process.
    commandClipboardWrite: text => window.atmosCore?.commandCopy?.(text) ?? Promise.reject(new Error('the clipboard isn’t available here')),
    // atmos.midi: what MIDI devices play, channel messages only (the bridge has checked "midi").
    midi: {
      async listen() { _midiListeners.add(key(extension)); return !!(await _midiOpen()); },
      async inputs() { const access = await _midiOpen(); return access ? _midiInputs(access) : []; },
    },
    // rev/ commands this frame runs, and its panel's bottom bar (the
    // bridge has checked the names against the manifest).
    commands: {
      handle(name, meta) {
        record.commands.set(name, { suggests: meta?.suggests === true });
        // The bar may have said "Open X…" before this frame got here: it asks again.
        window.dispatchEvent(new CustomEvent('atmos:command-bar-refresh', { detail: { extension: key(extension) } }));
      },
      unhandle(name) { record.commands.delete(name); },
      setBar() {}, // the launcher has a place of its own (its window, or the taskbar)
      open(text, options, follow = false) {
        if (follow) {
          // Keys typed in this frame's field before the bar had the keyboard
          // (atmos.commands.field): the bar takes them only if it opened from
          // here a moment ago (command-bar.js).
          const detail = { text, from: iframe, accepted: false };
          window.dispatchEvent(new CustomEvent('atmos:command-bar-follow', { detail }));
          if (!detail.accepted) throw new Error('the launcher isn\u2019t taking text from this frame now');
          return;
        }
        // Typing in this frame, not a frame working on its own: it has the
        // keyboard, and the user just did something (Chromium passes a
        // frame's user activation up to this page).
        if (iframe.ownerDocument.activeElement !== iframe) throw new Error('only the frame you\u2019re typing in can open the launcher');
        if (navigator.userActivation && !navigator.userActivation.isActive) throw new Error('the launcher opens as you type, not on its own');
        window.dispatchEvent(new CustomEvent('atmos:command-bar-open', { detail: { text, options, from: iframe, extension: key(extension) } }));
      },
      refresh() { window.dispatchEvent(new CustomEvent('atmos:command-bar-refresh', { detail: { extension: key(extension) } })); },
    },
    // atmos.nowPlaying: the main process reads the players and checks "nowPlaying" again.
    nowPlaying: (op, id, value) => window.atmosCore?.nowPlaying?.ask(extension.kind, extension.id, op, id, value),
    // Its slot on the taskbar: the main process keeps and passes on what it shows.
    saySlot: value => window.atmosCore?.taskbar?.saySlot?.(extension.kind, extension.id, value),
    notify(options) {
      if (!window.atmosCore?.showPluginNotification) return Promise.resolve(false);
      return window.atmosCore.showPluginNotification(extension.kind, extension.id, options);
    },
    notificationClickListening: listening => window.atmosCore?.notificationListening?.(extension.kind, extension.id, listening === true),
    // A link it asks Atmos to open. Whether this frame has the keyboard
    // (where your last click or key went) is what lets a sandboxed one open
    // without asking; main.js checks the timing, in this frame's window.
    openLink(url) {
      if (!window.atmosCore?.openPluginLink) return Promise.resolve(false);
      return window.atmosCore.openPluginLink(extension.kind, extension.id, url, _askingFrom(iframe));
    },
    // atmos.files.save (SDK 1.10): Atmos's save dialog, only while this frame has the keyboard (main.js checks the click's timing, in its window).
    saveFile(options) {
      if (!window.atmosCore?.savePluginFile) return Promise.resolve({ refused: 'saving files isn\u2019t available here' });
      return window.atmosCore.savePluginFile(extension.kind, extension.id, options, _askingFrom(iframe));
    },
    // Its bytes, as the bridge sends them: their size (a number) first, which
    // main.js checks with the token; then the bytes (plugin-saves.cjs).
    writeFile(token, data) {
      if (!window.atmosCore?.writePluginFile) return Promise.resolve({ refused: 'saving files isn\u2019t available here' });
      return window.atmosCore.writePluginFile(extension.kind, extension.id, token, data);
    },
    // atmos.files.open (SDK 1.20): the system's open dialog, after a click or key in this frame, as a save.
    openFile(options) {
      if (!window.atmosCore?.openPluginFile) return Promise.resolve({ refused: 'opening files isn\u2019t available here' });
      return window.atmosCore.openPluginFile(extension.kind, extension.id, options, _askingFrom(iframe));
    },
    // atmos.folders (SDK 1.20): picking one needs a click or key in this frame; the rest, a path in a folder it was given.
    folders: {
      pick() {
        if (!window.atmosCore?.extensionFolders) return Promise.resolve({ refused: 'folders aren\u2019t available here' });
        return window.atmosCore.extensionFolders(extension.kind, extension.id, 'pick', [], _askingFrom(iframe));
      },
      call(op, ...args) {
        if (!window.atmosCore?.extensionFolders) return Promise.resolve({ refused: 'folders aren\u2019t available here' });
        return window.atmosCore.extensionFolders(extension.kind, extension.id, op, args, null);
      },
    },
    resize(height) {
      if (surface.type === 'settings') iframe.style.height = `${height}px`;
      if (surface.type === 'popup') surface.onSize?.(height);
    },
    // A panel declaring "glass": the frame says where its surfaces are and
    // Core draws the frosted material there, under the frame (a frame's own
    // backdrop-filter can't reach the wallpaper behind it).
    setGlass(regions) {
      if (!glassLayer) throw new Error('only panels declaring "glass" have Core-drawn glass');
      _paintGlass(glassLayer, regions);
    },
    // A panel that is its window's title bar: where its top row is empty,
    // the window is dragged by (and maximised on a double-click). In the
    // frame's pixels, kept to the row Core's buttons stand in.
    setDragRegions(regions) {
      if (surface.type !== 'panel' || !_windowControls || !_dragRegionsTo) throw new Error('only a panel that is its window\'s title bar has drag regions');
      const frame = iframe.getBoundingClientRect();
      _dragRegionsTo(regions.map(region => {
        const y = Math.max(0, region.y), bottom = Math.min(_windowControls.height, region.y + region.height);
        return { x: frame.left + region.x, y: frame.top + y, width: region.width, height: bottom - y };
      }).filter(region => region.width > 0 && region.height > 0));
    },
    closeWindow() {
      if (surface.type !== 'panel' || !_closeWindow) throw new Error('this panel has no window of its own');
      _closeWindow();
    },
    // Web pages (Atmos Browser), for a plugin with full access declaring "web"
    // (the bridge checks both again): the side in this page of the engine it brings (web-seat.cjs).
    // A download started through it keeps the frame awake while it is pending.
    web: (() => {
      if (extension.access === 'sandboxed' || extension.permissions?.web !== true || !_webFor) return null;
      const web = _webFor(extension, iframe, surface.type) ?? null;
      if (!web || typeof web.do !== 'function') return web;
      const wrapped = Object.assign(Object.create(Object.getPrototypeOf(web)), web);
      let downloads = 0;
      wrapped.do = (tabId, name, ...args) => {
        if (name !== 'download') return web.do(tabId, name, ...args);
        const reason = `download:${++downloads}`;
        controller?.setBusy(reason, true);
        return Promise.resolve(web.do(tabId, name, ...args)).finally(() => controller?.setBusy(reason, false));
      };
      return wrapped;
    })(),
    frameBusy: (reason, busy) => controller?.setBusy(reason, busy),
    // While a request is pending its frame stays awake.
    fetch: (caller, requestId, request) => {
      const reason = `fetch:${requestId}`;
      controller?.setBusy(reason, true);
      return Promise.resolve(_deps.fetch(caller, requestId, request)).finally(() => controller?.setBusy(reason, false));
    },
  };

  let glassLayer = null;
  if (surface.type === 'panel' && surface.glass) {
    glassLayer = document.createElement('div');
    glassLayer.className = 'atmos-frame-glass-layer';
    glassLayer.setAttribute('aria-hidden', 'true');
    container.classList.add('atmos-frame-glass-host');
    container.appendChild(glassLayer);
  }

  let answered = null; // the document last given a port (atmos-sdk.js __connect)
  function onMessage(event) {
    if (event.source !== iframe.contentWindow || event.origin !== origin || event.data?.type !== 'atmos:frame-ready') return;
    // The same document again, before it heard the answer: answered once.
    if (event.data.id && event.data.id === answered) return;
    answered = event.data.id ?? null;
    // A (re)loaded document gets a fresh port; the previous one is dropped,
    // with the commands it handled and the bar it declared.
    record.bridge?.dispose();
    record.port?.close();
    record.commands.clear();
    const channel = new MessageChannel();
    record.port = channel.port1;
    record.bridge = createPluginBridge({
      extension,
      surface: { type: surface.type, glass: surface.type === 'panel' && !!surface.glass },
      post: message => channel.port1.postMessage(message),
      deps,
    });
    if (controller?.surfaceType === 'boot') controller.touch();
    channel.port1.onmessage = messageEvent => {
      if (controller?.surfaceType === 'boot') controller.touch();
      record.bridge.receive(messageEvent.data);
    };
    // From its parent window, as its SDK requires: this page's, or one of this page's child windows (surface-window.js).
    const parentWindow = iframe.ownerDocument.defaultView;
    const post = parentWindow && parentWindow !== window && typeof parentWindow.__atmosPostToFrame === 'function'
      ? (message, target, ports) => parentWindow.__atmosPostToFrame(iframe.contentWindow, message, target, ports)
      : (message, target, ports) => iframe.contentWindow.postMessage(message, target, ports);
    post({
      type: 'atmos:connect',
      init: {
        sdkVersion: SDK_VERSION,
        // standIn: a developer folder the user let run in place of this
        // plugin's signed copy (21 October 2026), for a "DEV" badge.
        extension: { id: extension.id, kind: extension.kind, access: extension.access, version: extension.version || null, standIn: !!extension.standIn },
        surface: {
          type: surface.type, id: surface.id, presentation: record.presentation,
          glass: surface.type === 'panel' && !!surface.glass,
          // Atmos's window header over the top of the panel: there's none any more (25 Dec), kept for the SDK's contract.
          titlebar: false,
          // The panel is the window's title bar (Atmos Browser's window): Core's buttons over its top right.
          ...(surface.type === 'popup' ? { captured: surface.captured === true } : {}),
          ...(surface.type === 'panel' && _windowControls ? { windowControls: { ..._windowControls } } : {}),
        },
        entry: `${base}${surface.entry}`,
        appearance: _appearance(),
        // Atmos's own keys (keymap.mjs), which the SDK takes before the
        // plugin's code sees them, even while typing; and the keys a
        // plugin's background frame declared ("keys": ["Space"]), which
        // it hands over outside fields and buttons unless the frame took
        // the key itself (never both).
        atmosKeys: atmosKeysForFrames(),
        globalKeys: [..._globalKeyCodes],
        // The shortcuts to show, as Settings → Keyboard & Mouse lists them (SDK 1.8
        // atmos.shortcuts): labels and keys as text, read only, the same for
        // every plugin.
        shortcuts: shortcutsForFrames(),
      },
    }, origin, [channel.port2]);
    resolveReady(true);
  }
  // Its messages come to this window, also from a frame in one of this page's
  // own child windows (Settings': surface-window.js passes
  // them on).
  window.addEventListener('message', onMessage);

  // A panel's own blur and opacity (Settings → Appearance → Individual
  // Panels) are set on Core's panel element; pass them on to the frame. In
  // a panel's own window that window paints the panel's material once
  // (panel.css .panel-body, at the panel's opacity and blur, as Atmos
  // Browser shows): the frame is told none, so a layer it paints with them
  // (Finance's chart surfaces) isn't a second one. Nor is a
  // backdrop filter (`--panel-backdrop`: none): in a frame it samples the
  // window's own layer and paints it again (measured: 0.69 became 0.90).
  let stopPanelVars = null;
  if (surface.type === 'panel') {
    const sendPanelVars = () => {
      if (_inPanelWindow) { record.bridge?.post({ topic: 'appearance', payload: { vars: { '--panel-opacity': '0', '--panel-blur': '0px', '--panel-backdrop': 'none' } } }); return; }
      const style = getComputedStyle(container);
      const vars = {};
      for (const name of ['--panel-blur', '--panel-opacity']) {
        const value = style.getPropertyValue(name).trim();
        if (value) vars[name] = value;
      }
      if (Object.keys(vars).length) record.bridge?.post({ topic: 'appearance', payload: { vars } });
    };
    ready.then(() => requestAnimationFrame(sendPanelVars));
    stopPanelVars = onAppearanceChange(() => requestAnimationFrame(sendPanelVars));
  }

  // A widget's section opening, closing or changing width: ask the frame to
  // measure again, since a frame Chromium treated as hidden may have
  // missed its own size changes.
  let containerWatch = null;
  if (surface.type === 'settings') {
    containerWatch = new ResizeObserver(() => record.bridge?.post({ topic: 'measure' }));
    containerWatch.observe(container);
  }

  if (!_frames.has(key(extension))) _frames.set(key(extension), new Set());
  _frames.get(key(extension)).add(record);
  container.appendChild(iframe);

  function dispose() {
    containerWatch?.disconnect();
    stopPanelVars?.();
    window.removeEventListener('message', onMessage);
    record.bridge?.dispose();
    record.port?.close();
    _frames.get(key(extension))?.delete(record);
    iframe.remove();
    if (glassLayer) {
      glassLayer.remove();
      container.classList.remove('atmos-frame-glass-host');
    }
  }
  // Its plugin stopped (stopPlugins): the frame goes, and a panel or
  // settings page says why where it was.
  record.stop = () => {
    dispose();
    if (surface.type === 'panel' || surface.type === 'settings') _stoppedNote(extension, container);
  };

  return {
    element: iframe,
    ready,
    /** Tell the frame something. */
    post: message => record.bridge?.post(message),
    dispose,
    record,
  };
}

/**
 * A frame that can sleep and come back. The controller keeps the surface
 * and container; sleeping disposes the bridge and removes the iframe, and
 * waking mounts them again, as if the surface had just opened. Its saved
 * atmos.state stays in Core, so the new frame reads what the old one wrote.
 */
function _createFrame(extension, surface, container, options = {}) {
  const extensionKey = key(extension);
  const sleepKey = `${extensionKey}#${surface.type}#${++_frameSerial}`;
  let current = null;
  let initialReady = null;
  let waking = null;
  let sleeping = false;
  let disposed = false;

  const controller = {
    sleepKey,
    extensionKey,
    surfaceType: surface.type,
    container,
    get element() { return current?.element ?? null; },
    get record() { return current?.record ?? null; },
    get asleep() { return sleeping; },
    whenAsked: surface.whenAsked === true,
    get disposed() { return disposed; },
    get ready() { return current?.ready ?? initialReady ?? Promise.resolve(false); },
    post(message) { return current?.post(message); },
    touch() { _sleepPolicy.touch(sleepKey); },
    setBusy(reason, busy) { _sleepPolicy.setBusy(sleepKey, reason, busy); },
    beginRequest() { _sleepPolicy.beginRequest(sleepKey); },
    endRequest() { _sleepPolicy.endRequest(sleepKey); },
    isVisible() { return _frameContainerVisible(controller); },
    isFocused() { return _frameContainerFocused(controller); },
    sleep() {
      if (disposed || sleeping || !current) return;
      const handle = current;
      current = null;
      sleeping = true;
      handle.dispose();
    },
    wake() {
      if (disposed) return Promise.resolve(false);
      if (current && !sleeping) return Promise.resolve(true);
      if (waking) return waking;
      const handle = mount();
      current = handle;
      sleeping = false;
      if (_sleepPolicy.get(sleepKey)) _sleepPolicy.wake(sleepKey);
      else _sleepPolicy.register({ key: sleepKey, extension: extensionKey, surface: surface.type, visible: controller.isVisible(), focused: controller.isFocused() });
      _refreshFrameVisibility();
      waking = handle.ready.then(() => { waking = null; return true; }, () => { waking = null; return false; });
      return waking;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      _sleepPolicy.unregister(sleepKey);
      _frameControllers.delete(sleepKey);
      if (surface.type === 'boot' && _bootFrames.get(extensionKey) === controller) _bootFrames.delete(extensionKey);
      waking = null;
      const handle = current;
      current = null;
      sleeping = false;
      handle?.dispose();
    },
  };

  // The frame made, now or as it wakes: its plugin stopped, it goes for good.
  function mount() {
    const handle = _mountFrame(extension, surface, container, options, controller);
    handle.record.stop = () => {
      controller.dispose();
      if (surface.type === 'panel' || surface.type === 'settings') _stoppedNote(extension, container);
    };
    return handle;
  }

  _frameControllers.set(sleepKey, controller);
  // Waits to be asked: nothing is made until it wakes.
  if (options.asleep) {
    sleeping = true;
    initialReady = Promise.resolve(true);
    return controller;
  }
  current = mount();
  initialReady = current.ready;
  _sleepPolicy.register({ key: sleepKey, extension: extensionKey, surface: surface.type, visible: controller.isVisible(), focused: controller.isFocused() });
  if (surface.sleeps === false) controller.setBusy('stays', true);
  if (_sounding) controller.setBusy('sound', true);
  _refreshFrameVisibility();
  return controller;
}

/** Where a stopped plugin's panel or settings page was. */
function _stoppedNote(extension, container) {
  if (!container || container.querySelector(':scope > .atmos-extension-stopped')) return;
  const note = document.createElement('div');
  note.className = 'atmos-extension-stopped';
  const name = document.createElement('strong');
  name.textContent = extension.manifest?.displayName || extension.id;
  note.append(name, document.createTextNode(_forgottenStops.has(key(extension))
    ? ' stopped: you stopped developing it from that folder.'
    : _removedStops.has(key(extension))
      ? ' stopped: you removed it. It\u2019s deleted when Atmos restarts.'
      : ' stopped: you removed its approval. It\u2019s gone at the next start, unless you approve it again.'));
  container.appendChild(note);
}

/** Draw a framed panel's glass regions (already checked by the bridge). */
function _paintGlass(layer, regions) {
  const pieces = regions.map(region => {
    const piece = document.createElement('div');
    piece.className = 'atmos-frame-glass';
    piece.dataset.material = region.material;
    piece.style.cssText = `left:${region.x}px;top:${region.y}px;width:${region.width}px;height:${region.height}px;border-radius:${region.radius}px`;
    return piece;
  });
  layer.replaceChildren(...pieces);
  // In a panel's own window the layer is the panel's glass all round its shell regions (panel.css): cut out, so a
  // bar's glass is the interface's alone. Its corners as the region's.
  const shell = regions.filter(region => region.material === 'shell');
  if (!shell.length) { layer.style.removeProperty('--atmos-glass-holes'); return; }
  const hole = ({ x, y, width: w, height: h, radius }) => {
    const r = Math.min(radius, w / 2, h / 2);
    return `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}`
      + `H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
  };
  layer.style.setProperty('--atmos-glass-holes', `path(evenodd, "M-99999 -99999H99999V99999H-99999Z${shell.map(hole).join('')}")`);
}

/** Icons are files in the plugin, drawn as a mask in the current text
 *  colour so they follow the theme like Core's own icons. */
function _iconHtml(extension, icon) {
  if (!icon) return undefined;
  const src = `${extension.frame.origin}${extension.frame.base}${icon.split('/').map(encodeURIComponent).join('/')}?v=${encodeURIComponent(extension.version || '')}`; // as settings-menu.js's
  const safe = src.replace(/['"()\\\s]/g, character => `%${character.charCodeAt(0).toString(16).padStart(2, '0')}`);
  return `<span class="atmos-extension-icon" aria-hidden="true" style="--atmos-extension-icon:url('${safe}')"></span>`;
}

function _registerContribution(extension, surface) {
  const icon = _iconHtml(extension, surface.icon);
  if (surface.surface === 'panel') {
    registerPanelPlugin(surface.id, {
      label: surface.label,
      icon,
      default: surface.default,
      // A panel with Core-drawn glass ("glass": true) follows the panels'
      // own blur and opacity (Glass in Settings → Appearance).
      panelAppearance: !!surface.glass,
      mount(surfaceEl, context) {
        if (_stopped.has(key(extension))) { _stoppedNote(extension, surfaceEl); return; }
        const presentation = context?.presentation ?? null;
        const frame = _createFrame(extension, { ...surface, type: 'panel' }, surfaceEl, { presentation });
        context?.onCleanup?.(frame.dispose);
      },
    });
  } else if (surface.surface === 'settings') {
    registerSettingsPanel(surface.id, {
      label: surface.label,
      icon,
      // A plugin's: shown in its own window (panel-window.js), or on its card on Settings → Plugins, not
      // among Atmos's own settings (28 Oct).
      extension: true,
      category: surface.category || undefined,
      order: surface.order,
      mount(bodyEl, context) {
        if (_stopped.has(key(extension))) { _stoppedNote(extension, bodyEl); return; }
        const frame = _createFrame(extension, { ...surface, type: 'settings' }, bodyEl);
        context?.onCleanup?.(frame.dispose);
      },
    });
  } else if (surface.surface === 'boot') {
    _withBootFrame.add(key(extension));
    for (const code of surface.keys || []) _globalKeyCodes.add(code);
    // Its boot frame is the background window's (step 4c): the keys it
    // declared, pressed here, go there.
    if (_elsewhere.has(key(extension))) {
      _takeBootKeys(extension, surface.keys, code => {
        void relayRequest('key', 'core', key(extension), { code }).catch(error => console.warn(`[extension-frames] ${key(extension)}'s key:`, error.message));
      });
      return;
    }
    const start = asleep => {
      if (!_hiddenHost) {
        _hiddenHost = document.createElement('div');
        _hiddenHost.id = 'atmos-extension-boot-frames';
        _hiddenHost.hidden = true;
        document.body.appendChild(_hiddenHost);
      }
      const frame = _createFrame(extension, { ...surface, type: 'boot' }, _hiddenHost, { hidden: true, asleep });
      _bootFrames.set(key(extension), frame);
      // Keys it declared ("keys": ["Space"]) pressed anywhere in Atmos
      // outside a text field (frames pass on keys that aren't typing).
      // In the background window they come from the desktop's (the relay).
      // A sleeping frame wakes for its key.
      if (!_inBackground) _takeBootKeys(extension, surface.keys, code => {
        void frame.wake().then(awake => { if (awake) frame.post({ topic: 'key', payload: { code } }); });
      });
      return frame;
    };
    // "starts": "when-asked": there to be asked, and nothing of it made yet; on the taskbar, it runs as any other does.
    if (surface.whenAsked && !_onTaskbar(extension)) { start(true); return; }
    registerBootHook(`${extension.kind}:${extension.id}`, {
      order: surface.order,
      async run() {
        if (_stopped.has(key(extension))) return;
        // Lives for the whole session: background work and services' exposed methods.
        const frame = start(false);
        if (surface.whenAsked) frame.setBusy('taskbar', true);
        const timeout = new Promise(resolve => setTimeout(() => resolve(false), BOOT_TIMEOUT_MS));
        if (!await Promise.race([frame.ready, timeout])) {
          console.warn(`[extension-frames] ${extension.kind} '${extension.id}' boot frame did not connect within ${BOOT_TIMEOUT_MS / 1000}s`);
        }
      },
    });
  }
}

const _onTaskbar = extension => !!extension.frame?.slot && (extension.frame.slot.only || extension.frame.slot.shown);
// An app's place on the taskbar turned on or off: one that waits to be asked runs while it's there.
window.atmosCore?.taskbar?.onSlotTurned?.((ref, on) => {
  const extension = _framed.get(ref), frame = _bootFrames.get(ref);
  if (!extension?.frame?.slot || _stopped.has(ref)) return;
  extension.frame.slot.shown = on;
  if (!frame?.whenAsked) return;
  if (!on) { frame.setBusy('taskbar', false); return; }
  void frame.wake().then(() => { if (extension.frame.slot.shown) frame.setBusy('taskbar', true); });
});

/**
 * The keys a boot frame declared ("keys": ["Space"]), pressed anywhere in Atmos outside a text field, given to
 * `send` (and kept from the page); one listener a plugin, taken off when it stops (28 Oct: a stopped
 * plugin's listener stayed, still keeping its keys from you until Atmos restarted).
 */
function _takeBootKeys(extension, keys, send) {
  const ref = key(extension);
  _keyRemovers.get(ref)?.();
  _keyRemovers.delete(ref);
  if (!keys?.length) return;
  const codes = new Set(keys);
  const listener = event => {
    if (!codes.has(event.code) || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (_stopped.has(ref) || _isTyping(event.target)) return;
    event.preventDefault();
    send(event.code);
  };
  document.addEventListener('keydown', listener);
  _keyRemovers.set(ref, () => document.removeEventListener('keydown', listener));
}

/**
 * Register every surface of every active framed plugin. Call after
 * persistence has loaded and before panels are restored and boot hooks run.
 */
export function loadFramedPlugins({ plugins = [], services = [], elsewhere = [] } = {}) {
  // Only libraries that load this session can be imported: one switched off,
  // missing a dependency or failed is absent, so optional consumers can tell.
  _libraryBases = new Map();
  // The boot frames the background window holds (step 4c): not started here.
  if (_inShellDesktop) _elsewhere = new Set(Array.isArray(elsewhere) ? elsewhere : []);
  const count = _registerFramed({ plugins, services });
  _registered();
  return count;
}

/**
 * A panel's own window (panel.html; step 5): its plugin's panel, in
 * `container`, filling the window. The main process lists only that
 * plugin and the libraries. Returns the frame, or null.
 */
export function mountPanelWindow({ plugins = [], services = [], panel, container, globalKeys = [], boot = false, windowControls = null, onDragRegions = null, closeWindow = null }) {
  _closeWindow = closeWindow;
  if (windowControls && Number.isFinite(windowControls.width) && Number.isFinite(windowControls.height)) {
    _windowControls = { width: Math.round(windowControls.width), height: Math.round(windowControls.height) };
    _dragRegionsTo = typeof onDragRegions === 'function' ? onDragRegions : null;
  }
  _libraryBases = new Map();
  // The keys boot frames declared (none now): the frame hands them over here too (window-keys.js passes them on).
  for (const code of Array.isArray(globalKeys) ? globalKeys : []) if (typeof code === 'string') _globalKeyCodes.add(code);
  for (const service of services) {
    if (service.libraryBase && service.active !== false && service.enabled !== false) _libraryBases.set(service.id, service.libraryBase);
  }
  for (const extension of [...services.map(item => ({ ...item, kind: 'service' })), ...plugins.map(item => ({ ...item, kind: 'plugin' }))]) {
    if (extension.runtime !== 'frame' || extension.active === false || extension.enabled === false || !extension.frame) continue;
    _framed.set(key(extension), extension);
    const surface = extension.frame.contributions.find(item => item.surface === 'panel' && item.id === panel);
    if (!surface) continue;
    if (!checkPluginCompatibility(extension.manifest || {}, `${extension.kind} '${extension.id}'`).compatible) continue;
    // An app's window (Atmos Browser's, step 6): its engine too, its boot
    // frame, in this page, so its panel reaches it as before (background()).
    const bootSurface = boot ? extension.frame.contributions.find(item => item.surface === 'boot') : null;
    if (bootSurface) {
      _withBootFrame.add(key(extension));
      const host = document.createElement('div');
      host.id = 'atmos-extension-boot-frames';
      host.hidden = true;
      document.body.appendChild(host);
      _hiddenHost = host;
      _bootFrames.set(key(extension), _createFrame(extension, { ...bootSurface, type: 'boot' }, host, { hidden: true }));
    }
    _registered();
    // In a window of its own: presented as a window (Atmos draws the window and its glass around it).
    return _createFrame(extension, { ...surface, type: 'panel' }, container, { presentation: 'window' });
  }
  _registered();
  return null;
}

/** A taskbar slot's small panel (slot.html): `ref`'s popup in `container` (`captured`: opened while the screen is recorded); `onSize(height)` as what it draws changes. */
export function mountSlotPopup({ plugins = [], services = [], ref, container, captured = false, onSize }) {
  _libraryBases = new Map();
  for (const service of services) {
    if (service.libraryBase && service.active !== false && service.enabled !== false) _libraryBases.set(service.id, service.libraryBase);
  }
  for (const extension of [...services.map(item => ({ ...item, kind: 'service' })), ...plugins.map(item => ({ ...item, kind: 'plugin' }))]) {
    const popup = extension.frame?.slot?.popup;
    if (key(extension) !== ref || !popup || extension.runtime !== 'frame' || extension.active === false || extension.enabled === false) continue;
    if (!checkPluginCompatibility(extension.manifest || {}, `${extension.kind} '${extension.id}'`).compatible) continue;
    _framed.set(key(extension), extension);
    _registered();
    return _createFrame(extension, { type: 'popup', id: extension.id, entry: popup.entry, label: extension.frame.slot.label, captured, onSize }, container);
  }
  return null;
}

// A click on a slot that takes it itself, to its plugin's frames here.
window.atmosCore?.taskbar?.onSlotClick?.((ref, right) => { if (_framed.has(ref)) _broadcast(ref, right ? 'taskbar.rightClick' : 'taskbar.click', null); });
// What's playing (now-playing.cjs), to the frames here that may know.
window.atmosCore?.nowPlaying?.onChange?.(players => {
  for (const [ref, extension] of _framed) if (extension.permissions?.nowPlaying === true) _broadcast(ref, 'nowPlaying', players);
});

// The plugin a window for its settings alone is for (mountSettingsWindow).
let _windowPlugin = null;
/** This window's plugin's settings page, a frame in `container` (dispose() takes it away); null without one. */
export function mountWindowSettings(container) {
  const extension = _windowPlugin;
  const surface = extension?.frame?.contributions.find(item => item.surface === 'settings');
  if (!surface || _stopped.has(key(extension))) return null;
  return _createFrame(extension, { ...surface, type: 'settings' }, container);
}

/**
 * A window for a plugin's settings alone (panel-window-host.cjs `settingsOnly`): the
 * main process lists that plugin alone, and the libraries; its settings page in `container`.
 */
export function mountSettingsWindow({ plugins = [], services = [], ref, container }) {
  _libraryBases = new Map();
  for (const service of services) {
    if (service.libraryBase && service.active !== false && service.enabled !== false) _libraryBases.set(service.id, service.libraryBase);
  }
  for (const extension of [...services.map(item => ({ ...item, kind: 'service' })), ...plugins.map(item => ({ ...item, kind: 'plugin' }))]) {
    if (key(extension) !== ref || extension.runtime !== 'frame' || extension.active === false || extension.enabled === false || !extension.frame) continue;
    if (!checkPluginCompatibility(extension.manifest || {}, `${extension.kind} '${extension.id}'`).compatible) continue;
    _framed.set(key(extension), extension);
    _windowPlugin = extension;
  }
  _registered();
  return mountWindowSettings(container);
}

/**
 * Sandboxed plugins the user approved while Atmos runs (the main
 * process's _loadApprovedNow() decided which, and made their files
 * servable): register their surfaces as startup would, then start their
 * background frames. Resolves how many were loaded.
 */
export async function loadApprovedPlugins(list = []) {
  const shown = list.flatMap(extension => _forgetStopped(key(extension)));
  const plugins = list.filter(item => item.kind === 'plugin' && !_framed.has(key(item)));
  const services = list.filter(item => item.kind === 'service' && !_framed.has(key(item)));
  const count = _registerFramed({ plugins, services });
  for (const id of shown) if (isPanelPluginRegistered(id)) activatePanelPlugin(id);
  ensureDefaultPanelPlugin(); // without the shell's windows: the first there is, or its panel was shown and it has none now
  await runBootHooks(); // only the new ones: the rest have run
  return count;
}

/** A developer folder you removed and are adding again: what it registered goes, so it registers as a new one. Its panels that were shown. */
function _forgetStopped(ref) {
  if (!_forgottenStops.delete(ref)) return [];
  const shown = [];
  for (const surface of _framed.get(ref)?.frame?.contributions || []) {
    if (surface.surface === 'panel') { if (unregisterPanelPlugin(surface.id)) shown.push(surface.id); }
    else if (surface.surface === 'settings') unregisterSettingsPanel(surface.id);
    else if (surface.surface === 'boot') unregisterBootHook(ref);
  }
  _bootFrames.delete(ref);
  for (const controller of [..._frameControllers.values()]) if (controller.extensionKey === ref) controller.dispose();
  _elsewhere.delete(ref);
  _framed.delete(ref);
  _stopped.delete(ref);
  return shown;
}

// The web engine's side in this page (its web-layer.js webFor), where the main process plugged one in.
let _webFor = null;
/** Before a plugin that shows web pages is loaded: its engine's side in this page. */
export async function readyWeb(plugins = []) {
  if (_webFor || !plugins.some(item => item.access !== 'sandboxed' && item.permissions?.web === true && item.active !== false && item.enabled !== false)) return;
  try { ({ webFor: _webFor } = await import('../system/web/web-layer.js')); } catch (error) { console.warn('[extension-frames] no web engine here:', error.message); }
}

function _registerFramed({ plugins = [], services = [] }) {
  for (const service of services) {
    if (service.libraryBase && service.active !== false && service.enabled !== false) _libraryBases.set(service.id, service.libraryBase);
  }
  const framed = [
    ...services.map(service => ({ ...service, kind: 'service' })),
    ...plugins.map(plugin => ({ ...plugin, kind: 'plugin' })),
  ].filter(extension => extension.runtime === 'frame'
    && extension.active !== false && extension.enabled !== false && extension.frame);
  const register = (extension, surface) => {
    try { _registerContribution(extension, surface); }
    catch (error) { console.error(`[extension-frames] ${extension.kind} '${extension.id}' ${surface.surface} failed to register:`, error); }
  };
  for (const extension of framed) {
    _framed.set(key(extension), extension);
    const compatibility = checkPluginCompatibility(extension.manifest || {}, `${extension.kind} '${extension.id}'`);
    if (!compatibility.compatible) {
      _incompatible.add(key(extension));
      console.warn(`[extension-frames] '${extension.id}' skipped: ${compatibility.reasons.join('; ')}`);
      continue;
    }
    _incompatible.delete(key(extension));
    for (const surface of extension.frame.contributions) {
      // The background window holds boot frames, and nothing else.
      if (_inBackground && surface.surface !== 'boot') continue;
      register(extension, surface);
    }
  }
  if (_framed.has(LOCATION_SERVICE) && !_awayFromDesktop) void _location.changed();
  return framed.length;
}

/**
 * Sandboxed plugins whose approval was just removed, or that you just
 * removed (`reason` 'removed'; the main process's _stopNow decided which,
 * and stopped serving their files): every frame of
 * theirs goes now (panel, widgets, settings page, background frame), their
 * what they play stops, what they offered other
 * plugins is withdrawn, and a panel or settings page left showing says
 * they stopped.
 * Resolves how many stopped.
 */
export function stopPlugins(refs = [], { reason = 'approval' } = {}) {
  let count = 0;
  for (const ref of refs) {
    const extension = _framed.get(ref);
    if (!extension || _stopped.has(ref)) continue;
    _stopped.add(ref);
    if (reason === 'removed') _removedStops.add(ref);
    if (reason === 'forgot') _forgottenStops.add(ref);
    _midiListeners.delete(ref);
    _configChanged(ref, null);
    count += 1;
    for (const record of [...(_frames.get(ref) || [])]) record.stop?.();
    for (const controller of [..._frameControllers.values()]) {
      if (controller.extensionKey !== ref || !controller.asleep) continue;
      const surfaceType = controller.surfaceType;
      controller.dispose();
      if (surfaceType === 'panel' || surfaceType === 'settings') _stoppedNote(extension, controller.container);
    }
    _exposed.delete(ref);
    // The keys its boot frame declared are yours again.
    _keyRemovers.get(ref)?.();
    _keyRemovers.delete(ref);
  }
  return count;
}

// ── The command bar's view of plugins (command-bar.js) ──────────────────

/**
 * Whether a frame is on screen: in the page, not hidden, with a size.
 */
function _showing(record) {
  if (!record.iframe.isConnected || record.iframe.closest('[hidden]')) return false;
  const rect = record.iframe.getBoundingClientRect();
  // Some of it on screen.
  return rect.width > 0 && rect.height > 0 && rect.top < innerHeight - 1 && rect.bottom > 1 && rect.left < innerWidth - 1 && rect.right > 1;
}

function _panelRecords() {
  return [..._frames.values()].flatMap(records => [...records]).filter(record => record.type === 'panel' && _showing(record));
}

/**
 * The panel the command bar is for: the one the keyboard was in, the one a
 * focused web page sits over, else the main panel's.
 */
function _targetPanel(focused) {
  const panels = _panelRecords();
  if (focused) {
    const own = panels.find(record => record.iframe === focused);
    if (own) return own;
    if (focused.tagName === 'WEBVIEW') {
      const box = focused.getBoundingClientRect();
      const x = box.left + box.width / 2, y = box.top + box.height / 2;
      const under = panels.find(record => {
        const rect = record.iframe.getBoundingClientRect();
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      });
      if (under) return under;
    }
  }
  return panels.find(record => record.iframe.closest('#panel-primary')) || panels[0] || null;
}

/**
 * The command bar closed and gave `iframe` the keyboard back: its frame puts
 * it where it was (the field rev/ was typed in), which a frame's own focus
 * doesn't do by itself.
 */
export function giveKeyboardBack(iframe) {
  for (const records of _frames.values()) {
    for (const record of records) {
      if (record.iframe === iframe) { record.bridge?.post({ topic: 'keyboardBack' }); return; }
    }
  }
}

/**
 * The rev/ commands plugins declare, with how much of each is showing:
 *   [{ extension: "plugin:<id>", label, rank, commands: [{ name, args, about, takesArgs, suggests }] }]
 * rank: 0 the panel the bar is for, 1 another panel showing, 2 a widget
 * showing, 4 nothing showing (Atmos's own commands sit at 3).
 */
export function extensionCommandSources(focused = null) {
  const target = _targetPanel(focused);
  const out = [];
  for (const [ref, extension] of _framed) {
    const commands = extension.frame?.commands || [];
    if (!commands.length || _stopped.has(ref) || _incompatible.has(ref)) continue;
    const records = [..._frames.get(ref) || []].filter(_showing);
    let rank = 4;
    if (target?.extensionKey === ref) rank = 0;
    else if (records.some(record => record.type === 'panel')) rank = 1;
    out.push({ extension: ref, label: _commandLabel(ref), rank, commands: commands.map(command => ({ ...command })) });
  }
  return out.sort((a, b) => a.rank - b.rank);
}

// Frames whose atmos.panel.show() does nothing while they run a command
// "here" (Alt+Enter in the command bar): frame record -> how many such runs.
// Only that frame's: a widget of the same plugin clicked meanwhile still
// opens its panel.
const _panelHolds = new Map();
// A frame that didn't answer in time may still be at it: held this much longer.
const HOLD_AFTER_TIMEOUT_MS = 15_000;

/** Show a plugin's panel (atmos.panel.show()); false if it has none. Not while `record` runs a command "here". */
function _showPanel(extension, record = null) {
  const panel = extension?.frame?.contributions?.find(item => item.surface === 'panel');
  if (!panel || !isPanelPluginRegistered(panel.id)) return false;
  if (!(record && _panelHolds.get(record))) activatePanelPlugin(panel.id);
  return true;
}

/** Show a plugin's panel for the command bar (Shift+Enter, once the command is done and the bar closed). */
export function showPluginPanel(ref) {
  const extension = _framed.get(ref);
  return extension ? _showPanel(extension) : false;
}

/** A plugin's panel's id, or null (the command bar: whether that panel opens as a window of its own). */
export function extensionPanelId(ref) {
  return _framed.get(ref)?.frame?.contributions?.find(item => item.surface === 'panel')?.id || null;
}

/** The frame that runs or lists a plugin's command: a panel or widget showing, else its background frame, else any. */
function _commandFrame(ref, name) {
  const records = [..._frames.get(ref) || []].filter(record => record.bridge && record.commands.has(name));
  const order = record => (_showing(record) ? (record.type === 'panel' ? 0 : 2) : record.type === 'boot' ? 2 : 3);
  return records.sort((a, b) => order(a) - order(b))[0] || null;
}

/**
 * Run one of a plugin's commands as the command bar's key said. With
 * `go` false (Alt+Enter), the frame running it can't show its panel while
 * it runs; true (Shift+Enter) the bar shows the panel itself once it's done
 * (showPluginPanel). The command hears `go` either way; left out, a
 * plain Enter.
 */
export async function runPluginCommand(ref, name, input, { go } = {}) {
  const record = go === false ? _commandFrame(ref, name) : null;
  if (record) _panelHolds.set(record, (_panelHolds.get(record) || 0) + 1);
  // Run "here" by its boot frame in the background window: its panel isn't shown meanwhile either.
  const heldElsewhere = go === false && !record && _elsewhere.has(ref);
  if (heldElsewhere) _elsewhereHolds.set(ref, (_elsewhereHolds.get(ref) || 0) + 1);
  let late = false;
  try {
    return await requestPluginCommand(ref, name, 'run', go === undefined ? input : { ...input, go });
  } catch (error) {
    late = error?.name === 'TimeoutError';
    throw error;
  } finally {
    if (record) {
      const release = () => {
        const left = (_panelHolds.get(record) || 1) - 1;
        if (left) _panelHolds.set(record, left); else _panelHolds.delete(record);
      };
      if (late) setTimeout(release, HOLD_AFTER_TIMEOUT_MS); else release();
    }
    if (heldElsewhere) {
      const release = () => {
        const left = (_elsewhereHolds.get(ref) || 1) - 1;
        if (left) _elsewhereHolds.set(ref, left); else _elsewhereHolds.delete(ref);
      };
      if (late) setTimeout(release, HOLD_AFTER_TIMEOUT_MS); else release();
    }
  }
}

// Plugins whose boot frame in the background window runs a command "here" now: ref -> how many.
const _elsewhereHolds = new Map();

/** A command for a boot frame in the background window: as requestCommand does, within `timeout`. */
function _commandElsewhere(ref, name, action, input, timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const error = new Error(`${_commandLabel(ref)} didn\u2019t answer in time`);
      error.name = 'TimeoutError';
      reject(error);
    }, timeout);
    relayRequest('command', 'core', ref, { action, name, input: _plainCopy(input) ?? null })
      .then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * Ask the plugin to run one of its commands, or what to list for it
 * ('run' | 'suggest'). The frame that handles it: a panel or widget
 * showing, else its background frame, else any. Rejects when none does
 * (the plugin isn't running, or handles it only in a surface that's away).
 */
export async function requestPluginCommand(ref, name, action, input, { timeout = action === 'suggest' ? 2000 : 15000 } = {}) {
  let record = _commandFrame(ref, name);
  if (!record) {
    const boot = _bootFrames.get(ref);
    if (boot?.asleep) {
      await Promise.race([boot.wake(), new Promise(resolve => setTimeout(resolve, 2000))]);
      for (let tries = 0; tries < 100 && !record; tries += 1) {
        record = _commandFrame(ref, name);
        if (!record) await new Promise(resolve => setTimeout(resolve, 10));
      }
    }
  }
  // Handled by its boot frame in the background window (step 4c), with nothing showing here that handles it.
  if (!record && _inShellDesktop && _elsewhere.has(ref)) return _commandElsewhere(ref, name, action, input, timeout);
  if (!record) {
    const what = _commandLabel(ref);
    throw new Error(_framed.has(ref) && !_stopped.has(ref) && !_incompatible.has(ref) ? `Open ${what} to use rev/${name}.` : `${what} isn't running.`);
  }
  if (action === 'suggest' && !record.commands.get(name)?.suggests) return null;
  const controller = _controllerOfRecord(record);
  controller?.setBusy('command', true);
  try {
    return await record.bridge.requestCommand(action, name, input, timeout);
  } finally {
    controller?.setBusy('command', false);
  }
}

/** For tests and diagnostics: the frames currently open, by extension. */
export function listPluginFrames() {
  return [..._frames].map(([extensionKey, records]) => ({ extension: extensionKey, frames: records.size }));
}

// ── The relay's requests this window answers (step 4c) ────────────────────
// Each waits until the plugins are registered here. The main process has
// checked who asks and the shape of what it sends.
if (_relayed) {
  // A method a boot frame exposed, held here.
  onRelay('call', async ({ caller, target, payload }) => {
    await _registeredNow;
    const service = await _serviceFor(target, caller);
    if (!service) throw new Error(`${target} is not running or exposes nothing`);
    if (!service.methods.includes(payload.method)) throw new Error(`${target} does not expose '${payload.method}'`);
    // The caller the main process checked (the asking window speaks for it).
    const result = await service.call(payload.method, payload.args, caller);
    return _plainCopy(result) ?? null;
  });
}
if (_inBackground || _inPanelWindow) {
  // The command bar's (in the desktop window), for a boot frame here (an app's window: its own).
  onRelay('command', async ({ target, payload }) => {
    await _registeredNow;
    return _plainCopy(await requestPluginCommand(target, payload.name, payload.action, payload.input)) ?? null;
  });
  // A key a boot frame here declared, pressed in the desktop window.
  onRelay('key', async ({ target, payload }) => {
    await _registeredNow;
    const frame = _bootFrames.get(target);
    if (frame) {
      const awake = await Promise.race([frame.wake(), new Promise(resolve => setTimeout(() => resolve(false), 2000))]);
      if (awake) frame.post({ topic: 'key', payload: { code: payload.code } });
    }
    return null;
  });
}
if (_inShellDesktop) {
  // Every plugin's state, kept here, for its frames in the background window.
  onRelay('state', async ({ caller, payload }) => {
    await _registeredNow;
    const extension = _framed.get(caller);
    if (!extension) throw new Error(`${caller} isn't running`);
    if (payload.op === 'legacy') return _plainCopy(readSavedNamespace(payload.namespace)) ?? null;
    if (payload.op === 'take-earlier') return takeEarlierLocation();
    if (payload.op === 'forget-earlier') { await _saveStateNow(LOCATION_SERVICE); forgetEarlierLocation(); return null; }
    await _stateReady;
    if (payload.op === 'get') return _plainCopy(_stateFor(extension).value) ?? {};
    if (payload.op === 'set') { _replaceState(extension, _checkStateSize(payload.value), null, payload.tag ?? null); return null; }
    if (payload.op === 'update') {
      _replaceState(extension, _checkStateSize({ ..._stateFor(extension).value, ...payload.patch }), null, payload.tag ?? null);
      return null;
    }
    throw new Error(`no ${payload.op} here`);
  });
  onRelay('config', async ({ caller, target }) => { await _registeredNow; await _stateReady; return _configOf(target, caller); });
  // A boot frame there showing its panel (atmos.panel.show()); not while it runs a command "here".
  onRelay('panel', async ({ caller }) => {
    await _registeredNow;
    if (_elsewhereHolds.get(caller)) return false;
    return _showPanel(_framed.get(caller));
  });
  // The Wallpaper service, for an app in its own window (Matrix Chat's "set
  // as wallpaper"), as it would here: an image of its own, which only it may put back.
  onRelay('hub', async ({ caller, target, payload }) => {
    if (target === 'hub:wallpaper') {
      await _registeredNow;
      const extension = _framed.get(caller);
      if (!extension || !(extension.permissions?.invokes || []).includes('service:wallpaper')) throw new Error(`${caller} may not set the wallpaper`);
      if (payload.op === 'restore') return _deps.wallpaper.restore(caller);
      if (payload.op === 'get') return _plainCopy(await _wallpaperSummary(caller)) ?? null;
      const { name, type, data } = payload.args;
      const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
      await _deps.wallpaper.set(new File([bytes], name, { type }), caller);
      return null;
    }
    // Where you are, for the other windows' frames that may know (the main process checked).
    if (target === 'hub:location' && payload.op === 'get') return _location.get();
    throw new Error(`${target} isn't here`);
  });
  // The wallpaper changed: the other windows read it again (hub:wallpaper get).
  let wallpaperWatched = false;
  const watchWallpaper = () => {
    const wallpaper = getCapability('visual.wallpaper');
    if (!wallpaper?.subscribe || wallpaperWatched) return;
    wallpaperWatched = true;
    let last = '';
    wallpaper.subscribe(state => {
      const signature = `${state.mode}|${state.opacity}|${state.image}|${state.setBy}|${!!state.previous}`;
      if (signature === last) return;
      last = signature;
      relayPush('hub:wallpaper', null);
    });
  };
  watchWallpaper();
  onCapabilityChange('visual.wallpaper', watchWallpaper, { immediate: false });
}
