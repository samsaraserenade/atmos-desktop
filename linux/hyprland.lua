-- Atmos's compositor's config (/usr/share/atmos/hyprland.lua; the compositor
-- is Hyprland forked at 0.57.2, compositor/): one fullscreen Atmos, nothing
-- of Hyprland's own to see. No gaps, borders, rounding (but every window's
-- corners as Atmos says: atmosCorners), blur, animations, bar or wallpaper;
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
-- (atmosLua is a global so Atmos's `hyprctl eval` and linux/hyprland.test.cjs can read it.)
atmosLua = { contract = 12 }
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
-- (displayConf is a global so linux/hyprland.test.cjs can check it.)
-- Any size Settings offers or you pick, 16 to 128 (display-scale.cjs CURSOR_MIN, CURSOR_MAX).
local CURSOR_MIN, CURSOR_MAX = 16, 128
function displayConf()
    local saved = { scale = 1, autohide = false }
    local config = os.getenv("XDG_CONFIG_HOME") or ((os.getenv("HOME") or "") .. "/.config")
    local file = io.open(config .. "/atmos/display.conf", "r")
    if not file then return saved end
    local text = file:read("*a") or ""
    file:close()
    for line in text:gmatch("[^\n]+") do
        local scale = tonumber(line:match("^%s*scale%s+(%d+%.?%d*)%s*$"))
        if scale and scale >= 1 and scale <= 3 then saved.scale = scale end
        if line:match("^%s*taskbar%-autohide%s+1%s*$") then saved.autohide = true end
        -- A folder's name (display-scale.cjs CURSOR_THEME_NAME: the same pattern), no path.
        local theme = line:match("^%s*cursor%-theme%s+([%w][%w%._%+ %-]*)$")
        if theme then theme = theme:gsub("%s+$", "") end
        if theme and #theme <= 64 then saved.cursorTheme = theme end
        local size = tonumber(line:match("^%s*cursor%-size%s+(%d+)%s*$"))
        if size and size >= CURSOR_MIN and size <= CURSOR_MAX then saved.cursorSize = size end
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
-- XCursor's default. Hyprcursor themes aren't looked for, so one installed
-- later doesn't take over.
-- (cursorTheme is a global so linux/hyprland.test.cjs can check it.)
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

-- The keyboard layout atmos-session chose (Settings → Hotkeys → Keyboard's,
-- else the system's: the installer's or `localectl`'s; else us), as
-- xkbcommon's own XKB_DEFAULT_* variables. Checked again here: only XKB's
-- characters, up to four layouts. Settings changes it while you're logged
-- in through hyprctl eval (keyboard-layout.cjs).
-- (A global so linux/hyprland.test.cjs can check it.)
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
-- (A global so linux/hyprland.test.cjs can check it.)
function pointerSensitivity(scale)
    return math.max(-1, math.min(1, 1 / scale - 1))
end

-- Atmos's taskbar (54 points along the bottom, in Atmos's window): native
-- windows keep off it. Atmos's own window is fullscreen and ignores this.
-- With auto-hide on, nothing is kept.
local TASKBAR_HEIGHT = 54

-- One monitor, at its preferred mode and the saved scale, the taskbar's
-- space kept. Atmos changes them while you're logged in through hyprctl
-- eval (display-scale.cjs).
hl.monitor({
    output   = "",
    mode     = "preferred",
    position = "auto",
    scale    = DISPLAY.scale,
    reserved_area = { bottom = DISPLAY.autohide and 0 or TASKBAR_HEIGHT },
})

-- Atmos: started, and kept running, by atmos-run. Its keyring (unlocked at
-- login by PAM) and the portals for screen sharing and file pickers get the
-- session's variables.
hl.on("hyprland.start", function()
    hl.exec_cmd("/usr/bin/atmos-run")
    hl.exec_cmd("dbus-update-activation-environment --systemd WAYLAND_DISPLAY XDG_CURRENT_DESKTOP XDG_SESSION_TYPE")
    -- The shell windows' keeper (atmosShell, below), once Hyprland is running.
    if atmosShell then atmosShell.start() end
end)
-- This file read again (`hyprctl reload`): its Lua starts afresh and its
-- timers are gone, and "hyprland.start" doesn't come again, so the keeper's,
-- the edge guard's and maximise's ticks never ran (15 October: an app's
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
        -- ruled shadowless ("no-shadow-by-default"). Soft (29 October: "a bit
        -- harsh"; 60% black falling off fast until then): a wide, gentle
        -- falloff, a little below the window as if lit from above, lighter
        -- still on the windows without the keyboard.
        shadow   = { enabled = true, range = 40, render_power = 2, color = "rgba(0000004d)", color_inactive = "rgba(00000026)", offset = { 0, 6 } },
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
        -- keyboard moved on crossing between a floating window and a tiled
        -- one: Atmos's desktop window is under every floating app, so
        -- with 1 the pointer crossing onto the desktop took the keyboard.
        follow_mouse  = 2,
        float_switch_override_focus = 0,
        -- Raw mouse movement, like Windows with "Enhance pointer precision"
        -- off: no acceleration (libinput's flat profile), one count a real
        -- pixel at the saved scale (pointerSensitivity). For every mouse.
        accel_profile = "flat",
        sensitivity   = pointerSensitivity(DISPLAY.scale),
    },

    -- X11 programs (through XWayland) draw at the screen's own pixels
    -- rather than being stretched blurry at a fractional scale.
    xwayland = {
        force_zero_scaling = true,
    },

    cursor = {
        -- NVIDIA: a software cursor avoids an invisible or flickering one.
        no_hardware_cursors = true,
        -- XCursor themes only (XCURSOR_THEME, above): no hyprcursor theme takes over.
        enable_hyprcursor = false,
        -- The pointer stays where you put it: giving a window the keyboard
        -- (Atmos's command bar, the workspaces, a window chosen) never moves it.
        no_warps = true,
    },
})

-- Atmos's windows are class "atmos" (package.json desktopName). Its own
-- window, "ATMOS": fullscreen when it asks (Atmos without the shell's
-- windows, and a page's fullscreen video), otherwise the whole screen,
-- placed by Atmos itself (shell-host.cjs). Its startup splash, "Atmos",
-- fills the screen.
local ATMOS_CLASS = "^(atmos)$"
local ATMOS_TITLE = "^(Atmos|ATMOS)$"
-- The shell's own windows (shell-windows.cjs SHELL_TITLES).
-- (The sidebar's, step 7a: its own window, on every workspace, beside the taskbar.)
-- (The snipping tool's overlay, "Atmos Snip": the frozen screen to choose from, Atmos's own.)
-- (Extensions' effects, "Atmos Effects", SDK 1.12: the whole screen, over the apps, under the rest.)
-- (Notifications' pop-ups, "Atmos Notices": the bottom right corner, never taking the keyboard as they show.)
local SHELL_TITLE = "^(Atmos Taskbar|Atmos Command Bar|Atmos Switcher|Atmos Flyout|Atmos Sidebar|Atmos Snip|Atmos Effects|Atmos Inspector|Atmos Notices)$"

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
-- The command bar's, Alt+Tab's and the taskbar's flyouts' windows: made
-- once, as Atmos starts, and kept below the screen until they're shown
-- (Atmos moves them in and out, each the size of what it draws). They map
-- on the screen, drawing nothing, and are moved below it at once
-- (atmosShell.opened): one mapped below every screen has no monitor to take
-- its scale from, and Chromium stops on its first frame (8 October 2026: a
-- "move" rule here ended Atmos as it started; moving a mapped one away is
-- safe, as the shell spike found).
hl.window_rule({
    name     = "atmos-overlays",
    match    = { class = ATMOS_CLASS, title = "^(Atmos Command Bar|Atmos Switcher|Atmos Flyout|Atmos Snap|Atmos Inspector)$" },
    -- Their corners as they draw them (css/shell.css), so no blur shows past them; until Atmos says every
    -- window's (atmosCorners), as they open.
    rounding = 10,
})
-- The snipping tool's overlay: the whole screen, frozen, to choose from. It
-- draws the frame itself, so Hyprland blurs nothing behind it; square.
-- Notifications' pop-ups: each draws its own card on clear around it, so Hyprland blurs nothing behind the window.
hl.window_rule({
    name     = "atmos-notices",
    match    = { class = ATMOS_CLASS, title = "^(Atmos Notices)$" },
    no_blur  = true,
    rounding = 0,
})
hl.window_rule({
    name     = "atmos-snip",
    match    = { class = ATMOS_CLASS, title = "^(Atmos Snip)$" },
    no_blur  = true,
    rounding = 0,
})
-- Extensions' effects (SDK 1.12: rain, snow…): the whole screen, over every
-- app, never taking a click, a scroll or a key. Hyprland finds the window
-- under the pointer by its box, never its input region (Electron's empty one
-- went unheeded: docs/DECISIONS.md), and passes over a window with no_focus
-- (ViewHitTester.cpp), so clicks reach the window under it. No blur: Hyprland
-- would blur the whole screen behind it. An app titled so gets only what
-- would make it unusable to itself.
hl.window_rule({
    name     = "atmos-effects",
    match    = { class = ATMOS_CLASS, title = "^(Atmos Effects)$" },
    no_focus = true,
    no_blur  = true,
})
-- The snap preview (step 8): where a dragged window would go, drawn just
-- under it, so not pinned (Hyprland draws pinned windows over every other:
-- Renderer.cpp, "pinned always above"); put on the drag's workspace as it
-- shows (atmosSnap). Like the other overlays it maps on the screen and is
-- kept below it until shown, and never takes the keyboard, not even with
-- the pointer over it.
hl.window_rule({
    name             = "atmos-snap-preview",
    match            = { class = ATMOS_CLASS, title = "^(Atmos Snap)$" },
    no_initial_focus = true,
    no_focus         = true,
    no_anim          = true,
    no_shadow        = true,
})

-- Which windows are Atmos's own, by address, and what each is: "desktop"
-- (its own window, "ATMOS"), or one of the shell's: "taskbar", "bar" (the
-- command bar), "switcher", "flyout", "sidebar", "snap" (the snap preview)
-- or "snip". Atmos says so (hypr.cjs registerAtmos) once it knows a window
-- is its own, by its process (windows.cjs), and again after a config reload
-- (Hyprland starts Lua afresh). Never by class or title: any app chooses
-- both, and one titled "Atmos Taskbar" with class atmos was pinned over
-- every window, kept at the taskbar's place and spared by Super+Shift+Q. The
-- rules above still go by title, but give nothing an app can't have anyway
-- (floating, no keyboard as it maps, corners). Forgotten as a window closes:
-- Hyprland can give its address to the next window.
-- (atmosWindows is a global so Atmos's `hyprctl eval` and linux/hyprland.test.cjs can reach it.)
atmosWindows = {}
local SHELL_ROLES = { taskbar = true, bar = true, switcher = true, flyout = true, sidebar = true, snap = true, snip = true, inspector = true }
-- What Atmos said a window is, or nil.
local function roleOf(window)
    return window and window.address and atmosWindows[window.address] or nil
end

-- Backdrop Shadow (Settings → Appearance; Atmos's bindings.js): Hyprland's
-- shadow where Atmos wired it (main.js _tellShadow: atmosShadow.set): the
-- shell's windows by role, on or off; every other window -- Atmos's own
-- (its panels', Settings') and apps' -- while Windows has it (29 Oct), else
-- apps' by class, on while their app is wired; put back once neither, and
-- never touched otherwise. The rest of Atmos's (menus, the command bar, the
-- switcher…) never. A window takes it as it becomes one of Atmos's (hypr.cjs
-- registerAtmos) or as it opens. By property, which outranks the rules that
-- make every window shadowless.
-- (atmosShadow is a global so Atmos's `hyprctl eval` and linux/hyprland.test.cjs can reach it.)
atmosShadow = { roles = {}, classes = {}, lit = {}, windows = false }
local SHADOW_ROLES = { sidebar = true, taskbar = true }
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
-- (atmosShell is a global so linux/hyprland.test.cjs can drive it.)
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
-- window's was nil, so the edge guard never saw the pointer near the
-- taskbar and the keeper resized and moved every shell window each tick).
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
-- maximised, snapped and kept on the screen by this, the bar included.
local function outerRect(window)
    local x, y, w, h = at(window.at, 1), at(window.at, 2), at(window.size, 1), at(window.size, 2)
    if not (x and y and w and h) then return nil end
    local top = atmosBars and atmosBars.height(window) or 0
    return { x = x, y = y - top, width = w, height = h + top }
end
-- Something Hyprland hands Lua: its windows, monitors and workspaces are
-- objects (userdata, LuaMonitor.cpp, LuaWindow.cpp), read like tables but
-- never of type "table" (9 October: screenRect took the monitor for
-- nothing, so no drag ever reached a screen edge); places and sizes, and
-- the cursor's position, are plain tables.
local function object(value) local t = type(value) return t == "userdata" or t == "table" end
function atmosShell.keep(window, x, y, width, height)
    if window == nil or window.address == nil then return end
    local sized = realSize(width) and realSize(height)
    local place = { x = x, y = y, width = sized and width or nil, height = sized and height or nil }
    -- Off the screen for a fullscreen window (atmosTaskbar.place, below):
    -- where Atmos wants it now is where it goes back to, and until then it
    -- stays away (Atmos's own move, just before this in the same eval, is
    -- undone before anything is drawn).
    local hidden = atmosTaskbar and atmosTaskbar.hidden and atmosTaskbar.hidden[window.address]
    -- The fullscreen window gone already: Atmos's place stands, at once.
    if hidden and not atmosTaskbar.fullscreenShown() then
        atmosTaskbar.hidden[window.address] = nil
        hidden = nil
    end
    if hidden then
        local away = { x = place.x, y = hidden.away.y } -- below the screen, on the side Atmos chose
        atmosTaskbar.hidden[window.address] = { x = place.x, y = place.y, width = place.width, height = place.height, away = away }
        if place.width then hl.dispatch(hl.dsp.window.resize({ x = place.width, y = place.height, window = window })) end
        hl.dispatch(hl.dsp.window.move({ x = away.x, y = away.y, window = window }))
        atmosShell.kept[window.address] = { x = away.x, y = away.y, width = place.width, height = place.height }
        return
    end
    atmosShell.kept[window.address] = place
end
function atmosShell.check()
    local present = {}
    for _, window in ipairs(windowsNow()) do
        local kept = atmosShell.kept[window.address]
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
-- And never even begun: Hyprland 0.56 starts an edge drag on any window but
-- a fullscreen one (InputManager.cpp, resize_on_border), and shows the resize
-- cursor at its edges (hover_icon_on_border), with no rule to stop either for
-- one window (its window rules have none; a least and greatest size the same
-- only hold a drag, shell-host.cjs fixSize). So with the pointer near a shell
-- window's edge (within the grab area beyond it, and a margin to get there
-- first), or near the desktop window's (the screen's edges, the sidebar's
-- side) where no app window is, edge resizing is off, and back on away from
-- them: no resize cursor, no drag. Apps keep theirs everywhere else. Checked
-- every 20 ms (atmosShell.guardStart); each change has Hyprland pick the
-- cursor again at once (a move to where the pointer is), so one shown in the
-- moment before doesn't stay while the pointer rests (8 October: it showed at
-- the taskbar's edges). The shell's windows and the desktop window are those
-- Atmos said are its own (atmosWindows): an app titled as one keeps its edges.
local EDGE_REACH = 40 -- extend_border_grab_area (15), and room to be off before the pointer gets there
local GRAB = 15
atmosShell.edges = true
local function within(pos, window, reach)
    local r = outerRect(window)
    return r ~= nil and pos.x >= r.x - reach and pos.x <= r.x + r.width + reach and pos.y >= r.y - reach and pos.y <= r.y + r.height + reach
end
-- Within `reach` of a window's own edges, inside or out (a window covering the screen: its edges are the screen's).
local function nearEdge(pos, window, reach)
    if not within(pos, window, reach) then return false end
    local r = outerRect(window)
    return pos.x <= r.x + reach or pos.x >= r.x + r.width - reach or pos.y <= r.y + reach or pos.y >= r.y + r.height - reach
end
function atmosShell.edgeGuard(pos)
    if pos == nil then
        local found
        found, pos = pcall(function() return hl.get_cursor_pos() end)
        if not found then return end
    end
    if type(pos) ~= "table" or type(pos.x) ~= "number" or type(pos.y) ~= "number" then return end
    local okWs, active = pcall(function() return hl.get_active_workspace() end)
    local activeId = okWs and object(active) and active.id or nil
    local nearShell, desktop, overApp = false, nil, false
    for _, window in ipairs(hl.get_windows()) do
        local shown = window.mapped ~= false and window.hidden ~= true
            and (window.pinned or activeId == nil or (window.workspace and window.workspace.id == activeId))
        local role = roleOf(window)
        if shown and SHELL_ROLES[role] then
            if within(pos, window, EDGE_REACH) then nearShell = true break end
        elseif shown and role == "desktop" then
            desktop = window
        elseif role == "effects" then
            -- Extensions' effects: the whole screen, taking nothing (no_focus): neither the shell's edge nor an app's.
        elseif shown and within(pos, window, GRAB) then
            overApp = true -- an app's window (with its grab area) is where the pointer is: its own edges are its own
        end
    end
    if not nearShell and desktop and not overApp and nearEdge(pos, desktop, EDGE_REACH) then nearShell = true end
    if nearShell == atmosShell.edges then
        if atmosSnap and atmosSnap.pressed and atmosSnap.log then
            atmosSnap.log(string.format("edge guard during a press: resizing at edges %s at %d,%d, the pointer moved to where it is", nearShell and "off" or "on", math.floor(pos.x + 0.5), math.floor(pos.y + 0.5)))
        end
        atmosShell.edges = not nearShell
        hl.config({ general = { resize_on_border = atmosShell.edges } })
        -- The cursor picked again now, not at the pointer's next move.
        pcall(function() hl.dispatch(hl.dsp.cursor.move({ x = pos.x, y = pos.y })) end)
    end
end
-- Maximised, Atmos's way (8 October 2026): a window asking to be maximised
-- (its own button, Atmos's title bar, a double-click) becomes an ordinary
-- floating window the size of the work area, the screen above the taskbar
-- and beside a shown sidebar (Atmos says which: hypr.cjs workArea), and
-- asking again puts it back where it was. Hyprland's own maximised state
-- is a kind of fullscreen in 0.56: it hides every other unpinned window on
-- the workspace (Atmos's desktop window, its sidebar with it, went black)
-- and draws a floating window given the keyboard over it until its
-- fullscreen is set again (one clicked stayed drawn on top after the
-- maximised one was brought back, the clicks going to the other). A real
-- fullscreen (a game, a video) is left as it is. Done on the next tick,
-- not inside Hyprland's own fullscreen event.
-- (atmosMax is a global so linux/hyprland.test.cjs can drive it.)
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
function atmosMax.maximise(window)
    local area = atmosMax.area
    if area == nil or window == nil or atmosOwn(window) or not window.floating then return false end
    if window.fullscreen == MAXIMISED then hl.dispatch(hl.dsp.window.fullscreen({ mode = "maximized", action = "unset", window = window })) end
    -- Where it goes back to: where it was, unless that was already (nearly) the whole area, as an app that opens at the
    -- screen's size does (6 Dec, the user: Steam's maximise did nothing, "it's never in a window"); then centred.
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
-- The work area changed (the sidebar shown or hidden, the taskbar hiding itself, a scale): maximised windows follow it.
function atmosMax.setArea(x, y, width, height)
    local before = atmosMax.area
    atmosMax.area = { x = x, y = y, width = width, height = height }
    for address in pairs(atmosMax.max) do
        local window = windowByAddress(address)
        if window then placeAt(window, atmosMax.area) end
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
            local r = outerRect(window)
            if r and realSize(at(window.size, 1)) and realSize(at(window.size, 2)) then atmosMax.last[address] = r end
        end
    end
    for _, list in ipairs({ atmosMax.max, atmosMax.last, atmosMax.pending, atmosSnap and atmosSnap.snapped or {}, atmosMax.square,
                            atmosMax.said, atmosBars and atmosBars.told or {} }) do
        for address in pairs(list) do if not present[address] then list[address] = nil end end
    end
    if atmosSnap and atmosSnap.state then atmosMax.squareCorners() end
end
-- Every window's corners (27 October: "Could you add a slider for window
-- roundness", every window): Settings → Appearance → Style's Corners, the
-- theme's, which Atmos says (main.js _tellCorners, hypr.cjs corners), 10
-- until it does. Square while maximised, snapped, tiled (edge to edge with
-- the others) or fullscreen, as Windows 11 draws them; Atmos's own pages
-- square their drawn corners too (main.js _tellSquare). Atmos's menus (the
-- command bar, Alt+Tab, the taskbar's flyouts, the snap preview) are round
-- as they draw themselves (css/shell.css: --window-radius); the taskbar, the
-- sidebar, the snip and the desktop square always.
-- Set on each window by property, said to Hyprland only on a change
-- (atmosMax.said: what each was told), never "unset": in Hyprland 0.56 a
-- set_prop value replaces a rule's too (COverridableVar's operator=, every
-- priority), so "unset" after "0" left decoration.rounding, 0 (24 October:
-- Finance's and the Terminal's windows square for good once maximised and
-- put back). A window with Atmos's bar (atmosBars): the compositor is told which
-- it is (its edge: none maximised, square snapped).
-- (atmosCorners is a global so Atmos's `hyprctl eval` and
-- linux/hyprland.test.cjs can reach it.)
atmosCorners = { px = 10 }
local ROUND_ROLES = { bar = true, switcher = true, flyout = true, snap = true, inspector = true }
function atmosCorners.set(px)
    if type(px) ~= "number" or px ~= px then return end
    atmosCorners.px = math.max(0, math.min(24, math.floor(px + 0.5)))
    if atmosSnap and atmosSnap.state and atmosMax.squareCorners then atmosMax.squareCorners() end
end
-- Each app's window square now (maximised, snapped, tiled, fullscreen), for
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

-- Snapping, as on Windows (step 8). A window goes to a half or a quarter of
-- the work area (the screen above the taskbar, beside a shown sidebar:
-- atmosMax.area, which Atmos says), or is maximised (Atmos's way, above):
--   - dragged by its title until the pointer meets the screen's edge: the
--     left or right half, a quarter near a corner, maximised at the top;
--     Atmos's snap preview shows where (atmos-control snap-preview-<zone>,
--     shell-host.cjs) and the window goes there when you let go;
--   - Super+Left/Right/Up/Down (SNAP_KEYS, below);
--   - a layout chosen in the flyout of an Atmos window's maximise button
--     (hypr.cjs snapWindow).
-- Dragged off again, or put back with the keys, it gets back the size it
-- had before. Hyprland 0.56 tells Lua nothing of a drag, so Atmos sees one
-- itself: the left button (a bind that passes every click on, pressed and
-- let go) and, while it's down, the window with the keyboard moving with
-- the pointer at its size (a window resized at its edge changes size).
-- (atmosSnap is a global so linux/hyprland.test.cjs can drive it.)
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
-- (A global so linux/hyprland.test.cjs can see it.)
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
    local leftEdge = pos.x <= screen.x + SNAP_EDGE
    local rightEdge = pos.x >= screen.x + screen.width - 1 - SNAP_EDGE
    local topEdge = pos.y <= screen.y + SNAP_EDGE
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
    if not (realSize(at(window.size, 1)) and realSize(at(window.size, 2))) then return nil end
    return outerRect(window)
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
    local area = atmosMax.area
    if here and area and here.width >= area.width * 0.9 and here.height >= area.height * 0.9 then return centred(area) end
    return here
end
-- To `zone` ("top": maximised); `before`, where it was before a drag began.
function atmosSnap.snap(window, zone, before)
    if not snappable(window) or atmosMax.area == nil then return false end
    local address = window.address
    local back = beforeOf(window, before)
    if zone == "top" then
        atmosSnap.snapped[address] = nil
        if back then atmosMax.last[address] = back end
        atmosMax.max[address] = nil
        return atmosMax.maximise(window)
    end
    local rect = atmosSnap.rect(zone, atmosMax.area)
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
        if window and inZone(rectOf(window), snapped.rect) then
            snapped.rect = atmosSnap.rect(snapped.zone, area)
            if snapped.rect then placeAt(window, snapped.rect) end
        else
            atmosSnap.snapped[address] = nil
        end
    end
end
-- The snapped or maximised state a window is in ("top" maximised), or nil.
function atmosSnap.state(window)
    if window == nil then return nil end
    if atmosMax.max[window.address] then return "top" end
    local snapped = atmosSnap.snapped[window.address]
    if snapped and inZone(rectOf(window), snapped.rect) then return snapped.zone end
    return nil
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
-- With the keyboard on Atmos's own desktop (a click on the desktop or the canvas, the last app closed; 6 Dec, the user:
-- "sometimes it just does nothing") the keys take the app window used last on the workspace, and give it the keyboard.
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

-- What snapping sees, in the session's log (Atmos's own:
-- ~/.local/state/atmos/session.log, "[snap] …"), a line per step of a drag
-- and none for a plain click: the button seen down and up, the drag seen
-- (or why not), the pointer at an edge and the zone, the preview said,
-- what was done as it was let go; and a window seen moving with the
-- pointer while the button wasn't seen down. Appended, never read.
-- (atmosSnap.log is a function so linux/hyprland.test.cjs can catch the lines.)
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
local function point(pos) return pos and string.format("%d,%d", math.floor(pos.x + 0.5), math.floor(pos.y + 0.5)) or "?" end
local function box(rect) return rect and string.format("%d,%d %dx%d", rect.x, rect.y, rect.width, rect.height) or "?" end
-- A window as the log names it: its class (control characters out: it's any app's), address, rect, floating.
-- Never its title: what you're reading or writing (a page, a document, a chat) has no place in the log.
local function named(window)
    if window == nil then return "no window" end
    local class = tostring(window.class):gsub("%c", " "):sub(1, 80)
    local x, y, w, h = at(window.at, 1), at(window.at, 2), at(window.size, 1), at(window.size, 2)
    return string.format("%s (%s) at %s,%s %sx%s%s%s", class, tostring(window.address),
        tostring(x), tostring(y), tostring(w), tostring(h), window.floating and "" or ", tiled", (window.fullscreen or 0) ~= 0 and ", fullscreen" or "")
end
local function moved(a, b) return a and b and (math.abs(a.x - b.x) + math.abs(a.y - b.y)) or 0 end

-- The preview Atmos draws (shell-host.cjs places it), said only as it
-- changes; as it shows, its window is put on the dragged window's
-- workspace, just under it (the window Atmos said is its "snap").
local function showPreview(zone, dragged)
    if zone == atmosSnap.preview then return end
    atmosSnap.preview = zone
    if zone and dragged then
        for _, window in ipairs(hl.get_windows()) do
            if roleOf(window) == "snap" then
                local id = dragged.workspace and dragged.workspace.id
                if type(id) == "number" and id >= 1 and not (window.workspace and window.workspace.id == id) then
                    hl.dispatch(hl.dsp.window.move({ workspace = id, follow = false, window = window }))
                end
                hl.dispatch(hl.dsp.window.alter_zorder({ mode = "top", window = window }))
                hl.dispatch(hl.dsp.window.alter_zorder({ mode = "top", window = dragged }))
            end
        end
    end
    atmosTell("snap-preview-" .. (zone or "none"))
    atmosSnap.log("preview said: " .. (zone or "none"))
end
-- The left button down (anywhere: the bind passes it on) and up.
local function cursorNow()
    local found, pos = pcall(function() return hl.get_cursor_pos() end)
    if found and type(pos) == "table" and type(pos.x) == "number" and type(pos.y) == "number" then return pos end
    return nil
end
function atmosSnap.press()
    -- The desktop clicked: back under the apps once Hyprland has raised it (atmosCanvas, the desktop as a canvas).
    if atmosCanvas and atmosCanvas.afterPress then atmosCanvas.afterPress() end
    atmosSnap.pressed = true
    atmosSnap.drag = nil
    local pos = cursorNow()
    atmosSnap.pressAt = pos and { x = pos.x, y = pos.y } or nil
    atmosSnap.ticks = 0
    atmosSnap.gesture = false -- the pointer moved far enough while down to be logged
end
function atmosSnap.release()
    local drag = atmosSnap.drag
    local ticks, gesture, pressAt = atmosSnap.ticks or 0, atmosSnap.gesture, atmosSnap.pressAt
    atmosSnap.pressed, atmosSnap.drag = false, nil
    local zone = atmosSnap.preview
    local pos = cursorNow()
    -- Logged for a drag, or a press and let go far apart (a drag not seen).
    local logged = gesture or (drag and drag.moving) or moved(pressAt, pos) >= 8
    if logged then
        local window = drag and drag.address and windowByAddress(drag.address)
        atmosSnap.log(string.format("button up at %s (down at %s, %d ticks of 20 ms between): %s; zone %s; %s", point(pos), point(pressAt), ticks,
            drag == nil and "no tick saw the button down" or (drag.none and "the window with the keyboard can't snap") or (drag.moving and "dragging" or "not seen dragging"),
            tostring(zone), drag and drag.address and named(window) or named(hl.get_active_window())))
    end
    showPreview(nil)
    if drag == nil or not drag.moving then return end
    local window = windowByAddress(drag.address)
    if not snappable(window) then atmosSnap.log("not snapped: " .. named(window) .. " can't snap now") return end
    if zone then
        local done = atmosSnap.snap(window, zone, drag.from)
        atmosSnap.log(string.format("snapped to %s: %s (%s)", zone, tostring(done), box(atmosSnap.rect(zone, atmosMax.area))))
        return
    end
    -- Dragged off a half, a quarter or maximised: its size from before, the
    -- pointer as far across it as it was across the window it took hold of
    -- (Hyprland moves a window at the size it began with: Lua can't change
    -- where a drag holds it, so this comes as it's let go).
    local back = (atmosSnap.snapped[drag.address] or atmosMax.max[drag.address]) and beforeOf(window) or nil
    atmosSnap.snapped[drag.address], atmosMax.max[drag.address] = nil, nil
    local now, found, pos = rectOf(window), pcall(function() return hl.get_cursor_pos() end)
    if not back or not now or not found or type(pos) ~= "table" then return end
    local across = (drag.cursor.x - drag.from.x) / math.max(1, drag.from.width)
    local x = math.floor(pos.x - across * back.width + 0.5)
    local area = atmosMax.area
    if area then x = math.max(area.x - back.width + 64, math.min(area.x + area.width - 64, x)) end
    placeAt(window, { x = x, y = now.y, width = back.width, height = back.height })
    atmosSnap.log("dragged off: its size back, " .. box({ x = x, y = now.y, width = back.width, height = back.height }))
end
-- Every 20 ms with the guard (atmosShell.fast): while the button is down,
-- the window that has the keyboard as the drag began is watched; once it
-- moves with the pointer at its own size it's being dragged, and the
-- preview follows the pointer to the screen's edges.
function atmosSnap.tick()
    if not atmosSnap.pressed then atmosSnap.unseen() return end
    local pos = cursorNow()
    if not pos then return end
    atmosSnap.ticks = (atmosSnap.ticks or 0) + 1
    local drag = atmosSnap.drag
    -- The pointer gone 8 points from where the button went down: a drag, or meant as one; what's seen is logged from here.
    local first = not atmosSnap.gesture and moved(atmosSnap.pressAt, pos) >= 8
    if first then atmosSnap.gesture = true end
    if drag == nil then
        local window = hl.get_active_window()
        local from = snappable(window) and rectOf(window) or nil
        atmosSnap.drag = from and { address = window.address, from = from, cursor = { x = pos.x, y = pos.y } } or { none = true, window = named(window) }
        return
    end
    if drag.none then
        if first then atmosSnap.log(string.format("button down at %s, pointer now %s: the window with the keyboard can't snap: %s", point(atmosSnap.pressAt), point(pos), drag.window)) end
        return
    end
    local window = windowByAddress(drag.address)
    local now = window and rectOf(window)
    if not now then atmosSnap.drag = { none = true, window = "gone" } atmosSnap.log("the window dragged went") showPreview(nil) return end
    local dx, dy = now.x - drag.from.x, now.y - drag.from.y
    local sameSize = near(now.width, drag.from.width) and near(now.height, drag.from.height)
    -- With the pointer: a window placed by something else meanwhile isn't a drag.
    local withPointer = math.abs(dx - (pos.x - drag.cursor.x)) <= 8 and math.abs(dy - (pos.y - drag.cursor.y)) <= 8
    if first then
        atmosSnap.log(string.format("button down at %s, pointer now %s; first seen at %s with %s, from %s; now %s (same size %s, moved with the pointer %s)",
            point(atmosSnap.pressAt), point(pos), point(drag.cursor), named(window), box(drag.from), box(now), tostring(sameSize), tostring(withPointer)))
    end
    if not drag.moving and sameSize and withPointer and (math.abs(dx) >= 2 or math.abs(dy) >= 2) then
        drag.moving = true
        atmosSnap.log(string.format("dragging: moved %d,%d with the pointer", dx, dy))
    end
    if drag.moving then
        local screen = screenRect()
        local zone = atmosMax.area and atmosSnap.zoneAt(pos, screen) or nil
        if zone ~= drag.zone then
            drag.zone = zone
            atmosSnap.log(string.format("pointer at %s on the screen %s (work area %s): zone %s", point(pos), box(screen), box(atmosMax.area), tostring(zone)))
        end
        showPreview(zone, window)
    end
end
-- With the button not seen down: the window with the keyboard moving with
-- the pointer at its size (Hyprland's drag, unseen by the binds) is logged,
-- once each time it starts moving.
function atmosSnap.unseen()
    local window = hl.get_active_window()
    local pos = cursorNow()
    local rect = window and window.floating and rectOf(window) or nil
    local last = atmosSnap.lastSeen
    atmosSnap.lastSeen = rect and pos and { address = window.address, rect = rect, pos = { x = pos.x, y = pos.y } } or nil
    if not (last and rect and pos and last.address == window.address) then atmosSnap.unseenSaid = false return end
    local dx, dy = rect.x - last.rect.x, rect.y - last.rect.y
    local px, py = pos.x - last.pos.x, pos.y - last.pos.y
    local withPointer = (math.abs(dx) >= 2 or math.abs(dy) >= 2) and math.abs(dx - px) <= 2 and math.abs(dy - py) <= 2
        and near(rect.width, last.rect.width) and near(rect.height, last.rect.height)
    -- Said once while it keeps moving with the pointer; again after it stops.
    if withPointer and not atmosSnap.unseenSaid then
        atmosSnap.log(string.format("%s moving with the pointer (at %s), but the left button wasn't seen down", named(window), point(pos)))
    end
    atmosSnap.unseenSaid = withPointer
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

-- rev/restack (hypr.cjs rescue): whatever got stuck put right without a
-- log-out. A window Hyprland maximised becomes Atmos's maximise; a window
-- covering its workspace (fullscreen) with another let over it is set so
-- again, so what's drawn on top takes the clicks (not a game's, on 3: a game
-- resized under it draws in a corner); edge resizing back on; Alt+Tab's keys
-- let go.
function atmosShell.rescue()
    local all = hl.get_windows()
    for _, window in ipairs(all) do
        if window.fullscreen == MAXIMISED and window.floating and not atmosOwn(window) then atmosMax.pending[window.address] = true end
    end
    atmosMax.tick()
    for _, window in ipairs(hl.get_windows()) do coverAgain(window, all) end
    atmosShell.edges = true
    hl.config({ general = { resize_on_border = true } })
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
-- float_switch_override_focus to 0 (crossing between a floating window and a
-- tiled one, the desktop). Put back exactly as they were once none is open;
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

-- Extensions' effects (SDK 1.12) over the apps but under the rest of the
-- shell: Hyprland draws pinned windows after the others, in their stacking
-- order (Renderer.cpp), and a window maps on top, so the effects' window,
-- opened after the taskbar and the sidebar, covered them. Lowered under
-- every other pinned window whenever one is under it (bottom of the stack;
-- pinned, it stays over the apps). Only then: each change moves the pointer
-- (alter_zorder simulates a move).
atmosEffects = {}
function atmosEffects.keepUnder()
    local effects, pinnedBelow = nil, false
    for _, window in ipairs(windowsNow()) do
        local role = roleOf(window)
        if role == "effects" then effects = window
        elseif effects == nil and window.pinned then pinnedBelow = true end
    end
    if effects ~= nil and pinnedBelow then hl.dispatch(hl.dsp.window.alter_zorder({ mode = "bottom", window = effects })) end
end
-- What the effects are told (hypr.cjs effectsReport, read by main.js
-- several times a second while one runs): where the apps' windows on the
-- shown workspace are, bottom to top, their title bars included (and each
-- one's address and stable id, which main.js turns into an id of the
-- effects' own, so they see the same window move: never whose), the
-- taskbar's top while it's on the screen, whether a fullscreen window is
-- shown, and the workspace's id (a window gone while it stayed the same was
-- closed or minimised, not left on another). Raised as an error, so
-- `hyprctl eval` hands it back (as hypr.cjs luaReport). Never Atmos's own
-- shell windows, the desktop window, a pinned or fullscreen one; one
-- Hyprland maximises (fullscreen 1) is there, covering the work area.
function atmosEffects.report()
    local workspace = hl.get_active_workspace()
    local id = workspace and workspace.id
    local full = workspace ~= nil and workspace.has_fullscreen == true and (workspace.fullscreen_mode or 0) >= 2
    local rects, floor, screen = {}, -1, screenRect()
    for _, window in ipairs(hl.get_windows()) do
        local role = roleOf(window)
        if role == "taskbar" then
            local y = at(window.at, 2)
            if y and y >= 0 and (screen == nil or y < screen.height) then floor = math.floor(y) end
        elseif role == nil and not window.pinned and window.hidden ~= true and window.workspace and window.workspace.id == id and (window.fullscreen or 0) < 2 then
            local r = outerRect(window)
            if r and r.width > 0 and r.height > 0 and #rects < 64 then
                -- Its address and stable id only so Atmos can tell it's the same window as it moves (main.js gives the effect an id of
                -- its own for it), and put an effect's art on it (hl.atmos.art(), by the stable id: never another window's).
                rects[#rects + 1] = string.format("%s:%d,%d,%d,%d,%d", tostring(window.address), math.floor(tonumber(window.stable_id) or 0),
                    math.floor(r.x), math.floor(r.y), math.floor(r.width), math.floor(r.height))
            end
        end
    end
    error(string.format("atmos-effects %d %d w%d %s", full and 1 or 0, floor, math.floor(tonumber(id) or 0), table.concat(rects, ";")), 0)
end

-- Atmos's own windows on whole pixels (29 October: "sometimes when moving
-- the window, the window edge border kinda gets cut off and doesn't show").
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
-- (atmosGrid is a global so linux/hyprland.test.cjs can drive it.)
atmosGrid = { seen = {}, tried = {} }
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
function atmosGrid.tick()
    local present = {}
    for _, window in ipairs(windowsNow()) do
        local address = window.address
        local x, y, w, h = at(window.at, 1), at(window.at, 2), at(window.size, 1), at(window.size, 2)
        if window.class == "atmos" and snappable(window) and (window.fullscreen or 0) == 0 and not tostring(window.title):find("^Atmos ")
            and not atmosMax.max[address] and not atmosSnap.state(window) and x and y and realSize(w) and realSize(h) then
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

function atmosShell.tick()
    if atmosShell.paused then return end
    -- The desktop kept under the apps by the compositor, once Atmos has said which window it is (atmosCanvas).
    if atmosCanvas and atmosCanvas.syncKeepUnder then atmosCanvas.syncKeepUnder() end
    -- What a fullscreen window sent away comes back the moment none is shown,
    -- whatever ended it (left fullscreen, closed, another workspace), never
    -- waiting on Atmos to notice (9 October: the sidebar stayed away).
    if atmosTaskbar and atmosTaskbar.restore then atmosTaskbar.restore() end
    -- One read of the windows for the rest of the tick (after the restore,
    -- which moves them). What the tick itself moves is Atmos's own windows,
    -- which the parts after check() pass over.
    tickWindows = hl.get_windows() or {}
    local ok, failed = pcall(function()
        atmosShell.check()
        atmosMax.tick()
        atmosGrid.tick()
        atmosEffects.keepUnder()
    end)
    tickWindows = nil
    if not ok then error(failed, 0) end
    if atmosBars and atmosBars.glass then atmosBars.glass() end
end

-- While the screen is locked (Atmos says so as atmos-lock tells it: hypr.cjs
-- shellPaused) the timers do nothing: nothing of the shell can be seen or
-- dragged. Atmos says unlocked as it starts too, so a lock it never saw end
-- (Atmos restarted meanwhile) doesn't leave them stopped.
atmosShell.paused = false
function atmosShell.pause(on)
    atmosShell.paused = on == true
    if not atmosShell.paused then atmosShell.lastGuard = nil end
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
-- but isn't (6 Dec, the user: Super+arrows did nothing to the Terminal). The keyboard goes to the app used last on the
-- workspace, else Atmos's desktop; focusing either hides the minimised workspace again. Put back, a window is moved
-- off it first (the taskbar, Alt+Tab), so it's never here then.
local function keyboardOffMinimised(window)
    if not (window and window.workspace and window.workspace.name == MINIMISED_WORKSPACE) then return false end
    local ok, workspace = pcall(hl.get_active_workspace)
    local id = ok and object(workspace) and workspace.id or nil
    local target = lastAppWindow(id, window.address)
    if target == nil then
        for _, other in ipairs(hl.get_windows()) do
            if roleOf(other) == "desktop" and other.workspace and other.workspace.id == id then target = other end
        end
    end
    if target then hl.dispatch(hl.dsp.focus({ window = target })) end
    atmosSnap.log("a minimised window was given the keyboard (" .. (window.class or "?") .. " " .. tostring(window.address) .. "): to "
        .. (target and ((target.class or "?") .. " " .. tostring(target.address)) or "nothing"))
    return true
end
function atmosShell.activated()
    local window = hl.get_active_window()
    if keyboardOffMinimised(window) then return end
    local address = window and window.address or nil
    if address == atmosShell.active then return end
    atmosShell.active = address
    if window and not atmosOwn(window) then coverAgain(window, hl.get_windows()) end
end

-- Every 20 ms: the edge guard, and a drag watched for snapping (atmosSnap).
-- With the button up and the pointer where it was, only every 12th time
-- (~250 ms: a window moved under a resting pointer): the resize cursor and a
-- drag both need the pointer to move or the button to go down first.
local GUARD_IDLE_TICKS = 12
function atmosShell.fast()
    if atmosShell.paused then return end
    local pos = cursorNow()
    local last = atmosShell.lastGuard
    local still = pos ~= nil and last ~= nil and not atmosSnap.pressed and last.x == pos.x and last.y == pos.y
    if still and last.skipped < GUARD_IDLE_TICKS - 1 then
        last.skipped = last.skipped + 1
    else
        atmosShell.lastGuard = pos and { x = pos.x, y = pos.y, skipped = 0 } or nil
        atmosShell.edgeGuard(pos)
        atmosSnap.tick()
    end
    if atmosShell.activeChanged then
        atmosShell.activeChanged = false
        atmosShell.activated()
    end
end

-- An overlay just mapped (on the screen, drawing nothing): below the screen
-- at once, until Atmos shows it (and keeps it where it puts it: hypr.cjs
-- keepWindow). Found by its title: it maps before Atmos can say it's its own
-- (atmosWindows), and left there its empty glass would show, blurred, for a
-- moment as Atmos starts. So that's all a title gets: moved below the screen
-- as windows open, never kept, pinned or spared by Super+Shift+Q (an app
-- titled so only sends itself away).
local OVERLAY_TITLES = { ["Atmos Command Bar"] = true, ["Atmos Switcher"] = true, ["Atmos Flyout"] = true, ["Atmos Snap"] = true, ["Atmos Snip"] = true, ["Atmos Inspector"] = true }
function atmosShell.opened()
    for _, window in ipairs(hl.get_windows()) do
        if window.class == "atmos" and OVERLAY_TITLES[window.title] and window.address and not atmosShell.kept[window.address] and not roleOf(window) then
            local monitor = window.monitor or hl.get_active_monitor()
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
    local found, make = pcall(function() return hl.timer end)
    if not found or type(make) ~= "function" then return end
    local ok, timer = pcall(make, atmosShell.tick, { timeout = 50, type = "repeat" })
    if ok then atmosShell.timer = timer end
    -- The edge guard more often: the resize cursor shows on the pointer's first move into a window's edge.
    local guardOk, guard = pcall(make, atmosShell.fast, { timeout = 20, type = "repeat" })
    if guardOk then atmosShell.guardTimer = guard end
    -- What snapping has to work with, once a login (the session's log).
    if atmosSnap and atmosSnap.log then
        local binds = atmosSnap.binds or {}
        atmosSnap.log(string.format("watching drags: the left button's binds %s pressed, %s let go; a 20 ms timer %s",
            binds.press and "made" or "missing", binds.release and "made" or "missing", guardOk and "running" or "missing"))
    end
end

-- The taskbar where it belongs before Atmos can say (shell-host.cjs keeps
-- it there, a moment after each change): along the bottom as it opens,
-- not where a new floating window would go; and off the screen the moment
-- a fullscreen window shows (a game's workspace switched to, a video), so
-- it never flashes over it first. Hyprland keeps pinned windows above
-- fullscreen ones. Atmos brings it back when the fullscreen window goes.
-- The taskbar and the sidebar are the windows Atmos said are (atmosWindows);
-- only one just opened, before Atmos can say, is found by its title.
-- (A global so linux/hyprland.test.cjs can drive it.)
atmosTaskbar = {}
local TASKBAR_TITLE = "Atmos Taskbar"
local SIDEBAR_TITLE = "Atmos Sidebar"
local TASKBAR_OFF_SCREEN = 4000  -- shell-windows.cjs OFF_SCREEN
local function pair(value, index, fallback)
    local v = at(value, index)
    if v ~= nil then return v end
    return fallback
end
local function screenHeight(window)
    local monitor = window.monitor or hl.get_active_monitor()
    if monitor == nil or not monitor.height or not monitor.scale or monitor.scale <= 0 then return nil end
    return math.floor(monitor.height / monitor.scale + 0.5)
end
function atmosTaskbar.fullscreenShown()
    local workspace = hl.get_active_workspace()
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
    local back = kept and { x = kept.x, y = kept.y, width = kept.width, height = kept.height }
        or { x = pair(window.at, 1, 0), y = pair(window.at, 2, 0) }
    back.away = { x = x, y = y }
    atmosTaskbar.hidden[window.address] = back
    hl.dispatch(hl.dsp.window.move({ x = x, y = y, window = window }))
    if atmosShell then atmosShell.kept[window.address] = { x = x, y = y, width = back.width, height = back.height } end
end
function atmosTaskbar.place(onlyNew)
    local fullscreen = atmosTaskbar.fullscreenShown()
    for _, window in ipairs(hl.get_windows()) do
        local role = roleOf(window)
        if role == "taskbar" then
            local height = screenHeight(window)
            -- Atmos puts it at x 0: one elsewhere has only just opened.
            local new = pair(window.at, 1, 0) ~= 0
            if height ~= nil and fullscreen then
                sendAway(window, 0, height + TASKBAR_OFF_SCREEN)
            elseif height ~= nil and onlyNew and new and not atmosTaskbar.hidden[window.address] then
                local tall = pair(window.size, 2, 54)
                if tall < 1 then tall = 54 end -- just opened, not sized yet
                hl.dispatch(hl.dsp.window.move({ x = 0, y = height - tall, window = window }))
                -- Kept there, as Atmos would have it (atmosShell, below), not put back: the place only (its size is Atmos's).
                if atmosShell then atmosShell.keep(window, 0, height - tall) end
            end
        elseif fullscreen and (role == "sidebar" or role == "effects") then
            -- The sidebar's window (step 7a) goes too, at once, keeping its side; and the effects' (SDK 1.12).
            local height = screenHeight(window)
            if height ~= nil then sendAway(window, pair(window.at, 1, 0), height + TASKBAR_OFF_SCREEN) end
        elseif onlyNew and role == nil and window.class == "atmos" and (window.title == TASKBAR_TITLE or window.title == SIDEBAR_TITLE) then
            -- Just opened, so Atmos hasn't said yet that it's its own: found
            -- by its title, or the taskbar would show first where a new
            -- floating window goes, and either over a fullscreen game once
            -- Atmos pins it (Atmos started again during one). Moved as windows
            -- open (the taskbar along the bottom, either off the screen under
            -- a fullscreen window), and nothing more: not kept, sent away or
            -- brought back, pinned or spared by Super+Shift+Q. An app titled
            -- so is only moved, under the taskbar or away.
            local height = screenHeight(window)
            local x = pair(window.at, 1, 0)
            if height ~= nil and fullscreen then
                hl.dispatch(hl.dsp.window.move({ x = window.title == TASKBAR_TITLE and 0 or x, y = height + TASKBAR_OFF_SCREEN, window = window }))
            elseif height ~= nil and window.title == TASKBAR_TITLE and x ~= 0 then
                local tall = pair(window.size, 2, 54)
                if tall < 1 then tall = 54 end
                hl.dispatch(hl.dsp.window.move({ x = 0, y = height - tall, window = window }))
            end
        end
    end
    if not fullscreen then atmosTaskbar.restore() end
end
-- No fullscreen window shown: each one sent away back where Atmos wants it now.
function atmosTaskbar.restore()
    if next(atmosTaskbar.hidden) == nil or atmosTaskbar.fullscreenShown() then return end
    local byAddress = {}
    for _, window in ipairs(hl.get_windows()) do if window.address then byAddress[window.address] = window end end
    for address, back in pairs(atmosTaskbar.hidden) do
        atmosTaskbar.hidden[address] = nil
        local window = byAddress[address]
        if window then
            if back.width and back.height then hl.dispatch(hl.dsp.window.resize({ x = back.width, y = back.height, window = window })) end
            hl.dispatch(hl.dsp.window.move({ x = back.x, y = back.y, window = window }))
            if atmosShell then atmosShell.keep(window, back.x, back.y, back.width, back.height) end
        end
    end
end
hl.on("window.open", function(window)
    atmosTaskbar.place(true)
    atmosShell.opened()
    -- An app's window takes Backdrop Shadow as it opens, if its app is wired to it.
    if object(window) then atmosShadow.apply(window) end
end)
-- A window closed: what Atmos said of it is forgotten (atmosWindows,
-- atmosShadow.lit), as Hyprland can give its address to the next window that opens.
hl.on("window.close", function(window)
    if object(window) and window.address then
        local role = atmosWindows[window.address]
        atmosWindows[window.address] = nil; atmosShadow.lit[window.address] = nil
        -- And what Atmos noted of it at run time (18 Nov): its places as it opened (hypr.cjs placeOnOpen's
        -- atmosOpening: done, placed) and whether it was maximised (noteMaximised's atmosMax.before). Kept, a window
        -- given its address later was taken for placed already: neither placed as it opened nor when Atmos found it.
        if atmosOpening then
            if atmosOpening.done then atmosOpening.done[window.address] = nil end
            if atmosOpening.placed then atmosOpening.placed[window.address] = nil end
        end
        if atmosMax.before then atmosMax.before[window.address] = nil end
        -- Alt+Tab's and the workspaces' keys (Esc, Enter, the arrows) are taken
        -- from every app while they're on, and only Atmos turns them off: its
        -- switcher or desktop window gone (Atmos ended, or crashed mid
        -- Alt+Tab), they go off with it.
        if (role == "switcher" or role == "desktop") and atmosSwitcher and atmosSwitcher.keys then atmosSwitcher.keys(false) end
    end
end)
-- The desktop (Atmos's own window: the wallpaper, its panels) under every workspace, as on Windows (4 Dec: "i checked
-- workspace 2 and it didn't have it anyway, even though 1 did"): it moves to the one shown, the view staying there,
-- and goes under its apps. Not to the games' (3): a game covers it, and a fullscreen one is left alone.
-- (atmosDesktopFollows is a global so linux/hyprland.test.cjs can reach it.)
function atmosDesktopFollows()
    -- The compositor's workspace is userdata, not a table: its id read under pcall (none: nothing).
    local found, id = pcall(function() return tonumber(hl.get_active_workspace().id) end)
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
-- Handled on the guard's next tick (atmosShell.activated), not inside Hyprland's own focus change.
hl.on("window.active", function(window, reason)
    atmosShell.activeChanged = true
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
-- An app's own minimise button (GTK's, Qt's, an X11 app's; 5 Dec, a tester on 2.0.7: "minimise, fullscreen and close
-- buttons are not compatible with any non atmos app"): minimised as Super+Down does it (minimiseFocusNext). Atmos's own windows are not.
hl.on("window.minimize", function(window, on)
    if on and object(window) and not atmosOwn(window) then minimiseFocusNext(window) end
end)

hl.window_rule({
    name     = "atmos-popups",
    -- Not the shell's own windows: later than their rule, its rounding won
    -- (8 October: the taskbar had round corners, and the resize cursor in them).
    match    = { class = ATMOS_CLASS, title = "negative:^(Atmos|ATMOS|Atmos Taskbar|Atmos Command Bar|Atmos Switcher|Atmos Flyout|Atmos Sidebar|Atmos Snap|Atmos Snip|Atmos Effects|Atmos Inspector|Atmos Notices)$" },
    -- Panels' own windows (panel.css): their corners as they draw them, so no blur shows past them.
    -- Until Atmos says every window's (atmosCorners), as they open.
    rounding = 10,
})

-- Steam: a window like any app's, where it opens, moved, snapped and
-- maximised Atmos's way. If it opens a window off the screen,
-- Super+Arrow or the taskbar bring it back.
-- It draws its own title bar, so it gets none of Atmos's (atmosBars, below).
-- (STEAM_CLASS is a global so linux/hyprland.test.cjs can check it.)
STEAM_CLASS = "^([Ss]team)$"
-- Its games: on a workspace of their own, 3 (Super+3), centred.
-- Games run through Proton are steam_app_<id>; a native game with a class
-- of its own is added in your own config (atmosGames.add, below, and "Your
-- own config" at the end). Hyprland never resizes them (a game resized
-- under it kept drawing at its old size, in a corner of its window).
-- Away to another workspace and back, a game stays fullscreen, as on
-- Windows. Opening one takes you there.
-- (GAMES_CLASS and atmosGames are globals so linux/hyprland.test.cjs and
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
-- linux/hyprland.test.cjs can reach it.)
atmosBars = { told = {} }
-- hl.atmos, the compositor's functions for the bars, glass, canvas and zoom; nil where there are none.
function atmosBars.plugin()
    local bars = hl.atmos
    if type(bars) == "table" then return bars end
    return nil
end
-- The bar's height on a window, in points: 0 for none (always for Atmos's own, which draw theirs).
function atmosBars.height(window)
    if window == nil or window.address == nil or window.class == "atmos" then return 0 end
    local bars = atmosBars.plugin()
    if bars == nil or type(bars.height) ~= "function" then return 0 end
    local found, height = pcall(bars.height, window.address)
    return (found and type(height) == "number" and height > 0) and height or 0
end
-- Its state to the compositor, once a change: "window", "snapped" or "maximised".
function atmosBars.say(window, state)
    if atmosBars.told[window.address] == state then return end
    atmosBars.told[window.address] = state
    local bars = atmosBars.plugin()
    if bars and type(bars.state) == "function" then pcall(bars.state, window.address, state) end
end
-- The taskbar's and the sidebar's glass blurred as one by the compositor
-- (src/atmos/glass.cpp): Hyprland blurred each from what was drawn under it, so
-- the second took in the first one's glass along their seam, a darker band
-- inside it. Which windows they are, by Atmos's word (atmosWindows), told
-- once a change, each tick (atmosShell.tick); again until it has them all
-- (one not mapped yet).
-- Not the launcher (bar): joined, its blur came out empty (3 Dec, in a nested compositor); its own, kept to what it
-- draws (glass.cpp drawnOnly), is right.
local GLASS_ROLES = { taskbar = true, sidebar = true }
function atmosBars.glass()
    local bars = atmosBars.plugin()
    if bars == nil or type(bars.glass) ~= "function" then return end
    local addresses = {}
    for address, role in pairs(atmosWindows) do
        if GLASS_ROLES[role] then addresses[#addresses + 1] = address end
    end
    table.sort(addresses)
    local said = table.concat(addresses, " ")
    if said == atmosBars.glassTold then return end
    local found, took = pcall(bars.glass, table.unpack(addresses))
    if found and took == true then atmosBars.glassTold = said end
end

-- ── The desktop as a canvas ──
-- 11 Nov: "could you make my background essentially an infinite canvas? So as well as being able to move the windows
-- I can also move essentially my view on their positions as a whole". Hyprland has no view to move, so the apps'
-- windows on the workspace move instead, all by the same amount:
--   - a press on the bare desktop, held and moved, drags them with the pointer (the desktop page asks: grab, below;
--     the compositor follows the pointer frame by frame: src/atmos/canvas.cpp);
--   - one given the keyboard from Alt+Tab, the taskbar or a key while it's out of view glides into it, the rest with
--     it (never on a click, or as one closes and the keyboard goes to the next).
-- The desktop, the shell's windows, pinned ones, full-screen or maximised ones, minimised ones and games stay put.
atmosCanvas = {}
-- The apps' windows on the workspace in view that move with it.
function atmosCanvas.windows()
    local found, workspace = pcall(function() return hl.get_active_workspace() end)
    local id = found and object(workspace) and workspace.id
    local list = {}
    if id == nil then return list end
    for _, window in ipairs(hl.get_windows()) do
        if snappable(window) and (window.fullscreen or 0) == 0 and not window.pinned and window.mapped ~= false
            and window.workspace and window.workspace.id == id then
            list[#list + 1] = window
        end
    end
    return list
end
-- A press on the bare desktop, still held: the compositor moves them with the pointer until it's let go.
function atmosCanvas.grab()
    local bars = atmosBars.plugin()
    if bars == nil or type(bars.follow) ~= "function" then return false end
    local addresses = {}
    for _, window in ipairs(atmosCanvas.windows()) do
        if #addresses < 64 then addresses[#addresses + 1] = window.address end
    end
    if #addresses == 0 then return false end
    local found, following = pcall(bars.follow, table.unpack(addresses))
    return found and following == true
end
-- Zoomed (11 Nov: "could you let me zoom in and out like a canvas too?"): Super and the wheel anywhere, or the wheel
-- on the bare desktop (Atmos asks: hypr.cjs canvasZoom), zooms out around the pointer, the apps' windows drawn smaller
-- (src/atmos/zoom.cpp, which has the pointer while it's zoomed out: the wheel, a drag, a click on a window to come
-- back in to it, the right button or Esc to come back in where it is). Down the wheel is out, up is back in.
function atmosCanvas.zoom(steps)
    local bars = atmosBars.plugin()
    if bars == nil or type(bars.zoom) ~= "function" or type(steps) ~= "number" then return false end
    local addresses = {}
    for _, window in ipairs(atmosCanvas.windows()) do
        if #addresses < 64 then addresses[#addresses + 1] = window.address end
    end
    local found, done = pcall(bars.zoom, steps, table.unpack(addresses))
    return found and done == true
end
-- Super held for the wheel or a drag isn't a tap of it: the launcher stays shut as it's let go (superTap counts keys,
-- and these are none; 12 Nov).
local function superUsed()
    if superTap then superTap.presses = (superTap.presses or 0) + 1 end
end
hl.bind("SUPER + mouse_down", function() superUsed() atmosCanvas.zoom(1) end)
hl.bind("SUPER + mouse_up", function() superUsed() atmosCanvas.zoom(-1) end)
-- Its controls (12 Nov: "the controls could be improved", "it could feel a bit more intuitive"):
--   Super + a drag    the canvas moved from anywhere, over a window too (no bare desktop needed to take hold of it;
--                     zoomed out, the compositor does the same: zoom.cpp)
--   Super + A         every window in view: zoomed out just as far as that takes; again, back where you were
--   Super + 0         100 %, the view where it was before it was zoomed out
--   Super + - / =     out and back in a notch, as the wheel
-- Zoomed out, a window dragged is moved among the others; a click on it still comes back in to it (zoom.cpp).
local function canvasAddresses()
    local addresses = {}
    for _, window in ipairs(atmosCanvas.windows()) do
        if #addresses < 64 then addresses[#addresses + 1] = window.address end
    end
    return addresses
end
function atmosCanvas.fit()
    local bars = atmosBars.plugin()
    if bars == nil or type(bars.fit) ~= "function" then return false end
    local found, done = pcall(bars.fit, table.unpack(canvasAddresses()))
    return found and done == true
end
function atmosCanvas.home()
    local bars = atmosBars.plugin()
    if bars == nil or type(bars.home) ~= "function" then return false end
    local found, done = pcall(bars.home)
    return found and done == true
end
hl.bind("SUPER + mouse:272", function() superUsed() atmosCanvas.grab() end)
hl.bind("SUPER + A", atmosCanvas.fit)
hl.bind("SUPER + 0", atmosCanvas.home)
hl.bind("SUPER + minus", function() atmosCanvas.zoom(1) end)
hl.bind("SUPER + equal", function() atmosCanvas.zoom(-1) end)
-- The desktop clicked stays under the apps (11 Nov: "they just minimize, it was an intentional feature, but now we use
-- it to drag it doesn't make sense"). Hyprland brings a floating window clicked to the top, on every press and after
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
-- so it never comes over the apps for a frame (11 Nov: "sometimes the windows seem to flash for a second when i drag
-- the desktop around"). Let go while Atmos brings it forward: said as the desktop gets the keyboard (above), before
-- Atmos raises it. The timer below stays as well (keep_under held back: ATMOS_BARS_WITHOUT=keep).
function atmosCanvas.syncKeepUnder()
    local bars = atmosBars.plugin()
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
    local windows, here = atmosCanvas.windows(), false
    for _, other in ipairs(windows) do
        if other.address == window.address then here = true end
    end
    local rect = here and rectOf(window)
    if not rect then return end
    -- In view enough (its middle on the work area): left where it is.
    local area = atmosMax.area
    local middleX, middleY = rect.x + rect.width / 2, rect.y + rect.height / 2
    if middleX >= area.x and middleX <= area.x + area.width and middleY >= area.y and middleY <= area.y + area.height then return end
    local dx = math.floor(intoView(rect.x, rect.width, area.x, area.width) + 0.5)
    local dy = math.floor(intoView(rect.y, rect.height, area.y, area.height) + 0.5)
    if dx == 0 and dy == 0 then return end
    -- Each moved as Hyprland moves a window (animated): together, they glide as one view.
    for _, other in ipairs(windows) do
        pcall(function() hl.dispatch(hl.dsp.window.move({ x = dx, y = dy, relative = true, window = other })) end)
    end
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
    if atmosMax.max[address] and atmosMax.area then placeAt(window, atmosMax.area) return end
    local rect = outerRect(window)
    local top = atmosMax.area and atmosMax.area.y or 0
    if rect and rect.y < top then hl.dispatch(hl.dsp.window.move({ x = rect.x, y = top + atmosBars.height(window), window = window })) end
end
-- No bar on Steam (it draws its own); nor on its games (Hyprland never
-- resizes them: a bar would), which atmosGames.add says, as for the games you add.
hl.window_rule({ name = "atmos-bars-none-steam", match = { class = STEAM_CLASS }, ["atmos_bars:no_bar"] = true })

-- Hyprland keeps only these. Everything else (Alt+`, Alt+\, Ctrl+`,
-- Ctrl+Shift+`, Ctrl+R, Esc…) reaches Atmos.
hl.bind("CTRL + ALT + Delete", hl.dsp.exit())
-- Super+L locks the screen (atmos-lock: hyprlock), as Atmos's rev/lock does.
hl.bind("SUPER + L", hl.dsp.exec_cmd("/usr/bin/atmos-lock"))
-- Super+1 Atmos's workspace, Super+2 a second (empty until you move a
-- window there), Super+3 the games' (above).
-- Never the Super tap's command bar: that is Super pressed alone.
hl.bind("SUPER + 1", hl.dsp.focus({ workspace = 1 }))
hl.bind("SUPER + 2", hl.dsp.focus({ workspace = 2 }))
hl.bind("SUPER + 3", hl.dsp.focus({ workspace = 3 }))
-- Super+Shift+1/2/3 (6 Dec, a tester: no way to move a running window to another workspace): the app window with the
-- keyboard moved there, you staying where you are (as a window moved from Windows' Task View does); the keyboard to the
-- app used last here, as a minimised one's goes (minimiseFocusNext). Never Atmos's own windows (the desktop follows
-- you by itself: atmosDesktopFollows), a pinned or minimised one, or one already there. A window moved to the games'
-- (3) is left as it is there, as any is: their rules are for windows as they open.
-- (atmosMoveTo is a global so linux/hyprland.test.cjs can drive it.)
function atmosMoveTo(id)
    local window = hl.get_active_window()
    if not object(window) or window.address == nil or atmosOwn(window) or window.pinned then return false end
    local from = window.workspace and tonumber(window.workspace.id)
    if from == nil or from < 1 or from == id or window.workspace.name == MINIMISED_WORKSPACE then return false end
    local next = lastAppWindow(from, window.address)
    hl.dispatch(hl.dsp.window.move({ workspace = id, follow = false, window = window }))
    if next then hl.dispatch(hl.dsp.focus({ window = next })) end
    return true
end
for id = 1, 3 do
    hl.bind("SUPER + SHIFT + " .. id, function() atmosMoveTo(id) end)
end
-- Super+V: clipboard history, as Windows' (Atmos's: clipboard-history.cjs),
-- opened above the taskbar with the keyboard; again closes it. Said through
-- the compositor (atmosTell), as the switcher's keys are: atmos-control only
-- where it couldn't (18 Nov: three processes a press until then).
hl.bind("SUPER + V", function() atmosTell("clipboard") end)
-- The volume keys (PipeWire's wpctl, up to 100%), on the lock screen too and
-- held down; Atmos shows the volume on its taskbar (taskbar-tray.js).
local VOLUME = "/usr/bin/wpctl set-volume -l 1 @DEFAULT_AUDIO_SINK@ "
hl.bind("XF86AudioRaiseVolume", hl.dsp.exec_cmd(VOLUME .. "5%+"), { locked = true, repeating = true })
hl.bind("XF86AudioLowerVolume", hl.dsp.exec_cmd(VOLUME .. "5%-"), { locked = true, repeating = true })
hl.bind("XF86AudioMute", hl.dsp.exec_cmd("/usr/bin/wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle"), { locked = true })
-- The media keys, on the lock screen too: to Atmos (preload.js onMediaKey,
-- for whatever player takes them), through the compositor (atmosTell; atmos-control where it couldn't: 18 Nov, it was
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
-- (atmosSnip is a global so linux/hyprland.test.cjs can drive it.)
local SNIP = "/usr/bin/atmos-control "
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
-- (atmosSnip.log is a function so linux/hyprland.test.cjs can catch the lines.)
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
    hl.exec_cmd(SNIP .. word .. "-ready")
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
-- (superTap is a global so linux/hyprland.test.cjs can drive it.)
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
-- source: KeybindManager.cpp, shadowKeybinds). The release binds stay as
-- well, transparent (never shadowed); whichever comes first chooses.
-- (atmosSwitcher is a global so linux/hyprland.test.cjs can drive it.)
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
hl.bind("ALT + Tab", atmosSwitcher.step("next"), { repeating = true })
hl.bind("ALT + SHIFT + Tab", atmosSwitcher.step("previous"), { repeating = true })
for _, keys in ipairs({ "ALT + Alt_L", "ALT + Alt_R", "ALT + SHIFT + Alt_L", "ALT + SHIFT + Alt_R" }) do
    hl.bind(keys, atmosSwitcher.released, { release = true, non_consuming = true, transparent = true })
end
-- While Alt+Tab or the workspaces are open, their keys wherever the keyboard is (a
-- web page that kept it, say), with Alt held or not: Esc lets go, Enter
-- chooses, the arrows move. Binds of their own, on only while it's open:
-- Atmos turns them on and off with it (hypr.cjs switcherKeys), and off as it
-- starts (one left on by an Atmos that ended); they go off too as Atmos's
-- switcher or desktop window closes (window.close, above), and with
-- rev/restack.
local SWITCHER_KEYS = {
    { "Escape", "cancel" }, { "Return", "commit" }, { "KP_Enter", "commit" },
    { "Left", "left" }, { "Right", "right" }, { "Up", "up" }, { "Down", "down" },
}
for _, entry in ipairs(SWITCHER_KEYS) do
    local key, verb = entry[1], entry[2]
    for _, mods in ipairs({ "", "ALT + ", "SHIFT + ", "ALT + SHIFT + " }) do
        local bind = hl.bind(mods .. key, function() switcherSays(verb) end, { repeating = verb ~= "cancel" and verb ~= "commit" })
        table.insert(atmosSwitcher.binds, bind)
    end
end
-- On with Alt+Tab held (`holding`: Alt coming up chooses) or the workspaces open; off as either goes.
function atmosSwitcher.keys(on, holding)
    for _, bind in ipairs(atmosSwitcher.binds) do
        if bind and bind.set_enabled then bind:set_enabled(on == true) end
    end
    atmosSwitcher.active = on == true and holding == true
end
atmosSwitcher.keys(false)

-- The workspaces (4 Dec, in place of Task View): each as a small picture of
-- the screen, open until one is clicked or chosen with the arrows and Enter
-- (you go there), or it's let go (Esc, or the same key again): the keys are
-- Alt+Tab's, above. Super+Tab; a mouse button can be bound to it in your own
-- config (atmosWorkspaces, and "Your own config" at the end). A tap of Super
-- with Tab is no tap: the command bar stays shut.
-- Held as Alt+Tab is (6 Dec, a tester: "win tab then win tab does not move between work spaces, the same way repeating
-- alt tab moves through tabs"): Super still down, Tab again steps to the next workspace (Shift+Tab back), and Super
-- coming up then goes to the one lit, seen as a key as Alt is (atmosSwitcher.key: a release bind would be shadowed).
-- Super+Tab and let go at once leaves it open, as Windows' Task View stays (Tab or the arrows move, Enter or a click
-- goes); the first Tab of a new press of Super lets it go, as before.
-- (atmosWorkspaces and atmosSpaces are globals so your own config and linux/hyprland.test.cjs can reach them.)
function atmosWorkspaces() atmosTell("workspaces") end
atmosSpaces = { holding = false, stepped = false }
function atmosSpaces.tab(back)
    return function()
        if atmosSpaces.holding then
            atmosSpaces.stepped = true
            atmosTell(back and "workspaces-previous" or "workspaces-next")
        else
            atmosSpaces.holding, atmosSpaces.stepped = true, false
            atmosWorkspaces()
        end
    end
end
-- xkb's keycodes for Super_L and Super_R (evdev's 125 and 126, plus 8).
local SUPER_KEYCODES = { [133] = true, [134] = true }
function atmosSpaces.key(keycode, _, state)
    if not SUPER_KEYCODES[keycode] then return end
    local stepped = state == 0 and atmosSpaces.holding and atmosSpaces.stepped
    -- A new press of Super is a new hold (a release missed while switching consoles left the last one on).
    atmosSpaces.holding, atmosSpaces.stepped = false, false
    if stepped then atmosTell("workspaces-commit") end
end
hl.bind("SUPER + Tab", atmosSpaces.tab(false))
hl.bind("SUPER + SHIFT + Tab", atmosSpaces.tab(true))

-- Every key, before Hyprland's binds: the Super tap's count, Alt and Super coming up.
hl.on("input.keyboard.key", function(keycode, timeMs, state)
    superTap.key(keycode, timeMs, state)
    atmosSwitcher.key(keycode, timeMs, state)
    atmosSpaces.key(keycode, timeMs, state)
    atmosSnip.key(keycode, timeMs, state)
end)

-- Snapping (atmosSnap, above): Super and the arrows; Super+D the desktop;
-- the left button seen down and up for edge drags, passed on as it was
-- (never taken from the window clicked, with any modifier, under a
-- shortcut inhibitor too, never shadowing another bind).
for _, direction in ipairs({ "Left", "Right", "Up", "Down" }) do
    hl.bind("SUPER + " .. direction, function() atmosSnap.key(direction) end)
end
hl.bind("SUPER + D", atmosSnap.showDesktop)

-- Hold Super and right-click anything on the screen (27 October: "you see
-- something you want to change, you change it"): Atmos's inspector for it
-- opens beside the pointer (core/js/core/look-inspector.js), the click the
-- inspector's, never the window's. What's clicked is the window drawn on top
-- there: Atmos's pinned ones first (the taskbar, the sidebar, a menu open),
-- then whichever had the keyboard last (Hyprland's focus_history_id, 0 the
-- latest: a click raises what it focuses), the desktop (its background) last.
-- Said to Atmos as one word, inspect-<address>-<x>-<y> (atmos-control and
-- the compositor's hl.atmos.tell take words alone). While its inspector is open Atmos
-- marks it (atmosInspect.mark: a border round it, by property, its size put
-- back by clear: no rule gives a window one).
-- (atmosInspect is a global so Atmos's `hyprctl eval` and
-- linux/hyprland.test.cjs can reach it.)
atmosInspect = { marked = nil }
local NOT_INSPECTED = { inspector = true, snap = true, snip = true, effects = true }
function atmosInspect.click()
    local found, pos = pcall(function() return hl.get_cursor_pos() end)
    if not found or type(pos) ~= "table" or type(pos.x) ~= "number" or type(pos.y) ~= "number" then return end
    local okWs, active = pcall(function() return hl.get_active_workspace() end)
    local activeId = okWs and object(active) and active.id or nil
    local best, bestRank = nil, nil
    for _, window in ipairs(windowsNow()) do
        local role = roleOf(window)
        local shown = window.pinned or (object(window.workspace) and window.workspace.id == activeId)
        local r = shown and window.address and not NOT_INSPECTED[role or ""] and outerRect(window) or nil
        if r and pos.x >= r.x and pos.x < r.x + r.width and pos.y >= r.y and pos.y < r.y + r.height then
            local rank = role == "desktop" and math.huge or (window.pinned and -1) or (tonumber(window.focus_history_id) or 1e6)
            if bestRank == nil or rank < bestRank then best, bestRank = window, rank end
        end
    end
    if best == nil or not tostring(best.address):match("^0x[0-9a-f]+$") then return end
    atmosTell(string.format("inspect-%s-%d-%d", best.address, math.max(0, math.floor(pos.x + 0.5)), math.max(0, math.floor(pos.y + 0.5))))
end
function atmosInspect.mark(address)
    atmosInspect.clear()
    local window = windowByAddress(address)
    if window == nil then return end
    atmosInspect.marked = address
    for _, prop in ipairs({ { "border_size", "2" }, { "active_border_color", "rgba(ffffffd9)" }, { "inactive_border_color", "rgba(ffffffd9)" } }) do
        pcall(function() hl.dispatch(hl.dsp.window.set_prop({ prop = prop[1], value = prop[2], window = window })) end)
    end
end
function atmosInspect.clear()
    local window = atmosInspect.marked and windowByAddress(atmosInspect.marked)
    atmosInspect.marked = nil
    if window == nil then return end
    for _, prop in ipairs({ "border_size", "active_border_color", "inactive_border_color" }) do
        pcall(function() hl.dispatch(hl.dsp.window.set_prop({ prop = prop, value = "unset", window = window })) end)
    end
end
-- Super and the right button (15 Nov: "would super + right click be better than ctrl super click"): it was Super+Ctrl
-- and a click. The right button is the one that asks about a thing, Super and the left one is the canvas's, and it's
-- one key fewer. Super held for it isn't a tap of it (the launcher stays shut), as for the canvas's drag.
hl.bind("SUPER + mouse:273", function() superUsed() atmosInspect.click() end)

local PASS_CLICK = { non_consuming = true, ignore_mods = true, dont_inhibit = true, transparent = true }
atmosSnap.binds = {
    press = hl.bind("mouse:272", atmosSnap.press, PASS_CLICK),
    release = hl.bind("mouse:272", atmosSnap.release, { release = true, non_consuming = true, ignore_mods = true, dont_inhibit = true, transparent = true }),
}

-- Super+Shift+Q closes the window you're in (a pop-up, say), but never
-- Atmos's own: that would quit Atmos, and atmos-run would end the session.
-- Atmos's own are those it said are (atmosWindows), never a title: an app
-- titled as one of them closes like any other.
local function isAtmos(window)
    return roleOf(window) ~= nil
end
hl.bind("SUPER + SHIFT + Q", function()
    local window = hl.get_active_window()
    if window == nil or isAtmos(window) then return end
    hl.dispatch(hl.dsp.window.close({ window = window }))
end)

-- Your own config: ~/.config/hypr/atmos-local.lua (or under
-- $XDG_CONFIG_HOME), if you made one, run last, as Hyprland's Lua like this
-- file: your own binds and rules, kept through Atmos's updates. It's in
-- Hyprland's folder, not Atmos's, which Atmos and its extensions write to.
-- For example:
--   atmosGames.add("my-game", "^(mygame)$")    -- a native game, as Steam's
--   hl.bind("mouse:277", atmosWorkspaces)     -- a mouse button for the workspaces
-- An error in it is written to the session's log and stops only it.
do
    local config = os.getenv("XDG_CONFIG_HOME") or ((os.getenv("HOME") or "") .. "/.config")
    local path = config .. "/hypr/atmos-local.lua"
    local file = io.open(path, "r")
    if file then
        file:close()
        local ran, problem = pcall(dofile, path)
        if not ran then
            local log = io.open(sessionLog(), "a")
            if log then log:write("[hyprland.lua] ", path, ": ", tostring(problem), "\n"); log:close() end
        end
    end
end
