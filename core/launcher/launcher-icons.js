import { SETTINGS_COG } from '../settings/settings-icon.mjs';
import { FILES_ICON } from '../system/files/files-icon.mjs';
import { TERMINAL_ICON } from '../system/terminal/terminal-icon.mjs';

/** An app's own mark, as one of the set. */
const mark = svg => `<g fill="currentColor" stroke="none">${svg.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>`;

/**
 * The launcher's icons (command-list.js `glyph`), one set of our own: solid, on a 24-unit grid with round corners, as
 * the gear, Files' and the Terminal's marks are. What a shape has inside is cut out of it, never drawn over it, so
 * each is one colour on any wallpaper. Elsewhere in the shell icons are thin (shared/taskbar-icons.js).
 */
const paths = {
  settings: SETTINGS_COG,
  terminal: mark(TERMINAL_ICON),
  folder: mark(FILES_ICON),
  // Settings → Plugins' own (settings-menu.js), solid.
  plugins: '<g fill="currentColor" stroke="none"><rect x="3" y="3" width="8" height="8" rx="2.2"/><rect x="13" y="3" width="8" height="8" rx="2.2"/><rect x="3" y="13" width="8" height="8" rx="2.2"/></g><path stroke-width="2.6" d="M17 14.3v5.4M14.3 17h5.4"/>',
  // Power; the leave screen's `power` is thin, as the rest there (shared/taskbar-icons.js).
  leave: '<path stroke-width="3.6" d="M6.5 8.1a7.1 7.1 0 1 0 11 0"/><path stroke-width="3.6" d="M12 4.4V9.6"/>',
  // Settings' pages.
  brush: '<path fill="currentColor" stroke-width="1.6" d="M20.3 3.7a1.9 1.9 0 0 0 -2.8 0L9.6 12.3L11.9 14.6L20.3 6.5A1.9 1.9 0 0 0 20.3 3.7Z"/><path fill="currentColor" stroke-width="1.6" d="M8.2 14A3.4 3.4 0 0 1 10 19.6C8.4 21.2 5.6 20.9 3.4 20.4C4.8 19.2 4.4 17.6 5 15.8A3.4 3.4 0 0 1 8.2 14Z"/>',
  wifi: '<path stroke-width="3" d="M3.4 9.4a12.4 12.4 0 0 1 17.2 0M7 13.4a7.2 7.2 0 0 1 10 0"/><circle cx="12" cy="17.6" r="2.1" fill="currentColor" stroke="none"/>',
  keyboard: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4.6 5.4H19.4A2.8 2.8 0 0 1 22.2 8.2V15.8A2.8 2.8 0 0 1 19.4 18.6H4.6A2.8 2.8 0 0 1 1.8 15.8V8.2A2.8 2.8 0 0 1 4.6 5.4ZM5.4 8.6V10.8H7.6V8.6ZM9 8.6V10.8H11.2V8.6ZM12.8 8.6V10.8H15V8.6ZM16.4 8.6V10.8H18.6V8.6ZM7.4 13.2V15.4H16.6V13.2Z"/>',
  info: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2.8 12a9.2 9.2 0 1 0 18.4 0a9.2 9.2 0 1 0 -18.4 0ZM10.5 7.6a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0ZM10.7 10.8H13.3V17H10.7Z"/>',
  // Sound outputs (with `monitor` and `volume2`).
  headphones: '<path stroke-width="3" d="M4.8 15V12a7.2 7.2 0 0 1 14.4 0V15"/><g fill="currentColor" stroke="none"><rect x="2.8" y="12.8" width="5.4" height="8" rx="2.2"/><rect x="15.8" y="12.8" width="5.4" height="8" rx="2.2"/></g>',
  // What's inside Power.
  lock: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6.6 10H17.4A2.6 2.6 0 0 1 20 12.6V18.8A2.6 2.6 0 0 1 17.4 21.4H6.6A2.6 2.6 0 0 1 4 18.8V12.6A2.6 2.6 0 0 1 6.6 10ZM10.5 15.7a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0Z"/><path stroke-width="2.8" d="M7.9 10.6V7.6a4.1 4.1 0 0 1 8.2 0V10.6"/>',
  sleep: '<path fill="currentColor" stroke-width="2" d="M20 14.6A8.4 8.4 0 1 1 9.4 4A6.9 6.9 0 0 0 20 14.6Z"/>',
  restart: '<path stroke-width="3.4" d="M18.9 13.4A7 7 0 1 1 16.6 6.7"/><path fill="currentColor" stroke-width="2" d="M19.6 3.6V9.2H14Z"/>',
  logout: '<path fill="currentColor" stroke="none" d="M6.4 3H11.6V21H6.4A2.8 2.8 0 0 1 3.6 18.2V5.8A2.8 2.8 0 0 1 6.4 3Z"/><path stroke-width="3" d="M14.6 12H20.4M17.4 8.4L20.8 12L17.4 15.6"/>',
  monitor: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4.8 3.2h14.4a2.8 2.8 0 0 1 2.8 2.8v8a2.8 2.8 0 0 1 -2.8 2.8h-14.4a2.8 2.8 0 0 1 -2.8 -2.8v-8a2.8 2.8 0 0 1 2.8 -2.8Z"/><path stroke-width="2.6" d="M12 17v3M8.4 20.4h7.2"/>',
  volume2: '<path fill="currentColor" stroke-width="2" d="M10.8 5.6L6.6 9H3.4V15H6.6L10.8 18.4Z"/><path stroke-width="2.6" d="M15.6 9a4.4 4.4 0 0 1 0 6M18.7 5.9a8.8 8.8 0 0 1 0 12.2"/>',
  windows: '<path fill="currentColor" stroke-width="1.6" d="M12 3.4L20.6 7.7L12 12L3.4 7.7Z"/><path stroke-width="2.4" d="M3.4 12.3L12 16.6L20.6 12.3M3.4 16.6L12 20.9L20.6 16.6"/>',
  play: '<path fill="currentColor" stroke-width="3" d="M7.6 5L18.4 12L7.6 19Z"/>',
  window: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5.8 3.6H18.2A3 3 0 0 1 21.2 6.6V8.2H2.8V6.6A3 3 0 0 1 5.8 3.6ZM2.8 10.2H21.2V17.4A3 3 0 0 1 18.2 20.4H5.8A3 3 0 0 1 2.8 17.4Z"/>',
  equal: '<path stroke-width="3.4" d="M5.6 8.8H18.4M5.6 15.2H18.4"/>',
  command: '<path stroke-width="3.4" d="M9.4 6.2L15.2 12L9.4 17.8"/>',
};

/** An icon's markup, sized by the launcher's CSS; '' for a name the set hasn't got. */
export const launcherIcon = name => (typeof name === 'string' && Object.hasOwn(paths, name)
  ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>` : '');
