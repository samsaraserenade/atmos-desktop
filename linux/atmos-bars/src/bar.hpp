#pragma once
// Atmos's title bar on a window that isn't Atmos's (CAtmosBar, drawn under
// the window, above it), and the window's edge (CAtmosEdge, drawn over it),
// as Atmos draws its own windows' (core/css/panel.css). main.cpp decides
// which windows get them and hears from hyprland.lua and Atmos.
#define WLR_USE_UNSTABLE

#include <hyprland/src/render/decorations/IHyprWindowDecoration.hpp>
#include <hyprland/src/render/pass/PassElement.hpp>
#include <hyprland/src/render/Texture.hpp>
#include <hyprland/src/devices/IPointer.hpp>
#include <hyprland/src/helpers/signal/Signal.hpp>
#include <hyprland/src/helpers/time/Time.hpp>
#include <hyprland/src/managers/eventLoop/EventLoopTimer.hpp>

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
    virtual void                       draw(PHLMONITOR, float const& a);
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
    CBox                               assignedBoxGlobal();
    /** Drawn by CBarPassElement. */
    void                               renderPass(PHLMONITOR, float a);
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
    bool                    m_cursorSet  = false;
    bool                    m_snapShown  = false;
    SP<CEventLoopTimer>     m_snapTimer;
    SP<CEventLoopTimer>     m_pollTimer;

    // What's drawn over the glass: the icon, the title, the buttons, the line below.
    SP<Render::ITexture>    m_fg;
    std::string             m_fgKey;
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
    virtual void                       draw(PHLMONITOR, float const& a);
    virtual eDecorationType            getDecorationType();
    virtual void                       updateWindow(PHLWINDOW);
    virtual void                       damageEntire();
    virtual eDecorationLayer           getDecorationLayer();
    virtual uint64_t                   getDecorationFlags();
    virtual std::string                getDisplayName();

    void                               renderPass(PHLMONITOR, float a);

  private:
    PHLWINDOWREF  m_window;
    WP<CAtmosBar> m_bar;
};

class CBarPassElement : public IPassElement {
  public:
    CBarPassElement(WP<CAtmosBar> bar, float a);
    virtual ~CBarPassElement() = default;

    virtual std::vector<UP<IPassElement>> draw();
    virtual bool                          needsLiveBlur();
    virtual bool                          needsPrecomputeBlur();
    virtual std::optional<CBox>           boundingBox();
    virtual const char*                   passName() {
        return "CAtmosBarPassElement";
    }
    virtual ePassElementType type() {
        return EK_CUSTOM;
    }

  private:
    WP<CAtmosBar> m_bar;
    float         m_a = 1.F;
};

class CEdgePassElement : public IPassElement {
  public:
    CEdgePassElement(CAtmosEdge* edge, float a);
    virtual ~CEdgePassElement() = default;

    virtual std::vector<UP<IPassElement>> draw();
    virtual bool                          needsLiveBlur() {
        return false;
    }
    virtual bool needsPrecomputeBlur() {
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
};
