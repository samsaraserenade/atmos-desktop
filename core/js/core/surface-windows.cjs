'use strict';
/**
 * The desktop page's own child windows (js/core/surface-window.js),
 * as the main process makes them: each
 * one's title (what Hyprland and the window model know it by), its first
 * size, and its options. See main.js for when one is allowed.
 *
 *   sidebar   the sidebar, on every workspace beside the taskbar (7a):
 *             see-through, Hyprland's blur behind it, as the taskbar
 *   settings  Settings, an app's window (7b): Core's title bar, the glass
 *             of a panel's window, resized at its edges; on the taskbar
 *             and in Alt+Tab as "Settings" (panel-window-host.cjs adopt)
 */
const SURFACE_TITLES = Object.freeze({ sidebar: 'Atmos Sidebar', settings: 'Settings' });
const SURFACE_SIZES = Object.freeze({
  sidebar: Object.freeze({ width: 290, height: 1200 }),
  // 1100 × 720 and at least 760 wide: its page list is 294 wide (the
  // wordmark at its top, since 0.25), and each page keeps the room it had
  // beside a 196-wide list in 1000 × 700, down to 640.
  settings: Object.freeze({ width: 1100, height: 720, minWidth: 760, minHeight: 440 }),
});

/** The BrowserWindow options a child window of `kind` opens with. */
function surfaceWindowOptions(kind, { fontDefaults = {} } = {}) {
  if (!Object.hasOwn(SURFACE_TITLES, kind)) return null;
  const { width, height, minWidth, minHeight } = SURFACE_SIZES[kind];
  return {
    title: SURFACE_TITLES[kind], width, height, ...(minWidth ? { minWidth, minHeight } : {}), show: true, skipTaskbar: true, resizable: true,
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false, defaultFontFamily: fontDefaults,
      // Drawn and live even while it's off the screen (the sidebar under a fullscreen window): back at once.
      backgroundThrottling: false,
    },
  };
}

/**
 * Whether a browser permission is asked by one of these windows' own
 * documents (`windows`: their BrowserWindows; `contents` and `details` as
 * Electron's permission handlers have them). Each is about:blank in the
 * desktop page's origin, running only its code, so it has the desktop
 * page's permissions: the clipboard written for a frame's menu there, say,
 * which only the window with the click may write. A frame in one asks as
 * its own origin, never as this, even at an about:blank of its own (not
 * the window's main frame).
 */
function asksAsSurface(contents, details, windows) {
  if (!contents || details?.isMainFrame !== true || details?.requestingUrl !== 'about:blank') return false;
  return [...windows].some(win => !win.isDestroyed() && win.webContents === contents);
}

module.exports = { SURFACE_TITLES, SURFACE_SIZES, surfaceWindowOptions, asksAsSurface };
