'use strict';
/**
 * The desktop page's own child windows (js/core/surface-window.js),
 * as the main process makes them: each
 * one's title (what Hyprland and the window model know it by), its first
 * size, and its options. See main.js for when one is allowed.
 *
 *   settings  Settings, an app's window (7b): Core's title bar, the glass
 *             of a panel's window, resized at its edges; on the taskbar
 *             and in Alt+Tab as "Settings" (panel-window-host.cjs adopt)
 *   effects   extensions' effects (SDK 1.12; js/core/effects-layer.js): the
 *             whole screen, over the apps and under the taskbar, open
 *             while an effect runs; it never takes a click or
 *             a key (focusable: false, the mouse ignored, and Hyprland's
 *             no_focus: linux/hyprland.lua), and gets no blur
 *   inspector what Super and a right-click opens (look-inspector.js): a small
 *             window beside the thing clicked, its look's settings; the
 *             shell's, kept below the screen while it isn't shown
 */
const SURFACE_TITLES = Object.freeze({ settings: 'Settings', effects: 'Atmos Effects', inspector: 'Atmos Inspector' });
const SURFACE_SIZES = Object.freeze({
  // 1100 × 720 and at least 760 wide: its page list is 294 wide (the
  // wordmark at its top, since 0.25), and each page keeps the room it had
  // beside a 196-wide list in 1000 × 700, down to 640.
  settings: Object.freeze({ width: 1100, height: 720, minWidth: 760, minHeight: 440 }),
  // Placed over the whole screen by the shell (shell-windows.cjs effectsPlace) as it maps.
  effects: Object.freeze({ width: 1280, height: 720 }),
  // Sized to what it draws as it's shown (shell-host.cjs showInspector).
  inspector: Object.freeze({ width: 320, height: 240 }),
});

/** The BrowserWindow options a child window of `kind` opens with. */
function surfaceWindowOptions(kind, { fontDefaults = {} } = {}) {
  if (!Object.hasOwn(SURFACE_TITLES, kind)) return null;
  const { width, height, minWidth, minHeight } = SURFACE_SIZES[kind];
  return {
    title: SURFACE_TITLES[kind], width, height, ...(minWidth ? { minWidth, minHeight } : {}), show: true, skipTaskbar: true, resizable: true,
    // The effects' window never has the keyboard (nor, main.js, the mouse).
    ...(kind === 'effects' ? { focusable: false } : {}),
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false, defaultFontFamily: fontDefaults,
      // Drawn and live even while it's off the screen (under a fullscreen window): back at once.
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

/**
 * The effects' window made (main.js _adoptSurface): the pointer passes
 * through it. Electron sends Wayland an empty input region, which Hyprland
 * doesn't heed for a floating window (it hit-tests by the window's box); the
 * no_focus rule (linux/hyprland.lua atmos-effects) is what makes clicks pass
 * through there. Only ever this window: Atmos's own window takes its clicks.
 */
function passPointerThrough(kind, win) {
  if (kind !== 'effects' || !win || win.isDestroyed()) return false;
  win.setIgnoreMouseEvents(true);
  return true;
}

module.exports = { SURFACE_TITLES, SURFACE_SIZES, surfaceWindowOptions, asksAsSurface, passPointerThrough };
