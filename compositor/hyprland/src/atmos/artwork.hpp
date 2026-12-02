#pragma once
// Effects' pixel art on a window's top (src/art.hpp: what it is; main.cpp
// art(): where it comes from). A decoration of any window that has some, Atmos's
// own too: drawn with the window, just above it and its bar, so it moves
// with it exactly and whatever is over the window is over it too. It takes
// no clicks and moves nothing (its room isn't reserved); full screen, none.
#define WLR_USE_UNSTABLE

#include "../render/decorations/IHyprWindowDecoration.hpp"
#include "../render/pass/PassElement.hpp"
#include "../render/WindowRenderPresentation.hpp"
#include "../render/Texture.hpp"

#include <vector>

class CAtmosArt : public IHyprWindowDecoration {
  public:
    CAtmosArt(PHLWINDOW window);
    virtual ~CAtmosArt();

    virtual SDecorationPositioningInfo getPositioningInfo();
    virtual void                       onPositioningReply(const SDecorationPositioningReply& reply);
    virtual void                       draw(Render::CRenderContext& ctx, PHLMONITOR, float const& a, const Render::SWindowRenderPresentation& presentation);
    virtual eDecorationType            getDecorationType();
    virtual void                       updateWindow(PHLWINDOW);
    virtual void                       damageEntire();
    virtual eDecorationLayer           getDecorationLayer();
    virtual uint64_t                   getDecorationFlags();
    virtual std::string                getDisplayName();

    PHLWINDOW                          owner();
    /** Its window's stable id (Hyprland's, never another's): what main.js's file names. */
    uint64_t                           stableId() const;
    /** Its art in g_bars changed: drawn anew, its room on the window's top measured again. */
    void                               artChanged();
    /** Drawn by CArtPassElement. */
    void                               renderPass(Render::CRenderContext& ctx, PHLMONITOR, float a, const Render::SWindowRenderPresentation& drawn);

    WP<CAtmosArt>                      m_self;

  private:
    PHLWINDOWREF              m_window;
    uint64_t                  m_stable = 0;
    double                    m_tall   = 0; // the tallest art's height, in points
    std::vector<SP<Render::ITexture>> m_textures;
    std::vector<uint64_t>     m_sums; // what each texture was made from

    /** Where its art is drawn: the window's top (its bar's, with one), in layout points, `tall` high. */
    CBox                      area(double tall, const Render::SWindowRenderPresentation* drawn = nullptr);
    bool                      hidden();
};

class CArtPassElement : public IPassElement {
  public:
    CArtPassElement(WP<CAtmosArt> art, float a, const Render::SWindowRenderPresentation& drawn);
    virtual ~CArtPassElement() = default;

    virtual std::vector<UP<IPassElement>> draw(Render::CRenderContext& ctx);
    virtual bool                          needsLiveBlur(Render::CRenderContext& ctx) {
        return false;
    }
    virtual bool needsPrecomputeBlur(Render::CRenderContext& ctx) {
        return false;
    }
    virtual const char* passName() {
        return "CAtmosArtPassElement";
    }
    virtual ePassElementType type() {
        return EK_CUSTOM;
    }

  private:
    WP<CAtmosArt> m_art;
    float         m_a = 1.F;
    Render::SWindowRenderPresentation m_drawn; // how Hyprland drew its window this time
};
