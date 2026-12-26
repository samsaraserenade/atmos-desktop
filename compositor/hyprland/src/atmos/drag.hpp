#pragma once
// Windows dragged and resized, as Atmos has it (a 20 ms timer in hyprland.lua until 22 Dec 2026): which
// windows are never resized from their edges, and hyprland.lua told of a drag as it begins, meets the screen's edge
// and ends (its atmosSnap says where it snaps).
#include "../desktop/DesktopTypes.hpp"
#include "../helpers/math/Math.hpp"

#include <optional>
#include <utility>
#include <vector>

namespace Layout {
    enum eRectCorner : uint8_t;
}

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

    /**
     * The line between windows side by side (or one above the other), the least gap between them or none: pulled from
     * its middle, every window along it is resized at once and the gap stays. Nearer one's edge it's that window's
     * alone; with no room for both (snapped, edge to edge), it's always the line's.
     */
    struct SSeam {
        bool                                                   upright = false; // between left and right
        std::vector<std::pair<PHLWINDOW, Layout::eRectCorner>> sides;           // each by the edge on the line
    };
    /** The one under the pointer at `at`, or none. */
    std::optional<SSeam> seamAt(const Vector2D& at);
    /** The pointer's shape for it; `edge`: a window's own edge has it instead. */
    void hover(const std::optional<SSeam>& seam, bool edge);
    /** Taken hold of, until the button is let go. */
    void pull(const SSeam& seam);
    /** The window grid's step in points (0: off), whose half is the least gap. */
    void lines(double step);
}
