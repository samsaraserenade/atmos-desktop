-- Hyprland as Atmos's compositor (/usr/share/atmos/hyprland.lua): one
-- fullscreen Atmos, nothing of Hyprland's own to see. No gaps, borders,
-- rounding, blur, animations, bar or wallpaper; Atmos's keys left to Atmos.
-- Other windows float and are resized from their edges, as on Windows;
-- Steam floats as any app does; its games have workspace 3.
-- Installed by the atmos-desktop package (linux/PKGBUILD); started by atmos-session.
-- Hyprland's Lua config (0.56+; 0.57 drops hyprland.conf). Check it with
-- `Hyprland --verify-config -c hyprland.lua`.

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
atmosLua = { contract = 4 }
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
local CURSOR_SIZES = { [24] = true, [32] = true, [40] = true, [48] = true }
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
        if size and CURSOR_SIZES[size] then saved.cursorSize = size end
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
    local theme = saved.cursorTheme
    if not theme then return nil, tostring(saved.cursorSize or 24) end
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

hl.config({
    general = {
        gaps_in       = 0,
        gaps_out      = 0,
        border_size   = 0,
        layout        = "dwindle",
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
        shadow   = { enabled = false },
    },

    animations = {
        enabled = false,
    },

    misc = {
        disable_hyprland_logo    = true,
        disable_splash_rendering = true,
        force_default_wallpaper  = 0,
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
        -- one: Atmos's desktop window is tiled under every floating app, so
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
        -- (Atmos's command bar, Task View, a window chosen) never moves it.
        no_warps = true,
    },

    ecosystem = {
        no_update_news  = true,
        no_donation_nag = true,
    },
})

-- Atmos's windows are class "atmos" (package.json desktopName). Its own
-- window, "ATMOS", floats: fullscreen when it asks (Atmos without the
-- shell's windows, and a page's fullscreen video), otherwise maximised
-- above the taskbar by Atmos itself (shell-host.cjs). Its startup splash,
-- "Atmos", fills the screen; the browser's pop-ups (a sign-in, say) float.
local ATMOS_CLASS = "^(atmos)$"
local ATMOS_TITLE = "^(Atmos|ATMOS)$"
-- The shell's own windows (shell-windows.cjs SHELL_TITLES).
-- (The sidebar's, step 7a: its own window, on every workspace, beside the taskbar.)
-- (The snipping tool's overlay, "Atmos Snip": the frozen screen to choose from, Atmos's own.)
local SHELL_TITLE = "^(Atmos Taskbar|Atmos Command Bar|Atmos Switcher|Atmos Flyout|Atmos Sidebar|Atmos Snip)$"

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
-- The shell's windows: floating, never taking the keyboard as they appear,
-- no animation or shadow. Atmos places them and pins them over every other
-- window on every workspace, by address (shell-host.cjs, hypr.cjs
-- pinWindow). Not pinned here: a rule goes by title, which any app can take
-- (atmosWindows, below).
hl.window_rule({
    name             = "atmos-shell",
    match            = { class = ATMOS_CLASS, title = SHELL_TITLE },
    float            = true,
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
    match    = { class = ATMOS_CLASS, title = "^(Atmos Command Bar|Atmos Switcher|Atmos Flyout|Atmos Snap)$" },
    -- Their corners as they draw them (css/shell.css), so no blur shows past them.
    rounding = 10,
})
-- The snipping tool's overlay: the whole screen, frozen, to choose from. It
-- draws the frame itself, so Hyprland blurs nothing behind it; square.
hl.window_rule({
    name     = "atmos-snip",
    match    = { class = ATMOS_CLASS, title = "^(Atmos Snip)$" },
    no_blur  = true,
    rounding = 0,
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
    float            = true,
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
local SHELL_ROLES = { taskbar = true, bar = true, switcher = true, flyout = true, sidebar = true, snap = true, snip = true }
-- What Atmos said a window is, or nil.
local function roleOf(window)
    return window and window.address and atmosWindows[window.address] or nil
end

-- The shell's windows are Atmos's to place, never yours to drag or resize
-- (Hyprland 0.56 has no rule against it, and resize_on_border reaches every
-- floating window): each place Atmos sets is kept (hypr.cjs keepWindow), and
-- one found anywhere else, by a drag at its edge or anything, is put back
-- within a twentieth of a second (a safety net: the drag never starts, below).
-- (atmosShell is a global so linux/hyprland.test.cjs can drive it.)
atmosShell = { kept = {} }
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
-- the plugin draws it outside the window, so Hyprland's own place for the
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
    for _, window in ipairs(hl.get_windows()) do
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
function atmosShell.edgeGuard()
    local found, pos = pcall(function() return hl.get_cursor_pos() end)
    if not found or type(pos) ~= "table" or type(pos.x) ~= "number" or type(pos.y) ~= "number" then return end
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
    atmosMax.max[window.address] = atmosMax.last[window.address] or centred(area)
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
    for _, window in ipairs(hl.get_windows()) do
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
                            atmosBars and atmosBars.rounded or {}, atmosBars and atmosBars.told or {} }) do
        for address in pairs(list) do if not present[address] then list[address] = nil end end
    end
    if atmosSnap and atmosSnap.state then atmosMax.squareCorners() end
end
-- Square corners while maximised or snapped, as Windows 11 draws them
-- (without this, Atmos's own windows kept their rounding, a window rule's,
-- when maximised); the rule's rounding back once it's neither. Said to Hyprland
-- only on a change. (Atmos's own pages square their drawn corners too: main.js.)
atmosMax.square = {}
-- A window with Atmos's bar (atmosBars) is round as Atmos's own are (10,
-- their rule's) while it's neither, and the plugin is told which it is (its
-- edge: none maximised, square snapped).
local BAR_ROUNDING = "10"
function atmosMax.squareCorners()
    for _, window in ipairs(hl.get_windows()) do
        local address = window.address
        if address and window.floating and not atmosOwn(window) then
            local maximised = atmosMax.max[address] ~= nil
            local square = maximised or atmosSnap.state(window) ~= nil
            local bar = atmosBars ~= nil and atmosBars.height(window) > 0
            local want = square and "0" or (bar and BAR_ROUNDING or "unset")
            local had = atmosMax.square[address] and "0" or (atmosBars and atmosBars.rounded[address] and BAR_ROUNDING or "unset")
            if want ~= had then
                atmosMax.square[address] = square or nil
                if atmosBars then atmosBars.rounded[address] = (bar and not square) or nil end
                hl.dispatch(hl.dsp.window.set_prop({ prop = "rounding", value = want, window = window }))
            end
            if bar then atmosBars.say(window, maximised and "maximised" or (square and "snapped" or "window")) end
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
local function sameRect(a, b)
    return a ~= nil and b ~= nil and near(a.x, b.x) and near(a.y, b.y) and near(a.width, b.width) and near(a.height, b.height)
end
-- Where it goes back to: what it was before it was first snapped or maximised.
local function beforeOf(window, fallback)
    local snapped = atmosSnap.snapped[window.address]
    if snapped then return snapped.before end
    if atmosMax.max[window.address] then return atmosMax.max[window.address] end
    return fallback or rectOf(window)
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
-- The work area changed: each snapped window to its part of the new one,
-- unless it was moved or resized since (then it's no longer snapped).
function atmosSnap.follow(before, area)
    for address, snapped in pairs(atmosSnap.snapped) do
        local window = windowByAddress(address)
        if window and sameRect(rectOf(window), snapped.rect) then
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
    if snapped and sameRect(rectOf(window), snapped.rect) then return snapped.zone end
    return nil
end

-- Super and the arrows, from each state (none: neither snapped nor
-- maximised): a zone, "restore" (where it was before), "minimise", or
-- nothing. Left and Right move between halves and quarters, and from the
-- other side put it back; Up and Down go a step up or down: a half to its
-- top or bottom quarter, a top quarter up to maximised, maximised down to
-- where it was, a bottom quarter or a window as it was down to minimised.
SNAP_KEYS = {
    Left = { none = "left", top = "left", right = "restore", ["top-right"] = "top-left", ["bottom-right"] = "bottom-left",
        ["top-half"] = "top-left", ["bottom-half"] = "bottom-left" },
    Right = { none = "right", top = "right", left = "restore", ["top-left"] = "top-right", ["bottom-left"] = "bottom-right",
        ["top-half"] = "top-right", ["bottom-half"] = "bottom-right" },
    Up = { none = "top", left = "top-left", right = "top-right", ["top-left"] = "top", ["top-right"] = "top",
        ["bottom-left"] = "left", ["bottom-right"] = "right", ["top-half"] = "top", ["bottom-half"] = "restore" },
    Down = { none = "minimise", top = "restore", left = "bottom-left", right = "bottom-right", ["top-left"] = "left",
        ["top-right"] = "right", ["bottom-left"] = "minimise", ["bottom-right"] = "minimise", ["top-half"] = "restore",
        ["bottom-half"] = "minimise" },
}
function atmosSnap.key(direction)
    local window = hl.get_active_window()
    if not snappable(window) then return end
    local step = SNAP_KEYS[direction] and SNAP_KEYS[direction][atmosSnap.state(window) or "none"]
    if step == nil then return end
    if step == "restore" then atmosSnap.restore(window)
    elseif step == "minimise" then minimise(window)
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
-- A window as the log names it: its class and title (control characters out of both: they're any app's; the title 60 at most), address, rect, floating.
local function named(window)
    if window == nil then return "no window" end
    local class = tostring(window.class):gsub("%c", " ")
    local title = tostring(window.title or ""):gsub("%c", " "):sub(1, 60)
    local x, y, w, h = at(window.at, 1), at(window.at, 2), at(window.size, 1), at(window.size, 2)
    return string.format("%s \"%s\" (%s) at %s,%s %sx%s%s%s", class, title, tostring(window.address),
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
    hl.exec_cmd(CONTROL .. "snap-preview-" .. (zone or "none"))
    atmosSnap.log("preview said: " .. (zone or "none"))
end
-- The left button down (anywhere: the bind passes it on) and up.
local function cursorNow()
    local found, pos = pcall(function() return hl.get_cursor_pos() end)
    if found and type(pos) == "table" and type(pos.x) == "number" and type(pos.y) == "number" then return pos end
    return nil
end
function atmosSnap.press()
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
    atmosSnap.desktop = { windows = {}, workspace = id, active = active and not atmosOwn(active) and active.address or nil }
    for _, window in ipairs(windows) do
        table.insert(atmosSnap.desktop.windows, window.address)
        minimise(window)
    end
    for _, window in ipairs(hl.get_windows()) do
        if roleOf(window) == "desktop" and window.workspace and window.workspace.id == id then
            hl.dispatch(hl.dsp.focus({ window = window }))
        end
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
    for _, window in ipairs(hl.get_windows()) do
        local mode = window.fullscreen == 1 and "maximized" or (window.fullscreen == 2 and "fullscreen" or nil)
        local id = window.workspace and window.workspace.id
        if mode and id ~= 3 then
            local over = false
            for _, other in ipairs(all) do
                if other.address ~= window.address and not other.pinned and other.allowed_over_fullscreen and other.workspace and other.workspace.id == id then over = true end
            end
            if over then
                hl.dispatch(hl.dsp.window.fullscreen({ mode = mode, action = "unset", window = window }))
                hl.dispatch(hl.dsp.window.fullscreen({ mode = mode, action = "set", window = window }))
            end
        end
    end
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

function atmosShell.tick()
    -- What a fullscreen window sent away comes back the moment none is shown,
    -- whatever ended it (left fullscreen, closed, another workspace), never
    -- waiting on Atmos to notice (9 October: the sidebar stayed away).
    if atmosTaskbar and atmosTaskbar.restore then atmosTaskbar.restore() end
    atmosShell.check()
    atmosMax.tick()
end

-- Every 20 ms: the edge guard, and a drag watched for snapping (atmosSnap).
function atmosShell.fast()
    atmosShell.edgeGuard()
    atmosSnap.tick()
end

-- An overlay just mapped (on the screen, drawing nothing): below the screen
-- at once, until Atmos shows it (and keeps it where it puts it: hypr.cjs
-- keepWindow). Found by its title: it maps before Atmos can say it's its own
-- (atmosWindows), and left there its empty glass would show, blurred, for a
-- moment as Atmos starts. So that's all a title gets: moved below the screen
-- as windows open, never kept, pinned or spared by Super+Shift+Q (an app
-- titled so only sends itself away).
local OVERLAY_TITLES = { ["Atmos Command Bar"] = true, ["Atmos Switcher"] = true, ["Atmos Flyout"] = true, ["Atmos Snap"] = true, ["Atmos Snip"] = true }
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
        elseif fullscreen and role == "sidebar" then
            -- The sidebar's window (step 7a) goes too, at once, keeping its side.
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
hl.on("window.open", function()
    atmosTaskbar.place(true)
    atmosShell.opened()
end)
-- A window closed: what Atmos said of it is forgotten (atmosWindows), as
-- Hyprland can give its address to the next window that opens.
hl.on("window.close", function(window)
    if object(window) and window.address then atmosWindows[window.address] = nil end
end)
hl.on("workspace.active", function() atmosTaskbar.place(false) end)
hl.on("window.fullscreen", function(window)
    atmosMax.fullscreened(window)
    atmosTaskbar.place(false)
end)

hl.window_rule({
    name     = "atmos-popups-float",
    -- Not the shell's own windows: later than their rule, its rounding won
    -- (8 October: the taskbar had round corners, and the resize cursor in them).
    match    = { class = ATMOS_CLASS, title = "negative:^(Atmos|ATMOS|Atmos Taskbar|Atmos Command Bar|Atmos Switcher|Atmos Flyout|Atmos Sidebar|Atmos Snap|Atmos Snip)$" },
    float    = true,
    -- Panels' own windows (panel.css): their corners as they draw them, so no blur shows past them.
    rounding = 10,
})

-- Steam: a window like any app's, floating where it opens, moved, snapped
-- and maximised Atmos's way. If it opens a window off the screen,
-- Super+Arrow or the taskbar bring it back.
-- It draws its own title bar, so it gets none of Atmos's (atmosBars, below).
-- (STEAM_CLASS is a global so linux/hyprland.test.cjs can check it.)
STEAM_CLASS = "^([Ss]team)$"
-- Its games: on a workspace of their own, 3 (Super+3), floating, centred.
-- Games run through Proton are steam_app_<id>; a native game with a class
-- of its own is added in your own config (atmosGames.add, below, and "Your
-- own config" at the end). Hyprland never resizes them (a game resized
-- under it kept drawing at its old size, in a corner of its window), and
-- nothing tiled
-- shares their workspace: in Hyprland 0.56 a tiled window given the
-- keyboard on a fullscreen window's workspace takes its fullscreen away
-- (misc.on_focus_under_fullscreen; a floating one only comes over it), so
-- Alt+Tab or Task View to Steam, tiled then, ended a game's fullscreen (8
-- October 2026).
-- Away to another workspace and back, a game stays fullscreen, as on
-- Windows. Opening one takes you there.
-- (GAMES_CLASS and atmosGames are globals so linux/hyprland.test.cjs and
-- your own config can reach them.)
GAMES_CLASS = "^(steam_app_.*)$"
atmosGames = {}
-- A game's windows by class (a regex, as a window rule's): on workspace 3,
-- floating, centred, and no Atmos bar. `name` names its rules.
function atmosGames.add(name, class)
    hl.window_rule({
        name      = name .. "-on-workspace-3",
        match     = { class = class },
        workspace = "3",
        float     = true,
        center    = true,
    })
    -- The bars' rule exists once their plugin has loaded (atmosBars, below).
    if atmosBars and atmosBars.plugin and atmosBars.plugin() then
        hl.window_rule({ name = name .. "-no-bar", match = { class = class }, ["atmos_bars:no_bar"] = true })
    end
end
-- Steam's games (Proton's), here, before the rules below.
atmosGames.add("games", GAMES_CLASS)

-- Every window floats, as on Windows: it opens at the size it asks for and
-- is moved and resized freely (Atmos as the shell),
-- Atmos's own and Steam's included.
hl.window_rule({
    name  = "float-by-default",
    match = { class = ".*" },
    float = true,
})

-- Atmos's title bar on every app's window (linux/atmos-bars: a Hyprland
-- plugin of Atmos's own, built against this Hyprland as the package installs, and
-- again by pacman after each Hyprland update). It draws the bar Atmos's
-- own windows have (panel.css): the glass, the app's icon and name, minimise,
-- maximise and close; a drag moves the window and snaps it (atmosSnap sees
-- the drag as any other), a double-click maximises, the pointer resting on
-- maximise shows the snap layouts. Not on Atmos's own windows, not on an
-- app that draws its own (Chrome's tabs, GTK's header bars), not full
-- screen, not on Steam or its games (their rule, below). Without the
-- plugin, apps have no bar, as before.
-- (atmosBars is a global so the plugin's buttons, Atmos and
-- linux/hyprland.test.cjs can reach it.)
atmosBars = { path = "/var/lib/atmos/atmos-bars.so", rounded = {}, told = {} }
local function barsLog(text)
    local file = io.open(sessionLog(), "a")
    if not file then return end
    file:write(os.date("%H:%M:%S"), " [bars] ", text, "\n")
    file:close()
end
-- hl.plugin.atmos_bars once Hyprland has loaded the plugin, else nil.
function atmosBars.plugin()
    local found, plugin = pcall(function() return hl.plugin and hl.plugin.atmos_bars end)
    if found and type(plugin) == "table" then return plugin end
    return nil
end
-- The bar's height on a window, in points: 0 for none (always for Atmos's own, which draw theirs).
function atmosBars.height(window)
    if window == nil or window.address == nil or window.class == "atmos" then return 0 end
    local plugin = atmosBars.plugin()
    if plugin == nil or type(plugin.height) ~= "function" then return 0 end
    local found, height = pcall(plugin.height, window.address)
    return (found and type(height) == "number" and height > 0) and height or 0
end
-- Its state to the plugin, once a change: "window", "snapped" or "maximised".
function atmosBars.say(window, state)
    if atmosBars.told[window.address] == state then return end
    atmosBars.told[window.address] = state
    local plugin = atmosBars.plugin()
    if plugin and type(plugin.state) == "function" then pcall(plugin.state, window.address, state) end
end
-- Loaded only into the Hyprland it was built for (atmos-bars.version, beside
-- it): after an update it's built again for the new one, which runs from
-- your next login; until then the bars are off (a plugin built for another
-- Hyprland isn't loaded, so it can never crash this one). ATMOS_BARS=0
-- (in /etc/environment, say) keeps it off altogether.
function atmosBars.load()
    if os.getenv("ATMOS_BARS") == "0" then return false end
    local stamp = io.open((atmosBars.path:gsub("%.so$", ".version")), "r")
    if not stamp then return false end
    local built = (stamp:read("l") or ""):gsub("%s+$", "")
    stamp:close()
    local found, running = pcall(function() return hl.version() end)
    if not found or type(running) ~= "string" then return false end
    running = running:gsub("%s+$", "")
    if built ~= running then
        barsLog(string.format("not loaded: built for Hyprland %s, this is %s (pacman builds it again after an update; log out and in)", built, running))
        return false
    end
    return pcall(function() hl.plugin.load(atmosBars.path) end) == true
end
atmosBars.load()
-- What the buttons do (the plugin runs this with the window's address).
function atmosBars.act(address, action)
    local window = windowByAddress(address)
    -- Never one of Atmos's (no bar of the plugin's is ever on them: their own title bars do this).
    if window == nil or window.class == "atmos" then return end
    if action == "minimise" then minimise(window)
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
-- No bar on Steam (it draws its own) or its games (Hyprland never resizes
-- them: a bar would; atmosGames.add says the same for the games you add).
-- Once the plugin has loaded (Hyprland reads this file again then), when
-- its rule exists.
if atmosBars.plugin() then
    for name, class in pairs({ ["atmos-bars-none-steam"] = STEAM_CLASS, ["atmos-bars-none-games"] = GAMES_CLASS }) do
        hl.window_rule({ name = name, match = { class = class }, ["atmos_bars:no_bar"] = true })
    end
end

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
-- Super+V: clipboard history, as Windows' (Atmos's: clipboard-history.cjs),
-- opened above the taskbar with the keyboard; again closes it.
hl.bind("SUPER + V", hl.dsp.exec_cmd(CONTROL .. "clipboard"))
-- The volume keys (PipeWire's wpctl, up to 100%), on the lock screen too and
-- held down; Atmos shows the volume on its taskbar (taskbar-tray.js).
local VOLUME = "/usr/bin/wpctl set-volume -l 1 @DEFAULT_AUDIO_SINK@ "
hl.bind("XF86AudioRaiseVolume", hl.dsp.exec_cmd(VOLUME .. "5%+"), { locked = true, repeating = true })
hl.bind("XF86AudioLowerVolume", hl.dsp.exec_cmd(VOLUME .. "5%-"), { locked = true, repeating = true })
hl.bind("XF86AudioMute", hl.dsp.exec_cmd("/usr/bin/wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle"), { locked = true })
-- The media keys, on the lock screen too: Atmos's Now Playing, for whatever
-- its widget shows (rev/play, rev/next, rev/previous), through
-- atmos-control. Taken here, so neither the page nor Chromium's own media
-- controls see them: one press, one action.
local MEDIA = "/usr/bin/atmos-control "
hl.bind("XF86AudioPlay",  hl.dsp.exec_cmd(MEDIA .. "play-pause"), { locked = true })
hl.bind("XF86AudioPause", hl.dsp.exec_cmd(MEDIA .. "play-pause"), { locked = true })
hl.bind("XF86AudioNext",  hl.dsp.exec_cmd(MEDIA .. "next"),       { locked = true })
hl.bind("XF86AudioPrev",  hl.dsp.exec_cmd(MEDIA .. "previous"),   { locked = true })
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
    if superTap.presses == 1 then hl.exec_cmd("/usr/bin/atmos-control launcher") end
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
    hl.exec_cmd("/usr/bin/atmos-control switcher-" .. verb)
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
-- While Alt+Tab or Task View is open, its keys wherever the keyboard is (a
-- web page that kept it, say), with Alt held or not: Esc lets go, Enter
-- chooses, the arrows move. Binds of their own, on only while it's open:
-- Atmos turns them on and off with it (hypr.cjs switcherKeys), and off as it
-- starts (one left on by an Atmos that ended).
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
-- On with Alt+Tab held (`holding`: Alt coming up chooses) or Task View open; off as either goes.
function atmosSwitcher.keys(on, holding)
    for _, bind in ipairs(atmosSwitcher.binds) do
        if bind and bind.set_enabled then bind:set_enabled(on == true) end
    end
    atmosSwitcher.active = on == true and holding == true
end
atmosSwitcher.keys(false)

-- Every key, before Hyprland's binds: the Super tap's count, Alt coming up.
hl.on("input.keyboard.key", function(keycode, timeMs, state)
    superTap.key(keycode, timeMs, state)
    atmosSwitcher.key(keycode, timeMs, state)
    atmosSnip.key(keycode, timeMs, state)
end)

-- Task View, as Windows' Win+Tab: every window as tiles, open until one is
-- clicked or chosen with the arrows and Enter, or it's let go (Esc, or the
-- same key again): the keys are Alt+Tab's, above. Super+Tab; a mouse
-- button can be bound to it in your own config (atmosTaskView, and "Your
-- own config" at the end). A tap of Super with Tab is no tap: the command
-- bar stays shut.
-- (atmosTaskView is a global so your own config can bind it.)
function atmosTaskView() hl.exec_cmd("/usr/bin/atmos-control taskview") end
hl.bind("SUPER + Tab", atmosTaskView)

-- Snapping (atmosSnap, above): Super and the arrows; Super+D the desktop;
-- the left button seen down and up for edge drags, passed on as it was
-- (never taken from the window clicked, with any modifier, under a
-- shortcut inhibitor too, never shadowing another bind).
for _, direction in ipairs({ "Left", "Right", "Up", "Down" }) do
    hl.bind("SUPER + " .. direction, function() atmosSnap.key(direction) end)
end
hl.bind("SUPER + D", atmosSnap.showDesktop)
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
--   hl.bind("mouse:277", atmosTaskView)       -- a mouse button for Task View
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
