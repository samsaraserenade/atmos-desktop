// A window drawn at another size than the window is (15 Nov 2026: "half of the window ... becomes glitched and
// transparent": Sable's window 1832 × 1316, its picture 1092 × 1035 in the top left corner, the rest of the window its
// empty glass; it stayed so until the window was resized by hand).
//
// Hyprland tells a window its size once, as the size changes (CWindow::sendWindowSize: nothing is sent when the size
// is the one it last said), and never looks at what the app then draws. An app that ends at another size (Chromium,
// after its own maximise request from a double-click on its title bar is undone and Atmos's put in its place, all
// within a tick or two) stays there: nothing says the size again until it next changes.
//
// So, twice a second, every app's window is looked at: its size, and the size of what it last drew (its xdg geometry,
// or its surface). Different twice running, with nothing in hand that would explain it (a size still animating, a
// drag, a fullscreen window): its size is said again, as a resize by hand would. A few times for any one size, no
// more: an app that won't be that size (a terminal's whole cells, a player's shape, a smallest size) is left alone.
#include "sizes.hpp"

#include "../debug/log/Logger.hpp"
#include "../desktop/state/WindowState.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../layout/LayoutManager.hpp"
#include "../managers/eventLoop/EventLoopManager.hpp"
#include "../managers/eventLoop/EventLoopTimer.hpp"
#include "../managers/fullscreen/FullscreenController.hpp"
#include "../protocols/XDGShell.hpp"
#include "../protocols/core/Compositor.hpp"

#include <chrono>
#include <cmath>
#include <unordered_map>

namespace {
    constexpr auto   EVERY = std::chrono::milliseconds(500);
    constexpr double SLACK = 2;  // points: rounding at a fractional scale is never more
    constexpr int    TIMES = 3;  // said again this often for one size, then left

    struct SSeen {
        Vector2D size;      // the window's, when last looked at
        int      wrong = 0; // looks running with its picture another size
        int      said  = 0; // times its size was said again, at this size
    };

    struct {
        SP<CEventLoopTimer>                 timer;
        std::unordered_map<uintptr_t, SSeen> seen; // by window (its address: only ever compared, never followed)
    } g_sizes;

    /** The size of what `window` last drew, in layout points; none when it has drawn nothing to go by. */
    std::optional<Vector2D> drawn(const PHLWINDOW& window) {
        // What the app said its window is (xdg geometry), through Hyprland's backend for it.
        if (const auto geometry = window->backend().geometry().box; geometry.w >= 1 && geometry.h >= 1)
            return geometry.size();
        const auto surface = window->wlSurface() ? window->wlSurface()->resource() : nullptr;
        if (!surface || surface->m_current.size.x < 1 || surface->m_current.size.y < 1)
            return std::nullopt;
        return surface->m_current.size;
    }

    void look() {
        const auto dragged = g_layoutManager && g_layoutManager->dragController() ? g_layoutManager->dragController()->target() : nullptr;
        std::unordered_map<uintptr_t, SSeen> next;
        for (const auto& window : Desktop::windowState()->windows()) {
            if (!window || !validMapped(window) || window->isHidden() || window->backend().isX11())
                continue;
            if (Fullscreen::controller()->getFullscreenModes(window).internal != Fullscreen::FSMODE_NONE)
                continue;
            const auto key  = reinterpret_cast<uintptr_t>(window.get());
            const auto size = window->sizeAnimation()->goal();
            SSeen      seen = g_sizes.seen.contains(key) ? g_sizes.seen[key] : SSeen{.size = size};
            if (std::abs(seen.size.x - size.x) > 0.5 || std::abs(seen.size.y - size.y) > 0.5)
                seen = SSeen{.size = size};
            const auto got   = drawn(window);
            const bool busy  = window->sizeAnimation()->isBeingAnimated() || (dragged && dragged == window->layoutTarget());
            const bool wrong = got && !busy && (std::abs(got->x - size.x) > SLACK || std::abs(got->y - size.y) > SLACK);
            seen.wrong       = wrong ? seen.wrong + 1 : 0;
            if (seen.wrong >= 2 && seen.said < TIMES) {
                seen.wrong = 0;
                ++seen.said;
                LOG(Log::WARN, "[atmos-bars] {} is {}x{} but drew {}x{}: its size said again ({} of {})", window->metadata().appID(), (int)size.x, (int)size.y, (int)got->x,
                                 (int)got->y, seen.said, TIMES);
                window->sendWindowSize(true);
            }
            next[key] = seen;
        }
        g_sizes.seen = std::move(next);
    }
}

void AtmosBars::Sizes::start() {
    if (g_sizes.timer)
        return;
    g_sizes.timer = makeShared<CEventLoopTimer>(EVERY, [](SP<CEventLoopTimer> self, void*) {
        look();
        self->updateTimeout(EVERY);
    }, nullptr);
    g_pEventLoopManager->addTimer(g_sizes.timer);
}

void AtmosBars::Sizes::stop() {
    if (g_sizes.timer) {
        g_sizes.timer->cancel();
        if (g_pEventLoopManager)
            g_pEventLoopManager->removeTimer(g_sizes.timer);
    }
    g_sizes.timer = nullptr;
    g_sizes.seen.clear();
}
