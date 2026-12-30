/**
 * Core-owned semantic colors for any plugin: status, feedback, or numeric changes. They're the theme's, with yours over
 * them: appearance.js provides them (provideSemanticColors) and says when they may have changed (semanticColorsChanged).
 */
import { onStateLoaded } from '../shared/persist.js';

const listeners = new Set();
let provider = () => ({ positive: '#34d399', negative: '#f87171', neutral: '#9ca3af' });
let told = '';
/** Where the colours come from: a function giving { positive, negative, neutral }. */
export function provideSemanticColors(next) {
  provider = next;
}
/** The theme's colours may have changed: whoever listens is told if they did. */
export function semanticColorsChanged() {
  if (JSON.stringify(getSemanticColors()) !== told) emit();
}

export function getSemanticColors() {
  return provider();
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
