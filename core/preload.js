/**
 * preload.js
 * Runs in the renderer process with Node.js access.
 * Exposes the narrow Core and extension bridges via contextBridge.
 */
console.log('[preload] loading...');
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// ── Context bridge ────────────────────────────────────────────────────────────

// Atmos's own saved state is the main process's (shell-state.cjs). It is read
// once as the page starts, synchronously: js/boot/theme.js peeks at it
// before the first paint and persist.js takes the same copy, so the
// (possibly large) blob crosses only once.
let _bootShellState = null;

/** A button's place in its window as plain numbers ({ x, y, width, height }), or null. */
const plainRect = box => (box && typeof box === 'object'
  ? { x: Number(box.x), y: Number(box.y), width: Number(box.width), height: Number(box.height) }
  : null);

// The window list's icons, sent once each by id (main.js _forPages): kept here and put back on each window.
const windowIcons = new Map();
let windowIconsRead = null;
function windowsDressed(sent) {
  if (!sent || !Array.isArray(sent.list)) return null;
  if (windowIcons.size > 1000) windowIcons.clear();
  for (const [id, icon] of Object.entries(sent.icons || {})) windowIcons.set(id, icon);
  return sent.list.map(({ iconId, ...window }) => (iconId === undefined ? window : { ...window, icon: windowIcons.get(iconId) }));
}
function windowIconsPrimed() {
  windowIconsRead ??= ipcRenderer.invoke('windows:list').then(windowsDressed, () => null).finally(() => { windowIconsRead = null; });
  return windowIconsRead;
}

contextBridge.exposeInMainWorld('atmosCore', {
  // Every window Hyprland manages (windows.cjs), in the Atmos session on
  // Hyprland; null elsewhere. For the shell's taskbar and Alt+Tab.
  windows: {
    list: async () => windowsDressed(await ipcRenderer.invoke('windows:list')),
    // The taskbar (shell windows only): a native window's entry clicked.
    click: address => ipcRenderer.invoke('windows:click', String(address)),
    // The taskbar: an app's window asked to close (a middle click on its entry).
    close: address => ipcRenderer.invoke('windows:close', String(address)),
    onChange: callback => {
      const listener = async (_event, sent) => {
        // Icons sent before this page started: the whole set read (each change meanwhile waits on the same read, in order).
        if (Array.isArray(sent?.list) && sent.list.some(window => window.iconId !== undefined && !windowIcons.has(window.iconId) && !(window.iconId in (sent.icons || {})))) {
          await windowIconsPrimed();
        }
        callback(windowsDressed(sent));
      };
      ipcRenderer.on('windows:changed', listener);
      return () => ipcRenderer.removeListener('windows:changed', listener);
    },
  },
  // The user's own wallpaper's source (wallpaper-source.cjs): the file chosen
  // (its path, read here: the page can't), the next image or video in its
  // folder, a video played from its place, and whether anyone can see it.
  wallpaper: {
    remember: file => {
      let filePath = null;
      try { filePath = file ? webUtils.getPathForFile(file) || null : null; } catch { filePath = null; }
      return ipcRenderer.invoke('wallpaper:remember', filePath);
    },
    choose: () => ipcRenderer.invoke('wallpaper:choose'),
    next: () => ipcRenderer.invoke('wallpaper:next'),
    // A video chosen: played from its own place (the main process serves it); { url, name, type } or { error }.
    useVideo: file => {
      let filePath = null;
      try { filePath = file ? webUtils.getPathForFile(file) || null : null; } catch { filePath = null; }
      return ipcRenderer.invoke('wallpaper:video', filePath);
    },
    // The video wallpaper remembered (as Atmos starts): { url, name, type }, or null.
    currentVideo: () => ipcRenderer.invoke('wallpaper:current-video'),
    // Set as Wallpaper from elsewhere (Files, Atmos Browser): what the main
    // process read or remembered, to show (as rev/wallpaper next's); and
    // the answer, null once it shows, else what went wrong.
    onApply: callback => {
      const listener = (_event, id, reply) => callback(id, reply);
      ipcRenderer.on('wallpaper:apply', listener);
      return () => ipcRenderer.removeListener('wallpaper:apply', listener);
    },
    applied: (id, error) => ipcRenderer.invoke('wallpaper:applied', id, error ?? null),
    // Whether anyone can see the wallpaper ({ visible, why }); and each change (a video waits while nobody can).
    visibility: () => ipcRenderer.invoke('wallpaper:visibility'),
    onVisibility: callback => {
      const listener = (_event, value) => callback(value);
      ipcRenderer.on('wallpaper:visibility', listener);
      return () => ipcRenderer.removeListener('wallpaper:visibility', listener);
    },
  },
  // The installed apps (desktop-entries.cjs), Linux only: the command bar lists and starts them.
  apps: {
    list: () => ipcRenderer.invoke('apps:list'),
    launch: id => ipcRenderer.invoke('apps:launch', String(id)),
  },
  // Between Atmos's page windows for extension frames (frame-relay.cjs,
  // js/core/frame-relay.js): a request to the window holding its target,
  // and this window's replies to requests for what it holds.
  frameRelay: {
    request: (kind, caller, target, payload = null) => ipcRenderer.invoke('frames:relay', { kind: String(kind), caller: String(caller), target: String(target), payload }),
    onRequest: callback => {
      const listener = (_event, message) => callback(message);
      ipcRenderer.on('frames:relay', listener);
      return () => ipcRenderer.removeListener('frames:relay', listener);
    },
    reply: (id, ok, value = null) => ipcRenderer.send('frames:relay-reply', ok
      ? { id: Number(id), ok: true, result: value }
      : { id: Number(id), ok: false, error: String(value ?? 'failed').slice(0, 300) }),
    // The desktop window: the extensions whose boot frames the background window holds (4c).
    elsewhere: () => ipcRenderer.invoke('frames:elsewhere'),
    // Telling the other windows (a hub's value, an extension's state or event); and hearing it.
    push: (topic, payload = null) => ipcRenderer.send('frames:push', { topic: String(topic), payload }),
    onPush: callback => {
      const listener = (_event, message) => callback(message?.topic, message?.payload);
      ipcRenderer.on('frames:push', listener);
      return () => ipcRenderer.removeListener('frames:push', listener);
    },
  },
  // One of Atmos's own keys pressed in a panel's or the shell's window: the desktop window acts on it (window-keys.js).
  atmosShortcut: (id, code = null) => ipcRenderer.send('shell:shortcut', String(id), code === null ? null : String(code)),
  // rev/restack: every Atmos window put right (main.js shell:restack). Resolves what was done, in words.
  restackWindows: () => ipcRenderer.invoke('shell:restack'),
  // The launcher's `order` (main.js shell:order-windows): { ok, text }.
  orderWindows: undo => ipcRenderer.invoke('shell:order-windows', undo === true),
  // rev/intro: a preview of the shutdown animation (js/shell/intro.js), which comes back.
  playIntro: () => ipcRenderer.invoke('shell:intro'),
  // Its own child windows (surface-window.js; the sidebar's, Settings'): the
  // name the main process allows each by this run (the desktop window only).
  surfaceWindow: {
    name: kind => { try { return ipcRenderer.sendSync('surface-window:name', String(kind)); } catch { return null; } },
    // Its window's buttons, and bringing it forward when opened again (Settings'): minimise, maximise, close, focus.
    control: (kind, action) => ipcRenderer.invoke('surface-window:control', String(kind), String(action)),
    // Its maximise button's snap layouts (step 8): the pointer resting on it (the button's place in the window), or gone (null).
    snapLayouts: (kind, button) => ipcRenderer.invoke('surface-window:snap-layouts', String(kind), plainRect(button)),
    // One of them maximised or snapped (Settings'): its corners square, or round again; `maximised`: filling the work area.
    onSquare: callback => {
      const listener = (_event, kind, square, maximised) => callback(String(kind), square === true, maximised === true);
      ipcRenderer.on('surface-window:square', listener);
      return () => ipcRenderer.removeListener('surface-window:square', listener);
    },
  },
  // Panels as windows of their own (step 5): the desktop opens them; a panel's window has its title bar.
  panelWindow: {
    list: () => ipcRenderer.invoke('panel-window:list'),
    // The list again, as a sandboxed extension starts or stops while Atmos runs: [panel id].
    onChanged: callback => {
      const listener = (_event, ids) => callback(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []);
      ipcRenderer.on('panel-window:changed', listener);
      return () => ipcRenderer.removeListener('panel-window:changed', listener);
    },
    open: (id, options = {}) => ipcRenderer.invoke('panel-window:open', String(id), { newTab: options?.newTab === true, path: typeof options?.path === 'string' ? options.path : null }),
    info: () => ipcRenderer.invoke('panel-window:info'),
    control: action => ipcRenderer.invoke('panel-window:control', String(action)),
    // Its maximise button's snap layouts (step 8): the pointer resting on it (the button's place in the window), or gone (null).
    snapLayouts: button => ipcRenderer.invoke('panel-window:snap-layouts', plainRect(button)),
    // Maximised or snapped (or fullscreen): its corners square, as Hyprland's (true), or round again (false); `maximised`: filling the work area.
    onSquare: callback => {
      const listener = (_event, square, maximised) => callback(square === true, maximised === true);
      ipcRenderer.on('panel-window:square', listener);
      return () => ipcRenderer.removeListener('panel-window:square', listener);
    },
    // Its mode: 'window' or 'fullscreen' (its title bar hidden).
    onChrome: callback => {
      const listener = (_event, chrome) => callback(chrome?.mode === 'fullscreen' ? 'fullscreen' : 'window');
      ipcRenderer.on('panel-window:chrome', listener);
      return () => ipcRenderer.removeListener('panel-window:chrome', listener);
    },
    onNewTab: callback => {
      const listener = () => callback();
      ipcRenderer.on('panel-window:new-tab', listener);
      return () => ipcRenderer.removeListener('panel-window:new-tab', listener);
    },
  },
  // An extension's settings, from its card: 'window' (a window for them alone), or 'here' (Settings shows them).
  openExtensionSettings: (kind, id) => ipcRenderer.invoke('extensions:open-settings', kind === 'service' ? 'service' : 'plugin', String(id)),
  // Why the shell's windows gave way to the taskbar in this window this login (shell-guard.cjs), or null.
  shellFellBack: () => ipcRenderer.invoke('shell:fell-back'),
  // After a crash: { desktop: the compositor's, or only Atmos's, closed: [names] } (once), or null; and opening them again.
  cameBack: () => ipcRenderer.invoke('session:came-back'),
  openAgain: () => ipcRenderer.invoke('session:open-again'),
  // An update waiting for a log-out: the rules Hyprland runs aren't this Atmos's (hyprland-lua-check.cjs). Why, or null.
  updatePending: () => ipcRenderer.invoke('session:update-pending'),
  installPackage: () => ipcRenderer.invoke('session:install-package'),
  // The command bar's window (js/shell/bar.js): away once a flash has been shown.
  commandBarWindow: {
    hide: () => ipcRenderer.invoke('bar:hide'),
    // It lost the keyboard in its first moments (Hyprland settling): taken back, once.
    refocus: () => ipcRenderer.invoke('bar:refocus'),
    // How tall its page draws: the window follows (each shell window is the size of what it draws).
    size: (height, standing, tall) => ipcRenderer.invoke('bar:size', Number(height), Number(standing), Number(tall) || 0),
  },
  // The snipping tool's overlay (js/shell/snip.js): the frozen frame to draw, then "drawn", then the choice (or none).
  snipOverlay: {
    onFrame: callback => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('snip:frame', listener);
      return () => ipcRenderer.removeListener('snip:frame', listener);
    },
    ready: () => ipcRenderer.invoke('snip:ready'),
    // Between snips, the picture just taken (js/shell/shot.js), or null: away. What its page says of it: 'card' (drawn, its size), 'view' or 'gone'.
    onShot: callback => {
      const listener = (_event, shot) => callback(shot);
      ipcRenderer.on('snip:shot', listener);
      return () => ipcRenderer.removeListener('snip:shot', listener);
    },
    shot: (id, what, width, height) => ipcRenderer.invoke('snip:shot', Number(id), String(what), Number(width) || 0, Number(height) || 0),
    // An extension's notification card (js/shell/notification.js) above the windows, or away.
    onNotification: callback => {
      const listener = (_event, message) => callback(message);
      ipcRenderer.on('snip:notification', listener);
      return () => ipcRenderer.removeListener('snip:notification', listener);
    },
    // What its page says of the card: 'card' (drawn, its size).
    notification: (id, what, width, height) => ipcRenderer.invoke('snip:notification', Number(id), String(what), Number(width) || 0, Number(height) || 0),
    image: id => ipcRenderer.invoke('snip:image', Number(id)),
    drawn: token => ipcRenderer.invoke('snip:drawn', Number(token)),
    pick: (token, rect) => ipcRenderer.invoke('snip:pick', Number(token), rect && typeof rect === 'object'
      ? { x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height) } : null),
  },
  // The Ctrl+Alt+Delete screen (js/shell/leave.js): its page listening, what was chosen ({ ok, error }), or none of it.
  leave: {
    ready: () => ipcRenderer.invoke('leave:ready'),
    choose: action => ipcRenderer.invoke('leave:choose', String(action)),
    // Closing: going, the keyboard given back; close: gone.
    closing: () => ipcRenderer.invoke('leave:closing'),
    close: () => ipcRenderer.invoke('leave:close'),
  },
  // A taskbar flyout (js/shell/flyout.js): the taskbar asks for one; its page says its size, or closes it.
  flyout: {
    open: request => ipcRenderer.invoke('flyout:open', request),
    size: (width, height) => ipcRenderer.invoke('flyout:size', { width: Number(width), height: Number(height) }),
    close: (focus = 'back') => ipcRenderer.invoke('flyout:close', focus === 'none' ? 'none' : 'back'),
    // It lost the keyboard as it opened (Hyprland settling): given it back, once.
    refocus: () => ipcRenderer.invoke('flyout:refocus'),
    // The snap layouts flyout (step 8): the pointer over it or not; a zone chosen for the window it's for.
    snapPointer: inside => ipcRenderer.invoke('flyout:snap-pointer', inside === true),
    snap: zone => ipcRenderer.invoke('flyout:snap', String(zone)),
  },
  // A slot's small panel (slot.html): how tall what it draws is.
  slotPopup: { size: height => ipcRenderer.invoke('slot-popup:size', Number(height)) },
  // atmos.nowPlaying (now-playing.cjs), for an extension with "nowPlaying": the main process checks it.
  nowPlaying: {
    ask: (kind, id, op, player, value) => ipcRenderer.invoke('extensions:now-playing', String(kind), String(id), String(op), player == null ? null : String(player), value == null ? null : Number(value)),
    onChange: callback => {
      const listener = (_event, players) => callback(players);
      ipcRenderer.on('now-playing', listener);
      return () => ipcRenderer.removeListener('now-playing', listener);
    },
  },
  // Text an extension copies just after you ran one of its commands (extension-bridge.js commandCopyAllowed).
  commandCopy: text => ipcRenderer.invoke('clipboard:command-copy', String(text)),
  // Clipboard history (Super+V; clipboard-history.cjs): the flyout's (js/shell/flyout.js) choices, Settings → Desktop's switch.
  clipboardHistory: {
    paste: id => ipcRenderer.invoke('clipboard:paste', String(id)),
    pin: (id, on) => ipcRenderer.invoke('clipboard:pin', String(id), on === true),
    remove: id => ipcRenderer.invoke('clipboard:remove', String(id)),
    clear: () => ipcRenderer.invoke('clipboard:clear'),
    setOn: on => ipcRenderer.invoke('clipboard:set-on', on === true),
    setForget: forget => ipcRenderer.invoke('clipboard:set-forget', String(forget)),
    state: () => ipcRenderer.invoke('clipboard:state'),
  },
  // The apps with windows of their own (panel-window-host.cjs; step 6), from
  // the taskbar: one running in the background shown again, quit, or what
  // closing its window does ('hide' | 'quit').
  appWindows: {
    show: id => ipcRenderer.invoke('app-window:show', String(id)),
    quit: id => ipcRenderer.invoke('app-window:quit', String(id)),
    setCloses: (id, value) => ipcRenderer.invoke('app-window:closes', String(id), value === 'hide' ? 'hide' : 'quit'),
  },
  // The desktop as a canvas (js/core/canvas-pan.js): a press on the bare desktop, still held, moves the apps' windows
  // with the pointer until it's let go (hyprland.lua atmosCanvas; the compositor's src/atmos/canvas.cpp).
  canvas: {
    grab: () => ipcRenderer.invoke('canvas:grab'),
    // The wheel on the bare desktop: down zooms out, up back in.
    zoom: steps => ipcRenderer.invoke('canvas:zoom', Number(steps) < 0 ? -1 : 1),
  },
  // The desktop's right-click menu (js/core/desktop-menu.js) and the taskbar's Show desktop strip: 'available', 'fit'
  // (every window in view), 'show-desktop'. False where it isn't the session, or the word isn't one of them.
  desktopDo: word => ipcRenderer.invoke('desktop:do', String(word)),
  // Alt+Tab's window (js/shell/switcher.js): the entry clicked.
  switcher: {
    pick: index => ipcRenderer.invoke('switcher:pick', Number(index)),
    cancel: () => ipcRenderer.invoke('switcher:cancel'),
    step: back => ipcRenderer.invoke('switcher:step', back === true),
    // A tile middle-clicked: that window (or panel) closed, as the taskbar's middle click does.
    close: index => ipcRenderer.invoke('switcher:close', Number(index)),
    // Alt+` in Atmos's window, with the shell's windows: Alt+Tab's switcher held (back: Shift), and let go (Alt up).
    hold: back => ipcRenderer.invoke('switcher:hold', back === true),
    release: () => ipcRenderer.invoke('switcher:release'),
    size: (width, height) => ipcRenderer.invoke('switcher:size', { width: Number(width), height: Number(height) }),
  },
  // Between the desktop window and the shell's windows (shell-windows.cjs):
  // what each may tell the other, passed on by the main process.
  shellLink: {
    send: (topic, payload = null) => ipcRenderer.send('shell:send', String(topic), payload),
    onMessage: callback => {
      const listener = (_event, topic, payload) => callback(topic, payload);
      ipcRenderer.on('shell:message', listener);
      return () => ipcRenderer.removeListener('shell:message', listener);
    },
    // A shell window as it starts: what the desktop last said.
    state: () => ipcRenderer.invoke('shell:state'),
  },
  // The shell's taskbar window: the pointer at its edge (auto-hide), a popover's height; your order of
  // the apps (taskbar-apps.cjs: by their keys, 'panel:<id>' or 'class:<class>').
  taskbar: {
    place: patch => ipcRenderer.invoke('taskbar:place', patch && typeof patch === 'object' ? { ...patch } : {}),
    arrange: order => ipcRenderer.invoke('taskbar:arrange', Array.isArray(order) ? order.map(String) : []),
    // Another program's windows under a taskbar key asked to close (its menu's Close window / Close all windows).
    closeWindows: key => ipcRenderer.invoke('taskbar:close-windows', String(key)),
    // The slots by its right end (taskbar-slots.cjs): the ones drawn, in order (changes: shellLink's 'slots'); their
    // order and places after a drag; all there are, and one turned on or off (Settings); what an extension's shows.
    slots: () => ipcRenderer.invoke('taskbar:slots'),
    clickSlot: key => ipcRenderer.invoke('taskbar:slot-click', String(key)),
    onSlotClick: fn => { ipcRenderer.on('taskbar:slot-clicked', (_event, key) => fn(key)); },
    arrangeSlots: (keys, places) => ipcRenderer.invoke('taskbar:arrange-slots', Array.isArray(keys) ? keys.map(String) : [],
      places && typeof places === 'object' ? Object.fromEntries(Object.entries(places).map(([key, side]) => [key, String(side)])) : {}),
    turnSlot: (key, on) => ipcRenderer.invoke('taskbar:slot-turn', String(key), on === true),
    saySlot: (kind, id, value) => ipcRenderer.invoke('taskbar:slot-say', String(kind), String(id),
      value && typeof value === 'object' ? { text: value.text, sub: value.sub, title: value.title, image: typeof value.image === 'string' ? value.image : null, dim: value.dim === true } : null),
    // The shutdown animation (js/shell/intro.js): its preview over, or its shutdown reached the splash; how it ran.
    introDone: stats => ipcRenderer.invoke('taskbar:intro-done', stats && typeof stats === 'object' ? { frames: Number(stats.frames), slowest: Number(stats.slowest), slow: Number(stats.slow) } : null),
    introAtSplash: stats => ipcRenderer.invoke('taskbar:intro-at-splash', stats && typeof stats === 'object' ? { frames: Number(stats.frames), slowest: Number(stats.slowest), slow: Number(stats.slow) } : null),
  },
  shellState: {
    /** The saved blob for the first paint: { raw, revision }; kept for load(). */
    peek: () => (_bootShellState ??= ipcRenderer.sendSync('shell-state:load')),
    /** The saved blob as persist.js loads it: { raw, revision }. */
    load: () => {
      const state = _bootShellState ?? ipcRenderer.sendSync('shell-state:load');
      _bootShellState = null;
      return state;
    },
    save: raw => ipcRenderer.send('shell-state:save', String(raw)),
    /** As the page unloads: on disk before it goes. */
    saveSync: raw => ipcRenderer.sendSync('shell-state:save-sync', String(raw)) === true,
  },
  getAppVersion:    ()                   => ipcRenderer.invoke('app:version'),
  listPlugins:      ()                   => ipcRenderer.invoke('plugins:list'),
  listServices:     ()                   => ipcRenderer.invoke('services:list'),
  setExtensionEnabled: (kind, id, enabled) => ipcRenderer.invoke('extensions:set-enabled', kind, id, enabled),
  restartAtmos:     ()                   => ipcRenderer.invoke('extensions:restart'),
  approveExtension: (kind, id, fingerprint) => ipcRenderer.invoke('extensions:approve', kind, id, fingerprint),
  revokeExtensionApproval: (kind, id)     => ipcRenderer.invoke('extensions:revoke', kind, id),
  // A developer folder standing in for a plugin: main.js asks
  // for the folder and the confirmation itself (only an id goes from here).
  chooseStandIn:    id                   => ipcRenderer.invoke('extensions:choose-stand-in', id),
  clearStandIn:     id                   => ipcRenderer.invoke('extensions:clear-stand-in', id),
  // Location is off until the person presses Detect (location-gate.cjs).
  allowLocationDetect: ()                => ipcRenderer.invoke('location:allow-detect'),
  reloadAtmos:         ()                 => ipcRenderer.send('atmos:reload'),
  // The power commands, in the Atmos session on Linux only (power.cjs).
  power:               action             => ipcRenderer.invoke('power:run', String(action)),
  powerScreen:         ()                 => ipcRenderer.invoke('power:screen'), // the Ctrl+Alt+Delete screen
  // The fonts installed (system-fonts.cjs): Appearance's font picker.
  systemFonts: () => ipcRenderer.invoke('fonts:system'),
  // The sound (sound.cjs), in the Atmos session on Linux: the launcher's rev/volume and rev/output.
  tray: {
    volume:      ()      => ipcRenderer.invoke('tray:volume'),
    setVolume:   percent => ipcRenderer.invoke('tray:set-volume', Number(percent)),
    toggleMute:  ()      => ipcRenderer.invoke('tray:toggle-mute'),
    // The outputs (speakers, headphones…), and one chosen: { outputs, volume } after, or null.
    outputs:     ()      => ipcRenderer.invoke('tray:outputs'),
    setOutput:   (sink, port = null) => ipcRenderer.invoke('tray:set-output', { sink: String(sink), port: port == null ? null : String(port) }),
  },
  // Settings → Appearance → Scale (display-scale.cjs), in the Atmos session on Hyprland.
  display: {
    get: ()      => ipcRenderer.invoke('display:get'),
    set: percent => ipcRenderer.invoke('display:set', Number(percent)),
    // The taskbar hiding itself (display.conf; Hyprland's kept space).
    setAutohide: on  => ipcRenderer.invoke('display:set-autohide', on === true),
    taskbar:     ()  => ipcRenderer.invoke('display:taskbar'),
    // Edge light (Settings → Desktop → Glass): windows' edges catch the pointer's light (the same).
    setWindowGrid: points => ipcRenderer.invoke('display:set-window-grid', Number(points)),
    setEdgeLight: on => ipcRenderer.invoke('display:set-edge-light', on === true),
    // Edge light's style: one of its presets, by id (edge-light-presets.cjs).
    setEdgeLightStyle: id => ipcRenderer.invoke('display:set-edge-light-style', String(id)),
    // The taskbar (and later the command bar and Alt+Tab) as windows of their own; from the next start.
    setShellWindows: on => ipcRenderer.invoke('display:set-shell-windows', on === true),
  },
  // Settings → Appearance → Cursor (cursor-theme.cjs), in the Atmos session on Hyprland: the themes, and one chosen.
  cursor: {
    get: ()     => ipcRenderer.invoke('cursor:get'),
    set: choice => ipcRenderer.invoke('cursor:set', { theme: choice?.theme === undefined ? undefined : String(choice.theme), size: choice?.size === undefined ? undefined : Number(choice.size) }),
  },
  // Settings → Keyboard & Mouse (keyboard-layout.cjs), in the Atmos session on Hyprland: the layouts, and one chosen.
  keyboard: {
    get: ()     => ipcRenderer.invoke('keyboard:get'),
    set: choice => ipcRenderer.invoke('keyboard:set', { layout: String(choice?.layout ?? ''), variant: String(choice?.variant ?? '') }),
  },
  // Settings → System (system-settings.cjs), in the Atmos session: Wi-Fi, Bluetooth, power, brightness, microphones.
  system: {
    wifi: {
      get: () => ipcRenderer.invoke('system:wifi:get'),
      setOn: on => ipcRenderer.invoke('system:wifi:set-on', on === true),
      scan: () => ipcRenderer.invoke('system:wifi:scan'),
      connect: (ssid, password) => ipcRenderer.invoke('system:wifi:connect', { ssid: String(ssid ?? ''), password: String(password ?? '') }),
      disconnect: () => ipcRenderer.invoke('system:wifi:disconnect'),
      forget: ssid => ipcRenderer.invoke('system:wifi:forget', { ssid: String(ssid ?? '') }),
    },
    bluetooth: {
      get: () => ipcRenderer.invoke('system:bluetooth:get'),
      setOn: on => ipcRenderer.invoke('system:bluetooth:set-on', on === true),
      setUp: () => ipcRenderer.invoke('system:bluetooth:set-up'),
      scan: () => ipcRenderer.invoke('system:bluetooth:scan'),
      act: (address, action) => ipcRenderer.invoke('system:bluetooth:act', { address: String(address ?? ''), action: String(action ?? '') }),
    },
    power: {
      get: () => ipcRenderer.invoke('system:power:get'),
      setProfile: name => ipcRenderer.invoke('system:power:set-profile', String(name ?? '')),
    },
    brightness: {
      get: () => ipcRenderer.invoke('system:brightness:get'),
      set: percent => ipcRenderer.invoke('system:brightness:set', Number(percent)),
    },
    about: { get: () => ipcRenderer.invoke('system:about:get') },
    updates: {
      get: () => ipcRenderer.invoke('system:updates:get'),
      check: () => ipcRenderer.invoke('system:updates:check'),
      run: () => ipcRenderer.invoke('system:updates:run'),
    },
    storage: {
      get: () => ipcRenderer.invoke('system:storage:get'),
      open: target => ipcRenderer.invoke('system:storage:open', String(target ?? '')),
    },
    defaults: {
      get: () => ipcRenderer.invoke('system:defaults:get'),
      set: (group, app) => ipcRenderer.invoke('system:defaults:set', { group: String(group ?? ''), app: String(app ?? '') }),
    },
    speakers: {
      get: () => ipcRenderer.invoke('system:speakers:get'),
      choose: sink => ipcRenderer.invoke('system:speakers:choose', String(sink ?? '')),
      setVolume: percent => ipcRenderer.invoke('system:speakers:set-volume', Number(percent)),
      toggleMute: () => ipcRenderer.invoke('system:speakers:toggle-mute'),
    },
    mic: {
      get: () => ipcRenderer.invoke('system:mic:get'),
      choose: source => ipcRenderer.invoke('system:mic:choose', String(source ?? '')),
      setVolume: percent => ipcRenderer.invoke('system:mic:set-volume', Number(percent)),
      toggleMute: () => ipcRenderer.invoke('system:mic:toggle-mute'),
    },
  },
  // Settings → Keyboard & Mouse (mouse-settings.cjs), in the Atmos session on Hyprland: as it is, and a change.
  mouse: {
    get: ()      => ipcRenderer.invoke('mouse:get'),
    set: changes => {
      const sent = {};
      for (const key of ['speed', 'scroll']) if (changes?.[key] !== undefined) sent[key] = Number(changes[key]);
      for (const key of ['accel', 'natural', 'leftHanded', 'touchpadNatural', 'touchpadTap']) if (changes?.[key] !== undefined) sent[key] = changes[key] === true;
      return ipcRenderer.invoke('mouse:set', sent);
    },
  },
  // The snipping tool (snip.cjs), in the Atmos session on Linux: rev/screenshot, and what was taken.
  // The screen recorder (Settings → Desktop → Recording, `record` in the launcher), in the Atmos session.
  recording: {
    get:    ()     => ipcRenderer.invoke('recording:get'),
    set:    change => ipcRenderer.invoke('recording:set', { size: change?.size === undefined ? undefined : String(change.size), bitrate: change?.bitrate === undefined ? undefined : String(change.bitrate), limit: change?.limit === undefined ? undefined : String(change.limit) }),
    toggle: ()     => ipcRenderer.invoke('recording:toggle'),
    // { recording, started (ms), bytes }: now, and as it changes (every 2 s while one runs).
    state:  ()     => ipcRenderer.invoke('recording:state'),
    onChange: callback => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('recording:changed', listener);
      return () => ipcRenderer.removeListener('recording:changed', listener);
    },
  },
  snip: {
    run:     mode     => ipcRenderer.invoke('snip:run', String(mode || 'region')),
    image:   id       => ipcRenderer.invoke('snip:image', Number(id)),
    onDone:  callback => {
      const listener = (_event, shot) => callback(shot);
      ipcRenderer.on('snip:done', listener);
      return () => ipcRenderer.removeListener('snip:done', listener);
    },
    onError: callback => {
      const listener = (_event, message) => callback(String(message));
      ipcRenderer.on('snip:error', listener);
      return () => ipcRenderer.removeListener('snip:error', listener);
    },
  },
  // Atmos Files (core/system/files; its file service: files-host.cjs), on Linux
  // only; the main process answers only Files' own window. Each call
  // resolves its value or rejects with an Error carrying the main
  // process's code (EACCES, EEXIST…).
  files: (() => {
    const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args).then(reply => {
      if (reply?.ok) return reply.value;
      throw Object.assign(new Error(String(reply?.code || 'EFAIL')), { code: String(reply?.code || 'EFAIL') });
    });
    const on = (channel, map) => callback => {
      const listener = (_event, ...args) => callback(...map(...args));
      ipcRenderer.on(channel, listener);
      return () => ipcRenderer.removeListener(channel, listener);
    };
    return {
      places: () => call('files:places'),
      // A removable drive ejected (unmounted and powered off) by its mount point; the places changed (a drive came or went).
      eject: where => call('files:eject', String(where)),
      // A drive unmounted by its mount point (a stick stays powered); the places changed.
      unmount: where => call('files:unmount', String(where)),
      // A drive the sidebar offers mounted (udisks, as you), by its device (/dev/sdb1): { path } where it's mounted.
      mount: device => call('files:mount', String(device)),
      onPlacesChanged: on('files:places-changed', () => []),
      list: (request, where) => call('files:list', Number(request), where),
      cancelList: request => call('files:list-cancel', Number(request)),
      infos: (dir, names) => call('files:infos', dir, names),
      open: where => call('files:open', where),
      viewerFirst: where => call('files:viewer-first', where),
      // A new Terminal tab in a folder (its menu, or / typed as the path).
      terminal: where => call('files:terminal', where),
      media: where => call('files:media', where),
      mediaKeep: tokens => call('files:media-keep', Array.isArray(tokens) ? tokens.map(String) : []),
      mediaRelease: except => call('files:media-release', Array.isArray(except) ? except.map(String) : []),
      fullscreen: on => call('files:fullscreen', on === true),
      thumbs: (tab, where, names) => call('files:thumbs', String(tab), where, Array.isArray(names) ? names : []),
      releaseThumbs: tab => call('files:thumbs-release', String(tab)),
      folderInfo: where => call('files:folder-info', where),
      audioInfo: where => call('files:audio-info', where),
      audioCover: (where, played = false) => call('files:audio-cover', where, played),
      audioShape: where => call('files:audio-shape', where),
      readText: where => call('files:read-text', where),
      history: where => call('files:history', where),
      historyAt: (where, id) => call('files:history-at', where, String(id)),
      writeText: (where, text, options = {}) => call('files:write-text', where, String(text), options),
      appsFor: where => call('files:apps-for', where),
      openWith: (where, id) => call('files:open-with', where, String(id)),
      wallpaper: where => call('files:wallpaper', where),
      mkdir: (parent, name) => call('files:mkdir', parent, String(name)),
      mkfile: (parent, name) => call('files:mkfile', parent, String(name)),
      rename: (where, name) => call('files:rename', where, String(name)),
      trash: paths => call('files:trash', paths),
      trashList: () => call('files:trash-list'),
      // The Applications place: the installed apps [{ id, name, generic, icon }], and one started ({ ok } or { ok: false, error }).
      apps: () => call('files:apps'),
      launchApp: id => call('files:launch-app', String(id)),
      // An app's details ({ id, name, generic, file, exec, steam }).
      appInfo: id => call('files:app-info', String(id)),
      // The tools (files-tools.cjs): convert with a preset, zip, extract; their progress; stopping the one running.
      convert: (paths, id, size = null) => call('files:convert', Array.isArray(paths) ? paths : [], String(id), size === null ? null : String(size)),
      compress: paths => call('files:compress', Array.isArray(paths) ? paths : []),
      extract: where => call('files:extract', where),
      cancelTool: () => call('files:tool-cancel'),
      onToolProgress: on('files:tool-progress', progress => [progress && typeof progress === 'object' ? progress : {}]),
      // Wine: whether it's installed; a Windows program run with it (its dialog's button).
      wine: () => call('files:wine'),
      runWithWine: where => call('files:run-wine', where),
      // Move to… / Copy to…: a folder chosen in Files' picker ({ title, acceptLabel, from }), or null.
      chooseFolder: ask => call('files:choose-folder', { title: String(ask?.title || ''), acceptLabel: String(ask?.acceptLabel || ''), from: typeof ask?.from === 'string' ? ask.from : null }),
      restore: items => call('files:restore', items),
      erase: items => call('files:erase', Array.isArray(items) ? items : []),
      emptyTrash: () => call('files:empty-trash'),
      // A drive's clean-up (files-clean.cjs): { space, items, folders }, and one of its items cleared: { failed } or { terminal }.
      cleanLook: where => call('files:clean-look', where),
      clean: (where, id) => call('files:clean', where, String(id)),
      plan: (sources, destination, mode) => call('files:plan', sources, destination, mode === 'move' ? 'move' : 'copy'),
      paste: (plan, answers) => call('files:paste', String(plan), answers),
      // Drag and drop: { items: [{ path, id }] } or { uris: [...] }, into a folder (or null: the Trash).
      dropSources: (what, destination) => call('files:drop-sources', what, destination ?? null),
      dropPlan: (id, mode) => call('files:drop-plan', String(id), mode === 'move' ? 'move' : 'copy'),
      dropTrash: id => call('files:drop-trash', String(id)),
      // A drag out to other apps as the system's file drag (Files' items { path, id }, checked): resolves when it ends.
      dragOut: items => call('files:drag-out', { items: Array.isArray(items) ? items : [] }),
      // Copy and Cut on the system's clipboard (Files' items { path, id }, checked): whether other apps got them too.
      clipOut: (items, mode) => call('files:clip-out', Array.isArray(items) ? items : [], mode === 'cut' ? 'cut' : 'copy'),
      // The clipboard's files: { ours } (Files' own copy), { uris, mode } (another app's) or null; and emptied after its cut.
      clipIn: () => call('files:clip-in'),
      clipDone: () => call('files:clip-done'),
      // The paths of files dropped in from another app (a DataTransfer's File objects), where the drag carried no URIs.
      droppedPaths: list => [...(list || [])].map(file => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } }).filter(Boolean),
      device: where => call('files:device', where),
      // Search by name under a folder: { id }; batches and its end come as events.
      searchStart: (tab, ask) => call('files:search-start', String(tab), ask),
      searchCancel: id => call('files:search-cancel', String(id)),
      cancel: () => call('files:cancel'),
      undo: () => call('files:undo'),
      watch: (tab, where) => call('files:watch', String(tab), where),
      unwatch: tab => call('files:unwatch', String(tab)),
      bookmark: (where, label = '') => call('files:bookmark', where, String(label)),
      unbookmark: where => call('files:unbookmark', where),
      renameBookmark: (where, label) => call('files:rename-bookmark', where, String(label)),
      moveBookmark: (where, step) => call('files:move-bookmark', where, step < 0 ? -1 : 1),
      prefs: () => call('files:prefs'),
      setPrefs: change => call('files:set-prefs', change),
      copyText: text => call('files:copy-text', String(text)),
      takePending: () => call('files:take-pending'),
      // Files' picker window (the file chooser): what it's asked (with its nonce), and what was chosen for that request
      // (its nonce; { paths, folder, name, filter }, or null: cancelled).
      pickRequest: () => call('files:pick-request'),
      pickAnswer: (nonce, chosen) => call('files:pick-answer', String(nonce ?? ''), chosen === null ? null : {
        paths: Array.isArray(chosen?.paths) ? chosen.paths.slice(0, 4096) : [],
        folder: chosen?.folder ?? null, name: typeof chosen?.name === 'string' ? chosen.name : null,
        filter: Number.isInteger(chosen?.filter) ? chosen.filter : null,
      }),
      // Settings' switch (the desktop window).
      // "Open folders from other apps" (files-handler.cjs): { on, available, isDefault, previous, error? }.
      handler: () => ipcRenderer.invoke('files:handler'),
      setHandler: on => ipcRenderer.invoke('files:set-handler', on === true),
      // The file chooser: Atmos Files for every app's Open and Save dialogs (files-chooser.cjs).
      chooser: () => ipcRenderer.invoke('files:chooser'),
      setChooser: on => ipcRenderer.invoke('files:set-chooser', on === true),
      // "Index my files" (files-index.cjs): the switch and its options (on the drive's page), its status and its progress.
      setIndex: change => call('files:set-index', {
        ...(typeof change?.on === 'boolean' ? { on: change.on } : {}),
        ...(typeof change?.includeRepos === 'boolean' ? { includeRepos: change.includeRepos } : {}),
        ...(typeof change?.fts === 'boolean' ? { fts: change.fts } : {}),
        ...(typeof change?.hidden === 'boolean' ? { hidden: change.hidden } : {}),
      }),
      indexStatus: () => call('files:index-status'),
      indexOpen: (id, how) => call('files:index-open', Number(id), { show: how?.show === true }),
      // Fast search (Files' search box, the command bar's rev/find): { items, dropped, matched, capped, problems, ms } or { stale }.
      indexSearch: (query, options) => call('files:index-search', String(query), { limit: Number(options?.limit) || null, order: options?.order ? { key: String(options.order.key), descending: options.order.descending === true } : null }),
      indexFolderTotals: where => call('files:index-folder-totals', where),
      onIndexProgress: on('files:index-progress', status => [status && typeof status === 'object' ? status : {}]),
      onChunk: on('files:chunk', (request, entries) => [Number(request), Array.isArray(entries) ? entries : []]),
      // A listing's end, after its last chunk (files:list's reply may come before them).
      onListed: on('files:listed', request => [Number(request)]),
      onChanged: on('files:changed', (tab, change) => [String(tab), change || {}]),
      onProgress: on('files:progress', (plan, progress) => [String(plan), progress || {}]),
      onPending: on('files:pending', () => []),
      onSearchBatch: on('files:search-batch', (tab, id, items, progress) => [String(tab), String(id), Array.isArray(items) ? items : [], progress || {}]),
      onSearchDone: on('files:search-done', (tab, id, summary) => [String(tab), String(id), summary || {}]),
      onThumb: on('files:thumb', (tab, where, name, url, program) => [String(tab), where, name, typeof url === 'string' ? url : null,
        // A program's own name and version (files-programs.cjs), as text.
        program ? { name: typeof program.name === 'string' ? program.name.slice(0, 80) : null, version: typeof program.version === 'string' ? program.version.slice(0, 40) : null } : null]),
    };
  })(),
  // The terminal panel (terminal-panel.js; its shells: terminal-host.cjs).
  terminal: {
    open:   size                => ipcRenderer.invoke('terminal:open', { cols: Number(size?.cols) || 80, rows: Number(size?.rows) || 24, from: Number(size?.from) }),
    write:  (id, data)          => ipcRenderer.send('terminal:write', Number(id), String(data)),
    ack:    (id, count)         => ipcRenderer.send('terminal:ack', Number(id), Number(count)),
    resize: (id, cols, rows)    => ipcRenderer.send('terminal:resize', Number(id), Number(cols), Number(rows)),
    close:  id                  => ipcRenderer.send('terminal:close', Number(id)),
    focus:  focused             => ipcRenderer.send('terminal:focus', focused === true),
    copy:   text                => ipcRenderer.send('terminal:copy', String(text)),
    asks:   asks                => ipcRenderer.send('terminal:asks', asks === true),
    // Files dropped on it (a DataTransfer's File objects): their paths.
    droppedPaths: list          => [...(list || [])].map(file => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } }).filter(Boolean),
    paste:  ()                  => ipcRenderer.invoke('terminal:paste'),
    locate: (id, printed)       => ipcRenderer.invoke('terminal:locate', Number(id), Array.isArray(printed) ? printed.map(String) : []),
    show:   where               => ipcRenderer.send('terminal:show', String(where)),
    onData: callback => {
      const listener = (_event, id, data) => callback(id, data);
      ipcRenderer.on('terminal:data', listener);
      return () => ipcRenderer.removeListener('terminal:data', listener);
    },
    onNewTab: callback => { ipcRenderer.on('terminal:new-tab', () => callback()); },
    onExit: callback => {
      const listener = (_event, id, code) => callback(id, code);
      ipcRenderer.on('terminal:exit', listener);
      return () => ipcRenderer.removeListener('terminal:exit', listener);
    },
  },
  // A line from the `atmos` command (linux/programs/atmos): run as the command bar runs what's typed, then answered.
  onCli: callback => {
    const listener = (_event, id, text) => callback(String(id), String(text));
    ipcRenderer.on('atmos:cli', listener);
    return () => ipcRenderer.removeListener('atmos:cli', listener);
  },
  cliReply: (id, ok, text) => ipcRenderer.invoke('cli:reply', String(id), ok === true, String(text ?? '')),
  // Super tapped alone, in the Atmos session on Linux (session-control.cjs): the command bar.
  onLauncher: callback => {
    const listener = () => callback();
    ipcRenderer.on('atmos:launcher', listener);
    return () => ipcRenderer.removeListener('atmos:launcher', listener);
  },
  setColorScheme:      (scheme, workspace) => ipcRenderer.send('appearance:color-scheme', scheme === 'light' ? 'light' : 'dark', String(workspace ?? '')),
  // The lock screen's look (system/lock/lock-look.js): { ink, surface, workspace, tint, negative, font,
  // corners, still? (a JPEG's bytes, or null) }; true once kept.
  lockLook:         look                 => ipcRenderer.invoke('lock:look', look),
  // A framed extension's invoke(), made by Core's bridge on its behalf:
  // `stamp.caller` ("plugin:<id>") is who asked, which the main process
  // checks against what the target shares ("exports.ipc"); `stamp.frame`
  // the frame, which frameClosed() says went (a handler's
  // event.callerFrame). The page's own code never invokes a main.cjs handler.
  invokeExtensionAs: (stamp, kind, id, name, ...args) => ipcRenderer.invoke(`atmos-extension:${kind}:${id}:${name}`,
    stamp && typeof stamp === 'object' ? { caller: String(stamp.caller), frame: String(stamp.frame) } : String(stamp), ...args),
  frameClosed: frame => ipcRenderer.send('extensions:frame-closed', String(frame)),
  showExtensionNotification: (kind, id, options) => ipcRenderer.invoke('extensions:notify', kind, id, options),
  // Settings → Desktop: whether extensions' notifications show (on by default).
  notifications: {
    state: () => ipcRenderer.invoke('notifications:state'),
    setEnabled: on => ipcRenderer.invoke('notifications:set-enabled', on === true),
  },
  notificationListening: (kind, id, listening) => ipcRenderer.send('extensions:notification-listening', kind, id, listening === true),
  clickExtensionNotification: id => ipcRenderer.invoke('extensions:notification-click', id),
  openExtensionLink: (kind, id, url, info) => ipcRenderer.invoke('extensions:open-link', kind, id, url, info),
  // atmos.files.save (SDK 1.10): Atmos's save dialog for a frame, then its bytes for the file chosen.
  saveExtensionFile: (kind, id, options, info) => ipcRenderer.invoke('extensions:save-file', kind, id, options, info),
  writeExtensionFile: (kind, id, token, bytes) => ipcRenderer.invoke('extensions:write-file', kind, id, token, bytes),
  openExtensionFile: (kind, id, options, info) => ipcRenderer.invoke('extensions:open-file', kind, id, options, info),
  extensionFolders: (kind, id, op, args, info) => ipcRenderer.invoke('extensions:folders', kind, id, op, args, info),
  // { x, y, ago }: the Atmos window's last mouse-button press (Location's Detect).
  lastClick: () => ipcRenderer.invoke('atmos:last-click'),
  // A framed extension's atmos.fetch(), made by the main process on its
  // behalf (stamped with `caller`, like invokeExtensionAs).
  extensionFetch: (caller, requestId, request) => ipcRenderer.invoke('extensions:fetch', String(caller), String(requestId), request),
  abortExtensionFetch: (caller, requestId) => ipcRenderer.send('extensions:fetch-abort', String(caller), String(requestId)),
  // A developer folder changed (--dev-extension): { kind, id, restart, extension }.
  onDeveloperChange: callback => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('extensions:developer-changed', listener);
    return () => ipcRenderer.removeListener('extensions:developer-changed', listener);
  },
  // Sandboxed extensions approved while Atmos runs, loading now: [description].
  onExtensionsLoaded: callback => {
    const listener = (_event, list) => callback(list);
    ipcRenderer.on('extensions:loaded', listener);
    return () => ipcRenderer.removeListener('extensions:loaded', listener);
  },
  // Sandboxed extensions whose approval was just removed, stopping now: ["kind:id"].
  onExtensionsStopped: callback => {
    const listener = (_event, refs, info) => callback(refs, { reason: info?.reason === 'removed' ? 'removed' : 'approval' });
    ipcRenderer.on('extensions:stopped', listener);
    return () => ipcRenderer.removeListener('extensions:stopped', listener);
  },
  onExtensionNotification: callback => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('extensions:notification', listener);
    return () => ipcRenderer.removeListener('extensions:notification', listener);
  },
  onExtensionNotificationClick: callback => {
    const listener = (_event, kind, id, tag) => callback(kind, id, tag);
    ipcRenderer.on('extensions:notification-click', listener);
    return () => ipcRenderer.removeListener('extensions:notification-click', listener);
  },
  onExtensionNotificationFocusPanel: callback => {
    const listener = (_event, kind, id) => callback(kind, id);
    ipcRenderer.on('extensions:notification-focus-panel', listener);
    return () => ipcRenderer.removeListener('extensions:notification-focus-panel', listener);
  },
  // Web pages: the engine an extension brings (web-seat.cjs), its side in
  // this page and its side in the main process. Pages are addressed by their contents' id.
  web: {
    command:           (id, name, ...args) => ipcRenderer.invoke('web:do', id, name, ...args),
    downloads:         ()                  => ipcRenderer.invoke('web:downloads'),
    download:          (id, action)        => ipcRenderer.invoke('web:download-do', id, action),
    respondPermission: (id, answer)        => ipcRenderer.invoke('web:permission-respond', id, answer),
    respondExternal:   (id, allow)         => ipcRenderer.invoke('web:external-respond', id, allow),
    siteSettings:      ()                  => ipcRenderer.invoke('web:site-settings'),
    setSiteSetting:    (origin, name, value) => ipcRenderer.invoke('web:site-setting', origin, name, value),
    options:           ()                  => ipcRenderer.invoke('web:options'),
    setOptions:        patch               => ipcRenderer.invoke('web:set-options', patch),
    clearData:         what                => ipcRenderer.invoke('web:clear-data', what),
    adblock:           ()                  => ipcRenderer.invoke('web:adblock'),
    adblockUpdate:     ()                  => ipcRenderer.invoke('web:adblock-update'),
    listenForLinks:    ref                 => ipcRenderer.invoke('web:link-listener', ref),
    openExternal:      url                 => ipcRenderer.invoke('web:open-external', url),
    onEvent: callback => {
      const listener = (_event, id, type, payload) => callback(id, type, payload);
      ipcRenderer.on('web:event', listener);
      return () => ipcRenderer.removeListener('web:event', listener);
    },
  },
  // Each extension's atmos.state, one file each (extension-state.cjs).
  extensionState: {
    loadAll:  ()               => ipcRenderer.invoke('extension-state:load-all'),
    save:     (kind, id, data) => ipcRenderer.invoke('extension-state:save', kind, id, data),
    saveSync: (kind, id, data) => ipcRenderer.sendSync('extension-state:save-sync', kind, id, data),
  },
  // The extension manager (Settings → Extensions).
  extensionManager: {
    status:        ()                      => ipcRenderer.invoke('extensions:manager-status'),
    checkForUpdates: ()                    => ipcRenderer.invoke('extensions:check-updates'),
    install:       (kind, id)              => ipcRenderer.invoke('extensions:install', kind, id),
    remove:        (kind, id, options)     => ipcRenderer.invoke('extensions:remove', kind, id, options),
    cancel:        (kind, id)              => ipcRenderer.invoke('extensions:cancel', kind, id),
    // A banner, icon or screenshot (store.cjs) as a data: address, or null.
    media:         (kind, id, role, n)     => ipcRenderer.invoke('extensions:media', kind, id, role, n),
    givenFolders:  (kind, id)              => ipcRenderer.invoke('extensions:given-folders', kind, id),
    forgetGivenFolder: (kind, id, folder)  => ipcRenderer.invoke('extensions:forget-given-folder', kind, id, folder),
    addSource:     location                => ipcRenderer.invoke('extensions:add-source', location),
    removeSource:  location                => ipcRenderer.invoke('extensions:remove-source', location),
    // Atmos asks which files or folder (the page never names a path); add-file
    // answers each file's outcome ({ results, missing }).
    addFromFile:   ()                      => ipcRenderer.invoke('extensions:add-file'),
    developFolder: ()                      => ipcRenderer.invoke('extensions:develop-folder'),
    takeDataCleanup: ()                    => ipcRenderer.invoke('extensions:take-data-cleanup'),
    frameFailed:   (kind, id, reason)      => ipcRenderer.invoke('extensions:frame-failed', kind, id, reason),
    upgradeDownloaded: ()                  => ipcRenderer.invoke('extensions:upgrade-is-downloaded'),
    openAtmosDownload: ()                  => ipcRenderer.invoke('extensions:open-atmos-download'),
    // Atmos updating itself: download (automatic updates off), install now
    // (Atmos quits and starts again), and the setting.
    downloadAtmosUpdate: ()                => ipcRenderer.invoke('extensions:atmos-update-download'),
    installAtmosUpdate: ()                 => ipcRenderer.invoke('extensions:atmos-update-install'),
    setAtmosAutoUpdate: on                 => ipcRenderer.invoke('extensions:atmos-update-auto', on === true),
    // Atmos asks for Settings → Extensions (a reminder about an update was clicked).
    onShowManager: callback => {
      const listener = () => callback();
      ipcRenderer.on('extensions:show-manager', listener);
      return () => ipcRenderer.removeListener('extensions:show-manager', listener);
    },
    onUpgradeDownloaded: callback => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('extensions:upgrade-downloaded', listener);
      return () => ipcRenderer.removeListener('extensions:upgrade-downloaded', listener);
    },
    onChange: callback => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('extensions:manager-changed', listener);
      return () => ipcRenderer.removeListener('extensions:manager-changed', listener);
    },
  },
});

contextBridge.exposeInMainWorld('atmos', {
  extensionOn: (kind, id, name, callback) => {
    const channel = `atmos-extension:${kind}:${id}:${name}`;
    const listener = (_event, ...args) => callback(...args);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});

console.log('[preload] Atmos bridges exposed successfully');
