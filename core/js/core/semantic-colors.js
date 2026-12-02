/**
 * Core-owned semantic colors for any plugin: status, feedback, or numeric changes. Since 22 Oct each theme's own
 * ("the semantic colors aren't theme dependant"): appearance.js provides them (provideSemanticColors) and says when
 * they change (semanticColorsChanged); what's kept here is the one set from before, read once by its migration.
 */
import { registerCoreStateNamespace, scheduleSave, onStateLoaded } from '../persist.js';

const DEFAULT_SEMANTIC_COLORS = Object.freeze({
  positive: '#34d399', negative: '#f87171', neutral: '#9ca3af',
});
const listeners = new Set();
const validHex = value => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
const state = registerCoreStateNamespace('semantic-colors', {
  version: 1,
  defaults: DEFAULT_SEMANTIC_COLORS,
  migrateLegacy(defaults, blob) {
    // Colours saved before Core owned them (the old flat state).
    const legacy = blob;
    return {
      ...defaults,
      positive: validHex(legacy.chartLineColorUp) ? legacy.chartLineColorUp : defaults.positive,
      negative: validHex(legacy.chartLineColorDown) ? legacy.chartLineColorDown : defaults.negative,
    };
  },
  hydrate(target, saved) {
    for (const key of Object.keys(DEFAULT_SEMANTIC_COLORS)) {
      target[key] = validHex(saved[key]) ? saved[key] : DEFAULT_SEMANTIC_COLORS[key];
    }
  },
});

// The theme's (appearance.js): { get() → { positive, negative, neutral }, set(role, hex) }.
let provider = null;
let told = '';
/** Where the colours come from now: the theme showing. */
export function provideSemanticColors(next) {
  provider = next && typeof next.get === 'function' ? next : null;
}
/** The theme's colours may have changed: whoever listens is told if they did. */
export function semanticColorsChanged() {
  if (JSON.stringify(getSemanticColors()) !== told) emit();
}

export function getSemanticColors() {
  const own = provider?.get();
  return own ? { positive: own.positive, negative: own.negative, neutral: own.neutral } : { ...state };
}

export function setSemanticColor(role, hex) {
  if (!Object.hasOwn(DEFAULT_SEMANTIC_COLORS, role) || !validHex(hex) || getSemanticColors()[role] === hex) return;
  if (provider?.set) { provider.set(role, hex); return; }
  state[role] = hex;
  scheduleSave(); // colour pickers fire on every drag step
  emit();
}

export function onSemanticColorChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  const now = getSemanticColors();
  told = JSON.stringify(now);
  for (const [role, color] of Object.entries(now)) {
    globalThis.document?.documentElement?.style.setProperty(`--color-${role}`, color);
  }
  for (const listener of listeners) {
    try { listener(getSemanticColors()); }
    catch (error) { console.warn('[semantic-colors] listener failed:', error); }
  }
}


onStateLoaded(emit);
