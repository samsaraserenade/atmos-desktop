#pragma once
// Edge light (Settings → Desktop → Glass; style{ light }): a window's edge catches light from the pointer, brightest
// where the edge faces it and nearest, fading along the edge; nothing inside the window (11 Nov: "i love the pointer
// light effect on the edges of the window, but not the actual glow inside of it"). A decoration on every window but
// the desktop and the shell's own, drawn over the window; the pointer moving redraws only the edges near it.
#define WLR_USE_UNSTABLE

#include "../render/decorations/IHyprWindowDecoration.hpp"
#include "../render/pass/PassElement.hpp"
#include "../render/WindowRenderPresentation.hpp"

#include <optional>

class CAtmosBar;

namespace AtmosBars::Rim {
    /** Listens for the pointer. */
    void start();
    /** Stops listening, and forgets every window's. */
    void stop();
    /** Whether `window` has one already. */
    bool has(const PHLWINDOW& window);
    /** What the launcher shows above the taskbar (its rail or list), in points: 0 × 0 while it's closed (Atmos says, as it changes). */
    void launcher(const Vector2D& shows);
    /** `window` given one (with `bar`, Atmos's title bar on an app's window, or none), unless it has one. */
    void add(const PHLWINDOW& window, WP<CAtmosBar> bar);
    /**
     * The box a window's edge light keeps to, in layout points (the window's, with Atmos's bar on an
     * app's), or none: the desktop and the shell's own windows, a window full screen or maximised, one not shown.
     */
    std::optional<CBox> boxOf(const PHLWINDOW& window, const WP<CAtmosBar>& bar);
}

class CAtmosRim : public IHyprWindowDecoration {
  public:
    CAtmosRim(PHLWINDOW window, WP<CAtmosBar> bar);
    virtual ~CAtmosRim() = default;

    virtual SDecorationPositioningInfo getPositioningInfo();
    virtual void                       onPositioningReply(const SDecorationPositioningReply& reply);
    virtual void                       draw(Render::CRenderContext& ctx, PHLMONITOR, float const& a, const Render::SWindowRenderPresentation& presentation);
    virtual eDecorationType            getDecorationType();
    virtual void                       updateWindow(PHLWINDOW);
    virtual void                       damageEntire();
    virtual eDecorationLayer           getDecorationLayer();
    virtual uint64_t                   getDecorationFlags();
    virtual std::string                getDisplayName();

    /** The box whose edge is lit, in layout points (the window's, with Atmos's bar on an app's), or none: not lit. */
    std::optional<CBox> litBox();
    PHLWINDOW           window();
    void                renderPass(Render::CRenderContext& ctx, PHLMONITOR, float a, const Render::SWindowRenderPresentation& drawn);

    WP<CAtmosRim>       m_self;

  private:
    PHLWINDOWREF  m_window;
    WP<CAtmosBar> m_bar;
};

class CRimPassElement : public IPassElement {
  public:
    CRimPassElement(WP<CAtmosRim> rim, float a, const Render::SWindowRenderPresentation& drawn);
    virtual ~CRimPassElement() = default;

    virtual std::vector<UP<IPassElement>> draw(Render::CRenderContext& ctx);
    virtual bool                          needsLiveBlur(Render::CRenderContext& ctx) {
        return false;
    }
    virtual bool needsPrecomputeBlur(Render::CRenderContext& ctx) {
        return false;
    }
    virtual const char* passName() {
        return "CAtmosRimPassElement";
    }
    virtual ePassElementType type() {
        return EK_CUSTOM;
    }

  private:
    WP<CAtmosRim> m_rim;
    float         m_a = 1.F;
    Render::SWindowRenderPresentation m_drawn; // how Hyprland drew its window this time
};
