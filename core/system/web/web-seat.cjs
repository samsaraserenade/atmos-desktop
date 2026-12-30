'use strict';
/**
 * Where a web engine plugs in. Atmos has none of its own: an extension with full access and "web": true (Atmos
 * Browser) brings one in its web/ folder, checked file by file with the rest of it, and it's plugged in once, as Atmos
 * starts. Without one no page is shown, no <webview> attaches, and links go to the system's browser.
 *
 *   web/engine.cjs      (requireCore, options) → the engine: the methods below it answers for itself
 *   web/web-layer.js    its side in the Atmos page, served as if it were Atmos's (pageFile)
 *
 *   const web = createWebSeat({ requireCore, options, warn });
 *   web.plug(root)      its folder; whether it's in
 */
const path = require('path');
const fs = require('fs');

// The engine's own scheme for an empty page of its (WebCodecs is there only on a secure one). A scheme is made
// privileged before the app is ready, so before any extension: nothing answers it without an engine.
const WEB_SCHEME = Object.freeze({ scheme: 'atmos-decoder', privileges: Object.freeze({ standard: true, secure: true }) });
const PAGE_FILE = '/system/web/web-layer.js';
// What an engine keeps in Atmos's data, and whose it is (owner.json's `ref`). An extension removed with its data takes
// its engine with it, so that's cleared here.
const WEB_DATA = Object.freeze({ owner: 'browser/owner.json', folders: Object.freeze(['Partitions/atmos-browser', 'browser']) });

function createWebSeat({ requireCore, options, warn = console.warn }) {
  let engine = null, folder = null, lastPointerDown = null;
  return {
    get here() { return !!engine; },
    plug(root) {
      if (engine) return true;
      const entry = path.join(root, 'web', 'engine.cjs');
      if (!fs.existsSync(entry)) { warn('[web] the browser here is from before Atmos 2.0.27, and brings no engine: update it'); return false; }
      try { engine = require(entry)(requireCore, options); } catch (error) { warn(`[web] the engine didn\u2019t start: ${error?.stack || error}`); return false; }
      folder = path.join(root, 'web');
      engine.routeShell();
      return true;
    },
    /** The file for an atmos-app: path that is the engine's side in the page, or null. */
    pageFile: rel => (engine && rel === PAGE_FILE ? path.join(folder, 'web-layer.js') : null),
    isWebSession: session => !!engine && engine.isWebSession(session),
    applyPolicy(contents) { engine?.applyPolicy(contents); },
    /** Before a <webview> attaches in Atmos's page (will-attach-webview): none does without an engine. */
    attachWebview(contents, event, ...rest) { if (engine) engine.attachWebview(contents, event, ...rest); else event.preventDefault(); },
    openLink: (url, how) => !!engine && engine.openLink(url, how),
    async forgetExtensionData(ref) {
      if (engine) return engine.forgetExtensionData(ref);
      let owner = null;
      try { owner = JSON.parse(fs.readFileSync(path.join(options.userData, WEB_DATA.owner), 'utf8')).ref; } catch { return false; }
      if (owner !== ref) return false;
      for (const folder of WEB_DATA.folders) fs.rmSync(path.join(options.userData, folder), { recursive: true, force: true });
      return true;
    },
    closePages: async contents => engine?.closePages(contents),
    /** Where and when the Atmos window last had a mouse button pressed, as Chromium reported it: { x, y, at } in its page's pixels, or null. */
    atmosPointerDown: () => lastPointerDown,
    setWindow(win) {
      win.webContents.on('before-mouse-event', (_event, mouse) => {
        if (mouse.type !== 'mouseDown') return;
        const zoom = win.webContents.getZoomFactor?.() || 1;
        lastPointerDown = { x: mouse.x / zoom, y: mouse.y / zoom, at: Date.now() };
      });
      engine?.setWindow(win);
    },
    addWindow(win) { engine?.addWindow(win); },
  };
}

module.exports = { createWebSeat, WEB_SCHEME, PAGE_FILE, WEB_DATA };
