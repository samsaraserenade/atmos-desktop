// Every window's glass blurred from what's behind it alone, and the taskbar's
// and the sidebar's as one pane (hyprland.lua atmosBars.glass says which
// windows those two are: Atmos's, by the roles it gave them).
//
// Hyprland blurs a see-through window from what's been drawn under it so far,
// sampling a blur's reach past its edges: whatever stood beside the window,
// another window's glass or an app, bled into it as a band some 30 pixels
// deep along that edge. Here the blur is made from a copy of the frame in
// which everything past the window's edges is the window's own edge pixels,
// stretched out (behind its glass, at its edge, is what's behind the edge):
// nothing beside a window reaches into its glass.
//
// The taskbar and the sidebar are drawn one after the other, so the second
// one's blur also took in the first one's glass along their seam, and the two
// never looked like one pane. The first of them drawn in a frame has one blur
// made over both (each one's part of the frame's damage), from what's behind
// them both, and the other takes that same blur instead of making its own:
// the glass runs on across the seam. Only when nothing that the later one's
// blur should see is drawn between them (another pinned window, or a menu, in
// its reach); else each its own, still from behind it alone.
//
// Anything not quite as expected (another framebuffer, a transformed frame, a
// popup's own surface, a window with no box): Hyprland's own blur, as before.
//
// Hyprland 0.57: the frame copied and kept here, then blurred by Hyprland's own
// dual Kawase blur, with what it was told about the window passed on. The frame
// it blurs is a copy made before each window is drawn (a backdrop scope), so the
// source is that copy or, without one, the frame itself.
#include "glass.hpp"
#include "zoom.hpp"
#include "program.hpp"
#include "liquid.hpp"
#include "place.hpp"
#include "state.hpp"

#include "../config/ConfigValue.hpp"
#include "../debug/log/Logger.hpp"
#include "../desktop/state/WindowState.hpp"
#include "../desktop/view/Popup.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../event/EventBus.hpp"
#include "../output/Monitor.hpp"
#include "../render/GLRenderer.hpp"
#include "../render/OpenGL.hpp"
#include "../render/Context.hpp"
#include "../render/Renderer.hpp"
#include "../render/blur/Provider.hpp"
#include "../render/gl/GLFramebuffer.hpp"
#include "../render/pass/Pass.hpp"
#include "../render/pass/TexPassElement.hpp"
#include "../desktop/view/WLSurface.hpp"
#include "../render/Texture.hpp"

#include <algorithm>
#include <cmath>
#include <optional>
#include <string_view>
#include <type_traits>

using namespace AtmosBars;
using namespace Render;

namespace {
    // CHyprGLRenderer::blurFramebuffer(ctx, source, strength, damage, context) is what every live blur of the frame
    // goes through (IHyprRenderer::blurMainFramebuffer): it asks Glass::blur, which blurs with Hyprland's own
    // (handed in) what it keeps to a window. (A hook on that function while this was a plugin.)

    // One call of the blur: what's passed on to Hyprland's for a source of ours.
    struct SCall {
        const Glass::FHyprlandBlur& hyprland;
        CRenderContext&     ctx;
        float               strength = 1.F;
        const SBlurContext& context;
    };

    // One blur made for all the joined windows, for the rest of this frame.
    struct SShared {
        PHLMONITORREF             monitor;
        // The frame drawn into (each window blurs its own copy of it: compared by the frame, not the copy).
        WP<IFramebuffer>          target;
        float                     a = 1.F;
        // Held: Hyprland lends a work buffer to no one else while it's held.
        SP<IFramebuffer>          blurred;
        // Where it's right: every joined window's part of the frame's damage.
        CRegion                   covered;
        PHLWINDOWREF              maker;
        std::vector<PHLWINDOWREF> took;
    };

    struct {
        bool                             started = false;
        std::vector<PHLWINDOWREF>        joined;
        std::optional<SShared>           shared;
        std::optional<CBox>              next; // Glass::SWithin: the box the next blur keeps to
        std::vector<CHyprSignalListener> listeners;
    } g_glass;

    bool contains(const std::vector<PHLWINDOWREF>& refs, const PHLWINDOW& window) {
        return std::ranges::any_of(refs, [&](const PHLWINDOWREF& ref) { return ref.lock() == window; });
    }

    bool joined(const PHLWINDOW& window) {
        return contains(g_glass.joined, window);
    }

    /** A window's box (`box`, in layout points) as the renderer has it on `monitor`: its pixels, before the monitor's transform. */
    CBox drawnBox(const CBox& box, const PHLWINDOW& window, const PHLMONITOR& monitor) {
        return onMonitor(sliding(box, window), window, monitor);
    }

    CBox windowBox(const PHLWINDOW& window, const PHLMONITOR& monitor) {
        return drawnBox(window->getWindowMainSurfaceBox(), window, monitor);
    }

    bool drawnOn(const PHLWINDOW& window, const PHLMONITOR& monitor) {
        return window->mapped() && !window->isHidden() && window->presentation().visibleOnMonitor(monitor);
    }

    /**
     * How far a blur of a pixel reads around it, in pixels: a little over the dual Kawase blur's own reach
     * (CDualKawaseBlurProvider::expandDamage), as it was reckoned here.
     */
    double blurReach() {
        static auto PSIZE   = CConfigValue<Config::INTEGER>("decoration:blur:size");
        static auto PPASSES = CConfigValue<Config::INTEGER>("decoration:blur:passes");
        return 2.0 * std::clamp(*PSIZE, (int64_t)1, (int64_t)40) * std::pow(2, std::clamp(*PPASSES, (int64_t)1, (int64_t)8));
    }

    /** Whether any of a window's menus (its popups) is in `reach`. */
    bool menusIn(const PHLWINDOW& window, const CBox& reach, const PHLMONITOR& monitor) {
        const auto& head = window->popupHead();
        if (!head || window->popupMappedTreeSize() == 0)
            return false;
        bool found = false;
        head->breadthfirst(
            [&](SP<Desktop::View::CPopup> popup, void*) {
                if (found || !popup || !popup->mapped() || popup->inert())
                    return;
                CBox box = CBox{popup->coordsGlobal(), popup->size()}.translate(-monitor->m_position).scale(monitor->m_scale).round();
                found    = !box.intersection(reach).empty();
            },
            nullptr);
        return found;
    }

    /**
     * Whether nothing is drawn between the window that made the shared blur and
     * `window` that its blur should see: Hyprland draws pinned windows last, in
     * their stacking order (Renderer.cpp, "pinned always above"), each with its
     * menus; only theirs can be between. Never when either isn't pinned.
     */
    bool nothingBetween(const PHLWINDOW& maker, const PHLWINDOW& window, const PHLMONITOR& monitor) {
        if (!pinned(maker) || !pinned(window))
            return false;
        const auto& stack = Desktop::windowState()->windows();
        const auto  from  = std::ranges::find(stack, maker);
        const auto  to    = std::ranges::find(stack, window);
        if (from == stack.end() || to == stack.end() || from >= to)
            return false;
        const CBox reach = windowBox(window, monitor).expand(blurReach());
        if (menusIn(maker, reach, monitor))
            return false;
        for (auto it = from + 1; it != to; ++it) {
            const auto& other = *it;
            if (!other || !pinned(other) || !drawnOn(other, monitor))
                continue;
            if (menusIn(other, reach, monitor))
                return false;
            if (!joined(other) && !drawnBox(other->getFullWindowBoundingBox(), other, monitor).intersection(reach).empty())
                return false;
        }
        return true;
    }

    /** Whether all of `region` is in `boxes` (each a little over, for rounding). */
    bool inside(const CRegion& region, const std::vector<CBox>& boxes) {
        CRegion rest = region.copy();
        for (auto box : boxes)
            rest.subtract(CRegion{box.expand(2)});
        return rest.empty();
    }

    // A box's edges and corners stretched out around it: each pixel outside the box is the box's pixel nearest to it.
    // Drawn, not blitted: NVIDIA's driver (620.70) kept memory for every stretched glBlitFramebuffer and never gave it
    // back (17 Nov: the compositor grew ~40 MB an hour of use, a nested one with two windows animating ~10 MB a minute,
    // all of it these copies, eight a box; plain copies of the boxes cost nothing).
    constexpr const char* EDGES = R"(#version 300 es
precision highp float;
uniform sampler2D source; // the frame
uniform ivec4 box;        // x, y, w, h, in the framebuffer's pixels (as the blits' are)
out vec4 colour;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 lo = box.xy, hi = box.xy + box.zw - 1;
    if (all(greaterThanEqual(p, lo)) && all(lessThanEqual(p, hi)))
        discard; // its inside: copied as it is, after
    colour = texelFetch(source, clamp(p, lo, hi), 0);
}
)";

    struct {
        GLuint program = 0;
        GLuint vao     = 0;
        bool   failed  = false; // once: a driver that won't build it isn't asked every frame
        GLint  source = -1, box = -1;
    } g_edges;

    bool edgesReady() {
        if (g_edges.program)
            return true;
        if (g_edges.failed)
            return false;
        g_edges.failed       = true;
        const GLuint program = Program::build("the glass's edges", EDGES);
        if (!program)
            return false;
        g_edges.program = program;
        g_edges.source  = glGetUniformLocation(program, "source");
        g_edges.box     = glGetUniformLocation(program, "box");
        glGenVertexArrays(1, &g_edges.vao);
        g_edges.failed = false;
        return true;
    }

    /**
     * A copy of `source` with `boxes` as they are and, for a blur's reach and
     * more around them, their edge pixels stretched out: what a blur of it
     * samples past their edges is what's at their edges (EDGES, drawn), the
     * boxes blitted, and only as far as a blur for `damage` reads: the scissor
     * kept to it, then off (as Hyprland's own blur sets it as it pleases).
     */
    SP<IFramebuffer> keptTo(CRenderContext& ctx, GL::CGLFramebuffer& source, std::vector<CBox> boxes, const CRegion& damage, const PHLMONITOR& monitor) {
        const auto copy  = g_pHyprRenderer->getWorkBuffer(ctx);
        auto*      gl    = copy ? dynamic_cast<GL::CGLFramebuffer*>(copy.get()) : nullptr;
        const auto frame = source.getTexture();
        if (!gl || !frame || !frame->m_texID || copy->m_size.x < 1 || copy->m_size.y < 1 || !edgesReady())
            return nullptr;
        const auto TRANSFORM = Math::wlTransformToHyprutils(Math::invertTransform(monitor->m_transform));
        const CBox SCREEN    = {{}, monitor->m_transformedSize};
        for (auto& box : boxes)
            box = box.transform(TRANSFORM, monitor->m_transformedSize.x, monitor->m_transformedSize.y).intersection(SCREEN).round();
        std::erase_if(boxes, [](const CBox& box) { return box.w < 1 || box.h < 1; });
        if (boxes.empty())
            return nullptr;

        const int out = (int)std::ceil(blurReach()) + 2;
        // What a blur of `damage` reads: a copy of a whole window for a blinking cursor in it was most of the work.
        const CBox read = damage.copy().getExtents().expand(out).transform(TRANSFORM, monitor->m_transformedSize.x, monitor->m_transformedSize.y).intersection(SCREEN).round();
        if (read.w < 1 || read.h < 1)
            return nullptr;
        // Everything of GL's this changes, as it was: Hyprland binds framebuffers for drawing only, and keeps its own
        // note of some of the rest.
        GLint readBefore = 0, drawBefore = 0, program = 0, vao = 0, active = 0, tex0 = 0;
        GLint viewport[4] = {};
        glGetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &readBefore);
        glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &drawBefore);
        glGetIntegerv(GL_CURRENT_PROGRAM, &program);
        glGetIntegerv(GL_VERTEX_ARRAY_BINDING, &vao);
        glGetIntegerv(GL_VIEWPORT, viewport);
        glGetIntegerv(GL_ACTIVE_TEXTURE, &active);
        glActiveTexture(GL_TEXTURE0);
        glGetIntegerv(GL_TEXTURE_BINDING_2D, &tex0);
        const bool blend = glIsEnabled(GL_BLEND);
        // Errors before ours, cleared (a few at most: a driver that keeps saying one, a lost context, isn't waited on).
        for (int i = 0; i < 16 && glGetError() != GL_NO_ERROR; ++i) {
        }
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, gl->getFBID());
        glViewport(0, 0, (GLsizei)copy->m_size.x, (GLsizei)copy->m_size.y);
        GL::g_pHyprOpenGL->setCapStatus(GL_BLEND, false);
        glUseProgram(g_edges.program);
        glBindVertexArray(g_edges.vao);
        glBindTexture(GL_TEXTURE_2D, frame->m_texID);
        glUniform1i(g_edges.source, 0);
        // Each box's edges and corners stretched out; then every box itself over them (one box's outside is another's inside).
        for (const auto& box : boxes) {
            const CBox around = read.intersection(CBox{box}.expand(out));
            if (around.w < 1 || around.h < 1)
                continue;
            GL::g_pHyprOpenGL->scissor(ctx, around, false);
            glUniform4i(g_edges.box, (GLint)box.x, (GLint)box.y, (GLint)box.w, (GLint)box.h);
            glDrawArrays(GL_TRIANGLES, 0, 3);
        }
        GL::g_pHyprOpenGL->scissor(ctx, read, false);
        glBindFramebuffer(GL_READ_FRAMEBUFFER, source.getFBID());
        for (const auto& box : boxes) {
            const int x = box.x, y = box.y, r = box.x + box.w, b = box.y + box.h;
            glBlitFramebuffer(x, y, r, b, x, y, r, b, GL_COLOR_BUFFER_BIT, GL_NEAREST);
        }
        // A copy the driver refused (framebuffers of formats it won't blit between): Hyprland's own blur instead.
        const bool copied = glGetError() == GL_NO_ERROR;
        glBindTexture(GL_TEXTURE_2D, tex0);
        glActiveTexture(active);
        glBindVertexArray(vao);
        glUseProgram(program);
        GL::g_pHyprOpenGL->setCapStatus(GL_BLEND, blend);
        GL::g_pHyprOpenGL->setCapStatus(GL_SCISSOR_TEST, false);
        glViewport(viewport[0], viewport[1], viewport[2], viewport[3]);
        glBindFramebuffer(GL_READ_FRAMEBUFFER, readBefore);
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, drawBefore);
        return copied ? copy : nullptr;
    }

    /** Hyprland's blur (`call`'s) of `source` for `damage`, kept to `boxes`; null when it can't be. The framebuffer it's in, held by whoever holds it. */
    SP<IFramebuffer> blurKept(const SCall& call, GL::CGLFramebuffer& source, const std::vector<CBox>& boxes, const PHLMONITOR& monitor, const CRegion& damage) {
        SP<IFramebuffer> kept = keptTo(call.ctx, source, boxes, damage, monitor);
        if (!kept || !dynamic_cast<GL::CGLFramebuffer*>(kept.get()))
            return nullptr;
        return call.hyprland(call.ctx, kept, call.strength, damage, call.context);
    }

    /**
     * The glass's border (liquid.cpp): the blur of `box` (`window`'s) cleared toward its edge, or null (the plain blur
     * then). It reads each pixel's own place only, so the blur is made for what's redrawn and no further.
     */
    SP<IFramebuffer> lensed(const SCall& call, GL::CGLFramebuffer& source, const CBox& box, const PHLWINDOW& window, const PHLMONITOR& monitor, const CRegion& damage) {
        const auto reach   = Liquid::reach(monitor->m_scale);
        const auto blurred = blurKept(call, source, {box}, monitor, damage);
        if (!blurred)
            return nullptr;
        // In the framebuffer's pixels, as keptTo's boxes.
        const auto   TRANSFORM = Math::wlTransformToHyprutils(Math::invertTransform(monitor->m_transform));
        const double W = monitor->m_transformedSize.x, H = monitor->m_transformedSize.y;
        CBox         inFb      = box;
        inFb.transform(TRANSFORM, W, H).round();
        CBox region = damage.copy().getExtents();
        region      = region.transform(TRANSFORM, W, H).intersection(inFb.copy().expand(1)).round();
        return Liquid::lens(call.ctx, source, blurred, inFb, window->presentation().rounding() * monitor->m_scale, region, reach, monitor);
    }

}

SP<IFramebuffer> AtmosBars::Glass::blur(CRenderContext& ctx, const SP<IFramebuffer>& source, float strength, const CRegion& damage, const SBlurContext& context,
                                        const FHyprlandBlur& hyprland) {
    {
        const auto own      = [&] { return hyprland(ctx, source, strength, damage, context); };
        if (!g_glass.started)
            return own();
        auto&       data    = ctx.m_data;
        const auto  monitor = data.pMonitor.lock();
        auto*       gl      = source ? dynamic_cast<GL::CGLFramebuffer*>(source.get()) : nullptr;
        // The frame so far: the frame itself, or the copy of it made before this window was drawn (a backdrop scope).
        const bool frame = source && (source == data.currentFB || (!ctx.m_backdropCaptures.empty() && source == ctx.m_backdropCaptures.back().framebuffer));
        // Blurring the frame, nothing moving or scaling it: else Hyprland's own. Zoomed out (zoom.cpp), windows
        // aren't drawn where they are: Hyprland's own too (ours, kept to where a window is, showed what was left in
        // a work buffer, coloured noise, where the window really was).
        if (damage.empty() || !monitor || !gl || !frame || (data.renderModif.enabled && !data.renderModif.modifs.empty()) || Zoom::active()) {
            g_glass.next.reset();
            return own();
        }
        const SCall call{.hyprland = hyprland, .ctx = ctx, .strength = strength, .context = context};

        // Kept to one box when all of the damage is in it, else Hyprland's own. A window's own glass (`lensFor`) with
        // its border, Glass border on.
        const auto alone = [&](const CBox& box, const PHLWINDOW& lensFor) -> SP<IFramebuffer> {
            if (!inside(damage, {box}))
                return own();
            if (lensFor && g_bars && g_bars->look.liquid && !g_bars->look.solid && !g_bars->look.black) {
                if (const auto lens = lensed(call, *gl, box, lensFor, monitor, damage))
                    return lens;
            }
            const auto blurred = blurKept(call, *gl, {box}, monitor, damage);
            return blurred ? blurred : own();
        };

        // Atmos's title bar on an app's window (bar.cpp): its glass kept to the window, bar and all.
        if (const auto box = std::exchange(g_glass.next, std::nullopt))
            return alone(*box, nullptr);

        // A window's own surface (not a menu's: its glass is over the window it comes from, and may show it).
        const auto window = data.currentWindow.lock();
        if (!window || !window->wlSurface() || window->wlSurface()->resource() != data.surface.lock())
            return own();

        if (!joined(window))
            return alone(windowBox(window, monitor), window);

        if (auto& shared = g_glass.shared; shared && shared->monitor.lock() == monitor && shared->target.lock() == data.currentFB && shared->a == strength) {
            const auto maker = shared->maker.lock();
            const bool took  = contains(shared->took, window);
            // Drawn again with it already taken: another render of the frame (made afresh below).
            if (maker && !took && damage.copy().subtract(shared->covered).empty() && nothingBetween(maker, window, monitor)) {
                shared->took.emplace_back(window);
                return shared->blurred;
            }
            if (!took)
                return alone(windowBox(window, monitor), nullptr);
        }

        // Its own part, and every other joined window's part of the frame's damage (a little over, for rounding),
        // kept to all of them: their outside is never sampled, their inside always.
        std::vector<CBox> boxes = {windowBox(window, monitor)};
        CRegion           all{damage};
        const auto&       frameDamage = ctx.m_pass.damage();
        for (const auto& ref : g_glass.joined) {
            const auto other = ref.lock();
            if (!other || other == window || !drawnOn(other, monitor))
                continue;
            boxes.push_back(windowBox(other, monitor));
            all.add(frameDamage.copy().intersect(boxes.back().copy().expand(2)));
        }
        if (!inside(all, boxes))
            return own();
        // Held: it's no one else's until the other has taken it.
        const auto blurred = blurKept(call, *gl, boxes, monitor, all);
        if (!blurred)
            return own();
        g_glass.shared = SShared{.monitor = monitor, .target = data.currentFB, .a = strength, .blurred = blurred, .covered = all, .maker = window, .took = {window}};
        return blurred;
    }
}

bool AtmosBars::Glass::start() {
    if (g_glass.started)
        return true;
    g_glass.started = true;
    // Let go between frames: a work buffer held no longer than a frame, nothing of one frame taken for the next.
    g_glass.listeners.push_back(Event::bus()->m_events.render.stage.listen([](const Event::SRenderStageEvent& event) {
        if (event.stage == RENDER_LAST_MOMENT || event.stage == RENDER_POST) {
            g_glass.shared.reset();
            g_glass.next.reset();
        }
    }));
    return true;
}

void AtmosBars::Glass::stop() {
    Liquid::stop();
    g_glass.listeners.clear();
    g_glass.shared.reset();
    g_glass.next.reset();
    g_glass.joined.clear();
    g_glass.started = false;
}

void AtmosBars::Glass::join(const std::vector<PHLWINDOW>& windows) {
    g_glass.shared.reset();
    for (const auto& ref : g_glass.joined) {
        if (const auto window = ref.lock())
            g_pHyprRenderer->damageWindow(window);
    }
    g_glass.joined.clear();
    for (const auto& window : windows) {
        g_glass.joined.emplace_back(window);
        g_pHyprRenderer->damageWindow(window);
    }
}

// 3 Dec: "the launcher should recieve the same blur as the other bars". Its window is the size of its biggest list, at
// the screen's bottom left, its bottom row (the field) over the taskbar; what it draws above that changes shape as it
// opens (rail-motion.js), clear around it. Hyprland blurs a window's whole rectangle, so it had none (no_blur, from
// shell-host.cjs). Now blurred only where its pixels are drawn (DISCARD_ALPHA: the stencil Hyprland makes for a
// layer's ignore_alpha), and only above the taskbar: in that row the field draws on the taskbar's glass (none of its
// own), and its words would have blur under them, a second blur over the first.
void AtmosBars::Glass::drawnOnly(const PHLWINDOW& window, uint8_t& discardMode, float& discardOpacity) {
    static const std::string LAUNCHER = "Atmos Command Bar", TASKBAR = "Atmos Taskbar";
    constexpr double         ROW      = 54; // points: the taskbar's height (rim.cpp ROW, hypr.cjs TASKBAR_HEIGHT)
    // Anything with alpha over this: its glass at any opacity Settings allows, the edges of its corners too.
    constexpr float DRAWN = 0.02F;
    if (!window || window->metadata().title() != LAUNCHER)
        return;
    const auto surface = window->wlSurface();
    if (!surface)
        return;
    discardMode |= DISCARD_ALPHA;
    discardOpacity = DRAWN;

    const CBox box   = window->getWindowMainSurfaceBox();
    const CBox field = {box.x, box.y + box.h - ROW, box.w, ROW};
    bool       onTaskbar = false;
    for (const auto& other : Desktop::windowState()->windows()) {
        if (!other || other == window || !other->mapped() || other->isHidden() || other->metadata().title() != TASKBAR)
            continue;
        if (!other->getWindowMainSurfaceBox().intersection(field).empty()) {
            onTaskbar = true;
            break;
        }
    }
    // The region ext-background-effect-v1 gives a surface (OpenGL.cpp renderTextureWithBlurInternal keeps the blur
    // to it): in the surface's own points. Electron never uses the protocol, so nothing of a client's is overwritten.
    surface->m_hasBackgroundEffect = true;
    surface->m_blurRegion          = CRegion{0, 0, box.w, std::max(0.0, box.h - (onTaskbar ? ROW : 0.0))};
}

void AtmosBars::Glass::redraw() {
    g_glass.shared.reset();
    for (const auto& window : Desktop::windowState()->windows()) {
        if (window && window->mapped())
            g_pHyprRenderer->damageWindow(window);
    }
}

AtmosBars::Glass::SWithin::SWithin(const CBox& box) {
    g_glass.next = box;
}

AtmosBars::Glass::SWithin::~SWithin() {
    g_glass.next.reset();
}
