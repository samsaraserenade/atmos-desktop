#pragma once
// The glass's border (Settings → Desktop → Glass → Glass border; hyprland.lua's style{ liquid }, the name it had as
// Liquid glass, a lens, until 15 Nov: "remove the liquid glass effect but keep the larger border it adds on the
// windows"). A window's glass is the blur in its middle, as before; in a band at its edge it clears, from the blur to
// what's behind as it is at the very edge, with a fine light along the edge. Nothing is bent. One shader pass over
// the blur glass.cpp makes, in a work buffer of the monitor's; anything unexpected (a shader the driver won't build,
// a framebuffer that isn't GL's), nothing drawn and the plain blur stays.
#define WLR_USE_UNSTABLE

#include "../desktop/DesktopTypes.hpp"
#include "../render/Context.hpp"
#include "../render/Framebuffer.hpp"
#include "../render/gl/GLFramebuffer.hpp"

namespace AtmosBars::Liquid {
    /** How far the border reaches in from the edge, in the monitor's pixels. */
    struct SReach {
        double band = 0;
    };
    /** The border for a monitor at `scale`. */
    SReach reach(double scale);
    /**
     * `blurred` with the border over `box` (the window's, in the framebuffer's pixels, its corners `radius`), from
     * `sharp` (the frame so far: what's behind the window and around it), drawn for `region` (in the box), in the
     * render `ctx` (`monitor`'s). A work buffer holding it, or null when it can't be.
     */
    SP<Render::IFramebuffer> lens(Render::CRenderContext& ctx, Render::GL::CGLFramebuffer& sharp, const SP<Render::IFramebuffer>& blurred, const CBox& box, double radius,
                                  const CRegion& region, const SReach& reach, const PHLMONITOR& monitor);
    /** Forgets the shader (the bars stopping, as the compositor ends). */
    void stop();
}
