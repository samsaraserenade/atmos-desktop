'use strict';
/**
 * What of Chromium's own input is you using a page or a frame, and which keys are Atmos's before they're the page's:
 * for its windows (input-clocks.cjs), and for web pages (the engine an extension brings: web-seat.cjs).
 */
const keymap = require('./keymap.mjs');

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'ScrollLock',
  'Fn', 'FnLock', 'Hyper', 'Super', 'Symbol', 'SymbolLock', 'OS']);

/**
 * Atmos's and the browser's own shortcuts, taken before a page sees them
 * (Electron's before-input-event): a command name ('switcher', 'command-bar',
 * or one of the browser's), or null for keys that
 * belong to the page. The table is keymap.mjs, shared with Atmos's page, the
 * SDK and Settings. Single keys are never taken from a page.
 */
function shortcutFor(input) {
  if (!input || input.type !== 'keyDown') return null;
  const item = keymap.bindingFor(input);
  return item ? keymap.commandOf(item) : null;
}

/**
 * Whether an input event Electron reports for a page is the user using it
 * (HTML's activation-triggering events, as Chromium has them): a mouse
 * button pressed, a tap, or a key pressed that the page gets (not one held
 * down and repeating, not Escape or a modifier alone, not the browser's
 * own shortcut). `input` is a before-input-event Input, a
 * before-mouse-event MouseInputEvent or an input-event InputEvent.
 */
function activatesUser(input) {
  if (!input || typeof input.type !== 'string') return false;
  if (input.type === 'mouseDown' || input.type === 'touchEnd' || input.type === 'gestureTap') return true;
  if (input.type !== 'keyDown' && input.type !== 'rawKeyDown') return false;
  const key = String(input.key || '');
  if (input.isAutoRepeat || !key || key === 'Escape' || MODIFIER_KEYS.has(key)) return false;
  return shortcutFor({ ...input, type: 'keyDown' }) === null;
}

module.exports = { shortcutFor, activatesUser };
