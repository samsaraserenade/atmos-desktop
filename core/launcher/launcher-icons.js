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
  // Themes: Light is `theme`'s sun, Dark is `sleep`'s moon.
  black: '<path stroke-width="3" d="M4.6 12a7.4 7.4 0 1 0 14.8 0a7.4 7.4 0 1 0 -14.8 0"/>',
  // Settings' pages.
  brush: '<path fill="currentColor" stroke-width="1.6" d="M20.3 3.7a1.9 1.9 0 0 0 -2.8 0L9.6 12.3L11.9 14.6L20.3 6.5A1.9 1.9 0 0 0 20.3 3.7Z"/><path fill="currentColor" stroke-width="1.6" d="M8.2 14A3.4 3.4 0 0 1 10 19.6C8.4 21.2 5.6 20.9 3.4 20.4C4.8 19.2 4.4 17.6 5 15.8A3.4 3.4 0 0 1 8.2 14Z"/>',
  wifi: '<path stroke-width="3" d="M3.4 9.4a12.4 12.4 0 0 1 17.2 0M7 13.4a7.2 7.2 0 0 1 10 0"/><circle cx="12" cy="17.6" r="2.1" fill="currentColor" stroke="none"/>',
  keyboard: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4.6 5.4H19.4A2.8 2.8 0 0 1 22.2 8.2V15.8A2.8 2.8 0 0 1 19.4 18.6H4.6A2.8 2.8 0 0 1 1.8 15.8V8.2A2.8 2.8 0 0 1 4.6 5.4ZM5.4 8.6V10.8H7.6V8.6ZM9 8.6V10.8H11.2V8.6ZM12.8 8.6V10.8H15V8.6ZM16.4 8.6V10.8H18.6V8.6ZM7.4 13.2V15.4H16.6V13.2Z"/>',
  info: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M2.8 12a9.2 9.2 0 1 0 18.4 0a9.2 9.2 0 1 0 -18.4 0ZM10.5 7.6a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0ZM10.7 10.8H13.3V17H10.7Z"/>',
  // What a screenshot takes (Window is `window`, Screen `monitor`), and what a wallpaper does.
  region: '<path stroke-width="3" d="M4 8.6V6A2 2 0 0 1 6 4H8.6M15.4 4H18A2 2 0 0 1 20 6V8.6M20 15.4V18A2 2 0 0 1 18 20H15.4M8.6 20H6A2 2 0 0 1 4 18V15.4"/>',
  next: '<path fill="currentColor" stroke-width="2.6" d="M5.6 5.6L14.4 12L5.6 18.4Z"/><path stroke-width="3.2" d="M19 5.4V18.6"/>',
  paste: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M7.2 4H8.2A2.4 2.4 0 0 0 10.4 6.6H13.6A2.4 2.4 0 0 0 15.8 4H16.8A2.8 2.8 0 0 1 19.6 6.8V18.8A2.8 2.8 0 0 1 16.8 21.6H7.2A2.8 2.8 0 0 1 4.4 18.8V6.8A2.8 2.8 0 0 1 7.2 4Z"/><rect x="9.8" y="2.2" width="4.4" height="3" rx="1.4" fill="currentColor" stroke="none"/>',
  // What's inside Power.
  lock: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6.6 10H17.4A2.6 2.6 0 0 1 20 12.6V18.8A2.6 2.6 0 0 1 17.4 21.4H6.6A2.6 2.6 0 0 1 4 18.8V12.6A2.6 2.6 0 0 1 6.6 10ZM10.5 15.7a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0Z"/><path stroke-width="2.8" d="M7.9 10.6V7.6a4.1 4.1 0 0 1 8.2 0V10.6"/>',
  sleep: '<path fill="currentColor" stroke-width="2" d="M20 14.6A8.4 8.4 0 1 1 9.4 4A6.9 6.9 0 0 0 20 14.6Z"/>',
  restart: '<path stroke-width="3.4" d="M18.9 13.4A7 7 0 1 1 16.6 6.7"/><path fill="currentColor" stroke-width="2" d="M19.6 3.6V9.2H14Z"/>',
  logout: '<path fill="currentColor" stroke="none" d="M6.4 3H11.6V21H6.4A2.8 2.8 0 0 1 3.6 18.2V5.8A2.8 2.8 0 0 1 6.4 3Z"/><path stroke-width="3" d="M14.6 12H20.4M17.4 8.4L20.8 12L17.4 15.6"/>',
  theme: '<g fill="currentColor" stroke="none"><circle cx="12" cy="12" r="4.9"/></g><path stroke-width="2.6" d="M12 2.9v1M12 20.1v1M2.9 12h1M20.1 12h1M5.57 5.57l.7.7M17.73 17.73l.7.7M5.57 18.43l.7-.7M17.73 6.27l.7-.7"/>',
  colour: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M12 2.6C15.1 6.4 18.9 10 18.9 14.4A6.9 6.9 0 0 1 5.1 14.4C5.1 10 8.9 6.4 12 2.6Z"/>',
  font: '<path stroke-width="3.6" d="M5.2 5.4H18.8M12 5.4V19.4"/>',
  image: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5.8 3.4h12.399999999999999a3 3 0 0 1 3 3v11.2a3 3 0 0 1 -3 3h-12.399999999999999a3 3 0 0 1 -3 -3v-11.2a3 3 0 0 1 3 -3ZM6.4 8.9a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0 -3.8 0ZM5.6 17.6L9.9 12.9a.9 .9 0 0 1 1.3 0L13 14.8L15.2 12.2a.9 .9 0 0 1 1.4 0L18.6 14.8V16.8a.8 .8 0 0 1 -.8 .8Z"/>',
  search: '<path stroke-width="3.2" d="M4.6 10.4a5.8 5.8 0 1 0 11.6 0a5.8 5.8 0 1 0 -11.6 0"/><path stroke-width="3.8" d="M15.6 15.6L19.8 19.8"/>',
  camera: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M8.9 3.6h6.2a1.8 1.8 0 0 1 1.5 .8L17.8 6.2H19.4A2.8 2.8 0 0 1 22.2 9v8.6a2.8 2.8 0 0 1 -2.8 2.8H4.6A2.8 2.8 0 0 1 1.8 17.6V9A2.8 2.8 0 0 1 4.6 6.2H6.2L7.4 4.4a1.8 1.8 0 0 1 1.5 -.8ZM8.3 12.9a3.7 3.7 0 1 0 7.4 0a3.7 3.7 0 1 0 -7.4 0Z"/>',
  video: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4.8 5.4h7.4a3 3 0 0 1 3 3v7.199999999999999a3 3 0 0 1 -3 3h-7.4a3 3 0 0 1 -3 -3v-7.199999999999999a3 3 0 0 1 3 -3Z"/><path fill="currentColor" stroke-width="1.8" d="M18 12L21.6 8.6V15.4Z"/>',
  monitor: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M4.8 3.2h14.4a2.8 2.8 0 0 1 2.8 2.8v8a2.8 2.8 0 0 1 -2.8 2.8h-14.4a2.8 2.8 0 0 1 -2.8 -2.8v-8a2.8 2.8 0 0 1 2.8 -2.8Z"/><path stroke-width="2.6" d="M12 17v3M8.4 20.4h7.2"/>',
  volume2: '<path fill="currentColor" stroke-width="2" d="M10.8 5.6L6.6 9H3.4V15H6.6L10.8 18.4Z"/><path stroke-width="2.6" d="M15.6 9a4.4 4.4 0 0 1 0 6M18.7 5.9a8.8 8.8 0 0 1 0 12.2"/>',
  volumeX: '<path fill="currentColor" stroke-width="2" d="M10.8 5.6L6.6 9H3.4V15H6.6L10.8 18.4Z"/><path stroke-width="2.6" d="M15.9 9.3l5.2 5.4M21.1 9.3l-5.2 5.4"/>',
  // Side by side, which is what it does.
  sort: '<g fill="currentColor" stroke="none"><rect x="2.8" y="3" width="8.2" height="18" rx="2.2"/><rect x="13" y="3" width="8.2" height="8" rx="2.2"/><rect x="13" y="13" width="8.2" height="8" rx="2.2"/></g>',
  windows: '<path fill="currentColor" stroke-width="1.6" d="M12 3.4L20.6 7.7L12 12L3.4 7.7Z"/><path stroke-width="2.4" d="M3.4 12.3L12 16.6L20.6 12.3M3.4 16.6L12 20.9L20.6 16.6"/>',
  play: '<path fill="currentColor" stroke-width="3" d="M7.6 5L18.4 12L7.6 19Z"/>',
  window: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5.8 3.6H18.2A3 3 0 0 1 21.2 6.6V8.2H2.8V6.6A3 3 0 0 1 5.8 3.6ZM2.8 10.2H21.2V17.4A3 3 0 0 1 18.2 20.4H5.8A3 3 0 0 1 2.8 17.4Z"/>',
  file: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6.6 1.8H12.2V8.4A2 2 0 0 0 14.2 10.4H20.2V19.4A2.8 2.8 0 0 1 17.4 22.2H6.6A2.8 2.8 0 0 1 3.8 19.4V4.6A2.8 2.8 0 0 1 6.6 1.8ZM14.4 2.4L19.8 8.2H14.4Z"/>',
  equal: '<path stroke-width="3.4" d="M5.6 8.8H18.4M5.6 15.2H18.4"/>',
  command: '<path stroke-width="3.4" d="M9.4 6.2L15.2 12L9.4 17.8"/>',
};

/** An icon's markup, sized by the launcher's CSS; '' for a name the set hasn't got. */
export const launcherIcon = name => (typeof name === 'string' && Object.hasOwn(paths, name)
  ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>` : '');
