#include "artwork.hpp"
#include "place.hpp"
#include "state.hpp"

#include "../Compositor.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../managers/fullscreen/FullscreenController.hpp"
#include "../render/OpenGL.hpp"
#include "../render/Renderer.hpp"
#include "../render/Context.hpp"
#include "../render/decorations/DecorationPositioner.hpp"

#include <cairo/cairo.h>

#include <algorithm>
#include <cmath>

using namespace AtmosBars;
using namespace Render::GL;

namespace {
    const std::vector<SArt>& artOf(uint64_t stable) {
        static const std::vector<SArt> NONE;
        if (!g_bars)
            return NONE;
        const auto it = g_bars->art.find(stable);
        return it == g_bars->art.end() ? NONE : it->second;
    }

    /** One art as a texture its own size, scaled up by the GPU pixel for pixel (nearest), never smoothed. */
    SP<Render::ITexture> textureOf(const SArt& art) {
        auto* surface = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, art.width, art.height);
        if (cairo_surface_status(surface) != CAIRO_STATUS_SUCCESS) {
            cairo_surface_destroy(surface);
            return nullptr;
        }
        cairo_surface_flush(surface);
        auto* data = cairo_image_surface_get_data(surface);
        const auto stride = cairo_image_surface_get_stride(surface);
        if (!data || stride < art.width * 4) {
            cairo_surface_destroy(surface);
            return nullptr;
        }
        artToArgb(art, data, (size_t)stride);
        cairo_surface_mark_dirty(surface);
        auto texture = g_pHyprRenderer->createTexture(surface);
        cairo_surface_destroy(surface);
        if (texture) {
            texture->magFilter = GL_NEAREST;
            texture->minFilter = GL_NEAREST;
        }
        return texture;
    }
}

CAtmosArt::CAtmosArt(PHLWINDOW window) : IHyprWindowDecoration(window), m_window(window), m_stable(window->metadata().stableID()) {
    for (const auto& art : artOf(m_stable))
        m_tall = std::max(m_tall, art.tall());
}

CAtmosArt::~CAtmosArt() {
    if (!g_bars)
        return;
    std::erase_if(g_bars->artworks, [this](const auto& art) { return !art || art.get() == this; });
}

PHLWINDOW CAtmosArt::owner() {
    return m_window.lock();
}

uint64_t CAtmosArt::stableId() const {
    return m_stable;
}

std::string CAtmosArt::getDisplayName() {
    return "Atmos effects' art";
}

eDecorationType CAtmosArt::getDecorationType() {
    return DECORATION_CUSTOM;
}

eDecorationLayer CAtmosArt::getDecorationLayer() {
    return DECORATION_LAYER_OVER;
}

uint64_t CAtmosArt::getDecorationFlags() {
    // No clicks, and nothing else placed around it.
    return DECORATION_NON_SOLID;
}

SDecorationPositioningInfo CAtmosArt::getPositioningInfo() {
    // Its room above the window (its bar's too: the bar is reserved and the
    // art sits on it), so Hyprland draws it again wherever the window goes.
    // Not reserved: nothing moves for it.
    SDecorationPositioningInfo info;
    info.policy         = DECORATION_POSITION_ABSOLUTE;
    info.reserved       = false;
    info.desiredExtents = {{0.0, m_tall > 0 ? m_tall + BAR_HEIGHT : 0.0}, {0.0, 0.0}};
    return info;
}

void CAtmosArt::onPositioningReply(const SDecorationPositioningReply&) {
    ;
}

void CAtmosArt::updateWindow(PHLWINDOW) {
    damageEntire();
}

CBox CAtmosArt::area(double tall, const Render::SWindowRenderPresentation* drawn) {
    const auto window = m_window.lock();
    if (!validMapped(window))
        return {};
    const CBox surface = window->getWindowMainSurfaceBox();
    // Its top: above its bar while it has one (the bar's room is the reserved top).
    const double top = surface.y - g_pDecorationPositioner->getWindowDecorationReserved(window).topLeft.y;
    return sliding({surface.x, top - tall, surface.w, tall}, window, drawn);
}

void CAtmosArt::damageEntire() {
    if (m_tall > 0 && g_pHyprRenderer)
        g_pHyprRenderer->damageBox(area(m_tall).expand(2));
}

bool CAtmosArt::hidden() {
    const auto window = m_window.lock();
    // Minimised (Atmos's special workspace): gone from it at once, never carried away.
    return !validMapped(window) || window->isHidden() || window->onSpecialWorkspace() ||
        Fullscreen::controller()->getFullscreenModes(window).internal != Fullscreen::FSMODE_NONE;
}

void CAtmosArt::artChanged() {
    damageEntire();
    double tall = 0;
    for (const auto& art : artOf(m_stable))
        tall = std::max(tall, art.tall());
    if (tall != m_tall) {
        m_tall = tall;
        g_pDecorationPositioner->repositionDeco(this);
        if (const auto window = m_window.lock())
            window->presentation().updateDecorations();
    }
    damageEntire();
}

void CAtmosArt::draw(Render::CRenderContext& ctx, PHLMONITOR, float const& a, const Render::SWindowRenderPresentation& presentation) {
    if (m_tall <= 0 || !m_self || hidden())
        return;
    g_pHyprRenderer->addPassElement(ctx, makeUnique<CArtPassElement>(m_self, a, presentation));
}

void CAtmosArt::renderPass(Render::CRenderContext& ctx, PHLMONITOR monitor, float a, const Render::SWindowRenderPresentation& presentation) {
    const auto  window = m_window.lock();
    const auto& all    = artOf(m_stable);
    if (!monitor || !validMapped(window) || all.empty()) {
        m_textures.clear();
        m_sums.clear();
        return;
    }
    if (m_textures.size() != all.size()) {
        m_textures.assign(all.size(), nullptr);
        m_sums.assign(all.size(), 0);
    }
    for (size_t i = 0; i < all.size(); ++i) {
        const auto& art = all[i];
        if (!m_textures[i] || m_sums[i] != art.sum) {
            m_textures[i] = textureOf(art);
            m_sums[i]     = art.sum;
        }
        if (!m_textures[i])
            continue;
        // Its place in the monitor's pixels; cut at the window's right.
        CBox room = area(art.tall(), &presentation);
        if (room.w < 1 || room.h < 1)
            continue;
        CBox drawn = {room.x, room.y, double(art.width) * art.scale, room.h};
        room  = onMonitor(room, window, monitor, &presentation);
        drawn = onMonitor(drawn, window, monitor, &presentation);
        if (room.w < 1 || room.h < 1 || drawn.w < 1 || drawn.h < 1)
            continue;
        g_pHyprOpenGL->scissor(ctx, inTarget(ctx, room));
        g_pHyprOpenGL->renderTexture(ctx, m_textures[i], drawn, {.a = a});
        g_pHyprOpenGL->scissor(ctx, static_cast<const pixman_box32*>(nullptr));
    }
}

CArtPassElement::CArtPassElement(WP<CAtmosArt> art, float a, const Render::SWindowRenderPresentation& drawn) : m_art(art), m_a(a), m_drawn(drawn) {
    ;
}

std::vector<UP<IPassElement>> CArtPassElement::draw(Render::CRenderContext& ctx) {
    if (m_art)
        m_art->renderPass(ctx, ctx.m_data.pMonitor.lock(), m_a, m_drawn);
    return {};
}
