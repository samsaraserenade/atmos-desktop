// atmos-bars: Atmos's own title bar on every app's window, in Hyprland
// (linux/atmos-bars/README.md). Loaded by hyprland.lua (atmosBars.load) when
// it was built for the Hyprland running; built by linux/atmos-bars/build.sh.
//
// It decides which windows get a bar (not Atmos's own, not one drawing its
// own, not full screen, not one hyprland.lua rules out), draws it as Atmos
// draws its windows' (bar.cpp), and hands what the buttons do to
// hyprland.lua (atmosBars.act: Atmos's minimise, maximise and close).
// Atmos and hyprland.lua tell it, through hl.plugin.atmos_bars:
//   style{ ink, surface, opacity, solid, black, font }   Atmos's look (hypr.cjs barStyle)
//   state(address, "window" | "snapped" | "maximised")  a window's (hyprland.lua atmosMax.squareCorners)
//   height(address)                                      the bar's height, 0 for none (placing windows)
#define WLR_USE_UNSTABLE

#include <hyprland/src/Compositor.hpp>
#include <hyprland/src/config/ConfigManager.hpp>
#include <hyprland/src/desktop/rule/windowRule/WindowRuleEffectContainer.hpp>
#include <hyprland/src/desktop/state/WindowState.hpp>
#include <hyprland/src/desktop/view/Window.hpp>
#include <hyprland/src/event/EventBus.hpp>
#include <hyprland/src/managers/eventLoop/EventLoopManager.hpp>
#include <hyprland/src/pointer/cursor/CursorShapeOverrideController.hpp>
#include <hyprland/src/protocols/ServerDecorationKDE.hpp>
#include <hyprland/src/protocols/XDGDecoration.hpp>
#include <hyprland/src/protocols/XDGShell.hpp>
#include <hyprland/src/render/Renderer.hpp>
#include <hyprland/src/state/MonitorState.hpp>

#include <algorithm>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#include <xcb/xcb.h>
#include <xcb/xcbext.h> // xcb_poll_for_reply

#include "bar.hpp"
#include "state.hpp"

extern "C" {
#include <lua.h>
#include <lauxlib.h>
}

using namespace AtmosBars;

// ── Hyprland's own state, read where it keeps it private ──
// What an app asked through xdg-decoration and KDE's protocol is Hyprland's
// own and private; read through the
// language's rule that explicit instantiations aren't access-checked. Built
// against the exact headers of the Hyprland it loads into (build.sh), so a
// rename there is a failed build, not a wrong read.
namespace {
    template <typename Tag, typename Tag::type Member>
    struct SAccess {
        friend typename Tag::type get(Tag) {
            return Member;
        }
    };
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wnon-template-friend"
    struct SToplevelResource {
        using type = SP<CXdgToplevel> CXDGToplevelResource::*;
        friend type get(SToplevelResource);
    };
    struct SXdgDecorations {
        using type = std::unordered_map<wl_resource*, UP<CXDGDecoration>> CXDGDecorationProtocol::*;
        friend type get(SXdgDecorations);
    };
    struct SKdeDecorations {
        using type = std::vector<UP<CServerDecorationKDE>> CServerDecorationKDEProtocol::*;
        friend type get(SKdeDecorations);
    };
#pragma GCC diagnostic pop
    template struct SAccess<SToplevelResource, &CXDGToplevelResource::m_resource>;
    template struct SAccess<SXdgDecorations, &CXDGDecorationProtocol::m_decorations>;
    template struct SAccess<SKdeDecorations, &CServerDecorationKDEProtocol::m_decos>;
}

int AtmosBars::xdgRequested(PHLWINDOW window) {
    if (!PROTO::xdgDecoration || !window || window->m_isX11 || !window->m_xdgSurface)
        return -1;
    const auto surface = window->m_xdgSurface.lock();
    const auto toplevel = surface ? surface->m_toplevel.lock() : nullptr;
    if (!toplevel)
        return -1;
    const auto& resource = (*toplevel).*get(SToplevelResource{});
    if (!resource)
        return -1;
    const auto& decorations = (*PROTO::xdgDecoration).*get(SXdgDecorations{});
    const auto  it          = decorations.find(resource->resource());
    return it == decorations.end() || !it->second ? -1 : static_cast<int>(it->second->mostRecentlyRequested);
}

int AtmosBars::kdeRequested(PHLWINDOW window) {
    if (!PROTO::serverDecorationKDE || !window || window->m_isX11)
        return -1;
    const auto surface = window->wlSurface() ? window->wlSurface()->resource() : nullptr;
    if (!surface)
        return -1;
    for (const auto& decoration : (*PROTO::serverDecorationKDE).*get(SKdeDecorations{})) {
        if (decoration && decoration->m_surf == surface)
            return static_cast<int>(decoration->m_mostRecentlyRequested);
    }
    return -1;
}

// X11 apps' Motif hints, over a connection of the plugin's own to XWayland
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
    x.made       = std::async(std::launch::async, [name = std::string{display}] { return xcb_connect(name.c_str(), nullptr); });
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
        const auto reply = HyprlandAPI::invokeHyprctlCommand("eval", code);
        if (reply != "ok")
            Log::logger->log(Log::ERR, "[atmos-bars] hyprland.lua said: {}", reply);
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

void AtmosBars::tellAtmos(const std::string& line) {
    const char* runtime = std::getenv("XDG_RUNTIME_DIR");
    if (!runtime || !*runtime)
        return;
    const auto path = std::string{runtime} + "/atmos/control";
    // Never waits: no Atmos listening is no one to tell (ENXIO).
    const int fd = open(path.c_str(), O_WRONLY | O_NONBLOCK | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0)
        return;
    struct stat info {};
    if (fstat(fd, &info) == 0 && S_ISFIFO(info.st_mode))
        (void)!write(fd, line.data(), line.size());
    close(fd);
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
    return window->m_class == "atmos" || (window->m_class.empty() && window->m_initialClass == "atmos");
}

static void onWindowOpen(PHLWINDOW window) {
    if (!window || atmosOwn(window) || barOf(window))
        return;
    auto bar     = makeUnique<CAtmosBar>(window);
    bar->m_self  = bar;
    WP<CAtmosBar> weak = bar;
    g_bars->bars.push_back(weak);
    HyprlandAPI::addWindowDecoration(g_bars->handle, window, std::move(bar));
    HyprlandAPI::addWindowDecoration(g_bars->handle, window, makeUnique<CAtmosEdge>(window, weak));
}

static void onWindowRules(PHLWINDOW window) {
    if (auto* bar = barOf(window)) {
        bar->recheck();
        window->updateWindowDecos();
    }
}

// ── hl.plugin.atmos_bars ──

// style{ ink = 0xRRGGBB, surface = 0xRRGGBB, opacity = 0–1, solid = bool, black = bool, font = "…" }
static int luaStyle(lua_State* L) {
    if (!g_bars || !lua_istable(L, 1)) {
        lua_pushboolean(L, 0);
        return 1;
    }
    SLook      look   = g_bars->look;
    const auto colour = [L](const char* key, uint32_t& out) {
        if (lua_getfield(L, 1, key) == LUA_TNUMBER && lua_isinteger(L, -1)) {
            const auto value = lua_tointeger(L, -1);
            if (value >= 0 && value <= 0xffffff)
                out = static_cast<uint32_t>(value);
        }
        lua_pop(L, 1);
    };
    const auto flag = [L](const char* key, bool& out) {
        if (lua_getfield(L, 1, key) == LUA_TBOOLEAN)
            out = lua_toboolean(L, -1);
        lua_pop(L, 1);
    };
    colour("ink", look.ink);
    colour("surface", look.surface);
    if (lua_getfield(L, 1, "opacity") == LUA_TNUMBER) {
        const auto value = lua_tonumber(L, -1);
        if (value >= 0 && value <= 1)
            look.opacity = value;
    }
    lua_pop(L, 1);
    flag("solid", look.solid);
    flag("black", look.black);
    if (lua_getfield(L, 1, "font") == LUA_TSTRING) {
        size_t      length = 0;
        const char* text   = lua_tolstring(L, -1, &length);
        if (text && length <= 400)
            look.font = fontFamilies({text, length});
    }
    lua_pop(L, 1);
    if (!(look == g_bars->look)) {
        g_bars->look = look;
        ++g_bars->lookVersion;
        for (auto& bar : g_bars->bars) {
            if (bar)
                bar->restyle();
        }
    }
    lua_pushboolean(L, 1);
    return 1;
}

// state(address, "window" | "snapped" | "maximised")
static int luaState(lua_State* L) {
    const char* address = lua_tostring(L, 1);
    const char* word    = lua_tostring(L, 2);
    auto*       bar     = g_bars && address ? barAt(address) : nullptr;
    const auto  state   = word ? stateOf(word) : std::nullopt;
    if (bar && state)
        bar->setState(*state);
    lua_pushboolean(L, bar && state);
    return 1;
}

// height(address): the bar's height in points while it's there, else 0
static int luaHeight(lua_State* L) {
    const char* address = lua_tostring(L, 1);
    auto*       bar     = g_bars && address ? barAt(address) : nullptr;
    lua_pushinteger(L, bar && bar->shown() ? static_cast<lua_Integer>(BAR_HEIGHT) : 0);
    return 1;
}

// ── The plugin ──

APICALL EXPORT std::string PLUGIN_API_VERSION() {
    return HYPRLAND_API_VERSION;
}

APICALL EXPORT PLUGIN_DESCRIPTION_INFO PLUGIN_INIT(HANDLE handle) {
    const std::string HASH        = __hyprland_api_get_hash();
    const std::string CLIENT_HASH = __hyprland_api_get_client_hash();
    if (HASH != CLIENT_HASH) {
        HyprlandAPI::addNotification(handle, "[atmos-bars] Built for another Hyprland: the bars are off until it's built again (log out and in after an update)",
                                     CHyprColor{1.0, 0.2, 0.2, 1.0}, 8000);
        throw std::runtime_error("[atmos-bars] version mismatch");
    }

    g_bars            = makeUnique<SBarsState>();
    g_bars->handle    = handle;
    g_bars->noBarRule = Desktop::Rule::windowEffects()->registerEffect("atmos_bars:no_bar");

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

    if (Config::mgr()->type() != Config::CONFIG_LEGACY) {
        HyprlandAPI::addLuaFunction(handle, "atmos_bars", "style", luaStyle);
        HyprlandAPI::addLuaFunction(handle, "atmos_bars", "state", luaState);
        HyprlandAPI::addLuaFunction(handle, "atmos_bars", "height", luaHeight);
    }

    for (auto& window : Desktop::windowState()->windows()) {
        if (window->m_isMapped && !window->isHidden())
            onWindowOpen(window);
    }

    return {"atmos-bars", "Atmos's title bar on every app's window", "Atmos", "1.0"};
}

APICALL EXPORT void PLUGIN_EXIT() {
    if (!g_bars)
        return;
    if (g_bars->flushSeq)
        g_pEventLoopManager->removeDoLater(g_bars->flushSeq);
    g_bars->flushSeq = 0;
    g_bars->rechecks.clear();
    g_bars->lua.clear();
    if (g_bars->cursorOwner) {
        Pointer::Cursor::overrideController->unsetOverride(Pointer::Cursor::CURSOR_OVERRIDE_UNKNOWN);
        g_bars->cursorOwner = nullptr;
    }
    g_bars->listeners.clear();
    for (auto& monitor : State::monitorState()->monitors())
        monitor->m_scheduledRecalc = true;
    g_pHyprRenderer->m_renderPass.removeAllOfType("CAtmosBarPassElement");
    g_pHyprRenderer->m_renderPass.removeAllOfType("CAtmosEdgePassElement");
    Desktop::Rule::windowEffects()->unregisterEffect(g_bars->noBarRule);
    if (g_bars->x11.conn) {
        xcb_disconnect(g_bars->x11.conn);
        g_bars->x11.conn = nullptr;
    }
    // A connection still being made is waited for (a moment: XWayland's socket is local), never left to finish unloaded.
    if (g_bars->x11.connecting) {
        if (auto* conn = g_bars->x11.made.get())
            xcb_disconnect(conn);
        g_bars->x11.connecting = false;
    }
}
