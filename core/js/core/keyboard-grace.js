/**
 * A shell popup with the keyboard (the command bar, a taskbar flyout: their
 * own windows, js/shell/bar.js and flyout.js) closes when its window loses
 * the keyboard: a click on another window is you leaving it. Not in its
 * first moments: Hyprland settling where the keyboard goes as the popup
 * opens (a Super tap's bind, 8 October 2026: the bar opened and closed at
 * once) isn't you leaving it. Then the popup takes the keyboard back, once
 * (shell-host.cjs takeKeyboardBack, which says so in the session's log).
 *
 *   const grace = keyboardGrace({ isOpen, refocus, leave });
 *   grace.opened();                                  // as it opens
 *   window.addEventListener('blur', grace.blurred);
 *
 * Pure (the clock is given), for keyboard-grace.test.cjs.
 */
export const GRACE_MS = 600;

export function keyboardGrace({ isOpen, refocus, leave, now = () => performance.now(), graceMs = GRACE_MS }) {
  let openedAt = -Infinity;
  let takenBack = false;
  return {
    opened() { openedAt = now(); takenBack = false; },
    blurred() {
      if (!isOpen()) return;
      if (!takenBack && now() - openedAt < graceMs) {
        takenBack = true;
        void Promise.resolve(refocus()).catch(() => {});
        return;
      }
      leave();
    },
  };
}
