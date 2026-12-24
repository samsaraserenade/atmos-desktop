#pragma once
// Atmos's title bar on a window that isn't Atmos's (CAtmosBar, drawn under
// the window, above it), and the window's edge (CAtmosEdge, drawn over it),
// as Atmos draws its own windows' (core/css/panel.css). main.cpp decides
// which windows get them and hears from hyprland.lua and Atmos.
#define WLR_USE_UNSTABLE

#include "../render/decorations/IHyprWindowDecoration.hpp"
#include "../render/pass/PassElement.hpp"
#include "../render/WindowRenderPresentation.hpp"
#include "../render/Texture.hpp"
#include "../devices/IPointer.hpp"
#include "../helpers/signal/Signal.hpp"
#include "../helpers/time/Time.hpp"
#include "../managers/eventLoop/EventLoopTimer.hpp"

#include <chrono>
#include <optional>
#include <string>

#include "look.hpp"

namespace Event {
    struct SCallbackInfo;
}

class CAtmosBar : public IHyprWindowDecoration {
  public:
    CAtmosBar(PHLWINDOW window);
    virtual ~CAtmosBar();

    virtual SDecorationPositioningInfo getPositioningInfo();
    virtual void                       onPositioningReply(const SDecorationPositioningReply& reply);
    virtual void                       draw(Render::CRenderContext& ctx, PHLMONITOR, float const& a, const Render::SWindowRenderPresentation& presentation);
    virtual eDecorationType            getDecorationType();
    virtual void                       updateWindow(PHLWINDOW);
    virtual void                       damageEntire();
    virtual bool                       onInputOnDeco(const eInputType, const Vector2D&, std::any = {});
    virtual eDecorationLayer           getDecorationLayer();
    virtual uint64_t                   getDecorationFlags();
    virtual std::string                getDisplayName();

    PHLWINDOW                          owner();
    /** Its window's address, as Hyprland's Lua writes it ("0x…"). */
    const std::string&                 address() const;
    /** Whether the bar is there now (not a window drawing its own, not full screen, not ruled out). */
    bool                               shown() const;
    /** Looks again at whether it should be (rules, full screen, what the app asked for); repositions on a change. */
    void                               recheck();
    /** hyprland.lua's word on the window: maximised (no edge, nothing to resize), snapped (square), or a window. */
    void                               setState(AtmosBars::EState state);
    AtmosBars::EState                  state() const;
    /** Atmos's look changed, or the window's class (its icon). */
    void                               restyle();
    void                               classChanged();
    /** The bar's place on the screen, in layout points. */
    CBox                               assignedBoxGlobal(const Render::SWindowRenderPresentation* drawn = nullptr);
    /** Drawn by CBarPassElement. */
    void                               renderPass(Render::CRenderContext& ctx, PHLMONITOR, float a, const Render::SWindowRenderPresentation& drawn);
    bool                               needsLiveBlur(float a);

    WP<CAtmosBar>                      m_self;

  private:
    PHLWINDOWREF            m_window;
    uintptr_t               m_id = 0; // the window's address
    std::string             m_address;
    CBox                    m_assigned;
    bool                    m_shown     = false;
    bool                    m_announced = false; // hyprland.lua told it appeared (atmosBars.shown)
    bool                    m_recheckQueued = false;
    AtmosBars::EState       m_state     = AtmosBars::EState::WINDOW;

    // What the app asked for: X11's Motif hints come back from XWayland in a moment.
    std::optional<bool>     m_x11Title;
    bool                    m_motifWaiting = false;
    std::optional<uint32_t> m_motifCookie;
    int                     m_motifPolls = 0;

    // The pointer.
    AtmosBars::EPart        m_hover   = AtmosBars::EPart::NONE;
    AtmosBars::EPart        m_pressed = AtmosBars::EPart::NONE;
    bool                    m_dragPending = false;
    Vector2D                m_pressAt;
    std::optional<Time::steady_tp> m_lastClick;
    Vector2D                m_lastClickAt;
    bool                    m_snapShown  = false;
    SP<CEventLoopTimer>     m_snapTimer;
    SP<CEventLoopTimer>     m_pollTimer;

    // What's drawn over the glass: the icon, the title, the buttons, the line below.
    SP<Render::ITexture>    m_fg;
    // What the foreground was last drawn from, compared field by field each frame (no string built).
    struct SForeground {
        int         w = 0, h = 0;
        float       scale = 0.F, rounding = 0.F;
        int         hover = -1, pressed = -1;
        uint64_t    look = 0;
        std::string icon, title; // the window's title as it is, before cleanTitle
    };
    std::optional<SForeground> m_fgKey;
    // When draw() last asked wanted() (what the app asked for changes rarely; it's not asked every frame).
    std::chrono::steady_clock::time_point m_wantedAt;
    std::string             m_iconFile;

    CHyprSignalListener     m_mouseMove, m_mouseButton;

    bool                    wanted();
    bool                    resizable();
    AtmosBars::EPart        partUnder(const Vector2D& global);
    void                    onMouseMove(const Vector2D& global);
    void                    onMouseButton(const IPointer::SButtonEvent& e);
    void                    press(uint32_t button, AtmosBars::EPart part, const Vector2D& global);
    void                    act(std::string_view action);
    void                    setHover(AtmosBars::EPart part);
    void                    setCursor(AtmosBars::EPart part);
    void                    snapLayouts(bool show);
    void                    pollMotif();
    void                    requestMotif();
    void                    motifAnswered(bool title);
    void                    queueRecheck();
    void                    renderForeground(const Vector2D& sizePx, float scale, float rounding);
};

class CAtmosEdge : public IHyprWindowDecoration {
  public:
    CAtmosEdge(PHLWINDOW window, WP<CAtmosBar> bar);
    virtual ~CAtmosEdge() = default;

    virtual SDecorationPositioningInfo getPositioningInfo();
    virtual void                       onPositioningReply(const SDecorationPositioningReply& reply);
    virtual void                       draw(Render::CRenderContext& ctx, PHLMONITOR, float const& a, const Render::SWindowRenderPresentation& presentation);
    virtual eDecorationType            getDecorationType();
    virtual void                       updateWindow(PHLWINDOW);
    virtual void                       damageEntire();
    virtual eDecorationLayer           getDecorationLayer();
    virtual uint64_t                   getDecorationFlags();
    virtual std::string                getDisplayName();

    void                               renderPass(Render::CRenderContext& ctx, PHLMONITOR, float a, const Render::SWindowRenderPresentation& drawn);

  private:
    PHLWINDOWREF  m_window;
    WP<CAtmosBar> m_bar;
};

class CBarPassElement : public IPassElement {
  public:
    CBarPassElement(WP<CAtmosBar> bar, float a, const Render::SWindowRenderPresentation& drawn);
    virtual ~CBarPassElement() = default;

    virtual std::vector<UP<IPassElement>> draw(Render::CRenderContext& ctx);
    virtual bool                          needsLiveBlur(Render::CRenderContext& ctx);
    virtual bool                          needsPrecomputeBlur(Render::CRenderContext& ctx);
    virtual std::optional<CBox>           boundingBox(Render::CRenderContext& ctx);
    virtual std::optional<CBox>           liveBlurBox(Render::CRenderContext& ctx);
    virtual const char*                   passName() {
        return "CAtmosBarPassElement";
    }
    virtual ePassElementType type() {
        return EK_CUSTOM;
    }

  private:
    WP<CAtmosBar> m_bar;
    float         m_a = 1.F;
    Render::SWindowRenderPresentation m_drawn; // how Hyprland drew its window this time
};

class CEdgePassElement : public IPassElement {
  public:
    CEdgePassElement(CAtmosEdge* edge, float a, const Render::SWindowRenderPresentation& drawn);
    virtual ~CEdgePassElement() = default;

    virtual std::vector<UP<IPassElement>> draw(Render::CRenderContext& ctx);
    virtual bool                          needsLiveBlur(Render::CRenderContext& ctx) {
        return false;
    }
    virtual bool needsPrecomputeBlur(Render::CRenderContext& ctx) {
        return false;
    }
    virtual const char* passName() {
        return "CAtmosEdgePassElement";
    }
    virtual ePassElementType type() {
        return EK_CUSTOM;
    }

  private:
    CAtmosEdge* m_edge = nullptr;
    float       m_a    = 1.F;
    Render::SWindowRenderPresentation m_drawn; // how Hyprland drew its window this time
};
