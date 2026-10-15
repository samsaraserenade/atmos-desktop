/*
 * Loaded into the desktop page's own child windows (the sidebar's,
 * Settings': js/core/surface-window.js), the one script of their own: a
 * frame's "connect" goes to it from its parent, as its SDK requires
 * (atmos-sdk.js __connect: event.source is window.parent). A message's
 * source is the window whose code sends it, so the desktop page, which runs
 * the frame host, sends it through this function, of this window's.
 */
window.__atmosPostToFrame = function postToFrame(frame, message, origin, ports) {
  frame.postMessage(message, origin, ports);
};
