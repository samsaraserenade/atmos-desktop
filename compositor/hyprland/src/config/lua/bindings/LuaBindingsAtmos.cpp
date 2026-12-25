// hl.atmos: Atmos's window bars, their glass, the edge light, the desktop canvas and its zoom (src/atmos), as
// hyprland.lua and Atmos (hypr.cjs, through hyprctl eval) say what they should do. Each takes and answers what it did
// as hl.plugin.atmos_bars while the bars were the atmos-bars plugin (until 17 Nov 2026), from the config's first pass
// on: before the bars start, what they can use later is kept (src/atmos/atmos.hpp).
#include "LuaBindingsInternal.hpp"

#include "../../../atmos/atmos.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <string>
#include <vector>

using namespace Config;
using namespace Config::Lua;
using namespace Config::Lua::Bindings;

/** The arguments from `from` on that are strings (any other left out). */
static std::vector<std::string> stringArgs(lua_State* L, int from) {
    std::vector<std::string> out;
    for (int i = from; i <= lua_gettop(L); ++i) {
        if (lua_type(L, i) == LUA_TSTRING)
            out.emplace_back(lua_tostring(L, i));
    }
    return out;
}

static int pushBool(lua_State* L, bool value) {
    lua_pushboolean(L, value ? 1 : 0);
    return 1;
}

// style{ ink = 0xRRGGBB, surface = 0xRRGGBB, opacity = 0–1, solid, black, light, still = bool, font = "…",
//        light_mode = 0–5, light_colour = 0xRRGGBB, light_strength, light_reach, light_width, light_outer = number,
//        light_tones = { 24 × 0xRRGGBB } or {} }: Atmos's look (hypr.cjs barStyle). Each field taken only within its
// bounds; one left out, or out of them, stays as it was.
static int hlAtmosStyle(lua_State* L) {
    auto now = AtmosBars::lookNow();
    if (!now || !lua_istable(L, 1))
        return pushBool(L, false);
    AtmosBars::SLook look   = *now;
    const auto       colour = [L](const char* key, uint32_t& out) {
        if (lua_getfield(L, 1, key) == LUA_TNUMBER && lua_isinteger(L, -1)) {
            const auto value = lua_tointeger(L, -1);
            if (value >= 0 && value <= 0xffffff)
                out = static_cast<uint32_t>(value);
        }
        lua_pop(L, 1);
    };
    const auto flag = [L](const char* key, bool& out) {
        if (lua_getfield(L, 1, key) == LUA_TBOOLEAN)
            out = lua_toboolean(L, -1);
        lua_pop(L, 1);
    };
    const auto number = [L](const char* key, double low, double high, double& out) {
        if (lua_getfield(L, 1, key) == LUA_TNUMBER) {
            const auto value = lua_tonumber(L, -1);
            if (std::isfinite(value) && value >= low && value <= high)
                out = value;
        }
        lua_pop(L, 1);
    };
    colour("ink", look.ink);
    colour("surface", look.surface);
    if (lua_getfield(L, 1, "opacity") == LUA_TNUMBER) {
        const auto value = lua_tonumber(L, -1);
        if (value >= 0 && value <= 1)
            look.opacity = value;
    }
    lua_pop(L, 1);
    flag("solid", look.solid);
    flag("black", look.black);
    flag("light", look.light);
    flag("still", look.still);
    // Edge light's style (hypr.cjs barStyle keeps to the same bounds).
    double mode = look.lightMode;
    number("light_mode", 0, 5, mode);
    look.lightMode = static_cast<int>(mode);
    colour("light_colour", look.lightColour);
    number("light_strength", 0.1, 4, look.lightStrength);
    number("light_reach", 20, 1000, look.lightReach);
    number("light_width", 0.5, 8, look.lightWidth);
    number("light_outer", 0, 64, look.lightOuter);
    // Ambient's colours: a list of exactly LIGHT_TONES of them, or an empty one (none); anything else leaves them as they were.
    if (lua_getfield(L, 1, "light_tones") == LUA_TTABLE) {
        const auto count = static_cast<int>(lua_rawlen(L, -1));
        if (count == 0)
            look.lightToneCount = 0;
        else if (count == AtmosBars::LIGHT_TONES) {
            std::array<uint32_t, AtmosBars::LIGHT_TONES> tones{};
            bool                                         ok = true;
            for (int i = 0; i < AtmosBars::LIGHT_TONES && ok; ++i) {
                if (lua_rawgeti(L, -1, i + 1) == LUA_TNUMBER && lua_isinteger(L, -1) && lua_tointeger(L, -1) >= 0 && lua_tointeger(L, -1) <= 0xffffff)
                    tones[i] = static_cast<uint32_t>(lua_tointeger(L, -1));
                else
                    ok = false;
                lua_pop(L, 1);
            }
            if (ok) {
                look.lightTones     = tones;
                look.lightToneCount = AtmosBars::LIGHT_TONES;
            }
        }
    }
    lua_pop(L, 1);
    if (lua_getfield(L, 1, "font") == LUA_TSTRING) {
        size_t      length = 0;
        const char* text   = lua_tolstring(L, -1, &length);
        if (text && length <= 400)
            look.font = AtmosBars::fontFamilies({text, length});
    }
    lua_pop(L, 1);
    return pushBool(L, AtmosBars::style(look));
}

// state(address, "window" | "snapped" | "maximised"): true once its bar has it.
static int hlAtmosState(lua_State* L) {
    const char* address = lua_tostring(L, 1);
    const char* word    = lua_tostring(L, 2);
    return pushBool(L, address && word && AtmosBars::state(address, word));
}

// height(address): the bar's height in points while it's there, else 0.
static int hlAtmosHeight(lua_State* L) {
    const char* address = lua_tostring(L, 1);
    lua_pushinteger(L, address ? static_cast<lua_Integer>(AtmosBars::height(address)) : 0);
    return 1;
}

// tell(word): true once written to Atmos; false and hyprland.lua runs atmos-control instead.
static int hlAtmosTell(lua_State* L) {
    const char* word = lua_tostring(L, 1);
    return pushBool(L, word && AtmosBars::tell(word));
}

// follow(address, …): at most 64.
static int hlAtmosFollow(lua_State* L) {
    if (lua_gettop(L) > 64)
        return pushBool(L, false);
    return pushBool(L, AtmosBars::follow(stringArgs(L, 1)));
}

// preview(x, y, width, height, radius): in layout points, true while a window is being dragged; preview(): away.
static int hlAtmosPreview(lua_State* L) {
    if (lua_gettop(L) == 0)
        return pushBool(L, AtmosBars::previewAway());
    double is[5];
    for (int i = 0; i < 5; ++i) {
        is[i] = lua_isnumber(L, i + 1) ? lua_tonumber(L, i + 1) : NAN;
        if (!std::isfinite(is[i]) || std::abs(is[i]) > 65535)
            return pushBool(L, false);
    }
    return pushBool(L, AtmosBars::preview(is[0], is[1], is[2], is[3], std::clamp(is[4], 0.0, 100.0)));
}

// launcher(width, height): in points, 0, 0 while it is closed.
static int hlAtmosLauncher(lua_State* L) {
    if (!lua_isnumber(L, 1) || !lua_isnumber(L, 2))
        return pushBool(L, false);
    return pushBool(L, AtmosBars::launcher(lua_tonumber(L, 1), lua_tonumber(L, 2)));
}

// keep_under(address | ""): true when it is a window now.
static int hlAtmosKeepUnder(lua_State* L) {
    const char* address = lua_tostring(L, 1);
    return pushBool(L, AtmosBars::keepUnder(address ? address : ""));
}

// zoom(steps, address, …): at most 64 windows.
static int hlAtmosZoom(lua_State* L) {
    const int count = lua_gettop(L);
    if (count < 1 || count > 65 || !lua_isnumber(L, 1))
        return pushBool(L, false);
    return pushBool(L, AtmosBars::zoom(lua_tonumber(L, 1), stringArgs(L, 2)));
}

// lines(step): the step of the window grid in points, 0 with it off.
static int hlAtmosLines(lua_State* L) {
    if (!lua_isnumber(L, 1))
        return pushBool(L, false);
    AtmosBars::lines(lua_tonumber(L, 1));
    return pushBool(L, true);
}

// fit(address, …): at most 64.
static int hlAtmosFit(lua_State* L) {
    if (lua_gettop(L) > 64)
        return pushBool(L, false);
    return pushBool(L, AtmosBars::fit(stringArgs(L, 1)));
}

// home(): false when it is not zoomed out.
static int hlAtmosHome(lua_State* L) {
    return pushBool(L, AtmosBars::home());
}

void Internal::registerAtmosBindings(lua_State* L) {
    // hl.atmos: a table, so hyprland.lua can still ask if hl.atmos (this is the compositor of Atmos itself).
    // No apostrophes in this function: meta/generateLuaStubs.py reads one as a character literal.
    lua_newtable(L);
    Internal::setFn(L, "style", hlAtmosStyle);
    Internal::setFn(L, "state", hlAtmosState);
    Internal::setFn(L, "height", hlAtmosHeight);
    Internal::setFn(L, "tell", hlAtmosTell);
    Internal::setFn(L, "follow", hlAtmosFollow);
    Internal::setFn(L, "preview", hlAtmosPreview);
    Internal::setFn(L, "launcher", hlAtmosLauncher);
    Internal::setFn(L, "keep_under", hlAtmosKeepUnder);
    Internal::setFn(L, "zoom", hlAtmosZoom);
    Internal::setFn(L, "lines", hlAtmosLines);
    Internal::setFn(L, "fit", hlAtmosFit);
    Internal::setFn(L, "home", hlAtmosHome);
    lua_setfield(L, -2, "atmos");
}
