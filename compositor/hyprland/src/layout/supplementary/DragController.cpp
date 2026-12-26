#include "DragController.hpp"
#include "../../desktop/view/window/WindowPresentation.hpp"

#include "../LayoutManager.hpp"
#include "../space/Space.hpp"
#include "../target/WindowTarget.hpp"

#include "../../Compositor.hpp"
#include "../../managers/SeatManager.hpp"
#include "../../pointer/PointerManager.hpp"
#include "../../pointer/cursor/CursorShapeOverrideController.hpp"
#include "../../managers/fullscreen/FullscreenController.hpp"
#include "../../desktop/state/FocusState.hpp"
#include "../../desktop/state/WindowState.hpp"
#include "../../render/Renderer.hpp"
#include "../../state/MonitorState.hpp"

#include <hyprutils/utils/ScopeGuard.hpp>
#include <algorithm>
#include <string_view>
#include <utility>

using namespace Layout;
using namespace Layout::Supplementary;

static bool isResizeMode(eMouseBindMode mode) {
    return mode == MBIND_RESIZE || mode == MBIND_RESIZE_FORCE_RATIO || mode == MBIND_RESIZE_BLOCK_RATIO;
}

std::string_view Layout::Supplementary::cursorForResizeEdge(eRectCorner edge) {
    if (edgeTop(edge) && edgeLeft(edge))
        return "nw-resize";
    if (edgeTop(edge) && edgeRight(edge))
        return "ne-resize";
    if (edgeBottom(edge) && edgeRight(edge))
        return "se-resize";
    if (edgeBottom(edge) && edgeLeft(edge))
        return "sw-resize";
    if (edgeTop(edge))
        return "n-resize";
    if (edgeBottom(edge))
        return "s-resize";
    if (edgeLeft(edge))
        return "w-resize";
    if (edgeRight(edge))
        return "e-resize";

    return "se-resize";
}

static void setClientResizingState(SP<ITarget> target, bool resizing) {
    if (!target || !target->window())
        return;

    target->window()->backend().setResizing(resizing);
}

SP<ITarget> CDragStateController::target() const {
    return m_target.lock();
}

eMouseBindMode CDragStateController::mode() const {
    return m_dragMode;
}

bool CDragStateController::wasDraggingWindow() const {
    return m_wasDraggingWindow;
}

bool CDragStateController::dragThresholdReached() const {
    return m_dragThresholdReached;
}

void CDragStateController::resetDragThresholdReached() {
    m_dragThresholdReached = false;
}

bool CDragStateController::exclusiveDeviceGrab() const {
    return m_exclusiveDeviceGrab && !m_target.expired();
}

bool CDragStateController::updateDragWindow() {
    const auto  DRAGGINGTARGET = m_target.lock();
    const bool  WAS_FULLSCREEN = DRAGGINGTARGET->window() ? Fullscreen::controller()->isFullscreen(DRAGGINGTARGET->window()) : false;
    static auto PDRAGCENTER    = CConfigValue<Config::BOOL>("binds:drag_center_window");

    // geometry before we un-fullscreen, needed to map the grab point onto the new window
    const CBox PRE_DRAG_BOX = DRAGGINGTARGET->position();

    // places the window under the cursor after its geometry changed. Without drag_center_window, the
    // grab point keeps its relative position: grabbing 80% across the fullscreen surface leaves the
    // cursor 80% across the restored window
    const auto MAPDRAGHOTSPOT = [this](const SP<ITarget>& target, const CBox& oldBox) {
        const auto MOUSECOORDS = g_pInputManager->getMouseCoordsInternal();
        const auto NEWSIZE     = target->position().size();
        const auto OLDSIZE     = oldBox.size();

        if (*PDRAGCENTER)
            m_dragHotspot = NEWSIZE / 2.F;
        else {
            const Vector2D REL = {OLDSIZE.x > 0 ? (MOUSECOORDS.x - oldBox.pos().x) / OLDSIZE.x : 0.5, OLDSIZE.y > 0 ? (MOUSECOORDS.y - oldBox.pos().y) / OLDSIZE.y : 0.5};

            m_dragHotspot = REL.clamp(Vector2D{0.F, 0.F}, Vector2D{1.F, 1.F}) * NEWSIZE;
        }

        target->setPositionGlobal(CBox{MOUSECOORDS - m_dragHotspot, NEWSIZE});
    };

    if (m_dragThresholdReached) {
        if (WAS_FULLSCREEN) {
            LOG(Log::DEBUG, "Dragging a fullscreen window");
            Fullscreen::controller()->setFullscreenMode(DRAGGINGTARGET->window(), Fullscreen::FSMODE_NONE);
        }

        const auto PWORKSPACE     = DRAGGINGTARGET->workspace();
        const auto DRAGGINGWINDOW = DRAGGINGTARGET->window();

        if (Fullscreen::controller()->hasFullscreen(PWORKSPACE) && !DRAGGINGWINDOW->isAllowedOverFullscreen()) {
            LOG(Log::DEBUG, "Rejecting drag on a fullscreen workspace. (window under fullscreen)");
            dragEnd();
            return true;
        }
    }

    if (WAS_FULLSCREEN && m_dragThresholdReached)
        MAPDRAGHOTSPOT(DRAGGINGTARGET, PRE_DRAG_BOX);

    const auto DRAG_ORIGINAL_BOX = DRAGGINGTARGET->position();

    m_beginDragXY              = g_pInputManager->getMouseCoordsInternal();
    m_beginDragUntransformedXY = Pointer::mgr()->untransformedPosition();
    m_beginDragPositionXY      = DRAG_ORIGINAL_BOX.pos();
    m_beginDragSizeXY          = DRAG_ORIGINAL_BOX.size();
    m_lastDragXY               = m_beginDragXY;
    m_dragHotspot              = m_beginDragXY - m_beginDragPositionXY;

    return false;
}

void CDragStateController::dragBegin(SP<ITarget> target, eMouseBindMode mode, std::optional<eRectCorner> forcedEdge, bool exclusiveDeviceGrab) {
    m_target              = target;
    m_dragMode            = mode;
    m_forcedGrabbedCorner = forcedEdge;
    m_exclusiveDeviceGrab = exclusiveDeviceGrab;
    m_grabbedCorner       = CORNER_NONE;
    m_resizeTo.reset();
    m_resized.clear();
    m_along.clear();

    const auto  DRAGGINGTARGET = m_target.lock();
    static auto PDRAGTHRESHOLD = CConfigValue<Config::INTEGER>("binds:drag_threshold");

    m_beginDragSizeXY     = Vector2D();

    // Window will be floating. Let's check if it's valid. It should be, but I don't like crashing.
    if (!validMapped(DRAGGINGTARGET->window())) {
        LOG(Log::ERR, "Dragging attempted on an invalid window (not mapped)");
        dragEnd();
        return;
    }

    if (!DRAGGINGTARGET->workspace()) {
        LOG(Log::ERR, "Dragging attempted on an invalid window (no workspace)");
        dragEnd();
        return;
    }

    // Try to pick up dragged window now if drag_threshold is disabled
    // or at least update dragging related variables for the cursors
    m_dragThresholdReached = *PDRAGTHRESHOLD <= 0;
    if (updateDragWindow())
        return;

    // get the grab corner
    static auto RESIZECORNER = CConfigValue<Config::INTEGER>("general:resize_corner");
    if (m_forcedGrabbedCorner && *m_forcedGrabbedCorner != CORNER_NONE) {
        m_grabbedCorner = *m_forcedGrabbedCorner;
        Pointer::Cursor::overrideController->setOverride(std::string{cursorForResizeEdge(m_grabbedCorner)}, Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
    } else if (*RESIZECORNER != 0 && *RESIZECORNER <= 4) {
        switch (*RESIZECORNER) {
            case 1:
                m_grabbedCorner = CORNER_TOPLEFT;
                Pointer::Cursor::overrideController->setOverride("nw-resize", Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
                break;
            case 2:
                m_grabbedCorner = CORNER_TOPRIGHT;
                Pointer::Cursor::overrideController->setOverride("ne-resize", Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
                break;
            case 3:
                m_grabbedCorner = CORNER_BOTTOMRIGHT;
                Pointer::Cursor::overrideController->setOverride("se-resize", Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
                break;
            case 4:
                m_grabbedCorner = CORNER_BOTTOMLEFT;
                Pointer::Cursor::overrideController->setOverride("sw-resize", Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
                break;
        }
    } else if (m_beginDragXY.x < m_beginDragPositionXY.x + m_beginDragSizeXY.x / 2.F) {
        if (m_beginDragXY.y < m_beginDragPositionXY.y + m_beginDragSizeXY.y / 2.F) {
            m_grabbedCorner = CORNER_TOPLEFT;
            Pointer::Cursor::overrideController->setOverride("nw-resize", Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
        } else {
            m_grabbedCorner = CORNER_BOTTOMLEFT;
            Pointer::Cursor::overrideController->setOverride("sw-resize", Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
        }
    } else {
        if (m_beginDragXY.y < m_beginDragPositionXY.y + m_beginDragSizeXY.y / 2.F) {
            m_grabbedCorner = CORNER_TOPRIGHT;
            Pointer::Cursor::overrideController->setOverride("ne-resize", Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
        } else {
            m_grabbedCorner = CORNER_BOTTOMRIGHT;
            Pointer::Cursor::overrideController->setOverride("se-resize", Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
        }
    }

    if (!isResizeMode(m_dragMode))
        Pointer::Cursor::overrideController->setOverride("grabbing", Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);

    if (m_exclusiveDeviceGrab)
        g_pSeatManager->setPointerFocus(nullptr, {});

    DRAGGINGTARGET->damageEntire();

    Keybinds::mgr()->shadowBinds();

    if (DRAGGINGTARGET->window()) {
        Desktop::focusState()->rawWindowFocus(DRAGGINGTARGET->window(), Desktop::FOCUS_REASON_DESKTOP_STATE_CHANGE);
        Desktop::windowState()->raise(DRAGGINGTARGET->window());
    }

    if (isResizeMode(m_dragMode)) {
        m_resized = {{DRAGGINGTARGET->window(), m_grabbedCorner}};
        setClientResizingState(DRAGGINGTARGET, true);
    }

    m_events.began.emit();
}

static Vector2D leastSize(const SP<ITarget>& target) {
    return target->minSize().value_or(Vector2D{MIN_WINDOW_SIZE, MIN_WINDOW_SIZE});
}

void CDragStateController::along(std::vector<SAlong> with) {
    const auto TARGET = m_target.lock();
    if (!TARGET || !isResizeMode(m_dragMode))
        return;

    m_alongLeast = {-Math::VECTOR2D_MAX.x, -Math::VECTOR2D_MAX.y};
    m_alongMost  = Math::VECTOR2D_MAX;
    // What each can give and take, narrowed to what all of them can.
    const auto NARROW = [this](const SP<ITarget>& target, eRectCorner edge, const Vector2D& size) {
        const Vector2D GIVE = size - leastSize(target), TAKE = target->maxSize().value_or(Math::VECTOR2D_MAX) - size;
        const auto     AXIS = [](double& least, double& most, double give, double take, bool near) {
            least = std::max(least, -std::max(0.0, near ? take : give));
            most  = std::min(most, std::max(0.0, near ? give : take));
        };
        if (edgeLeft(edge) || edgeRight(edge))
            AXIS(m_alongLeast.x, m_alongMost.x, GIVE.x, TAKE.x, edgeLeft(edge));
        if (edgeTop(edge) || edgeBottom(edge))
            AXIS(m_alongLeast.y, m_alongMost.y, GIVE.y, TAKE.y, edgeTop(edge));
    };

    NARROW(TARGET, m_grabbedCorner, m_beginDragSizeXY);
    for (auto& one : with) {
        const auto OTHER = one.target.lock();
        if (!OTHER || OTHER == TARGET || !validMapped(OTHER->window()))
            continue;
        one.from = OTHER->position();
        NARROW(OTHER, one.edge, one.from.size());
        m_resized.push_back({OTHER->window(), one.edge});
        setClientResizingState(OTHER, true);
        m_along.push_back(one);
    }
}

bool CDragStateController::resizing(const PHLWINDOW& window) const {
    const auto TARGET = m_target.lock();
    if (!window || !TARGET || !isResizeMode(m_dragMode))
        return false;
    return TARGET->window() == window || std::ranges::any_of(m_along, [&](const auto& one) { return one.target.lock() == window->layoutTarget(); });
}

bool CDragStateController::dragEnd() {
    frame(); // the pointer's last place, where it was let go

    for (const auto& one : std::exchange(m_along, {})) {
        const auto TARGET = one.target.lock();
        if (!TARGET || !validMapped(TARGET->window()))
            continue;
        TARGET->window()->presentation().clearFloatingOffset();
        g_layoutManager->setTargetGeom(TARGET->position(), TARGET);
        setClientResizingState(TARGET, false);
    }

    auto draggingTarget = m_target.lock();

    if (!draggingTarget)
        return false;

    Hyprutils::Utils::CScopeGuard notifyEnded([this] { m_events.ended.emit(); });

    if (!validMapped(draggingTarget->window())) {
        if (draggingTarget->window()) {
            Pointer::Cursor::overrideController->unsetOverride(Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
            m_target.reset();
        }
        m_dragMode            = MBIND_INVALID;
        m_exclusiveDeviceGrab = false;
        m_forcedGrabbedCorner.reset();
        return true;
    }

    Pointer::Cursor::overrideController->unsetOverride(Pointer::Cursor::CURSOR_OVERRIDE_SPECIAL_ACTION);
    m_target.reset();
    m_wasDraggingWindow = true;

    if (m_dragMode == MBIND_MOVE && draggingTarget->window()) {
        draggingTarget->damageEntire();

        const auto DRAGGING_WINDOW = draggingTarget->window();

        const auto MOUSECOORDS = g_pInputManager->getMouseCoordsInternal();
        PHLWINDOW  pWindow =
            Desktop::viewState()->hitTest().windowAt(MOUSECOORDS, Desktop::View::RESERVED_EXTENTS | Desktop::View::INPUT_EXTENTS | Desktop::View::ALLOW_FLOATING, DRAGGING_WINDOW);

        if (pWindow && pWindow->presentation().checkInputOnDecorations(INPUT_TYPE_DRAG_END, MOUSECOORDS, DRAGGING_WINDOW)) {
            m_wasDraggingWindow   = false;
            m_dragMode            = MBIND_INVALID;
            m_exclusiveDeviceGrab = false;
            m_forcedGrabbedCorner.reset();
            return true;
        }
    }

    if (const auto W = draggingTarget->window(); W)
        W->presentation().clearFloatingOffset();

    draggingTarget->damageEntire();

    g_layoutManager->setTargetGeom(draggingTarget->position(), draggingTarget);

    Desktop::focusState()->fullWindowFocus(draggingTarget->window(), Desktop::FOCUS_REASON_DESKTOP_STATE_CHANGE);

    m_wasDraggingWindow = false;
    if (isResizeMode(m_dragMode))
        setClientResizingState(draggingTarget, false);

    m_dragMode            = MBIND_INVALID;
    m_exclusiveDeviceGrab = false;
    m_forcedGrabbedCorner.reset();
    return true;
}

void CDragStateController::mouseMove(const Vector2D& mousePos) {
    if (m_target.expired())
        return;

    const auto  DRAGGINGTARGET = m_target.lock();
    static auto PDRAGTHRESHOLD = CConfigValue<Config::INTEGER>("binds:drag_threshold");

    // Window invalid or drag begin size 0,0 meaning we rejected it.
    if ((!validMapped(DRAGGINGTARGET->window()) || m_beginDragSizeXY == Vector2D())) {
        dragEnd();
        return;
    }

    // Yoink dragged window here instead if using drag_threshold and it has been reached
    if (*PDRAGTHRESHOLD > 0 && !m_dragThresholdReached) {
        if ((m_beginDragUntransformedXY.distanceSq(Pointer::mgr()->untransformedPosition()) <= std::pow(*PDRAGTHRESHOLD, 2) && m_beginDragXY == m_lastDragXY))
            return;
        m_dragThresholdReached = true;
        if (updateDragWindow())
            return;
        m_events.motion.emit();
    }

    // Atmos: a resize waits for the screen's next frame and takes the pointer's newest place (a timer here, 7 ms at the
    // least, fell behind a 144 Hz screen's 6.94 and dropped the last move before a stop).
    if (isResizeMode(m_dragMode)) {
        m_resizeTo = mousePos;
        if (const auto PMONITOR = DRAGGINGTARGET->window()->m_monitor.lock())
            PMONITOR->scheduleFrame();
        return;
    }

    dragTo(mousePos);
}

void CDragStateController::frame() {
    if (!m_resizeTo)
        return;

    const auto TO = *m_resizeTo;
    m_resizeTo.reset();
    if (const auto TARGET = m_target.lock(); TARGET && validMapped(TARGET->window()))
        dragTo(TO);
}

Vector2D CDragStateController::pictureOffset(const PHLWINDOW& window) {
    const auto IT = std::ranges::find_if(m_resized, [&](const auto& one) { return one.window == window; });
    if (!window || IT == m_resized.end())
        return {};
    const auto CORNER = IT->corner;

    // In points: an X11 app's size is in the screen's pixels (force_zero_scaling), and rounded to them.
    auto BEHIND = window->sizeAnimation()->goal() - window->backend().reportedSize() / window->backend().surfaceScale();
    if (std::abs(BEHIND.x) < 1)
        BEHIND.x = 0;
    if (std::abs(BEHIND.y) < 1)
        BEHIND.y = 0;
    if (BEHIND == Vector2D{} && m_target.expired())
        m_resized.erase(IT); // let go, and caught up

    return {edgeLeft(CORNER) ? BEHIND.x : 0.0, edgeTop(CORNER) ? BEHIND.y : 0.0};
}

void CDragStateController::dragTo(const Vector2D& mousePos) {
    const auto  DRAGGINGTARGET = m_target.lock();
    const auto  DELTA          = m_along.empty() ? mousePos - m_beginDragXY : (mousePos - m_beginDragXY).round().clamp(m_alongLeast, m_alongMost);
    const auto  TICKDELTA      = mousePos - m_lastDragXY;

    if (abs(TICKDELTA.x) < 1.f && abs(TICKDELTA.y) < 1.f)
        return;

    m_lastDragXY = mousePos;

    DRAGGINGTARGET->damageEntire();

    if (m_dragMode == MBIND_MOVE) {

        Vector2D newPos  = mousePos - m_dragHotspot;
        Vector2D newSize = DRAGGINGTARGET->position().size();

        newPos = newPos.round();

        DRAGGINGTARGET->setPositionGlobal({newPos, newSize});
        DRAGGINGTARGET->warpPositionSize();
    } else if (isResizeMode(m_dragMode)) {
        Vector2D MINSIZE = leastSize(DRAGGINGTARGET);
        Vector2D MAXSIZE = DRAGGINGTARGET->maxSize().value_or(Math::VECTOR2D_MAX);

        Vector2D newSize = m_beginDragSizeXY;
        Vector2D newPos  = m_beginDragPositionXY;

        if (edgeRight(m_grabbedCorner))
            newSize.x += DELTA.x;
        else if (edgeLeft(m_grabbedCorner))
            newSize.x -= DELTA.x;

        if (edgeBottom(m_grabbedCorner))
            newSize.y += DELTA.y;
        else if (edgeTop(m_grabbedCorner))
            newSize.y -= DELTA.y;

        eMouseBindMode mode = m_dragMode;
        if (DRAGGINGTARGET->window() && DRAGGINGTARGET->window()->m_ruleApplicator->keepAspectRatio().valueOrDefault() && mode != MBIND_RESIZE_BLOCK_RATIO)
            mode = MBIND_RESIZE_FORCE_RATIO;

        if (m_beginDragSizeXY.x >= 1 && m_beginDragSizeXY.y >= 1 && mode == MBIND_RESIZE_FORCE_RATIO) {

            const float RATIO = m_beginDragSizeXY.y / m_beginDragSizeXY.x;

            if (MINSIZE.x * RATIO > MINSIZE.y)
                MINSIZE = Vector2D(MINSIZE.x, MINSIZE.x * RATIO);
            else
                MINSIZE = Vector2D(MINSIZE.y / RATIO, MINSIZE.y);

            if (MAXSIZE.x * RATIO < MAXSIZE.y)
                MAXSIZE = Vector2D(MAXSIZE.x, MAXSIZE.x * RATIO);
            else
                MAXSIZE = Vector2D(MAXSIZE.y / RATIO, MAXSIZE.y);

            if (newSize.x * RATIO > newSize.y)
                newSize = Vector2D(newSize.x, newSize.x * RATIO);
            else
                newSize = Vector2D(newSize.y / RATIO, newSize.y);
        }

        newSize = newSize.clamp(MINSIZE, MAXSIZE);

        if (edgeLeft(m_grabbedCorner))
            newPos.x += (m_beginDragSizeXY - newSize).x;
        if (edgeTop(m_grabbedCorner))
            newPos.y += (m_beginDragSizeXY - newSize).y;

        CBox wb = {newPos, newSize};
        wb.round();

        DRAGGINGTARGET->setPositionGlobal(wb);
        DRAGGINGTARGET->warpPositionSize();

        // The rest of the line, in the same frame.
        for (const auto& one : m_along) {
            const auto OTHER = one.target.lock();
            if (!OTHER || !validMapped(OTHER->window()))
                continue;
            CBox box = one.from;
            if (edgeLeft(one.edge))
                box = {box.x + DELTA.x, box.y, box.w - DELTA.x, box.h};
            else if (edgeRight(one.edge))
                box.w += DELTA.x;
            else if (edgeTop(one.edge))
                box = {box.x, box.y + DELTA.y, box.w, box.h - DELTA.y};
            else
                box.h += DELTA.y;
            OTHER->damageEntire();
            OTHER->setPositionGlobal(box);
            OTHER->warpPositionSize();
            OTHER->damageEntire();
        }
    }

    // get middle point
    Vector2D middle = DRAGGINGTARGET->position().middle();

    // and check its monitor
    const auto PMONITOR = State::monitorState()->query().vec(middle).run();

    if (PMONITOR && PMONITOR->m_activeWorkspace) {
        const auto WS = PMONITOR->m_activeSpecialWorkspace ? PMONITOR->m_activeSpecialWorkspace : PMONITOR->m_activeWorkspace;
        DRAGGINGTARGET->assignToSpace(WS->space());
    }

    DRAGGINGTARGET->damageEntire();
    m_events.motion.emit();
}
