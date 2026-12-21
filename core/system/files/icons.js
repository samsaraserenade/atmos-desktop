/**
 * Atmos Files' own icons, one family (docs/ATMOS_FILES.md, Phase 0: "own
 * icon set", not the system's icon theme): the toolbar's and the sidebar's
 * as Atmos's other icons are (24-point grid, 1.6 strokes, currentColor), and
 * a two-tone set for what's in a folder, each kind tinted (files.css
 * --kind), drawn at any size. Static markup only: no name or path is ever
 * put into these strings.
 */

const ui = body => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const UI = Object.freeze({
  back: ui('<path d="M15 5l-7 7 7 7"/>'),
  forward: ui('<path d="M9 5l7 7-7 7"/>'),
  up: ui('<path d="M12 19V5M5 12l7-7 7 7"/>'),
  down: ui('<path d="M12 5v14M5 12l7 7 7-7"/>'),
  refresh: ui('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  search: ui('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>'),
  subfolders: ui('<path d="M4 4v12.5a1.5 1.5 0 0 0 1.5 1.5H10M4 9h6"/><rect x="11.5" y="6.5" width="8.5" height="5" rx="1.3"/><rect x="11.5" y="15.5" width="8.5" height="5" rx="1.3"/>'),
  showFolder: ui('<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/><path d="M12 10.5v6M9.5 14l2.5 2.5 2.5-2.5"/>'),
  list: ui('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="2.4"/>'),
  // The size slider's ends (sections' zoom): small things, a large one.
  zoomSmall: ui('<rect x="5" y="5" width="5" height="5" rx="1"/><rect x="14" y="5" width="5" height="5" rx="1"/><rect x="5" y="14" width="5" height="5" rx="1"/><rect x="14" y="14" width="5" height="5" rx="1"/>'),
  zoomLarge: ui('<rect x="4" y="4" width="16" height="16" rx="2.5"/>'),
  // Immersive: pictures of their own widths, edge to edge, in rows.
  more: ui('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="2.6"/>'),
  play: ui('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>'),
  pause: ui('<path d="M8.5 6v12M15.5 6v12" stroke-width="3"/>'),
  plus: ui('<path d="M12 5v14M5 12h14"/>'),
  close: ui('<path d="M6 6l12 12M18 6 6 18"/>'),
  check: ui('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  newFolder: ui('<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/><path d="M12 11v6M9 14h6"/>'),
  home: ui('<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>'),
  desktop: ui('<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M9 20h6M12 16.5V20"/>'),
  documents: ui('<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M9.5 13h6M9.5 16.5h6"/>'),
  downloads: ui('<path d="M12 4v11M7 10.5l5 5 5-5"/><path d="M5 19.5h14"/>'),
  pictures: ui('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m5 18 5-5.5 3.5 3.5 2-2 4 4"/>'),
  videos: ui('<rect x="3" y="5.5" width="13" height="13" rx="2.5"/><path d="m16 10.5 5-3v9l-5-3"/>'),
  music: ui('<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>'),
  trash: ui('<path d="M4.5 7h15M10 4h4a1 1 0 0 1 1 1v2H9V5a1 1 0 0 1 1-1zM6.5 7l1 12a1.5 1.5 0 0 0 1.5 1.4h6a1.5 1.5 0 0 0 1.5-1.4l1-12"/><path d="M10.2 11v6M13.8 11v6"/>'),
  drive: ui('<rect x="3" y="7" width="18" height="10" rx="2.5"/><path d="M7 12h.01M16 12h2" stroke-width="2"/>'),
  // Eject: a triangle over a bar (a removable drive, safe to pull out).
  eject: ui('<path d="M12 5.5 5.5 13h13z"/><path d="M5.5 17.5h13"/>'),
  usb: ui('<path d="M9 3h6v6H9zM7 9h10v9a3 3 0 0 1-3 3h-4a3 3 0 0 1-3-3z"/><path d="M11 5.5h.01M13 5.5h.01"/>'),
  root: ui('<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>'),
  bookmark: ui('<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/>'),
  // A tag (Atmos Files' tags): a label's outline and its hole.
  tag: ui('<path d="M4 4.8V11a1.5 1.5 0 0 0 .44 1.06l7.6 7.6a1.5 1.5 0 0 0 2.12 0l5.5-5.5a1.5 1.5 0 0 0 0-2.12l-7.6-7.6A1.5 1.5 0 0 0 11 4H4.8a.8.8 0 0 0-.8.8z"/><circle cx="8.4" cy="8.4" r="1.3"/>'),
  // An archive: a box with a zip down its middle (Compress to ZIP).
  archive: ui('<path d="M4 7.5 6 4h12l2 3.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 7.5h16M12 4v2M12 9v1.5M12 12.5V14"/><rect x="10.5" y="15" width="3" height="3" rx=".6"/>'),
  // A new text file: a page with a plus.
  newFile: ui('<path d="M14 3.5H7A2.5 2.5 0 0 0 4.5 6v12A2.5 2.5 0 0 0 7 20.5h10a2.5 2.5 0 0 0 2.5-2.5V9z"/><path d="M14 3.5V9h5.5"/><path d="M12 12v6M9 15h6"/>'),
  // Duplicate: two sheets, a plus on the front one.
  duplicate: ui('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/><path d="M14 11v6M11 14h6"/>'),
  // Convert: two arrows turning one into the other.
  convert: ui('<path d="M4 9h13l-3.5-3.5"/><path d="M20 15H7l3.5 3.5"/>'),
  // The preview panel: a window with its right part set off.
  preview: ui('<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M14 4.5v15"/><path d="M16.5 8.5h1.5M16.5 11.5h1.5"/>'),
  // Applications: four tiles.
  apps: ui('<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>'),
  folder: ui('<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/>'),
  restore: ui('<path d="M4 11a8 8 0 1 1 2.3 5.7"/><path d="M4 4v7h7"/>'),
  sortUp: ui('<path d="M12 18V6M7 11l5-5 5 5"/>'),
  sortDown: ui('<path d="M12 6v12M7 13l5 5 5-5"/>'),
  eye: ui('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  info: ui('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8h.01" stroke-width="1.9"/>'),
  copy: ui('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>'),
  cut: ui('<circle cx="6.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/><path d="M8.5 16 19 4M15.5 16 5 4"/>'),
  paste: ui('<path d="M9 4h6v3H9z"/><path d="M15 5.5h2.5A1.5 1.5 0 0 1 19 7v12.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5V7a1.5 1.5 0 0 1 1.5-1.5H9"/>'),
  rename: ui('<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="M14 8l2.8 2.8"/>'),
  open: ui('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>'),
  tab: ui('<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18M9 5v4"/>'),
  undo: ui('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
});

/** The sidebar's icon for a place. */
export const placeIcon = id => UI[{ home: 'home', desktop: 'desktop', documents: 'documents', downloads: 'downloads', pictures: 'pictures', videos: 'videos', music: 'music', trash: 'trash', apps: 'apps', root: 'root' }[id]] || UI.folder;

// What's in a folder: a page with a folded corner and the kind's mark, or a folder.
const PAGE = '<path class="fi-page" d="M13 4.5h16.5l8.5 8.5v28.5a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2v-35a2 2 0 0 1 2-2z"/><path class="fi-fold" d="M29.5 4.5v6.5a2 2 0 0 0 2 2H38"/>';
const page = mark => `<svg class="fi" viewBox="0 0 48 48" aria-hidden="true">${PAGE}<g class="fi-mark">${mark}</g></svg>`;
const FOLDER = '<path class="fi-folder-back" d="M4 13a3 3 0 0 1 3-3h10.5l4 4H41a3 3 0 0 1 3 3v20a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z"/><path class="fi-folder-front" d="M4 19.5a3 3 0 0 1 3-3h34a3 3 0 0 1 3 3V37a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z"/>';

const KIND = Object.freeze({
  folder: `<svg class="fi fi-folder" viewBox="0 0 48 48" aria-hidden="true">${FOLDER}</svg>`,
  'folder-link': `<svg class="fi fi-folder" viewBox="0 0 48 48" aria-hidden="true">${FOLDER}<path class="fi-badge" d="M20 33.5c0-4 3-6.5 7.5-6.5H30m-3-3 3 3-3 3"/></svg>`,
  file: page(''),
  text: page('<path d="M17 22h14M17 26.5h14M17 31h14M17 35.5h9"/>'),
  document: page('<path d="M17 21h14M17 25.5h14M17 30h14M17 34.5h10"/><path d="M17 21h5" stroke-width="3"/>'),
  image: page('<circle cx="19.5" cy="23.5" r="2.4"/><path d="M15.5 37l7.5-8.5 5 5 3-3 4.5 6.5z" class="fi-fill"/>'),
  video: page('<rect x="15" y="21.5" width="18" height="14" rx="2.5"/><path d="M22 25.2v6.6l5.4-3.3z" class="fi-fill"/>'),
  audio: page('<path d="M21 34.5V22.5l10-2v11.5"/><circle cx="18.6" cy="34.5" r="2.6" class="fi-fill"/><circle cx="28.6" cy="32" r="2.6" class="fi-fill"/>'),
  pdf: page('<rect x="14.5" y="26.5" width="19" height="9.5" rx="2" class="fi-fill"/><path class="fi-on-fill" d="M17.3 33.5v-4.6h1.6a1.3 1.3 0 0 1 0 2.6h-1.6M22.4 33.5v-4.6h1.2a2.3 2.3 0 0 1 0 4.6zM28.4 33.5v-4.6h2.6M28.4 31.2h2"/>'),
  ebook: page('<path d="M16 22.5h6a2.5 2.5 0 0 1 2.5 2.5v11.5a2 2 0 0 0-2-2H16zM32 22.5h-6a2.5 2.5 0 0 0-1.5.5"/><path d="M32 22.5v12h-6.5a2 2 0 0 0-1 .3"/>'),
  archive: page('<path d="M24 5v3M24 10v3M24 15v3M24 20v3"/><rect x="20.5" y="25" width="7" height="8" rx="1.5" class="fi-fill"/><path class="fi-on-fill" d="M22.8 29h2.4"/>'),
  spreadsheet: page('<rect x="15" y="21.5" width="18" height="14.5" rx="1.5"/><path d="M15 26.5h18M15 31.2h18M21 21.5V36"/>'),
  presentation: page('<rect x="15" y="21.5" width="18" height="11.5" rx="1.5"/><path d="M24 33v3.5M20.5 36.5h7"/><path d="M19 29l3-3 2.5 2 4-4.5" />'),
  code: page('<path d="M20 24.5 16 29l4 4.5M28 24.5l4 4.5-4 4.5M25.6 22.5l-3.2 13"/>'),
  font: page('<path d="M16 35.5l4.5-13 4.5 13M17.6 31h5.8M29.5 28v7.5M29.5 30.5c0-1.6 1-2.6 2.5-2.6"/>'),
  // An installed app without an icon of its own: four tiles, not a page.
  app: '<svg class="fi" viewBox="0 0 48 48" aria-hidden="true"><g class="fi-mark"><rect x="9" y="9" width="12.5" height="12.5" rx="3"/><rect x="26.5" y="9" width="12.5" height="12.5" rx="3"/><rect x="9" y="26.5" width="12.5" height="12.5" rx="3"/><rect x="26.5" y="26.5" width="12.5" height="12.5" rx="3"/></g></svg>',
  program: page('<rect x="15" y="22" width="18" height="13.5" rx="2"/><path d="M18.5 26.5l3 2.5-3 2.5M23.5 32h5"/>'),
  broken: page('<path d="M20.5 27.5l-2 2a3 3 0 0 0 4.2 4.2l2-2M27.5 30.5l2-2a3 3 0 0 0-4.2-4.2l-2 2M17 23l14 14"/>'),
  special: page('<path d="M24 22l6 7-6 7-6-7z"/>'),
});
/** The icon for a kind (model.js kindOf). */
export const kindIcon = kind => KIND[kind] || KIND.file;
