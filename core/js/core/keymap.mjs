/**
 * Every keyboard shortcut Atmos and Atmos Browser answer, in one table: what
 * Atmos's page listens for (window-keys.js, command-bar.js),
 * what a frame hands over before its extension's own code sees it (the SDK,
 * from `atmosKeys` in its init) and which of a frame's keys the page takes
 * at all (takenFromFrames), what Core takes before a web page sees it
 * (user-input.cjs shortcutFor, which requires this file), what Settings →
 * Hotkeys lists, and what Atmos Browser's new-tab page shows (its frame
 * reads the rows through the SDK: shortcutsForFrames). Plain data and pure
 * functions, for the page and for Node.
 *
 * A binding's `match`:
 *   ctrl   Ctrl (or Cmd on a Mac) held; must be exactly so
 *   alt    Alt held; must be exactly so (AltGr is Ctrl+Alt, so never ours)
 *   shift  true / false: must be so; left out: either
 *   keys   KeyboardEvent.key values (letters in lower case match either case)
 *   codes  KeyboardEvent.code values (a physical key, whatever it types)
 *
 * Groups:
 *   atmos    Atmos's own, from anywhere: its page, any frame (even while
 *            typing; an extension never sees them), any web page.
 *   browser  Atmos Browser's, in its panel and its pages.
 */

const BACKQUOTE = Object.freeze({ codes: ['Backquote'], keys: ['`'] });
// The \ | key: US \, UK's left of Z (IntlBackslash, whose key some layouts
// report as 'Unidentified').
const BACKSLASH = Object.freeze({ codes: ['IntlBackslash'], keys: ['\\', '|'] });

const binding = (id, group, label, display, match, extra = {}) => Object.freeze({
  id, group, label, display, match: Object.freeze({ ...match }), ...extra,
});

export const BINDINGS = Object.freeze([
  // ── Atmos ──
  binding('switcher', 'atmos', 'Switch panels', 'Alt+`',
    { alt: true, ctrl: false, shift: false, ...BACKQUOTE }),
  binding('command-bar', 'atmos', 'Launcher', 'Alt+\\',
    { alt: true, ctrl: false, ...BACKSLASH }),

  // ── Atmos Browser ──
  binding('focus-address', 'browser', 'Go to the address bar', 'Ctrl+L, F6', { ctrl: true, alt: false, keys: ['l'] }),
  binding('focus-address-f6', 'browser', null, null, { ctrl: false, alt: false, shift: false, keys: ['F6'] }, { command: 'focus-address' }),
  binding('new-tab', 'browser', 'New tab', 'Ctrl+T', { ctrl: true, alt: false, shift: false, keys: ['t'] }),
  binding('reopen-tab', 'browser', 'Reopen the last closed tab', 'Ctrl+Shift+T', { ctrl: true, alt: false, shift: true, keys: ['t'] }),
  binding('new-private-tab', 'browser', 'New private tab', 'Ctrl+Shift+N', { ctrl: true, alt: false, shift: true, keys: ['n'] }),
  binding('close-tab', 'browser', 'Close the tab', 'Ctrl+W', { ctrl: true, alt: false, keys: ['w', 'F4'] }),
  binding('next-tab', 'browser', 'Next tab', 'Ctrl+Tab', { ctrl: true, alt: false, shift: false, keys: ['Tab'] }),
  binding('previous-tab', 'browser', 'Previous tab', 'Ctrl+Shift+Tab', { ctrl: true, alt: false, shift: true, keys: ['Tab'] }),
  binding('next-tab-page', 'browser', null, null, { ctrl: true, alt: false, keys: ['PageDown'] }, { command: 'next-tab' }),
  binding('previous-tab-page', 'browser', null, null, { ctrl: true, alt: false, keys: ['PageUp'] }, { command: 'previous-tab' }),
  ...['1', '2', '3', '4', '5', '6', '7', '8'].map(digit => binding(`tab-${digit}`, 'browser',
    digit === '1' ? 'Go to tab 1 to 8' : null, digit === '1' ? 'Ctrl+1…8' : null, { ctrl: true, alt: false, keys: [digit] })),
  binding('last-tab', 'browser', 'Go to the last tab', 'Ctrl+9', { ctrl: true, alt: false, keys: ['9'] }),
  binding('reload', 'browser', 'Reload the page', 'Ctrl+R, F5', { ctrl: true, alt: false, shift: false, keys: ['r'] }),
  binding('reload-f5', 'browser', null, null, { ctrl: false, alt: false, shift: false, keys: ['F5'] }, { command: 'reload' }),
  binding('hard-reload', 'browser', 'Reload without the cache', 'Ctrl+Shift+R, Shift+F5', { ctrl: true, alt: false, shift: true, keys: ['r'] }),
  binding('hard-reload-f5', 'browser', null, null, { ctrl: false, alt: false, shift: true, keys: ['F5'] }, { command: 'hard-reload' }),
  binding('back', 'browser', 'Back', 'Alt+←', { ctrl: false, alt: true, shift: false, keys: ['ArrowLeft'] }),
  binding('forward', 'browser', 'Forward', 'Alt+→', { ctrl: false, alt: true, shift: false, keys: ['ArrowRight'] }),
  binding('find', 'browser', 'Find in the page', 'Ctrl+F', { ctrl: true, alt: false, keys: ['f'] }),
  binding('bookmark', 'browser', 'Bookmark the page', 'Ctrl+D', { ctrl: true, alt: false, shift: false, keys: ['d'] }),
  binding('history', 'browser', 'History', 'Ctrl+H', { ctrl: true, alt: false, shift: false, keys: ['h'] }),
  binding('downloads', 'browser', 'Downloads', 'Ctrl+J', { ctrl: true, alt: false, shift: false, keys: ['j'] }),
  binding('zoom-in', 'browser', 'Zoom in', 'Ctrl++', { ctrl: true, alt: false, keys: ['+', '='] }),
  binding('zoom-out', 'browser', 'Zoom out', 'Ctrl+−', { ctrl: true, alt: false, keys: ['-', '_'] }),
  binding('zoom-reset', 'browser', 'Actual size', 'Ctrl+0', { ctrl: true, alt: false, keys: ['0'] }),
  binding('print', 'browser', 'Print', 'Ctrl+P', { ctrl: true, alt: false, shift: false, keys: ['p'] }),
]);

/** The command a binding runs: its own `command`, else its id. */
export const commandOf = item => item.command || item.id;

/**
 * Whether a key event is a binding's. Takes a KeyboardEvent (or its init) or
 * Electron's before-input-event Input (control/alt/shift/meta).
 */
export function matches(item, event) {
  if (!item || !event) return false;
  const m = item.match;
  const ctrl = !!(event.ctrlKey ?? event.control) || !!(event.metaKey ?? event.meta);
  const alt = !!(event.altKey ?? event.alt);
  const shift = !!(event.shiftKey ?? event.shift);
  if (ctrl !== !!m.ctrl || alt !== !!m.alt) return false;
  if (m.shift !== undefined && shift !== m.shift) return false;
  const key = String(event.key ?? '');
  if (m.codes?.includes(String(event.code ?? ''))) return true;
  return !!m.keys?.some(k => k === key || (k.length === 1 && k === key.toLowerCase()));
}

/** The first binding of `group` (or any group) an event is, or null. */
export function bindingFor(event, group = null) {
  for (const item of BINDINGS) {
    if ((!group || item.group === group) && matches(item, event)) return item;
  }
  return null;
}

/** The id of Atmos's own binding an event is ('switcher', 'command-bar'), or null. */
export function atmosKeyFor(event) {
  return bindingFor(event, 'atmos')?.id || null;
}

/** Atmos's bindings as plain data, for a frame's SDK (its init's `atmosKeys`). */
export function atmosKeysForFrames() {
  return BINDINGS.filter(item => item.group === 'atmos').map(item => ({ id: item.id, ...item.match }));
}

/**
 * Whether Atmos's page takes a key a frame hands over (its SDK's `ui.key`,
 * which the frame host dispatches on the page): Atmos's own keys; Esc (with
 * Alt, it lets go of a held switcher); Alt+Shift+` (back one in it); F11 (a
 * panel's window full screen, or back); and the keys full-access extensions'
 * background frames declare (`globalCodes`), without Ctrl or Alt. Nothing
 * on the page takes any other, so no other is passed on: a frame's script
 * can make keys up.
 */
export function takenFromFrames(event, globalCodes = []) {
  if (!event) return false;
  const key = String(event.key ?? '');
  const ctrl = !!event.ctrlKey || !!event.metaKey;
  const alt = !!event.altKey;
  if (key === 'Escape' || key === 'F11' || atmosKeyFor(event)) return true;
  if (alt && !!event.shiftKey && !ctrl && event.code === 'Backquote') return true;
  return !ctrl && !alt && [...globalCodes].includes(String(event.code ?? ''));
}

/** Keys Settings lists that aren't in the table above (each is handled where it acts). */
const OTHER_ROWS = Object.freeze({
  atmos: [
    { id: 'reload-frame', label: 'Reload', display: 'Ctrl+R' },
    { id: 'escape', label: 'Close what\u2019s on top', display: 'Esc' },
  ],
});

/**
 * The Atmos session's own keys (Linux): the compositor's, which reach Atmos
 * through atmos-control or act by themselves (linux/hyprland.lua).
 */
export const SESSION_ROWS = Object.freeze([
  { id: 'super-tap', label: 'Launcher', display: 'Super' },
  { id: 'snip', label: 'Screenshot of an area', display: 'Super+Shift+S, Print' },
  { id: 'snip-screen', label: 'Screenshot of the screen', display: 'Super+Shift+F, Shift+Print' },
  { id: 'record', label: 'Record the screen, and stop', display: 'Super+Shift+R' },
  { id: 'clipboard', label: 'Clipboard history', display: 'Super+V' },
  { id: 'order', label: 'Order Windows, and back', display: 'Super+O' },
  { id: 'files', label: 'Files', display: 'Super+E' },
  { id: 'device-monitor', label: 'Device Monitor', display: 'Ctrl+Shift+Esc' },
  { id: 'lock', label: 'Lock', display: 'Super+L' },
  { id: 'switch-windows', label: 'Switch windows', display: 'Alt+Tab' },
  { id: 'close-window', label: 'Close the window, or shut down from the desktop', display: 'Alt+F4' },
  { id: 'canvas-pan', label: 'Move the canvas', display: 'Super+Drag, a drag of the desktop' },
  { id: 'canvas-zoom', label: 'Zoom the canvas', display: 'Super+Wheel, Super+-, Super+=' },
  { id: 'canvas-fit', label: 'Every window in view', display: 'Super+Tab, Super+A' },
  { id: 'canvas-home', label: 'Back to 100 %', display: 'Super+0, Esc' },
  { id: 'volume', label: 'Volume', display: 'Volume keys' },
  { id: 'media', label: 'Media', display: 'Media keys' },
  { id: 'log-out', label: 'Lock, sleep, restart, shut down or log out (twice: log out now)', display: 'Ctrl+Alt+Delete' },
].map(Object.freeze));

/**
 * Atmos's and its apps' shortcuts: [{ group, title, rows: [{ id, label, display }] }]. The desktop's own keys
 * aren't among them: frames are given these (shortcutsForFrames), and those are Settings' alone.
 */
export function shortcutSections() {
  const titles = { atmos: 'Atmos', browser: 'Atmos Browser' };
  const sections = Object.keys(titles).map(group => ({
    group,
    title: titles[group],
    rows: [
      ...BINDINGS.filter(item => item.group === group && item.display).map(item => ({ id: item.id, label: item.label, display: item.display })),
      ...(OTHER_ROWS[group] || []),
    ],
  }));
  return sections;
}

/**
 * What Settings → Keyboard lists (2 Nov): the desktop's keys and Atmos's. An
 * app's are its own to show (Atmos Browser's new tab, shortcutsForFrames).
 */
export function settingsShortcutSections() {
  return [{ group: 'session', title: 'Desktop', rows: [...SESSION_ROWS] }, ...shortcutSections().filter(section => section.group !== 'browser')];
}

/** A display string as keys to draw: 'Ctrl+L, F6' → [['Ctrl', 'L'], ['F6']]; 'Ctrl++' → [['Ctrl', '+']]. */
export function displayKeys(display) {
  return String(display || '').split(', ').map(alternative => alternative.split(/\+(?=.)/));
}

/**
 * The shortcuts as an extension's frame may read them (its init's
 * `shortcuts`; the SDK's atmos.shortcuts.list): Atmos's and Atmos Browser's
 * rows, to show and nothing more. Only
 * what's drawn (a label, the keys as text), never a binding's match rules,
 * and nothing of any extension's: the same for every frame.
 * [{ group, title, rows: [{ id, label, display, keys: [['Ctrl', 'L'], ['F6']] }] }]
 */
export function shortcutsForFrames() {
  return shortcutSections().map(section => ({
    group: section.group,
    title: section.title,
    rows: section.rows.map(row => ({ id: row.id, label: row.label, display: row.display, keys: displayKeys(row.display) })),
  }));
}
