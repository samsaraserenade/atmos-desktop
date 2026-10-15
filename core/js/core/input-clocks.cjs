'use strict';
/**
 * When each of Atmos's windows last had a click, a key or a tap: Chromium's
 * own input to that window (its page and the frames in it), as the main
 * process sees it, so no page or frame can make one up. What a frame may do
 * only just after you used it goes by its own window's: a panel's window
 * full screen, a community extension's link opened without asking, a save
 * dialog. A click in the Terminal doesn't count for a frame in another
 * window.
 *
 * What counts is what counts for a web page's pop-up (web-policy.cjs
 * activatesUser): a button pressed, a tap, a key that isn't Esc, a modifier
 * alone, a key held down or one of Atmos's shortcuts.
 */
const { activatesUser } = require('./web-policy.cjs');

/** Note each click, key or tap in a window (its webContents) in `clock` (webContents id -> ms), until it goes. */
function followInput(contents, clock, now = () => Date.now()) {
  const acted = () => clock.set(contents.id, now());
  contents.on('before-input-event', (_event, input) => { if (activatesUser(input)) acted(); });
  contents.on('before-mouse-event', (_event, mouse) => { if (mouse?.type === 'mouseDown') acted(); });
  // A tap (Electron reports touch on a window's page, not in a frame there).
  contents.on('input-event', (_event, input) => { if (input?.type === 'touchEnd' || input?.type === 'gestureTap') acted(); });
  contents.once('destroyed', () => clock.delete(contents.id));
}

/** Whether a window (its webContents) had a click, key or tap in the last `ms`, by `clock`. */
function actedWithin(clock, contents, ms, now = Date.now()) {
  const at = clock.get(contents?.id);
  return typeof at === 'number' && now - at >= 0 && now - at < ms;
}

/**
 * The window whose input counts for a frame that asks (its webContents),
 * or null. The sender's own; or, for a frame of the desktop page's in one
 * of its child windows (the sidebar's, Settings': `surface`, as the page
 * says; a frame can't change which window it's in), that window, which
 * has input of its own (`children`: kind -> BrowserWindow). Never another.
 */
function askingWindow(sender, { surface = null, desktop = false, children = new Map() } = {}) {
  if (surface == null) return sender;
  const win = desktop && typeof surface === 'string' ? children.get(surface) : null;
  return win && !win.isDestroyed() ? win.webContents : null;
}

module.exports = { followInput, actedWithin, askingWindow };
