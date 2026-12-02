#pragma once
// The desktop as a canvas (11 Nov: "could you make my background essentially an infinite canvas? So as well as being
// able to move the windows I can also move essentially my view on their positions as a whole"). Hyprland has no view
// to move, so the windows move instead, all by the same amount, as the pointer does: what you see is the view moving
// over them. hyprland.lua (atmosCanvas) says which windows (the apps' on the workspace, never the desktop or the
// shell's own); this follows the pointer with them until the button is let go, each moved at once (no animation), so
// they keep up with the pointer frame by frame.
#define WLR_USE_UNSTABLE

#include "../desktop/DesktopTypes.hpp"
#include "../defines.hpp"

#include <string_view>
#include <vector>

namespace AtmosBars::Canvas {
    /** Listens for the pointer and its buttons (doing nothing until follow); from now on the window kept under
        (keepUnder) is refused raising. */
    void start();
    /** Stops listening, and raises nothing refused; a pan under way ends where it is. */
    void stop();
    /** Whether raising `window` is refused (it's kept under the apps: keep_under). CWindowState::moveToZ asks. */
    bool refusesRaise(const PHLWINDOW& window);
    /**
     * Never raise `window` (none: raise every one again), Hyprland's own raises refused: the desktop while it stays
     * under the apps (hyprland.lua atmosCanvas says which, and lets go while Atmos brings it forward). Hyprland raises
     * a floating window clicked, on every press, so the desktop came over the apps for a frame or more, until put back
     * (11 Nov: "sometimes the windows seem to flash for a second when i drag the desktop around").
     */
    void keepUnder(const PHLWINDOW& window);
    /**
     * From now until a button is let go, `windows` moved with the pointer, at once. False (nothing done) with no
     * button held now (let go before this was asked: a click), or none of them a floating window shown.
     */
    bool follow(const std::vector<PHLWINDOW>& windows);
    /** What's held back (ATMOS_BARS_WITHOUT: "all", or the names of what: "keep", "zoom"), should it ever need to be. */
    bool holdingBack(std::string_view what);
}
