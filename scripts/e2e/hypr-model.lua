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
--   click <x> <y>                         a click there (who took it)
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
--   stack                                 what's drawn on the active workspace, bottom to top
--   area                                  the work area Atmos last said (atmosMax.area)
-- What hyprland.lua runs through atmos-control is written to $ATMOS_CONTROL
-- (the run's control pipe), as atmos-control would.
-- Usage: lua scripts/e2e/hypr-model.lua linux/hyprland.lua
local windows, z, events, timers = {}, {}, {}, {}
local focused = nil
local binds = {}
local cursor = { x = 1, y = 1 }
local held = nil -- the window a press found with the keyboard, and where the drag began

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
-- Hyprland's own maximised and fullscreen sizes (the work area as the
-- sidebar leaves it at 290 on the right; the screen), and back after.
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
  timer = function(fn) table.insert(timers, fn); return {} end,
  get_windows = function() return views_of(windows) end,
  get_active_window = function() return view(focused) end,
  get_active_workspace = function() return activeWorkspace end,
  get_active_monitor = function() return monitor end,
  get_monitor_at_cursor = function() return monitor end,
  get_cursor_pos = function() return { x = cursor.x, y = cursor.y } end,
  dispatch = function(d)
    local a, w = d.arg, real(d.arg.window)
    if d.dispatcher == 'focus' and w then focus(w)
    elseif d.dispatcher == 'window.alter_zorder' and w then toTop(w)
    elseif d.dispatcher == 'window.fullscreen' and w then
      local mode = a.mode == 'maximized' and 1 or 2
      if a.action == 'unset' then setFullscreen(w, 0)
      elseif a.action == 'set' then setFullscreen(w, mode)
      else setFullscreen(w, (w.fullscreen or 0) == mode and 0 or mode) end
    elseif d.dispatcher == 'window.set_prop' and w then
      w.props = w.props or {}
      w.props[a.prop] = a.value ~= 'unset' and a.value or nil
    elseif d.dispatcher == 'window.move' and w and a.workspace then
      local id = tonumber(a.workspace)
      w.workspace = { id = id or -98, name = id and tostring(id) or tostring(a.workspace) }
    elseif d.dispatcher == 'window.move' and w then w.at = { a.x, a.y }
    elseif d.dispatcher == 'window.resize' and w then w.size = { a.x, a.y } end
  end,
  dsp = setmetatable({ window = setmetatable({}, { __index = function(_, k) return dispatcher('window.' .. k) end }) },
    { __index = function(_, k) return dispatcher(k) end }),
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
    local window = { address = address, pid = tonumber(pid), at = { tonumber(x), tonumber(y) }, size = { tonumber(w), tonumber(h) },
      floating = floating == '1', workspace = { id = tonumber(ws) }, class = class, title = title, fullscreen = 0, pinned = false, allowed_over_fullscreen = true }
    table.insert(windows, window)
    table.insert(z, address)
    if fullscreenOn(window.workspace.id) and window.floating then window.allowed_over_fullscreen = true end
    if not focused then focused = window end
    emit('window.open', window)
  elseif verb == 'click' then
    local x, y = rest:match('^(%-?%d+) (%-?%d+)$')
    local w = topAt(tonumber(x), tonumber(y))
    if w then focus(w); answer = w.address else answer = 'none' end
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
    for _, fn in ipairs(timers) do fn() end
  elseif verb == 'pointer' then
    local x, y = rest:match('^(%-?%d+) (%-?%d+)$')
    cursor = { x = tonumber(x), y = tonumber(y) }
  elseif verb == 'press' then
    held = focused and { window = focused, at = { focused.at[1], focused.at[2] }, from = { x = cursor.x, y = cursor.y } } or nil
    if binds['mouse:272'] then binds['mouse:272']() end
  elseif verb == 'release' then
    held = nil
    if binds['mouse:272 (release)'] then binds['mouse:272 (release)']() end
  elseif verb == 'drag' then
    local x, y = rest:match('^(%-?%d+) (%-?%d+)$')
    cursor = { x = tonumber(x), y = tonumber(y) }
    if held then held.window.at = { held.at[1] + cursor.x - held.from.x, held.at[2] + cursor.y - held.from.y } end
    for _, fn in ipairs(timers) do fn() end
  elseif verb == 'key' then
    if binds[rest] then binds[rest]() else answer = 'no bind ' .. rest end
  elseif verb == 'window' then
    local w = byAddress(rest)
    answer = w and json({ address = w.address, at = w.at, size = w.size, workspace = { id = w.workspace.id, name = w.workspace.name or tostring(w.workspace.id) }, fullscreen = w.fullscreen or 0, pinned = w.pinned or false, rounding = w.props and w.props.rounding or 'rule' }) or 'none'
  elseif verb == 'area' then
    local a = atmosMax and atmosMax.area
    answer = a and json({ x = a.x, y = a.y, width = a.width, height = a.height }) or 'none'
  elseif verb == 'stack' then
    local out = {}
    for _, w in ipairs(drawn()) do table.insert(out, w.address) end
    answer = table.concat(out, ',')
  end
  io.write(answer, '\n'); io.flush()
end
