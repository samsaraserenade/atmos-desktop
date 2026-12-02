#pragma once
// What Atmos's own title bar is (core/css/panel.css .panel-titlebar, the
// buttons in core/panel.html), in points, and the decisions that need no
// Hyprland: where a point on a bar is, the bar's colour, which windows draw
// their own bar. Pure, so tests/look.test.cpp checks it with plain g++.
#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <format>
#include <optional>
#include <string>
#include <string_view>

namespace AtmosBars {
    // ── Atmos's title bar, as panel.css draws it ──
    constexpr double BAR_HEIGHT   = 38;          // --titlebar-height
    constexpr double PAD_LEFT     = 12;          // .panel-titlebar padding-left
    constexpr double ICON         = 16;          // .panel-titlebar-icon
    constexpr double GAP          = 9;           // .panel-titlebar gap
    constexpr double BUTTON_WIDTH = 46;          // .panel-titlebar-buttons button
    constexpr int    BUTTONS      = 3;           // minimise, maximise, close
    constexpr double GLYPH        = 10;          // their 10×10 SVGs, stroke 1
    constexpr double FONT_PX      = 0.76 * 16;   // font-size .76rem
    constexpr int    FONT_WEIGHT  = 500;
    constexpr double TEXT_ALPHA   = .8;          // color: rgba(ink, .8)
    constexpr double GLYPH_ALPHA  = .75;         // buttons: rgba(ink, .75)
    constexpr double HOVER_ALPHA  = .1;          // :hover background: rgba(ink, .1); the glyph the whole ink
    constexpr uint32_t CLOSE_HOVER = 0xc42b1c;   // close :hover, its glyph white
    constexpr double TINT_ALPHA   = .015;        // the 1.5 % tint of the ink over the glass
    constexpr double LINE_ALPHA   = .07;         // box-shadow: inset 0 -1px 0 rgba(ink, .07)
    constexpr double EDGE_ALPHA   = .1;          // the window's edge (body::after): rgba(ink, .1)
    constexpr double DEFAULT_OPACITY = .88;      // --shell-opacity
    constexpr const char* DEFAULT_FONT = "Segoe UI,Roboto,Helvetica,sans-serif"; // --app-font-family's fallback

    // ── What Atmos's title bar does that Hyprland would otherwise ──
    constexpr double RESIZE_EDGE      = 5;   // the bar's top: resizes the window, as Windows' does
    constexpr double RESIZE_CORNER    = 20;  // along the top, this near an end: the corner
    constexpr int    DOUBLE_CLICK_MS  = 500; // Chromium's on Linux (a double-click on Atmos's bar maximises)
    constexpr double DOUBLE_CLICK_SLOP = 4;  // points the second click may be from the first
    constexpr int    SNAP_REST_MS     = 400; // snap-layouts-hover.js RESTING_MS

    enum class EPart : uint8_t {
        NONE,
        TITLE,
        MINIMISE,
        MAXIMISE,
        CLOSE,
        RESIZE_TOP,
        RESIZE_TOP_LEFT,
        RESIZE_TOP_RIGHT,
    };

    constexpr bool isButton(EPart part) {
        return part == EPart::MINIMISE || part == EPart::MAXIMISE || part == EPart::CLOSE;
    }
    constexpr bool isResize(EPart part) {
        return part == EPart::RESIZE_TOP || part == EPart::RESIZE_TOP_LEFT || part == EPart::RESIZE_TOP_RIGHT;
    }

    /** A button's left edge on a bar `width` wide (minimise, maximise, close from the left). */
    constexpr double buttonLeft(EPart button, double width) {
        const int fromRight = button == EPart::CLOSE ? 1 : button == EPart::MAXIMISE ? 2 : 3;
        return width - fromRight * BUTTON_WIDTH;
    }

    /**
     * Where (x, y) is on a bar `width` wide, in points from its top-left. Its
     * top RESIZE_EDGE resizes the window when it can be (`resizable`: not
     * maximised, edges on), the corners near either end; the three buttons
     * at the right, the full height; the rest is the title, dragged to move.
     */
    constexpr EPart partAt(double x, double y, double width, bool resizable) {
        if (x < 0 || y < 0 || x >= width || y >= BAR_HEIGHT || width <= 0)
            return EPart::NONE;
        if (resizable && y < RESIZE_EDGE) {
            if (x < RESIZE_CORNER)
                return EPart::RESIZE_TOP_LEFT;
            if (x >= width - RESIZE_CORNER)
                return EPart::RESIZE_TOP_RIGHT;
            return EPart::RESIZE_TOP;
        }
        // Too narrow for all three: the buttons go first (the title has what's left, or nothing).
        for (EPart button : {EPart::CLOSE, EPart::MAXIMISE, EPart::MINIMISE}) {
            const double left = buttonLeft(button, width);
            if (left >= 0 && x >= left && x < left + BUTTON_WIDTH)
                return button;
        }
        return EPart::TITLE;
    }

    /** The title's width on a bar `width` wide: after the icon and the gap, before the buttons. */
    constexpr double titleWidth(double width) {
        return std::max(0.0, width - BUTTONS * BUTTON_WIDTH - (PAD_LEFT + ICON + GAP));
    }

    // ── Colours ──
    struct SRGBA {
        double r = 0, g = 0, b = 0, a = 1;
        constexpr bool operator==(const SRGBA&) const = default;
    };

    constexpr SRGBA rgbOf(uint32_t hex, double a = 1) {
        return {((hex >> 16) & 0xff) / 255.0, ((hex >> 8) & 0xff) / 255.0, (hex & 0xff) / 255.0, a};
    }

    // Ambient edge light's grid of wallpaper colours (SLook lightTones): 6 across, 4 down.
    constexpr int LIGHT_TONE_COLS = 6, LIGHT_TONE_ROWS = 4, LIGHT_TONES = LIGHT_TONE_COLS * LIGHT_TONE_ROWS;

    /** Atmos's look as it says it (hypr.cjs barStyle), defaults Atmos Dark's. */
    struct SLook {
        uint32_t    ink     = 0xffffff;
        uint32_t    surface = 0x161618;
        double      opacity = DEFAULT_OPACITY; // the interface's opacity (--shell-opacity), 0–1
        bool        solid   = false;           // Glass Windows off: the surface, solid
        bool        black   = false;           // the AMOLED theme: black
        bool        liquid  = false;           // Glass border (Settings → Desktop → Glass): windows' glass clear at its edge (liquid.cpp)
        bool        light   = false;           // Edge light (Settings → Desktop → Glass): windows' edges lit by the pointer (rim.cpp)
        // Edge light's style (Settings → Desktop → Glass → Edge light → Style; core/js/core/edge-light-presets.cjs).
        int         lightMode     = 0;        // 0 a line, 1 prism, 2 halo, 3 brackets, 4 stitch, 5 ambient
        uint32_t    lightColour   = 0xffffff; // its colour (the text's, or the accent: Atmos says which)
        double      lightStrength = 1;        // × how bright
        double      lightReach    = 260;      // points: its fall-off from the pointer
        double      lightWidth    = 1.6;      // points: the line
        double      lightOuter    = 0;        // points: how far it shines out past the edge (halo)
        // Ambient (mode 5): the wallpaper's colours as lights, a grid of LIGHT_TONE_COLS × LIGHT_TONE_ROWS across the
        // screen from its top left (Atmos samples its wallpaper: core/system/wallpaper/tone.js); none: the light's colour.
        std::array<uint32_t, LIGHT_TONES> lightTones{};
        int         lightToneCount = 0;
        std::string font    = DEFAULT_FONT;
        bool        operator==(const SLook&) const = default;
    };

    /**
     * The bar's colour: the surface at the interface's opacity with a 1.5 %
     * tint of the ink over it, one colour as CSS composites them
     * (linear-gradient(rgba(ink,.015)) over rgba(surface, opacity)); solid
     * with Glass Windows off; with AMOLED the surface solid: black, or the
     * accent mixed in as its Tint gives (11 Nov: "fix amoled so I can change
     * the tint"). Hyprland blurs what's behind it when it isn't solid, as it
     * blurs Atmos's windows.
     */
    constexpr SRGBA barColour(const SLook& look) {
        if (look.black)
            return rgbOf(look.surface, 1);
        const double opacity = look.solid ? 1.0 : std::clamp(look.opacity, 0.0, 1.0);
        const SRGBA  ink     = rgbOf(look.ink);
        const SRGBA  surface = rgbOf(look.surface);
        const double a       = TINT_ALPHA + opacity * (1 - TINT_ALPHA);
        if (a <= 0)
            return {0, 0, 0, 0};
        const auto over = [&](double top, double bottom) { return (top * TINT_ALPHA + bottom * opacity * (1 - TINT_ALPHA)) / a; };
        return {over(ink.r, surface.r), over(ink.g, surface.g), over(ink.b, surface.b), a};
    }

    /** CSS's font-family list as Pango takes it: the same families, comma-separated, without quotes. */
    inline std::string fontFamilies(std::string_view css) {
        std::string out;
        std::string family;
        const auto  flush = [&] {
            const auto start = family.find_first_not_of(' ');
            const auto end   = family.find_last_not_of(' ');
            if (start != std::string::npos) {
                if (!out.empty())
                    out += ',';
                out += family.substr(start, end - start + 1);
            }
            family.clear();
        };
        for (char c : css) {
            if (c == ',')
                flush();
            else if (c != '"' && c != '\'' && (std::isalnum(static_cast<unsigned char>(c)) || c == ' ' || c == '-' || c == '_' || c == '.'))
                family += c;
        }
        flush();
        return out.empty() ? DEFAULT_FONT : out;
    }

    // ── Which windows draw their own bar ──

    /**
     * An X11 window's _MOTIF_WM_HINTS (flags, functions, decorations, …):
     * whether it wants a title bar from the window manager. No hints, or
     * none about decorations: yes. MWM_DECOR_ALL (1) means all but those
     * listed with it; otherwise MWM_DECOR_TITLE (8) says. Electron and CEF
     * apps drawing their own (Spotify's, frameless windows) say 0.
     */
    constexpr bool motifWantsTitle(const uint32_t* hints, size_t count) {
        constexpr uint32_t MWM_HINTS_DECORATIONS = 1 << 1, MWM_DECOR_ALL = 1 << 0, MWM_DECOR_TITLE = 1 << 3;
        if (!hints || count < 3 || !(hints[0] & MWM_HINTS_DECORATIONS))
            return true;
        const uint32_t decorations = hints[2];
        if (decorations & MWM_DECOR_ALL)
            return !(decorations & MWM_DECOR_TITLE);
        return decorations & MWM_DECOR_TITLE;
    }

    /**
     * A Wayland window: what it asked through xdg-decoration (1 client side,
     * 2 server side, 0 nothing yet) or the KDE protocol GTK 3 uses (1 client,
     * 2 server, 0 nothing yet), -1 for a protocol it never used. Hyprland
     * answers "server" to both, so a window that asked its own way still
     * draws its own (Chrome's tabs, Firefox's, GTK's header bars), and one
     * that used neither draws its own (GTK 4, libadwaita). Only one that
     * took the server's gets Atmos's bar (Qt and KDE apps, terminals, mpv).
     */
    constexpr bool waylandWantsBar(int xdgRequested, int kdeRequested) {
        if (xdgRequested >= 0)
            return xdgRequested != 1;
        if (kdeRequested >= 0)
            return kdeRequested != 1;
        return false;
    }

    // ── What the bars say to Atmos and to hyprland.lua ──

    /** A window's address as Hyprland's Lua and hyprctl write it. */
    inline std::string address(uintptr_t window) {
        return std::format("0x{:x}", window);
    }

    /**
     * The Lua for a button (hyprland.lua atmosBars.act): only an address the
     * bars format and one of four fixed words go in, nothing an app chose.
     */
    inline std::optional<std::string> actionLua(uintptr_t window, std::string_view action) {
        if (action != "minimise" && action != "maximise" && action != "close" && action != "fullscreen")
            return std::nullopt;
        return std::format("if atmosBars and atmosBars.act then atmosBars.act('{}', '{}') end", address(window), action);
    }

    /** The Lua for a bar that has just appeared (hyprland.lua atmosBars.shown: kept on the screen). */
    inline std::string shownLua(uintptr_t window) {
        return std::format("if atmosBars and atmosBars.shown then atmosBars.shown('{}') end", address(window));
    }

    /**
     * Atmos's control channel (session-control.cjs): the snap layouts under
     * a window's maximise button, at a point in layout coordinates, and
     * the pointer gone from it.
     */
    inline std::string snapLayoutsLine(uintptr_t window, double x, double y) {
        return std::format("snap-layouts {} {} {}\n", address(window), static_cast<long>(std::lround(x)), static_cast<long>(std::lround(y)));
    }
    inline std::string snapLayoutsLeaveLine(uintptr_t window) {
        return std::format("snap-layouts-leave {}\n", address(window));
    }

    /** A word hyprland.lua may tell Atmos through the bars (hl.atmos.tell): one of atmos-control's, lower case, no spaces, short. */
    inline bool controlWord(std::string_view word) {
        if (word.empty() || word.size() > 48 || word.front() < 'a' || word.front() > 'z')
            return false;
        return std::ranges::all_of(word, [](char c) { return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-'; });
    }

    /** A window's state as hyprland.lua says it (atmosBars.state): its edge round, square, or none. */
    enum class EState : uint8_t {
        WINDOW,
        SNAPPED,
        MAXIMISED,
    };
    inline std::optional<EState> stateOf(std::string_view word) {
        if (word == "window")
            return EState::WINDOW;
        if (word == "snapped")
            return EState::SNAPPED;
        if (word == "maximised")
            return EState::MAXIMISED;
        return std::nullopt;
    }

    /** A title as the bar shows it: one line, no control characters, a sensible length. */
    inline std::string cleanTitle(std::string_view title) {
        std::string out;
        out.reserve(std::min<size_t>(title.size(), 512));
        for (unsigned char c : title) {
            // Cut at a character's start, never inside one (Pango takes UTF-8 only).
            if (out.size() >= 512 && (c & 0xc0) != 0x80)
                break;
            out += c < 0x20 || c == 0x7f ? ' ' : static_cast<char>(c);
        }
        return out;
    }
}
