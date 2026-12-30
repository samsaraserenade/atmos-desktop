/**
 * Atmos's own keys in a window other than the desktop window, in the Atmos
 * session with the shell's windows: a panel's window (panel.html) or one
 * of the shell's (shell.html). Whichever window has the keyboard, they do
 * what they do in the desktop window (keymap.mjs; Settings → Keyboard
 * shortcuts): the command bar (Alt+\), and the keys full-access extensions' boot frames declare (none now),
 * outside a field. The main process passes each to the desktop window
 * (main.js shell:shortcut), which acts as if it had been pressed there.
 * Keys a frame here hands over (its SDK) arrive as keydowns on this
 * document, as in the desktop window. Taken on the window, before the
 * page's own handlers (shortcuts.js, which modules here may also give
 * handlers of their own for these keys); shortcuts.js keeps Esc's stack.
 */
import { atmosKeyFor } from './keymap.mjs';

const ATMOS_KEYS = ['command-bar'];
const typing = target => !!target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

/** One of Atmos's keys pressed here, or taken from a web page here (Atmos Browser's window): to the desktop window. */
export function forwardShortcut(id, { repeat = false } = {}) {
  if (ATMOS_KEYS.includes(id) && !repeat) window.atmosCore?.atmosShortcut?.(id);
}

/** Follow Atmos's keys here. `bootKeys`: the key codes boot frames declared (main.js says which). */
export function forwardAtmosKeys({ bootKeys = [] } = {}) {
  const core = window.atmosCore;
  if (!core?.atmosShortcut) return;
  window.addEventListener('keydown', event => {
    const id = atmosKeyFor(event);
    if (!id) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    forwardShortcut(id, { repeat: event.repeat });
  }, true);
  const codes = new Set(bootKeys.filter(code => typeof code === 'string' && /^[A-Za-z0-9]{1,30}$/.test(code)));
  if (!codes.size) return;
  document.addEventListener('keydown', event => {
    if (!codes.has(event.code) || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (typing(event.target)) return;
    event.preventDefault();
    core.atmosShortcut('boot-key', event.code);
  });
}
