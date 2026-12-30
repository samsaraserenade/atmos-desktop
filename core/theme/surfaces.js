/**
 * theme/surfaces.js
 * ─────────────────────────────────────────────────────────────────────────────
 * CORE — what each thing Atmos draws is drawn with, beside the theme: its
 * opacity and how much of the theme's accent tints it (each 0–100), what
 * casts a shadow, and the one blur (until you set it: then appearance.js's).
 * Surfaces: 'taskbar', 'menus', 'settings', and each panel by its id,
 * 'panel:<id>', from the first time it's seen. appearance.js draws with
 * them and sets them.
 *
 * Until 22 Dec 2026 these were wires between sources and inputs
 * (bindings.js, 1,070 lines), any of which could go anywhere. The board that
 * made them went on 27 October and the last editor on 17 December; what's
 * saved of them is read once (fromWires).
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { registerCoreStateNamespace } from '../shared/persist.js';

/** Atmos's windows (Settings', each panel's) as it starts; its bars (the taskbar, menus and title bars) are 50. */
export const WINDOWS_OPACITY = 90;
const DEFAULTS = Object.freeze({ opacity: { taskbar: 50, menus: 50, settings: WINDOWS_OPACITY }, tint: {}, shadow: [], blur: 16 });
const SURFACE = /^(?:taskbar|menus|settings|panel:[a-z0-9][a-z0-9-]{0,63})$/;
// Every window's ('windows'), the taskbar's, or one app's by its window class (plain characters: it reaches hyprland.lua).
const SHADOW = /^(?:taskbar|windows|app:[A-Za-z0-9][A-Za-z0-9._-]{0,99})$/;
const MAX_SURFACES = 512;
const finite = value => typeof value === 'number' && Number.isFinite(value);

export const isSurface = id => typeof id === 'string' && SURFACE.test(id);
export const percent = value => Math.round(Math.max(0, Math.min(100, value)));

function percents(value) {
  const entries = value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [];
  return Object.fromEntries(entries.filter(([id, own]) => isSurface(id) && finite(own)).slice(0, MAX_SURFACES).map(([id, own]) => [id, percent(own)]));
}
export const shadowsOf = value => [...new Set(Array.isArray(value) ? value : [])].filter(id => typeof id === 'string' && SHADOW.test(id)).slice(0, 256);

/** The wires as bindings.js (version 4) kept them: a glass's level was how see-through its surface is, none solid. */
function fromWires(old) {
  const links = (Array.isArray(old.links) ? old.links : []).filter(link => link && typeof link === 'object');
  const wire = (target, input, source) => links.find(link => link.target === target && link.input === input && link.source === source);
  const level = link => (finite(link.level) ? percent(link.level) : 100);
  const seen = (Array.isArray(old.seen) ? old.seen : []).filter(port => String(port).startsWith('panel:')).map(port => String(port).split('#')[0]);
  const opacity = {}, tint = {};
  for (const id of new Set(['taskbar', 'menus', 'settings', ...seen, ...links.map(link => link.target)])) {
    if (!isSurface(id)) continue;
    const glass = wire(id, 'glass', 'glass'), accent = wire(id, 'tint', 'tint');
    opacity[id] = glass ? 100 - level(glass) : 100;
    if (accent) tint[id] = level(accent);
  }
  const glass = (Array.isArray(old.variables) ? old.variables : []).find(variable => variable?.id === 'glass');
  return { opacity, tint, shadow: links.filter(link => link.source === 'backdrop-shadow').map(link => link.target), blur: glass?.value?.blur };
}

export const surfaces = registerCoreStateNamespace('surfaces', {
  version: 1,
  defaults: DEFAULTS,
  migrateLegacy(_defaults, blob) {
    const old = blob?.coreState?.bindings;
    return old?.version === 4 && old.data && typeof old.data === 'object' ? fromWires(old.data) : undefined;
  },
  hydrate(state, saved) {
    state.opacity = { ...DEFAULTS.opacity, ...percents(saved.opacity) };
    state.tint = percents(saved.tint);
    state.shadow = shadowsOf(saved.shadow);
    state.blur = finite(saved.blur) ? Math.round(Math.max(0, Math.min(60, saved.blur))) : DEFAULTS.blur;
  },
});
