/**
 * The apps Atmos knows (its Terminal and Files, the extensions' panels) and showing one.
 *
 * With the shell's windows each opens as a window of its own (setWindowedPanels: which, and how to open one), and
 * nothing is ever shown on the desktop. Without them (they failed this login: shell-guard.cjs) this window shows
 * one at a time, over the desktop, so the Terminal, Files and an update still work.
 */
import { save, registerCoreStateNamespace } from '../persist.js';
import { createLifecycleScope } from './lifecycle.js';
import { getPanelAppearance, onAppearanceChange, seePanel } from './appearance.js';
import { nextDefault } from './panel-default.js';
import { inShell } from './session-flags.js';

const $ = id => document.getElementById(id);

/** id -> panel descriptor. */
const _plugins = new Map();

let _defaultId  = null; // the panel Atmos opens on: see panel-default.js and ensureDefaultPanelPlugin()
let _default = null;    // { id, rank }
let _activeId   = null; // the one shown in this window
let _lifecycle = null;  // its scope while it's mounted
// The panels with windows of their own, with the shell's windows; null without them.
let _windowed = inShell ? new Set() : null;
let _openWindow = () => {};

// The one shown last without the shell's windows: shown again at the next start without them.
const _state = registerCoreStateNamespace('panel', {
  version: 5,
  defaults: { activePlugin: null },
  migrateLegacy: (defaults, blob) => ({ activePlugin: blob?.activePanelPlugin ?? defaults.activePlugin }),
  hydrate(state, saved) { state.activePlugin = typeof saved.activePlugin === 'string' ? saved.activePlugin : null; },
});

/** The panels that open as windows of their own, and how to open one (app.js). */
export function setWindowedPanels(ids, open) {
  _windowed = new Set(Array.isArray(ids) ? ids : []);
  _openWindow = typeof open === 'function' ? open : () => {};
}
/** Whether panel `id` opens as a window of its own. */
export const isWindowedPanel = id => _windowed?.has(id) === true;

// A panel's own look (appearance.js getPanelAppearance: its opacity, the blur, and its
// tint's colour) on its element, for its frame.
function _applyAppearance() {
  const element = $('panel-primary');
  if (!element || !_activeId) return;
  const appearance = getPanelAppearance(_activeId);
  element.dataset.panelPlugin = _activeId;
  element.style.setProperty('--panel-blur', `${appearance.blur}px`);
  element.style.setProperty('--panel-opacity', (appearance.opacity / 100).toFixed(2));
  element.style.setProperty('--panel-tint-rgb', appearance.rgb);
}

onAppearanceChange(_applyAppearance);

window.addEventListener('beforeunload', () => save());

/**
 * Register a panel. Does NOT show it. Throws on a duplicate id rather than
 * silently overwriting a previous registration.
 */
export function registerPanelPlugin(id, config) {
  if (_plugins.has(id)) {
    throw new Error(`panel-registry: '${id}' is already registered`);
  }
  if (typeof config?.mount !== 'function') {
    throw new Error(`panel-registry: '${id}' must provide a mount(surfaceEl, context) function`);
  }
  // Copy the descriptor so later changes by the caller cannot alter it.
  const normalized = {
    ...config,
    panelAppearance: config.panelAppearance === true,
  };
  _plugins.set(id, normalized);
  // Its window's opacity and tint, its own (surfaces.js): as the others' the first time it's seen.
  seePanel(id);
  // One built in (core/built-in-extensions.json; none since 28 Oct) over a manifest's "default": true over the first registered.
  const next = nextDefault(_default, { id, builtIn: config.builtIn === true, declared: normalized.default === true });
  if (next.ignored) console.warn(`[panel-registry] '${next.ignored}' asks to be the default panel, but '${next.id}' already is`);
  _default = { id: next.id, rank: next.rank };
  _defaultId = next.id;
}

/** `id`'s panel gone, off the screen too, as if never registered. Whether it was the one shown. */
export function unregisterPanelPlugin(id) {
  const shown = _activeId === id;
  if (shown) { _unmount(); _activeId = null; }
  _plugins.delete(id);
  if (_defaultId === id) { _default = null; _defaultId = _plugins.keys().next().value ?? null; }
  return shown;
}

/**
 * Show panel `id`: its window opened or brought forward; without the shell's
 * windows, here, in place of the one shown (the active one again is a no-op).
 * With them, one with no window (its extension stopped) shows nowhere.
 *
 * A panel's mount()/unmount() throwing is caught and logged. `id` still
 * becomes the active one if mount() throws: its markup is already gone, and a
 * retry must not be a no-op on the panel before it.
 */
export function activatePanelPlugin(id) {
  if (_windowed) { if (_windowed.has(id)) _openWindow(id); return; }
  if (id === _activeId) return;
  if (!_plugins.has(id)) {
    throw new Error(`panel-registry: '${id}' is not registered`);
  }
  if (_activeId !== null) _unmount();
  _activeId = id;
  _state.activePlugin = id;
  _mount();
  window.dispatchEvent(new CustomEvent('atmos:active-panel-changed', { detail: { id } }));
  save();
}

function _unmount() {
  const contentEl = $('panel-content');
  try {
    _plugins.get(_activeId)?.unmount?.(contentEl, _lifecycle?.context);
  } catch (err) {
    console.error(`[panel-registry] unmount() failed for '${_activeId}':`, err);
  } finally {
    _lifecycle?.dispose();
    _lifecycle = null;
  }
  contentEl.innerHTML = '';
}

function _mount() {
  const hostEl = $('media-fullscreen');
  const contentEl = $('panel-content');
  hostEl.classList.remove('panel-host-empty');
  _applyAppearance();
  _lifecycle = createLifecycleScope(_activeId, 'panel', { hostEl, surfaceEl: contentEl, presentation: 'full' });
  try {
    _plugins.get(_activeId).mount(contentEl, _lifecycle.context);
  } catch (err) {
    console.error(`[panel-registry] mount() failed for '${_activeId}':`, err);
    _lifecycle.dispose();
    _lifecycle = null;
  }
}

/** Without the shell's windows, something to see: the panel shown last, else the default one. Nothing if one is shown. */
export function ensureDefaultPanelPlugin() {
  if (_windowed || _activeId !== null) return;
  const id = _plugins.has(_state.activePlugin) ? _state.activePlugin : _defaultId;
  if (id !== null) activatePanelPlugin(id);
}

export function getActivePanelPluginId() { return _activeId; }
export function isPanelPluginRegistered(id) { return _plugins.has(id); }

/** The panels that can be shown (icon and label each): with the shell's windows, those with one. */
export function listPanelPlugins() {
  return [..._plugins.entries()].filter(([id]) => !_windowed || _windowed.has(id)).map(([id, { icon, label, panelAppearance, default: isDefault }]) => ({
    id, icon, label, panelAppearance, default: !!isDefault,
  }));
}
