# Atmos's compositor

Atmos's own compositor: [Hyprland](https://github.com/hyprwm/Hyprland), forked at **v0.57.2**
(upstream commit `11cbc6c577b84ffb1edf4df3fc5b6128c3ae6947`) on 17 Nov 2026, so the compositor and the desktop
are one thing: Arch + Atmos.

Why a fork and not Hyprland from Arch: Atmos's window bars, glass, edge light, canvas and zoom
(`src/atmos/` now) reach deep into the compositor. As a plugin they were built against Hyprland's exact
internal headers and hooked its private functions, so every Hyprland release could break them (0.57 did: a
port of ~140 errors) and a hook gone wrong took the whole session down (11 Nov). Here they become the
compositor's own code, and it changes only when Atmos changes it.

## What's here

| Folder | What | Upstream version |
|---|---|---|
| `hyprland/` | the compositor, ours from now on | Hyprland v0.57.2 (`tracy` and the default wallpapers left out; cut since, below) |
| `deps/aquamarine` | its rendering and input backends (DRM/KMS, libinput) | v0.16.0 |
| `deps/hyprutils` | shared utilities | v0.14.3 |
| `deps/hyprgraphics` | image loading | v0.6.0 |
| `deps/hyprwayland-scanner` | build tool: protocol code | v0.4.6 |
| `deps/hyprland-protocols` | Hyprland's protocol XML | v0.8.0 |

The versions are the ones Arch shipped with Hyprland 0.57.2, the combination the fork was taken from. Each
keeps its own licence file (BSD-3-Clause, Hyprland and the libraries alike).

## Building

```sh
sudo pacman -S --needed cmake ninja   # once
compositor/build.sh                   # → compositor/build/prefix/{bin,lib,share,include}
```

The programs find their libraries next to them (RPATH `$ORIGIN/../lib`), never the system's hypr* packages,
which stay installed for hyprlock, hyprpicker and the portal. Installed, the prefix is
`/usr/lib/atmos/compositor`; `linux/programs/atmos-session` runs it (the "Atmos" session).
The window bars' unit tests (the look, app icons, which mode a screen gets: no compositor needed) are in `atmos-tests/`:
`make -C compositor/atmos-tests test`.

## Upstream

This is a clean fork: Hyprland's later releases aren't merged. A fix worth having is brought over by hand
(`git diff <a> <b>` in a Hyprland clone, applied with `git apply --directory=compositor/hyprland`) and noted
below. Owning it means owning what Hyprland would have fixed: security fixes, new Wayland protocols, NVIDIA
driver changes.

### Changed from upstream

- Assets (`share/hypr`) are looked for only in the compositor's own installed `share/` (`ATMOS_DATAROOTDIR`,
  set by `build.sh`), never in a stock Hyprland's `/usr/share` beside it (`CMakeLists.txt`,
  `src/render/types.hpp`).

- **Atmos's window bars are built in** (`src/atmos/`, the atmos-bars plugin until 17 Nov
  2026): title bars, their glass, the edge light, the desktop canvas and its zoom, the capture fix.
  Their state is made in `CCompositor`'s constructor (`AtmosBars::init`), before the config is first read (also for
  `--verify-config`), with the `atmos_bars:no_bar` window-rule effect; they take to the windows at the end of
  `CCompositor::initManagers` (`AtmosBars::start`: listeners, timers, decorations) and let go in
  `CCompositor::cleanup` (`AtmosBars::stop`). Read once, as upstream: no second pass for them.
- **`hl.atmos`** is their Lua API, ordinary bindings from the first config pass on
  (`src/config/lua/bindings/LuaBindingsAtmos.cpp`): `style`, `state`, `height`, `tell`, `follow`, `preview`,
  `launcher`, `keep_under`, `zoom`, `fit`, `home`, as `hl.plugin.atmos_bars.*` took and answered them.
  Asked before the bars start, what they can use later is kept (the look, the launcher's size);
  the rest answers false. A table, so `if hl.atmos` still tells `hyprland.lua` it's on Atmos's
  own compositor.
- **The shell's windows and the desktop are never resized from their edges** (`AtmosBars::Drag::fixed`, asked by
  `CInputManager` and `CViewHitTester`), and **`hyprland.lua` is told of a window's drag** (`src/atmos/drag.cpp`, from
  the drag controller's `began`, `motion` and `ended`): as it begins, while the pointer is at the screen's edge, and as
  it's let go. Both were a 20 ms timer in `hyprland.lua` until 22 Dec 2026.
- **Resizing by hand** (23 Dec 2026): a side moves alone and only corners move two, as the pointer shows
  (`CInputManager` `edgeOf`); once per screen frame, to the pointer's newest place, and its last one when let go
  (`CDragStateController::frame`, a timer before); and an app still drawing an older size keeps its picture against
  the edges that stay put (`pictureOffset`), so nothing shakes as the left or top edge is dragged.
- **Neighbours resized together** (26 Dec 2026; `src/atmos/drag.cpp` `seamAt`): the gap between windows side by side,
  no wider than the window grid's, pulled from its middle moves every window on that line, in one frame
  (`CDragStateController::along`), none past the least its app takes. Within 8 points of an edge it's that window's
  alone; snapped, with no gap, it's always both's, and they stay snapped (`atmosSnap.stretched`).
- **Alt+Tab's dimming only draws again** (31 Dec 2026): `decoration:dim_around` asks for `REFRESH_SCREEN`, not every
  window's rules and decorations worked out again at each step of the fade.
- **The snap preview** is drawn by the compositor just under the window dragged (`src/atmos/pane.cpp`, asked by
  `renderWorkspaceWindows` before each window; `hl.atmos.preview`), a window of Atmos's own before.
- What the bars read of Hyprland's private state goes through accessors added for them, each marked `Atmos:`:
  `CXDGToplevelResource::resource`, `CXDGDecorationProtocol::mostRecentlyRequested`,
  `CServerDecorationKDEProtocol::mostRecentlyRequested`, `CWaylandBackend::xdgSurface`,
  `CX11Backend::xwaylandSurface`, `CRenderPass::damage`; `AtmosBars::Capture::heldRegion` is a friend of
  `CScreenshareManager` and `CScreenshareSession`.
- The plugin's four hooks are now questions Hyprland's own functions ask first:
  `CWindowState::moveToZ` → `AtmosBars::Canvas::refusesRaise` (the desktop kept under the apps),
  `CWindowPresentation::visibleOnMonitor` → `AtmosBars::Zoom::showsOn` (zoomed out, every canvas window drawn),
  `CHyprGLRenderer::blurFramebuffer` → `AtmosBars::Glass::blur` (each window's glass kept to it; the blur itself
  is `blurFramebufferHyprland`, whichever style is set),
  `CScreenshareManager::getManagedSession` (region) → `AtmosBars::Capture::heldRegion` (one session per region at
  a fractional scale, not one per frame).
- `deps/aquamarine` and `deps/hyprgraphics` ask pkg-config for hyprutils before the system's libraries, so the bundled
  one is found and linked: after a system library, Arch's own hyprutils (there for hyprlock and the portal) was, and an
  Arch update of it would have had the compositor load two. `build.sh` finds the libraries again at every configure
  and refuses a part linked to the system's copy of a bundled one; `ATMOS_COMPOSITOR_JOBS` says how many compile at once.
- Its identity is what it's built from (`build.sh --source-sum` → the commit hash Hyprland reports, branch
  `atmos`, tag `v0.57.2-atmos`), never the Atmos checkout's git state (`CMakeLists.txt`).

- **Cut (17 Nov 2026), what Atmos never uses** — about 91,000 lines; see `linux/hyprland.lua` for what it does use:
  - **Tiling:** every window floats; the dwindle, master, monocle and scrolling layouts, Lua layouts, `layoutmsg`,
    pseudo-tiling and their options are gone. `general.layout`, the `float` rule and `hl.dsp.window.float` are
    accepted and do nothing (the window stays floating). Fullscreen and maximised behave as before.
  - **Window groups** and their tab bar, dispatchers, options, rule and IPC events.
  - **The plugin system** (loading, hooks, the plugin API, `hyprctl plugin`, hyprpm, udis86, the installed headers
    and `hyprland.pc`) and **hyprtester**, which needs a plugin to run; `hl.plugin` and the config manager's plugin
    Lua-function registry went with them once the bars had `hl.atmos`.
  - **Blur styles:** only the dual-Kawase blur (and `decoration:blur:variant`, 33 options, 21 shaders, gone).
  - **Motion blur and wobbly windows** (the window-transformer framework stays: Atmos's zoom is one).
  - **Hyprland's own extras:** the welcome screen, donation nag, update news, logo, splash text, default wallpaper
    and the translations (messages are English), with their options (`misc.disable_hyprland_logo`,
    `misc.disable_splash_rendering`, `misc.force_default_wallpaper`, `ecosystem.no_update_news`,
    `ecosystem.no_donation_nag`, and tiling's `general.layout`: gone once linux/hyprland.lua stopped setting them).
- **Hyprland's project files (18 Nov 2026):** its README, contributor and AI-agent guides (`AGENTS.md`,
  `CLAUDE.MD`), code of conduct, security policy, code owners, Nix flake and packaging, man pages, issue guidelines,
  discussion templates, static-build patches, the flamegraph script, the systemd session target, UWSM and
  `hyprland.desktop` session files, the example launch/shader/service files, and its gtest unit tests (never built
  here: `BUILD_TESTING=OFF`). Kept: `LICENSE` (BSD-3: its copyright notice must stay with the code),
  the emergency config (now `src/config/lua/Emergency.hpp`), and start-hyprland's own tests.
- **Cut (23 Dec 2026), what nothing here built or used** — about 123,000 lines:
  - **glaze** (`deps/glaze`, about 100,000 lines of headers): it read JSON in one place, start-hyprland's check for Nix.
    That check went, and glaze with it.
  - **hyprwire** (`deps/hyprwire`) and hyprctl's hyprpaper commands, the one thing that spoke it.
  - The libraries' own tests, docs, Nix files and formatter settings, hyprutils' BSD event loop, and four headers
    nothing included. Every `LICENSE` stays.
- **Cut (24 Dec 2026), what Atmos had switched off** — about 9,400 lines:
  - **hyprcursor** and **hyprlang** (`deps/`): Hyprland's own cursor format and its old config language. XCursor themes
    and Lua here. libzip and tomlplusplus were only hyprcursor's: gone from the package's dependencies.
  - The debug overlay (`debug:overlay`), and Hyprland's permission dialogs (`ecosystem:enforce_permissions`,
    `hl.permission`). Touchpad gestures stay, for laptops.
- **Cut (25 Dec 2026), what one canvas left without a job** — about 4,100 lines:
  - Workspace swipes, on a touchpad and from a touchscreen's edge (`gestures:workspace_swipe_*`, `hl.gesture`'s
    `workspace` and `special`). The other gestures stay, for laptops.
  - `ext-workspace-v1` (workspaces told to other bars) and sharing one workspace (`hyprland-workspace-image-capture-
    source-v1`), with the second way of drawing everything the renderer kept for it.
  - Protocols nothing here speaks: `hyprland-focus-grab-v1`, `hyprland-ctm-control-v1` (hyprsunset; the night light
    uses gamma control), `hyprland-lock-notify-v1`, `xx-hotkey-v1`.

### Brought over since the fork

From Hyprland's main on 31 Dec 2026, read up to `5e214326` (30 Dec), the small fixes for what Atmos has:

- Clicks: a popup that takes no input (a tooltip) no longer eats the click meant for what's under it, and the pointer is
  the window's again as a popup goes (`e537b2fc`); a menu closing ends only its own grab (`fe268f21`).
- Screens: what listens to one is added once, not each time it's turned on (`704469ea`, `8524b1c1`); drawn again on
  coming back to the session (`361cb009`); a mirror gone (`66fee16b`, `665fea2c`); no rate said (`c787e958`).
- Captures: one window's no longer has the whole screen copied first (`0b85a439`, without its redraw for every frame);
  an app that's gone leaves no session behind (`4a09f8d1`), nor a cursor's frame (`c822a459`).
- Apps' picture sizes and cursor damage are checked before they're copied (`c72fdd4d`, `34a02223`).
- Smaller: the middle-click selection kept (`33ad301b`), idle blockers let go of (`7b95b6a8`), touch with nothing under
  it (`85765e35`), cursor colours (`88702e8d`), X11's lock file (`9ebf93c1`), rules once a refresh (`f4561c97`), a timer
  already off (`1bf62857`).

Left for later: subsurface sync (`f8f94256`, `39cc0c08`), sizes from a viewport alone (`eb2e2064`), timers held weakly
(`e2f49e8c`).

From Hyprland's main on 21 Dec 2026, read up to `9c78b84e` (20 Dec), not in a release of its own then:

- Drag and drop: the action is one both apps support, and the source is told it (`0767f634`; before, a drop that
  landed was reported to the source as none); X11 drags between monitors (`1d173d17`).
  Changed here on 29 Dec: the drop is sent before the source is told of it (`dropDrag`). The other way round, Chromium
  ignored a drop from its own program, and a page a picture was dragged on took no more clicks.
- Session lock: a second lock while one is starting is refused, not ignored (`8c54d526`); a lock or input-method
  surface that's gone lets go of the focus (`e1b63b3e`).
- XWayland: its abstract socket name is held, so no other program can take it (`f51bba8c`).
- A menu's grab keeps the focus from windows under the pointer (`f3e07684`); the cursor over a window's border
  (`ed339718`).
- Crashes: a window with no workspace focused (`2789a9f6`), a fullscreen window with no surface (`6e787199`,
  `2e2a5a45`), buttons released as the pointer leaves (`da02ba30`), animations ending (`250940bc`), exit with an
  output commit pending (`6987327c`), a captured cursor's source gone (`f1e8867e`).
