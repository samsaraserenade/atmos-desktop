#pragma once
// Every window's glass blurred from what's behind it alone, nothing beside it
// bleeding in, and the taskbar's and the sidebar's as one (src/glass.cpp):
// hyprland.lua says which windows those two are (atmosBars.glass, by Atmos's
// roles), and the first of them drawn in a frame has one blur made for both.
#define WLR_USE_UNSTABLE

#include "../desktop/DesktopTypes.hpp"
#include "../defines.hpp"
#include "../render/blur/Provider.hpp"

#include <functional>

#include <vector>

namespace AtmosBars::Glass {
    /** From now on the blur keeps each window's glass to it (blur). */
    bool start();
    /** Lets go of everything held; the blur is Hyprland's own again. */
    void stop();
    /** Hyprland's own blur (CHyprGLRenderer's dual Kawase): what blur blurs with. */
    using FHyprlandBlur = std::function<SP<Render::IFramebuffer>(Render::CRenderContext&, SP<Render::IFramebuffer>, float, const CRegion&, const Render::SBlurContext&)>;
    /**
     * Every live blur of a frame (CHyprGLRenderer::blurFramebuffer): `source` blurred by `hyprland`, kept to the
     * window being drawn (nothing beside it bleeding in), the taskbar's and the sidebar's made once for both.
     */
    SP<Render::IFramebuffer> blur(Render::CRenderContext& ctx, const SP<Render::IFramebuffer>& source, float strength, const CRegion& damage,
                                  const Render::SBlurContext& context, const FHyprlandBlur& hyprland);
    /**
     * Atmos's launcher (its window bigger than what it shows: its rail or list, bottom left): blurred where it draws,
     * not its whole rectangle, and not in its row over the taskbar (the taskbar's glass is already there). Sets the
     * window's surface `discardMode` and `discardOpacity` (Renderer.cpp, as it draws a window); any other window: nothing.
     */
    void drawnOnly(const PHLWINDOW& window, uint8_t& discardMode, float& discardOpacity);
    /** Every window drawn again (Glass border turned on or off). */
    void redraw();
    /** The windows whose glass is one from now on (none: each its own). */
    void join(const std::vector<PHLWINDOW>& windows);
    /** While it lives, the next blur (Atmos's title bar's: bar.cpp) is kept to `box`, in the monitor's pixels. */
    struct SWithin {
        explicit SWithin(const CBox& box);
        ~SWithin();
        SWithin(const SWithin&)            = delete;
        SWithin& operator=(const SWithin&) = delete;
    };
}
