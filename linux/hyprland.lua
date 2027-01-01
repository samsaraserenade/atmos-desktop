-- Atmos's compositor's config (/usr/share/atmos/hyprland.lua; the compositor
-- is Hyprland forked at 0.57.2, compositor/): one fullscreen Atmos, nothing
-- of Hyprland's own to see. No gaps, borders, rounding (but every window's
-- corners as Atmos says: atmosCorners), animations, bar or wallpaper;
-- Atmos's keys left to Atmos.
-- Every window floats (the fork has no tiling) and is resized from its
-- edges, as on Windows; Steam is an app like any other; its games have workspace 3.
-- Installed by the atmos-desktop package (linux/PKGBUILD); started by atmos-session.
-- Hyprland's Lua config. Check it with the fork's own binary:
-- `compositor/build/prefix/bin/Hyprland --verify-config -c hyprland.lua`.

-- Which hyprland.lua this login runs, for Atmos to check as it starts
-- (hyprland-lua-check.cjs). Hyprland reads this file once, at login: an
-- update installed since (dev-install.sh, install.sh) puts a new Atmos beside
-- the old rules until you log out, and the two can disagree (8 October: the
-- sidebar dead). So this config says what it is: the contract it keeps with
-- Atmos (bumped with hypr.cjs's HYPRLAND_LUA_CONTRACT whenever what either
-- side expects of the other changes) and a checksum of its own text (32-bit
-- FNV-1a) with its path. Atmos compares them with its own and with the file
-- now at that path; any difference, and it keeps to its one window and says
-- "log out to finish updating".
-- (atmosLua is a global so Atmos's `hyprctl eval` and linux/tests/hyprland.test.cjs can read it.)
atmosLua = { contract = 17 }
do
    local info = debug and debug.getinfo and debug.getinfo(1, "S")
    local path = info and type(info.source) == "string" and info.source:match("^@(/.+%.lua)$")
    local file = path and io.open(path, "rb")
    if file then
        local text = file:read("a") or ""
        file:close()
        local sum = 2166136261
        for i = 1, #text do sum = ((sum ~ text:byte(i)) * 16777619) & 0xffffffff end
        atmosLua.path, atmosLua.sum = path, sum
    end
end

-- What Settings → Display saved, in display.conf in Atmos's folder, read as
-- text and never run: "scale 1.25", "taskbar-autohide 1", "cursor-theme
-- Adwaita", "cursor-size 24" (one a line; Settings → Appearance → Cursor
-- the last two).
-- (displayConf is a global so linux/tests/hyprland.test.cjs can check it.)
-- Any size Settings offers or you pick, 16 to 128 (display-scale.cjs CURSOR_MIN, CURSOR_MAX).
local CURSOR_MIN, CURSOR_MAX = 16, 128
function displayConf()
    local saved = { scale = 1, autohide = false, windowGrid = 64 }
    local config = os.getenv("XDG_CONFIG_HOME") or ((os.getenv("HOME") or "") .. "/.config")
    local file = io.open(config .. "/atmos/display.conf", "r")
    if not file then return saved end
    local text = file:read("*a") or ""
    file:close()
    for line in text:gmatch("[^\n]+") do
        local scale = tonumber(line:match("^%s*scale%s+(%d+%.?%d*)%s*$"))
        if scale and scale >= 1 and scale <= 3 then saved.scale = scale end
        if line:match("^%s*taskbar%-autohide%s+1%s*$") then saved.autohide = true end
        -- The main screen, by its connector's name (Settings → Devices → Monitor, with several).
        local screen = line:match("^%s*main%-screen%s+([%w%-]+)%s*$")
        if screen and #screen <= 32 then saved.mainScreen = screen end
        -- The window grid (Settings → Desktop → Windows): its points, display-scale.cjs WINDOW_GRIDS;
        -- 64 until you choose, and off is "window-grid-last", with no "window-grid".
        local grid = tonumber(line:match("^%s*window%-grid%s+(%d+)%s*$"))
        if grid == 16 or grid == 32 or grid == 64 or grid == 128 then saved.windowGrid = grid end
        if line:match("^%s*window%-grid%-last%s+%d+%s*$") then saved.windowGrid = 0 end
        -- A folder's name (display-scale.cjs CURSOR_THEME_NAME: the same pattern), no path.
        local theme = line:match("^%s*cursor%-theme%s+([%w][%w%._%+ %-]*)$")
        if theme then theme = theme:gsub("%s+$", "") end
        if theme and #theme <= 64 then saved.cursorTheme = theme end
        local size = tonumber(line:match("^%s*cursor%-size%s+(%d+)%s*$"))
        if size and size >= CURSOR_MIN and size <= CURSOR_MAX then saved.cursorSize = size end
        -- The mouse (Settings → Devices, mouse-settings.cjs): its ranges display-scale.cjs's.
        local speed = tonumber(line:match("^%s*mouse%-speed%s+(%d+)%s*$"))
        if speed and speed >= 25 and speed <= 200 then saved.mouseSpeed = speed end
        local wheel = tonumber(line:match("^%s*mouse%-scroll%s+(%d+)%s*$"))
        if wheel and wheel >= 25 and wheel <= 300 then saved.mouseScroll = wheel end
        if line:match("^%s*mouse%-accel%s+1%s*$") then saved.mouseAccel = true end
        if line:match("^%s*mouse%-natural%s+1%s*$") then saved.mouseNatural = true end
        if line:match("^%s*mouse%-left%-handed%s+1%s*$") then saved.mouseLeftHanded = true end
        if line:match("^%s*touchpad%-natural%s+1%s*$") then saved.touchpadNatural = true end
        if line:match("^%s*touchpad%-tap%s+0%s*$") then saved.touchpadTap = false end
    end
    return saved
end
local DISPLAY = displayConf()

-- The pointer: one XCursor theme and size for everything in the session.
-- Hyprland reads XCURSOR_THEME / XCURSOR_SIZE as it starts (its cursor is
-- made after the config is read, so no `hyprctl setcursor` is needed), and
-- everything it starts inherits them: atmos-run and Atmos (Electron), the
-- apps Atmos starts (Steam), XWayland's. The third argument hands them to
-- D-Bus and systemd too, for the portals' GTK dialogs. GTK apps also read
-- gsettings, which Settings → Appearance → Cursor sets with the rest.
-- The theme Settings saved, at its size (24 unless it saved another: 24
-- points is 30 real pixels at 125%, about the size of Windows' arrow at
-- 125%); only a theme that's there (yours, ~/.icons, or the system's), else
-- XCursor's default.
-- (cursorTheme is a global so linux/tests/hyprland.test.cjs can check it.)
function cursorTheme(saved)
    local home = os.getenv("HOME") or ""
    local data = os.getenv("XDG_DATA_HOME") or (home .. "/.local/share")
    -- None saved: BreezeX-Dark, which the package carries (2 Dec 2026); "default" saved: XCursor's own.
    local theme = saved.cursorTheme or "BreezeX-Dark"
    for _, dir in ipairs({ data .. "/icons", home .. "/.icons", "/usr/share/icons" }) do
        local found = io.open(dir .. "/" .. theme .. "/cursors/left_ptr", "r")
        if found then
            found:close()
            return theme, tostring(saved.cursorSize or 24)
        end
    end
    return nil, tostring(saved.cursorSize or 24)
end
local CURSOR_THEME, CURSOR_SIZE = cursorTheme(DISPLAY)
if CURSOR_THEME then hl.env("XCURSOR_THEME", CURSOR_THEME, true) end
hl.env("XCURSOR_SIZE", CURSOR_SIZE, true)

-- The keyboard layout atmos-session chose (Settings → Devices's,
-- else the system's: the installer's or `localectl`'s; else us), as
-- xkbcommon's own XKB_DEFAULT_* variables. Checked again here: only XKB's
-- characters, up to four layouts. Settings changes it while you're logged
-- in through hyprctl eval (keyboard-layout.cjs).
-- (A global so linux/tests/hyprland.test.cjs can check it.)
function keyboardLayout(getenv)
    getenv = getenv or os.getenv
    local function list(text, item, most)
        local count = 0
        for part in (text .. ","):gmatch("([^,]*),") do
            count = count + 1
            if count > most or not part:match(item) then return nil end
        end
        return text
    end
    local layout = list(getenv("XKB_DEFAULT_LAYOUT") or "", "^[%l%d_]+$", 4)
    if not layout or #layout > 64 then return { layout = "us", variant = "", options = "" } end
    local variant = list(getenv("XKB_DEFAULT_VARIANT") or "", "^[%w_%-]*$", 4) or ""
    local options = getenv("XKB_DEFAULT_OPTIONS") or ""
    if #options > 256 or not list(options, "^[%w_:%+%-]+$", 64) then options = "" end
    return { layout = layout, variant = variant, options = options }
end
local KEYBOARD = keyboardLayout()

-- The mouse at any scale as on Windows: one count, one of the screen's own
-- pixels. Hyprland moves the pointer in layout pixels (Scale × real ones),
-- and libinput's flat profile multiplies each count by 1 + sensitivity
-- (filter-flat.c: factor = 1 + speed), so the sensitivity is 1/scale - 1:
-- 0 at 100%, -0.2 at 125%, -1/3 at 150%, -0.5 at 200%. Settings → Display
-- sends the same with each new scale (display-scale.cjs pointerLua).
-- (A global so linux/tests/hyprland.test.cjs can check it.)
-- At `speed` % of that (Settings → Devices; 100 unless saved): hypr.cjs sensitivity.
function pointerSensitivity(scale, speed)
    return math.max(-1, math.min(1, (speed or 100) / 100 / scale - 1))
end

-- Atmos's taskbar (54 points along the bottom, in Atmos's window): native
-- windows keep off it. Atmos's own window is fullscreen and ignores this.
-- With auto-hide on, nothing is kept.
local TASKBAR_HEIGHT = 54

-- Every screen at its preferred mode, until Atmos knows which is the main one (atmosScreens, below): one screen is.
hl.monitor({
    output   = "",
    mode     = "preferred",
    position = "auto",
    scale    = DISPLAY.scale,
    reserved_area = { bottom = DISPLAY.autohide and 0 or TASKBAR_HEIGHT },
})

-- Several screens. One is the main one: the taskbar, the launcher, the desktop's panels and games are there. It's
-- always at 0,0, the others around it, so nothing else here or in Atmos needs to know where it is. The main one:
-- the one chosen in Settings, else the one your own config puts at 0x0, else the first there was, also once it's been
-- off and on again; never the one with the pointer. While it's off, another stands in.
-- The saved scale and the taskbar's space are the main one's. The others get the compositor's own scale for them.
-- What your own config (atmos-local.lua) says of a screen stands, its place counted from the main one.
-- (atmosScreens is a global so Atmos's `hyprctl eval` and linux/tests/hyprland.test.cjs can reach it.)
atmosScreens = { scale = DISPLAY.scale, autohide = DISPLAY.autohide, chosen = DISPLAY.mainScreen,
    main = nil, first = nil, own = {}, told = {}, shown = {}, strays = {}, sizes = {}, count = 0 }
function atmosScreens.list()
    local list = {}
    local found, monitors = pcall(function() return hl.get_monitors() end)
    for _, monitor in ipairs(found and monitors or {}) do
        if monitor.name and monitor.name ~= "FALLBACK" and not monitor.is_mirror then list[#list + 1] = monitor end
    end
    return list
end
-- The main screen, or nil before there's one.
function atmosScreens.now()
    for _, monitor in ipairs(atmosScreens.main and atmosScreens.list() or {}) do
        if monitor.name == atmosScreens.main then return monitor end
    end
    local found, monitor = pcall(function() return hl.get_active_monitor() end)
    return found and monitor or nil
end
-- A window onto the main screen, whichever it opened on: it stays with its screen wherever it's moved to. Whether it had to be.
-- (A pinned one's workspace is the one shown there: `shown`, its id, when it's known.)
function atmosScreens.bring(window, shown)
    local on = window.monitor
    if atmosScreens.main == nil or atmosScreens.count < 2 then return false end
    if on ~= nil and on.name == atmosScreens.main and not (shown and window.pinned and window.workspace and window.workspace.id ~= shown) then return false end
    local place = window.at
    hl.dispatch(hl.dsp.window.move({ monitor = atmosScreens.main, follow = false, window = window }))
    -- The same place still: the compositor moves it as far as the screens are apart.
    if type(place) == "table" and place.x and place.y then hl.dispatch(hl.dsp.window.move({ x = place.x, y = place.y, window = window })) end
    return true
end
-- One of Atmos's own onto the screen it's kept on: another's taskbar and wallpaper, the launcher or a flyout opened there.
function atmosScreens.named(name)
    if name == nil or name == atmosScreens.main or atmosScreens.count < 2 then return nil end
    for _, monitor in ipairs(atmosScreens.list()) do if monitor.name == name then return monitor end end
end
local function ontoScreen(window, monitor)
    local shows, on = monitor.active_workspace, window.workspace
    if window.monitor and window.monitor.name == monitor.name and (shows == nil or on == nil or on.id == shows.id) then return false end
    hl.dispatch(hl.dsp.window.move({ monitor = monitor.name, follow = false, window = window }))
    return true
end
local function holds(monitor, x, y)
    return x >= monitor.x and y >= monitor.y and x < monitor.x + monitor.width / monitor.scale and y < monitor.y + monitor.height / monitor.scale
end
-- Another screen than the main one, with the place (x, y) on it, or nil.
function atmosScreens.at(x, y)
    if atmosScreens.count < 2 then return nil end
    for _, monitor in ipairs(atmosScreens.list()) do
        if monitor.name ~= atmosScreens.main and holds(monitor, x, y) then return monitor end
    end
    return nil
end
-- Whether another screen than the one at `screen`'s corner has the place (x, y).
function atmosScreens.beyond(screen, x, y)
    for _, monitor in ipairs(atmosScreens.list()) do
        if not (monitor.x == screen.x and monitor.y == screen.y) and holds(monitor, x, y) then return true end
    end
    return false
end
-- The workspace the main screen shows.
function atmosScreens.workspace()
    local monitor = atmosScreens.main and atmosScreens.now()
    local workspace = monitor and monitor.active_workspace
    if workspace then return workspace end
    return hl.get_active_workspace()
end
-- What your own config says of a screen: for all of them, then for it by name or "desc:".
local function ownRule(monitor)
    local rule = {}
    for _, all in ipairs({ true, false }) do
        for output, spec in pairs(atmosScreens.own) do
            local described = output:match("^desc:%s*(.-)%s*$")
            local its = output == monitor.name
                or (described ~= nil and described ~= "" and tostring(monitor.description or ""):sub(1, #described) == described)
            if (all and output == "") or (not all and its) then
                for key, value in pairs(spec) do rule[key] = value end
            end
        end
    end
    return rule
end
local function placeOf(rule)
    local x, y = tostring(rule.position or ""):match("^(%-?%d+)x(%-?%d+)$")
    if x then return tonumber(x), tonumber(y) end
end
local function pickMain(list)
    local function named(name)
        for _, monitor in ipairs(list) do if monitor.name == name then return monitor end end
    end
    local chosen = atmosScreens.chosen and named(atmosScreens.chosen)
    if chosen then return chosen end
    for _, monitor in ipairs(list) do
        local x, y = placeOf(ownRule(monitor))
        if x == 0 and y == 0 then return monitor end
    end
    local first = atmosScreens.first and named(atmosScreens.first)
    if first then return first end
    for _, monitor in ipairs(list) do if monitor.x == 0 and monitor.y == 0 then return monitor end end
    return list[1]
end
local function sayScreen(monitor, main, mainX, mainY)
    local own, isMain = ownRule(monitor), monitor.name == main.name
    local rule = { output = monitor.name, mode = "preferred", position = "auto", scale = isMain and atmosScreens.scale or "auto" }
    for key, value in pairs(own) do rule[key] = value end
    if isMain then
        rule.position = "0x0"
        if atmosScreens.rescaled then rule.scale = atmosScreens.scale end
        rule.reserved, rule.reserved_area = nil, { bottom = atmosScreens.autohide and 0 or TASKBAR_HEIGHT }
    else
        local x, y = placeOf(own)
        if x then rule.position = string.format("%dx%d", x - mainX, y - mainY) end
        -- Its own taskbar's space too.
        if not rule.reserved then rule.reserved_area = rule.reserved_area or { bottom = atmosScreens.autohide and 0 or TASKBAR_HEIGHT } end
    end
    -- Only a change is said.
    local said = {}
    for key, value in pairs(rule) do
        said[#said + 1] = key .. "=" .. (type(value) == "table" and tostring(value.bottom) or tostring(value))
    end
    table.sort(said)
    said = table.concat(said, " ")
    if atmosScreens.told[monitor.name] == said then return end
    atmosScreens.told[monitor.name] = said
    hl.monitor(rule)
end
-- The canvas (workspace 1) on the main screen, shown there, what it showed instead on the screen the canvas was on.
local function canvasOnMain(main)
    local shows = main.active_workspace and main.active_workspace.id
    if shows == 1 or shows == 3 then return end
    local from
    for _, monitor in ipairs(atmosScreens.list()) do
        if monitor.name ~= main.name and monitor.active_workspace and monitor.active_workspace.id == 1 then from = monitor end
    end
    main:set_workspace(1)
    if from and type(shows) == "number" and shows > 0 then from:set_workspace(shows) end
end
-- A screen gone: its windows (on a workspace no screen shows now) onto the canvas, and back as it returns.
local function gatherStrays(list)
    local shown = {}
    for _, monitor in ipairs(list) do
        if monitor.active_workspace then shown[monitor.active_workspace.id] = monitor end
    end
    if #list < atmosScreens.count then
        for _, window in ipairs(hl.get_windows()) do
            local id = window.workspace and window.workspace.id
            if id and atmosScreens.shown[id] and not shown[id] and id ~= 3 and not window.pinned and not atmosWindows[window.address] then
                atmosScreens.strays[window.address] = atmosScreens.shown[id]
                hl.dispatch(hl.dsp.window.move({ workspace = 1, follow = false, window = window }))
            end
        end
    elseif next(atmosScreens.strays) then
        -- Back once its screen shows a workspace again; one closed, or moved since, is left where it is.
        local waiting = {}
        for _, window in ipairs(hl.get_windows()) do
            local name = atmosScreens.strays[window.address]
            if name and window.workspace and window.workspace.id == 1 then
                waiting[window.address] = name
                for id, monitor in pairs(shown) do
                    if monitor.name == name and name ~= atmosScreens.main and id > 0 then
                        waiting[window.address] = nil
                        hl.dispatch(hl.dsp.window.move({ workspace = id, follow = false, window = window }))
                    end
                end
            end
        end
        atmosScreens.strays = waiting
    end
    atmosScreens.count = #list
    atmosScreens.shown = {}
    for id, monitor in pairs(shown) do atmosScreens.shown[id] = monitor.name end
end
-- The screens changed (one plugged in or gone, or a setting): the main one picked, each told its rule.
function atmosScreens.settle()
    local list = atmosScreens.list()
    if #list == 0 then return end
    local main = pickMain(list)
    atmosScreens.main = main.name
    atmosScreens.first = atmosScreens.first or main.name
    local mainX, mainY = placeOf(ownRule(main))
    for _, monitor in ipairs(list) do sayScreen(monitor, main, mainX or 0, mainY or 0) end
    -- A size changed (the resolution, a scale): Atmos lays its own windows out again; the apps' on another screen are fitted here.
    local sizes = {}
    for _, monitor in ipairs(list) do
        local size = string.format("%.0fx%.0f", monitor.width / monitor.scale, monitor.height / monitor.scale)
        -- The space kept there as well: its taskbar's, come or gone.
        if monitor.name ~= main.name then size = size .. "-" .. tostring(type(monitor.reserved) == "table" and monitor.reserved.bottom or 0) end
        sizes[monitor.name] = size
        if monitor.name == main.name then
            if atmosScreens.mainSize and atmosScreens.mainSize ~= size then atmosTell("screens") end
            atmosScreens.mainSize = size
        elseif atmosScreens.sizes[monitor.name] and atmosScreens.sizes[monitor.name] ~= size then
            atmosScreens.refit(monitor)
            atmosTell("screens")
        end
    end
    atmosScreens.sizes = sizes
    if atmosGrid then atmosGrid.tell() end
    if #list == 1 and atmosScreens.count <= 1 then atmosScreens.count = 1 return end
    hl.workspace_rule({ workspace = "1", monitor = main.name, default = true })
    hl.workspace_rule({ workspace = "3", monitor = main.name })
    canvasOnMain(main)
    -- Workspace 3 is the games', on the main screen: a third screen isn't left with it.
    for index, monitor in ipairs(atmosScreens.list()) do
        if monitor.name ~= main.name and monitor.active_workspace and monitor.active_workspace.id == 3 then monitor:set_workspace(10 + index) end
    end
    gatherStrays(atmosScreens.list())
    if atmosDesktopFollows then atmosDesktopFollows() end
end
-- Settings: { scale }, { autohide }, { main } (hypr.cjs scale, reserved, mainScreen).
function atmosScreens.set(change)
    if change.scale then atmosScreens.scale, atmosScreens.rescaled = change.scale, true end
    if change.autohide ~= nil then atmosScreens.autohide = change.autohide end
    if change.main then atmosScreens.chosen = change.main end
    atmosScreens.settle()
end
hl.on("monitor.layout_changed", atmosScreens.settle)
hl.on("monitor.added", atmosScreens.settle) -- it shows a workspace only by now

-- Atmos: started, and kept running, by atmos-run. Its keyring (unlocked at
-- login by PAM) and the portals for screen sharing and file pickers get the
-- session's variables.
hl.on("hyprland.start", function()
    hl.exec_cmd("/usr/bin/atmos-run")
    hl.exec_cmd("dbus-update-activation-environment --systemd WAYLAND_DISPLAY XDG_CURRENT_DESKTOP XDG_CONFIG_DIRS XDG_SESSION_TYPE")
    -- The shell windows' keeper (atmosShell, below), once Hyprland is running.
    if atmosShell then atmosShell.start() end
end)
-- This file read again (`hyprctl reload`): its Lua starts afresh and its
-- timers are gone, and "hyprland.start" doesn't come again, so the keeper's
-- and maximise's ticks never ran (15 October: an app's
-- maximise stayed Hyprland's, the glass black behind it). Started again
-- here, only with a monitor: the first reading (Hyprland not up yet, or
-- --verify-config) has none.
hl.on("config.reloaded", function()
    local found, monitor = pcall(function() return hl.get_active_monitor() end)
    if found and monitor ~= nil and atmosShell then atmosShell.start() end
end)

hl.config({
    general = {
        gaps_in       = 0,
        gaps_out      = 0,
        border_size   = 0,
        allow_tearing = false,
        -- Windows are resized from their edges by Hyprland, as on Windows,
        -- Atmos's included: Electron's frameless windows have no resize
        -- border of their own on Wayland. The edge is grabbed up to 15 px
        -- outside a window (borders are 0).
        resize_on_border        = true,
        extend_border_grab_area = 15,
        hover_icon_on_border    = true,
    },

    decoration = {
        rounding = 0,
        -- The shell's glass (the taskbar's, the command bar's): blurred
        -- behind what it draws. Atmos's own window is opaque, so only the
        -- shell's windows and see-through apps show it.
        blur     = { enabled = true, size = 8, passes = 2, new_optimizations = true },
        -- Backdrop Shadow (Settings → Appearance): drawn only where Atmos puts
        -- it, on the shell's windows (atmosShadow, below); every window is
        -- ruled shadowless ("no-shadow-by-default"). Soft (29 October; 60% black falling off fast until then):
        -- a wide, gentle
        -- falloff, a little below the window as if lit from above, lighter
        -- still on the windows without the keyboard.
        shadow   = { enabled = true, range = 40, render_power = 2, color = "rgba(0000004d)", color_inactive = "rgba(00000026)", offset = { 0, 6 } },
        -- Behind Alt+Tab (atmosSwitcher.dim), which raises it only while it's held: nothing is ever left dark by it.
        dim_around = 0,
    },

    animations = {
        enabled = false,
    },

    render = {
        -- No HDR switched on behind your back (17 November: a window made
        -- fullscreen turned the screen HDR, colours changed and a warning
        -- said "wide color gamut is enabled but the display is not in 10-bit
        -- mode"). Hyprland's default 1 offers a fullscreen window HDR, and
        -- Chromium (Atmos and its apps) takes it, so the monitor switched.
        cm_auto_hdr = 0,
    },

    misc = {
        -- Atmos Dark's workspace colour, before Atmos paints.
        background_color         = "rgb(050506)",
        focus_on_activate        = true,
        key_press_enables_dpms   = true,
        mouse_move_enables_dpms  = true,
        -- A new config takes effect at the next login, not when it's
        -- installed: reloaded while you're at a text console (Ctrl+Alt+F2,
        -- where sudo runs), Hyprland can't set the monitor's mode, falls back
        -- to 640x480 and leaves Atmos small and the session stuck.
        disable_autoreload       = true,
        -- The middle button never pastes: as on Windows. For Linux's own way,
        -- in atmos-local.lua: hl.config({ misc = { middle_click_paste = true } })
        middle_click_paste       = false,
    },

    input = {
        kb_layout     = KEYBOARD.layout,
        kb_variant    = KEYBOARD.variant,
        kb_options    = KEYBOARD.options,
        -- Click to focus, as on Windows (Hyprland's default is 1, focus
        -- following the mouse, with float_switch_override_focus 1: set both
        -- back for that). 2: the pointer still reaches the
        -- window under it (hover, scrolling an unfocused window) but only a
        -- click moves the keyboard; 0 would also keep hover and scrolling
        -- from any window but the focused one (InputManager.cpp). And no
        -- keyboard moved by the pointer crossing onto the desktop.
        follow_mouse  = 2,
        float_switch_override_focus = 0,
        -- Raw mouse movement, like Windows with "Enhance pointer precision"
        -- off: no acceleration (libinput's flat profile), one count a real
        -- pixel at the saved scale (pointerSensitivity). For every mouse.
        -- Settings → Devices changes these (mouse-settings.cjs).
        accel_profile = DISPLAY.mouseAccel and "adaptive" or "flat",
        sensitivity   = pointerSensitivity(DISPLAY.scale, DISPLAY.mouseSpeed),
        scroll_factor = (DISPLAY.mouseScroll or 100) / 100,
        natural_scroll = DISPLAY.mouseNatural == true,
        left_handed   = DISPLAY.mouseLeftHanded == true,
        touchpad = {
            natural_scroll = DISPLAY.touchpadNatural == true,
            tap_to_click   = DISPLAY.touchpadTap ~= false,
            scroll_factor  = (DISPLAY.mouseScroll or 100) / 100,
        },
    },

    -- X11 programs (through XWayland) draw at the screen's own pixels
    -- rather than being stretched blurry at a fractional scale.
    xwayland = {
        force_zero_scaling = true,
    },

    cursor = {
        -- NVIDIA: a software cursor avoids an invisible or flickering one.
        no_hardware_cursors = true,
        -- The pointer stays where you put it: giving a window the keyboard
        -- (Atmos's command bar, a window chosen) never moves it.
        no_warps = true,
    },
})

-- Atmos's windows are class "atmos" (package.json desktopName). Its own
-- window, "ATMOS": fullscreen when it asks (Atmos without the shell's
-- windows, and a page's fullscreen video), otherwise the whole screen,
-- placed by Atmos itself (shell-host.cjs). Its startup splash, "Atmos",
-- fills the screen.
local ATMOS_CLASS = "^(atmos)$"
-- The shell's own windows (shell-windows.cjs SHELL_TITLES).
-- (The snipping tool's overlay, "Atmos Snip": the frozen screen to choose from, Atmos's own.)
-- (Another screen's taskbar and wallpaper open with its name after theirs.)
local SHELL_TITLE = "^(Atmos Taskbar( @[A-Za-z0-9-]+)?|Atmos Wallpaper( @[A-Za-z0-9-]+)?|Atmos Command Bar|Atmos Switcher|Atmos Flyout|Atmos Snip|Atmos Leave)$"

hl.window_rule({
    name       = "atmos-splash-fullscreen",
    match      = { class = ATMOS_CLASS, title = "^(Atmos)$" },
    fullscreen = true,
})
hl.window_rule({
    name           = "atmos-window",
    match          = { class = ATMOS_CLASS, title = "^(ATMOS)$" },
    -- Its own maximise request is ignored (one from a window state saved
    -- earlier); Atmos maximises it through Hyprland instead.
    suppress_event = "maximize",
})
-- The shell's windows: never taking the keyboard as they appear, no
-- animation or shadow. Atmos places them and pins them over every other
-- window on every workspace, by address (shell-host.cjs, hypr.cjs
-- pinWindow). Not pinned here: a rule goes by title, which any app can take
-- (atmosWindows, below).
hl.window_rule({
    name             = "atmos-shell",
    match            = { class = ATMOS_CLASS, title = SHELL_TITLE },
    no_initial_focus = true,
    no_anim          = true,
    no_shadow        = true,
    rounding         = 0,
})
-- The command bar's, Alt+Tab's and the taskbar's flyouts' windows: made once, as Atmos starts, and kept below the screen until they're shown
-- (Atmos moves them in and out, each the size of what it draws). They map
-- on the screen, drawing nothing, and are moved below it at once
-- (atmosShell.opened): one mapped below every screen has no monitor to take
-- its scale from, and Chromium stops on its first frame (8 October 2026: a
-- "move" rule here ended Atmos as it started; moving a mapped one away is
-- safe, as the shell spike found).
hl.window_rule({
    name     = "atmos-overlays",
    match    = { class = ATMOS_CLASS, title = "^(Atmos Command Bar|Atmos Switcher|Atmos Flyout)$" },
    -- Their corners as they draw them (css/shell.css), so no blur shows past them; until Atmos says every
    -- window's (atmosCorners), as they open.
    rounding = 10,
})
-- The snipping tool's overlay: the whole screen, frozen, to choose from. It
-- draws the frame itself, so Hyprland blurs nothing behind it; square. The
-- screen Ctrl+Alt+Delete opens ("Atmos Leave") covers it all too, with a
-- wallpaper of its own: nothing behind it shows.
hl.window_rule({
    name     = "atmos-snip",
    match    = { class = ATMOS_CLASS, title = "^(Atmos Snip|Atmos Leave)$" },
    no_blur  = true,
    rounding = 0,
})
-- Which windows are Atmos's own, by address, and what each is: "desktop"
-- (its own window, "ATMOS"), or one of the shell's: "taskbar", "bar" (the
-- command bar), "switcher", "flyout"
-- "snip", "leave" or "wallpaper" (another screen's). Atmos says so (hypr.cjs registerAtmos) once it knows a window
-- is its own, by its process (windows.cjs), and again after a config reload
-- (Hyprland starts Lua afresh). Never by class or title: any app chooses
-- both, and one titled "Atmos Taskbar" with class atmos was pinned over
-- every window, kept at the taskbar's place and spared by Super+Shift+Q. The
-- rules above still go by title, but give nothing an app can't have anyway
-- (floating, no keyboard as it maps, corners). Forgotten as a window closes:
-- Hyprland can give its address to the next window.
-- (atmosWindows is a global so Atmos's `hyprctl eval` and linux/tests/hyprland.test.cjs can reach it.)
atmosWindows = {}
-- What Atmos said a window is, or nil.
local function roleOf(window)
    return window and window.address and atmosWindows[window.address] or nil
end

-- Backdrop Shadow (Settings → Appearance; Atmos's surfaces.js): Hyprland's
-- shadow where Atmos wired it (window-look.cjs tellShadow: atmosShadow.set): the
-- shell's windows by role, on or off; every other window -- Atmos's own
-- (its panels', Settings') and apps' -- while Windows has it (29 Oct), else
-- apps' by class, on while their app is wired; put back once neither, and
-- never touched otherwise. The rest of Atmos's (menus, the command bar, the
-- switcher…) never. A window takes it as it becomes one of Atmos's (hypr.cjs
-- registerAtmos) or as it opens. By property, which outranks the rules that
-- make every window shadowless.
-- (atmosShadow is a global so Atmos's `hyprctl eval` and linux/tests/hyprland.test.cjs can reach it.)
atmosShadow = { roles = {}, classes = {}, lit = {}, windows = false }
local SHADOW_ROLES = { taskbar = true }
function atmosShadow.apply(window)
    local kind = type(window)
    if (kind ~= "table" and kind ~= "userdata") or not window.address then return end
    local role = roleOf(window)
    local value
    if role then
        if not SHADOW_ROLES[role] then return end
        value = atmosShadow.roles[role] and "0" or "1"
    else
        local on = atmosShadow.windows or (type(window.class) == "string" and atmosShadow.classes[window.class] == true)
        if not on and not atmosShadow.lit[window.address] then return end
        atmosShadow.lit[window.address] = on or nil
        value = on and "0" or "1"
    end
    pcall(function() hl.dispatch(hl.dsp.window.set_prop({ prop = "no_shadow", value = value, window = window })) end)
end
function atmosShadow.set(roles, classes, windows)
    atmosShadow.windows = windows == true
    atmosShadow.roles = {}
    for role in pairs(SHADOW_ROLES) do atmosShadow.roles[role] = type(roles) == "table" and roles[role] == true end
    atmosShadow.classes = {}
    for name, on in pairs(type(classes) == "table" and classes or {}) do
        if type(name) == "string" and on == true then atmosShadow.classes[name] = true end
    end
    for _, window in ipairs(hl.get_windows() or {}) do atmosShadow.apply(window) end
end

-- The shell's windows are Atmos's to place, never yours to drag or resize
-- (Hyprland 0.56 has no rule against it, and resize_on_border reaches every
-- floating window): each place Atmos sets is kept (hypr.cjs keepWindow), and
-- one found anywhere else, by a drag at its edge or anything, is put back
-- within a twentieth of a second (a safety net: the drag never starts, below).
-- (atmosShell is a global so linux/tests/hyprland.test.cjs can drive it.)
atmosShell = { kept = {} }
-- Hyprland's windows, read once a tick (atmosShell.tick) for every part of
-- it, else now: each hl.get_windows() builds a table of every window for
-- Lua to collect, on the compositor's own thread, 20 times a second.
local tickWindows = nil
local function windowsNow()
    return tickWindows or hl.get_windows() or {}
end
local function near(a, b) return math.abs((a or 0) - (b or 0)) <= 1 end
-- A window's place or size: { x, y } in Hyprland 0.56's Lua (LuaWindow.cpp),
-- not an array as hyprctl's JSON has it (8 October: read as one, every
-- window's was nil, so the keeper resized and moved every shell window each tick).
local function at(value, index)
    if type(value) ~= "table" then return nil end
    local v = value[index == 1 and "x" or "y"]
    if v == nil then v = value[index] end
    return type(v) == "number" and v or nil
end
-- A size is kept only when it's a real one (Atmos's, never under 1): a
-- window just opened can still say 0×0, and kept, the timer would make it
-- that, and Chromium stops on an empty window (8 October 2026). Without
-- one, only the place is kept.
local function realSize(value) return type(value) == "number" and value >= 1 end
-- A window's place and size with Atmos's bar above it (atmosBars, below:
-- the compositor draws it outside the window, so Hyprland's own place for the
-- window is under the bar): { x, y, width, height }, or nil. Windows are
-- maximised, snapped and kept on the screen by this, the bar included. Then whether it's a real size (realSize).
local function outerRect(window)
    local place, size = window.at, window.size -- (each read makes a table of its own)
    local x, y, w, h = at(place, 1), at(place, 2), at(size, 1), at(size, 2)
    if not (x and y and w and h) then return nil end
    local top = atmosBars and atmosBars.height(window) or 0
    return { x = x, y = y - top, width = w, height = h + top }, realSize(w) and realSize(h)
end
-- Something Hyprland hands Lua: its windows, monitors and workspaces are
-- objects (userdata, LuaMonitor.cpp, LuaWindow.cpp), read like tables but
-- never of type "table" (9 October: screenRect took the monitor for
-- nothing, so no drag ever reached a screen edge); places and sizes, and
-- the cursor's position, are plain tables.
local function object(value) local t = type(value) return t == "userdata" or t == "table" end
function atmosShell.keep(window, x, y, width, height, screen)
    if window == nil or window.address == nil then return end
    local its = atmosScreens.named(screen)
    -- The snip's is over the screen you're on, which may be another.
    local other = roleOf(window) == "snip" and atmosScreens.at(x, y)
    if its then
        ontoScreen(window, its)
        hl.dispatch(hl.dsp.window.move({ x = x, y = y, window = window }))
        if roleOf(window) == "wallpaper" then hl.dispatch(hl.dsp.window.alter_zorder({ mode = "bottom", window = window })) end
    elseif other then
        if not (window.monitor and window.monitor.name == other.name) then
            hl.dispatch(hl.dsp.window.move({ monitor = other.name, follow = false, window = window }))
            hl.dispatch(hl.dsp.window.move({ x = x, y = y, window = window }))
        end
    elseif atmosScreens.bring(window) then hl.dispatch(hl.dsp.window.move({ x = x, y = y, window = window })) end
    local sized = realSize(width) and realSize(height)
    local place = { x = x, y = y, width = sized and width or nil, height = sized and height or nil, screen = its and screen or nil }
    -- Off the screen for a fullscreen window (atmosTaskbar.place, below):
    -- where Atmos wants it now is where it goes back to, and until then it
    -- stays away (Atmos's own move, just before this in the same eval, is
    -- undone before anything is drawn).
    local hidden = atmosTaskbar and atmosTaskbar.hidden and atmosTaskbar.hidden[window.address]
    -- The fullscreen window gone already: Atmos's place stands, at once.
    if hidden and not atmosTaskbar.fullscreenShown(its) then
        atmosTaskbar.hidden[window.address] = nil
        hidden = nil
    end
    if hidden then
        local away = { x = place.x, y = hidden.away.y } -- below the screen, on the side Atmos chose
        atmosTaskbar.hidden[window.address] = { x = place.x, y = place.y, width = place.width, height = place.height, screen = place.screen, away = away }
        if place.width then hl.dispatch(hl.dsp.window.resize({ x = place.width, y = place.height, window = window })) end
        hl.dispatch(hl.dsp.window.move({ x = away.x, y = away.y, window = window }))
        atmosShell.kept[window.address] = { x = away.x, y = away.y, width = place.width, height = place.height, screen = place.screen }
        return
    end
    atmosShell.kept[window.address] = place
end
function atmosShell.check()
    local present = {}
    -- With several screens, Atmos's own windows are the main one's, whichever they opened on (the desktop never on the games').
    local several = atmosScreens.count > 1
    local workspace = several and atmosScreens.workspace()
    local shown = workspace and workspace.id or nil
    local gaming = shown == 3
    for _, window in ipairs(windowsNow()) do
        local kept = atmosShell.kept[window.address]
        local role = several and roleOf(window)
        local its = role and kept and atmosScreens.named(kept.screen)
        if its then
            -- Not while something fullscreen is there: moved in, it would end that.
            if not (its.active_workspace and its.active_workspace.has_fullscreen) and ontoScreen(window, its) and role == "wallpaper" then
                hl.dispatch(hl.dsp.window.alter_zorder({ mode = "bottom", window = window }))
            end
        elseif role and role ~= "snip" and role ~= "wallpaper" and not (role == "desktop" and (gaming or not window.workspace or window.workspace.id < 1)) then atmosScreens.bring(window, shown) end
        if kept then
            present[window.address] = true
            local resized = false
            if kept.width and kept.height and not (near(at(window.size, 1), kept.width) and near(at(window.size, 2), kept.height)) then
                hl.dispatch(hl.dsp.window.resize({ x = kept.width, y = kept.height, window = window }))
                resized = true
            end
            if resized or not (near(at(window.at, 1), kept.x) and near(at(window.at, 2), kept.y)) then
                hl.dispatch(hl.dsp.window.move({ x = kept.x, y = kept.y, window = window }))
            end
        end
    end
    -- Gone windows: forgotten.
    for address in pairs(atmosShell.kept) do
        if not present[address] then atmosShell.kept[address] = nil end
    end
end
-- And never even begun: the compositor starts no edge drag on the shell's windows or the desktop, and shows no resize
-- cursor at their edges (compositor/hyprland/src/atmos/drag.cpp; until 22 Dec 2026 a timer here watched the pointer
-- 50 times a second and turned edge resizing off near them).
-- Maximised, Atmos's way (8 October 2026): a window asking to be maximised
-- (its own button, Atmos's title bar, a double-click) becomes an ordinary
-- floating window the size of the work area, the screen above the taskbar
-- (Atmos says which: hypr.cjs workArea), and
-- asking again puts it back where it was. Hyprland's own maximised state
-- is a kind of fullscreen in 0.56: it hides every other unpinned window on
-- the workspace (Atmos's desktop window went black)
-- and draws a floating window given the keyboard over it until its
-- fullscreen is set again (one clicked stayed drawn on top after the
-- maximised one was brought back, the clicks going to the other). A real
-- fullscreen (a game, a video) is left as it is. Done on the next tick,
-- not inside Hyprland's own fullscreen event.
-- (atmosMax is a global so linux/tests/hyprland.test.cjs can drive it.)
atmosMax = { area = nil, max = {}, last = {}, pending = {} }
local MAXIMISED = 1
local function windowByAddress(address)
    for _, window in ipairs(hl.get_windows()) do
        if window.address == address then return window end
    end
    return nil
end
-- Atmos's own (its desktop window, the shell's) are Atmos's to place: those
-- it said are (atmosWindows). An app titled as one is an app, maximised,
-- snapped and minimised by Super+D like any other.
local function atmosOwn(window)
    return roleOf(window) ~= nil
end
local function placeAt(window, rect)
    local top = atmosBars and atmosBars.height(window) or 0
    hl.dispatch(hl.dsp.window.resize({ x = rect.width, y = rect.height - top, window = window }))
    hl.dispatch(hl.dsp.window.move({ x = rect.x, y = rect.y + top, window = window }))
end
local function centred(area)
    local width, height = math.floor(area.width * 0.7), math.floor(area.height * 0.7)
    return { x = area.x + math.floor((area.width - width) / 2), y = area.y + math.floor((area.height - height) / 2), width = width, height = height }
end
-- The work area on a screen (the pointer's, a window's): Atmos's on the main one, else all of it but what's kept there.
function atmosMax.areaOn(monitor)
    if not object(monitor) or atmosScreens.main == nil or monitor.name == atmosScreens.main or atmosMax.area == nil then return atmosMax.area end
    if not monitor.width or not monitor.height or not monitor.scale or monitor.scale <= 0 then return atmosMax.area end
    local kept = type(monitor.reserved) == "table" and monitor.reserved or {}
    local left, top = kept.left or 0, kept.top or 0
    return { x = (monitor.x or 0) + left, y = (monitor.y or 0) + top,
        width = math.floor(monitor.width / monitor.scale + 0.5) - left - (kept.right or 0),
        height = math.floor(monitor.height / monitor.scale + 0.5) - top - (kept.bottom or 0) }
end
function atmosMax.areaOf(window) return atmosMax.areaOn(window and window.monitor) end
local function onMain(window) return atmosMax.areaOf(window) == atmosMax.area end
function atmosMax.maximise(window, on)
    local area = on or atmosMax.areaOf(window)
    if area == nil or window == nil or atmosOwn(window) or not window.floating then return false end
    if window.fullscreen == MAXIMISED then hl.dispatch(hl.dsp.window.fullscreen({ mode = "maximized", action = "unset", window = window })) end
    -- Where it goes back to: where it was, unless that was already (nearly) the whole area, as an app that opens at the
    -- screen's size does (6 Dec: Steam's maximise did nothing); then centred.
    local last = atmosMax.last[window.address]
    if last and last.width >= area.width * 0.9 and last.height >= area.height * 0.9 then last = nil end
    atmosMax.max[window.address] = last or centred(area)
    placeAt(window, area)
    hl.dispatch(hl.dsp.window.alter_zorder({ mode = "top", window = window }))
    return true
end
function atmosMax.restore(window)
    local before = window and atmosMax.max[window.address]
    if not before then return false end
    atmosMax.max[window.address] = nil
    if window.fullscreen == MAXIMISED then hl.dispatch(hl.dsp.window.fullscreen({ mode = "maximized", action = "unset", window = window })) end
    placeAt(window, before)
    return true
end
-- Atmos's title bar's button, and a double-click on it.
function atmosMax.toggle(window)
    if window == nil then return false end
    if atmosMax.max[window.address] then return atmosMax.restore(window) end
    return atmosMax.maximise(window)
end
-- The work area changed (the taskbar hiding itself, a scale): maximised windows follow it.
function atmosMax.setArea(x, y, width, height)
    local before = atmosMax.area
    atmosMax.area = { x = x, y = y, width = width, height = height }
    for address in pairs(atmosMax.max) do
        local window = windowByAddress(address)
        if window and onMain(window) then placeAt(window, atmosMax.area) end
    end
    -- Snapped windows (atmosSnap, below) too, each to its part of the new area.
    if atmosSnap and atmosSnap.follow then atmosSnap.follow(before, atmosMax.area) end
end
-- Hyprland maximised a window (an app asked): Atmos's way instead, next tick.
function atmosMax.fullscreened(window)
    if window and window.fullscreen == MAXIMISED and window.floating and not atmosOwn(window) then
        atmosMax.pending[window.address] = true
    end
end
function atmosMax.tick()
    local present = {}
    for _, window in ipairs(windowsNow()) do
        local address = window.address
        present[address] = true
        if atmosMax.pending[address] then
            atmosMax.pending[address] = nil
            if window.fullscreen == MAXIMISED then
                -- Asked again while Atmos has it maximised: back where it was.
                if atmosMax.max[address] then atmosMax.restore(window) else atmosMax.maximise(window) end
            end
        elseif window.floating and (window.fullscreen or 0) == 0 and not atmosMax.max[address] and not atmosOwn(window) then
            -- Where it is now (with its bar), for when it's maximised and put back.
            local r, sized = outerRect(window)
            if r and sized then
                -- Just opened on another screen, bigger than it (an app that remembers the main one's size): fitted to it.
                local area = not atmosMax.last[address] and not onMain(window) and atmosMax.areaOf(window)
                if area and (r.width > area.width or r.height > area.height) then
                    r.width, r.height = math.min(r.width, area.width), math.min(r.height, area.height)
                    r.x = math.max(area.x, math.min(r.x, area.x + area.width - r.width))
                    r.y = math.max(area.y, math.min(r.y, area.y + area.height - r.height))
                    placeAt(window, r)
                end
                atmosMax.last[address] = r
            end
        end
    end
    for _, list in ipairs({ atmosMax.max, atmosMax.last, atmosMax.pending, atmosSnap and atmosSnap.snapped or {}, atmosMax.square,
                            atmosMax.said, atmosBars and atmosBars.told or {} }) do
        for address in pairs(list) do if not present[address] then list[address] = nil end end
    end
    if atmosSnap and atmosSnap.state then atmosMax.squareCorners() end
end
-- Every window's corners (27 October; every window):
-- Settings → Appearance → Style's Corners, the
-- theme's, which Atmos says (window-look.cjs tellCorners, hypr.cjs corners), 10
-- until it does. Square while maximised, snapped
-- or fullscreen, as Windows 11 draws them; Atmos's own pages
-- square their drawn corners too (window-look.cjs tellSquare). Atmos's menus (the
-- command bar, Alt+Tab, the taskbar's flyouts) are round
-- as they draw themselves (css/shell.css: --window-radius); the taskbar,
-- the snip and the desktop square always.
-- Set on each window by property, said to Hyprland only on a change
-- (atmosMax.said: what each was told), never "unset": in Hyprland 0.56 a
-- set_prop value replaces a rule's too (COverridableVar's operator=, every
-- priority), so "unset" after "0" left decoration.rounding, 0 (24 October:
-- Finance's and the Terminal's windows square for good once maximised and
-- put back). A window with Atmos's bar (atmosBars): the compositor is told which
-- it is (its edge: none maximised, square snapped).
-- (atmosCorners is a global so Atmos's `hyprctl eval` and
-- linux/tests/hyprland.test.cjs can reach it.)
atmosCorners = { px = 10 }
local ROUND_ROLES = { bar = true, switcher = true, flyout = true }
function atmosCorners.set(px)
    if type(px) ~= "number" or px ~= px then return end
    atmosCorners.px = math.max(0, math.min(24, math.floor(px + 0.5)))
    if atmosSnap and atmosSnap.state and atmosMax.squareCorners then atmosMax.squareCorners() end
end
-- Each app's window square now (maximised, snapped, fullscreen), for
-- what tells Atmos of a change (hypr.cjs squareSignal).
atmosMax.square = {}
atmosMax.said = {}
local function sayRounding(window, value)
    if atmosMax.said[window.address] == value then return end
    atmosMax.said[window.address] = value
    hl.dispatch(hl.dsp.window.set_prop({ prop = "rounding", value = value, window = window }))
end
function atmosMax.squareCorners()
    local round = tostring(atmosCorners.px)
    for _, window in ipairs(windowsNow()) do
        local address = window.address
        local role = address and roleOf(window)
        if address and role == nil then
            local maximised = atmosMax.max[address] ~= nil
            local snapped = window.floating and atmosSnap.state(window) ~= nil
            local square = maximised or snapped or not window.floating or (window.fullscreen or 0) ~= 0
            atmosMax.square[address] = square or nil
            sayRounding(window, square and "0" or round)
            if window.floating and atmosBars ~= nil and atmosBars.height(window) > 0 then
                atmosBars.say(window, maximised and "maximised" or (snapped and "snapped" or "window"))
            end
        elseif address then
            -- Atmos's own: its menus round, the rest square (one ticked as an app before Atmos said it's its own
            -- -- the desktop, as it opens -- square again).
            sayRounding(window, ROUND_ROLES[role] and round or "0")
        end
    end
end

-- Snapping, as on Windows. A window goes to a half or a quarter of
-- the work area (the screen above the taskbar:
-- atmosMax.area, which Atmos says), or is maximised (Atmos's way, above):
--   - dragged by its title until the pointer meets the screen's edge: the
--     left or right half, a quarter near a corner, maximised at the top;
--     a preview shows where (hl.atmos.preview) and the window goes there when you let go;
--   - Super+Left/Right/Up/Down (SNAP_KEYS, below).
-- Dragged off again, or put back with the keys, it gets back the size it
-- had before. The compositor says when a window's drag begins, meets the
-- screen's edge or leaves it, and ends (atmosSnap.began, moved, ended:
-- compositor/hyprland/src/atmos/drag.cpp); nothing here watches for one.
-- (atmosSnap is a global so linux/tests/hyprland.test.cjs can drive it.)
atmosSnap = { snapped = {}, pressed = false, drag = nil, preview = nil, desktop = nil }
-- The zones (shell-windows.cjs SNAP_ZONES: the same names, the same parts).
SNAP_ZONES = { "left", "right", "top", "top-half", "bottom-half", "top-left", "top-right", "bottom-left", "bottom-right" }
local SNAP_EDGE = 2      -- points from the screen's edge the pointer has to be within
local SNAP_CORNER = 96   -- along a side, this near a corner: a quarter
local MINIMISED_WORKSPACE = "special:atmos-minimised"
local GAMES_WORKSPACE = 3 -- games-on-workspace-3, below: Hyprland never resizes them
local CONTROL = "/usr/bin/atmos-control "
-- One of atmos-control's words to Atmos for the keys and drags here: through
-- the compositor (hl.atmos.tell writes the control pipe itself, never
-- waiting), else, where it couldn't, atmos-control: three processes each
-- time (bash, timeout, bash), many a second with a key held.
-- (A global so linux/tests/hyprland.test.cjs can see it.)
function atmosTell(word)
    local bars = hl.atmos
    if type(bars) == "table" and type(bars.tell) == "function" then
        local ok, told = pcall(bars.tell, word)
        if ok and told == true then return end
    end
    hl.exec_cmd(CONTROL .. word)
end
-- A zone's part of `area` (the work area); "top" is all of it.
function atmosSnap.rect(zone, area)
    if area == nil then return nil end
    local halfWidth, halfHeight = math.floor(area.width / 2), math.floor(area.height / 2)
    local left = { x = area.x, width = halfWidth }
    local right = { x = area.x + halfWidth, width = area.width - halfWidth }
    local whole = { x = area.x, width = area.width }
    local top = { y = area.y, height = halfHeight }
    local bottom = { y = area.y + halfHeight, height = area.height - halfHeight }
    local tall = { y = area.y, height = area.height }
    local parts = {
        left = { left, tall }, right = { right, tall }, top = { whole, tall },
        ["top-half"] = { whole, top }, ["bottom-half"] = { whole, bottom },
        ["top-left"] = { left, top }, ["top-right"] = { right, top },
        ["bottom-left"] = { left, bottom }, ["bottom-right"] = { right, bottom },
    }
    local part = parts[zone]
    if part == nil then return nil end
    return { x = part[1].x, y = part[2].y, width = part[1].width, height = part[2].height }
end
-- The screen in layout points (the monitor with the pointer, else the active one).
local function screenRect()
    local found, monitor = pcall(function() return hl.get_monitor_at_cursor() end)
    if not found or not object(monitor) then monitor = hl.get_active_monitor() end
    if not object(monitor) or not monitor.width or not monitor.height or not monitor.scale or monitor.scale <= 0 then return nil end
    return { x = monitor.x or 0, y = monitor.y or 0, width = math.floor(monitor.width / monitor.scale + 0.5), height = math.floor(monitor.height / monitor.scale + 0.5) }
end
-- Where a drag let go at `pos` would snap on `screen`, or nil.
function atmosSnap.zoneAt(pos, screen)
    if pos == nil or screen == nil then return nil end
    -- Where another screen goes on, there's no edge: a window on its way across isn't caught.
    local function on(x, y) return atmosScreens.count > 1 and atmosScreens.beyond(screen, x, y) end
    local leftEdge = pos.x <= screen.x + SNAP_EDGE and not on(screen.x - 1, pos.y)
    local rightEdge = pos.x >= screen.x + screen.width - 1 - SNAP_EDGE and not on(screen.x + screen.width + 1, pos.y)
    local topEdge = pos.y <= screen.y + SNAP_EDGE and not on(pos.x, screen.y - 1)
    local nearTop = pos.y < screen.y + SNAP_CORNER
    local nearBottom = pos.y > screen.y + screen.height - SNAP_CORNER
    if leftEdge then return nearTop and "top-left" or (nearBottom and "bottom-left" or "left") end
    if rightEdge then return nearTop and "top-right" or (nearBottom and "bottom-right" or "right") end
    if topEdge then
        if pos.x < screen.x + SNAP_CORNER then return "top-left" end
        if pos.x > screen.x + screen.width - SNAP_CORNER then return "top-right" end
        return "top"
    end
    return nil
end
-- An app's window (a panel's included) shown on a workspace, floating, not fullscreen: Atmos's own and games are left be.
local function snappable(window)
    return window ~= nil and window.address ~= nil and window.floating == true and (window.fullscreen or 0) ~= 2
        and not atmosOwn(window) and not (window.workspace and window.workspace.name == MINIMISED_WORKSPACE)
        and not (window.workspace and window.workspace.id == GAMES_WORKSPACE)
end
local function rectOf(window)
    local rect, sized = outerRect(window)
    return sized and rect or nil
end
-- Still where it was snapped to: each edge within SNAP_SLACK of the zone's. A window may not take the zone's size
-- exactly (a terminal sizing itself to whole cells, an app's least size; 5 Dec, a tester on 2.0.7: Super and the arrows
-- did nothing more to it); one resized by hand further than that is no longer snapped.
local SNAP_SLACK = 48
local function inZone(a, b)
    return a ~= nil and b ~= nil and math.abs(a.x - b.x) <= SNAP_SLACK and math.abs(a.y - b.y) <= SNAP_SLACK
        and math.abs((a.x + a.width) - (b.x + b.width)) <= SNAP_SLACK and math.abs((a.y + a.height) - (b.y + b.height)) <= SNAP_SLACK
end
-- Where it goes back to: what it was before it was first snapped or maximised.
local function beforeOf(window, fallback)
    local snapped = atmosSnap.snapped[window.address]
    if snapped then return snapped.before end
    if atmosMax.max[window.address] then return atmosMax.max[window.address] end
    local here = fallback or rectOf(window)
    -- Already (nearly) the whole work area, as an app that opens at the screen's size (Steam): back to centred instead.
    local area = atmosMax.areaOf(window)
    if here and area and here.width >= area.width * 0.9 and here.height >= area.height * 0.9 then return centred(area) end
    return here
end
-- To `zone` ("top": maximised); `before`, where it was before a drag began; `on`, another screen's area than its own (a drag's).
function atmosSnap.snap(window, zone, before, on)
    local area = on or atmosMax.areaOf(window)
    if not snappable(window) or area == nil then return false end
    local address = window.address
    local back = beforeOf(window, before)
    if zone == "top" then
        atmosSnap.snapped[address] = nil
        if back then atmosMax.last[address] = back end
        atmosMax.max[address] = nil
        return atmosMax.maximise(window, area)
    end
    local rect = atmosSnap.rect(zone, area)
    if rect == nil then return false end
    if window.fullscreen == MAXIMISED then hl.dispatch(hl.dsp.window.fullscreen({ mode = "maximized", action = "unset", window = window })) end
    atmosMax.max[address] = nil
    atmosSnap.snapped[address] = { zone = zone, before = back, rect = rect }
    placeAt(window, rect)
    hl.dispatch(hl.dsp.window.alter_zorder({ mode = "top", window = window }))
    return true
end
-- Back where it was before it was snapped or maximised.
function atmosSnap.restore(window)
    if window == nil then return false end
    if atmosMax.max[window.address] then return atmosMax.restore(window) end
    local snapped = atmosSnap.snapped[window.address]
    if not snapped then return false end
    atmosSnap.snapped[window.address] = nil
    if snapped.before then placeAt(window, snapped.before) end
    return true
end
-- Minimised as the taskbar does it (shell-host.cjs): to Atmos's special workspace, quietly.
local function minimise(window)
    hl.dispatch(hl.dsp.window.move({ workspace = MINIMISED_WORKSPACE, follow = false, window = window }))
end
-- Minimised by its own hand (Super+Down, its title bar's button), the keyboard to the app window used last on its
-- workspace, as Windows does: not left to Atmos's desktop window under it (5 Dec, a tester on 2.0.7: Super and the
-- arrows then did nothing until Alt+Tab twice). Never to Atmos's own windows or a minimised one; none left, the desktop.
-- The app window used last on workspace `id` (lowest focus_history_id), never `except`, Atmos's own, a minimised
-- one or another workspace's; nil when there's none.
local function lastAppWindow(id, except)
    local best, bestRank = nil, nil
    if type(id) ~= "number" or id < 1 then return nil end
    for _, other in ipairs(hl.get_windows()) do
        if other.address ~= except and other.mapped ~= false and not atmosOwn(other)
            and other.workspace and other.workspace.id == id then
            local rank = tonumber(other.focus_history_id) or math.huge
            if best == nil or rank < bestRank then best, bestRank = other, rank end
        end
    end
    return best
end
local function minimiseFocusNext(window)
    local best = lastAppWindow(window.workspace and window.workspace.id, window.address)
    minimise(window)
    if best then hl.dispatch(hl.dsp.focus({ window = best })) end
end
-- The work area changed: each snapped window to its part of the new one,
-- unless it was moved or resized since (then it's no longer snapped).
function atmosSnap.follow(before, area)
    for address, snapped in pairs(atmosSnap.snapped) do
        local window = windowByAddress(address)
        if window and not onMain(window) then
            -- On another screen: that one's hasn't changed.
        elseif window and inZone(rectOf(window), snapped.rect) then
            -- One stretched keeps its share of the area.
            local function share(at, from, length, to, room) return to + math.floor((at - from) * room / length + 0.5) end
            local was = snapped.rect
            if snapped.part and before and before.width > 0 and before.height > 0 then
                local x, y = share(was.x, before.x, before.width, area.x, area.width), share(was.y, before.y, before.height, area.y, area.height)
                snapped.rect = { x = x, y = y, width = share(was.x + was.width, before.x, before.width, area.x, area.width) - x,
                    height = share(was.y + was.height, before.y, before.height, area.y, area.height) - y }
            else
                snapped.rect = atmosSnap.rect(snapped.zone, area)
            end
            if snapped.rect then placeAt(window, snapped.rect) end
        else
            atmosSnap.snapped[address] = nil
        end
    end
end
-- Another screen than the main one has a new size: what fills it, or a part of it, does again.
function atmosScreens.refit(monitor)
    local area = atmosMax.areaOn(monitor)
    for _, window in ipairs(hl.get_windows()) do
        if window.monitor and window.monitor.name == monitor.name then
            local snapped = atmosSnap.snapped[window.address]
            if atmosMax.max[window.address] then placeAt(window, area)
            elseif snapped then
                snapped.rect, snapped.part = atmosSnap.rect(snapped.zone, area), nil
                if snapped.rect then placeAt(window, snapped.rect) end
            end
        end
    end
end
-- A window the canvas took onto another screen (its middle there, nothing held): that screen's from then on.
atmosScreens.stood = {}
function atmosScreens.follow()
    if atmosScreens.count < 2 then return end
    local screens, stood = atmosScreens.list(), {}
    for _, window in ipairs(atmosSnap.pressed and {} or windowsNow()) do
        local rect = snappable(window) and not window.pinned and window.workspace and window.workspace.id > 0 and window.monitor and rectOf(window)
        if rect then
            local x, y = rect.x + rect.width / 2, rect.y + rect.height / 2
            for _, screen in ipairs(screens) do
                local shows = screen.active_workspace
                if screen.name ~= window.monitor.name and holds(screen, x, y) and shows and shows.id ~= GAMES_WORKSPACE and not shows.has_fullscreen then
                    stood[window.address] = string.format("%.0f,%.0f", x, y)
                    -- Still on the way (a glide): once it stands.
                    if atmosScreens.stood[window.address] == stood[window.address] then
                        local place = window.at
                        hl.dispatch(hl.dsp.window.move({ monitor = screen.name, follow = false, window = window }))
                        hl.dispatch(hl.dsp.window.move({ x = place.x, y = place.y, window = window }))
                    end
                end
            end
        end
    end
    atmosScreens.stood = stood
end
-- The snapped or maximised state a window is in ("top" maximised), or nil.
function atmosSnap.state(window)
    if window == nil then return nil end
    if atmosMax.max[window.address] then return "top" end
    local snapped = atmosSnap.snapped[window.address]
    if snapped and (snapped.stretching or inZone(rectOf(window), snapped.rect)) then return snapped.zone end
    return nil
end
-- Its line with a neighbour pulled (the compositor says so: src/atmos/drag.cpp): still snapped, to the part it's left with.
function atmosSnap.stretching(address)
    local window, snapped = windowByAddress(address), atmosSnap.snapped[address]
    if snapped and atmosSnap.state(window) then snapped.stretching = true end
end
function atmosSnap.stretched(address, width, height)
    local window, snapped = windowByAddress(address), atmosSnap.snapped[address]
    -- The least its app takes, for the grid not to ask for less.
    atmosGrid.least[address] = window and { width = width, height = height + (atmosBars and atmosBars.height(window) or 0) }
    if not snapped or not snapped.stretching then return end
    snapped.stretching = nil
    snapped.rect = rectOf(window) or snapped.rect
    snapped.part = true
end

-- Super and the arrows, from each state (none: neither snapped nor
-- maximised): a zone, "restore" (where it was before), "minimise", or
-- nothing. Left and Right move between halves and quarters, from the other
-- side put it back, and again on the same side go over to the other half (as
-- Windows cycles them); Up and Down go a step up or down: a half to its
-- top or bottom quarter, a top quarter up to maximised, maximised down to
-- where it was, a bottom quarter or a window as it was down to minimised.
SNAP_KEYS = {
    Left = { none = "left", top = "left", left = "right", right = "restore", ["top-right"] = "top-left", ["bottom-right"] = "bottom-left",
        ["top-half"] = "top-left", ["bottom-half"] = "bottom-left" },
    Right = { none = "right", top = "right", right = "left", left = "restore", ["top-left"] = "top-right", ["bottom-left"] = "bottom-right",
        ["top-half"] = "top-right", ["bottom-half"] = "bottom-right" },
    Up = { none = "top", left = "top-left", right = "top-right", ["top-left"] = "top", ["top-right"] = "top",
        ["bottom-left"] = "left", ["bottom-right"] = "right", ["top-half"] = "top", ["bottom-half"] = "restore" },
    Down = { none = "minimise", top = "restore", left = "bottom-left", right = "bottom-right", ["top-left"] = "left",
        ["top-right"] = "right", ["bottom-left"] = "minimise", ["bottom-right"] = "minimise", ["top-half"] = "restore",
        ["bottom-half"] = "minimise" },
}
-- With the keyboard on Atmos's own desktop (a click on the desktop or the canvas, the last app closed) the keys take the app window used last on the workspace, and give it the keyboard.
function atmosSnap.key(direction)
    local window = hl.get_active_window()
    local minimised = window and window.workspace and window.workspace.name == MINIMISED_WORKSPACE
    if not snappable(window) and (window == nil or atmosOwn(window) or minimised) then
        local ok, workspace = pcall(hl.get_active_workspace)
        local other = lastAppWindow(ok and object(workspace) and workspace.id or nil)
        if other and snappable(other) then
            hl.dispatch(hl.dsp.focus({ window = other }))
            window = other
        end
    end
    if not snappable(window) then
        atmosSnap.log("Super+" .. direction .. ": nothing to snap (" .. (window and ((window.class or "?") .. " " .. (window.address or "")) or "no window") .. ")")
        return
    end
    local state = atmosSnap.state(window) or "none"
    local step = SNAP_KEYS[direction] and SNAP_KEYS[direction][state]
    atmosSnap.log("Super+" .. direction .. ": " .. (window.class or "?") .. " " .. window.address .. " " .. state .. " -> " .. tostring(step))
    if step == nil then return end
    if step == "restore" then atmosSnap.restore(window)
    elseif step == "minimise" then minimiseFocusNext(window)
    else atmosSnap.snap(window, step) end
end

-- What snapping does, in the session's log (Atmos's own:
-- ~/.local/state/atmos/session.log, "[snap] …"): the keys, and for a drag
-- that met the screen's edge each zone and what was done as it was let go.
-- (atmosSnap.log is a function so linux/tests/hyprland.test.cjs can catch the lines.)
local function sessionLog()
    local state = os.getenv("XDG_STATE_HOME") or ((os.getenv("HOME") or "") .. "/.local/state")
    return state .. "/atmos/session.log"
end
function atmosSnap.log(text)
    local file = io.open(sessionLog(), "a")
    if not file then return end
    file:write(os.date("%H:%M:%S"), " [snap] ", text, "\n")
    file:close()
end
local function box(rect) return rect and string.format("%d,%d %dx%d", rect.x, rect.y, rect.width, rect.height) or "?" end
-- A window as the log names it: its class (control characters out: it's any app's) and address.
-- Never its title: what you're reading or writing (a page, a document, a chat) has no place in the log.
local function named(window)
    if window == nil then return "no window" end
    return string.format("%s (%s)", tostring(window.class):gsub("%c", " "):sub(1, 80), tostring(window.address))
end

-- The snap preview, a little inside `zone` as Windows does, or away (nil): the compositor draws it just under the
-- window dragged (compositor/hyprland/src/atmos/pane.cpp).
local SNAP_INSET = 8
-- The work area of the screen the pointer's on.
local function pointerArea()
    local found, monitor = pcall(function() return hl.get_monitor_at_cursor() end)
    return atmosMax.areaOn(found and monitor or nil)
end
-- (`rect`: a place of its own, where `zone` is only its name: a window traded with, atmosOrder.over.)
local function showPreview(zone, rect)
    if zone == atmosSnap.preview then return end
    atmosSnap.preview = zone
    local preview = hl.atmos and hl.atmos.preview
    if preview == nil then return end
    rect = rect or zone and atmosSnap.rect(zone, pointerArea())
    if rect == nil then preview() return end
    preview(rect.x + SNAP_INSET, rect.y + SNAP_INSET, math.max(1, rect.width - 2 * SNAP_INSET), math.max(1, rect.height - 2 * SNAP_INSET), atmosCorners.px)
end
-- The left button down (anywhere: the bind passes it on) and up.
function atmosSnap.press()
    -- The desktop clicked: back under the apps once Hyprland has raised it (atmosCanvas, the desktop as a canvas).
    if atmosCanvas and atmosCanvas.afterPress then atmosCanvas.afterPress() end
    atmosGrid.press()
    atmosSnap.pressed = true
    atmosCanvas.pressed()
end
function atmosSnap.release() atmosSnap.pressed = false end
local function inside(rect, x, y) return x >= rect.x and x < rect.x + rect.width and y >= rect.y and y < rect.y + rect.height end
-- A window's drag, as the compositor says it: begun with the pointer at (x, y) and the window (without Atmos's bar)
-- where it was then.
function atmosSnap.began(address, x, y, left, top, width, height)
    showPreview(nil)
    atmosSnap.drag = nil
    local window = windowByAddress(address)
    if not snappable(window) then return end
    local bar = atmosBars and atmosBars.height(window) or 0
    atmosSnap.drag = { address = address, cursor = { x = x, y = y }, from = { x = left, y = top - bar, width = width, height = height + bar } }
    atmosOrder.taken(atmosSnap.drag)
end
local function zoneNow(x, y) return atmosMax.area and atmosSnap.zoneAt({ x = x, y = y }, screenRect()) or nil end
-- The pointer at the screen's edge while one is dragged, or just gone from it; and where it is now and then, while
-- one of those Sort Windows put in order is (atmosOrder.taken).
function atmosSnap.moved(x, y)
    if not atmosSnap.drag then return end
    local zone = zoneNow(x, y)
    local other = not zone and atmosOrder.over(x, y) or nil
    showPreview(zone or other and "trade " .. other.address, other and other.rect)
end
-- Let go, the pointer at (x, y).
function atmosSnap.ended(x, y)
    local drag = atmosSnap.drag
    if drag == nil then return end
    local zone = zoneNow(x, y) -- where it was let go, whatever was said last
    local other = not zone and atmosOrder.over(x, y) or nil
    showPreview(nil)
    atmosSnap.drag = nil
    local window = windowByAddress(drag.address)
    if not snappable(window) then return end
    local now = rectOf(window)
    -- Clicked, not dragged.
    if not now or (math.abs(now.x - drag.from.x) < 2 and math.abs(now.y - drag.from.y) < 2) then return end
    if zone then
        local area = pointerArea()
        local done = atmosSnap.snap(window, zone, drag.from, area)
        atmosSnap.log(string.format("%s snapped to %s: %s (%s)", named(window), zone, tostring(done), box(atmosSnap.rect(zone, area))))
        return
    end
    if other and atmosOrder.trade(window, now, drag.from, other) then return end
    if not inside(drag.from, x, y) then atmosOrder.sorted[drag.address] = nil end -- taken out of the order
    -- Dragged off a half, a quarter or maximised: its size from before, the
    -- pointer as far across it as it was across the window it took hold of
    -- (Hyprland moves a window at the size it began with, so this comes as
    -- it's let go).
    local back = (atmosSnap.snapped[drag.address] or atmosMax.max[drag.address]) and beforeOf(window) or nil
    atmosSnap.snapped[drag.address], atmosMax.max[drag.address] = nil, nil
    if not back then return end
    local across = (drag.cursor.x - drag.from.x) / math.max(1, drag.from.width)
    local left = math.floor(x - across * back.width + 0.5)
    local area = pointerArea()
    if area then left = math.max(area.x - back.width + 64, math.min(area.x + area.width - 64, left)) end
    placeAt(window, { x = left, y = now.y, width = back.width, height = back.height })
end

-- Super+D: every window on the workspace minimised, the desktop shown;
-- again (nothing else chosen meanwhile), those windows back as they were.
function atmosSnap.showDesktop()
    local active = hl.get_active_window()
    local onDesktop = active == nil or atmosOwn(active)
    local shown = atmosSnap.desktop
    atmosSnap.desktop = nil
    if shown and onDesktop then
        local back = false
        for _, address in ipairs(shown.windows) do
            local window = windowByAddress(address)
            if window and window.workspace and window.workspace.name == MINIMISED_WORKSPACE then
                hl.dispatch(hl.dsp.window.move({ workspace = shown.workspace, follow = false, window = window }))
                -- Where it was: Hyprland puts a window coming back from another workspace on the screen, and on the
                -- canvas (atmosCanvas) it may have been anywhere.
                local was = shown.at and shown.at[address]
                if was then hl.dispatch(hl.dsp.window.move({ x = was.x, y = was.y, window = window })) end
                back = true
            end
        end
        local was = shown.active and windowByAddress(shown.active)
        if was then hl.dispatch(hl.dsp.focus({ window = was })) end
        if back then return end
    end
    local workspace = hl.get_active_workspace()
    local id = workspace and workspace.id
    if type(id) ~= "number" or id < 1 then return end
    local windows = {}
    for _, window in ipairs(hl.get_windows()) do
        if window.workspace and window.workspace.id == id and not window.pinned and window.mapped ~= false and not atmosOwn(window) then
            table.insert(windows, window)
        end
    end
    if #windows == 0 then return end
    -- The one to give the keyboard back to: the window with it, or, asked from Atmos's own (the taskbar's Show desktop
    -- strip, the desktop's menu), the app used last here.
    local back = active and not atmosOwn(active) and active or lastAppWindow(id)
    atmosSnap.desktop = { windows = {}, at = {}, workspace = id, active = back and back.address or nil }
    for _, window in ipairs(windows) do
        table.insert(atmosSnap.desktop.windows, window.address)
        local x, y = at(window.at, 1), at(window.at, 2)
        if window.floating and (window.fullscreen or 0) == 0 and type(x) == "number" and type(y) == "number" then
            atmosSnap.desktop.at[window.address] = { x = x, y = y }
        end
        minimise(window)
    end
    for _, window in ipairs(hl.get_windows()) do
        if roleOf(window) == "desktop" and window.workspace and window.workspace.id == id then
            hl.dispatch(hl.dsp.focus({ window = window }))
        end
    end
end

-- A window covering its workspace (fullscreen) with another let over it, set
-- so again: what's drawn on top then takes the clicks. Not a game's, on 3.
local function coverAgain(window, all)
    local mode = window.fullscreen == 1 and "maximized" or (window.fullscreen == 2 and "fullscreen" or nil)
    local id = window.workspace and window.workspace.id
    if not mode or id == 3 then return end
    local over = false
    for _, other in ipairs(all) do
        if other.address ~= window.address and not other.pinned and other.allowed_over_fullscreen and other.workspace and other.workspace.id == id then over = true end
    end
    if over then
        hl.dispatch(hl.dsp.window.fullscreen({ mode = mode, action = "unset", window = window }))
        hl.dispatch(hl.dsp.window.fullscreen({ mode = mode, action = "set", window = window }))
    end
end

-- restack (hypr.cjs rescue): whatever got stuck put right without a
-- log-out. A window Hyprland maximised becomes Atmos's maximise; a window
-- covering its workspace (fullscreen) with another let over it is set so
-- again, so what's drawn on top takes the clicks (not a game's, on 3: a game
-- resized under it draws in a corner); Alt+Tab's keys let go.
function atmosShell.rescue()
    local all = hl.get_windows()
    for _, window in ipairs(all) do
        if window.fullscreen == MAXIMISED and window.floating and not atmosOwn(window) then atmosMax.pending[window.address] = true end
    end
    atmosMax.tick()
    for _, window in ipairs(hl.get_windows()) do coverAgain(window, all) end
    atmosShell.barOpen(false)
    if atmosSwitcher and atmosSwitcher.keys then atmosSwitcher.keys(false) end
end

-- A shell popup with the keyboard open (the command bar, a taskbar flyout;
-- Atmos says so: hypr.cjs barOpen), the keyboard doesn't move as the mouse
-- does: moving it over another window took the keyboard from the bar, which
-- closed (8 October), and from a flyout as it opened (9 October, the
-- volume). A click elsewhere still takes it (InputManager.cpp: a press
-- refocuses but with follow_mouse 3), and the popup closes on that.
-- Only what would move it is changed, from the values you have: follow_mouse
-- 1 to 0 (2 and 0 move it only on a click already), and
-- float_switch_override_focus to 0 (crossing onto the desktop). Put back exactly as they were once none is open;
-- a value Hyprland doesn't give is left alone. Not stay_focused: a window with
-- it gets the pointer too (clicks elsewhere went to it), and the bar's
-- window, mapped while closed, would keep it.
function atmosShell.barOpen(open)
    if open then
        if atmosShell.held == nil then
            local held = {}
            local follow = hl.get_config("input.follow_mouse")
            if follow == 1 then held.follow_mouse = follow end
            local float = hl.get_config("input.float_switch_override_focus")
            if type(float) == "number" and float ~= 0 then held.float_switch_override_focus = float end
            atmosShell.held = held
        end
        local input = {}
        if atmosShell.held.follow_mouse ~= nil then input.follow_mouse = 0 end
        if atmosShell.held.float_switch_override_focus ~= nil then input.float_switch_override_focus = 0 end
        if next(input) ~= nil then hl.config({ input = input }) end
    elseif atmosShell.held ~= nil then
        if next(atmosShell.held) ~= nil then hl.config({ input = atmosShell.held }) end
        atmosShell.held = nil
    end
end

-- Atmos's own windows on whole pixels.
-- At a scale like 1.25 a point is 1.25 pixels, so only every 4th point
-- starts a pixel: Finance at y 303, 1310 tall, began at pixel 378.75 and
-- ended at 2016.25, and Hyprland, rounding its box to whole pixels, drew it
-- a row shorter than the page Chromium drew for it: the page's last row,
-- its edge (panel.css body::after), was lost; its left edge, at 756 (pixel
-- 945), showed. So each of Atmos's pages (Finance, Settings, ...; never the
-- shell's windows, which Atmos places itself) is put on whole pixels, place
-- and size, to the nearest, once it's still with the button up: a drag or a
-- resize let go, a window opened. Once for each place it's found at, so
-- whatever puts it back off them (Atmos fitting it) isn't fought. Apps are
-- left be: their edge is the compositor's (src/atmos/bar.hpp CAtmosEdge), drawn on the
-- screen's pixels. Maximised and snapped windows fill the work area as it is.
-- (atmosGrid is a global so linux/tests/hyprland.test.cjs can drive it.)
atmosGrid = { seen = {}, tried = {}, size = DISPLAY.windowGrid or 0, rest = {}, off = { x = 0, y = 0 }, least = {}, dragged = nil, free = false, glide = nil }
-- The points that make whole pixels at `scale`: 4 at 1.25 (5 pixels), 2 at 1.5, 1 at 1 or 2.
function atmosGrid.step(scale)
    if type(scale) ~= "number" or scale ~= scale or scale <= 0 then return 1 end
    for points = 1, 120 do
        local pixels = points * scale
        if math.abs(pixels - math.floor(pixels + 0.5)) < 0.001 then return points end
    end
    return 1
end
local function onGrid(value, origin, step) return origin + math.floor((value - origin) / step + 0.5) * step end
-- The window grid (23 Dec; Settings → Desktop →
-- Windows): a window you drag or resize comes to the nearest line as you let go, not while you drag. 64 unless
-- chosen (0: off). Every app's windows, but only what you moved yourself: one that opens, or is snapped, isn't touched. Only the
-- edges you moved go to a line; an app's size is left as it is by a drag. Beside another window, the gap from it instead. Alt held as you let go: left where it is.
-- The lines stand from the screen's corner: the desktop dragged comes back to them as you let go of it (atmosGrid.pan).
-- With Alt held it's left there and they go with it (atmosGrid.off, how far). Never worked out from where the windows
-- are: one resized with Alt, or snapped, took the lines with it (27 Dec).
-- One gap everywhere, half a step: from the screen's edges and the taskbar, and between windows. So a left or top edge
-- stands on a line, and a right or bottom one a gap before a line; near the screen's edge, a gap from that.
local GLIDE_MS, GLIDE_STEP = 110, 8
function atmosGrid.tell()
    local bars = atmosBars and atmosBars.compositor()
    if bars and atmosCanvas and atmosCanvas.tellLines then atmosCanvas.tellLines(bars) end
end
-- Settings → Desktop → Windows (hypr.cjs windowGrid).
function atmosGrid.set(points)
    atmosGrid.size = points
    atmosGrid.tell()
end
function atmosGrid.fine(window)
    local monitor = window.monitor
    if not object(monitor) then monitor = hl.get_active_monitor() end
    if not object(monitor) or type(monitor.scale) ~= "number" then return 1, 0, 0 end
    return atmosGrid.step(monitor.scale), tonumber(monitor.x) or 0, tonumber(monitor.y) or 0
end
-- The grid's step in points at `fine`: a whole number of what makes whole pixels (16 is 16 points at 125%, 15 at 133%).
function atmosGrid.lines(fine) return math.max(fine, math.floor(atmosGrid.size / fine + 0.5) * fine) end
-- The gap's near and far line along an axis when `from` or `to` is near the area's edge, else nil for each.
function atmosGrid.gaps(from, to, start, length, step, fine)
    local gap = math.max(fine, math.floor(step / 2 / fine + 0.5) * fine)
    local function close(distance) return distance > -gap and distance <= step end
    return close(from - start) and start + gap or nil,
        -- Down, never up, to whole pixels, as Sort Windows does (order-windows.cjs): both end on the same one.
        close(start + length - to) and start + math.floor((length - gap) / fine) * fine or nil
end
-- The same beside another window: the gap from it, whatever its
-- size left its edge at, before any line. The nearest one's, among those beside `now` (sharing some of its other axis).
function atmosGrid.beside(axis, now, windows, except, step, fine, origin)
    local size, across, breadth = "width", "y", "height"
    if axis == "y" then size, across, breadth = "height", "x", "width" end
    local gap = math.max(fine, math.floor(step / 2 / fine + 0.5) * fine)
    local first, last, near, far
    for _, window in ipairs(windows) do
        local rect = window.address ~= except and not atmosMax.max[window.address] and rectOf(window)
        if rect and rect[across] < now[across] + now[breadth] and now[across] < rect[across] + rect[breadth] then
            local before, after = now[axis] - rect[axis] - rect[size], rect[axis] - now[axis] - now[size]
            if before > -gap and before <= step and (not near or math.abs(before - gap) < near) then
                first, near = onGrid(rect[axis] + rect[size] + gap, origin, fine), math.abs(before - gap)
            end
            if after > -gap and after <= step and (not far or math.abs(after - gap) < far) then
                last, far = onGrid(rect[axis] - gap, origin, fine), math.abs(after - gap)
            end
        end
    end
    return first, last, near, far
end
-- The last few points glided, not jumped.
function atmosGrid.go(window, x, y)
    local top = atmosBars and atmosBars.height(window) or 0
    local from = rectOf(window)
    local function put(px, py) hl.dispatch(hl.dsp.window.move({ x = px, y = py + top, window = window })) end
    atmosGrid.glide = nil
    local found, make = pcall(function() return hl.timer end)
    if not from or not found or type(make) ~= "function" then put(x, y) return end
    local glide, passed = {}, 0
    local function turn()
        if atmosGrid.glide ~= glide then return end
        if not windowByAddress(window.address) then atmosGrid.glide = nil return end
        passed = passed + GLIDE_STEP
        local left = 1 - math.min(1, passed / GLIDE_MS)
        local eased = 1 - left * left * left
        put(math.floor(from.x + (x - from.x) * eased + 0.5), math.floor(from.y + (y - from.y) * eased + 0.5))
        if left <= 0 then atmosGrid.glide = nil return end
        local ok, timer = pcall(make, turn, { timeout = GLIDE_STEP, type = "oneshot" })
        if ok then glide.timer = timer else put(x, y) atmosGrid.glide = nil end
    end
    -- The button down again meanwhile, wherever: there at once, never left on the way (atmosGrid.press).
    function glide.finish()
        atmosGrid.glide = nil
        if windowByAddress(window.address) then put(x, y) end
    end
    atmosGrid.glide = glide
    turn()
end
-- Let go after a drag (`moved`) or a resize of `window`, which stood at `before`. `zoomed`: the canvas zoomed out, where
-- the screen's edges aren't the canvas's. `among`: the windows it goes by, if not all of them; how
-- far each edge has to go is then given back, nothing done.
function atmosGrid.settle(window, before, moved, zoomed, among)
    local now = rectOf(window)
    if not now then return end
    local fine, originX, originY = atmosGrid.fine(window)
    local step = atmosGrid.lines(fine)
    local windows = among or atmosCanvas.windows()
    local area = not zoomed and atmosMax.areaOf(window)
    local half = math.max(fine, math.floor(step / 2 / fine + 0.5) * fine)
    local phaseX, phaseY = originX + half + atmosGrid.off.x, originY + half + atmosGrid.off.y
    local nearLeft, nearRight, nearTop, nearBottom
    if area then
        nearLeft, nearRight = atmosGrid.gaps(now.x, now.x + now.width, area.x, area.width, step, fine)
        nearTop, nearBottom = atmosGrid.gaps(now.y, now.y + now.height, area.y, area.height, step, fine)
    end
    local function beside(axis, first, last, origin)
        if first or last and moved then return first, last end
        local one, other, near, far = atmosGrid.beside(axis, now, windows, window.address, step, fine, origin)
        -- Moved between two: the nearer one's gap.
        if moved and one and other then if near <= far then other = nil else one = nil end end
        return one, last or other
    end
    nearLeft, nearRight = beside("x", nearLeft, nearRight, originX)
    nearTop, nearBottom = beside("y", nearTop, nearBottom, originY)
    if moved then
        -- Moved, never resized (25 Dec; Atmos's own took a size to match until then).
        local x = nearLeft or nearRight and nearRight - now.width or onGrid(now.x, phaseX, step)
        local y = nearTop or nearBottom and nearBottom - now.height or onGrid(now.y, phaseY, step)
        if x ~= now.x or y ~= now.y then atmosGrid.go(window, x, y) end
        return
    end
    local function edge(value, was, gap, phase) return math.abs(value - was) >= 1 and (gap or onGrid(value, phase, step)) or value end
    local left, top = edge(now.x, before.x, nearLeft, phaseX), edge(now.y, before.y, nearTop, phaseY)
    local right = edge(now.x + now.width, before.x + before.width, nearRight, phaseX - half)
    local bottom = edge(now.y + now.height, before.y + before.height, nearBottom, phaseY - half)
    if among then return left - now.x, top - now.y, right - now.x - now.width, bottom - now.y - now.height end
    if right - left < step or bottom - top < step then return end
    placeAt(window, { x = left, y = top, width = right - left, height = bottom - top })
end
-- Neighbours stretched together (atmosSnap.stretched) and let go: their line to the grid's as one, the gap as it is; left
-- where it is if that would ask one for less than its app takes.
function atmosGrid.line(line, others)
    local first = line[1]
    if not first then return end
    local left, top, right, bottom = atmosGrid.settle(first.window, first.before, false, false, others)
    if not left then return end
    local by = { x = left ~= 0 and left or right, y = top ~= 0 and top or bottom }
    local places = {}
    for _, one in ipairs(line) do
        local now, before = rectOf(one.window), one.before
        if not now then return end
        -- The edge pulled, by the line's way; the others stay.
        local function pulled(at, size, across)
            if math.abs(now[at] - before[at]) >= 1 then
                now[at], now[size] = now[at] + by[across], now[size] - by[across]
            elseif math.abs(now[size] - before[size]) >= 1 then
                now[size] = now[size] + by[across]
            end
        end
        pulled("x", "width", "x")
        pulled("y", "height", "y")
        if now.width < one.least.width or now.height < one.least.height then return end
        table.insert(places, now)
    end
    if by.x == 0 and by.y == 0 then return end
    for index, one in ipairs(line) do placeAt(one.window, places[index]) end
end
-- The button going down (atmosSnap.press): where each window stands, to know what moved once it's let go.
function atmosGrid.press()
    if atmosGrid.glide then atmosGrid.glide.finish() end
    if atmosGrid.size <= 0 or atmosGrid.held then return end
    local rest = {}
    for _, window in ipairs(windowsNow()) do
        local rect = window.address and window.floating and rectOf(window)
        if rect then
            rect.free = not atmosMax.max[window.address] and not atmosSnap.state(window)
            rest[window.address] = rect
        end
    end
    atmosGrid.rest = rest
end
-- One dragged while zoomed out, where the pointer is the compositor's (zoom.cpp says so as it's let go); or resized, from
-- the place and size given (without Atmos's bar).
function atmosGrid.dropped(address, left, top, width, height)
    if left == nil then atmosOrder.sorted[address] = nil end -- moved there by hand: out of Sort Windows' order
    local window = windowByAddress(address)
    if atmosGrid.size <= 0 or not snappable(window) or atmosMax.max[address] or atmosSnap.state(window) then return end
    if atmosGrid.free then return end
    local bar = atmosBars and atmosBars.height(window) or 0
    atmosGrid.settle(window, left and { x = left, y = top - bar, width = width, height = height + bar }, left == nil, true)
end
-- The desktop let go: everything together, the little it takes to stand on the screen's lines again. No window on a line:
-- the one you're in goes to one, and the rest with it. An edge that comes to the screen's or the taskbar keeps its gap
-- from it, as one dropped there does, the lines with it (27 Dec: a right edge's line is the screen's edge itself). Alt
-- held: left there, on whole pixels, the lines with it.
function atmosGrid.pan()
    local windows, moved = atmosCanvas.windows(true), nil
    for _, window in ipairs(windows) do
        local before, now = atmosGrid.rest[window.address], rectOf(window)
        if before and now and not moved then moved = { x = now.x - before.x, y = now.y - before.y } end
    end
    -- Only if it went anywhere: a click on it leaves what Alt left.
    if not moved or math.abs(moved.x) < 2 and math.abs(moved.y) < 2 then return end
    local fine, originX, originY = atmosGrid.fine(windows[1])
    local step = atmosGrid.lines(fine)
    local half = math.max(fine, math.floor(step / 2 / fine + 0.5) * fine)
    local active, first = hl.get_active_window(), windows[1]
    for _, window in ipairs(windows) do if active and window.address == active.address then first = window end end
    -- How much further it goes.
    local area = atmosMax.areaOf(windows[1])
    local function rest(axis, origin)
        local lines = atmosGrid.off[axis] + moved[axis]
        if atmosGrid.free then
            atmosGrid.off[axis] = onGrid(lines, 0, fine) % step
            return onGrid(lines, 0, fine) - lines
        end
        local on = false
        for _, window in ipairs(windows) do
            local now = rectOf(window)
            on = on or now and math.abs(now[axis] - onGrid(now[axis], origin + half + lines, step)) < 1
        end
        local at = on and lines or rectOf(first)[axis] - origin - half
        local further, edge = onGrid(at, 0, step) - at, nil
        local size, across, breadth = "width", "y", "height"
        if axis == "y" then size, across, breadth = "height", "x", "width" end
        for _, window in ipairs(area and windows or {}) do
            local now = rectOf(window)
            if now and now[across] < area[across] + area[breadth] and area[across] < now[across] + now[breadth] then
                local from = now[axis] + further
                local near, far = atmosGrid.gaps(from, from + now[size], area[axis], area[size], step, fine)
                for _, by in ipairs({ near and near - from or false, far and far - from - now[size] or false }) do
                    if by and (not edge or math.abs(by) < math.abs(edge)) then edge = by end
                end
            end
        end
        atmosGrid.off[axis] = onGrid(edge or 0, 0, fine) % step
        return further + (edge or 0)
    end
    local dx, dy = rest("x", originX), rest("y", originY)
    for _, window in ipairs(windows) do
        local now = rectOf(window)
        if now then
            local x, y = onGrid(now.x + dx, originX, fine) - now.x, onGrid(now.y + dy, originY, fine) - now.y
            if x ~= 0 or y ~= 0 then hl.dispatch(hl.dsp.window.move({ x = x, y = y, relative = true, window = window })) end
        end
    end
end
-- Each tick: held, the one dragged; let go, what you moved.
function atmosGrid.watch()
    if atmosGrid.size <= 0 then atmosGrid.held = false return end
    if atmosSnap.pressed then
        if atmosSnap.drag then atmosGrid.dragged = atmosSnap.drag.address end
        atmosGrid.held = true
        return
    end
    local let, dragged = atmosGrid.held, atmosGrid.dragged
    if not let then return end
    atmosGrid.held, atmosGrid.dragged = false, nil
    local panned = atmosCanvas.grabbed
    atmosCanvas.grabbed = false
    if panned then atmosGrid.pan() return end
    if not atmosGrid.free then
        local resizes, settled = {}, {}
        for _, window in ipairs(atmosCanvas.windows()) do
            local before, now = atmosGrid.rest[window.address], rectOf(window)
            if before and now and not atmosMax.max[window.address] and not atmosSnap.state(window) then
                local moved = math.abs(now.x - before.x) >= 2 or math.abs(now.y - before.y) >= 2
                local resized = math.abs(now.width - before.width) >= 2 or math.abs(now.height - before.height) >= 2
                -- Only by its edges: never one going back from a half or maximised to the size it had.
                if resized and before.free and window.address ~= dragged then table.insert(resizes, { window = window, before = before })
                elseif moved and window.address == dragged then atmosGrid.settle(window, before, true) end
                if resizes[#resizes] and resizes[#resizes].window == window then goto next end
            end
            table.insert(settled, window)
            ::next::
        end
        local line = {}
        for _, one in ipairs(resizes) do
            one.least = atmosGrid.least[one.window.address]
            if one.least then table.insert(line, one) else atmosGrid.settle(one.window, one.before, false) end
        end
        atmosGrid.line(line, settled)
        atmosGrid.least = {}
    end
end
function atmosGrid.tick()
    atmosGrid.watch()
    local present = {}
    for _, window in ipairs(windowsNow()) do
        local address = window.address
        local x, y, w, h
        if window.class == "atmos" and snappable(window) and (window.fullscreen or 0) == 0 and not tostring(window.title):find("^Atmos ")
            and not atmosMax.max[address] and not atmosSnap.state(window) then
            local place, size = window.at, window.size
            x, y, w, h = at(place, 1), at(place, 2), at(size, 1), at(size, 2)
        end
        if x and y and realSize(w) and realSize(h) then
            present[address] = true
            local key = string.format("%.2f,%.2f %.2fx%.2f", x, y, w, h)
            local still = atmosGrid.seen[address] == key
            atmosGrid.seen[address] = key
            if still and not atmosSnap.pressed and atmosGrid.tried[address] ~= key then
                atmosGrid.tried[address] = key
                local monitor = window.monitor
                if not object(monitor) then monitor = hl.get_active_monitor() end
                if object(monitor) and type(monitor.scale) == "number" then
                    local step = atmosGrid.step(monitor.scale)
                    local nx, ny = onGrid(x, tonumber(monitor.x) or 0, step), onGrid(y, tonumber(monitor.y) or 0, step)
                    local nw, nh = math.max(step, onGrid(w, 0, step)), math.max(step, onGrid(h, 0, step))
                    -- Size, then place (Hyprland 0.56's resize keeps a window's centre).
                    if nw ~= w or nh ~= h then hl.dispatch(hl.dsp.window.resize({ x = nw, y = nh, window = window })) end
                    if nx ~= x or ny ~= y or nw ~= w or nh ~= h then hl.dispatch(hl.dsp.window.move({ x = nx, y = ny, window = window })) end
                end
            end
        end
    end
    for _, list in ipairs({ atmosGrid.seen, atmosGrid.tried }) do
        for address in pairs(list) do if not present[address] then list[address] = nil end end
    end
end

-- Windows moved or resized, however (dragged, by their edges, with the desktop, by a key): Atmos told once they're
-- still, to read where they are. Hyprland says nothing of it, and Atmos went by where they last were.
atmosMoved = {}
-- Whether every window in `places` (by address) stands where it does in `others`, and there are no more there.
local function samePlaces(places, others)
    if places == others then return true end
    if not others then return false end
    for address, rect in pairs(places) do
        local other = others[address]
        if not other or other.x ~= rect.x or other.y ~= rect.y or other.width ~= rect.width or other.height ~= rect.height then return false end
    end
    for address in pairs(others) do if not places[address] then return false end end
    return true
end
function atmosMoved.tick()
    if atmosSnap.pressed then return end
    local now = {}
    for _, window in ipairs(windowsNow()) do
        local rect = window.address and not roleOf(window) and rectOf(window)
        if rect then now[window.address] = rect end
    end
    -- Nothing moved: the last list stands, so it's the one told too.
    if not samePlaces(now, atmosMoved.seen) then atmosMoved.seen = now return end
    now = atmosMoved.seen
    if samePlaces(now, atmosMoved.told) then return end
    local first = atmosMoved.told == nil
    atmosMoved.told = now
    if not first then atmosTell("moved") end
end
function atmosShell.tick()
    if atmosShell.paused then return end
    -- The desktop kept under the apps by the compositor, once Atmos has said which window it is (atmosCanvas).
    if atmosCanvas and atmosCanvas.syncKeepUnder then atmosCanvas.syncKeepUnder() end
    -- What a fullscreen window sent away comes back the moment none is shown,
    -- whatever ended it (left fullscreen, closed, another workspace), never
    -- waiting on Atmos to notice.
    if atmosTaskbar and atmosTaskbar.restore then atmosTaskbar.restore() end
    -- One read of the windows for the rest of the tick (after the restore,
    -- which moves them). What the tick itself moves is Atmos's own windows,
    -- which the parts after check() pass over.
    tickWindows = hl.get_windows() or {}
    local ok, failed = pcall(function()
        atmosShell.check()
        atmosMax.tick()
        atmosGrid.tick()
        atmosMoved.tick()
        atmosScreens.follow()
    end)
    tickWindows = nil
    if not ok then error(failed, 0) end
end

-- While the screen is locked (Atmos says so as atmos-lock tells it: hypr.cjs
-- shellPaused) the timers do nothing: nothing of the shell can be seen or
-- dragged. Atmos says unlocked as it starts too, so a lock it never saw end
-- (Atmos restarted meanwhile) doesn't leave them stopped.
atmosShell.paused = false
function atmosShell.pause(on)
    atmosShell.paused = on == true
    -- What was given the keyboard meanwhile, now.
    if not atmosShell.paused and atmosShell.activeChanged then atmosShell.activated() end
end

-- A window covering its workspace (fullscreen: Atmos Browser's, a video's)
-- clicked back onto, with an app let over it meanwhile (clicked, or raised):
-- set so again, as a raise from Atmos does (hypr.cjs raiseWindow). Hyprland
-- 0.56 gave it the keyboard and the clicks but kept drawing the app over it,
-- so a click on the app went through to it (15 October: Ledger Wallet over
-- the Browser). Once each time the keyboard moves to it (window.active),
-- never again while it keeps it: setting it again can say it's active again.
atmosShell.active = nil
-- A minimised window never keeps the keyboard. Given it (an app asking for attention: focus_on_activate; Atmos's own
-- Electron windows do), Hyprland shows the minimised workspace over the screen, and the window there looks put back
-- but isn't (6 Dec: Super+arrows did nothing to the Terminal). The keyboard goes to the app used last on the
-- workspace, else Atmos's desktop; focusing either hides the minimised workspace again. Put back, a window is moved
-- off it first (the taskbar, Alt+Tab), so it's never here then.
-- Given it again and again (11 Dec: Alt+Tabbed-to windows went in and out until another was opened; the log had a minimised Terminal handed the keyboard twice a second):
-- the third time within 3 s it's taken as wanted, and put back on the workspace shown, so the bounce ends.
local bounced = { address = nil, times = 0, since = 0 }
local function keyboardOffMinimised(window, reason)
    if not (window and window.workspace and window.workspace.name == MINIMISED_WORKSPACE) then return false end
    local ok, workspace = pcall(hl.get_active_workspace)
    local id = ok and object(workspace) and workspace.id or nil
    local now = os.time()
    if bounced.address == window.address and now - bounced.since <= 3 then bounced.times = bounced.times + 1
    else bounced.address, bounced.times, bounced.since = window.address, 1, now end
    if bounced.times >= 3 and type(id) == "number" and id >= 1 then
        bounced.address = nil
        pcall(function()
            hl.dispatch(hl.dsp.window.move({ workspace = id, follow = true, window = window }))
            hl.dispatch(hl.dsp.focus({ window = window }))
        end)
        atmosSnap.log("a minimised window kept being given the keyboard (" .. (window.class or "?") .. " " .. tostring(window.address)
            .. ", why " .. tostring(reason) .. "): put back on workspace " .. tostring(id))
        return true
    end
    local target = lastAppWindow(id, window.address)
    if target == nil then
        for _, other in ipairs(hl.get_windows()) do
            if roleOf(other) == "desktop" and other.workspace and other.workspace.id == id then target = other end
        end
    end
    if target then hl.dispatch(hl.dsp.focus({ window = target })) end
    atmosSnap.log("a minimised window was given the keyboard (" .. (window.class or "?") .. " " .. tostring(window.address) .. ", why " .. tostring(reason) .. "): to "
        .. (target and ((target.class or "?") .. " " .. tostring(target.address)) or "nothing"))
    return true
end
function atmosShell.activated()
    atmosShell.activeTimer = nil
    if atmosShell.paused then return end -- said again as it unlocks
    atmosShell.activeChanged = false
    local window = hl.get_active_window()
    if keyboardOffMinimised(window, atmosShell.activeReason) then return end
    local address = window and window.address or nil
    if address == atmosShell.active then return end
    atmosShell.active = address
    if window and not atmosOwn(window) then coverAgain(window, hl.get_windows()) end
end

-- The keyboard moved to another window: handled just after (activated, above), not inside Hyprland's own focus change;
-- once for all that come together.
function atmosShell.noteActive(reason)
    atmosShell.activeReason = reason
    atmosShell.activeChanged = true
    if atmosShell.activeTimer then return end
    local found, make = pcall(function() return hl.timer end)
    if not found or type(make) ~= "function" then return end
    -- Kept until it's run (a timer let go may never be).
    local ok, timer = pcall(make, atmosShell.activated, { timeout = 1, type = "oneshot" })
    if ok then atmosShell.activeTimer = timer end
end

-- An overlay just mapped (on the screen, drawing nothing): below the screen
-- at once, until Atmos shows it (and keeps it where it puts it: hypr.cjs
-- keepWindow). Found by its title: it maps before Atmos can say it's its own
-- (atmosWindows), and left there its empty glass would show, blurred, for a
-- moment as Atmos starts. So that's all a title gets: moved below the screen
-- as windows open, never kept, pinned or spared by Super+Shift+Q (an app
-- titled so only sends itself away).
local OVERLAY_TITLES = { ["Atmos Command Bar"] = true, ["Atmos Switcher"] = true, ["Atmos Flyout"] = true, ["Atmos Snip"] = true, ["Atmos Leave"] = true }
function atmosShell.opened()
    for _, window in ipairs(hl.get_windows()) do
        if window.class == "atmos" and OVERLAY_TITLES[window.title] and window.address and not atmosShell.kept[window.address] and not roleOf(window) then
            local monitor = atmosScreens.now()
            local height = 2160
            if monitor and monitor.height and monitor.scale and monitor.scale > 0 then height = math.floor(monitor.height / monitor.scale + 0.5) end
            hl.dispatch(hl.dsp.window.move({ x = 0, y = height + 4000, window = window }))
        end
    end
end

-- Started once Hyprland is up ("hyprland.start", above): a timer made while
-- the config is only being read has no loop to run on (--verify-config
-- crashes on one). Without hl.timer, Atmos still puts them back as it hears
-- of a change (shell-host.cjs).
function atmosShell.start()
    if atmosShell.timer then return end
    atmosGrid.tell()
    local found, make = pcall(function() return hl.timer end)
    if not found or type(make) ~= "function" then return end
    local ok, timer = pcall(make, atmosShell.tick, { timeout = 50, type = "repeat" })
    if ok then atmosShell.timer = timer end
end

-- The taskbar where it belongs before Atmos can say (shell-host.cjs keeps
-- it there, a moment after each change): along the bottom as it opens,
-- not where a new floating window would go; and off the screen the moment
-- a fullscreen window shows (a game's workspace switched to, a video), so
-- it never flashes over it first. Hyprland keeps pinned windows above
-- fullscreen ones. Atmos brings it back when the fullscreen window goes.
-- The taskbar is the window Atmos said is (atmosWindows);
-- only one just opened, before Atmos can say, is found by its title.
-- (A global so linux/tests/hyprland.test.cjs can drive it.)
atmosTaskbar = {}
local TASKBAR_TITLE = "Atmos Taskbar"
local TASKBAR_OFF_SCREEN = 4000  -- shell-windows.cjs OFF_SCREEN
local function pair(value, index, fallback)
    local v = at(value, index)
    if v ~= nil then return v end
    return fallback
end
local function screenHeight(monitor)
    monitor = monitor or atmosScreens.now()
    if monitor == nil or not monitor.height or not monitor.scale or monitor.scale <= 0 then return nil end
    return math.floor(monitor.height / monitor.scale + 0.5)
end
-- (`monitor`: another screen than the main one.)
function atmosTaskbar.fullscreenShown(monitor)
    local workspace
    if monitor then workspace = monitor.active_workspace else workspace = atmosScreens.workspace() end
    return workspace ~= nil and workspace.has_fullscreen == true and (workspace.fullscreen_mode or 0) >= 2
end
-- What a fullscreen window sent away, by address: where Atmos wants it
-- (where it goes back to) and where it waits ({ x, y, width?, height?, away = { x, y } }).
atmosTaskbar.hidden = {}
-- Sent away for a fullscreen window: where Atmos last kept it remembered (else where it is).
local function sendAway(window, x, y)
    if window.address == nil then hl.dispatch(hl.dsp.window.move({ x = x, y = y, window = window })) return end
    if atmosTaskbar.hidden[window.address] then return end
    local kept = atmosShell and atmosShell.kept[window.address]
    local back = kept and { x = kept.x, y = kept.y, width = kept.width, height = kept.height, screen = kept.screen }
        or { x = pair(window.at, 1, 0), y = pair(window.at, 2, 0) }
    back.away = { x = x, y = y }
    atmosTaskbar.hidden[window.address] = back
    hl.dispatch(hl.dsp.window.move({ x = x, y = y, window = window }))
    if atmosShell then atmosShell.kept[window.address] = { x = x, y = y, width = back.width, height = back.height, screen = back.screen } end
end
function atmosTaskbar.place(onlyNew)
    local fullscreen = atmosTaskbar.fullscreenShown()
    for _, window in ipairs(hl.get_windows()) do
        local role = roleOf(window)
        local kept = role == "taskbar" and atmosShell and atmosShell.kept[window.address]
        local its = kept and atmosScreens.named(kept.screen)
        if its then
            if atmosTaskbar.fullscreenShown(its) then sendAway(window, its.x, its.y + (screenHeight(its) or 0) + TASKBAR_OFF_SCREEN) end
        elseif role == "taskbar" then
            local height = screenHeight()
            -- Atmos puts it at x 0: one elsewhere has only just opened.
            local new = pair(window.at, 1, 0) ~= 0
            if height ~= nil and fullscreen then
                sendAway(window, 0, height + TASKBAR_OFF_SCREEN)
            elseif height ~= nil and onlyNew and new and not atmosTaskbar.hidden[window.address] then
                local tall = pair(window.size, 2, 54)
                if tall < 1 then tall = 54 end -- just opened, not sized yet
                hl.dispatch(hl.dsp.window.move({ x = 0, y = height - tall, window = window }))
                -- Kept there, as Atmos would have it (atmosShell, above), not put back: the place only (its size is Atmos's).
                if atmosShell then atmosShell.keep(window, 0, height - tall) end
            end
        elseif onlyNew and role == nil and window.class == "atmos" and window.title == TASKBAR_TITLE then
            -- Just opened, so Atmos hasn't said yet that it's its own: found
            -- by its title, or it would show first where a new floating
            -- window goes, and over a fullscreen game once Atmos pins it
            -- (Atmos started again during one). Moved as windows open (along
            -- the bottom, off the screen under a fullscreen window), and
            -- nothing more: not kept, sent away or
            -- brought back, pinned or spared by Super+Shift+Q. An app titled
            -- so is only moved, under the taskbar or away.
            local height = screenHeight()
            if height ~= nil and fullscreen then
                hl.dispatch(hl.dsp.window.move({ x = 0, y = height + TASKBAR_OFF_SCREEN, window = window }))
            elseif height ~= nil and pair(window.at, 1, 0) ~= 0 then
                local tall = pair(window.size, 2, 54)
                if tall < 1 then tall = 54 end
                hl.dispatch(hl.dsp.window.move({ x = 0, y = height - tall, window = window }))
            end
        end
    end
    atmosTaskbar.restore()
end
-- No fullscreen window shown on its screen: each one sent away back where Atmos wants it now.
function atmosTaskbar.restore()
    if next(atmosTaskbar.hidden) == nil then return end
    local byAddress = {}
    for _, window in ipairs(hl.get_windows()) do if window.address then byAddress[window.address] = window end end
    for address, back in pairs(atmosTaskbar.hidden) do
        local window = byAddress[address]
        local still = window and atmosTaskbar.fullscreenShown(atmosScreens.named(back.screen))
        if not still then atmosTaskbar.hidden[address] = nil end
        if window and not still then
            if back.width and back.height then hl.dispatch(hl.dsp.window.resize({ x = back.width, y = back.height, window = window })) end
            hl.dispatch(hl.dsp.window.move({ x = back.x, y = back.y, window = window }))
            if atmosShell then atmosShell.keep(window, back.x, back.y, back.width, back.height, back.screen) end
        end
    end
end
hl.on("window.open", function(window)
    atmosTaskbar.place(true)
    atmosShell.opened()
    -- An app's window takes Backdrop Shadow as it opens, if its app is wired to it.
    if object(window) then atmosShadow.apply(window) end
end)
-- A window closed: what's kept of it is forgotten at once, as Hyprland can give its address to the next window that opens.
hl.on("window.close", function(window)
    if object(window) and window.address then
        local role = atmosWindows[window.address]
        for _, list in ipairs({ atmosWindows, atmosShadow.lit, atmosShell.kept, atmosScreens.strays, atmosSnap.snapped,
            atmosMax.max, atmosMax.last, atmosMax.pending, atmosMax.square, atmosMax.said,
            atmosGrid.seen, atmosGrid.tried, atmosGrid.rest, atmosGrid.least, atmosOrder.sorted, atmosOrder.before or {} }) do list[window.address] = nil end
        -- And what Atmos noted of it at run time (18 Nov): its places as it opened (hypr.cjs placeOnOpen's
        -- atmosOpening: done, placed). Kept, a window
        -- given its address later was taken for placed already: neither placed as it opened nor when Atmos found it.
        if atmosOpening then
            if atmosOpening.done then atmosOpening.done[window.address] = nil end
            if atmosOpening.placed then atmosOpening.placed[window.address] = nil end
        end
        -- Alt+Tab's keys (Esc, Enter, the arrows) are taken
        -- from every app while they're on, and only Atmos turns them off: its
        -- switcher or desktop window gone (Atmos ended, or crashed mid
        -- Alt+Tab), they go off with it.
        if (role == "switcher" or role == "desktop") and atmosSwitcher and atmosSwitcher.keys then atmosSwitcher.keys(false) end
        -- The Ctrl+Alt+Delete screen gone the same way: the key asks for it again first.
        if (role == "leave" or role == "desktop") and atmosLeave then atmosLeave.set(false) end
    end
end)
-- The desktop (Atmos's own window: the wallpaper, its panels) under every workspace, as on Windows:
-- it moves to the one shown, the view staying there,
-- and goes under its apps. Not to the games' (3): a game covers it, and a fullscreen one is left alone.
-- (atmosDesktopFollows is a global so linux/tests/hyprland.test.cjs can reach it.)
function atmosDesktopFollows()
    -- The compositor's workspace is userdata, not a table: its id read under pcall (none: nothing).
    local found, id = pcall(function() return tonumber(atmosScreens.workspace().id) end)
    if not found or id == nil or id < 1 or id == GAMES_WORKSPACE then return end
    for _, window in ipairs(hl.get_windows()) do
        if roleOf(window) == "desktop" and window.workspace and window.workspace.id ~= id
            and window.workspace.name ~= MINIMISED_WORKSPACE then
            pcall(function()
                hl.dispatch(hl.dsp.window.move({ workspace = id, follow = false, window = window }))
                hl.dispatch(hl.dsp.window.alter_zorder({ mode = "bottom", window = window }))
            end)
        end
    end
end
hl.on("workspace.active", function()
    atmosDesktopFollows()
    atmosTaskbar.place(false)
end)
hl.on("window.active", function(window, reason)
    atmosShell.noteActive(reason)
    -- The desktop as a canvas: clicked, the desktop stays under the apps; one given the keyboard from elsewhere while
    -- it's out of view glides into it (atmosCanvas).
    if atmosCanvas then
        atmosCanvas.noteActive(window, reason)
        atmosCanvas.reveal(window, reason)
    end
end)
hl.on("window.fullscreen", function(window)
    atmosMax.fullscreened(window)
    atmosTaskbar.place(false)
end)
-- An app's own minimise button (GTK's, Qt's, an X11 app's): minimised as Super+Down does it (minimiseFocusNext). Atmos's own windows are not.
hl.on("window.minimize", function(window, on)
    if on and object(window) and not atmosOwn(window) then minimiseFocusNext(window) end
end)

hl.window_rule({
    name     = "atmos-popups",
    -- Not the shell's own windows: later than their rule, its rounding won
    -- (8 October: the taskbar had round corners, and the resize cursor in them).
    match    = { class = ATMOS_CLASS, title = "negative:^(Atmos|ATMOS|Atmos Taskbar( @[A-Za-z0-9-]+)?|Atmos Wallpaper( @[A-Za-z0-9-]+)?|Atmos Command Bar|Atmos Switcher|Atmos Flyout|Atmos Snip|Atmos Leave)$" },
    -- Panels' own windows (panel.css): their corners as they draw them, so no blur shows past them.
    -- Until Atmos says every window's (atmosCorners), as they open.
    rounding = 10,
})

-- Steam: a window like any app's, where it opens, moved, snapped and
-- maximised Atmos's way. If it opens a window off the screen,
-- Super+Arrow or the taskbar bring it back.
-- It draws its own title bar, so it gets none of Atmos's (atmosBars, below).
-- (STEAM_CLASS is a global so linux/tests/hyprland.test.cjs can check it.)
STEAM_CLASS = "^([Ss]team)$"
-- Its games: on a workspace of their own, 3, centred (Super+Tab goes back to the canvas, Alt+Tab to the game).
-- Games run through Proton are steam_app_<id>; a native game with a class
-- of its own is added in your own config (atmosGames.add, below, and "Your
-- own config" at the end). Hyprland never resizes them (a game resized
-- under it kept drawing at its old size, in a corner of its window).
-- Away to another workspace and back, a game stays fullscreen, as on
-- Windows. Opening one takes you there.
-- (GAMES_CLASS and atmosGames are globals so linux/tests/hyprland.test.cjs and
-- your own config can reach them.)
GAMES_CLASS = "^(steam_app_.*)$"
atmosGames = {}
-- A game's windows by class (a regex, as a window rule's): on workspace 3,
-- centred, and no Atmos bar. `name` names its rules.
function atmosGames.add(name, class)
    hl.window_rule({
        name      = name .. "-on-workspace-3",
        match     = { class = class },
        workspace = "3",
        center    = true,
    })
    hl.window_rule({ name = name .. "-no-bar", match = { class = class }, ["atmos_bars:no_bar"] = true })
end
-- Steam's games (Proton's), here, before the rules below.
atmosGames.add("games", GAMES_CLASS)

-- No window casts a shadow, apps' as before Backdrop Shadow: the shell's
-- windows Atmos puts it on are set otherwise by property (atmosShadow), which
-- a rule gives way to.
hl.window_rule({
    name      = "no-shadow-by-default",
    match     = { class = ".*" },
    no_shadow = true,
})

-- Atmos's title bar on every app's window, drawn by the compositor itself
-- (compositor/hyprland/src/atmos: Atmos's bars, built in; hl.atmos its Lua
-- side). It draws the bar Atmos's own windows have (panel.css): the glass,
-- the app's icon and name, minimise, maximise and close; a drag moves the
-- window and snaps it (atmosSnap sees the drag as any other), a
-- double-click maximises, the pointer resting on maximise shows the snap
-- layouts. Not on Atmos's own windows, not on an app that draws its own
-- (Chrome's tabs, GTK's header bars), not full screen, not on Steam or its
-- games (their rule, below).
-- (atmosBars is a global so the bars' buttons, Atmos and
-- linux/tests/hyprland.test.cjs can reach it.)
atmosBars = { told = {} }
-- hl.atmos, the compositor's functions for the bars, glass, canvas and zoom; nil where there are none.
function atmosBars.compositor()
    local bars = hl.atmos
    if type(bars) == "table" then return bars end
    return nil
end
-- The bar's height on a window, in points: 0 for none (always for Atmos's own, which draw theirs).
function atmosBars.height(window)
    if window == nil or window.address == nil or window.class == "atmos" then return 0 end
    local bars = atmosBars.compositor()
    if bars == nil or type(bars.height) ~= "function" then return 0 end
    local found, height = pcall(bars.height, window.address)
    return (found and type(height) == "number" and height > 0) and height or 0
end
-- Its state to the compositor, once a change: "window", "snapped" or "maximised".
function atmosBars.say(window, state)
    if atmosBars.told[window.address] == state then return end
    atmosBars.told[window.address] = state
    local bars = atmosBars.compositor()
    if bars and type(bars.state) == "function" then pcall(bars.state, window.address, state) end
end

-- ── The desktop as a canvas ──
-- The desktop as a canvas, the view moved over the windows. Hyprland has no view to move, so the apps'
-- windows on the workspace move instead, all by the same amount:
--   - a press on the bare desktop, held and moved, drags them with the pointer (the desktop page asks: grab, below;
--     the compositor follows the pointer frame by frame: src/atmos/canvas.cpp);
--   - one given the keyboard from Alt+Tab, the taskbar or a key while it's out of view glides into it, the rest with
--     it (never on a click, or as one closes and the keyboard goes to the next).
-- The desktop, the shell's windows, pinned ones, full-screen or maximised ones, minimised ones and games stay put.
atmosCanvas = {}
-- The apps' windows on the workspace in view that move with it; `every`: on all the screens, which are each a view of the
-- one canvas (moved, it moves on all of them).
function atmosCanvas.windows(every)
    local found, workspace = pcall(function() return hl.get_active_workspace() end)
    local id = found and object(workspace) and workspace.id
    local list = {}
    if id == nil then return list end
    local shown = { [id] = true }
    for _, monitor in ipairs(every and id ~= GAMES_WORKSPACE and atmosScreens.count > 1 and atmosScreens.list() or {}) do
        if monitor.active_workspace then shown[monitor.active_workspace.id] = true end
    end
    for _, window in ipairs(hl.get_windows()) do
        if snappable(window) and (window.fullscreen or 0) == 0 and not window.pinned and window.mapped ~= false
            and window.workspace and shown[window.workspace.id] then
            list[#list + 1] = window
        end
    end
    return list
end
-- Their addresses, as the compositor takes them (64 at most).
local function canvasAddresses()
    local addresses = {}
    for _, window in ipairs(atmosCanvas.windows(true)) do
        if #addresses < 64 then addresses[#addresses + 1] = window.address end
    end
    return addresses
end
-- A press on the bare desktop, still held: the compositor moves them with the pointer until it's let go.
function atmosCanvas.grab()
    local bars = atmosBars.compositor()
    if bars == nil or type(bars.follow) ~= "function" then return false end
    local addresses = canvasAddresses()
    if #addresses == 0 then return false end
    local found, following = pcall(bars.follow, table.unpack(addresses))
    atmosCanvas.grabbed = found and following == true
    return atmosCanvas.grabbed
end
-- The pointer on another screen's bare desktop: its wallpaper hears no pointer (hypr.cjs underAll), so it's found here.
local function bareElsewhere()
    if atmosScreens.count < 2 then return false end
    local found, pointer = pcall(function() return hl.get_cursor_pos() end)
    local screen = found and type(pointer) == "table" and pointer.x and atmosScreens.at(pointer.x, pointer.y)
    local shows = screen and screen.active_workspace
    if not shows or shows.has_fullscreen then return false end
    local EDGE = 12 -- a window's own edge, to resize it by
    for _, window in ipairs(hl.get_windows()) do
        local rect = roleOf(window) ~= "wallpaper" and window.mapped ~= false and window.workspace and (window.pinned or window.workspace.id > 0) and outerRect(window)
        if rect and pointer.x >= rect.x - EDGE and pointer.x <= rect.x + rect.width + EDGE and pointer.y >= rect.y - EDGE and pointer.y <= rect.y + rect.height + EDGE then return false end
    end
    return true
end
function atmosCanvas.pressed()
    return bareElsewhere() and atmosCanvas.grab()
end
-- Zoomed: Super and the wheel anywhere, or the wheel
-- on the bare desktop (Atmos asks: hypr.cjs canvasZoom), zooms out around the pointer, the apps' windows drawn smaller
-- (src/atmos/zoom.cpp, which has the pointer while it's zoomed out: the wheel, a drag, a click on a window to come
-- back in to it, the right button or Esc to come back in where it is). Down the wheel is out, up is back in.
function atmosCanvas.zoom(steps)
    local bars = atmosBars.compositor()
    if bars == nil or type(bars.zoom) ~= "function" or type(steps) ~= "number" then return false end
    local addresses = canvasAddresses()
    atmosCanvas.tellLines(bars)
    local found, done = pcall(bars.zoom, steps, table.unpack(addresses))
    return found and done == true
end
-- The wheel on another screen's bare desktop, which the compositor says (the main one's page asks for itself).
function atmosCanvas.wheel()
    if bareElsewhere() then atmosCanvas.zoom(1) end
end
-- Super held for the wheel or a drag isn't a tap of it: the launcher stays shut as it's let go (superTap counts keys,
-- and these are none; 12 Nov).
local function superUsed()
    if superTap then superTap.presses = (superTap.presses or 0) + 1 end
end
hl.bind("SUPER + mouse_down", function() superUsed() atmosCanvas.zoom(1) end)
hl.bind("SUPER + mouse_up", function() superUsed() atmosCanvas.zoom(-1) end)
-- Its controls:
--   Super + a drag    the canvas moved from anywhere, over a window too (no bare desktop needed to take hold of it;
--                     zoomed out, the compositor does the same: zoom.cpp)
--   Super + Tab       every window in view: zoomed out just as far as that takes; again, back where you were (Super + A too)
--   Super + 0         100 %, the view where it was before it was zoomed out
--   Super + - / =     out and back in a notch, as the wheel
-- Zoomed out, a window dragged is moved among the others; a click on it still comes back in to it (zoom.cpp).
-- The window grid's step, for the compositor (as it starts, as it changes, and with the screen's scale): neighbours that
-- stretch together are this far apart (drag.cpp), and a click on a window comes back in to it by whole steps of it (zoom.cpp into).
function atmosCanvas.tellLines(bars)
    if type(bars.lines) ~= "function" then return end
    pcall(bars.lines, atmosGrid.size > 0 and atmosGrid.lines((atmosGrid.fine({ monitor = atmosScreens.now() }))) or 0)
end
function atmosCanvas.fit()
    -- A fullscreen window covers the canvas: zoomed out under it, there'd be nothing to see.
    if atmosTaskbar.fullscreenShown() then return false end
    local bars = atmosBars.compositor()
    if bars == nil or type(bars.fit) ~= "function" then return false end
    atmosCanvas.tellLines(bars)
    local found, done = pcall(bars.fit, table.unpack(canvasAddresses()))
    return found and done == true
end
function atmosCanvas.home()
    local bars = atmosBars.compositor()
    if bars == nil or type(bars.home) ~= "function" then return false end
    local found, done = pcall(bars.home)
    return found and done == true
end
-- Super+Tab, in place of the workspaces. Games keep a workspace of
-- their own (atmosGames): from one, it goes back to the canvas.
function atmosCanvas.overview()
    local found, id = pcall(function() return tonumber(hl.get_active_workspace().id) end)
    if found and id == GAMES_WORKSPACE then hl.dispatch(hl.dsp.focus({ workspace = 1 })) return true end
    return atmosCanvas.fit()
end
atmosWorkspaces = atmosCanvas.overview -- its name in your own config until 25 Dec 2026
hl.bind("SUPER + mouse:272", function() superUsed() atmosCanvas.grab() end)
hl.bind("SUPER + Tab", atmosCanvas.overview)
hl.bind("SUPER + A", atmosCanvas.fit)
hl.bind("SUPER + 0", atmosCanvas.home)
hl.bind("SUPER + minus", function() atmosCanvas.zoom(1) end)
hl.bind("SUPER + equal", function() atmosCanvas.zoom(-1) end)
-- German, Nordic and other keyboards have a + key and no = key; and the number pad's, on any.
hl.bind("SUPER + plus", function() atmosCanvas.zoom(-1) end)
hl.bind("SUPER + KP_Add", function() atmosCanvas.zoom(-1) end)
hl.bind("SUPER + KP_Subtract", function() atmosCanvas.zoom(1) end)
-- The desktop clicked stays under the apps.
-- Hyprland brings a floating window clicked to the top, on every press and after
-- saying who has the keyboard (InputManager.cpp processMouseDownNormal), and the desktop covers the screen: a click on
-- it hid every app, and a drag of the canvas moved them out of sight. So after each press (atmosSnap.press), on the
-- loop's next turn, Hyprland done: the desktop, if it has the keyboard, back at the bottom. Not while Atmos has brought
-- it forward (a panel of its shown: hl.dsp.focus, 3) and no app has had the keyboard since: a click in that panel
-- leaves it in front.
local FOCUS_DISPATCH = 3
function atmosCanvas.noteActive(window, reason)
    if window == nil then return end
    if roleOf(window) == "desktop" then
        if reason == FOCUS_DISPATCH then atmosCanvas.desktopForward = true end
    elseif not atmosOwn(window) then
        atmosCanvas.desktopForward = false
    end
    atmosCanvas.syncKeepUnder()
end
-- Better than putting it back: the compositor refuses Hyprland's raise of the desktop while it stays under (keep_under),
-- so it never comes over the apps for a frame.
-- Let go while Atmos brings it forward: said as the desktop gets the keyboard (above), before
-- Atmos raises it. The timer below stays as well (keep_under held back: ATMOS_BARS_WITHOUT=keep).
function atmosCanvas.syncKeepUnder()
    local bars = atmosBars.compositor()
    if bars == nil or type(bars.keep_under) ~= "function" then return end
    local address = ""
    if not atmosCanvas.desktopForward then
        for kept, role in pairs(atmosWindows) do
            if role == "desktop" then address = kept break end
        end
    end
    if address == atmosCanvas.keptTold then return end
    local found, took = pcall(bars.keep_under, address)
    -- Not a window yet (said again next tick); "" always taken.
    if found and (took == true or address == "") then atmosCanvas.keptTold = address end
end
function atmosCanvas.lowerDesktop()
    local window = hl.get_active_window()
    if window == nil or roleOf(window) ~= "desktop" or atmosCanvas.desktopForward then return end
    pcall(function() hl.dispatch(hl.dsp.window.alter_zorder({ mode = "bottom", window = window })) end)
end
function atmosCanvas.afterPress()
    local found, make = pcall(function() return hl.timer end)
    if not found or type(make) ~= "function" then return end
    -- Kept until it's run (a timer let go may never be).
    local ok, timer = pcall(make, function()
        atmosCanvas.pressTimer = nil
        atmosCanvas.lowerDesktop()
    end, { timeout = 1, type = "oneshot" })
    if ok then atmosCanvas.pressTimer = timer end
end
-- Why a window was given the keyboard (Hyprland's Desktop::eFocusReason): a key, focuswindow (the taskbar, Alt+Tab,
-- the launcher: hl.dsp.focus), a switch to it. Not the pointer (1, 5), a window closing (13–15) or a workspace (11, 12).
local REVEAL_REASONS = { [2] = true, [3] = true, [8] = true, [9] = true }
local REVEAL_MARGIN = 24 -- points: left between it and the work area's edge
-- How far along one axis to move so [at, at + size] is in [from, from + span] (centred if it can't be).
local function intoView(at, size, from, span)
    if size + 2 * REVEAL_MARGIN >= span then return from + (span - size) / 2 - at end
    if at < from + REVEAL_MARGIN then return from + REVEAL_MARGIN - at end
    if at + size > from + span - REVEAL_MARGIN then return from + span - REVEAL_MARGIN - (at + size) end
    return 0
end
function atmosCanvas.reveal(window, reason)
    if not REVEAL_REASONS[reason] or window == nil or atmosMax.area == nil then return end
    local windows, here = atmosCanvas.windows(true), false
    for _, other in ipairs(windows) do
        if other.address == window.address then here = true end
    end
    local rect = here and rectOf(window)
    if not rect then return end
    -- In view enough (its middle on the work area): left where it is.
    local area = atmosMax.areaOf(window)
    local middleX, middleY = rect.x + rect.width / 2, rect.y + rect.height / 2
    if middleX >= area.x and middleX <= area.x + area.width and middleY >= area.y and middleY <= area.y + area.height then return end
    local dx = math.floor(intoView(rect.x, rect.width, area.x, area.width) + 0.5)
    local dy = math.floor(intoView(rect.y, rect.height, area.y, area.height) + 0.5)
    if dx == 0 and dy == 0 then return end
    -- By whole steps of the window grid, a little further in than it takes: the lines stay where the screen's edges want
    -- them.
    if atmosGrid.size > 0 then
        local step = atmosGrid.lines((atmosGrid.fine(window)))
        local function whole(by, size, span)
            if size + 2 * REVEAL_MARGIN >= span then return math.floor(by / step + 0.5) * step end
            return by < 0 and math.floor(by / step) * step or math.ceil(by / step) * step
        end
        dx, dy = whole(dx, rect.width, area.width), whole(dy, rect.height, area.height)
    end
    -- Each moved as Hyprland moves a window (animated): together, they glide as one view.
    for _, other in ipairs(windows) do
        pcall(function() hl.dispatch(hl.dsp.window.move({ x = dx, y = dy, relative = true, window = other })) end)
    end
end

-- ── Sort Windows ──
-- The launcher's `order`: Atmos works out where each goes (core/system/shell/order-windows.cjs), as that's no work for
-- the compositor's thread; here they're read, glided there, and put back as they were (`sort undo`).
atmosOrder = { before = nil, glide = nil, sorted = {} }
local ORDER_MS, ORDER_STEP = 380, 8
-- "atmos-order <the work area> <gap> <the grid's step> <whole pixels>; <address> <x> <y> <width> <height> <playing>; …", the
-- last used first, each with its title bar; "atmos-order zoomed" while the canvas comes back in from being zoomed out.
function atmosOrder.windows()
    if atmosCanvas.home() then return "atmos-order zoomed" end
    local windows = atmosCanvas.windows()
    local area = atmosMax.areaOf(windows[1])
    if area == nil then return "atmos-order none" end
    local fine = atmosGrid.fine(windows[1] or {})
    local step = atmosGrid.size > 0 and atmosGrid.lines(fine) or math.max(fine, math.floor(32 / fine + 0.5) * fine)
    local gap = atmosGrid.size > 0 and math.max(fine, math.floor(step / 2 / fine + 0.5) * fine) or step
    table.sort(windows, function(a, b) return (a.focus_history_id or 0) < (b.focus_history_id or 0) end)
    local said = { string.format("atmos-order %d %d %d %d %d %d %d", area.x, area.y, area.width, area.height, gap, step, fine) }
    for _, window in ipairs(windows) do
        -- One maximised wants the shape it had before.
        local here, before = rectOf(window), atmosMax.max[window.address]
        if here then
            local size = before or here
            said[#said + 1] = string.format("%s %.0f %.0f %.0f %.0f %d", window.address, here.x, here.y, size.width, size.height, window.inhibiting_idle and 1 or 0)
        end
    end
    return table.concat(said, ";")
end
-- Their sizes at once, their places eased, all together.
function atmosOrder.move(moves)
    atmosGrid.glide = nil
    local glide, passed = {}, 0
    atmosOrder.glide = glide
    local found, make = pcall(function() return hl.timer end)
    local function put(eased)
        for _, move in ipairs(moves) do
            local window = windowByAddress(move.address)
            if window then
                local x, y = math.floor(move.from.x + (move.to.x - move.from.x) * eased + 0.5), math.floor(move.from.y + (move.to.y - move.from.y) * eased + 0.5)
                if move.sized then
                    hl.dispatch(hl.dsp.window.move({ x = x, y = y + atmosBars.height(window), window = window }))
                else
                    move.sized = true
                    placeAt(window, { x = x, y = y, width = move.to.width, height = move.to.height })
                end
            end
        end
    end
    local function turn()
        if atmosOrder.glide ~= glide then return end
        passed = passed + ORDER_STEP
        -- Taken hold of meanwhile: there at once, not left halfway.
        local left = atmosSnap.pressed and 0 or 1 - math.min(1, passed / ORDER_MS)
        put(1 - left ^ 4)
        if left > 0 then
            local ok, timer = pcall(make, turn, { timeout = ORDER_STEP, type = "oneshot" })
            if ok then glide.timer = timer return end
            put(1)
        end
        atmosOrder.glide = nil
    end
    if not found or type(make) ~= "function" then passed = ORDER_MS end
    turn()
end
-- `places`: { { address, x, y, width, height }, … }. `again`: the same order put better, so `undo` goes back past it.
function atmosOrder.go(places, again)
    local moves, before = {}, {}
    for _, place in ipairs(places) do
        local address = place[1]
        local window = windowByAddress(address)
        local from = snappable(window) and (window.fullscreen or 0) == 0 and rectOf(window)
        if from then
            before[address] = { rect = from, max = atmosMax.max[address], snapped = atmosSnap.snapped[address] }
            atmosMax.max[address], atmosSnap.snapped[address] = nil, nil
            moves[#moves + 1] = { address = address, from = from, to = { x = place[2], y = place[3], width = place[4], height = place[5] } }
        end
    end
    if not again then atmosOrder.before, atmosOrder.off = before, atmosGrid.off end
    atmosGrid.off = { x = 0, y = 0 }
    atmosOrder.keep(places)
    atmosOrder.move(moves)
end
-- Two of them trade places: one dragged by its title and let go over another takes its place and size, and the other
-- its. Only among those put in order, so a window can still be laid over any other; Alt held, over these too. One
-- dragged out of the order is no longer of it; one stretched still is.
function atmosOrder.keep(places)
    atmosOrder.sorted = {}
    for _, place in ipairs(places) do atmosOrder.sorted[place[1]] = true end
end
local LOOK_MS = 30
-- A drag begun: what else is on the screen, and where. The compositor says nothing of the pointer away from the edges,
-- so it's looked at while this lasts.
function atmosOrder.taken(drag)
    if not atmosOrder.sorted[drag.address] or atmosSnap.state(windowByAddress(drag.address)) then return end
    drag.others = {}
    local from = drag.from
    for _, window in ipairs(atmosCanvas.windows()) do
        local rect = window.address ~= drag.address and rectOf(window)
        if rect then
            local apart = rect.x >= from.x + from.width or from.x >= rect.x + rect.width or rect.y >= from.y + from.height or from.y >= rect.y + rect.height
            table.insert(drag.others, { address = window.address, rect = rect, trades = apart and atmosOrder.sorted[window.address] and not atmosSnap.state(window) })
        end
    end
    local found, make = pcall(function() return hl.timer end)
    if not found or type(make) ~= "function" then return end
    local function look()
        if atmosSnap.drag ~= drag then return end
        local pointer = hl.get_cursor_pos()
        if pointer then atmosSnap.moved(pointer.x, pointer.y) end
        local ok, timer = pcall(make, look, { timeout = LOOK_MS, type = "oneshot" })
        if ok then drag.timer = timer end
    end
    look()
end
-- The one the window dragged would trade with, let go at (x, y), or nil: what's on top there, if it's of the order.
function atmosOrder.over(x, y)
    local drag, found = atmosSnap.drag, nil
    if not drag or not drag.others or atmosGrid.free then return nil end
    for _, other in ipairs(drag.others) do
        if x >= other.rect.x and x < other.rect.x + other.rect.width and y >= other.rect.y and y < other.rect.y + other.rect.height then
            found = other.trades and other or nil -- the one on top there: they're given from the bottom up
        end
    end
    return found
end
-- `window`, now at `now` and dragged from `from`, and `other` (atmosOrder.over).
function atmosOrder.trade(window, now, from, other)
    local with = windowByAddress(other.address)
    if not snappable(with) then return false end
    -- Placed here, so not the grid's to settle once it sees the button up.
    atmosGrid.rest[window.address], atmosGrid.rest[other.address] = nil, nil
    atmosSnap.pressed = false
    -- Nor maximised or snapped any more, if one was while it was dragged.
    for _, address in ipairs({ window.address, other.address }) do atmosMax.max[address], atmosSnap.snapped[address] = nil, nil end
    atmosOrder.move({ { address = window.address, from = now, to = other.rect }, { address = other.address, from = other.rect, to = from } })
    return true
end
function atmosOrder.undo()
    local before, moves = atmosOrder.before, {}
    atmosOrder.before = nil
    for address, was in pairs(before or {}) do
        local window = windowByAddress(address)
        local from = snappable(window) and (window.fullscreen or 0) == 0 and rectOf(window)
        if from then
            -- Maximised or snapped from here on, not once it's there: until it is, its size would be put on whole pixels (atmosGrid.tick).
            atmosMax.max[address], atmosSnap.snapped[address] = was.max, was.snapped
            moves[#moves + 1] = { address = address, from = from, to = was.rect }
        end
    end
    if #moves == 0 then return "atmos-order none" end
    atmosOrder.sorted = {}
    atmosGrid.off = atmosOrder.off
    atmosOrder.move(moves)
    return "atmos-order back"
end
-- What the buttons do (the compositor runs this with the window's address).
function atmosBars.act(address, action)
    local window = windowByAddress(address)
    -- Never one of Atmos's (no bar of the compositor's is ever on them: their own title bars do this).
    if window == nil or window.class == "atmos" then return end
    if action == "minimise" then minimiseFocusNext(window)
    elseif action == "maximise" then atmosMax.toggle(window)
    elseif action == "fullscreen" then hl.dispatch(hl.dsp.window.fullscreen({ mode = "fullscreen", action = "toggle", window = window }))
    elseif action == "close" then hl.dispatch(hl.dsp.window.close({ window = window })) end
end
-- A bar just appeared on a window (as it opened, or an X11 app's a moment
-- later): the bar kept on the screen, not above its top; a maximised one
-- placed again, bar and all.
function atmosBars.shown(address)
    local window = windowByAddress(address)
    if window == nil or not window.floating or (window.fullscreen or 0) ~= 0 then return end
    local area = atmosMax.areaOf(window)
    if atmosMax.max[address] and area then placeAt(window, area) return end
    local rect = outerRect(window)
    local top = area and area.y or 0
    if rect and rect.y < top then hl.dispatch(hl.dsp.window.move({ x = rect.x, y = top + atmosBars.height(window), window = window })) end
end
-- No bar on Steam (it draws its own); nor on its games (Hyprland never
-- resizes them: a bar would), which atmosGames.add says, as for the games you add.
hl.window_rule({ name = "atmos-bars-none-steam", match = { class = STEAM_CLASS }, ["atmos_bars:no_bar"] = true })

-- Hyprland keeps only these. Everything else (Alt+`, Alt+\, Ctrl+`,
-- Ctrl+Shift+`, Ctrl+R, Esc…) reaches Atmos.
-- Ctrl+Alt+Delete: a screen to lock, sleep, restart, shut down or log out
-- (Atmos's: pages/leave.js). Until 22 Dec it logged out at once, and
-- anyone with Windows' habit lost what they hadn't saved. Still the way out of
-- a stuck Atmos: pressed again, with the screen open or within 15 seconds of
-- asking for it (Atmos frozen, or gone: nothing opened), it logs out here in
-- the compositor, asking Atmos nothing. Twice within 0.4 s is one press.
-- The time is the key's own (superTap.key hears every key before its bind).
-- (atmosLeave is a global so Atmos and linux/tests/hyprland.test.cjs can reach it.)
atmosLeave = { open = false, asked = nil }
function atmosLeave.press()
    local now, asked = superTap.lastAt, atmosLeave.asked
    local since = asked and now - asked or nil
    if since and since >= 0 and since < 400 then return end
    if atmosLeave.open or (since and since >= 0 and since < 15000) then hl.dispatch(hl.dsp.exit()) return end
    atmosLeave.asked = now
    atmosTell("leave")
end
-- Atmos says it's on the screen, or away again (hypr.cjs leaveOpen).
function atmosLeave.set(open)
    atmosLeave.open = open == true
    if not atmosLeave.open then atmosLeave.asked = nil end
end
hl.bind("CTRL + ALT + Delete", atmosLeave.press)
-- The power button opens it too (atmos-run asks the system to leave the button to Atmos). Again does nothing: only
-- the keys log out of a stuck Atmos. Not on the lock screen. Held for seconds, the computer cuts the power itself.
hl.bind("XF86PowerOff", function() if not atmosLeave.open then atmosTell("leave") end end)
-- Super+L locks the screen (atmos-lock: hyprlock), as Atmos's lock does.
hl.bind("SUPER + L", hl.dsp.exec_cmd("/usr/bin/atmos-lock"))
-- Super+V: clipboard history, as Windows' (Atmos's: clipboard-history.cjs),
-- opened above the taskbar with the keyboard; again closes it. Said through
-- the compositor (atmosTell), as the switcher's keys are: atmos-control only
-- where it couldn't (18 Nov: three processes a press until then).
hl.bind("SUPER + V", function() atmosTell("clipboard") end)
-- Sort Windows (atmosOrder); again, back as they were.
hl.bind("SUPER + S", function() atmosTell("order") end)
-- Super+E: Files, and Ctrl+Shift+Esc: Device Monitor, as Windows' Explorer and Task Manager.
hl.bind("SUPER + E", function() atmosTell("files") end)
hl.bind("CTRL + SHIFT + Escape", function() atmosTell("device-monitor") end)
-- The volume keys (PipeWire's wpctl, up to 100%), on the lock screen too and
-- held down; Atmos shows the volume on its taskbar (taskbar-tray.js).
local VOLUME = "/usr/bin/wpctl set-volume -l 1 @DEFAULT_AUDIO_SINK@ "
hl.bind("XF86AudioRaiseVolume", hl.dsp.exec_cmd(VOLUME .. "5%+"), { locked = true, repeating = true })
hl.bind("XF86AudioLowerVolume", hl.dsp.exec_cmd(VOLUME .. "5%-"), { locked = true, repeating = true })
hl.bind("XF86AudioMute", hl.dsp.exec_cmd("/usr/bin/wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle"), { locked = true })
-- The media keys, on the lock screen too: to Atmos (media-keys.cjs,
-- for whatever is playing), through the compositor (atmosTell; atmos-control where it couldn't: 18 Nov, it was
-- always atmos-control, three processes a press). Taken here, so neither the
-- page nor Chromium's own media controls see them: one press, one action.
hl.bind("XF86AudioPlay",  function() atmosTell("play-pause") end, { locked = true })
hl.bind("XF86AudioPause", function() atmosTell("play-pause") end, { locked = true })
hl.bind("XF86AudioNext",  function() atmosTell("next") end,       { locked = true })
hl.bind("XF86AudioPrev",  function() atmosTell("previous") end,   { locked = true })
-- The snipping tool (Atmos's, through atmos-control): Super+Shift+S or Print
-- to drag an area or click a window; Super+Shift+F or Shift+Print for the
-- whole screen (Super+Shift+F for keyboards without Print).
-- The pointer is never in the picture. With software cursors (NVIDIA, two
-- GPUs: Hyprland's own choice here) it's drawn into every frame Hyprland
-- shows, and every capture is made from those (OpenGL.cpp saves its copy
-- after the cursor is drawn), so it's hidden first. Hyprland applies
-- cursor.invisible when it next looks: on its 500 ms ticker, or at once on
-- any key event (Renderer.cpp, keyboard.key). So it's hidden here, in the
-- bind, as the key goes down, and comes off the screen as the key comes up;
-- a frame later Atmos is told the screen can be taken ("snip-ready"), with
-- no wait of its own. A key held past the ticker: told after the tick.
-- Atmos shows the pointer again once it has the frame; if it never says,
-- it's shown here after 4 s. Showing it waits for Hyprland's next look too,
-- so while a snip runs cursor.hide_on_key_press is on as well: the key
-- coming up hides it "for typing", and Hyprland shows such a pointer the
-- moment the mouse moves (your own setting back once Atmos has its frame).
-- (atmosSnip is a global so linux/tests/hyprland.test.cjs can drive it.)
atmosSnip = { pending = nil, token = 0 }
local SNIP_FRAME_MS = 25   -- a frame drawn without the pointer before the capture
local SNIP_TICK_MS = 520   -- past Hyprland's cursor ticker, with no key event
local SNIP_SAFETY_MS = 4000
local function snipTimer(ms, fn)
    local found, make = pcall(function() return hl.timer end)
    if found and type(make) == "function" then pcall(make, fn, { timeout = ms, type = "oneshot" }) end
end
-- Your own hide_on_key_press, put back once the snip has its frame (or by the safety).
local function snipRestoreKeyHide()
    if atmosSnip.keyHide == nil then return end
    hl.config({ cursor = { hide_on_key_press = atmosSnip.keyHide } })
    atmosSnip.keyHide = nil
end
-- Its part of the snip's timeline, in the session's log ("[snip] …", beside Atmos's).
-- (atmosSnip.log is a function so linux/tests/hyprland.test.cjs can catch the lines.)
function atmosSnip.log(text)
    local file = io.open(sessionLog(), "a")
    if not file then return end
    file:write(os.date("%H:%M:%S"), " [snip] ", text, "\n")
    file:close()
end
function atmosSnip.fire(token)
    if atmosSnip.pending == nil or atmosSnip.pending.token ~= token then return end
    local word = atmosSnip.pending.word
    local held = atmosSnip.pending.held
    atmosSnip.pending = nil
    atmosSnip.log(string.format("%s: pointer hidden in the bind; %s; Atmos told (%s-ready)", word,
        held and string.format("the key came up %d ms after it went down, applied then", held) or "no key came up: after Hyprland's cursor tick", word))
    atmosTell(word .. "-ready")
    -- Shown again if Atmos never does (an Atmos that ended meanwhile).
    snipTimer(SNIP_SAFETY_MS, function()
        if atmosSnip.hiddenBy == token then
            atmosSnip.hiddenBy = nil
            hl.config({ cursor = { invisible = false } })
            snipRestoreKeyHide()
        end
    end)
end
function atmosSnip.begin(word)
    return function()
        atmosSnip.token = atmosSnip.token + 1
        local token = atmosSnip.token
        if atmosSnip.keyHide == nil then
            local found, value = pcall(function() return hl.get_config("cursor.hide_on_key_press") end)
            atmosSnip.keyHide = found and (value == true or value == 1)
        end
        hl.config({ cursor = { invisible = true, hide_on_key_press = true } })
        atmosSnip.pending = { word = word, token = token, downAt = atmosSnip.lastDown }
        atmosSnip.hiddenBy = token
        snipTimer(SNIP_TICK_MS, function() atmosSnip.fire(token) end)
    end
end
-- Every key, before the binds: the first to come up after the bind applies the hidden pointer.
function atmosSnip.key(_, timeMs, state)
    if state == 1 then atmosSnip.lastDown = timeMs end
    if state ~= 0 or atmosSnip.pending == nil or atmosSnip.pending.released then return end
    atmosSnip.pending.released = true
    if type(timeMs) == "number" and type(atmosSnip.pending.downAt) == "number" then atmosSnip.pending.held = timeMs - atmosSnip.pending.downAt end
    local token = atmosSnip.pending.token
    snipTimer(SNIP_FRAME_MS, function() atmosSnip.fire(token) end)
end
-- Atmos has its frame: the pointer is its again (hypr.cjs cursorVisible), nothing for the safety to do.
function atmosSnip.shown()
    atmosSnip.hiddenBy = nil
    snipRestoreKeyHide()
end
hl.bind("SUPER + SHIFT + S", atmosSnip.begin("snip"))
hl.bind("Print",             atmosSnip.begin("snip"))
hl.bind("SUPER + SHIFT + F", atmosSnip.begin("snip-screen"))
hl.bind("SHIFT + Print",     atmosSnip.begin("snip-screen"))

-- The screen recorder (/usr/bin/atmos-record, gpu-screen-recorder underneath):
-- Super+Shift+R starts it, and again stops it. It runs by itself, not in
-- Atmos, so it records a game whatever Atmos is doing.
hl.bind("SUPER + SHIFT + R", hl.dsp.exec_cmd("/usr/bin/atmos-record"))

-- Super tapped on its own toggles Atmos's command bar (atmos-control
-- launcher), as Alt+\ does. A release bind on Super_L fires whenever Super
-- comes up, Super+Shift+S included, so Atmos counts the keys pressed since
-- all were up (Hyprland hands every key to this before its binds): only a
-- stroke of one key, Super_L alone, opens it. Super_R is left alone.
-- (superTap is a global so linux/tests/hyprland.test.cjs can drive it.)
superTap = { held = 0, presses = 0, lastAt = 0 }
function superTap.key(_, timeMs, state)
    if state == 1 then
        -- A new stroke when nothing is held, or after a long quiet (a release
        -- missed while switching consoles leaves `held` behind).
        if superTap.held <= 0 or timeMs - superTap.lastAt > 5000 then
            superTap.held, superTap.presses = 0, 0
        end
        superTap.held = superTap.held + 1
        superTap.presses = superTap.presses + 1
    elseif state == 0 and superTap.held > 0 then
        superTap.held = superTap.held - 1
    end
    superTap.lastAt = timeMs
end
function superTap.released()
    if superTap.presses == 1 then atmosTell("launcher") end
    superTap.presses = 0
end
hl.bind("SUPER + Super_L", superTap.released, { release = true, non_consuming = true })

-- Alt+Tab: Atmos's switcher (switcher.cjs), as on Windows. Held, Tab moves
-- on and Shift+Tab back; letting go of Alt chooses. The keyboard stays with
-- the window you're in until you choose. Atmos acts only while its taskbar
-- is a window of its own; otherwise these do nothing.
-- Alt coming up is seen as a key (atmosSwitcher.key, below), as every key
-- reaches Lua before Hyprland's binds: a release bind on Alt alone isn't
-- enough, as Hyprland "shadows" every bind on a key still held once a bind
-- fires (Alt+Tab, with Alt held), so it never fires on its own (read in its
-- source: src/keybinds/Manager.cpp, m_shadowed). The release binds stay as
-- well, transparent (never shadowed); whichever comes first chooses.
-- (atmosSwitcher is a global so linux/tests/hyprland.test.cjs can drive it.)
atmosSwitcher = { active = false, binds = {} }
local function switcherSays(verb)
    atmosTell("switcher-" .. verb)
end
function atmosSwitcher.step(verb)
    return function()
        atmosSwitcher.active = true
        switcherSays(verb)
    end
end
function atmosSwitcher.released()
    if not atmosSwitcher.active then return end
    atmosSwitcher.active = false
    switcherSays("commit")
end
-- xkb's keycodes for Alt_L and Alt_R (evdev's 56 and 100, plus 8).
local ALT_KEYCODES = { [64] = true, [108] = true }
function atmosSwitcher.key(keycode, _, state)
    if state == 0 and ALT_KEYCODES[keycode] then atmosSwitcher.released() end
end
-- Alt+Tab's switcher opened to stay, nothing held (22 Dec): a click, or the arrows and Enter, chooses; Esc, a click
-- elsewhere or the same again lets go. For a mouse button of yours ("Your own config" at the end).
function atmosSwitcher.open() switcherSays("open") end
hl.bind("ALT + Tab", atmosSwitcher.step("next"), { repeating = true })
hl.bind("ALT + SHIFT + Tab", atmosSwitcher.step("previous"), { repeating = true })
for _, keys in ipairs({ "ALT + Alt_L", "ALT + Alt_R", "ALT + SHIFT + Alt_L", "ALT + SHIFT + Alt_R" }) do
    hl.bind(keys, atmosSwitcher.released, { release = true, non_consuming = true, transparent = true })
end
-- While Alt+Tab is open, its keys wherever the keyboard is (a
-- web page that kept it, say), with Alt held or not: Esc lets go, Enter
-- chooses, the arrows move, Delete closes the lit one's window. Binds of their own, on only while it's open:
-- Atmos turns them on and off with it (hypr.cjs switcherKeys), and off as it
-- starts (one left on by an Atmos that ended); they go off too as Atmos's
-- switcher or desktop window closes (window.close, above), and with
-- restack.
local SWITCHER_KEYS = {
    { "Escape", "cancel" }, { "Return", "commit" }, { "KP_Enter", "commit" }, { "Delete", "close" },
    { "Left", "left" }, { "Right", "right" }, { "Up", "up" }, { "Down", "down" },
}
for _, entry in ipairs(SWITCHER_KEYS) do
    local key, verb = entry[1], entry[2]
    for _, mods in ipairs({ "", "ALT + ", "SHIFT + ", "ALT + SHIFT + " }) do
        local bind = hl.bind(mods .. key, function() switcherSays(verb) end, { repeating = verb ~= "cancel" and verb ~= "commit" and verb ~= "close" })
        table.insert(atmosSwitcher.binds, bind)
    end
end
-- Everything behind it darker while it's up (25 Dec), fading down and back. Not on a quick tap, which would flash
-- the screen. The rule is on its window only meanwhile: Hyprland dims for a window below the screen too.
local DIM, DIM_AFTER, DIM_STEP = 0.5, 180, 16
local dimmed = { on = false, level = 0, turn = 0 }
local function dimRule(on)
    for _, window in ipairs(hl.get_windows() or {}) do
        if roleOf(window) == "switcher" then
            pcall(function() hl.dispatch(hl.dsp.window.set_prop({ prop = "dim_around", value = on and "1" or "0", window = window })) end)
        end
    end
end
function atmosSwitcher.dim(on)
    if on == dimmed.on then return end
    local found, make = pcall(function() return hl.timer end)
    if not found or type(make) ~= "function" then return end
    dimmed.on = on
    dimmed.turn = dimmed.turn + 1
    local mine = dimmed.turn
    local function step()
        if mine ~= dimmed.turn then return end
        local by = on and 0.04 or -0.08
        dimmed.level = math.max(0, math.min(DIM, dimmed.level + by))
        hl.config({ decoration = { dim_around = dimmed.level } })
        if dimmed.level > 0 and dimmed.level < DIM then
            dimmed.timer = make(step, { timeout = DIM_STEP, type = "oneshot" })
        elseif dimmed.level == 0 then
            dimRule(false)
        end
    end
    if not on then step() return end
    dimmed.timer = make(function()
        if mine ~= dimmed.turn then return end
        dimRule(true)
        step()
    end, { timeout = DIM_AFTER, type = "oneshot" })
end
-- On with Alt+Tab held (`holding`: Alt coming up chooses) or opened to stay; off as it goes.
function atmosSwitcher.keys(on, holding)
    for _, bind in ipairs(atmosSwitcher.binds) do
        if bind and bind.set_enabled then bind:set_enabled(on == true) end
    end
    atmosSwitcher.active = on == true and holding == true
    atmosSwitcher.dim(on == true)
end
atmosSwitcher.keys(false)

-- Every key, before Hyprland's binds: the Super tap's count, Alt coming up.
hl.on("input.keyboard.key", function(keycode, timeMs, state)
    superTap.key(keycode, timeMs, state)
    atmosSwitcher.key(keycode, timeMs, state)
    atmosSnip.key(keycode, timeMs, state)
    if keycode == 64 or keycode == 108 then atmosGrid.free = state == 1 end -- Alt, for the window grid
end)

-- Snapping (atmosSnap, above): Super and the arrows; Super+D the desktop;
-- the left button seen down and up (atmosGrid, atmosCanvas), passed on as it was
-- (never taken from the window clicked, with any modifier, under a
-- shortcut inhibitor too, never shadowing another bind).
for _, direction in ipairs({ "Left", "Right", "Up", "Down" }) do
    hl.bind("SUPER + " .. direction, function() atmosSnap.key(direction) end)
end
hl.bind("SUPER + D", atmosSnap.showDesktop)

local PASS_CLICK = { non_consuming = true, ignore_mods = true, dont_inhibit = true, transparent = true }
hl.bind("mouse:272", atmosSnap.press, PASS_CLICK)
hl.bind("mouse:272", atmosSnap.release, { release = true, non_consuming = true, ignore_mods = true, dont_inhibit = true, transparent = true })

-- Super+Shift+Q closes the window you're in (a pop-up, say), but never
-- Atmos's own: that would quit Atmos, and atmos-run would end the session.
-- Atmos's own are those it said are (atmosWindows), never a title: an app
-- titled as one of them closes like any other.
hl.bind("SUPER + SHIFT + Q", function()
    local window = hl.get_active_window()
    if window == nil or atmosOwn(window) then return end
    hl.dispatch(hl.dsp.window.close({ window = window }))
end)
-- Alt+F4, as Windows': the same, and with no window left (the desktop or the
-- taskbar has the keyboard) the shutdown screen, Shut down lit; it's still held
-- to choose. Never atmosLeave.press: pressed again and again to close
-- everything, it must not log out. Not while Alt+Tab is open.
hl.bind("ALT + F4", function()
    if atmosSwitcher.active then return end
    local window = hl.get_active_window()
    local role = window and roleOf(window)
    if window and not role then hl.dispatch(hl.dsp.window.close({ window = window })) return end
    if (window == nil or role == "desktop" or role == "taskbar") and not atmosLeave.open then atmosTell("leave-shutdown") end
end)

-- Your own config: ~/.config/hypr/atmos-local.lua (or under
-- $XDG_CONFIG_HOME), if you made one, run last, as Hyprland's Lua like this
-- file: your own binds and rules, kept through Atmos's updates. It's in
-- Hyprland's folder, not Atmos's, which Atmos and its extensions write to.
-- For example:
--   atmosGames.add("my-game", "^(mygame)$")    -- a native game, as Steam's
--   hl.bind("mouse:277", atmosCanvas.overview) -- a mouse button for every window in view
--   hl.bind("mouse:277", atmosSwitcher.open)   -- …or for Alt+Tab's windows, open until you choose
-- An error in it is written to the session's log and stops only it.
do
    local config = os.getenv("XDG_CONFIG_HOME") or ((os.getenv("HOME") or "") .. "/.config")
    local path = config .. "/hypr/atmos-local.lua"
    local file = io.open(path, "r")
    if file then
        file:close()
        -- What it says of the screens, kept: atmosScreens says it again with the main one at 0,0.
        local monitor = hl.monitor
        hl.monitor = function(spec)
            if type(spec) == "table" and type(spec.output) == "string" then
                local own = atmosScreens.own[spec.output] or {}
                for key, value in pairs(spec) do if key ~= "output" then own[key] = value end end
                atmosScreens.own[spec.output] = own
            end
            return monitor(spec)
        end
        local ran, problem = pcall(dofile, path)
        hl.monitor = monitor
        if not ran then
            local log = io.open(sessionLog(), "a")
            if log then log:write("[hyprland.lua] ", path, ": ", tostring(problem), "\n"); log:close() end
        end
    end
end

-- Read again with screens already there (`hyprctl reload`): none is announced then.
atmosScreens.settle()
