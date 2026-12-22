#pragma once
// The snap preview: a pane of the shell's glass where the window being dragged would go, drawn just under it as its
// drag reaches the screen's edge (hyprland.lua atmosSnap says where: hl.atmos.preview). A window of Atmos's own until
// 22 Dec 2026, a page open all session to draw one rectangle.
#include "../desktop/DesktopTypes.hpp"
#include "../helpers/math/Math.hpp"
#include "../render/Context.hpp"

namespace AtmosBars::Pane {
    /** Over `box` (layout points), its corners `radius`, played in; under the window dragged now (none: false). */
    bool show(const CBox& box, double radius);
    void hide();
    /** Called before each window of a workspace is drawn on `monitor` (Renderer.cpp): the pane, if it goes under `window`. */
    void under(Render::CRenderContext& ctx, const PHLWINDOW& window, const PHLMONITOR& monitor);
}
