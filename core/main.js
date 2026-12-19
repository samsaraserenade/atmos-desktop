// Started without DISPLAY (linux/atmos-run: so Chromium's GPU process doesn't wake XWayland), given back here
// for the apps, terminals and tools Atmos launches.
if (process.env.ATMOS_DISPLAY) { process.env.DISPLAY = process.env.ATMOS_DISPLAY; delete process.env.ATMOS_DISPLAY; }
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, screen, protocol, session, Notification, net, webContents, WebContentsView, nativeImage, utilityProcess, powerMonitor, nativeTheme, safeStorage, clipboard } = require('electron');
const fs   = require('fs');
const path = require('path');

const { createExtensionHost, checkCompatibility, ACTIVATION_TIMEOUT_MS } = require('./js/core/extension-host.cjs');
const { createExtensionPreferences } = require('./js/core/extension-preferences.cjs');
const { createExtensionCatalog, standInProblem, readManifest, oneLine, refusedFolders, developerFolderQuestion } = require('./js/core/extension-catalog.cjs');
const { compareVersions } = require('./js/core/extension-version.cjs');
const { createExtensionTrust } = require('./js/core/extension-trust.cjs');
const { loadTrustedKeys } = require('./js/core/extension-signing.cjs');
const links = require('./js/core/extension-links.cjs');
const { resolveDependencies, dependentsOf, normalizeDependencies, refOf } = require('./js/core/extension-dependencies.cjs');
const { createExtensionManager } = require('./js/core/extension-manager.cjs');
const { readStoreManifest, mediaType: storeMediaType, LIMITS: STORE_LIMITS } = require('./js/sdk/store.cjs');
const { createAtmosUpdater } = require('./js/core/atmos-update.cjs');
const { createOriginMoves } = require('./js/core/origin-moves.cjs');
const { powerAvailable, runPower } = require('./js/core/power.cjs');
const { controlPath, listenForControl, stampFile, fileReplaced, openFolderOf, installFileOf, snapLayoutsOf, atmosCommandOf, writeReply } = require('./js/core/session-control.cjs');
const { terminalEnv, loginShell, localPathOf, createTerminalHost } = require('./js/core/terminal-host.cjs');
const { createSnip, parsePpm } = require('./js/core/snip.cjs');
const { cropRgb } = require('./js/core/png-encode.cjs');
const { createFilesHost } = require('./js/core/files-host.cjs');
const { createPickerServer } = require('./js/core/files-picker.cjs');
const { createFileChooser } = require('./js/core/files-chooser.cjs');
const { searchTestEnv } = require('./js/core/files-search.cjs');
const { createFileIndex } = require('./js/core/files-index.cjs');
const { parseQuery: _parseSearch } = require('./js/core/files-search-query.cjs');
const _FILE_TAGS = require('./js/core/files-tags.cjs');
const { createRemovable } = require('./js/core/files-removable.cjs');
const { checkFacet: _checkFacet, checkFilters: _checkFilters, cleanRings: _cleanRings, cleanPlanet: _cleanPlanet } = require('./js/core/files-query.cjs');
const { createFilesPrefs } = require('./js/core/files-prefs.cjs');
const { appEnv: filesAppEnv, createOpener: createFileOpener } = require('./js/core/files-open.cjs');
const { createDisplayScale, readDisplayConf, readMonitor } = require('./js/core/display-scale.cjs');
const { createRecording, watchRecording } = require('./js/core/recording.cjs');
const { createCursorTheme } = require('./js/core/cursor-theme.cjs');
const { createAppLook } = require('./js/core/app-look.cjs');
const { createKeyboardLayout } = require('./js/core/keyboard-layout.cjs');
const { createMouseSettings } = require('./js/core/mouse-settings.cjs');
const { createSystemSettings } = require('./js/core/system-settings.cjs');
const { createSystemAbout } = require('./js/core/system-about.cjs');
const { handlerRuns } = require('./js/core/files-open.cjs');
const { readLuaReport, checkLuaReport } = require('./js/core/hyprland-lua-check.cjs');
const { createEffectsWatch } = require('./js/core/effects-scene.cjs');
const { createWindowArt } = require('./js/core/window-art.cjs');
const { requestSocketPath, createHyprRequest } = require('./js/core/hypr-request.cjs');
const { createSessionTray, NMCLI } = require('./js/core/session-tray.cjs');
const { createUpdateRetry } = require('./js/core/update-retry.cjs');
const { listSystemFonts, defaultFamilies } = require('./js/core/system-fonts.cjs');
const { createSourceFetch } = require('./js/core/source-fetch.cjs');
const { createExtensionStateStore } = require('./js/core/extension-state.cjs');
const { createShellState } = require('./js/core/shell-state.cjs');
const { createWallpaperSource } = require('./js/core/wallpaper-source.cjs');
const { createLockLook } = require('./js/core/lock-look.cjs');
const { BASELINE_BROWSER, SYSTEM_INVOKES, exportDetails, describeExports, sharingRisk, normalizePermissions } = require('./js/core/extension-permissions.cjs');
const { createFolderHandler } = require('./js/core/files-handler.cjs');
const { pathOfUri } = require('./js/core/files-places.cjs');
const { createLocationGate } = require('./js/core/location-gate.cjs');
const { createExtensionFetch } = require('./js/core/extension-fetch.cjs');
const frames = require('./js/core/extension-frames.cjs');
const { resolveContainedPath } = require('./js/core/path-security.cjs');
const { createWebHost } = require('./js/core/web-host.cjs');
const { sandboxState, webRefusal, communityRefusal } = require('./js/core/chromium-sandbox.cjs');
const { enableBlinkFeatures } = require('./js/core/blink-features.cjs');
const webPolicy = require('./js/core/web-policy.cjs');
const { fromAtmosPage, gated } = require('./js/core/ipc-gate.cjs');
const { ROLE, createWindowRoles } = require('./js/core/window-roles.cjs');
const { lua: hyprLua, TASKBAR_HEIGHT, HYPRCTL } = require('./js/core/hypr.cjs');
const { edgeLightLook, DEFAULT_EDGE_LIGHT_PRESET } = require('./js/core/edge-light-presets.cjs');
const { eventSocketPath, listenForEvents } = require('./js/core/hypr-events.cjs');
const { createWindowModel } = require('./js/core/windows.cjs');
const { createOwnWindows, roleOf: ownRoleOf } = require('./js/core/own-windows.cjs');
const { createAppCatalog } = require('./js/core/desktop-entries.cjs');
const { createTaskbarApps, isEntryKey } = require('./js/core/taskbar-apps.cjs');
const { createShellHost } = require('./js/core/shell-host.cjs');
const { watchVideoDecode } = require('./js/core/video-decode.cjs');
const { wallpaperHidden } = require('./js/core/wallpaper-visibility.cjs');
const { createSnipTimeline } = require('./js/core/snip-timeline.cjs');
const { Readable } = require('stream');
const { createPanelWindowHost, ownWindowTitle, ownWindowId } = require('./js/core/panel-window-host.cjs');
const { createPanelGeometry, fitOnScreen } = require('./js/core/panel-geometry.cjs');
const { createGlassMeasure } = require('./js/core/glass-measure.cjs');
const { createWindowIcons } = require('./js/core/window-icons.cjs');
const { createShellGuard } = require('./js/core/shell-guard.cjs');
const { SURFACE_TITLES, SURFACE_SIZES, surfaceWindowOptions, asksAsSurface, passPointerThrough } = require('./js/core/surface-windows.cjs');
const { createFrameRelay } = require('./js/core/frame-relay.cjs');
const { switcherEntries, shownEntries, createSwitcher, workspaceEntries, shownWorkspaces, createWorkspaceView, WORKSPACE_HOLD_KEYS } = require('./js/core/switcher.cjs');
const { createWindowPreviews } = require('./js/core/window-previews.cjs');
const { TO_DESKTOP, TO_SHELL, checkMessage, RAISES_DESKTOP, checkFlyout, SNAP_LAYOUTS, SNAP_ZONES, snapRect, SHELL_TITLES } = require('./js/core/shell-windows.cjs');
const { createClipboardHistory, createPictureDecoder, pasteKeys, KEEP_CHOICES, FORGET_CHOICES } = require('./js/core/clipboard-history.cjs');
const { findSystemBin } = require('./js/core/system-bin.cjs');
const { mimeFor: _mimeFor, readFileAtMost } = require('./js/core/protocol-files.cjs');
const { createInvokeAuthorizer } = require('./js/core/invoke-authorizer.cjs');
const { APP_ORIGIN: _APP_ORIGIN, isAppUrl: _isAppUrl, originOf: _originOf, mayOpenExternally, guardContents } = require('./js/core/app-navigation.cjs');
const { createFrameAccess, createAtmosExtHandler } = require('./js/core/atmos-ext-protocol.cjs');
const { createExtensionFiles } = require('./js/core/extension-files.cjs');

let _extensionPreferences = null;
let _startupDisabled = { plugin: new Set(), service: new Set() };

// Chromium's sandbox (chromium-sandbox.cjs): read from the command line
// Chromium runs with. Off (--no-sandbox, which the AppImage's launcher adds
// where user namespaces are off), Atmos still starts, as it's the whole
// desktop on Linux, but opens no web pages (the web host's refuseWeb), and
// says why: at the top of Settings, under the version, and once in the log.
const _sandbox = sandboxState({ hasSwitch: name => app.commandLine.hasSwitch(name), argv: process.argv, env: process.env, isPackaged: app.isPackaged });
const _webRefusal = webRefusal(_sandbox);
// Nor do sandboxed extensions load then (their frames are someone else's code).
const _communityRefusal = communityRefusal(_sandbox);

// A middle click scrolls, as on Windows (blink-features.cjs: Chromium has
// autoscroll off on Linux), in Atmos's pages and Atmos Browser's alike.
enableBlinkFeatures(app.commandLine);

// A detached launch can outlive the terminal that supplied stdout.
// Do not turn a diagnostic write to that closed pipe into an app crash.
for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', error => {
    if (error.code !== 'EPIPE') throw error;
  });
}

// A promise nothing waited on that failed (a stray openExternal, a send to a
// window going away): said in the log with where it came from, never a crash
// of the whole desktop.
process.on('unhandledRejection', reason => {
  console.error('[main] unhandled rejection:', reason instanceof Error ? reason.stack || reason.message : reason);
});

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
 * from blobs and data URLs; the network reaches only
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
  for (const entry of _catalog.list('services').filter(item => item.access === 'system')) {
    for (const host of entry.manifest?.permissions?.network || []) {
      if (typeof host === 'string' && /^(\*\.)?[a-z0-9.-]+$/i.test(host)) hosts.add(`https://${host}`);
    }
  }
  _appPageCspValue = [
    "default-src 'self'",
    `script-src 'self' ${importMapHash}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: atmos-ext: atmos-files:",
    "media-src 'self' data: blob: atmos-wallpaper: atmos-files:",
    "font-src 'self' data: blob:",
    `connect-src 'self' data: blob: ${[...hosts].join(' ')}`.trim(),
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
const WINDOW_ICON = path.join(__dirname, 'assets', 'icon-linux.png');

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

  if (powerAvailable()) {
    _watchNetwork(win);

    // The session's control channel (linux/atmos-control): the media keys
    // go to the page (onMediaKey), a reload as rev/reload.
    const file = controlPath();
    const control = file && listenForControl({
      file,
      mkfifo: target => require('child_process').execFileSync('/usr/bin/mkfifo', ['-m', '600', target]),
      onCommand: command => {
        if (win.isDestroyed()) return;
        // The `atmos` command (linux/atmos): a line for the command bar, or a file as the wallpaper; answered in
        // replies/<id> (session-control.cjs writeReply), which it waits on.
        const asked = atmosCommandOf(command);
        if (asked?.file) {
          _wallpaperAnswer(asked.file).then(answer => writeReply(file, asked.id, answer.ok, answer.text));
          return;
        }
        if (asked) {
          _runTyped(asked.text).then(answer => writeReply(file, asked.id, answer.ok, answer.text));
          return;
        }
        // A folder another app opens with Atmos Files (its desktop entry: files-handler.cjs).
        const folder = openFolderOf(command);
        if (folder !== null) { void _openFolderFromApp(folder); return; }
        // A .atmos file opened from another app (atmos-extension-install.desktop).
        const extensionFile = installFileOf(command);
        if (extensionFile !== null) { void _installFromApp(extensionFile); return; }
        // An app's window's maximise button, in the title bar Atmos's compositor puts on it: its snap layouts.
        const snap = snapLayoutsOf(command);
        if (snap) { _snapLayoutsOfApp(snap); return; }
        if (command === 'reload') _reloadAtmos(win);
        // The snipping tool's keys; "-ready": hyprland.lua has hidden the pointer already (atmosSnip), so no wait.
        else if (command.startsWith('snip')) {
          const ready = command.endsWith('-ready');
          const word = ready ? command.slice(0, -'-ready'.length) : command;
          void _takeScreenshot(win, { snip: 'region', 'snip-window': 'window', 'snip-screen': 'screen' }[word], { cursorHidden: ready });
        }
        else if (command.startsWith('switcher-') || command.startsWith('workspaces')) _switcherCommand(command);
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
// Installed extensions live in ~/.config/atmos/{plugins,services}. One
// (Atmos's own keys: core/trusted-keys.json). The highest version of an id wins;
// what's installed needs your approval. See
// extension-catalog.cjs and extension-signing.cjs. The handlers below only
// list what is present; frames load extensions' files over atmos-ext://.
const _installedRoots = {};

function _bundledRoot(kind) {
  // A packaged Atmos never takes its bundled extensions from elsewhere.
  const flag = app.isPackaged ? null : process.argv.find(arg => arg.startsWith('--extensions-root='));
  if (flag) return path.join(path.resolve(flag.slice('--extensions-root='.length)), kind);
  // Extensions have repositories of their own: a folder of them, for Atmos from source (scripts/e2e/isolate.cjs sets it).
  if (!app.isPackaged && process.env.ATMOS_EXTENSIONS_ROOT) return path.join(path.resolve(process.env.ATMOS_EXTENSIONS_ROOT), kind);
  return app.isPackaged
    ? path.join(process.resourcesPath, 'extensions', kind)
    : path.join(__dirname, '..', kind);
}

function _installBase() {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(process.env.HOME, '.config'), 'atmos');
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

/** ~/.config/atmos/<kind> — where installed extensions go. */
function _installedRoot(kind) {
  if (_installedRoots[kind]) return _installedRoots[kind];
  const base = _installBase();
  const dir = kind === 'services' ? _migrateLegacyServicesDir(base) : path.join(base, kind);
  fs.mkdirSync(dir, { recursive: true });
  _installedRoots[kind] = dir;
  return dir;
}

// Atmos's own keys (they sign its update index, and may say "atmos"). Unpackaged (development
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

// The AppImage carries Core and the system services built in; every other
// extension is a package. A release build downloads them from Atmos's own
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
// none since the Browser left (3 Nov). A build carries them (scripts/after-pack.cjs), so they
// are there from the first start, never offered in the picker, switched off
// rather than removed, and the built-in panel is the one Atmos opens on. Only
// Atmos's own copy counts: a sandboxed extension can't take the id.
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

/** Whether this catalog entry is one of the extensions Atmos ships with (Atmos's own copy of it). */
function _isBuiltIn(entry) {
  return !!entry && (entry.source === 'bundled' || entry.signature?.known === true) && _BUILT_IN[entry.kind]?.has(entry.id) === true;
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

// Downloads from sources (indexes, packages, Atmos's own AppImage): Atmos's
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

/** A package from a web source, written to `file` as it comes (never held in this process). */
async function _downloadSourceFile(url, file, maxBytes) {
  const release = _GITHUB_RELEASES && /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/latest\/download\/([^/]+)$/.exec(url);
  if (release) {
    const from = path.join(_GITHUB_RELEASES, release[1], release[2], release[3]);
    if (!from.startsWith(_GITHUB_RELEASES + path.sep)) throw new Error('Not found');
    if ((await fs.promises.stat(from)).size > maxBytes) throw new Error(`${release[3]} is too large`);
    await fs.promises.copyFile(from, file);
    return;
  }
  await _sources.downloadToFile(url, file, { maxBytes });
}

const _manager = createExtensionManager({
  userData: app.getPath('userData'),
  installedRoot: _installedRoot,
  trustedKeys: _trustedKeys,
  // Unpackaged, --no-built-in-sources leaves the Atmos's own source (GitHub) out: an end-to-end run reaches no network.
  builtInSourceFiles: !app.isPackaged && process.argv.includes('--no-built-in-sources') ? [] : [_BUILT_IN_SOURCES_FILE],
  extraSources: _sessionSources(),
  seedSources: _seedSources(),
  setupSources: _setupSources(),
  fetchUrl: _fetchSourceFile,
  downloadUrl: _downloadSourceFile,
  // A stand-in is the own copy behind it, as far as installing,
  // updating and removing go.
  installed: () => [..._catalog.list('plugins'), ..._catalog.list('services')].map(entry => ({
    ...(entry.standIn ? entry.standIn.base : entry), loadable: _trust?.get(entry)?.loadable !== false, active: _isActive(entry),
  })),
  // Built in (core/built-in-extensions.json; none since 28 Oct): never offered in the picker or installed over.
  builtIn: (kind, id) => _BUILT_IN[kind]?.has(id) === true,
  appVersion: app.getVersion(),
});

// ── Atmos updating itself (atmos-update.cjs) ─────────────────────────────

let _sessionEnding = false;     // the computer is shutting down: install nothing on the way out
let _installOnQuit = false;     // "Restart to update": install as Atmos quits, and start it again
let _relaunching = false;       // Atmos restarts itself (app.relaunch): install nothing on the way out
let _started = false;           // the window is up (a second instance quits before it)

/**
 * Unpackaged, --update-test-install=<file> (end-to-end runs): what an update
 * would have started is written to <file> instead (a relaunch from the
 * AppImage put in place).
 */
function _updateTestFile() {
  if (app.isPackaged) return null;
  const flag = process.argv.find(arg => arg.startsWith('--update-test-install='));
  return flag ? path.resolve(flag.slice('--update-test-install='.length)) : null;
}

/**
 * Unpackaged, for the end-to-end runs: --update-test-appimage=<file> is the
 * AppImage an update replaces (a relaunch from it is written to the
 * --update-test-install record instead).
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
  if (!app.isPackaged || !file || !path.isAbsolute(file)) return null;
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
// Atmos session on Hyprland, unless Settings → Desktop turned them off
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
  const answer = await _runProgram(HYPRCTL, ['eval', hyprLua.luaReport()]);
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
const _startedFrom = stampFile(process.env.APPIMAGE);

/**
 * Start Atmos again once it has quit (app.relaunch): from an AppImage, its
 * file, not the mount the running copy sees as its program, which is gone
 * once it exits; `from` names another file to start (an AppImage just put
 * in place). In the Atmos session, left to the session: Atmos exits with
 * SESSION_RESTART_CODE and atmos-run starts the AppImage again.
 */
function _relaunchAtmos(from = null) {
  if (_inSession) { _sessionRestart = true; return; }
  const appImage = from || (app.isPackaged ? process.env.APPIMAGE : null);
  app.relaunch(appImage ? { execPath: appImage, args: process.argv.slice(1) } : undefined);
}

/**
 * How this copy of Atmos is installed, for updating itself: an AppImage it
 * can replace. Null when it can't update itself: running from source, an
 * AppImage it can't write, a folder build.
 */
function _updateInstall() {
  if (!app.isPackaged) {
    const appImage = _updateTestFlag('update-test-appimage');
    return appImage ? { appImage: path.resolve(appImage) } : null;
  }
  const appImage = _appImageFile();
  return appImage ? { appImage } : null;
}

/** Where a new AppImage is downloaded (not "atmos-updater", which is electron-builder's own). */
function _updateDownloadDir() {
  return path.join(app.getPath('userData'), 'atmos-updates');
}

const _updater = createAtmosUpdater({
  appVersion: app.getVersion(),
  stateFile: path.join(app.getPath('userData'), 'atmos-update.json'),
  downloadDir: _updateDownloadDir(),
  install: _updateInstall(),
  download: (url, file, options) => _sources.downloadToFile(url, file, options),
  // An AppImage replaced for "Restart to update": started again from its file.
  relaunchFrom: file => {
    const testFile = _updateTestFile();
    if (testFile) fs.writeFileSync(testFile, JSON.stringify({ relaunchFrom: file, at: new Date().toISOString() }));
    else _relaunchAtmos(file);
  },
  onChange: () => { if (_started) _broadcastManager(); },
});

/**
 * "Restart to update": the downloaded AppImage must still match (said at
 * once if not); Atmos then quits as usual, its pages closing first, and the
 * AppImage is put in place once the windows are gone (will-quit) and Atmos
 * started again from it.
 */
function _quitToInstall() {
  _updater.checkReady();
  _installOnQuit = true;
  console.log(`[update] quitting to install Atmos ${_updater.state().version}`);
  setImmediate(() => app.quit());
}

/**
 * An update downloaded two days ago and still not installed (Atmos left
 * open): one notification, which opens
 * Settings → Extensions.
 */
const _nudges = new Set(); // kept referenced until closed, so clicks arrive
function _nudgeAboutUpdate() {
  // The Atmos session has no notifications (3 Nov 2026): the taskbar's dot says so there.
  if (powerAvailable() || !Notification.isSupported()) return;
  const version = _updater.nudgeDue();
  if (!version) return;
  const notification = new Notification({
    title: `Atmos ${version} is ready to install`,
    body: 'It installs when you quit Atmos, or restart it now. It brings Chromium\'s latest security fixes.',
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
// are, as sandboxed extensions without asking for approval, and reloaded
// when their files change (_watchDeveloperFolders). Packaged builds accept
// them too: they grant nothing a folder in ~/.config/atmos/plugins and an
// approval wouldn't.
function _developerFolders(kind) {
  const flag = kind === 'plugins' ? '--dev-extension=' : '--dev-service=';
  return process.argv.filter(arg => arg.startsWith(flag)).map(arg => path.resolve(arg.slice(flag.length)));
}

// Core's own extension settings: what's switched off, and (21 October 2026)
// the developer folders the user let stand in for a plugin.
const _PREFERENCES_FILE = path.join(app.getPath('userData'), 'extension-preferences.json');

// Stand-ins as they were when the catalog first listed this session: one
// approved or cleared since applies at the next start.
let _startupStandIns = null;
function _standInsThisSession() {
  _startupStandIns ??= createExtensionPreferences(_PREFERENCES_FILE).standIns();
  return _startupStandIns;
}

const _catalog = createExtensionCatalog({
  coreRoot: kind => (kind === 'services' ? _SYSTEM_ROOT : null),
  bundledRoot: _bundledRoot, installedRoot: _installedRoot, previousRoot: _manager.previousRoot, trustedKeys: _trustedKeys,
  developerFolders: _developerFolders,
  // Plugins only: the catalog never asks for services.
  standIns: _standInsThisSession,
});

let _trust = null;

/** Whether an extension is switched off for this session. System extensions never are. */
function _isStartupDisabled(entry) {
  return entry.access !== 'system' && _startupDisabled[entry.kind].has(entry.id);
}

/** A sandboxed extension kept from loading while Chromium's sandbox is off (chromium-sandbox.cjs). */
function _refusedForSandbox(entry) {
  return !!_communityRefusal && entry.access === 'sandboxed';
}

/** Switched on and trusted, before dependencies are considered. */
function _isUsableAlone(entry) {
  return !_isStartupDisabled(entry) && _trust?.get(entry)?.loadable !== false && !_activationFailures.has(refOf(entry))
    && !_stoppedNow.has(refOf(entry)) && !_refusedForSandbox(entry);
}

// Sandboxed extensions whose approval was removed this session, or that you
// removed: stopped at once (_stopNow) and not running again until the next start.
const _stoppedNow = new Set();
// Of those, the ones stopped because you removed them (extensions:remove).
const _removedNow = new Set();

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
    : _removedNow.has(refOf(entry)) ? 'is being removed'
    : _stoppedNow.has(refOf(entry)) ? 'was stopped (its approval was removed)'
    : _refusedForSandbox(entry) ? 'isn’t loaded: Chromium’s sandbox isn’t running'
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
    // Same fallback as Settings' own labels: "market-data" → "Market Data".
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
        const system = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id)?.access === 'system';
        return { ref: dep.ref, name: label(dep.ref), range: dep.range, optional: dep.optional, system };
      }),
    dependencyProblems: _activationFailures.has(refOf(entry)) ? [_activationFailures.get(refOf(entry))] : state?.problems || [],
    activationFailed: _activationFailures.has(refOf(entry)),
    optionalMissing: (state?.optionalMissing || []).map(label),
    usedBy: (_dependents.get(refOf(entry)) || []).map(item => ({ ref: item.ref, name: label(item.ref), optional: item.optional })),
    removable: (entry.standIn?.base || entry).source === 'installed' || (entry.standIn?.base || entry).source === 'previous',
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
  if (!app.isReady()) return null;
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
    // Extensions waiting for you (switched off since: no).
    if (['pending', 'changed'].includes(trust?.status)
      && !trust.approvalChanged && !switchedOff[entry.kind].has(entry.id)) {
      approvals.push({ kind: entry.kind, id: entry.id, name, status: trust.status });
      continue;
    }
    const deps = _dependencyState?.get(refOf(entry));
    if (_refusedForSandbox(entry)) problems.push({ kind: entry.kind, id: entry.id, name, reason: _communityRefusal });
    else if (trust && !trust.loadable && ['tampered', 'blocked', 'incompatible'].includes(trust.status)) problems.push({ kind: entry.kind, id: entry.id, name, reason: trust.reason });
    else if (_activationFailures.has(refOf(entry))) problems.push({ kind: entry.kind, id: entry.id, name, reason: _activationFailures.get(refOf(entry)) });
    else if (trust?.fellBackFrom) problems.push({ kind: entry.kind, id: entry.id, name, reason: `version ${trust.fellBackFrom.version} couldn't load` });
    // One stopped this session (removed, or its approval removed) isn't a problem of its own: its card says so.
    else if (deps && !deps.ok && trust?.loadable && !_stoppedNow.has(refOf(entry))) problems.push({ kind: entry.kind, id: entry.id, name, reason: deps.problems[0] });
    // A developer folder the user let stand in for it that couldn't (while the setting still names it).
    else if (entry.standInRefused && _describeStandIn(entry).standInSetting === entry.standInRefused.folder) {
      problems.push({ kind: entry.kind, id: entry.id, name, reason: `its developer folder didn't stand in: ${entry.standInRefused.reason}` });
    }
    else if (_originMoves.problems.has(refOf(entry))) problems.push({ kind: entry.kind, id: entry.id, name, reason: _originMoves.problems.get(refOf(entry)) });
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

/** Atmos's desktop window (role desktop), not whichever window came first. */
function _desktopWindow() {
  const contents = _roles.contentsOf([ROLE.desktop])[0];
  return contents ? BrowserWindow.fromWebContents(contents) : null;
}

/**
 * The Atmos window, to send the page what changed. Not every BrowserWindow:
 * a sign-in pop-up a web page opened in Atmos Browser is one too, and what
 * Atmos tells its page (the extensions, their folders, what's waiting) is
 * none of that page's business.
 */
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
 * its own: download what it had from the Atmos's own source, stage it, and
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
    // What an extension Atmos comes with recommends, the first time it does,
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
// The folders an extension was given (atmos.folders), for its page in Settings, and one taken back there.
_managerHandler('given-folders', (kind, id) => _folderGrants().list(`${kind === 'service' ? 'service' : 'plugin'}:${String(id)}`));
_managerHandler('forget-given-folder', (kind, id, folder) => {
  const ref = `${kind === 'service' ? 'service' : 'plugin'}:${String(id)}`;
  const forgotten = _folderGrants().forget(ref, String(folder));
  if (forgotten) console.log(`[extensions] ${ref} no longer has ${folder} (taken back in Settings)`);
  return forgotten;
});
_managerHandler('check-updates', () => _checkForUpdates());
_managerHandler('install', async (kind, id) => {
  const result = await _manager.install(kind, id);
  return { changes: result.changes, ..._broadcastManager(result.status) };
});
_managerHandler('remove', (kind, id, options) => {
  const status = _manager.remove(kind, id, { deleteData: options?.deleteData === true });
  // Gone from use now where that's safe; deleted at the next start either way.
  try { _stopRemovedNow(kind, id); } catch (error) { console.warn(`[extensions] ${kind} '${id}' is removed at the next start; it couldn't stop now (${error.message})`); }
  return _broadcastManager(status);
});
_managerHandler('cancel', (kind, id) => _broadcastManager(_manager.cancel(kind, id)));
// A picture of an extension's for Settings → Extensions (store.cjs: 'banner', 'icon', 'screenshot' n), as a data:
// address: from the copy installed here when it has one (its own files, named by its extension.json), else from the
// source that offers it, checked against that source's index. Null when it has none.
_managerHandler('media', async (kind, id, role, n) => {
  if (!['plugin', 'service'].includes(kind) || typeof id !== 'string' || !['banner', 'icon', 'screenshot'].includes(role)) return null;
  const index = Number.isInteger(n) && n >= 0 ? n : 0;
  const entry = _catalog.find(`${kind}s`, id);
  if (entry?.path && entry.manifest && !entry.manifest.invalid) {
    const { fields } = readStoreManifest(entry.manifest);
    const file = role === 'screenshot' ? fields.screenshots[index] : fields[role];
    const type = file && storeMediaType(file, role);
    if (type) {
      try {
        const root = fs.realpathSync(entry.path);
        const full = fs.realpathSync(path.join(root, ...file.split('/')));
        if (full.startsWith(`${root}${path.sep}`) && fs.statSync(full).size <= STORE_LIMITS[role]) {
          return `data:${type};base64,${fs.readFileSync(full).toString('base64')}`;
        }
      } catch { /* not there: the source's copy, if any */ }
    }
  }
  const found = await _manager.media(kind, id, role, index);
  return found ? `data:${found.type};base64,${found.data.toString('base64')}` : null;
});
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
// Settings → Extensions → Add from file: main asks which files, so the page
// never names a path. Each is checked as a repository's package is, installed
// at the next start, then reviewed; one failing doesn't stop the others, and
// what one needs another can bring (extension-manager.cjs installFromFiles).
// The page gets each file's name and outcome, and what's still missing.
_page.handle('extensions:add-file', [ROLE.desktop], async event => {
  const { canceled, filePaths } = await _choose(event, {
    title: 'Add extensions from files', buttonLabel: 'Add', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Atmos extensions', extensions: ['atmos'] }],
  });
  if (canceled || !filePaths?.length) return { canceled: true };
  const result = await _manager.installFromFiles(filePaths);
  for (const [index, outcome] of result.results.entries()) {
    if (outcome.error) console.warn(`[extensions] couldn't add ${filePaths[index]}: ${outcome.error}`);
    else console.log(`[extensions] added from ${filePaths[index]}: ${outcome.changes.map(change => `${change.kind} '${change.id}' ${change.version}`).join(', ')}`);
  }
  // A new one is installed now, and waits for your approval in the list (approved, it starts at once).
  const now = new Set(_installNewNow(result.changes).map(entry => `${entry.kind}:${entry.id}`));
  // An update of one running now: asked, and put in place now when it can be.
  const parent = _settingsParent(event);
  const show = options => (parent ? dialog.showMessageBox(parent, { noLink: true, ...options }) : dialog.showMessageBox({ noLink: true, ...options }));
  for (const change of result.changes) {
    const running = now.has(`${change.kind}:${change.id}`) ? null : _catalog.find(`${change.kind}s`, change.id);
    if (running && running.version !== change.version && await _offerUpdateNow(running, change, show)) now.add(`${change.kind}:${change.id}`);
  }
  const marked = change => ({ ...change, now: now.has(`${change.kind}:${change.id}`) });
  const results = result.results.map(outcome => (outcome?.changes ? { ...outcome, changes: outcome.changes.map(marked) } : outcome));
  return { results, changes: result.changes.map(marked), missing: result.missing, ..._broadcastManager() };
});

/**
 * Staged installs of extensions this Atmos doesn't have yet, put in place
 * now rather than at the next start: listed and assessed as the start
 * would have (waiting for approval). An update, or a removal, still waits
 * for the next start (the copy running now stays until then). Returns the
 * new catalog entries.
 */
function _installNewNow(changes) {
  const fresh = (changes || []).filter(change => ['plugin', 'service'].includes(change.kind)
    && !_catalog.find(`${change.kind}s`, change.id));
  if (!fresh.length) return [];
  const added = [];
  for (const change of _manager.applyPending({ only: new Set(fresh.map(change => `${change.kind}:${change.id}`)) })) {
    if (change.action !== 'install') continue;
    const entry = _catalog.addInstalled(`${change.kind}s`, change.id);
    if (!entry) continue;
    _trust.reassess(`${change.kind}s`, entry);
    added.push(entry);
    console.log(`[extensions] installed ${change.kind} '${change.id}' ${change.version} now (new here: nothing to replace)`);
  }
  return added;
}

/**
 * Why the update of `entry` staged in `staged` can't replace it while Atmos
 * runs, or null when it can: both sandboxed, frames alone (no main.cjs),
 * installed here (not a stand-in, not Atmos's own), the same surfaces. Then
 * its frames reload from the new files, as a developer folder's do.
 */
function _updateNowProblem(entry, staged) {
  if (!entry || entry.source !== 'installed' || entry.standIn) return 'it isn\u2019t an installed copy';
  if (!staged) return 'its update isn\u2019t staged';
  if (_removedNow.has(refOf(entry)) || _stoppedNow.has(refOf(entry))) return 'it was stopped this session';
  const next = _catalog.peek(`${entry.kind}s`, entry.id, staged);
  for (const item of [entry, next]) {
    if (item.access !== 'sandboxed' || fs.existsSync(path.join(item.path, 'main.cjs')) || frames.resolveRuntime(item) !== 'frame') return 'it has main-process code';
  }
  const shape = item => JSON.stringify([frames.describeContributions(item, _filesOf(item)), frames.describeBindings(item)]);
  try { if (shape(entry) !== shape(next)) return 'its surfaces changed'; } catch (error) { return error.message; }
  _extensionFiles.forget(next);
  return null;
}

/**
 * An update of a running extension, put in place now (from a .atmos file):
 * asked first with what it asks for, then its files replaced and its
 * frames reloaded. False when it has to wait for the next start (said why
 * in the log), or you said not now.
 */
async function _offerUpdateNow(entry, wanted, show) {
  const kindFolder = `${entry.kind}s`;
  const staged = _manager.stagedFolder(entry.kind, entry.id);
  const problem = _updateNowProblem(entry, staged);
  if (problem) { console.log(`[extensions] ${refOf(entry)} ${wanted.version} applies at the next start: ${problem}`); return false; }
  const preview = _trust.assess(kindFolder, _catalog.peek(kindFolder, entry.id, staged));
  // New files (an unsigned update's always are) wait for approval like a new install: this question is that approval.
  const awaiting = ['pending', 'changed'].includes(preview.status);
  if (!preview.loadable && !awaiting) { console.log(`[extensions] ${refOf(entry)} ${wanted.version} applies at the next start: ${preview.reason || preview.status}`); return false; }
  const name = oneLine(String(wanted.displayName || entry.manifest?.displayName || entry.id).slice(0, 80));
  const added = awaiting ? (preview.newPermissions || []) : [];
  const { response } = await show({
    type: 'question', buttons: ['Update now', 'At the next start'], defaultId: 0, cancelId: 1, title: 'Extensions',
    message: `Update ${name} to ${oneLine(wanted.version)}?`,
    detail: [
      `${name} ${oneLine(entry.version || '')} \u2192 ${oneLine(wanted.version)}`,
      added.length ? ['It now also asks to:', ...added.map(line => `\u2022 ${oneLine(line)}`)].join('\n') : 'It asks for nothing new.',
      'Its windows reload with the new version.',
    ].join('\n\n'),
  });
  if (response !== 0) return false;
  const done = _manager.applyPending({ only: new Set([refOf(entry)]) });
  if (!done.some(change => change.action === 'install')) return false;
  // The same entry, read again from its folder: everything that holds it sees the new version.
  const fresh = _catalog.peek(kindFolder, entry.id, entry.path);
  Object.assign(entry, { manifest: fresh.manifest, version: fresh.version, signature: fresh.signature, access: fresh.access });
  _extensionFiles.forget(entry);
  // Copies of the old files cached before extension files were served no-store: gone, so the reload runs the new code.
  try { await session.defaultSession.clearCache(); } catch { /* the reload still fetches what isn't cached */ }
  let trust = _trust.reassess(kindFolder, entry);
  if (['pending', 'changed'].includes(trust.status)) {
    _trust.approve(kindFolder, entry, trust.fingerprint);
    trust = _trust.reassess(kindFolder, entry);
  }
  _installBrowserPermissions(_activeEntries());
  _freshPanelIcons(entry);
  const description = _describeExtension(entry, _listedFiles(entry), new Set());
  for (const win of _atmosWindows()) win.webContents.send('extensions:developer-changed', { kind: entry.kind, id: entry.id, restart: !trust.loadable, extension: description });
  console.log(`[extensions] updated ${refOf(entry)} to ${entry.version} now (its frames reloaded)`);
  _broadcastManager();
  return true;
}

/**
 * A .atmos file opened from another app (atmos-control install: Files,
 * a browser's download, xdg-open, through atmos-extension-install.desktop):
 * checked as Settings' Add from file checks it, then one question, the
 * approval screen's: what it asks for. Install approves it and starts it
 * now; Cancel takes it away again. An update installs at the next start.
 */
let _installAsking = false;
async function _installFromApp(where) {
  let file;
  try { file = where.startsWith('file://') ? require('url').fileURLToPath(where) : path.resolve(where); } catch { return; }
  // Any program running as you can ask: one question at a time, never a pile.
  if (_installAsking || !file.endsWith('.atmos')) return;
  _installAsking = true;
  try {
    const focused = BrowserWindow.getFocusedWindow();
    const parent = focused && !focused.isDestroyed() && _atmosWindows().includes(focused) ? focused : null;
    const show = options => (parent ? dialog.showMessageBox(parent, { noLink: true, ...options }) : dialog.showMessageBox({ noLink: true, ...options }));
    const result = await _manager.installFromFiles([file]);
    const outcome = result.results[0];
    if (!outcome || outcome.error) {
      await show({ type: 'info', buttons: ['OK'], title: 'Extensions', message: 'Atmos can\u2019t install that file', detail: oneLine(outcome?.error || 'unknown problem') });
      return;
    }
    const added = _installNewNow(result.changes);
    const wanted = outcome.changes[0];
    const entry = added.find(item => item.kind === wanted.kind && item.id === wanted.id);
    const name = oneLine(String(wanted.displayName || wanted.id).slice(0, 80));
    _broadcastManager();
    if (!entry) {
      const running = _catalog.find(`${wanted.kind}s`, wanted.id);
      if (running && await _offerUpdateNow(running, wanted, show)) return;
      await show({ type: 'info', buttons: ['OK'], title: 'Extensions', message: `${name} ${oneLine(wanted.version)} is installed`, detail: 'It replaces the copy running now at Atmos\u2019s next start.' });
      return;
    }
    const assessed = _trust.get(entry);
    if (assessed && !assessed.loadable && assessed.status !== 'pending') {
      await show({ type: 'info', buttons: ['OK'], title: 'Extensions', message: `${name} can\u2019t run here`, detail: oneLine(assessed.reason || assessed.status) });
      return;
    }
    const signed = entry.signature?.status === 'verified' ? `Signed by ${oneLine(entry.signature.publisher || entry.manifest?.publisher || 'its author')}.` : 'Not signed: install it only if you know where it came from.';
    const { response } = await show({
      type: 'question', buttons: ['Install', 'Cancel'], defaultId: 0, cancelId: 1, title: 'Extensions',
      message: `Install ${name}?`,
      detail: [`${name} ${oneLine(wanted.version)} (${wanted.kind} '${wanted.id}')`, ['It asks to:', ...(assessed?.permissionSummary || []).map(line => `\u2022 ${oneLine(line)}`)].join('\n'), signed].join('\n\n'),
    });
    const kindFolder = `${entry.kind}s`;
    if (response !== 0) {
      try { _manager.remove(entry.kind, entry.id, { deleteData: true }); } catch (error) { console.warn(`[extensions] ${entry.kind} '${entry.id}' not installed after all; it couldn't be taken away (${error.message})`); }
      console.log(`[extensions] ${entry.kind} '${entry.id}' opened from a file and cancelled: removed at the next start`);
      _broadcastManager();
      return;
    }
    let loaded = null;
    if (assessed?.status === 'pending') _trust.approve(kindFolder, entry, assessed.fingerprint);
    try { loaded = _loadApprovedNow(kindFolder, entry); } catch (error) { console.warn(`[extensions] ${entry.kind} '${entry.id}' approved; it loads at the next start (${error.message})`); }
    if (loaded) {
      for (const win of _atmosWindows()) win.webContents.send('extensions:loaded', loaded);
      _refreshPanelWindows();
    } else {
      await show({ type: 'info', buttons: ['OK'], title: 'Extensions', message: `${name} is installed`, detail: entry.access === 'full' ? 'It has full access, which starts with Atmos: it runs from Atmos\u2019s next start.' : 'It runs from Atmos\u2019s next start.' });
    }
    _broadcastManager();
  } catch (error) {
    console.warn(`[extensions] couldn't install ${file}: ${error.message}`);
  } finally {
    _installAsking = false;
  }
}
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
  // A stand-in's frame isn't the update's (its record stays as it is).
  if (_catalog.find(kind === 'plugin' ? 'plugins' : 'services', String(id))?.standIn) return false;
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
  // What comes with Atmos already (core/built-in-extensions.json), for the picker to say so.
  const builtIn = _catalog.list('plugins').filter(entry => _isBuiltIn(entry))
    .map(entry => ({ id: entry.id, displayName: entry.manifest?.displayName || entry.id }));
  let packages;
  try {
    packages = (await _manager.seedPackages()).map(item => ({
      kind: item.kind, id: item.id, version: item.version, displayName: item.displayName, description: item.description,
      dependencies: item.named,
    }));
  } catch (error) {
    // Offline, or the source can't be reached: nothing asked now (28 Oct: the shell is released alone, so there may
    // be nothing to choose; it opened Settings on a page saying the list couldn't be reached), asked at the next start.
    console.warn('[extensions] the first-run choice waits for a source to be reached:', error.message);
    return { needed: false, packages: [], upgradeDownloaded: _upgradeDownloaded };
  }
  // No plugin on offer (the shell released alone): no picker, and nothing to ask again.
  if (!packages.some(item => item.kind === 'plugin')) {
    _manager.finishSetup('nothing offered');
    return { needed: false, packages: [], upgradeDownloaded: _upgradeDownloaded };
  }
  return { needed: true, builtIn, packages };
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
// persist.js's blob: appearance, panels, the taskbar. Kept here,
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
// The lock screen's look (lock-look.cjs): the theme's colours, font and corners
// and a still of the wallpaper, sent by Atmos's page as they change, kept in
// lock/ for linux/atmos-lock to read at Super+L and when the computer starts.
// In the Atmos session only: elsewhere false, and the page stops sending.
const _lockLook = createLockLook({ folder: path.join(app.getPath('userData'), 'lock') });
_page.handle('lock:look', [ROLE.desktop], (_event, look) => (_inSession ? _lockLook.save(look) : false));
// A video wallpaper is played from where it is: its address is the main
// process's (atmos-wallpaper://current/<n>, a new n for each video so
// nothing is played from a cache), and only the one video remembered is
// served there.
let _wallpaperVideoGeneration = 0;
const _wallpaperVideoReply = () => {
  const video = _wallpaperSource.currentVideo();
  return video ? { url: `atmos-wallpaper://current/${_wallpaperVideoGeneration}`, name: video.name, type: video.type } : null;
};
_page.handle('wallpaper:next', [ROLE.desktop], async () => {
  const next = await _wallpaperSource.next();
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
      // Never through a link, never waiting on a FIFO put in its place since it was checked.
      const stream = fs.createReadStream(opened.path, { start: opened.start, end: opened.end, flags: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK });
      return new Response(Readable.toWeb(stream), { status: opened.status, headers });
    } catch (error) {
      console.warn('[wallpaper] video request failed:', error.message);
      return new Response('Not found', { status: 404 });
    }
  });
}

// ── Extensions' effects (SDK 1.12) ───────────────────────────────────────────
// Their window is the desktop page's own (surface-window.js 'effects', open
// while one runs; effects-layer.js), over the work area. While it's open,
// where the apps' windows are is read from hyprland.lua several times a
// second and told to the page as it changes, in that window's coordinates
// (effects-scene.cjs): Hyprland says nothing as a window moves.
// Asked many times a second while an effect runs: on Hyprland's request socket (hypr-request.cjs), not a
// hyprctl process each time; hyprctl only if the socket can't be reached, or didn't answer in time, so only for
// reads and for what's the same done twice (a shape told again); anything else goes through _hyprEval.
const _hyprRequest = createHyprRequest({ socketPath: requestSocketPath() });
async function _hyprEvalOften(lua) {
  try {
    return await _hyprRequest(`/eval ${lua}`);
  } catch {
    const answer = await _runProgram(HYPRCTL, ['eval', lua]);
    return `${answer.stdout}\n${answer.stderr}`;
  }
}
/**
 * Lua for Hyprland that changes something (a window placed, raised, given the keyboard; the look told): on the same
 * socket, so no hyprctl process for each (12 Nov: 3.4 ms a process against 0.08 ms a request, measured on the running
 * desktop). hyprctl only if Hyprland was never sent it: one it was sent and didn't answer in time may have run, and
 * isn't run again. Resolves with Hyprland's answer ("ok", or what it refused it with).
 */
async function _hyprEval(lua) {
  try {
    return (await _hyprRequest(`/eval ${lua}`)).trim();
  } catch (error) {
    if (error?.asked) throw error;
    const result = await _runProgram(HYPRCTL, ['eval', lua]);
    if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || `hyprctl exited ${result.code}`);
    return result.stdout.trim();
  }
}
/** The same, refused unless Hyprland says "ok" (the shell's and the panels' hosts, own-windows.cjs). */
async function _hyprEvalOk(lua) {
  const answer = await _hyprEval(lua);
  if (answer !== 'ok') throw new Error(answer || 'Hyprland refused it');
}
const _effectsWatch = createEffectsWatch({
  area: () => _workArea(),
  ask: () => _hyprEvalOften(hyprLua.effectsReport()),
  tell: scene => { for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('effects:scene', scene); },
});
// Their pixel art on the windows' tops (atmos.surface.setWindowArt; window-art.cjs), drawn by Atmos's compositor
// with each window: written to $XDG_RUNTIME_DIR/atmos/window-art (0600, replaced by a rename) for it to read.
const _WINDOW_ART = (() => {
  const runtime = process.env.XDG_RUNTIME_DIR || (process.getuid ? `/run/user/${process.getuid()}` : null);
  return runtime ? path.join(runtime, 'atmos', 'window-art') : null;
})();
const _windowArt = createWindowArt({
  stableOf: id => _effectsWatch.stableOf(id),
  write: async bytes => {
    if (!_WINDOW_ART) throw new Error('no runtime folder');
    await fs.promises.mkdir(path.dirname(_WINDOW_ART), { recursive: true, mode: 0o700 });
    const temporary = `${_WINDOW_ART}.${process.pid}.tmp`;
    await fs.promises.writeFile(temporary, bytes, { mode: 0o600 });
    await fs.promises.rename(temporary, _WINDOW_ART);
  },
  run: () => _hyprEvalOften(hyprLua.windowArt()),
});
_page.handle('effects:art', [ROLE.desktop], (_event, owner, art) => (_inSession ? _windowArt.set(owner, art) : false));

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
// hyprland.lua's timers (the shell's 50 ms and 20 ms) stopped while locked;
// told unlocked as Atmos starts too, in case a lock ended while it wasn't running.
function _tellShellPaused() {
  if (!_inSession || !process.env.HYPRLAND_INSTANCE_SIGNATURE) return;
  void _hyprEvalOften(hyprLua.shellPaused(_screenLocked)).catch(() => {});
}
/** The screen locked or unlocked (atmos-lock says so); while locked, the locker looked for every 5 s, in case "unlocked" never comes. */
function _setScreenLocked(locked) {
  _screenLocked = locked === true;
  _effectsWatch.locked(_screenLocked);
  _tellShellPaused();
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
// An extension reaches another's IPC handlers, events and exposed methods
// only when it declares it in "permissions.invokes" and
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
    // Atmos's own calls (atmos.wallpaper, atmos.location…): Core in between,
    // nothing the other extension shares. The permissions list says them.
    if (Object.hasOwn(SYSTEM_INVOKES, target)) continue;
    const owner = _entryOf(target);
    const name = owner?.manifest?.displayName || target.split(':')[1];
    if (!owner) { lines.push(`${name}: not installed`); continue; }
    // The Wallpaper and Audio system services are Atmos's own SDK calls, and
    // a library without a main.cjs is only code the extension imports:
    // nothing to share.
    if (owner.access === 'system' || (owner.manifest?.library === true && !_trust?.get(owner)?.hasMain)) continue;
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
      : `${name} shares nothing with ${entry.access === 'sandboxed' ? 'community' : 'other'} extensions`);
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
  // A sandboxed extension without a block shares with extensions with full access only.
  if (shares === null && entry.access !== 'system') {
    let offers = !!_trust?.get(entry)?.hasMain;
    try { offers ||= frames.describeContributions(entry, _filesOf(entry)).some(item => item.surface === 'boot'); } catch { /* no surfaces to speak of */ }
    shares = offers ? ['Extensions with full access can use everything it offers (it doesn\u2019t list what it shares)'] : [];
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
    // Full access only to show web pages (extension-access.mjs): Settings's warning says so.
    webOnly: trust.webOnly === true,
    fingerprint: trust.fingerprint || null,
    approvalChanged: trust.approvalChanged === true,
    // Its approval was removed this session, and it stopped then.
    stoppedNow: _stoppedNow.has(refOf(entry)) && !_removedNow.has(refOf(entry)),
    // You removed it this session, and it stopped then (extensions:remove):
    // it stays stopped until the next start, even if you cancel the removal.
    removedNow: _removedNow.has(refOf(entry)),
    // Whether its author signed it (and with which key), who it says made it,
    // and the GitHub repository it was installed from, if any.
    authorSignature: trust.authorSignature || null,
    creator: _creatorOf(entry, trust),
    origin: entry.source === 'installed' ? _repoOrigin(entry) : null,
  };
}

/** The repository a sandboxed extension came from: { repo, keyId, keyChanged }, or null (added by hand). */
/** Who it says made it. Anyone can write a name; only Atmos's own files and keys get to be Atmos. */
function _creatorOf(entry, trust) {
  const said = typeof entry.manifest?.publisher === 'string' ? entry.manifest.publisher.trim() : '';
  if (said.toLowerCase() !== 'atmos') return said || null;
  return entry.source === 'bundled' || entry.source === 'core' || trust?.authorSignature?.known === true ? said : null;
}

function _repoOrigin(entry) {
  const origin = _manager.repoOrigin(entry.kind, entry.id);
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
    contributions: frames.describeContributions(entry, _filesOf(entry)),
    // rev/ commands for Atmos's command bar ("contributes.commands").
    commands: frames.describeCommands(entry),
    // What it takes and gives on Settings' board ("contributes.inputs", "contributes.outputs"; bindings.js).
    bindings: frames.describeBindings(entry),
    // What the extensions it declares share with it (the bridge checks these).
    reach: _reachFor(entry),
  };
  return out;
}

function _describeExtension(entry, files, disabled) {
  return {
    id: entry.id, kind: entry.kind, path: entry.path, files,
    manifest: entry.manifest,
    access: entry.access,
    source: entry.source,
    // One of the extensions Atmos ships with: its panel is the default.
    builtIn: _isBuiltIn(entry),
    developerRestart: _developerRestart.has(refOf(entry)),
    developerMainChanged: _developerMainChanged.has(refOf(entry)),
    developerIgnored: entry.developerIgnored || null,
    ..._describeStandIn(entry),
    enabled: entry.access === 'system' || !disabled.has(entry.id),
    active: _isActive(entry),
    ..._describeTrust(entry),
    ..._describePackage(entry),
    ..._describeRuntime(entry),
  };
}

/**
 * A developer folder standing in for a plugin (21 October 2026),
 * for Settings: the one running (`standIn`), the one the setting names now
 * (`standInSetting`: differs from the running one until a restart), the
 * one that couldn't load (`standInRefused`), and whether the row may offer
 * one (`mayStandIn`: a plugin, or an approved community plugin
 * installed here, 25 October 2026).
 */
function _describeStandIn(entry) {
  if (entry.kind !== 'plugin') return { mayStandIn: false };
  const base = entry.standIn?.base || _standInBase(entry);
  let setting = null;
  try { setting = _extensionPreferences?.standIns()[entry.id] || null; } catch { /* unreadable: none */ }
  return {
    mayStandIn: !!base,
    standIn: entry.standIn ? { folder: entry.standIn.folder, baseVersion: base.version || null, baseSource: base.source } : null,
    standInSetting: setting,
    standInRefused: entry.standInRefused || null,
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
    return _describeEach(_forWindow(event, _catalog.list('plugins')), disabled, 'plugins:list');
  } catch (e) {
    console.error('[main] plugins:list error:', e.message);
    return [];
  }
});

// An extension's files, walked once (extension-files.cjs).
const _extensionFiles = createExtensionFiles();
const _filesOf = entry => _extensionFiles.filesOf(entry);
const _listedFiles = entry => _extensionFiles.listedFiles(entry);

/** Each extension described (_describeExtension), one that can't be left out and said, not the whole list. */
function _describeEach(entries, disabled, channel) {
  const out = [];
  for (const entry of entries) {
    try {
      out.push(_describeExtension(entry, _listedFiles(entry), disabled));
    } catch (e) {
      console.error(`[main] ${channel}: ${entry.kind} '${entry.id}' left out:`, e.message);
    }
  }
  return out;
}

_page.handle('services:list', [ROLE.desktop, ROLE.background, ROLE.panel], async event => {
  const disabled = _extensionPreferences?.disabledIds('service') ?? new Set();
  try {
    return _describeEach(_forWindow(event, _catalog.list('services')), disabled, 'services:list');
  } catch (e) {
    console.error('[main] services:list error:', e.message);
    return [];
  }
});

_page.handle('extensions:set-enabled', [ROLE.desktop], async (_event, kind, id, enabled) => {
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  if (entry?.access === 'system' && enabled === false) throw new Error(`'${id}' is a system extension and cannot be disabled`);
  const result = _extensionPreferences.setEnabled(kind, id, enabled);
  _broadcastManager(); // "Keep disabled" ends a wait for approval
  return result;
});

/**
 * A sandboxed extension approved while Atmos runs loads at once, with any
 * sandboxed extension that was waiting only for it (a plugin that needs a
 * service just approved). They run only in frames, so there is no main.cjs
 * to start: what a start does for them is trust (reassessed here), their
 * dependencies (resolved again), their files served and browser
 * permissions granted (both follow _isActive), and their surfaces, which
 * the page registers from the descriptions this returns. One with full access
 * extension that could now load too waits for a restart. Returns null,
 * and changes nothing, when the approved one can't load this session
 * (switched off at startup, or a dependency that isn't loading).
 */
function _loadApprovedNow(folder, entry) {
  if (!entry || entry.access !== 'sandboxed' || entry.source === 'developer') return null;
  const all = [..._catalog.list('plugins'), ..._catalog.list('services')];
  const before = new Set(all.filter(_isActive).map(refOf));
  // This one, and any approved earlier this session that couldn't load then
  // (it needed this one), as they are now.
  const assessed = new Map([[entry, _trust.assess(folder, entry)]]);
  for (const item of all) {
    const trust = _trust.get(item);
    if (item !== entry && item.access === 'sandboxed' && item.source !== 'developer' && trust?.approvalChanged && !trust.loadable) {
      assessed.set(item, _trust.assess(`${item.kind}s`, item));
    }
  }
  const usable = item => (assessed.has(item)
    ? assessed.get(item).loadable && !_isStartupDisabled(item) && !_activationFailures.has(refOf(item))
    : _isUsableAlone(item));
  const fresh = resolveDependencies(all, usable);
  let loading = all.filter(item => !before.has(refOf(item)) && item.access === 'sandboxed' && item.source !== 'developer'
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
  return order.filter(item => loading.includes(item)).map(item => _describeExtension(item, _listedFiles(item), disabled[item.kind]));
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
 * A sandboxed extension whose approval was just removed stops now, with
 * whatever needed it: it no longer counts as running (every channel to
 * Core, its files and its browser permissions follow _isActive), and the
 * page tears down its frames (extensions:stopped). Returns the refs that
 * stopped. The reverse of _loadApprovedNow; approving it again this
 * session takes a restart.
 */
function _stopNow(entry, { removed = false } = {}) {
  const all = [..._catalog.list('plugins'), ..._catalog.list('services')];
  const before = new Set(all.filter(_isActive).map(refOf));
  if (!before.has(refOf(entry))) return [];
  _stoppedNow.add(refOf(entry));
  if (removed) _removedNow.add(refOf(entry));
  _resolveDependencyState();
  const stopped = all.filter(item => before.has(refOf(item)) && !_isActive(item)).map(refOf);
  _installBrowserPermissions(_activeEntries());
  console.log(`[extensions] ${removed ? 'removing' : 'approval removed for'} ${refOf(entry)}; stopped ${stopped.join(', ')}`);
  return stopped;
}

/**
 * An extension you just removed (deleted at the next start) stops now when
 * that is safe: a sandboxed one installed here, its frames only, with no
 * copy bundled with Atmos to take its place at the restart and no developer
 * folder standing in for it. Main-process code (full access) can't be
 * stopped while Atmos runs, so the rest keep running until the restart.
 * Cancelling the removal doesn't start it again before the restart (frames
 * stopped this session stay stopped, as after Remove approval).
 */
function _stopRemovedNow(kind, id) {
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  if (!entry || entry.access !== 'sandboxed' || entry.standIn || !['installed', 'previous'].includes(entry.source)
    || entry.fallback?.source === 'bundled') return [];
  const stopped = _stopNow(entry, { removed: true });
  if (stopped.length) {
    for (const win of _atmosWindows()) win.webContents.send('extensions:stopped', stopped, { reason: 'removed' });
    _refreshPanelWindows();
  }
  return stopped;
}

_page.handle('extensions:revoke', [ROLE.desktop], async (_event, kind, id) => {
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  if (!entry || !['installed', 'previous'].includes(entry.source)) throw new Error('Only installed extensions have approvals');
  _trust.revoke(entry);
  // Its main-process code can't be stopped while Atmos runs: it stops at the restart.
  if (entry.access === 'full') {
    _broadcastManager();
    return { restartRequired: true, stopped: [] };
  }
  const stopped = _stopNow(entry);
  if (stopped.length) {
    for (const win of _atmosWindows()) win.webContents.send('extensions:stopped', stopped);
    // Their panels' windows go with them (a window of a stopped extension would be empty).
    _refreshPanelWindows();
  }
  _broadcastManager();
  return { restartRequired: false, stopped };
});

// ── Developer stand-ins (21 October 2026) ────────────────────────────────────
// A developer folder may run in a plugin's place, as it, with its
// storage and saved state, once the user lets it: Settings → Extensions, on
// that plugin's row. The folder is chosen and the risk confirmed here, in
// the system's own dialogs, so the page asks only for the plugin's id and
// a click in each dialog is what sets it; extension frames can't reach this
// channel at all (ipc-gate.cjs), and no flag sets it. It applies at the
// next start (the catalog decides then whether the folder may load).
// Clearing it is one click, no question.
/**
 * The copy a developer folder may stand in for: one in Atmos's own files, or one installed here and approved
 * (the folder runs on that approval); null for anything else.
 */
function _standInBase(entry) {
  if (!entry || entry.kind !== 'plugin' || entry.source === 'developer') return null;
  if (entry.source === 'bundled') return entry;
  return entry.source === 'installed' && _trust?.get(entry)?.status === 'approved' ? entry : null;
}

_page.handle('extensions:choose-stand-in', [ROLE.desktop], async (event, id) => {
  const entry = typeof id === 'string' ? _catalog.find('plugins', id) : null;
  const base = entry?.standIn?.base || _standInBase(entry);
  if (!base) throw new Error('Only a plugin approved here can have a developer folder stand in for it');
  const copy = 'installed copy';
  const name = base.manifest?.displayName || base.id;
  // Asked over Settings' own window (_settingsParent), as Add from file is.
  const win = _settingsParent(event);
  const pick = {
    title: `Developer folder for ${name}`,
    buttonLabel: 'Choose',
    properties: ['openDirectory', 'dontAddToRecent'],
  };
  const picked = await _choose(event, pick);
  if (picked.canceled || !picked.filePaths?.[0]) return null;
  const folder = path.resolve(picked.filePaths[0]);
  const problem = standInProblem({ id: base.id, folder, manifest: readManifest(folder), base });
  if (problem) throw new Error(`${folder} can't stand in for ${name}: ${problem}`);
  const hasMain = fs.existsSync(path.join(folder, 'main.cjs'));
  const question = {
    type: 'warning', buttons: ['Cancel', 'Let it stand in'], defaultId: 0, cancelId: 0, noLink: true,
    title: 'Let a developer folder stand in?',
    message: `Let ${folder} stand in for ${name}?`,
    detail: `Its code will run as ${name}, instead of the ${copy}, with ${name}'s permissions and its saved data (settings, connections and everything it keeps). `
      + `It is unsigned: Atmos doesn\u2019t check it, and it reloads whenever its files change.${base.source === 'installed' ? ' It runs only while the installed copy is approved.' : ''}`
      + (hasMain ? ` It has main-process code (main.cjs), which runs inside Atmos with full access to your files and computer.` : '')
      + `\n\nAnything that can write to this folder can change what ${name} does. Allow it only for a folder you are developing yourself.`
      + `\n\nIt takes effect when Atmos restarts. To stop, use Settings \u2192 Extensions; the ${copy} runs again after a restart.`,
  };
  const { response } = win ? await dialog.showMessageBox(win, question) : await dialog.showMessageBox(question);
  if (response !== 1) return null;
  _extensionPreferences.setStandIn(base.id, folder);
  console.log(`[extensions] ${folder} will stand in for plugin '${base.id}' from the next start`);
  _broadcastManager();
  return { folder, restartRequired: true };
});

_page.handle('extensions:clear-stand-in', [ROLE.desktop], async (_event, id) => {
  if (typeof id !== 'string') throw new Error('Invalid developer stand-in');
  const cleared = _extensionPreferences.clearStandIn(id);
  if (cleared) console.log(`[extensions] plugin '${id}': its developer stand-in is off from the next start`);
  _broadcastManager();
  return { cleared, restartRequired: !!_catalog.find('plugins', id)?.standIn };
});

_page.handle('extensions:restart', [ROLE.desktop], () => {
  // Any restart Atmos makes itself (Restart to apply, the first start's
  // Install and restart): an Atmos update that would install on quit goes
  // in now instead, and Atmos starts again from the new AppImage; the
  // extensions' changes apply then.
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
  // installs on the way out: the restart is this version's.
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
  before: () => _outBeforePower(),
  after: started => _outAfterPower(started),
  exists: file => { try { return fs.statSync(file).isFile(); } catch { return false; } },
  spawn: (file, args) => {
    const child = require('child_process').spawn(file, args, { detached: true, stdio: 'ignore' });
    child.on('error', error => console.warn(`[power] ${file}: ${error.message}`));
    if (child.pid === undefined) throw new Error(`${path.basename(file)} couldn’t be started`);
    child.unref();
  },
  run: (file, args, { timeoutMs }) => new Promise(resolve => {
    let child, stderr = '', done = false;
    const finish = result => { if (!done) { done = true; clearTimeout(timer); resolve(result); } };
    const timer = setTimeout(() => { child?.stderr?.destroy(); child?.unref(); finish({ code: null, stderr, timedOut: true }); }, timeoutMs);
    try { child = require('child_process').spawn(file, args, { stdio: ['ignore', 'ignore', 'pipe'] }); }
    catch (error) { finish({ code: -1, stderr: error.message }); return; }
    child.stderr.setEncoding('utf8').on('data', chunk => { if (stderr.length < 4096) stderr += chunk; });
    child.on('error', error => finish({ code: -1, stderr: error.message }));
    child.on('close', code => finish({ code, stderr }));
  }),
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
// How much of a shell's output the page has drawn: the pty waits past what it hasn't (terminal-host.cjs flow control).
_page.on('terminal:ack', [ROLE.desktop, ROLE.panel], (event, id, count) => { if (_ownedTerminal(event, id)) _terminalHost.ack(_terminalOwners.get(event.sender.id), id, count); });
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
// A path pressed in a terminal. Its text is whatever a program printed, so it's shown,
// never opened: a folder in Files, a file chosen in its folder (whichever way
// shell.showItemInFolder goes: Files, or the system's with Files off). You open it from there.
_page.handle('terminal:locate', [ROLE.desktop, ROLE.panel], (event, id, printed) => (_ownedTerminal(event, id) ? _terminalHost.locate(_terminalOwners.get(event.sender.id), id, printed) : []));
_page.on('terminal:show', [ROLE.desktop, ROLE.panel], async (event, where) => {
  const full = _terminalOwners.has(event.sender.id) ? localPathOf(where, require('os').hostname()) : null;
  if (!full) return;
  const stats = await fs.promises.stat(full).catch(() => null);
  if (!stats) return;
  if (stats.isDirectory() && _filesPrefs().enabled()) _openFiles(full);
  else shell.showItemInFolder(full);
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
  if (!_filesHost) {
    const { spawn, execFile } = require('child_process');
    _filesHost = createFilesHost({
      fs, spawn, execFile, removableMounts: () => _removable().mountPoints(), removableOffers: () => _removable().offers(), entryFor: id => _appCatalog().entryFor(id), execFor: id => _appCatalog().execFor(id),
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
  if (!_filesPrefs().enabled()) return false;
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
      if (!['ENOENT', 'EEXIST', 'EINVAL', 'EACCES', 'ENOTDIR', 'ENOTTEXT', 'ETOOBIG', 'ECHANGED'].includes(code)) console.warn(`[files] ${channel.slice(6)}: ${code}`);
      return { ok: false, code };
    }
  });
}
const _filesTab = tab => (typeof tab === 'string' && /^[a-z0-9-]{1,32}$/.test(tab) ? tab : null);
const _filesRequest = id => (Number.isSafeInteger(id) && id > 0 ? id : null);

_filesHandle('files:places', () => _files().places());
// Removable drives (files-removable.cjs): USB sticks mounted as they're plugged in (udisks2, as you), Files'
// windows told to read their places again when one comes, goes, is ejected, or anything is mounted or
// unmounted anywhere (findmnt --poll, while Files is on); eject, unmount and mount from the sidebar.
let _removableMade = null;
function _removable() {
  _removableMade ??= createRemovable({
    execFile: require('child_process').execFile, spawn: require('child_process').spawn, fs,
    onChange: () => { for (const owner of _filesOwners.values()) owner.send('files:places-changed'); },
  });
  return _removableMade;
}
app.once('will-quit', () => _removableMade?.stop()); // findmnt ends with Atmos
_filesHandle('files:eject', async (_owner, where) => {
  const asked = typeof where === 'string' ? where : null;
  if (!asked || !asked.startsWith('/') || asked.length > 4096) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  return _removable().eject(asked);
});
_filesHandle('files:unmount', async (_owner, where) => {
  const asked = typeof where === 'string' ? where : null;
  if (!asked || !asked.startsWith('/') || asked.length > 4096) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  return _removable().unmount(asked);
});
// A drive the sidebar offers (not mounted) mounted through udisks, as you, by its device (only one lsblk lists
// and offers() offers now): { path } its mount point.
_filesHandle('files:mount', async (_owner, device) => {
  const asked = typeof device === 'string' && /^\/dev\/[a-z0-9]{1,32}$/.test(device) ? device : null;
  if (!asked) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  return _removable().mount(asked);
});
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
// The text look (files-text.cjs): a text file read, and written back whole; `seen` only as numbers.
_filesHandle('files:read-text', (_owner, where) => _files().readText(where));
_filesHandle('files:write-text', (_owner, where, text, options) => {
  const seen = options?.seen;
  return _files().writeText(where, text, {
    seen: seen && Number.isFinite(seen.size) && Number.isFinite(seen.mtime) ? { size: seen.size, mtime: seen.mtime } : null,
    bom: options?.bom === true,
    force: options?.force === true,
  });
});
// The viewer: a token for an image or a video, kept alive while it shows, all let go when it closes.
_filesHandle('files:media', (owner, where) => _files().media(owner, where));
_filesHandle('files:media-keep', (owner, tokens) => _files().mediaKeep(owner, tokens));
_filesHandle('files:media-release', owner => { _files().mediaRelease(owner); return true; });
// The viewer fills the screen while it's open: its own window only (Hyprland's fullscreen in the session).
_filesHandle('files:fullscreen', (owner, on) => _filesFullscreen(owner, on === true));
// Thumbnails for what a tab shows (made in the sandbox: files-sandbox.cjs), said as each is done; let go as the tab leaves.
_filesHandle('files:thumbs', (owner, tab, where, names, size) => {
  const id = _filesTab(tab);
  if (!id) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  // 'xlarge' for the Immersive view (512 px), 'normal' otherwise; each made one said with its size.
  return _files().thumbs(owner, id, where, names, (name, url, dims) => owner.send('files:thumb', id, where, name, url, dims), { size: size === 'xlarge' ? 'xlarge' : 'normal' });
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
// Files' Applications place: every installed app (the command bar's list, desktop-entries.cjs), and one started.
_filesHandle('files:apps', () => _appCatalog().list().map(({ id, name, generic, icon }) => ({ id, name, generic, icon })));
_filesHandle('files:launch-app', (_owner, id) => _launchApp(String(id)));
// An installed app's menu in Files (18 Dec): its details, and Pin to taskbar / Unpin (the taskbar's own pins, taskbar-apps.cjs).
// Its taskbar key is its windows' class: StartupWMClass, a Steam game's steam_app_<id>, else its desktop file's name.
function _filesAppOf(id) {
  const found = typeof id === 'string' ? _appCatalog().list().find(item => item.id === id) : null;
  if (!found) throw Object.assign(new Error('not an app'), { code: 'ENOENT' });
  const cls = (found.wmClass || (found.steamApp ? `steam_app_${found.steamApp}` : found.id.replace(/\.desktop$/, ''))).toLowerCase();
  const key = isEntryKey(`class:${cls}`) ? `class:${cls}` : null;
  return { found, key };
}
_filesHandle('files:app-info', (_owner, id) => {
  const { found, key } = _filesAppOf(id);
  const entry = _appCatalog().entryFor(found.id);
  return {
    id: found.id, name: found.name, generic: found.generic || null,
    file: entry?.file || null, exec: _appCatalog().execFor(found.id),
    steam: found.steamApp || null, pinned: !!(key && _taskbarApps().pinnedOf(key)), pinnable: !!key,
  };
});
_filesHandle('files:app-pin', (_owner, id, on) => {
  const { found, key } = _filesAppOf(id);
  if (!key) throw Object.assign(new Error('no taskbar key'), { code: 'EINVAL' });
  const done = on ? _taskbarApps().pin(key, found.id) : _taskbarApps().unpin(key);
  _tellTaskbarApps();
  return done;
});
// Set as Wallpaper: the file checked as Files reads it (files-host.cjs
// wallpaper), then the wallpaper, remembered for rev/wallpaper next. A video
// is remembered first: it plays from its place, served from what's remembered.
_filesHandle('files:wallpaper', (_owner, where) => _wallpaperFromFile(where));
async function _wallpaperFromFile(where) {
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
}
// A file as the wallpaper, answered { ok, text } (the `atmos` command and atmos.control.wallpaper).
const _wallpaperAnswer = where => _wallpaperFromFile(String(where).replace(/^~(?=\/)/, app.getPath('home'))).then(
  () => ({ ok: true, text: 'Wallpaper set' }),
  error => ({ ok: false, text: error?.code === 'ENOENT' ? 'There is no such file' : error?.code === 'EFBIG' ? 'It’s too large for the wallpaper' : 'That isn’t an image or video Atmos can use' }));
// A line run by the desktop page's command bar (command-bar.js runTyped), from whichever window asked: { ok, text }.
// `allow`: the commands it may run (null: all of the bar's own, as the `atmos` command may).
let _cliCount = 0;
function _runTyped(text, allow = null) {
  const desktop = _roles.contentsOf([ROLE.desktop])[0];
  if (!desktop) return Promise.resolve({ ok: false, text: 'Atmos’s desktop isn’t there to do it' });
  const id = `x${Date.now().toString(36)}${(++_cliCount).toString(36)}`;
  return new Promise(resolve => {
    const timer = setTimeout(() => { _cliReplies.delete(id); resolve({ ok: false, text: 'Atmos didn’t say whether it worked' }); }, 10_000);
    _cliReplies.set(id, (ok, said) => { clearTimeout(timer); resolve({ ok, text: said }); });
    desktop.send('atmos:cli', id, String(text), allow);
  });
}
// What "control" may run of the launcher's commands (installed apps are 'launch'): nothing that records, shows the
// screen to anyone, locks, powers off, opens Settings or runs an extension's command.
const _CONTROL_COMMANDS = Object.freeze(['theme', 'font', 'volume', 'output', 'wallpaper', 'switch', 'files', 'terminal', 'launch']);
// Your files, read-only, for "control" (find and read): in your home, never anything hidden (.ssh, .config, .env…)
// or named like a secret (keys, certificates, wallets, password stores, tokens), checked on the path and on where its
// links lead. The model has the web too, so what may hold a secret is never shown to it.
const _SECRET_NAME = /(^id_[a-z0-9]+|\.(pem|key|p12|pfx|kdbx|keystore|jks|gpg|asc|ovpn|wallet)$|secret|token|credential|password|passwd|private|wallet|seed|mnemonic|api[-_]?key|\.env)/i;
function _controlPathAllowed(where) {
  const home = app.getPath('home');
  const check = file => {
    const relative = path.relative(home, file);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
    return relative.split(path.sep).every(part => !part.startsWith('.') && !_SECRET_NAME.test(part));
  };
  let real = where;
  try { real = fs.realpathSync(where); } catch { return check(where); }
  return check(where) && check(real);
}
const _homeShort = file => { const home = app.getPath('home'); return file.startsWith(`${home}/`) ? `~/${file.slice(home.length + 1)}` : file; };
async function _controlFind(ref, query) {
  let answer;
  try { answer = await _indexSearch({ key: `control:${ref}` }, { query: query.slice(0, 200), limit: 120 }); } catch { answer = { error: 'EFAIL' }; }
  if (answer.error === 'EINVAL') return { ok: false, text: 'That isn’t a search the file index takes' };
  if (answer.error || answer.stale) return { ok: false, text: 'The file index isn’t available (Files → ⋯ → the index)' };
  const found = (answer.items || []).map(item => (typeof item.path === 'string' ? item.path : item.path?.text)).filter(file => typeof file === 'string' && _controlPathAllowed(file)).slice(0, 40);
  return { ok: true, text: found.length ? found.map(_homeShort).join('\n') + (answer.matched > found.length ? `\n(${answer.matched} matched; the first shown)` : '') : 'No files match' };
}
async function _controlRead(where) {
  const file = path.resolve(where.replace(/^~(?=\/)/, app.getPath('home')));
  if (!_controlPathAllowed(file)) return { ok: false, text: 'That file isn’t readable here (hidden, outside your home, or may hold a secret)' };
  try {
    const read = await _files().readText(file);
    const text = String(read.text ?? '');
    return { ok: true, text: text.length > 40_000 ? `${text.slice(0, 40_000)}\n…(the rest cut: ${read.size} bytes in all)` : text };
  } catch (error) {
    return { ok: false, text: error?.code === 'ENOENT' ? 'There is no such file' : error?.code === 'ETOOBIG' ? 'It’s too big to read' : error?.code === 'ENOTTEXT' ? 'It isn’t a text file' : 'It couldn’t be read' };
  }
}
// A picture or video from the web into ~/Pictures/Wallpapers, for "control" (atmos.control.download): only after you
// say yes in Atmos's own prompt (the extension can't answer it), then through extension-fetch.cjs's rules (https,
// never a private or local address, no cookies), at most 60 MB, never over a file that's there.
// A page (not a picture) is looked in once for the picture it shares (og:image), which is then what's saved.
let _downloadFetch = null;
const _DOWNLOAD_TYPES = Object.freeze({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm' });
async function _controlDownload(event, entry, url, wanted) {
  let shown;
  try { shown = new URL(url); } catch { return { ok: false, text: 'That isn’t a web address' }; }
  if (shown.protocol !== 'https:') return { ok: false, text: 'Only https:// addresses' };
  const folder = path.join(app.getPath('home'), 'Pictures', 'Wallpapers');
  const parent = BrowserWindow.fromWebContents(event.sender) || undefined;
  const question = { type: 'question', buttons: ['Cancel', 'Download'], defaultId: 0, cancelId: 0, noLink: true,
    title: 'Download a wallpaper?', message: `${_shownName(entry)} wants to download a picture from ${shown.hostname}`,
    detail: `${shown.href.slice(0, 300)}\n\nInto ~/Pictures/Wallpapers (60 MB at most; nothing is replaced).` };
  const { response } = parent ? await dialog.showMessageBox(parent, question) : await dialog.showMessageBox(question);
  if (response !== 1) return { ok: false, text: 'They said no: nothing was downloaded' };
  _downloadFetch ||= createExtensionFetch({ userAgent: `Atmos/${app.getVersion()}`, limits: { maxResponseBytes: 60 * 1024 * 1024, timeoutMs: 60_000 } });
  const get = async address => {
    const answer = await _downloadFetch.fetch(`control:${refOf(entry)}`, ['*'], { url: address, method: 'GET', headers: [['accept', 'image/*,video/*,text/html;q=0.5']] });
    const type = String(answer.headers.find(([name]) => name.toLowerCase() === 'content-type')?.[1] || '').split(';')[0].trim().toLowerCase();
    return { answer, type };
  };
  try {
    let { answer, type } = await get(shown.href);
    if (answer.status >= 400) return { ok: false, text: `The site answered ${answer.status}` };
    if (type === 'text/html') {
      const page = Buffer.from(answer.body).toString('utf8', 0, 2_000_000);
      const found = /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)(?::url)?["'][^>]*content=["']([^"']+)["']/i.exec(page)
        || /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i.exec(page);
      if (!found) return { ok: false, text: 'That page has no picture it shares: give the picture’s own address' };
      ({ answer, type } = await get(new URL(found[1].replace(/&amp;/g, '&'), answer.url).href));
      if (answer.status >= 400) return { ok: false, text: `The site answered ${answer.status}` };
    }
    const extension = _DOWNLOAD_TYPES[type];
    if (!extension) return { ok: false, text: `That isn’t a picture or video (${type || 'no type'})` };
    const base = String(wanted || path.basename(new URL(answer.url).pathname).replace(/\.[a-z0-9]{2,5}$/i, '') || 'wallpaper')
      .replace(/[^\p{L}\p{N} _-]+/gu, '-').replace(/^[-. ]+|[-. ]+$/g, '').slice(0, 80) || 'wallpaper';
    await fs.promises.mkdir(folder, { recursive: true });
    for (let n = 0; n < 100; n++) {
      const file = path.join(folder, `${base}${n ? ` (${n + 1})` : ''}.${extension}`);
      try { await fs.promises.writeFile(file, Buffer.from(answer.body), { flag: 'wx', mode: 0o644 }); } catch (error) { if (error.code === 'EEXIST') continue; throw error; }
      return { ok: true, text: `Saved ${_homeShort(file)} (${Math.round(answer.body.byteLength / 1024)} KB)` };
    }
    return { ok: false, text: 'There are too many files with that name' };
  } catch (error) {
    return { ok: false, text: /private or local/.test(String(error?.message)) ? 'That address is on a private or local network' : /too large|exceeds|bytes/.test(String(error?.message)) ? 'It’s larger than 60 MB' : 'It couldn’t be downloaded' };
  }
}
// A picture of yours to show (atmos.control.picture): a JPEG at most 1024 px across as a data: URL, with the same
// limits as reading (in your home, nothing hidden or named like a secret), from an image file of 40 MB at most.
async function _controlPicture(where) {
  const file = path.resolve(where.replace(/^~(?=\/)/, app.getPath('home')));
  if (!_controlPathAllowed(file)) return { ok: false, text: 'That picture isn’t shown here (hidden, outside your home, or may hold a secret)' };
  try {
    const stat = await fs.promises.stat(file);
    if (!stat.isFile()) return { ok: false, text: 'It isn’t a file' };
    if (stat.size > 40 * 1024 * 1024) return { ok: false, text: 'It’s too big to show' };
    let image = nativeImage.createFromBuffer(await fs.promises.readFile(file));
    if (image.isEmpty()) return { ok: false, text: 'It isn’t a picture Atmos can show' };
    const { width, height } = image.getSize();
    if (Math.max(width, height) > 1024) image = image.resize(width >= height ? { width: 1024, quality: 'good' } : { height: 1024, quality: 'good' });
    return { ok: true, text: `data:image/jpeg;base64,${image.toJPEG(82).toString('base64')}` };
  } catch (error) {
    return { ok: false, text: error?.code === 'ENOENT' ? 'There is no such file' : 'It couldn’t be read' };
  }
}
// atmos.control (SDK 1.22), from any of Atmos's windows: its "control" permission checked here, as "ai" is.
_page.handle('extensions:control', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, op, value) => {
  const entry = _askingExtension(event, kind, id);
  if (!entry) return { ok: false, text: 'it isn’t running' };
  let allowed = false;
  try { allowed = normalizePermissions(entry.manifest?.permissions).control === true; } catch { allowed = false; }
  if (!allowed) return { ok: false, text: `${refOf(entry)} may not change Atmos: it doesn’t declare "control"` };
  const text = typeof value === 'string' ? value : '';
  // A download's address and name come as two lines; nothing else may hold a line break or other control character.
  const lines = op === 'download' ? text.split('\n') : [text];
  if (!text.trim() || text.length > 4096 || lines.length > 2 || lines.some(line => /[\u0000-\u001f\u007f]/.test(line))) {
    console.log(`[control] ${refOf(entry)} ${String(op).slice(0, 20)}: refused (not one line)`);
    return { ok: false, text: 'Nothing to do' };
  }
  const [address, wanted] = op === 'download' ? text.split('\n') : [];
  const answer = op === 'download' && /^https:\/\//.test(address) ? await _controlDownload(event, entry, address, wanted)
    : op === 'find' && text.length <= 200 ? await _controlFind(refOf(entry), text)
    : op === 'read' && /^(\/|~\/)/.test(text) ? await _controlRead(text)
    : op === 'picture' && /^(\/|~\/)/.test(text) ? await _controlPicture(text)
    : op === 'wallpaper' && /^(\/|~\/)/.test(text) ? await _wallpaperAnswer(text)
    : op === 'run' && text.length <= 500 ? await _runTyped(text, _CONTROL_COMMANDS)
    : { ok: false, text: `control: no ${String(op).slice(0, 40)}` };
  // What it did, never what it read or found (that's the model's, on this computer).
  const what = { wallpaper: 'set the wallpaper', find: 'searched your files', read: 'read a file', download: 'downloaded a picture', picture: 'showed a picture' }[op] || `ran “${text.slice(0, 80)}”`;
  console.log(`[control] ${refOf(entry)} ${what}: ${answer.ok ? 'done' : `not done (${answer.text.slice(0, 120)})`}`);
  return answer;
});
// The command bar's answer to a line from the `atmos` command (command-bar.js runTyped): to the file it waits on.
const _cliReplies = new Map();
_page.handle('cli:reply', [ROLE.desktop], (_event, id, ok, text) => {
  const reply = _cliReplies.get(String(id));
  _cliReplies.delete(String(id));
  reply?.(ok === true, String(text ?? '').slice(0, 2000));
  return true;
});
_filesHandle('files:open-with', (_owner, where, id) => _files().openWith(where, typeof id === 'string' ? id : null));
_filesHandle('files:mkdir', (owner, parent, name) => _files().mkdir(owner, parent, name));
_filesHandle('files:mkfile', (owner, parent, name) => _files().mkfile(owner, parent, name));
_filesHandle('files:rename', (owner, where, name) => _files().rename(owner, where, name));
_filesHandle('files:trash', (owner, paths) => _files().trash(owner, paths));
_filesHandle('files:trash-list', () => _files().trashList());
_filesHandle('files:restore', (owner, items) => _files().restore(owner, items));
// Deleted for good: only what's in the Trash, and only after the window asked (Delete permanently, Empty Trash).
_filesHandle('files:erase', (owner, items) => _files().erase(owner, items));
_filesHandle('files:empty-trash', owner => _files().emptyTrash(owner));
_filesHandle('files:plan', (owner, sources, destination, mode) => _files().plan(owner, sources, destination, mode));
// Drag and drop (files-drop.cjs): what was dropped checked here first (Files' own items by device and
// inode; another app's by file:// URI only), then acted on by its id, through the same plan, paste and Trash.
_filesHandle('files:drop-sources', (owner, what, destination) => _files().dropSources(owner, what && typeof what === 'object' ? what : {}, destination ?? null));
// A drag out of Files as the system's own file drag (a browser's upload, another file manager), not a page's link:
// the window's dragstart stops its own drag and asks for this, its items checked (files-drop.cjs outgoing), then
// the system drag started from its window. Answers when the drag ends (Chromium holds it in a nested loop).
let _filesDragIcon = null;
const _filesDragFallback = () => (_filesDragIcon ??= nativeImage.createFromPath(path.join(__dirname, 'assets', 'atmos-mark.png')).resize({ width: 32, height: 32 }));
_filesHandle('files:drag-out', async (owner, what) => {
  const files = await _files().dragOut(what && typeof what === 'object' ? what : {});
  const contents = webContents.fromId(owner.key);
  if (!contents || contents.isDestroyed()) throw Object.assign(new Error('gone'), { code: 'EINVAL' });
  // The first file's own icon (the icon theme's), else Atmos's mark; never waited on long, the button's held down.
  const themed = await Promise.race([app.getFileIcon(files[0], { size: 'normal' }).catch(() => null), new Promise(resolve => setTimeout(resolve, 150, null))]);
  const icon = themed && !themed.isEmpty() ? themed : _filesDragFallback();
  contents.startDrag({ file: files[0], files, icon });
  return true;
});
_filesHandle('files:drop-plan', (owner, id, mode) => _files().dropPlan(owner, String(id), mode === 'move' ? 'move' : 'copy'));
_filesHandle('files:drop-trash', (owner, id) => _files().dropTrash(owner, String(id)));
_filesHandle('files:device', (_owner, where) => _files().deviceOf(where));
_filesHandle('files:paste', (owner, plan, answers) => _files().paste(owner, String(plan), answers && typeof answers === 'object' ? answers : {}, progress => owner.send('files:progress', String(plan), progress)));
_filesHandle('files:cancel', owner => { _files().cancel(owner); return true; });
// The tools (files-tools.cjs): one at a time per window, its progress as 'files:tool-progress'.
const _toolProgress = owner => progress => owner.send('files:tool-progress', progress && typeof progress === 'object' ? progress : {});
_filesHandle('files:convert', (owner, values, id) => _files().convert(owner, values, String(id), _toolProgress(owner)));
_filesHandle('files:compress', (owner, values) => _files().compress(owner, values, _toolProgress(owner)));
_filesHandle('files:extract', (owner, where) => _files().extract(owner, where, _toolProgress(owner)));
_filesHandle('files:tool-cancel', owner => _files().cancelTool(owner));
// A Windows program with Wine: offered only when it's installed, run only from its dialog's button.
_filesHandle('files:wine', () => _files().wine());
_filesHandle('files:run-wine', (_owner, where) => _files().runWithWine(where));
// Move to… / Copy to…: Files' own picker asked for a folder by Files' window (never by the picker itself);
// the folder chosen, checked as any pick is (files-host.cjs pickChosen), or null when it's closed.
_filesHandle('files:choose-folder', async (owner, ask) => {
  if (_isPickWindow(owner)) throw Object.assign(new Error('Not from the picker'), { code: 'EACCES' });
  const { cleanRequest } = require('./js/core/files-pick.cjs');
  const request = cleanRequest({ kind: 'open', directory: true, app: 'Atmos Files', title: ask?.title, acceptLabel: ask?.acceptLabel, currentFolder: typeof ask?.from === 'string' ? ask.from : null });
  const answer = await _askPicker(request, new AbortController().signal, require('crypto').randomBytes(16).toString('hex'));
  const chosen = answer?.paths?.[0];
  return chosen ? require('./js/core/files-paths.cjs').toIpc(chosen) : null;
});
_filesHandle('files:undo', owner => _files().undo(owner));
_filesHandle('files:watch', (owner, tab, where) => {
  const id = _filesTab(tab);
  if (!id) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  return _files().watch(owner, id, where, change => owner.send('files:changed', id, change)).then(() => true);
});
_filesHandle('files:unwatch', (owner, tab) => { const id = _filesTab(tab); if (id) _files().unwatch(owner, id); return true; });
_filesHandle('files:bookmark', (_owner, where, label) => _files().bookmark(where, typeof label === 'string' ? label : ''));
_filesHandle('files:unbookmark', (_owner, where) => _files().unbookmark(where));
_filesHandle('files:rename-bookmark', (_owner, where, label) => _files().renameBookmark(where, typeof label === 'string' ? label : ''));
_filesHandle('files:move-bookmark', (_owner, where, step) => _files().moveBookmark(where, step === -1 ? -1 : 1));
_filesHandle('files:prefs', () => _filesPrefs().get());
// The window's own choices (hidden files, sort, a folder's view); never the switch, which is Settings'.
_filesHandle('files:set-prefs', (_owner, change) => _filesPrefs().set({ hidden: change?.hidden, sort: change?.sort, view: change?.view, last: change?.last, preview: change?.preview, list: change?.list }));
_filesHandle('files:copy-text', (_owner, text) => {
  if (typeof text !== 'string' || text.length > 1024 * 1024) throw Object.assign(new Error('bad'), { code: 'EINVAL' });
  clipboard.writeText(text);
  return true;
});
// Folders asked for before (or while) the window was there: its to take, once.
_filesHandle('files:take-pending', () => _filesPending.splice(0));
// Settings' switch (the desktop page's Settings): Files offered or not. Off: its window closes.
_page.handle('files:enabled', [ROLE.desktop], () => _filesPrefs().enabled());
_page.handle('files:set-enabled', [ROLE.desktop], async (_event, on) => {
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
  // Drives and mounts watched while Files can be opened (it's off: nothing to tell).
  if (_filesPrefs().enabled()) _removable().start(); else _removableMade?.stop();
  return _filesPrefs().enabled();
});

// ── Atmos Files' index (files-index.cjs; docs/ATMOS_FILES.md, Phase 1) ──
// Atmos Files → ⋯ menu → "Index my files" (Settings' until 10 Dec 2026), off by default: the
// names, sizes and dates of the files in your home (never what's in them)
// in $XDG_DATA_HOME/atmos/files-index (0700; its files 0600), kept by a
// utility process of its own at the lowest priority. Off: stopped, and the
// index deleted. What it holds is never a grant: anything Files does with a
// path the index gave it is checked here as a path typed by hand.
let _fileIndexMade = null;
let _fileIndexMaking = null;
const _FILE_INDEX_DELAY_MS = (() => { const ms = Number(process.env.ATMOS_FILE_INDEX_DELAY_MS); return Number.isFinite(ms) && ms >= 0 && ms <= 60_000 ? ms : 15_000; })();
function _fileIndex() {
  _fileIndexMaking ??= (async () => {
    const latin1 = text => Buffer.from(text, 'utf8').toString('latin1');
    const guarded = await _files().guarded().catch(() => []);
    const root = latin1(fs.realpathSync(app.getPath('home')));
    // Never walked either: caches, and the Trash (what's thrown away isn't found again), when hidden folders are indexed.
    const realOrNull = where => { try { return latin1(fs.realpathSync(where)); } catch { return null; } };
    const unwalked = [_xdgDir('XDG_CACHE_HOME', '.cache'), path.join(_xdgDir('XDG_DATA_HOME', '.local', 'share'), 'Trash')]
      .map(realOrNull).filter(real => real && real !== root && real.startsWith(`${root}/`));
    _fileIndexMade = createFileIndex({
      fs,
      dir: path.join(_xdgDir('XDG_DATA_HOME', '.local', 'share'), 'atmos', 'files-index'),
      root,
      exclude: () => [...guarded, ...unwalked],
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
  if (!_filesPrefs().enabled()) return;
  try { (await _fileIndex())?.boot(); } catch (error) { console.warn(`[files] index: ${error.code || 'EFAIL'}`); }
}
_filesHandle('files:index-status', async () => (await _fileIndex())?.status() ?? null);
// The index's questions (files-query.cjs, asked in its own process), Files' window alone. "Count files
// in code projects" is Settings' (one switch for every answer), never the window's to choose. What comes
// back is checked here: rings and planets as numbers and well-formed text; every file by its path,
// exactly as a typed path is, and more (files-host.cjs indexRows) before the window sees it.
const _indexFail = code => Object.assign(new Error('index'), { code: typeof code === 'string' && _FILES_CODE.test(code) ? code : 'EFAIL' });
// How the index's rows are checked: hidden names on their way only while Settings indexes them.
const _indexChecks = () => ({ hidden: _filesPrefs().get().index.hidden === true });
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
  const { items, dropped } = await _files().indexRows(Array.isArray(page?.rows) ? page.rows.slice(0, 500) : [], _indexChecks());
  return { total: Number.isSafeInteger(page?.total) ? page.total : items.length, offset: Number.isSafeInteger(page?.offset) ? page.offset : 0, items, dropped };
});
// Open by the index's entry id: its path checked as above, then opened as any path Files opens (files:open);
// or ({ show: true }, rev/find's Shift+Enter) its folder in Files with it chosen, as "Show in folder".
_filesHandle('files:index-open', async (_owner, id, how) => {
  if (!Number.isSafeInteger(id) || id < 1) throw _indexFail('EINVAL');
  const row = await _indexAsk('resolve', { id });
  if (!row) throw _indexFail('ENOENT');
  if (how?.show === true) { _pendShow(await _files().showIndexed(row, _indexChecks())); return { shown: true }; }
  return _files().openIndexed(row, _indexChecks());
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
    const rows = Array.isArray(answer?.items) ? answer.items.slice(0, ask.limit) : [];
    const { items, dropped } = await _files().indexRows(rows, _indexChecks());
    // Where the words are, for the window to mark: checked as numbers within each name.
    const byEntry = new Map(rows.map(row => [row.id, row.ranges]));
    for (const item of items) {
      const length = (typeof item.name === 'string' ? item.name : item.name.text).length;
      const ranges = byEntry.get(item.entry);
      item.ranges = Array.isArray(ranges) ? ranges.slice(0, 16).filter(range => Array.isArray(range) && Number.isSafeInteger(range[0]) && Number.isSafeInteger(range[1]) && range[0] >= 0 && range[0] < range[1] && range[1] <= length).map(range => [range[0], range[1]]) : [];
    }
    settle({ items, dropped, hidden: _indexChecks().hidden, matched: Number.isSafeInteger(answer?.matched) ? answer.matched : items.length, capped: answer?.capped === true, problems: Array.isArray(answer?.problems) ? answer.problems.filter(text => typeof text === 'string').slice(0, 8).map(text => text.slice(0, 80)) : [], ms: Number.isFinite(answer?.ms) ? Math.round(answer.ms * 10) / 10 : null });
  } catch (error) {
    settle({ error: typeof error?.code === 'string' && _FILES_CODE.test(error.code) ? error.code : 'EFAIL' });
  } finally {
    queue.busy = false;
    void _pumpSearch(queue);
  }
}
_filesHandle('files:index-search', async (owner, query, options) => {
  if (typeof query !== 'string') throw _indexFail('EINVAL');
  const spec = _parseSearch(query); // throws EINVAL for what isn't a search (too long, control characters, too many words)
  // With #tags, more at once (a tag's pictures): 1,000; 200 otherwise (as asked, or the most).
  // Files' Music (type:audio alone): every song, up to 5,000.
  const most = /^\s*type:audio\s*$/.test(query) ? 5000 : spec.tags.include.length || spec.tags.exclude.length ? 1000 : 200;
  const limit = Number.isSafeInteger(options?.limit) && options.limit > 0 && options.limit <= most ? options.limit : most;
  // Sorted by the index over every match (Size, Modified, Name), not the best names re-sorted after.
  const order = ['size', 'modified', 'name'].includes(options?.order?.key) ? { key: options.order.key, descending: options.order.descending === true } : null;
  const answer = await _indexSearch(owner, order ? { query, limit, order } : { query, limit });
  if (answer.error) throw _indexFail(answer.error);
  return answer;
}, { desktop: true });
// Folder sizes from the index: the folders directly in `where` (a folder Files may read), each with the bytes
// of everything indexed under it: [{ name, total }] (names as files-paths.cjs toIpc gives them), or [] when
// the index is off or doesn't hold that folder. Numbers only; nothing is opened.
_filesHandle('files:index-folder-totals', async (_owner, where) => {
  if (!_filesPrefs().get().index.on) return [];
  return _files().folderTotals(where, real => _indexAsk('folder-totals', { path: real }));
});
// Your tags (files-tags.cjs; docs/ATMOS_FILES.md, "Tags"): on the files themselves (user.xdg.tags), read and
// written by files-host.cjs on a descriptor it opened and checked; the index mirrors what's written, for
// #tag searches and the sidebar's list. Files' window alone.
// Every tag and how many carry it (the index's; none while it's off): [{ tag, count }], each tag checked again.
_filesHandle('files:tags', async () => {
  if (!_filesPrefs().get().index.on) return [];
  const list = await _indexAsk('tags', {});
  return (Array.isArray(list) ? list : []).slice(0, 5000)
    .filter(item => typeof item?.tag === 'string' && _FILE_TAGS.cleanTag(item.tag) === item.tag)
    .map(item => ({ tag: item.tag, count: Number.isSafeInteger(item.count) && item.count >= 0 ? item.count : 0 }));
});
_filesHandle('files:tags-of', async (_owner, values) => (await _files().tagsOf(values))
  .map(item => (item.ok ? { path: item.path, ok: true, tags: item.tags } : { path: item.path, ok: false, code: item.code })));
_filesHandle('files:set-tags', async (_owner, values, change) => {
  const results = await _files().setTags(values, change);
  const written = results.filter(item => item.ok && item.changed).map(item => ({ dev: item.dev, ino: item.ino, tags: item.tags }));
  // Mirrored at once (a #tag search right after finds them); the index off: nothing to tell.
  if (written.length && _filesPrefs().get().index.on) await _indexAsk('set-tags', { items: written }).catch(() => {});
  return results.map(item => (item.ok ? { path: item.path, ok: true, tags: item.tags } : { path: item.path, ok: false, code: item.code }));
});
// "Tag everything inside" a folder: { tagged, already, failed, capped }, the index told in batches.
_filesHandle('files:tag-inside', async (_owner, where, change) => {
  const done = await _files().tagInside(where, change);
  if (done.items.length && _filesPrefs().get().index.on) {
    for (let at = 0; at < done.items.length; at += 1000) await _indexAsk('set-tags', { items: done.items.slice(at, at + 1000) }).catch(() => {});
  }
  return { tagged: done.tagged, already: done.already, failed: done.failed, capped: done.capped };
});
// The switch and its options: Files' own (its ⋯ menu; 10 Dec 2026, out of Settings), checked as Files' other channels.
_filesHandle('files:index', async () => (await _fileIndex())?.status() ?? null);
_filesHandle('files:set-index', async (_owner, change) => {
  if (!change || typeof change !== 'object') return null;
  const index = await _fileIndex();
  try {
    if (typeof change.on === 'boolean') {
      if (change.on && !_filesPrefs().enabled()) throw Object.assign(new Error('Atmos Files is switched off'), { code: 'EINVAL' });
      await index.setOn(change.on);
    }
    if (typeof change.includeRepos === 'boolean' || typeof change.fts === 'boolean' || typeof change.hidden === 'boolean') index.setOptions({ includeRepos: change.includeRepos, fts: change.fts, hidden: change.hidden });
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
_page.handle('files:handler', [ROLE.desktop], () => _folderHandlerState());
_page.handle('files:set-handler', [ROLE.desktop], async (_event, on) => {
  try { return await _setFolderHandler(on === true); }
  catch (error) { return { ...(await _folderHandlerState().catch(() => ({}))), error: typeof error.code === 'string' ? error.code : 'EFAIL', message: String(error.message).slice(0, 200) }; }
});
// Atmos Files as the desktop's file chooser (files-chooser.cjs: your portals.conf naming linux/atmos-portal).
let _fileChooserMade = null;
const _fileChooser = () => (_fileChooserMade ??= createFileChooser({ fs, execFile: require('child_process').execFile, configHome: _xdgDir('XDG_CONFIG_HOME', '.config'), env: { ...process.env } }));
_page.handle('files:chooser', [ROLE.desktop], () => _fileChooser().state());
_page.handle('files:set-chooser', [ROLE.desktop], async (_event, on) => {
  try {
    if (on === true && !_filesPrefs().enabled()) throw Object.assign(new Error('Atmos Files is switched off'), { code: 'EINVAL' });
    return await _fileChooser().set(on === true);
  } catch (error) {
    return { ...(await _fileChooser().state().catch(() => ({}))), error: typeof error.code === 'string' ? error.code : 'EFAIL', message: String(error.message).slice(0, 200) };
  }
});

/** A folder another app opened with Atmos Files (`where`: a file:// URI or an absolute path): checked, then a tab there. */
async function _openFolderFromApp(where) {
  if (!_filesPrefs().enabled()) return;
  const bytes = where.startsWith('file://') ? pathOfUri(where) : Buffer.from(where, 'utf8').toString('latin1');
  if (!bytes) return;
  let folder;
  try { folder = await _files().folderToOpen(bytes); } catch (error) { console.warn(`[files] a folder from another app wasn't opened (${error.code || 'EFAIL'})`); return; }
  _filesPending.push(folder);
  if (_filesPending.length > 8) _filesPending.shift();
  if (_panelWindows) _panelWindows.open('files');
  for (const owner of _filesOwners.values()) owner.send('files:pending');
}

/** Files' own window full screen (its viewer open) or not: through Hyprland in the session, else Electron's. */
async function _filesFullscreen(owner, on) {
  const contents = webContents.fromId(owner.key);
  const win = contents && BrowserWindow.fromWebContents(contents);
  if (!win) return false;
  if (_panelWindows && _inSession) return _panelWindows.fullscreen(contents, on);
  win.setFullScreen(on);
  return on;
}

// "Show in folder" from anywhere in Atmos (Atmos Browser's downloads; an
// extension's main.cjs is given this same shell): Atmos Files at
// that folder, the item chosen there, while Files is on; else, or if Files
// can't show it, the system's file manager as before.
const _systemShowItemInFolder = shell.showItemInFolder.bind(shell);
shell.showItemInFolder = full => {
  void _showInFiles(full).then(shown => { if (!shown) _systemShowItemInFolder(full); }, () => _systemShowItemInFolder(full));
};
async function _showInFiles(full) {
  if (!_filesPrefs().enabled() || typeof full !== 'string' || !full.startsWith('/')) return false;
  let shown;
  try { shown = await _files().itemToShow(Buffer.from(full, 'utf8').toString('latin1')); } catch { return false; }
  _pendShow(shown);
  return true;
}
/** Files' window at a folder with an item in it chosen (itemToShow's answer, checked). */
function _pendShow(shown) {
  _filesPending.push({ path: shown.folder, select: shown.select });
  if (_filesPending.length > 8) _filesPending.shift();
  if (_panelWindows) _panelWindows.open('files');
  for (const owner of _filesOwners.values()) owner.send('files:pending');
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
  if (_pickerServer || !_inSession || !_panelWindows || !_filesPrefs().enabled()) return;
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
  if (!_filesPrefs().enabled()) return false;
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
    // On Hyprland's request socket (each resync, each reconnect); hyprctl only if that can't be had.
    readClients: async () => {
      try {
        const list = JSON.parse(await _hyprRequest('j/clients'));
        if (Array.isArray(list)) return list;
      } catch { /* hyprctl, below */ }
      const result = await _runProgram(HYPRCTL, ['clients', '-j']);
      if (result.code !== 0) throw new Error(result.stderr.trim() || `hyprctl exited ${result.code}`);
      return JSON.parse(result.stdout);
    },
  });
  // Which of them are Atmos's own, told to hyprland.lua by address: it never goes by their titles (Security V8).
  _ownWindows = createOwnWindows({
    model: _windows,
    hyprEval: _hyprEvalOk,
  });
  _windows.onChange(list => {
    _sendWindows(list);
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
      if (event.type === 'reloaded') {
        _ownWindows.reloaded();
        _tellShadow(_shadowWanted?.roles, _shadowWanted?.apps, { again: true });
        if (_cornersTold !== null) _tellCorners(_cornersTold, { again: true });
        return;
      }
      // A monitor back (turned on again at its button): the shell's windows left on no monitor are made again on it.
      if (event.type === 'monitor') { if (event.change === 'added') void _shell?.monitorBack?.().catch(error => console.warn(`[shell] monitor back: ${error.message}`)); void _windows.resync(); return; }
      _windows.onEvent(event);
    },
    onConnect: () => void _windows.resync(),
  });
  app.on('will-quit', () => { _windowEvents?.close(); _windows?.stop(); });
}
_page.handle('windows:list', [ROLE.desktop, ROLE.shell], () => (_windows ? _forPages(_withIcons(_windows.list()), { all: true }) : null));
// Their icons sent once each, by id (window-icons.cjs; the preload puts them back).
const _forPages = createWindowIcons();
/** The window list to the desktop and shell pages (windows:changed). */
function _sendWindows(list) {
  const shown = _forPages(_withIcons(list), { all: false });
  for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.shell])) contents.send('windows:changed', shown);
}
/** Each native window with its app's name and icon (desktop-entries.cjs appFor), for the taskbar and Alt+Tab. */
function _withIcons(list) {
  return list.map(window => {
    if (window.kind === 'panel') {
      // A panel's, or a window the desktop page made (Settings', 7b): what the panel host knows it as.
      const spec = _panelWindows?.specOf(window.panel) || _panelWindowSpecs().get(window.panel);
      return { ...window, icon: spec?.icon || null, app: spec?.label || null };
    }
    if (window.kind !== 'native') return window;
    const app = _appCatalog().appFor(window.class, { pid: window.pid });
    return { ...window, icon: app?.icon || null, app: app?.name || null };
  });
}

// ── The shell's windows (shell-host.cjs) ──────────────────────────────────────
let _shell = null;
// The panels' own windows (panel-window-host.cjs; step 5), with the shell's.
let _panelWindows = null;
// Which panels have windows of their own (step 5): Core's Terminal, and the
// panels Core lists that don't use background(); and
// the apps (step 6): Atmos Browser (6a), its engine and web pages in its
// window, and Matrix Chat (6b), its engine in its window, each made hidden
// as Atmos starts; and Finance's. And every other
// extension's panel (approved, or a developer folder), as Atmos starts.
const _WINDOWED_EXTENSIONS = new Set(['plugin:finance', 'plugin:browser', 'plugin:matrix-chat']);
const _APP_EXTENSIONS = new Set(['plugin:browser', 'plugin:matrix-chat']);
// Panels that are their window's title bar: Core's buttons over their top right, no title row of Core's.
// Atmos Browser (its tabs), Sable (its instrument), Music (the playing song, 7 Dec 2026: "no shit its music").
const _TITLE_BAR_EXTENSIONS = new Set(['plugin:browser', 'plugin:finance', 'plugin:music']);
// The first version of each made to run that way (its views reach its engine
// through Atmos, not the same window). An older copy installed (packages update on their own schedule, not with Core's) stays in the
// desktop window as it was made for.
const _WINDOW_READY = Object.freeze({ 'plugin:browser': '1.3.0', 'plugin:matrix-chat': '1.2.0' });
/** Whether this copy of an extension with full access is new enough for a window of its own, or the background window. */
function _windowReady(entry) {
  const least = _WINDOW_READY[refOf(entry)];
  return !least || compareVersions(String(entry.manifest?.version || entry.version || '0.0.0'), least) >= 0;
}
const { TERMINAL_ICON: _TERMINAL_ICON } = require('./js/core/terminal-icon.mjs'); // the one copy, its panel's and tabs' too
/** An SVG as a data: URL for the taskbar (its currentColor light, as Atmos's icons on the glass). */
function _iconData(svg) {
  if (typeof svg !== 'string' || !svg.trim().startsWith('<svg') || svg.length > 64 * 1024) return null;
  const coloured = svg.replace('<svg', '<svg color="rgb(232,232,236)"');
  return `data:image/svg+xml;base64,${Buffer.from(coloured).toString('base64')}`;
}
let _panelSpecs = null;
/** An extension's panel (its manifest's), or null. */
function _panelOf(entry) {
  try { return frames.describeContributions(entry, _filesOf(entry)).find(item => item.surface === 'panel') || null; } catch { return null; }
}
// An icon is 64 K characters at most (_iconData), so 192 KB of UTF-8 at
// most: a bigger file, or one that isn't a file, is never read, and no
// more than that of one that grows meanwhile.
const _ICON_BYTES = 3 * 64 * 1024;
/** A panel's icon, read from its extension's folder now, as a data: URL (or null). */
function _panelIconOf(entry, panel) {
  try {
    const file = panel?.icon ? resolveContainedPath(entry.path, `/${panel.icon}`) : null;
    const bytes = file && file.endsWith('.svg') ? readFileAtMost(file, _ICON_BYTES) : null;
    return bytes ? _iconData(bytes.toString('utf8')) : null;
  } catch { return null; }
}
/**
 * A developer folder's app icon read again once its files change (11 Nov: Sable's new icon, deployed, kept the old
 * one until Atmos started again): its windows' specs given it, the taskbar and the window list told.
 */
function _freshPanelIcons(entry) {
  if (!_panelSpecs) return;
  const ref = refOf(entry);
  const icon = _panelIconOf(entry, _panelOf(entry));
  let changed = false;
  for (const [id, spec] of _panelSpecs) {
    if (spec.ref !== ref || !icon || spec.icon === icon) continue;
    spec.icon = icon;
    // An open window keeps the spec it opened with (one from before _refreshPanelWindows made new ones).
    const held = _panelWindows?.specOf(id);
    if (held && held !== spec) held.icon = icon;
    changed = true;
  }
  if (!changed) return;
  // The taskbar's apps (open and pinned), then the window list (Alt+Tab's).
  _tellApps();
  if (_windows) _sendWindows(_windows.list());
}
/**
 * window id -> { label, ref (its extension, or null for Core's Terminal), icon, resident (an app: made hidden at start, its engine there), web (its web pages there) }.
 * A window's id is its panel's, but a sandboxed extension's: "community:<its panel's id>" (ownWindowId), with `panel`, its panel's id.
 */
function _panelWindowSpecs({ previous = null } = {}) {
  if (_panelSpecs) return _panelSpecs;
  const specs = new Map();
  specs.set('terminal', { label: 'Terminal', ref: null, icon: _iconData(_TERMINAL_ICON) });
  specs.set('files', { label: 'Files', ref: null, icon: _iconData(_FILES_ICON) });
  // Files as the file chooser (files-picker.cjs): a window of its own, Files' to the gate.
  specs.set(_PICK_WINDOW, { label: 'Choose Files', ref: null, icon: _iconData(_FILES_ICON), role: 'files' });
  const panelOf = _panelOf;
  const iconOf = _panelIconOf;
  const framed = _framedEntries();
  for (const entry of framed) {
    const ref = refOf(entry);
    if (!_WINDOWED_EXTENSIONS.has(ref) || entry.access === 'sandboxed' || !_windowReady(entry)) continue;
    const panel = panelOf(entry);
    if (!panel) continue;
    const app = _APP_EXTENSIONS.has(ref);
    // Atmos Browser's panel is its window's title bar (its tabs in that row, Chrome's way); Sable's too (19 Nov: its
    // instrument and timeframes in that row -- the window's own title row was a second header).
    specs.set(panel.id, { label: String(panel.label || entry.id).slice(0, 60), ref, icon: iconOf(entry, panel), resident: app, keepsRunning: app, web: app && _isWebExtension(ref), titleBar: _TITLE_BAR_EXTENSIONS.has(ref) });
  }
  // Sandboxed extensions' panels: a window each, as Core's listed panels',
  // with Core's title bar. Never an app's: their boot frames stay where
  // _bootFrameHome puts them, and their panels reach them through main as
  // Finance's does. One started while Atmos runs (approved, or a developer
  // folder handed over) gets its window then (_refreshPanelWindows); its
  // boot frame is the desktop window's until the next start.
  // A title that would be Atmos's own or another window's keeps its panel
  // in the desktop window (ownWindowTitle), as does a panel id one of
  // Core's panels has, or one longer than a window's can be. Their windows'
  // ids are in a namespace of their own (ownWindowId), so never one of
  // Core's windows' (Settings', or the Terminal's and Files', which the gate
  // knows by theirs). Those with windows already keep theirs as they are
  // (their titles, which the window model knows them by), before any new one.
  const titles = [...[...specs.values()].map(spec => spec.label), ...Object.values(SURFACE_TITLES)];
  // (Every extension but the few above that Core knows by name.)
  const community = framed.filter(entry => entry.access === 'sandboxed' || !_WINDOWED_EXTENSIONS.has(refOf(entry)));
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
    const id = ownWindowId(panel.id);
    if (!id) {
      console.warn(`[panel-windows] ${refOf(entry)}: its panel stays in Atmos's window (its id is longer than a window's can be)`);
      continue;
    }
    const label = ownWindowTitle(panel.label || entry.id, titles);
    if (!label) {
      console.warn(`[panel-windows] ${refOf(entry)}: its panel stays in Atmos's window (its title, "${String(panel.label || entry.id).slice(0, 60)}", is Atmos's own or another window's)`);
      continue;
    }
    titles.push(label);
    specs.set(id, { label, ref: refOf(entry), icon: iconOf(entry, panel), resident: false, keepsRunning: false, web: false, titleBar: _TITLE_BAR_EXTENSIONS.has(refOf(entry)), community: true, panel: panel.id });
  }
  // An extension's settings page: a window of its own for it ("<its name> settings"), opened from its card on
  // Settings → Extensions (extensions:open-settings), never on the taskbar's list of panels to open
  // (_panelWindowPanels). A sandboxed one's title as its panel's would be.
  for (const entry of framed) {
    const ref = refOf(entry);
    let settings = null;
    try { settings = frames.describeContributions(entry, _filesOf(entry)).find(item => item.surface === 'settings') || null; } catch { settings = null; }
    if (!settings) continue;
    const id = `settings:${ref.replace(':', '-')}`;
    if (id.length > 'settings:'.length + 64) continue;
    const community = entry.access === 'sandboxed';
    const name = `${String(entry.manifest?.displayName || settings.label || entry.id).slice(0, 48)} settings`;
    const label = community ? ownWindowTitle(name, titles) : name;
    if (!label) continue;
    titles.push(label);
    specs.set(id, { label, ref, icon: null, resident: false, keepsRunning: false, web: false, titleBar: false, community, settingsOnly: true });
  }
  _panelSpecs = specs;
  return specs;
}

/**
 * The panel windows again, once a sandboxed extension has started or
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
  // A pinned community app shows again, or not, with its extension.
  _tellTaskbarApps();
}

// The desktop window knows a panel's window by its panel's id (a sandboxed one's window id isn't it).
const _panelWindowPanels = () => [..._panelWindowSpecs()].filter(([, spec]) => !spec.settingsOnly).map(([id, spec]) => spec.panel || id);
function _panelWindowFor(panelId) {
  for (const [id, spec] of _panelWindowSpecs()) if ((spec.panel || id) === panelId) return id;
  return null;
}

/** A sandboxed extension's panel window, while its extension runs (its approval can be removed meanwhile: _stopNow). */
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
// An extension's settings (28 Oct: "it's confusing as fuck to have individual plugin controls inside of Atmos
// settings"), from its card on Settings → Extensions: the window for its settings alone (opened, or brought forward).
// 'here' where Atmos has no windows of its own for them (Atmos as one window): Settings shows them on its card.
_page.handle('extensions:open-settings', [ROLE.desktop], (_event, kind, id) => {
  if (!_panelWindows || typeof id !== 'string') return 'here';
  const ref = `${kind === 'service' ? 'service' : 'plugin'}:${id}`;
  const [windowId, spec] = [..._panelWindowSpecs()].find(([, item]) => item.ref === ref && item.settingsOnly) || [];
  if (!windowId || !_panelWindowRuns(spec)) return 'here';
  return _panelWindows.open(windowId) ? 'window' : 'here';
});
_page.handle('panel-window:control', [ROLE.panel], (event, action) => _panelWindows?.control(event, String(action)) ?? false);
// Atmos's own keys pressed in a panel's window or one of the shell's
// (window-keys.js): the desktop window acts as if they'd been pressed there.
// Settings comes to the front with it; a boot frame's key goes where its
// boot frame is (the desktop window relays it on).
const _FORWARDED_KEYS = new Set(['command-bar']);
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
      for (const item of frames.describeContributions(entry, _filesOf(entry))) {
        if (item.surface === 'boot') for (const code of item.keys || []) if (typeof code === 'string' && /^[A-Za-z0-9]{1,30}$/.test(code)) codes.add(code);
      }
    } catch { /* none of its own */ }
  }
  _bootKeyCodes = [...codes];
  return _bootKeyCodes;
}
const _shellCache = new Map(); // what the desktop window last told the shell, for a shell window that starts later
// The shutdown animation (js/shell/intro.js): the taskbar's window over the whole screen while it plays. A shutdown
// waits for it, not for long, and it stays on the mark while the session ends under it. rev/intro: a preview, which
// comes back. Whatever happens in its page, the screen is given back: never a dark screen.
const INTRO_PREVIEW_MS = 14000, INTRO_OUT_MS = 8000, INTRO_OUT_GOING_MS = 45000;
let _introTimer = null;
let _introOut = null; // a shutdown waiting for it
const _introStats = stats => { if (stats) console.log(`[intro] played: ${stats.frames} frames, the slowest ${stats.slowest} ms, ${stats.slow} slower than 34 ms`); };
function _endIntro() {
  clearTimeout(_introTimer);
  _introTimer = null;
  const running = _shellCache.delete('intro');
  _shell?.taskbar({ fill: false });
  if (running) _toShell('intro', { stop: true });
}
function _introGiveBackAfter(ms) {
  clearTimeout(_introTimer);
  _introTimer = setTimeout(() => { console.warn('[intro] still here: the desktop given back'); _endIntro(); }, ms);
}
function _playIntro(run) {
  const say = { play: true, run };
  _shellCache.set('intro', say);
  _toShell('intro', say);
  // After the page's told, so its taskbar stays at the bottom as its window grows.
  _shell.taskbar({ fill: true });
}
/** Before a shutdown (power.cjs): resolves when the animation's on the splash, or it's taken too long: the power command never depends on it. */
function _outBeforePower() {
  return new Promise(resolve => {
    if (!_shell || _shellCache.has('intro')) { resolve(); return; }
    _introOut = resolve;
    _introTimer = setTimeout(() => { console.warn('[intro] didn\u2019t reach the splash: going on'); _introOut = null; resolve(); }, INTRO_OUT_MS);
    _playIntro('out');
  });
}
/** The power command's been asked of the system: if that worked, this stays until the session ends; if not, or it's refused later, the desktop's back. */
function _outAfterPower(started) {
  if (!_shellCache.has('intro')) return;
  if (started) _introGiveBackAfter(INTRO_OUT_GOING_MS);
  else _endIntro();
}
_page.handle('shell:intro', [ROLE.desktop], () => {
  if (!_shell || _shellCache.has('intro')) return false;
  _introGiveBackAfter(INTRO_PREVIEW_MS);
  _playIntro('preview');
  return true;
});
_page.handle('taskbar:intro-at-splash', [ROLE.shell], (_event, stats) => {
  _introStats(stats);
  clearTimeout(_introTimer);
  const resolve = _introOut;
  _introOut = null;
  resolve?.();
});
_page.handle('taskbar:intro-done', [ROLE.shell], (_event, stats) => {
  _introStats(stats);
  _shellCache.delete('intro');
  _endIntro();
});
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
    // The launcher standing on the taskbar (or not): the taskbar draws no edge under it.
    onBarJoin: join => {
      _shellCache.set('bar-join', { join });
      _toShell('bar-join', { join });
      // The edge light along the launcher and the taskbar as one shape (the compositor's src/atmos/rim.cpp): what it shows, or nothing.
      void _hyprEvalOften(hyprLua.launcherShape(join)).catch(() => {});
    },
    hyprEval: _hyprEvalOk,
    readScreen: async () => {
      const result = await _runProgram(HYPRCTL, ['monitors', '-j']);
      const monitor = readMonitor(result.stdout);
      return { width: Math.round(monitor.width / monitor.scale), height: Math.round(monitor.height / monitor.scale) };
    },
  });
  try { _shell.setAutohide(readDisplayConf(fs.readFileSync(path.join(app.getPath('userData'), 'display.conf'), 'utf8')).autohide); } catch { /* none saved */ }
  // The mark stays while they're on, and goes as Atmos quits as it should: a
  // crash at any point (Chromium ending Atmos in a shell window's frame) is
  // found at the next start, which gives way.
  app.on('will-quit', () => { _shell?.stop(); _shellGuard.stopped(); });
  // Alt+Tab: one list of windows (the window model and the
  // desktop's panels), drawn in one window; each chosen as the taskbar would.
  const entriesNow = everywhere => switcherEntries({ windows: _withIcons(_windows.list()), panels: _shellCache.get('panels')?.list || [], selfPid: process.pid, everywhere });
  // Each window's picture (window-previews.cjs), taken as it opens: the last ones at once, the new as they come.
  // One opening is one list (each Tab draws the same again): its pictures go with its number.
  const previews = createWindowPreviews();
  let opening = 0;
  let openEntries = null;
  const drawSwitcher = (mode, entries, index) => {
    const fresh = entries !== openEntries;
    if (fresh) { openEntries = entries; opening += 1; }
    const shown = shownEntries(entries);
    const screen = _shell?.state().screen;
    const max = screen ? { width: Math.min(1600, screen.width - 64), height: Math.min(900, screen.height - 64) } : { width: 1600, height: 900 };
    _toSwitcher({ type: 'show', mode, entries: shown, index, max, opening });
    if (!fresh) return;
    const mine = opening;
    // By the entry, not where it was: one closed meanwhile (a middle click) moves the rest along.
    const asked = [...entries];
    previews.open(asked.map(entry => (entry.kind === 'window' ? entry.stableId : null)), (at, jpeg) => {
      const now = entries.indexOf(asked[at]);
      if (now >= 0) _toSwitcher({ type: 'preview', opening: mine, index: now, jpeg });
    });
  };
  const clearSwitcher = () => { openEntries = null; previews.close(); _toSwitcher({ type: 'hide' }); };
  const chooseEntry = entry => {
    if (entry.kind === 'window') { _shell?.bringForward(entry.address); return; }
    _shell?.raiseDesktop();
    if (entry.kind === 'panel') for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('shell:message', 'panel-activate', { id: entry.id });
  };
  _switcher = createSwitcher({
    // Every workspace's windows: from a game on its own workspace, Alt+Tab reaches the rest.
    list: () => entriesNow(true),
    show: ({ entries, index }) => { drawSwitcher('hold', entries, index); _shell?.showSwitcher(); },
    hide: () => { _switcherClosedAt = Date.now(); clearSwitcher(); _shell?.hideSwitcher(); },
    choose: chooseEntry,
    drop: ({ at, index }) => _toSwitcher({ type: 'remove', index: at, lit: index }),
  });
  // The workspaces (Super+Tab): each a small picture of the screen, from the window model and the screen read as it opens
  // (_switcherCommand); its pictures the same as Alt+Tab's, the desktop's behind each.
  let spacesNow = null;
  _workspaces = createWorkspaceView({
    list: () => spacesNow?.entries || [],
    show: ({ index }) => {
      const { shown, shots, refs, backdrop } = shownWorkspaces(spacesNow);
      _workspaceRefs = refs;
      const screen = _shell?.state().screen;
      const max = screen ? { width: Math.min(1600, screen.width - 64), height: Math.min(900, screen.height - 64) } : { width: 1600, height: 900 };
      openEntries = null;
      opening += 1;
      const mine = opening;
      _toSwitcher({ type: 'show', mode: 'spaces', entries: shown, index, max, opening, backdrop, aspect: spacesNow.aspect });
      previews.open(shots, (at, jpeg) => _toSwitcher({ type: 'preview', opening: mine, index: at, jpeg }));
      _shell?.showSwitcher({ focus: true });
    },
    // Let go: the keyboard back; one picked: the workspace's own window takes it.
    hide: ({ chosen }) => { spacesNow = null; _workspaceRefs = []; clearSwitcher(); _shell?.hideSwitcher({ giveBack: !chosen }); },
    choose: entry => { void _hyprEval(hyprLua.focusWorkspace(entry.id)).catch(() => {}); },
  });
  _openWorkspaces = async () => {
    let monitor = null;
    try { monitor = JSON.parse((await _runProgram(HYPRCTL, ['monitors', '-j'])).stdout).find(item => item.focused); } catch { /* none read */ }
    const scale = Number(monitor?.scale) > 0 ? Number(monitor.scale) : 1;
    const turned = [1, 3, 5, 7].includes(monitor?.transform);
    const screen = monitor
      ? { x: monitor.x, y: monitor.y, width: (turned ? monitor.height : monitor.width) / scale, height: (turned ? monitor.width : monitor.height) / scale }
      : _shell?.state().screen;
    const current = Number.isInteger(monitor?.activeWorkspace?.id) ? monitor.activeWorkspace.id : null;
    spacesNow = { ...workspaceEntries({ windows: _withIcons(_windows.list()), selfPid: process.pid, current, screen }), aspect: screen?.width > 0 && screen?.height > 0 ? screen.width / screen.height : 16 / 9 };
    if (_switcher.state() || _workspaces.isOpen()) return false;
    return !!_workspaces.toggle();
  };
  // Once the screen is known: the work area maximised windows fill (hyprland.lua atmosMax).
  void _shell.start(['taskbar', 'bar', 'switcher', 'flyout', 'snap', 'snip']).then(_tellKeptSpace);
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
    hyprEval: _hyprEvalOk,
    // The screen above the taskbar, as Hyprland keeps it.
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
  // Your order and pinned apps, for the taskbar as it starts.
  _tellTaskbarApps();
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
  _tellTaskbarApps();
}

// ── The taskbar's order and pinned apps (taskbar-apps.cjs) ───────────────────
// Yours, as on Windows: an app's icon dragged along the taskbar, an app
// pinned from its menu. The taskbar sends keys only; what a pinned app is
// called, its icon and what starts it are the main process's own (its spec,
// or the desktop file found for its windows' class).
let _taskbarAppsStore = null;
const _taskbarApps = () => (_taskbarAppsStore ??= createTaskbarApps({ file: path.join(app.getPath('userData'), 'taskbar.json') }));
/** An Atmos app a key names, as a window of its own: its window id and spec, or null (Files' picker, Settings' never). */
function _taskbarPanel(key) {
  const id = typeof key === 'string' && key.startsWith('panel:') ? key.slice(6) : null;
  const spec = id && id !== _PICK_WINDOW ? _panelWindowSpecs().get(id) : null;
  return spec && _panelWindowRuns(spec) ? { id, spec } : null;
}
/** A program a key names, from one of its windows now: { name, desktop (its desktop file, installed and listed, or null) }, or null. */
function _taskbarProgram(key) {
  if (typeof key !== 'string' || !key.startsWith('class:') || !_windows) return null;
  const window = _windows.list().find(item => item.kind === 'native' && typeof item.class === 'string' && item.class.toLowerCase() === key.slice(6));
  if (!window) return null;
  const found = _appCatalog().appFor(window.class, { pid: window.pid });
  return { name: found?.name || window.class, desktop: found?.id && _appCatalog().has(found.id) ? found.id : null };
}
const _taskbarDesktopOf = key => _taskbarProgram(key)?.desktop ?? null;
/** Another program's windows under a taskbar key (`class:<class>`), as listed. */
const _taskbarNativeWindows = key => (typeof key === 'string' && key.startsWith('class:') && _windows
  ? _windows.list().filter(item => item.kind === 'native' && typeof item.class === 'string' && item.class.toLowerCase() === key.slice(6))
  : []);
/** A pinned app as the taskbar draws it while it isn't running: { key, label, icon, mono, community }, or null (gone: not drawn, still kept). */
function _taskbarPinShown(pin) {
  if (pin.desktop) {
    const found = _appCatalog().list().find(item => item.id === pin.desktop);
    return found ? { key: pin.key, label: found.name || pin.desktop, icon: found.icon || null, mono: false, community: false } : null;
  }
  const panel = _taskbarPanel(pin.key);
  return panel ? { key: pin.key, label: panel.spec.label, icon: panel.spec.icon || null, mono: true, community: panel.spec.community === true } : null;
}
function _tellTaskbarApps() {
  if (!_shellMode) return;
  const { order, pinned } = _taskbarApps().state();
  const payload = { order, pinned: pinned.map(_taskbarPinShown).filter(Boolean) };
  _shellCache.set('taskbar-apps', payload);
  _toShell('taskbar-apps', payload);
}
// ── The desktop page's own child windows (surface-window.js; step 7) ──────────
// Opened by the desktop page itself (window.open, the same renderer), which
// draws them.
// Allowed only by a name made up each run and given to the desktop window
// alone, so no extension frame can open one (Electron doesn't say which
// frame opened a window); with no role of their own, they can't ask the main
// process for anything. Their input counts as Atmos's window's (a link
// opened just after).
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
  // Extensions' effects (SDK 1.12): drawn over the apps, never under the pointer (surface-windows.cjs).
  if (passPointerThrough(kind, win)) {
    _effectsWatch.start();
    win.on('closed', () => {
      if (_surfaceWindows.get('effects') !== win && _surfaceWindows.has('effects')) return;
      _effectsWatch.stop();
      _windowArt.clearAll();
    });
  }
  // Settings' is an app's window (7b): placed, on the taskbar and in Alt+Tab as a panel's is; the effects' are the shell's.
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
      if (message.payload.corners !== undefined) _tellCorners(message.payload.corners);
      _tellBars(message.payload);
      // Other apps' look follows (app-look.cjs): GTK and Qt's light or dark and accent, in gsettings.
      _appLook.apply(message.payload);
      _tellShadow(message.payload.shadow, message.payload.shadowApps);
    }
    // The wallpaper's colours changed: the ambient edge light's with them.
    if (message.topic === 'wallpaper-tone') _tellBars(_shellCache.get('appearance'));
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
let _workspaces = null;
let _openWorkspaces = async () => false;
let _workspacesOpenedAt = 0;
// The workspaces opening (the screen read first): Super+Tab's steps and Super coming up wait for it.
let _workspacesOpening = null;
// The stableIds of the windows the workspaces show, by the number each was sent with (shownWorkspaces' refs).
let _workspaceRefs = [];
let _lateCommitAt = 0;
let _switcherClosedAt = 0;
const _ARROWS = { 'switcher-left': 'ArrowLeft', 'switcher-right': 'ArrowRight', 'switcher-up': 'ArrowUp', 'switcher-down': 'ArrowDown' };
/**
 * Alt+Tab's and the workspaces' page only (18 Nov): it alone takes 'switcher' messages (js/shell/switcher.js), and each
 * window's picture is a full-size JPEG (window-previews.cjs, hundreds of KB): sent to every shell window, it was
 * copied to the taskbar's, the command bar's, the flyout's, the snap preview's and the snipping tool's pages too,
 * which dropped it.
 */
function _toSwitcher(payload) {
  const contents = _shell?.switcherContents?.();
  if (contents && !contents.isDestroyed()) contents.send('shell:message', 'switcher', payload);
}
// The workspaces' keys are its window's (it knows the rows of tiles): said to its page.
const _workspacesKey = key => _toSwitcher({ type: 'key', key });
function _switcherCommand(command) {
  if (!_switcher) return;
  if (command === 'workspaces') {
    // Said twice in a moment (a mouse button's press and release): once. The key again later closes it.
    if (Date.now() - _workspacesOpenedAt < 400) return;
    _workspacesOpenedAt = Date.now();
    if (_workspaces.isOpen()) { _workspaces.cancel(); return; }
    _switcher.cancel();
    const opening = _openWorkspaces().catch(() => false).finally(() => { if (_workspacesOpening === opening) _workspacesOpening = null; });
    _workspacesOpening = opening;
    return;
  }
  // Super held after Super+Tab (hyprland.lua atmosSpaces): Tab again a step on (Shift+Tab back), Super coming up goes to
  // the one lit; said to its page as keys, after it has opened. Closed meanwhile (Esc, a click): nothing.
  if (WORKSPACE_HOLD_KEYS[command]) {
    const say = () => { if (_workspaces.isOpen()) _workspacesKey(WORKSPACE_HOLD_KEYS[command]); };
    if (_workspacesOpening) void _workspacesOpening.then(say); else say();
    return;
  }
  if (command === 'workspaces-close') { _workspaces.cancel(); return; }
  if (_workspaces.isOpen() && command !== 'switcher-next' && command !== 'switcher-previous') {
    if (command === 'switcher-cancel') _workspaces.cancel();
    else if (command === 'switcher-commit') _workspacesKey('Enter');
    else if (_ARROWS[command]) _workspacesKey(_ARROWS[command]);
    return;
  }
  // Alt+Tab while the workspaces are open: they go first.
  if (command === 'switcher-next' || command === 'switcher-previous') {
    _workspaces.cancel();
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
_page.handle('switcher:pick', [ROLE.shell], (_event, index) => ((_workspaces?.isOpen() ? _workspaces.pick(Number(index)) : _switcher?.pick(Number(index))) ? true : null));
// The workspaces let go from their window (Esc, a click beside the tiles, the keyboard taken elsewhere).
_page.handle('switcher:cancel', [ROLE.shell], () => { _workspaces?.cancel(); return true; });
// A window's box in the workspaces dragged onto another workspace's tile (6 Dec): the window moved there, the view
// staying open. By the number it was sent with; never Atmos's own windows (they're never sent), nor a pinned one.
_page.handle('switcher:move', [ROLE.shell], async (_event, ref, to) => {
  const target = _workspaces?.isOpen() ? _workspaces.at(Number(to)) : null;
  const stableId = Number.isInteger(ref) ? _workspaceRefs[ref] : null;
  const window = target && stableId ? _windows.list().find(item => item.stableId === stableId && (item.kind === 'native' || item.kind === 'panel') && !item.pinned) : null;
  if (!window || window.workspace?.id === target.id) return null;
  try { await _hyprEval(hyprLua.toWorkspace(window.address, target.id)); return true; } catch { return null; }
});
// A tile middle-clicked, as on the taskbar: its window asked to close as its own close button would (an app may ask to
// save first), or its panel in Atmos's window closed. The tile goes; the switcher stays open, and goes with the last.
// The desktop as a canvas (11 Nov: "make my background essentially an infinite canvas"): the desktop page's press on
// its bare background, still held. On Hyprland's request socket, not a hyprctl process: the sooner the compositor has it,
// the less of the drag it misses. Fixed text; nothing of the page's goes in. _hyprEval, not _hyprEvalOften (18 Nov):
// a zoom step or Show desktop (a toggle) Hyprland was sent and was slow to answer is never run a second time by hyprctl.
// Its wheel there: zoomed out (down) or back in (up), around the pointer (the compositor's src/atmos/zoom.cpp takes the wheel from then on).
_page.handle('canvas:zoom', [ROLE.desktop], async (_event, steps) => {
  if (!_shellMode || !Number.isFinite(Number(steps)) || Number(steps) === 0) return false;
  try { await _hyprEval(hyprLua.canvasZoom(Number(steps))); return true; } catch { return false; }
});
_page.handle('canvas:grab', [ROLE.desktop], async () => {
  if (!_shellMode) return false;
  try { await _hyprEval(hyprLua.canvasGrab()); return true; } catch { return false; }
});
// The desktop's right-click menu (js/core/desktop-menu.js; 15 Nov: "add more controls to the right click ctx menu when
// u right click the desktop"): what its keys do, asked by a word of a few. "available": whether this is the session
// (elsewhere the menu has none of them). Fixed text to Hyprland; nothing of the page's goes in.
// The taskbar's Show desktop strip (taskbar.js) asks the same, as Super+D does.
_page.handle('desktop:do', [ROLE.desktop, ROLE.shell], async (_event, word) => {
  if (!_shellMode) return false;
  if (word === 'available') return true;
  if (word === 'workspaces') { _switcherCommand('workspaces'); return true; }
  const lua = word === 'fit' ? hyprLua.canvasFit() : word === 'show-desktop' ? hyprLua.showDesktop() : null;
  if (!lua) return false;
  try { await _hyprEval(lua); return true; } catch { return false; }
});
_page.handle('switcher:close', [ROLE.shell], (_event, index) => {
  const at = Number(index);
  const gone = _workspaces?.isOpen() ? null : _switcher?.remove(at);
  if (!gone) return null;
  if (gone.kind === 'window') _shell?.closeApp(gone.address);
  else if (gone.kind === 'panel') for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('shell:message', 'panel-close', { id: gone.id });
  return true;
});
// Alt+` in Atmos's own window (task-view.js), with the shell's windows: Alt+Tab's
// switcher, held (on, or back with Shift), and Alt coming up there chooses.
_page.handle('switcher:hold', [ROLE.desktop, ROLE.panel, ROLE.shell], (_event, back) => {
  if (!_switcher) return null;
  _workspaces.cancel();
  return (back === true ? _switcher.previous() : _switcher.next()) ? true : null;
});
_page.handle('switcher:release', [ROLE.desktop, ROLE.panel, ROLE.shell], () => (_switcher?.commit() ? true : null));
// Each shell window the size of what it draws (Hyprland blurs a window's
// whole rectangle): its page says, the window follows.
const _drawnSize = value => Number.isFinite(value) && value > 0 && value < 100000;
// The command bar's window lost the keyboard as it opened: given it back (bar.js; shell-host.cjs refocusBar).
_page.handle('bar:refocus', [ROLE.shell], () => _shell?.refocusBar() ?? false);
_page.handle('bar:size', [ROLE.shell], (_event, height, standing, tall) => (_drawnSize(height) ? _shell?.barSize(height, standing, tall) ?? null : null));
_page.handle('switcher:size', [ROLE.shell], (_event, size) => (_drawnSize(size?.width) && _drawnSize(size?.height) ? _shell?.switcherResize(size) ?? null : null));
// A taskbar flyout (the volume, the calendar, an app's windows): its own
// window, the size of what it draws, above the taskbar's button, with the
// keyboard while it's open. The taskbar asks; the flyout's page draws it.
const _toShell = (topic, payload) => { for (const contents of _roles.contentsOf([ROLE.shell])) contents.send('shell:message', topic, payload); };
_page.handle('flyout:open', [ROLE.shell], (_event, request) => {
  const flyout = checkFlyout(request);
  if (!flyout || !_shell) return null;
  // An app's menu: what it says is the main process's own. An Atmos app's
  // window: what closing it does, Quit; any app that can be: Pin to taskbar,
  // or Unpin. Nothing to say: no menu.
  if (flyout.kind === 'app') {
    const key = flyout.data.key;
    const panel = _taskbarPanel(key);
    const found = panel ? _panelWindows?.apps().find(item => item.id === panel.id) : null;
    const pinned = !!_taskbarApps().pinnedOf(key);
    const pinnable = !pinned && (!!panel || !!_taskbarDesktopOf(key));
    const shown = pinned ? _taskbarPinShown(_taskbarApps().pinnedOf(key)) : null;
    const label = found?.label || panel?.spec.label || shown?.label || _taskbarProgram(key)?.name || key.slice(6);
    // Another program's windows (not an Atmos app's: those have Quit): Close window, or Close all windows (6 Dec, the user).
    const windows = found ? 0 : _taskbarNativeWindows(key).length;
    if (!found && !pinned && !pinnable && !windows) return null;
    flyout.data = {
      key, id: found?.id ?? null, label: String(label).slice(0, 120), hidden: found?.hidden === true, closes: found ? found.closes : null,
      community: found ? found.community === true : panel?.spec.community === true, pinned, pinnable, windows,
    };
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
// The same for an app's window, its title bar Atmos's (drawn by the compositor, through the control channel):
// only a native window the window model has, the point on its screen (layout points) where the compositor says.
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
  void _hyprEval(hyprLua.snapWindow(chosen.address, chosen.zone)).catch(() => {});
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
  if (target) setTimeout(() => { void _hyprEval(hyprLua.paste(target.address, target.keys)).catch(() => {}); }, _PASTE_DELAY_MS);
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
// On or off: the flyout's Turn on, Settings → Desktop's switch (off forgets the history, keeps the pinned).
_page.handle('clipboard:set-on', [ROLE.shell, ROLE.desktop], (_event, on) => ({ ok: true, on: _clipboardHistory().setOn(on === true) }));
_page.handle('clipboard:state', [ROLE.desktop], () => ({ available: !!_shell, on: _clipboardHistory().isOn(), count: _clipboard?.count() ?? 0,
  ..._clipboardHistory().limits(), keepChoices: [...KEEP_CHOICES], forgetChoices: Object.keys(FORGET_CHOICES) }));
// How many it keeps and how long (Settings → Desktop → Clipboard): clipboard-history.cjs takes only its own choices.
_page.handle('clipboard:set-limits', [ROLE.desktop], (_event, limits) => ({ ok: true, ..._clipboardHistory().setLimits({
  keep: limits?.keep === undefined ? undefined : Number(limits.keep), forget: typeof limits?.forget === 'string' ? limits.forget : undefined,
}) }));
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
// The taskbar's order, as you left it after a drag (keys only: taskbar-apps.cjs keeps the ones that are keys).
_page.handle('taskbar:arrange', [ROLE.shell], (_event, order) => {
  if (!_shellMode || !_taskbarApps().arrange(order)) return false;
  _tellTaskbarApps();
  return true;
});
// Pin to taskbar, or Unpin (an app's menu): an Atmos app with a window of
// its own, or a program whose windows' desktop file is installed (the
// main process finds it, from a window of it now; the taskbar names none).
_page.handle('taskbar:pin', [ROLE.shell], (_event, key, on) => {
  if (!_shellMode || !isEntryKey(key)) return false;
  let done;
  if (on !== true) done = _taskbarApps().unpin(key);
  else if (_taskbarPanel(key)) done = _taskbarApps().pin(key);
  else {
    const desktop = _taskbarDesktopOf(key);
    done = desktop ? _taskbarApps().pin(key, desktop) : false;
  }
  if (done) _tellTaskbarApps();
  return done;
});
// A pinned app that isn't running, clicked: started (an Atmos app's window
// opened; a program by its desktop file, as the command bar starts one).
_page.handle('taskbar:launch', [ROLE.shell], async (_event, key) => {
  const pin = _shellMode && isEntryKey(key) ? _taskbarApps().pinnedOf(key) : null;
  if (!pin) return false;
  if (pin.desktop) return (await _launchApp(pin.desktop)).ok === true;
  const panel = _taskbarPanel(key);
  if (!panel || !_panelWindows) return false;
  return panel.id === 'files' ? _openFiles(null) : _panelWindows.open(panel.id);
});
// A click on a native window's taskbar entry: focus, minimise, put back.
_page.handle('windows:click', [ROLE.shell], (_event, address) => _shell?.taskbarClick(typeof address === 'string' ? address : '') ?? null);
// A middle click on an app's taskbar entry: its window asked to close (an app's or a panel's only).
_page.handle('windows:close', [ROLE.shell], (_event, address) => _shell?.closeApp(typeof address === 'string' ? address : '') ?? false);
// An app's menu, Close window / Close all windows: each of another program's windows under that key asked to close.
_page.handle('taskbar:close-windows', [ROLE.shell], (_event, key) => {
  let asked = 0;
  for (const window of _taskbarNativeWindows(typeof key === 'string' ? key : '')) if (_shell?.closeApp(window.address)) asked += 1;
  return asked;
});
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
// Atmos session with the shell's windows, the ones Core lists, and every
// sandboxed one. Wallpaper reaches
// the other windows as plain data (6b). A sandboxed
// extension can't use background(). Decided once, at start: one approved
// later runs in the desktop window until the next start.
const _BACKGROUND_LISTED = new Set(['service:location', 'plugin:finance']);
let _backgroundRefs = null;
function _bootFrameHome(entry) {
  if (!_shellMode) return 'desktop';
  if (entry.access === 'sandboxed') return 'background';
  return _BACKGROUND_LISTED.has(refOf(entry)) && _windowReady(entry) ? 'background' : 'desktop';
}
function _backgroundExtensions() {
  if (!_shellMode || !_trust) return [];
  if (_backgroundRefs) return _backgroundRefs;
  _backgroundRefs = _framedEntries().filter(entry => {
    if (_bootFrameHome(entry) !== 'background') return false;
    try { return frames.describeContributions(entry, _filesOf(entry)).some(item => item.surface === 'boot'); }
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
// What waits for each window's page, in order: one listener a window, not
// one a message. A load that fails (or a window gone) drops what waited, so
// it never goes to a later page that didn't ask for it; the relay's own
// timeouts answer the callers.
const _waitingForLoad = new Map(); // webContents -> [send]
const _WAITING_MAX = 2000;
function _whenLoaded(contents, send) {
  if (!contents.isLoadingMainFrame()) { send(); return; }
  let waiting = _waitingForLoad.get(contents);
  if (!waiting) {
    waiting = [];
    _waitingForLoad.set(contents, waiting);
    const done = sendAll => {
      contents.removeListener('did-finish-load', finished);
      contents.removeListener('did-fail-load', failed);
      contents.removeListener('destroyed', gone);
      const queued = _waitingForLoad.get(contents) || [];
      _waitingForLoad.delete(contents);
      if (sendAll && !contents.isDestroyed()) for (const item of queued) item();
    };
    const finished = () => done(true);
    const failed = (_event, code, _description, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // a frame's, or an aborted load another replaces
      console.warn(`[main] a window's page failed to load (${code}): ${(_waitingForLoad.get(contents) || []).length} messages for it dropped`);
      done(false);
    };
    const gone = () => done(false);
    contents.on('did-finish-load', finished);
    contents.on('did-fail-load', failed);
    contents.once('destroyed', gone);
  }
  if (waiting.length >= _WAITING_MAX) { console.warn('[main] too many messages waiting for a window to load: one dropped'); return; }
  waiting.push(send);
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
    if (target === 'window:background' || target === 'hub:location') return _backgroundContents();
    // An extension's state and its inputs and outputs (bindings.js) are the desktop window's.
    if (target === 'window:desktop' || kind === 'state' || kind === 'bindings' || kind === 'panel' || kind === 'hub') return desktop;
    if (_appExtensions().includes(target)) return _panelWindows?.contentsFor(target) ?? null;
    return _backgroundExtensions().includes(target) ? _backgroundContents() : desktop;
  },
  send: (contents, message, how = 'request') => _whenLoaded(contents, () => contents.send(how === 'push' ? 'frames:push' : 'frames:relay', message)),
  // The windows that hold extension frames.
  pushTargets: () => _roles.contentsOf([ROLE.desktop, ROLE.background, ROLE.panel]),
  // A hub op that needs a service (Wallpaper, Location's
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
  // one with full access's, for the namespaces it declares, as its bridge checks.
  mayReadLegacy: (ref, namespace) => {
    const entry = _framedEntries().find(item => refOf(item) === ref);
    const declared = entry?.manifest?.legacyStorage?.state;
    return !!entry && entry.access !== 'sandboxed' && Array.isArray(declared) && declared.includes(namespace);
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
_page.handle('apps:list', [ROLE.desktop], () => _appCatalog().list());
_page.handle('apps:launch', [ROLE.desktop], (_event, id) => _launchApp(id));
/** An installed app started: { ok } or { ok: false, error }. The command bar's, and a pinned app's on the taskbar. */
async function _launchApp(id) {
  if (!_appCatalog().has(id)) return { ok: false, error: 'That app isn\u2019t installed' };
  if (process.env.HYPRLAND_INSTANCE_SIGNATURE) {
    try {
      const answer = await _hyprEval(hyprLua.launchApp(id));
      return answer === 'ok' ? { ok: true } : { ok: false, error: answer || 'Hyprland didn\u2019t start it' };
    } catch (error) {
      return { ok: false, error: error.message || 'Hyprland didn\u2019t start it' };
    }
  }
  // Started, or why not: a missing gtk-launch (Debian's libgtk-3-bin) comes
  // as an 'error' event after spawn returns, never a throw.
  return new Promise(resolve => {
    try {
      const { spawn } = require('child_process');
      const child = spawn('/usr/bin/gtk-launch', [id], { detached: true, stdio: 'ignore' });
      child.once('error', error => resolve({ ok: false, error: error.code === 'ENOENT' ? 'gtk-launch isn\u2019t installed' : error.message }));
      child.once('spawn', () => { child.unref(); resolve({ ok: true }); });
    } catch (error) {
      resolve({ ok: false, error: error.message });
    }
  });
}

/** A program's end: { code, stdout, stderr }, `input` written to it first. */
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
// The crop's PNG, made on a worker thread (png-encode.cjs): a full 4K or several screens' selection
// took the shell hundreds of milliseconds here, pixel by pixel and through nativeImage.
function _encodeCrop(frame, rect) {
  const rgb = cropRgb(frame, rect);
  const moved = rgb.byteOffset === 0 && rgb.buffer.byteLength === rgb.length ? rgb.buffer : rgb.buffer.slice(rgb.byteOffset, rgb.byteOffset + rgb.length);
  return new Promise((resolve, reject) => {
    const { Worker } = require('worker_threads');
    const worker = new Worker(path.join(__dirname, 'js', 'core', 'png-encode-worker.cjs'), { workerData: { rgb: moved, width: rect.width, height: rect.height }, transferList: [moved] });
    worker.once('message', answer => {
      if (answer?.ok) resolve(Buffer.from(answer.png.buffer, answer.png.byteOffset, answer.png.byteLength));
      else reject(new Error(`the screenshot couldn\u2019t be encoded: ${answer?.error}`));
      void worker.terminate();
    });
    worker.once('error', reject);
    worker.once('exit', code => { if (code !== 0) reject(new Error(`the screenshot's encoder ended (${code})`)); });
  });
}

_page.handle('effects:scene', [ROLE.desktop], () => _effectsWatch.scene());

function _screenshotter() {
  if (_snip) return _snip;
  const { spawn } = require('child_process');
  _snip = createSnip({
    mark: label => _timeline().mark(label),
    // The session's own overlay: one capture, raw, chosen from on Atmos's window.
    grab: _grabScreen,
    overlay: _snipOverlay,
    encodeCrop: _encodeCrop,
    write: (file, bytes) => fs.promises.writeFile(file, bytes),
    home: app.getPath('home'),
    hyprland: !!process.env.HYPRLAND_INSTANCE_SIGNATURE,
    run: _runProgram,
    selfPid: process.pid,
    // Hyprland paints software cursors into the screen: hidden for a capture. On the request socket (18 Nov), not a
    // hyprctl process: showing it again comes between the frame taken and the overlay shown.
    cursor: visible => _hyprEval(hyprLua.cursorVisible(visible === true)).catch(() => null),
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
      // The picture's descriptor is closed however it ends (wl-copy missing too).
      let open = true;
      const close = () => { if (open) { open = false; try { fs.closeSync(input); } catch { /* gone */ } } };
      try {
        const child = spawn('/usr/bin/wl-copy', ['-t', 'image/png'], { stdio: [input, 'ignore', 'ignore'] });
        child.on('error', error => { close(); reject(error); });
        child.on('exit', code => { close(); code === 0 ? resolve() : reject(new Error(`wl-copy ${code}`)); });
      } catch (error) {
        close();
        reject(error);
      }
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

// The screen recorder (recording.cjs; linux/atmos-record does the recording): Settings → Desktop → Recording's
// size, bitrate and limit (recording.conf in Atmos's folder), and `record` in the launcher. Super+Shift+R is the compositor's.
let _recording = null;
function _recorder() {
  _recording ??= createRecording({ file: path.join(app.getPath('userData'), 'recording.conf'), run: _runProgram });
  return _recording;
}
_page.handle('recording:get', [ROLE.desktop], async () => {
  if (!powerAvailable()) return { ok: false, error: 'Only in the Atmos session on Linux' };
  return { ok: true, ..._recorder().get(), ...(await _recorder().status()) };
});
_page.handle('recording:set', [ROLE.desktop], (_event, change) => {
  if (!powerAvailable()) return { ok: false, error: 'Only in the Atmos session on Linux' };
  try { return { ok: true, ..._recorder().set({ size: change?.size, bitrate: change?.bitrate, limit: change?.limit }) }; }
  catch (error) { return { ok: false, error: error.message }; }
});
_page.handle('recording:toggle', [ROLE.desktop, ROLE.shell], () => {
  if (!powerAvailable()) return { ok: false, error: 'Only in the Atmos session on Linux' };
  return _recorder().toggle();
});
// A recording running is shown on the taskbar (taskbar-tray.js): its time and size, a click stops it. Followed from
// atmos-record's run folder, whoever started it (Super+Shift+R, the launcher, a terminal).
let _recordingWatch = null;
function _recordingState() {
  if (!powerAvailable()) return { recording: false };
  _recordingWatch ??= watchRecording(path.join(process.env.XDG_RUNTIME_DIR || '/tmp', 'atmos-record'), state => {
    const shown = { recording: state.recording, started: state.started ?? null, bytes: state.bytes ?? null };
    for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.shell])) contents.send('recording:changed', shown);
  });
  const state = _recordingWatch.state();
  return { recording: state.recording, started: state.started ?? null, bytes: state.bytes ?? null };
}
_page.handle('recording:state', [ROLE.desktop, ROLE.shell], () => _recordingState());
app.whenReady().then(() => { if (powerAvailable()) _recordingState(); });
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

// Settings → Appearance → Scale (display-scale.cjs): the whole screen's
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
// Atmos's light or dark and accent for every other app (app-look.cjs), written to gsettings as the theme
// reaches the shell: at start and on each change, in the session only (the 'appearance' message is the shell's).
const _appLook = createAppLook({ run: _runProgram });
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
// Settings → Hotkeys → Mouse (mouse-settings.cjs, 17 Dec): the pointer's and the wheel's speed and the rest, for
// every mouse, applied at once and kept for the next login (display.conf, which linux/hyprland.lua reads).
let _mouseSettings = null;
function _mouse() {
  if (!powerAvailable() || !process.env.HYPRLAND_INSTANCE_SIGNATURE) throw new Error('The mouse is set here only in the Atmos session on Hyprland');
  _mouseSettings ??= createMouseSettings({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') });
  return _mouseSettings;
}
_page.handle('mouse:get', [ROLE.desktop], async () => {
  try { return { ok: true, ...(await _mouse().get()) }; } catch (error) { return { ok: false, error: error.message }; }
});
_page.handle('mouse:set', [ROLE.desktop], async (_event, changes) => {
  try { return { ok: true, ...(await _mouse().set(changes && typeof changes === 'object' ? changes : {})) }; } catch (error) { return { ok: false, error: error.message }; }
});
// Settings → System (system-settings.cjs, 18 Dec): Wi-Fi, Bluetooth, power and battery, brightness, microphones,
// through the system's own services. In the Atmos session only; every answer { ok, ... } or { ok: false, error }.
let _systemSettings = null;
function _system() {
  if (!powerAvailable()) throw new Error('Only in the Atmos session on Linux');
  _systemSettings ??= createSystemSettings({
    run: _runProgram,
    exists: file => fs.existsSync(file),
    list: dir => { try { return fs.readdirSync(dir); } catch { return []; } },
    readFile: file => { try { return fs.readFileSync(file, 'utf8').slice(0, 4096); } catch { return null; } },
  });
  return _systemSettings;
}
// Each answer { ok, ... }, or { ok: false, error } (what couldn't be done, said under its section).
async function _systemAnswer(call) {
  try {
    const result = await call(_system());
    return { ok: !result?.error, ...result };
  } catch (error) { return { ok: false, error: error.message }; }
}
_page.handle('system:wifi:get', [ROLE.desktop], () => _systemAnswer(system => system.wifi.get()));
_page.handle('system:wifi:set-on', [ROLE.desktop], (_event, on) => _systemAnswer(system => system.wifi.setOn(on === true)));
_page.handle('system:wifi:scan', [ROLE.desktop], () => _systemAnswer(system => system.wifi.scan()));
_page.handle('system:wifi:connect', [ROLE.desktop], (_event, ask) => _systemAnswer(system => system.wifi.connect({ ssid: typeof ask?.ssid === 'string' ? ask.ssid : '', password: typeof ask?.password === 'string' ? ask.password : '' })));
_page.handle('system:wifi:disconnect', [ROLE.desktop], () => _systemAnswer(system => system.wifi.disconnect()));
_page.handle('system:wifi:forget', [ROLE.desktop], (_event, ask) => _systemAnswer(system => system.wifi.forget({ ssid: typeof ask?.ssid === 'string' ? ask.ssid : '' })));
_page.handle('system:bluetooth:get', [ROLE.desktop], () => _systemAnswer(system => system.bluetooth.get()));
_page.handle('system:bluetooth:set-on', [ROLE.desktop], (_event, on) => _systemAnswer(system => system.bluetooth.setOn(on === true)));
_page.handle('system:bluetooth:scan', [ROLE.desktop], () => _systemAnswer(system => system.bluetooth.scan()));
_page.handle('system:bluetooth:act', [ROLE.desktop], (_event, ask) => _systemAnswer(system => system.bluetooth.act({ address: typeof ask?.address === 'string' ? ask.address : '', action: typeof ask?.action === 'string' ? ask.action : '' })));
_page.handle('system:power:get', [ROLE.desktop], () => _systemAnswer(system => system.power.get()));
_page.handle('system:power:set-profile', [ROLE.desktop], (_event, name) => _systemAnswer(system => system.power.setProfile(typeof name === 'string' ? name : '')));
_page.handle('system:brightness:get', [ROLE.desktop], () => _systemAnswer(system => system.brightness.get()));
_page.handle('system:brightness:set', [ROLE.desktop], (_event, percent) => _systemAnswer(system => system.brightness.set(Number(percent))));
_page.handle('system:mic:get', [ROLE.desktop], () => _systemAnswer(system => system.inputs.get()));
_page.handle('system:mic:choose', [ROLE.desktop], (_event, source) => _systemAnswer(system => system.inputs.choose(typeof source === 'string' ? source : '')));
_page.handle('system:mic:set-volume', [ROLE.desktop], (_event, percent) => _systemAnswer(system => system.inputs.setVolume(Number(percent))));
_page.handle('system:mic:toggle-mute', [ROLE.desktop], () => _systemAnswer(system => system.inputs.toggleMute()));
_page.handle('system:speakers:get', [ROLE.desktop], () => _systemAnswer(system => system.outputs.get()));
_page.handle('system:speakers:choose', [ROLE.desktop], (_event, sink) => _systemAnswer(system => system.outputs.choose(typeof sink === 'string' ? sink : '')));
_page.handle('system:speakers:set-volume', [ROLE.desktop], (_event, percent) => _systemAnswer(system => system.outputs.setVolume(Number(percent))));
_page.handle('system:speakers:toggle-mute', [ROLE.desktop], () => _systemAnswer(system => system.outputs.toggleMute()));
// About this PC, its drives, and the default apps (system-about.cjs, 19 Dec).
let _systemAboutMade = null;
function _systemAbout() {
  if (!powerAvailable()) throw new Error('Only in the Atmos session on Linux');
  _systemAboutMade ??= createSystemAbout({
    run: _runProgram,
    exists: file => fs.existsSync(file),
    readFile: file => { try { return fs.readFileSync(file, 'utf8').slice(0, 65536); } catch { return null; } },
    os: require('os'),
    version: app.getVersion(),
    entryFor: id => _appCatalog().entryFor(id),
    listed: id => _appCatalog().list().some(item => item.id === id),
    runsIt: id => { try { const exec = _appCatalog().execFor(id); return typeof exec === 'string' && handlerRuns(exec); } catch { return true; } },
  });
  return _systemAboutMade;
}
const _aboutAnswer = call => _systemAnswer(() => call(_systemAbout()));
_page.handle('system:about:get', [ROLE.desktop], () => _aboutAnswer(about => about.about()));
_page.handle('system:storage:get', [ROLE.desktop], () => _aboutAnswer(about => about.storage()));
// Shown in Files: only a drive the list has now (never a path the page names freely).
_page.handle('system:storage:open', [ROLE.desktop], (_event, target) => _aboutAnswer(async about => {
  const { drives = [] } = await about.storage();
  if (typeof target !== 'string' || !drives.some(drive => drive.target === target)) return { error: 'That drive isn’t here any more' };
  await _openFolderFromApp(target);
  return { done: true };
}));
_page.handle('system:defaults:get', [ROLE.desktop], () => _aboutAnswer(about => about.defaults.get()));
_page.handle('system:defaults:set', [ROLE.desktop], (_event, ask) => _aboutAnswer(about => about.defaults.set(typeof ask?.group === 'string' ? ask.group : '', typeof ask?.app === 'string' ? ask.app : '')));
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
// Edge light (Settings → Desktop → Glass): windows' edges catch the pointer's light, drawn by the compositor too (rim.cpp).
function _edgeLight() {
  if (!powerAvailable()) return false;
  try { return createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).edgeLight(); } catch { return false; }
}
// …and its style (Settings → Desktop → Glass → Edge light → Style): one of edge-light-presets.cjs's, saved in display.conf.
function _edgeLightStyle() {
  try { return createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).edgeLightStyle(); } catch { return DEFAULT_EDGE_LIGHT_PRESET; }
}
_page.handle('display:set-edge-light-style', [ROLE.desktop], async (_event, id) => {
  if (!powerAvailable()) return { ok: false, error: 'Only in the Atmos session on Linux' };
  try {
    const done = { ok: true, ...createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).setEdgeLightStyle(String(id)) };
    _tellBars(_shellCache.get('appearance'));
    return done;
  } catch (error) { return { ok: false, error: error.message }; }
});
_page.handle('display:set-edge-light', [ROLE.desktop], async (_event, on) => {
  if (!powerAvailable()) return { ok: false, error: 'Only in the Atmos session on Linux' };
  try {
    const done = { ok: true, ...createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).setEdgeLight(on === true) };
    _tellBars(_shellCache.get('appearance'));
    return done;
  } catch (error) { return { ok: false, error: error.message }; }
});
// The shell's windows on or off (Settings → Desktop): taken up as Atmos next starts.
_page.handle('display:set-shell-windows', [ROLE.desktop], async (_event, on) => {
  if (!powerAvailable()) return { ok: false, error: 'Only in the Atmos session on Linux' };
  // On again: a try again too, if they gave way this login (shell-guard.cjs).
  if (on === true) _shellGuard.clear();
  try { return { ok: true, running: _shellMode, ...createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).setShellWindows(on === true) }; } catch (error) { return { ok: false, error: error.message }; }
});
_page.handle('display:set-autohide', [ROLE.desktop], async (_event, on) => {
  _shell?.setAutohide(on === true);
  try { const done = { ok: true, ...(await _display().setAutohide(on === true)) }; _autohideSaved = done.autohide; _tellWorkArea(); return done; } catch (error) { return { ok: false, error: error.message }; }
});

// ── Glass windows, measured (atmos-control measure-glass; glass-measure.cjs) ─
// Only when you run it. (ATMOS_MEASURE_SECONDS: a shorter run, for the e2e test.)
const _MEASURE_SECONDS = Number(process.env.ATMOS_MEASURE_SECONDS) > 0 ? Number(process.env.ATMOS_MEASURE_SECONDS) : 30;
let _glassMeasure = null;
async function _measureGlass() {
  const screen = _shell?.state().screen;
  if (!screen) return null;
  _glassMeasure ??= createGlassMeasure({
    BrowserWindow, run: _runProgram, lua: hyprLua, hyprEval: _hyprEvalOften,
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
  _workspaces?.cancel();
  await _hyprEval(hyprLua.rescue()).catch(() => null);
  await _shell.rescue();
  _tellKeptSpace();
  const moved = _panelWindows?.rescue((rect, area) => fitOnScreen(rect, area)) ?? 0;
  const active = _windows?.active();
  if (active) await _hyprEval(`${hyprLua.focusWindow(active)}; ${hyprLua.raiseWindow(active)}`).catch(() => null);
  return moved ? `Atmos\u2019s windows put right (${moved} back on the screen).` : 'Atmos\u2019s windows put right.';
}
_page.handle('shell:restack', [ROLE.desktop], () => _restackWindows());

/**
 * The work area: the screen above the taskbar (all of it while it hides
 * itself), as Hyprland keeps it.
 * Panel windows open in it; maximised windows fill it.
 */
function _workArea() {
  const screen = _shell?.state().screen;
  return screen
    ? { x: 0, y: 0, width: screen.width, height: Math.max(240, screen.height - (_autohide() ? 0 : TASKBAR_HEIGHT)) }
    : { x: 0, y: 0, width: 1600, height: 900 };
}
/**
 * Whether the taskbar hides itself, as saved in display.conf: read once, then kept as Settings changes it
 * (display:set-autohide, display.conf's only writer of it). 18 Nov: _workArea read the file each time it was asked,
 * several times for every change in the window list (the shell's places, the panels' windows, the wallpaper's
 * visibility, square corners) and at each of an effect's polls, up to 20 a second: a synchronous read on the main
 * process each.
 */
let _autohideSaved = null;
function _autohide() {
  if (_autohideSaved === null) {
    try { _autohideSaved = _display().autohide(); } catch { _autohideSaved = false; } // not the session: never hides
  }
  return _autohideSaved;
}
/** Hyprland's blur, Appearance's interface blur (the glass of the taskbar and panel windows), told only on a change. */
let _blurTold = null;
/**
 * Atmos's look to the title bars its compositor puts on apps' windows
 * (hl.atmos.style): the theme's ink and surface, the interface's opacity, the
 * glass solid or the theme black, the font. Said on a change only.
 */
let _barsTold = '';
function _tellBars(appearance) {
  if (!_shellMode || !appearance) return;
  let lua;
  try {
    // Edge light's style (edge-light-presets.cjs): its colour the theme's text, or its accent, as it is now.
    // Ambient's: the wallpaper's colours across the screen, as the desktop page last sampled them (system/wallpaper/tone.js).
    const lightLook = edgeLightLook(_edgeLightStyle(), { ink: appearance.tokens.ink, accent: appearance.accent, tones: _shellCache.get('wallpaper-tone')?.grid ?? null });
    lua = hyprLua.barStyle({ ink: appearance.tokens.ink, surface: appearance.tokens.surface, opacity: appearance.shellOpacity,
      solid: appearance.shellOpacity >= 1, black: appearance.theme === 'amoled', light: _edgeLight(), lightLook, font: appearance.font });
  } catch { return; }
  if (lua === _barsTold) return;
  _barsTold = lua;
  void _hyprEval(lua).catch(() => { _barsTold = ''; });
}
/**
 * Backdrop Shadow where Settings wired it (bindings.js): the shell's windows by role, every other window
 * ('windows'), apps' by window class (hyprland.lua atmosShadow draws it with Hyprland's shadow): told on a change, and again after a config
 * reload (Lua starts afresh and forgets it; the windows' roles are told again by own-windows.cjs, each
 * taking it; an app's window takes it as it opens).
 */
let _shadowTold = null;
let _shadowWanted = null;
function _tellShadow(roles, apps = [], { again = false } = {}) {
  if (!_shellMode || !Array.isArray(roles)) return;
  _shadowWanted = { roles, apps: Array.isArray(apps) ? apps : [] };
  const lua = hyprLua.shadow(roles, _shadowWanted.apps);
  if (lua === _shadowTold && !again) return;
  _shadowTold = lua;
  void _hyprEval(lua).catch(() => { _shadowTold = null; });
}
function _tellBlur(px) {
  const value = Math.max(0, Math.min(60, Math.round(Number(px) || 0)));
  if (!_shellMode || value === _blurTold) return;
  _blurTold = value;
  void _hyprEval(hyprLua.blur(value)).catch(() => {});
}
/**
 * Every window's corners (Settings → Appearance → Style: the theme's) to Hyprland (hyprland.lua atmosCorners), told
 * on a change, and again when its Lua starts afresh (a config reload: 10 again there).
 */
let _cornersTold = null;
function _tellCorners(px, { again = false } = {}) {
  const value = Math.max(0, Math.min(24, Math.round(Number(px) || 0)));
  if (!_shellMode || (value === _cornersTold && !again)) return;
  _cornersTold = value;
  void _hyprEval(hyprLua.corners(value)).catch(() => { _cornersTold = null; });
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
  void _hyprEval(hyprLua.workArea(_workArea())).catch(() => {});
}
// Hyprland's kept space, the taskbar's: told as Atmos starts too, for an Atmos that ended with more kept.
function _tellKeptSpace() {
  void _hyprEval(hyprLua.reserved(_autohide())).then(answer => {
    if (answer !== 'ok') console.warn('[shell] Hyprland refused the kept space:', answer);
  }, error => console.warn('[shell] Hyprland refused the kept space:', error.message)).then(_tellWorkArea);
}
_page.handle('display:set', [ROLE.desktop], async (_event, percent) => {
  try { const done = { ok: true, ...(await _display().set(Number(percent))) }; void _shell?.relayout().then(_tellWorkArea); return done; } catch (error) { return { ok: false, error: error.message }; }
});

// The session's facts (session-tray.cjs), in the Atmos session on Linux: the
// network (NetworkManager), watched for retrying updates (`nmcli monitor`, and
// each minute), and the sound (wpctl, as the volume keys; pactl), which the
// launcher's rev/volume and rev/output read and set.
let _tray = null;
function _sessionTray() {
  if (!powerAvailable()) throw new Error('Only in the Atmos session on Linux');
  _tray ??= createSessionTray({ run: _runProgram });
  return _tray;
}
_page.handle('tray:volume', [ROLE.desktop], () => _sessionTray().volume().catch(() => null));
_page.handle('tray:set-volume', [ROLE.desktop], (_event, percent) => _sessionTray().setVolume(Number(percent)).catch(() => null));
_page.handle('tray:toggle-mute', [ROLE.desktop], () => _sessionTray().toggleMute().catch(() => null));
// The outputs to play through (speakers, headphones…: pactl), and one chosen: only one listed, checked again there.
_page.handle('tray:outputs', [ROLE.desktop], () => _sessionTray().outputs().catch(() => []));
_page.handle('tray:set-output', [ROLE.desktop], (_event, choice) => {
  const sink = typeof choice?.sink === 'string' && choice.sink.length <= 200 ? choice.sink : null;
  const port = choice?.port == null ? null : typeof choice.port === 'string' && choice.port.length <= 200 ? choice.port : undefined;
  if (!sink || port === undefined) return null;
  return _sessionTray().setOutput({ sink, port }).catch(() => null);
});

function _watchNetwork(win) {
  if (!powerAvailable() || !fs.existsSync(NMCLI)) return;
  const { spawn } = require('child_process');
  let settle = null;
  const tell = () => {
    settle = null;
    _sessionTray().network().then(network => {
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

// Settings → Appearance → Font: the fonts installed, from fontconfig
// (system-fonts.cjs), asked once.
let _systemFonts = null;
let _fontDefaults = {}; // the window's generic families (fontconfig's)
_page.handle('fonts:system', [ROLE.desktop], () => {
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
// themselves). Official ones open; a sandboxed one opens after a click in
// its own frame, and otherwise asks (extension-links.cjs, the A5 fix).
const _linkQuestions = new Set();  // "kind:id" with a question up
const _linksBlocked = new Set();   // "kind:id" blocked until Atmos restarts
// Where the Atmos window last had a mouse button pressed, and how long ago:
// whether you just clicked in an extension (extension-frame-host.js
// _clickedJustNow: Location's Detect). From Chromium's
// own input, so no frame can make one up.
_page.handle('atmos:last-click', [ROLE.desktop], () => {
  // Atmos's window's, or one of its page's own child windows', the later.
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
const { followInput, actedWithin, actedInFrame, askingWindow } = require('./js/core/input-clocks.cjs');
const _windowActedAt = new Map(); // webContents id -> when it last had a click, key or tap
const _windowInputs = new Map();  // webContents id -> where the last click went down, which frame the last key went to
app.on('browser-window-created', (_event, win) => followInput(win.webContents, _windowActedAt, undefined, _windowInputs));
/** The window whose clicks and keys count for a frame asking: its own (the page says which of its child windows it's in). */
const _askingWindow = (event, surface) => askingWindow(event.sender, { surface, desktop: _roles.of(event)?.role === ROLE.desktop, children: _surfaceWindows });
/**
 * Whether you just used the frame asking (entry's), not only its window: a
 * click inside its box (the page measures it) or a key Chromium gave a
 * frame of its origin, in the last links.CLICK_MS. Any frame can take the
 * keyboard (focus()) just after you click another, so its having the
 * keyboard isn't enough.
 */
function _usedFrameJustNow(event, entry, info) {
  const contents = _askingWindow(event, info?.surface);
  if (!contents || info?.focused !== true) return false;
  let zoom = 1;
  try { zoom = contents.getZoomFactor(); } catch { zoom = 1; }
  return actedInFrame(_windowInputs, contents, { origin: frames.frameOrigin(entry), rect: info?.rect, zoom }, links.CLICK_MS);
}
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
  if (!_usedFrameJustNow(event, entry, info)) {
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

// ── Files you open and folders you choose (atmos.files.open, atmos.folders; SDK 1.20) ─────────────
// A sandboxed extension reaches your files only through these: a file you
// pick, once, or the folders you picked for it ("folders": "read" | "write"
// in its permissions), never anything hidden or outside them
// (extension-folders.cjs). 7 Dec 2026: Music had full access only for this.
const { createFolderGrants } = require('./js/core/extension-folders.cjs');
let _folderGrantsMade = null;
function _folderGrants() {
  return (_folderGrantsMade ??= createFolderGrants({
    file: path.join(app.getPath('userData'), 'extension-folders.json'),
    atmosDir: app.getPath('userData'),
  }));
}
const _folderAsking = new Set();  // refs with a folder or open dialog showing
/** The window to put a dialog over: the one asking, only while it shows (one hidden never opens it, 7 Dec). */
function _dialogOwner(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win && !win.isDestroyed() && win.isVisible() ? win : null;
}
const _showOpen = (owner, options) => (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options));
const _OPEN_TYPES = {
  'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'], 'image/webp': ['webp'], 'image/gif': ['gif'], 'image/avif': ['avif'], 'image/svg+xml': ['svg'],
  'audio/mpeg': ['mp3'], 'audio/flac': ['flac'], 'audio/ogg': ['ogg', 'oga', 'opus'], 'audio/wav': ['wav'], 'audio/mp4': ['m4a'], 'audio/aac': ['aac'],
  'video/mp4': ['mp4'], 'video/webm': ['webm'], 'application/json': ['json'], 'text/plain': ['txt'], 'text/csv': ['csv'], 'text/markdown': ['md'], 'application/pdf': ['pdf'],
};
const _OPEN_MAX = 100 * 1024 * 1024;
/** The file name extensions `types` (MIME types, "image/*" for every image) cover; [] for any file. */
function _openExtensions(types) {
  const out = new Set();
  for (const type of types || []) {
    const wanted = String(type).toLowerCase();
    for (const [known, extensions] of Object.entries(_OPEN_TYPES)) {
      if (known === wanted || (wanted.endsWith('/*') && known.startsWith(wanted.slice(0, -1)))) extensions.forEach(e => out.add(e));
    }
  }
  return [...out];
}
const _typeOfName = name => {
  const extension = path.extname(name).slice(1).toLowerCase();
  return Object.entries(_OPEN_TYPES).find(([, extensions]) => extensions.includes(extension))?.[0] || '';
};
/** The running extension `kind`/`id` asking from the page, after the page's own checks; null if it isn't running. */
function _askingExtension(event, kind, id) {
  if (!_isAppUrl(event.senderFrame?.url) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
  _mustActFor(event, `${kind}:${id}`);
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  return entry && _isActive(entry) ? entry : null;
}
const _shownName = entry => String(entry.manifest?.displayName || entry.id).replace(/[\u0000-\u001f]/g, '').slice(0, 60);

_page.handle('extensions:open-file', [ROLE.desktop, ROLE.panel], async (event, kind, id, options, info) => {
  const entry = _askingExtension(event, kind, id);
  if (!entry) return { refused: 'it isn’t running' };
  const ref = refOf(entry);
  if (!_usedFrameJustNow(event, entry, info)) return { refused: 'atmos.files.open() needs a click or a key in your frame just before' };
  if (_folderAsking.has(ref)) return { refused: 'a dialog of yours is open already' };
  const extensions = _openExtensions(Array.isArray(options?.types) ? options.types.slice(0, 20) : []);
  _folderAsking.add(ref);
  try {
    const { canceled, filePaths } = await _showOpen(_dialogOwner(event), {
      title: `Open a file in ${_shownName(entry)}`, buttonLabel: 'Open', properties: ['openFile'],
      ...(extensions.length ? { filters: [{ name: 'Files it can open', extensions }] } : {}),
    });
    const chosen = !canceled && filePaths?.[0];
    if (!chosen) return null;
    const stat = await fs.promises.stat(chosen);
    if (!stat.isFile()) return { refused: 'that isn’t a file' };
    if (stat.size > _OPEN_MAX) return { refused: 'a file opened this way is 100 MB at most' };
    if (extensions.length && !extensions.includes(path.extname(chosen).slice(1).toLowerCase())) return { refused: 'it can’t open that kind of file' };
    console.log(`[extensions] ${ref} opened ${path.basename(chosen)} (${stat.size} bytes)`);
    return { name: path.basename(chosen), type: _typeOfName(chosen), bytes: await fs.promises.readFile(chosen) };
  } finally {
    _folderAsking.delete(ref);
  }
});

// ── The local AI model (atmos.ai, SDK 1.21) ─────────────────────────────────
// An OpenAI-style server (llama.cpp's llama-server) listening on a unix
// socket, $XDG_RUNTIME_DIR/atmos/ai.sock (a link to it will do): never a
// port, so nothing else on the network reaches it, and extensions, which
// can't reach anything local, reach it only through here, declaring "ai".
// Not running, and an executable ~/.config/atmos/ai-start there: that is
// run (once at a time) to start it, and Atmos waits for the socket.
const _AI_DIR = () => path.join(process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`, 'atmos');
const _AI_SOCKET = () => path.join(_AI_DIR(), 'ai.sock');
// Beside it, when the model's kit has them: guarded web search (an MCP server that refuses anything private
// in a query or an address on your network) and a voice (an OpenAI-style speech server).
const _AI_WEB = () => path.join(_AI_DIR(), 'web.sock');
const _AI_VOICE = () => path.join(_AI_DIR(), 'voice.sock');
const _isSocket = file => { try { return fs.statSync(file).isSocket(); } catch { return false; } };
const _AI_START = () => path.join(_xdgDir('XDG_CONFIG_HOME', '.config'), 'atmos', 'ai-start');
const _aiRequests = new Map(); // "kind:id/stream" -> http request
let _aiStarting = null;

function _aiReady() {
  return _isSocket(_AI_SOCKET());
}

/** One request to a unix socket: { status, type, body (Buffer) }, at most `max` bytes. */
function _aiSocketRequest(socketPath, { method = 'GET', path: where, headers = {}, body = null, timeout = 60_000, max = 20 * 1024 * 1024 }) {
  const http = require('http');
  return new Promise((resolve, reject) => {
    const request = http.request({ socketPath, path: where, method, headers: { ...(body ? { 'content-length': Buffer.byteLength(body) } : {}), ...headers }, timeout }, response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > max) { request.destroy(new Error('the answer was too big')); return; }
        chunks.push(chunk);
      });
      response.on('end', () => resolve({ status: response.statusCode, type: String(response.headers['content-type'] || ''), body: Buffer.concat(chunks) }));
      response.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error('it took too long')));
    request.on('error', reject);
    request.end(body || undefined);
  });
}

/** A tool of the web helper (search, read), its text answer. */
async function _aiWebTool(name, args) {
  if (!_isSocket(_AI_WEB())) throw new Error('web search isn’t running (it starts with the model)');
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  const answer = await _aiSocketRequest(_AI_WEB(), {
    method: 'POST', path: '/mcp', body, timeout: 60_000, max: 2 * 1024 * 1024,
    // The helper checks the Host it's asked under (DNS rebinding): the address it was made for.
    headers: { host: '127.0.0.1:8098', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  });
  let data = null;
  try { data = JSON.parse(answer.body.toString('utf8')); } catch { throw new Error(`web search answered ${answer.status}`); }
  if (data?.error) throw new Error(String(data.error.message || 'web search failed').slice(0, 300));
  return (data?.result?.content || []).map(part => (part?.type === 'text' ? String(part.text) : '')).join('\n').slice(0, 60_000);
}

/** A message's content for the model: text, or parts with pictures as data: addresses. */
function _aiContent(content) {
  if (typeof content === 'string') return content;
  return content.map(part => (part.type === 'image'
    ? { type: 'image_url', image_url: { url: `data:${part.mediaType};base64,${Buffer.from(part.data).toString('base64')}` } }
    : { type: 'text', text: part.text }));
}

/** A message as the model server takes it: a tool's answer, and the turn that asked for tools, included. */
function _aiMessage(message) {
  if (message.role === 'tool') return { role: 'tool', tool_call_id: String(message.toolCallId), content: String(message.content) };
  const out = { role: message.role, content: _aiContent(message.content) };
  if (message.role === 'assistant' && Array.isArray(message.toolCalls) && message.toolCalls.length) {
    out.tool_calls = message.toolCalls.map(call => ({ id: String(call.id), type: 'function', function: { name: String(call.name), arguments: String(call.arguments) } }));
  }
  return out;
}

/** The model there, started if it can be: resolves true once its socket answers, false if it can't be. */
// The socket there and something answering on it: a model server that stopped (or sleeps it out) can leave the file.
function _aiListening() {
  if (!_aiReady()) return Promise.resolve(false);
  return new Promise(resolve => {
    const socket = require('net').connect(_AI_SOCKET());
    const done = ok => { socket.destroy(); resolve(ok); };
    socket.setTimeout(1500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}
async function _aiStart() {
  if (await _aiListening()) return true;
  const start = _AI_START();
  try { fs.accessSync(start, fs.constants.X_OK); } catch { return false; }
  _aiStarting ??= new Promise(resolve => {
    console.log(`[ai] starting the local model (${start})`);
    const child = require('child_process').spawn(start, [], { detached: true, stdio: 'ignore', env: terminalEnv(process.env, { version: app.getVersion() }) });
    child.on('error', () => {});
    child.unref();
    const began = Date.now();
    const look = async () => {
      if (await _aiListening()) { _aiStarting = null; resolve(true); return; }
      if (Date.now() - began > 180_000) { _aiStarting = null; resolve(false); return; }
      setTimeout(look, 500);
    };
    look();
  });
  return _aiStarting;
}

/** One chat: the pieces sent to `sender` as they're written, the whole answer resolved. */
function _aiChat(sender, entry, stream, messages, { think = false, maxTokens = null, temperature = null, tools = null } = {}) {
  const http = require('http');
  const key = `${refOf(entry)}/${stream}`;
  let stats = null;
  const calls = [];   // tools it asks for, put together as they stream in
  return new Promise((resolve, reject) => {
    let text = '';
    let rest = '';
    const body = JSON.stringify({
      model: 'local', messages: messages.map(_aiMessage), stream: true,
      ...(Array.isArray(tools) && tools.length ? { tools: tools.map(tool => ({ type: 'function', function: { name: String(tool.name), description: String(tool.description || ''), parameters: tool.parameters || { type: 'object', properties: {} } } })) } : {}),
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      ...(typeof temperature === 'number' ? { temperature } : {}),
      chat_template_kwargs: { enable_thinking: think === true },
    });
    const request = http.request({
      socketPath: _AI_SOCKET(), path: '/v1/chat/completions', method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      timeout: 600_000,
    }, response => {
      if (response.statusCode !== 200) {
        let error = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { if (error.length < 2000) error += chunk; });
        response.on('end', () => reject(new Error(`the model answered ${response.statusCode}: ${error.slice(0, 300)}`)));
        return;
      }
      response.setEncoding('utf8');
      response.on('data', chunk => {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
          let data = null;
          try { data = JSON.parse(line.slice(6)); } catch { data = null; }
          const delta = data?.choices?.[0]?.delta || {};
          const timings = data?.timings;
          if (timings) stats = { tokens: Number(timings.predicted_n) || 0, perSecond: Number(timings.predicted_per_second) || 0, promptMs: Number(timings.prompt_ms) || 0, promptTokens: Number(timings.prompt_n) || 0 };
          // Its reasoning (think: true) apart from the answer.
          if (delta.reasoning_content && !sender.isDestroyed()) sender.send('extensions:ai-token', entry.kind, entry.id, stream, String(delta.reasoning_content), 'think');
          // Tools it asks for, written in pieces: each call's name and arguments put together by its index.
          for (const part of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
            const at = Number.isInteger(part?.index) ? part.index : calls.length;
            calls[at] ??= { id: '', name: '', arguments: '' };
            if (part.id) calls[at].id = String(part.id);
            if (part.function?.name) calls[at].name += String(part.function.name);
            if (part.function?.arguments) calls[at].arguments += String(part.function.arguments);
          }
          const piece = typeof delta.content === 'string' ? delta.content : '';
          if (!piece) continue;
          text += piece;
          if (!sender.isDestroyed()) sender.send('extensions:ai-token', entry.kind, entry.id, stream, piece, 'text');
        }
      });
      response.on('end', () => resolve(text));
      response.on('error', reject);
    });
    _aiRequests.set(key, request);
    request.on('timeout', () => request.destroy(new Error('the model took too long')));
    request.on('error', error => reject(error.message === 'socket hang up' && request.destroyed ? new Error('stopped') : error));
    request.on('close', () => { if (_aiRequests.get(key) === request) _aiRequests.delete(key); });
    // The frame's window gone: nobody to answer.
    sender.once('destroyed', () => request.destroy());
    request.end(body);
  }).then(answer => ({ text: answer, stats, toolCalls: calls.filter(call => call?.name).map((call, index) => ({ id: call.id || `call${index}`, name: call.name, arguments: call.arguments || '{}' })) }), error => (/stopped|aborted/.test(error.message) ? { text: '', stopped: true } : { refused: `The local model: ${error.message}` }));
}

_page.handle('extensions:ai', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, op, args) => {
  const entry = _askingExtension(event, kind, id);
  if (!entry) return { refused: 'it isn’t running' };
  let allowed = false;
  try { allowed = normalizePermissions(entry.manifest?.permissions).ai === true; } catch { allowed = false; }
  if (!allowed) return { refused: `${refOf(entry)} may not use the local AI model: it doesn’t declare "ai"` };
  const list = Array.isArray(args) ? args : [];
  const stream = typeof list[0] === 'string' && /^[a-z0-9]{1,32}$/.test(list[0]) ? list[0] : null;
  switch (op) {
    case 'status': return { ready: _aiReady(), starting: !!_aiStarting, web: _isSocket(_AI_WEB()), voice: _isSocket(_AI_VOICE()) };
    case 'search':
    case 'read': {
      const value = typeof list[0] === 'string' ? list[0].slice(0, op === 'search' ? 400 : 4096) : '';
      if (!value.trim()) return { refused: `ai.${op}: nothing to ${op === 'search' ? 'search for' : 'read'}` };
      if (!(await _aiStart())) return { refused: 'No local AI model is running' };
      try {
        const text = await _aiWebTool(op, op === 'search' ? { query: value, max_results: Math.min(10, Math.max(1, Number(list[1]) || 6)) } : { url: value });
        console.log(`[ai] ${refOf(entry)} ${op === 'search' ? 'searched the web' : 'read a page'}`);
        return { text };
      } catch (error) { return { refused: `Web ${op}: ${error.message}` }; }
    }
    case 'voices': {
      if (!_isSocket(_AI_VOICE())) return [];
      try { return JSON.parse((await _aiSocketRequest(_AI_VOICE(), { path: '/v1/audio/voices', timeout: 5_000 })).body.toString('utf8'))?.voices?.slice(0, 50).map(String) || []; } catch { return []; }
    }
    case 'speak': {
      const text = typeof list[0] === 'string' ? list[0].slice(0, 2000) : '';
      if (!text.trim()) return { refused: 'ai.speak: nothing to say' };
      if (!_isSocket(_AI_VOICE()) && !(await _aiStart())) return { refused: 'No voice is running' };
      if (!_isSocket(_AI_VOICE())) return { refused: 'No voice is running' };
      const voice = typeof list[1] === 'string' && /^[a-z0-9_-]{1,40}$/i.test(list[1]) ? list[1] : undefined;
      try {
        const answer = await _aiSocketRequest(_AI_VOICE(), {
          method: 'POST', path: '/v1/audio/speech', body: JSON.stringify({ input: text, ...(voice ? { voice } : {}) }),
          headers: { 'content-type': 'application/json' }, timeout: 60_000,
        });
        if (answer.status !== 200) return { refused: `the voice answered ${answer.status}` };
        return { type: answer.type.split(';')[0] || 'audio/wav', bytes: new Uint8Array(answer.body) };
      } catch (error) { return { refused: `the voice: ${error.message}` }; }
    }
    case 'cancel': {
      _aiRequests.get(`${refOf(entry)}/${stream}`)?.destroy(new Error('stopped'));
      return true;
    }
    case 'chat': {
      if (!stream) return { refused: 'ai.chat: no stream' };
      if (!(await _aiStart())) return { refused: 'No local AI model is running (and ~/.config/atmos/ai-start isn’t there to start one)' };
      const messages = Array.isArray(list[1]) ? list[1] : [];
      const options = list[2] && typeof list[2] === 'object' ? list[2] : {};
      return _aiChat(event.sender, entry, stream, messages, options);
    }
    default: return { refused: `ai: no ${String(op).slice(0, 40)}` };
  }
});

// Every atmos.folders call: `op` with its `args`. Picking needs a click or key in the frame; the rest, a path in a folder it was given.
_page.handle('extensions:folders', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, op, args, info) => {
  const entry = _askingExtension(event, kind, id);
  if (!entry) return { refused: 'it isn’t running' };
  const ref = refOf(entry);
  let level = null;
  try { level = normalizePermissions(entry.manifest?.permissions).folders; } catch { level = null; }
  if (!level) return { refused: `${ref} may not reach folders: it doesn’t declare "folders"` };
  const write = op === 'may-write' || op === 'write';
  if (write && level !== 'write') return { refused: `${ref} may only read its folders` };
  const list = Array.isArray(args) ? args : [];
  const grants = _folderGrants();
  try {
    switch (op) {
      case 'pick': {
        if (!_usedFrameJustNow(event, entry, info)) return { refused: 'atmos.folders.pick() needs a click or a key in your frame just before' };
        if (_folderAsking.has(ref)) return { refused: 'a dialog of yours is open already' };
        _folderAsking.add(ref);
        try {
          const verb = level === 'write' ? 'read and change' : 'read';
          const { canceled, filePaths } = await _showOpen(_dialogOwner(event), {
            title: `Choose a folder ${_shownName(entry)} may ${verb}`, buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory'],
          });
          const chosen = !canceled && filePaths?.[0];
          if (!chosen) return null;
          const given = grants.add(ref, chosen);
          console.log(`[extensions] ${ref} was given ${given.path} (${verb})`);
          return given;
        } finally {
          _folderAsking.delete(ref);
        }
      }
      case 'list': return grants.list(ref);
      case 'forget': return grants.forget(ref, String(list[0]));
      case 'walk': return await grants.walk(ref, list[0], { extensions: Array.isArray(list[1]?.extensions) ? list[1].extensions.slice(0, 100) : null });
      case 'read': return await grants.read(ref, list[0], { offset: Number(list[1]?.offset) || 0, length: list[1]?.length == null ? null : Number(list[1].length) });
      case 'stat': return await grants.stat(ref, list[0]);
      case 'may-write': grants.mayWrite(ref, list[0], list[1]); return { ready: true };
      case 'write': {
        const bytes = list[1];
        if (!(bytes instanceof Uint8Array)) return { refused: 'write(path, data): its bytes', name: 'TypeError' };
        const written = await grants.write(ref, list[0], bytes);
        console.log(`[extensions] ${ref} wrote ${path.basename(String(list[0]))} (${bytes.byteLength} bytes)`);
        return written;
      }
      case 'reveal': shell.showItemInFolder(grants.resolve(ref, list[0])); return true;
      default: return { refused: `no such folders call: ${String(op).slice(0, 40)}`, name: 'TypeError' };
    }
  } catch (error) {
    return { refused: error?.message || String(error), name: error?.name && error.name !== 'Error' ? error.name : undefined };
  }
});

_page.handle('extensions:open-link', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, kind, id, url, info) => {
  if (!_isAppUrl(event.senderFrame?.url) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
  _mustActFor(event, `${kind}:${id}`);
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  if (!entry || !_isActive(entry)) return false;
  const href = links.externalLink(url);
  if (!href) return false;
  const ref = `${entry.kind}:${entry.id}`;
  const usedNow = entry.access === 'sandboxed' && _usedFrameJustNow(event, entry, info);
  const decision = links.linkDecision({
    access: entry.access, focused: usedNow, actedAt: usedNow ? Date.now() : 0, now: Date.now(),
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
  const title = String(options?.title ?? '').slice(0, 120);
  if (!title.trim()) throw new Error('a notification needs a title');
  const tag = String(options?.tag ?? '').slice(0, 200);
  const sender = event.sender;
  const fromBackground = _roles.of(event)?.role === ROLE.background;
  const clicked = () => {
    // A background frame's: the desktop window comes forward (the hidden one never shows), and
    // every window with the extension's frames hears it.
    const win = fromBackground ? _desktopWindow() : BrowserWindow.fromWebContents(sender);
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
    const told = fromBackground ? [..._roles.contentsOf([ROLE.desktop]), sender] : [sender];
    for (const contents of told) if (!contents.isDestroyed()) contents.send('extensions:notification-click', kind, id, tag);
  };
  // The Atmos session has no notifications (3 Nov 2026): the extension hears that none was shown.
  if (powerAvailable() || !Notification.isSupported()) return false;
  const notification = new Notification({
    title,
    body: String(options?.body ?? '').slice(0, 500),
    silent: options?.silent === true,
  });
  notification.on('click', clicked);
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
// "sender caller requestId" -> AbortController. Request ids are counted per
// page, so two windows' (the desktop's and a panel's) start alike: the
// sending webContents is part of the key, so one window's abort or finish
// never touches the other's request.
const _fetchesInFlight = new Map();
const _fetchKey = (event, caller, requestId) => `${event.sender.id} ${caller} ${requestId}`;

_page.handle('extensions:fetch', [ROLE.desktop, ROLE.background, ROLE.panel], async (event, caller, requestId, request) => {
  if (!_roles.actsFor(event, caller)) return { error: { name: 'AtmosPermissionError', message: 'Not allowed' } };
  const entry = typeof caller === 'string' ? _entryOf(caller) : null;
  if (!entry || !_isActive(entry) || frames.resolveRuntime(entry) !== 'frame') {
    return { error: { name: 'AtmosPermissionError', message: `${caller} is not running` } };
  }
  const key = _fetchKey(event, caller, requestId);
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
  _fetchesInFlight.get(_fetchKey(event, caller, requestId))?.abort();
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

// Which frame origins may use a library's modules:
// atmos-ext-protocol.cjs (createFrameAccess).
const _frameAccess = createFrameAccess({
  framedEntries: () => _framedEntries(),
  trustOf: entry => _trust.get(entry),
  findService: id => _catalog.find('services', id),
  isActive: entry => _isActive(entry),
});

function _registerAtmosExtProtocol() {
  const handler = createAtmosExtHandler({
    framedEntries: _framedEntries,
    trustOf: entry => _trust.get(entry),
    libraryService: _frameAccess.libraryService,
    libraryOriginsFor: _frameAccess.libraryOriginsFor,
    originMayUseLibrary: _frameAccess.originMayUseLibrary,
    moveInProgress: () => _originMoves.inProgress(),
    sdkDir: path.join(__dirname, 'js', 'sdk'),
    originMoveScript: path.join(__dirname, 'js', 'core', 'extension-origin-move.js'),
  });
  protocol.handle('atmos-ext', request => handler.handle(request));
}

// ── Developer folders (--dev-extension) and stand-ins ───────────────────────
// A change to a file reloads the extension's frames; a changed extension.json
// is read again first (permissions, network hosts). New or removed surfaces
// need a restart, which Settings says. So does a change to a stand-in's
// main-process code (21 October 2026): its main.cjs, and every file of the
// folder it loaded, run once, at startup (extension-host.cjs requires them;
// starting them again would leave the old copy's timers, sockets and
// handlers running beside the new one's).
const _developerRestart = new Set(); // refs whose surfaces changed since start
const _developerMainChanged = new Set(); // stand-ins whose main-process code changed since start
const _DEV_IGNORED = /(^|[\\/])(\.|node_modules([\\/]|$)|tests([\\/]|$))/;

/**
 * Which of `names` (paths relative to `folder`) are main-process code: its
 * main.cjs, or a file of the folder the main process has loaded (what
 * main.cjs requires). require.cache holds real paths, so they're compared
 * through the folder's.
 */
function _mainProcessChanges(folder, names) {
  let real = folder;
  try { real = fs.realpathSync(folder); } catch { /* gone: compare as it is */ }
  const inside = `${real}${path.sep}`;
  const loaded = new Set([path.join(real, 'main.cjs'), ...Object.keys(require.cache).filter(file => file.startsWith(inside))]);
  return names.filter(name => loaded.has(path.join(real, name)));
}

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
  const changed = new Set();
  const flush = () => {
    timer = null;
    let restart = false;
    const names = [...changed];
    changed.clear();
    // Its walk, as it was: kept for "before", then forgotten.
    const walked = _filesOf(entry);
    _extensionFiles.forget(entry);
    if (manifestChanged) {
      manifestChanged = false;
      // Its surfaces, and what it takes and gives on Settings' board (registered as it starts): either changed, a restart.
      const before = JSON.stringify([frames.describeContributions(entry, walked), frames.describeBindings(entry)]);
      let manifest;
      try {
        const text = fs.readFileSync(path.join(entry.path, 'extension.json'), 'utf8');
        manifest = JSON.parse(text);
        if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) manifest = { invalid: true, error: 'manifest root must be an object' };
      } catch (error) {
        manifest = { invalid: true, error: error.message };
      }
      // A stand-in's may never ask for more than the own copy's: one
      // that does isn't taken, and at the next start the own copy loads.
      const problem = entry.standIn
        ? standInProblem({ id: entry.id, folder: entry.path, manifest, base: entry.standIn.base })
        : null;
      if (problem) {
        restart = true;
        _developerRestart.add(refOf(entry));
        console.warn(`[extensions] ${entry.kind} '${entry.id}': extension.json changed, not applied: ${problem}; its own copy loads at the next start`);
      } else {
        entry.manifest = manifest;
        _trust.reassess(kind, entry);
        restart = JSON.stringify([frames.describeContributions(entry, _filesOf(entry)), frames.describeBindings(entry)]) !== before
          || _trust.get(entry)?.loadable === false;
        if (restart) _developerRestart.add(refOf(entry));
        console.log(`[extensions] ${entry.kind} '${entry.id}': extension.json changed${restart ? '; restart Atmos to apply its surfaces' : ''}`);
      }
    }
    if (entry.access !== 'sandboxed') {
      const main = _mainProcessChanges(entry.path, names);
      if (main.length) {
        restart = true;
        _developerRestart.add(refOf(entry));
        _developerMainChanged.add(refOf(entry));
        console.log(`[extensions] ${entry.kind} '${entry.id}': main-process code changed (${main.join(', ')}); restart Atmos to run it`);
      }
    }
    // Its app icon, as its files have it now (the taskbar's, Alt+Tab's).
    _freshPanelIcons(entry);
    const description = _describeExtension(entry, _listedFiles(entry), new Set());
    for (const win of _atmosWindows()) win.webContents.send('extensions:developer-changed', { kind: entry.kind, id: entry.id, restart, extension: description });
  };
  try {
    fs.watch(entry.path, { recursive: true }, (_event, filename) => {
      const name = String(filename || '');
      if (name && _DEV_IGNORED.test(name)) return;
      if (name === 'extension.json') manifestChanged = true;
      if (name) changed.add(name);
      clearTimeout(timer);
      timer = setTimeout(flush, 150);
    });
    console.log(`[extensions] ${entry.standIn ? 'standing in for its own copy' : 'developing'} ${entry.kind} '${entry.id}' from ${entry.path}`);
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
  return { description: _describeExtension(entry, _listedFiles(entry), new Set()) };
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
    // A mailto: keeps only its address, subject and body fields (no attach=).
    // shell.openExternal's promise rejects when xdg-open fails: said, not unhandled.
    if (mayOpenExternally(url)) shell.openExternal(links.safeMailto(url)).catch(error => console.warn('[main] could not open', url, error?.message || error));
    else console.warn('[main] refused to open', url);
  } catch {
    console.warn('[main] refused to open', url);
  }
}

/** An active extension with full access declaring "web": true ("plugin:<id>"). */
function _isWebExtension(ref) {
  const entry = typeof ref === 'string' ? _entryOf(ref) : null;
  return !!entry && entry.access !== 'sandboxed' && _isActive(entry) && _trust?.get(entry)?.permissions.web === true;
}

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

/** Whether a frame of the Atmos window is one of a web extension's (its panel, say). */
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
  _downloadOpener ??= createFileOpener({ execFile, spawn, env: filesAppEnv(terminalEnv(process.env, { version: app.getVersion() })), execFor: id => _appCatalog().execFor(id) });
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
  openFile: _openDownload,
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
// Every shell.openExternal in the main process (Core's and main.cjs)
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
// Location service's frame, and the Atmos page itself.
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
    if (entry.kind === 'service' && entry.id === 'location' && entry.access !== 'sandboxed' && frames.resolveRuntime(entry) === 'frame') {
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
  // The desktop page's own child windows (Settings') are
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

// ── Moving an extension's storage into an origin of its own (origin-moves.cjs) ─
const _originMoves = createOriginMoves({ app, WebContentsView, frames, appOrigin: _APP_ORIGIN, framedEntries: () => _framedEntries() });
const _withStoragePage = _originMoves.withStoragePage;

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
if (hasInstanceLock) app.whenReady().then(() => { setTimeout(() => void _bootFileIndex(), _FILE_INDEX_DELAY_MS); if (_filesPrefs().enabled()) _removable().start(); });
// ~/Applications' programs no longer get launcher entries made for them (7 Dec: apps register with their own desktop
// entries, the Linux way). Removes the ones 2.0.9 made: only atmos-program-*.desktop carrying Atmos's mark, and their icons.
if (hasInstanceLock && process.platform === 'linux') app.whenReady().then(() => setTimeout(async () => {
  const dataHome = process.env.XDG_DATA_HOME || path.join(require('os').homedir(), '.local', 'share');
  const folder = path.join(dataHome, 'applications');
  try {
    for (const name of await fs.promises.readdir(folder)) {
      if (!/^atmos-program-[0-9a-f]{16}\.desktop$/.test(name)) continue;
      const file = path.join(folder, name);
      if (/^X-Atmos-Program=/m.test(await fs.promises.readFile(file, 'utf8'))) await fs.promises.rm(file, { force: true });
    }
  } catch { /* no applications folder */ }
  await fs.promises.rm(path.join(dataHome, 'atmos', 'program-icons'), { recursive: true, force: true }).catch(() => {});
}, _FILE_INDEX_DELAY_MS + 4000));
if (!hasInstanceLock) app.quit();
app.on('second-instance', (_event, _argv, _cwd, additionalData) => {
  const win = _desktopWindow();
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  const folders = additionalData?.developerFolders;
  if (folders && typeof folders === 'object') void _offerDeveloperFolders(folders).catch(error => console.warn('[extensions] developer folders:', error.message));
});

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
  watchVideoDecode({ app, readFile: file => fs.readFileSync(file, 'utf8') });
  // How the last Atmos update went (atmos-update.cjs).
  const lastUpdate = _updater.startup();
  if (lastUpdate.installed) console.log(`[update] updated to Atmos ${lastUpdate.installed.version} from ${lastUpdate.installed.from}`);
  if (lastUpdate.failed) console.warn(`[update] Atmos ${lastUpdate.failed} didn't install`);
  powerMonitor.on('shutdown', () => { _sessionEnding = true; });
  // Woken from sleep: the taskbar's clock reads the time again (taskbar-tray.js; its timer stood still meanwhile),
  // in the shell's taskbar window or, without the shell's windows, Atmos's own.
  powerMonitor.on('resume', () => { for (const contents of _roles.contentsOf([ROLE.shell, ROLE.desktop])) contents.send('shell:message', 'clock', null); });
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
  const removedNow = [];
  for (const change of _manager.applyPending()) {
    console.log(`[extensions] ${change.action === 'install' ? 'installed' : 'removed'} ${change.kind} '${change.id}'${change.version ? ` ${change.version}` : ''}${change.dataReset ? ' (from someone else: the data kept under its id is deleted)' : ''}`);
    if (change.action === 'remove' || change.dataReset) removedNow.push({ kind: change.kind, id: change.id });
  }
  _catalog.refresh(); // what was listed above (to plan installs) may have changed
  _extensionPreferences = createExtensionPreferences(_PREFERENCES_FILE);
  _startupDisabled = {
    plugin: _extensionPreferences.disabledIds('plugin'),
    service: _extensionPreferences.disabledIds('service'),
  };
  const userData = app.getPath('userData');
  _trust = createExtensionTrust({
    approvalsFile: path.join(userData, 'extension-approvals.json'),
    adoptedFile: path.join(userData, 'extension-adopted.json'),
    hashCacheFile: path.join(userData, 'extension-hash-cache.json'),
    bundledRoot: _bundledRoot,
    trustedKeys: _trustedKeys,
    // "engines.atmos", apiVersion and capabilities, against this Atmos.
    compatibility: manifest => checkCompatibility(manifest, { appVersion: app.getVersion() }),
  });
  // A removed sandboxed extension's approval goes with it: installed again
  // (from anywhere), it's asked for again. So does one whose id another
  // publisher's copy now has.
  for (const entry of removedNow) _trust.revoke(entry);
  // And the folders you gave it (atmos.folders): installed again, it asks for them again.
  for (const entry of removedNow) _folderGrants().forgetAll(`${entry.kind}:${entry.id}`);
  const trustStart = Date.now();
  // What was running as official before there was one rule for every extension keeps running.
  const adopted = _trust.adoptOnce(_catalog);
  if (adopted) console.log(`[extensions] ${adopted} installed extension${adopted === 1 ? '' : 's'} signed with Atmos's key approved as they are, once`);
  // An update that failed to start last time falls back to the version it replaced.
  _trust.assessAll(_catalog, { refuse: entry => _manager.failedUpdate(entry) });
  _resolveDependencyState();
  _cleanUpRemovedData();
  console.log(`[main] checked extension integrity in ${Date.now() - trustStart}ms`);
  const extensions = createExtensionHost({
    app, BrowserWindow, ipcMain, dialog, shell, protocol, safeStorage, webContents, authorizeInvoke: _authorizeInvoke, appVersion: app.getVersion(),
    // A main.cjs in a process of its own ("backend": "process"; extension-process.cjs).
    forkBackend: ({ kind, id }) => {
      const child = utilityProcess.fork(path.join(__dirname, 'js', 'core', 'extension-process-child.cjs'), [], { serviceName: `Atmos ${kind} ${id}`, stdio: 'inherit' });
      return {
        post: message => child.postMessage(message),
        onMessage: fn => child.on('message', fn),
        onExit: fn => child.once('exit', fn),
        kill: () => child.kill(),
      };
    },
  });
  app.on('before-quit', () => extensions.tellProcesses('before-quit'));
  app.on('will-quit', () => extensions.stopProcesses());
  // An extension frame that called a main.cjs went (its handlers' event.callerFrame).
  _page.on('extensions:frame-closed', [ROLE.desktop, ROLE.background, ROLE.panel], (event, frame) => extensions.frameClosed(event.sender, String(frame)));
  const activePlugins = _catalog.list('plugins').filter(_isActive);
  // Only a plugin with full access may stand in for a service ("supersedesServices"):
  // a sandboxed one could otherwise switch a service off.
  const supersededServices = extensions.supersededServices(activePlugins.filter(entry => entry.access !== 'sandboxed'));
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
    // One in a process of its own ended after it had started: said in Settings, like one that didn't start.
    onStopped: (kind, id, code) => {
      _activationFailures.set(`${kind}:${id}`, `Stopped: its process ended (code ${code}). Restart Atmos to start it again`);
      _resolveDependencyState();
      _broadcastManager();
    },
  };
  // main.cjs runs only for what has full access (having one is full access,
  // and it was approved as that: extension-trust.cjs).
  const mayRunMain = entry => entry.access !== 'sandboxed';
  // Updates whose main.cjs starts now for the first time: if Atmos never
  // gets past this (a crash, a main.cjs that hangs it), the next start runs
  // the version before (R4).
  // (A stand-in isn't the own copy an update installed.)
  _manager.markStarting([...activeServices, ...activePlugins.filter(_isActive)]
    .filter(entry => !entry.standIn && mayRunMain(entry) && fs.existsSync(path.join(entry.path, 'main.cjs'))));
  await extensions.activateEntries('service', activeServices.filter(mayRunMain), activation);
  await extensions.activateEntries('plugin', activePlugins.filter(entry => _isActive(entry) && mayRunMain(entry)), activation);
  // Updates applied this start: confirmed once they've started (trust, then
  // their main.cjs); a frame that fails to load later says so (frame-failed).
  _manager.confirmApplied((kind, id) => {
    const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
    // A stand-in runs instead: the own copy hasn't run yet, so an
    // update of it stays on record until it does.
    if (entry?.standIn) return { entry: entry.standIn.base, loadable: true, inactive: true };
    const trust = entry ? _trust.get(entry) : null;
    const problem = entry ? (_activationFailures.get(refOf(entry)) || '').replace(/^Didn't start: /, '') || null : null;
    const loadable = trust?.loadable !== false && !problem;
    return entry ? {
      entry, loadable, problem,
      // Switched off, or waiting for what it needs: it hasn't run yet.
      inactive: loadable && !_isActive(entry),
      awaitingApproval: ['pending', 'changed'].includes(trust?.status),
    } : null;
  });
  _registerAtmosAppProtocol();
  _registerWallpaperProtocol();
  _registerFilesProtocol();
  _registerAtmosExtProtocol();
  // Storage moves decide which origin an extension runs from, so they come
  // before browser permissions (granted per origin) and the window.
  await _originMoves.moveToOwnOrigins();
  await _clearRemovedStorage();
  _installBrowserPermissions([...activePlugins, ...activeServices]);
  _fontDefaults = await defaultFamilies(_runProgram).catch(() => ({}));
  // Atmos Browser's sessions are set up when its first page attaches
  // (web-host.cjs configureSessions), so there are none without it.
  _updatePending = await _checkHyprlandLua().catch(() => null);
  _tellShellPaused();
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
  void _originMoves.cleanUpSharedOriginStorage();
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

app.on('window-all-closed', () => app.quit());

// Stopped from outside rather than quit: Ctrl+C in the terminal running
// `npm start`, its terminal closed (SIGHUP), or a polite kill. Quit as if the window were closed, so browser
// pages get their last events first: Discord writes its sign-in back as
// its page closes, and a process killed without that comes back signed
// out. A second signal, or no quit within 4 s, stops at once.
let _signalled = false;
for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM']) {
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
