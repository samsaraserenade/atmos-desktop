/**
 * The terminal panel's pure parts (terminal-panel.js), tested on their own:
 * its colours from Atmos's theme, what its keys do, its tabs' names, what a
 * paste may carry, and what in its text can be pressed.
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

/** `text` in pieces of at most `max` characters, in order, never cut inside one (a big paste: the host takes 64K at a time). */
export function pieces(text, max = 60000) {
  const out = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + max);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

/**
 * What a key does in the terminal, before the shell gets it, or null (the
 * shell's). The keys of Linux's terminals (GNOME Terminal's, Konsole's):
 * Ctrl+Shift for the terminal's own, as Ctrl alone is the shell's (Ctrl+C
 * interrupts, Ctrl+N is the next line of history, and editors in it use
 * them all), but for Ctrl+W, which closes the tab as in Atmos's other apps
 * (25 Dec, you); Ctrl+Backspace deletes a word in its place. By the letter typed (AZERTY's Z
 * is where W is), and by the key's place where that's no Latin letter. Returns 'copy', 'paste', 'select-all', 'new', 'close',
 * 'next', 'previous', 'move-right', 'move-left', { tab: n } (Alt+1–9),
 * 'zoom-in', 'zoom-out', 'zoom-reset', 'page-up', 'page-down', 'top',
 * 'bottom', 'new-line' (Shift+Enter), 'delete-word'.
 */
export function tabKeyAction(event) {
  if (!event || event.metaKey) return null;
  const { ctrlKey: ctrl, shiftKey: shift, altKey: alt, key } = event;
  const code = /^[a-z]$/i.test(key || '') ? `Key${key.toUpperCase()}` : event.code;
  // Alt+1 to Alt+9: that tab (GNOME Terminal's). Never with Ctrl: AltGr is Ctrl+Alt.
  if (alt && !ctrl && !shift) {
    const digit = /^Digit([1-9])$/.exec(String(code || ''));
    return digit ? { tab: Number(digit[1]) } : null;
  }
  if (alt) return null;
  // Shift alone: the scrollback (Shift+Insert pastes, as in xterm).
  // Shift+Enter too: a new line where the program has them (Claude Code, Codex), Enter in a shell.
  if (shift && !ctrl) return { Enter: 'new-line', PageUp: 'page-up', PageDown: 'page-down', Home: 'top', End: 'bottom', Insert: 'paste' }[key] || null;
  if (!ctrl) return null;
  if (shift) {
    const action = { KeyC: 'copy', KeyV: 'paste', KeyA: 'select-all', KeyT: 'new', KeyW: 'close', Tab: 'previous', PageDown: 'move-right', PageUp: 'move-left' }[code];
    if (action) return action;
  } else {
    const action = { KeyW: 'close', Backspace: 'delete-word', Tab: 'next', PageDown: 'next', PageUp: 'previous', Insert: 'copy' }[code] || { PageDown: 'next', PageUp: 'previous' }[key];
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

// What a web address or a path printed in a terminal can't hold: a space, quotes, and the
// box drawing a full-screen program frames its text with. A word for a path stops at
// brackets and a shell's punctuation too.
const WEB_IN_TEXT = /\bhttps?:\/\/[^\s"'<>`\\^{|}─-▟]+/gi;
const WORD_IN_TEXT = /(?:\\ |[^\s"'<>`\\^{|}()[\],;=*?$&─-▟])+/g;
// A path in quotes, as a shell or ls prints one with a space in it: 'My Files/a.txt'.
// The quotes stand apart from the words around them, so an apostrophe (it's, don't) isn't one.
const QUOTED_IN_TEXT = /(?<![^\s=(:])(["'])([^"'\s][^"'\n]*\/[^"'\n]*?)\1(?=$|[\s:.,;)])/g;
// Paths in one line of text checked at once (each is asked of the main process).
const MOST_PATHS = 16;
const CLOSES = Object.freeze({ ')': '(', ']': '[' });

/** A web address without what ended the sentence around it; a closing bracket stays if the address opened it. */
function trimmedAddress(text) {
  let end = text.length;
  while (end > 0) {
    const last = text[end - 1];
    const opener = CLOSES[last];
    const shut = opener && text.slice(0, end).split(last).length > text.slice(0, end).split(opener).length;
    if (!shut && !/[.,:;!?*_~]/.test(last)) break;
    end--;
  }
  return text.slice(0, end);
}

/** The path in a word as a program printed it (core/main.js:12:3 is core/main.js), or null. Only with a slash: "word" alone isn't one. */
function printedPath(word) {
  const match = /^([^:]+)(?::\d+(?::\d+)?)?:?$/.exec(word);
  if (!match) return null;
  const path = match[1].replace(/([^./])\.$/, '$1');
  if (!path.includes('/') || /^\/+$/.test(path) || (path.startsWith('~') && !path.startsWith('~/'))) return null;
  return path;
}

/**
 * What a link in a terminal goes to: { kind: 'web', href } for the browser, { kind:
 * 'file' } for a file:// link (`ls --hyperlink`), or null. A terminal's text comes from
 * whatever a program printed, so nothing else is followed: no javascript:, no other
 * program's scheme.
 */
export function linkTarget(uri) {
  let url;
  try { url = new URL(uri); } catch { return null; }
  if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') return { kind: 'web', href: url.href };
  return url.protocol === 'file:' ? { kind: 'file' } : null;
}

/**
 * The web addresses and possible paths in a line of a terminal's text, by where they are
 * in it: { start, end, kind: 'web' | 'path', target }. A path is only a candidate: it's a
 * link once the main process finds it there (terminal-host.cjs locate).
 */
export function linksIn(text) {
  const links = [];
  for (const match of String(text ?? '').matchAll(WEB_IN_TEXT)) {
    const address = trimmedAddress(match[0]);
    if (linkTarget(address)) links.push({ start: match.index, end: match.index + address.length, kind: 'web', target: address });
  }
  let paths = 0;
  const quoted = [];
  for (const match of String(text ?? '').matchAll(QUOTED_IN_TEXT)) {
    const start = match.index + 1, end = start + match[2].length;
    if (links.some(link => start < link.end && link.start < end)) continue;
    const path = printedPath(match[2]);
    if (!path || !path.includes(' ')) continue;
    quoted.push({ start: match.index, end: match.index + match[0].length });
    if (paths === MOST_PATHS) break;
    paths++;
    links.push({ start, end: start + match[2].replace(/[.:]$/, '').length, kind: 'path', target: path });
  }
  for (const match of String(text ?? '').matchAll(WORD_IN_TEXT)) {
    if (paths === MOST_PATHS) break;
    const end = match.index + match[0].length;
    if (links.some(link => link.kind === 'web' && match.index < link.end && link.start < end)) continue;
    if (quoted.some(span => match.index < span.end && span.start < end)) continue;
    // A space written as "\ " (as a shell, or ls, prints it) is part of the path.
    const path = printedPath(match[0].replace(/\\ /g, ' '));
    if (!path) continue;
    paths++;
    // The whole word pressed, its line number too; only the path is looked for.
    links.push({ start: match.index, end: match.index + match[0].replace(/[.:]$/, '').length, kind: 'path', target: path });
  }
  return links.sort((a, b) => a.start - b.start);
}

/**
 * What a press on a link does: 'now', 'soon' (once it's clear it isn't a double click,
 * which selects a word), or null. A click opens it, unless it was to clear a selection,
 * was a drag, or the program running takes the mouse: Ctrl+click opens it there too.
 * The other buttons and modifiers keep their own meaning (middle pastes, Shift extends
 * a selection), xterm tells a link of any button's release.
 */
export function linkPress({ button = 0, ctrl = false, otherModifier = false, clicks = 1, dragged = false, hadSelection = false, mouseTaken = false } = {}) {
  if (button !== 0 || otherModifier || dragged) return null;
  if (ctrl) return 'now';
  if (mouseTaken || hadSelection || clicks > 1) return null;
  return 'soon';
}

/**
 * Whether what a program sent asks for you: OSC 9 with a message (iTerm2's; 9;4 and the like are ConEmu's progress),
 * 777 "notify" (urxvt's, Ghostty's) or 99 (kitty's, but its questions and closings). The bell does too.
 */
export function asksForYou(code, data) {
  const text = String(data ?? '');
  if (code === 9) return text !== '' && !/^\d+(;|$)/.test(text);
  if (code === 777) return text.startsWith('notify;');
  if (code === 99) return !/^[^;]*p=(\?|close|alive)/.test(text);
  return false;
}

/**
 * Files dropped on the terminal as typed: each path, quoted for the shell where it needs it, and a space after. One
 * with a control character in its name (a line end would run what's before it) is left out.
 */
export function droppedText(paths) {
  const typed = (Array.isArray(paths) ? paths : []).filter(path => typeof path === 'string' && path.startsWith('/') && !/[\x00-\x1f\x7f-\x9f]/.test(path))
    .map(path => (/^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replace(/'/g, "'\\''")}'`));
  return typed.length ? `${typed.join(' ')} ` : '';
}

/** The local paths of a text/uri-list (a drag that carried addresses, not files). */
export function uriListPaths(text) {
  return String(text ?? '').split(/\r?\n/).filter(line => line.startsWith('file:///')).map(line => {
    try { return decodeURIComponent(new URL(line).pathname); } catch { return null; }
  }).filter(Boolean);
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
