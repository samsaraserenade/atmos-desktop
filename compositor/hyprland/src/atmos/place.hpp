#pragma once
// Where a window's things are drawn: its workspace's offset while it slides,
// and a box in layout points as the renderer has it on a monitor. One place,
// for the bar, its art and the glass alike.
#define WLR_USE_UNSTABLE

#include "../workspace/HLWorkspace.hpp"
#include "../desktop/view/window/Window.hpp"
#include "../desktop/view/window/WindowPresentation.hpp"
#include "../output/Monitor.hpp"
#include "../render/WindowRenderPresentation.hpp"
#include "../render/Context.hpp"

namespace AtmosBars {
    /** Pinned: on every workspace (the taskbar, the launcher). */
    inline bool pinned(const PHLWINDOW& window) {
        return window && static_cast<bool>(window->m_state & Desktop::View::WINDOW_STATE_PINNED);
    }

    /** `box` (layout points) where it's drawn while its window's workspace slides in or out; a pinned window never slides.
        `drawn`: how Hyprland is drawing the window this time (its decorations are told), which says so itself (0 in a
        workspace's own picture, as a closing window's snapshot); without it, as on its monitor. */
    inline CBox sliding(CBox box, const PHLWINDOW& window, const Render::SWindowRenderPresentation* drawn = nullptr) {
        if (drawn)
            return box.translate(drawn->workspaceOffset);
        if (const auto workspace = window->m_workspace; workspace && !pinned(window))
            box.translate(workspace->m_renderOffset->value());
        return box;
    }

    /** A box in the monitor's pixels (as the decorations work them out) where it is in what's being drawn into now: the
        same on the monitor; moved in a buffer of the window's own while a transformer has it (zoom.cpp: since 0.57
        Hyprland draws such a window where it is, into a buffer of the part it needs, by its render modifier). Hyprland's
        drawing moves itself by that modifier; its scissor and raw GL don't, so what's given to them goes through this. */
    inline CBox inTarget(Render::CRenderContext& ctx, CBox box) {
        ctx.m_data.renderModif.applyToBox(box);
        return box;
    }

    /** A box in layout points at its place on `monitor`, in its pixels before the monitor's transform (as Hyprland draws decorations). */
    inline CBox onMonitor(CBox box, const PHLWINDOW& window, const PHLMONITOR& monitor, const Render::SWindowRenderPresentation* drawn = nullptr) {
        const Vector2D floating = drawn ? drawn->floatingOffset : window->presentation().floatingOffset();
        return box.translate(floating - monitor->m_position).scale(monitor->m_scale).round();
    }
}
