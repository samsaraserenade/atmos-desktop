// Windows dragged and resized: see drag.hpp.
#include "drag.hpp"

#include "../desktop/state/FocusState.hpp"
#include "../desktop/state/ViewHitTester.hpp"
#include "../desktop/state/ViewState.hpp"
#include "../desktop/state/WindowState.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../layout/LayoutManager.hpp"
#include "../layout/supplementary/DragController.hpp"
#include "../managers/fullscreen/FullscreenController.hpp"
#include "../managers/input/InputManager.hpp"
#include "../output/Monitor.hpp"
#include "../pointer/cursor/CursorShapeOverrideController.hpp"
#include "../state/MonitorState.hpp"
#include "apps.hpp"
#include "atmos.hpp"
#include "pane.hpp"
#include "state.hpp"
#include "zoom.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <format>
#include <string_view>
#include <utility>

using namespace AtmosBars;

namespace {
    // shell-windows.cjs SHELL_TITLES and DESKTOP_TITLE (linux/tests/hyprland.test.cjs holds them to it).
    constexpr std::array<std::string_view, 8> FIXED = {"ATMOS", "Atmos Taskbar", "Atmos Command Bar", "Atmos Switcher", "Atmos Flyout", "Atmos Snip", "Atmos Leave", "Atmos Notification"};

    constexpr double EDGE = 2; // points from the screen's edge the pointer has to be within (hyprland.lua SNAP_EDGE)

    struct {
        PHLWINDOWREF                     window; // the one being moved, from its drag's beginning to its end
        bool                             atEdge = false;
        std::vector<CHyprSignalListener> listeners;
    } g_drag;

    constexpr double TIGHT = 8;    // a gap no wider than this has no room for each window's own edge
    constexpr double SLACK = 1.5;  // edges this near each other are on one line
    constexpr double ENDS  = 10;   // from a line's ends the corners' own

    double                gap     = 32; // the least between windows (hyprland.lua atmosGrid)
    bool                  hovered = false;
    std::vector<PHLWINDOWREF> pulled;

    std::string addressOf(const PHLWINDOW& window) {
        return address(reinterpret_cast<uintptr_t>(window.get()));
    }

    struct SSpan {
        PHLWINDOW window;
        double    near, far;   // its edges across the line
        double    start, end;  // along it
        bool      meets(const SSpan& other) const {
            return start < other.end - SLACK && other.start < end - SLACK;
        }
    };

    std::optional<Drag::SSeam> seamAlong(bool upright, const std::vector<std::pair<PHLWINDOW, CBox>>& windows, const PHLWINDOW& top, const Vector2D& at) {
        std::vector<SSpan> spans;
        for (const auto& [window, box] : windows) {
            spans.push_back(upright ? SSpan{window, box.x, box.x + box.w, box.y, box.y + box.h} : SSpan{window, box.y, box.y + box.h, box.x, box.x + box.w});
        }
        const double across = upright ? at.x : at.y, along = upright ? at.y : at.x;
        for (const auto& before : spans) {
            for (const auto& after : spans) {
                const double wide = after.near - before.far;
                if (before.window == after.window || wide < -SLACK || wide > gap + SLACK)
                    continue;
                if (along < std::max(before.start, after.start) + ENDS || along > std::min(before.end, after.end) - ENDS)
                    continue;
                const bool tight = wide <= TIGHT;
                if (tight) {
                    // The line itself, and as far as the edge of the one on top reaches over the other.
                    const bool on = across >= before.far - 4 && across <= after.near + 4;
                    const bool reach = (top == before.window && across > before.far) || (top == after.window && across < after.near);
                    if (!on && !reach)
                        continue;
                } else {
                    const double own = std::min(8.0, wide / 4);
                    if (across < before.far + own || across > after.near - own)
                        continue;
                }
                // Nothing else over it there.
                if (top && !Drag::fixed(top) && top != before.window && top != after.window)
                    continue;
                // Every window on the line that meets one already on it, from the other side.
                std::vector<const SSpan*> befores = {&before}, afters = {&after};
                const auto                meets   = [](const std::vector<const SSpan*>& on, const SSpan& span) { return std::ranges::any_of(on, [&](const auto* one) { return one->meets(span); }); };
                for (bool more = true; more;) {
                    more = false;
                    for (const auto& span : spans) {
                        if (std::abs(span.far - before.far) <= SLACK && !std::ranges::contains(befores, &span) && meets(afters, span)) {
                            befores.push_back(&span);
                            more = true;
                        } else if (std::abs(span.near - after.near) <= SLACK && !std::ranges::contains(afters, &span) && meets(befores, span)) {
                            afters.push_back(&span);
                            more = true;
                        }
                    }
                }
                Drag::SSeam seam = {.upright = upright};
                for (const auto* one : befores)
                    seam.sides.emplace_back(one->window, upright ? Layout::CORNER_RIGHT : Layout::CORNER_BOTTOM);
                for (const auto* one : afters)
                    seam.sides.emplace_back(one->window, upright ? Layout::CORNER_LEFT : Layout::CORNER_TOP);
                return seam;
            }
        }
        return std::nullopt;
    }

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
        if (!pulled.empty()) {
            for (const auto& window : std::exchange(pulled, {})) {
                if (!window)
                    continue;
                const auto least = window->layoutTarget()->minSize().value_or(Vector2D{});
                runLua(std::format("atmosSnap.stretched('{}', {:.0f}, {:.0f})", addressOf(window.lock()), std::ceil(least.x), std::ceil(least.y)));
            }
            return;
        }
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

void Drag::lines(double step) {
    gap = step > 0 ? step / 2 : 32;
}

std::optional<Drag::SSeam> Drag::seamAt(const Vector2D& at) {
    if (Zoom::active())
        return std::nullopt;
    std::vector<std::pair<PHLWINDOW, CBox>> windows;
    for (const auto& window : Desktop::windowState()->windows()) {
        if (!validMapped(window) || window->isHidden() || !window->m_workspace || !window->m_workspace->visible() || fixed(window) || window->backend().traits().overrideRedirect ||
            Fullscreen::controller()->isFullscreen(window))
            continue;
        CBox         box = window->geometricBox(Desktop::View::IGeometric::GEOMETRIC_CURRENT);
        const double bar = AtmosBars::height(addressOf(window));
        windows.emplace_back(window, CBox{box.x, box.y - bar, box.w, box.h + bar});
    }
    if (windows.size() < 2)
        return std::nullopt;
    const auto top  = Desktop::viewState()->hitTest().windowAt(at, Desktop::View::RESERVED_EXTENTS | Desktop::View::INPUT_EXTENTS | Desktop::View::ALLOW_FLOATING);
    auto       seam = seamAlong(true, windows, top, at);
    return seam ? seam : seamAlong(false, windows, top, at);
}

void Drag::hover(const std::optional<SSeam>& seam, bool edge) {
    if (seam)
        Pointer::Cursor::overrideController->setOverride(seam->upright ? "col-resize" : "row-resize", Pointer::Cursor::CURSOR_OVERRIDE_WINDOW_EDGE);
    else if (hovered && !edge)
        Pointer::Cursor::overrideController->unsetOverride(Pointer::Cursor::CURSOR_OVERRIDE_WINDOW_EDGE);
    hovered = seam.has_value();
}

void Drag::pull(const SSeam& seam) {
    // The one with the keyboard in hand, if it's on the line.
    const auto focused = Desktop::focusState()->window();
    auto       first   = std::ranges::find_if(seam.sides, [&](const auto& side) { return side.first == focused; });
    if (first == seam.sides.end())
        first = seam.sides.begin();

    const auto                                                      drag = g_layoutManager->dragController().get();
    std::vector<Layout::Supplementary::CDragStateController::SAlong> with;
    for (auto side = seam.sides.begin(); side != seam.sides.end(); ++side) {
        if (side != first)
            with.push_back({side->first->layoutTarget(), side->second});
    }
    g_layoutManager->beginDragTarget(first->first->layoutTarget(), MBIND_RESIZE, first->second);
    if (!drag->target())
        return;
    drag->along(std::move(with));
    Pointer::Cursor::overrideController->setOverride(seam.upright ? "col-resize" : "row-resize", Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
    pulled.clear();
    for (const auto& [window, edge] : seam.sides) {
        pulled.push_back(window);
        runLua(std::format("atmosSnap.stretching('{}')", addressOf(window)));
    }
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
