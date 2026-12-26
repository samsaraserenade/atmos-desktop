/**
 * Atmos's own keys in a window other than the desktop window, in the Atmos
 * session with the shell's windows: a panel's window (panel.html) or one
 * of the shell's (shell.html). Whichever window has the keyboard, they do
 * what they do in the desktop window (keymap.mjs; Settings → Keyboard
 * shortcuts): the command bar (Alt+\)
 * (Ctrl+Shift+`), the switcher (Alt+`, held; Alt coming up chooses), and
 * the keys full-access extensions' boot frames declare (none now),
 * outside a field. The main process passes each to the desktop window
 * (main.js shell:shortcut), which acts as if it had been pressed there.
 * Keys a frame here hands over (its SDK) arrive as keydowns on this
 * document, as in the desktop window. Taken on the window, before the
 * page's own handlers (shortcuts.js, which modules here may also give
 * handlers of their own for these keys); shortcuts.js keeps Esc's stack.
 */
import { atmosKeyFor } from './keymap.mjs';
import { onShortcut } from './shortcuts.js';

const ATMOS_KEYS = ['command-bar'];
const typing = target => !!target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
let holding = false; // the switcher held from this window (Alt+`), until Alt comes up

/**
 * One of Atmos's keys pressed here, or taken from a web page here (Atmos
 * Browser's window: its engine's side in the page): to the desktop window, as forwardAtmosKeys does.
 */
export function forwardShortcut(id, { back = false, repeat = false } = {}) {
  const core = window.atmosCore;
  if (!core?.atmosShortcut) return;
  if (id === 'switcher') {
    holding = true;
    void core.switcher?.hold?.(back);
  } else if (ATMOS_KEYS.includes(id) && !repeat) {
    core.atmosShortcut(id);
  }
}

const release = () => { if (holding) { holding = false; void window.atmosCore?.switcher?.release?.(); } };
const isBack = event => event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'Backquote';
/** Alt coming up here (or in a frame or page here) chooses. */
function releaseOnAltUp() {
  document.addEventListener('keyup', event => { if (event.key === 'Alt') release(); }, true);
  window.addEventListener('atmos:alt-up', release);
}

/**
 * Alt+` in the desktop window: Alt+Tab's switcher, held from here (Alt+Shift+` back one). Without the shell's
 * windows (they failed this login: shell-guard.cjs) there is no switcher, and the taskbar's buttons switch panels.
 */
export function holdSwitcherHere() {
  if (document.documentElement.dataset.shell === undefined) return;
  onShortcut('switcher', event => forwardShortcut('switcher', { back: event?.shiftKey === true }));
  document.addEventListener('keydown', event => {
    if (!holding || !isBack(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    forwardShortcut('switcher', { back: true });
  }, true);
  releaseOnAltUp();
  // Alt let go where Atmos couldn't see it: the next pointer says so.
  const altGone = event => { if (!event.altKey) release(); };
  document.addEventListener('pointermove', altGone, true);
  document.addEventListener('pointerdown', altGone, true);
}

/** Follow Atmos's keys here. `bootKeys`: the key codes boot frames declared (main.js says which). */
export function forwardAtmosKeys({ bootKeys = [] } = {}) {
  const core = window.atmosCore;
  if (!core?.atmosShortcut) return;
  // Alt+`: Alt+Tab's switcher, held from here; Alt coming up here (or in a frame or page here) chooses.
  window.addEventListener('keydown', event => {
    // Alt+Shift+` (held): back one, as in the desktop window.
    const back = isBack(event);
    const id = back ? 'switcher' : atmosKeyFor(event);
    if (!id) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    forwardShortcut(id, { back, repeat: event.repeat });
  }, true);
  releaseOnAltUp();
  const codes = new Set(bootKeys.filter(code => typeof code === 'string' && /^[A-Za-z0-9]{1,30}$/.test(code)));
  if (!codes.size) return;
  document.addEventListener('keydown', event => {
    if (!codes.has(event.code) || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (typing(event.target)) return;
    event.preventDefault();
    core.atmosShortcut('boot-key', event.code);
  });
}
