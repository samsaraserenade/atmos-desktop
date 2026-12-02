-- A throwaway Atmos compositor nested in the session (a window on the desktop), to try a build of it before it reaches
-- a login (11 Nov 2026: a hook that passed every check crashed the real login; here it crashed at once, and was fixed
-- here). Close to the real session: 2560×1440 at 1.25, see-through windows so blur is drawn, Atmos's look with Liquid
-- glass and Edge light on (its bars built in: hl.atmos).
hl.monitor({ output = "", mode = "2560x1440", position = "auto", scale = 1.25 })
hl.config({
    general    = { border_size = 1, gaps_in = 0, gaps_out = 0 },
    decoration = { rounding = 10, active_opacity = 0.85, inactive_opacity = 0.85, blur = { enabled = true, size = 8, passes = 2 } },
    input      = { follow_mouse = 2 },
})
pcall(function() hl.atmos.style({ ink = 0xffffff, surface = 0x161618, opacity = 0.6, solid = false, black = false, liquid = true, light = true }) end)
-- Helpers for `hyprctl eval` (Atmos's own Lua, hyprland.lua, isn't loaded: it would reach the real session's D-Bus).
function tryWindows()
    local list = {}
    for _, w in ipairs(hl.get_windows()) do
        if w.floating then list[#list + 1] = w.address end
    end
    return list
end
function tryZoom(steps) return hl.atmos.zoom(steps, table.unpack(tryWindows())) end
function tryFit() return hl.atmos.fit(table.unpack(tryWindows())) end
function tryHome() return hl.atmos.home() end
function tryGrab() return hl.atmos.follow(table.unpack(tryWindows())) end
function tryKeep(address) return hl.atmos.keep_under(address) end
function tryOrder()
    local out = {}
    for _, w in ipairs(hl.get_windows()) do out[#out + 1] = w.title end
    return table.concat(out, " < ")
end
hl.bind("SUPER + mouse_down", function() tryZoom(1) end)
hl.bind("SUPER + mouse_up", function() tryZoom(-1) end)
-- The canvas's controls as the session has them (hyprland.lua atmosCanvas), on ALT here: the session's own Super binds
-- take Super before a nested Hyprland sees it.
hl.bind("ALT + mouse_down", function() tryZoom(1) end)
hl.bind("ALT + mouse_up", function() tryZoom(-1) end)
hl.bind("ALT + mouse:272", function() tryGrab() end)
hl.bind("ALT + A", function() tryFit() end)
hl.bind("ALT + 0", function() tryHome() end)
hl.bind("ALT + minus", function() tryZoom(1) end)
hl.bind("ALT + equal", function() tryZoom(-1) end)
