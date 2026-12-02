// The bar's measurements, colour and decisions (src/look.hpp) against Atmos's own title bar.
#include "check.hpp"
#include "../hyprland/src/atmos/look.hpp"

using namespace AtmosBars;

static bool near(double a, double b, double by = 1e-9) {
    return std::abs(a - b) <= by;
}

TEST("Atmos's title bar, in points: 38 tall, 12 in, a 16 icon and 9 to the title, 46-wide buttons") {
    CHECK(BAR_HEIGHT == 38);
    CHECK(PAD_LEFT + ICON + GAP == 37);
    CHECK(BUTTON_WIDTH == 46 && BUTTONS == 3);
    CHECK(near(FONT_PX, 12.16));
    CHECK(titleWidth(800) == 800 - 138 - 37);
    CHECK(titleWidth(100) == 0);
}

TEST("where a point is: the buttons at the right, the full height; the title elsewhere") {
    const double w = 800;
    CHECK(partAt(799, 20, w, true) == EPart::CLOSE);
    CHECK(partAt(800 - 46, 37, w, true) == EPart::CLOSE);
    CHECK(partAt(800 - 47, 20, w, true) == EPart::MAXIMISE);
    CHECK(partAt(800 - 92, 20, w, true) == EPart::MAXIMISE);
    CHECK(partAt(800 - 93, 20, w, true) == EPart::MINIMISE);
    CHECK(partAt(800 - 138, 20, w, true) == EPart::MINIMISE);
    CHECK(partAt(800 - 139, 20, w, true) == EPart::TITLE);
    CHECK(partAt(5, 20, w, true) == EPart::TITLE);
    CHECK(partAt(-1, 20, w, true) == EPart::NONE);
    CHECK(partAt(10, 38, w, true) == EPart::NONE);
    CHECK(partAt(800, 10, w, true) == EPart::NONE);
}

TEST("the top edge resizes (its corners near the ends), only when it can") {
    const double w = 800;
    CHECK(partAt(400, 0, w, true) == EPart::RESIZE_TOP);
    CHECK(partAt(400, 4.9, w, true) == EPart::RESIZE_TOP);
    CHECK(partAt(400, 5, w, true) == EPart::TITLE);
    CHECK(partAt(3, 1, w, true) == EPart::RESIZE_TOP_LEFT);
    CHECK(partAt(795, 1, w, true) == EPart::RESIZE_TOP_RIGHT);
    CHECK(partAt(780, 1, w, true) == EPart::RESIZE_TOP_RIGHT);
    CHECK(partAt(779, 1, w, true) == EPart::RESIZE_TOP);
    // Maximised, or edges off near the shell: the buttons and title reach the top.
    CHECK(partAt(795, 1, w, false) == EPart::CLOSE);
    CHECK(partAt(400, 1, w, false) == EPart::TITLE);
}

TEST("a bar too narrow for its buttons keeps those that fit, close first") {
    // 100 wide: close 54–100, maximise 8–54, no room for minimise.
    CHECK(partAt(5, 20, 100, false) == EPart::TITLE);
    CHECK(partAt(60, 20, 100, false) == EPart::CLOSE);
    CHECK(partAt(10, 20, 100, false) == EPart::MAXIMISE);
    // 50 wide: close 4–50.
    CHECK(partAt(2, 20, 50, false) == EPart::TITLE);
    CHECK(partAt(10, 20, 50, false) == EPart::CLOSE);
}

TEST("the colour: the surface at the opacity with 1.5 % of the ink over it, as CSS composites them") {
    const SLook dark;
    const auto  c = barColour(dark);
    // rgba(255,255,255,.015) over rgba(22,22,24,.88)
    const double a = .015 + .88 * .985;
    CHECK(near(c.a, a));
    CHECK(near(c.r, (1.0 * .015 + 22 / 255.0 * .88 * .985) / a));
    CHECK(near(c.b, (1.0 * .015 + 24 / 255.0 * .88 * .985) / a));
    SLook solid = dark;
    solid.solid = true;
    CHECK(near(barColour(solid).a, 1));
    CHECK(near(barColour(solid).r, 1.0 * .015 + 22 / 255.0 * .985));
    // AMOLED: the surface solid (black as AMOLED gives it; tinted, the accent in it), no ink over it, no glass.
    SLook black = dark;
    black.black   = true;
    black.surface = 0x000000;
    CHECK((barColour(black) == SRGBA{0, 0, 0, 1}));
    black.surface = 0x1a1030;
    CHECK(near(barColour(black).a, 1));
    CHECK(near(barColour(black).r, 0x1a / 255.0) && near(barColour(black).b, 0x30 / 255.0));
    SLook light;
    light.ink     = 0x000000;
    light.surface = 0xf3f3f3;
    light.opacity = .7;
    CHECK(barColour(light).r < 243 / 255.0 && barColour(light).r > .9);
    SLook clear = dark;
    clear.opacity = 0;
    CHECK(near(barColour(clear).a, .015) && near(barColour(clear).r, 1));
}

TEST("CSS font lists become Pango's: quotes gone, nothing odd let through") {
    CHECK(fontFamilies("'Segoe UI',Roboto,Helvetica,sans-serif") == "Segoe UI,Roboto,Helvetica,sans-serif");
    CHECK(fontFamilies("\"Inter Variable\", system-ui") == "Inter Variable,system-ui");
    CHECK(fontFamilies("") == DEFAULT_FONT);
    CHECK(fontFamilies(",,") == DEFAULT_FONT);
    CHECK(fontFamilies("Sans; Bold 40") == "Sans Bold 40");
}

TEST("X11: a title bar unless the window's Motif hints say no title") {
    CHECK(motifWantsTitle(nullptr, 0));
    const uint32_t none[] = {2, 0, 0, 0, 0};
    CHECK(!motifWantsTitle(none, 5));
    const uint32_t allTitle[] = {2, 0, 1, 0, 0};
    CHECK(motifWantsTitle(allTitle, 5));
    const uint32_t allButTitle[] = {2, 0, 1 | 8, 0, 0};
    CHECK(!motifWantsTitle(allButTitle, 5));
    const uint32_t borderOnly[] = {2, 0, 2, 0, 0};
    CHECK(!motifWantsTitle(borderOnly, 5));
    const uint32_t titleOnly[] = {2, 0, 8, 0, 0};
    CHECK(motifWantsTitle(titleOnly, 5));
    const uint32_t functionsOnly[] = {1, 4, 0, 0, 0};
    CHECK(motifWantsTitle(functionsOnly, 5));
    CHECK(motifWantsTitle(none, 2));
}

TEST("Wayland: Atmos's bar only for a window that took the server's decorations") {
    CHECK(waylandWantsBar(2, -1));
    CHECK(waylandWantsBar(0, -1));
    CHECK(!waylandWantsBar(1, -1));
    CHECK(waylandWantsBar(-1, 2));
    CHECK(waylandWantsBar(-1, 0));
    CHECK(!waylandWantsBar(-1, 1));
    CHECK(!waylandWantsBar(-1, -1));
    CHECK(waylandWantsBar(2, 1));
}

TEST("what goes to Lua and to Atmos: an address and fixed words only") {
    CHECK(address(0x55aa10) == "0x55aa10");
    CHECK(actionLua(0x1f, "minimise") == "if atmosBars and atmosBars.act then atmosBars.act('0x1f', 'minimise') end");
    CHECK(actionLua(0x1f, "close").has_value());
    CHECK(actionLua(0x1f, "maximise").has_value());
    CHECK(actionLua(0x1f, "fullscreen").has_value());
    CHECK(!actionLua(0x1f, "close') os.execute('x").has_value());
    CHECK(!actionLua(0x1f, "").has_value());
    CHECK(shownLua(0xab) == "if atmosBars and atmosBars.shown then atmosBars.shown('0xab') end");
    CHECK(snapLayoutsLine(0x2a, 1203.4, 37.6) == "snap-layouts 0x2a 1203 38\n");
    CHECK(snapLayoutsLine(0x2a, -10.6, 0) == "snap-layouts 0x2a -11 0\n");
    CHECK(snapLayoutsLeaveLine(0x2a) == "snap-layouts-leave 0x2a\n");
    CHECK(stateOf("maximised") == EState::MAXIMISED);
    CHECK(stateOf("snapped") == EState::SNAPPED);
    CHECK(stateOf("window") == EState::WINDOW);
    CHECK(!stateOf("full").has_value());
}

TEST("words Lua tells Atmos through the plugin: atmos-control's kind only") {
    for (const char* word : {"switcher-next", "taskview", "taskview-close", "launcher", "snap-preview-top-left", "snap-preview-none"})
        CHECK(controlWord(word));
    for (const char* word : {"", "Switcher", "-next", "open-folder /etc", "a\nb", "snap preview", "x;y", "\xc3\xa9",
                             "a-very-long-word-that-is-longer-than-forty-eight-chars"})
        CHECK(!controlWord(word));
}

TEST("titles: one line, no control characters, cut at a character") {
    CHECK(cleanTitle("a\nb\tc") == "a b c");
    std::string longTitle(600, 'x');
    CHECK(cleanTitle(longTitle).size() == 512);
    std::string accents;
    for (int i = 0; i < 300; ++i)
        accents += "é"; // two bytes each
    const auto cut = cleanTitle(accents);
    CHECK(cut.size() == 512);
    CHECK((static_cast<unsigned char>(cut.back()) & 0xc0) == 0x80);
    CHECK((static_cast<unsigned char>(cut[cut.size() - 2]) & 0xc0) == 0xc0);
}

int main() {
    return runTests();
}
