#pragma once
// The desktop as a canvas, zoomed. Super and the wheel
// anywhere, or the wheel on the bare desktop, zooms out around the pointer: the apps' windows on the workspace drawn
// smaller (each through a window transformer: Hyprland draws it, its bar, edge light and shadow into a buffer of its
// own, and this draws that buffer scaled, its blur's matte with it), the wallpaper and the shell's windows as they are.
// An app can't work at another size (its pixels, its clicks), so while zoomed out the pointer is the canvas's, but over
// the shell's windows: the wheel zooms around it, a drag pans (of a window: moves it; of its edge: resizes it), a click on a
// window comes back in to it (centred, with the keyboard), the right button or Esc comes back in where the pointer is. Back at 100 %, where the view had moved
// is where the windows are moved to, so nothing jumps. Several screens are one view, zoomed together.
#define WLR_USE_UNSTABLE

#include "../desktop/DesktopTypes.hpp"
#include "../defines.hpp"

#include <optional>
#include <utility>
#include <vector>

namespace Desktop::View {
    class CWindowPresentation;
}

namespace AtmosBars::Zoom {
    /** Listens for the pointer, its wheel and buttons, Esc, and windows and workspaces changing (doing nothing until zoomed). */
    void start();
    /** Back at 100 % at once, the windows where the view had them; stops listening. */
    void stop();
    /**
     * Out by `steps` notches of the wheel around the pointer (fewer than 0: back in; never past 100 %). `windows`: the
     * canvas, when not zoomed yet (hyprland.lua atmosCanvas.zoom: the apps' on the workspace). False: nothing done.
     */
    bool zoom(double steps, const std::vector<PHLWINDOW>& windows);
    /**
     * Every one of the canvas's windows in view:
     * zoomed out as far as that takes and no further, their middle in the work area's (all the screens' together),
     * gliding there. Asked again while they're fitted: home. `windows` as zoom's. False: nothing done.
     */
    bool fit(const std::vector<PHLWINDOW>& windows);
    /** The window grid's step in points (hyprland.lua atmosGrid; 0: off): a click on a window comes back in by whole steps of it. */
    void lines(double step);
    /** Back to 100 % with the view where it was before it was zoomed out, nothing moved. False: not zoomed. */
    bool home();
    /**
     * Whether `presentation`'s window is drawn on `monitor` whatever Hyprland would say (zoomed out, the canvas's
     * windows are all drawn there, those off it too). CWindowPresentation::visibleOnMonitor asks.
     */
    bool showsOn(const Desktop::View::CWindowPresentation* presentation, const PHLMONITOR& monitor);
    /** The bare canvas, dragged while zoomed out, moved on by the mouse's `delta`. False: it isn't being dragged. */
    bool drag(const Vector2D& delta);
    /** Whether it's zoomed out (or on its way back). */
    bool active();
    /**
     * Where the layout point `at` (on the screen) falls in `window`'s own drawing while it's zoomed (before the zoom
     * scales it), and the zoom; none when it isn't. What's drawn with the window by where the pointer is (the edge
     * light, rim.cpp) goes by this, its sizes over the zoom, so it looks as it does at 100 %.
     */
    std::optional<std::pair<Vector2D, double>> drawnPoint(const PHLWINDOW& window, const Vector2D& at);
    /**
     * Where `window`'s own drawing's top left is shown while it's zoomed (a layout point), and the zoom; none when it
     * isn't. What's drawn with the window by where it is on the screen (the ambient edge light, rim.cpp) goes by this.
     */
    std::optional<std::pair<Vector2D, double>> shownAt(const PHLWINDOW& window);
}
