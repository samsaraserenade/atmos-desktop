#pragma once
// What the bars keep: Atmos's look, the bars, the icons, the rule they add,
// effects' art on windows, and what waits for the next turn of Hyprland's loop.
// Made before the config is first read (AtmosBars::init), started later (start).
#include "../defines.hpp"
#include "../helpers/signal/Signal.hpp"
#include "../managers/eventLoop/EventLoopTimer.hpp"

#include <chrono>
#include <cstdint>
#include <future>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

#include "apps.hpp"
#include "art.hpp"
#include "look.hpp"

class CAtmosBar;
class CAtmosArt;
class CXWaylandSurface;

namespace Hyprgraphics {
    class CImage;
}

struct SBarsState {
    // Taken to the windows (start), not yet or no longer (stop): until then hl.atmos only keeps what it's told.
    bool                                                                    started = false;
    AtmosBars::SLook                                                        look;
    uint64_t                                                                lookVersion = 1;
    uint32_t                                                                noBarRule   = 0;
    std::vector<WP<CAtmosBar>>                                              bars;
    UP<AtmosBars::CAppIcons>                                                icons; // made at start, with the environment as it is then
    // Icons as images, by file and size in pixels (an SVG is drawn at the size shown).
    std::unordered_map<std::string, std::shared_ptr<Hyprgraphics::CImage>> images;
    // The bar whose top edge set the pointer's shape (one at a time).
    CAtmosBar*                                                              cursorOwner = nullptr;
    // For the next turn of the loop: bars to look at again, Lua to run.
    std::vector<WP<CAtmosBar>>                                              rechecks;
    std::vector<std::string>                                                lua;
    uint64_t                                                                flushSeq = 0;
    std::vector<CHyprSignalListener>                                        listeners;
    // Effects' pixel art (art.hpp) by window's stable id, as main.js last wrote it, and the decorations drawing it.
    std::unordered_map<uint64_t, std::vector<AtmosBars::SArt>>             art;
    std::vector<WP<CAtmosArt>>                                              artworks;
    // When art() last read it, and what takes it away once Atmos stops saying it again (gone, or crashed).
    std::chrono::steady_clock::time_point                                   artRead;
    SP<CEventLoopTimer>                                                     artTimer;
    // The bars' own connection to XWayland (x11Connection), and _MOTIF_WM_HINTS's atom on it.
    struct {
        struct xcb_connection_t*                             conn      = nullptr;
        uint32_t                                             motifAtom = 0;
        std::optional<unsigned int>                          atomCookie;
        std::optional<std::chrono::steady_clock::time_point> lastTry;
        bool                                                 connecting = false;
        std::future<struct xcb_connection_t*>                made; // the connection being made, on its own thread
    } x11;
};

inline UP<SBarsState> g_bars;

namespace AtmosBars {
    /** Runs Lua in hyprland.lua's state (hyprctl eval's way), on the next turn of the loop. */
    void runLua(const std::string& code);
    /** Looks at a bar again on the next turn of the loop. */
    void recheckLater(WP<CAtmosBar> bar);
    /** One line to Atmos's control channel ($XDG_RUNTIME_DIR/atmos/control), if Atmos is listening. */
    bool tellAtmos(const std::string& line); // written whole, or false (no Atmos listening, the pipe full)
    /** What a Wayland app asked for through xdg-decoration and KDE's protocol (-1: never used it). */
    int  xdgRequested(PHLWINDOW window);
    int  kdeRequested(PHLWINDOW window);
    /** An X11 window's XWayland surface (Hyprland's X11 backend keeps it private); none for a Wayland one. */
    SP<CXWaylandSurface> xwaylandSurfaceOf(const PHLWINDOW& window);
    /** The bars' connection to XWayland (an xcb_connection_t*), for a window's Motif hints; null while it's
        being made (on a thread of its own: call again) or without one. */
    void*    x11Connection();
    /** Whether there's an XWayland to connect to at all. */
    bool     x11Possible();
    /** _MOTIF_WM_HINTS's atom once XWayland has answered, else 0. */
    uint32_t motifAtom();
}
