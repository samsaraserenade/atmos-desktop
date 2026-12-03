// Atmos's own title bar on every app's window, built into Atmos's compositor
// (compositor/README.md; it was the atmos-bars plugin, linux/atmos-bars, until
// 17 Nov 2026). Its state is made with the compositor (AtmosBars::init, from
// CCompositor's constructor), before the config is first read; it takes to the
// windows at the end of the compositor's start (AtmosBars::start, from
// CCompositor::initManagers) and lets go as it ends (AtmosBars::stop).
//
// It decides which windows get a bar (not Atmos's own, not one drawing its
// own, not full screen, not one hyprland.lua rules out), draws it as Atmos
// draws its windows' (bar.cpp), and hands what the buttons do to
// hyprland.lua (atmosBars.act: Atmos's minimise, maximise and close).
// Atmos and hyprland.lua tell it, through hl.atmos (config/lua/bindings/LuaBindingsAtmos.cpp), among the rest:
//   style{ ink, surface, opacity, solid, black, liquid, light, font }   Atmos's look (hypr.cjs barStyle)
//   state(address, "window" | "snapped" | "maximised")  a window's (hyprland.lua atmosMax.squareCorners)
//   height(address)                                      the bar's height, 0 for none (placing windows)
//   art()                                                effects' pixel art on windows' tops (artwork.cpp), from
//                                                        the file main.js wrote (window-art.cjs)
//   glass(address, …)                                    the windows whose glass is blurred as one (glass.cpp:
//                                                        the taskbar's and the sidebar's; hyprland.lua atmosBars.glass)
#define WLR_USE_UNSTABLE

#include "../Compositor.hpp"
#include "../desktop/rule/windowRule/WindowRuleEffectContainer.hpp"
#include "../desktop/state/WindowState.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../desktop/view/window/WaylandBackend.hpp"
#include "../desktop/view/window/X11Backend.hpp"
#include "../desktop/view/window/WindowPresentation.hpp"
#include "../event/EventBus.hpp"
#include "../ipc/s1/S1.hpp"
#include "../managers/eventLoop/EventLoopManager.hpp"
#include "../pointer/cursor/CursorShapeOverrideController.hpp"
#include "../protocols/ServerDecorationKDE.hpp"
#include "../protocols/XDGDecoration.hpp"
#include "../protocols/XDGShell.hpp"
#include "../render/Renderer.hpp"
#include "atmos.hpp"
#include "../state/MonitorState.hpp"

#include <algorithm>
#include <unordered_map>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#include <xcb/xcb.h>
#include <xcb/xfixes.h>
#include <xcb/xcbext.h> // xcb_poll_for_reply

#include "artwork.hpp"
#include "bar.hpp"
#include "capture.hpp"
#include "sizes.hpp"
#include "glass.hpp"
#include "rim.hpp"
#include "canvas.hpp"
#include "zoom.hpp"
#include "state.hpp"

using namespace AtmosBars;

// ── What apps asked of Hyprland ──

/** A Wayland window's xdg surface; none for an X11 one. */
static SP<CXDGSurfaceResource> xdgSurfaceOf(const PHLWINDOW& window) {
    if (!window || window->backend().type() != Desktop::View::eBackendType::WINDOW_BACKEND_WAYLAND)
        return nullptr;
    return static_cast<const Desktop::View::CWaylandBackend&>(window->backend()).xdgSurface();
}

SP<CXWaylandSurface> AtmosBars::xwaylandSurfaceOf(const PHLWINDOW& window) {
    if (!window || window->backend().type() != Desktop::View::eBackendType::WINDOW_BACKEND_X11)
        return nullptr;
    return static_cast<const Desktop::View::CX11Backend&>(window->backend()).xwaylandSurface();
}

int AtmosBars::xdgRequested(PHLWINDOW window) {
    if (!PROTO::xdgDecoration || !window || window->backend().isX11())
        return -1;
    const auto surface  = xdgSurfaceOf(window);
    const auto toplevel = surface ? surface->m_toplevel.lock() : nullptr;
    const auto resource = toplevel ? toplevel->resource() : nullptr;
    if (!resource)
        return -1;
    const auto requested = PROTO::xdgDecoration->mostRecentlyRequested(resource);
    return requested ? static_cast<int>(*requested) : -1;
}

int AtmosBars::kdeRequested(PHLWINDOW window) {
    if (!PROTO::serverDecorationKDE || !window || window->backend().isX11())
        return -1;
    const auto surface = window->wlSurface() ? window->wlSurface()->resource() : nullptr;
    if (!surface)
        return -1;
    const auto requested = PROTO::serverDecorationKDE->mostRecentlyRequested(surface);
    return requested ? static_cast<int>(*requested) : -1;
}

// X11 apps' Motif hints, over a connection of the bars' own to XWayland
// (Hyprland's DISPLAY; XWayland asks no cookie of local clients), made when
// the first X11 window opens. Nothing here waits on XWayland, which may be
// waiting on Hyprland: the connection is made on a thread of its own, its
// requests go out and their answers are polled for.
void* AtmosBars::x11Connection() {
    auto& x = g_bars->x11;
    if (x.conn && xcb_connection_has_error(x.conn)) {
        xcb_disconnect(x.conn);
        x.conn      = nullptr;
        x.motifAtom = 0;
        x.atomCookie.reset();
    }
    if (x.conn)
        return x.conn;
    // A connection made meanwhile: taken, and _MOTIF_WM_HINTS asked for.
    if (x.connecting && x.made.wait_for(std::chrono::seconds(0)) == std::future_status::ready) {
        x.connecting = false;
        auto* conn   = x.made.get();
        if (!conn || xcb_connection_has_error(conn)) {
            if (conn)
                xcb_disconnect(conn);
            return nullptr;
        }
        x.conn                          = conn;
        constexpr std::string_view NAME = "_MOTIF_WM_HINTS";
        x.atomCookie                    = xcb_intern_atom(x.conn, 0, NAME.size(), NAME.data()).sequence;
        xcb_flush(x.conn);
        return x.conn;
    }
    if (x.connecting)
        return nullptr;
    const char* display = std::getenv("DISPLAY");
    const auto  now     = std::chrono::steady_clock::now();
    if (!display || !*display || (x.lastTry && now - *x.lastTry < std::chrono::seconds(5)))
        return nullptr;
    x.lastTry    = now;
    x.connecting = true;
    x.made       = std::async(std::launch::async, [name = std::string{display}] {
        auto* conn = xcb_connect(name.c_str(), nullptr);
        // Not an X11 app: XWayland may still leave once the last real one has (its -terminate), as with the xwm.
        if (conn && !xcb_connection_has_error(conn)) {
            auto* version = xcb_xfixes_query_version_reply(conn, xcb_xfixes_query_version(conn, 6, 0), nullptr);
            if (version && version->major_version >= 6) {
                xcb_xfixes_set_client_disconnect_mode(conn, XCB_XFIXES_CLIENT_DISCONNECT_FLAGS_TERMINATE);
                xcb_flush(conn);
            }
            free(version);
        }
        return conn;
    });
    return nullptr;
}

bool AtmosBars::x11Possible() {
    const char* display = std::getenv("DISPLAY");
    return display && *display;
}

uint32_t AtmosBars::motifAtom() {
    auto& x = g_bars->x11;
    if (x.motifAtom || !x.conn || !x.atomCookie)
        return x.motifAtom;
    void*                reply = nullptr;
    xcb_generic_error_t* error = nullptr;
    if (!xcb_poll_for_reply(x.conn, *x.atomCookie, &reply, &error))
        return 0;
    x.atomCookie.reset();
    if (reply)
        x.motifAtom = static_cast<xcb_intern_atom_reply_t*>(reply)->atom;
    free(reply);
    free(error);
    return x.motifAtom;
}

// ── Later, and to Lua and Atmos ──

static void flush() {
    if (!g_bars)
        return;
    g_bars->flushSeq = 0;
    auto rechecks    = std::move(g_bars->rechecks);
    auto lua         = std::move(g_bars->lua);
    g_bars->rechecks.clear();
    g_bars->lua.clear();
    for (auto& bar : rechecks) {
        if (bar)
            bar->recheck();
    }
    for (const auto& code : lua) {
        const auto reply = IPC::Socket1::sock()->invoke(std::format("/eval {}", code));
        if (reply != "ok")
            LOG(Log::ERR, "[atmos-bars] hyprland.lua said: {}", reply);
    }
}

static void flushLater() {
    if (g_bars && !g_bars->flushSeq)
        g_bars->flushSeq = g_pEventLoopManager->doLater(flush);
}

void AtmosBars::runLua(const std::string& code) {
    if (!g_bars)
        return;
    g_bars->lua.push_back(code);
    flushLater();
}

void AtmosBars::recheckLater(WP<CAtmosBar> bar) {
    if (!g_bars)
        return;
    g_bars->rechecks.push_back(bar);
    flushLater();
}

bool AtmosBars::tellAtmos(const std::string& line) {
    const char* runtime = std::getenv("XDG_RUNTIME_DIR");
    if (!runtime || !*runtime)
        return false;
    const auto path = std::string{runtime} + "/atmos/control";
    // Never waits: no Atmos listening is no one to tell (ENXIO).
    const int fd = open(path.c_str(), O_WRONLY | O_NONBLOCK | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0)
        return false;
    struct stat info {};
    bool        told = false;
    if (fstat(fd, &info) == 0 && S_ISFIFO(info.st_mode))
        told = write(fd, line.data(), line.size()) == static_cast<ssize_t>(line.size());
    close(fd);
    return told;
}

// ── Windows ──

static CAtmosBar* barOf(PHLWINDOW window) {
    for (auto& bar : g_bars->bars) {
        if (bar && bar->owner() == window)
            return bar.get();
    }
    return nullptr;
}

static CAtmosBar* barAt(const std::string& address) {
    for (auto& bar : g_bars->bars) {
        if (bar && bar->address() == address)
            return bar.get();
    }
    return nullptr;
}

// Atmos's own windows (class "atmos": its desktop, its shell's, its apps'
// windows, which draw Atmos's bar themselves) never get another.
static bool atmosOwn(const PHLWINDOW& window) {
    return window->metadata().appID() == "atmos" || (window->metadata().appID().empty() && window->metadata().initialAppID() == "atmos");
}

static void onWindowOpen(PHLWINDOW window) {
    if (!window)
        return;
    // Every window's edge can catch the pointer's light (rim.cpp: drawn only with Edge light on).
    if (atmosOwn(window)) {
        Rim::add(window, {});
        return;
    }
    if (barOf(window))
        return;
    auto bar     = makeShared<CAtmosBar>(window);
    bar->m_self  = bar;
    WP<CAtmosBar> weak = bar;
    g_bars->bars.push_back(weak);
    window->presentation().addDecoration(std::move(bar));
    window->presentation().addDecoration(makeShared<CAtmosEdge>(window, weak));
    Rim::add(window, weak);
}

static void onWindowRules(PHLWINDOW window) {
    if (auto* bar = barOf(window)) {
        bar->recheck();
        window->presentation().updateDecorations();
    }
}

// ── hl.atmos (config/lua/bindings/LuaBindingsAtmos.cpp) ──
// Asked before start too: in the config's first pass (and hyprctl --verify-config, where nothing else of the
// compositor is made), and after stop, as it ends. No window is looked for then (none is there to find): what start
// can use is kept for it (the look, the launcher's size, the effects' art), the rest says false.

// A mapped window by its address as Lua has it, or none (always none while it isn't started).
static PHLWINDOW windowAt(const std::string& address) {
    if (!g_bars || !g_bars->started)
        return nullptr;
    for (auto& window : Desktop::windowState()->windows()) {
        if (window && validMapped(window) && AtmosBars::address(reinterpret_cast<uintptr_t>(window.get())) == address)
            return window;
    }
    return nullptr;
}

// The windows of those addresses there are now, in their order (the rest left out: one window an address found). One
// walk of the windows, each one's address written once: windowAt for each address wrote every window's again (64
// addresses, 30 windows: 1,920 strings for one notch of the zoom; 18 Nov).
static std::vector<PHLWINDOW> windowsAt(const std::vector<std::string>& addresses) {
    std::vector<PHLWINDOW> windows;
    if (addresses.empty() || !g_bars || !g_bars->started)
        return windows;
    std::unordered_map<std::string, PHLWINDOW> byAddress;
    for (auto& window : Desktop::windowState()->windows()) {
        if (window && validMapped(window))
            byAddress.try_emplace(AtmosBars::address(reinterpret_cast<uintptr_t>(window.get())), window);
    }
    for (const auto& address : addresses) {
        if (const auto it = byAddress.find(address); it != byAddress.end())
            windows.push_back(it->second);
    }
    return windows;
}

std::optional<SLook> AtmosBars::lookNow() {
    if (!g_bars)
        return std::nullopt;
    return g_bars->look;
}

bool AtmosBars::style(const SLook& look) {
    if (!g_bars)
        return false;
    if (look == g_bars->look)
        return true;
    const bool lens = look.liquid != g_bars->look.liquid || look.light != g_bars->look.light || look.lightMode != g_bars->look.lightMode
        || look.lightColour != g_bars->look.lightColour || look.lightStrength != g_bars->look.lightStrength || look.lightReach != g_bars->look.lightReach
        || look.lightWidth != g_bars->look.lightWidth || look.lightOuter != g_bars->look.lightOuter || look.lightTones != g_bars->look.lightTones
        || look.lightToneCount != g_bars->look.lightToneCount;
    g_bars->look = look;
    ++g_bars->lookVersion;
    // Said before start: nothing is drawn yet, and the bars, their glass and the edge light are drawn with it from the first.
    if (!g_bars->started)
        return true;
    if (lens)
        Glass::redraw();
    for (auto& bar : g_bars->bars) {
        if (bar)
            bar->restyle();
    }
    return true;
}

bool AtmosBars::state(const std::string& address, const std::string& word) {
    auto*      bar  = g_bars ? barAt(address) : nullptr;
    const auto next = stateOf(word);
    if (bar && next)
        bar->setState(*next);
    return bar && next;
}

int AtmosBars::height(const std::string& address) {
    auto* bar = g_bars ? barAt(address) : nullptr;
    return bar && bar->shown() ? static_cast<int>(BAR_HEIGHT) : 0;
}

// hyprland.lua's keys' word to Atmos (Alt+Tab, Task View, the Super tap, the snap preview) through the control pipe,
// as atmos-control writes it, without starting it (bash, timeout, bash: three processes a key, ~90 a second with Tab
// held). False and hyprland.lua runs atmos-control instead.
bool AtmosBars::tell(const std::string& word) {
    return controlWord(word) && tellAtmos(word + "\n");
}

// ── Effects' art on windows (art.hpp, artwork.cpp) ──

static CAtmosArt* artworkOf(uint64_t stable) {
    for (auto& artwork : g_bars->artworks) {
        if (artwork && artwork->stableId() == stable)
            return artwork.get();
    }
    return nullptr;
}

/** $XDG_RUNTIME_DIR/atmos/window-art as main.js wrote it: a file of yours, not too big, read whole. */
static std::optional<std::vector<uint8_t>> readArtFile() {
    const char* runtime = std::getenv("XDG_RUNTIME_DIR");
    if (!runtime || !*runtime)
        return std::nullopt;
    const auto path = std::string{runtime} + "/atmos/window-art";
    const int  fd   = open(path.c_str(), O_RDONLY | O_NONBLOCK | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0)
        return std::nullopt;
    std::optional<std::vector<uint8_t>> out;
    struct stat                         info {};
    if (fstat(fd, &info) == 0 && S_ISREG(info.st_mode) && info.st_uid == getuid() && info.st_size >= 0 && (size_t)info.st_size <= ART_MAX_FILE) {
        std::vector<uint8_t> bytes((size_t)info.st_size);
        size_t               got = 0;
        while (got < bytes.size()) {
            const auto n = read(fd, bytes.data() + got, bytes.size() - got);
            if (n <= 0)
                break;
            got += (size_t)n;
        }
        if (got == bytes.size())
            out = std::move(bytes);
    }
    close(fd);
    return out;
}

/** Art, all of it, taken off the windows. */
static void clearArt() {
    if (!g_bars || g_bars->art.empty())
        return;
    g_bars->art.clear();
    for (auto& artwork : g_bars->artworks) {
        if (artwork)
            artwork->artChanged();
    }
}

// Atmos says it again every few seconds while there's any (main.js): art
// not said again for ART_STALE (Atmos gone, crashed) is taken away, never
// left on the windows until the next login.
constexpr auto ART_CHECK = std::chrono::seconds(5);
constexpr auto ART_STALE = std::chrono::seconds(20);

static void startArtTimer() {
    if (g_bars->artTimer)
        return;
    g_bars->artTimer = makeShared<CEventLoopTimer>(ART_CHECK, [](SP<CEventLoopTimer> self, void*) {
        if (!g_bars)
            return;
        if (!g_bars->art.empty() && std::chrono::steady_clock::now() - g_bars->artRead > ART_STALE)
            clearArt();
        self->updateTimeout(ART_CHECK);
    }, nullptr);
    g_pEventLoopManager->addTimer(g_bars->artTimer);
}

// The effects' art as main.js last wrote it, put on the windows it names (by their stable ids; none of it on a window
// that isn't there). True once it's read; false when there's none to read or it's wrong (then what was drawn stays).
// Read before start, it's kept: drawn once Atmos says it again, taken away (start's timer) if it doesn't.
bool AtmosBars::art() {
    const auto bytes = g_bars ? readArtFile() : std::nullopt;
    auto       read  = bytes ? readArt(*bytes) : std::nullopt;
    if (!read)
        return false;
    g_bars->artRead = std::chrono::steady_clock::now();
    std::unordered_map<uint64_t, std::vector<SArt>> next;
    for (auto& art : *read)
        next[art.window].push_back(std::move(art));
    const auto sums = [](const std::vector<SArt>& list) {
        std::vector<uint64_t> out;
        for (const auto& art : list)
            out.push_back(art.sum);
        return out;
    };
    std::vector<uint64_t> changed;
    for (const auto& [id, list] : g_bars->art) {
        const auto it = next.find(id);
        if (it == next.end() || sums(it->second) != sums(list))
            changed.push_back(id);
    }
    for (const auto& [id, list] : next) {
        if (!g_bars->art.contains(id))
            changed.push_back(id);
    }
    g_bars->art = std::move(next);
    if (!g_bars->started)
        return true;
    startArtTimer();
    for (const auto id : changed) {
        if (auto* artwork = artworkOf(id))
            artwork->artChanged();
    }
    // A window with art and nothing drawing it yet (or again: shown again after it was hidden away) is given what does.
    for (const auto& [id, list] : g_bars->art) {
        if (artworkOf(id))
            continue;
        for (auto& window : Desktop::windowState()->windows()) {
            if (!window || window->metadata().stableID() != id || !validMapped(window))
                continue;
            auto artwork    = makeShared<CAtmosArt>(window);
            artwork->m_self = artwork;
            g_bars->artworks.push_back(artwork->m_self);
            window->presentation().addDecoration(std::move(artwork));
            break;
        }
    }
    return true;
}

// ── The taskbar's and the sidebar's glass as one (glass.cpp) ──

// The windows whose glass is one from now on (none: Hyprland's own blur for each). False when one of them isn't a
// window now (said again later); nothing taken then.
bool AtmosBars::glass(const std::vector<std::string>& addresses) {
    if (!g_bars)
        return false;
    // Each address found a window, or none is taken (windowsAt leaves out the addresses it doesn't find).
    const auto windows = windowsAt(addresses);
    if (windows.size() != addresses.size())
        return false;
    Glass::join(windows);
    return true;
}

// ── The launcher, the canvas and its zoom (rim.cpp, canvas.cpp, zoom.cpp) ──

// What the launcher shows above the taskbar (its rail or list), in points, 0, 0 while it's closed: the edge light along
// it and the taskbar as one shape (rim.cpp). Atmos says it as it changes (hypr.cjs launcherShape).
bool AtmosBars::launcher(double width, double height) {
    if (!g_bars)
        return false;
    Rim::launcher({width, height});
    return true;
}

// A window Hyprland never raises (canvas.cpp keepUnder): the desktop while it stays under the apps, as hyprland.lua
// atmosCanvas says; "" (or one not a window now): every window raised again as Hyprland does.
bool AtmosBars::keepUnder(const std::string& address) {
    const auto window = address.empty() ? nullptr : windowAt(address);
    Canvas::keepUnder(window);
    return window != nullptr;
}

// The desktop as a canvas, zoomed out by `steps` notches of the wheel around the pointer (fewer than 0: back in); the
// windows, the canvas, when it isn't zoomed yet (hyprland.lua atmosCanvas.zoom).
bool AtmosBars::zoom(double steps, const std::vector<std::string>& addresses) {
    return g_bars && Zoom::zoom(steps, windowsAt(addresses));
}

// Every one of the canvas's windows in view, zoomed out no further than that takes (zoom.hpp fit); asked again while
// they're fitted, home.
bool AtmosBars::fit(const std::vector<std::string>& addresses) {
    return g_bars && Zoom::fit(windowsAt(addresses));
}

// 100 % with the view where it was before it was zoomed out.
bool AtmosBars::home() {
    return g_bars && Zoom::home();
}

// The desktop as a canvas (canvas.hpp): these windows moved with the pointer until its button is let go (hyprland.lua
// atmosCanvas.grab says which). False with no button held, or none of them a window.
bool AtmosBars::follow(const std::vector<std::string>& addresses) {
    return g_bars && Canvas::follow(windowsAt(addresses));
}

// ── Its life ──

void AtmosBars::init() {
    if (g_bars)
        return;
    g_bars = makeUnique<SBarsState>();
    // Before the config's first pass, so hyprland.lua's rules can say it (no bar on Steam, on its games).
    g_bars->noBarRule = Desktop::Rule::windowEffects()->registerEffect("atmos_bars:no_bar");
}

void AtmosBars::start() {
    init();
    if (g_bars->started)
        return;
    g_bars->started = true;
    // Apps' icons by what's installed, as the environment is now (Hyprland has said XDG_CURRENT_DESKTOP by now).
    g_bars->icons = makeUnique<CAppIcons>(SAppEnv::fromProcess());

    auto& events = Event::bus()->m_events;
    g_bars->listeners.push_back(events.window.open.listen([](PHLWINDOW window) { onWindowOpen(window); }));
    g_bars->listeners.push_back(events.window.updateRules.listen([](PHLWINDOW window) { onWindowRules(window); }));
    g_bars->listeners.push_back(events.window.fullscreen.listen([](PHLWINDOW window) {
        if (auto* bar = barOf(window))
            bar->recheck();
    }));
    g_bars->listeners.push_back(events.window.title.listen([](PHLWINDOW window) {
        if (auto* bar = barOf(window))
            bar->damageEntire();
    }));
    g_bars->listeners.push_back(events.window.class_.listen([](PHLWINDOW window) {
        if (auto* bar = barOf(window))
            bar->classChanged();
    }));
    g_bars->listeners.push_back(events.config.reloaded.listen([] {
        for (auto& bar : g_bars->bars) {
            if (bar) {
                bar->recheck();
                bar->restyle();
            }
        }
    }));

    Glass::start();
    Rim::start();
    Canvas::start();
    // Zoom (zoom.cpp): tried in a nested Hyprland first (11 Nov, after the login that crashed: see canvas.cpp).
    if (!Canvas::holdingBack("zoom"))
        Zoom::start();
    if (!Canvas::holdingBack("sizes"))
        Sizes::start();
    // Art read before start (art): taken away again unless Atmos keeps saying it.
    if (!g_bars->art.empty())
        startArtTimer();

    for (auto& window : Desktop::windowState()->windows()) {
        if (window->mapped() && !window->isHidden())
            onWindowOpen(window);
    }
}

void AtmosBars::stop() {
    if (!g_bars || !g_bars->started)
        return;
    g_bars->started = false;
    if (g_bars->flushSeq)
        g_pEventLoopManager->removeDoLater(g_bars->flushSeq);
    g_bars->flushSeq = 0;
    g_bars->rechecks.clear();
    g_bars->lua.clear();
    if (g_bars->artTimer) {
        g_bars->artTimer->cancel();
        g_pEventLoopManager->removeTimer(g_bars->artTimer);
        g_bars->artTimer = nullptr;
    }
    if (g_bars->cursorOwner) {
        Pointer::Cursor::overrideController->unsetOverride(Pointer::Cursor::CURSOR_OVERRIDE_UNKNOWN);
        g_bars->cursorOwner = nullptr;
    }
    g_bars->listeners.clear();
    Sizes::stop();
    Rim::stop();
    Zoom::stop();
    Canvas::stop();
    Glass::stop();
    for (auto& monitor : State::monitorState()->monitors())
        monitor->m_scheduledRecalc = true;
    for (const auto* type : {"CAtmosBarPassElement", "CAtmosEdgePassElement", "CAtmosArtPassElement"})
        g_pHyprRenderer->context().m_pass.removeAllOfType(type);
    g_bars->art.clear();
    if (g_bars->x11.conn) {
        xcb_disconnect(g_bars->x11.conn);
        g_bars->x11.conn = nullptr;
    }
    // A connection still being made is never waited for: XWayland, started
    // as its first client connects, finishes the handshake on Hyprland's own
    // loop, which waiting here would block (the compositor froze). The
    // connection (and the future, whose end would wait too) is left behind.
    if (g_bars->x11.connecting) {
        if (g_bars->x11.made.wait_for(std::chrono::seconds(0)) == std::future_status::ready) {
            if (auto* conn = g_bars->x11.made.get())
                xcb_disconnect(conn);
        } else
            new std::future<xcb_connection_t*>(std::move(g_bars->x11.made)); // left: never destroyed (the compositor is ending)
        g_bars->x11.connecting = false;
    }
}
