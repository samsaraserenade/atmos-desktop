'use strict';
/**
 * Atmos Browser's pop-up windows on Linux (a sign-in, say), in a frame of
 * Atmos's own: a bar above the page with the site and a close button.
 * Under Hyprland in the Atmos session (linux/hyprland.lua) nothing draws a
 * window's title bar, so without it a pop-up had no way to close but
 * Super+Shift+Q.
 *
 * The window's own page is the bar, built here (popupBarHtml): no script,
 * no preload, one link. The site's page is a WebContentsView under it: the
 * webContents Electron made for window.open (web-host.cjs's createWindow),
 * so window.opener and the sign-in's answer to its opener work as before.
 *
 * Closing (the bar's button, Super+Shift+Q, the system) closes the page as a
 * tab closes (web-host.cjs closePage: its last events first); the window
 * goes with it. The page closing itself (window.close(), the end of a
 * sign-in) takes the window too.
 *
 * The window is made from what Core decided alone: Electron
 * passes on what the page's window.open features asked for too (frame=no,
 * alwaysOnTop, fullscreen, kiosk, show=no, opacity, closable=no…), and none
 * of that is used. Only a place it asked for is kept, inside the window it
 * came from (popupPlace).
 */

const BAR_HEIGHT = 28;                     // Atmos's own title bar (core/index.html #titlebar)
const CLOSE_URL = 'atmos-popup:close';     // the bar's close link: refused as a navigation, it closes
const FALLBACK_BACKGROUND = '#161618';     // the default theme's surface (rgb 22, 22, 24)

const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** '#rrggbb' (or Electron's '#aarrggbb') as [r, g, b]; the fallback's for anything else. */
function rgbOf(colour) {
  const hex = /^#(?:[0-9a-f]{2})?([0-9a-f]{6})$/i.exec(String(colour ?? '').trim())?.[1] || FALLBACK_BACKGROUND.slice(1);
  return [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16));
}

/** The ink on that background: white on a dark one, black on a light one (Atmos Light). */
function inkFor(rgb) {
  const [r, g, b] = rgb.map(value => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '0,0,0' : '255,255,255';
}

/**
 * The bar's page: the title left, the close button right (Atmos's .win-btn
 * and #win-close), on `background` (the Atmos window's, its theme's
 * workspace colour). The bar drags the window where the system lets it.
 */
function popupBarHtml({ title = '', background = FALLBACK_BACKGROUND } = {}) {
  const rgb = rgbOf(background);
  const ink = inkFor(rgb);
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(title)}</title>
<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: rgb(${rgb.join(',')}); }
body { display: flex; align-items: flex-start; font-family: 'Segoe UI', Roboto, Helvetica, sans-serif; user-select: none; }
#bar { flex: 1; height: ${BAR_HEIGHT}px; display: flex; align-items: center; gap: 8px; padding: 0 3px 0 12px; box-sizing: border-box;
  border-bottom: 1px solid rgba(${ink},.07); -webkit-app-region: drag; min-width: 0; }
#title { flex: 1; min-width: 0; font-size: 11.52px; letter-spacing: .01em; color: rgba(${ink},.6);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#close { -webkit-app-region: no-drag; width: 28px; height: 22px; border-radius: 4px; display: flex; align-items: center; justify-content: center;
  color: rgba(${ink},.55); font-size: 13px; line-height: 1; text-decoration: none; transition: color .12s, background .12s; }
#close:hover, #close:focus-visible { color: rgb(${ink}); background: rgba(232,17,35,.75); outline: none; }
</style></head><body><div id="bar"><span id="title">${escapeHtml(title)}</span><a id="close" href="${CLOSE_URL}" title="Close" aria-label="Close">&#x2715;</a></div></body></html>`;
}

/**
 * Where a pop-up goes: a place the page asked for (window.open's left and
 * top), but only inside `bounds`, the window it came from, so it can't sit
 * over the taskbar, another app or off screen; none asked, or no window:
 * {} (the system places it).
 */
function popupPlace({ x, y, width, height }, bounds) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return {};
  const inside = (value, start, size, length) => Math.round(Math.max(start, Math.min(start + Math.max(0, length - size), value)));
  return { x: inside(x, bounds.x, width || 0, bounds.width), y: inside(y, bounds.y, height || 0, bounds.height) };
}

const barUrl = options => `data:text/html;charset=utf-8,${encodeURIComponent(popupBarHtml(options))}`;

/**
 * Electron's createWindow for a pop-up (setWindowOpenHandler): a window with
 * the bar, the page (options.webContents) under it. `bounds`: the opener's
 * window's (popupPlace). `closePage(contents)` closes the page as a tab
 * closes (resolves when it's gone). Returns { window, contents,
 * setTitle(text) }: contents is what createWindow must return.
 */
function framePopup({ BrowserWindow, WebContentsView, options, background, closePage, bounds = null }) {
  const page = options.webContents;
  const win = new BrowserWindow({
    ...popupPlace({ x: options.x, y: options.y, width: options.width, height: options.height + BAR_HEIGHT }, bounds),
    width: options.width,
    height: options.height + BAR_HEIGHT,
    useContentSize: true,
    parent: options.parent,
    modal: false,
    // Shown, whatever the page asked (show=no: a hidden window with a live page, nothing to close it by).
    show: true,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: `#${rgbOf(background).map(value => value.toString(16).padStart(2, '0')).join('')}`,
    title: options.title || 'Atmos Browser',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, spellcheck: false },
  });
  const bar = win.webContents;
  const view = new WebContentsView({ webContents: page });
  view.setBackgroundColor(options.backgroundColor || '#ffffff');
  win.contentView.addChildView(view);
  const layout = () => {
    if (win.isDestroyed()) return;
    const [width, height] = win.getContentSize();
    view.setBounds({ x: 0, y: BAR_HEIGHT, width, height: Math.max(0, height - BAR_HEIGHT) });
  };
  win.on('resize', layout);
  layout();

  let title = options.title || '';
  const showBar = () => { if (!bar.isDestroyed()) bar.loadURL(barUrl({ title, background })).catch(() => {}); };
  // The window's title is the page's (web-host.cjs watchPopup), not the bar's.
  bar.on('page-title-updated', event => event.preventDefault());
  showBar();

  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    if (page.isDestroyed()) { if (!win.isDestroyed()) win.destroy(); return; }
    void closePage(page).finally(() => { if (!win.isDestroyed()) win.destroy(); });
  };
  // The close button: its link goes nowhere, it closes.
  bar.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (url === CLOSE_URL) close();
  });
  // Closed from outside (Super+Shift+Q, the system, Atmos quitting): the page first.
  win.on('close', event => {
    if (page.isDestroyed()) return;
    event.preventDefault();
    close();
  });
  page.once('destroyed', () => { if (!win.isDestroyed()) win.destroy(); });

  return {
    window: win,
    contents: page,
    setTitle(text) {
      if (win.isDestroyed()) return;
      win.setTitle(text);
      if (text !== title) { title = text; showBar(); }
    },
  };
}

module.exports = { framePopup, popupPlace, popupBarHtml, inkFor, rgbOf, BAR_HEIGHT, CLOSE_URL };
