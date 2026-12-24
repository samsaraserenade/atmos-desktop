#include "bar.hpp"
#include "glass.hpp"
#include "place.hpp"
#include "state.hpp"

#include "../Compositor.hpp"
#include "../config/ConfigManager.hpp"
#include "../config/ConfigValue.hpp"
#include "../desktop/state/FocusState.hpp"
#include "../desktop/state/ViewState.hpp"
#include "../desktop/state/ViewHitTester.hpp"
#include "../desktop/state/WindowState.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../desktop/rule/windowRule/WindowRuleApplicator.hpp"
#include "../devices/IKeyboard.hpp"
#include "../event/EventBus.hpp"
#include "../helpers/MiscFunctions.hpp"
#include "../layout/LayoutManager.hpp"
#include "../layout/supplementary/DragController.hpp"
#include "../managers/eventLoop/EventLoopManager.hpp"
#include "../managers/fullscreen/FullscreenController.hpp"
#include "../managers/input/InputManager.hpp"
#include "../managers/SeatManager.hpp"
#include "../pointer/cursor/CursorShapeOverrideController.hpp"
#include "../render/OpenGL.hpp"
#include "../render/Renderer.hpp"
#include "../render/Context.hpp"
#include "../xwayland/XSurface.hpp"

#include <hyprgraphics/image/Image.hpp>

#include <cairo/cairo.h>
#include <pango/pangocairo.h>
#include <xcb/xcb.h>
#include <xcb/xcbext.h> // xcb_poll_for_reply

#include <cmath>
#include <format>

using namespace AtmosBars;
using namespace Render::GL;

namespace {
    constexpr uint32_t MOUSE_LEFT  = 0x110; // BTN_LEFT
    constexpr auto     MOTIF_POLL  = std::chrono::milliseconds(16);
    constexpr int      MOTIF_POLLS = 120; // about two seconds, then a bar anyway

    const char* actionOf(EPart part, bool ctrl) {
        switch (part) {
            case EPart::MINIMISE: return "minimise";
            case EPart::MAXIMISE: return ctrl ? "fullscreen" : "maximise"; // Ctrl+click: full screen, as Atmos's own
            case EPart::CLOSE: return "close";
            default: return "";
        }
    }

    const char* cursorOf(EPart part) {
        switch (part) {
            case EPart::RESIZE_TOP: return "top_side";
            case EPart::RESIZE_TOP_LEFT: return "top_left_corner";
            case EPart::RESIZE_TOP_RIGHT: return "top_right_corner";
            default: return nullptr;
        }
    }

    Layout::eRectCorner edgeOf(EPart part) {
        switch (part) {
            case EPart::RESIZE_TOP_LEFT: return Layout::CORNER_TOPLEFT;
            case EPart::RESIZE_TOP_RIGHT: return Layout::CORNER_TOPRIGHT;
            default: return Layout::CORNER_TOP;
        }
    }

    /** A rectangle with its top corners rounded (radius `r`), its bottom square. */
    void roundedTop(cairo_t* cr, double w, double h, double r) {
        r = std::clamp(r, 0.0, std::min(w, h) / 2);
        cairo_new_path(cr);
        cairo_move_to(cr, 0, h);
        cairo_line_to(cr, 0, r);
        if (r > 0)
            cairo_arc(cr, r, r, r, M_PI, 1.5 * M_PI);
        cairo_line_to(cr, w - r, 0);
        if (r > 0)
            cairo_arc(cr, w - r, r, r, 1.5 * M_PI, 2 * M_PI);
        cairo_line_to(cr, w, h);
        cairo_close_path(cr);
    }

    /** An icon file as a surface `px` pixels across (SVGs drawn at that size), loaded once. */
    cairo_surface_t* iconSurface(const std::string& file, int px) {
        if (file.empty() || px <= 0)
            return nullptr;
        const auto key = std::format("{}@{}", file, px);
        auto       it  = g_bars->images.find(key);
        if (it == g_bars->images.end()) {
            if (g_bars->images.size() > 256)
                g_bars->images.clear();
            auto image = std::make_shared<Hyprgraphics::CImage>(file, Hyprutils::Math::Vector2D{(double)px, (double)px});
            it         = g_bars->images.emplace(key, image->success() ? image : nullptr).first;
        }
        if (!it->second)
            return nullptr;
        const auto surface = it->second->cairoSurface();
        return surface ? surface->cairo() : nullptr;
    }
}

// ── The bar ──

CAtmosBar::CAtmosBar(PHLWINDOW window) : IHyprWindowDecoration(window), m_window(window) {
    m_id       = reinterpret_cast<uintptr_t>(window.get());
    m_address  = AtmosBars::address(m_id);
    m_iconFile = g_bars->icons->iconFor(window->metadata().appID().empty() ? window->metadata().initialAppID() : window->metadata().appID());

    m_mouseMove   = Event::bus()->m_events.input.mouse.move.listen([this](Vector2D coords, Event::SCallbackInfo&) { onMouseMove(coords); });
    m_mouseButton = Event::bus()->m_events.input.mouse.button.listen([this](IPointer::SButtonEvent e, Event::SCallbackInfo&) { onMouseButton(e); });

    m_snapTimer = makeShared<CEventLoopTimer>(std::nullopt, [this](SP<CEventLoopTimer>, void*) {
        if (m_hover == EPart::MAXIMISE && m_pressed == EPart::NONE)
            snapLayouts(true);
    }, nullptr);
    g_pEventLoopManager->addTimer(m_snapTimer);

    if (window->backend().isX11())
        requestMotif();

    m_shown = wanted();
    if (m_shown) {
        m_announced = true;
        runLua(shownLua(m_id));
    }

    if (const auto monitor = window->m_monitor.lock())
        monitor->m_scheduledRecalc = true;
}

CAtmosBar::~CAtmosBar() {
    if (g_bars && g_bars->cursorOwner == this) {
        Pointer::Cursor::overrideController->unsetOverride(Pointer::Cursor::CURSOR_OVERRIDE_UNKNOWN);
        g_bars->cursorOwner = nullptr;
    }
    if (m_snapShown)
        tellAtmos(snapLayoutsLeaveLine(m_id));
    for (auto& timer : {m_snapTimer, m_pollTimer}) {
        if (!timer)
            continue;
        timer->cancel();
        if (g_pEventLoopManager)
            g_pEventLoopManager->removeTimer(timer);
    }
    if (g_bars)
        std::erase_if(g_bars->bars, [this](const auto& bar) { return !bar || bar.get() == this; });
}

const std::string& CAtmosBar::address() const {
    return m_address;
}

PHLWINDOW CAtmosBar::owner() {
    return m_window.lock();
}

bool CAtmosBar::shown() const {
    return m_shown;
}

EState CAtmosBar::state() const {
    return m_state;
}

std::string CAtmosBar::getDisplayName() {
    return "Atmos bar";
}

eDecorationType CAtmosBar::getDecorationType() {
    return DECORATION_CUSTOM;
}

eDecorationLayer CAtmosBar::getDecorationLayer() {
    return DECORATION_LAYER_UNDER;
}

uint64_t CAtmosBar::getDecorationFlags() {
    // Hidden, it takes no clicks: its box would be the whole window.
    return m_shown ? (DECORATION_ALLOWS_MOUSE_INPUT | DECORATION_PART_OF_MAIN_WINDOW) : 0;
}

SDecorationPositioningInfo CAtmosBar::getPositioningInfo() {
    SDecorationPositioningInfo info;
    info.policy         = m_shown ? DECORATION_POSITION_STICKY : DECORATION_POSITION_ABSOLUTE;
    info.edges          = DECORATION_EDGE_TOP;
    info.priority       = 10005;
    info.reserved       = true;
    info.desiredExtents = {{0.0, m_shown ? BAR_HEIGHT : 0.0}, {0.0, 0.0}};
    return info;
}

void CAtmosBar::onPositioningReply(const SDecorationPositioningReply& reply) {
    m_assigned = reply.assignedGeometry;
}

CBox CAtmosBar::assignedBoxGlobal(const Render::SWindowRenderPresentation* drawn) {
    if (!validMapped(m_window))
        return {};
    const auto window = m_window.lock();
    CBox       box    = m_assigned;
    box.translate(g_pDecorationPositioner->getEdgeDefinedPoint(DECORATION_EDGE_TOP, window));
    return sliding(box, window, drawn);
}

void CAtmosBar::updateWindow(PHLWINDOW) {
    damageEntire();
}

void CAtmosBar::damageEntire() {
    if (m_shown)
        g_pHyprRenderer->damageBox(assignedBoxGlobal().expand(2));
}

// ── Whether it's there ──

bool CAtmosBar::wanted() {
    const auto window = m_window.lock();
    if (!validMapped(window) || window->backend().traits().suggestsNoBorder)
        return false;
    if (!window->m_ruleApplicator->decorate().valueOrDefault())
        return false;
    const auto& props = window->m_ruleApplicator->m_otherProps.props;
    if (const auto it = props.find(g_bars->noBarRule); it != props.end() && it->second && truthy(it->second->effect))
        return false;
    if (Fullscreen::controller()->getFullscreenModes(window).internal == Fullscreen::FSMODE_FULLSCREEN)
        return false;
    if (window->backend().isX11())
        return m_x11Title.value_or(false);
    // The KDE protocol's say only when xdg-decoration's is none (waylandWantsBar): its list is walked to find it.
    const int xdg = xdgRequested(window);
    return waylandWantsBar(xdg, xdg >= 0 ? -1 : kdeRequested(window));
}

void CAtmosBar::queueRecheck() {
    if (m_recheckQueued || !m_self)
        return;
    m_recheckQueued = true;
    recheckLater(m_self);
}

void CAtmosBar::recheck() {
    m_recheckQueued = false;
    const bool want = wanted();
    if (want == m_shown)
        return;
    damageEntire();
    m_shown = want;
    if (!want) {
        setHover(EPart::NONE);
        m_pressed     = EPart::NONE;
        m_dragPending = false;
    }
    g_pDecorationPositioner->repositionDeco(this);
    if (const auto window = m_window.lock())
        window->presentation().updateDecorations();
    damageEntire();
    if (want && !m_announced) {
        m_announced = true;
        runLua(shownLua(m_id));
    }
}

void CAtmosBar::setState(EState state) {
    if (state == m_state)
        return;
    m_state = state;
    if (m_hover != EPart::NONE)
        setHover(partUnder(g_pInputManager->getMouseCoordsInternal()));
    damageEntire();
}

void CAtmosBar::restyle() {
    m_fgKey.reset();
    damageEntire();
}

void CAtmosBar::classChanged() {
    const auto window = m_window.lock();
    if (!window)
        return;
    const auto icon = g_bars->icons->iconFor(window->metadata().appID().empty() ? window->metadata().initialAppID() : window->metadata().appID());
    if (icon != m_iconFile) {
        m_iconFile = icon;
        damageEntire();
    }
}

// X11: _MOTIF_WM_HINTS asked of XWayland as the window opens, its answer
// read as it comes (never waited for: XWayland may be waiting on Hyprland).
// Until then no bar; no answer in two seconds, a bar.
void CAtmosBar::requestMotif() {
    if (!x11Possible()) {
        m_x11Title = true;
        return;
    }
    x11Connection(); // begun now, if it isn't made yet
    m_motifWaiting = true;
    m_pollTimer    = makeShared<CEventLoopTimer>(MOTIF_POLL, [this](SP<CEventLoopTimer> self, void*) {
        pollMotif();
        if (m_motifWaiting)
            self->updateTimeout(MOTIF_POLL);
    }, nullptr);
    g_pEventLoopManager->addTimer(m_pollTimer);
}

void CAtmosBar::motifAnswered(bool title) {
    m_motifWaiting = false;
    m_motifCookie.reset();
    m_x11Title = title;
    queueRecheck();
}

void CAtmosBar::pollMotif() {
    if (!m_motifWaiting)
        return;
    if (++m_motifPolls > MOTIF_POLLS) {
        motifAnswered(true);
        return;
    }
    auto* conn = static_cast<xcb_connection_t*>(x11Connection());
    if (!conn)
        return; // still being made
    if (!m_motifCookie) {
        const auto atom   = motifAtom();
        const auto window = m_window.lock();
        const auto xsurf  = xwaylandSurfaceOf(window);
        if (!xsurf) {
            motifAnswered(true);
            return;
        }
        if (!atom)
            return; // the atom's name not answered yet
        m_motifCookie = xcb_get_property(conn, 0, xsurf->m_xID, atom, XCB_GET_PROPERTY_TYPE_ANY, 0, 5).sequence;
        xcb_flush(conn);
        return;
    }
    void*                reply = nullptr;
    xcb_generic_error_t* error = nullptr;
    if (!xcb_poll_for_reply(conn, *m_motifCookie, &reply, &error))
        return;
    bool title = true;
    if (const auto* property = static_cast<xcb_get_property_reply_t*>(reply); property && property->format == 32) {
        const auto count = static_cast<size_t>(xcb_get_property_value_length(property)) / 4;
        title            = motifWantsTitle(static_cast<const uint32_t*>(xcb_get_property_value(property)), count);
    }
    free(reply);
    free(error);
    motifAnswered(title);
}

// ── Drawn ──

void CAtmosBar::draw(Render::CRenderContext& ctx, PHLMONITOR, float const& a, const Render::SWindowRenderPresentation& presentation) {
    // What the app asked for can change after it opens (a Chromium setting):
    // looked at as it's drawn, at most every 250 ms (each look walks the
    // KDE decorations' list: every window's, every window's frame).
    const auto now = std::chrono::steady_clock::now();
    if (now - m_wantedAt >= std::chrono::milliseconds(250)) {
        m_wantedAt = now;
        if (wanted() != m_shown)
            queueRecheck();
    }
    if (!m_shown || !validMapped(m_window) || !m_self)
        return;
    g_pHyprRenderer->addPassElement(ctx, makeUnique<CBarPassElement>(m_self, a, presentation));
}

bool CAtmosBar::needsLiveBlur(float a) {
    static auto PBLUR = CConfigValue<Config::BOOL>("decoration:blur:enabled");
    return *PBLUR && barColour(g_bars->look).a * a < 1.F;
}

void CAtmosBar::renderPass(Render::CRenderContext& ctx, PHLMONITOR monitor, float a, const Render::SWindowRenderPresentation& drawn) {
    const auto window = m_window.lock();
    if (!monitor || !validMapped(window))
        return;

    const float scale    = monitor->m_scale;
    const float rounding = window->presentation().rounding();
    const auto  colour   = barColour(g_bars->look);
    CHyprColor  fill{(float)colour.r, (float)colour.g, (float)colour.b, (float)(colour.a * a)};
    const bool  blur = needsLiveBlur(a);

    const auto  barGlobal = assignedBoxGlobal(&drawn);
    // The glass reaches under the window by its rounding, so the window's round top corners show the bar, not what's behind.
    CBox glass = onMonitor({barGlobal.x, barGlobal.y, barGlobal.w, barGlobal.h + rounding * 3}, window, monitor, &drawn);
    CBox bar   = onMonitor(barGlobal, window, monitor, &drawn);
    if (bar.w < 1 || bar.h < 1)
        return;

    g_pHyprOpenGL->scissor(ctx, inTarget(ctx, glass), false); // drawn unturned (0.57)
    if (rounding > 0) {
        // Not under the window itself (hyprbars' way: the window's shape in the stencil, a pixel in, so its edge blends over the bar).
        const auto position = window->position(Desktop::View::IGeometric::GEOMETRIC_CURRENT);
        const auto size     = window->size(Desktop::View::IGeometric::GEOMETRIC_CURRENT);
        const CBox inside   = onMonitor(sliding({position.x + 1, position.y + 1, size.x - 2, size.y - 2}, window, &drawn), window, monitor, &drawn);
        if (inside.w < 1 || inside.h < 1) {
            g_pHyprOpenGL->scissor(ctx, static_cast<const pixman_box32*>(nullptr));
            return;
        }
        glClearStencil(0);
        glClear(GL_STENCIL_BUFFER_BIT);
        g_pHyprOpenGL->setCapStatus(GL_STENCIL_TEST, true);
        glStencilFunc(GL_ALWAYS, 1, -1);
        glStencilOp(GL_KEEP, GL_KEEP, GL_REPLACE);
        glColorMask(GL_FALSE, GL_FALSE, GL_FALSE, GL_FALSE);
        g_pHyprOpenGL->renderRect(ctx, inside, CHyprColor(0, 0, 0, 0), {.round = std::max(0, (int)std::round(rounding * scale) - 2), .roundingPower = window->presentation().roundingPower()});
        glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
        glStencilFunc(GL_NOTEQUAL, 1, -1);
        glStencilOp(GL_KEEP, GL_KEEP, GL_REPLACE);
    }

    const int round = (int)std::round(rounding * scale);
    if (blur) {
        // Blurred from what's behind the window and its bar alone (glass.cpp), never what's beside them.
        const Glass::SWithin kept{onMonitor({barGlobal.x, barGlobal.y, barGlobal.w, barGlobal.h + window->size(Desktop::View::IGeometric::GEOMETRIC_CURRENT).y}, window, monitor, &drawn)};
        g_pHyprOpenGL->renderRect(ctx, glass, fill, {.round = round, .roundingPower = window->presentation().roundingPower(), .blur = true, .blurA = a, .blurOwner = window});
    }
    else
        g_pHyprOpenGL->renderRect(ctx, glass, fill, {.round = round, .roundingPower = window->presentation().roundingPower()});

    if (rounding > 0) {
        glClearStencil(0);
        glClear(GL_STENCIL_BUFFER_BIT);
        g_pHyprOpenGL->setCapStatus(GL_STENCIL_TEST, false);
        glStencilMask(-1);
        glStencilFunc(GL_ALWAYS, 1, 0xFF);
    }
    g_pHyprOpenGL->scissor(ctx, static_cast<const pixman_box32*>(nullptr));

    renderForeground({bar.w, bar.h}, scale, rounding * scale);
    if (m_fg)
        g_pHyprOpenGL->renderTexture(ctx, m_fg, bar, {.a = a});
}

// The icon, the title, the buttons and the line below, drawn by cairo in the
// screen's pixels: again only when one of them, the size or the look changes.
void CAtmosBar::renderForeground(const Vector2D& sizePx, float scale, float roundingPx) {
    const auto window = m_window.lock();
    const int  W = (int)sizePx.x, H = (int)sizePx.y;
    if (!window || W < 1 || H < 1) {
        m_fg = nullptr;
        return;
    }
    const auto& was = m_fgKey;
    if (m_fg && was && was->w == W && was->h == H && was->scale == scale && was->rounding == roundingPx && was->hover == (int)m_hover &&
        was->pressed == (int)m_pressed && was->look == g_bars->lookVersion && was->icon == m_iconFile && was->title == window->metadata().title())
        return;
    m_fgKey = SForeground{.w = W, .h = H, .scale = scale, .rounding = roundingPx, .hover = (int)m_hover, .pressed = (int)m_pressed,
                          .look = g_bars->lookVersion, .icon = m_iconFile, .title = window->metadata().title()};
    const auto title = cleanTitle(window->metadata().title());

    const auto&  look = g_bars->look;
    const auto   ink  = rgbOf(look.ink);
    const double wl   = W / scale; // the bar's width in points
    const auto   px   = [scale](double points) { return points * scale; };

    auto*        surface = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, W, H);
    auto*        cr      = cairo_create(surface);
    cairo_set_operator(cr, CAIRO_OPERATOR_SOURCE);
    cairo_set_source_rgba(cr, 0, 0, 0, 0);
    cairo_paint(cr);
    cairo_set_operator(cr, CAIRO_OPERATOR_OVER);

    // Within the window's round top corners (the close button's hover keeps to them).
    roundedTop(cr, W, H, roundingPx);
    cairo_clip(cr);

    // The buttons: the one under the pointer lit (close in red); their glyphs, 10 points square, centred.
    for (EPart button : {EPart::MINIMISE, EPart::MAXIMISE, EPart::CLOSE}) {
        const double left = buttonLeft(button, wl);
        if (left < 0)
            continue;
        const bool hot = m_hover == button;
        if (hot) {
            const double x0 = std::round(px(left)), x1 = button == EPart::CLOSE ? W : std::round(px(left + BUTTON_WIDTH));
            if (button == EPart::CLOSE) {
                const auto red = rgbOf(CLOSE_HOVER);
                cairo_set_source_rgba(cr, red.r, red.g, red.b, 1);
            } else
                cairo_set_source_rgba(cr, ink.r, ink.g, ink.b, HOVER_ALPHA);
            cairo_rectangle(cr, x0, 0, x1 - x0, H);
            cairo_fill(cr);
        }
        if (hot && button == EPart::CLOSE)
            cairo_set_source_rgba(cr, 1, 1, 1, 1);
        else
            cairo_set_source_rgba(cr, ink.r, ink.g, ink.b, hot ? 1.0 : GLYPH_ALPHA);
        cairo_save(cr);
        cairo_translate(cr, std::round(px(left + (BUTTON_WIDTH - GLYPH) / 2)), std::round(px((BAR_HEIGHT - GLYPH) / 2)));
        cairo_scale(cr, scale, scale);
        cairo_set_line_width(cr, 1);
        cairo_set_line_cap(cr, CAIRO_LINE_CAP_BUTT);
        switch (button) {
            case EPart::MINIMISE: // M0 5h10
                cairo_move_to(cr, 0, 5);
                cairo_line_to(cr, 10, 5);
                break;
            case EPart::MAXIMISE: // rect .5 .5 9 9
                cairo_rectangle(cr, .5, .5, 9, 9);
                break;
            default: // M0 0l10 10M10 0 0 10
                cairo_move_to(cr, 0, 0);
                cairo_line_to(cr, 10, 10);
                cairo_move_to(cr, 10, 0);
                cairo_line_to(cr, 0, 10);
        }
        cairo_stroke(cr);
        cairo_restore(cr);
    }

    // The app's icon, 16 points, 12 in, centred top to bottom; a plain window when it has none.
    const int    iconPx = (int)std::round(px(ICON));
    const double iconX = std::round(px(PAD_LEFT)), iconY = std::round(px((BAR_HEIGHT - ICON) / 2));
    if (auto* icon = iconSurface(m_iconFile, iconPx)) {
        const double iw = cairo_image_surface_get_width(icon), ih = cairo_image_surface_get_height(icon);
        if (iw > 0 && ih > 0) {
            const double fit = std::min(iconPx / iw, iconPx / ih);
            cairo_save(cr);
            cairo_translate(cr, iconX + (iconPx - iw * fit) / 2, iconY + (iconPx - ih * fit) / 2);
            cairo_scale(cr, fit, fit);
            cairo_set_source_surface(cr, icon, 0, 0);
            cairo_pattern_set_filter(cairo_get_source(cr), CAIRO_FILTER_GOOD);
            cairo_paint(cr);
            cairo_restore(cr);
        }
    } else {
        cairo_save(cr);
        cairo_translate(cr, iconX, iconY);
        cairo_scale(cr, scale, scale);
        cairo_set_line_width(cr, 1.2);
        cairo_set_source_rgba(cr, ink.r, ink.g, ink.b, .6);
        cairo_new_sub_path(cr);
        cairo_arc(cr, 3.5, 3.5, 2.5, M_PI, 1.5 * M_PI);
        cairo_arc(cr, 12.5, 3.5, 2.5, 1.5 * M_PI, 2 * M_PI);
        cairo_arc(cr, 12.5, 12.5, 2.5, 0, .5 * M_PI);
        cairo_arc(cr, 3.5, 12.5, 2.5, .5 * M_PI, M_PI);
        cairo_close_path(cr);
        cairo_move_to(cr, 1, 5.5);
        cairo_line_to(cr, 15, 5.5);
        cairo_stroke(cr);
        cairo_restore(cr);
    }

    // The title: Atmos's font, .76rem, 500, the ink at .8, cut with an ellipsis before the buttons.
    const double titleW = px(titleWidth(wl));
    if (!title.empty() && titleW >= 1) {
        PangoLayout*          layout = pango_cairo_create_layout(cr);
        PangoFontDescription* font   = pango_font_description_new();
        pango_font_description_set_family(font, look.font.c_str());
        pango_font_description_set_absolute_size(font, px(FONT_PX) * PANGO_SCALE);
        pango_font_description_set_weight(font, static_cast<PangoWeight>(FONT_WEIGHT));
        pango_layout_set_font_description(layout, font);
        pango_layout_set_auto_dir(layout, FALSE);
        pango_layout_set_single_paragraph_mode(layout, TRUE);
        pango_layout_set_text(layout, title.c_str(), -1);
        pango_layout_set_width(layout, (int)(titleW * PANGO_SCALE));
        pango_layout_set_ellipsize(layout, PANGO_ELLIPSIZE_END);
        PangoRectangle inkRect, logical;
        pango_layout_get_pixel_extents(layout, &inkRect, &logical);
        cairo_set_source_rgba(cr, ink.r, ink.g, ink.b, TEXT_ALPHA);
        cairo_move_to(cr, std::round(px(PAD_LEFT + ICON + GAP)), std::round((px(BAR_HEIGHT) - logical.height) / 2.0));
        pango_cairo_show_layout(cr, layout);
        pango_font_description_free(font);
        g_object_unref(layout);
    }

    // The faint line below it.
    cairo_reset_clip(cr);
    cairo_set_source_rgba(cr, ink.r, ink.g, ink.b, LINE_ALPHA);
    cairo_rectangle(cr, 0, H - px(1), W, px(1));
    cairo_fill(cr);

    cairo_destroy(cr);
    cairo_surface_flush(surface);
    m_fg = g_pHyprRenderer->createTexture(surface);
    cairo_surface_destroy(surface);
}

// ── The pointer ──

bool CAtmosBar::resizable() {
    static auto PRESIZE = CConfigValue<Config::INTEGER>("general:resize_on_border");
    return m_state != EState::MAXIMISED && *PRESIZE;
}

EPart CAtmosBar::partUnder(const Vector2D& global) {
    if (!m_shown || !validMapped(m_window))
        return EPart::NONE;
    const auto box = assignedBoxGlobal();
    if (!box.containsPoint(global))
        return EPart::NONE;
    // Only where nothing is over it.
    const auto top = Desktop::viewState()->hitTest().windowAt(global, Desktop::View::RESERVED_EXTENTS | Desktop::View::INPUT_EXTENTS | Desktop::View::ALLOW_FLOATING);
    if (top != m_window.lock())
        return EPart::NONE;
    return partAt(global.x - box.x, global.y - box.y, box.w, resizable());
}

void CAtmosBar::setCursor(EPart part) {
    if (const char* shape = cursorOf(part)) {
        Pointer::Cursor::overrideController->setOverride(shape, Pointer::Cursor::CURSOR_OVERRIDE_UNKNOWN);
        g_bars->cursorOwner = this;
    } else if (g_bars->cursorOwner == this) {
        Pointer::Cursor::overrideController->unsetOverride(Pointer::Cursor::CURSOR_OVERRIDE_UNKNOWN);
        g_bars->cursorOwner = nullptr;
    }
}

void CAtmosBar::setHover(EPart part) {
    if (part == m_hover)
        return;
    const auto before = m_hover;
    m_hover           = part;
    if (isButton(before) || isButton(part))
        damageEntire();
    setCursor(part);
    // Resting on maximise: the snap layouts under it (snap-layouts-hover.js), as on Atmos's own windows.
    if (part == EPart::MAXIMISE && m_pressed == EPart::NONE)
        m_snapTimer->updateTimeout(std::chrono::milliseconds(SNAP_REST_MS));
    else {
        m_snapTimer->updateTimeout(std::nullopt);
        if (before == EPart::MAXIMISE)
            snapLayouts(false);
    }
}

void CAtmosBar::snapLayouts(bool show) {
    if (show) {
        const auto box = assignedBoxGlobal();
        tellAtmos(snapLayoutsLine(m_id, box.x + buttonLeft(EPart::MAXIMISE, box.w) + BUTTON_WIDTH / 2, box.y + BAR_HEIGHT));
        m_snapShown = true;
    } else if (m_snapShown) {
        tellAtmos(snapLayoutsLeaveLine(m_id));
        m_snapShown = false;
    }
}

void CAtmosBar::onMouseMove(const Vector2D& global) {
    if (m_dragPending) {
        // Moved past a click's wobble: Hyprland moves the window from here, as a drag of Atmos's own title.
        if (std::abs(global.x - m_pressAt.x) > DOUBLE_CLICK_SLOP || std::abs(global.y - m_pressAt.y) > DOUBLE_CLICK_SLOP) {
            m_dragPending = false;
            m_lastClick.reset();
            const auto window = m_window.lock();
            if (validMapped(window) && !g_layoutManager->dragController()->target())
                g_layoutManager->beginDragTarget(window->layoutTarget(), MBIND_MOVE);
        }
        return;
    }
    if (g_layoutManager->dragController()->target()) {
        setHover(EPart::NONE);
        return;
    }
    setHover(partUnder(global));
}

// Every button event, before Hyprland's binds: a press is the bar's through
// onInputOnDeco (after the binds, so hyprland.lua's snapping sees it); a
// release, wherever it lands, ends what the press began.
void CAtmosBar::onMouseButton(const IPointer::SButtonEvent& e) {
    if (e.button != MOUSE_LEFT || e.state != WL_POINTER_BUTTON_STATE_RELEASED)
        return;
    m_dragPending       = false;
    const auto pressed  = m_pressed;
    if (pressed == EPart::NONE)
        return;
    m_pressed = EPart::NONE;
    damageEntire();
    if (isButton(pressed) && partUnder(g_pInputManager->getMouseCoordsInternal()) == pressed)
        act(actionOf(pressed, static_cast<bool>(g_pInputManager->getModsFromAllKBs() & Input::HL_MODIFIER_CTRL)));
}

bool CAtmosBar::onInputOnDeco(const eInputType type, const Vector2D& coords, std::any data) {
    if (!m_shown || type != INPUT_TYPE_BUTTON)
        return false;
    const auto* e = std::any_cast<IPointer::SButtonEvent>(&data);
    if (!e)
        return false;
    // A pop-up holding the pointer (a menu open): the click is its, to close it.
    const auto window = m_window.lock();
    if (g_pSeatManager->m_seatGrab && window && window->wlSurface() && !g_pSeatManager->m_seatGrab->accepts(window->wlSurface()->resource()))
        return false;
    const auto box  = assignedBoxGlobal();
    const auto part = partAt(coords.x - box.x, coords.y - box.y, box.w, resizable());
    if (part == EPart::NONE)
        return false;
    if (e->state == WL_POINTER_BUTTON_STATE_PRESSED)
        press(e->button, part, coords);
    return true;
}

void CAtmosBar::press(uint32_t button, EPart part, const Vector2D& global) {
    const auto window = m_window.lock();
    if (!validMapped(window))
        return;
    if (Desktop::focusState()->window() != window)
        Desktop::focusState()->fullWindowFocus(window, Desktop::FOCUS_REASON_CLICK);
    Desktop::windowState()->raise(window);
    m_snapTimer->updateTimeout(std::nullopt);
    snapLayouts(false);
    if (button != MOUSE_LEFT)
        return;

    if (isResize(part)) {
        if (!g_layoutManager->dragController()->target())
            g_layoutManager->beginDragTarget(window->layoutTarget(), MBIND_RESIZE, edgeOf(part));
        return;
    }
    if (isButton(part)) {
        m_pressed = part;
        damageEntire();
        return;
    }
    // The title: a double-click maximises (or puts it back); otherwise a drag may begin.
    const auto now = Time::steadyNow();
    if (m_lastClick && now - *m_lastClick < std::chrono::milliseconds(DOUBLE_CLICK_MS) && std::abs(global.x - m_lastClickAt.x) <= DOUBLE_CLICK_SLOP &&
        std::abs(global.y - m_lastClickAt.y) <= DOUBLE_CLICK_SLOP) {
        m_lastClick.reset();
        m_dragPending = false;
        act("maximise");
        return;
    }
    m_lastClick   = now;
    m_lastClickAt = global;
    m_pressAt     = global;
    m_dragPending = true;
}

void CAtmosBar::act(std::string_view action) {
    if (const auto lua = actionLua(m_id, action))
        runLua(*lua);
}

// ── The edge ──

CAtmosEdge::CAtmosEdge(PHLWINDOW window, WP<CAtmosBar> bar) : IHyprWindowDecoration(window), m_window(window), m_bar(bar) {
    ;
}

SDecorationPositioningInfo CAtmosEdge::getPositioningInfo() {
    SDecorationPositioningInfo info;
    info.policy   = DECORATION_POSITION_ABSOLUTE;
    info.reserved = false;
    return info;
}

void CAtmosEdge::onPositioningReply(const SDecorationPositioningReply&) {
    ;
}

eDecorationType CAtmosEdge::getDecorationType() {
    return DECORATION_CUSTOM;
}

void CAtmosEdge::updateWindow(PHLWINDOW) {
    ;
}

void CAtmosEdge::damageEntire() {
    ;
}

eDecorationLayer CAtmosEdge::getDecorationLayer() {
    return DECORATION_LAYER_OVER;
}

uint64_t CAtmosEdge::getDecorationFlags() {
    return DECORATION_NON_SOLID;
}

std::string CAtmosEdge::getDisplayName() {
    return "Atmos edge";
}

void CAtmosEdge::draw(Render::CRenderContext& ctx, PHLMONITOR, float const& a, const Render::SWindowRenderPresentation& presentation) {
    if (!m_bar || !m_bar->shown() || m_bar->state() == EState::MAXIMISED || !validMapped(m_window))
        return;
    g_pHyprRenderer->addPassElement(ctx, makeUnique<CEdgePassElement>(this, a, presentation));
}

// The window's edge as Atmos draws its own (panel.css body::after): a line of
// the ink at .1 just inside the window and its bar, round with its corners.
void CAtmosEdge::renderPass(Render::CRenderContext& ctx, PHLMONITOR monitor, float a, const Render::SWindowRenderPresentation& drawn) {
    const auto window = m_window.lock();
    if (!monitor || !validMapped(window) || !m_bar)
        return;
    const float scale = monitor->m_scale;
    CBox        box   = m_bar->assignedBoxGlobal(&drawn); // with the workspace's offset
    const CBox  below = sliding(window->getWindowMainSurfaceBox(), window, &drawn);
    if (box.w < 1)
        return;
    box.h = below.y + below.h - box.y;
    box   = onMonitor(box, window, monitor, &drawn);
    const int line = std::max(1, (int)std::round(scale));
    CBox      inner = box;
    inner.expand(-line);
    if (inner.w < 1 || inner.h < 1)
        return;
    const int  outer = (int)std::round(window->presentation().rounding() * scale);
    const auto ink   = rgbOf(g_bars->look.ink);
    g_pHyprOpenGL->renderBorder(ctx, inner, Config::CGradientValueData(CHyprColor(ink.r, ink.g, ink.b, EDGE_ALPHA)),
                                {.round = std::max(0, outer - line), .roundingPower = window->presentation().roundingPower(), .borderSize = 1, .a = a, .outerRound = outer});
}

// ── Pass elements ──

CBarPassElement::CBarPassElement(WP<CAtmosBar> bar, float a, const Render::SWindowRenderPresentation& drawn) : m_bar(bar), m_a(a), m_drawn(drawn) {
    ;
}

std::vector<UP<IPassElement>> CBarPassElement::draw(Render::CRenderContext& ctx) {
    if (m_bar)
        m_bar->renderPass(ctx, ctx.m_data.pMonitor.lock(), m_a, m_drawn);
    return {};
}

bool CBarPassElement::needsLiveBlur(Render::CRenderContext& ctx) {
    return m_bar && m_bar->needsLiveBlur(m_a);
}

bool CBarPassElement::needsPrecomputeBlur(Render::CRenderContext& ctx) {
    return false;
}

std::optional<CBox> CBarPassElement::boundingBox(Render::CRenderContext& ctx) {
    if (!m_bar)
        return std::nullopt;
    // A little larger, as hyprbars': occlusion is otherwise too keen.
    return m_bar->assignedBoxGlobal(&m_drawn).translate(-ctx.m_data.pMonitor->m_position).expand(10);
}

// Its glass reaches further down than its box: under the window's round corners (CAtmosBar::renderPass).
std::optional<CBox> CBarPassElement::liveBlurBox(Render::CRenderContext& ctx) {
    auto       box    = boundingBox(ctx);
    const auto window = m_bar ? m_bar->owner() : nullptr;
    if (box && window)
        box->h += window->presentation().rounding() * 3;
    return box;
}

CEdgePassElement::CEdgePassElement(CAtmosEdge* edge, float a, const Render::SWindowRenderPresentation& drawn) : m_edge(edge), m_a(a), m_drawn(drawn) {
    ;
}

std::vector<UP<IPassElement>> CEdgePassElement::draw(Render::CRenderContext& ctx) {
    if (m_edge)
        m_edge->renderPass(ctx, ctx.m_data.pMonitor.lock(), m_a, m_drawn);
    return {};
}
