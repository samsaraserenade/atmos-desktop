#pragma once
// Atmos's own part of its compositor (compositor/README.md): the window bars, their glass, the edge light, the
// desktop canvas and its zoom, which were the atmos-bars plugin (linux/atmos-bars) until 17 Nov 2026. hyprland.lua and
// Atmos (hypr.cjs, through hyprctl eval) reach it as hl.atmos (config/lua/bindings/LuaBindingsAtmos.cpp): the
// functions below, from the config's first pass on.
#include "look.hpp"

#include <optional>
#include <string>
#include <vector>

namespace AtmosBars {
    /** Its state, as the compositor is made (CCompositor's constructor), before the config is first read: hl.atmos
        works from the first pass, and hyprland.lua's window rules can say atmos_bars:no_bar. */
    void init();
    /** At the end of the compositor's late start (CCompositor::initManagers): its bars on the windows, the glass, the
        edge light, the canvas and its zoom, with what it was told before. */
    void start();
    /** As the compositor ends, while it still works (CCompositor::cleanup). */
    void stop();

    // ── hl.atmos, each as its Lua function says it (main.cpp) ──
    // Before start (the config's first pass, hyprctl --verify-config) and after stop there are no windows to find:
    // what start can use is kept (the look, the launcher's size, the effects' art), the rest is
    // false (or 0).

    /** Atmos's look as it is now (style{} changes only what it's given); none before init. */
    std::optional<SLook> lookNow();
    /** style{…}: Atmos's look from now on (hypr.cjs barStyle). */
    bool                 style(const SLook& look);
    /** state(address, "window" | "snapped" | "maximised"): a window's (hyprland.lua atmosMax.squareCorners). */
    bool                 state(const std::string& address, const std::string& word);
    /** height(address): the bar's height in points while it's there, else 0 (placing windows). */
    int                  height(const std::string& address);
    /** art(): effects' pixel art on windows' tops (artwork.cpp), from the file main.js wrote (window-art.cjs). */
    bool                 art();
    /** glass(address, …): the windows whose glass is blurred as one (glass.cpp: the taskbar's and the sidebar's). */
    bool                 glass(const std::vector<std::string>& addresses);
    /** tell(word): hyprland.lua's word to Atmos, through its control pipe. */
    bool                 tell(const std::string& word);
    /** follow(address, …): these windows moved with the pointer until its button is let go (canvas.cpp). */
    bool                 follow(const std::vector<std::string>& addresses);
    /** launcher(width, height): what the launcher shows above the taskbar, in points (rim.cpp). */
    bool                 launcher(double width, double height);
    /** keep_under(address | ""): a window Hyprland never raises (canvas.cpp). */
    bool                 keepUnder(const std::string& address);
    /** zoom(steps, address, …), fit(address, …), home(): the canvas zoomed out and back (zoom.cpp). */
    bool                 zoom(double steps, const std::vector<std::string>& addresses);
    bool                 fit(const std::vector<std::string>& addresses);
    bool                 home();
}
