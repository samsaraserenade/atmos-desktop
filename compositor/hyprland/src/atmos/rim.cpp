// Edge light: see rim.hpp. Tried in a page of effects first (Atmos Glass Lab):
// the light on the edge, without the glow that followed the pointer inside.
#include "rim.hpp"
#include "zoom.hpp"
#include "bar.hpp"
#include "place.hpp"
#include "state.hpp"

#include "program.hpp"

#include "../desktop/state/WindowState.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../event/EventBus.hpp"
#include "../managers/fullscreen/FullscreenController.hpp"
#include "../managers/input/InputManager.hpp"
#include "../output/Monitor.hpp"
#include "../render/OpenGL.hpp"
#include "../render/Renderer.hpp"
#include "../render/Context.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <set>
#include <string>

using namespace AtmosBars;
using namespace Render;

namespace {
    // Its reach, line and how far out it shines are the style's (SLook light*: Settings → Desktop → Glass → Edge light →
    // Style, core/js/core/edge-light-presets.cjs); the defaults (a line) are the first edge light's.
    constexpr double NEAR = 4; // × its reach: beyond this an edge isn't lit (exp(-4): 2 %)

    // The desktop and the shell's own windows (Atmos's, by the titles it gives them) never: their edges are the
    // screen's. A title only decides what's drawn here, never what a window may do.
    const std::set<std::string> NOT_LIT = {"ATMOS", "Atmos Switcher", "Atmos Flyout", "Atmos Snip", "Atmos Leave"};
    // But the taskbar and the launcher (11 Nov: "the edge light effect should apply to the taskbar and launcher too"):
    // the two are one shape (shell.css: the taskbar's top line runs up the side and along the top of what the launcher
    // shows on it), lit along its outside alone: the taskbar's top edge but where the launcher stands on it, the
    // launcher's top and right edges. Never along the screen's edges.
    const std::string TASKBAR  = "Atmos Taskbar";
    const std::string LAUNCHER = "Atmos Command Bar";
    constexpr double  ROW      = 54; // points: the taskbar's height, the launcher's field in it (hypr.cjs TASKBAR_HEIGHT)
    constexpr double  PAST     = 4;  // points: the part of an edge drawn, past its line


    // In the framebuffer's pixels (glass.cpp's), premultiplied. Five ways of drawing it (11 Nov: "be creative yk, not
    // just a straight line"), each kept to the edge or past it, never inside the window ("not the actual glow inside of
    // it"), and none of them moving on its own (each drawn again only as the pointer moves):
    //   0 a line, just inside the edge;   1 prism: that line split into a spectrum, by how far from the pointer;
    //   2 halo: a soft glow outwards from the edge, onto what's behind;   3 brackets: the corners alone, a viewfinder;
    //   4 stitch: the line in dashes;   5 ambient: the line in the wallpaper's colour behind that part of the edge
    //   (13 Nov: a window over a blue patch has a blue rim), from a small grid of its colours across the screen.
    constexpr const char* FRAGMENT = R"(#version 300 es
precision highp float;
uniform vec4  box;      // the window's: x, y, w, h
uniform float radius;   // its corners
uniform vec2  pointer;
uniform float reach;    // the light's fall-off
uniform float width;    // the lit line
uniform float outer;    // halo: how far out
uniform float strength;
uniform int   mode;
uniform vec3  ink;
uniform float alpha;
uniform vec3  tones[24]; // ambient: the wallpaper's colours as lights, 6 across and 4 down from the screen's top left
uniform int   toneCount;
uniform vec4  screen;    // ambient: where this fragment is on the screen is (px - screen.xy) / screen.zw
out vec4 colour;

float edge(vec2 p, vec2 half_, float r) {
    vec2 q = abs(p) - half_ + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

// The wallpaper's light at `uv` (0–1 across the screen): between the four cells around it.
vec3 toneAt(vec2 uv) {
    vec2  g = clamp(uv, 0.0, 1.0) * vec2(6.0, 4.0) - 0.5;
    vec2  f = fract(g);
    ivec2 a = ivec2(clamp(floor(g), vec2(0.0), vec2(5.0, 3.0)));
    ivec2 b = ivec2(clamp(floor(g) + 1.0, vec2(0.0), vec2(5.0, 3.0)));
    vec3  top = mix(tones[a.y * 6 + a.x], tones[a.y * 6 + b.x], f.x);
    vec3  low = mix(tones[b.y * 6 + a.x], tones[b.y * 6 + b.x], f.x);
    return mix(top, low, f.y);
}

vec3 hue(float h) {
    return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
}

void main() {
    vec2  px    = gl_FragCoord.xy;
    vec2  half_ = box.zw * 0.5;
    vec2  p     = px - (box.xy + half_);
    float r     = min(radius, min(half_.x, half_.y));
    float d     = edge(p, half_, r);   // < 0 inside
    float shape = clamp(1.0 - abs(d + width * 0.5) / (width * 0.5 + 0.5), 0.0, 1.0);
    if (mode == 2) {
        // The line faint, and past it a glow to nothing at `outer`.
        float glow = d > 0.0 ? pow(1.0 - clamp(d / max(outer, 1.0), 0.0, 1.0), 2.0) * 0.6 : 0.0;
        shape = max(shape * 0.55, glow);
    }
    vec2 n = normalize(vec2(edge(p + vec2(0.5, 0.0), half_, r) - edge(p - vec2(0.5, 0.0), half_, r),
                            edge(p + vec2(0.0, 0.5), half_, r) - edge(p - vec2(0.0, 0.5), half_, r)) + 1e-6);
    if (mode == 3) {
        // Only within an arm's length of a corner.
        float arm = clamp(min(half_.x, half_.y) * 0.24, 18.0, 80.0);
        vec2  q   = abs(p);
        shape *= step(half_.x - arm, q.x) * step(half_.y - arm, q.y);
    } else if (mode == 4) {
        // Along the edge: across on the top and bottom, down on the sides.
        float along  = abs(n.x) > abs(n.y) ? p.y : p.x;
        float period = width * 5.0 + 6.0;
        shape *= step(fract(along / period), 0.55);
    }
    if (shape <= 0.0)
        discard;
    vec2  toward = pointer - px;
    float dist   = length(toward);
    // How much light reaches here, then a soft limit rather than a hard one (2 Dec 2026: "on the taskbar it fades out
    // but on the launcher its full bright"): clamped, a strong style (Ambient's 1.4) was at its brightest everywhere
    // within ~100 points, so a short edge near the pointer, the launcher's, lit flat. Softly, the nearest point is
    // always the brightest and the fall-off shows on any edge.
    float energy = max(0.0, dot(n, toward / max(dist, 1.0))) * exp(-dist / reach) * strength;
    float lit    = clamp(shape * alpha * (1.0 - exp(-2.0 * energy)), 0.0, 1.0);
    if (lit <= 0.002)
        discard;
    vec3 tint = ink;
    if (mode == 1)
        tint = mix(vec3(1.0), hue(fract(0.55 + dist / (reach * 0.6))), 0.9);
    else if (mode == 5 && toneCount == 24)
        tint = toneAt((px - screen.xy) / max(screen.zw, vec2(1.0)));
    colour = vec4(tint * lit, lit);
}
)";

    struct {
        GLuint                     program = 0, vao = 0;
        bool                       failed  = false;
        GLint                      box = -1, radius = -1, pointer = -1, reach = -1, width = -1, outer = -1, strength = -1, mode = -1, ink = -1, alpha = -1;
        GLint                      tones = -1, toneCount = -1, screen = -1;
        std::vector<WP<CAtmosRim>> rims;
        CHyprSignalListener        moved;
        Vector2D                   last;
        Vector2D                   launcher; // points: what the launcher shows above the taskbar (its rail or list), 0 × 0 closed
    } g_rim;

    /** What the launcher's window shows above the taskbar, in layout points (its window is bigger: that, bottom left). */
    std::optional<CBox> launcherShows(const PHLWINDOW& window) {
        if (g_rim.launcher.x < 1 || g_rim.launcher.y < 1)
            return std::nullopt;
        const CBox win = window->getWindowMainSurfaceBox();
        return CBox{win.x, win.y + win.h - ROW - g_rim.launcher.y, std::min(g_rim.launcher.x, win.w), g_rim.launcher.y};
    }

    /** What the launcher shows standing on `taskbar` (its bottom on the taskbar's top), or none. */
    std::optional<CBox> standingOn(const CBox& taskbar) {
        for (const auto& rim : g_rim.rims) {
            const auto window = rim ? rim->window() : nullptr;
            if (!window || window->metadata().title() != LAUNCHER)
                continue;
            const auto shows = rim->litBox();
            if (shows && std::abs(shows->y + shows->h - taskbar.y) <= 2 && shows->x < taskbar.x + taskbar.w && shows->x + shows->w > taskbar.x)
                return shows;
        }
        return std::nullopt;
    }

    /** Where a lit edge is drawn, in layout points, when not all of it (the taskbar's and the launcher's outside), or none: all of it. */
    std::optional<CRegion> onlyOf(const PHLWINDOW& window, const CBox& box) {
        // As wide as the line, and as far out as it shines (a halo), past the edge.
        const double width = g_bars->look.lightWidth, out = PAST + g_bars->look.lightOuter;
        const double line  = width + PAST + out;
        if (window->metadata().title() == TASKBAR) {
            double from = box.x;
            if (const auto shows = standingOn(box))
                // From the launcher's right edge on: its own line comes down through this one (below), so the corner is
                // its alone. Drawn by both, the light added up there (2 Dec 2026: "a 1pixel overlap").
                from = std::max(from, shows->x + shows->w);
            return CRegion{from, box.y - out, std::max(0.0, box.x + box.w - from), line};
        }
        if (window->metadata().title() == LAUNCHER) {
            CRegion only{box.x, box.y - out, box.w + out, line};
            // Its right edge on down through the taskbar's own line, so the two meet as one corner (15 Nov: "a slight
            // gap on the launcher").
            only.add(box.x + box.w - width - PAST, box.y - out, line, box.h + out + width + 1);
            return only;
        }
        return std::nullopt;
    }

    bool ready() {
        if (g_rim.program)
            return true;
        if (g_rim.failed)
            return false;
        g_rim.failed = true;
        const GLuint program = Program::build("edge light", FRAGMENT);
        if (!program)
            return false;
        g_rim.program = program;
        g_rim.box     = glGetUniformLocation(program, "box");
        g_rim.radius  = glGetUniformLocation(program, "radius");
        g_rim.pointer = glGetUniformLocation(program, "pointer");
        g_rim.reach   = glGetUniformLocation(program, "reach");
        g_rim.width   = glGetUniformLocation(program, "width");
        g_rim.outer    = glGetUniformLocation(program, "outer");
        g_rim.strength = glGetUniformLocation(program, "strength");
        g_rim.mode     = glGetUniformLocation(program, "mode");
        g_rim.ink     = glGetUniformLocation(program, "ink");
        g_rim.alpha   = glGetUniformLocation(program, "alpha");
        g_rim.tones     = glGetUniformLocation(program, "tones");
        g_rim.toneCount = glGetUniformLocation(program, "toneCount");
        g_rim.screen    = glGetUniformLocation(program, "screen");
        glGenVertexArrays(1, &g_rim.vao);
        g_rim.failed = false;
        return true;
    }

    bool lightOn() {
        return g_bars && g_bars->look.light;
    }

    /** How far `at` is from `box` (0 inside it). */
    double distanceTo(const Vector2D& at, const CBox& box) {
        const double dx = std::max({box.x - at.x, 0.0, at.x - (box.x + box.w)});
        const double dy = std::max({box.y - at.y, 0.0, at.y - (box.y + box.h)});
        return std::hypot(dx, dy);
    }

    /** The pointer moved from `g_rim.last` to `at`: the edges of windows near either drawn again, nothing else. */
    void moved(const Vector2D& at) {
        const auto from = g_rim.last;
        g_rim.last      = at;
        if (!lightOn())
            return;
        std::erase_if(g_rim.rims, [](const WP<CAtmosRim>& rim) { return !rim; });
        for (const auto& rim : g_rim.rims) {
            const auto box = rim ? rim->litBox() : std::nullopt;
            const double reach = g_bars->look.lightReach;
            if (!box || (distanceTo(at, *box) > reach * NEAR && distanceTo(from, *box) > reach * NEAR))
                continue;
            // The light falls on an edge from outside only: the pointer still inside the window, none of its edges is lit.
            const auto   window = rim->window();
            const double in     = g_bars->look.lightWidth + 2 + (window ? window->presentation().rounding() : 0);
            const CBox   inner  = {box->x + in, box->y + in, box->w - 2 * in, box->h - 2 * in};
            if (inner.w > 0 && inner.h > 0 && distanceTo(at, inner) == 0 && distanceTo(from, inner) == 0)
                continue;
            // Its edge alone: four strips a little wider than the line, and as far out as it shines.
            const double b = 2 + g_bars->look.lightWidth + g_bars->look.lightOuter;
            g_pHyprRenderer->damageBox(CBox{box->x - b, box->y - b, box->w + 2 * b, 2 * b});
            g_pHyprRenderer->damageBox(CBox{box->x - b, box->y + box->h - b, box->w + 2 * b, 2 * b});
            g_pHyprRenderer->damageBox(CBox{box->x - b, box->y - b, 2 * b, box->h + 2 * b});
            g_pHyprRenderer->damageBox(CBox{box->x + box->w - b, box->y - b, 2 * b, box->h + 2 * b});
        }
    }
}

void Rim::start() {
    if (g_rim.moved)
        return;
    g_rim.last  = g_pInputManager->getMouseCoordsInternal();
    g_rim.moved = Event::bus()->m_events.input.mouse.move.listen([](Vector2D at, Event::SCallbackInfo&) { moved(at); });
}

void Rim::stop() {
    g_rim.moved.reset();
    g_rim.rims.clear();
    // Forgotten, not deleted (as liquid.cpp's): maybe no GL context as Hyprland ends.
    g_rim.program = 0;
    g_rim.vao     = 0;
    g_rim.failed  = false;
}

bool Rim::has(const PHLWINDOW& window) {
    return std::ranges::any_of(g_rim.rims, [&](const WP<CAtmosRim>& rim) { return rim && rim->window() == window; });
}

// ── The decoration ──

CAtmosRim::CAtmosRim(PHLWINDOW window, WP<CAtmosBar> bar) : IHyprWindowDecoration(window), m_window(window), m_bar(bar) {
    ;
}

SDecorationPositioningInfo CAtmosRim::getPositioningInfo() {
    SDecorationPositioningInfo info;
    info.policy   = DECORATION_POSITION_ABSOLUTE;
    info.reserved = false;
    return info;
}

void CAtmosRim::onPositioningReply(const SDecorationPositioningReply&) {
    ;
}

eDecorationType CAtmosRim::getDecorationType() {
    return DECORATION_CUSTOM;
}

void CAtmosRim::updateWindow(PHLWINDOW) {
    ;
}

void CAtmosRim::damageEntire() {
    ;
}

eDecorationLayer CAtmosRim::getDecorationLayer() {
    return DECORATION_LAYER_OVER;
}

uint64_t CAtmosRim::getDecorationFlags() {
    return DECORATION_NON_SOLID;
}

std::string CAtmosRim::getDisplayName() {
    return "Atmos edge light";
}

PHLWINDOW CAtmosRim::window() {
    return m_window.lock();
}

std::optional<CBox> CAtmosRim::litBox() {
    return Rim::boxOf(m_window.lock(), m_bar);
}

std::optional<CBox> AtmosBars::Rim::boxOf(const PHLWINDOW& window, const WP<CAtmosBar>& atmosBar) {
    if (!validMapped(window) || window->isHidden() || NOT_LIT.contains(window->metadata().title()))
        return std::nullopt;
    if (Fullscreen::controller()->getFullscreenModes(window).internal != Fullscreen::FSMODE_NONE)
        return std::nullopt;
    // The taskbar as it is (as wide as the screen); the launcher, what it shows above the taskbar.
    if (window->metadata().title() == TASKBAR)
        return window->getWindowMainSurfaceBox().translate(window->presentation().floatingOffset());
    if (window->metadata().title() == LAUNCHER) {
        const auto shows = launcherShows(window);
        return shows ? std::optional<CBox>{shows->copy().translate(window->presentation().floatingOffset())} : std::nullopt;
    }
    CBox box = window->getWindowMainSurfaceBox();
    if (atmosBar) {
        if (atmosBar->state() == EState::MAXIMISED)
            return std::nullopt;
        if (atmosBar->shown()) {
            const CBox bar = atmosBar->assignedBoxGlobal();
            box            = {box.x, bar.y, box.w, box.y + box.h - bar.y};
        }
    }
    // Maximised Atmos's way (as wide as its screen): its edges are the screen's.
    if (const auto monitor = window->m_monitor.lock(); monitor && box.w >= monitor->m_size.x - 2)
        return std::nullopt;
    if (box.w < 8 || box.h < 8)
        return std::nullopt;
    return box.translate(window->presentation().floatingOffset());
}

void CAtmosRim::draw(Render::CRenderContext& ctx, PHLMONITOR, float const& a, const Render::SWindowRenderPresentation& presentation) {
    if (!lightOn() || !m_self)
        return;
    g_pHyprRenderer->addPassElement(ctx, makeUnique<CRimPassElement>(m_self, a, presentation));
}

void CAtmosRim::renderPass(Render::CRenderContext& ctx, PHLMONITOR monitor, float a, const Render::SWindowRenderPresentation& drawn) {
    const auto window = m_window.lock();
    const auto lit    = litBox();
    if (!monitor || !window || !lit || !lightOn() || a <= 0.F)
        return;
    const double scale   = monitor->m_scale;
    auto   pointer = g_pInputManager->getMouseCoordsInternal();
    const auto& look  = g_bars->look;
    double      reach = look.lightReach, width = look.lightWidth, outer = look.lightOuter;
    // Zoomed out (zoom.cpp): drawn in the window's own buffer, before it's scaled, so the pointer is taken there too and
    // the line and its reach are made as much bigger as the zoom will make them smaller (11 Nov: "the light effect
    // doesn't scale properly").
    if (const auto drawn = Zoom::drawnPoint(window, pointer)) {
        pointer = drawn->first;
        reach /= drawn->second;
        width /= drawn->second;
        outer /= drawn->second;
    }
    if (distanceTo(pointer, *lit) > reach * NEAR)
        return;
    // In the monitor's pixels before its transform (as decorations are drawn), then the framebuffer's (glass.cpp's).
    const CBox slid = sliding(*lit, window, &drawn);
    CBox       box  = slid.copy().translate(-monitor->m_position).scale(scale).round();
    CRegion    area{box.copy().expand(2 + outer * scale)};
    if (auto only = onlyOf(window, *lit)) {
        only->translate(slid.pos() - lit->pos() - monitor->m_position).scale(scale);
        area.intersect(*only);
    }
    // Into what's drawn into now (place.hpp inTarget: a zoomed window's own buffer), where its damage is.
    ctx.m_data.renderModif.applyToRegion(area);
    area.intersect(ctx.m_data.damage);
    if (area.empty() || !ready())
        return;
    // A window's own buffer (a transformer's, zoom.cpp) is drawn unturned, at its own size; the monitor's, turned as it is.
    const bool   own       = ctx.m_data.renderingTransformedSource;
    const auto   TRANSFORM = own ? HYPRUTILS_TRANSFORM_NORMAL : Math::wlTransformToHyprutils(Math::invertTransform(monitor->m_transform));
    const double W = own ? ctx.m_data.fbSize.x : monitor->m_transformedSize.x, H = own ? ctx.m_data.fbSize.y : monitor->m_transformedSize.y;
    const double screenW = monitor->m_transformedSize.x, screenH = monitor->m_transformedSize.y;
    const Vector2D shift = inTarget(ctx, CBox{0, 0, 1, 1}).pos(); // the buffer's pixel for the monitor's top left
    // The launcher stands on the taskbar, one shape with it: it has no bottom edge. Its shape runs on down past the
    // taskbar's line, so its right edge comes straight down to that line (not tapering into a corner, a gap where the
    // two met), and no bottom edge is there to light when the pointer is below it, on the taskbar (15 Nov: "it lights
    // up from inside a weird line").
    CBox shape = slid;
    if (window->metadata().title() == LAUNCHER)
        shape.h += ROW;
    CBox inFb = inTarget(ctx, shape.translate(-monitor->m_position).scale(scale).round());
    inFb.transform(TRANSFORM, W, H);
    CBox at = inTarget(ctx, CBox{(pointer - monitor->m_position) * scale, {1, 1}});
    at.transform(TRANSFORM, W, H);
    const auto ink = rgbOf(look.lightColour);

    // Everything of GL's this changes, as it was.
    GLint program = 0, vao = 0, srcRGB = 0, dstRGB = 0, srcA = 0, dstA = 0;
    glGetIntegerv(GL_CURRENT_PROGRAM, &program);
    glGetIntegerv(GL_VERTEX_ARRAY_BINDING, &vao);
    glGetIntegerv(GL_BLEND_SRC_RGB, &srcRGB);
    glGetIntegerv(GL_BLEND_DST_RGB, &dstRGB);
    glGetIntegerv(GL_BLEND_SRC_ALPHA, &srcA);
    glGetIntegerv(GL_BLEND_DST_ALPHA, &dstA);
    const bool blend = glIsEnabled(GL_BLEND);

    glUseProgram(g_rim.program);
    glBindVertexArray(g_rim.vao);
    GL::g_pHyprOpenGL->setCapStatus(GL_BLEND, true);
    glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
    glUniform4f(g_rim.box, (GLfloat)inFb.x, (GLfloat)inFb.y, (GLfloat)inFb.w, (GLfloat)inFb.h);
    glUniform1f(g_rim.radius, (GLfloat)std::max(0.0, window->presentation().rounding() * scale));
    glUniform2f(g_rim.pointer, (GLfloat)at.x, (GLfloat)at.y);
    glUniform1f(g_rim.reach, (GLfloat)(reach * scale));
    glUniform1f(g_rim.width, (GLfloat)std::max(1.0, width * scale));
    glUniform1f(g_rim.outer, (GLfloat)(outer * scale));
    glUniform1f(g_rim.strength, (GLfloat)look.lightStrength);
    glUniform1i(g_rim.mode, look.lightMode);
    glUniform3f(g_rim.ink, (GLfloat)ink.r, (GLfloat)ink.g, (GLfloat)ink.b);
    glUniform1f(g_rim.alpha, std::clamp(a, 0.F, 1.F));
    // Ambient: the wallpaper's colours, and where this drawing is on the screen. Zoomed out (zoom.cpp) the window is
    // drawn where it is, in a buffer of its own: its edge takes the colours of where the view shows it, at its size there.
    glUniform1i(g_rim.toneCount, look.lightMode == 5 ? look.lightToneCount : 0);
    if (look.lightMode == 5 && look.lightToneCount == LIGHT_TONES) {
        std::array<GLfloat, LIGHT_TONES * 3> tones{};
        for (int i = 0; i < LIGHT_TONES; ++i) {
            const auto tone  = rgbOf(look.lightTones[i]);
            tones[i * 3]     = (GLfloat)tone.r;
            tones[i * 3 + 1] = (GLfloat)tone.g;
            tones[i * 3 + 2] = (GLfloat)tone.b;
        }
        glUniform3fv(g_rim.tones, LIGHT_TONES, tones.data());
        // uv = (px − screen.xy) / screen.zw, px the buffer's pixel: the monitor's own, or shifted in a window's buffer.
        double sx = shift.x, sy = shift.y, sw = screenW, sh = screenH;
        if (const auto where = Zoom::shownAt(window)) {
            // The screen's pixel = at0 + (px − top) × z, top its drawing's top left in the buffer: so uv = (px − x0) / w0.
            const double z   = where->second;
            const auto   at0 = (where->first - monitor->m_position) * scale; // where its drawing's top left is shown, in pixels
            const auto   top = (window->getFullWindowBoundingBox().pos() - monitor->m_position) * scale + shift;
            sx = top.x - at0.x / z;
            sy = top.y - at0.y / z;
            sw = screenW / z;
            sh = screenH / z;
        }
        glUniform4f(g_rim.screen, (GLfloat)sx, (GLfloat)sy, (GLfloat)sw, (GLfloat)sh);
    }
    area.forEachRect([&ctx, own](const auto& rect) {
        GL::g_pHyprOpenGL->scissor(ctx, &rect, !own);
        glDrawArrays(GL_TRIANGLES, 0, 3);
    });

    GL::g_pHyprOpenGL->setCapStatus(GL_SCISSOR_TEST, false);
    glBlendFuncSeparate(srcRGB, dstRGB, srcA, dstA);
    GL::g_pHyprOpenGL->setCapStatus(GL_BLEND, blend);
    glBindVertexArray(vao);
    glUseProgram(program);
}

// ── The pass element ──

CRimPassElement::CRimPassElement(WP<CAtmosRim> rim, float a, const Render::SWindowRenderPresentation& drawn) : m_rim(rim), m_a(a), m_drawn(drawn) {
    ;
}

std::vector<UP<IPassElement>> CRimPassElement::draw(Render::CRenderContext& ctx) {
    if (m_rim)
        m_rim->renderPass(ctx, ctx.m_data.pMonitor.lock(), m_a, m_drawn);
    return {};
}

void AtmosBars::Rim::launcher(const Vector2D& shows) {
    // Not a number (hl.atmos.launcher(0/0, …), from any hyprctl eval): closed. std::clamp lets NaN through, and a NaN
    // box went on to the damage and the shader (18 Nov).
    const auto     side = [](double v) { return std::isnan(v) ? 0.0 : std::clamp(v, 0.0, 8192.0); };
    const Vector2D next = {side(shows.x), side(shows.y)};
    if (next == g_rim.launcher)
        return;
    // Where its edges were and are, and the taskbar's top edge (lit again where the launcher stood or stands).
    const auto damage = [] {
        for (const auto& rim : g_rim.rims) {
            const auto window = rim ? rim->window() : nullptr;
            const auto box    = window && (window->metadata().title() == LAUNCHER || window->metadata().title() == TASKBAR) ? rim->litBox() : std::nullopt;
            if (box)
                g_pHyprRenderer->damageBox(window->metadata().title() == TASKBAR ? CBox{box->x, box->y - 8, box->w, 16} : box->copy().expand(8));
        }
    };
    damage();
    g_rim.launcher = next;
    damage();
}

void AtmosBars::Rim::add(const PHLWINDOW& window, WP<CAtmosBar> bar) {
    // Closed windows' rims let go of here too, not only as the pointer moves with the light on (moved): with Edge light
    // off the list kept one for every window ever opened, and has() walked them all at each window opened (18 Nov).
    std::erase_if(g_rim.rims, [](const WP<CAtmosRim>& rim) { return !rim; });
    if (!window || has(window))
        return;
    auto rim    = makeShared<CAtmosRim>(window, bar);
    rim->m_self = rim;
    g_rim.rims.emplace_back(rim->m_self);
    window->presentation().addDecoration(std::move(rim));
}
