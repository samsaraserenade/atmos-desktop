-- A model of Hyprland 0.56's stacking, for the e2e tests (shell-stacking.cjs):
-- linux/hyprland.lua run as Hyprland would, and the Lua Atmos sends (hyprctl
-- eval) run against windows kept here, with what Hyprland's source does when
-- a window is focused, raised or made fullscreen (FocusState.cpp,
-- FullscreenHandler.cpp setNoMembersAboveFullscreen, Window.cpp
-- isAllowedOverFullscreen):
--   - a workspace with a fullscreen window (maximised is one) draws it, then
--     only the floating windows let over it (and pinned ones); the rest are
--     hidden and take no clicks;
--   - a floating window given the keyboard there is let over it, and stays
--     so until that workspace's fullscreen is set or unset again;
--   - a tiled one given the keyboard there takes its fullscreen away;
--   - a floating window given the keyboard comes to the top.
-- No compositor: lines on stdin, answers on stdout, one line each.
--   eval <lua>                            what Atmos sent ("ok")
--   clients                               the windows, as hyprctl clients -j
--   map <addr> <pid> <x> <y> <w> <h> <floating 0|1> <ws> <class> <title…>
--   click <x> <y>                         a click there (who took it): the left button's binds, the focus, the raise
--   top <x> <y>                           the window drawn on top there
--   request-max <addr>                    the app asks to be maximised
--   focused                               which window has the keyboard
--   tick                                  Hyprland's timers once
--   pointer <x> <y>                       the pointer there
--   press | release                       the left button (hyprland.lua's binds on it)
--   drag <x> <y>                          the pointer there with the button down, the
--                                         window that had the keyboard at the press
--                                         moved with it (as Hyprland's drag), the timers once
--   key <keys…>                           a bind's keys pressed ("SUPER + Left")
--   window <addr>                         one window, as clients gives it
--   preview                               the snap preview, as hyprland.lua last asked the compositor for it
--   stack                                 what's drawn on the active workspace, bottom to top
--   area                                  the work area Atmos last said (atmosMax.area)
-- A window given the keyboard says so ("window.active", with Hyprland's reason: 3 from hl.dsp.focus, 5 a click).
-- What hyprland.lua runs through atmos-control is written to $ATMOS_CONTROL
-- (the run's control pipe), as atmos-control would.
-- Usage: lua scripts/e2e/hypr-model.lua linux/hyprland.lua
local windows, z, events, timers = {}, {}, {}, {}
local focused = nil
local binds = {}
local cursor = { x = 1, y = 1 }
local snapPreview = nil
local held = nil -- the window a press found with the keyboard, and where the drag began

-- Those there are now, each once (a oneshot takes itself out as it runs).
local function runTimers() for _, fn in ipairs({ table.unpack(timers) }) do fn() end end

local function byAddress(address)
  for _, w in ipairs(windows) do if w.address == address then return w end end
  return nil
end
local function onWorkspace(id)
  local out = {}
  for _, address in ipairs(z) do local w = byAddress(address); if w and w.workspace.id == id then table.insert(out, w) end end
  return out
end
local function fullscreenOn(id)
  for _, w in ipairs(windows) do if w.workspace.id == id and (w.fullscreen or 0) > 0 then return w end end
  return nil
end
local function toTop(w)
  for i, address in ipairs(z) do if address == w.address then table.remove(z, i) break end end
  table.insert(z, w.address)
end
-- alter_zorder "bottom" (WindowState.cpp lower): the bottom of the stack (extensions' effects' window, under the other pinned ones).
local function toBottom(w)
  for i, address in ipairs(z) do if address == w.address then table.remove(z, i) break end end
  table.insert(z, 1, w.address)
end
-- setNoMembersAboveFullscreen
local function settle(id)
  local fs = fullscreenOn(id)
  for _, w in ipairs(windows) do
    if w.workspace.id == id and w ~= fs and not w.pinned then w.allowed_over_fullscreen = fs == nil end
  end
end
-- Hyprland 0.56 hands Lua its windows, monitors and workspaces as objects
-- (userdata: LuaWindow.cpp, LuaMonitor.cpp), read like tables but never of
-- type "table"; so does the model (9 October: hyprland.lua took a monitor
-- for nothing, so no drag reached a screen edge, and plain tables here hid
-- it). A file handle is a userdata plain Lua can make; it's given the
-- object's fields. `fields(k)` answers each read.
local function object(fields, set)
  local handle = io.tmpfile()
  debug.setmetatable(handle, { __index = function(_, k) return fields(k) end, __newindex = function(_, k, v) if set then set(k, v) end end, __name = 'HyprObject' })
  return handle
end
-- What hyprland.lua is given of a window: as Hyprland 0.56's Lua gives it,
-- its place and size { x, y } (LuaWindow.cpp), not the arrays the model keeps
-- (and hyprctl's JSON has). Read through to the model's window; set through too.
local views, reals = {}, setmetatable({}, { __mode = 'k' })
local function view(w)
  if type(w) ~= 'table' then return w end
  if not views[w] then
    local v = object(function(k)
      if k == 'at' or k == 'size' then local p = w[k]; return p and { x = p[1], y = p[2] } or nil end
      if k == 'workspace' then return w.workspace and { id = w.workspace.id, name = w.workspace.name or tostring(w.workspace.id) } or nil end
      -- As clients gives it: 0 the window with the keyboard, then down the stack.
      if k == 'focus_history_id' then
        if w == focused then return 0 end
        for i, address in ipairs(z) do if address == w.address then return #z - i + 1 end end
        return nil
      end
      return w[k]
    end, function(k, value) w[k] = value end)
    views[w] = v
    reals[v] = w
  end
  return views[w]
end
local function real(w) return reals[w] or w end
-- The one monitor (3840×2160 at 125%), and the active workspace as it is when read.
local MONITOR = { x = 0, y = 0, width = 3840, height = 2160, scale = 1.25 }
local monitor = object(function(k) return MONITOR[k] end)
local activeWorkspace = object(function(k)
  local id = focused and focused.workspace.id or 1
  local fs = fullscreenOn(id)
  return ({ id = id, has_fullscreen = fs ~= nil, fullscreen_mode = fs and fs.fullscreen or 0 })[k]
end)
local function views_of(list) local out = {}; for i, w in ipairs(list) do out[i] = view(w) end; return out end

local function emit(name, w, ...) if events[name] then events[name](view(w), ...) end end
-- Hyprland's own maximised and fullscreen sizes (a work area narrower than
-- Atmos's maximise, so the two can't be mistaken; the screen), and back after.
local WORK_AREA, SCREEN = { 0, 0, 2782, 1674 }, { 0, 0, 3072, 1728 }
local function setFullscreen(w, mode)
  if (w.fullscreen or 0) == mode then return end
  if (w.fullscreen or 0) == 0 then w.before = { at = w.at, size = w.size } end
  if mode == 0 and w.before then w.at, w.size = w.before.at, w.before.size; w.before = nil
  elseif mode ~= 0 then local area = mode == 1 and WORK_AREA or SCREEN; w.at, w.size = { area[1], area[2] }, { area[3], area[4] } end
  w.fullscreen = mode
  settle(w.workspace.id)
  emit('window.fullscreen', w)
end
local function focus(w)
  local fs = fullscreenOn(w.workspace.id)
  if fs and fs ~= w then
    if w.floating then w.allowed_over_fullscreen = true
    else setFullscreen(fs, 0) end -- misc.on_focus_under_fullscreen = 2
  end
  focused = w
  if w.floating then toTop(w) end
end
-- What's drawn on the active workspace, bottom to top.
local function drawn()
  local id = focused and focused.workspace.id or 1
  local list = {}
  local fs = fullscreenOn(id)
  for _, w in ipairs(onWorkspace(id)) do
    if not w.pinned and (fs == nil or w == fs or w.allowed_over_fullscreen) and w ~= fs then table.insert(list, w) end
  end
  if fs then table.insert(list, 1, fs) end
  for _, address in ipairs(z) do local w = byAddress(address); if w and w.pinned then table.insert(list, w) end end
  return list
end
local function topAt(x, y)
  local list = drawn()
  for i = #list, 1, -1 do
    local w = list[i]
    if x >= w.at[1] and x < w.at[1] + w.size[1] and y >= w.at[2] and y < w.at[2] + w.size[2] then return w end
  end
  return nil
end

local function dispatcher(name) return function(arg) return { dispatcher = name, arg = arg or {} } end end
-- What hyprland.lua configures, read back as Hyprland's get_config("section.option") does (atmosShell.barOpen
-- reads the focus options before changing them).
local configured = {}
hl = setmetatable({
  monitor = function() end, env = function() end, window_rule = function() end,
  config = function(c)
    for section, options in pairs(type(c) == 'table' and c or {}) do
      if type(options) == 'table' then for key, value in pairs(options) do configured[section .. '.' .. key] = value end end
    end
  end,
  get_config = function(name) return configured[name] end,
  on = function(name, fn) events[name] = fn end,
  bind = function(keys, action, options)
    binds[keys .. ((options and options.release) and ' (release)' or '')] = action
    return { set_enabled = function() end }
  end,
  exec_cmd = function(cmd)
    local word = type(cmd) == 'string' and cmd:match('^/usr/bin/atmos%-control ([%w%-]+)$')
    local pipe = os.getenv('ATMOS_CONTROL')
    if word and pipe then local f = io.open(pipe, 'a'); if f then f:write(word, '\n'); f:close() end end
  end,
  -- A oneshot runs at the next tick, then is gone; a repeat at every tick.
  timer = function(fn, opts)
    if type(opts) == 'table' and opts.type == 'oneshot' then
      local entry
      entry = function() for i, t in ipairs(timers) do if t == entry then table.remove(timers, i) break end end fn() end
      table.insert(timers, entry)
    else table.insert(timers, fn) end
    return {}
  end,
  get_windows = function() return views_of(windows) end,
  get_active_window = function() return view(focused) end,
  get_active_workspace = function() return activeWorkspace end,
  get_active_monitor = function() return monitor end,
  get_monitor_at_cursor = function() return monitor end,
  get_cursor_pos = function() return { x = cursor.x, y = cursor.y } end,
  dispatch = function(d)
    local a, w = d.arg, real(d.arg.window)
    if d.dispatcher == 'focus' and w then focus(w); emit('window.active', w, 3) -- Desktop::FOCUS_REASON_DISPATCH_FOCUSWINDOW
    elseif d.dispatcher == 'window.alter_zorder' and w then if a.mode == 'bottom' then toBottom(w) else toTop(w) end
    elseif d.dispatcher == 'window.fullscreen' and w then
      local mode = a.mode == 'maximized' and 1 or 2
      if a.action == 'unset' then setFullscreen(w, 0)
      elseif a.action == 'set' then setFullscreen(w, mode)
      else setFullscreen(w, (w.fullscreen or 0) == mode and 0 or mode) end
    elseif d.dispatcher == 'window.set_prop' and w then
      -- As Hyprland 0.56: a value replaces the rule's too (COverridableVar's operator=), so after one, "unset"
      -- leaves the config's default (rounding 0), never the rule's again.
      w.props = w.props or {}
      w.props[a.prop] = a.value
    elseif d.dispatcher == 'window.move' and w and a.workspace then
      local id = tonumber(a.workspace)
      local from = w.workspace and w.workspace.id
      w.workspace = { id = id or -98, name = id and tostring(id) or tostring(a.workspace) }
      -- A floating window put on a workspace it wasn't on comes onto the screen (DefaultFloatingAlgorithm::movedTarget:
      -- fitBoxInWorkArea, Hyprland's own work area).
      if w.floating and id and id >= 1 and from ~= id then
        w.at = { math.max(WORK_AREA[1], math.min(w.at[1], WORK_AREA[1] + WORK_AREA[3] - w.size[1])),
                 math.max(WORK_AREA[2], math.min(w.at[2], WORK_AREA[2] + WORK_AREA[4] - w.size[2])) }
      end
    elseif d.dispatcher == 'window.move' and w and a.relative then w.at = { w.at[1] + a.x, w.at[2] + a.y }
    elseif d.dispatcher == 'window.move' and w then w.at = { a.x, a.y }
    elseif d.dispatcher == 'window.resize' and w then w.size = { a.x, a.y } end
  end,
  dsp = setmetatable({ window = setmetatable({}, { __index = function(_, k) return dispatcher('window.' .. k) end }) },
    { __index = function(_, k) return dispatcher(k) end }),
  -- Atmos's compositor's own functions (hl.atmos: its bars, canvas and zoom), answering as it does with
  -- nothing to act on: no bar on any window, no Atmos to tell (atmos-control instead).
  atmos = (function()
    local atmos = { height = function() return 0 end }
    for _, name in ipairs({ 'style', 'state', 'art', 'tell', 'follow', 'preview', 'launcher', 'keep_under', 'zoom', 'lines', 'fit', 'home' }) do
      atmos[name] = function() return false end
    end
    -- The snap preview, as last said (the verb below).
    atmos.preview = function(...) snapPreview = select('#', ...) > 0 and { ... } or nil return true end
    return atmos
  end)(),
}, { __index = function(_, k) error('hl.' .. k .. ' is not in the model') end })
dofile(arg[1])
-- Snapping's lines for the session's log: to $ATMOS_SNAP_LOG (the run's own), never a home's session.log.
if atmosSnip then atmosSnip.log = function() end end
if atmosSnap then
  atmosSnap.log = function(text)
    local path = os.getenv('ATMOS_SNAP_LOG')
    local f = path and io.open(path, 'a')
    if f then f:write('[snap] ', text, '\n'); f:close() end
  end
end
emit('hyprland.start')

-- hyprctl clients -j
local function json(value)
  local t = type(value)
  if t == 'nil' then return 'null' elseif t == 'boolean' or t == 'number' then return tostring(value)
  elseif t == 'string' then return '"' .. value:gsub('[%c"\\]', function(c) return string.format('\\u%04x', c:byte()) end) .. '"'
  elseif value[1] ~= nil then local out = {}; for _, item in ipairs(value) do table.insert(out, json(item)) end; return '[' .. table.concat(out, ',') .. ']'
  else local out = {}; for k, v in pairs(value) do table.insert(out, json(k) .. ':' .. json(v)) end; return '{' .. table.concat(out, ',') .. '}' end
end
local function clients()
  local out = {}
  for i, address in ipairs(z) do
    local w = byAddress(address)
    table.insert(out, {
      address = w.address, mapped = true, hidden = false, at = w.at, size = w.size, workspace = { id = w.workspace.id, name = w.workspace.name or tostring(w.workspace.id) },
      floating = w.floating, class = w.class, title = w.title, pid = w.pid, pinned = w.pinned or false,
      fullscreen = w.fullscreen or 0, focusHistoryID = w == focused and 0 or (#z - i + 1),
    })
  end
  return json(out)
end

for line in io.lines() do
  local verb, rest = line:match('^(%S+)%s*(.*)$')
  local answer = 'ok'
  if verb == 'eval' then
    local chunk, problem = load(rest)
    if chunk then local ok, err = pcall(chunk); if not ok then answer = 'error ' .. tostring(err):gsub('\n', ' ') end else answer = 'error ' .. problem end
  elseif verb == 'clients' then answer = clients()
  elseif verb == 'map' then
    local address, pid, x, y, w, h, floating, ws, class, title = rest:match('^(%S+) (%d+) (-?%d+) (-?%d+) (%d+) (%d+) ([01]) (%d+) (%S+) (.*)$')
    -- Hyprland's stable id: counted up from 0x18000000 (Window.cpp windowIDCounter), never another's.
    stableIds = (stableIds or 0x18000000) + 1
    local window = { address = address, stable_id = stableIds, pid = tonumber(pid), at = { tonumber(x), tonumber(y) }, size = { tonumber(w), tonumber(h) },
      floating = floating == '1', workspace = { id = tonumber(ws) }, class = class, title = title, fullscreen = 0, pinned = false, allowed_over_fullscreen = true }
    table.insert(windows, window)
    table.insert(z, address)
    if fullscreenOn(window.workspace.id) and window.floating then window.allowed_over_fullscreen = true end
    if not focused then focused = window end
    emit('window.open', window)
  elseif verb == 'click' then
    local x, y = rest:match('^(%-?%d+) (%-?%d+)$')
    local w = topAt(tonumber(x), tonumber(y))
    -- As Hyprland: the left button's binds first, then the focus said (FOCUS_REASON_CLICK), then a floating window
    -- clicked brought to the top (InputManager.cpp processMouseDownNormal), on every press.
    if binds['mouse:272'] then cursor = { x = tonumber(x), y = tonumber(y) }; binds['mouse:272']() end
    if w then
      if focused ~= w then focus(w); emit('window.active', w, 5) end
      if w.floating then toTop(w) end
      answer = w.address
    else answer = 'none' end
    if binds['mouse:272 (release)'] then binds['mouse:272 (release)']() end
  elseif verb == 'top' then
    local x, y = rest:match('^(%-?%d+) (%-?%d+)$')
    local w = topAt(tonumber(x), tonumber(y))
    answer = w and w.address or 'none'
  elseif verb == 'request-max' then
    local w = byAddress(rest)
    if w then setFullscreen(w, 1) end
  elseif verb == 'focused' then
    answer = focused and focused.address or 'none'
  elseif verb == 'tick' then
    runTimers()
  elseif verb == 'pointer' then
    local x, y = rest:match('^(%-?%d+) (%-?%d+)$')
    cursor = { x = tonumber(x), y = tonumber(y) }
  elseif verb == 'press' then
    held = focused and { window = focused, at = { focused.at[1], focused.at[2] }, from = { x = cursor.x, y = cursor.y } } or nil
    if binds['mouse:272'] then binds['mouse:272']() end
  elseif verb == 'release' then
    if binds['mouse:272 (release)'] then binds['mouse:272 (release)']() end
    if held and held.begun then atmosSnap.ended(cursor.x, cursor.y) end
    held = nil
  elseif verb == 'drag' then
    local x, y = rest:match('^(%-?%d+) (%-?%d+)$')
    cursor = { x = tonumber(x), y = tonumber(y) }
    if held then
      -- As the compositor says a drag (src/atmos/drag.cpp): begun as it first moves, then where the pointer is.
      local w = held.window
      if not held.begun then held.begun = true atmosSnap.began(w.address, held.from.x, held.from.y, held.at[1], held.at[2], w.size[1], w.size[2]) end
      w.at = { held.at[1] + cursor.x - held.from.x, held.at[2] + cursor.y - held.from.y }
      atmosSnap.moved(cursor.x, cursor.y)
    end
    runTimers()
  elseif verb == 'key' then
    if binds[rest] then binds[rest]() else answer = 'no bind ' .. rest end
  elseif verb == 'window' then
    local w = byAddress(rest)
    answer = w and json({ address = w.address, at = w.at, size = w.size, workspace = { id = w.workspace.id, name = w.workspace.name or tostring(w.workspace.id) }, fullscreen = w.fullscreen or 0, pinned = w.pinned or false, rounding = w.props and w.props.rounding or 'rule', border = w.props and w.props.border_size or 'rule' }) or 'none'
  elseif verb == 'area' then
    local a = atmosMax and atmosMax.area
    answer = a and json({ x = a.x, y = a.y, width = a.width, height = a.height }) or 'none'
  elseif verb == 'preview' then
    answer = snapPreview and json({ x = snapPreview[1], y = snapPreview[2], width = snapPreview[3], height = snapPreview[4] }) or 'none'
  elseif verb == 'stack' then
    local out = {}
    for _, w in ipairs(drawn()) do table.insert(out, w.address) end
    answer = table.concat(out, ',')
  end
  io.write(answer, '\n'); io.flush()
end
