// The desktop as a canvas: see canvas.hpp.
#include "canvas.hpp"
#include "zoom.hpp"

#include "../debug/log/Logger.hpp"
#include "../desktop/state/WindowState.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../event/EventBus.hpp"
#include "../layout/LayoutManager.hpp"
#include "../layout/target/Target.hpp"
#include "../managers/eventLoop/EventLoopManager.hpp"
#include "../managers/eventLoop/EventLoopTimer.hpp"
#include "../managers/input/InputManager.hpp"

#include <chrono>
#include <cmath>
#include <cstdlib>
#include <string_view>

using namespace AtmosBars;

namespace {
    struct SCanvas {
        std::vector<PHLWINDOWREF> windows;
        Vector2D                  last;
        bool                      following = false;
        // The pointer's way not yet given to the windows (12 Nov): a mouse says where it is up to 1,000 times a
        // second, and each time every window was moved (its layout, its damage, its place told to an X11 app). Now
        // they're moved at most every MOVE_MS, by all the pointer has gone since: the same places on every frame
        // drawn, a quarter of the moves or fewer.
        Vector2D                                pending;
        std::chrono::steady_clock::time_point   movedAt;
        SP<CEventLoopTimer>                     timer;
        CHyprSignalListener       moved;
        CHyprSignalListener       button;
    };
    SCanvas g_canvas;

    // The window raising refuses (keepUnder; CWindowState::moveToZ asks refusesRaise). It was a hook on Hyprland's
    // moveToZ while this was a plugin (one passing its window on as a copy crashed Hyprland, 11 Nov); built in, it's
    // a question moveToZ asks.
    PHLWINDOWREF g_keptUnder;
    bool         g_keeping = false; // started, and not held back (ATMOS_BARS_WITHOUT=keep)


    // A window the pan can move: shown (every window floats).
    SP<Layout::ITarget> movable(const PHLWINDOW& window) {
        if (!window || !validMapped(window) || window->isHidden())
            return nullptr;
        return window->layoutTarget();
    }

    // Each moved by `by`, at once: as Hyprland moves the window you drag (DefaultFloatingAlgorithm::moveTarget, then
    // warpPositionSize), so nothing glides behind the pointer.
    void moveAll(const Vector2D& by) {
        for (auto& weak : g_canvas.windows) {
            auto target = movable(weak.lock());
            if (!target)
                continue;
            g_layoutManager->moveTarget(by, target);
            target->warpPositionSize();
        }
    }

    constexpr int MOVE_MS = 4;

    /** What the pointer has gone since the windows last moved, given to them now, in whole points (the rest kept). */
    void flush() {
        const Vector2D by = {std::trunc(g_canvas.pending.x), std::trunc(g_canvas.pending.y)};
        g_canvas.pending  = g_canvas.pending - by;
        g_canvas.movedAt  = std::chrono::steady_clock::now();
        if (by.x != 0 || by.y != 0)
            moveAll(by);
    }

    /** The pointer gone `by` further. */
    void went(const Vector2D& by) {
        g_canvas.pending = g_canvas.pending + by;
        // At once if they haven't moved for MOVE_MS; else when that's up (the timer), with whatever has come by then.
        const auto since = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - g_canvas.movedAt).count();
        if (since >= MOVE_MS || !g_canvas.timer)
            flush();
        else
            g_canvas.timer->updateTimeout(std::chrono::milliseconds(MOVE_MS - since));
    }

    void end() {
        if (g_canvas.following)
            flush();
        if (g_canvas.timer)
            g_canvas.timer->updateTimeout(std::nullopt);
        g_canvas.following = false;
        g_canvas.pending   = {};
        g_canvas.windows.clear();
    }
}

bool Canvas::refusesRaise(const PHLWINDOW& window) {
    return g_keeping && window && !g_keptUnder.expired() && g_keptUnder.get() == window.get();
}

void Canvas::start() {
    if (g_canvas.moved)
        return;
    // The window kept under is refused raising (refusesRaise, asked by CWindowState::moveToZ), unless held back.
    g_keeping = !Canvas::holdingBack("keep");
    g_canvas.moved = Event::bus()->m_events.input.mouse.move.listen([](Vector2D at, Event::SCallbackInfo&) {
        if (!g_canvas.following)
            return;
        const Vector2D by = at - g_canvas.last;
        g_canvas.last     = at;
        went(by);
    });
    g_canvas.timer = makeShared<CEventLoopTimer>(std::nullopt, [](SP<CEventLoopTimer>, void*) {
        if (g_canvas.following)
            flush();
    }, nullptr);
    g_pEventLoopManager->addTimer(g_canvas.timer);
    g_canvas.button = Event::bus()->m_events.input.mouse.button.listen([](IPointer::SButtonEvent event, Event::SCallbackInfo&) {
        if (g_canvas.following && event.state == WL_POINTER_BUTTON_STATE_RELEASED)
            end();
    });
}

void Canvas::stop() {
    end();
    g_canvas.moved.reset();
    g_canvas.button.reset();
    if (g_canvas.timer) {
        g_canvas.timer->cancel();
        g_pEventLoopManager->removeTimer(g_canvas.timer);
    }
    g_canvas.timer = nullptr;
    g_keptUnder.reset();
    g_keeping = false;
}

void Canvas::keepUnder(const PHLWINDOW& window) {
    g_keptUnder = window;
}

bool Canvas::follow(const std::vector<PHLWINDOW>& windows) {
    // Asked a moment after the press (by way of the desktop page and Atmos): the button may be up already.
    if (!g_canvas.moved || !g_pInputManager->hasHeldButtons())
        return false;
    std::vector<PHLWINDOWREF> kept;
    for (const auto& window : windows) {
        if (movable(window))
            kept.emplace_back(window);
    }
    if (kept.empty())
        return false;
    g_canvas.windows   = std::move(kept);
    g_canvas.last      = g_pInputManager->getMouseCoordsInternal();
    g_canvas.pending   = {};
    g_canvas.movedAt   = std::chrono::steady_clock::now() - std::chrono::milliseconds(MOVE_MS);
    g_canvas.following = true;
    return true;
}

bool Canvas::takesMotion(const Vector2D& delta) {
    if (g_canvas.following) {
        went(delta);
        return true;
    }
    return Zoom::drag(delta);
}

bool Canvas::holdingBack(std::string_view what) {
    const char* value = std::getenv("ATMOS_BARS_WITHOUT");
    if (!value)
        return false;
    const std::string_view said{value};
    return said == "all" || said.find(what) != std::string_view::npos;
}

