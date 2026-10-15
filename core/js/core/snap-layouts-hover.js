/**
 * The snap layouts of a window's maximise button (step 8 of the
 * shell's windows), as on Windows: the pointer resting on the button
 * shows them in a flyout just below it (the main process draws it in the
 * shell's flyout window, shell-host.cjs showSnapLayouts), and leaving the
 * button says so (the flyout goes unless the pointer moves onto it). A click
 * maximises as before. Panel windows' title bars (panel-window.js) and
 * Settings' (surface-window.js) use it, in the session with the shell's windows.
 */
const RESTING_MS = 400;

/** `say(box)`: the button's place in its window as the pointer rests on it, or null as it leaves. */
export function snapLayoutsOnHover(button, say) {
  if (!button) return;
  // Its tooltip would come up over the flyout.
  button.removeAttribute('title');
  let timer = null;
  let shown = false;
  const leave = () => {
    clearTimeout(timer);
    if (!shown) return;
    shown = false;
    say(null);
  };
  button.addEventListener('pointerenter', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const box = button.getBoundingClientRect();
      shown = true;
      say({ x: Math.round(box.left), y: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) });
    }, RESTING_MS);
  });
  button.addEventListener('pointerleave', leave);
  button.addEventListener('click', leave);
  // Pressed (a hold for borderless, say): not left waiting to open under it.
  button.addEventListener('pointerdown', leave);
}
