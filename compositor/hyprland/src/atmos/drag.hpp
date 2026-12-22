#pragma once
// Windows dragged and resized, as Atmos has it (a 20 ms timer in hyprland.lua until 22 Dec 2026): which
// windows are never resized from their edges, and hyprland.lua told of a drag as it begins, meets the screen's edge
// and ends (its atmosSnap says where it snaps).
#include "../desktop/DesktopTypes.hpp"

namespace AtmosBars::Drag {
    /** Listens for drags. */
    void start();
    void stop();
    /** The window being moved now, or none. */
    PHLWINDOW window();
    /**
     * Whether `window` is one of the shell's or the desktop: exactly the size Atmos gives it, so its edges never
     * resize it, show no resize cursor and reach no further than it does (InputManager.cpp, ViewHitTester.cpp).
     * By class and title: another app posing as one only loses its own edges.
     */
    bool fixed(const PHLWINDOW& window);
}
