/**
 * The terminal panel's pure parts (terminal-panel.js), tested on their own:
 * its colours from Atmos's theme, what its keys do, its tabs' names, and
 * what a paste may carry.
 */

// The 16 ANSI colours: black, red, green, yellow, blue, magenta, cyan,
// white, then their bright forms. Soft on Atmos Dark; deeper on Atmos Light
// so they read on white.
const DARK = Object.freeze([
  '#2a2a30', '#f87171', '#4ade80', '#facc15', '#60a5fa', '#c084fc', '#22d3ee', '#d4d4d8',
  '#52525b', '#fca5a5', '#86efac', '#fde047', '#93c5fd', '#d8b4fe', '#67e8f9', '#fafafa',
]);
const LIGHT = Object.freeze([
  '#27272a', '#b91c1c', '#15803d', '#a16207', '#1d4ed8', '#7e22ce', '#0e7490', '#a1a1aa',
  '#52525b', '#dc2626', '#16a34a', '#ca8a04', '#2563eb', '#9333ea', '#0891b2', '#d4d4d8',
]);
const NAMES = Object.freeze(['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']);

/** "255, 255, 255" (a theme's --ink-rgb) → [255, 255, 255], or the fallback. */
function rgb(value, fallback) {
  const parts = String(value || '').split(',').map(part => Number(part.trim()));
  return parts.length === 3 && parts.every(part => Number.isInteger(part) && part >= 0 && part <= 255) ? parts : fallback;
}

/**
 * xterm.js's theme for Atmos's: its ink for text and the cursor, its
 * workspace colour behind, a selection of the ink at a quarter, and the
 * palette for light or dark.
 */
export function terminalTheme({ light = false, ink, background } = {}) {
  const [r, g, b] = rgb(ink, light ? [24, 24, 27] : [255, 255, 255]);
  const [br, bg, bb] = rgb(background, light ? [244, 244, 245] : [5, 5, 6]);
  const palette = light ? LIGHT : DARK;
  const theme = {
    foreground: `rgb(${r}, ${g}, ${b})`,
    background: `rgb(${br}, ${bg}, ${bb})`,
    cursor: `rgb(${r}, ${g}, ${b})`,
    cursorAccent: `rgb(${br}, ${bg}, ${bb})`,
    selectionBackground: `rgba(${r}, ${g}, ${b}, 0.25)`,
  };
  NAMES.forEach((name, index) => {
    theme[name] = palette[index];
    theme[`bright${name[0].toUpperCase()}${name.slice(1)}`] = palette[index + 8];
  });
  return theme;
}

/**
 * What a key does in the terminal, before the shell gets it, or null (the
 * shell's). The keys of Linux's terminals (GNOME Terminal's, Konsole's):
 * Ctrl+Shift for the terminal's own, as Ctrl alone is the shell's (Ctrl+C
 * interrupts, Ctrl+W deletes a word, Ctrl+N is the next line of history,
 * and editors in it use them all). By the key's place (code), so it's the
 * same on any layout. Returns 'copy', 'paste', 'select-all', 'new', 'close',
 * 'next', 'previous', 'move-right', 'move-left', { tab: n } (Alt+1–9),
 * 'zoom-in', 'zoom-out', 'zoom-reset', 'page-up', 'page-down', 'top',
 * 'bottom'.
 */
export function tabKeyAction(event) {
  if (!event || event.metaKey) return null;
  const { ctrlKey: ctrl, shiftKey: shift, altKey: alt, code, key } = event;
  // Alt+1 to Alt+9: that tab (GNOME Terminal's). Never with Ctrl: AltGr is Ctrl+Alt.
  if (alt && !ctrl && !shift) {
    const digit = /^Digit([1-9])$/.exec(String(code || ''));
    return digit ? { tab: Number(digit[1]) } : null;
  }
  if (alt) return null;
  // Shift alone: the scrollback (Shift+Insert pastes, as in xterm).
  if (shift && !ctrl) return { PageUp: 'page-up', PageDown: 'page-down', Home: 'top', End: 'bottom', Insert: 'paste' }[key] || null;
  if (!ctrl) return null;
  if (shift) {
    const action = { KeyC: 'copy', KeyV: 'paste', KeyA: 'select-all', KeyT: 'new', KeyW: 'close', Tab: 'previous', PageDown: 'move-right', PageUp: 'move-left' }[code];
    if (action) return action;
  } else {
    const action = { Tab: 'next', PageDown: 'next', PageUp: 'previous', Insert: 'copy' }[code] || { PageDown: 'next', PageUp: 'previous' }[key];
    if (action) return action;
  }
  // The text's size: Ctrl and + (= unshifted on many layouts), -, 0, or the keypad's.
  if (code === 'Equal' || code === 'NumpadAdd' || key === '+') return 'zoom-in';
  if (!shift && (code === 'Minus' || code === 'NumpadSubtract')) return 'zoom-out';
  if (!shift && (code === 'Digit0' || code === 'Numpad0')) return 'zoom-reset';
  return null;
}

/** The terminal's text size after a zoom step: 13 by default, 8 to 32. */
export function zoomedSize(size, action, base = 13) {
  if (action === 'zoom-reset') return base;
  const next = (Number.isFinite(size) ? size : base) + (action === 'zoom-in' ? 1 : action === 'zoom-out' ? -1 : 0);
  return Math.min(32, Math.max(8, next));
}

/** A tab's name: what its shell titled it (shortened), else "Terminal <n>". */
export function tabLabel({ title, number }) {
  const text = String(title || '').replace(/\s+/g, ' ').trim();
  if (!text) return `Terminal ${number}`;
  return text.length > 28 ? `${text.slice(0, 27)}…` : text;
}

/**
 * Pasted text as the shell gets it: no control characters but tab and the
 * line ends. An ESC from the clipboard could end bracketed paste early
 * (\x1b[201~) and run the rest as if typed, so C0 (but \t, \n and \r),
 * DEL and C1 go. Several lines still paste as several lines.
 */
export function pasteText(text) {
  return String(text ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
}
