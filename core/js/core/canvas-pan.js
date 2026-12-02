/**
 * The desktop as a canvas (11 Nov: "could you make my background essentially an infinite canvas? So as well as being
 * able to move the windows I can also move essentially my view on their positions as a whole"): the left button
 * pressed on the bare desktop (nothing of Atmos's over it: no panel, menu or Settings), held and moved, moves every
 * app's window on this workspace with the pointer, as if the view moved over them. Atmos's main process passes it on
 * (canvas:grab); hyprland.lua says which windows, and Atmos's compositor moves them until the button is let go. The wallpaper,
 * the taskbar and Atmos's own windows stay. The pointer shows a closed hand meanwhile. The wheel there zooms out (down)
 * and back in (up) around the pointer.
 *
 *   startCanvasPan({ core, root }) → stop()
 */

// The panel host over the desktop (index.html #media-fullscreen): its sections, there (and the size of the screen) in
// the session even with no panel in them.
const HOST_PARTS = '#media-fullscreen, .panel-section, .panel-section-content';
const NOT_HOST = ':scope *:not(.panel-section):not(.panel-section-content)';

/**
 * A press on `target` is on the bare desktop: the page itself, or a part of its panel host with nothing in it (a panel
 * shown in the desktop window fills it, and isn't).
 */
export function bareDesktop(target, root = document) {
  if (target === root.documentElement || target === root.body) return true;
  return !!target?.matches?.(HOST_PARTS) && !!target.closest('#media-fullscreen') && !target.querySelector(NOT_HOST);
}

export function startCanvasPan({ core = globalThis.atmosCore, root = document } = {}) {
  if (typeof core?.canvas?.grab !== 'function') return () => {};
  const html = root.documentElement;
  const done = () => html.removeAttribute('data-canvas-pan');
  const press = event => {
    if (event.button !== 0 || !event.isPrimary || event.pointerType === 'touch') return;
    if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || !bareDesktop(event.target, root)) return;
    // No text chosen, nothing dragged out of the page.
    event.preventDefault();
    html.setAttribute('data-canvas-pan', '');
    void Promise.resolve(core.canvas.grab()).catch(() => {});
  };
  // The wheel there zooms: down out, up back in (the compositor has the wheel itself once it's zoomed out).
  const wheel = event => {
    if (event.ctrlKey || !bareDesktop(event.target, root) || typeof core.canvas.zoom !== 'function' || !event.deltaY) return;
    event.preventDefault();
    void Promise.resolve(core.canvas.zoom(Math.sign(event.deltaY))).catch(() => {});
  };
  root.addEventListener('pointerdown', press);
  root.addEventListener('wheel', wheel, { passive: false });
  root.addEventListener('pointerup', done);
  root.addEventListener('pointercancel', done);
  globalThis.addEventListener?.('blur', done);
  return () => {
    root.removeEventListener('pointerdown', press);
    root.removeEventListener('wheel', wheel);
    root.removeEventListener('pointerup', done);
    root.removeEventListener('pointercancel', done);
    globalThis.removeEventListener?.('blur', done);
    done();
  };
}
