# Atmos modularity map

11 October 2026. A design study, read-only: nothing here is built. Branch
`windows-shell` at `fc08f4e`. It answers "how much of Core has to be Core,
and how would the rest come out?"

Method: every file under `core/` (and the parts of `linux/` Core drives)
read for what it imports, what calls it, which IPC channels and preload
bridges it uses, and whether an extension can reach it today. Line counts
are `wc -l` of source files without tests (tests in brackets). `main.js`
line ranges are approximate.

## Summary

- Core is about 50,500 lines (without tests and vendored code). Six areas
  make up most of it:

  | Area | Lines |
  |---|---|
  | Extension platform | 11,700 |
  | Atmos Files | 6,800 |
  | Web policy | 6,500 |
  | `main.js` with preload, app and index | 6,100 |
  | Settings | 2,300 |
  | Command bar | 2,200 |

  The shell surfaces (taskbar, flyouts, switcher, snap, snip, shell host)
  are about 4,600 together.
- Most of what bothers you is the **shell surfaces and Settings**. They
  are Core's own pages with the whole preload bridge, and no extension can
  replace or add to them:
  - the taskbar, tray and flyouts;
  - Alt+Tab and Task View;
  - the command bar's UI;
  - the snipping tool's overlay;
  - every page of Settings except one section under Appearance.
- The **extension platform is further along than the shell**. The pattern
  of Core keeping the mediation and an official service supplying the
  part you see (5 October decision) already works for Now Playing and
  Location. It stops short in three places:
  1. Providers are picked by **hard-coded id** (`service:now-playing`,
     `service:location`), never by interface.
  2. The manifest's `provides` is validated but **does nothing**
     (`extension-host.cjs:260-266`), and the `contract` block is never
     read.
  3. Official `main.cjs` code runs **inside the main process**: `node`
     isn't enforced, and `electron`/`ipc` can be bypassed with
     `require('electron')`. So nothing privileged can leave Core without
     becoming exactly as trusted as Core.
- **The trust root is smaller than Core, but not small.** It is:
  - the process and window model;
  - the IPC gate;
  - the extension platform;
  - web policy;
  - the update flow;
  - Files' service;
  - the compositor control;
  - key routing;
  - screen capture;
  - the pty;
  - the consent pages of Settings.

  Everything you look at could be a provider. What they *see* (window
  titles, notification text, typed text, screen previews) is what makes
  them sensitive.
- **Recommended first steps:**
  1. Make `provides` real (a provider registry keyed by interface), with
     Now Playing and Location as its first users.
  2. Open the internal registries that are already safe (Settings pages,
     the desktop context menu, data-only themes).
  3. Build notifications as a standard D-Bus server in Core with the UI as
     a provider. It is the biggest missing feature and has a standard to
     follow.

  The shell surfaces come after the security review and an out-of-process
  extension host. Leave the Terminal, power, persistence and compositor
  control alone.

## 1. Inventory

Who calls what: D = desktop window (`index.html`), S = shell windows
(`shell.html`), P = panel windows (`panel.html`), B = background window
(`background.html`), M = main process.

"Outside Core today" means what an extension can do now, and through
which call.

### 1.1 Foundation

| Component | Where | Size | Depends on | Depended on by | Outside Core today |
|---|---|---|---|---|---|
| **Main-process wiring** | `main.js` (4,143), `preload.js` (528), `app.js` (153), `index.html` (1,253, of which about 1,170 are inline CSS) | 4 files, 6,077 | everything (61 requires) | everything | nothing |
| **Window roles and the IPC gate** | `window-roles.cjs`, `ipc-gate.cjs` (`gated()`); `main.js:474-482`, `1270-1282` | 2 files, 197 [tests 300+] | — | all 167 channels in `main.js` | nothing |
| **Frame relay** | `frame-relay.cjs` (342), `frame-relay.js` (56), `background.html`/`.js` | 4 files, 444 [tests 330] | window-roles | location, now-playing, wallpaper hubs; boot frames in B; Files' `open` kind | indirectly: it carries extensions' `call`, `state`, `event` |
| **Extension platform, main** | catalog, trust, signing, integrity, manager, permissions, dependencies, version, host, fetch, links, package, preferences, state, `atmos-ext-protocol`, `protocol-files`, `path-security`, `invoke-authorizer`, `app-navigation`, `source-fetch` | 20 files, 5,061 [tests 3,414] | Electron, `trusted-keys.json`, GitHub source | every extension | it *is* the outside-Core interface |
| **Extension platform, page** | `extension-frame-host.js` (2,028), `extension-bridge.js` (909), the registries (`boot-`, `surface-`, `renderer-capabilities`, `capabilities`), `system-services.js`, `lifecycle.js`, `events.js` | 11 files, 3,579 [tests 713] | preload, panel and sidebar registries, appearance | every frame | same |
| **SDK** | `core/js/sdk/` (1.9.0, `atmos-sdk.js` 1,426, typings, schema, `pack.cjs`, fake Atmos) | 12 files, 3,060 | — | every extension | published API |
| **Persistence** | `persist.js` (447), `shell-state.cjs`, `extension-state.cjs`; `main.js:1356-1384`, `1477-1496` | 3 files, 668 [134] | M stores | appearance, panels, sidebar, wallpaper, every `atmos.state` | `atmos.state.*`, its own namespace only |
| **Atmos update** | `atmos-update.cjs` (489), `update-retry.cjs`; `main.js:775-1020`, `4116-4139` | 2 files, 555 [662] | extension manager (signed index), network watch | Settings → Atmos | nothing |

### 1.2 Shell and windows (Linux session)

| Component | Where | Size | Depends on | Depended on by | Outside Core today |
|---|---|---|---|---|---|
| **Shell host, window model, Hyprland control** | `shell-host.cjs` (619), `shell-windows.cjs` (330), `windows.cjs`, `hypr.cjs` (the only Lua to Hyprland), `hypr-events.cjs`, `hyprland-lua-check.cjs`, `shell-guard.cjs`, `shell-link.js`, `surface-window(s)`; `main.js:2277-2762`, `3149-3265` | 12 files, 1,981 [654] | `hyprctl`, the event socket, `linux/hyprland.lua` (1,428, contract-versioned) | taskbar, switcher, flyouts, snap, sidebar and Settings windows, panel windows | nothing |
| **Taskbar and tray** | `taskbar.js`, `taskbar-panels.js`, `taskbar-tray.js` (297), `taskbar-model.js`, `taskbar-icons.js`, `open-panels.js`, `js/shell/taskbar.js` (228), `look.js`, `icons.js`; M: `session-tray.cjs` | 11 files with flyouts, 1,324 [258] | window model, panel registry, `tray.*`, `display.taskbar`, `shellLink` | command bar, Settings, shell link | **no** (`taskbar.js:15`: "nothing of an extension's can add to it"). Panels appear only as a side effect of being panels. The tray's Notifications slot is a placeholder (`taskbar-tray.js:220-225`) |
| **Flyouts** | `js/shell/flyout.js` (170): volume, calendar, windows, app, snap; kinds whitelisted in M (`shell-windows.cjs:294`) | (in the taskbar's count) | `tray.*`, `appWindows`, `windows.click` | taskbar | no |
| **Command bar** | `command-bar.js` (954), `command-list.js` (748), `command-bar-view.js`, `js/shell/bar.js`, `keyboard-grace.js`; M: `desktop-entries.cjs` (266) | 6 files, 2,226 [704] | 14 Core modules (files, terminal, settings, sidebar, panels, screenshot…), `apps.*`, `power`, `display` | app.js, shell link, the bridge (`commands.*`) | **commands only**: `contributes.commands` (≤ 30), `atmos.commands.handle/bar/field/open/refresh`. Built-ins can't be replaced (`ownCommand`); the bar itself can't be |
| **Alt+Tab and Task View** | `task-view.js` (416), `task-view.css`, `switcher.cjs`, `js/shell/switcher.js`; keys in `hyprland.lua:1353-1400` → `atmos-control switcher-*` | 4 files, 811 [91] | window model, panel registry, `web-layer` previews, `capturePanelPreview` | app.js, frame host | no |
| **Snap** | `hyprland.lua` `atmosSnap` (`:560-925`), `js/shell/snap.js`, `snap-layouts-hover.js`; M `hypr.snapWindow` | 2 files, 57, plus about 365 lines of Lua | Hyprland | panel and surface windows' maximise button | no |
| **Snipping tool** | `snip.cjs` (239: slurp, grim, wl-copy, hyprpicker), `snip-timeline.cjs`, `js/shell/snip.js`, `screenshot.js`; `main.js:2927-3071` | 4 files, 471 [241] | grim etc., toast | command bar, keys | **no**, by design (`snip.cjs:4`: no extension, frame or page can start a capture) |
| **Sidebar** | `sidebar-shell.js` (756), `sidebar-registry.js`, `sidebar-state.js`, `sidebar-document.js`, `sidebar-reserve.js` | 5 files, 1,092 [0] | appearance, panels, persist, settings, context menu | frame host, Settings, command bar | **widgets only**: `contributes.sidebar`, `surface.setMenu`. The sidebar itself and its dock: no |
| **Panels, layouts and panel windows** | `panel-registry.js` (475), `panel-layouts.js`, `panel-windows.js`, `panel-state.js`, `panel-drawer.js`, `panel-default.js`; M `panel-window-host.cjs` (380), `panel-geometry.cjs`; `js/panel/panel-window.js`, `panel.html` | 10 files, 1,851 [408] | appearance, persist, the frame host | about 10 modules | **panels only**: `contributes.panel` (drawer: official). The seven layouts and the window host: no |
| **Context menus** | `context-menu.js` (413), `context-menu-registry.js`, `menu-position.js`, css | 4 files, 510 [47] | shortcuts | app, frame host, sidebar, web layer | frames open their own (`atmos.contextMenu.open`); the desktop menu: **no** (`registerContextMenuItem` is used only by Wallpaper) |
| **Keys** | `keymap.mjs` (175), `shortcuts.js`, `window-keys.js`; `hyprland.lua:1181-1424` (49 binds); `atmos-control` | 3 files, 322 plus Lua [121] | Hyprland, control pipe | about 12 modules, `web-policy.cjs` | read-only `atmos.shortcuts.list()`; official boot frames may take up to 8 keys. No rebinding, no global hotkeys |
| **Control pipe** | `session-control.cjs` (122), `linux/atmos-control` (269); `main.js:368-406` | 2 files, 391 [128] | `$XDG_RUNTIME_DIR/atmos/control` (0600) | Hyprland binds, `atmos-lock`, the folder handler | no |
| **Power and session** | `power.cjs` (65); `linux/atmos-session`, `atmos-run`, `atmos-lock`, `hyprlock.conf` | 1 file, 65, plus scripts | systemctl, atmos-lock | command bar | no |

### 1.3 Look and feel

| Component | Where | Size | Depends on | Depended on by | Outside Core today |
|---|---|---|---|---|---|
| **Appearance, theme, glass, fonts** | `appearance.js` (816: three themes `:83-89`), `semantic-colors.js`, `boot/theme.js`, `font-list.js`, `font-picker.js`; M `system-fonts.cjs`, `cursor-theme.cjs`, `display-scale.cjs`, blur via `hypr.cjs` | 9 files, 1,601 [407] | persist, fc-list, `hyprctl`, gsettings, `display.conf` | 9 modules; every frame through `atmos.appearance` | **read-only** (`atmos.appearance.get/onChange`). No themes, no fonts from extensions |
| **Wallpaper** | `core/system/wallpaper/` (8 files, a system-tier "extension" imported into the page), `wallpaper-source.cjs`, `wallpaper-visibility.cjs`, `video-decode.cjs`; scheme `atmos-wallpaper:` | 11 files, 1,074 [170] | the surface, boot, capability and context-menu registries, IndexedDB | command bar, `atmos.wallpaper.*` | **set/restore/get** via `atmos.wallpaper.*` (`invokes service:wallpaper`). The engine: no |
| **Settings** | `settings-menu.js` (2,238), `settings-registry.js` | 2 files, 2,299 [**0 unit tests**] | 11 Core modules, the extension manager, `display`, `cursor`, `files` | app, command bar, sidebar | **one section under Appearance** (`contributes.settings`, category forced, `extension-frames.cjs:312`). No pages; nothing replaceable |
| **Toasts** | `toast.js` | 1 file, 63 | appearance | taskbar, screenshot, shell link | no SDK route |
| **Glass measurement** | `glass-measure.cjs` | 1 file, 127 | `hyprctl`, `nvidia-smi` | `atmos-control measure-glass` | no (a diagnostic) |

### 1.4 Media, location, system state

| Component | Where | Size | Depends on | Depended on by | Outside Core today |
|---|---|---|---|---|---|
| **Audio channels** (per-extension `<audio>`) | `core/system/audio/` (system tier), copies in B and P | 3 files, 188 | capability registry | `atmos.audio.*` | **use** via `invokes service:audio`; replace: no |
| **System volume and outputs** | `volume-watch.cjs` (`pactl subscribe`, wpctl), `session-tray.cjs`; volume keys straight to wpctl in Lua (`hyprland.lua:1191-1194`) | 2 files, about 200 | PipeWire tools | tray, flyout | no |
| **Media keys** | `media-keys.js` → `runExtensionCommand('service:now-playing', …)` | 1 file, 19 | the control pipe, Now Playing service by **id** | — | no |
| **Now Playing** | hub `now-playing.js` (242, Core), checks `now-playing-checks.mjs`; UI = `services/now-playing` (official) | 2 files, 431 [299] | relay (lives in B), bridge | widget, media keys | **yes**: any extension publishes (`atmos.nowPlaying.*`); the UI is already an extension (picked by id) |
| **Location** | hub `location-hub.js`, `location-client.js`, `location-legacy.js`, `location-gate.cjs`; service = `services/location` (official) | 4 files, 208 [159] | relay, browser permissions | readers via `atmos.location.*` | **yes**: the service is an extension (picked by id) |
| **Network** | `session-tray.cjs` (`nmcli`), `_watchNetwork` (`main.js:3294-3318`, `nmcli monitor`) | (inside the tray), about 60 | NetworkManager | tray tooltip, update retry | no. There is no network UI beyond a tooltip |
| **Notifications** | none; extensions' `atmos.notifications.show` (experimental) → Electron `Notification` → whatever daemon runs (`main.js:3391-3420`) | — | an external daemon (none installed by `install.sh`) | — | **no server**, no history, no centre |
| **Weather and portfolio greetings** | `linux/atmos-control weather` / `portfolio`: bash reads `extension-state/service-location.json` and Finance's `portfolio-summary.json` | inside the 269 | curl → open-meteo, Finance's file | terminal prompts | Core's CLI reads **two extensions' private files** |

### 1.5 Apps

| Component | Where | Size | Depends on | Depended on by | Outside Core today |
|---|---|---|---|---|---|
| **Atmos Files** | M: 16 `files-*.cjs` (host 769, thumbs 441, trash 320, transfer 300…); window: `files-panel.js`, `core/js/files/` (files-app 1,679, model, view, viewer…); `main.js:1985-2265` (46 channels) | 27 files, 6,770 [2,905] | gio, bwrap/prlimit/ffmpeg, cp, xdg-mime, utility process, relay `open` | command bar, Settings, folder handler, Audio Player (`opens`) | **receives** files (`opens`, official). Replace or extend: no |
| **Terminal** | `terminal-panel.js` (274), `terminal-model.js`; M `terminal-host.cjs` + `packages/terminal-pty` (node-pty) | 3 files, 466 [202] | node-pty, xterm (vendored) | command bar, panel windows | **no**, by design (`terminal-host.cjs:5`) |
| **Browser** | Core: `web-host.cjs` (1,856), `web-policy.cjs` (791), `web-layer.js` (503), `web-page-preload.cjs` (445), adblock (615 + 157 + lists), `web-settings.cjs`, `web-popup-frame.cjs`. UI: `plugins/browser` (official, built in) | 9 files, 6,513 [1,741] | sessions, utility process (adblock parser) | the Browser plugin, task view | **UI yes**: the Browser is an extension through `atmos.web.*` (official, `"web": true`). Policy: no, by design |
| **App launcher** | `desktop-entries.cjs`; `apps:list/launch` → Hyprland `launchApp` / `gtk-launch` | 1 file, 266 | `.desktop` files | command bar, taskbar | no |
| **Display and cursor settings** | `display-scale.cjs`, `cursor-theme.cjs` (above) | — | `hyprctl`, `display.conf` (read by `hyprland.lua`) | Settings | no |

### Found along the way

None of these is fixed here:

- **Every window gets the whole preload.** The taskbar, a panel window and
  the background window all receive the full `window.atmosCore` (Files,
  Terminal, extension manager, update…). Main refuses by role, so this is
  defence in depth rather than a hole, but it widens what a compromised
  shell page can try. (Map: `preload.js` has no role branching.)
- **`provides` is a no-op**, and `contract` blocks are never read.
- **`hub:audio` is a declared hub with no operations** (`frame-relay.cjs:31`).
- **No listener for `atmos:boot-complete`**, which the removed splash
  used to listen for (`app.js:151-153`).
- **Display channels build a fresh object on every call.** `main.js`
  creates a new `createDisplayScale` per call for three `display:*`
  channels (`3107`, `3112`, `3123`).
- **Some doc comments sit away from their code** (`main.js:1190`, `2276`,
  `3589`, `3728`).
- **The volume watch, network watch and control pipe live inside
  `createWindow`**, so they die and restart with the desktop window.
- **The SDK header says 1.4** (`atmos-sdk.js:2`); the version is 1.9.0.

## 2. Classification

The categories:

- **TRUST ROOT**: must stay in Core. Either it enforces a boundary for
  others, or replacing it would need power equal to Core's.
- **DEFAULT PROVIDER**: an implementation of a defined service. Core
  ships the default; another could replace it.
- **EXTENSION CANDIDATE**: could live outside Core entirely.

A component that mixes the kinds is split into its parts.

| Component (part) | Class | Why |
|---|---|---|
| Main-process wiring, preload, schemes | TRUST ROOT | It decides which process is which and registers every privileged scheme. |
| Window roles, IPC gate | TRUST ROOT | The only thing that tells callers apart; every channel's check rests on it. |
| Frame relay | TRUST ROOT | It enforces caller identity and payload shape across windows. |
| Extension platform (catalog, trust, signing, manager, permissions, authorizer, frame host, bridge, `atmos-ext:`) | TRUST ROOT | It is the enforcement point for every extension; a replaceable enforcer enforces nothing. |
| Consent UI: Settings → Extensions, approval prompts, update and keyring pages | TRUST ROOT | A replaceable page could show one thing and approve another. |
| Atmos update | TRUST ROOT | It verifies and installs the code that verifies everything else. |
| Persistence (`shell-state`, `extension-state`) | TRUST ROOT | Per-extension state isolation is a boundary. |
| Web policy (`web-host`, `web-policy`, page preload, sessions, downloads, permissions) | TRUST ROOT | The only barrier between web pages and Atmos; the Browser plugin may not loosen it, by design. |
| Ad blocker engine | TRUST ROOT (engine); lists as data | It injects into every page through Core's preload. Filter lists could come from a provider as data only. |
| Shell host, window model, `hypr.cjs`, `hyprland.lua` | TRUST ROOT | The only code that drives the compositor (`hyprctl eval`); window titles and focus of every app pass through it. |
| Key routing (keymap, `window-keys`, Hyprland binds) | TRUST ROOT | Whoever routes keys could read every key; extensions should get named hotkeys, never the stream. |
| Control pipe and its parser | TRUST ROOT | An input channel any same-user process can write; its parsing has to be Core's. |
| Screen capture (grim, `capturePanelPreview`) | TRUST ROOT | Screen contents are the most sensitive thing on the machine; capture is mediated, never delegated. |
| Pty host (`terminal-host.cjs`) | TRUST ROOT | Spawning a login shell is all of your power; no permission could make it narrower. |
| Atmos Files service (paths, Trash, transfer, journal, media tokens, thumbnail sandbox, hand-over and grants) | TRUST ROOT | It enforces the `opens` grants and the home-wide write rules; a replacement would need the same power (see the earlier answer on Files as an extension). |
| Power and session actions | TRUST ROOT | Small, and lock must be reliable; reboot or poweroff from an extension would be a prompt anyway. |
| Now Playing hub, Location hub and gate, audio channel routing, wallpaper hub | TRUST ROOT (mediation only) | They stamp who an extension is and route to exactly one extension (the 5 October rule: "what Core must mediate stays"). |
| App launcher (`desktop-entries`, `apps:launch`) | TRUST ROOT (launch); list served to providers | Launching runs code; the list is harmless to read. |
| Taskbar and tray | DEFAULT PROVIDER | Pure presentation over the window model, tray items and panels; the classic replaceable shell part. |
| Flyouts (volume, calendar, windows, app) | DEFAULT PROVIDER | They belong to the taskbar provider; each reads one service. |
| Command bar UI and its dispatch of extension commands | DEFAULT PROVIDER | A launcher is a view over command sources and the app list; Core's own commands stay Core's. |
| Alt+Tab and Task View | DEFAULT PROVIDER | A view over the window model; previews come from Core's capture, never taken by the provider. |
| Snipping tool overlay | DEFAULT PROVIDER | Selecting a region is UI; the capture stays Core's (the Screenshot portal's split). |
| Notifications (server, history) | TRUST ROOT, new | Any app can send to it and it holds message text; it belongs where storage is isolated. |
| Notifications (toasts, centre) | DEFAULT PROVIDER, new | Presentation only. |
| Toasts (`toast.js`) | DEFAULT PROVIDER | Folded into the notifications provider. |
| Now Playing UI | DEFAULT PROVIDER (already an extension) | Already `services/now-playing`; only its selection by id is missing. |
| Location service | DEFAULT PROVIDER (already an extension) | Already `services/location`; same. |
| Wallpaper engine | DEFAULT PROVIDER | It paints one surface; animated or "live" wallpaper engines are a common replacement. |
| Settings pages other than consent (Appearance, Display, Cursor, Sidebar, Panels, Hotkeys) | DEFAULT PROVIDER | Each is a form over a Core service; a provider may add to them or replace them. |
| Sidebar host and dock | DEFAULT PROVIDER (late) | A container for widgets; it is replaceable in principle but tightly woven (imports and is imported by 6 modules). |
| Panel layouts (the seven presets) | EXTENSION CANDIDATE (data) | A layout is geometry; it could be a data-only contribution. |
| Desktop context menu items | EXTENSION CANDIDATE | The registry exists (`registerContextMenuItem`); only the manifest route is missing. |
| Themes and colours | EXTENSION CANDIDATE (data) | Three hard-coded theme objects; a theme is a set of tokens, no code needed. |
| Fonts | EXTENSION CANDIDATE (data) | Already user-importable; a font pack is data. |
| Terminal UI (`terminal-panel.js`) | DEFAULT PROVIDER, but leave | It could sit on a Core pty service; native terminals already exist, so there's little gain. |
| Atmos Files window | DEFAULT PROVIDER | A view over the Files service; maps onto FileManager1 and the FileChooser portal. |
| Browser UI | DEFAULT PROVIDER (already an extension) | `plugins/browser` through `atmos.web.*`. |
| System volume and outputs UI | EXTENSION CANDIDATE | A view over a Core audio-device service. |
| System volume backend (PipeWire) | DEFAULT PROVIDER, don't abstract | One implementation forever (see §6). |
| Network UI | EXTENSION CANDIDATE | There's only a tooltip today; a Wi-Fi picker is a view over a network service. |
| Network backend (NetworkManager) | DEFAULT PROVIDER, don't abstract | Same as volume. |
| Weather and portfolio greetings in `atmos-control` | EXTENSION CANDIDATE | They belong to Location and Finance; Core's CLI reading their private files is backwards. |
| Glass measurement | EXTENSION CANDIDATE (or `scripts/`) | A developer diagnostic, not a product feature. |
| `location-legacy.js` | remove | Migration code from before 0.21. |

## 3. Seams

Each seam below is described the same way:

- **Interface:** an interface id with a version (`shell.taskbar@1`). An
  extension declares `"provides": ["shell.taskbar@1"]` (the key exists
  today and does nothing). Consumers ask for the interface, not for an
  extension id.
- **Standard:** whether it maps onto a freedesktop standard, or is
  Atmos's own.
- **Permission:** what a provider must declare, and what the approval
  prompt says.
- **Default:** what the first-party implementation would be, built on the
  same public API a third party would use.

"Sees" names what the provider can read. That is the real cost of
replacing it.

### 3.1 Shell surfaces

These need enablers E6 and E7 (§4).

**`shell.taskbar@1` (taskbar, tray, flyouts)**
- **Consumes:**
  - `windows.list()`, `windows.onChange(fn)`, `windows.activate(id)`,
    `windows.close(id)`, `windows.minimise(id)`; ids are opaque, never
    Hyprland addresses.
  - `apps.list()`, `apps.launch(appId)`.
  - `panels.list()`, `panels.show(id)`.
  - `tray.items()`, `tray.onChange(fn)`, `tray.activate(id, button)`.
  - `audio.devices.*` and `network.*` (below).
  - `notifications.count()`.
  - `shell.reserve({ edge, size })`: the strut, applied by Core.
  - `shell.flyout.open(kind, anchor)`.
- **Provides:** a surface (`shell` kind) Core places on an edge.
- **Standard:**
  - Tray items: **StatusNotifierItem** (`org.kde.StatusNotifierWatcher`),
    so native apps' tray icons appear. That's a gap today: Steam and
    Discord have no tray.
  - The window list: Atmos's own (Hyprland's model; the closest standard
    is wlr-foreign-toplevel, which Atmos doesn't need as a Wayland client).
- **Permission:** `shell.windows` ("sees the title of every window"),
  `shell.surface` (official at first; see §5).
- **Default:** today's `js/shell/taskbar.js` and `flyout.js`, rewritten
  against those calls instead of `window.atmosCore`.

**`shell.launcher@1` (command bar)**
- **Consumes:**
  - `commands.sources()` (Core's and extensions' commands, with
    suggestions); `commands.run(text)`, which Core parses and dispatches;
  - `apps.list()`.
- **Provides:**
  - a surface;
  - `open(text?)`, `close()`, which the Super tap and `rev/` keys call.
- **Standard:** none. Atmos's own (krunner and the Windows Start menu are
  each their own).
- **Permission:** `shell.launcher` ("sees what you type into the
  launcher"), `shell.surface`.
- **Default:** `command-bar-view.js` with `js/shell/bar.js`. The parsing in
  `command-list.js` and Core's command table stay in Core: the provider
  hands Core text and Core decides.

**`shell.switcher@1` (Alt+Tab, Task View)**
- **Consumes:**
  - `windows.list({ order: 'recent' })`;
  - `windows.preview(id)`: Core captures it and hands over a bitmap,
    under the same permission;
  - `windows.activate(id)`.
- **Provides:** `step(dir)`, `commit()`, `cancel()`, `taskView(open)`.
  Core still owns the Alt hold and the binds; it calls the provider.
- **Permission:** `shell.windows` and `shell.previews` ("sees a picture of
  every window": as sensitive as a screenshot).
- **Default:** `js/shell/switcher.js` and `task-view.js`.

**`shell.snip@1` (snipping overlay)**
- **Consumes:**
  - `capture.frame()`: Core grabs it with grim, and the overlay only
    receives it;
  - `capture.commit(rect | windowId | 'screen')`: Core crops, saves to
    `~/Pictures/Screenshots` and copies.
- **Standard:** **`org.freedesktop.portal.Screenshot`** has the same split
  (the app asks, the desktop captures). Atmos could *implement* that
  portal's backend later, so native apps' "take screenshot" uses Atmos's
  overlay.
- **Permission:** `capture.screen` (official only).
- **Default:** `js/shell/snip.js`.

**`shell.notifications@1` (new)**
- **Core side:**
  - a server on the session bus as **`org.freedesktop.Notifications`**
    (Notify, CloseNotification, GetCapabilities, GetServerInformation;
    signals NotificationClosed, ActionInvoked);
  - `atmos.notifications.show` from extensions routed into the same store;
  - a history with a cap, kept in the main process, never in a provider.
- **Provider consumes:** `notifications.list()`, `onAdded`, `onClosed`,
  `dismiss(id)`, `invoke(id, action)`, `dnd.get/set`.
- **Provides:** toasts and a centre (the tray's empty slot).
- **Permission:** `notifications.read` ("sees the text of every
  notification": one-time codes, message previews). Official only, at
  least at first.
- **Default:** a new official extension, `services/notifications`. Core's
  `toast.js` becomes the fallback when no provider runs.

### 3.2 Services behind today's extensions

These need enablers E1 and E2 only.

**`media.nowplaying.view@1` (the Now Playing UI)**
- **Interface:** already `sessions()`, `control()`, `onSessions`. What
  changes is that Core finds the provider by interface, not by the id
  `service:now-playing`, and media keys go to "the active
  `media.nowplaying.view` provider".
- **Standard:** **MPRIS** (`org.mpris.MediaPlayer2.*`) in two directions:
  - read native players (Spotify, mpv, Firefox) into the hub as sessions
    stamped `native:<bus name>`;
  - optionally publish Atmos's sessions as MPRIS players, so
    `playerctl` and other tools see them. (Whether Chromium's own MPRIS
    is already active in Atmos's windows is unverified.)
- **Permission:** unchanged (official `service:now-playing` today; becomes
  "provides `media.nowplaying.view`", official).
- **Default:** `services/now-playing`, unchanged.

**`location.source@1` (the location service)**
- **Interface:** `publish`, `takeEarlier`, `forgetEarlier` as today, found
  by interface.
- **Standard:** none needed. GeoClue exists, but it's an *input* a provider
  could use, not a seam.
- **Default:** `services/location`.

**`visual.wallpaper.engine@1`**
- **Consumes:** `surface.background()`, a full-screen frame behind
  everything on the workspace-background layer that exists today
  (`surface-registry.js`).
- **Provides:** `set(source)`, `get()`, `onChange` (the hub keeps setBy,
  previous and restore).
- **Standard:** **`org.freedesktop.portal.Wallpaper`** for the *setting*
  side: Atmos would implement the backend, so Flatpak apps' "set as
  wallpaper" lands in the hub. The engine side is Atmos's own.
- **Permission:** `surface.background` (any tier: it paints, and sees
  nothing but its own files).
- **Default:** `core/system/wallpaper`, turned from a system-tier page
  import into an official framed service. Video goes through the
  `atmos-wallpaper:` scheme as today.

### 3.3 Settings and the Files window

**`settings.page@1`**
- **Interface:** manifest `contributes.settings` with `page`, `category`
  and `order`, instead of the category forced to Appearance.
- **Replacing a page:** `"replaces": "atmos.display"` lets a provider stand
  in for a non-consent page, with Core keeping the nav.
- **Never replaceable:** Extensions, approvals, Atmos (update, keyring),
  Hotkeys' Atmos rows.
- **Default:** split `settings-menu.js` (2,238 lines, no unit tests) into
  one module per page over the same services, then move the pages one at
  a time.

**`files.manager@1` (the Files window)**
- **Consumes:** the `files.*` service in its current shape: the 42 gated
  channels, which become a declared interface with Core's path rules
  behind it.
- **Standard:**
  - **`org.freedesktop.FileManager1`** (ShowFolders, ShowItems,
    ShowItemProperties): "Show in folder" from Firefox, Steam and
    Discord would open Atmos Files. It is not built; the decision is
    yours.
  - **`org.freedesktop.portal.FileChooser`** (the design doc's Phase 1
    item 6): the file picker for sandboxed and GTK apps.
- **Permission:**
  - `files.home` ("reads and changes everything in your home through
    Atmos's rules"), official only.
  - A community file manager would need the same, so in practice this
    stays official.
- **Default:** `core/js/files/` as an official extension. Do this only
  after E5: today an official extension's `main.cjs` runs in-process,
  which gains nothing.

### 3.4 Device services and data contributions

**`audio.devices@1` and `network@1` (device services for the tray and Settings)**
- **Interfaces:**
  - `audio.devices`: `volume()`, `setVolume()`, `toggleMute()`,
    `outputs()`, `setOutput()`, `onChange`;
  - `network`: `state()`, `onChange`, later `wifi.list()`,
    `wifi.connect()`.
- **Implementations:** one each (PipeWire, NetworkManager), in Core.
- **Standard:** a provider could talk to NetworkManager's D-Bus itself,
  but that means system-bus access, far more than a tray needs. So Core
  keeps the backend and offers a narrow interface.
- **Permission:** `audio.devices` (any tier; volume isn't sensitive),
  `network.read` (shows the SSID: some), `network.manage` (official).

**Data-only contributions**
- **What:** `contributes.themes`, `contributes.layouts`,
  `contributes.wallpapers`, later `contributes.keymap` (a profile of
  Core's own actions, never new global keys).
- **How:** schema-checked JSON, no code, no permission. Any tier.
- **Defaults:** Atmos Dark, AMOLED, Light and the seven layouts, moved
  into data files Core ships the same way.

**Terminal greetings (`atmos-control weather` / `portfolio`)**
- **Change:** Location and Finance each ship their own small script; Core
  drops the two words.
- **Standard:** no D-Bus or portal is needed.
- **Open choice:** how an extension installs a command on `PATH` is new.
  The simplest route is for `atmos-control` to look up the script in the
  extension's folder: `atmos-control ext finance portfolio`, only for
  official extensions, only for files listed in their manifest.

## 4. Enablers

What has to exist first, in the order I'd build it:

| # | Enabler | Effort | Why it comes here |
|---|---|---|---|
| E0 | **Preload per role.** The taskbar gets `windows`, `tray`, `flyout`… and nothing else; a panel window gets its own panel's bridges | S–M | Hardening that every later shell provider needs (a provider's window must not hold the full bridge). Also a security-review item |
| E1 | **Provider registry.** `provides` made real: interface ids with versions; one active provider per interface; default from Core's list, user choice in Settings; consumers resolve by interface; media keys and the relay's hubs route by it | M | The cheapest real step. Now Playing and Location prove it with no new privilege |
| E2 | **Interface contracts.** One schema per interface (methods, events, payload shapes and caps), checked in the bridge, as `frame-relay.cjs` checks kinds today; a contract test any provider can run against the fake Atmos (`core/js/sdk/testing`); the unread `contract` block becomes this | M | Without it, "replaceable" means "whatever the default happens to do" |
| E3 | **Data-only contributions** (themes, layouts, wallpapers): a schema, a loader, Settings showing them | S | Independent; can go first. Zero privilege |
| E4 | **Settings pages and the desktop context menu open to manifests** (`settings.page`, `contributes.contextMenu`), consent pages locked | S | The registries exist; only the manifest route and the lock are missing |
| E5 | **Out-of-process host for `main.cjs`.** A `utilityProcess` per official extension; its `context` is the only way to Core (a message port); `require('electron')` unavailable; `node` modules enforced; resource providers and IPC handlers proxied; killable on timeout | L | The precondition for anything privileged leaving Core (Files' window, a terminal, any provider with a backend). The security review will likely ask for it anyway |
| E6 | **Window model as a service.** Opaque ids, `shell.windows` permission, previews through Core's capture, with rate limits | M | Needed by the taskbar, switcher and a future pager. Today the shell windows read Core's model with the full preload |
| E7 | **Shell surfaces for extensions.** A frame Core places in a shell window: new role `shell-ext` with no preload (frames only, like panels); Core keeps placement, pinning, the strut and the keyboard hand-over (the 28-of-28 keyboard checks); a fallback to the default when the provider fails (`shell-guard.cjs`'s pattern) | L | The hardest part. The keyboard hand-over and window sizing are where the shell has broken before (`d262c57`, `ad02a51`) |
| E8 | **A D-Bus service in main.** Own the names (`org.freedesktop.Notifications`, `org.kde.StatusNotifierWatcher`, `org.freedesktop.FileManager1`, MPRIS client), validate every message as untrusted (any same-user process can call), expose the results to providers | M per interface; adds a dependency | Unlocks every standard in §3. It is a new listening surface for same-user processes: build it after the security review and with its threat model written |

**Order:**
1. E3 and E4 (any time, no risk).
2. E1 and E2 together.
3. E0.
4. E8 (notifications first).
5. E5.
6. E6.
7. E7.

E5 and E7 are the large ones; nothing before them needs them.

## 5. Roadmap

**Phase A: open what is already safe (weeks, low risk)**
- **Data-only themes and layouts (E3).** Move Atmos Dark, AMOLED and Light
  into data files.
- **Settings pages and categories beyond Appearance, and the desktop
  context menu, open to manifests (E4).**
- **Location and Finance own their terminal greetings.** `atmos-control`
  drops `weather` and `portfolio` (or routes to the extension's own
  script).
- **Housekeeping:**
  - move glass measurement to `scripts/`;
  - delete `location-legacy.js` once no supported install predates 0.21.

*Gain:* the first third-party customisation of the look, with no
privilege. *Risk:* almost none.

**Phase B: the registry, proven on what is already an extension (E1, E2)**
- **Now Playing and Location become interface providers.** Media keys and
  the hubs route by interface.
- **The wallpaper moves from a system-tier page import to an official
  framed provider** of `visual.wallpaper.engine`. This is the first Core
  piece to leave the page.
- **Contract tests** run against each default.

*Gain:* the mechanism every later step uses, tried where no new trust is
granted.

**Phase C: after the security review (E0, then E8 with notifications)**
- **E0 (preload per role).**
- **Notifications:** a Core D-Bus server, history in main, and
  `services/notifications` as the default UI. The tray's empty slot gets
  its centre.
- **MPRIS into Now Playing.**
- **StatusNotifierItem** if tray icons from native apps matter to you
  (Steam, Discord).

*Gain:* the largest user-visible gap closed through standards, and native
apps join Atmos's shell.

**Phase D: the out-of-process host (E5)**
- **Move official `main.cjs` into utility processes.** Market Data, Media
  Metadata, Finance, Audio Player and Matrix Chat are the first tenants.
- **Then the Files window as an official extension** over the Files
  service, if it's still wanted.

**Phase E: shell surfaces as providers (E6, E7)**
- **Order:** the switcher (the smallest view), then the launcher's view,
  then the taskbar and flyouts.
- **Official providers only at first.** Community shell providers only
  once the permission prompts for `shell.windows` and
  `notifications.read` have been tried on you.

**Leave alone:**
- **For good:** the Terminal (UI and pty), power and session, persistence,
  the panel window host, `hypr.cjs` and `hyprland.lua`, the update flow,
  web policy, the consent pages, the control pipe's word list and the
  Files service.
- **Until Phase E:** the sidebar host and dock, which are woven through
  six modules and gain little.

**Wait for the security review:**
- E5, since the review's extensions-and-updates section covers official
  `main.cjs` running in-process;
- E0, the per-role preload;
- E8 and anything else that adds a D-Bus name or listening surface;
- new window roles (E7's `shell-ext`);
- any change to Files' seams or the relay's `open` kind;
- the control pipe, if the greetings route through it.

## 6. Costs

**What gets slower**
- **Every provider adds a hop.** A taskbar volume change today goes page →
  IPC → main. Through a provider it goes frame → bridge → page → IPC →
  main and back. That's milliseconds, not visible for clicks, but it adds
  up for streams: window-model changes on every focus, and switcher
  previews.
- **Every provider is a renderer.** Isolated `atmos-ext://` origins get a
  process each (Chromium site isolation). The memory per process here is
  unmeasured; measure it before Phase E, because four shell providers
  could cost more than the shell does now.
- **Startup grows.** Providers activate after the platform (step 13 of the
  startup order), so the taskbar would appear later than today's Core
  page unless Core draws a placeholder.

**What gets more complex**
- **Two layers where there was one.** Core gains a registry, contracts,
  provider choice, fallback and health checks. Each shell part becomes an
  interface plus an implementation plus a fallback.
- **The keyboard and focus hand-over gets a third party.** Core keeps it,
  but a provider frame inside a shell window adds a party to the most
  fragile code the branch has.
- **Versioning.** Interfaces freeze. The SDK is already at 1.9 with ten
  compatibility notes; every interface adds its own.

**What gets harder to test**
- **The matrix grows.** Each interface needs contract tests, the fake
  Atmos must emulate it, and e2e must run with the default and with a
  minimal second provider. That second provider is the only proof the
  seam is real.
- **Settings needs unit tests first.** Today it has none (2,238 lines);
  splitting it is the prerequisite.

**What gets less safe if done carelessly**
- **Replacing a shell part means trusting it with what it sees:**
  - a taskbar sees every window title;
  - a switcher sees pictures of every window;
  - a launcher sees what you type;
  - a notification centre sees one-time codes.

  "Modular" doesn't make these less sensitive. It moves them to code you
  didn't write. That's why §5 keeps them official-only at first.
- **Each D-Bus name is a new door** for same-user processes, which is the
  attacker class (d) in the security review.

**Where a provider interface is over-engineering** (one implementation,
ever: keep it as a Core-internal module with a clean boundary, and no
manifest-visible interface)
- System volume (PipeWire), network (NetworkManager), power (systemd and
  `atmos-lock`).
- The compositor: Hyprland is the only shell target. Sway is a fallback
  without shell windows; don't build a compositor abstraction for it.
- The pty and the Terminal.
- Persistence and the state store.
- Display scale and cursor (both Hyprland plus `display.conf`).
- Snap zones (Lua).
- Audio channels (`<audio>` per extension): mediation with nothing to
  swap.
- Toasts (fold them into notifications).
- The Files service. Its window may become a provider; its rules never
  should.
