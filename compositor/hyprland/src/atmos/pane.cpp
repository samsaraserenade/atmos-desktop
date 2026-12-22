// The snap preview: see pane.hpp.
#include "pane.hpp"

#include "../config/ConfigValue.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../desktop/view/window/WindowPresentation.hpp"
#include "../managers/eventLoop/EventLoopManager.hpp"
#include "../output/Monitor.hpp"
#include "../render/Renderer.hpp"
#include "../render/pass/BorderPassElement.hpp"
#include "../render/pass/RectPassElement.hpp"
#include "drag.hpp"
#include "state.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>

using namespace AtmosBars;

namespace {
    using Clock = std::chrono::steady_clock;

    constexpr double IN_MS = 160; // played in: from FROM of its size and nothing, slowing as it arrives
    constexpr double FROM  = .96;
    constexpr double FILL  = .55; // of the interface's opacity: lighter than the shell's own glass
    constexpr double LINE  = .28; // its edge, in the text's colour

    struct {
        std::optional<CBox> box;
        double              radius = 0;
        Clock::time_point   since;
        bool                again = false; // the next frame of it asked for already
    } g_pane;

    void damage() {
        if (g_pane.box)
            g_pHyprRenderer->damageBox(g_pane.box->copy().expand(2));
    }

    CHyprColor colour(uint32_t hex, double a) {
        const auto rgb = rgbOf(hex, a);
        return CHyprColor{(float)rgb.r, (float)rgb.g, (float)rgb.b, (float)rgb.a};
    }
}

bool Pane::show(const CBox& box, double radius) {
    if (!Drag::window() || box.w < 1 || box.h < 1)
        return false;
    damage();
    g_pane.box    = box;
    g_pane.radius = radius;
    g_pane.since  = Clock::now();
    damage();
    return true;
}

void Pane::hide() {
    damage();
    g_pane.box.reset();
}

void Pane::under(Render::CRenderContext& ctx, const PHLWINDOW& window, const PHLMONITOR& monitor) {
    if (!g_pane.box || !g_bars || !monitor || window != Drag::window())
        return;
    static auto  PBLUR = CConfigValue<Config::BOOL>("decoration:blur:enabled");
    const auto&  look  = g_bars->look;
    const double ran   = look.still ? 1 : std::clamp(std::chrono::duration<double, std::milli>(Clock::now() - g_pane.since).count() / IN_MS, 0.0, 1.0);
    const double in    = 1 - std::pow(1 - ran, 3);
    const double size  = FROM + (1 - FROM) * in;
    const double scale = monitor->m_scale;

    CBox box = *g_pane.box;
    box      = CBox{box.middle() - box.size() * size / 2.0, box.size() * size}.translate(-monitor->m_position).scale(scale).round();
    const double line  = std::max(1.0, std::round(scale));
    const int    round = (int)std::round(g_pane.radius * scale);
    if (box.w > 4 * line && box.h > 4 * line && in > 0) {
        CRectPassElement::SRectData fill;
        fill.box       = box;
        fill.color     = colour(look.surface, std::clamp(look.opacity, 0.0, 1.0) * FILL * in);
        fill.round     = round;
        fill.blur      = *PBLUR;
        fill.blurA     = in;
        fill.blurOwner = window;
        g_pHyprRenderer->addPassElement(ctx, makeUnique<CRectPassElement>(fill));

        CBorderPassElement::SBorderData edge;
        edge.box        = box.copy().expand(-line); // drawn around it: the pane's own edge
        edge.grad1      = Config::CGradientValueData{colour(look.ink, LINE)};
        edge.a          = in;
        edge.round      = std::max(0, round - (int)line);
        edge.outerRound = round;
        edge.borderSize = 1;
        g_pHyprRenderer->addPassElement(ctx, makeUnique<CBorderPassElement>(edge));
    }

    // Its next frame: asked for once this one is drawn.
    if (ran < 1 && !g_pane.again) {
        g_pane.again = true;
        g_pEventLoopManager->doLater([] {
            g_pane.again = false;
            damage();
        });
    }
}
