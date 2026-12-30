'use strict';
/**
 * Where Atmos's own windows and frames may go (Atmos Browser's pages have
 * their own policy, their engine's). Moved out of main.js so it can be
 * unit-tested (app-navigation.test.cjs).
 *
 * The Atmos window's page is always atmos-app://local/: it never navigates
 * away. Links and window.open() to the web from it and from extension
 * frames open in the user's browser (or in Atmos Browser, when the user
 * turned that on: main.js's openExternally); everything else is refused.
 * Frames only ever show extension documents. Core creates them; an
 * extension frame may reload or move within its own origin, never to the
 * web, to another extension's origin, or to Atmos itself.
 */

const APP_ORIGIN = 'atmos-app://local';
const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function isAppUrl(url) {
  return typeof url === 'string' && (url === APP_ORIGIN || url.startsWith(`${APP_ORIGIN}/`));
}

// The pages Atmos's windows load, by their exact path. main.js's atmos-app
// handler gives each its policy by the file it resolves to; the page's own
// navigations may reach only these, never another spelling of one (a
// doubled or encoded slash) or any other file of the app.
const APP_PAGES = new Set(['/', '/index.html', '/panel.html', '/slot.html', '/background.html', '/shell.html']);

/** Whether `url` is one of Atmos's own pages at its exact path (any query or fragment). */
function isAppPageUrl(url) {
  if (!isAppUrl(url)) return false;
  try {
    return APP_PAGES.has(new URL(url).pathname);
  } catch {
    return false;
  }
}

function originOf(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/** Whether a link may leave Atmos for another program (the browser, mail). */
function mayOpenExternally(url) {
  try {
    return EXTERNAL_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** Whether `frame` is `ancestor` or inside it (WebFrameMain's parent chain). */
function isWithin(frame, ancestor) {
  for (let at = frame, depth = 0; at && depth < 64; at = at.parent, depth++) if (at === ancestor) return true;
  return false;
}

/**
 * Whether a frame (not the main frame) of `contents` may go to `url`.
 * `initiator` is the frame that started the navigation (Electron's
 * details.initiator): none, or the page's main frame, is Core itself.
 * `target` is the frame that would navigate (details.frame). A frame moves
 * only within its own origin, and only itself, a frame inside it, or a frame
 * of its own origin: never another extension's frame, even to its own
 * pages (that would show its page in that extension's place, under that
 * extension's name and without the Community mark).
 */
function frameNavigationAllowed(url, initiator, mainFrame, target) {
  const fromCore = !initiator || initiator === mainFrame;
  if (typeof url !== 'string' || !url.startsWith('atmos-ext://')) return false;
  if (fromCore) return true;
  if (!initiator.origin || initiator.origin !== originOf(url)) return false;
  return !!target && (isWithin(target, initiator) || target.origin === initiator.origin);
}

/**
 * The guard for one webContents of Atmos's own (not a browser page):
 * window.open, navigations of the page and of its frames. `openExternally`
 * hands a link to another program; `attachWebview` decides <webview>s
 * (web-seat.cjs); `warn` logs.
 */
function guardContents(contents, { openExternally, attachWebview, openChild = () => null, warn = console.warn }) {
  // A child window of the page's own (Settings': main.js
  // allows it by a name made up each run, `openChild`); every other
  // window.open goes to the browser.
  contents.setWindowOpenHandler(details => {
    const child = openChild(contents, details);
    if (child) return { action: 'allow', overrideBrowserWindowOptions: child };
    openExternally(details.url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (isAppPageUrl(url)) return;
    event.preventDefault();
    if (isAppUrl(url)) warn('[main] blocked navigation to', url);
    else openExternally(url);
  });
  // Refused everywhere except the Atmos page's own web layer, and there
  // only in the browser's sessions, starting blank, with fixed preferences.
  contents.on('will-attach-webview', (event, webPreferences, params) => attachWebview(contents, event, webPreferences, params));
  contents.on('will-frame-navigate', details => {
    if (details.isMainFrame) return;
    if (!frameNavigationAllowed(details.url, details.initiator, contents.mainFrame, details.frame)) {
      details.preventDefault();
      warn('[main] blocked frame navigation to', details.url);
    }
  });
}

module.exports = { APP_ORIGIN, APP_PAGES, EXTERNAL_PROTOCOLS, isAppUrl, isAppPageUrl, originOf, mayOpenExternally, frameNavigationAllowed, guardContents };
