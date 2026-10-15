#pragma once
// What the plugin keeps: Atmos's look, the bars, the icons, the rule it adds,
// and what waits for the next turn of Hyprland's loop.
#include <hyprland/src/plugins/PluginAPI.hpp>
#include <hyprland/src/helpers/signal/Signal.hpp>

#include <chrono>
#include <cstdint>
#include <future>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

#include "apps.hpp"
#include "look.hpp"

class CAtmosBar;

namespace Hyprgraphics {
    class CImage;
}

struct SBarsState {
    HANDLE                                                                  handle = nullptr;
    AtmosBars::SLook                                                        look;
    uint64_t                                                                lookVersion = 1;
    uint32_t                                                                noBarRule   = 0;
    std::vector<WP<CAtmosBar>>                                              bars;
    AtmosBars::CAppIcons                                                    icons{AtmosBars::SAppEnv::fromProcess()};
    // Icons as images, by file and size in pixels (an SVG is drawn at the size shown).
    std::unordered_map<std::string, std::shared_ptr<Hyprgraphics::CImage>> images;
    // The bar whose top edge set the pointer's shape (one at a time).
    CAtmosBar*                                                              cursorOwner = nullptr;
    // For the next turn of the loop: bars to look at again, Lua to run.
    std::vector<WP<CAtmosBar>>                                              rechecks;
    std::vector<std::string>                                                lua;
    uint64_t                                                                flushSeq = 0;
    std::vector<CHyprSignalListener>                                        listeners;
    // The plugin's own connection to XWayland (x11Connection), and _MOTIF_WM_HINTS's atom on it.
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
    void tellAtmos(const std::string& line);
    /** What a Wayland app asked for through xdg-decoration and KDE's protocol (-1: never used it). */
    int  xdgRequested(PHLWINDOW window);
    int  kdeRequested(PHLWINDOW window);
    /** The plugin's connection to XWayland (an xcb_connection_t*), for a window's Motif hints; null while it's
        being made (on a thread of its own: call again) or without one. */
    void*    x11Connection();
    /** Whether there's an XWayland to connect to at all. */
    bool     x11Possible();
    /** _MOTIF_WM_HINTS's atom once XWayland has answered, else 0. */
    uint32_t motifAtom();
}
