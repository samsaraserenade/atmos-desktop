'use strict';
/**
 * When each of Atmos's windows last had a click, a key or a tap: Chromium's
 * own input to that window (its page and the frames in it), as the main
 * process sees it, so no page or frame can make one up. What a frame may do
 * only just after you used it goes by its own window's: a panel's window
 * full screen, a sandboxed extension's link opened without asking, a save
 * dialog. A click in the Terminal doesn't count for a frame in another
 * window.
 *
 * What counts is what counts for a web page's pop-up (web-policy.cjs
 * activatesUser): a button pressed, a tap, a key that isn't Esc, a modifier
 * alone, a key held down or one of Atmos's shortcuts.
 */
const { activatesUser } = require('../../system/web/web-policy.cjs');

/**
 * Note each click, key or tap in a window (its webContents) in `clock`
 * (webContents id -> ms), until it goes. `inputs` (webContents id ->
 * { mouse: { at, x, y }, key: { at, origin } }), if given, also keeps where
 * the last button went down and which frame the last key went to: the
 * frame that had the keyboard as Chromium dispatched it (its origin), so a
 * frame that takes the keyboard after you clicked or typed elsewhere isn't
 * the one you used (actedInFrame).
 */
function followInput(contents, clock, now = () => Date.now(), inputs = null) {
  const acted = () => clock.set(contents.id, now());
  const noted = () => {
    if (!inputs.has(contents.id)) inputs.set(contents.id, { mouse: null, key: null });
    return inputs.get(contents.id);
  };
  contents.on('before-input-event', (_event, input) => {
    if (!activatesUser(input)) return;
    acted();
    if (inputs) {
      let origin = null;
      try { origin = contents.focusedFrame?.origin || null; } catch { origin = null; }
      noted().key = { at: now(), origin };
    }
  });
  contents.on('before-mouse-event', (_event, mouse) => {
    if (mouse?.type !== 'mouseDown') return;
    acted();
    if (inputs && Number.isFinite(mouse.x) && Number.isFinite(mouse.y)) noted().mouse = { at: now(), x: mouse.x, y: mouse.y };
  });
  // A tap (Electron reports touch on a window's page, not in a frame there).
  contents.on('input-event', (_event, input) => { if (input?.type === 'touchEnd' || input?.type === 'gestureTap') acted(); });
  contents.once('destroyed', () => { clock.delete(contents.id); inputs?.delete(contents.id); });
}

/**
 * Whether the last click or key in a window (its webContents) was in one
 * frame, in the last `ms`: a button pressed inside `rect` (the frame's box
 * in that window's page, as the page measures it, CSS pixels; scaled by
 * `zoom`, the window's zoom factor), or a key Chromium gave a frame of
 * `origin` (the asking extension's). Never what the frame says of itself.
 */
function actedInFrame(inputs, contents, { origin = null, rect = null, zoom = 1 } = {}, ms, now = Date.now()) {
  const noted = inputs.get(contents?.id);
  if (!noted) return false;
  const recent = at => typeof at === 'number' && now - at >= 0 && now - at < ms;
  const { mouse, key } = noted;
  if (key && recent(key.at) && typeof origin === 'string' && key.origin === origin) return true;
  if (mouse && recent(mouse.at) && rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0) {
    const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    const left = rect.x * scale, top = rect.y * scale;
    if (mouse.x >= left && mouse.x < left + rect.width * scale && mouse.y >= top && mouse.y < top + rect.height * scale) return true;
  }
  return false;
}

/** Whether a window (its webContents) had a click, key or tap in the last `ms`, by `clock`. */
function actedWithin(clock, contents, ms, now = Date.now()) {
  const at = clock.get(contents?.id);
  return typeof at === 'number' && now - at >= 0 && now - at < ms;
}

/**
 * The window whose input counts for a frame that asks (its webContents),
 * or null. The sender's own; or, for a frame of the desktop page's in one
 * of its child windows (Settings': `surface`, as the page
 * says; a frame can't change which window it's in), that window, which
 * has input of its own (`children`: kind -> BrowserWindow). Never another.
 */
function askingWindow(sender, { surface = null, desktop = false, children = new Map() } = {}) {
  if (surface == null) return sender;
  const win = desktop && typeof surface === 'string' ? children.get(surface) : null;
  return win && !win.isDestroyed() ? win.webContents : null;
}

module.exports = { followInput, actedWithin, actedInFrame, askingWindow };
