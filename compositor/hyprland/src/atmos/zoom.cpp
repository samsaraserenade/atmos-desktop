// The desktop as a canvas, zoomed: see zoom.hpp.
//
// The view: a canvas point p (where a window really is, in layout points) is drawn at F + (p + O − F) × z, F a point
// that stays (a monitor's middle, or the middle of what's fitted in), O how far the view has moved while zoomed out, z the zoom (1 at 100 %). Zooming around the pointer
// P keeps the canvas point under it, q = F + (P − F) / z − O, where it is: O = F + (P − F) / z − q. Back at 1 the view
// is p + O, so every window is moved by O and O is 0 again: nothing jumps. Several monitors are one view: layout points
// are the whole layout's, so one F, O and z draw a window across two of them as one.
#include "zoom.hpp"
#include "look.hpp"
#include "place.hpp"
#include "state.hpp"

#include "../debug/log/Logger.hpp"
#include "../desktop/state/FocusState.hpp"
#include "../desktop/state/ViewState.hpp"
#include "../desktop/state/WindowState.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../desktop/view/window/WindowEffectsController.hpp"
#include "../desktop/view/window/WindowPresentation.hpp"
#include "../event/EventBus.hpp"
#include "../layout/LayoutManager.hpp"
#include "../layout/target/Target.hpp"
#include "../managers/eventLoop/EventLoopManager.hpp"
#include "../managers/eventLoop/EventLoopTimer.hpp"
#include "../managers/fullscreen/FullscreenController.hpp"
#include "../managers/input/InputManager.hpp"
#include "../output/Monitor.hpp"
#include "../output/MonitorResources.hpp"
#include "../pointer/cursor/CursorShapeOverrideController.hpp"
#include "../protocols/core/Compositor.hpp"
#include "../render/OpenGL.hpp"
#include "../render/Renderer.hpp"
#include "../render/pass/ClearPassElement.hpp"
#include "../render/transformer/Transformer.hpp"
#include "../render/transformer/TransformerList.hpp"
#include "../state/MonitorState.hpp"

#include <linux/input-event-codes.h>

#include <algorithm>
#include <cstdlib>
#include <chrono>
#include <cmath>
#include <format>
#include <optional>
#include <string_view>
#include <unordered_set>

using namespace AtmosBars;

namespace {
    constexpr double LEAST    = 0.12; // the farthest out
    constexpr double STEP     = 0.85; // a notch of the wheel: × this
    constexpr double WHEEL    = 15;   // Hyprland's wheel delta for a notch
    constexpr double EASE_MS  = 45;   // how soon it catches up with the wheel (Files' viewer's too): notches a hand's pace apart run into one
    constexpr double GLIDE_MS = 260;  // coming back in to a window clicked
    constexpr int    FRAME_MS = 8;
    constexpr int    IDLE_MS  = 100;  // zoomed out and still: drawn again this often whatever happens (see tick)
    constexpr double FIT      = 0.92; // of the work area, every window fitted in it (Super+A)
    constexpr double FIT_MS   = 320;  // gliding there, and home again
    constexpr double DRAG_PX  = 6;    // a press on a window moved this far is a drag of it, not a click
    constexpr double EDGE_IN  = 3;    // a window's edge taken hold of from this far inside it, on the screen,
    constexpr double EDGE_OUT = 10;   // to this far outside
    constexpr double CORNER   = 16;   // along an edge, this near its end: the corner

    using Clock = std::chrono::steady_clock;

    // Hyprland (0.57) draws a window with a transformer into a buffer of the part of it the transformer asks for
    // (sourceBoxForOutput: where it really is, off the monitor too), its blur's matte likewise, and hands each to
    // transform, which gives back a buffer and where on the monitor it goes. Every box Hyprland asks about while it
    // draws (transformedExtents, sourceBoxForOutput) is in layout points from the top left of the monitor it's drawing;
    // the damage it asks about (transformBoxForDamage) is in layout points of the whole layout.
    class CZoomTransformer : public Render::IWindowTransformer {
      public:
        explicit CZoomTransformer(PHLWINDOWREF window) : m_window(window) {}
        Render::SWindowTransformBuffer transform(Render::CRenderContext& ctx, const Render::SWindowTransformBuffer& in, const Render::SWindowTransformContext& context) override;
        // Last of a window's transformers: what any other does done where the window really is, then the whole of it
        // zoomed. (Hyprland's own, wobble and motion blur, are cut from Atmos's compositor.)
        int priority() const override {
            return 1000;
        }
        // Off (detach): Hyprland's removeInactive drops it. On, it's never dropped (Hyprland prunes inactive ones often).
        bool active() const override {
            return m_on;
        }
        CBox transformedExtents(const CBox& currentBox) const override;
        CBox sourceBoxForOutput(const CBox& outputBox, const CBox& inputBox) const override;
        CBox transformBoxForDamage(const CBox& currentBox) const override;

        bool m_on = true;

      private:
        PHLWINDOWREF m_window;
    };

    struct SGlide {
        double            z0 = 1, z1 = 1;
        Vector2D          o0, o1;
        Clock::time_point at;
        double            ms = GLIDE_MS;
    };

    struct {
        bool                             active = false;
        std::vector<PHLMONITORREF>       monitors; // the ones it's zoomed on
        std::vector<PHLWINDOWREF>        windows;
        double                           z = 1, zTarget = 1;
        Vector2D                         focus;  // F
        Vector2D                         offset; // O
        std::optional<Vector2D>          q, at;  // the canvas point kept under the screen point `at`
        std::optional<SGlide>            glide;
        Clock::time_point                eased; // when the zoom was last eased
        bool                             dragging = false;
        Vector2D                         last;
        // A press on a window, zoomed out: let go where it was pressed, a click
        // (back in to it); moved DRAG_PX first, the window moved with the pointer, at the canvas's scale.
        PHLWINDOWREF                     pressed;
        Vector2D                         pressedAt;
        Vector2D                         carry; // what of the pointer's way hasn't made a whole point yet
        bool                             moving = false;
        // Its edge pulled: Hyprland's own resize (DragController), told the pointer's way at the canvas's scale.
        PHLWINDOWREF                     resized;
        Vector2D                         resizeTo;
        CBox                             resizedFrom;
        double                           lines  = 0;     // the window grid's step (lines), 0 with it off
        bool                             fitted = false; // every window fitted in view (fit): asked again, home
        // Each of the canvas's windows' surfaces (their subsurfaces too) as it's given new content: drawn again then.
        std::vector<CHyprSignalListener> commits;
        // The canvas's windows by their presentation's address (what Hyprland's every-window-every-frame question,
        // CWindowPresentation::visibleOnMonitor, asks showsOn of): a look-up, not a walk of the list a window (12 Nov).
        // Only ever compared, never read through.
        std::unordered_set<const Desktop::View::CWindowPresentation*> set;
        SP<CEventLoopTimer>              timer;
        std::vector<CHyprSignalListener> listeners;
    } g_zoom;

    /** Where the canvas point `p` is drawn: F + (p + O − F) × z. */
    Vector2D viewOf(const Vector2D& p) {
        return g_zoom.focus + (p + g_zoom.offset - g_zoom.focus) * g_zoom.z;
    }

    bool zoomed(const Desktop::View::CWindowPresentation* presentation) {
        return g_zoom.set.contains(presentation);
    }

    bool zoomed(const PHLWINDOW& window) {
        return window && zoomed(&window->presentation());
    }

    // Hyprland draws a window only where it's on the monitor (CWindowPresentation::visibleOnMonitor, for every window
    // every frame): one out of view, the very one zooming out is for, never reached the transformer. So while zoomed
    // out, the canvas's are on the monitor. (Before 0.57 each was also drawn at the monitor's top left, its
    // m_floatingOffset, as Hyprland drew a transformed window into a buffer the monitor's size and cut what was off it;
    // now its buffer is the part the transformer asks for, wherever that is: sourceBoxForOutput.) visibleOnMonitor
    // asks Zoom::showsOn first (a hook on it while this was a plugin).

    Vector2D canvasAt(const Vector2D& screen) {
        return g_zoom.focus + (screen - g_zoom.focus) / g_zoom.z - g_zoom.offset;
    }

    /** The box (layout points from `monitor`'s top left) where the view shows the canvas's box `box` (likewise). */
    CBox shownBox(const CBox& box, const PHLMONITOR& monitor) {
        const Vector2D at = viewOf(box.pos() + monitor->m_position) - monitor->m_position;
        return CBox{at.x, at.y, box.w * g_zoom.z, box.h * g_zoom.z};
    }

    /** The canvas's box the view shows as `box` (shownBox, undone). */
    CBox canvasBox(const CBox& box, const PHLMONITOR& monitor) {
        const Vector2D at = canvasAt(box.pos() + monitor->m_position) - monitor->m_position;
        return CBox{at.x, at.y, box.w / g_zoom.z, box.h / g_zoom.z};
    }

    bool zoomedOn(const PHLMONITOR& monitor) {
        return monitor && std::ranges::any_of(g_zoom.monitors, [&](const auto& each) { return each.lock() == monitor; });
    }

    /** A zoomed monitor while Hyprland is drawing it, else none (one that isn't: a window drawn there as it is). */
    PHLMONITOR drawingZoomed() {
        if (!g_zoom.active || g_zoom.z <= 0 || !g_pHyprRenderer)
            return nullptr;
        auto&      ctx     = g_pHyprRenderer->context();
        const auto monitor = ctx.active() ? ctx.m_data.pMonitor.lock() : nullptr;
        return zoomedOn(monitor) ? monitor : nullptr;
    }

    void damage() {
        for (const auto& each : g_zoom.monitors) {
            if (const auto monitor = each.lock())
                g_pHyprRenderer->damageMonitor(monitor);
        }
    }

    SP<Layout::ITarget> movable(const PHLWINDOW& window) {
        if (!window || !validMapped(window) || window->isHidden())
            return nullptr;
        return window->layoutTarget();
    }

    void detach() {
        for (auto& weak : g_zoom.windows) {
            const auto window = weak.lock();
            if (!window)
                continue;
            const auto& transformers = window->effects().transformers();
            if (!transformers)
                continue;
            if (auto* zoom = transformers->get<CZoomTransformer>())
                zoom->m_on = false;
            transformers->removeInactive();
        }
    }

    void showEdge(Layout::eRectCorner edge) {
        if (edge == Layout::CORNER_NONE)
            Pointer::Cursor::overrideController->unsetOverride(Pointer::Cursor::CURSOR_OVERRIDE_WINDOW_EDGE);
        else
            Pointer::Cursor::overrideController->setOverride(std::string{Layout::Supplementary::cursorForResizeEdge(edge)}, Pointer::Cursor::CURSOR_OVERRIDE_WINDOW_EDGE);
    }

    /** `window` moved, or resized from `before`, and let go: to the window grid's nearest lines (hyprland.lua atmosGrid). */
    void dropped(const PHLWINDOW& window, const std::string& before = "") {
        runLua(std::format("atmosGrid.dropped('{}'{})", address(reinterpret_cast<uintptr_t>(window.get())), before));
    }

    void endResize() {
        const auto window = g_zoom.resized.lock();
        g_zoom.resized.reset();
        if (!window)
            return;
        g_layoutManager->endDragTarget();
        const auto& from = g_zoom.resizedFrom;
        dropped(window, std::format(", {:.0f}, {:.0f}, {:.0f}, {:.0f}", from.x, from.y, from.w, from.h));
    }

    /** Back at 100 %: each window moved by where the view had moved, the transformers off. */
    void end() {
        if (!g_zoom.active)
            return;
        endResize();
        showEdge(Layout::CORNER_NONE);
        const Vector2D by = {std::round(g_zoom.offset.x), std::round(g_zoom.offset.y)};
        detach();
        if (by.x != 0 || by.y != 0) {
            for (auto& weak : g_zoom.windows) {
                if (const auto target = movable(weak.lock())) {
                    g_layoutManager->moveTarget(by, target);
                    target->warpPositionSize();
                }
            }
        }
        damage();
        g_zoom.active   = false;
        g_zoom.dragging = false;
        g_zoom.moving   = false;
        g_zoom.fitted   = false;
        g_zoom.pressed.reset();
        g_zoom.commits.clear();
        g_zoom.set.clear();
        g_zoom.windows.clear();
        g_zoom.monitors.clear();
        g_zoom.z = g_zoom.zTarget = 1;
        g_zoom.offset             = {};
        g_zoom.q.reset();
        g_zoom.at.reset();
        g_zoom.glide.reset();
        if (g_zoom.timer)
            g_zoom.timer->updateTimeout(std::nullopt);
    }

    bool moving() {
        return g_zoom.glide || g_zoom.z != g_zoom.zTarget;
    }

    /** Asked to move: at once, not when the timer next comes round (up to IDLE_MS late, a glide by then half over). */
    void wake() {
        if (!moving())
            g_zoom.eased = Clock::now() - std::chrono::milliseconds(FRAME_MS); // its first step a whole one
        g_zoom.timer->updateTimeout(std::chrono::milliseconds(1));
    }

    /**
     * The zoom eased toward what's asked (the anchor kept under the pointer), or the glide in, by the time gone; drawn
     * again. `frame`: as the screen is about to be drawn, so each frame shows its own moment: by an 8 ms timer alone, a
     * 144 Hz screen (7 ms) drew some frames twice the same and the next a step further, a shudder in a smooth zoom.
     */
    void tick(bool frame = false) {
        if (!g_zoom.active)
            return;
        const auto   now   = Clock::now();
        const double since = std::chrono::duration<double, std::milli>(now - g_zoom.eased).count();
        g_zoom.eased       = now;
        if (g_zoom.glide) {
            const double t = std::clamp(std::chrono::duration<double, std::milli>(now - g_zoom.glide->at).count() / g_zoom.glide->ms, 0.0, 1.0);
            const double e = 1 - std::pow(1 - t, 3);
            g_zoom.z       = g_zoom.glide->z0 + (g_zoom.glide->z1 - g_zoom.glide->z0) * e;
            g_zoom.offset  = g_zoom.glide->o0 + (g_zoom.glide->o1 - g_zoom.glide->o0) * e;
            if (t >= 1) {
                // Arrived: at 100 %, over; zoomed out still (every window fitted), it stays there.
                const double z1 = g_zoom.glide->z1;
                g_zoom.z        = z1;
                g_zoom.offset   = g_zoom.glide->o1;
                g_zoom.glide.reset();
                if (z1 >= 1) {
                    g_zoom.z = 1;
                    end();
                    return;
                }
                g_zoom.zTarget = z1;
            }
        } else {
            // By proportion, as the notches go: out and in feel the same.
            const double gap = std::log(g_zoom.zTarget / g_zoom.z);
            g_zoom.z         = std::abs(gap) < 0.002 ? g_zoom.zTarget : g_zoom.z * std::exp(gap * (1 - std::exp(-since / EASE_MS)));
            if (g_zoom.q && g_zoom.at)
                g_zoom.offset = g_zoom.focus + (*g_zoom.at - g_zoom.focus) / g_zoom.z - *g_zoom.q;
            if (g_zoom.zTarget >= 1 && g_zoom.z >= 1) {
                end();
                return;
            }
        }
        // What a window redraws is said where it really is, not where it's drawn, so it's all drawn again: every frame
        // while the zoom is moving; still, only as a window is given new content (its surfaces' commits: begin) and
        // every IDLE_MS besides, for what that doesn't hear of (a subsurface made since). It was every 8 ms whatever
        // happened: 12 Nov, three still windows zoomed out cost 8 % of a core and a fifth of the GPU doing nothing.
        damage();
        // After a frame, soon: that asks for the next (as Hyprland's own animations do).
        g_zoom.timer->updateTimeout(std::chrono::milliseconds(!moving() ? IDLE_MS : frame ? 1 : FRAME_MS));
    }

    void anchorAt(const Vector2D& screen) {
        g_zoom.q  = canvasAt(screen);
        g_zoom.at = screen;
    }

    /** Back to 100 % around the screen point `at`. */
    void outAt(const Vector2D& at) {
        wake();
        g_zoom.fitted = false;
        g_zoom.glide.reset();
        anchorAt(at);
        g_zoom.zTarget = 1;
    }

    /** Back in to `window`: 100 %, it in the middle of the work area it was clicked on (`at`), with the keyboard. */
    void into(const PHLWINDOW& window, const Vector2D& at) {
        const auto monitor = State::monitorState()->query().vec(at).run();
        if (!zoomedOn(monitor))
            return;
        const CBox area = monitor->logicalBoxMinusReserved();
        const CBox box  = window->getFullWindowBoundingBox();
        // In the middle, or the nearest to it by whole steps of the window grid: its lines stay where the screen's edges
        // want them (25 Dec: windows snapped off-centre after it).
        Vector2D by = area.middle() - box.middle();
        if (g_zoom.lines > 0)
            by = {std::round(by.x / g_zoom.lines) * g_zoom.lines, std::round(by.y / g_zoom.lines) * g_zoom.lines};
        wake();
        g_zoom.q.reset();
        g_zoom.at.reset();
        g_zoom.zTarget = 1;
        g_zoom.fitted  = false;
        g_zoom.glide   = SGlide{.z0 = g_zoom.z, .z1 = 1, .o0 = g_zoom.offset, .o1 = by, .at = Clock::now()};
        Desktop::focusState()->rawWindowFocus(window, Desktop::FOCUS_REASON_CLICK);
    }


    /** The canvas's window drawn under the screen point `at` (the top one), or none. */
    PHLWINDOW windowUnder(const Vector2D& at) {
        const Vector2D p       = canvasAt(at);
        const auto&    windows = Desktop::windowState()->windows();
        for (auto it = windows.rbegin(); it != windows.rend(); ++it) {
            const auto& window = *it;
            if (zoomed(window) && validMapped(window) && !window->isHidden() && window->getFullWindowBoundingBox().containsPoint(p))
                return window;
        }
        return nullptr;
    }

    /** The window whose edge or corner is drawn at the screen point `at`, and which; none inside one, or away from all. */
    std::pair<PHLWINDOW, Layout::eRectCorner> edgeUnder(const Vector2D& at) {
        const auto& windows = Desktop::windowState()->windows();
        for (auto it = windows.rbegin(); it != windows.rend(); ++it) {
            const auto& window = *it;
            if (!zoomed(window) || !movable(window))
                continue;
            const CBox box   = window->getWindowBoxUnified(Desktop::View::RESERVED_EXTENTS);
            const CBox shown = {viewOf(box.pos()), box.size() * g_zoom.z};
            if (!shown.copy().expand(EDGE_OUT).containsPoint(at))
                continue;
            if (shown.copy().expand(-EDGE_IN).containsPoint(at))
                break;
            // Along one axis: which end the pointer is at, `reach` from it.
            const auto end = [](double at, double from, double size, double reach, int first, int last) {
                reach = std::min(reach, size / 3);
                return at < from + reach ? first : at > from + size - reach ? last : 0;
            };
            const bool side = end(at.x, shown.x, shown.w, EDGE_IN, 1, 1), level = end(at.y, shown.y, shown.h, EDGE_IN, 1, 1);
            return {window, sc<Layout::eRectCorner>(end(at.x, shown.x, shown.w, level ? CORNER : EDGE_IN, Layout::CORNER_LEFT, Layout::CORNER_RIGHT) |
                                                    end(at.y, shown.y, shown.h, side ? CORNER : EDGE_IN, Layout::CORNER_TOP, Layout::CORNER_BOTTOM))};
        }
        return {nullptr, Layout::CORNER_NONE};
    }

    /** The window Hyprland has under the screen point `at` (where it really is). */
    PHLWINDOW windowAt(const Vector2D& at) {
        return Desktop::viewState()->hitTest().windowAt(at, Desktop::View::ALLOW_FLOATING | Desktop::View::RESERVED_EXTENTS | Desktop::View::INPUT_EXTENTS);
    }

    /** Over one of the shell's windows (pinned, over everything: the taskbar, the launcher): theirs as ever. */
    bool overShell(const Vector2D& at) {
        return pinned(windowAt(at));
    }

    /**
     * The work area every window is fitted in: the zoomed monitors' together where they stand side by side (as high as
     * they all are) or one over another (as wide), or `own` alone if that shows a box of `size` larger.
     */
    CBox fitArea(const PHLMONITOR& own, const Vector2D& size) {
        const CBox alone = own->logicalBoxMinusReserved();
        double     x0 = alone.x, y0 = alone.y, x1 = x0 + alone.w, y1 = y0 + alone.h; // all of them
        double     l = x0, t = y0, r = x1, b = y1;                                   // what they share
        for (const auto& each : g_zoom.monitors) {
            const auto monitor = each.lock();
            if (!monitor)
                continue;
            const CBox box = monitor->logicalBoxMinusReserved();
            x0 = std::min(x0, box.x), y0 = std::min(y0, box.y), x1 = std::max(x1, box.x + box.w), y1 = std::max(y1, box.y + box.h);
            l = std::max(l, box.x), t = std::max(t, box.y), r = std::min(r, box.x + box.w), b = std::min(b, box.y + box.h);
        }
        CBox       best  = alone;
        const auto shows = [&](const CBox& area) { return std::min(area.w / size.x, area.h / size.y); };
        for (const CBox& area : {CBox{x0, t, x1 - x0, b - t}, CBox{l, y0, r - l, y1 - y0}}) {
            if (area.w > 0 && area.h > 0 && shows(area) > shows(best))
                best = area;
        }
        return best;
    }

    CBox CZoomTransformer::transformedExtents(const CBox& currentBox) const {
        const auto monitor = m_on ? drawingZoomed() : nullptr;
        return monitor ? shownBox(currentBox, monitor) : currentBox;
    }

    CBox CZoomTransformer::sourceBoxForOutput(const CBox& outputBox, const CBox& inputBox) const {
        const auto monitor = m_on ? drawingZoomed() : nullptr;
        if (!monitor)
            return outputBox.intersection(inputBox);
        // A point more each way: what's sampled at the edge of what's shown.
        return canvasBox(outputBox, monitor).expand(1).intersection(inputBox);
    }

    CBox CZoomTransformer::transformBoxForDamage(const CBox& currentBox) const {
        if (!m_on || !g_zoom.active || g_zoom.z <= 0)
            return currentBox;
        return CBox{viewOf(currentBox.pos()), currentBox.size() * g_zoom.z};
    }

    Render::SWindowTransformBuffer CZoomTransformer::transform(Render::CRenderContext& ctx, const Render::SWindowTransformBuffer& in, const Render::SWindowTransformContext& context) {
        const auto monitor = context.monitor.lock();
        const auto window  = m_window.lock();
        if (!m_on || !g_zoom.active || context.standalone || context.renderingSnapshot || !in.framebuffer || !in.framebuffer->getTexture() || !window || !monitor ||
            !zoomedOn(monitor) || g_zoom.z <= 0)
            return in;
        // What's shown of it on the monitor (Hyprland's outputBox, layout points), in the monitor's pixels, with the
        // point Hyprland pads by: the box it then draws this buffer at.
        const double scale  = monitor->m_scale;
        CBox         canvas = Render::pixelBoxForLogical(context.outputBox.copy().expand(1.0 / scale), scale);
        if (canvas.empty())
            return in;
        // Its buffer in steps of STEP_PX, larger than what's shown (clear past it, and not drawn: drawTransformedWindow):
        // the size changes every frame of a zoom, and a buffer of each new size was made and thrown away, two a window.
        constexpr double STEP_PX = 256;
        // (No further than the screen for that: four of them at 4K in 16 bits are all the pool holds.)
        const auto stepped = [](double shown, double screen) { return std::min(std::ceil(shown / STEP_PX) * STEP_PX, std::max(shown, screen + 2)); };
        canvas.w           = stepped(canvas.w, monitor->m_transformedSize.x);
        canvas.h           = stepped(canvas.h, monitor->m_transformedSize.y);
        const auto out = g_pHyprRenderer->getWorkBuffer(ctx, canvas.size());
        if (!out)
            return {.framebuffer = in.framebuffer, .box = in.box, .success = false};

        // The input's pixels (from the monitor's top left) where the view has them: p × z + K, K the view's shift
        // (shownBox at the monitor's top left), in pixels; then from the output's own top left.
        const Vector2D shift = shownBox(CBox{0, 0, 0, 0}, monitor).pos() * scale;
        const auto     tex   = in.framebuffer->getTexture();
        const CBox     drawn = CBox{in.box.x * g_zoom.z + shift.x - canvas.x, in.box.y * g_zoom.z + shift.y - canvas.y, tex->m_size.x * g_zoom.z, tex->m_size.y * g_zoom.z};
        const CBox     shown = CBox{in.box.x * g_zoom.z + shift.x - canvas.x, in.box.y * g_zoom.z + shift.y - canvas.y, in.box.w * g_zoom.z, in.box.h * g_zoom.z};

        Render::GL::CFramebufferBindingGuard bindings{g_pHyprRenderer->glBackend()};
        auto                                 state  = ctx.saveDrawState();
        auto&                                render = ctx.m_data;
        g_pHyprRenderer->bindFB(ctx, out);
        // All of the output cleared: Hyprland clears only its render data's damage, and a work buffer is used again
        // as it was left (11 Nov: the rest of the screen showed what an earlier buffer held, sheared windows, "the
        // zoom is fucked"). Put back as it was when this returns (saveDrawState).
        const CRegion all{CBox{0, 0, canvas.w, canvas.h}};
        render.damage          = all;
        render.finalDamage     = all;
        render.transformDamage = false;
        render.clipBox         = {};
        render.renderModif     = {};
        render.fbSize          = canvas.size();
        g_pHyprRenderer->setProjectionType(ctx, Render::RPT_EXPORT);
        g_pHyprRenderer->draw(ctx, CClearPassElement::SClearData{CHyprColor(0, 0, 0, 0)});
        // The input scaled by z where the view has it; only its own part (a work buffer can be larger than asked).
        CRegion part{shown};
        part.intersect(all);
        if (!part.empty())
            Render::GL::g_pHyprOpenGL->renderTexture(ctx, tex, drawn, {.damage = &part, .a = 1.F});
        return {.framebuffer = out, .box = canvas};
    }
}

void Zoom::start() {
    if (!g_zoom.listeners.empty())
        return;
    g_zoom.timer = makeShared<CEventLoopTimer>(std::nullopt, [](SP<CEventLoopTimer>, void*) { tick(); }, nullptr);
    g_pEventLoopManager->addTimer(g_zoom.timer);

    auto& events = Event::bus()->m_events;
    g_zoom.listeners.push_back(events.render.preChecks.listen([](PHLMONITOR monitor) {
        if (g_zoom.active && moving() && zoomedOn(monitor))
            tick(true);
    }));
    g_zoom.listeners.push_back(events.input.mouse.axis.listen([](IPointer::SAxisEvent event, Event::SCallbackInfo& info) {
        const auto at = g_pInputManager->getMouseCoordsInternal();
        if (event.axis != WL_POINTER_AXIS_VERTICAL_SCROLL)
            return;
        // Another screen's bare desktop: its wallpaper hears no pointer, so there's nothing under it to ask, as the main one's does.
        if (!g_zoom.active && event.delta > 0 && State::monitorState()->monitors().size() > 1 && !windowAt(at)) {
            runLua("atmosCanvas.wheel()");
            info.cancelled = g_zoom.active;
            return;
        }
        if (!g_zoom.active || overShell(at))
            return;
        info.cancelled = true;
        zoom(event.delta / WHEEL, {});
    }));
    g_zoom.listeners.push_back(events.input.mouse.button.listen([](IPointer::SButtonEvent event, Event::SCallbackInfo& info) {
        if (!g_zoom.active)
            return;
        const auto at = g_pInputManager->getMouseCoordsInternal();
        if (event.state == WL_POINTER_BUTTON_STATE_RELEASED) {
            if (event.button == BTN_LEFT && !g_zoom.resized.expired()) {
                info.cancelled = true;
                endResize();
                return;
            }
            // Let go of a drag of the canvas: the press was the canvas's, so the release is. Of a window pressed:
            // where it was pressed, a click (back in to it); moved, it stays where it was dragged to, or on the
            // window grid's nearest line (hyprland.lua atmosGrid).
            if (event.button == BTN_LEFT && !g_zoom.pressed.expired()) {
                const auto window = g_zoom.pressed.lock();
                const bool click  = !g_zoom.moving;
                g_zoom.pressed.reset();
                g_zoom.moving  = false;
                info.cancelled = true;
                if (click && window && !g_zoom.glide)
                    into(window, at);
                else if (!click && window)
                    dropped(window);
                return;
            }
            if (g_zoom.dragging) {
                g_zoom.dragging = false;
                info.cancelled  = true;
            } else if (!overShell(at))
                info.cancelled = true;
            return;
        }
        if (overShell(at))
            return;
        info.cancelled = true;
        if (event.button == BTN_RIGHT) {
            outAt(at);
            return;
        }
        if (event.button != BTN_LEFT || g_zoom.glide)
            return;
        // Super held: the canvas, wherever the pointer is. Else a window under it is
        // pressed (a click or a drag of it: told apart as it moves or is let go), and the bare canvas dragged.
        const bool super = static_cast<bool>(g_pInputManager->getModsFromAllKBs() & Input::HL_MODIFIER_META);
        if (const auto [window, edge] = edgeUnder(at); window && !super) {
            g_zoom.fitted      = false;
            g_zoom.resized     = window;
            g_zoom.resizedFrom = window->geometricBox(Desktop::View::IGeometric::GEOMETRIC_CURRENT);
            g_zoom.last = g_zoom.resizeTo = at;
            g_layoutManager->beginDragTarget(window->layoutTarget(), MBIND_RESIZE, edge);
            return;
        }
        if (const auto window = super ? nullptr : windowUnder(at)) {
            g_zoom.pressed   = window;
            g_zoom.pressedAt = at;
            g_zoom.carry     = {};
            g_zoom.moving    = false;
            g_zoom.last      = at;
            return;
        }
        g_zoom.fitted   = false;
        g_zoom.dragging = true;
        g_zoom.last     = at;
    }));
    g_zoom.listeners.push_back(events.input.mouse.move.listen([](Vector2D at, Event::SCallbackInfo& info) {
        if (!g_zoom.active)
            return;
        if (!g_zoom.resized.expired()) {
            info.cancelled  = true;
            g_zoom.resizeTo = g_zoom.resizeTo + (at - g_zoom.last) / g_zoom.z;
            g_zoom.last     = at;
            g_layoutManager->moveMouse(g_zoom.resizeTo);
            damage();
            return;
        }
        if (!g_zoom.pressed.expired()) {
            info.cancelled = true;
            if (!g_zoom.moving && (std::abs(at.x - g_zoom.pressedAt.x) >= DRAG_PX || std::abs(at.y - g_zoom.pressedAt.y) >= DRAG_PX)) {
                g_zoom.moving = true;
                g_zoom.fitted = false;
                g_zoom.last   = g_zoom.pressedAt;
            }
            if (g_zoom.moving) {
                // The pointer's way at the canvas's scale, in whole points (the rest carried to the next move).
                g_zoom.carry      = g_zoom.carry + (at - g_zoom.last) / g_zoom.z;
                g_zoom.last       = at;
                const Vector2D by = {std::trunc(g_zoom.carry.x), std::trunc(g_zoom.carry.y)};
                if (by.x != 0 || by.y != 0) {
                    g_zoom.carry = g_zoom.carry - by;
                    if (const auto target = movable(g_zoom.pressed.lock())) {
                        g_layoutManager->moveTarget(by, target);
                        target->warpPositionSize();
                    }
                    damage();
                }
            }
            return;
        }
        if (g_zoom.dragging) {
            info.cancelled = true;
            drag(at - g_zoom.last);
            g_zoom.last = at;
            return;
        }
        // No app hovered as it's drawn somewhere else; the shell's windows as ever.
        const bool shell = overShell(at);
        showEdge(shell ? Layout::CORNER_NONE : edgeUnder(at).second);
        if (!shell)
            info.cancelled = true;
    }));
    g_zoom.listeners.push_back(events.input.keyboard.key.listen([](IKeyboard::SKeyEvent event, Event::SCallbackInfo& info) {
        if (!g_zoom.active || event.keycode != KEY_ESC)
            return;
        info.cancelled = true;
        if (event.state == WL_KEYBOARD_KEY_STATE_PRESSED)
            outAt(g_pInputManager->getMouseCoordsInternal());
    }));
    // Anything else changing under it: back at 100 % at once.
    g_zoom.listeners.push_back(events.window.open.listen([](PHLWINDOW) { end(); }));
    g_zoom.listeners.push_back(events.workspace.active.listen([](PHLWORKSPACE) { end(); }));
}

void Zoom::stop() {
    end();
    g_zoom.listeners.clear();
    if (g_zoom.timer) {
        g_zoom.timer->cancel();
        g_pEventLoopManager->removeTimer(g_zoom.timer);
    }
    g_zoom.timer = nullptr;
}

/** The canvas taken up (not zoomed yet): `windows` on every monitor but one with a full-screen window or turned, each drawn through the zoom. */
static bool begin(const std::vector<PHLWINDOW>& windows, const Vector2D& at) {
    const auto monitor = State::monitorState()->query().vec(at).run();
    // A rotated or flipped monitor's buffer isn't drawn as this draws it: not zoomed there.
    if (!monitor || monitor->m_transform != WL_OUTPUT_TRANSFORM_NORMAL)
        return false;
    g_zoom.monitors = {monitor};
    for (const auto& other : State::monitorState()->monitors()) {
        if (other != monitor && other->m_transform == WL_OUTPUT_TRANSFORM_NORMAL && !Fullscreen::controller()->hasFullscreen(other))
            g_zoom.monitors.emplace_back(other);
    }
    std::vector<PHLWINDOWREF> kept;
    for (const auto& window : windows) {
        if (movable(window) && zoomedOn(window->m_monitor.lock()) && !window->effects().hasActiveTransformers())
            kept.emplace_back(window);
    }
    if (kept.empty()) {
        g_zoom.monitors.clear();
        return false;
    }
    g_zoom.active  = true;
    g_zoom.windows = std::move(kept);
    g_zoom.z = g_zoom.zTarget = 1;
    g_zoom.focus              = monitor->logicalBox().middle();
    g_zoom.offset             = {};
    g_zoom.fitted             = false;
    g_zoom.set.clear();
    for (auto& weak : g_zoom.windows) {
        if (const auto window = weak.lock()) {
            g_zoom.set.insert(&window->presentation());
            window->effects().transformers()->emplace<CZoomTransformer>(weak);
            const auto surface = window->wlSurface() ? window->wlSurface()->resource() : nullptr;
            if (surface)
                surface->breadthfirst([](SP<CWLSurfaceResource> each, const Vector2D&, void*) {
                    if (each)
                        g_zoom.commits.push_back(each->m_events.commit.listen([] {
                            if (g_zoom.active)
                                damage();
                        }));
                }, nullptr);
        }
    }
    damage();
    return true;
}

void Zoom::lines(double step) {
    g_zoom.lines = std::isfinite(step) && step > 0 ? step : 0;
}

bool Zoom::home() {
    if (!g_zoom.active || !g_zoom.timer)
        return false;
    // 100 %, the view where it was before it was zoomed: nothing moved (O back at 0).
    g_zoom.q.reset();
    g_zoom.at.reset();
    g_zoom.fitted  = false;
    g_zoom.zTarget = 1;
    g_zoom.glide   = SGlide{.z0 = g_zoom.z, .z1 = 1, .o0 = g_zoom.offset, .o1 = {}, .at = Clock::now(), .ms = FIT_MS};
    g_zoom.timer->updateTimeout(std::chrono::milliseconds(1));
    return true;
}

bool Zoom::fit(const std::vector<PHLWINDOW>& windows) {
    if (!g_zoom.timer)
        return false;
    // Asked again while they're fitted: home.
    if (g_zoom.active && g_zoom.fitted)
        return home();
    if (!g_zoom.active && !begin(windows, g_pInputManager->getMouseCoordsInternal()))
        return false;
    const auto          monitor = State::monitorState()->query().vec(g_pInputManager->getMouseCoordsInternal()).run();
    std::optional<CBox> all;
    for (auto& weak : g_zoom.windows) {
        const auto window = weak.lock();
        if (!window || !validMapped(window) || window->isHidden())
            continue;
        const CBox box = window->getFullWindowBoundingBox();
        if (!all) {
            all = box;
            continue;
        }
        const double x0 = std::min(all->x, box.x), y0 = std::min(all->y, box.y);
        const double x1 = std::max(all->x + all->w, box.x + box.w), y1 = std::max(all->y + all->h, box.y + box.h);
        all = CBox{x0, y0, x1 - x0, y1 - y0};
    }
    if (!monitor || !all || all->w <= 0 || all->h <= 0) {
        if (g_zoom.z >= 1 && g_zoom.zTarget >= 1)
            end();
        return false;
    }
    // Every window in the work area: as large as fits FIT of it (never past 100 %), their middle in its middle:
    // V(p) = F + (p + O − F) z, so O = F + (A − F) / z − B for the box's middle B at the area's middle A.
    const CBox   area = fitArea(monitor, all->size());
    const double z    = std::clamp(std::min(FIT * area.w / all->w, FIT * area.h / all->h), LEAST, 1.0);
    // F at A, the view as it is (O' = O + (F − F') (1 − z) / z): they glide there straight.
    g_zoom.offset     = g_zoom.offset + (g_zoom.focus - area.middle()) * ((1 - g_zoom.z) / g_zoom.z);
    g_zoom.focus      = area.middle();
    const Vector2D o  = g_zoom.focus + (area.middle() - g_zoom.focus) / z - all->middle();
    g_zoom.q.reset();
    g_zoom.at.reset();
    g_zoom.zTarget = z;
    g_zoom.fitted  = z < 1;
    g_zoom.glide   = SGlide{.z0 = g_zoom.z, .z1 = z, .o0 = g_zoom.offset, .o1 = o, .at = Clock::now(), .ms = FIT_MS};
    g_zoom.timer->updateTimeout(std::chrono::milliseconds(1));
    return true;
}

bool Zoom::zoom(double steps, const std::vector<PHLWINDOW>& windows) {
    if (!g_zoom.timer || !std::isfinite(steps) || steps == 0)
        return false;
    const auto at = g_pInputManager->getMouseCoordsInternal();
    if (!g_zoom.active) {
        if (steps < 0 || !begin(windows, at))
            return false;
    }
    wake();
    g_zoom.fitted = false;
    g_zoom.glide.reset();
    anchorAt(at);
    g_zoom.zTarget = std::clamp(g_zoom.zTarget * std::pow(STEP, steps), LEAST, 1.0);
    return true;
}

bool Zoom::showsOn(const Desktop::View::CWindowPresentation* presentation, const PHLMONITOR& monitor) {
    return g_zoom.active && zoomed(presentation) && zoomedOn(monitor);
}

bool Zoom::drag(const Vector2D& delta) {
    if (!g_zoom.active || !g_zoom.dragging)
        return false;
    g_zoom.offset = g_zoom.offset + delta / g_zoom.z;
    g_zoom.q.reset();
    g_zoom.at.reset();
    damage();
    return true;
}

bool Zoom::active() {
    return g_zoom.active;
}

std::optional<std::pair<Vector2D, double>> Zoom::shownAt(const PHLWINDOW& window) {
    if (!g_zoom.active || !window || !zoomed(window) || g_zoom.z <= 0)
        return std::nullopt;
    return std::pair{viewOf(window->getFullWindowBoundingBox().pos()), g_zoom.z};
}

std::optional<std::pair<Vector2D, double>> Zoom::drawnPoint(const PHLWINDOW& window, const Vector2D& at) {
    if (!g_zoom.active || !window || !zoomed(window) || g_zoom.z <= 0)
        return std::nullopt;
    // Drawn where it really is (its own pass, unmoved since 0.57), then where the view has it
    // (CZoomTransformer::transform): a point on the screen back through the view is the canvas's point.
    return std::pair{canvasAt(at), g_zoom.z};
}
