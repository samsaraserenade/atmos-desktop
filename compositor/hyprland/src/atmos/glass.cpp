// Every window's glass blurred from what's behind it alone.
//
// Hyprland blurs a see-through window from what's been drawn under it so far,
// sampling a blur's reach past its edges: whatever stood beside the window,
// another window's glass or an app, bled into it as a band some 30 pixels
// deep along that edge. Here the blur is made from a copy of the frame in
// which everything past the window's edges is the window's own edge pixels,
// stretched out (behind its glass, at its edge, is what's behind the edge):
// nothing beside a window reaches into its glass.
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
#include "../desktop/view/window/Window.hpp"
#include "../event/EventBus.hpp"
#include "../output/Monitor.hpp"
#include "../render/GLRenderer.hpp"
#include "../render/OpenGL.hpp"
#include "../render/Context.hpp"
#include "../render/Renderer.hpp"
#include "../render/blur/Provider.hpp"
#include "../render/gl/GLFramebuffer.hpp"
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
    // The taskbar's title (shell-windows.cjs SHELL_TITLES): it only decides how it's drawn.
    const std::string TASKBAR = "Atmos Taskbar";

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

    struct {
        bool                             started = false;
        std::optional<CBox>              next; // Glass::SWithin: the box the next blur keeps to
        std::vector<CHyprSignalListener> listeners;
    } g_glass;

    /** A window's box as the renderer has it on `monitor`: its pixels, before the monitor's transform. */
    CBox windowBox(const PHLWINDOW& window, const PHLMONITOR& monitor) {
        return onMonitor(sliding(window->getWindowMainSurfaceBox(), window), window, monitor);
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

    /** Whether all of `region` is in `box` (a little over, for rounding). */
    bool inside(const CRegion& region, const CBox& box) {
        return region.copy().subtract(CRegion{box.copy().expand(2)}).empty();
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
     * A copy of `source` with `box` as it is and, for a blur's reach and
     * more around it, its edge pixels stretched out: what a blur of it
     * samples past its edges is what's at its edges (EDGES, drawn), the
     * box blitted, and only as far as a blur for `damage` reads: the scissor
     * kept to it, then off (as Hyprland's own blur sets it as it pleases).
     */
    SP<IFramebuffer> keptTo(CRenderContext& ctx, GL::CGLFramebuffer& source, CBox box, const CRegion& damage, const PHLMONITOR& monitor) {
        const auto copy  = g_pHyprRenderer->getWorkBuffer(ctx);
        auto*      gl    = copy ? dynamic_cast<GL::CGLFramebuffer*>(copy.get()) : nullptr;
        const auto frame = source.getTexture();
        if (!gl || !frame || !frame->m_texID || copy->m_size.x < 1 || copy->m_size.y < 1 || !edgesReady())
            return nullptr;
        const auto TRANSFORM = Math::wlTransformToHyprutils(Math::invertTransform(monitor->m_transform));
        const CBox SCREEN    = {{}, monitor->m_transformedSize};
        box = box.transform(TRANSFORM, monitor->m_transformedSize.x, monitor->m_transformedSize.y).intersection(SCREEN).round();
        if (box.w < 1 || box.h < 1)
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
        // The box's edges and corners stretched out; then the box itself.
        if (const CBox around = read.intersection(CBox{box}.expand(out)); around.w >= 1 && around.h >= 1) {
            GL::g_pHyprOpenGL->scissor(ctx, around, false);
            glUniform4i(g_edges.box, (GLint)box.x, (GLint)box.y, (GLint)box.w, (GLint)box.h);
            glDrawArrays(GL_TRIANGLES, 0, 3);
        }
        GL::g_pHyprOpenGL->scissor(ctx, read, false);
        glBindFramebuffer(GL_READ_FRAMEBUFFER, source.getFBID());
        const int x = box.x, y = box.y, r = box.x + box.w, b = box.y + box.h;
        glBlitFramebuffer(x, y, r, b, x, y, r, b, GL_COLOR_BUFFER_BIT, GL_NEAREST);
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

    /** Hyprland's blur (`call`'s) of `source` for `damage`, kept to `box`; null when it can't be. */
    SP<IFramebuffer> blurKept(const SCall& call, GL::CGLFramebuffer& source, const CBox& box, const PHLMONITOR& monitor, const CRegion& damage) {
        SP<IFramebuffer> kept = keptTo(call.ctx, source, box, damage, monitor);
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
        const auto blurred = blurKept(call, source, box, monitor, damage);
        if (!blurred)
            return nullptr;
        // In the framebuffer's pixels, as keptTo's box.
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
        // its border, always since 17 Dec (its switch gone).
        const auto alone = [&](const CBox& box, const PHLWINDOW& lensFor) -> SP<IFramebuffer> {
            if (!inside(damage, box))
                return own();
            if (lensFor && g_bars && !g_bars->look.solid && !g_bars->look.black) {
                if (const auto lens = lensed(call, *gl, box, lensFor, monitor, damage))
                    return lens;
            }
            const auto blurred = blurKept(call, *gl, box, monitor, damage);
            return blurred ? blurred : own();
        };

        // Atmos's title bar on an app's window (bar.cpp): its glass kept to the window, bar and all.
        if (const auto box = std::exchange(g_glass.next, std::nullopt))
            return alone(*box, nullptr);

        // A window's own surface (not a menu's: its glass is over the window it comes from, and may show it).
        const auto window = data.currentWindow.lock();
        if (!window || !window->wlSurface() || window->wlSurface()->resource() != data.surface.lock())
            return own();

        // The taskbar's without the border, as it's always been (while its glass was made with the sidebar's).
        return alone(windowBox(window, monitor), window->metadata().title() == TASKBAR ? nullptr : window);
    }
}

bool AtmosBars::Glass::start() {
    if (g_glass.started)
        return true;
    g_glass.started = true;
    // Let go between frames: nothing of one frame taken for the next.
    g_glass.listeners.push_back(Event::bus()->m_events.render.stage.listen([](const Event::SRenderStageEvent& event) {
        if (event.stage == RENDER_LAST_MOMENT || event.stage == RENDER_POST) {
            g_glass.next.reset();
        }
    }));
    return true;
}

void AtmosBars::Glass::stop() {
    Liquid::stop();
    g_glass.listeners.clear();
    g_glass.next.reset();
    g_glass.started = false;
}

// 3 Dec: "the launcher should recieve the same blur as the other bars". Its window is the size of its biggest list, at
// the screen's bottom left, its bottom row (the field) over the taskbar; what it draws above that changes shape as it
// opens (rail-motion.js), clear around it. Hyprland blurs a window's whole rectangle, so it had none (no_blur, from
// shell-host.cjs). Now blurred only where its pixels are drawn (DISCARD_ALPHA: the stencil Hyprland makes for a
// layer's ignore_alpha), and only above the taskbar: in that row the field draws on the taskbar's glass (none of its
// own), and its words would have blur under them, a second blur over the first.
void AtmosBars::Glass::drawnOnly(const PHLWINDOW& window, uint8_t& discardMode, float& discardOpacity) {
    static const std::string LAUNCHER = "Atmos Command Bar";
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
