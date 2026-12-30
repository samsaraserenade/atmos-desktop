'use strict';

/**
 * Who has the keyboard among the shell's own windows (the launcher, Alt+Tab
 * opened to stay, a taskbar flyout, the snip's screen, Ctrl+Alt+Delete's),
 * and the window it goes back to. The one place that knows: each of them
 * takes it as it opens and lets go as it closes (shell-host.cjs), none
 * remembers for itself.
 *
 *   owner.take('bar');              // opening: the window that has it is remembered
 *   owner.letGo('bar');             // closing: { window }, null (nobody's: the desktop), or false (leave it)
 *
 * The window remembered is never one of the shell's: the launcher opened
 * from a flyout, or Power's screen from the launcher, goes back to the app
 * under them all.
 *
 * Pure (`active` and `find` read the window model), for keyboard-owner.test.cjs.
 */
function createKeyboardOwner({ active, find, isShell }) {
  const holders = [];   // the shell's windows with the keyboard, the last opened last
  let under = null;     // the address of the window it goes back to

  const back = () => {
    const window = under && find(under);
    return window ? { window } : null;
  };

  return {
    /** `surface` opens with the keyboard. Asked again while it has it (a refocus), nothing changes. */
    take(surface) {
      if (holders.includes(surface)) return;
      const address = active();
      const window = address ? find(address) : null;
      // One of the shell's has it: what's under that one stays remembered, kept past its closing for this
      // (the launcher closes as its Power opens the screen).
      if (!window || !isShell(window)) under = window ? address : null;
      holders.push(surface);
    },
    /**
     * `surface` closes. Where the keyboard goes: false when it's to be left
     * alone (it didn't have it, or one opened since does).
     */
    letGo(surface) {
      const at = holders.indexOf(surface);
      if (at === -1) return false;
      const last = at === holders.length - 1;
      holders.splice(at, 1);
      return last ? back() : false;
    },
    /** Where it would go, `surface` still up (its fade out). */
    after: surface => (holders.at(-1) === surface ? back() : false),
    has: surface => holders.includes(surface),
  };
}

module.exports = { createKeyboardOwner };
