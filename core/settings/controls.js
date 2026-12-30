/**
 * What Settings' pages share: the switch, keys, marks, icons, sizes and times.
 */
import { displayKeys } from '../keys/keymap.mjs';
import { escapeHtml } from '../shared/escape-html.js';

// Shown in place of a plugin's own icon when it didn't register one — a
// generic puzzle-piece glyph, so a row never renders with a bare empty
// square. Plugins are free to pass their own `icon` to look distinct.
// Recentered via a translate — the raw path's ink sits from x:1–15 (not
// 5–19) within the 24x24 viewBox, so it renders visibly left-of-center
// inside its box without this offset.
export const FALLBACK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><g transform="translate(4,0)"><path d="M4 7h3a2 2 0 1 1 4 0h3a1 1 0 0 1 1 1v3a2 2 0 1 0 0 4v3a1 1 0 0 1-1 1h-3a2 2 0 1 0-4 0H4a1 1 0 0 1-1-1v-3a2 2 0 1 1 0-4V8a1 1 0 0 1 1-1z"/></g></svg>`;

export const CODE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg>';
export const RELOAD_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5M20 3.5v5h-5"/></svg>';

// Each combination one unbroken piece ("or" with the one it leads), so a long row wraps between them, never inside one.
export function keysHtml(display) {
  return displayKeys(display)
    .map((keys, i) => `<span class="sm-keys-combo">${i ? '<span class="sm-keys-or">or</span>' : ''}${keys.map(key => `<kbd>${escapeHtml(key)}</kbd>`).join('<span class="sm-keys-plus">+</span>')}</span>`)
    .join('');
}

/** An on/off switch; only the switch itself toggles (not the whole card). */
export function toggleHtml(checked, label) {
  return `<label class="sm-toggle">
    <input type="checkbox" ${checked ? 'checked' : ''} aria-label="${escapeHtml(label)}">
    <span class="sm-toggle-track"><span class="sm-toggle-thumb"></span></span>
  </label>`;
}

/**
 * An extension's own icon (its panel's, else its first surface's), drawn as
 * a mask in the text colour like everywhere else in Atmos. Only for one that
 * is running: Atmos serves nothing of an extension that isn't (one waiting
 * for approval, say), so those keep the puzzle piece.
 */
export function extensionIconHtml(extension) {
  const frame = extension?.frame;
  if (!extension?.active || !frame?.origin || !Array.isArray(frame.contributions)) return FALLBACK_ICON;
  const withIcon = frame.contributions.find(item => item.surface === 'panel' && item.icon)
    || frame.contributions.find(item => item.icon);
  if (!withIcon) return FALLBACK_ICON;
  const src = `${frame.origin}${frame.base}${String(withIcon.icon).split('/').map(encodeURIComponent).join('/')}?v=${encodeURIComponent(extension.version || '')}`; // a new version's picture, not the one the page holds
  const safe = src.replace(/['"()\\\s]/g, character => `%${character.charCodeAt(0).toString(16).padStart(2, '0')}`);
  return `<span class="atmos-extension-icon" aria-hidden="true" style="--atmos-extension-icon:url('${safe}')"></span>`;
}

export function extensionLabel(extension) {
  const declared = extension.manifest?.displayName || extension.manifest?.name;
  if (typeof declared === 'string' && declared.trim()) return declared.trim();
  return extension.id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/** An icon whose tooltip says it; a button when `attrs` says what a click does. */
export function markHtml(icon, title, { attrs = '', state = '' } = {}) {
  const text = escapeHtml(title);
  const common = `class="sm-mark"${state ? ` data-state="${state}"` : ''} title="${text}" aria-label="${text}"`;
  return attrs ? `<button type="button" ${common} ${attrs}>${icon}</button>` : `<span role="img" ${common}>${icon}</span>`;
}

export function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatWhen(iso) {
  if (!iso) return 'not yet';
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(iso).toLocaleDateString();
}
