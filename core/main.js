// Started without DISPLAY (linux/programs/atmos-run: so Chromium's GPU process doesn't wake XWayland), given back here
// for the apps, terminals and tools Atmos launches.
if (process.env.ATMOS_DISPLAY) { process.env.DISPLAY = process.env.ATMOS_DISPLAY; delete process.env.ATMOS_DISPLAY; }
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, screen, protocol, session, net, webContents, WebContentsView, nativeImage, utilityProcess, powerMonitor, nativeTheme, systemPreferences, safeStorage, clipboard, ClipboardItem } = require('electron');
const fs   = require('fs');
const path = require('path');

const { createExtensionHost, checkCompatibility } = require('./js/core/extension-host.cjs');
const { createExtensionPreferences } = require('./js/core/extension-preferences.cjs');
const { createExtensionCatalog } = require('./js/core/extension-catalog.cjs');
const { createExtensionTrust } = require('./js/core/extension-trust.cjs');
const links = require('./js/core/extension-links.cjs');
const { resolveDependencies, dependentsOf, refOf } = require('./js/core/extension-dependencies.cjs');
const { createAtmosUpdater } = require('./js/core/atmos-update.cjs');
const { POWER_ACTIONS, runPower } = require('./js/core/power.cjs');
const { controlPath, listenForControl, stampFile, fileReplaced, openFolderOf, installFileOf, snapLayoutsOf, atmosCommandOf, writeReply } = require('./js/core/session-control.cjs');
const { terminalEnv, loginShell, localPathOf, createTerminalHost } = require('./system/terminal/terminal-host.cjs');
const { createSnip, parsePpm } = require('./js/core/snip.cjs');
const { cropRgb, encodePngOnWorkers } = require('./js/core/png-encode.cjs');
const { createExtensionAsks } = require('./system/extensions/extension-asks.cjs');
const { createExtensionData } = require('./system/extensions/extension-data.cjs');
const { createExtensionSources } = require('./system/extensions/extension-sources.cjs');
const { createExtensionDescribe } = require('./system/extensions/extension-describe.cjs');
const { createExtensionRunning } = require('./system/extensions/extension-running.cjs');
const { createExtensionServing } = require('./system/extensions/extension-serving.cjs');
const { createExtensionStandIns } = require('./system/extensions/extension-stand-ins.cjs');
const { createExtensionInstalls } = require('./system/extensions/extension-installs.cjs');
const { createDeveloperFolders } = require('./system/extensions/extension-developer.cjs');
const { createDeveloperFolderStore } = require('./js/core/extension-developer-folders.cjs');
const { createWallpaperMain } = require('./system/appearance/wallpaper-main.cjs');
const { createFilesMain } = require('./system/files/host/files-main.cjs');
const { createTaskbarMain } = require('./system/taskbar/taskbar-main.cjs');
const _mediaKeys = require('./js/core/media-keys.cjs').createMediaKeys();
const { appEnv: filesAppEnv, createOpener: createFileOpener } = require('./system/files/host/files-open.cjs');
const { createDisplayScale, readDisplayConf } = require('./js/core/display-scale.cjs');
const { createRecording, watchRecording } = require('./js/core/recording.cjs');
const { createDevicesMain } = require('./system/devices/devices-main.cjs');
const { createComputerMain } = require('./system/computer/computer-main.cjs');
const { readLuaReport, checkLuaReport } = require('./js/core/hyprland-lua-check.cjs');
const { requestSocketPath, createHyprRequest } = require('./js/core/hypr-request.cjs');
const { createShellState } = require('./js/core/shell-state.cjs');
const { createLockMain } = require('./system/lock/lock-main.cjs');
const { createCommandMain } = require('./system/command/command-main.cjs');
const { pagesByProcess } = require('./system/command/processes.cjs');
const { BASELINE_BROWSER } = require('./js/core/extension-permissions.cjs');
const { createLocationGate } = require('./js/core/location-gate.cjs');
const frames = require('./js/core/extension-frames.cjs');
const { resolveContainedPath } = require('./js/core/path-security.cjs');
const { createWebSeat, WEB_SCHEME } = require('./js/core/web-seat.cjs');
const { sandboxState, webRefusal, communityRefusal } = require('./js/core/chromium-sandbox.cjs');
const { enableBlinkFeatures } = require('./js/core/blink-features.cjs');
const { fromAtmosPage, gated } = require('./js/core/ipc-gate.cjs');
const { ROLE, createWindowRoles } = require('./js/core/window-roles.cjs');
const { lua: hyprLua, HYPRCTL } = require('./js/core/hypr.cjs');
const { eventSocketPath, listenForEvents } = require('./js/core/hypr-events.cjs');
const { createWindowModel } = require('./js/core/windows.cjs');
const { createOwnWindows } = require('./js/core/own-windows.cjs');
const { createAppCatalog } = require('./js/core/desktop-entries.cjs');
const { createAppNotifications } = require('./system/shell/app-notifications.cjs');
const { watchVideoDecode } = require('./js/core/video-decode.cjs');
const { fitOnScreen } = require('./system/shell/panel-geometry.cjs');
const { createAppearanceMain } = require('./system/appearance/appearance-main.cjs');
const { createShellMain } = require('./system/shell/shell-main.cjs');
const { createPanelWindowsMain } = require('./system/shell/panel-windows-main.cjs');
const { createSwitcherMain } = require('./system/shell/switcher-main.cjs');
const { createIntroMain } = require('./system/shell/intro-main.cjs');
const { createOrder } = require('./system/shell/order-windows.cjs');
const { createWindowIcons } = require('./js/core/window-icons.cjs');
const { createShellGuard } = require('./system/shell/shell-guard.cjs');
const { createOpenApps } = require('./js/core/open-apps.cjs');
const { SURFACE_TITLES, SURFACE_SIZES, surfaceWindowOptions, asksAsSurface } = require('./js/core/surface-windows.cjs');
const { createFrameRelay } = require('./js/core/frame-relay.cjs');
const { TO_DESKTOP, TO_SHELL, checkMessage, checkFlyout, SNAP_LAYOUTS, SHELL_TITLES } = require('./system/shell/shell-windows.cjs');
const { createClipboardHistory, createPictureDecoder, pasteKeys, FORGET_CHOICES } = require('./js/core/clipboard-history.cjs');
const { mimeFor: _mimeFor } = require('./js/core/protocol-files.cjs');
const { APP_ORIGIN: _APP_ORIGIN, isAppUrl: _isAppUrl, originOf: _originOf, mayOpenExternally, guardContents } = require('./js/core/app-navigation.cjs');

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
    // assets/) instead of loading it over file://. This gives the
    // renderer one origin for good: over file://, Chromium keeps localStorage and
    // IndexedDB by the path of the file, which an AppImage has a new one of at
    // each start. `standard: true` is required so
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
  WEB_SCHEME, // the web engine's own (web-seat.cjs): nothing answers it without one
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
  // hash: a checkout with CRLF endings would otherwise block the import
  // map, and with it every system service.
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
      // Core's hidden storage page (storage-page.cjs): empty; its frames
      // see the storage extensions' frames use in the Atmos window.
      if (rel === '/__atmos/storage.html') {
        return new Response('<!doctype html><title></title><body></body>', {
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }

      const filePath = _web.pageFile(rel) ?? resolveContainedPath(__dirname, rel);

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
      if (page === 'index.html' || page === 'background.html' || page === 'panel.html' || page === 'slot.html') headers['Content-Security-Policy'] = _appPageCsp();
      // The shell's windows (shell-host.cjs): Atmos's own scripts and styles,
      // images as data: (apps' icons) or from extensions' folders (panels'
      // icons); no frames, no web pages, nothing fetched.
      else if (page === 'shell.html') headers['Content-Security-Policy'] = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: atmos-ext:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
      else if (/^(text\/html|application\/xhtml\+xml|image\/svg\+xml)\b/.test(headers['Content-Type'])) headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
      return new Response(buf, { status: 200, headers });
    } catch (e) {
      console.error('[main] atmos-app protocol error:', e.message, request.url);
      return new Response('Not found', { status: 404 });
    }
  });
}


// The window is opaque, with the theme's workspace colour behind the page
// (Atmos Dark's until the page says which theme it has). The see-through
// window it could be until 0.24 is gone; a window-appearance.json an older
// Atmos saved is ignored.
const WINDOW_BACKGROUND = '#050506';
const WINDOW_ICON = path.join(__dirname, 'assets', 'icon-linux.png');

function createWindow() {
  const preloadPath = path.join(__dirname, 'preload.js');
  console.log('[main] preload path:', preloadPath);
  console.log('[main] preload exists:', fs.existsSync(preloadPath));

  // In the Atmos session the window is the desktop: always fullscreen.
  // hyprland.lua ignores the window's own fullscreen and maximise requests. With the
  // shell's windows it is never fullscreen of itself (that would hide the
  // taskbar, as a game does): an ordinary window over the whole screen,
  // beneath the taskbar, so its wallpaper shows through the taskbar's glass.
  // It starts at the screen's size, which shell-host.cjs keeps it at (a
  // window Hyprland resizes after it maps shows its old frame until the page
  // next changes).
  const win = new BrowserWindow({
    x: 0, y: 0, ...screen.getPrimaryDisplay().size,
    fullscreen: !_shellMode,
    frame: false,
    // The page's own title, from the start: what a compositor's rules see
    // as the window maps (linux/hyprland.lua).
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
      // A web engine's pages are <webview>s its layer makes in this page;
      // will-attach-webview (web-seat.cjs) has it fix what each one runs
      // with, and refuse any other. No engine, no tag.
      webviewTag:       _web.here,
      // Linux: CSS's sans-serif, serif and monospace are fontconfig's
      // (Appearance's System Default); Chromium's own would be Liberation's.
      defaultFontFamily: _fontDefaults(),
    }
  });
  // Its role, before its page can send anything: Atmos's one window, every
  // right it has always had (window-roles.cjs).
  _roles.assign(win.webContents, { role: ROLE.desktop });
  _web.setWindow(win);

  // The session's window asks for fullscreen itself once it's ready, and
  // again if anything takes it away (Hyprland grants a window's own
  // request; its window rule alone didn't make it fullscreen).
  // With the shell's windows it is an ordinary maximised window instead (shell-host.cjs keeps it so).
  if (!_shellMode) {
    win.once('ready-to-show', () => { if (!win.isFullScreen()) win.setFullScreen(true); });
    win.on('leave-full-screen', () => setTimeout(() => { if (!win.isDestroyed() && !win.isFullScreen()) win.setFullScreen(true); }, 0));
  }

  // The session's control channel (linux/programs/atmos-control): the media keys
  // go to whatever's playing (media-keys.cjs), a reload as rev/reload.
  const file = controlPath();
  const control = file && listenForControl({
    file,
    mkfifo: target => require('child_process').execFileSync('/usr/bin/mkfifo', ['-m', '600', target]),
    onCommand: command => {
      if (win.isDestroyed()) return;
      // The `atmos` command (linux/programs/atmos): a line for the command bar, or a file as the wallpaper; answered in
      // replies/<id> (session-control.cjs writeReply), which it waits on.
      const asked = atmosCommandOf(command);
      if (asked?.file) {
        _wallpaper.answer(asked.file).then(answer => writeReply(file, asked.id, answer.ok, answer.text));
        return;
      }
      if (asked) {
        _command.run(asked.text).then(answer => writeReply(file, asked.id, answer.ok, answer.text));
        return;
      }
      // A folder another app opens with Atmos Files (atmos-viewer.desktop).
      const folder = openFolderOf(command);
      if (folder !== null) { void _filesMain.openFromApp(folder); return; }
      // A .atmos file opened from another app (atmos-extension-install.desktop).
      const extensionFile = installFileOf(command);
      if (extensionFile !== null) { void _installs.installFromApp(extensionFile); return; }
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
      else if (command.startsWith('switcher-')) _switcher.command(command);
      // The screen locked and unlocked (atmos-lock): a video wallpaper waits meanwhile.
      else if (command === 'screen-locked' || command === 'screen-unlocked') _lock.set(command === 'screen-locked');
      // A window's corners went square or round in Hyprland (maximised, snapped, back: hypr.cjs squareSignal):
      // the window list read again, so its page draws its edge for it (_windowLook.tellSquare).
      else if (command === 'square') void _windows?.resync();
      // Super+V: clipboard history, opened or closed (with the shell's windows only: it's drawn in one).
      else if (command === 'clipboard') _toggleClipboard();
      // Ctrl+Alt+Delete: lock, sleep, restart, shut down or log out.
      else if (command === 'leave') void _openLeave();
      else if (command === 'launcher') {
        // Super tapped alone: the command bar, over whatever has the
        // keyboard (a pop-up window gives it back to Atmos first). With the
        // shell's windows the bar is a window of its own: nothing comes forward.
        if (!_shellMode && !win.isFocused()) win.focus();
        win.webContents.send('atmos:launcher');
      }
      else void _mediaKeys.press(command);
    },
    warn: message => console.warn(`[control] ${message}`),
  });
  if (control) win.once('closed', () => control.stop());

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

  // The page's address says who draws the taskbar (js/boot/session.js).
  const query = new URLSearchParams();
  if (_shellMode) query.set('shell', '1');
  win.loadURL(`atmos-app://local/index.html${query.size ? `?${query}` : ''}`);
}

// ── Who may call ──────────────────────────────────────────────────────────────
// Every channel in this file answers the Atmos page and nothing else
// (ipc-gate.cjs): each registers through _page, never ipcMain directly
// (ipc-gate.test.cjs checks). The window controls below act on the sender's
// window, which for one of Atmos Browser's tabs is the Atmos window too.
// Every channel names the window roles that may call it (window-roles.cjs).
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

// ── Extensions (system/extensions) ───────────────────────────────────────────
// Which there are, and which may run: kept here, since most of Atmos reads it. What's done with them is in that folder,
// each file of it given what it needs below.
const {
  manager: _manager, sources: _sources, bundledRoot: _bundledRoot, installedRoot: _installedRoot, trustedKeys: _trustedKeys,
  isBuiltIn: _isBuiltIn, seedSources: _seedSources, builtInSourcesFile: _BUILT_IN_SOURCES_FILE, activationTimeoutMs: _activationTimeoutMs,
} = createExtensionSources({ electron: { app, net }, coreDir: __dirname, catalog: () => _catalog, trust: () => _trust, isActive: entry => _isActive(entry) });

// The system services (Wallpaper) are part of Atmos itself:
// core/system/<id>, loaded by Core like the rest of its code.
const _SYSTEM_ROOT = path.join(__dirname, 'system');

// Extensions being written: --dev-extension=<folder> (a plugin) and
// --dev-service=<folder>, each as often as needed. Loaded from where they
// are, as sandboxed extensions without asking for approval, and reloaded
// when their files change (extension-developer.cjs). Packaged builds accept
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

function _entryOf(targetRef) {
  const [kind, id] = String(targetRef).split(':');
  return kind === 'plugin' || kind === 'service' ? _catalog.find(`${kind}s`, id) : null;
}
// What each other file of theirs is given: the state kept above, as it is now.
const _extensionState = {
  frames, catalog: _catalog, trust: () => _trust, dependencyState: () => _dependencyState, extensionPreferences: () => _extensionPreferences,
  activationFailures: _activationFailures, stoppedNow: _stoppedNow, removedNow: _removedNow, isActive: _isActive, isStartupDisabled: _isStartupDisabled,
};
const { standInBase: _standInBase } = createExtensionStandIns({
  electron: { dialog }, page: _page, ROLE, catalog: _catalog, trust: () => _trust, extensionPreferences: () => _extensionPreferences,
  settingsParent: _settingsParent, choose: _choose, broadcastManager: _broadcastManager,
});
const _described = createExtensionDescribe({
  ..._extensionState, page: _page, roles: _roles, ROLE, manager: _manager, dependents: () => _dependents, devFolders: () => _devFolders,
  entryOf: _entryOf, isBuiltIn: _isBuiltIn, standInBase: _standInBase, taskbarSlots: () => _taskbarSlots(), backgroundExtensions: _backgroundExtensions,
});
const { describeExtension: _describeExtension, extensionFiles: _extensionFiles, filesOf: _filesOf, listedFiles: _listedFiles } = _described;
// The running ones, and their files served to their windows (atmos-ext://).
const { activeEntries: _activeEntries, framedEntries: _framedEntries, registerProtocol: _registerAtmosExtProtocol } = createExtensionServing({
  electron: { protocol }, coreDir: __dirname, catalog: _catalog, trust: () => _trust, isActive: _isActive, storageClearing: () => _extensionData.storageClearing(),
});
// Its windows and what's told of them, for starting, stopping and installing.
const _extensionWindows = { atmosWindows: _atmosWindows, refreshPanelWindows: () => _panels.refresh(), activeEntries: _activeEntries, installBrowserPermissions: _installBrowserPermissions };
const _running = createExtensionRunning({
  ..._extensionState, ..._extensionWindows, ..._described, page: _page, ROLE, startupDisabled: () => _startupDisabled, resolveDependencyState: _resolveDependencyState,
  isUsableAlone: _isUsableAlone, slotsChanged: () => _slotsChanged(), broadcastManager: _broadcastManager,
});
const _installs = createExtensionInstalls({
  electron: { app, BrowserWindow, dialog, safeStorage, session, shell }, ..._extensionState, ..._extensionWindows, ..._described, ..._running,
  page: _page, ROLE, mustActFor: _mustActFor, manager: _manager, extensionAsks: () => _extensionAsks, extensionData: () => _extensionData, devFolders: () => _devFolders,
  refusedForSandbox: _refusedForSandbox, communityRefusal: _communityRefusal, webRefusal: _webRefusal,
  settingsParent: _settingsParent, choose: _choose, freshPanelIcons: entry => _panels.freshIcons(entry),
  updater: () => _updater, quitToInstall: _quitToInstall, atmosDownloadUrl: _atmosDownloadUrl,
});
/** Settings and the footer icon told what's installed, waiting and wrong. */
function _broadcastManager(status) { return _installs.broadcastManager(status); }
const _extensionData = createExtensionData({
  electron: { app, session, WebContentsView }, page: _page, ROLE, mustActFor: _mustActFor,
  catalog: _catalog, manager: _manager, web: () => _web, appOrigin: _APP_ORIGIN,
});
const _extensionAsks = createExtensionAsks({
  electron: { app, BrowserWindow, dialog, shell }, page: _page, roles: _roles, ROLE, mustActFor: _mustActFor, isAppUrl: _isAppUrl,
  catalog: _catalog, trust: () => _trust, isActive: _isActive, entryOf: _entryOf, web: () => _web, openExternally: _openExternally,
  desktopWindow: _desktopWindow, surfaceWindows: () => _surfaceWindows, surfacePress: () => _surfacePress,
  dialogOwner: _dialogOwner, showOpen: _showOpen, askingExtension: _askingExtension, shownName: _shownName,
  presentNotification: _presentNotification, dismissNotification: _dismissNotification, notificationsBusy: () => _snipping || !!_shot, appNotifications: () => _appNotifications, extensionPreferences: () => _extensionPreferences,
});
const _devFolderStore = createDeveloperFolderStore({ file: path.join(app.getPath('userData'), 'extension-developer-folders.json') });
const _devFolders = createDeveloperFolders({
  electron: { BrowserWindow, dialog }, frames, catalog: _catalog, trust: () => _trust, dependencyState: () => _dependencyState, started: () => _started,
  extensionFiles: _extensionFiles, filesOf: _filesOf, listedFiles: _listedFiles, describeExtension: _describeExtension,
  activeEntries: _activeEntries, isUsableAlone: _isUsableAlone, installBrowserPermissions: _installBrowserPermissions,
  atmosWindows: _atmosWindows, freshPanelIcons: entry => _panels.freshIcons(entry), refreshPanelWindows: () => _panels.refresh(), broadcastManager: _broadcastManager,
  store: _devFolderStore, stopDeveloperNow: _running.stopDeveloperNow,
});

// ── Atmos updating itself (atmos-update.cjs) ─────────────────────────────

let _sessionEnding = false;     // the computer is shutting down: install nothing on the way out
let _installOnQuit = false;     // "Restart to update": install as Atmos quits, and start it again
let _relaunching = false;       // Atmos restarts itself (exit 75): install nothing on the way out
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

// In the Atmos session on Linux (linux/programs/atmos-run sets ATMOS_SESSION=1) the
// session starts Atmos again when it exits with this code; quitting with 0
// ends the session.
const SESSION_RESTART_CODE = 75;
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
// The apps open now, noted in the session's runtime folder: the compositor crashing closes them all, Atmos crashing its
// own, and the Atmos after it (atmos-run's ATMOS_CAME_BACK) says so and opens them again if you ask.
const _openApps = createOpenApps({ dir: controlPath() ? path.dirname(controlPath()) : null, after: process.env.ATMOS_CAME_BACK });
delete process.env.ATMOS_CAME_BACK;
// The rules Hyprland runs this login and this Atmos disagree (an update
// installed since you logged in, or an AppImage updated without its package:
// hyprland-lua-check.cjs): { why, package }, or null. Then
// Atmos keeps to its one window, which needs nothing of the rules, and asks
// you to log out, or to install the package, to finish updating.
let _updatePending = null;
async function _checkHyprlandLua() {
  if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) return null;
  const answer = await _runProgram(HYPRCTL, ['eval', hyprLua.luaReport()]);
  const verdict = checkLuaReport(readLuaReport(`${answer.stdout}\n${answer.stderr}`));
  return verdict.ok ? null : { why: verdict.why, package: verdict.package === true };
}
function _readShellMode() {
  if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) return false;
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
 * Start Atmos again once it has quit, left to the session: Atmos exits with
 * SESSION_RESTART_CODE and atmos-run starts its AppImage again (a new one
 * just put in its place, too).
 */
function _relaunchAtmos() { _sessionRestart = true; }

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
    else _relaunchAtmos();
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

// ── Which window, and who may speak for an extension ─────────────────────────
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

/** The window to put a dialog over: the one asking, only while it shows (one hidden never opens it, 7 Dec). */
function _dialogOwner(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win && !win.isDestroyed() && win.isVisible() ? win : null;
}
function _showOpen(owner, options) { return owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options); }
/** The running extension `kind`/`id` asking from the page, after the page's own checks; null if it isn't running. */
function _askingExtension(event, kind, id) {
  if (!_isAppUrl(event.senderFrame?.url) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
  _mustActFor(event, `${kind}:${id}`);
  const entry = _catalog.find(kind === 'plugin' ? 'plugins' : 'services', id);
  return entry && _isActive(entry) ? entry : null;
}
function _shownName(entry) { return String(entry.manifest?.displayName || entry.id).replace(/[\u0000-\u001f]/g, '').slice(0, 60); }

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

// The wallpaper (system/appearance/wallpaper-main.cjs): which file it is, its video served, paused while nobody can see it.
const _wallpaper = createWallpaperMain({
  electron: { app, BrowserWindow, protocol }, page: _page, roles: _roles, ROLE,
  files: () => _files(), showOpen: (owner, options) => _showOpen(owner, options), dialogOwner: event => _dialogOwner(event),
  windows: () => _windows, workArea: () => _windowLook.workArea(), screenLocked: () => _lock.locked(),
});

// ── Talking to the compositor (hypr-request.cjs) ─────────────────────────────
// On Hyprland's request socket, not a hyprctl process each time. _hyprEvalOften: hyprctl if the socket can't be
// reached, or didn't answer in time, so only for reads and for what's the same done twice; anything else goes
// through _hyprEval.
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

/** `hyprctl monitors -j`'s text, on the same socket: starting hyprctl for it held this process 3 ms (23 Dec) as the launcher opened. */
async function _hyprMonitors() {
  try {
    const text = await _hyprRequest('j/monitors');
    if (Array.isArray(JSON.parse(text))) return { code: 0, stdout: text, stderr: '' };
  } catch { /* hyprctl, below */ }
  return _runProgram(HYPRCTL, ['monitors', '-j']);
}

// ── The lock screen (system/lock/lock-main.cjs) ──────────────────────────────
// Its look, and whether the screen's locked. The lock itself is linux/programs/atmos-lock, a program of its own.
const _lock = createLockMain({
  electron: { app }, page: _page, ROLE, hyprEval: _hyprEvalOften, runProgram: _runProgram, onChange: () => _wallpaper.visibility(),
});

// ── Restarting, and the power commands (power.cjs) ───────────────────────────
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
_page.handle('app:version', [ROLE.desktop], () => app.getVersion());
const _power = action => runPower(action, {
  before: () => _intro.beforePower(),
  after: started => _intro.afterPower(started),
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
});
_page.handle('power:run', [ROLE.desktop], (_event, action) => _power(action));

// The Ctrl+Alt+Delete screen (js/shell/leave.js; hyprland.lua atmosLeave), a window of the shell's over everything.
// Made the first time it's asked for. Pressed again while it's open, or when nothing came of the first, the
// compositor logs out by itself: nothing here has to work for that.
const LEAVE_CLEAR_MS = 40; // leave.js: cleared, two frames
const _leavePages = new WeakSet();
// What it's drawn on: the wallpaper's still the lock screen keeps (lock-look.cjs), sent when it isn't the one its page
// has. The windows go behind it, so nothing of theirs is read through the icons.
const _LEAVE_STILL = path.join(app.getPath('userData'), 'lock', 'wallpaper.jpg');
let _leaveStill = { page: null, stamp: null };
async function _leaveWallpaper(contents) {
  let stamp = 'none', still = null;
  try {
    const { mtimeMs, size } = await fs.promises.stat(_LEAVE_STILL);
    stamp = `${mtimeMs} ${size}`;
    if (_leaveStill.page !== contents || _leaveStill.stamp !== stamp) still = await fs.promises.readFile(_LEAVE_STILL);
  } catch { stamp = 'none'; still = null; } // no wallpaper: the plain workspace colour
  if (_leaveStill.page === contents && _leaveStill.stamp === stamp) return {};
  _leaveStill = { page: contents, stamp };
  return { still };
}
let _leaveOpening = false;
const _toLeave = payload => { const contents = _shell?.leave.contents(); if (contents) contents.send('shell:message', 'leave', payload); };
_page.handle('leave:ready', [ROLE.shell], event => { _leavePages.add(event.sender); return true; });
async function _openLeave() {
  // Without the shell's windows there's nowhere to draw it: what the key always did.
  if (!_shell) { void _power('logout'); return; }
  if (_leaveOpening || _shell.leave.shown()) return;
  _leaveOpening = true;
  try {
    _shell.leave.open();
    for (const until = Date.now() + 4000; Date.now() < until; await new Promise(resolve => setTimeout(resolve, 10))) {
      const contents = _shell?.leave.contents();
      if (!contents || !_leavePages.has(contents) || !_shell.leave.ready()) continue;
      _switcher.cancel();
      const wallpaper = await _leaveWallpaper(contents);
      if (_shell?.leave.show()) _toLeave({ type: 'show', ...wallpaper });
      return;
    }
    console.warn('[leave] its window wasn\u2019t ready in 4 s: Ctrl+Alt+Delete again logs out');
  } finally { _leaveOpening = false; }
}
// The launcher's Power. Without the shell's windows it's nothing: only the key itself may log out for want of them.
_page.handle('power:screen', [ROLE.desktop], () => { if (_shell) void _openLeave(); });
_page.handle('leave:closing', [ROLE.shell], () => { _shell?.leave.letGo(); return true; });
_page.handle('leave:close', [ROLE.shell], () => (_shell?.leave.shown() ? _shell.leave.hide() : false));
_page.handle('leave:choose', [ROLE.shell], async (_event, action) => {
  if (!_shell?.leave.shown() || !POWER_ACTIONS.includes(action)) return { ok: false, error: 'Not now' };
  // Shut down: this clears (its page), and the animation takes the desktop from there.
  if (action === 'shutdown') {
    await new Promise(resolve => setTimeout(resolve, LEAVE_CLEAR_MS));
    _shell?.leave.hide();
    return _power(action);
  }
  // Locked, or asleep: away once the locker has the screen, so the desktop never shows between. Restarting and
  // logging out, it stays until the session goes from under it. One that failed says why, here.
  const answer = await _power(action);
  if (answer.ok && (action === 'lock' || action === 'sleep')) { _toLeave({ type: 'hide' }); _shell?.leave.hide(); }
  return answer;
});

// The terminal panel's shells (terminal-host.cjs; the panel is
// terminal-panel.js), on Linux: Atmos's own page only, through the gate, so
// no extension, frame or web page can start one. node-pty is loaded the
// first time a terminal opens. Each page's shells end when it reloads or
// its window goes.
let _terminalHost = null;
// What the Terminal's next new tab starts with: a line to run (main's own, never one a page names), or the folder it's in.
let _terminalNext = null;
/** `line` run in a new Terminal tab (Settings → Updates, Files' clean-up); false: the Terminal didn't open. */
const _runInTerminal = line => _newTerminalTab({ line });
/** A new Terminal tab: `line` run in it, or started in `folder` (Files, / typed as the path). */
function _newTerminalTab({ line = null, folder = null }) {
  _terminalNext = { line, folder, at: Date.now() };
  let opened = false;
  if (_panelWindows) opened = _panelWindows.open(_panels.panelFor('terminal'), { newTab: true });
  else {
    // Atmos in its one window (shell-guard.cjs, an update half installed): the Terminal is a panel in it.
    const win = _desktopWindow();
    if (win && !win.isDestroyed()) { win.webContents.send('terminal:new-tab'); opened = true; }
  }
  if (!opened) _terminalNext = null;
  return opened;
}
const _terminalOwners = new Map(); // webContents id -> owner
const _terminalFocused = new Set(); // webContents ids whose terminal has the keyboard (Ctrl+R is the shell's)

function _terminal() {
  if (!_terminalHost) {
    const pty = require('node-pty');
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
    _tellTaskbarAsks(false);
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
_page.handle('terminal:open', [ROLE.desktop, ROLE.panel], async (event, size) => {
  if (!_mayOpenTerminal(event)) throw new Error('the Terminal is a window of its own');
  // What main asked for in the next new tab (_newTerminalTab), only that one, only for a few seconds.
  const next = _terminalNext && Date.now() - _terminalNext.at < 15000 ? _terminalNext : null;
  _terminalNext = null;
  const typed = next?.line ?? null;
  const owner = _terminalOwner(event.sender);
  // In the folder of the tab it's opened from; Atmos's own line in your home, as ever.
  const folder = next ? next.folder : Number.isInteger(size?.from) ? await _terminal().folderOf(owner, size.from) : null;
  if (event.sender.isDestroyed()) return null;
  return _terminal().open(owner, { cols: Number(size?.cols), rows: Number(size?.rows), typed, folder });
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
// A program in it rang or notified while you weren't looking (terminal-panel.js): a dot on its taskbar entry.
_page.on('terminal:asks', [ROLE.desktop, ROLE.panel], (event, asks) => { if (_terminalOwners.has(event.sender.id)) _tellTaskbarAsks(asks === true); });
function _tellTaskbarAsks(asks) {
  if (!_shellMode || (_shellCache.get('asks')?.keys.length > 0) === asks) return;
  const payload = { keys: asks ? ['panel:terminal'] : [] };
  _shellCache.set('asks', payload);
  _toShell('asks', payload);
}
// A path pressed in a terminal. Its text is whatever a program printed, so it's shown,
// never opened: a folder in Files, a file chosen in its folder (whichever way
// shell.showItemInFolder goes: Files, or the system's with Files off). You open it from there.
_page.handle('terminal:locate', [ROLE.desktop, ROLE.panel], (event, id, printed) => (_ownedTerminal(event, id) ? _terminalHost.locate(_terminalOwners.get(event.sender.id), id, printed) : []));
_page.on('terminal:show', [ROLE.desktop, ROLE.panel], async (event, where) => {
  const full = _terminalOwners.has(event.sender.id) ? localPathOf(where, require('os').hostname()) : null;
  if (!full) return;
  const stats = await fs.promises.stat(full).catch(() => null);
  if (!stats) return;
  if (stats.isDirectory()) _openFiles(full);
  else shell.showItemInFolder(full);
});

// ── Atmos Files (system/files/host/files-main.cjs) ─────────────────────────────
// Its channels, index, folder handler and file chooser; its window's page is core/system/files.
const { FILES_ICON: _FILES_ICON } = require('./system/files/files-icon.mjs'); // the one copy, the window's and Settings' too
const _filesMain = createFilesMain({
  electron: { app, BrowserWindow, clipboard, ClipboardItem, nativeImage, protocol, shell, utilityProcess, webContents },
  page: _page, roles: _roles, ROLE, controlPath,
  appEnv: () => filesAppEnv(terminalEnv(process.env, { version: app.getVersion() })),
  panelWindows: () => _panelWindows, appCatalog: () => _appCatalog(), launchApp: id => _launchApp(id),
  setWallpaper: where => _wallpaper.fromFile(where), runInTerminal: line => _runInTerminal(line), terminalIn: folder => _newTerminalTab({ folder }),
});
const { files: _files, open: _openFiles, PICK_WINDOW: _PICK_WINDOW } = _filesMain;

// ── The `atmos` command and "control" (system/command/command-main.cjs) ───────
const _command = createCommandMain({
  page: _page, roles: _roles, ROLE,
  theme: () => _shellCache.get('appearance')?.theme ?? null, volume: () => _devices.volume(), windows: () => (_windows ? _withIcons(_windows.list()) : []),
  processes: () => {
    const nameOf = ref => { const entry = _entryOf(ref); return entry && _shownName(entry); };
    const titleOf = page => BrowserWindow.fromWebContents(page)?.getTitle();
    const ownerOf = page => { const own = _roles.ofContents(page.hostWebContents || page); return own?.role === ROLE.panel ? [...own.extensions][0] || null : null; };
    return { metrics: app.getAppMetrics(), nameOf, names: pagesByProcess(webContents.getAllWebContents(), { isAppUrl: _isAppUrl, titleOf, nameOf, ownerOf }) };
  },
});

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
  if (!socketPath || _windows) return;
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
    _wallpaper.visibility();
    _windowLook.tellSquare();
    _openApps.note(_appsOf(list));
  });
  // Each (re)connection re-reads the whole list: whatever happened meanwhile is caught up.
  _windowEvents = listenForEvents({
    socketPath,
    // A config reload (Lua started afresh) has Atmos's own windows told again; the rest is the window model's.
    onEvent: event => {
      if (event.type === 'reloaded') {
        _ownWindows.reloaded();
        _windowLook.reloaded();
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
// The app of a native window. A change of the windows asks for each window's twice (their icons, the apps open): the
// app folders are looked at once for all of it, not each time.
let _appsLooked = false;
function _appOfWindow(window) {
  const app = _appCatalog().appFor(window.class, { pid: window.pid, look: !_appsLooked });
  if (!_appsLooked) { _appsLooked = true; queueMicrotask(() => { _appsLooked = false; }); }
  return app;
}
/** The apps of `list`'s windows, as open-apps.cjs keeps them: not Settings, an extension's settings or the file chooser. */
function _appsOf(list) {
  return list.map(window => {
    if (window.kind === 'native') { const app = _appOfWindow(window); return app?.id && app.name ? { app: app.id, name: app.name } : null; }
    const spec = window.kind === 'panel' && window.panel !== _PICK_WINDOW ? _panelWindowSpecs().get(window.panel) : null;
    return spec && !spec.settingsOnly ? { panel: window.panel, name: spec.label } : null;
  }).filter(Boolean);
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
    const app = _appOfWindow(window);
    return { ...window, icon: app?.icon || null, app: app?.name || null };
  });
}

// ── The shell's windows (system/shell/shell-main.cjs) ─────────────────────────
// The taskbar, the launcher, Alt+Tab and the flyouts, and the apps' own windows: each file of theirs given what it needs.
let _shell = null;
// The panels' own windows (panel-window-host.cjs; step 5), with the shell's.
let _panelWindows = null;
const _shellCache = new Map(); // what the desktop window last told the shell, for a shell window that starts later
const _SETTINGS_WINDOW = 'atmos-settings'; // Settings' window, the desktop page's own (_adoptSurface, below)
const _panels = createPanelWindowsMain({
  electron: { app, BrowserWindow }, page: _page, roles: _roles, ROLE, coreDir: __dirname, frames,
  settingsWindow: _SETTINGS_WINDOW, pickWindow: _PICK_WINDOW, filesIcon: _FILES_ICON,
  isActive: _isActive, filesOf: _filesOf, framedEntries: _framedEntries, isWebExtension: _isWebExtension, openFiles: _openFiles, filesMain: _filesMain,
  shell: () => _shell, windows: () => _windows, sendWindows: _sendWindows, toShell: (topic, payload) => _toShell(topic, payload), shellCache: _shellCache,
  slotsChanged: () => _slotsChanged(), hyprEvalOk: _hyprEvalOk, workArea: () => _windowLook.workArea(), fontDefaults: () => _fontDefaults(),
  actedJustNow: contents => _extensionAsks.actedJustNow(contents), terminalFocused: _terminalFocused, web: () => _web, relay: () => _relay,
  opened: host => { _panelWindows = host; },
});
const { specs: _panelWindowSpecs, runs: _panelWindowRuns, surfaceOf: _surfaceOf } = _panels;
const _intro = createIntroMain({ page: _page, ROLE, shell: () => _shell, shellCache: _shellCache, toShell: (topic, payload) => _toShell(topic, payload) });
const _switcher = createSwitcherMain({ page: _page, roles: _roles, ROLE, shell: () => _shell, windows: () => _windows, withIcons: _withIcons });
const { start: _startShell } = createShellMain({
  electron: { app, BrowserWindow }, roles: _roles, ROLE, coreDir: __dirname, shellMode: () => _shellMode, windows: () => _windows, shellGuard: _shellGuard,
  shellCache: _shellCache, toShell: (topic, payload) => _toShell(topic, payload), relaunchAtmos: _relaunchAtmos,
  hyprEvalOften: _hyprEvalOften, hyprEvalOk: _hyprEvalOk, hyprMonitors: _hyprMonitors, fontDefaults: () => _fontDefaults(),
  tellKeptSpace: (...said) => _windowLook.tellKeptSpace(...said), tellTaskbarApps: () => _tellTaskbarApps(), filesMain: _filesMain,
  clipboardHistory: _clipboardHistory, clipboard: () => _clipboard, clipboardHidden: () => { _clipboardShown = false; },
  switcher: _switcher, panels: _panels, opened: host => { _shell = host; },
});

// ── The taskbar (system/taskbar/taskbar-main.cjs) ─────────────────────────────
// Its order, its slots, a slot's small panel and what's playing.
const {
  apps: _taskbarApps, panelFor: _taskbarPanel, programName: _taskbarProgramName, nativeWindows: _taskbarNativeWindows, tellApps: _tellTaskbarApps,
  slots: _taskbarSlots, slotsChanged: _slotsChanged, openSlotPopup: _openSlotPopup, closeSlotPopup: _closeSlotPopup,
} = createTaskbarMain({
  electron: { app, BrowserWindow, WebContentsView, nativeImage, webContents },
  page: _page, roles: _roles, ROLE, isAppUrl: _isAppUrl, frames, pickWindow: _PICK_WINDOW,
  shell: () => _shell, windows: () => _windows, panelWindows: () => _panelWindows, shellMode: () => _shellMode,
  extensionPreferences: () => _extensionPreferences, fontDefaults: () => _fontDefaults(),
  shellCache: _shellCache, toShell: (topic, payload) => _toShell(topic, payload), appCatalog: () => _appCatalog(),
  panelWindowSpecs: _panelWindowSpecs, panelWindowRuns: _panelWindowRuns,
  framedEntries: _framedEntries, filesOf: _filesOf, panelIconOf: _panels.panelIconOf, panelOf: _panels.panelOf, askingExtension: _askingExtension,
});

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
  return surfaceWindowOptions(kind, { fontDefaults: _fontDefaults() });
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
  // Settings' is an app's window (7b): placed, on the taskbar and in Alt+Tab as a panel's is.
  if (kind === 'settings') _panelWindows?.adopt(_SETTINGS_WINDOW, win, { label: SURFACE_TITLES.settings, ref: null, icon: _panels.iconData(_SETTINGS_ICON), minWidth: SURFACE_SIZES.settings.minWidth, minHeight: SURFACE_SIZES.settings.minHeight });
  win.on('closed', () => { if (_surfaceWindows.get(kind) === win) _surfaceWindows.delete(kind); });
}
// Settings' window's buttons (Core's title bar, drawn by the desktop page in it), and bringing it forward when it's opened again.
const _SETTINGS_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
_page.handle('surface-window:control', [ROLE.desktop], (_event, kind, action) => (kind === 'settings' && typeof action === 'string' ? _panelWindows?.controlOf(_SETTINGS_WINDOW, action) ?? false : false));

// Whether the shell's windows gave way this login, and why (the page says so once).
_page.handle('shell:fell-back', [ROLE.desktop], () => _shellFellBack);
// After a crash: whose, and the names of the apps it closed (said once), or null; and those opened again.
_page.handle('session:came-back', [ROLE.desktop], () => _openApps.cameBack());
_page.handle('session:open-again', [ROLE.desktop], async () => {
  for (const { app: id, panel } of _openApps.before) {
    if (id) await _launchApp(id);
    else if (panel === 'files') await _openFiles(null);
    else if (_panelWindowSpecs().has(panel) && _panelWindowRuns(_panelWindowSpecs().get(panel))) _panelWindows?.open(panel);
  }
});
// An update waiting for you to log out (the rules Hyprland runs aren't this Atmos's): why, or null.
_page.handle('session:update-pending', [ROLE.desktop], () => _updatePending);
// "Update" there: the installer from the README, run where you see it and type your password. One fixed line.
_page.handle('session:install-package', [ROLE.desktop], () => !!_updatePending?.package && _runInTerminal('curl -fsSL https://atmos.you/install | bash'));
// Between the desktop window and the shell's windows, only the messages each
// side takes (shell-windows.cjs), in their shapes: the desktop tells the
// shell what to show (Settings' dot, the theme); the shell asks
// the desktop to do things (open Settings, the command bar).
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
      _windowLook.tellBlur(message.payload.theme === 'amoled' ? 0 : message.payload.shellBlur);
      if (message.payload.corners !== undefined) _windowLook.tellCorners(message.payload.corners);
      _windowLook.tellBars(message.payload);
      // Other apps' look follows (app-look.cjs): GTK and Qt's light or dark and accent, in gsettings.
      _appLook.apply(message.payload);
      _windowLook.tellShadow(message.payload.shadow, message.payload.shadowApps);
    }
    // The wallpaper's colours changed: the ambient edge light's with them.
    if (message.topic === 'wallpaper-tone') _windowLook.tellBars(_shellCache.get('appearance'));
    if (message.topic === 'bar' && message.payload.type === 'open') _shell?.showBar();
    else if (message.topic === 'bar' && message.payload.type === 'flash') _shell?.showBar({ focus: false });
    else if (message.topic === 'bar' && message.payload.type === 'close') _shell?.hideBar(message.payload.focus);
    return;
  }
  const message = checkMessage(TO_DESKTOP, topic, payload);
  if (!message) return;
  // None of them brings the desktop window to the front: it covers the screen, and would hide every app.
  for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('shell:message', message.topic, message.payload);
});
// The desktop as a canvas: the desktop page's press on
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
// The desktop's right-click menu (js/core/desktop-menu.js): what its keys do, asked by a word of a few. "available": whether this is the session
// (elsewhere the menu has none of them). Fixed text to Hyprland; nothing of the page's goes in.
// The taskbar's Show desktop strip (taskbar.js) asks the same, as Super+D does.
_page.handle('desktop:do', [ROLE.desktop, ROLE.shell], async (_event, word) => {
  if (!_shellMode) return false;
  if (word === 'available') return true;
  if (word === 'grid') return _display().windowGrid() > 0;
  if (word === 'grid-on' || word === 'grid-off') { await _display().setWindowGrid(word === 'grid-on' ? true : 0); return true; }
  const lua = word === 'fit' ? hyprLua.canvasFit() : word === 'show-desktop' ? hyprLua.showDesktop() : null;
  if (!lua) return false;
  try { await _hyprEval(lua); return true; } catch { return false; }
});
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
const _toShell = (topic, payload) => {
  // Any other flyout, or none: a slot's page over that window goes.
  if (topic === 'flyout' && payload?.kind !== 'slot') _closeSlotPopup();
  for (const contents of _roles.contentsOf([ROLE.shell])) contents.send('shell:message', topic, payload);
};
_page.handle('flyout:open', [ROLE.shell], (_event, request) => {
  const flyout = checkFlyout(request);
  if (!flyout || !_shell) return null;
  if (flyout.kind === 'slot') { _clipboardShown = false; if (_openSlotPopup(flyout)) return true; _toShell('flyout', { type: 'hide' }); return null; }
  // An app's menu: what it says is the main process's own. An Atmos app's
  // window: what closing it does, Quit. Nothing to say: no menu.
  if (flyout.kind === 'app') {
    const key = flyout.data.key;
    const panel = _taskbarPanel(key);
    const found = panel ? _panelWindows?.apps().find(item => item.id === panel.id) : null;
    const label = found?.label || panel?.spec.label || _taskbarProgramName(key) || key.slice(6);
    // Another program's windows (not an Atmos app's: those have Quit): Close window, or Close all windows (6 Dec, the user).
    const windows = found ? 0 : _taskbarNativeWindows(key).length;
    if (!found && !windows) return null;
    flyout.data = {
      key, id: found?.id ?? null, label: String(label).slice(0, 120), hidden: found?.hidden === true, closes: found ? found.closes : null,
      community: found ? found.community === true : panel?.spec.community === true, windows,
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
  const target = _pasteTarget(_shell.keyboardAfter('flyout'));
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
  forget: _clipboardHistory().forget(), forgetChoices: Object.keys(FORGET_CHOICES) }));
// How long it keeps each (Settings → Desktop → Clipboard): clipboard-history.cjs takes only its own choices.
_page.handle('clipboard:set-forget', [ROLE.desktop], (_event, forget) => ({ ok: true, forget: _clipboardHistory().setForget(forget) }));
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
// boot frames of services and sandboxed extensions, and Location's hub.
// What one window's frames ask of another goes through the relay: only its
// kinds, a caller the sending window may speak for, to the window holding
// the target, the reply from that window only.
let _background = null;
let _backgroundQuitting = false;
// Which extensions' boot frames the background window holds (4c): in the
// Atmos session with the shell's windows, every service's and every
// sandboxed one's, and those that say so ("runsIn": "background"). Wallpaper reaches
// the other windows as plain data (6b). A sandboxed
// extension can't use background(). Decided once, at start: one approved
// later runs in the desktop window until the next start.
let _backgroundRefs = null;
function _bootFrameHome(entry) {
  if (!_shellMode) return 'desktop';
  if (entry.access === 'sandboxed' || entry.kind === 'service') return 'background';
  return _surfaceOf(entry, 'boot')?.runsIn === 'background' ? 'background' : 'desktop';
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

// Made as Atmos starts when an extension's boot frame lives there, else only once something is asked of it.
function _startBackgroundHost() {
  if (!_shellMode || _background || _backgroundQuitting) return;
  const win = new BrowserWindow({
    show: false, width: 800, height: 600, title: 'Atmos Background', skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false,
      webviewTag: false, spellcheck: false, backgroundThrottling: false, defaultFontFamily: _fontDefaults(),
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
    // Gone (a crash): another in a moment, if it held any.
    if (_backgroundExtensions().length) setTimeout(_startBackgroundHost, 1000);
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
const _backgroundContents = () => { _startBackgroundHost(); return _backgroundNow(); };
const _backgroundNow = () => (_background && !_background.isDestroyed() ? _background.webContents : null);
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
    // An extension's state is the desktop window's.
    if (target === 'window:desktop' || kind === 'state' || kind === 'panel' || kind === 'hub') return desktop;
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
  authorizeCall: (ref, target, method) => _described.invokes.authorizeCall(ref, target, method),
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

// The snipping tool's overlay (the shell's "Atmos Snip" window, js/shell/snip.js): the frozen frame sent to it,
// shown once it says it's drawn, and the choice it sends back (in the screen's points), or none.
let _snipPick = null; // { token, resolve, timer }
let _snipToken = 0;
const _snipOverlay = {
  available: () => !!_shell?.openSnip,
  // Its window made with the first snip of a login, while the screen is being taken, and kept.
  open: () => void _shell?.openSnip(),
  pick: async ({ frame, rects, mode, scale }) => {
    const contents = await _shellPageReady('snip');
    if (!contents) return null;
    return new Promise(resolve => {
      if (_snipPick) { clearTimeout(_snipPick.timer); _snipPick.resolve(null); }
      const token = ++_snipToken;
      // Not drawn within 4 s (its page gone): given up, nothing chosen.
      const timer = setTimeout(() => { if (_snipPick?.token === token) _snipDone(token, null); }, 4000);
      _snipPick = { token, resolve, timer, drawn: false };
      contents.send('snip:frame', { token, mode, scale, width: frame.width, height: frame.height, rgb: frame.rgb, rects });
    });
  },
};
const _readyPages = new WeakSet(); // the snip's and the notification's, once they listen
_page.handle('snip:ready', [ROLE.shell], event => { _readyPages.add(event.sender); return true; });
_page.handle('notification:ready', [ROLE.shell], event => { _readyPages.add(event.sender); return true; });
// The picture just taken, above your windows (js/shell/shot.js), or null: { id }. Its page says once it's drawn, looked at, or gone.
let _shot = null;
let _snipping = false;        // one being taken: new notifications wait for it, and for its picture
let _notificationCard = null; // { id }: the notification card on the screen
async function _showShot(shot) {
  if (!_shell?.openSnip) return false;
  _extensionAsks.notifications.pause(); // its picture stands where a notification does
  _shot = { id: shot.id };
  _shell.openSnip();
  const contents = await _shellPageReady('snip');
  if (_shot?.id !== shot.id) return true; // another snip meanwhile
  if (!contents) { _shot = null; return false; }
  contents.send('snip:shot', shot);
  return true;
}
_page.handle('snip:shot', [ROLE.shell], (_event, id, what, width, height) => {
  if (!_shot || _shot.id !== id) return false;
  if (what === 'card') return _shell?.showShot({ width, height }) ?? false;
  if (what === 'view') return _shell?.showSnip() ?? false;
  const hidden = _shell?.hideShot() ?? false;
  if (what === 'gone') { _shot = null; _extensionAsks.notifications.resume(); }
  return hidden; // 'away': its viewer is coming
});
// Notification cards (extensions' atmos.notifications, and other apps'): toast.js's card in a window of its own,
// above every window (shell-host.cjs notification); where the shell's windows aren't there, the desktop page's card.
async function _presentNotification(asked) {
  const notification = { ...asked, sound: !asked.silent && _extensionPreferences?.notificationSound() === true };
  _notificationCard = { id: notification.id };
  if (!_shell?.notification) {
    for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('extensions:notification', { type: 'show', notification });
    return;
  }
  _shell.notification.open();
  const contents = await _shellPageReady('notification');
  if (!contents || _notificationCard?.id !== notification.id) return;
  contents.send('notification:message', { type: 'show', notification });
}
function _dismissNotification(notification) {
  if (!_notificationCard || (notification?.id !== undefined && _notificationCard.id !== notification.id)) return;
  _notificationCard = null;
  if (_shell?.notification) {
    _shell.notification.contents()?.send('notification:message', { type: 'dismiss', id: notification.id });
    _shell.notification.hide();
  } else {
    for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('extensions:notification', { type: 'dismiss', id: notification.id });
  }
}
_page.handle('notification:card', [ROLE.shell], (_event, id, what, width, height) => {
  if (!_notificationCard || _notificationCard.id !== id) return false;
  if (what === 'card') return _shell?.notification.show({ width, height }) ?? false;
  if (what === 'hover' || what === 'leave') _extensionAsks.notifications.hover(id, what === 'hover');
  return false;
});
/** Other apps' notifications (Discord's, a website's): the same cards. */
const _appNotifications = createAppNotifications({
  helper: app.isPackaged ? '/usr/lib/atmos/atmos-notifications' : path.join(__dirname, '../linux/programs/atmos-notifications'),
  queue: () => _extensionAsks.notifications, appCatalog: () => _appCatalog(),
  windows: () => (_windows?.list() || []).filter(item => item.kind === 'native'),
  bringForward: address => _shell?.bringForward(address),
});
app.on('will-quit', () => _appNotifications.stop());
/** The last picture's card away before the screen's taken again, and off it: a frame or two. */
async function _endShot() {
  if (!_shot) return;
  _shot = null;
  _shell?.snipContents()?.send('snip:shot', null);
  if (_shell?.hideShot()) await new Promise(resolve => setTimeout(resolve, 50));
}
// The snip's or the notification's page once it listens and Hyprland lists its window; null if that takes over 4 s.
async function _shellPageReady(surface) {
  for (const until = Date.now() + 4000; Date.now() < until; await new Promise(resolve => setTimeout(resolve, 10))) {
    const contents = surface === 'snip' ? _shell?.snipContents() : _shell?.notification.contents();
    if (contents && _readyPages.has(contents) && (surface === 'snip' ? _shell.snipReady() : _shell.notification.ready())) return contents;
  }
  console.warn(`[shell] the ${surface}\u2019s window wasn\u2019t ready in 4 s`);
  return null;
}
function _snipDone(token, rect) {
  if (!_snipPick || _snipPick.token !== token) return false;
  const { resolve, timer } = _snipPick;
  _snipPick = null;
  clearTimeout(timer);
  const n = value => Number(value);
  const ok = rect && typeof rect === 'object' && [rect.x, rect.y, rect.width, rect.height].every(value => Number.isFinite(n(value)) && Math.abs(n(value)) < 100000) && n(rect.width) >= 1 && n(rect.height) >= 1;
  if (ok) _extensionAsks.notifications.pause(); // under the overlay still: the picture's coming where a notification stands
  _shell?.hideSnip();
  resolve(ok ? { x: n(rect.x), y: n(rect.y), width: n(rect.width), height: n(rect.height) } : null);
  return true;
}
_page.handle('snip:drawn', [ROLE.shell], (_event, token) => {
  if (!_snipPick || _snipPick.token !== token || _snipPick.drawn) return false;
  _snipPick.drawn = true;
  clearTimeout(_snipPick.timer);
  _shell?.showSnip();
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
// The crop's PNG, made on worker threads (png-encode.cjs): on the clipboard only once it's made, and never held here.
async function _encodeCrop(frame, rect) {
  try { return await encodePngOnWorkers(cropRgb(frame, rect), rect.width, rect.height); }
  catch (error) { throw new Error(`the screenshot couldn\u2019t be encoded: ${error?.message || error}`); }
}

function _screenshotter() {
  if (_snip) return _snip;
  const { spawn } = require('child_process');
  _snip = createSnip({
    // The session's own overlay: one capture, raw, chosen from on Atmos's window.
    grab: _grabScreen, // a notification on screen is in the picture, and stays: the overlay covers it with the same
    overlay: _snipOverlay,
    encodeCrop: _encodeCrop,
    write: (file, bytes) => fs.promises.writeFile(file, bytes),
    home: app.getPath('home'),
    run: _runProgram,
    // Hyprland paints software cursors into the screen: hidden for a capture. On the request socket (18 Nov), not a
    // hyprctl process: showing it again comes between the frame taken and the overlay shown.
    cursor: visible => _hyprEval(hyprLua.cursorVisible(visible === true)).catch(() => null),
    exists: file => fs.existsSync(file),
    mkdir: dir => fs.mkdirSync(dir, { recursive: true }),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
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

/** Take one (region, window or screen), then its picture above your windows; without the shell's windows, a toast in the page. */
async function _takeScreenshot(win, mode, { cursorHidden = false } = {}) {
  const send = (...args) => { if (!win.isDestroyed()) win.webContents.send(...args); };
  const began = performance.now();
  const first = !_snipping; // one asked for while another is chosen is refused (snip.cjs)
  _snipping = true;
  _extensionAsks.notifications.hold();
  try {
    await _endShot();
    const result = await _screenshotter().capture(mode, { cursorHidden });
    if (result.cancelled) return result;
    const id = ++_screenshotId;
    _screenshots.set(id, result.file);
    if (_screenshots.size > 20) _screenshots.delete(_screenshots.keys().next().value);
    const image = nativeImage.createFromPath(result.file);
    const { width, height } = image.getSize();
    const thumbScale = Math.min(1, 720 / width, 440 / height);
    const thumb = image.resize({ width: Math.max(1, Math.round(width * thumbScale)), height: Math.max(1, Math.round(height * thumbScale)), quality: 'best' }).toDataURL();
    const shot = { id, name: result.name, width, height, thumb };
    if (!(await _showShot(shot))) send('snip:done', shot);
    return { ok: true, name: result.name };
  } catch (error) {
    send('snip:error', String(error?.message || error));
    return { ok: false, error: String(error?.message || error) };
  } finally {
    if (first) { _snipping = false; _extensionAsks.notifications.resume(); }
    console.log(`[snip] ${mode} over in ${Math.round(performance.now() - began)} ms`);
  }
}

// The screen recorder (recording.cjs; linux/programs/atmos-record does the recording): Settings → Desktop → Recording's
// size, bitrate and limit (recording.conf in Atmos's folder), and `record` in the launcher. Super+Shift+R is the compositor's.
let _recording = null;
function _recorder() {
  _recording ??= createRecording({ file: path.join(app.getPath('userData'), 'recording.conf'), run: _runProgram });
  return _recording;
}
_page.handle('recording:get', [ROLE.desktop], async () => {
  return { ok: true, ..._recorder().get(), ...(await _recorder().status()) };
});
_page.handle('recording:set', [ROLE.desktop], (_event, change) => {
  try { return { ok: true, ..._recorder().set({ size: change?.size, bitrate: change?.bitrate, limit: change?.limit }) }; }
  catch (error) { return { ok: false, error: error.message }; }
});
_page.handle('recording:toggle', [ROLE.desktop, ROLE.shell], () => {
  return _recorder().toggle();
});
// A recording running is shown on the taskbar (taskbar-tray.js): its time and size, a click stops it. Followed from
// atmos-record's run folder, whoever started it (Super+Shift+R, the launcher, a terminal).
let _recordingWatch = null;
function _recordingState() {
  _recordingWatch ??= watchRecording(path.join(process.env.XDG_RUNTIME_DIR || '/tmp', 'atmos-record'), state => {
    const shown = { recording: state.recording, started: state.started ?? null, bytes: state.bytes ?? null };
    for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.shell])) contents.send('recording:changed', shown);
  });
  const state = _recordingWatch.state();
  return { recording: state.recording, started: state.started ?? null, bytes: state.bytes ?? null };
}
_page.handle('recording:state', [ROLE.desktop, ROLE.shell], () => _recordingState());
app.whenReady().then(() => _recordingState());
_page.handle('snip:run', [ROLE.desktop], (event, mode) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win ? _takeScreenshot(win, ['region', 'window', 'screen'].includes(mode) ? mode : 'region') : { ok: false };
});
// The picture itself, for Atmos's viewer (Open): only one of the last few taken.
_page.handle('snip:image', [ROLE.desktop, ROLE.shell], (_event, id) => {
  const file = _screenshots.get(Number(id));
  try { return file ? fs.readFileSync(file) : null; } catch { return null; }
});

// ── Devices (system/devices/devices-main.cjs) ───────────────────────────────
// The screen's scale, the pointer, the keyboard, sound, Wi-Fi, Bluetooth, power and brightness.
const _devices = createDevicesMain({
  electron: { app }, page: _page, ROLE, runProgram: _runProgram, hyprMonitors: _hyprMonitors,
  runInTerminal: line => _runInTerminal(line), onScale: () => { void _shell?.relayout().then(_windowLook.tellWorkArea); },
});
const { display: _display } = _devices;

// ── This computer (system/computer/computer-main.cjs) ────────────────────────
// About this PC, its drives, the default apps, and Arch's updates.
createComputerMain({
  electron: { app }, page: _page, ROLE, runProgram: _runProgram, answer: _devices.answer,
  appCatalog: () => _appCatalog(), openInFiles: where => _filesMain.openFromApp(where), runInTerminal: line => _runInTerminal(line),
});

// ── Appearance (system/appearance/appearance-main.cjs) ────────────────────────────────────
// The windows' blur, shadow, corners and edge light, the window grid, the fonts, and other apps' light or dark.
const { windowLook: _windowLook, appLook: _appLook, fontDefaults: _fontDefaults, readFonts: _readFonts } = createAppearanceMain({
  electron: { app, systemPreferences }, page: _page, roles: _roles, ROLE, runProgram: _runProgram, hyprEval: _hyprEval, display: _display,
  shell: () => _shell, shellMode: () => _shellMode, windows: () => _windows, panelWindows: () => _panelWindows,
  shellCache: _shellCache, settingsWindow: _SETTINGS_WINDOW,
});

// The taskbar's own settings ({ autohide }): read from display.conf
// in the session.
_page.handle('display:taskbar', [ROLE.desktop, ROLE.shell], async () => {
  try { return createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).taskbar(); } catch { return { autohide: false }; }
});
// The shell's windows on or off (Settings → Desktop): taken up as Atmos next starts.
_page.handle('display:set-shell-windows', [ROLE.desktop], async (_event, on) => {
  // On again: a try again too, if they gave way this login (shell-guard.cjs).
  if (on === true) _shellGuard.clear();
  try { return { ok: true, running: _shellMode, ...createDisplayScale({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') }).setShellWindows(on === true) }; } catch (error) { return { ok: false, error: error.message }; }
});
_page.handle('display:set-autohide', [ROLE.desktop], async (_event, on) => {
  _shell?.setAutohide(on === true);
  try { const done = { ok: true, ...(await _display().setAutohide(on === true)) }; _windowLook.autohideSaved(done.autohide); return done; } catch (error) { return { ok: false, error: error.message }; }
});
// Notifications on or off, and their sound (Settings → Desktop; extension-preferences.cjs). Off, their show() returns false.
_page.handle('notifications:state', [ROLE.desktop], () => ({ enabled: _extensionPreferences?.notificationsEnabled() !== false, sound: _extensionPreferences?.notificationSound() === true }));
_page.handle('notifications:set-sound', [ROLE.desktop], (_event, on) => ({ ok: true, sound: _extensionPreferences.setNotificationSound(on === true) }));
_page.handle('notifications:set-enabled', [ROLE.desktop], (_event, on) => ({ ok: true, enabled: _extensionPreferences.setNotificationsEnabled(on === true) }));

// ── Every window put right (rev/restack) ─────────────────────────────────────
// rev/restack: every Atmos window put right, so a stuck window state never
// needs a log-out. Hyprland's part first (maximised windows
// Atmos's way, covering windows set again, edges and Alt+Tab's keys let
// go: hyprland.lua atmosShell.rescue), then the shell's windows placed
// again with the desktop window, panel windows back on the screen, the
// kept space and work area told again, and the window you're in raised
// (on top, and taking the clicks). Resolves what was done, in words.
async function _restackWindows() {
  if (!_shell) return 'Nothing to put right: the taskbar isn\u2019t a window of its own.';
  _switcher.cancel();
  await _hyprEval(hyprLua.rescue()).catch(() => null);
  await _shell.rescue();
  _windowLook.tellKeptSpace();
  const moved = _panelWindows?.rescue((rect, area) => fitOnScreen(rect, area)) ?? 0;
  const active = _windows?.active();
  if (active) await _hyprEval(`${hyprLua.focusWindow(active)}; ${hyprLua.raiseWindow(active)}`).catch(() => null);
  return moved ? `Atmos\u2019s windows put right (${moved} back on the screen).` : 'Atmos\u2019s windows put right.';
}
_page.handle('shell:restack', [ROLE.desktop], () => _restackWindows());

// Order Windows (the launcher's `order`, and `order undo`): system/shell/order-windows.cjs.
const _order = createOrder({ hyprEval: _hyprEval });
_page.handle('shell:order-windows', [ROLE.desktop], (_event, undo) => (undo === true ? _order.undo() : _order.order()));

// ── Web hardening ─────────────────────────────────────────────────────────────
// The Atmos window's page is always atmos-app://local/: it never navigates
// away. Links and window.open() to the web from it and from extension frames
// open in the user's browser (or in Atmos Browser, when the user turned that
// on); everything else is refused. Browser permissions (location,
// notifications, camera...) are granted only to the Atmos page and frame
// origins, and only those some active extension declares in extension.json
// "permissions.browser".
//
// The one exception is the web engine an extension brings (web-seat.cjs): web
// pages in <webview>s that only its layer in the Atmos page attaches, in
// sessions of their own (never Atmos's), under its policy instead of this one.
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

/** Atmos's page again, the browser's pages closing first, as Chrome closes a tab (the engine's closePages). */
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
// extension frames and the system's own dialogs follow it (appearance.js sends it whenever the theme changes). With it, the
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

// Web pages: none of Atmos's own. The engine is an extension's (Atmos Browser's), plugged in as Atmos starts
// (web-seat.cjs), with what it needs of Atmos here. Once in, every shell.openExternal in the main process (Core's and
// main.cjs) gives it the link first, when the user asked for that.
const _web = createWebSeat({ requireCore: name => require(path.join(__dirname, name)), options: {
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
  // Set as Wallpaper on a page's image, and what its see-through parts become in a video (wallpaper-main.cjs).
  setWallpaper: _wallpaper.fromPage, wallpaperBackground: _wallpaper.background,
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
} });

// Nothing here checks spelling, yet Chromium downloads a dictionary from Google on a profile's first start: off in every session.
// Switched off alone comes too late (the download is queued as the session is made): no languages cancels it.
app.on('session-created', made => { made.setSpellCheckerLanguages([]); made.setSpellCheckerEnabled(false); });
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
  // answered by its engine).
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
// unanswered could hand over the first device found. As the web engine does
// for its sessions. Once, on the default session.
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

// ── App lifecycle ─────────────────────────────────────────────────────────────
/**
 * Without ~/.config/user-dirs.dirs (a bare Arch: xdg-user-dirs isn't there), Electron answers your home itself for
 * "downloads", whether or not ~/Downloads exists: the browser's downloads landed loose in it. ~/Downloads, unless that
 * file says where (home itself too: that's a choice).
 */
function _settleDownloads() {
  const home = app.getPath('home');
  if (path.resolve(app.getPath('downloads')) !== path.resolve(home)) return;
  let text = '';
  try { text = fs.readFileSync(path.join(app.getPath('appData'), 'user-dirs.dirs'), 'utf8'); } catch { /* none */ }
  if (!/^\s*XDG_DOWNLOAD_DIR\s*=/m.test(text)) app.setPath('downloads', path.join(home, 'Downloads'));
}

/**
 * ~/Downloads, on a first start only (deleted later, it stays deleted): Files' sidebar shows it once it's there.
 * Not xdg-user-dirs, which makes eight. Downloads set to go elsewhere: left alone.
 */
function _makeDownloads() {
  const folder = path.join(app.getPath('home'), 'Downloads');
  if (path.resolve(app.getPath('downloads')) !== folder) return;
  try { fs.mkdirSync(folder); } catch (error) {
    if (error.code !== 'EEXIST') console.warn('[main] could not make Downloads:', error.message);
  }
}

/**
 * Whether this user data has been used before (an Atmos that bundled its
 * extensions is being upgraded), as opposed to a first start.
 */
function _usedBefore(userData) {
  return ['Local Storage', 'extension-preferences.json', 'extension-approvals.json', 'window-state.json']
    .some(name => fs.existsSync(path.join(userData, name)));
}


// A second start hands its developer folders to the running Atmos (extension-developer.cjs).
const _startFolders = { plugins: _developerFolders('plugins'), services: _developerFolders('services') };
const hasInstanceLock = app.requestSingleInstanceLock({ developerFolders: _startFolders });
if (!hasInstanceLock) {
  // Said where it was started (npm start's terminal): the running Atmos does the rest.
  const count = _startFolders.plugins.length + _startFolders.services.length;
  console.log(count
    ? `Atmos is already running: it asks you there to load ${count === 1 ? 'that folder' : `those ${count} folders`} for this session.`
    : 'Atmos is already running (one per profile): brought to the front.');
}
// Atmos is the desktop, not a program on another one: without its session (linux/programs/atmos-run) it says so and goes.
const _starts = hasInstanceLock && process.env.ATMOS_SESSION === '1';
if (hasInstanceLock && !_starts) {
  console.error('Atmos is a desktop: choose it at the login screen. (From its source: npm start, inside Atmos or a nested compositor.)');
  app.whenReady().then(() => {
    dialog.showErrorBox('Atmos is a desktop', 'It isn\u2019t a program to open on another desktop. Install it (atmos.you), log out, and choose Atmos at the login screen.');
    app.exit(1);
  });
}
if (_starts) app.whenReady().then(() => _filesMain.start());
// ~/Applications' programs no longer get launcher entries made for them (7 Dec: apps register with their own desktop
// entries, the Linux way). Removes the ones 2.0.9 made: only atmos-program-*.desktop carrying Atmos's mark, and their icons.
if (_starts) app.whenReady().then(() => setTimeout(async () => {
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
}, _filesMain.startDelayMs + 4000));
if (!hasInstanceLock) app.quit();
app.on('second-instance', (_event, _argv, _cwd, additionalData) => {
  const win = _desktopWindow();
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  const folders = additionalData?.developerFolders;
  if (folders && typeof folders === 'object') void _devFolders.offer(folders).catch(error => console.warn('[extensions] developer folders:', error.message));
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

if (_starts) app.whenReady().then(async () => {
  if (!(await _cookiesReadable())) return;
  // Whether this profile was used before, read before any window opens (a
  // window's page makes Chromium create "Local Storage" at once, which made
  // every first start look like an upgrade: 0.19.4–0.20.1).
  const usedBefore = _usedBefore(app.getPath('userData'));
  _settleDownloads();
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
  // Upgrading from an Atmos that bundled every extension: what came with it
  // is installed from the packages that come with this one, at once, so
  // nothing disappears (settings and data are kept by id). A first start
  // asks nothing and opens nothing (until 25 Dec Settings opened on a choice of
  // extensions; one left unmade, setupPending, counts as a first start).
  // With packages of its own (a personal build) that happens here, offline;
  // otherwise they are downloaded once the window is up (below) and applied
  // at the next restart.
  const upgrading = !_manager.setupDone() && !_manager.setupPending() && usedBefore;
  if (!_manager.setupDone() && !upgrading) {
    _manager.finishSetup('first start');
    _makeDownloads();
  }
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
  for (const entry of removedNow) _extensionAsks.folderGrants().forgetAll(`${entry.kind}:${entry.id}`);
  const trustStart = Date.now();
  // What was running as official before there was one rule for every extension keeps running.
  const adopted = _trust.adoptOnce(_catalog);
  if (adopted) console.log(`[extensions] ${adopted} installed extension${adopted === 1 ? '' : 's'} signed with Atmos's key approved as they are, once`);
  // An update that failed to start last time falls back to the version it replaced.
  _trust.assessAll(_catalog, { refuse: entry => _manager.failedUpdate(entry) });
  _resolveDependencyState();
  _extensionData.cleanUpRemoved();
  console.log(`[main] checked extension integrity in ${Date.now() - trustStart}ms`);
  const extensions = createExtensionHost({
    app, BrowserWindow, ipcMain, dialog, shell, protocol, safeStorage, webContents, authorizeInvoke: _described.authorizeInvoke, appVersion: app.getVersion(),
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
  const browser = activePlugins.find(entry => _isWebExtension(`plugin:${entry.id}`));
  if (browser) _web.plug(browser.path);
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
  _wallpaper.registerProtocol();
  _filesMain.registerProtocol();
  _registerAtmosExtProtocol();
  await _extensionData.clearRemovedStorage();
  _installBrowserPermissions([...activePlugins, ...activeServices]);
  await _readFonts();
  // Atmos Browser's sessions are set up when its first page attaches
  // (its engine's), so there are none without it.
  _updatePending = await _checkHyprlandLua().catch(() => null);
  _lock.tellPaused();
  if (_updatePending) console.warn(`[shell] ${_updatePending.package ? 'install the new package' : 'log out'} to finish updating: ${_updatePending.why}; Atmos keeps to its own window until then`);
  _shellMode = _readShellMode();
  // The last start was ended while starting them: not this time.
  if (_shellMode && !_shellGuard.starting()) { _shellMode = false; _shellFellBack = _shellGuard.reason(); }
  if (_shellFellBack) console.warn(`[shell] the taskbar is in Atmos's window this login: ${_shellFellBack}`);
  createWindow();
  _startWindowModel();
  _startShell();
  if (_backgroundExtensions().length) _startBackgroundHost();
  _appNotifications.start();
  _started = true;
  _devFolders.watchAll();
  // Developer folders kept from Settings, loaded again.
  void _devFolders.restore().catch(error => console.warn('[extensions] developer folders:', error.message));
  // Handed over by a second start before this one had started: offered now.
  _devFolders.offerQueued();
  // Check the sources soon after start and twice a day. Extensions only
  // download when Install or Update is pressed; a newer Atmos downloads by
  // itself with "Update Atmos automatically" (atmos-update.cjs). Hourly, a
  // reminder for an Atmos update left waiting two days.
  if (upgrading && !_seedSources().length) void _installs.downloadForUpgrade();
  setTimeout(() => void _installs.checkForUpdates(), 5000);
  setInterval(() => {
    if (!_installs.lastUpdateCheck() || Date.now() - _installs.lastUpdateCheck() > 12 * 60 * 60 * 1000) void _installs.checkForUpdates();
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
