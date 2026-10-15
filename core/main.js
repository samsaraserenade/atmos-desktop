const { app, BrowserWindow, ipcMain, dialog, Menu, shell, screen, protocol, session, Notification, net, webContents, WebContentsView, nativeImage, utilityProcess, powerMonitor, nativeTheme, safeStorage, clipboard } = require('electron');
const fs   = require('fs');
const path = require('path');

const { createExtensionHost, checkCompatibility, ACTIVATION_TIMEOUT_MS } = require('./js/core/extension-host.cjs');
const { createExtensionPreferences } = require('./js/core/extension-preferences.cjs');
const { createExtensionCatalog, oneLine, refusedFolders, developerFolderQuestion } = require('./js/core/extension-catalog.cjs');
const { compareVersions } = require('./js/core/extension-version.cjs');
const { createExtensionTrust } = require('./js/core/extension-trust.cjs');
const { loadTrustedKeys } = require('./js/core/extension-signing.cjs');
const links = require('./js/core/extension-links.cjs');
const { resolveDependencies, dependentsOf, normalizeDependencies, refOf } = require('./js/core/extension-dependencies.cjs');
const { createExtensionManager } = require('./js/core/extension-manager.cjs');
const { createAtmosUpdater, spawnDetached } = require('./js/core/atmos-update.cjs');
const { powerAvailable, runPower } = require('./js/core/power.cjs');
const { WPCTL, watchVolume } = require('./js/core/volume-watch.cjs');
const { controlPath, listenForControl, stampFile, fileReplaced, openFolderOf, snapLayoutsOf } = require('./js/core/session-control.cjs');
const { terminalEnv, loginShell, createTerminalHost } = require('./js/core/terminal-host.cjs');
const { createSnip, parsePpm } = require('./js/core/snip.cjs');
const { createFilesHost } = require('./js/core/files-host.cjs');
const { createPickerServer } = require('./js/core/files-picker.cjs');
const { createFileChooser } = require('./js/core/files-chooser.cjs');
const { searchTestEnv } = require('./js/core/files-search.cjs');
const { createFileIndex } = require('./js/core/files-index.cjs');
const { parseQuery: _parseSearch } = require('./js/core/files-search-query.cjs');
const { checkFacet: _checkFacet, checkFilters: _checkFilters, cleanRings: _cleanRings, cleanPlanet: _cleanPlanet } = require('./js/core/files-query.cjs');
const { createFilesPrefs } = require('./js/core/files-prefs.cjs');
const { appEnv: filesAppEnv, createOpener: createFileOpener } = require('./js/core/files-open.cjs');
const { createDisplayScale, readDisplayConf, readMonitor } = require('./js/core/display-scale.cjs');
const { createCursorTheme } = require('./js/core/cursor-theme.cjs');
const { createKeyboardLayout } = require('./js/core/keyboard-layout.cjs');
const { readLuaReport, checkLuaReport } = require('./js/core/hyprland-lua-check.cjs');
const { createSessionTray, NMCLI } = require('./js/core/session-tray.cjs');
const { createUpdateRetry } = require('./js/core/update-retry.cjs');
const { listSystemFonts, defaultFamilies } = require('./js/core/system-fonts.cjs');
const { createSourceFetch } = require('./js/core/source-fetch.cjs');
const { createExtensionStateStore } = require('./js/core/extension-state.cjs');
const { createShellState } = require('./js/core/shell-state.cjs');
const { createWallpaperSource } = require('./js/core/wallpaper-source.cjs');
const { BASELINE_BROWSER, SYSTEM_INVOKES, exportDetails, describeExports, sharingRisk } = require('./js/core/extension-permissions.cjs');
const { createHandover } = require('./js/core/files-handover.cjs');
const { createFolderHandler } = require('./js/core/files-handler.cjs');
const { pathOfUri } = require('./js/core/files-places.cjs');
const { createLocationGate } = require('./js/core/location-gate.cjs');
const { createExtensionFetch } = require('./js/core/extension-fetch.cjs');
const frames = require('./js/core/extension-frames.cjs');
const { resolveContainedPath } = require('./js/core/path-security.cjs');
const { createWebHost } = require('./js/core/web-host.cjs');
const { sandboxState, webRefusal } = require('./js/core/chromium-sandbox.cjs');
const { enableBlinkFeatures } = require('./js/core/blink-features.cjs');
const webPolicy = require('./js/core/web-policy.cjs');
const { fromAtmosPage, gated } = require('./js/core/ipc-gate.cjs');
const { ROLE, createWindowRoles } = require('./js/core/window-roles.cjs');
const { lua: hyprLua, TASKBAR_HEIGHT, SIDEBAR_MAX } = require('./js/core/hypr.cjs');
const { eventSocketPath, listenForEvents } = require('./js/core/hypr-events.cjs');
const { createWindowModel } = require('./js/core/windows.cjs');
const { createOwnWindows } = require('./js/core/own-windows.cjs');
const { createAppCatalog } = require('./js/core/desktop-entries.cjs');
const { createShellHost } = require('./js/core/shell-host.cjs');
const { watchVideoDecode } = require('./js/core/video-decode.cjs');
const { wallpaperHidden } = require('./js/core/wallpaper-visibility.cjs');
const { createSnipTimeline } = require('./js/core/snip-timeline.cjs');
const { Readable } = require('stream');
const { createPanelWindowHost, communityWindowTitle, communityWindowId } = require('./js/core/panel-window-host.cjs');
const { createPanelGeometry, fitOnScreen } = require('./js/core/panel-geometry.cjs');
const { createGlassMeasure } = require('./js/core/glass-measure.cjs');
const { createShellGuard } = require('./js/core/shell-guard.cjs');
const { SURFACE_TITLES, SURFACE_SIZES, surfaceWindowOptions, asksAsSurface } = require('./js/core/surface-windows.cjs');
const { createFrameRelay } = require('./js/core/frame-relay.cjs');
const { switcherEntries, shownEntries, createSwitcher, createTaskView } = require('./js/core/switcher.cjs');
const { TO_DESKTOP, TO_SHELL, checkMessage, RAISES_DESKTOP, checkFlyout, SNAP_LAYOUTS, SNAP_ZONES, snapRect, SHELL_TITLES } = require('./js/core/shell-windows.cjs');
const { createClipboardHistory, createPictureDecoder, pasteKeys } = require('./js/core/clipboard-history.cjs');
const { findSystemBin } = require('./js/core/system-bin.cjs');
const { mimeFor: _mimeFor, readFileAtMost } = require('./js/core/protocol-files.cjs');
const { createInvokeAuthorizer } = require('./js/core/invoke-authorizer.cjs');
const { APP_ORIGIN: _APP_ORIGIN, isAppUrl: _isAppUrl, originOf: _originOf, mayOpenExternally, guardContents } = require('./js/core/app-navigation.cjs');
const { createFrameAccess, createAtmosExtHandler } = require('./js/core/atmos-ext-protocol.cjs');

let _extensionPreferences = null;
let _startupDisabled = { plugin: new Set(), service: new Set() };

// Chromium's sandbox (chromium-sandbox.cjs): read from the command line
// Chromium runs with. Off (--no-sandbox, which the AppImage's launcher adds
// where user namespaces are off), Atmos still starts, as it's the whole
// desktop on Linux, but opens no web pages (the web host's refuseWeb), and
// says why: at the top of Settings, under the version, and once in the log.
const _sandbox = sandboxState({ hasSwitch: name => app.commandLine.hasSwitch(name), argv: process.argv, env: process.env, isPackaged: app.isPackaged });
const _webRefusal = webRefusal(_sandbox);

// A middle click scrolls, as on Windows (blink-features.cjs: Chromium has
// autoscroll off on Linux), in Atmos's pages and Atmos Browser's alike.
enableBlinkFeatures(app.commandLine);

// A detached Windows launch can outlive the terminal that supplied stdout.
// Do not turn a diagnostic write to that closed pipe into an app crash.
for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', error => {
    if (error.code !== 'EPIPE') throw error;
  });
}

protocol.registerSchemesAsPrivileged([
  {
    // atmos-wallpaper://current/<n>: the video wallpaper, played from where
    // it is (wallpaper-source.cjs openVideo), never copied: byte ranges of
    // the one video the main process remembered, read-only. Only the
    // desktop page's policy lets media come from it (_appPageCsp).
    scheme: 'atmos-wallpaper',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
  {
    scheme: 'atmos-resource',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
  {
    // atmos-files://media/<token>: an image or a video Atmos Files' viewer
    // shows (files-media.cjs), by a token made for Files' own window, never
    // by path; byte ranges for video. Not fetch- or CORS-enabled: a page can
    // show it in an <img> or <video> its policy allows, never read it.
    scheme: 'atmos-files',
    privileges: { standard: true, secure: true, stream: true },
  },
  {
    // atmos-app:// serves the app shell itself (index.html + js/ + css/ +
    // assets/) instead of loading it over file://. This exists purely to
    // give the renderer a STABLE origin. When loaded via file://, Chromium
    // partitions localStorage/IndexedDB by the full path of the loading
    // file — fine for a normal install, but fatal for a portable exe: each
    // launch self-extracts to a new random %TEMP%\<random>\resources\app
    // folder, so the file:// origin (and therefore the storage partition)
    // is different every single run, and everything persist.js writes
    // becomes unreachable the moment that temp folder gets cleaned up.
    // atmos-app://local/... is the same origin every launch regardless of
    // where the exe unpacked itself, so localStorage/IndexedDB now live in
    // one consistent place on disk. `standard: true` is required so
    // relative paths in index.html (script src="js/...", href="css/...")
    // resolve the normal way instead of erroring.
    // codeCache: Chromium keeps compiled scripts only for http(s) unless a
    // standard scheme asks; without it every window recompiled Core's
    // modules on every start. The cache is checked against the source, so
    // a changed file is compiled afresh.
    scheme: 'atmos-app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true },
  },
  {
    // atmos-ext://<host>/ serves framed extensions (see
    // js/core/extension-frames.cjs). Each host is its own origin, so its own
    // storage partition, and nothing on it can reach the Atmos page.
    // None of the atmos-* schemes bypass CSP, so a frame's policy also
    // decides which Atmos resources it may load.
    // codeCache as for atmos-app (an extension's update changes the source,
    // so its old cache is not used).
    scheme: 'atmos-ext',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
  },
  {
    // atmos-decoder://page/: the empty page Atmos Browser's Set as Wallpaper
    // makes an animation a video in (web-host.cjs wallpaperVideo), served
    // only in the icons' sandboxed session, which has no network. Secure,
    // because WebCodecs is there only in a secure context; nothing else.
    scheme: webPolicy.DECODER_SCHEME,
    privileges: webPolicy.DECODER_PRIVILEGES,
  },
]);

// What the atmos-* protocols serve from disk: protocol-files.cjs.

/**
 * The Atmos page's Content-Security-Policy. The page holds the preload
 * bridges and checks every extension's SDK calls, so it runs only Atmos's
 * own files: no inline scripts (only the import map, by its hash), no
 * eval, no plugins. Frames are atmos-ext://; images and media also come
 * from blobs, data URLs and atmos-resource://; the network reaches only
 * what the system services declare (Location's geocoding). Styles may be
 * inline (Core sets element styles throughout). Built once, on first use.
 */
let _appPageCspValue = null;
function _appPageCsp() {
  if (_appPageCspValue) return _appPageCspValue;
  const crypto = require('crypto');
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const importMap = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  // The browser hashes the script's text after the HTML parser has turned
  // CR and CRLF into LF, so the file's own line endings must not reach the
  // hash: a checkout with Windows endings would otherwise block the import
  // map, and with it every system service (0.14.0's installer did).
  const importMapText = importMap ? importMap[1].replace(/\r\n?/g, '\n') : '';
  const importMapHash = importMap ? `'sha256-${crypto.createHash('sha256').update(importMapText).digest('base64')}'` : '';
  const hosts = new Set();
  for (const entry of _catalog.list('services').filter(item => item.tier === 'system')) {
    for (const host of entry.manifest?.permissions?.network || []) {
      if (typeof host === 'string' && /^(\*\.)?[a-z0-9.-]+$/i.test(host)) hosts.add(`https://${host}`);
    }
  }
  _appPageCspValue = [
    "default-src 'self'",
    `script-src 'self' ${importMapHash}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: atmos-ext: atmos-resource: atmos-files:",
    "media-src 'self' data: blob: atmos-resource: atmos-wallpaper: atmos-files:",
    "font-src 'self' data: blob:",
    `connect-src 'self' data: blob: atmos-resource: ${[...hosts].join(' ')}`.trim(),
    // Frames are atmos-ext:// only; the main process's navigation guard
    // (will-frame-navigate) refuses anything else. http(s) is listed so
    // that guard, not this policy, blocks a frame navigating itself away:
    // the frame then stays as it was instead of turning into an error page.
    'frame-src atmos-ext: https: http:',
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return _appPageCspValue;
}

/** Serves atmos-app://local/<path> by reading straight out of the app
 *  bundle directory (__dirname) — same files loadFile('index.html') used
 *  to read directly, just fronted by a scheme with a fixed origin instead
 *  of a file:// path that moves every portable-mode launch. See the scheme
 *  registration comment above for why this exists. Registered once, at
 *  app.whenReady() time, same pattern as the other two protocols. */
function _registerAtmosAppProtocol() {
  protocol.handle('atmos-app', async (request) => {
    try {
      const url = new URL(request.url); // atmos-app://local/<path>
      let rel = decodeURIComponent(url.pathname || '/');
      if (rel === '' || rel === '/') rel = '/index.html';
      // Core's hidden storage page (see _withStoragePage): empty; its frames
      // see the storage extensions' frames use in the Atmos window.
      if (rel === '/__atmos/storage.html') {
        return new Response('<!doctype html><title></title><body></body>', {
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }

      const filePath = resolveContainedPath(__dirname, rel);

      // Guard against escaping the app directory via a crafted '..' path.
      if (!filePath) {
        return new Response('Forbidden', { status: 403 });
      }

      const buf = await fs.promises.readFile(filePath);
      const headers = { 'Content-Type': _mimeFor(filePath) };
      // The policy follows the file served, not the path's spelling: a
      // doubled or encoded slash resolves to the same page and must get the
      // same policy. Any other document (an SVG opened as a page, say) gets
      // one that runs nothing.
      const page = path.relative(__dirname, filePath).split(path.sep).join('/');
      if (page === 'index.html' || page === 'background.html' || page === 'panel.html') headers['Content-Security-Policy'] = _appPageCsp();
      // The shell's windows (shell-host.cjs): Atmos's own scripts and styles,
      // images as data: (apps' icons) or from extensions' folders (panels'
      // icons); no frames, no web pages, nothing fetched.
      else if (page === 'shell.html') headers['Content-Security-Policy'] = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: atmos-ext:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
      else if (/^(text\/html|application\/xhtml\+xml|image\/svg\+xml)\b/.test(headers['Content-Type'])) headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
      return new Response(buf, { status: 200, headers });
    } catch (e) {
      console.error('[main] atmos-app protocol error:', e.message, request.url);
      return new Response('Not found', { status: 404 });
    }
  });
}


const DEFAULT_WINDOW_BOUNDS = { width: 1280, height: 800 };
const WINDOW_STATE_FILENAME = 'window-state.json';
// The window is opaque, with the theme's workspace colour behind the page
// (Atmos Dark's until the page says which theme it has). The see-through
// window it could be until 0.24 is gone; a window-appearance.json an older
// Atmos saved is ignored.
const WINDOW_BACKGROUND = '#050506';
// The window's icon: Windows reads the .ico; elsewhere Electron takes a PNG.
const WINDOW_ICON = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon-linux.png');

function _loadWindowState() {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), WINDOW_STATE_FILENAME), 'utf8'));
    const bounds = state?.bounds;
    if (!bounds || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return {};

    // A monitor may have been disconnected since the previous session. Only
    // restore an explicit position if some current display still intersects it.
    const intersectsDisplay = Number.isFinite(bounds.x) && Number.isFinite(bounds.y) &&
      screen.getAllDisplays().some(({ bounds: display }) =>
        bounds.x < display.x + display.width && bounds.x + bounds.width > display.x &&
        bounds.y < display.y + display.height && bounds.y + bounds.height > display.y);

    return {
      bounds: {
        width: Math.max(400, Math.round(bounds.width)),
        height: Math.max(300, Math.round(bounds.height)),
        ...(intersectsDisplay ? { x: Math.round(bounds.x), y: Math.round(bounds.y) } : {}),
      },
      isMaximized: state.isMaximized === true,
      isFullScreen: state.isFullScreen === true,
    };
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('[main] unable to restore window state:', error.message);
    return {};
  }
}

function _saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const statePath = path.join(app.getPath('userData'), WINDOW_STATE_FILENAME);
    const temporaryPath = `${statePath}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify({
      bounds: win.getNormalBounds(),
      isMaximized: win.isMaximized(),
      isFullScreen: win.isFullScreen(),
    }, null, 2));
    fs.renameSync(temporaryPath, statePath);
  } catch (error) {
    console.warn('[main] unable to save window state:', error.message);
  }
}

function createWindow() {
  const preloadPath = path.join(__dirname, 'preload.js');
  console.log('[main] preload path:', preloadPath);
  console.log('[main] preload exists:', fs.existsSync(preloadPath));

  // In the Atmos session the window is the desktop: always fullscreen, and
  // never what an earlier start saved (a maximised window kept from a
  // reload made Hyprland take its fullscreen away). hyprland.lua also
  // ignores the window's own fullscreen and maximise requests. With the
  // shell's windows it is never fullscreen of itself (that would hide the
  // taskbar, as a game does): an ordinary window over the whole screen,
  // beneath the taskbar, so its wallpaper shows through the taskbar's glass.
  // It starts at the screen's size, which shell-host.cjs keeps it at (a
  // window Hyprland resizes after it maps shows its old frame until the page
  // next changes).
  const windowState = _inSession ? (_shellMode ? { bounds: { x: 0, y: 0, ...screen.getPrimaryDisplay().size } } : { isFullScreen: true }) : _loadWindowState();

  const win = new BrowserWindow({
    ...DEFAULT_WINDOW_BOUNDS,
    ...windowState.bounds,
    fullscreen: windowState.isFullScreen,
    frame: false,
    // The page's own title, from the start: what a compositor's rules see
    // as the window maps (linux/hyprland.lua, sway.conf).
    title: 'ATMOS',
    backgroundColor: WINDOW_BACKGROUND,
    resizable: true,
    // Never squeezed to nothing by a drag at its edge (Chromium ends Atmos
    // on an empty window: the taskbar, 8 October). A floor only, so a page
    // going fullscreen (a video) isn't held back.
    minWidth: 480,
    minHeight: 320,
    roundedCorners: true,
    hasShadow: false,
    icon: WINDOW_ICON,
    webPreferences: {
      nodeIntegration:  false,
      contextIsolation: true,
      // The preload needs only Electron's renderer modules (contextBridge,
      // ipcRenderer, webUtils), which a sandboxed preload has.
      sandbox:          true,
      preload:          preloadPath,
      // Atmos Browser's pages are <webview>s Core's web layer makes in this
      // page; will-attach-webview (web-host.cjs) fixes what each one runs
      // with, and refuses any other.
      webviewTag:       true,
      // Linux: CSS's sans-serif, serif and monospace are fontconfig's
      // (Appearance's System Default); Chromium's own would be Liberation's.
      defaultFontFamily: _fontDefaults,
    }
  });
  // Its role, before its page can send anything: Atmos's one window, every
  // right it has always had (window-roles.cjs).
  _roles.assign(win.webContents, { role: ROLE.desktop });
  _web.setWindow(win);

  if (windowState.isMaximized && !windowState.isFullScreen) win.maximize();

  let saveTimer;
  const scheduleWindowStateSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => _saveWindowState(win), 250);
  };
  // The session's window asks for fullscreen itself once it's ready, and
  // again if anything takes it away (Hyprland grants a window's own
  // request; its window rule alone didn't make it fullscreen).
  // With the shell's windows it is an ordinary maximised window instead (shell-host.cjs keeps it so).
  if (_inSession && !_shellMode) {
    win.once('ready-to-show', () => { if (!win.isFullScreen()) win.setFullScreen(true); });
    win.on('leave-full-screen', () => setTimeout(() => { if (!win.isDestroyed() && !win.isFullScreen()) win.setFullScreen(true); }, 0));
  }

  // The session's window is always the whole screen: nothing to keep, and
  // what's kept for Atmos as an app (outside the session) stays as it was.
  if (!_inSession) {
    win.on('resize', scheduleWindowStateSave);
    win.on('move', scheduleWindowStateSave);
  }

  // The volume, in the Atmos session on Linux: the compositor's keys change
  // it (wpctl), and the sidebar's footer shows it (volume-watch.cjs).
  if (powerAvailable()) {
    const { spawn, execFile } = require('child_process');
    const volume = watchVolume({
      // The first reading too (`first`): the tray may have looked before PipeWire was up.
      onChange: (value, { first = false } = {}) => { for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.shell])) contents.send('volume:changed', { ...value, first }); },
      spawn: (file, args) => spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'] }),
      read: () => new Promise((resolve, reject) => execFile(WPCTL, ['get-volume', '@DEFAULT_AUDIO_SINK@'], { timeout: 2000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)))),
      warn: message => console.warn(`[volume] ${message}`),
    });
    win.once('closed', () => volume.stop());
    _watchNetwork(win);

    // The session's control channel (linux/atmos-control): the media keys
    // go to the page (media-keys.js: Now Playing), a reload as rev/reload.
    const file = controlPath();
    const control = file && listenForControl({
      file,
      mkfifo: target => require('child_process').execFileSync('/usr/bin/mkfifo', ['-m', '600', target]),
      onCommand: command => {
        if (win.isDestroyed()) return;
        // A folder another app opens with Atmos Files (its desktop entry: files-handler.cjs).
        const folder = openFolderOf(command);
        if (folder !== null) { void _openFolderFromApp(folder); return; }
        // An app's window's maximise button, in the title bar Atmos puts on it (linux/atmos-bars): its snap layouts.
        const snap = snapLayoutsOf(command);
        if (snap) { _snapLayoutsOfApp(snap); return; }
        if (command === 'reload') _reloadAtmos(win);
        // The snipping tool's keys; "-ready": hyprland.lua has hidden the pointer already (atmosSnip), so no wait.
        else if (command.startsWith('snip')) {
          const ready = command.endsWith('-ready');
          const word = ready ? command.slice(0, -'-ready'.length) : command;
          void _takeScreenshot(win, { snip: 'region', 'snip-window': 'window', 'snip-screen': 'screen' }[word], { cursorHidden: ready });
        }
        else if (command.startsWith('switcher-') || command.startsWith('taskview')) _switcherCommand(command);
        else if (command === 'measure-glass') void _measureGlass();
        // The screen locked and unlocked (atmos-lock): a video wallpaper waits meanwhile.
        else if (command === 'screen-locked' || command === 'screen-unlocked') _setScreenLocked(command === 'screen-locked');
        // A window's corners went square or round in Hyprland (maximised, snapped, back: hypr.cjs squareSignal):
        // the window list read again, so its page draws its edge for it (_tellSquare).
        else if (command === 'square') void _windows?.resync();
        // A window dragged to the screen's edge (hyprland.lua atmosSnap): where it would snap, or none.
        else if (command.startsWith('snap-preview-')) {
          // Its page plays it in as it comes on the screen.
          if (_shell?.snapPreview(command === 'snap-preview-none' ? null : command.slice('snap-preview-'.length))) _toShell('snap', { zone: _shell.state().snap.zone });
        }
        // Super+V: clipboard history, opened or closed (with the shell's windows only: it's drawn in one).
        else if (command === 'clipboard') _toggleClipboard();
        else if (command === 'launcher') {
          // Super tapped alone: the command bar, over whatever has the
          // keyboard (a pop-up window gives it back to Atmos first). With the
          // shell's windows the bar is a window of its own: nothing comes forward.
          if (!_shellMode && !win.isFocused()) win.focus();
          win.webContents.send('atmos:launcher');
        }
        else win.webContents.send('media:key', command);
      },
      warn: message => console.warn(`[control] ${message}`),
    });
    if (control) win.once('closed', () => control.stop());
  }
  const syncFullscreenState = () => {
    scheduleWindowStateSave();
    if (!win.webContents.isDestroyed()) {
      win.webContents.send('fullscreen-changed', win.isFullScreen());
    }
  };
  const syncMaximizedState = () => {
    scheduleWindowStateSave();
    if (!win.webContents.isDestroyed()) {
      win.webContents.send('maximized-changed', win.isMaximized());
    }
  };
  win.on('enter-full-screen', syncFullscreenState);
  win.on('leave-full-screen', syncFullscreenState);
  win.on('maximize', syncMaximizedState);
  win.on('unmaximize', syncMaximizedState);
  win.on('close', () => {
    clearTimeout(saveTimer);
    _saveWindowState(win);
  });
  // Windows is shutting down or signing out: no installer is started on
  // the way out (it could be stopped halfway).
  win.on('session-end', () => { _sessionEnding = true; });

  win.webContents.on('before-input-event', (event, input) => {
    // DevTools only when running from source, or started with --devtools:
    // otherwise, in an installed Atmos, they'd be a console on the page
    // that holds every bridge.
    if (input.key === 'F12' && input.type === 'keyDown' && (!app.isPackaged || process.argv.includes('--devtools'))) {
      win.webContents.isDevToolsOpened()
        ? win.webContents.closeDevTools()
        : win.webContents.openDevTools({ mode: 'detach' });
    }
    // Ctrl+R reloads what has the keyboard: an extension's frame (its
    // panel, widget or settings page) by itself; Atmos Browser's panel
    // reloads its tab (the browser takes the key); Atmos's own page, all of
    // Atmos (as rev/reload does).
    if (input.key === 'r' && input.control && !input.alt && !input.meta && input.type === 'keyDown') {
      const frame = _topFrameOf(win.webContents.focusedFrame, win.webContents.mainFrame);
      if (frame && _isWebExtensionFrame(frame)) return;
      // The terminal has the keyboard: Ctrl+R is the shell's (history search).
      if (!frame && _terminalFocused.has(win.webContents.id)) return;
      event.preventDefault();
      if (frame && frame.origin?.startsWith('atmos-ext://')) frame.reload();
      else if (!frame) _reloadAtmos(win);
    }
  });

  Menu.setApplicationMenu(null);

  win.webContents.on('preload-error', (_, preloadPath, error) => {
    console.error('[main] preload-error:', preloadPath, error);
  });

  win.webContents.on('console-message', (_, _level, message) => {
    console.log('[renderer]', message);
  });

  // The page's address says whether it's the Atmos session's desktop
  // (js/boot/session.js: no header, the taskbar).
  const query = new URLSearchParams();
  if (_inSession) query.set('session', '1');
  if (_shellMode) query.set('shell', '1');
  win.loadURL(`atmos-app://local/index.html${query.size ? `?${query}` : ''}`);
}

// ── Who may call ──────────────────────────────────────────────────────────────
// Every channel in this file answers the Atmos page and nothing else
// (ipc-gate.cjs): each registers through _page, never ipcMain directly
// (ipc-gate.test.cjs checks). The window controls below act on the sender's
// window, which for one of Atmos Browser's tabs is the Atmos window too.
// Every channel names the window roles that may call it (window-roles.cjs):
// today Atmos's one window, `desktop`, calls them all.
const _roles = createWindowRoles({ fromAtmosPage: event => _fromAtmosPage(event) });
const _page = gated(ipcMain, _roles);

// ── Client certificates ───────────────────────────────────────────────────────
// A site that asks for a TLS client certificate gets none. Electron's
// default is to answer with the first certificate in the store, without a
// word: on a work or eID computer that's your name, employer and a stable
// identifier, to any https site in Atmos Browser (an ordinary or a private
// tab) and to anything else Atmos loads. Nothing in Atmos uses one; a site
// that needs one says it couldn't sign you in.
app.on('select-client-certificate', (event, _contents, _url, _list, callback) => {
  event.preventDefault();
  callback();
});

// ── Window controls ───────────────────────────────────────────────────────────

// In the Atmos session the window is the desktop: always fullscreen, never
// minimised or maximised, and closed only by logging out (rev/logout,
// Ctrl+Alt+Delete), so the window controls do nothing there.
_page.handle('toggle-fullscreen', [ROLE.desktop], (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  if (_inSession) return true;
  const fullscreen = !win.isFullScreen();
  win.setFullScreen(fullscreen);
  return fullscreen;
});

// package.json sits at the repo root, outside the core/ folder atmos-app://
// serves, so the renderer asks for the version instead of fetching it.
_page.handle('app:version', [ROLE.desktop], () => app.getVersion());

_page.handle('is-fullscreen', [ROLE.desktop], (event) => {
  return BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false;
});

_page.handle('is-maximized', [ROLE.desktop], (event) => {
  return BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false;
});

_page.handle('task-view:capture-preview', [ROLE.desktop], async (event, requestedRect) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return null;
  const contentBounds = win.getContentBounds();
  const values = ['x', 'y', 'width', 'height'].map(key => Number(requestedRect?.[key]));
  if (!values.every(Number.isFinite)) return null;

  const x = Math.max(0, Math.min(contentBounds.width - 1, Math.round(values[0])));
  const y = Math.max(0, Math.min(contentBounds.height - 1, Math.round(values[1])));
  const width = Math.max(1, Math.min(contentBounds.width - x, Math.round(values[2])));
  const height = Math.max(1, Math.min(contentBounds.height - y, Math.round(values[3])));
  try {
    let image = await win.webContents.capturePage({ x, y, width, height });
    const size = image.getSize();
    if (size.width > 720) image = image.resize({ width: 720, quality: 'good' });
    return `data:image/jpeg;base64,${image.toJPEG(76).toString('base64')}`;
  } catch (error) {
    console.warn('[main] task-view preview capture failed:', error.message);
    return null;
  }
});

_page.on('win-minimize', [ROLE.desktop], (event) => {
  if (_inSession) return;
  BrowserWindow.fromWebContents(event.sender)?.minimize();
});

_page.on('win-maximize', [ROLE.desktop], (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || _inSession) return;
  win.isMaximized() ? win.unmaximize() : win.maximize();
});

_page.on('win-close', [ROLE.desktop], (event) => {
  if (_inSession) return;
  BrowserWindow.fromWebContents(event.sender)?.close();
});

// ── Extension discovery ──────────────────────────────────────────────────
// Bundled extensions ship with Atmos: resources/extensions/{plugins,services}
// in a build, or the repo's plugins/ and services/ when running from source.
// Unpackaged, launching with --extensions-root=<dir> bundles <dir>/plugins
// and <dir>/services instead (development and the end-to-end checks). The
// system services are not bundled extensions: they are part of Core
// (core/system).
//
// Installed extensions live in %APPDATA%/atmos/{plugins,services}. One
// signed with an official key (core/trusted-keys.json) is first-party
// ("official") there too, and the highest official version of an id wins;
// anything else installed is third-party ("community"). See
// extension-catalog.cjs and extension-signing.cjs. The handlers below only
// list what is present; frames load extensions' files over atmos-ext://.
const _installedRoots = {};

function _bundledRoot(kind) {
  // Bundled extensions are official, so a packaged Atmos never takes them from elsewhere.
  const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--extensions-root='));
  if (flag) return path.join(path.resolve(flag.slice('--extensions-root='.length)), kind);
  return app.isPackaged
    ? path.join(process.resourcesPath, 'extensions', kind)
    : path.join(__dirname, '..', kind);
}

function _installBase() {
  let base;
  if      (process.platform === 'win32')  base = process.env.APPDATA;
  else if (process.platform === 'darwin') base = path.join(process.env.HOME, 'Library', 'Application Support');
  else                                    base = process.env.XDG_CONFIG_HOME || path.join(process.env.HOME, '.config');
  return path.join(base, 'atmos');
}

// Services used to be installed in a singular "service" folder. Move it to
// "services" once; if that fails (a file held open, say), keep using the old
// folder for this session rather than starting with no services.
function _migrateLegacyServicesDir(base) {
  const current = path.join(base, 'services');
  const legacy = path.join(base, 'service');
  if (!fs.existsSync(legacy)) return current;
  try {
    const isEmpty = dir => fs.readdirSync(dir).length === 0;
    if (fs.existsSync(current) && isEmpty(current)) fs.rmdirSync(current);
    if (!fs.existsSync(current)) {
      fs.renameSync(legacy, current);
      console.log(`[main] moved installed services: ${legacy} -> ${current}`);
    } else if (isEmpty(legacy)) {
      fs.rmdirSync(legacy);
    } else {
      console.warn(`[main] both ${legacy} and ${current} exist; loading ${current}. Merge or remove the old folder.`);
    }
    return current;
  } catch (error) {
    console.warn(`[main] could not move ${legacy} to ${current}; using the old folder this session:`, error.message);
    return legacy;
  }
}

/** %APPDATA%/atmos/<kind> — where users add their own (third-party) extensions. */
function _installedRoot(kind) {
  if (_installedRoots[kind]) return _installedRoots[kind];
  const base = _installBase();
  const dir = kind === 'services' ? _migrateLegacyServicesDir(base) : path.join(base, kind);
  fs.mkdirSync(dir, { recursive: true });
  _installedRoots[kind] = dir;
  return dir;
}

// Keys whose signatures make an extension official. Unpackaged (development
// and end-to-end runs only), --trusted-keys=<file> or ATMOS_TRUSTED_KEYS adds
// a list of test keys; a packaged Atmos trusts only its own list.
function _trustedKeyFiles() {
  const files = [path.join(__dirname, 'trusted-keys.json')];
  if (!app.isPackaged) {
    const flag = process.argv.find(arg => arg.startsWith('--trusted-keys='));
    const extra = flag ? flag.slice('--trusted-keys='.length) : process.env.ATMOS_TRUSTED_KEYS;
    if (extra) files.push(path.resolve(extra));
  }
  return files;
}
const _trustedKeys = loadTrustedKeys(_trustedKeyFiles());

// The extension manager (extension-manager.cjs): sources, and install /
// update / remove applied at the next start. Unpackaged, --extension-source=
// (or ATMOS_EXTENSION_SOURCE) adds a source for this session.
function _sessionSources() {
  if (app.isPackaged) return [];
  const flag = process.argv.find(arg => arg.startsWith('--extension-source='));
  const value = flag ? flag.slice('--extension-source='.length) : process.env.ATMOS_EXTENSION_SOURCE;
  return value ? [value] : [];
}

// How long a main.cjs activate() may take (extension-host.cjs). Unpackaged,
// --activation-timeout=<ms> changes it, so end-to-end runs needn't wait.
function _activationTimeoutMs() {
  const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--activation-timeout='));
  const value = flag ? Number(flag.slice('--activation-timeout='.length)) : NaN;
  return Number.isFinite(value) && value > 0 ? value : ACTIVATION_TIMEOUT_MS;
}

// An installer carries Core and the system services built in; every other
// extension is a package. A release build downloads them from the official
// source (core/extension-sources.json, the GitHub releases); a personal
// build also carries its own as signed packages in
// resources/extensions/packages (scripts/after-pack.cjs), "Comes with
// Atmos", which then serve the first run and upgrades offline. Unpackaged,
// --seed-packages=<dir> stands in for those.
function _seedSources() {
  let location = null;
  if (app.isPackaged) location = path.join(process.resourcesPath, 'extensions', 'packages');
  else {
    const flag = process.argv.find(arg => arg.startsWith('--seed-packages='));
    if (flag) location = path.resolve(flag.slice('--seed-packages='.length));
  }
  return location && fs.existsSync(path.join(location, 'index.json')) ? [{ location, name: 'Comes with Atmos' }] : [];
}

const _BUILT_IN_SOURCES_FILE = path.join(__dirname, 'extension-sources.json');

// The extensions Atmos itself ships with (core/built-in-extensions.json):
// Atmos Browser. An installer carries them (scripts/after-pack.cjs), so they
// are there from the first start, never offered in the picker, switched off
// rather than removed, and the built-in panel is the one Atmos opens on. Only
// an official copy counts: a community extension can't take the id.
function _loadBuiltIn() {
  const out = { plugin: new Set(), service: new Set() };
  try {
    const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'built-in-extensions.json'), 'utf8'));
    for (const id of Array.isArray(list.plugins) ? list.plugins : []) if (typeof id === 'string') out.plugin.add(id);
    for (const id of Array.isArray(list.services) ? list.services : []) if (typeof id === 'string') out.service.add(id);
  } catch (error) {
    console.warn('[extensions] could not read built-in-extensions.json:', error.message);
  }
  return out;
}
const _BUILT_IN = _loadBuiltIn();

/** Whether this catalog entry is one of the extensions Atmos ships with (an official copy of it). */
function _isBuiltIn(entry) {
  return !!entry && entry.tier === 'first-party' && _BUILT_IN[entry.kind]?.has(entry.id) === true;
}

/**
 * Where the first-run picker and the upgrade install take packages from:
 * the packages that come with Atmos if there are any, otherwise (installed
 * Atmos) the built-in sources. Running from source has no first run, unless
 * --setup-source=<folder or https://> (tests) says where from.
 */
function _setupSources() {
  const seed = _seedSources();
  if (seed.length) return seed;
  if (!app.isPackaged) {
    const flag = process.argv.find(arg => arg.startsWith('--setup-source='));
    return flag ? [{ location: flag.slice('--setup-source='.length), name: 'Atmos' }] : [];
  }
  try {
    return (JSON.parse(fs.readFileSync(_BUILT_IN_SOURCES_FILE, 'utf8')).sources || [])
      .filter(item => typeof item?.location === 'string').map(item => ({ location: item.location, name: item.name || null }));
  } catch { return []; }
}

/**
 * Whether this user data has been used before (an Atmos that bundled its
 * extensions is being upgraded), as opposed to a first start.
 */
function _usedBefore(userData) {
  return ['Local Storage', 'extension-preferences.json', 'extension-approvals.json', 'window-state.json']
    .some(name => fs.existsSync(path.join(userData, name)));
}

// Downloads from sources (indexes, packages, the Atmos installer): Atmos's
// own schemes bypassed, https kept through every redirect, bounded, and
// stopped if they stall (source-fetch.cjs).
const _sources = createSourceFetch({ net });

// Unpackaged, --github-releases=<folder> serves GitHub repositories' latest
// releases from <folder>/<owner>/<repo>/ (end-to-end tests of community
// sources, without GitHub).
const _GITHUB_RELEASES = (() => {
  const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--github-releases='));
  return flag ? path.resolve(flag.slice('--github-releases='.length)) : null;
})();

/** A download for a web source, refused past maxBytes. */
function _fetchSourceFile(url, maxBytes) {
  const release = _GITHUB_RELEASES && /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/latest\/download\/([^/]+)$/.exec(url);
  if (release) {
    const file = path.join(_GITHUB_RELEASES, release[1], release[2], release[3]);
    if (!file.startsWith(_GITHUB_RELEASES + path.sep)) return Promise.reject(new Error('Not found'));
    return fs.promises.stat(file).then(stat => {
      if (stat.size > maxBytes) throw new Error(`${release[3]} is too large`);
      return fs.promises.readFile(file);
    });
  }
  return _sources.fetchBuffer(url, maxBytes);
}

const _manager = createExtensionManager({
  userData: app.getPath('userData'),
  installedRoot: _installedRoot,
  trustedKeys: _trustedKeys,
  // Unpackaged, --no-built-in-sources leaves the official source (GitHub) out: an end-to-end run reaches no network.
  builtInSourceFiles: !app.isPackaged && process.argv.includes('--no-built-in-sources') ? [] : [_BUILT_IN_SOURCES_FILE],
  extraSources: _sessionSources(),
  seedSources: _seedSources(),
  setupSources: _setupSources(),
  fetchUrl: _fetchSourceFile,
  installed: () => [..._catalog.list('plugins'), ..._catalog.list('services')].map(entry => ({
    ...entry, loadable: _trust?.get(entry)?.loadable !== false, active: _isActive(entry),
  })),
  // Built in (Atmos Browser): never offered in the picker or installed over.
  builtIn: (kind, id) => _BUILT_IN[kind]?.has(id) === true,
  appVersion: app.getVersion(),
});

// ── Atmos updating itself (atmos-update.cjs) ─────────────────────────────

let _sessionEnding = false;     // Windows is shutting down: install nothing on the way out
let _installOnQuit = false;     // "Restart to update": install as Atmos quits, and start it again
let _relaunching = false;       // Atmos restarts itself (app.relaunch): install nothing on the way out
let _started = false;           // the window is up (a second instance quits before it)

/**
 * Unpackaged, --update-test-install=<file> (end-to-end runs) stands in for
 * an installed copy: the installer isn't run, what would have run is
 * written to <file>.
 */
function _updateTestFile() {
  if (app.isPackaged) return null;
  const flag = process.argv.find(arg => arg.startsWith('--update-test-install='));
  return flag ? path.resolve(flag.slice('--update-test-install='.length)) : null;
}

/**
 * Unpackaged, two more stand-ins for the end-to-end runs:
 * --update-test-appimage=<file> is the AppImage an update replaces (a
 * relaunch from it is written to the --update-test-install record instead),
 * and --update-test-platform=<platform> is the platform whose installer
 * the index is read for (win32, to see the NSIS path on Linux).
 */
function _updateTestFlag(name) {
  if (app.isPackaged) return null;
  const flag = process.argv.find(arg => arg.startsWith(`--${name}=`));
  return flag ? flag.slice(name.length + 3) : null;
}

/**
 * The AppImage this copy runs from, when it can replace it: the AppImage
 * runtime names its file in APPIMAGE, and Atmos must be able to write
 * both the file and its folder (an AppImage put in /opt by root is
 * updated the way it was installed, not by Atmos).
 */
function _appImageFile() {
  const file = process.env.APPIMAGE;
  if (process.platform !== 'linux' || !app.isPackaged || !file || !path.isAbsolute(file)) return null;
  try {
    fs.accessSync(file, fs.constants.W_OK);
    fs.accessSync(path.dirname(file), fs.constants.W_OK);
    return fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

// In the Atmos session on Linux (linux/atmos-run sets ATMOS_SESSION=1) the
// session starts Atmos again when it exits with this code; quitting with 0
// ends the session.
const SESSION_RESTART_CODE = 75;
const _inSession = process.env.ATMOS_SESSION === '1';
// The shell's windows (shell-host.cjs): the taskbar
// (and later the command bar and Alt+Tab) as windows of their own, in the
// Atmos session on Hyprland, unless Settings → Display turned them off
// ("shell-windows 0" in display.conf). Decided as Atmos starts.
let _shellMode = false;
// A shell window failing gives way to the taskbar in Atmos's window for the
// rest of the login, whether Atmos saw it fail or was ended by it
// (shell-guard.cjs, its marks in the session's runtime folder).
const _shellGuard = createShellGuard({ dir: controlPath() ? path.dirname(controlPath()) : null, session: process.env.HYPRLAND_INSTANCE_SIGNATURE || '' });
let _shellFellBack = null; // why, when this start gave way
// The rules Hyprland runs this login and this Atmos disagree (an update
// installed since you logged in: hyprland-lua-check.cjs): why, or null. Then
// Atmos keeps to its one window, which needs nothing of the rules, and asks
// you to log out to finish updating.
let _updatePending = null;
async function _checkHyprlandLua() {
  if (!_inSession || !process.env.HYPRLAND_INSTANCE_SIGNATURE) return null;
  const answer = await _runProgram('/usr/bin/hyprctl', ['eval', hyprLua.luaReport()]);
  const verdict = checkLuaReport(readLuaReport(`${answer.stdout}\n${answer.stderr}`));
  return verdict.ok ? null : verdict.why;
}
function _readShellMode() {
  if (!_inSession || !process.env.HYPRLAND_INSTANCE_SIGNATURE) return false;
  if (_updatePending) return false;
  if (_shellGuard.failed()) { _shellFellBack = _shellGuard.reason(); return false; }
  try { return readDisplayConf(fs.readFileSync(path.join(app.getPath('userData'), 'display.conf'), 'utf8')).shellWindows !== false; }
  catch { return true; }
}
let _sessionRestart = false;
// The AppImage this Atmos started from, as it was then: a newer one put in
// its place since (dev-install.sh) makes a reload start it (_reloadAtmos).
const _startedFrom = process.platform === 'linux' ? stampFile(process.env.APPIMAGE) : null;

/**
 * Start Atmos again once it has quit (app.relaunch): from an AppImage, its
 * file, not the mount the running copy sees as its program, which is gone
 * once it exits; `from` names another file to start (an AppImage just put
 * in place). In the Atmos session, left to the session: Atmos exits with
 * SESSION_RESTART_CODE and atmos-run starts the AppImage again.
 */
function _relaunchAtmos(from = null) {
  if (_inSession) { _sessionRestart = true; return; }
  const appImage = from || (process.platform === 'linux' && app.isPackaged ? process.env.APPIMAGE : null);
  app.relaunch(appImage ? { execPath: appImage, args: process.argv.slice(1) } : undefined);
}

// electron-builder's registry key for Atmos's install (Software\<APP_GUID>,
// in HKCU for this user, HKLM for every user): UUID v5 of the appId
// "com.hashy.atmosphere" in its namespace (atmos-update.test.cjs checks it).
const _INSTALL_GUID = '61a4a7c5-b328-533c-af00-52ce914e709f';

/**
 * Whether the installer would ask Windows' permission: the same test it
 * makes (assistedInstaller.nsh, installer.nsi), an install for every user
 * recorded in HKLM. If the registry can't be read, anything outside local
 * app data counts, so Atmos never surprises you with a prompt on quit.
 */
function _installedForEveryUser(dir) {
  const { spawnSync } = require('child_process');
  // Windows' own reg.exe, by its full path (a bare name is looked for in
  // the working folder first).
  const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  const query = spawnSync(reg, ['query', `HKLM\\Software\\${_INSTALL_GUID}`, '/v', 'InstallLocation', '/reg:64'], { windowsHide: true, timeout: 5000, encoding: 'utf8' });
  if (query.status === 0) return true;
  // Not found (or not readable): still counted as for every user outside
  // local app data, where a per-user install goes.
  const local = process.env.LOCALAPPDATA;
  const relative = local ? path.relative(path.resolve(local), path.resolve(dir)) : '..';
  return !relative || relative.startsWith('..') || path.isAbsolute(relative);
}

/**
 * How this copy of Atmos is installed, for updating itself: an NSIS
 * install on Windows (its uninstaller beside Atmos.exe), for this user or
 * for every user (asked only when it matters, then remembered); on Linux,
 * an AppImage it can replace. Null when it can't update itself: running
 * from source, the portable build, an AppImage it can't write, a folder
 * build, macOS.
 */
function _updateInstall() {
  if (!app.isPackaged) {
    const appImage = _updateTestFlag('update-test-appimage');
    if (appImage) return { perMachine: false, appImage: path.resolve(appImage) };
    return _updateTestFile() ? { perMachine: false } : null;
  }
  if (process.platform === 'linux') {
    const appImage = _appImageFile();
    return appImage ? { perMachine: false, appImage } : null;
  }
  if (process.platform !== 'win32' || process.env.PORTABLE_EXECUTABLE_FILE) return null;
  const dir = path.dirname(process.execPath);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return null; }
  if (!names.some(name => /^Uninstall .+\.exe$/i.test(name))) return null;
  let perMachine = null;
  return { get perMachine() { if (perMachine === null) perMachine = _installedForEveryUser(dir); return perMachine; } };
}

/**
 * Where installers are downloaded: local app data on Windows (not the
 * roaming user data, for a 100 MB file; not "atmos-updater", which is
 * electron-builder's own), user data elsewhere.
 */
function _updateDownloadDir() {
  const base = process.platform === 'win32' && app.isPackaged && process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA : app.getPath('userData');
  return path.join(base, 'atmos-updates');
}

/** Start the installer on its own, so it outlives Atmos. Throws if it can't start. */
function _spawnInstaller(file, args) {
  const testFile = _updateTestFile();
  if (testFile) {
    fs.writeFileSync(testFile, JSON.stringify({ file, args, at: new Date().toISOString() }));
    return;
  }
  spawnDetached(file, args);
}

const _updater = createAtmosUpdater({
  appVersion: app.getVersion(),
  stateFile: path.join(app.getPath('userData'), 'atmos-update.json'),
  downloadDir: _updateDownloadDir(),
  install: _updateInstall(),
  download: (url, file, options) => _sources.downloadToFile(url, file, options),
  spawnInstaller: _spawnInstaller,
  // An AppImage replaced for "Restart to update": started again from its file.
  relaunchFrom: file => {
    const testFile = _updateTestFile();
    if (testFile) fs.writeFileSync(testFile, JSON.stringify({ relaunchFrom: file, at: new Date().toISOString() }));
    else _relaunchAtmos(file);
  },
  platform: _updateTestFlag('update-test-platform') || process.platform,
  onChange: () => { if (_started) _broadcastManager(); },
});

/**
 * "Restart to update": the installer must still match (said at once if
 * not); Atmos then quits as usual, its pages closing first, and the
 * installer starts once the windows are gone (will-quit) and starts Atmos
 * again.
 */
function _quitToInstall() {
  _updater.checkReady();
  _installOnQuit = true;
  console.log(`[update] quitting to install Atmos ${_updater.state().version}`);
  setImmediate(() => app.quit());
}

/**
 * An update downloaded two days ago and still not installed (Atmos left
 * open, Windows shut down around it): one notification, which opens
 * Settings → Extensions.
 */
const _nudges = new Set(); // kept referenced until closed, so clicks arrive
function _nudgeAboutUpdate() {
  if (!Notification.isSupported()) return;
  const version = _updater.nudgeDue();
  if (!version) return;
  const notification = new Notification({
    title: `Atmos ${version} is ready to install`,
    body: _updater.state().perMachine
      ? 'Restart Atmos to update it. It brings Chromium\'s latest security fixes to Atmos Browser.'
      : 'It installs when you quit Atmos, or restart it now. It brings Chromium\'s latest security fixes to Atmos Browser.',
  });
  notification.on('click', () => {
    const win = _desktopWindow();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.webContents.send('extensions:show-manager');
  });
  const forget = () => _nudges.delete(notification);
  notification.on('close', forget);
  notification.on('failed', forget);
  _nudges.add(notification);
  notification.show();
}

/**
 * Where "Atmos X is available" sends you: Core's own setting
 * (core/extension-sources.json "download"), never an address from a
 * source's index. Only https.
 */
function _atmosDownloadUrl() {
  try {
    const url = JSON.parse(fs.readFileSync(_BUILT_IN_SOURCES_FILE, 'utf8')).download;
    return typeof url === 'string' && /^https:\/\//i.test(url) ? url : null;
  } catch {
    return null;
  }
}

// The system services (Wallpaper, Audio) are part of Atmos itself:
// core/system/<id>, loaded by Core like the rest of its code.
const _SYSTEM_ROOT = path.join(__dirname, 'system');

// Extensions being written: --dev-extension=<folder> (a plugin) and
// --dev-service=<folder>, each as often as needed. Loaded from where they
// are, as community extensions without asking for approval, and reloaded
// when their files change (_watchDeveloperFolders). Packaged builds accept
// them too: they grant nothing a folder in %APPDATA%\atmos\plugins and an
// approval wouldn't.
function _developerFolders(kind) {
  const flag = kind === 'plugins' ? '--dev-extension=' : '--dev-service=';
  return process.argv.filter(arg => arg.startsWith(flag)).map(arg => path.resolve(arg.slice(flag.length)));
}

const _catalog = createExtensionCatalog({
  coreRoot: kind => (kind === 'services' ? _SYSTEM_ROOT : null),
  bundledRoot: _bundledRoot, installedRoot: _installedRoot, previousRoot: _manager.previousRoot, trustedKeys: _trustedKeys,
  developerFolders: _developerFolders,
});

let _trust = null;

/** Whether an extension is switched off for this session. System extensions never are. */
function _isStartupDisabled(entry) {
  return entry.tier !== 'system' && _startupDisabled[entry.kind].has(entry.id);
}

/** Switched on and trusted, before dependencies are considered. */
function _isUsableAlone(entry) {
  return !_isStartupDisabled(entry) && _trust?.get(entry)?.loadable !== false && !_activationFailures.has(refOf(entry))
    && !_stoppedNow.has(refOf(entry));
}

// Community extensions whose approval was removed this session: stopped at
// once (_stopNow) and not running again until the next start.
const _stoppedNow = new Set();

// main.cjs activations that threw or ran out of time this session
// (extension-host.cjs): ref → reason. They count as not loading, so what
// needs them is skipped too, and Settings says why.
const _activationFailures = new Map();

// Decided once at startup, after trust (see extension-dependencies.cjs):
// an extension whose required dependency can't load doesn't load either.
let _dependencyState = null;
let _dependents = new Map();

function _resolveDependencyState() {
  const all = [..._catalog.list('plugins'), ..._catalog.list('services')];
  _dependencyState = resolveDependencies(all, _isUsableAlone, entry => (_isStartupDisabled(entry)
    ? 'is switched off'
    : _stoppedNow.has(refOf(entry)) ? 'was stopped (its approval was removed)'
    : _activationFailures.has(refOf(entry)) ? 'failed to start'
      : `can't load (${_trust?.get(entry)?.status || 'unknown'})`));
  _dependents = dependentsOf(all);
  for (const entry of all) {
    const state = _dependencyState.get(refOf(entry));
    if (_isUsableAlone(entry) && !state.ok) console.warn(`[extensions] not loading ${entry.kind} '${entry.id}': ${state.problems.join('; ')}`);
  }
}

/** Whether an extension loads this session: switched on, trusted, and its required dependencies load. */
function _isActive(entry) {
  return _isUsableAlone(entry) && _dependencyState?.get(refOf(entry))?.ok !== false;
}

/** Version, publisher and dependency details for Settings. */
function _describePackage(entry) {
  const trust = _trust?.get(entry);
  const state = _dependencyState?.get(refOf(entry));
  const label = ref => {
    const [kind, id] = ref.split(':');
    const target = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
    const declared = target?.manifest?.displayName || target?.manifest?.name;
    // Same fallback as Settings' own labels: "media-metadata" → "Media Metadata".
    return typeof declared === 'string' && declared.trim()
      ? declared.trim()
      : id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
  };
  return {
    version: entry.version || null,
    publisher: entry.manifest?.publisher || null,
    signature: trust?.signature || entry.signature || null,
    fellBackFrom: trust?.fellBackFrom || null,
    dependencies: normalizeDependencies(entry.manifest).list
      .map(dep => {
        const [kind, id] = dep.ref.split(':');
        const system = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id)?.tier === 'system';
        return { ref: dep.ref, name: label(dep.ref), range: dep.range, optional: dep.optional, system };
      }),
    dependencyProblems: _activationFailures.has(refOf(entry)) ? [_activationFailures.get(refOf(entry))] : state?.problems || [],
    activationFailed: _activationFailures.has(refOf(entry)),
    optionalMissing: (state?.optionalMissing || []).map(label),
    usedBy: (_dependents.get(refOf(entry)) || []).map(item => ({ ref: item.ref, name: label(item.ref), optional: item.optional })),
    removable: entry.source === 'installed' || entry.source === 'previous',
    bundledFallback: entry.fallback?.source === 'bundled',
  };
}

// ── Extension manager (Settings → Extensions, the footer icon) ───────────

let _keyringWarned = false;
/**
 * Linux: Chromium keeps cookies, and safeStorage what extensions seal
 * (Finance's connection, Matrix Chat's vault key), with a key from the
 * desktop's keyring (gnome-keyring, KWallet). With none it can reach (none
 * running or unlocked, or a desktop it doesn't know, such as Hyprland,
 * started without --password-store) it falls back to a fixed key, which
 * hides nothing: { backend } then, for Settings → Atmos to say so; null
 * with a keyring, or elsewhere.
 */
function _keyringMissing() {
  if (process.platform !== 'linux' || !app.isReady()) return null;
  let backend;
  try {
    backend = safeStorage.getSelectedStorageBackend();
    if (backend !== 'basic_text' && safeStorage.isEncryptionAvailable()) return null;
  } catch {
    return null;
  }
  // Chromium picks its store when it first needs one, so this is said the
  // first time it's seen, not at startup.
  if (!_keyringWarned) {
    _keyringWarned = true;
    console.warn(`[main] no keyring (Chromium's "${backend}" store): cookies and what extensions seal are kept under a fixed key; start Atmos with a keyring unlocked at login (--password-store=gnome-libsecret)`);
  }
  return { backend };
}

/** What the footer icon needs: approvals, updates, changes waiting for a restart, and problems. */
function _managerSummary(status = _manager.status()) {
  const problems = [];
  const approvals = [];
  const switchedOff = { plugin: _extensionPreferences?.disabledIds('plugin') ?? new Set(), service: _extensionPreferences?.disabledIds('service') ?? new Set() };
  for (const entry of [..._catalog.list('plugins'), ..._catalog.list('services')]) {
    if (_isStartupDisabled(entry)) continue;
    const trust = _trust?.get(entry);
    const name = entry.manifest?.displayName || entry.id;
    // Community extensions waiting for the user (switched off since: no).
    if (entry.tier === 'third-party' && ['pending', 'changed'].includes(trust?.status)
      && !trust.approvalChanged && !switchedOff[entry.kind].has(entry.id)) {
      approvals.push({ kind: entry.kind, id: entry.id, name, status: trust.status });
      continue;
    }
    const deps = _dependencyState?.get(refOf(entry));
    if (trust && !trust.loadable && ['tampered', 'blocked', 'incompatible'].includes(trust.status)) problems.push({ kind: entry.kind, id: entry.id, name, reason: trust.reason });
    else if (_activationFailures.has(refOf(entry))) problems.push({ kind: entry.kind, id: entry.id, name, reason: _activationFailures.get(refOf(entry)) });
    else if (trust?.fellBackFrom) problems.push({ kind: entry.kind, id: entry.id, name, reason: `version ${trust.fellBackFrom.version} couldn't load` });
    else if (deps && !deps.ok && trust?.loadable) problems.push({ kind: entry.kind, id: entry.id, name, reason: deps.problems[0] });
    else if (_moveProblems.has(refOf(entry))) problems.push({ kind: entry.kind, id: entry.id, name, reason: _moveProblems.get(refOf(entry)) });
  }
  // A newer Atmos: the updater's offer (it outlasts a check that couldn't
  // reach the source), else what the last check found.
  const update = _updater.state();
  const newer = update.version || status.core?.available || null;
  return {
    updates: status.updates, pending: status.pending.length, problems, approvals, checkedAt: status.checkedAt,
    atmosUpdate: newer ? { version: newer, current: app.getVersion(), download: _atmosDownloadUrl() !== null } : null,
    // Atmos updating itself: the setting, and where a newer version is.
    atmos: update,
    // Whether the last check heard from a source that names Atmos versions
    // (a folder of packages alone doesn't say whether Atmos is current).
    reached: !status.checkedAt || status.core?.seen === true,
    keyringMissing: _keyringMissing(),
    // Chromium's sandbox off: no web pages, and why (chromium-sandbox.cjs).
    sandboxOff: _webRefusal ? { title: _webRefusal.title, detail: _webRefusal.detail } : null,
  };
}

/**
 * The Atmos window, to send the page what changed. Not every BrowserWindow:
 * a sign-in pop-up a web page opened in Atmos Browser is one too, and what
 * Atmos tells its page (the extensions, their folders, what's waiting) is
 * none of that page's business.
 */
/** Atmos's desktop window (role desktop), not whichever window came first. */
function _desktopWindow() {
  const contents = _roles.contentsOf([ROLE.desktop])[0];
  return contents ? BrowserWindow.fromWebContents(contents) : null;
}

function _atmosWindows() {
  return BrowserWindow.getAllWindows().filter(win => !win.isDestroyed() && !win.webContents.isDestroyed() && !_web.isWebSession(win.webContents.session));
}

function _broadcastManager(status = _manager.status()) {
  const payload = { status, summary: _managerSummary(status) };
  for (const win of _atmosWindows()) win.webContents.send('extensions:manager-changed', payload);
  return payload;
}

/**
 * Upgrading from an Atmos that bundled every extension, without packages of
 * its own: download what it had from the official source, stage it, and
 * ask for a restart (Settings → Extensions opens on "Waiting for a
 * restart"). Offline, nothing is marked done, so the next start tries again.
 */
let _upgradeDownloaded = false;
async function _downloadForUpgrade() {
  try {
    const changes = await _manager.installFromSeed();
    _manager.finishSetup('upgrade');
    console.log(`[extensions] upgrade: downloaded ${changes.map(change => change.id).join(', ') || 'nothing'}; applied at the next restart`);
    _broadcastManager();
    if (changes.length) {
      _upgradeDownloaded = true;
      for (const win of _atmosWindows()) win.webContents.send('extensions:upgrade-downloaded', { changes });
    }
  } catch (error) {
    console.warn(`[extensions] upgrade: can't download extensions yet (${error.message}); trying again next start`);
  }
}

let _lastUpdateCheck = null;
// A check that reached no source naming Atmos versions (the network not up
// yet, at login) is tried again, and when the network comes up (update-retry.cjs).
const _updateRetry = createUpdateRetry({ check: () => void _checkForUpdates() });
async function _checkForUpdates() {
  try {
    let status = await _manager.checkForUpdates();
    _lastUpdateCheck = Date.now();
    _updateRetry.afterCheck(status.core?.seen === true);
    // What Atmos Browser recommends (Now Playing), the first time it does,
    // and Location for an extension that reads the location (it was part
    // of Atmos before 0.21): staged for the next restart, as an update that
    // first recommends one brings it. Not before the first start's choice.
    if (_manager.setupDone()) {
      const staged = await _manager.installBuiltInRecommendations().catch(error => {
        console.warn('[extensions] built-in recommendations:', error.message);
        return [];
      });
      if (staged.length) {
        console.log(`[extensions] staged ${staged.map(change => change.id).join(', ')}: recommended by an extension Atmos comes with, or used by one installed`);
        status = _manager.status();
      }
    }
    // What the sources name (with "Update Atmos automatically", downloaded
    // at once). An offer stands until its own source answers without it,
    // so being offline changes nothing.
    void _updater.consider(status.core?.offer || null, { answered: (status.sources || []).filter(source => source.ok).map(source => source.location) })
      .then(() => _nudgeAboutUpdate(), () => {});
    return _broadcastManager(status);
  } catch (error) {
    console.warn('[extensions] update check failed:', error.message);
    _updateRetry.afterCheck(false);
    return _broadcastManager();
  }
}

// A sender must be the Atmos page itself: frames never reach these, nor do
// web pages (ipc-gate.cjs).
function _fromAtmosPage(event) {
  return fromAtmosPage(event, { isWebSession: candidate => _web.isWebSession(candidate) });
}
/**
 * A call naming an extension ("plugin:<id>") goes through only from a window
 * that may speak for it (window-roles.cjs): a panel window for its own
 * extension; Atmos's one window (`desktop`) for any.
 */
function _mustActFor(event, ref) {
  if (!_roles.actsFor(event, ref)) throw new Error('Not allowed');
}
function _managerHandler(name, fn) {
  // Settings's, once it is a window of its own.
  _page.handle(`extensions:${name}`, [ROLE.desktop], async (_event, ...args) => fn(...args));
}

_managerHandler('manager-status', () => ({ status: _manager.status(), summary: _managerSummary() }));
_managerHandler('check-updates', () => _checkForUpdates());
_managerHandler('install', async (kind, id) => {
  const result = await _manager.install(kind, id);
  return { changes: result.changes, ..._broadcastManager(result.status) };
});
_managerHandler('remove', (kind, id, options) => _broadcastManager(_manager.remove(kind, id, { deleteData: options?.deleteData === true })));
_managerHandler('cancel', (kind, id) => _broadcastManager(_manager.cancel(kind, id)));
_managerHandler('add-source', async location => { _manager.addSource(location); return _checkForUpdates(); });
_managerHandler('remove-source', async location => { _manager.removeSource(location); return _checkForUpdates(); });

/** Where Settings asks which file or folder: its own window (step 7b), else the window that asked. */
function _settingsParent(event) {
  const page = _panelWindows?.pageOf(_SETTINGS_WINDOW);
  const win = page ? BrowserWindow.fromWebContents(page.contents) : BrowserWindow.fromWebContents(event.sender);
  return win && !win.isDestroyed() ? win : null;
}
function _choose(event, options) {
  const parent = _settingsParent(event);
  return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options);
}
// Settings → Extensions → Add from file: main asks which file, so the page
// never names a path. Checked as a repository's package is, installed at the
// next start, then reviewed (extension-manager.cjs installFromFile).
_page.handle('extensions:add-file', [ROLE.desktop], async event => {
  const { canceled, filePaths } = await _choose(event, {
    title: 'Add an extension from a file', buttonLabel: 'Add', properties: ['openFile'],
    filters: [{ name: 'Atmos extensions', extensions: ['atmos'] }],
  });
  if (canceled || !filePaths?.length) return { canceled: true };
  const result = await _manager.installFromFile(filePaths[0]);
  console.log(`[extensions] added from ${filePaths[0]}: ${result.changes.map(change => `${change.kind} '${change.id}' ${change.version}`).join(', ')}, installed at the next start`);
  return { changes: result.changes, ..._broadcastManager(result.status) };
});
// … → Develop from a folder: a developer folder for this session, as
// --dev-extension's. You chose it here, so nothing asks again.
_page.handle('extensions:develop-folder', [ROLE.desktop], async event => {
  const { canceled, filePaths } = await _choose(event, { title: 'Develop an extension from a folder', buttonLabel: 'Develop', properties: ['openDirectory'] });
  if (canceled || !filePaths?.length) return { canceled: true };
  const result = await _offerDeveloperFolders({ plugins: [filePaths[0]] }, { ask: false });
  if (!result.loaded.length && result.refused.length) throw new Error(`${path.basename(filePaths[0])}: ${result.refused[0].problem}`);
  return { loaded: result.loaded, ..._broadcastManager() };
});
// A frame of an extension didn't load: if that's an update in its first
// session, the version it replaced runs from the next start (R4).
// From the background window too (its boot frames), for the extensions it speaks for.
_page.handle('extensions:frame-failed', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, reason) => {
  _mustActFor(event, `${kind}:${id}`);
  const failed = _manager.startFailed(String(kind), String(id), String(reason || '').slice(0, 300));
  if (failed) console.warn(`[extensions] the update of ${kind}:${id} didn't start (${reason}); the version before it runs from the next start`);
  return failed;
});
_managerHandler('take-data-cleanup', () => _dataCleanup.splice(0).map(({ kind, id }) => ({ kind, id })));
// Atmos updating itself: download when asked (automatic updates off), install
// now, and the setting.
_managerHandler('atmos-update-download', async () => {
  await _updater.download();
  return _broadcastManager();
});
_managerHandler('atmos-update-install', () => {
  _quitToInstall();
  return _broadcastManager();
});
_managerHandler('atmos-update-auto', on => {
  _updater.setAuto(on === true);
  return _broadcastManager();
});
_managerHandler('open-atmos-download', async () => {
  const url = _atmosDownloadUrl();
  if (!url) throw new Error('No download page is set for Atmos');
  await shell.openExternal(url);
  return true;
});
// First run: the plugins that come with Atmos, to choose from.
_managerHandler('setup', async () => {
  // upgradeDownloaded: the page may start after the download finished.
  if (_manager.setupDone()) return { needed: false, packages: [], upgradeDownloaded: _upgradeDownloaded };
  // What comes with Atmos already (Atmos Browser), for the picker to say so.
  const builtIn = _catalog.list('plugins').filter(entry => _isBuiltIn(entry))
    .map(entry => ({ id: entry.id, displayName: entry.manifest?.displayName || entry.id }));
  try {
    return {
      needed: true,
      builtIn,
      packages: (await _manager.seedPackages()).map(item => ({
        kind: item.kind, id: item.id, version: item.version, displayName: item.displayName, description: item.description,
        dependencies: item.named,
      })),
    };
  } catch (error) {
    // Offline, or the source can't be reached: the picker says so and offers to try again.
    return { needed: true, builtIn, packages: [], error: error.message };
  }
});
_managerHandler('finish-setup', async chosen => {
  const wanted = Array.isArray(chosen) ? chosen.filter(item => ['plugin', 'service'].includes(item?.kind) && typeof item?.id === 'string') : [];
  const changes = wanted.length ? await _manager.installFromSeed(wanted) : [];
  _manager.finishSetup(wanted.length ? 'chosen' : 'skipped');
  return { changes, ..._broadcastManager() };
});

// ── Each extension's atmos.state, in a file of its own (extension-state.cjs) ─
const _stateStore = createExtensionStateStore({ dir: path.join(app.getPath('userData'), 'extension-state') });

/** kind:id of a listed extension, or an error. */
function _checkedExtension(kind, id) {
  if (!['plugin', 'service'].includes(kind) || typeof id !== 'string' || !_catalog.find(`${kind}s`, id)) {
    throw new Error(`not an extension: ${kind}:${id}`);
  }
  return { kind, id };
}

// ── Atmos's own saved state (shell-state.cjs) ─────────────────────────────────
// persist.js's blob: appearance, the sidebar, panels, the taskbar. Kept here,
// not in the page's localStorage, so more than one window of Atmos's page
// can share one copy. Read synchronously: the page
// needs it before its first paint (js/boot/theme.js) and as it starts.
const _shellState = createShellState({ file: path.join(app.getPath('userData'), 'shell-state.json') });
_page.on('shell-state:load', [ROLE.desktop], event => {
  event.returnValue = _shellState.load();
}, { refused: { raw: null, revision: 0, refused: true } });
_page.on('shell-state:save', [ROLE.desktop], (_event, raw) => {
  if (!_shellState.save(raw)) console.warn('[shell-state] refused a save that isn’t the page’s state');
});
// The page's last save as it unloads (Ctrl+R, closing, quitting): on disk before it goes.
_page.on('shell-state:save-sync', [ROLE.desktop], (event, raw) => {
  try { event.returnValue = _shellState.save(raw, { sync: true }); }
  catch (error) { console.warn('[shell-state] could not save:', error.message); event.returnValue = false; }
}, { refused: false });
app.on('will-quit', () => _shellState.flush());

// Where the user's own wallpaper came from (wallpaper-source.cjs), for
// rev/wallpaper next: the file they chose, and the next image in its folder.
// A video Atmos made for it (a page's animation, Atmos Browser's Set as
// Wallpaper) is kept in wallpaper-video/, the one shown and no other.
const _wallpaperSource = createWallpaperSource({
  file: path.join(app.getPath('userData'), 'wallpaper-source.json'),
  keptFolder: path.join(app.getPath('userData'), 'wallpaper-video'),
});
_page.handle('wallpaper:remember', [ROLE.desktop], (_event, filePath) => _wallpaperSource.remember(typeof filePath === 'string' ? filePath : null));
// A video wallpaper is played from where it is: its address is the main
// process's (atmos-wallpaper://current/<n>, a new n for each video so
// nothing is played from a cache), and only the one video remembered is
// served there.
let _wallpaperVideoGeneration = 0;
const _wallpaperVideoReply = () => {
  const video = _wallpaperSource.currentVideo();
  return video ? { url: `atmos-wallpaper://current/${_wallpaperVideoGeneration}`, name: video.name, type: video.type } : null;
};
_page.handle('wallpaper:next', [ROLE.desktop], () => {
  const next = _wallpaperSource.next();
  if (next.error) return { error: next.error };
  if (next.video) { _wallpaperVideoGeneration += 1; return { name: next.name, type: next.type, video: _wallpaperVideoReply() }; }
  return { name: next.name, type: next.type, bytes: next.bytes };
});
// A video chosen (its path, read by the preload from the chosen file): remembered if it's a good one, and its address.
_page.handle('wallpaper:video', [ROLE.desktop], (_event, filePath) => {
  if (typeof filePath !== 'string' || !_wallpaperSource.remember(filePath) || !_wallpaperSource.currentVideo()) {
    return { error: 'That video can’t be a wallpaper: an MP4 or WebM file of at most 4 GB, on this computer.' };
  }
  _wallpaperVideoGeneration += 1;
  return _wallpaperVideoReply();
});
// The video wallpaper remembered (as Atmos starts), or null: gone, moved, or not a video now.
_page.handle('wallpaper:current-video', [ROLE.desktop], () => _wallpaperVideoReply());
// Set as Wallpaper elsewhere in Atmos (Files', Atmos Browser's): an image
// read here ({ name, type, bytes }) or a video remembered here ({ name, type,
// video }), which Atmos's page makes the wallpaper as your own, as it does
// rev/wallpaper next's. Resolves null once it has, else what went wrong.
const _wallpaperApplies = new Map(); // id -> settle
let _wallpaperApplyCount = 0;
function _applyWallpaper(reply) {
  const desktop = _roles.contentsOf([ROLE.desktop])[0];
  if (!desktop) return Promise.resolve('Atmos’s desktop isn’t there to show it');
  const id = ++_wallpaperApplyCount;
  return new Promise(resolve => {
    const settle = error => { clearTimeout(timer); _wallpaperApplies.delete(id); resolve(error); };
    const timer = setTimeout(() => settle('Atmos’s desktop didn’t answer'), 30_000);
    _wallpaperApplies.set(id, settle);
    desktop.send('wallpaper:apply', id, reply);
  });
}
_page.handle('wallpaper:applied', [ROLE.desktop], (_event, id, error) => {
  _wallpaperApplies.get(id)?.(error == null ? null : String(error).slice(0, 300));
  return true;
});
// Atmos Files' viewer (files-media.cjs): what a token made for Files' window shows.
function _registerFilesProtocol() {
  if (process.platform !== 'linux') return;
  protocol.handle('atmos-files', async request => {
    try {
      const answer = await _files().serve(request);
      if (!answer.stream) return new Response(null, { status: answer.status, headers: answer.headers });
      return new Response(Readable.toWeb(answer.stream), { status: answer.status, headers: answer.headers });
    } catch (error) {
      console.warn(`[files] media: ${typeof error?.code === 'string' && _FILES_CODE.test(error.code) ? error.code : 'EFAIL'}`);
      return new Response(null, { status: 404 });
    }
  });
}
function _registerWallpaperProtocol() {
  protocol.handle('atmos-wallpaper', async request => {
    try {
      const url = new URL(request.url);
      if (request.method !== 'GET' || url.hostname !== 'current') return new Response('Not found', { status: 404 });
      const opened = _wallpaperSource.openVideo(request.headers.get('range'));
      const headers = { ...opened.headers, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': 'atmos-app://local' };
      if (opened.status !== 200 && opened.status !== 206) return new Response(null, { status: opened.status, headers });
      const stream = fs.createReadStream(opened.path, { start: opened.start, end: opened.end });
      return new Response(Readable.toWeb(stream), { status: opened.status, headers });
    } catch (error) {
      console.warn('[wallpaper] video request failed:', error.message);
      return new Response('Not found', { status: 404 });
    }
  });
}

// Whether anyone can see the wallpaper (wallpaper-visibility.cjs): a video
// one is paused while nobody can. Told to the desktop page as it changes,
// and in the session's log.
let _screenLocked = false;
let _lockWatch = null;
let _wallpaperHiddenWhy = null;
function _wallpaperVisibility() {
  const why = _inSession && _windows
    ? wallpaperHidden({ list: _windows.list(), active: _windows.active(), selfPid: process.pid, area: _workArea(), locked: _screenLocked })
    : (_screenLocked ? 'the screen is locked' : null);
  if (why === _wallpaperHiddenWhy) return;
  _wallpaperHiddenWhy = why;
  console.log(why ? `[wallpaper] can't be seen: ${why}` : '[wallpaper] can be seen');
  for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('wallpaper:visibility', { visible: !why, why });
}
_page.handle('wallpaper:visibility', [ROLE.desktop], () => ({ visible: !_wallpaperHiddenWhy, why: _wallpaperHiddenWhy }));
/** The screen locked or unlocked (atmos-lock says so); while locked, the locker looked for every 5 s, in case "unlocked" never comes. */
function _setScreenLocked(locked) {
  _screenLocked = locked === true;
  clearInterval(_lockWatch);
  _lockWatch = null;
  if (_screenLocked) {
    _lockWatch = setInterval(() => {
      void _runProgram('/usr/bin/pgrep', ['-xu', String(process.getuid?.() ?? ''), 'hyprlock|swaylock']).then(result => {
        if (result.code === 1 && _screenLocked) _setScreenLocked(false);
      }).catch(() => {});
    }, 5000);
  }
  _wallpaperVisibility();
}

_page.handle('extension-state:load-all', [ROLE.desktop], () => _stateStore.loadAll());
_page.handle('extension-state:save', [ROLE.desktop], (event, kind, id, data) => {
  _checkedExtension(kind, id);
  _mustActFor(event, `${kind}:${id}`);
  _stateStore.save(kind, id, data);
  return true;
});
// The same, synchronously: the page's last writes as it unloads (quitting,
// restarting), when an asynchronous reply would never arrive.
_page.on('extension-state:save-sync', [ROLE.desktop], (event, kind, id, data) => {
  try {
    _checkedExtension(kind, id);
    _mustActFor(event, `${kind}:${id}`);
    _stateStore.save(kind, id, data);
    event.returnValue = true;
  } catch (error) {
    console.warn(`[extensions] could not save ${kind}:${id}'s state:`, error.message);
    event.returnValue = false;
  }
}, { refused: false });

// Extensions removed with their data: the page forgets their state
// namespaces (it asks once, at boot), and origins of their own lose their
// storage (_clearRemovedStorage, once the schemes are registered). The
// manager lists them until every delete has worked, so a failed one is
// tried again at the next start.
const _dataCleanup = []; // { kind, id, failed, browsing }
function _cleanUpRemovedData() {
  for (const { kind, id } of _manager.dataCleanup()) {
    const job = { kind, id, failed: false };
    _dataCleanup.push(job);
    try { _stateStore.remove(kind, id); } catch (error) { job.failed = true; console.warn(`[extensions] could not delete ${kind}:${id}'s state:`, error.message); }
    // Atmos Browser's: its session (cookies, storage, cache) and site settings.
    job.browsing = _web.forgetExtensionData(`${kind}:${id}`)
      .catch(error => { job.failed = true; console.warn(`[extensions] could not delete ${kind}:${id}'s browsing data:`, error.message); });
  }
}

/**
 * The IndexedDB databases and localStorage of extensions removed with their
 * data, in origins of their own. Chromium keys a frame's storage by the page
 * it's in as well as its own origin, so clearStorageData({ origin }) doesn't
 * reach what frames in the Atmos window stored: it's deleted from frames in
 * Core's hidden storage page instead, as the shared-origin clean-up does.
 * Before the window, so no frame of the same id holds it open.
 */
async function _clearRemovedStorage() {
  for (const job of _dataCleanup) {
    const { kind, id } = job;
    for (const host of [`${kind}-${id}`, `first-party-${kind}-${id}`]) {
      const origin = `${frames.SCHEME}://${host}`;
      try {
        await session.defaultSession.clearStorageData({ origin });
        const deleted = await _withStoragePage(null, frames.storageHostScript({ from: origin, remove: { indexedDB: ['*'], localStorage: ['*'] } }), 60_000, { removeHost: host });
        if (deleted?.length) console.log(`[extensions] deleted ${kind}:${id}'s storage in ${origin}:`, deleted.join(', '));
      } catch (error) {
        job.failed = true;
        console.warn(`[extensions] could not delete ${kind}:${id}'s storage in ${origin}:`, error.message);
      }
    }
    await job.browsing;
    // Installed again: what it keeps from now on is new (even one waiting
    // for approval can be approved and run this session), which a later
    // retry would delete, so this was the last try.
    const entry = _catalog.find(`${kind}s`, id);
    try {
      if (!job.failed || entry) _manager.finishDataCleanup(kind, id);
      else if (_manager.dataCleanupFailed(kind, id)) console.warn(`[extensions] gave up deleting ${kind}:${id}'s data after three tries`);
      else console.warn(`[extensions] ${kind}:${id}'s data will be deleted again at the next start`);
    } catch (error) {
      console.warn(`[extensions] could not record ${kind}:${id}'s data deletion:`, error.message);
    }
  }
}

// ── What extensions share with each other ("exports") ───────────────────
// An extension reaches another's IPC handlers, events, exposed methods and
// resource providers only when it declares it in "permissions.invokes" and
// the other lists them in "exports" for its tier (extension-permissions.cjs).

function _entryOf(targetRef) {
  const [kind, id] = String(targetRef).split(':');
  return kind === 'plugin' || kind === 'service' ? _catalog.find(`${kind}s`, id) : null;
}

// Who may call main.cjs IPC handlers, and what each extension may use of
// another's: invoke-authorizer.cjs.
const _invokes = createInvokeAuthorizer({
  actsFor: (event, ref) => _roles.actsFor(event, ref),
  entryOf: ref => _entryOf(ref),
  isActive: entry => _isActive(entry),
  trustOf: entry => _trust?.get(entry) || null,
});

/** What `entry` may use of the extension `targetRef`: { ipc, events, methods }, or null for itself. */
function _reachOf(entry, targetRef) {
  return _invokes.reachOf(entry, targetRef);
}

/** For each extension a framed one declares: what it may use of it. */
function _reachFor(entry) {
  const out = {};
  for (const target of _trust?.get(entry)?.permissions.invokes || []) {
    if (target === `${entry.kind}:${entry.id}`) continue;
    const reach = _reachOf(entry, target);
    if (reach) out[target] = reach;
  }
  return out;
}

/** Plain-language lines for Settings: what it can use of each extension it declares. */
function _describeSharing(entry) {
  const lines = [];
  for (const target of _trust?.get(entry)?.permissions.invokes || []) {
    if (target === `${entry.kind}:${entry.id}`) continue;
    // Atmos's own calls (atmos.audio, atmos.nowPlaying…): Core in between,
    // nothing the other extension shares. The permissions list says them.
    if (Object.hasOwn(SYSTEM_INVOKES, target)) continue;
    const owner = _entryOf(target);
    const name = owner?.manifest?.displayName || target.split(':')[1];
    if (!owner) { lines.push(`${name}: not installed`); continue; }
    // The Wallpaper and Audio system services are Atmos's own SDK calls, and
    // a library without a main.cjs is only code the extension imports:
    // nothing to share.
    if (owner.tier === 'system' || (owner.manifest?.library === true && !_trust?.get(owner)?.hasMain)) continue;
    const reach = _reachOf(entry, target);
    if (reach.ipc.includes('*')) { lines.push(`${name}: everything (it doesn't list what it shares yet)`); continue; }
    // With what each gives, where the owner says (SDK 1.1 descriptions).
    let details = null;
    try { details = exportDetails(owner.manifest?.exports); } catch { details = null; }
    const said = (kind, item, label) => {
      const description = details?.[kind]?.[item]?.description;
      return description ? `${label} (${description})` : label;
    };
    const parts = [
      ...reach.ipc.map(item => said('ipc', item, item)),
      ...reach.methods.map(item => said('methods', item, item)),
      ...reach.events.map(event => said('events', event, `${event} events`)),
    ];
    lines.push(parts.length
      ? `${name}: ${parts.join(', ')}`
      : `${name} shares nothing with ${entry.tier === 'third-party' ? 'community' : 'other'} extensions`);
  }
  return lines;
}

/** Checked by extension-host.cjs before every main.cjs IPC handler runs (invoke-authorizer.cjs). */
function _authorizeInvoke(event, caller, target) {
  return _invokes.authorize(event, caller, target);
}

/**
 * What it shares with others, for its own card and approval prompt (null:
 * no "exports" block), and a warning when it holds something sensitive and
 * shares anything with every extension.
 */
function _describeOwnExports(entry) {
  const declared = entry.manifest && !entry.manifest.invalid ? entry.manifest.exports : undefined;
  let shares = null;
  try { shares = describeExports(declared); } catch { shares = []; }
  // A community extension without a block shares with official extensions only.
  if (shares === null && entry.tier !== 'system') {
    let offers = !!_trust?.get(entry)?.hasMain;
    try { offers ||= frames.describeContributions(entry, _walkRelativeFiles(entry.path)).some(item => item.surface === 'boot'); } catch { /* no surfaces to speak of */ }
    shares = offers ? ['Official extensions can use everything it offers (it doesn\u2019t list what it shares)'] : [];
  }
  return { shares: shares || [], sharingRisk: sharingRisk(entry.manifest?.permissions, declared) };
}

function _describeTrust(entry) {
  const trust = _trust?.get(entry);
  if (!trust) return {};
  return {
    status: trust.status,
    statusReason: trust.reason,
    permissions: trust.permissions,
    permissionSummary: trust.permissionSummary,
    sharing: _describeSharing(entry),
    ..._describeOwnExports(entry),
    newPermissions: trust.newPermissions || [],
    hasMain: trust.hasMain,
    fingerprint: trust.fingerprint || null,
    approvalChanged: trust.approvalChanged === true,
    // Its approval was removed this session, and it stopped then.
    stoppedNow: _stoppedNow.has(refOf(entry)),
    // A community extension: whether its author signed it (and with which
    // key), and the GitHub repository it was installed from, if any.
    authorSignature: trust.authorSignature || null,
    origin: entry.tier === 'third-party' ? _communityOrigin(entry) : null,
  };
}

/** The repository a community extension came from: { repo, keyId, keyChanged }, or null (added by hand). */
function _communityOrigin(entry) {
  const origin = _manager.communityOrigin(entry.kind, entry.id);
  // Only while what's installed is what came from it (not a copy put over it by hand).
  if (!origin || (origin.version && entry.version !== origin.version)) return null;
  return { repo: origin.repo || null, keyId: origin.keyId || null, keyChanged: origin.keyChanged === true, file: origin.source === 'file' ? origin.file || '' : null };
}

/** Runtime and frame details for the renderer's frame host. */
function _describeRuntime(entry) {
  const runtime = frames.resolveRuntime(entry);
  const trust = _trust?.get(entry);
  const out = { runtime };
  if (frames.isLibrary(entry)) {
    out.libraryBase = `${frames.frameOrigin(entry)}${frames.extensionPath(entry)}`;
  }
  if (runtime !== 'frame') return out;
  out.frame = {
    origin: frames.frameOrigin(entry),
    base: frames.extensionPath(entry),
    allow: frames.framePermissionsPolicy(trust?.permissions),
    contributions: frames.describeContributions(entry, _walkRelativeFiles(entry.path)),
    // rev/ commands for Atmos's command bar ("contributes.commands").
    commands: frames.describeCommands(entry),
    // atmos-resource:// providers it may load (its audio channel checks these).
    resourceProviders: _resourceProvidersFor(entry),
    // What the extensions it declares share with it (the bridge checks these).
    reach: _reachFor(entry),
  };
  return out;
}

function _describeExtension(entry, files, disabled) {
  return {
    id: entry.id, kind: entry.kind, path: entry.path, files,
    manifest: entry.manifest,
    tier: entry.tier,
    source: entry.source,
    // One of the extensions Atmos ships with: its panel is the default.
    builtIn: _isBuiltIn(entry),
    developerRestart: _developerRestart.has(refOf(entry)),
    developerIgnored: entry.developerIgnored || null,
    enabled: entry.tier === 'system' || !disabled.has(entry.id),
    active: _isActive(entry),
    ..._describeTrust(entry),
    ..._describePackage(entry),
    ..._describeRuntime(entry),
  };
}

// The background window (4c) is told only of the extensions whose boot
// frames it holds, and the libraries they may load.
// A panel's window (step 5): its own extension, and the libraries.
const _forWindow = (event, entries) => {
  const record = _roles.of(event);
  const library = entry => entry.kind === 'service' && entry.manifest?.library === true;
  if (record?.role === ROLE.background) return entries.filter(entry => _backgroundExtensions().includes(refOf(entry)) || library(entry));
  if (record?.role === ROLE.panel) return entries.filter(entry => record.extensions !== '*' && (record.extensions.has(refOf(entry)) || library(entry)));
  return entries;
};
_page.handle('plugins:list', [ROLE.desktop, ROLE.background, ROLE.panel], async event => {
  const disabled = _extensionPreferences?.disabledIds('plugin') ?? new Set();
  try {
    // Start order ("after", else alphabetical) decides the order the renderer
    // loads entry points in, and so the panel discovery/default order.
    return _forWindow(event, _catalog.list('plugins')).map(entry => _describeExtension(entry,
      fs.readdirSync(entry.path, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name),
      disabled));
  } catch (e) {
    console.error('[main] plugins:list error:', e.message);
    return [];
  }
});

// Renderer code only ever addresses a service's own source files, so skip
// installed dependencies and dot-folders (.git, caches) instead of shipping
// hundreds of irrelevant paths over IPC on every launch.
const _UNLISTED_SERVICE_DIRS = new Set(['node_modules']);

function _walkRelativeFiles(root, dir = root, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && !_UNLISTED_SERVICE_DIRS.has(entry.name)) _walkRelativeFiles(root, full, files);
    }
    else if (entry.isFile()) files.push(path.relative(root, full).replace(/\\/g, '/'));
  }
  return files;
}

_page.handle('services:list', [ROLE.desktop, ROLE.background, ROLE.panel], async event => {
  const disabled = _extensionPreferences?.disabledIds('service') ?? new Set();
  try {
    return _forWindow(event, _catalog.list('services')).map(entry => _describeExtension(entry, _walkRelativeFiles(entry.path), disabled));
  } catch (e) {
    console.error('[main] services:list error:', e.message);
    return [];
  }
});

_page.handle('extensions:set-enabled', [ROLE.desktop], async (_event, kind, id, enabled) => {
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  if (entry?.tier === 'system' && enabled === false) throw new Error(`'${id}' is a system extension and cannot be disabled`);
  const result = _extensionPreferences.setEnabled(kind, id, enabled);
  // Switched off: what Atmos Files handed it is let go at once (it stops at the restart).
  if (enabled === false && entry) _extensionHost?.dropOpened(refOf(entry));
  _broadcastManager(); // "Keep disabled" ends a wait for approval
  return result;
});

/**
 * A community extension approved while Atmos runs loads at once, with any
 * community extension that was waiting only for it (a plugin that needs a
 * service just approved). They run only in frames, so there is no main.cjs
 * to start: what a start does for them is trust (reassessed here), their
 * dependencies (resolved again), their files served and browser
 * permissions granted (both follow _isActive), and their surfaces, which
 * the page registers from the descriptions this returns. An official
 * extension that could now load too waits for a restart. Returns null,
 * and changes nothing, when the approved one can't load this session
 * (switched off at startup, or a dependency that isn't loading).
 */
function _loadApprovedNow(folder, entry) {
  if (!entry || entry.tier !== 'third-party' || entry.source === 'developer') return null;
  const all = [..._catalog.list('plugins'), ..._catalog.list('services')];
  const before = new Set(all.filter(_isActive).map(refOf));
  // This one, and any approved earlier this session that couldn't load then
  // (it needed this one), as they are now.
  const assessed = new Map([[entry, _trust.assess(folder, entry)]]);
  for (const item of all) {
    const trust = _trust.get(item);
    if (item !== entry && item.tier === 'third-party' && item.source !== 'developer' && trust?.approvalChanged && !trust.loadable) {
      assessed.set(item, _trust.assess(`${item.kind}s`, item));
    }
  }
  const usable = item => (assessed.has(item)
    ? assessed.get(item).loadable && !_isStartupDisabled(item) && !_activationFailures.has(refOf(item))
    : _isUsableAlone(item));
  const fresh = resolveDependencies(all, usable);
  let loading = all.filter(item => !before.has(refOf(item)) && item.tier === 'third-party' && item.source !== 'developer'
    && usable(item) && fresh.get(refOf(item))?.ok);
  // Each needs what it requires to be loading already, or loading with it.
  for (let changed = true; changed;) {
    changed = false;
    const refs = new Set([...before, ...loading.map(refOf)]);
    const next = loading.filter(item => normalizeDependencies(item.manifest).list.every(dep => dep.optional || refs.has(dep.ref)));
    if (next.length !== loading.length) { loading = next; changed = true; }
  }
  if (!loading.includes(entry)) return null;
  for (const item of loading) if (assessed.has(item)) _trust.reassess(`${item.kind}s`, item);
  for (const item of loading) _dependencyState.set(refOf(item), fresh.get(refOf(item)));
  _installBrowserPermissions(_activeEntries());
  console.log(`[extensions] approved ${entry.kind} '${entry.id}'; loading ${loading.map(refOf).join(', ')} now`);
  // Services before plugins, each in start order, as at startup.
  const disabled = { plugin: _extensionPreferences?.disabledIds('plugin') ?? new Set(), service: _extensionPreferences?.disabledIds('service') ?? new Set() };
  const order = [..._catalog.list('services'), ..._catalog.list('plugins')];
  return order.filter(item => loading.includes(item)).map(item => _describeExtension(item,
    item.kind === 'plugin' ? fs.readdirSync(item.path, { withFileTypes: true }).filter(file => file.isFile()).map(file => file.name) : _walkRelativeFiles(item.path),
    disabled[item.kind]));
}

// Third-party approval: the renderer passes the fingerprint it showed the
// user; approval is refused if the files changed since. It loads at once
// when it can (_loadApprovedNow), otherwise at the next start.
_page.handle('extensions:approve', [ROLE.desktop], async (_event, kind, id, fingerprint) => {
  const folder = kind === 'plugin' ? 'plugins' : 'services';
  const entry = _catalog.find(folder, id);
  const result = _trust.approve(folder, entry, fingerprint);
  let loaded = null;
  // Stopped this session (its approval removed): it starts again at the next start.
  try { loaded = entry && _stoppedNow.has(refOf(entry)) ? null : _loadApprovedNow(folder, entry); }
  catch (error) { console.warn(`[extensions] ${kind} '${id}' approved; it loads at the next start (${error.message})`); }
  // The page registers their surfaces and starts their background frames.
  if (loaded) {
    for (const win of _atmosWindows()) win.webContents.send('extensions:loaded', loaded);
    // Their panels get windows now.
    _refreshPanelWindows();
  }
  _broadcastManager();
  return loaded ? { ...result, restartRequired: false, loaded } : { ...result, loaded: [] };
});

/**
 * A community extension whose approval was just removed stops now, with
 * whatever needed it: it no longer counts as running (every channel to
 * Core, its files and its browser permissions follow _isActive), and the
 * page tears down its frames (extensions:stopped). Returns the refs that
 * stopped. The reverse of _loadApprovedNow; approving it again this
 * session takes a restart.
 */
function _stopNow(entry) {
  const all = [..._catalog.list('plugins'), ..._catalog.list('services')];
  const before = new Set(all.filter(_isActive).map(refOf));
  if (!before.has(refOf(entry))) return [];
  _stoppedNow.add(refOf(entry));
  _resolveDependencyState();
  const stopped = all.filter(item => before.has(refOf(item)) && !_isActive(item)).map(refOf);
  _installBrowserPermissions(_activeEntries());
  console.log(`[extensions] approval removed for ${refOf(entry)}; stopped ${stopped.join(', ')}`);
  return stopped;
}

_page.handle('extensions:revoke', [ROLE.desktop], async (_event, kind, id) => {
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  if (!entry || entry.tier !== 'third-party') throw new Error('Only community extensions have approvals');
  _trust.revoke(entry);
  const stopped = _stopNow(entry);
  if (stopped.length) {
    for (const win of _atmosWindows()) win.webContents.send('extensions:stopped', stopped);
    // Their panels' windows go with them (a window of a stopped extension would be empty).
    _refreshPanelWindows();
  }
  _broadcastManager();
  return { restartRequired: false, stopped };
});

_page.handle('extensions:restart', [ROLE.desktop], () => {
  // Any restart Atmos makes itself (Restart to apply, the first start's
  // Install and restart): an Atmos update that would install on quit goes
  // in now instead, and the installer starts Atmos again; the extensions'
  // changes apply then.
  if (_updater.wouldInstallOnQuit()) {
    try {
      _quitToInstall();
      return;
    } catch (error) {
      console.warn('[update] restarting without the update:', error.message);
    }
  }
  // quit() (not exit()) closes windows normally, so the renderer's unload
  // handlers flush pending saves and the window state is written. Nothing
  // installs on the way out: the installer would close the new Atmos.
  _relaunching = true;
  _relaunchAtmos();
  app.quit();
});

// The power commands (rev/lock, rev/sleep, rev/logout, rev/reboot,
// rev/shutdown), in the Atmos session on Linux only (power.cjs). Log out is
// quitting with 0, which ends the session; the others start a program and
// leave the rest to the system (reboot and shutdown stop Atmos as they go).
_page.handle('power:available', [ROLE.desktop], () => powerAvailable());
_page.handle('power:run', [ROLE.desktop], (_event, action) => runPower(action, {
  available: powerAvailable(),
  exists: file => { try { return fs.statSync(file).isFile(); } catch { return false; } },
  spawn: (file, args) => {
    const child = require('child_process').spawn(file, args, { detached: true, stdio: 'ignore' });
    child.on('error', error => console.warn(`[power] ${file}: ${error.message}`));
    if (child.pid === undefined) throw new Error(`${path.basename(file)} couldn’t be started`);
    child.unref();
  },
  quit: () => { _sessionRestart = false; app.quit(); },
}));

// The terminal panel's shells (terminal-host.cjs; the panel is
// terminal-panel.js), on Linux: Atmos's own page only, through the gate, so
// no extension, frame or web page can start one. node-pty is loaded the
// first time a terminal opens. Each page's shells end when it reloads or
// its window goes.
let _terminalHost = null;
const _terminalOwners = new Map(); // webContents id -> owner
const _terminalFocused = new Set(); // webContents ids whose terminal has the keyboard (Ctrl+R is the shell's)

function _terminal() {
  if (process.platform !== 'linux') throw new Error('The terminal is on Linux only');
  if (!_terminalHost) {
    const pty = require('atmos-terminal-pty');
    _terminalHost = createTerminalHost({
      spawn: pty.spawn,
      shell: loginShell(process.env, file => { try { return fs.statSync(file).isFile(); } catch { return false; } }),
      cwd: app.getPath('home'),
      env: terminalEnv(process.env, { version: app.getVersion() }),
    });
  }
  return _terminalHost;
}

function _terminalOwner(webContents) {
  let owner = _terminalOwners.get(webContents.id);
  if (owner) return owner;
  owner = { key: webContents.id, send: (...args) => { if (!webContents.isDestroyed()) webContents.send(...args); } };
  _terminalOwners.set(webContents.id, owner);
  const end = () => {
    _terminalHost?.closeOwner(owner);
    _terminalFocused.delete(owner.key);
  };
  webContents.once('destroyed', () => { end(); _terminalOwners.delete(owner.key); });
  // A reload (rev/reload, Ctrl+R elsewhere): the new page starts with none.
  webContents.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) end(); });
  return owner;
}

const _ownedTerminal = (event, id) => _terminalHost && _terminalOwners.get(event.sender.id) && Number.isInteger(id);
// Who may start a shell: the Terminal's own window (step 5), or, without
// panel windows, Atmos's one window. The rest of the channels act only on
// the shells that window started.
function _mayOpenTerminal(event) {
  const record = _roles.of(event);
  if (record?.role === ROLE.panel) return record.panel === 'terminal';
  return record?.role === ROLE.desktop && !_panelWindows;
}
_page.handle('terminal:open', [ROLE.desktop, ROLE.panel], (event, size) => {
  if (!_mayOpenTerminal(event)) throw new Error('the Terminal is a window of its own');
  return _terminal().open(_terminalOwner(event.sender), { cols: Number(size?.cols), rows: Number(size?.rows) });
});
_page.on('terminal:write', [ROLE.desktop, ROLE.panel], (event, id, data) => { if (_ownedTerminal(event, id)) _terminalHost.write(_terminalOwners.get(event.sender.id), id, data); });
_page.on('terminal:resize', [ROLE.desktop, ROLE.panel], (event, id, cols, rows) => { if (_ownedTerminal(event, id)) _terminalHost.resize(_terminalOwners.get(event.sender.id), id, cols, rows); });
_page.on('terminal:close', [ROLE.desktop, ROLE.panel], (event, id) => { if (_ownedTerminal(event, id)) _terminalHost.close(_terminalOwners.get(event.sender.id), id); });
// Copy and paste (Ctrl+Shift+C, Ctrl+Shift+V) through Electron's
// clipboard: the page itself may not read it. Paste is the page's only once
// it has a terminal, and goes to xterm, which pastes it as a paste (a shell
// doesn't run each line as it comes).
_page.on('terminal:copy', [ROLE.desktop, ROLE.panel], (event, text) => {
  if (_terminalOwners.has(event.sender.id) && typeof text === 'string' && text.length <= 1024 * 1024) clipboard.writeText(text);
});
_page.handle('terminal:paste', [ROLE.desktop, ROLE.panel], event => (_terminalOwners.has(event.sender.id) ? clipboard.readText() : ''));
_page.on('terminal:focus', [ROLE.desktop, ROLE.panel], (event, focused) => {
  if (focused === true) _terminalFocused.add(event.sender.id); else _terminalFocused.delete(event.sender.id);
});

// ── Atmos Files (files-host.cjs; its window: core/js/files) ─────────────────
// Core's own file browser, on Linux (docs/ATMOS_FILES.md). Its window alone
// reaches the file service: a panel window whose panel is 'files' (without
// panel windows, Atmos's one window), through the gate, and only while
// Settings' "Atmos Files" switch is on. No extension, frame or web page has a
// way to it. Each answer is { ok, value } or { ok: false, code }; what's
// logged is the action and the code, never a name.
const { FILES_ICON: _FILES_ICON } = require('./js/core/files-icon.mjs'); // the one copy, the window's and Settings' too
let _filesHost = null;
let _filesPrefsStore = null;
const _filesOwners = new Map(); // webContents id -> owner
const _filesPending = [];       // folders asked for (rev/files <path>) that Files' window hasn't taken yet
const _filesListings = new Map(); // `${owner}:${request}` -> AbortController
const _FILES_CODE = /^[A-Z][A-Z0-9_]{1,23}$/;

const _filesPrefs = () => (_filesPrefsStore ??= createFilesPrefs(path.join(app.getPath('userData'), 'files-prefs.json')));
// An XDG base directory: the variable when it's an absolute path (the spec), else its default under home.
const _xdgDir = (name, ...fallback) => (typeof process.env[name] === 'string' && process.env[name].startsWith('/') ? process.env[name] : path.join(app.getPath('home'), ...fallback));
function _files() {
  if (process.platform !== 'linux') throw Object.assign(new Error('Linux only'), { code: 'ENOSYS' });
  if (!_filesHost) {
    const { spawn, execFile } = require('child_process');
    _filesHost = createFilesHost({
      fs, spawn, execFile, entryFor: id => _appCatalog().entryFor(id),
      appEnv: filesAppEnv(terminalEnv(process.env, { version: app.getVersion() })),
      procIo: pid => { try { return fs.readFileSync(`/proc/${Number(pid)}/io`, 'utf8'); } catch { return null; } },
      home: app.getPath('home'), user: require('os').userInfo().username, uid: process.getuid(),
      userData: app.getPath('userData'), thumbnails: path.join(_xdgDir('XDG_CACHE_HOME', '.cache'), 'thumbnails'),
      dataHome: _xdgDir('XDG_DATA_HOME', '.local', 'share'), configHome: _xdgDir('XDG_CONFIG_HOME', '.config'),
      // Search walks in a utility process of its own (files-search-worker.cjs): never the window, never this thread.
      forkSearch: () => {
        const child = utilityProcess.fork(path.join(__dirname, 'js', 'core', 'files-search-worker.cjs'), [], { serviceName: 'Atmos Files search', stdio: 'ignore', env: { PATH: '/usr/bin:/bin', ...searchTestEnv(process.env) } });
        return {
          get pid() { return child.pid ?? null; },
          post: message => child.postMessage(message),
          onMessage: fn => child.on('message', fn),
          onExit: fn => child.once('exit', fn),
          kill: () => child.kill(),
        };
      },
    });
  }
  return _filesHost;
}
function _filesOwner(contents) {
  let owner = _filesOwners.get(contents.id);
  if (owner) return owner;
  owner = { key: contents.id, send: (...args) => { if (!contents.isDestroyed()) contents.send(...args); } };
  _filesOwners.set(contents.id, owner);
  const end = () => {
    _filesHost?.closeOwner(owner);
    for (const [key, controller] of _filesListings) if (key.startsWith(`${owner.key}:`)) { controller.abort(); _filesListings.delete(key); }
  };
  contents.once('destroyed', () => { end(); _filesOwners.delete(owner.key); });
  contents.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) end(); });
  return owner;
}
// Who may use Files: its own window (a panel window whose panel is 'files'), or, without panel windows, Atmos's one window.
// `desktop`: Atmos's own desktop window too, panel windows or not (its command bar: fast search's channels).
function _mayUseFiles(event, desktop = false) {
  if (process.platform !== 'linux' || !_filesPrefs().enabled()) return false;
  const record = _roles.of(event);
  if (record?.role === ROLE.panel) return record.panel === 'files';
  return record?.role === ROLE.desktop && (desktop || !_panelWindows);
}
/** A Files channel: the sender checked, the answer { ok, value } or { ok: false, code } (the code alone logged). */
function _filesHandle(channel, run, { desktop = false } = {}) {
  _page.handle(channel, [ROLE.desktop, ROLE.panel], async (event, ...args) => {
    if (!_mayUseFiles(event, desktop)) return { ok: false, code: 'EACCES' };
    try {
      return { ok: true, value: await run(_filesOwner(event.sender), ...args) };
    } catch (error) {
      const code = typeof error?.code === 'string' && _FILES_CODE.test(error.code) ? error.code : 'EFAIL';
      if (!['ENOENT', 'EEXIST', 'EINVAL', 'EACCES', 'ENOTDIR'].includes(code)) console.warn(`[files] ${channel.slice(6)}: ${code}`);
      return { ok: false, code };
    }
  });
}
const _filesTab = tab => (typeof tab === 'string' && /^[a-z0-9-]{1,32}$/.test(tab) ? tab : null);
const _filesRequest = id => (Number.isSafeInteger(id) && id > 0 ? id : null);

_filesHandle('files:places', () => _files().places());
_filesHandle('files:list', async (owner, request, where) => {
  if (!_filesRequest(request)) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  const key = `${owner.key}:${request}`;
  const controller = new AbortController();
  _filesListings.set(key, controller);
  let summary = null;
  try {
    summary = await _files().list(where, chunk => owner.send('files:chunk', request, chunk), { signal: controller.signal });
    return summary;
  } finally {
    _filesListings.delete(key);
    // Its end said the same way as its entries, after them: the reply to this call may reach the
    // window before the last of them (seen 12 Oct in a new window: a folder shown empty).
    owner.send('files:listed', request);
  }
});
_filesHandle('files:list-cancel', (owner, request) => { _filesListings.get(`${owner.key}:${_filesRequest(request)}`)?.abort(); return true; });
_filesHandle('files:infos', (_owner, dir, names) => _files().infos(dir, names));
_filesHandle('files:open', (_owner, where) => _files().open(where));
// The viewer: a token for an image or a video, kept alive while it shows, all let go when it closes.
_filesHandle('files:media', (owner, where) => _files().media(owner, where));
_filesHandle('files:media-keep', (owner, tokens) => _files().mediaKeep(owner, tokens));
_filesHandle('files:media-release', owner => { _files().mediaRelease(owner); return true; });
// The viewer fills the screen while it's open: its own window only (Hyprland's fullscreen in the session).
_filesHandle('files:fullscreen', (owner, on) => _filesFullscreen(owner, on === true));
// Thumbnails for what a tab shows (made in the sandbox: files-sandbox.cjs), said as each is done; let go as the tab leaves.
_filesHandle('files:thumbs', (owner, tab, where, names) => {
  const id = _filesTab(tab);
  if (!id) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  return _files().thumbs(owner, id, where, names, (name, url) => owner.send('files:thumb', id, where, name, url));
});
_filesHandle('files:thumbs-release', (owner, tab) => { const id = _filesTab(tab); if (id) _files().releaseThumbs(owner, id); return true; });
// Space: a folder's size (walked, capped), a song's tags (ffprobe in the sandbox).
_filesHandle('files:folder-info', (_owner, where) => _files().folderInfo(where));
// Search by name under a folder (files-search.cjs): its results said in batches, then its end; cancelled by the window, a new search in the tab, or the window going.
_filesHandle('files:search-start', (owner, tab, ask) => {
  const id = _filesTab(tab);
  if (!id) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  return _files().searchStart(owner, id, ask,
    (search, items, progress) => owner.send('files:search-batch', id, search, items, progress),
    (search, summary) => owner.send('files:search-done', id, search, summary));
});
_filesHandle('files:search-cancel', (owner, search) => _files().searchCancel(owner, String(search)));
_filesHandle('files:audio-info', (_owner, where) => _files().audioInfo(where));
_filesHandle('files:apps-for', (_owner, where) => _files().appsFor(where));
// Set as Wallpaper: the file checked as Files reads it (files-host.cjs
// wallpaper), then the wallpaper, remembered for rev/wallpaper next. A video
// is remembered first: it plays from its place, served from what's remembered.
_filesHandle('files:wallpaper', async (_owner, where) => {
  const chosen = await _files().wallpaper(where);
  const refused = code => Object.assign(new Error('not the wallpaper'), { code });
  let reply;
  if (chosen.video) {
    if (!_wallpaperSource.remember(chosen.path) || !_wallpaperSource.currentVideo()) throw refused('ENOTWALLPAPER');
    _wallpaperVideoGeneration += 1;
    reply = { name: chosen.name, type: chosen.type, video: _wallpaperVideoReply() };
  } else {
    reply = { name: chosen.name, type: chosen.type, bytes: chosen.bytes };
  }
  const error = await _applyWallpaper(reply);
  if (error) { console.warn('[files] wallpaper not set:', error); throw refused('EWALLPAPER'); }
  if (!chosen.video) _wallpaperSource.remember(chosen.path);
  return true;
});
_filesHandle('files:open-with', (_owner, where, id) => _files().openWith(where, typeof id === 'string' ? id : null));
_filesHandle('files:mkdir', (owner, parent, name) => _files().mkdir(owner, parent, name));
_filesHandle('files:rename', (owner, where, name) => _files().rename(owner, where, name));
_filesHandle('files:trash', (owner, paths) => _files().trash(owner, paths));
_filesHandle('files:trash-list', () => _files().trashList());
_filesHandle('files:restore', (owner, items) => _files().restore(owner, items));
_filesHandle('files:plan', (owner, sources, destination, mode) => _files().plan(owner, sources, destination, mode));
// Drag and drop (files-drop.cjs): what was dropped checked here first (Files' own items by device and
// inode; another app's by file:// URI only), then acted on by its id, through the same plan, paste and Trash.
_filesHandle('files:drop-sources', (owner, what, destination) => _files().dropSources(owner, what && typeof what === 'object' ? what : {}, destination ?? null));
_filesHandle('files:drop-plan', (owner, id, mode) => _files().dropPlan(owner, String(id), mode === 'move' ? 'move' : 'copy'));
_filesHandle('files:drop-trash', (owner, id) => _files().dropTrash(owner, String(id)));
_filesHandle('files:device', (_owner, where) => _files().deviceOf(where));
_filesHandle('files:paste', (owner, plan, answers) => _files().paste(owner, String(plan), answers && typeof answers === 'object' ? answers : {}, progress => owner.send('files:progress', String(plan), progress)));
_filesHandle('files:cancel', owner => { _files().cancel(owner); return true; });
_filesHandle('files:undo', owner => _files().undo(owner));
_filesHandle('files:can-undo', owner => _files().canUndo(owner));
_filesHandle('files:watch', (owner, tab, where) => {
  const id = _filesTab(tab);
  if (!id) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  return _files().watch(owner, id, where, change => owner.send('files:changed', id, change)).then(() => true);
});
_filesHandle('files:unwatch', (owner, tab) => { const id = _filesTab(tab); if (id) _files().unwatch(owner, id); return true; });
_filesHandle('files:bookmark', (_owner, where, label) => _files().bookmark(where, typeof label === 'string' ? label : ''));
_filesHandle('files:unbookmark', (_owner, where) => _files().unbookmark(where));
_filesHandle('files:rename-bookmark', (_owner, where, label) => _files().renameBookmark(where, typeof label === 'string' ? label : ''));
_filesHandle('files:prefs', () => _filesPrefs().get());
// The window's own choices (hidden files, sort, a folder's view); never the switch, which is Settings'.
_filesHandle('files:set-prefs', (_owner, change) => _filesPrefs().set({ hidden: change?.hidden, sort: change?.sort, view: change?.view }));
_filesHandle('files:copy-text', (_owner, text) => {
  if (typeof text !== 'string' || text.length > 1024 * 1024) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  clipboard.writeText(text);
  return true;
});
// Folders asked for before (or while) the window was there: its to take, once.
_filesHandle('files:take-pending', () => _filesPending.splice(0));
// Settings' switch (the desktop page's Settings): Files offered or not. Off: its window closes.
_page.handle('files:enabled', [ROLE.desktop], () => process.platform === 'linux' && _filesPrefs().enabled());
_page.handle('files:set-enabled', [ROLE.desktop], async (_event, on) => {
  if (process.platform !== 'linux') return false;
  _filesPrefs().set({ enabled: on === true });
  if (on !== true) {
    _panelWindows?.quit('files');
    await _stopPicker();
    // No Files, no folders handed to it: the folder handler goes too (the default before given back).
    if (_filesPrefs().get().handler.on) await _setFolderHandler(false).catch(() => {});
    // …and the file chooser: GTK's dialog again.
    if ((await _fileChooser().state().catch(() => ({}))).on) await _fileChooser().set(false).catch(() => {});
    // The index stops (kept: its own switch deletes it).
    await _fileIndexMade?.stop();
  } else {
    void _bootFileIndex();
    void _startPicker();
  }
  return _filesPrefs().enabled();
});

// ── Atmos Files' index (files-index.cjs; docs/ATMOS_FILES.md, Phase 1) ──
// Settings → Panels → Atmos Files → "Index my files", off by default: the
// names, sizes and dates of the files in your home (never what's in them)
// in $XDG_DATA_HOME/atmos/files-index (0700; its files 0600), kept by a
// utility process of its own at the lowest priority. Off: stopped, and the
// index deleted. What it holds is never a grant: anything Files does with a
// path the index gave it is checked here as a path typed by hand.
let _fileIndexMade = null;
let _fileIndexMaking = null;
const _FILE_INDEX_DELAY_MS = (() => { const ms = Number(process.env.ATMOS_FILE_INDEX_DELAY_MS); return Number.isFinite(ms) && ms >= 0 && ms <= 60_000 ? ms : 15_000; })();
function _fileIndex() {
  if (process.platform !== 'linux') return Promise.resolve(null);
  _fileIndexMaking ??= (async () => {
    const latin1 = text => Buffer.from(text, 'utf8').toString('latin1');
    const guarded = await _files().guarded().catch(() => []);
    _fileIndexMade = createFileIndex({
      fs,
      dir: path.join(_xdgDir('XDG_DATA_HOME', '.local', 'share'), 'atmos', 'files-index'),
      root: latin1(fs.realpathSync(app.getPath('home'))),
      exclude: () => guarded,
      prefs: { get: () => _filesPrefs().get().index, set: change => _filesPrefs().set(change) },
      // Its own process: never the window, never this thread; PATH alone in its environment.
      fork: () => {
        const child = utilityProcess.fork(path.join(__dirname, 'js', 'core', 'files-index-worker.cjs'), [], { serviceName: 'Atmos Files index', stdio: 'ignore', env: { PATH: '/usr/bin:/bin' } });
        // Its disk reads at the idle class (it sets nice 19 itself); best effort.
        child.once('spawn', () => { if (child.pid) require('child_process').execFile('/usr/bin/ionice', ['-c', '3', '-p', String(child.pid)], () => {}); });
        return {
          get pid() { return child.pid ?? null; },
          post: message => child.postMessage(message),
          onMessage: fn => child.on('message', fn),
          onExit: fn => child.once('exit', fn),
          kill: () => child.kill(),
        };
      },
      onStatus: status => { for (const owner of _filesOwners.values()) owner.send('files:index-progress', status); },
    });
    return _fileIndexMade;
  })();
  return _fileIndexMaking;
}
/** As Atmos starts (a little after), or Files switched on: the index running if it's on; leftovers of one deleted if it's off. */
async function _bootFileIndex() {
  if (process.platform !== 'linux' || !_filesPrefs().enabled()) return;
  try { (await _fileIndex())?.boot(); } catch (error) { console.warn(`[files] index: ${error.code || 'EFAIL'}`); }
}
_filesHandle('files:index-status', async () => (await _fileIndex())?.status() ?? null);
// The index's questions (files-query.cjs, asked in its own process), Files' window alone. "Count files
// in code projects" is Settings' (one switch for every answer), never the window's to choose. What comes
// back is checked here: rings and planets as numbers and well-formed text; every file by its path,
// exactly as a typed path is, and more (files-host.cjs indexRows) before the window sees it.
const _indexFail = code => Object.assign(new Error('index'), { code: typeof code === 'string' && _FILES_CODE.test(code) ? code : 'EFAIL' });
async function _indexAsk(op, args) {
  const index = await _fileIndex();
  if (!index || !_filesPrefs().get().index.on) throw _indexFail('ENOINDEX');
  const reply = await index.request(op, { ...args, includeRepos: _filesPrefs().get().index.includeRepos === true });
  if (!reply?.ok) throw _indexFail(reply?.code);
  return reply.value;
}
_filesHandle('files:index-rings', async () => _cleanRings(await _indexAsk('rings', {})));
_filesHandle('files:index-planet', async (_owner, facet) => {
  const asked = _checkFacet(facet);
  return _cleanPlanet(await _indexAsk('planet', { facet: asked }), asked);
});
_filesHandle('files:index-files', async (_owner, ask) => {
  const filters = _checkFilters(ask?.filters);
  const page = await _indexAsk('files', { filters, offset: Number(ask?.offset) || 0, limit: Number(ask?.limit) || 100, sort: typeof ask?.sort === 'string' ? ask.sort : 'recent' });
  const { items, dropped } = await _files().indexRows(Array.isArray(page?.rows) ? page.rows.slice(0, 500) : []);
  return { total: Number.isSafeInteger(page?.total) ? page.total : items.length, offset: Number.isSafeInteger(page?.offset) ? page.offset : 0, items, dropped };
});
// Open by the index's entry id: its path checked as above, then opened as any path Files opens (files:open).
_filesHandle('files:index-open', async (_owner, id) => {
  if (!Number.isSafeInteger(id) || id < 1) throw _indexFail('EINVAL');
  const row = await _indexAsk('resolve', { id });
  if (!row) throw _indexFail('ENOENT');
  return _files().openIndexed(row);
}, { desktop: true });
// Fast search (files-search-query.cjs over the index's names list), from Files' window and Atmos's command
// bar alike: the query checked here, asked in the index's process, each result's path checked as a typed
// path is (indexRows) before anyone sees it. One question at a time a window: typed again while one is
// asked, the newest waits and any older one waiting is answered { stale } (never asked).
const _searchQueues = new Map(); // owner key -> { busy, waiting: { ask, settle } }
function _indexSearch(owner, ask) {
  let queue = _searchQueues.get(owner.key);
  if (!queue) { queue = { busy: false, waiting: null }; _searchQueues.set(owner.key, queue); }
  return new Promise(settle => {
    queue.waiting?.settle({ stale: true });
    queue.waiting = { ask, settle };
    void _pumpSearch(queue);
  });
}
async function _pumpSearch(queue) {
  if (queue.busy || !queue.waiting) return;
  const { ask, settle } = queue.waiting;
  queue.waiting = null;
  queue.busy = true;
  try {
    const answer = await _indexAsk('search', ask);
    const rows = Array.isArray(answer?.items) ? answer.items.slice(0, 200) : [];
    const { items, dropped } = await _files().indexRows(rows);
    // Where the words are, for the window to mark: checked as numbers within each name.
    const byEntry = new Map(rows.map(row => [row.id, row.ranges]));
    for (const item of items) {
      const length = (typeof item.name === 'string' ? item.name : item.name.text).length;
      const ranges = byEntry.get(item.entry);
      item.ranges = Array.isArray(ranges) ? ranges.slice(0, 16).filter(range => Array.isArray(range) && Number.isSafeInteger(range[0]) && Number.isSafeInteger(range[1]) && range[0] >= 0 && range[0] < range[1] && range[1] <= length).map(range => [range[0], range[1]]) : [];
    }
    settle({ items, dropped, matched: Number.isSafeInteger(answer?.matched) ? answer.matched : items.length, capped: answer?.capped === true, problems: Array.isArray(answer?.problems) ? answer.problems.filter(text => typeof text === 'string').slice(0, 8).map(text => text.slice(0, 80)) : [], ms: Number.isFinite(answer?.ms) ? Math.round(answer.ms * 10) / 10 : null });
  } catch (error) {
    settle({ error: typeof error?.code === 'string' && _FILES_CODE.test(error.code) ? error.code : 'EFAIL' });
  } finally {
    queue.busy = false;
    void _pumpSearch(queue);
  }
}
_filesHandle('files:index-search', async (owner, query, options) => {
  if (typeof query !== 'string') throw _indexFail('EINVAL');
  _parseSearch(query); // throws EINVAL for what isn't a search (too long, control characters, too many words)
  const limit = Number.isSafeInteger(options?.limit) && options.limit > 0 && options.limit <= 200 ? options.limit : 200;
  const answer = await _indexSearch(owner, { query, limit });
  if (answer.error) throw _indexFail(answer.error);
  return answer;
}, { desktop: true });
// Settings: the switch and its options (the desktop window only).
_page.handle('files:index', [ROLE.desktop], async () => (process.platform === 'linux' ? (await _fileIndex())?.status() ?? null : null));
_page.handle('files:set-index', [ROLE.desktop], async (_event, change) => {
  if (process.platform !== 'linux' || !change || typeof change !== 'object') return null;
  const index = await _fileIndex();
  try {
    if (typeof change.on === 'boolean') {
      if (change.on && !_filesPrefs().enabled()) throw Object.assign(new Error('Atmos Files is switched off'), { code: 'EINVAL' });
      await index.setOn(change.on);
    }
    if (typeof change.includeRepos === 'boolean' || typeof change.fts === 'boolean') index.setOptions({ includeRepos: change.includeRepos, fts: change.fts });
    return index.status();
  } catch (error) {
    return { ...index.status(), error: typeof error.code === 'string' ? error.code : 'EFAIL' };
  }
});

// ── Atmos Files as the folder handler (files-handler.cjs) ──
// Settings → Panels → Atmos Files → "Open folders from other apps", off by
// default: $XDG_DATA_HOME/applications/atmos-files.desktop and xdg-mime's
// default for inode/directory; off, the default before is given back and
// that one file removed. A folder opened from another app comes through the
// control channel (atmos-control open-folder), checked here before Files
// goes there (_openFolderFromApp).
let _folderHandlerMade = null;
/** atmos-control's absolute path (the atmos-desktop package puts it in /usr/bin), from the system's folders, never PATH; or null. */
function _atmosControlPath() {
  return findSystemBin('atmos-control', { own: true });
}
function _folderHandler() {
  if (!_folderHandlerMade) {
    // xdg-mime sees your home and XDG folders, and nothing else of Atmos's environment.
    const env = { PATH: '/usr/bin:/bin' };
    for (const name of ['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CONFIG_DIRS', 'XDG_DATA_DIRS', 'XDG_CURRENT_DESKTOP']) if (typeof process.env[name] === 'string') env[name] = process.env[name];
    _folderHandlerMade = createFolderHandler({ fs, execFile: require('child_process').execFile, dataHome: _xdgDir('XDG_DATA_HOME', '.local', 'share'), env, control: _atmosControlPath() });
  }
  return _folderHandlerMade;
}
async function _folderHandlerState() {
  const handler = _folderHandler();
  const saved = _filesPrefs().get().handler;
  const state = await handler.state();
  return { on: saved.on && state.installed, available: !!_atmosControlPath(), file: handler.file, isDefault: state.isDefault, previous: saved.previous };
}
async function _setFolderHandler(on) {
  const handler = _folderHandler();
  if (on) {
    if (!_filesPrefs().enabled()) throw Object.assign(new Error('Atmos Files is switched off'), { code: 'EINVAL' });
    const { previous } = await handler.install();
    const kept = _filesPrefs().get().handler;
    // Switched on again while on: the default noted the first time stays the one to give back.
    _filesPrefs().set({ handler: { on: true, previous: kept.on && kept.previous ? kept.previous : previous } });
  } else {
    await handler.uninstall(_filesPrefs().get().handler.previous);
    _filesPrefs().set({ handler: { on: false, previous: null } });
  }
  return _folderHandlerState();
}
_page.handle('files:handler', [ROLE.desktop], () => (process.platform === 'linux' ? _folderHandlerState() : null));
_page.handle('files:set-handler', [ROLE.desktop], async (_event, on) => {
  if (process.platform !== 'linux') return null;
  try { return await _setFolderHandler(on === true); }
  catch (error) { return { ...(await _folderHandlerState().catch(() => ({}))), error: typeof error.code === 'string' ? error.code : 'EFAIL', message: String(error.message).slice(0, 200) }; }
});
// Atmos Files as the desktop's file chooser (files-chooser.cjs: your portals.conf naming linux/atmos-portal).
let _fileChooserMade = null;
const _fileChooser = () => (_fileChooserMade ??= createFileChooser({ fs, execFile: require('child_process').execFile, configHome: _xdgDir('XDG_CONFIG_HOME', '.config'), env: { ...process.env } }));
_page.handle('files:chooser', [ROLE.desktop], () => (process.platform === 'linux' ? _fileChooser().state() : null));
_page.handle('files:set-chooser', [ROLE.desktop], async (_event, on) => {
  if (process.platform !== 'linux') return null;
  try {
    if (on === true && !_filesPrefs().enabled()) throw Object.assign(new Error('Atmos Files is switched off'), { code: 'EINVAL' });
    return await _fileChooser().set(on === true);
  } catch (error) {
    return { ...(await _fileChooser().state().catch(() => ({}))), error: typeof error.code === 'string' ? error.code : 'EFAIL', message: String(error.message).slice(0, 200) };
  }
});

/** A folder another app opened with Atmos Files (`where`: a file:// URI or an absolute path): checked, then a tab there. */
async function _openFolderFromApp(where) {
  if (process.platform !== 'linux' || !_filesPrefs().enabled()) return;
  const bytes = where.startsWith('file://') ? pathOfUri(where) : Buffer.from(where, 'utf8').toString('latin1');
  if (!bytes) return;
  let folder;
  try { folder = await _files().folderToOpen(bytes); } catch (error) { console.warn(`[files] a folder from another app wasn't opened (${error.code || 'EFAIL'})`); return; }
  _filesPending.push(folder);
  if (_filesPending.length > 8) _filesPending.shift();
  if (_panelWindows) _panelWindows.open('files');
  for (const owner of _filesOwners.values()) owner.send('files:pending');
}

// ── Files opened in an Atmos app ("opens"; SDK 1.9 atmos.files.onOpen) ──
// Open on an audio file in Atmos Files: the official extension that
// declares the type in "opens" (Audio Player, "audio/*") gets exactly those
// files (files-handover.cjs): checked here, granted to its main.cjs by real
// path and inode (extension-host.cjs grantOpened; in memory only), handed
// to its boot frame by the relay's main-only "open". An extension that
// doesn't declare the type is never handed anything.
let _extensionHost = null;
const _handover = createHandover({
  entries: () => [..._catalog.list('plugins'), ..._catalog.list('services')],
  isEnabled: (kind, id) => _extensionPreferences.isEnabled(kind, id),
  isActive: entry => _isActive(entry),
  setEnabled: (kind, id, on) => { _extensionPreferences.setEnabled(kind, id, on); _broadcastManager(); },
  host: () => _extensionHost,
  deliver: (ref, payload) => _relay.deliver('open', ref, payload),
  checkAudio: paths => _files().checkAudio(paths),
  folderCover: dir => _files().folderCover(dir),
});
_filesHandle('files:play-audio', (_owner, paths) => _handover.playAudio(paths));
// "Switch it on" in Files' dialog: an installed official extension that opens files, switched off; it starts at the next restart.
_filesHandle('files:switch-on', (_owner, ref) => _handover.switchOn(typeof ref === 'string' ? ref : ''));

/** Files' own window full screen (its viewer open) or not: through Hyprland in the session, else Electron's. */
async function _filesFullscreen(owner, on) {
  const contents = webContents.fromId(owner.key);
  const win = contents && BrowserWindow.fromWebContents(contents);
  if (!win) return false;
  if (_panelWindows && _inSession) return _panelWindows.fullscreen(contents, on);
  win.setFullScreen(on);
  return on;
}

// "Show in folder" from anywhere in Atmos (Atmos Browser's downloads, Music's
// songs; an extension's main.cjs is given this same shell): Atmos Files at
// that folder, the item chosen there, while Files is on; else, or if Files
// can't show it, the system's file manager as before.
const _systemShowItemInFolder = shell.showItemInFolder.bind(shell);
shell.showItemInFolder = full => {
  void _showInFiles(full).then(shown => { if (!shown) _systemShowItemInFolder(full); }, () => _systemShowItemInFolder(full));
};
async function _showInFiles(full) {
  if (process.platform !== 'linux' || !_filesPrefs().enabled() || typeof full !== 'string' || !full.startsWith('/')) return false;
  let shown;
  try { shown = await _files().itemToShow(Buffer.from(full, 'utf8').toString('latin1')); } catch { return false; }
  _filesPending.push({ path: shown.folder, select: shown.select });
  if (_filesPending.length > 8) _filesPending.shift();
  if (_panelWindows) _panelWindows.open('files');
  for (const owner of _filesOwners.values()) owner.send('files:pending');
  return true;
}

// ── Atmos Files as the file chooser (docs/ATMOS_FILES.md, "The file chooser") ──
// Any app that asks the desktop to pick or save files (the portal helper,
// linux/atmos-portal, asks Atmos on its picker socket: files-picker.cjs)
// gets Files' picker: a window of its own, one at a time. What's chosen is
// checked as anything Files opens or makes (files-host.cjs pickChosen),
// then handed back as file URIs. Only in the session, with the shell's
// windows and Files on; otherwise the socket isn't there and the helper
// gives the request to GTK's dialog.
const _PICK_WINDOW = 'files-pick';
let _pick = null;          // the request shown now: { request, nonce, settle, contents }
let _pickerServer = null;
let _globs2 = null;        // shared-mime-info's globs2, read once: mime filters as globs
const _mimeGlobs2 = () => { if (_globs2 === null) { try { _globs2 = fs.readFileSync('/usr/share/mime/globs2', 'utf8'); } catch { _globs2 = ''; } } return _globs2; };
/** The picker's window while it has one (hidden too, when it keeps running), else null. */
const _pickWindow = () => { const page = _panelWindows?.pageOf(_PICK_WINDOW); return page ? BrowserWindow.fromWebContents(page.contents) : null; };
async function _askPicker(request, signal, nonce) {
  if (!_panelWindows || !_filesPrefs().enabled() || typeof nonce !== 'string' || !nonce) return null;
  // The last picker's window gone first (it closes as it answers), or hidden (kept running, as you chose).
  for (let tries = 0; tries < 40 && _panelWindows.isOpen(_PICK_WINDOW) && _pickWindow()?.isVisible() !== false; tries++) await new Promise(resolve => setTimeout(resolve, 50));
  if (signal.aborted) return null;
  return new Promise(resolve => {
    let done = false;
    let forget = () => {};
    const settle = result => {
      if (done) return;
      done = true;
      forget();
      if (_pick?.settle === settle) _pick = null;
      resolve(result);
      _panelWindows?.close(_PICK_WINDOW);
    };
    _pick = { request, nonce, settle, contents: null };
    signal.addEventListener('abort', () => settle(null), { once: true });
    // A window kept running still shows the last request's page: loaded again, it starts this one afresh.
    _pickWindow()?.webContents.reload();
    if (!_panelWindows.open(_PICK_WINDOW)) { settle(null); return; }
    // Closing it cancels this request, whether that quits the window or hides it. A hide said
    // late, once the window is shown again for the next request, isn't this one's.
    const win = _pickWindow();
    if (!win) return;
    const hidden = () => { if (!win.isDestroyed() && !win.isVisible()) settle(null); };
    const closed = () => settle(null);
    win.on('hide', hidden);
    win.once('closed', closed);
    forget = () => { if (!win.isDestroyed()) { win.off('hide', hidden); win.off('closed', closed); } };
  });
}
async function _startPicker() {
  if (_pickerServer || process.platform !== 'linux' || !_inSession || !_panelWindows || !_filesPrefs().enabled()) return;
  const control = controlPath();
  if (!control) return;
  const server = createPickerServer({ net: require('net'), fs, socketPath: path.join(path.dirname(control), 'picker.sock'), ask: _askPicker, globs2: _mimeGlobs2, log: line => console.log(line) });
  try { await server.start(); _pickerServer = server; }
  catch (error) { console.warn(`[files] the picker socket isn't there (${error.code || error.message})`); }
}
async function _stopPicker() {
  const server = _pickerServer;
  _pickerServer = null;
  _pick?.settle(null);
  await server?.stop();
}
// The picker's window: what it's asked (only that window, while it's asked), and what was chosen in it.
const _isPickWindow = owner => !!_pick && _panelWindows?.pageOf(_PICK_WINDOW)?.contents.id === owner.key;
_filesHandle('files:pick-request', owner => {
  if (!_isPickWindow(owner)) return null;
  _pick.contents = owner.key;
  const { request, nonce } = _pick;
  return { ...request, filters: request.filters.map(filter => ({ name: filter.name, globs: [...filter.globs] })), files: [...request.files], nonce };
});
// An answer names the request it's for (its nonce): what a page still showing another request chose isn't this one's.
_filesHandle('files:pick-answer', async (owner, nonce, chosen) => {
  if (!_isPickWindow(owner) || typeof nonce !== 'string' || nonce !== _pick.nonce) throw Object.assign(new Error('Not asked'), { code: 'EACCES' });
  const pick = _pick;
  if (chosen === null) { pick.settle(null); return true; }
  const paths = await _files().pickChosen(pick.request, chosen);
  pick.settle({ paths, filter: Number.isInteger(chosen?.filter) && chosen.filter >= 0 && chosen.filter < pick.request.filters.length ? chosen.filter : null });
  return true;
});

/** Files' window opened or brought forward, at `where` if given (a new tab there): rev/files [path]. */
function _openFiles(where) {
  if (process.platform !== 'linux' || !_filesPrefs().enabled()) return false;
  if (typeof where === 'string' && where.length <= 4096 && !where.includes('\0')) {
    const expanded = where === '~' || where.startsWith('~/') ? path.join(app.getPath('home'), where.slice(1)) : where;
    if (expanded.startsWith('/')) {
      _filesPending.push(expanded);
      if (_filesPending.length > 8) _filesPending.shift();
    }
  }
  const opened = _panelWindows ? _panelWindows.open('files') : false;
  for (const owner of _filesOwners.values()) owner.send('files:pending');
  return opened;
}

// The snipping tool (snip.cjs), in the Atmos session on Linux: the
// compositor's keys (atmos-control snip…) and rev/screenshot. Atmos's own:
// the page gets a thumbnail to show and, for its viewer, the picture of a
// screenshot it was just told about, by id; never a path, and nothing for
// extensions, frames or web pages.
let _snip = null;
const _screenshots = new Map(); // id -> file, the last 20
let _screenshotId = 0;

/** A program's end: { code, stdout, stderr }, `input` written to it first. */
// ── The window model (windows.cjs) ────────────────────────────────────────────
// Every window Hyprland manages, Atmos's and native apps', mirrored from its
// event socket: what the shell's taskbar and Alt+Tab will read. In the Atmos
// session on Hyprland only.
let _windows = null;
let _windowEvents = null;
let _ownWindows = null;
function _startWindowModel() {
  const socketPath = eventSocketPath();
  if (!_inSession || !socketPath || _windows) return;
  _windows = createWindowModel({
    // A panel's window (step 5) is an app's, as the taskbar and Alt+Tab see it.
    panelOf: title => _panelWindows?.panelOf(title) ?? null,
    readClients: async () => {
      const result = await _runProgram('/usr/bin/hyprctl', ['clients', '-j']);
      if (result.code !== 0) throw new Error(result.stderr.trim() || `hyprctl exited ${result.code}`);
      return JSON.parse(result.stdout);
    },
  });
  // Which of them are Atmos's own, told to hyprland.lua by address: it never goes by their titles (Security V8).
  _ownWindows = createOwnWindows({
    model: _windows,
    hyprEval: async text => {
      const result = await _runProgram('/usr/bin/hyprctl', ['eval', text]);
      if (result.code !== 0 || result.stdout.trim() !== 'ok') throw new Error(result.stderr.trim() || result.stdout.trim() || 'refused');
    },
  });
  _windows.onChange(list => {
    const shown = _withIcons(list);
    for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.shell])) contents.send('windows:changed', shown);
    _wallpaperVisibility();
    _tellSquare();
  });
  // Each (re)connection re-reads the whole list: whatever happened meanwhile is caught up.
  _windowEvents = listenForEvents({
    socketPath,
    // Layer surfaces (the snipping tool's overlays) only for the snip's timeline; a config reload (Lua started
    // afresh) has Atmos's own windows told again; the rest is the window model's.
    onEvent: event => {
      if (event.type === 'openlayer' || event.type === 'closelayer') { _snipTimeline?.layer(event); return; }
      if (event.type === 'reloaded') { _ownWindows.reloaded(); return; }
      _windows.onEvent(event);
    },
    onConnect: () => void _windows.resync(),
  });
  app.on('will-quit', () => { _windowEvents?.close(); _windows?.stop(); });
}
_page.handle('windows:list', [ROLE.desktop, ROLE.shell], () => (_windows ? _withIcons(_windows.list()) : null));
/** Each native window with its app's name and icon (desktop-entries.cjs appFor), for the taskbar and Alt+Tab. */
function _withIcons(list) {
  return list.map(window => {
    if (window.kind === 'panel') {
      // A panel's, or a window the desktop page made (Settings', 7b): what the panel host knows it as.
      const spec = _panelWindows?.specOf(window.panel) || _panelWindowSpecs().get(window.panel);
      // A community extension's (the spec's record, from its tier): the taskbar and Alt+Tab mark it (Q22).
      return { ...window, icon: spec?.icon || null, app: spec?.label || null, community: spec?.community === true };
    }
    if (window.kind !== 'native') return window;
    const app = _appCatalog().appFor(window.class);
    return { ...window, icon: app?.icon || null, app: app?.name || null };
  });
}

// ── The shell's windows (shell-host.cjs) ──────────────────────────────────────
let _shell = null;
// The panels' own windows (panel-window-host.cjs; step 5), with the shell's.
let _panelWindows = null;
// Which panels have windows of their own (step 5): Core's Terminal, and the
// official panels Core lists that don't use background() (Music waits for
// step 6c, with its engine and the Audio service: it hands them Blobs); and
// the apps (step 6): Atmos Browser (6a), its engine and web pages in its
// window, and Matrix Chat (6b), its engine in its window, each made hidden
// as Atmos starts; and Music (6c), Audio Player's panel, its drawer pinned
// open, its engine in the background window. And every community
// extension's panel (approved, or a developer folder), as Atmos starts.
const _WINDOWED_EXTENSIONS = new Set(['plugin:finance', 'plugin:browser', 'plugin:matrix-chat', 'plugin:audio-player']);
const _APP_EXTENSIONS = new Set(['plugin:browser', 'plugin:matrix-chat']);
// The first version of each made to run that way (its views reach its engine
// through Atmos, not the same window). An older copy installed (official
// packages update on their own schedule, not with Core's) stays in the
// desktop window as it was made for: Music came up blank in a window of its
// own with Audio Player 1.2.3 (8 October), whose view asks the Audio service
// itself.
const _WINDOW_READY = Object.freeze({ 'plugin:browser': '1.3.0', 'plugin:matrix-chat': '1.2.0', 'plugin:audio-player': '1.3.0' });
/** Whether this copy of an official extension is new enough for a window of its own, or the background window. */
function _windowReady(entry) {
  const least = _WINDOW_READY[refOf(entry)];
  return !least || compareVersions(String(entry.manifest?.version || entry.version || '0.0.0'), least) >= 0;
}
const _TERMINAL_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 9 3 3-3 3M12.5 15H17"/></svg>';
/** An SVG as a data: URL for the taskbar (its currentColor light, as Atmos's icons on the glass). */
function _iconData(svg) {
  if (typeof svg !== 'string' || !svg.trim().startsWith('<svg') || svg.length > 64 * 1024) return null;
  const coloured = svg.replace('<svg', '<svg color="rgb(232,232,236)"');
  return `data:image/svg+xml;base64,${Buffer.from(coloured).toString('base64')}`;
}
let _panelSpecs = null;
/**
 * window id -> { label, ref (its extension, or null for Core's Terminal), icon, resident (an app: made hidden at start, its engine there), web (its web pages there) }.
 * A window's id is its panel's, but a community extension's: "community:<its panel's id>" (communityWindowId), with `panel`, its panel's id.
 */
function _panelWindowSpecs({ previous = null } = {}) {
  if (_panelSpecs) return _panelSpecs;
  const specs = new Map();
  if (process.platform === 'linux') specs.set('terminal', { label: 'Terminal', ref: null, icon: _iconData(_TERMINAL_ICON) });
  if (process.platform === 'linux') specs.set('files', { label: 'Files', ref: null, icon: _iconData(_FILES_ICON) });
  // Files as the file chooser (files-picker.cjs): a window of its own, Files' to the gate.
  if (process.platform === 'linux') specs.set(_PICK_WINDOW, { label: 'Choose Files', ref: null, icon: _iconData(_FILES_ICON), role: 'files' });
  const panelOf = entry => {
    try { return frames.describeContributions(entry, _walkRelativeFiles(entry.path)).find(item => item.surface === 'panel') || null; } catch { return null; }
  };
  // An icon is 64 K characters at most (_iconData), so 192 KB of UTF-8 at
  // most: a bigger file, or one that isn't a file, is never read, and no
  // more than that of one that grows meanwhile.
  const ICON_BYTES = 3 * 64 * 1024;
  const iconOf = (entry, panel) => {
    try {
      const file = panel.icon ? resolveContainedPath(entry.path, `/${panel.icon}`) : null;
      const bytes = file && file.endsWith('.svg') ? readFileAtMost(file, ICON_BYTES) : null;
      return bytes ? _iconData(bytes.toString('utf8')) : null;
    } catch { return null; }
  };
  const framed = _framedEntries();
  for (const entry of framed) {
    const ref = refOf(entry);
    if (!_WINDOWED_EXTENSIONS.has(ref) || entry.tier === 'third-party' || !_windowReady(entry)) continue;
    const panel = panelOf(entry);
    // A drawer panel (Music's) is a window with its drawer pinned open (6c).
    if (!panel) continue;
    const app = _APP_EXTENSIONS.has(ref);
    // Atmos Browser's panel is its window's title bar (its tabs in that row, Chrome's way).
    // Music's window closes to the background as the apps' do (its engine plays on in the background window).
    specs.set(panel.id, { label: String(panel.label || entry.id).slice(0, 60), ref, icon: iconOf(entry, panel), resident: app, keepsRunning: app || ref === 'plugin:audio-player', web: app && _isWebExtension(ref), titleBar: ref === 'plugin:browser' });
  }
  // Community extensions' panels: a window each, as an official panel's,
  // with Core's title bar. Never an app's: their boot frames stay where
  // _bootFrameHome puts them, and their panels reach them through main as
  // Finance's does. One started while Atmos runs (approved, or a developer
  // folder handed over) gets its window then (_refreshPanelWindows); its
  // boot frame is the desktop window's until the next start.
  // A title that would be Atmos's own or another window's keeps its panel
  // in the desktop window (communityWindowTitle), as does a panel id one of
  // Core's panels has, or one longer than a window's can be. Their windows'
  // ids are in a namespace of their own (communityWindowId), so never one of
  // Core's windows' (Settings', or the Terminal's and Files', which the gate
  // knows by theirs). Those with windows already keep theirs as they are
  // (their titles, which the window model knows them by), before any new one.
  const titles = [...[...specs.values()].map(spec => spec.label), ...Object.values(SURFACE_TITLES)];
  const community = framed.filter(entry => entry.tier === 'third-party');
  for (const entry of community) {
    for (const [id, spec] of previous || []) {
      if (!spec.community || spec.ref !== refOf(entry) || specs.has(id)) continue;
      specs.set(id, spec);
      titles.push(spec.label);
    }
  }
  for (const entry of community) {
    if ([...specs.values()].some(spec => spec.ref === refOf(entry))) continue;
    const panel = panelOf(entry);
    if (!panel || specs.has(panel.id) || [...specs.values()].some(spec => spec.panel === panel.id)) continue;
    const id = communityWindowId(panel.id);
    if (!id) {
      console.warn(`[panel-windows] ${refOf(entry)}: its panel stays in Atmos's window (its id is longer than a window's can be)`);
      continue;
    }
    const label = communityWindowTitle(panel.label || entry.id, titles);
    if (!label) {
      console.warn(`[panel-windows] ${refOf(entry)}: its panel stays in Atmos's window (its title, "${String(panel.label || entry.id).slice(0, 60)}", is Atmos's own or another window's)`);
      continue;
    }
    titles.push(label);
    specs.set(id, { label, ref: refOf(entry), icon: iconOf(entry, panel), resident: false, keepsRunning: false, web: false, titleBar: false, community: true, panel: panel.id });
  }
  _panelSpecs = specs;
  return specs;
}

/**
 * The panel windows again, once a community extension has started or
 * stopped while Atmos runs: one that started gets a window as it would have
 * at the start; one that stopped loses its window (closed) and shows in the
 * desktop window, as a stopped panel does. The desktop window is told.
 */
function _refreshPanelWindows() {
  if (!_panelSpecs || !_panelWindows) return;
  const previous = _panelSpecs;
  _panelSpecs = null;
  const specs = _panelWindowSpecs({ previous });
  for (const [id, spec] of previous) if (spec.community && !specs.has(id)) _panelWindows.quit(id);
  const ids = _panelWindowPanels();
  for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('panel-window:changed', ids);
}

// The desktop window knows a panel's window by its panel's id (a community one's window id isn't it).
const _panelWindowPanels = () => [..._panelWindowSpecs()].map(([id, spec]) => spec.panel || id);
function _panelWindowFor(panelId) {
  for (const [id, spec] of _panelWindowSpecs()) if ((spec.panel || id) === panelId) return id;
  return null;
}

/** A community extension's panel window, while its extension runs (its approval can be removed meanwhile: _stopNow). */
function _panelWindowRuns(spec) {
  if (!spec?.community) return true;
  const entry = _framedEntries().find(item => refOf(item) === spec.ref);
  return !!entry && _isActive(entry);
}

// The desktop window: which of its panels open as windows, and opening one (activatePanelPlugin, rev/terminal).
_page.handle('panel-window:list', [ROLE.desktop], () => (_panelWindows ? _panelWindowPanels() : []));
_page.handle('panel-window:open', [ROLE.desktop], (_event, panel, options) => {
  if (panel === 'files') return _openFiles(typeof options?.path === 'string' ? options.path : null);
  const id = typeof panel === 'string' && _panelWindows ? _panelWindowFor(panel) : null;
  if (!id || !_panelWindowRuns(_panelWindowSpecs().get(id))) return false;
  return _panelWindows.open(id, { newTab: options?.newTab === true });
});
// A panel's window: its own title bar (what it shows, its buttons).
_page.handle('panel-window:info', [ROLE.panel], event => {
  const info = _panelWindows?.infoFor(event) ?? null;
  return info ? { ...info, bootKeys: _bootKeys() } : null;
});
_page.handle('panel-window:control', [ROLE.panel], (event, action) => _panelWindows?.control(event, String(action)) ?? false);
// Atmos's own keys pressed in a panel's window or one of the shell's
// (window-keys.js): the desktop window acts as if they'd been pressed there.
// Settings comes to the front with it; a boot frame's key goes where its
// boot frame is (the desktop window relays it on).
const _FORWARDED_KEYS = new Set(['command-bar', 'settings', 'sidebar']);
_page.on('shell:shortcut', [ROLE.panel, ROLE.shell], (_event, id, code) => {
  let message = null;
  if (_FORWARDED_KEYS.has(id)) message = ['shortcut', { id }];
  else if (id === 'boot-key' && typeof code === 'string' && /^[A-Za-z0-9]{1,30}$/.test(code) && _bootKeys().includes(code)) message = ['boot-key', { code }];
  if (!message) return;
  for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('shell:message', ...message);
});
// The keys extensions' boot frames declared ("keys": ["Space"]), which a panel's window hands on too.
let _bootKeyCodes = null;
function _bootKeys() {
  if (_bootKeyCodes) return _bootKeyCodes;
  const codes = new Set();
  for (const entry of _framedEntries()) {
    try {
      for (const item of frames.describeContributions(entry, _walkRelativeFiles(entry.path))) {
        if (item.surface === 'boot') for (const code of item.keys || []) if (typeof code === 'string' && /^[A-Za-z0-9]{1,30}$/.test(code)) codes.add(code);
      }
    } catch { /* none of its own */ }
  }
  _bootKeyCodes = [...codes];
  return _bootKeyCodes;
}
const _shellCache = new Map(); // what the desktop window last told the shell, for a shell window that starts later
function _startShell() {
  if (!_shellMode || !_windows || _shell) return;
  _shell = createShellHost({
    BrowserWindow, roles: _roles, ROLE,
    preload: path.join(__dirname, 'preload.js'),
    fontDefaults: () => _fontDefaults,
    model: _windows,
    // A shell window failed: noted for this login, and Atmos starts again with the taskbar in its window.
    onFailure: (surface, why) => {
      _shellGuard.fail(`the ${surface} window: ${why}`);
      _relaunchAtmos();
      app.quit();
    },
    // Snapped windows and the snap preview fill parts of it.
    workArea: () => _workArea(),
    // The snap layouts flyout gone by itself (the pointer left it): its page emptied.
    onFlyoutGone: () => { _clipboardShown = false; _toShell('flyout', { type: 'hide' }); },
    // The sidebar's window standing on the taskbar (or not): the taskbar draws no edge under it.
    onSidebarJoin: join => { _shellCache.set('sidebar-join', { join }); _toShell('sidebar-join', { join }); },
    hyprEval: async text => {
      const result = await _runProgram('/usr/bin/hyprctl', ['eval', text]);
      if (result.code !== 0 || result.stdout.trim() !== 'ok') throw new Error(result.stderr.trim() || result.stdout.trim() || 'refused');
    },
    readScreen: async () => {
      const result = await _runProgram('/usr/bin/hyprctl', ['monitors', '-j']);
      const monitor = readMonitor(result.stdout);
      return { width: Math.round(monitor.width / monitor.scale), height: Math.round(monitor.height / monitor.scale) };
    },
  });
  try { _shell.setAutohide(readDisplayConf(fs.readFileSync(path.join(app.getPath('userData'), 'display.conf'), 'utf8')).autohide); } catch { /* none saved */ }
  // The mark stays while they're on, and goes as Atmos quits as it should: a
  // crash at any point (Chromium ending Atmos in a shell window's frame) is
  // found at the next start, which gives way.
  app.on('will-quit', () => { _shell?.stop(); _shellGuard.stopped(); });
  // Alt+Tab and Task View: one list of windows (the window model and the
  // desktop's panels), drawn in one window; each chosen as the taskbar would.
  const entriesNow = everywhere => switcherEntries({ windows: _withIcons(_windows.list()), panels: _shellCache.get('panels')?.list || [], selfPid: process.pid, everywhere });
  const drawSwitcher = (mode, entries, index) => {
    const shown = shownEntries(entries);
    const screen = _shell?.state().screen;
    const max = screen ? { width: Math.min(1600, screen.width - 64), height: Math.min(900, screen.height - 64) } : { width: 1600, height: 900 };
    for (const contents of _roles.contentsOf([ROLE.shell])) contents.send('shell:message', 'switcher', { type: 'show', mode, entries: shown, index, max });
  };
  const clearSwitcher = () => { for (const contents of _roles.contentsOf([ROLE.shell])) contents.send('shell:message', 'switcher', { type: 'hide' }); };
  const chooseEntry = entry => {
    if (entry.kind === 'window') { _shell?.bringForward(entry.address); return; }
    _shell?.raiseDesktop();
    if (entry.kind === 'panel') for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('shell:message', 'panel-activate', { id: entry.id });
  };
  _switcher = createSwitcher({
    // Every workspace's windows, as Task View: from a game on its own workspace, Alt+Tab reaches the rest.
    list: () => entriesNow(true),
    show: ({ entries, index }) => { drawSwitcher('hold', entries, index); _shell?.showSwitcher(); },
    hide: () => { _switcherClosedAt = Date.now(); clearSwitcher(); _shell?.hideSwitcher(); },
    choose: chooseEntry,
  });
  _taskView = createTaskView({
    list: () => entriesNow(true),
    show: ({ entries, index }) => { drawSwitcher('view', entries, index); _shell?.showSwitcher({ focus: true }); },
    // Let go: the keyboard back; a tile picked: the window chosen takes it.
    hide: ({ chosen }) => { clearSwitcher(); _shell?.hideSwitcher({ giveBack: !chosen }); },
    choose: chooseEntry,
  });
  // Once the screen is known: the work area maximised windows fill (hyprland.lua atmosMax).
  void _shell.start(['taskbar', 'bar', 'switcher', 'flyout', 'snap', 'snip']).then(_tellWorkArea);
  // Clipboard history (Super+V): watched from now on, while it's on.
  _clipboardHistory().start();
  app.on('will-quit', () => _clipboard?.stop());
  // The panels with windows of their own (step 5).
  _panelWindows = createPanelWindowHost({
    BrowserWindow, roles: _roles, ROLE,
    preload: path.join(__dirname, 'preload.js'),
    fontDefaults: () => _fontDefaults,
    geometry: createPanelGeometry({ file: path.join(app.getPath('userData'), 'panel-windows.json') }),
    model: _windows,
    hyprEval: lines => _runProgram('/usr/bin/hyprctl', ['eval', lines]).then(result => {
      if (result.code !== 0 || result.stdout.trim() !== 'ok') throw new Error(result.stderr.trim() || result.stdout.trim() || 'Hyprland refused it');
    }),
    // The screen above the taskbar, and beside the sidebar while it's shown, as Hyprland keeps it.
    area: () => _workArea(),
    specs: () => _panelWindowSpecs(),
    // Settings' window (7b) is the desktop page's, adopted as it opens: placed as it maps too.
    adoptable: () => [[_SETTINGS_WINDOW, SURFACE_TITLES.settings]],
    // Borderless and full screen only just after a real click or key in that window (_windowActedAt, below).
    actedJustNow: contents => actedWithin(_windowActedAt, contents, links.CLICK_MS),
    bringForward: address => _shell?.bringForward(address),
    minimise: address => _shell?.minimise(address) ?? false,
    // What closing each one does, as you chose (the taskbar's menu): hide (it keeps running) or quit.
    closesFile: path.join(app.getPath('userData'), 'app-windows.json'),
    onApps: _tellApps,
    // Atmos Browser's: its input is Atmos's (web-host.cjs), its pages closed before it goes.
    onWindow: (win, spec) => { if (spec.web) _web.addWindow(win); },
    closePages: contents => _web.closePages(contents),
    resumeQuit: () => app.quit(),
    onClosed: (contents, id) => {
      _relay.windowGone(contents);
      // Files' picker closed by its own button: cancelled.
      if (id === _PICK_WINDOW && _pick?.contents === contents.id) _pick.settle(null);
      // An app quit: what it played goes from Now Playing (the background window's hub, 6c).
      const ref = _panelWindowSpecs().get(id)?.resident ? _panelWindowSpecs().get(id).ref : null;
      if (ref) _backgroundContents()?.send('frames:push', { topic: 'app:gone', payload: { ref } });
    },
    // Ctrl+R reloads what has the keyboard, as in the desktop window: the
    // panel's frame by itself (the Terminal's shell keeps it: history
    // search). F12, DevTools, as there.
    beforeInput: (win, event, input, id) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'F12' && (!app.isPackaged || process.argv.includes('--devtools'))) {
        win.webContents.isDevToolsOpened() ? win.webContents.closeDevTools() : win.webContents.openDevTools({ mode: 'detach' });
        return;
      }
      if (input.key !== 'r' || !input.control || input.alt || input.meta) return;
      if (id === 'terminal' && _terminalFocused.has(win.webContents.id)) return;
      event.preventDefault();
      const frame = [...win.webContents.mainFrame.frames].find(item => item.origin?.startsWith('atmos-ext://'));
      frame?.reload();
    },
    log: (id, args) => {
      const details = args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : null;
      console.log(`[panel:${id}]`, details ? details.message : args[2]);
    },
  });
  app.on('before-quit', () => _panelWindows?.quitting());
  app.on('will-quit', () => _panelWindows?.stop());
  // The apps (Atmos Browser): running from the start, hidden until shown.
  _panelWindows.startResident();
  // Files as the file chooser: its socket, while Files is on.
  void _startPicker();
  app.on('will-quit', () => { void _stopPicker(); });
}
/**
 * The apps with windows now, for the taskbar: one hidden (closed, kept
 * running) keeps its entry, marked so; its menu quits it, or changes what
 * closing it does.
 */
function _tellApps() {
  const list = _panelWindows ? _panelWindows.apps() : [];
  _shellCache.set('apps', { list });
  _toShell('apps', { list });
}
// ── The desktop page's own child windows (surface-window.js; step 7) ──────────
// The sidebar's (7a), on every workspace beside the taskbar: opened by the
// desktop page itself (window.open, the same renderer), which draws it.
// Allowed only by a name made up each run and given to the desktop window
// alone, so no extension frame can open one (Electron doesn't say which
// frame opened a window); with no role of their own, they can't ask the main
// process for anything. Their input counts as Atmos's window's (a link
// opened just after, Now Playing's "you clicked it").
const _surfaceNames = Object.fromEntries(Object.keys(SURFACE_TITLES).map(kind => [kind, `atmos-${kind}-${require('crypto').randomBytes(16).toString('hex')}`]));
const _surfaceWindows = new Map(); // kind -> BrowserWindow
let _surfacePress = null;          // { kind, x, y, at }: the last mouse-button press in one
let _surfacesClosing = false;
app.on('before-quit', () => { _surfacesClosing = true; });
const _surfaceKind = frameName => Object.keys(_surfaceNames).find(kind => _surfaceNames[kind] === frameName) || null;
_page.on('surface-window:name', [ROLE.desktop], (event, kind) => {
  event.returnValue = _shell && typeof kind === 'string' && Object.hasOwn(_surfaceNames, kind) ? _surfaceNames[kind] : null;
});
/** The window.open of a child window (app-navigation.cjs openChild): its options, or null (refused). */
function _surfaceChild(contents, details) {
  const kind = _surfaceKind(details?.frameName);
  if (!kind || _surfacesClosing || details.url !== 'about:blank' || !_shell) return null;
  if (_roles.ofContents(contents, _isAppUrl)?.role !== ROLE.desktop) return null;
  return surfaceWindowOptions(kind, { fontDefaults: _fontDefaults });
}
/** A child window made (did-create-window): the shell's to place, its input Atmos's. */
function _adoptSurface(opener, win, frameName) {
  const kind = _surfaceKind(frameName);
  if (!kind || _roles.ofContents(opener, _isAppUrl)?.role !== ROLE.desktop) return;
  _surfaceWindows.set(kind, win);
  win.setTitle(SURFACE_TITLES[kind]);
  win.on('page-title-updated', event => event.preventDefault());
  _web.addWindow(win);
  win.webContents.on('before-mouse-event', (_event, mouse) => {
    if (mouse.type === 'mouseDown') _surfacePress = { kind, x: mouse.x, y: mouse.y, at: Date.now() };
  });
  // Settings' is an app's window (7b): placed, on the taskbar and in Alt+Tab as a panel's is; the sidebar's is the shell's.
  if (kind === 'settings') _panelWindows?.adopt(_SETTINGS_WINDOW, win, { label: SURFACE_TITLES.settings, ref: null, icon: _iconData(_SETTINGS_ICON), minWidth: SURFACE_SIZES.settings.minWidth, minHeight: SURFACE_SIZES.settings.minHeight });
  else _shell?.adopt(kind, win);
  win.on('closed', () => { if (_surfaceWindows.get(kind) === win) _surfaceWindows.delete(kind); });
}
// Settings' window's buttons (Core's title bar, drawn by the desktop page in it), and bringing it forward when it's opened again.
const _SETTINGS_WINDOW = 'atmos-settings';
const _SETTINGS_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
_page.handle('surface-window:control', [ROLE.desktop], (_event, kind, action) => (kind === 'settings' && typeof action === 'string' ? _panelWindows?.controlOf(_SETTINGS_WINDOW, action) ?? false : false));

// Whether the shell's windows gave way this login, and why (the page says so once).
_page.handle('shell:fell-back', [ROLE.desktop], () => _shellFellBack);
// An update waiting for you to log out (the rules Hyprland runs aren't this Atmos's): why, or null.
_page.handle('session:update-pending', [ROLE.desktop], () => _updatePending);
// Between the desktop window and the shell's windows, only the messages each
// side takes (shell-windows.cjs), in their shapes: the desktop tells the
// shell what to show (its panels, Settings' dot, the theme); the shell asks
// the desktop to do things (show a panel, open Settings, the command bar).
_page.on('shell:send', [ROLE.desktop, ROLE.shell], (event, topic, payload) => {
  if (_roles.of(event)?.role === ROLE.desktop) {
    const message = checkMessage(TO_SHELL, topic, payload);
    if (!message) return;
    // The command bar's window comes and goes with the bar (command-bar.js, mode 'window'): not kept for later windows.
    if (message.topic !== 'bar') _shellCache.set(message.topic, message.payload);
    for (const contents of _roles.contentsOf([ROLE.shell])) contents.send('shell:message', message.topic, message.payload);
    // The panels' windows draw with the theme too (step 5), and the glass's blur is Hyprland's, as Appearance sets it.
    if (message.topic === 'appearance') {
      for (const contents of _roles.contentsOf([ROLE.panel])) contents.send('shell:message', message.topic, message.payload);
      _tellBlur(message.payload.theme === 'amoled' ? 0 : message.payload.shellBlur);
      _tellBars(message.payload);
    }
    if (message.topic === 'bar' && message.payload.type === 'open') _shell?.showBar();
    else if (message.topic === 'bar' && message.payload.type === 'flash') _shell?.showBar({ focus: false });
    else if (message.topic === 'bar' && message.payload.type === 'close') _shell?.hideBar(message.payload.focus);
    return;
  }
  const message = checkMessage(TO_DESKTOP, topic, payload);
  if (!message) return;
  // A panel shown in the desktop window brings it to the front; nothing else
  // does (Settings and the apps with windows of their own come forward
  // themselves, over the other apps: 12 Oct, raising the desktop window,
  // which covers the screen, hid them all).
  if (RAISES_DESKTOP.includes(message.topic)) _shell?.raiseDesktop();
  for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('shell:message', message.topic, message.payload);
});
// Alt+Tab (switcher.cjs): Hyprland's binds say each step (atmos-control);
// the switcher's window says which entry was clicked. While either is open,
// Esc, Enter and the arrows come from Hyprland's binds too, wherever the
// keyboard is (hyprland.lua atmosSwitcher.keys).
let _switcher = null;
let _taskView = null;
let _taskViewOpenedAt = 0;
let _lateCommitAt = 0;
let _switcherClosedAt = 0;
const _ARROWS = { 'switcher-left': 'ArrowLeft', 'switcher-right': 'ArrowRight', 'switcher-up': 'ArrowUp', 'switcher-down': 'ArrowDown' };
// Task View's keys are its window's (it knows the rows of tiles): said to its page.
const _taskViewKey = key => { for (const contents of _roles.contentsOf([ROLE.shell])) contents.send('shell:message', 'switcher', { type: 'key', key }); };
function _switcherCommand(command) {
  if (!_switcher) return;
  if (command === 'taskview') {
    // Said twice in a moment (a mouse button's press and release): once. The key again later closes it.
    if (_taskView.isOpen() && Date.now() - _taskViewOpenedAt < 400) return;
    _switcher.cancel();
    if (_taskView.toggle()) _taskViewOpenedAt = Date.now();
    return;
  }
  if (command === 'taskview-close') { _taskView.cancel(); return; }
  if (_taskView.isOpen() && command !== 'switcher-next' && command !== 'switcher-previous') {
    if (command === 'switcher-cancel') _taskView.cancel();
    else if (command === 'switcher-commit') _taskViewKey('Enter');
    else if (_ARROWS[command]) _taskViewKey(_ARROWS[command]);
    return;
  }
  // Alt+Tab while Task View is open: Task View goes first.
  if (command === 'switcher-next' || command === 'switcher-previous') {
    _taskView.cancel();
    if (command === 'switcher-next') _switcher.next(); else _switcher.previous();
    // Alt came up before the step was heard (each is said by a program of
    // its own, and the two can cross): the quick Alt+Tab chooses as it should.
    if (Date.now() - _lateCommitAt < 300) { _lateCommitAt = 0; _switcher.commit(); }
    return;
  }
  const open = !!_switcher.state();
  // Closed: a commit that crossed its step (above), unless it's the second word for one just chosen (Alt up seen twice).
  if (command === 'switcher-commit') { if (open) _switcher.commit(); else if (Date.now() - _switcherClosedAt > 500) _lateCommitAt = Date.now(); }
  else if (command === 'switcher-cancel') _switcher.cancel();
  else if (open && (command === 'switcher-left' || command === 'switcher-up')) _switcher.previous();
  else if (open && (command === 'switcher-right' || command === 'switcher-down')) _switcher.next();
}
_page.handle('switcher:pick', [ROLE.shell], (_event, index) => ((_taskView?.isOpen() ? _taskView.pick(Number(index)) : _switcher?.pick(Number(index))) ? true : null));
// Task View let go from its window (Esc, a click beside the tiles, the keyboard taken elsewhere).
_page.handle('switcher:cancel', [ROLE.shell], () => { _taskView?.cancel(); return true; });
// Alt+` in Atmos's own window (task-view.js), with the shell's windows: Alt+Tab's
// switcher, held (on, or back with Shift), and Alt coming up there chooses.
_page.handle('switcher:hold', [ROLE.desktop, ROLE.panel, ROLE.shell], (_event, back) => {
  if (!_switcher) return null;
  _taskView.cancel();
  return (back === true ? _switcher.previous() : _switcher.next()) ? true : null;
});
_page.handle('switcher:release', [ROLE.desktop, ROLE.panel, ROLE.shell], () => (_switcher?.commit() ? true : null));
// Each shell window the size of what it draws (Hyprland blurs a window's
// whole rectangle): its page says, the window follows.
const _drawnSize = value => Number.isFinite(value) && value > 0 && value < 100000;
// The command bar's window lost the keyboard as it opened: given it back (bar.js; shell-host.cjs refocusBar).
_page.handle('bar:refocus', [ROLE.shell], () => _shell?.refocusBar() ?? false);
_page.handle('bar:size', [ROLE.shell], (_event, height) => (_drawnSize(height) ? _shell?.barSize(height) ?? null : null));
_page.handle('switcher:size', [ROLE.shell], (_event, size) => (_drawnSize(size?.width) && _drawnSize(size?.height) ? _shell?.switcherResize(size) ?? null : null));
// A taskbar flyout (the volume, the calendar, an app's windows): its own
// window, the size of what it draws, above the taskbar's button, with the
// keyboard while it's open. The taskbar asks; the flyout's page draws it.
const _toShell = (topic, payload) => { for (const contents of _roles.contentsOf([ROLE.shell])) contents.send('shell:message', topic, payload); };
_page.handle('flyout:open', [ROLE.shell], (_event, request) => {
  const flyout = checkFlyout(request);
  if (!flyout || !_shell) return null;
  // An app's menu: what it says is the main process's own.
  if (flyout.kind === 'app') {
    const found = _panelWindows?.apps().find(item => item.id === flyout.data.id);
    if (!found) return null;
    flyout.data = { id: found.id, label: found.label, hidden: found.hidden, closes: found.closes, community: found.community === true };
  }
  _clipboardShown = false;
  _toShell('flyout', { type: 'show', kind: flyout.kind, data: flyout.data });
  return _shell.showFlyout(flyout);
});
// Step 8: an Atmos window's snap layouts, just below its maximise button
// while the pointer rests there (`button`: its place in the window; null as
// the pointer leaves it). Shown for the window the button is in, as the
// window model has it; a zone chosen there snaps that window (hyprland.lua
// atmosSnap), never one the page names.
const _buttonRect = box => (box && [box.x, box.y, box.width, box.height].every(n => Number.isFinite(n) && Math.abs(n) <= 100000) && box.width > 0 && box.height > 0 ? box : null);
function _snapLayouts(window, button) {
  if (!_shell || !window?.address) return false;
  const box = _buttonRect(button);
  if (!box || !Array.isArray(window.at)) return _shell.snapLayoutsPointer('button', false);
  return _showSnapLayouts(window.address, { x: window.at[0] + box.x + box.width / 2, y: window.at[1] + box.y + box.height });
}
function _showSnapLayouts(address, anchor) {
  const showing = _shell.state().flyout;
  if (showing.shown && showing.kind === 'snap' && showing.snapFor === address) return _shell.snapLayoutsPointer('button', true);
  _clipboardShown = false;
  _toShell('flyout', { type: 'show', kind: 'snap', data: { layouts: SNAP_LAYOUTS } });
  return _shell.showSnapLayouts({ address, anchor });
}
// The same for an app's window, its title bar Atmos's (linux/atmos-bars, through the control channel):
// only a native window the window model has, the point on its screen (layout points) where the plugin says.
function _snapLayoutsOfApp({ address, at, leave }) {
  if (!_shell || !_windows) return false;
  const window = _windows.list().find(item => item.address === address);
  if (!window || window.kind !== 'native') return false;
  if (leave) return _shell.snapLayoutsPointer('button', false);
  return _showSnapLayouts(address, at);
}
_page.handle('panel-window:snap-layouts', [ROLE.panel], (event, button) => _snapLayouts(_panelWindows?.windowFor(event), button));
_page.handle('surface-window:snap-layouts', [ROLE.desktop], (_event, kind, button) => (kind === 'settings' ? _snapLayouts(_panelWindows?.windowOfId(_SETTINGS_WINDOW), button) : false));
// A taskbar flyout's window lost the keyboard as it opened: given it back (flyout.js; shell-host.cjs refocusFlyout).
_page.handle('flyout:refocus', [ROLE.shell], () => _shell?.refocusFlyout() ?? false);
_page.handle('flyout:snap-pointer', [ROLE.shell], (_event, inside) => _shell?.snapLayoutsPointer('flyout', inside === true) ?? false);
_page.handle('flyout:snap', [ROLE.shell], (_event, zone) => {
  const chosen = _shell?.chooseSnap(typeof zone === 'string' ? zone : '');
  if (!chosen) return false;
  _toShell('flyout', { type: 'hide' });
  void _runProgram('/usr/bin/hyprctl', ['eval', hyprLua.snapWindow(chosen.address, chosen.zone)]).catch(() => {});
  return true;
});
_page.handle('flyout:size', [ROLE.shell], (_event, size) => (_drawnSize(size?.width) && _drawnSize(size?.height) ? _shell?.flyoutSize(size) ?? null : null));
_page.handle('flyout:close', [ROLE.shell], (_event, focus) => {
  _clipboardShown = false;
  _toShell('flyout', { type: 'hide' });
  return _shell?.hideFlyout(focus === 'none' ? 'none' : 'back') ?? null;
});

// Clipboard history (Super+V, as Windows'; clipboard-history.cjs): the last
// 25 copies, text and pictures, in this process's memory only, for a day;
// pinned ones in clipboard.json, yours alone, sealed with safeStorage (with
// no keyring, until Atmos quits); a password manager's secrets never. Drawn
// in the flyout's window above the taskbar's right end, with the keyboard
// (js/shell/flyout.js, kind 'clipboard'), sent again as it changes. One
// chosen goes on the clipboard, the keyboard back to the window that had
// it, and Hyprland pastes it there (Ctrl+V; Ctrl+Shift+V in a terminal).
let _clipboard = null;
let _clipboardPictures = null;
let _clipboardShown = false;
const _PASTE_DELAY_MS = 120; // the keyboard back in that window before the keys reach it
function _clipboardHistory() {
  _clipboard ??= createClipboardHistory({
    spawn: require('child_process').spawn,
    file: path.join(app.getPath('userData'), 'clipboard.json'),
    storage: safeStorage,
    // A picture's thumbnail (480 wide at most), decoded out of this process: a sandboxed page of its own.
    thumbnail: (bytes, type) => (_clipboardPictures ??= createPictureDecoder({ session, WebContentsView, nativeImage })).thumbnail(bytes, type),
    onChange: () => { if (_clipboardShown) _toShell('flyout', { type: 'clipboard', data: _clipboard.view() }); },
    warn: message => console.warn(message),
  });
  return _clipboard;
}
function _closeClipboard(focus) {
  _clipboardShown = false;
  _toShell('flyout', { type: 'hide' });
  _shell?.hideFlyout(focus);
}
function _toggleClipboard() {
  if (!_shell) return;
  const { flyout, screen } = _shell.state();
  if (_clipboardShown && flyout.shown) { _closeClipboard('back'); return; }
  if (!screen) return;
  _clipboardShown = true;
  _toShell('flyout', { type: 'show', kind: 'clipboard', data: _clipboardHistory().view() });
  _shell.showFlyout({ anchor: screen.width - 8, align: 'right' });
}
/** Where a chosen item is pasted: the window that had the keyboard before the flyout, unless it's one of the shell's own. */
function _pasteTarget(address) {
  const window = address && _windows?.list().find(item => item.address === address);
  if (!window) return null;
  if (window.kind === 'atmos' && Object.values(SHELL_TITLES).includes(window.title)) return null;
  const keys = pasteKeys(window);
  return keys ? { address: window.address, keys } : null;
}
_page.handle('clipboard:paste', [ROLE.shell], async (_event, id) => {
  if (!_clipboardShown || !_shell || !_clipboard) return false;
  const target = _pasteTarget(_shell.state().flyout.previous);
  if (!await _clipboard.write(typeof id === 'string' ? id : '')) return false;
  _closeClipboard('back');
  if (target) setTimeout(() => { void _runProgram('/usr/bin/hyprctl', ['eval', hyprLua.paste(target.address, target.keys)]); }, _PASTE_DELAY_MS);
  return true;
});
// Text an extension copies just after you ran one of its commands (the command bar's Enter, a media
// key): the page that hosts its frame asks, having checked the command was just run (extension-bridge.js
// commandCopyAllowed). Atmos's own pages only (a frame never reaches ipc); text only, at most 1 MB.
_page.handle('clipboard:command-copy', [ROLE.desktop, ROLE.background, ROLE.panel], (_event, text) => {
  if (typeof text !== 'string' || text.length > 1024 * 1024) return false;
  clipboard.writeText(text);
  return true;
});
_page.handle('clipboard:pin', [ROLE.shell], (_event, id, on) => _clipboard?.pin(typeof id === 'string' ? id : '', on === true) ?? false);
_page.handle('clipboard:remove', [ROLE.shell], (_event, id) => _clipboard?.remove(typeof id === 'string' ? id : '') ?? false);
_page.handle('clipboard:clear', [ROLE.shell, ROLE.desktop], () => _clipboard?.clear() ?? false);
// On or off: the flyout's Turn on, Settings → Display's switch (off forgets the history, keeps the pinned).
_page.handle('clipboard:set-on', [ROLE.shell, ROLE.desktop], (_event, on) => ({ ok: true, on: _clipboardHistory().setOn(on === true) }));
_page.handle('clipboard:state', [ROLE.desktop], () => ({ available: !!_shell, on: _clipboardHistory().isOn(), count: _clipboard?.count() ?? 0 }));
// The command bar's window, done showing what a command did (a flash): away, the keyboard left where it is.
_page.handle('bar:hide', [ROLE.shell], () => _shell?.hideBar('none') ?? null);
// A shell window as it starts: what the desktop last said.
_page.handle('shell:state', [ROLE.shell, ROLE.panel], event => (_roles.of(event)?.role === ROLE.panel
  ? { appearance: _shellCache.get('appearance') ?? null }
  : Object.fromEntries(_shellCache)));
// The taskbar, for an app's window (panel-window-host.cjs; step 6): one
// running in the background shown again; quit (its window ends, whatever
// closing does); what closing its window does, hide or quit.
_page.handle('app-window:show', [ROLE.shell], (_event, id) => (typeof id === 'string' && _panelWindows?.isOpen(id) ? _panelWindows.open(id) : false));
_page.handle('app-window:quit', [ROLE.shell], (_event, id) => (typeof id === 'string' && _panelWindows ? _panelWindows.quit(id) : false));
_page.handle('app-window:closes', [ROLE.shell], (_event, id, value) => (typeof id === 'string' && _panelWindows ? _panelWindows.setCloseChoice(id, value === 'hide' ? 'hide' : 'quit') : false));
// A click on a native window's taskbar entry: focus, minimise, put back.
_page.handle('windows:click', [ROLE.shell], (_event, address) => _shell?.taskbarClick(typeof address === 'string' ? address : '') ?? null);
// A middle click on an app's taskbar entry: its window asked to close (an app's or a panel's only).
_page.handle('windows:close', [ROLE.shell], (_event, address) => _shell?.closeApp(typeof address === 'string' ? address : '') ?? false);
// The taskbar: the pointer at its edge (auto-hide), a popover's height.
_page.handle('taskbar:place', [ROLE.shell], (_event, patch) => _shell?.taskbar({
  ...(typeof patch?.revealed === 'boolean' ? { revealed: patch.revealed } : {}),
  ...(Number.isFinite(patch?.grow) ? { grow: patch.grow } : {}),
}) ?? null);

// ── The background window and the relay (frame-relay.cjs) ─────────────────────
// In the Atmos session with the shell's windows, a hidden window holds the
// boot frames and the hubs (4a makes it and
// the relay; nothing has moved into it yet, so it speaks for no extension).
// What one window's frames ask of another goes through the relay: only its
// kinds, a caller the sending window may speak for, to the window holding
// the target, the reply from that window only.
let _background = null;
let _backgroundQuitting = false;
// Which extensions' boot frames the background window holds (4c): in the
// Atmos session with the shell's windows, the official ones Core lists (6c:
// Audio Player's engine too, playing through the background window's own
// Audio service), and a community one unless it plays through the Audio
// service: its widgets in the desktop window follow its channel there
// (atmos.audio.state), which they couldn't from another window. Wallpaper
// and Now Playing reach the other windows as plain data (6b, 6c). A
// community extension can't use background(). Decided once, at start: one
// approved later runs in the desktop window until the next start.
const _BACKGROUND_OFFICIAL = new Set(['service:location', 'service:now-playing', 'plugin:finance', 'plugin:audio-player']);
const _DESKTOP_ONLY_SERVICES = ['service:audio'];
let _backgroundRefs = null;
function _bootFrameHome(entry) {
  if (!_shellMode) return 'desktop';
  const ref = refOf(entry);
  if (entry.tier !== 'third-party') return _BACKGROUND_OFFICIAL.has(ref) && _windowReady(entry) ? 'background' : 'desktop';
  const invokes = _trust?.get(entry)?.permissions.invokes || [];
  return invokes.some(target => _DESKTOP_ONLY_SERVICES.includes(target)) ? 'desktop' : 'background';
}
function _backgroundExtensions() {
  if (!_shellMode || !_trust) return [];
  if (_backgroundRefs) return _backgroundRefs;
  _backgroundRefs = _framedEntries().filter(entry => {
    if (_bootFrameHome(entry) !== 'background') return false;
    try { return frames.describeContributions(entry, _walkRelativeFiles(entry.path)).some(item => item.surface === 'boot'); }
    catch { return false; }
  }).map(entry => refOf(entry));
  return _backgroundRefs;
}
/** The apps whose boot frames their own windows hold (step 6: Atmos Browser's), in the Atmos session with the shell's windows. */
function _appExtensions() {
  if (!_panelWindows) return [];
  return [..._panelWindowSpecs().values()].filter(spec => spec.resident && spec.ref).map(spec => spec.ref);
}
// The desktop window asks which boot frames are another window's (it starts the others).
_page.handle('frames:elsewhere', [ROLE.desktop], () => [..._backgroundExtensions(), ..._appExtensions()]);

function _startBackgroundHost() {
  if (!_shellMode || _background) return;
  const win = new BrowserWindow({
    show: false, width: 800, height: 600, title: 'Atmos Background', skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false,
      webviewTag: false, spellcheck: false, backgroundThrottling: false, defaultFontFamily: _fontDefaults,
    },
  });
  // It speaks for the extensions whose boot frames it holds, and no other.
  _roles.assign(win.webContents, { role: ROLE.background, extensions: _backgroundExtensions() });
  win.on('page-title-updated', event => event.preventDefault());
  // What its page and boot frames say, in the session's log (atmos-run).
  win.webContents.on('console-message', (...args) => {
    const details = args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : null;
    console.log('[background]', details ? details.message : args[2]);
  });
  void win.loadURL('atmos-app://local/background.html');
  _background = win;
  const contents = win.webContents;
  win.on('closed', () => {
    _relay.windowGone(contents);
    if (_background === win) _background = null;
    // Gone (a crash): another in a moment.
    if (!_backgroundQuitting) setTimeout(_startBackgroundHost, 1000);
  });
}
app.on('will-quit', () => { _backgroundQuitting = true; });
/**
 * Once a window's page has loaded (its listeners are there): what's sent
 * before then waits. Its own page only: a frame in it still loading (a panel
 * just shown) is no reason to wait, and no load of the page would end it.
 */
function _whenLoaded(contents, send) {
  if (!contents.isLoadingMainFrame()) { send(); return; }
  contents.once('did-finish-load', () => { if (!contents.isDestroyed()) send(); });
}
const _backgroundContents = () => (_background && !_background.isDestroyed() ? _background.webContents : null);
const _relay = createFrameRelay({
  roles: _roles,
  // Where each target lives: the Location hub in the background window
  // (4b), with the boot frames it holds (4c): their services, commands and
  // keys. Every extension's state and panel, and the other hubs, are the
  // desktop window's. A ping may name either window.
  // An app's own window (step 6: Atmos Browser's) holds its boot frame: its
  // services, commands and keys go there.
  homeOf: (target, kind) => {
    const desktop = _roles.contentsOf([ROLE.desktop])[0] || null;
    if (target === 'window:background' || target === 'hub:location' || target === 'hub:now-playing') return _backgroundContents();
    if (target === 'window:desktop' || kind === 'state' || kind === 'panel' || kind === 'hub') return desktop;
    if (_appExtensions().includes(target)) return _panelWindows?.contentsFor(target) ?? null;
    return _backgroundExtensions().includes(target) ? _backgroundContents() : desktop;
  },
  send: (contents, message, how = 'request') => _whenLoaded(contents, () => contents.send(how === 'push' ? 'frames:push' : 'frames:relay', message)),
  // The windows that hold extension frames.
  pushTargets: () => _roles.contentsOf([ROLE.desktop, ROLE.background, ROLE.panel]),
  // A hub op that needs a service (Now Playing, Wallpaper, Location's
  // reads), and a hub's value (Location's): only for an extension that
  // declares it.
  mayUse: (ref, service) => {
    const entry = _framedEntries().find(item => refOf(item) === ref);
    if (!entry) return false;
    const invokes = _trust?.get(entry)?.permissions.invokes || entry.manifest?.permissions?.invokes || [];
    return invokes.includes(service);
  },
  // A method another extension exposed: running, declared and shared with it, as its bridge checks.
  authorizeCall: (ref, target, method) => _invokes.authorizeCall(ref, target, method),
  // What Atmos's page saved before the extension had state of its own: an
  // official one's, for the namespaces it declares, as its bridge checks.
  mayReadLegacy: (ref, namespace) => {
    const entry = _framedEntries().find(item => refOf(item) === ref);
    const declared = entry?.manifest?.legacyStorage?.state;
    return !!entry && entry.tier !== 'third-party' && Array.isArray(declared) && declared.includes(namespace);
  },
  // Who it is, as Now Playing shows it.
  callerInfo: ref => {
    const entry = _framedEntries().find(item => refOf(item) === ref);
    if (!entry) return null;
    const declared = entry.manifest?.displayName;
    const name = typeof declared === 'string' && declared.trim() ? declared.trim().slice(0, 80) : String(entry.id).split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
    return { name, community: entry.tier === 'third-party' };
  },
});
_page.handle('frames:relay', [ROLE.desktop, ROLE.background, ROLE.panel], (event, message) => _relay.request(event, message));
_page.on('frames:relay-reply', [ROLE.desktop, ROLE.background, ROLE.panel], (event, message) => { _relay.reply(event, message); });
// Each topic says which roles may push it (frame-relay.cjs PUSH_TOPICS).
_page.on('frames:push', [ROLE.desktop, ROLE.background, ROLE.panel], (event, message) => { _relay.push(event, message); });

// ── Apps (desktop-entries.cjs) ────────────────────────────────────────────────
// The installed apps, for the command bar: typed by name, started by Core
// only (no extension reaches these). On Hyprland, Hyprland starts them
// (gtk-launch, hypr.cjs launchApp): Hyprland's child, so it outlives Atmos,
// placed by its rules (floating; a game on workspace 3). Elsewhere on Linux, a
// detached gtk-launch.
let _apps = null;
const _appCatalog = () => (_apps ??= createAppCatalog());
_page.handle('apps:list', [ROLE.desktop], () => (process.platform === 'linux' ? _appCatalog().list() : []));
_page.handle('apps:launch', [ROLE.desktop], async (_event, id) => {
  if (process.platform !== 'linux') return { ok: false, error: 'Apps are started from here on Linux only' };
  if (!_appCatalog().has(id)) return { ok: false, error: 'That app isn\u2019t installed' };
  if (process.env.HYPRLAND_INSTANCE_SIGNATURE) {
    const result = await _runProgram('/usr/bin/hyprctl', ['eval', hyprLua.launchApp(id)]);
    return result.code === 0 && result.stdout.trim() === 'ok' ? { ok: true } : { ok: false, error: result.stderr.trim() || result.stdout.trim() || 'Hyprland didn\u2019t start it' };
  }
  try {
    const { spawn } = require('child_process');
    spawn('/usr/bin/gtk-launch', [id], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

function _runProgram(file, args, { input = null } = {}) {
  return new Promise(resolve => {
    const { spawn } = require('child_process');
    let child;
    try { child = spawn(file, args, { stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] }); }
    catch (error) { resolve({ code: -1, stdout: '', stderr: error.message }); return; }
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { if (stdout.length < 1 << 22) stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { if (stderr.length < 1 << 16) stderr += chunk; });
    child.on('error', error => resolve({ code: -1, stdout, stderr: error.message }));
    child.on('close', code => resolve({ code, stdout, stderr }));
    if (input !== null) child.stdin.end(input);
  });
}

// Where each snip's time goes, and the GPU meanwhile, in the session's log (snip-timeline.cjs).
let _snipTimeline = null;
function _timeline() {
  _snipTimeline ??= createSnipTimeline({ spawn: require('child_process').spawn, gpuTool: fs.existsSync('/usr/bin/nvidia-smi') ? '/usr/bin/nvidia-smi' : null });
  return _snipTimeline;
}
// The snipping tool's overlay (the shell's "Atmos Snip" window, js/shell/snip.js): the frozen frame sent to it,
// shown once it says it's drawn, and the choice it sends back (in the screen's points), or none.
let _snipPick = null; // { token, resolve, timer }
let _snipToken = 0;
const _snipOverlay = {
  available: () => !!_shell?.snipReady?.(),
  pick: ({ frame, rects, mode, scale }) => new Promise(resolve => {
    const contents = _shell?.snipContents?.();
    if (!contents) { resolve(null); return; }
    if (_snipPick) { clearTimeout(_snipPick.timer); _snipPick.resolve(null); }
    const token = ++_snipToken;
    // Not drawn within 4 s (its page gone): given up, nothing chosen.
    const timer = setTimeout(() => { if (_snipPick?.token === token) _snipDone(token, null); }, 4000);
    _snipPick = { token, resolve, timer, drawn: false };
    contents.send('snip:frame', { token, mode, scale, width: frame.width, height: frame.height, rgb: frame.rgb, rects });
  }),
};
function _snipDone(token, rect) {
  if (!_snipPick || _snipPick.token !== token) return false;
  const { resolve, timer } = _snipPick;
  _snipPick = null;
  clearTimeout(timer);
  _shell?.hideSnip();
  const n = value => Number(value);
  const ok = rect && typeof rect === 'object' && [rect.x, rect.y, rect.width, rect.height].every(value => Number.isFinite(n(value)) && Math.abs(n(value)) < 100000) && n(rect.width) >= 1 && n(rect.height) >= 1;
  resolve(ok ? { x: n(rect.x), y: n(rect.y), width: n(rect.width), height: n(rect.height) } : null);
  return true;
}
_page.handle('snip:drawn', [ROLE.shell], (_event, token) => {
  if (!_snipPick || _snipPick.token !== token || _snipPick.drawn) return false;
  _snipPick.drawn = true;
  clearTimeout(_snipPick.timer);
  _timeline().mark('overlay drawn');
  _shell?.showSnip();
  _timeline().mark('overlay shown');
  return true;
});
_page.handle('snip:pick', [ROLE.shell], (_event, token, rect) => _snipDone(token, rect));
/** grim's capture of the whole screen as raw pixels (PPM): { width, height, rgb }, or null. */
function _grabScreen() {
  return new Promise(resolve => {
    const { spawn } = require('child_process');
    let child;
    try { child = spawn('/usr/bin/grim', ['-t', 'ppm', '-'], { stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch { resolve(null); return; }
    const parts = [];
    let size = 0;
    child.stdout.on('data', chunk => { size += chunk.length; if (size <= 256 * 1024 * 1024) parts.push(chunk); });
    child.on('error', () => resolve(null));
    child.on('close', code => resolve(code === 0 ? parsePpm(Buffer.concat(parts)) : null));
  });
}
/** A part of a frame (its own pixels) as PNG: RGB to the BGRA Electron draws from, then encoded. */
function _encodeCrop(frame, { x, y, width, height }) {
  const out = Buffer.allocUnsafe(width * height * 4);
  const rgb = frame.rgb;
  for (let row = 0; row < height; row++) {
    let from = ((y + row) * frame.width + x) * 3;
    let to = row * width * 4;
    for (let col = 0; col < width; col++) {
      out[to] = rgb[from + 2]; out[to + 1] = rgb[from + 1]; out[to + 2] = rgb[from]; out[to + 3] = 255;
      from += 3; to += 4;
    }
  }
  return nativeImage.createFromBitmap(out, { width, height }).toPNG();
}

function _screenshotter() {
  if (_snip) return _snip;
  const { spawn } = require('child_process');
  _snip = createSnip({
    mark: label => _timeline().mark(label),
    // The session's own overlay: one capture, raw, chosen from on Atmos's window.
    grab: _grabScreen,
    overlay: _snipOverlay,
    encodeCrop: _encodeCrop,
    write: (file, bytes) => fs.writeFileSync(file, bytes),
    home: app.getPath('home'),
    hyprland: !!process.env.HYPRLAND_INSTANCE_SIGNATURE,
    run: _runProgram,
    // Hyprland paints software cursors into the screen: hidden for a capture.
    cursor: visible => _runProgram('/usr/bin/hyprctl', ['eval', hyprLua.cursorVisible(visible === true)]),
    exists: file => fs.existsSync(file),
    mkdir: dir => fs.mkdirSync(dir, { recursive: true }),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    start: (file, args) => {
      const child = spawn(file, args, { stdio: 'ignore' });
      child.on('error', () => {});
      return { stop: () => { try { child.kill(); } catch { /* gone */ } } };
    },
    // wl-copy stays behind to hand the picture over; its first process ends once it has it.
    copy: file => new Promise((resolve, reject) => {
      const input = fs.openSync(file, 'r');
      const child = spawn('/usr/bin/wl-copy', ['-t', 'image/png'], { stdio: [input, 'ignore', 'ignore'] });
      child.on('error', reject);
      child.on('exit', code => { fs.closeSync(input); code === 0 ? resolve() : reject(new Error(`wl-copy ${code}`)); });
    }),
  });
  return _snip;
}

/** Take one (region, window or screen) and tell the page: a toast with its thumbnail. */
async function _takeScreenshot(win, mode, { cursorHidden = false } = {}) {
  const send = (...args) => { if (!win.isDestroyed()) win.webContents.send(...args); };
  const timeline = _timeline();
  timeline.begin(mode);
  let outcome = 'failed';
  try {
    const result = await _screenshotter().capture(mode, { cursorHidden });
    if (result.cancelled) { outcome = 'cancelled'; return result; }
    const id = ++_screenshotId;
    _screenshots.set(id, result.file);
    if (_screenshots.size > 20) _screenshots.delete(_screenshots.keys().next().value);
    const image = nativeImage.createFromPath(result.file);
    const { width, height } = image.getSize();
    const thumbScale = Math.min(1, 360 / width, 220 / height);
    const thumb = image.resize({ width: Math.max(1, Math.round(width * thumbScale)), height: Math.max(1, Math.round(height * thumbScale)), quality: 'best' }).toDataURL();
    timeline.mark(`thumbnail made (${width}×${height} decoded)`);
    send('snip:done', { id, name: result.name, width, height, thumb });
    outcome = 'saved';
    return { ok: true, name: result.name };
  } catch (error) {
    send('snip:error', String(error?.message || error));
    return { ok: false, error: String(error?.message || error) };
  } finally {
    timeline.end(outcome);
  }
}

_page.handle('snip:run', [ROLE.desktop], (event, mode) => {
  if (!powerAvailable()) return { ok: false, error: 'Only in the Atmos session on Linux' };
  const win = BrowserWindow.fromWebContents(event.sender);
  return win ? _takeScreenshot(win, ['region', 'window', 'screen'].includes(mode) ? mode : 'region') : { ok: false };
});
// The picture itself, for Atmos's viewer (Open): only one of the last few taken.
_page.handle('snip:image', [ROLE.desktop], (_event, id) => {
  const file = _screenshots.get(Number(id));
  try { return file ? fs.readFileSync(file) : null; } catch { return null; }
});

// Settings → Display → Scale (display-scale.cjs): the whole screen's
// scale, in the Atmos session on Hyprland. Applied at once and kept for the
// next login (display.conf in Atmos's folder, read by linux/hyprland.lua).
let _displayScale = null;
function _display() {
  if (!powerAvailable() || !process.env.HYPRLAND_INSTANCE_SIGNATURE) throw new Error('The display scale is set here only in the Atmos session on Hyprland');
  _displayScale ??= createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') });
  return _displayScale;
}
_page.handle('display:get', [ROLE.desktop], async () => {
  try { return { ok: true, ...(await _display().get()) }; } catch (error) { return { ok: false, error: error.message }; }
});
// Settings → Appearance → Cursor (cursor-theme.cjs): the pointer's theme and
// size for every window, applied at once and kept for the next login
// (display.conf, which linux/hyprland.lua reads).
let _cursorTheme = null;
function _cursor() {
  if (!powerAvailable() || !process.env.HYPRLAND_INSTANCE_SIGNATURE) throw new Error('The cursor is set here only in the Atmos session on Hyprland');
  _cursorTheme ??= createCursorTheme({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') });
  return _cursorTheme;
}
_page.handle('cursor:get', [ROLE.desktop], () => {
  try { return { ok: true, ..._cursor().get() }; } catch (error) { return { ok: false, error: error.message }; }
});
_page.handle('cursor:set', [ROLE.desktop], async (_event, choice) => {
  try { return { ok: true, ...(await _cursor().set({ theme: typeof choice?.theme === 'string' ? choice.theme : undefined, size: Number.isInteger(choice?.size) ? choice.size : undefined })) }; } catch (error) { return { ok: false, error: error.message }; }
});
// Settings → Hotkeys → Keyboard (keyboard-layout.cjs): the keyboard layout
// for every keyboard, applied at once and kept for the next login
// (display.conf, which linux/atmos-session reads).
let _keyboardLayout = null;
function _keyboard() {
  if (!powerAvailable() || !process.env.HYPRLAND_INSTANCE_SIGNATURE) throw new Error('The keyboard layout is set here only in the Atmos session on Hyprland');
  _keyboardLayout ??= createKeyboardLayout({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') });
  return _keyboardLayout;
}
_page.handle('keyboard:get', [ROLE.desktop], () => {
  try { return { ok: true, ..._keyboard().get() }; } catch (error) { return { ok: false, error: error.message }; }
});
_page.handle('keyboard:set', [ROLE.desktop], async (_event, choice) => {
  try { return { ok: true, ...(await _keyboard().set({ layout: typeof choice?.layout === 'string' ? choice.layout : undefined, variant: typeof choice?.variant === 'string' ? choice.variant : '' })) }; } catch (error) { return { ok: false, error: error.message }; }
});
_page.handle('display:autohide', [ROLE.desktop], async () => {
  try { return _display().autohide(); } catch { return false; }
});
// The taskbar's own settings ({ autohide, centre }): read from display.conf
// in the session, under sway too (only applying a scale needs Hyprland).
_page.handle('display:taskbar', [ROLE.desktop, ROLE.shell], async () => {
  if (!powerAvailable()) return { autohide: false, centre: false };
  try { return createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).taskbar(); } catch { return { autohide: false, centre: false }; }
});
_page.handle('display:set-centre', [ROLE.desktop], async (_event, on) => {
  if (!powerAvailable()) return { ok: false, error: 'Only in the Atmos session on Linux' };
  try {
    const done = { ok: true, ...createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).setCentre(on === true) };
    // The shell's taskbar window, if there is one, centres too.
    for (const contents of _roles.contentsOf([ROLE.shell])) contents.send('shell:message', 'taskbar-settings', { centre: on === true });
    return done;
  } catch (error) { return { ok: false, error: error.message }; }
});
// The shell's windows on or off (Settings → Display): taken up as Atmos next starts.
_page.handle('display:set-shell-windows', [ROLE.desktop], async (_event, on) => {
  if (!powerAvailable()) return { ok: false, error: 'Only in the Atmos session on Linux' };
  // On again: a try again too, if they gave way this login (shell-guard.cjs).
  if (on === true) _shellGuard.clear();
  try { return { ok: true, running: _shellMode, ...createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).setShellWindows(on === true) }; } catch (error) { return { ok: false, error: error.message }; }
});
_page.handle('display:set-autohide', [ROLE.desktop], async (_event, on) => {
  _shell?.setAutohide(on === true);
  try { const done = { ok: true, ...(await _display().setAutohide(on === true, { sidebar: _sidebarKept })) }; _tellWorkArea(); return done; } catch (error) { return { ok: false, error: error.message }; }
});

// ── Glass windows, measured (atmos-control measure-glass; glass-measure.cjs) ─
// Only when you run it. (ATMOS_MEASURE_SECONDS: a shorter run, for the e2e test.)
const _MEASURE_SECONDS = Number(process.env.ATMOS_MEASURE_SECONDS) > 0 ? Number(process.env.ATMOS_MEASURE_SECONDS) : 30;
let _glassMeasure = null;
async function _measureGlass() {
  const screen = _shell?.state().screen;
  if (!screen) return null;
  _glassMeasure ??= createGlassMeasure({
    BrowserWindow, run: _runProgram, lua: hyprLua,
    windows: () => _windows?.list() ?? [],
    reportFile: path.join(app.getPath('home'), '.local', 'state', 'atmos', 'glass-measure.json'),
    log: line => console.log(line),
  });
  const report = await _glassMeasure.measure({ screen, seconds: _MEASURE_SECONDS, baseline: Math.min(8, _MEASURE_SECONDS / 3), blur: _blurTold });
  if (!report) return null;
  for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('shell:message', 'toast', _glassMeasure.summary(report));
  return report;
}

// rev/restack: every Atmos window put right, so a stuck window state never
// needs a log-out. Hyprland's part first (maximised windows
// Atmos's way, covering windows set again, edges and Alt+Tab's keys let
// go: hyprland.lua atmosShell.rescue), then the shell's windows placed
// again with the desktop window, panel windows back on the screen, the
// kept space and work area told again, and the window you're in raised
// (on top, and taking the clicks). Resolves what was done, in words.
async function _restackWindows() {
  if (!_shell) return 'Nothing to put right: the taskbar isn\u2019t a window of its own.';
  _switcher?.cancel();
  _taskView?.cancel();
  await _runProgram('/usr/bin/hyprctl', ['eval', hyprLua.rescue()]).catch(() => null);
  await _shell.rescue();
  _sidebarTold = false;
  _keepSidebar();
  _tellWorkArea();
  const moved = _panelWindows?.rescue((rect, area) => fitOnScreen(rect, area)) ?? 0;
  const active = _windows?.active();
  if (active) await _runProgram('/usr/bin/hyprctl', ['eval', `${hyprLua.focusWindow(active)}; ${hyprLua.raiseWindow(active)}`]).catch(() => null);
  return moved ? `Atmos\u2019s windows put right (${moved} back on the screen).` : 'Atmos\u2019s windows put right.';
}
_page.handle('shell:restack', [ROLE.desktop], () => _restackWindows());

// The sidebar's width kept on its side of the screen while it's shown, as
// the taskbar's along the bottom (Hyprland's reserved area): maximised and
// snapped windows stop beside it; a fullscreen one still covers it. Said by
// the window that draws the sidebar (the desktop window's, and from step 7
// its own shell window), as it's shown, hidden, resized or moved to the
// other side; Hyprland told only on a change, a moment after the last one
// (a drag of its edge says many).
/**
 * The work area: the screen above the taskbar (all of it while it hides
 * itself) and beside the sidebar while it's shown, as Hyprland keeps it.
 * Panel windows open in it; maximised windows fill it.
 */
function _workArea() {
  const screen = _shell?.state().screen;
  let autohide = false;
  try { autohide = _display().autohide(); } catch { autohide = false; }
  const whole = screen
    ? { x: 0, y: 0, width: screen.width, height: Math.max(240, screen.height - (autohide ? 0 : TASKBAR_HEIGHT)) }
    : { x: 0, y: 0, width: 1600, height: 900 };
  const kept = _sidebarKept ? Math.min(_sidebarKept.width, whole.width - 360) : 0;
  return kept > 0 ? { ...whole, x: _sidebarKept.side === 'left' ? kept : 0, width: whole.width - kept } : whole;
}
/** Hyprland's blur, Appearance's interface blur (the glass of the taskbar and panel windows), told only on a change. */
let _blurTold = null;
/**
 * Atmos's look to the title bars it puts on apps' windows (linux/atmos-bars, a
 * Hyprland plugin): the theme's ink and surface, the interface's opacity, the
 * glass solid or the theme black, the font. Said on a change only; nothing
 * happens where the plugin isn't loaded.
 */
let _barsTold = '';
function _tellBars(appearance) {
  if (!_shellMode) return;
  let lua;
  try {
    lua = hyprLua.barStyle({ ink: appearance.tokens.ink, surface: appearance.tokens.surface, opacity: appearance.shellOpacity,
      solid: appearance.glassWindows === false, black: appearance.theme === 'amoled', font: appearance.font });
  } catch { return; }
  if (lua === _barsTold) return;
  _barsTold = lua;
  void _runProgram('/usr/bin/hyprctl', ['eval', lua]).catch(() => { _barsTold = ''; });
}
function _tellBlur(px) {
  const value = Math.max(0, Math.min(60, Math.round(Number(px) || 0)));
  if (!_shellMode || value === _blurTold) return;
  _blurTold = value;
  void _runProgram('/usr/bin/hyprctl', ['eval', hyprLua.blur(value)]).catch(() => {});
}
/**
 * Atmos's own app windows square their corners while maximised or snapped
 * (or fullscreen), as hyprland.lua squares Hyprland's (atmosMax.square):
 * each page told as that changes. Read from the window model: its place is
 * the work area's, or one of the snap zones' parts of it.
 */
const _squareSaid = new Map(); // address -> square, as last told
function _tellSquare() {
  if (!_windows || !_panelWindows) return;
  const area = _workArea();
  const parts = SNAP_ZONES.map(zone => snapRect(zone, area)).filter(Boolean);
  const near = (a, b) => Math.abs(a - b) <= 2;
  const present = new Set();
  for (const window of _windows.list()) {
    if (window.kind !== 'panel' || !window.panel || !Array.isArray(window.at) || !Array.isArray(window.size)) continue;
    present.add(window.address);
    const [x, y] = window.at, [width, height] = window.size;
    // Borderless (maximised, no title bar) or fullscreen, left another way (dragged off, Hyprland's key): its title bar back.
    const maximised = near(area.x, x) && near(area.y, y) && near(area.width, width) && near(area.height, height);
    _panelWindows.settle?.(window.panel, { maximised, fullscreen: window.fullscreen === 2 });
    const square = window.fullscreen !== 0 || parts.some(part => near(part.x, x) && near(part.y, y) && near(part.width, width) && near(part.height, height));
    // Its page draws its edge but for a maximised window (panel.css), and its corners as Hyprland's.
    const said = `${square} ${maximised}`;
    if (_squareSaid.get(window.address) === said) continue;
    const page = _panelWindows.pageOf(window.panel);
    if (!page) continue;
    _squareSaid.set(window.address, said);
    // Settings' window is the desktop page's child (7b): that page draws its corners.
    if (page.adopted) { for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('surface-window:square', window.panel === _SETTINGS_WINDOW ? 'settings' : '', square, maximised); }
    else if (!page.contents.isDestroyed()) page.contents.send('panel-window:square', square, maximised);
  }
  for (const address of _squareSaid.keys()) if (!present.has(address)) _squareSaid.delete(address);
}
/** Hyprland told the work area (maximised windows follow it). */
function _tellWorkArea() {
  if (!_shell?.state().screen) return;
  void _runProgram('/usr/bin/hyprctl', ['eval', hyprLua.workArea(_workArea())]).catch(() => {});
}
let _sidebarKept = null; // { side, width } while shown, else null
let _sidebarTold = false;
let _sidebarTimer = null;
function _keepSidebar() {
  clearTimeout(_sidebarTimer);
  _sidebarTimer = setTimeout(() => {
    let autohide = false;
    try { autohide = _display().autohide(); } catch { autohide = false; }
    void _runProgram('/usr/bin/hyprctl', ['eval', hyprLua.reserved(autohide, _sidebarKept)]).then(result => {
      if (result.code !== 0 || result.stdout.trim() !== 'ok') console.warn('[shell] Hyprland refused the sidebar\'s space:', (result.stderr || result.stdout).trim().slice(0, 160));
      _tellWorkArea();
    });
  }, 60);
}
_page.handle('shell:sidebar', [ROLE.desktop, ROLE.shell], (_event, state) => {
  if (!_shellMode || !powerAvailable()) return false;
  const width = Math.round(Number(state?.width));
  const next = state?.shown === true && Number.isFinite(width) && width > 0
    ? { side: state.side === 'left' ? 'left' : 'right', width: Math.min(SIDEBAR_MAX, width) }
    : null;
  // The first word since Atmos started is told even if hidden: an Atmos that ended left its space kept.
  // The sidebar's own window (step 7a) placed for it: on its side, or away while hidden.
  _shell?.sidebar({ shown: !!next, side: state?.side === 'left' ? 'left' : 'right', width: next?.width || null });
  if (_sidebarTold && JSON.stringify(next) === JSON.stringify(_sidebarKept)) return true;
  _sidebarTold = true;
  _sidebarKept = next;
  _keepSidebar();
  return true;
});
_page.handle('display:set', [ROLE.desktop], async (_event, percent) => {
  try { const done = { ok: true, ...(await _display().set(Number(percent))) }; void _shell?.relayout().then(_tellWorkArea); return done; } catch (error) { return { ok: false, error: error.message }; }
});

// The taskbar's tray (session-tray.cjs; taskbar-tray.js), in the Atmos
// session on Linux: the network (NetworkManager) and the volume (wpctl, as
// the volume keys). The volume's changes come as volume:changed already
// (volume-watch.cjs); the network's from `nmcli monitor`, and each minute
// for the Wi-Fi signal.
let _tray = null;
function _sessionTray() {
  if (!powerAvailable()) throw new Error('Only in the Atmos session on Linux');
  _tray ??= createSessionTray({ run: _runProgram });
  return _tray;
}
_page.handle('tray:network', [ROLE.desktop, ROLE.shell], () => _sessionTray().network().catch(() => null));
_page.handle('tray:volume', [ROLE.desktop, ROLE.shell], () => _sessionTray().volume().catch(() => null));
_page.handle('tray:set-volume', [ROLE.desktop, ROLE.shell], (_event, percent) => _sessionTray().setVolume(Number(percent)).catch(() => null));
_page.handle('tray:toggle-mute', [ROLE.desktop, ROLE.shell], () => _sessionTray().toggleMute().catch(() => null));
// The outputs to play through (speakers, headphones…: pactl), and one chosen: only one listed, checked again there.
_page.handle('tray:outputs', [ROLE.desktop, ROLE.shell], () => _sessionTray().outputs().catch(() => []));
_page.handle('tray:set-output', [ROLE.desktop, ROLE.shell], (_event, choice) => {
  const sink = typeof choice?.sink === 'string' && choice.sink.length <= 200 ? choice.sink : null;
  const port = choice?.port == null ? null : typeof choice.port === 'string' && choice.port.length <= 200 ? choice.port : undefined;
  if (!sink || port === undefined) return null;
  return _sessionTray().setOutput({ sink, port }).catch(() => null);
});

function _watchNetwork(win) {
  if (!powerAvailable() || !fs.existsSync(NMCLI)) return;
  const { spawn } = require('child_process');
  let settle = null;
  let told = null; // what the windows were last told (they ask for it themselves as they start: tray:network)
  const tell = () => {
    settle = null;
    _sessionTray().network().then(network => {
      // The minute's check (for the Wi-Fi signal) mostly finds it the same: then nobody is told.
      const now = JSON.stringify(network ?? null);
      if (now !== told) {
        told = now;
        for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.shell])) contents.send('tray:network-changed', network);
      }
      // Up at last after a check that couldn't reach a source: checked again.
      _updateRetry.network(network?.state);
    }, () => {});
  };
  const soon = () => { if (!settle) settle = setTimeout(tell, 500); };
  let monitor = null;
  const start = () => {
    if (win.isDestroyed()) return;
    monitor = spawn(NMCLI, ['monitor'], { stdio: ['ignore', 'pipe', 'ignore'] });
    monitor.stdout.on('data', soon);
    monitor.on('error', () => {});
    monitor.on('exit', () => { monitor = null; if (!win.isDestroyed()) setTimeout(start, 5000); });
  };
  start();
  const minute = setInterval(tell, 60000);
  win.once('closed', () => { clearInterval(minute); clearTimeout(settle); monitor?.kill(); });
}

// Settings → Appearance → Font on Linux: the fonts installed, from
// fontconfig (system-fonts.cjs), asked once. Windows keeps Atmos's list.
let _systemFonts = null;
let _fontDefaults = {}; // the window's generic families (Linux: fontconfig's)
_page.handle('fonts:system', [ROLE.desktop], () => {
  if (process.platform !== 'linux') return { defaultSans: null, fonts: [] };
  _systemFonts ??= listSystemFonts(_runProgram).catch(() => ({ defaultSans: null, fonts: [] }));
  return _systemFonts;
});

// System notifications for framed extensions, which can't use the
// Notification API themselves. The bridge in the page has checked the
// extension declares "notifications"; this checks again against its trust
// record. A click brings Atmos forward and tells the extension's frames.
const _shownNotifications = new Set(); // kept referenced until closed, so clicks arrive
// A link an extension's frame asks Atmos to open (atmos-sdk.js routes link
// clicks and window.open here; community frames can't open windows
// themselves). Official ones open; a community one opens after a click in
// its own frame, and otherwise asks (extension-links.cjs, the A5 fix).
const _linkQuestions = new Set();  // "kind:id" with a question up
const _linksBlocked = new Set();   // "kind:id" blocked until Atmos restarts
// Where the Atmos window last had a mouse button pressed, and how long ago:
// what Now Playing asks before it lets a community extension's start count
// as one you made (extension-frame-host.js _usedJustNow). From Chromium's
// own input, so no frame can make one up.
_page.handle('atmos:last-click', [ROLE.desktop], () => {
  // Atmos's window's, or one of its page's own child windows' (the sidebar's: step 7), the later.
  const press = _web.atmosPointerDown();
  const latest = _surfacePress && (!press || _surfacePress.at > press.at) ? _surfacePress : press;
  return latest ? { x: latest.x, y: latest.y, ago: Date.now() - latest.at, surface: latest.kind || null } : null;
});

// ── Files an extension saves (atmos.files.save, SDK 1.10) ────────────────────
// A file you name in Atmos's save dialog, for an extension that asks right
// after a click or a key in its frame (that frame has the keyboard, and its
// window had the click or key within links.CLICK_MS): never a dialog out of
// nowhere, nor from a background frame. The extension hands over the bytes
// and gets the file's name back, never where it went; what it may write is
// that one file, once, within ten minutes of your choosing it (a song takes
// a while to render), its size asked about before any bytes cross
// (extension-saves.cjs).
// Each window's own clock (input-clocks.cjs): also what lets a community
// link open without asking, and a panel's window go full screen
// (_panelWindows' actedJustNow).
const { followInput, actedWithin, askingWindow } = require('./js/core/input-clocks.cjs');
const _windowActedAt = new Map(); // webContents id -> when it last had a click, key or tap
app.on('browser-window-created', (_event, win) => followInput(win.webContents, _windowActedAt));
/** The window whose clicks and keys count for a frame asking: its own (the page says which of its child windows it's in). */
const _askingWindow = (event, surface) => askingWindow(event.sender, { surface, desktop: _roles.of(event)?.role === ROLE.desktop, children: _surfaceWindows });
const { createSaveTargets } = require('./js/core/extension-saves.cjs');
const _saveTargets = createSaveTargets(); // the files chosen, by token, and their writes
const _saveAsking = new Set();  // refs with a save dialog open
const _SAVE_EXTENSIONS = { 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/midi': 'mid', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'video/webm': 'webm', 'application/json': 'json', 'text/plain': 'txt', 'text/csv': 'csv', 'text/markdown': 'md', 'application/pdf': 'pdf', 'application/zip': 'zip' };

/** A file name an extension suggests, made safe to offer: no folders or odd characters, its type's extension added. */
function _saveName(name, type) {
  let base = String(name ?? '').replace(/[\u0000-\u001f\u007f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[.\s]+/, '').slice(0, 120).trim();
  if (!base) base = 'Untitled';
  const extension = _SAVE_EXTENSIONS[String(type || '').toLowerCase()];
  if (extension && !new RegExp(`\\.${extension}$`, 'i').test(base)) base += `.${extension}`;
  return base;
}
/** Where the save dialog opens: Music for audio, Pictures for images, Videos for video, else Downloads. */
function _saveFolder(type) {
  const kind = String(type || '').split('/')[0];
  const name = kind === 'audio' ? 'music' : kind === 'image' ? 'pictures' : kind === 'video' ? 'videos' : 'downloads';
  for (const candidate of [name, 'downloads', 'home']) {
    try { const dir = app.getPath(candidate); if (dir && fs.existsSync(dir)) return dir; } catch { /* not on this system */ }
  }
  return app.getPath('home');
}

// Not the background window: its frames have no clicks of their own (a save from one would take a permission).
_page.handle('extensions:save-file', [ROLE.desktop, ROLE.panel], async (event, kind, id, options, info) => {
  if (!_isAppUrl(event.senderFrame?.url) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
  _mustActFor(event, `${kind}:${id}`);
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  if (!entry || !_isActive(entry)) return { refused: 'it isn\u2019t running' };
  const ref = refOf(entry);
  if (!(info?.focused === true && actedWithin(_windowActedAt, _askingWindow(event, info?.surface), links.CLICK_MS))) {
    return { refused: 'atmos.files.save() needs a click or a key in your frame just before' };
  }
  if (_saveAsking.has(ref)) return { refused: 'a save dialog of yours is open already' };
  const type = typeof options?.type === 'string' ? options.type.slice(0, 100) : '';
  const name = _saveName(options?.name, type);
  const extension = name.includes('.') ? name.split('.').pop() : '';
  const shown = String(entry.manifest?.displayName || entry.id).replace(/[\u0000-\u001f]/g, '').slice(0, 60);
  const win = BrowserWindow.fromWebContents(event.sender);
  const dialogOptions = {
    title: `Save a file from ${shown}`, buttonLabel: 'Save', defaultPath: path.join(_saveFolder(type), name),
    properties: ['createDirectory', 'showOverwriteConfirmation'],
    ...(extension ? { filters: [{ name: extension.toUpperCase(), extensions: [extension] }, { name: 'All files', extensions: ['*'] }] } : {}),
  };
  _saveAsking.add(ref);
  try {
    const { canceled, filePath } = win && !win.isDestroyed() ? await dialog.showSaveDialog(win, dialogOptions) : await dialog.showSaveDialog(dialogOptions);
    if (canceled || !filePath) return null;
    return { token: _saveTargets.add(ref, filePath), name: path.basename(filePath) };
  } finally {
    _saveAsking.delete(ref);
  }
});
_page.handle('extensions:write-file', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, token, data) => {
  if (!_isAppUrl(event.senderFrame?.url) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
  _mustActFor(event, `${kind}:${id}`);
  const ref = `${kind}:${id}`;
  // First its size (a number), before the page reads the frame's Blob: the
  // token must be this extension's and fresh, the size within the cap, and
  // the answer waits for its write in flight. Then the bytes, that many, once.
  if (typeof data === 'number') return _saveTargets.ready(ref, token, data);
  const target = _saveTargets.take(ref, token, data);
  if (target.refused) return target;
  // Whole or not at all: written beside it, then put in its place.
  const part = `${target.path}.${require('crypto').randomBytes(4).toString('hex')}.part`;
  try {
    await fs.promises.writeFile(part, data);
    await fs.promises.rename(part, target.path);
  } catch (error) {
    await fs.promises.rm(part, { force: true }).catch(() => {});
    return { refused: `it couldn\u2019t be written (${error.code || error.message})` };
  } finally {
    target.release();
  }
  console.log(`[extensions] ${ref} saved ${path.basename(target.path)} (${data.byteLength} bytes)`);
  return { name: path.basename(target.path) };
});

_page.handle('extensions:open-link', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, url, info) => {
  if (!_isAppUrl(event.senderFrame?.url) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
  _mustActFor(event, `${kind}:${id}`);
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  if (!entry || !_isActive(entry)) return false;
  const href = links.externalLink(url);
  if (!href) return false;
  const ref = `${entry.kind}:${entry.id}`;
  const decision = links.linkDecision({
    tier: entry.tier, focused: info?.focused === true, actedAt: _windowActedAt.get(_askingWindow(event, info?.surface)?.id) || 0, now: Date.now(),
    blocked: _linksBlocked.has(ref), asking: _linkQuestions.has(ref),
  });
  if (decision === 'open') { _openExternally(href); return true; }
  if (decision === 'refuse') return false;
  _linkQuestions.add(ref);
  try {
    const name = entry.manifest?.displayName || entry.id;
    // Asked over the desktop window when a background frame asks (its own is never shown).
    const win = _roles.of(event)?.role === ROLE.background ? _desktopWindow() : BrowserWindow.fromWebContents(event.sender);
    const question = {
      type: 'question', buttons: ['Open', "Don't open"], defaultId: 1, cancelId: 1, noLink: true,
      title: 'Open link?',
      message: `${name} wants to open ${links.describeLink(href)}`,
      detail: `${href.length > 300 ? `${href.slice(0, 300)}…` : href}\n\nThis didn't come from a click in ${name}. Open it only if you expected it.`,
      checkboxLabel: `Block links from ${name} until Atmos restarts`,
    };
    const { response, checkboxChecked } = win && !win.isDestroyed() ? await dialog.showMessageBox(win, question) : await dialog.showMessageBox(question);
    if (response === 0) {
      // Your choice: it comes to the front, in Atmos Browser or the system's.
      if (!_web.openLink(href, { foreground: true })) _openExternally(href);
      return true;
    }
    if (checkboxChecked) _linksBlocked.add(ref);
    return false;
  } finally {
    _linkQuestions.delete(ref);
  }
});

_page.handle('extensions:notify', [ROLE.desktop, ROLE.background, ROLE.panel], (event, kind, id, options) => {
  if (!_isAppUrl(event.senderFrame?.url)) throw new Error('not allowed');
  _mustActFor(event, `${kind}:${id}`);
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  if (!entry || !_isActive(entry) || frames.resolveRuntime(entry) !== 'frame'
    || !(_trust.get(entry)?.permissions.browser || []).includes('notifications')) {
    throw new Error(`${kind} '${id}' may not show notifications`);
  }
  if (!Notification.isSupported()) return false;
  const title = String(options?.title ?? '').slice(0, 120);
  if (!title.trim()) throw new Error('a notification needs a title');
  const tag = String(options?.tag ?? '').slice(0, 200);
  const notification = new Notification({
    title,
    body: String(options?.body ?? '').slice(0, 500),
    silent: options?.silent === true,
  });
  const sender = event.sender;
  const fromBackground = _roles.of(event)?.role === ROLE.background;
  notification.on('click', () => {
    // A background frame's: the desktop window comes forward (the hidden one never shows), and
    // every window with the extension's frames hears it.
    const win = fromBackground ? _desktopWindow() : BrowserWindow.fromWebContents(sender);
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
    const told = fromBackground ? [..._roles.contentsOf([ROLE.desktop]), sender] : [sender];
    for (const contents of told) if (!contents.isDestroyed()) contents.send('extensions:notification-click', kind, id, tag);
  });
  const forget = () => _shownNotifications.delete(notification);
  notification.on('close', forget);
  notification.on('failed', forget);
  _shownNotifications.add(notification);
  notification.show();
  return true;
});

// atmos.fetch(): a framed extension's HTTP request, made here for it (no
// CORS, no cookies, only its declared hosts, never a local address; see
// extension-fetch.cjs). The page's bridge stamps the caller, as for invoke().
// Unpackaged, --fetch-test=<file> ({ "hosts": { "name": { "address",
// "port" } }, "ca": "<PEM>" }) points names at a local test server.
function _fetchTestOptions() {
  const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--fetch-test='));
  if (!flag) return {};
  try {
    const config = JSON.parse(fs.readFileSync(path.resolve(flag.slice('--fetch-test='.length)), 'utf8'));
    return { testHosts: config.hosts || {}, ca: typeof config.ca === 'string' ? [config.ca] : null };
  } catch (error) {
    console.warn('[extensions] --fetch-test could not be read:', error.message);
    return {};
  }
}
const _extensionFetch = createExtensionFetch({ userAgent: `Atmos/${app.getVersion()}`, ..._fetchTestOptions() });
const _fetchesInFlight = new Map(); // "caller requestId" -> AbortController

_page.handle('extensions:fetch', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, caller, requestId, request) => {
  if (!_roles.actsFor(event, caller)) return { error: { name: 'AtmosPermissionError', message: 'Not allowed' } };
  const entry = typeof caller === 'string' ? _entryOf(caller) : null;
  if (!entry || !_isActive(entry) || frames.resolveRuntime(entry) !== 'frame') {
    return { error: { name: 'AtmosPermissionError', message: `${caller} is not running` } };
  }
  const key = `${caller} ${requestId}`;
  const controller = new AbortController();
  _fetchesInFlight.set(key, controller);
  try {
    return { result: await _extensionFetch.fetch(caller, _trust.get(entry)?.permissions.network || [], request, { signal: controller.signal }) };
  } catch (error) {
    return { error: { name: error?.name || 'TypeError', message: error?.message || String(error) } };
  } finally {
    _fetchesInFlight.delete(key);
  }
});
_page.on('extensions:fetch-abort', [ROLE.desktop, ROLE.background, ROLE.panel], (event, caller, requestId) => {
  if (!_roles.actsFor(event, caller)) return;
  _fetchesInFlight.get(`${caller} ${requestId}`)?.abort();
});

_page.handle('extensions:open-root', [ROLE.desktop], async (_event, kind) => {
  if (kind === 'plugins') return shell.openPath(_installedRoot('plugins'));
  if (kind === 'services' || kind === 'service') return shell.openPath(_installedRoot('services'));
  return 'Unsupported extension kind';
});

// ── Framed extensions (atmos-ext://) ─────────────────────────────────────────
function _activeEntries() {
  return [..._catalog.list('plugins'), ..._catalog.list('services')].filter(_isActive);
}

function _framedEntries() {
  return _activeEntries().filter(entry => frames.resolveRuntime(entry) === 'frame');
}

// Which frame origins may use a library's modules or a resource provider:
// atmos-ext-protocol.cjs (createFrameAccess).
const _frameAccess = createFrameAccess({
  framedEntries: () => _framedEntries(),
  trustOf: entry => _trust.get(entry),
  findService: id => _catalog.find('services', id),
  isActive: entry => _isActive(entry),
});
function _resourceProvidersFor(entry) { return _frameAccess.resourceProvidersFor(entry); }
function _originMayUseResource(origin, provider) { return _frameAccess.originMayUseResource(origin, provider); }

function _registerAtmosExtProtocol() {
  const handler = createAtmosExtHandler({
    framedEntries: _framedEntries,
    trustOf: entry => _trust.get(entry),
    libraryService: _frameAccess.libraryService,
    libraryOriginsFor: _frameAccess.libraryOriginsFor,
    resourceProvidersFor: _frameAccess.resourceProvidersFor,
    originMayUseLibrary: _frameAccess.originMayUseLibrary,
    moveInProgress: () => _moveInProgress,
    sdkDir: path.join(__dirname, 'js', 'sdk'),
    originMoveScript: path.join(__dirname, 'js', 'core', 'extension-origin-move.js'),
  });
  protocol.handle('atmos-ext', request => handler.handle(request));
}

// ── Developer folders (--dev-extension) ─────────────────────────────────────
// A change to a file reloads the extension's frames; a changed extension.json
// is read again first (permissions, network hosts). New or removed surfaces
// need a restart, which Settings says.
const _developerRestart = new Set(); // refs whose surfaces changed since start
const _DEV_IGNORED = /(^|[\\/])(\.|node_modules([\\/]|$)|tests([\\/]|$))/;

function _watchDeveloperFolders() {
  for (const entry of [..._catalog.list('plugins'), ..._catalog.list('services')]) {
    if (entry.source === 'developer') _watchDeveloperFolder(entry);
  }
}

/** One developer folder watched: a change reloads its frames (all windows'), extension.json read again first. */
function _watchDeveloperFolder(entry) {
  const kind = `${entry.kind}s`;
  let timer = null;
  let manifestChanged = false;
  const flush = () => {
    timer = null;
    let restart = false;
    if (manifestChanged) {
      manifestChanged = false;
      const before = JSON.stringify(frames.describeContributions(entry, _walkRelativeFiles(entry.path)));
      try {
        const text = fs.readFileSync(path.join(entry.path, 'extension.json'), 'utf8');
        const manifest = JSON.parse(text);
        entry.manifest = manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest : { invalid: true, error: 'manifest root must be an object' };
      } catch (error) {
        entry.manifest = { invalid: true, error: error.message };
      }
      _trust.reassess(kind, entry);
      restart = JSON.stringify(frames.describeContributions(entry, _walkRelativeFiles(entry.path))) !== before
        || _trust.get(entry)?.loadable === false;
      if (restart) _developerRestart.add(refOf(entry));
      console.log(`[extensions] ${entry.kind} '${entry.id}': extension.json changed${restart ? '; restart Atmos to apply its surfaces' : ''}`);
    }
    const description = _describeExtension(entry, _walkRelativeFiles(entry.path), new Set());
    for (const win of _atmosWindows()) win.webContents.send('extensions:developer-changed', { kind: entry.kind, id: entry.id, restart, extension: description });
  };
  try {
    fs.watch(entry.path, { recursive: true }, (_event, filename) => {
      const name = String(filename || '');
      if (name && _DEV_IGNORED.test(name)) return;
      if (name === 'extension.json') manifestChanged = true;
      clearTimeout(timer);
      timer = setTimeout(flush, 150);
    });
    console.log(`[extensions] developing ${entry.kind} '${entry.id}' from ${entry.path}`);
  } catch (error) {
    console.warn(`[extensions] can't watch ${entry.path} (${error.message}); restart Atmos to see changes`);
  }
}

// ── Developer folders handed over while Atmos runs ──────────────────────────
// Atmos runs once per profile. A second start (`npm start -- --dev-extension=
// <folder>` while Atmos is open, as in the Atmos session, where it always
// is) hands its folders to this one and quits (app.requestSingleInstanceLock
// below). They load for this session only, as the flag's folders do, and
// only once you say so: any program running as you could start Atmos that
// way, and a developer folder runs without approval. The question says what
// each asks for, as the approval screen would, and its path on one line;
// and there's one at a time. One whose id is here already (an installed
// copy, Atmos's own, another folder) is refused, as at the start: it would
// share that one's origin, and so its data. Settings' Develop from a folder
// (you chose it there) loads without asking.
const _handedOver = [];   // { kind, folder } that came before Atmos had started
let _asking = false;      // a question about folders handed over is open

/**
 * Developer folders offered to this session: { plugins: [folder], services:
 * [folder] }. Asked first unless `ask` is false; while that question is
 * open, another hand-off is dropped (said in the log), never queued behind
 * it. Resolves to { loaded: [{ kind, id, path }], refused: [{ path,
 * problem }], declined } (and `dropped`).
 */
function _offerDeveloperFolders(folders, { ask = true } = {}) {
  const wanted = [];
  for (const kind of ['plugins', 'services']) {
    const list = Array.isArray(folders?.[kind]) ? folders[kind] : [];
    for (const folder of list.slice(0, 20)) if (typeof folder === 'string' && folder.length <= 4096 && path.isAbsolute(folder)) wanted.push({ kind, folder: path.resolve(folder) });
  }
  if (!wanted.length) return Promise.resolve({ loaded: [], refused: [], declined: false });
  if (!_started) {
    _handedOver.push(...wanted.map(item => ({ ...item, ask })));
    return Promise.resolve({ loaded: [], refused: [], declined: false, queued: true });
  }
  // Chosen in Settings, there's nothing to ask: it doesn't wait behind a
  // question still open (one left unanswered held it up for good). Both
  // check the catalog again before adding, so neither can load a folder twice.
  if (!ask) return _offerNow(wanted, { ask });
  // Any program running as you can hand folders over, as often as it likes:
  // one question, and none piling up behind it.
  if (_asking) {
    console.log(`[extensions] developer folders not offered (Atmos is asking about others): ${wanted.map(item => oneLine(item.folder)).join(', ')}`);
    return Promise.resolve({ loaded: [], refused: [], declined: false, dropped: true });
  }
  _asking = true;
  return _offerNow(wanted, { ask }).finally(() => { _asking = false; });
}

async function _offerNow(wanted, { ask }) {
  const refused = [];
  const ready = [];
  for (const { kind, folder } of wanted) {
    const checked = _catalog.addDeveloperFolder(kind, folder, { add: false });
    if (checked.problem) refused.push({ path: folder, problem: checked.problem });
    else ready.push({ kind, folder, entry: checked.entry });
  }
  // Asked from the Atmos window you're in, if you're in one. Asked because
  // of a terminal, it's a window of its own, which opens where you are:
  // attached to the desktop window it could open on another workspace, or
  // under your windows, and never be seen (13 October).
  const focused = BrowserWindow.getFocusedWindow();
  const parent = focused && !focused.isDestroyed() && _atmosWindows().includes(focused) ? focused : null;
  const show = options => (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
  const refusedText = refusedFolders(refused);
  if (!ready.length) {
    for (const item of refused) console.warn(`[extensions] not developing ${item.path}: ${item.problem}`);
    if (ask && refused.length) await show({ type: 'info', buttons: ['OK'], noLink: true, title: 'Developer extensions', message: 'Atmos can\u2019t load that folder as an extension', detail: refusedText });
    return { loaded: [], refused, declined: false };
  }
  if (ask) {
    // What each asks for, in the approval screen's words (the trust check's
    // own lines), or why it won't load: Load grants it all, unapproved.
    const asked = ready.map(item => {
      try {
        const assessed = _trust.assess(item.kind, item.entry);
        return { ...item, asks: assessed.permissionSummary || [], problem: assessed.loadable ? null : assessed.reason || assessed.status };
      } catch (error) {
        return { ...item, asks: [], problem: error.message };
      }
    });
    const { message, detail } = developerFolderQuestion(asked, refused);
    const { response } = await show({
      type: 'question', buttons: ['Load', 'Don\u2019t load'], defaultId: 1, cancelId: 1, noLink: true,
      title: 'Developer extensions', message, detail,
    });
    if (response !== 0) {
      console.log(`[extensions] developer folders not loaded (declined): ${ready.map(item => item.folder).join(', ')}`);
      return { loaded: [], refused, declined: true };
    }
  }
  const loaded = [];
  const described = [];
  for (const { kind, folder } of ready) {
    // Checked again: the catalog may have changed while the question was open.
    const added = _catalog.addDeveloperFolder(kind, folder);
    if (added.problem) { refused.push({ path: folder, problem: added.problem }); continue; }
    const result = _loadDeveloperNow(added.entry);
    if (result.problem) { refused.push({ path: folder, problem: result.problem }); continue; }
    _watchDeveloperFolder(added.entry);
    loaded.push({ kind: added.entry.kind, id: added.entry.id, path: folder });
    described.push(result.description);
  }
  if (described.length) {
    for (const win of _atmosWindows()) win.webContents.send('extensions:loaded', described);
    _refreshPanelWindows();
    _broadcastManager();
  }
  for (const item of refused) console.warn(`[extensions] not developing ${item.path}: ${item.problem}`);
  return { loaded, refused, declined: false };
}

/**
 * A developer folder just added to the catalog, started now: trusted as one
 * (no approval), its dependencies resolved, its files served and browser
 * permissions granted (both follow _isActive). Returns { description } for
 * the pages to register its surfaces, or { problem }.
 */
function _loadDeveloperNow(entry) {
  const trust = _trust.reassess(`${entry.kind}s`, entry);
  if (!trust?.loadable) return { problem: `it can't load (${trust?.reason || trust?.status || 'unknown'})` };
  if (frames.resolveRuntime(entry) !== 'frame') return { problem: 'it has main-process code (main.cjs), which only loads at a start' };
  const all = [..._catalog.list('plugins'), ..._catalog.list('services')];
  const state = resolveDependencies(all, _isUsableAlone).get(refOf(entry));
  if (!state?.ok) return { problem: state?.problems?.join('; ') || 'what it needs isn\u2019t loading' };
  _dependencyState.set(refOf(entry), state);
  _installBrowserPermissions(_activeEntries());
  console.log(`[extensions] developing ${entry.kind} '${entry.id}' from ${entry.path} (handed over while Atmos runs; until it restarts)`);
  const files = entry.kind === 'plugin'
    ? fs.readdirSync(entry.path, { withFileTypes: true }).filter(file => file.isFile()).map(file => file.name)
    : _walkRelativeFiles(entry.path);
  return { description: _describeExtension(entry, files, new Set()) };
}

// ── Web hardening ─────────────────────────────────────────────────────────────
// The Atmos window's page is always atmos-app://local/: it never navigates
// away. Links and window.open() to the web from it and from extension frames
// open in the user's browser (or in Atmos Browser, when the user turned that
// on); everything else is refused. Browser permissions (location,
// notifications, camera...) are granted only to the Atmos page and frame
// origins, and only those some active extension declares in extension.json
// "permissions.browser".
//
// The one exception is Atmos Browser (web-host.cjs, web-layer.js): web pages
// in <webview>s that only Core's web layer in the Atmos page attaches, in
// two sessions of their own (never Atmos's), under the browser's policy
// instead of this one: web-policy.cjs, unit-tested.
// The guard itself (what may navigate where): app-navigation.cjs.

// shell.openExternal goes through Atmos Browser first (see _web.routeShell).
function _openExternally(url) {
  try {
    if (mayOpenExternally(url)) shell.openExternal(url);
    else console.warn('[main] refused to open', url);
  } catch {
    console.warn('[main] refused to open', url);
  }
}

/** An active official extension declaring "web": true ("plugin:<id>"). */
function _isWebExtension(ref) {
  const entry = typeof ref === 'string' ? _entryOf(ref) : null;
  return !!entry && entry.tier !== 'third-party' && _isActive(entry) && _trust?.get(entry)?.permissions.web === true;
}

/** Whether a frame of the Atmos window is one of a web extension's (its panel, say). */
/**
 * The frame directly inside the Atmos page that `frame` is in (an
 * extension's frame, whatever frame of its own has the keyboard), or null
 * when it's the Atmos page itself.
 */
function _topFrameOf(frame, mainFrame) {
  // Frames are compared by their node in the frame tree (Electron may hand
  // out a new WebFrameMain object for the same frame).
  const same = (a, b) => !!a && !!b && a.frameTreeNodeId === b.frameTreeNodeId;
  let current = frame;
  while (current?.parent && !same(current.parent, mainFrame)) current = current.parent;
  return current && !same(current, mainFrame) && same(current.parent, mainFrame) ? current : null;
}

/** Atmos's page again, the browser's pages closing first, as Chrome closes a tab (web-host.cjs closePages). */
function _reloadAtmos(win) {
  // A newer AppImage installed since Atmos started (dev-install.sh): Atmos
  // starts again from it (in the session, exit 75 and atmos-run does),
  // rather than reloading the old one's page.
  if (fileReplaced(_startedFrom, stampFile(process.env.APPIMAGE))) {
    console.log('[main] a newer AppImage is in place: starting it');
    _relaunching = true;
    _relaunchAtmos();
    app.quit();
    return;
  }
  void _web.closePages(win.webContents).finally(() => { if (!win.isDestroyed()) win.webContents.reload(); });
}

// Atmos's theme is light or dark everywhere: web pages (prefers-color-scheme),
// extension frames and the system's own dialogs follow it, not Windows'
// setting (appearance.js sends it whenever the theme changes). With it, the
// theme's workspace colour ("r,g,b") becomes the window's own background,
// what shows before the page paints and at its edges while it resizes.
_page.on('appearance:color-scheme', [ROLE.desktop], (event, scheme, workspace) => {
  if (scheme === 'light' || scheme === 'dark') nativeTheme.themeSource = scheme;
  const rgb = /^(\d{1,3}),(\d{1,3}),(\d{1,3})$/.exec(String(workspace ?? '').replace(/\s+/g, ''))?.slice(1).map(Number);
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!rgb || rgb.some(value => value > 255) || !win || win.isDestroyed()) return;
  // Sent with every appearance change (a slider dragged): set only a new colour.
  const colour = `#${rgb.map(value => value.toString(16).padStart(2, '0')).join('')}`;
  if (win.getBackgroundColor().toLowerCase() !== colour) win.setBackgroundColor(colour);
});

_page.on('atmos:reload', [ROLE.desktop], event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) _reloadAtmos(win);
});

function _isWebExtensionFrame(frame) {
  const origin = frame?.origin;
  if (!origin || !origin.startsWith('atmos-ext://')) return false;
  return _framedEntries().some(entry => frames.frameOrigin(entry) === origin && _isWebExtension(`${entry.kind}:${entry.id}`));
}

// Open on a browser download, on Linux: Atmos Files' opener (files-open.cjs
// createOpener, as files-host.cjs makes it, with the same apps' environment),
// made the first time.
let _downloadOpener = null;
function _openDownload(real, stat) {
  const { execFile, spawn } = require('child_process');
  _downloadOpener ??= createFileOpener({ execFile, spawn, env: filesAppEnv(terminalEnv(process.env, { version: app.getVersion() })) });
  return _downloadOpener.open(real, stat);
}

const _web = createWebHost({
  app, session, net, BrowserWindow, WebContentsView, nativeImage, webContents, shell, ipcMain, utilityProcess, dialog,
  isAppUrl: _isAppUrl,
  userData: app.getPath('userData'),
  isWebExtension: _isWebExtension,
  // Which windows may hold web pages (<webview>) and drive them: Atmos's one
  // window; in the Atmos session with the shell's windows, Atmos Browser's
  // own (step 6), and no other.
  mayHostWeb: contents => {
    const record = _roles.ofContents(contents, _isAppUrl);
    if (_panelWindows) return record?.role === ROLE.panel && _panelWindowSpecs().get(record.panel)?.web === true;
    return record?.role === ROLE.desktop;
  },
  actsFor: (event, ref) => _roles.actsFor(event, ref),
  // Open on a finished download goes by what the file is, as Files' Open
  // does: on Linux, xdg-open picks the app by its bytes alone.
  openFile: process.platform === 'linux' ? _openDownload : null,
  // Chromium's sandbox off: no page loads, and the web layer says why.
  refuseWeb: _webRefusal,
  // Set as Wallpaper on a page's image: your own, like a pasted one (no folder for rev/wallpaper next).
  // An animation comes as the video Core made of it (web-host.cjs
  // wallpaperVideo): kept in user data, then remembered and played from
  // there as a video you chose is, at every start too. The one before it is
  // deleted once it shows; if it doesn't, what was remembered is again.
  setWallpaper: async image => {
    if (image.video) {
      const before = _wallpaperSource.current();
      const kept = _wallpaperSource.keepVideo(image.name, image.bytes);
      if (!kept || !_wallpaperSource.remember(kept.path) || !_wallpaperSource.currentVideo()) {
        _wallpaperSource.remember(before);
        _wallpaperSource.pruneKept(before);
        return 'The video couldn’t be kept for the wallpaper';
      }
      _wallpaperVideoGeneration += 1;
      const error = await _applyWallpaper({ name: kept.name, type: kept.type, video: _wallpaperVideoReply() });
      if (error) _wallpaperSource.remember(before);
      _wallpaperSource.pruneKept(error ? before : kept.path);
      return error;
    }
    const error = await _applyWallpaper({ name: image.name, type: image.type, bytes: image.bytes });
    if (!error) _wallpaperSource.remember(null);
    return error;
  },
  // What an animation's see-through parts become in its video: the theme's
  // workspace colour, which the desktop window has behind its page.
  wallpaperBackground: () => {
    const desktop = _roles.contentsOf([ROLE.desktop])[0];
    const win = desktop && BrowserWindow.fromWebContents(desktop);
    return win && !win.isDestroyed() ? win.getBackgroundColor() : null;
  },
  // Unpackaged (the end-to-end check): --browser-downloads=<dir> saves
  // downloads there without asking; --browser-filter-lists=<dir> takes the
  // blocker's lists from <dir>/<id>.txt instead of downloading them.
  testOptions: (() => {
    const flag = name => (app.isPackaged ? null : process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)) || null;
    const options = {};
    if (flag('browser-downloads')) options.downloadsDir = path.resolve(flag('browser-downloads'));
    if (flag('browser-filter-lists')) options.filterLists = path.resolve(flag('browser-filter-lists'));
    // --browser-memory-step-mb=<n>: 'memory' events every n MB instead of 2 GB.
    if (Number(flag('browser-memory-step-mb')) > 0) options.memoryStepBytes = Number(flag('browser-memory-step-mb')) * 1024 * 1024;
    return options;
  })(),
});
// Every shell.openExternal in the main process (Core's and official main.cjs)
// gives Atmos Browser the link first, when the user asked for that.
_web.routeShell();

app.on('web-contents-created', (_, contents) => {
  if (contents.getType() === 'devtools') return;
  // A page in Atmos Browser: the browser's policy, not the one below.
  if (_web.isWebSession(contents.session)) { _web.applyPolicy(contents); return; }
  guardContents(contents, {
    openExternally: _openExternally,
    attachWebview: (...args) => _web.attachWebview(...args),
    openChild: _surfaceChild,
  });
  // No Bluetooth device for Atmos's own pages and frames: unanswered,
  // Electron would pick the first one it finds (the browser's pages are
  // answered in web-host.cjs).
  contents.on('select-bluetooth-device', (event, _devices, callback) => { event.preventDefault(); callback(''); });
  contents.on('did-create-window', (win, details) => _adoptSurface(contents, win, details?.frameName));
});

// Location stays off until you press Detect (see location-gate.cjs): the
// official Location service's frame, and the Atmos page itself.
let _locationOrigins = new Set([_APP_ORIGIN]);
const _locationGate = createLocationGate({ gated: origin => _locationOrigins.has(origin) });
_page.handle('location:allow-detect', [ROLE.desktop], event => {
  // Only the Atmos page itself (not a frame inside it) opens the gate; it
  // does so for the Location service after a click on its Detect button.
  if (event.senderFrame !== event.sender.mainFrame || !_isAppUrl(event.senderFrame?.url)) return false;
  _locationGate.open();
  return true;
});

// Atmos's own pages and frames never get a USB, HID or serial device, nor
// pair over Bluetooth: no extension declares one, and a chooser left
// unanswered could hand over the first device found. As web-host.cjs does
// for the browser's sessions. Once, on the default session.
let _devicesRefused = false;
function _refuseDevices() {
  if (_devicesRefused) return;
  _devicesRefused = true;
  const ses = session.defaultSession;
  ses.setDevicePermissionHandler(() => false);
  ses.setBluetoothPairingHandler?.((_details, callback) => callback({ confirmed: false }));
  ses.on('select-hid-device', (event, _details, callback) => { event.preventDefault(); callback(); });
  ses.on('select-serial-port', (event, _ports, _contents, callback) => { event.preventDefault(); callback(''); });
  ses.on('select-usb-device', (event, _details, callback) => { event.preventDefault(); callback(); });
}

function _installBrowserPermissions(activeEntries) {
  _refuseDevices();
  // The Atmos page gets what page-runtime extensions declare; each frame
  // origin gets what its own extension(s) declare.
  const byOrigin = new Map([[_APP_ORIGIN, new Set(BASELINE_BROWSER)]]);
  const midiRefs = new Set(); // the extensions declaring "midi"
  _locationOrigins = new Set([_APP_ORIGIN]);
  for (const entry of activeEntries) {
    if (entry.kind === 'service' && entry.id === 'location' && entry.tier !== 'third-party' && frames.resolveRuntime(entry) === 'frame') {
      _locationOrigins.add(frames.frameOrigin(entry));
    }
    const origin = frames.resolveRuntime(entry) === 'frame' ? frames.frameOrigin(entry) : _APP_ORIGIN;
    if (!byOrigin.has(origin)) byOrigin.set(origin, new Set(BASELINE_BROWSER));
    for (const name of _trust.get(entry)?.permissions.browser || []) {
      // atmos.midi: Atmos's own page opens MIDI (Chromium asks "midiSysex" whatever is
      // asked for) and passes on channel messages; the frame never gets Web MIDI.
      if (name === 'midi') { midiRefs.add(refOf(entry)); continue; }
      byOrigin.get(origin).add(name);
    }
  }
  // And only the page of a window that holds a frame of one: the desktop
  // window (any extension's widgets, settings pages and panels), or a
  // panel's or the background window speaking for one. Never the shell's
  // windows, Files', the Terminal's or another extension's.
  const midiWindow = contents => {
    const record = midiRefs.size ? _roles.ofContents(contents, _isAppUrl) : null;
    return !!record && (record.extensions === '*' || [...record.extensions].some(ref => midiRefs.has(ref)));
  };
  const allowedFor = url => byOrigin.get(_originOf(url)) || null;
  const granted = (permission, url, contents) => (permission === 'midi' || permission === 'midiSysex'
    ? _originOf(url) === _APP_ORIGIN && midiWindow(contents)
    : allowedFor(url)?.has(permission) === true && _locationGate.allows(permission, _originOf(url)));
  // The desktop page's own child windows (the sidebar's, Settings') are
  // about:blank in its origin: they ask as the page (surface-windows.cjs).
  const asking = (contents, details, url) => (asksAsSurface(contents, details, _surfaceWindows.values()) ? `${_APP_ORIGIN}/` : url);
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const url = asking(contents, details, details?.requestingUrl || contents?.getURL?.());
    const ok = granted(permission, url, contents);
    if (!ok) console.warn(`[main] denied browser permission '${permission}' for ${_originOf(url)} (not declared)`);
    callback(ok);
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => (
    granted(permission, asking(contents, details, requestingOrigin || contents?.getURL?.()), contents)
  ));
  for (const [origin, allowed] of byOrigin) console.log(`[main] browser permissions for ${origin}:`, [...allowed].join(', '));
  if (midiRefs.size) console.log('[main] MIDI for the windows holding', [...midiRefs].join(', '));
}

/**
 * First-party extensions that moved to an origin of their own ("isolation":
 * "origin") may have left databases in the shared first-party origin, where
 * every other first-party extension can read them. Delete the ones each
 * declares ("legacyStorage.sharedOriginIndexedDB") once, from a hidden page
 * in that origin; nothing else there is touched. Done jobs are recorded, so
 * this runs again only if an extension's list changes.
 */
// ── Moving an extension's storage into an origin of its own ─────────────────
// An official extension with "isolation": "origin" runs in an origin of its
// own. What it kept in the shared first-party origin before (its manifest's
// "legacyStorage.sharedOrigin") is copied across once, before its frames
// start (extension-origin-move.js), and the shared copies are deleted at a
// later start, once it has run from its own. If the copy fails, it runs
// from the shared origin this session, where its data still is, and the
// move is tried again at the next start. Records: extension-origin-moves.json.
// A copy counts only once its record is saved: one made but not recorded is
// made again at the next start, over whatever the extension saved since.
const _MOVES_FILE = path.join(app.getPath('userData'), 'extension-origin-moves.json');
const _SESSION = new Date().toISOString();
// Unpackaged, --origin-move-timeout=<ms> changes it (the end-to-end check
// makes one move fail this way).
const _MOVE_TIMEOUT_MS = (() => {
  const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--origin-move-timeout='));
  const value = flag ? Number(flag.slice('--origin-move-timeout='.length)) : NaN;
  return Number.isFinite(value) && value > 0 ? value : 180_000;
})();
let _moveInProgress = null; // { host, removeHost }: the move (or removal) whose pages are served
const _moveProblems = new Map(); // ref → reason, for Settings

const _MOVES_BACKUP = `${_MOVES_FILE}.bak`;

/** A record file's moves; null if there's no such file. Throws if it can't be read. */
function _readMoveRecord(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const saved = JSON.parse(text);
  if (saved?.format !== 1 || !saved.moves || typeof saved.moves !== 'object') throw new Error('not a record of moves');
  return saved.moves;
}

/**
 * The moves made so far: from the record (asked twice: a scanner may hold
 * it a moment), else from its backup (a write cut short), else none. With
 * none, a move is made again: it copies only what the shared origin still
 * holds, which is nothing once a move's shared copies are cleaned, and the
 * record is written anew. (Moving nothing while it can't be read left it
 * unreadable for good, and data stranded with it.)
 */
function _readMoves() {
  for (const file of [_MOVES_FILE, _MOVES_BACKUP]) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const moves = _readMoveRecord(file);
        if (moves) return moves;
        break; // no such file: its backup
      } catch (error) {
        console.warn(`[extensions] couldn't read ${path.basename(file)}:`, error.message);
        if (attempt === 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
      }
    }
  }
  return {};
}

/** Written whole and flushed to disk, then renamed into place. */
function _writeRecordFile(file, text) {
  const temporary = `${file}.tmp`;
  const handle = fs.openSync(temporary, 'w');
  try {
    fs.writeFileSync(handle, text);
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  fs.renameSync(temporary, file);
}

function _writeMoves(moves) {
  const text = JSON.stringify({ format: 1, moves }, null, 2);
  _writeRecordFile(_MOVES_FILE, text);
  try { _writeRecordFile(_MOVES_BACKUP, text); } catch (error) { console.warn('[extensions] could not back up the record of storage moves:', error.message); }
}

/**
 * Run `script` (frames.storageHostScript) in Core's hidden storage page: an
 * atmos-app page, so its frames see the same storage as extension frames in
 * the Atmos window (Chromium keys a frame's storage by the page it is in).
 */
async function _withStoragePage(allowImportHost, script, timeoutMs, { removeHost = null } = {}) {
  const { WebContentsView } = require('electron');
  const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  _moveInProgress = { host: allowImportHost, removeHost };
  let timer;
  try {
    await view.webContents.loadURL(`${_APP_ORIGIN}/__atmos/storage.html`);
    const run = view.webContents.executeJavaScript(script);
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`it took longer than ${Math.max(1, Math.round(timeoutMs / 1000))} s`)), timeoutMs); });
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
    _moveInProgress = null;
    view.webContents.close();
  }
}

function _moveOne(entry, spec) {
  const from = `${frames.SCHEME}://${frames.FIRST_PARTY_HOST}`;
  return _withStoragePage(frames.frameHost(entry), frames.storageHostScript({ from, to: frames.frameOrigin(entry), spec }), _MOVE_TIMEOUT_MS);
}

async function _moveToOwnOrigins() {
  const moves = _readMoves();
  for (const entry of _framedEntries()) {
    const spec = frames.sharedOriginMove(entry);
    const ref = `${entry.kind}:${entry.id}`;
    if (!spec || moves[ref]?.status === 'copied') continue;
    const started = Date.now();
    let reason;
    try {
      const copied = await _moveOne(entry, spec);
      const record = { status: 'copied', session: _SESSION, at: new Date().toISOString(), spec, copied };
      try {
        // Recorded before anything uses the new origin.
        _writeMoves({ ...moves, [ref]: record });
      } catch (error) {
        throw new Error(`its record couldn't be saved: ${error.message}`);
      }
      moves[ref] = record;
      console.log(`[extensions] moved ${ref}'s storage into ${frames.frameOrigin(entry)} in ${Date.now() - started}ms:`, JSON.stringify(copied));
      continue;
    } catch (error) {
      reason = error?.message || String(error);
    }
    // Run from the shared origin this session, where its data still is.
    entry.originFallback = true;
    moves[ref] = { status: 'failed', at: new Date().toISOString(), error: reason, attempts: (moves[ref]?.attempts || 0) + 1 };
    _moveProblems.set(ref, `Its data couldn't be moved to storage of its own (${reason}); it uses the shared storage this session, and Atmos tries again at the next start`);
    console.error(`[extensions] could not move ${ref}'s storage; using the shared origin this session:`, reason);
    try { _writeMoves(moves); } catch (error) { console.error('[extensions] could not record storage moves:', error.message); }
  }
}

async function _cleanUpSharedOriginStorage() {
  // (Before Atmos 0.12 this ran in a top-level page of the shared origin,
  // which Chromium gives other storage than frames inside the Atmos window,
  // so it deleted nothing; the v2 record makes it run again, as frames.)
  const markerPath = path.join(app.getPath('userData'), 'shared-origin-cleanup-v2.json');
  let done = {};
  try { done = JSON.parse(fs.readFileSync(markerPath, 'utf8')) || {}; } catch { /* first run */ }
  const jobs = _framedEntries()
    .map(entry => ({ key: `${entry.kind}:${entry.id}`, patterns: frames.sharedOriginCleanupPatterns(entry), keys: [] }))
    .filter(job => job.patterns.length && JSON.stringify(done[job.key]) !== JSON.stringify(job.patterns));
  // Storage moved into an extension's own origin at an earlier start (so it
  // has run from there since): its shared copies go.
  const moves = _readMoves();
  for (const [ref, move] of Object.entries(moves)) {
    if (move.status !== 'copied' || move.cleaned || move.session === _SESSION) continue;
    jobs.push({ key: ref, patterns: move.spec?.indexedDB || [], keys: move.spec?.localStorage || [], move: true });
  }
  if (!jobs.length) return;

  const from = `${frames.SCHEME}://${frames.FIRST_PARTY_HOST}`;
  try {
    for (const job of jobs) {
      const deleted = await _withStoragePage(null, frames.storageHostScript({ from, remove: { indexedDB: job.patterns, localStorage: job.keys } }), 60_000);
      console.log(`[main] removed ${job.key}'s old shared-origin storage:`, (deleted || []).join(', ') || 'none');
      if (job.move) moves[job.key] = { ...moves[job.key], cleaned: new Date().toISOString() };
      else done[job.key] = job.patterns;
    }
  } catch (error) {
    console.error('[main] shared-origin storage cleanup failed (will retry next launch):', error);
  }
  try {
    const temporary = `${markerPath}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(done, null, 2));
    fs.renameSync(temporary, markerPath);
    if (jobs.some(job => job.move)) _writeMoves(moves);
  } catch (error) {
    console.error('[main] could not record the shared-origin cleanup:', error.message);
  }
}

// ── App lifecycle ─────────────────────────────────────────────────────────────

// A second start hands its developer folders to the running Atmos (_offerDeveloperFolders).
const _startFolders = { plugins: _developerFolders('plugins'), services: _developerFolders('services') };
const hasInstanceLock = app.requestSingleInstanceLock({ developerFolders: _startFolders });
if (!hasInstanceLock) {
  // Said where it was started (npm start's terminal): the running Atmos does the rest.
  const count = _startFolders.plugins.length + _startFolders.services.length;
  console.log(count
    ? `Atmos is already running: it asks you there to load ${count === 1 ? 'that folder' : `those ${count} folders`} for this session.`
    : 'Atmos is already running (one per profile): brought to the front.');
}
// Atmos Files' index, a little after Atmos has started (nothing at boot competes with it).
if (hasInstanceLock && process.platform === 'linux') app.whenReady().then(() => { setTimeout(() => void _bootFileIndex(), _FILE_INDEX_DELAY_MS); });
if (!hasInstanceLock) app.quit();
app.on('second-instance', (_event, _argv, _cwd, additionalData) => {
  const win = _desktopWindow();
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  const folders = additionalData?.developerFolders;
  if (folders && typeof folders === 'object') void _offerDeveloperFolders(folders).catch(error => console.warn('[extensions] developer folders:', error.message));
});

// Windows shows notifications under the app user model id; the installer's
// shortcut carries the same id (package.json "build.appId").
if (process.platform === 'win32') app.setAppUserModelId('com.hashy.atmosphere');

// Cookies are encrypted on disk (package.json "build" "electronFuses";
// `npm start` flips the same fuse on its Electron). One-way: an Electron
// without it can't read them (every sign-in gone) and writes plain ones.
// The profile records that it's encrypted; running from source with an
// Electron that isn't (`npx electron .`, an IDE's launcher) stops instead.
const COOKIES_ENCRYPTED_MARK = 'cookies-encrypted';
async function _cookiesReadable() {
  const mark = path.join(app.getPath('userData'), COOKIES_ENCRYPTED_MARK);
  const remember = () => { try { if (!fs.existsSync(mark)) fs.writeFileSync(mark, 'Cookies here are encrypted (Atmos 0.19.2).\n'); } catch { /* next start */ } };
  if (app.isPackaged) { remember(); return true; }
  let fuses;
  try { fuses = require('@electron/fuses'); } catch { return true; }
  let on = false;
  try { on = (await fuses.getCurrentFuseWire(process.execPath))[fuses.FuseV1Options.EnableCookieEncryption] === 49; } catch { return true; }
  if (on) { remember(); return true; }
  if (!fs.existsSync(mark)) return true;
  dialog.showErrorBox('Atmos', 'This profile’s cookies are encrypted, and the Electron running Atmos here doesn’t encrypt them: your sign-ins would be lost. Start Atmos with `npm start`, which turns encryption on in this Electron.');
  app.exit(1);
  return false;
}

if (hasInstanceLock) app.whenReady().then(async () => {
  if (!(await _cookiesReadable())) return;
  // Whether this profile was used before, read before any window opens (a
  // window's page makes Chromium create "Local Storage" at once, which made
  // every first start look like an upgrade: 0.19.4–0.20.1).
  const usedBefore = _usedBefore(app.getPath('userData'));
  console.log('[main] userData:', app.getPath('userData'));
  // Chromium's sandbox off: said once here, and in Settings.
  if (_webRefusal) console.warn(_webRefusal.log);
  else if (_sandbox.off) console.warn(`[main] Chromium's sandbox is off (${_sandbox.why}); web pages load all the same (ATMOS_ALLOW_NO_SANDBOX=1, for Atmos's own tests)`);
  // How video is decoded (VA-API's driver in the GPU process, or software), and any end of the GPU process, in the session's log.
  if (process.platform === 'linux') watchVideoDecode({ app, readFile: file => fs.readFileSync(file, 'utf8') });
  // How the last Atmos update went (atmos-update.cjs).
  const lastUpdate = _updater.startup();
  if (lastUpdate.installed) console.log(`[update] updated to Atmos ${lastUpdate.installed.version} from ${lastUpdate.installed.from}`);
  if (lastUpdate.failed) console.warn(`[update] Atmos ${lastUpdate.failed} didn't install`);
  powerMonitor.on('shutdown', () => { _sessionEnding = true; });
  // Upgrading from an Atmos that bundled every extension: what came with it
  // is installed from the packages that come with this one, at once, so
  // nothing disappears (settings and data are kept by id). A first start
  // shows the picker instead (Settings, first run).
  // With packages of its own (a personal build) that happens here, offline;
  // otherwise they are downloaded once the window is up (below) and applied
  // at the next restart.
  // (A first run that hasn't been chosen yet, say offline, stays a first run.)
  const upgrading = !_manager.setupDone() && !_manager.setupPending() && usedBefore;
  if (!_manager.setupDone() && !upgrading) _manager.beginSetup();
  if (upgrading && _seedSources().length) {
    const changes = await _manager.installFromSeed();
    console.log(`[extensions] upgrade: installing ${changes.map(change => change.id).join(', ') || 'nothing'} from the packages that come with Atmos`);
    _manager.finishSetup('upgrade');
  }
  // Installs, updates and removals chosen last session, before anything is listed.
  for (const change of _manager.applyPending()) {
    console.log(`[extensions] ${change.action === 'install' ? 'installed' : 'removed'} ${change.kind} '${change.id}'${change.version ? ` ${change.version}` : ''}`);
  }
  _catalog.refresh(); // what was listed above (to plan installs) may have changed
  _extensionPreferences = createExtensionPreferences(path.join(app.getPath('userData'), 'extension-preferences.json'));
  _startupDisabled = {
    plugin: _extensionPreferences.disabledIds('plugin'),
    service: _extensionPreferences.disabledIds('service'),
  };
  const userData = app.getPath('userData');
  _trust = createExtensionTrust({
    approvalsFile: path.join(userData, 'extension-approvals.json'),
    hashCacheFile: path.join(userData, 'extension-hash-cache.json'),
    bundledRoot: _bundledRoot,
    trustedKeys: _trustedKeys,
    // "engines.atmos", apiVersion and capabilities, against this Atmos.
    compatibility: manifest => checkCompatibility(manifest, { appVersion: app.getVersion() }),
  });
  const trustStart = Date.now();
  // An update that failed to start last time falls back to the version it replaced.
  _trust.assessAll(_catalog, { refuse: entry => _manager.failedUpdate(entry) });
  _resolveDependencyState();
  _cleanUpRemovedData();
  console.log(`[main] checked extension integrity in ${Date.now() - trustStart}ms`);
  const extensions = createExtensionHost({ app, BrowserWindow, ipcMain, dialog, shell, protocol, authorizeInvoke: _authorizeInvoke, appVersion: app.getVersion() });
  _extensionHost = extensions; // Atmos Files hands opened files to an extension through it (grantOpened)
  // An extension frame that called a main.cjs went (its handlers' event.callerFrame).
  _page.on('extensions:frame-closed', [ROLE.desktop, ROLE.background, ROLE.panel], (event, frame) => extensions.frameClosed(event.sender, String(frame)));
  const activePlugins = _catalog.list('plugins').filter(_isActive);
  // Only official plugins may stand in for a service ("supersedesServices"):
  // a community one could otherwise switch an official service off.
  const supersededServices = extensions.supersededServices(activePlugins.filter(entry => entry.tier !== 'third-party'));
  const activeServices = _catalog.list('services')
    .filter(entry => _isActive(entry) && !supersededServices.has(entry.id));
  // A main.cjs that throws or takes longer than 10 s is failed and startup
  // carries on; whatever needs it is skipped (and not listed as active).
  const activation = {
    timeoutMs: _activationTimeoutMs(),
    skip: (kind, id) => {
      const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
      return entry && !_isActive(entry) ? (_dependencyState?.get(refOf(entry))?.problems[0] || 'not loading') : null;
    },
    onFailed: (kind, id, error) => {
      _activationFailures.set(`${kind}:${id}`, error?.code === 'ATMOS_ACTIVATION_TIMEOUT'
        ? `Didn't start: it took longer than ${Math.round(_activationTimeoutMs() / 1000)} s`
        : `Didn't start: ${error?.message || error}`);
      _resolveDependencyState();
    },
  };
  // main.cjs runs only for official and system extensions. Trust already
  // blocks a community one that has a main.cjs; this doesn't rely on it.
  const mayRunMain = entry => entry.tier !== 'third-party';
  // Updates whose main.cjs starts now for the first time: if Atmos never
  // gets past this (a crash, a main.cjs that hangs it), the next start runs
  // the version before (R4).
  _manager.markStarting([...activeServices, ...activePlugins.filter(_isActive)]
    .filter(entry => mayRunMain(entry) && fs.existsSync(path.join(entry.path, 'main.cjs'))));
  await extensions.activateEntries('service', activeServices.filter(mayRunMain), activation);
  await extensions.activateEntries('plugin', activePlugins.filter(entry => _isActive(entry) && mayRunMain(entry)), activation);
  // Updates applied this start: confirmed once they've started (trust, then
  // their main.cjs); a frame that fails to load later says so (frame-failed).
  _manager.confirmApplied((kind, id) => {
    const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
    const trust = entry ? _trust.get(entry) : null;
    const problem = entry ? (_activationFailures.get(refOf(entry)) || '').replace(/^Didn't start: /, '') || null : null;
    const loadable = trust?.loadable !== false && !problem;
    return entry ? {
      entry, loadable, problem,
      // Switched off, or waiting for what it needs: it hasn't run yet.
      inactive: loadable && !_isActive(entry),
      awaitingApproval: entry.tier === 'third-party' && ['pending', 'changed'].includes(trust?.status),
    } : null;
  });
  extensions.registerResourceProtocol(protocol, { allowOrigin: _originMayUseResource });
  _registerAtmosAppProtocol();
  _registerWallpaperProtocol();
  _registerFilesProtocol();
  _registerAtmosExtProtocol();
  // Storage moves decide which origin an extension runs from, so they come
  // before browser permissions (granted per origin) and the window.
  await _moveToOwnOrigins();
  await _clearRemovedStorage();
  _installBrowserPermissions([...activePlugins, ...activeServices]);
  if (process.platform === 'linux') _fontDefaults = await defaultFamilies(_runProgram).catch(() => ({}));
  // Atmos Browser's sessions are set up when its first page attaches
  // (web-host.cjs configureSessions), so there are none without it.
  _updatePending = await _checkHyprlandLua().catch(() => null);
  if (_updatePending) console.warn(`[shell] log out to finish updating: ${_updatePending}; Atmos keeps to its own window until then`);
  _shellMode = _readShellMode();
  // The last start was ended while starting them: not this time.
  if (_shellMode && !_shellGuard.starting()) { _shellMode = false; _shellFellBack = _shellGuard.reason(); }
  if (_shellFellBack) console.warn(`[shell] the taskbar is in Atmos's window this login: ${_shellFellBack}`);
  createWindow();
  _startWindowModel();
  _startShell();
  _startBackgroundHost();
  _started = true;
  _watchDeveloperFolders();
  // Handed over by a second start before this one had started: offered now.
  if (_handedOver.length) {
    const queued = _handedOver.splice(0);
    for (const ask of [true, false]) {
      const folders = { plugins: [], services: [] };
      for (const item of queued) if (item.ask === ask) folders[item.kind].push(item.folder);
      void _offerDeveloperFolders(folders, { ask });
    }
  }
  void _cleanUpSharedOriginStorage();
  // Check the sources soon after start and twice a day. Extensions only
  // download when Install or Update is pressed; a newer Atmos downloads by
  // itself with "Update Atmos automatically" (atmos-update.cjs). Hourly, a
  // reminder for an Atmos update left waiting two days.
  if (upgrading && !_seedSources().length) void _downloadForUpgrade();
  setTimeout(() => void _checkForUpdates(), 5000);
  setInterval(() => {
    if (!_lastUpdateCheck || Date.now() - _lastUpdateCheck > 12 * 60 * 60 * 1000) void _checkForUpdates();
    else _nudgeAboutUpdate();
  }, 60 * 60 * 1000).unref?.();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Stopped from outside rather than quit: Ctrl+C in the terminal running
// `npm start`, its window closed (SIGHUP on Windows, which then gives about
// 5 s), or a polite kill. Quit as if the window were closed, so browser
// pages get their last events first: Discord writes its sign-in back as
// its page closes, and a process killed without that comes back signed
// out. A second signal, or no quit within 4 s, stops at once.
let _signalled = false;
for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM', 'SIGBREAK']) {
  try {
    process.on(signal, () => {
      // Stopped, not crashed: the shell's windows aren't to blame (shell-guard.cjs).
      _shellGuard.stopped();
      if (_signalled) return app.exit(0);
      _signalled = true;
      console.log(`[main] ${signal}: quitting`);
      setTimeout(() => app.exit(0), 4000).unref?.();
      app.quit();
    });
  } catch { /* a signal this platform doesn't have */ }
}

// Like Chrome: a downloaded Atmos update installs as Atmos quits (when
// updating automatically, on a per-user install), or for "Restart to
// update" (and starts Atmos again). will-quit comes once the windows have
// closed, browser pages' last events included (atmos-update.cjs).
app.on('will-quit', () => {
  if (!_started || _sessionEnding) return;
  if (_installOnQuit) {
    try {
      _updater.installNow();
      console.log(`[update] installing Atmos ${_updater.state().version}; it starts again afterwards`);
    } catch (error) {
      console.warn('[update] not installed, starting again as before:', error.message);
      _relaunchAtmos();
    }
    return;
  }
  if (_relaunching) return;
  if (_updater.installOnQuit()) console.log(`[update] installing Atmos ${_updater.state().version} as Atmos quits`);
});

// Atmos restarting itself in the Atmos session: the session starts it again.
app.on('quit', () => {
  if (_sessionRestart) app.exit(SESSION_RESTART_CODE);
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
