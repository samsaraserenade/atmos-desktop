// Windows dragged and resized: see drag.hpp.
#include "drag.hpp"

#include "../desktop/view/window/Window.hpp"
#include "../layout/LayoutManager.hpp"
#include "../layout/supplementary/DragController.hpp"
#include "../managers/input/InputManager.hpp"
#include "../output/Monitor.hpp"
#include "../state/MonitorState.hpp"
#include "apps.hpp"
#include "pane.hpp"
#include "state.hpp"

#include <algorithm>
#include <array>
#include <format>
#include <string_view>

using namespace AtmosBars;

namespace {
    // shell-windows.cjs SHELL_TITLES and DESKTOP_TITLE (linux/tests/hyprland.test.cjs holds them to it).
    constexpr std::array<std::string_view, 7> FIXED = {"ATMOS", "Atmos Taskbar", "Atmos Command Bar", "Atmos Switcher", "Atmos Flyout", "Atmos Snip", "Atmos Leave"};

    constexpr double EDGE = 2; // points from the screen's edge the pointer has to be within (hyprland.lua SNAP_EDGE)

    struct {
        PHLWINDOWREF                     window; // the one being moved, from its drag's beginning to its end
        bool                             atEdge = false;
        std::vector<CHyprSignalListener> listeners;
    } g_drag;

    bool onEdge(const Vector2D& at) {
        const auto monitor = State::monitorState()->query().vec(at).run();
        if (!monitor)
            return false;
        const Vector2D from = monitor->m_position, size = monitor->m_size;
        return at.x <= from.x + EDGE || at.x >= from.x + size.x - 1 - EDGE || at.y <= from.y + EDGE;
    }

    void began() {
        const auto drag   = g_layoutManager->dragController().get();
        const auto target = drag->target();
        const auto window = target ? target->window() : nullptr;
        g_drag.window.reset();
        g_drag.atEdge = false;
        if (!window || drag->mode() != MBIND_MOVE)
            return;
        g_drag.window = window;
        const auto at = g_pInputManager->getMouseCoordsInternal();
        const CBox is = window->getWindowMainSurfaceBox();
        runLua(std::format("atmosSnap.began('{}', {:.0f}, {:.0f}, {:.0f}, {:.0f}, {:.0f}, {:.0f})", address(reinterpret_cast<uintptr_t>(window.get())), at.x, at.y, is.x, is.y,
                           is.w, is.h));
    }

    // Said only while the pointer is at an edge, and once as it leaves: a drag about the screen says nothing.
    void moved() {
        if (g_drag.window.expired())
            return;
        const auto at     = g_pInputManager->getMouseCoordsInternal();
        const bool atEdge = onEdge(at);
        if (atEdge || g_drag.atEdge)
            runLua(std::format("atmosSnap.moved({:.0f}, {:.0f})", at.x, at.y));
        g_drag.atEdge = atEdge;
    }

    void ended() {
        if (!g_drag.window)
            return;
        Pane::hide();
        g_drag.window.reset();
        g_drag.atEdge = false;
        const auto at = g_pInputManager->getMouseCoordsInternal();
        runLua(std::format("atmosSnap.ended({:.0f}, {:.0f})", at.x, at.y));
    }
}

PHLWINDOW Drag::window() {
    return g_drag.window.lock();
}

bool Drag::fixed(const PHLWINDOW& window) {
    return window && window->metadata().appID() == "atmos" && std::ranges::contains(FIXED, std::string_view{window->metadata().title()});
}

void Drag::start() {
    if (!g_drag.listeners.empty())
        return;
    auto& events = g_layoutManager->dragController()->m_events;
    g_drag.listeners.push_back(events.began.listen([] { began(); }));
    g_drag.listeners.push_back(events.motion.listen([] { moved(); }));
    g_drag.listeners.push_back(events.ended.listen([] { ended(); }));
}

void Drag::stop() {
    g_drag.listeners.clear();
    Pane::hide();
    g_drag.window.reset();
    g_drag.atEdge = false;
}
