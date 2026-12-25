-- linux/hyprland.lua's keys, as Hyprland 0.56 runs them, for the e2e tests
-- (shell-switcher.cjs): no compositor. Lines on stdin:
--   press <xkb keycode> <keysym>    a key down: every key to "input.keyboard.key"
--                                   first, then the enabled bind for the mods
--                                   held and that key
--   release <xkb keycode> <keysym>  a key up: to "input.keyboard.key", then the
--                                   release binds for the mods held and that key,
--                                   unless shadowed: once a bind fires, Hyprland
--                                   0.56 shadows the binds on every key still held
--                                   (KeybindManager.cpp shadowKeybinds; Alt+Tab's
--                                   Alt, 8 October 2026), a transparent one aside
--   eval <lua>                      what Atmos sent Hyprland (atmosSwitcher.keys)
-- What the config runs is written out as "exec <command>", one a line.
-- Its timers (hl.timer: the snip keys') run once the line that set them is
-- done, in the order they were set.
-- Usage: lua scripts/e2e/hypr-keys.lua linux/hyprland.lua
local binds, events, timers = {}, {}, {}
local function noop() end
local function dispatcher(_, name) return function(arg) return { dispatcher = name, arg = arg } end end
hl = setmetatable({
  monitor = noop, env = noop, config = noop, window_rule = noop,
  on = function(name, fn) events[name] = fn end,
  bind = function(keys, action, options)
    local bind = { keys = keys, action = action, options = options or {}, enabled = true }
    function bind:set_enabled(on) self.enabled = on end
    table.insert(binds, bind)
    return bind
  end,
  exec_cmd = function(cmd) io.write('exec ', cmd, '\n'); io.flush() end,
  get_active_window = function() return nil end,
  get_active_workspace = function() return { id = 1 } end,
  get_windows = function() return {} end,
  get_active_monitor = function() return { x = 0, y = 0, scale = 1.25 } end,
  get_config = function() return nil end,
  timer = function(fn) table.insert(timers, fn); return {} end,
  dispatch = noop,
  dsp = setmetatable({ window = setmetatable({}, { __index = dispatcher }) }, { __index = dispatcher }),
  -- Atmos's compositor's own functions (hl.atmos: its bars, canvas and zoom), answering as it does with
  -- nothing to act on: no bar on any window, no Atmos to tell (atmos-control instead).
  atmos = (function()
    local atmos = { height = function() return 0 end }
    for _, name in ipairs({ 'style', 'state', 'art', 'tell', 'follow', 'launcher', 'keep_under', 'zoom', 'lines', 'fit', 'home' }) do
      atmos[name] = function() return false end
    end
    atmos.fit = function() io.write('dispatch canvas.fit\n'); io.flush() return true end
    return atmos
  end)(),
}, { __index = function(_, k) error('hl.' .. k .. ' is not in the stand-in') end })
dofile(arg[1])
-- Snapping's lines for the session's log: nowhere (never a home's session.log).
if atmosSnap then atmosSnap.log = function() end end
if atmosSnip then atmosSnip.log = function() end end

local MODS = { Alt_L = 'ALT', Alt_R = 'ALT', Shift_L = 'SHIFT', Shift_R = 'SHIFT', Super_L = 'SUPER', Super_R = 'SUPER', Control_L = 'CTRL', Control_R = 'CTRL' }
local held = {}
local shadowed = {} -- keysym -> true: a bind fired while it was held
-- A bind's keys ("ALT + SHIFT + Tab") as its mods and its key.
local function parse(keys)
  local parts = {}
  for part in string.gmatch(keys, '[^+]+') do table.insert(parts, (part:gsub('^%s+', ''):gsub('%s+$', ''))) end
  local key = table.remove(parts)
  local mods = {}
  for _, mod in ipairs(parts) do mods[mod] = true end
  return mods, key
end
local function same(a, b)
  for k in pairs(a) do if not b[k] then return false end end
  for k in pairs(b) do if not a[k] then return false end end
  return true
end
-- A bind's action: Lua, or a dispatcher (exec_cmd's command written out as the config's own would be).
local function act(bind)
  if type(bind.action) == 'function' then bind.action(); return end
  local d = bind.action or {}
  if d.dispatcher == 'exec_cmd' then io.write('exec ', tostring(d.arg), '\n') else io.write('dispatch ', tostring(d.dispatcher), '\n') end
  io.flush()
end
local t = 0
for line in io.lines() do
  local verb, rest = line:match('^(%S+)%s*(.*)$')
  if verb == 'eval' then
    assert(load(rest))()
  elseif verb == 'press' or verb == 'release' then
    local code, sym = rest:match('^(%d+)%s+(%S+)$')
    t = t + 30
    if events['input.keyboard.key'] then events['input.keyboard.key'](tonumber(code), t, verb == 'press' and 1 or 0) end
    local mods = {}
    for _, mod in pairs(held) do mods[mod] = true end
    if verb == 'press' then
      if MODS[sym] then held[sym] = MODS[sym] else
        local fired = false
        for _, bind in ipairs(binds) do
          if bind.enabled and not bind.options.release then
            local bindMods, key = parse(bind.keys)
            if key:lower() == sym:lower() and same(bindMods, mods) then act(bind); fired = true end
          end
        end
        if fired then for key in pairs(held) do shadowed[key] = true end end
      end
    else
      for _, bind in ipairs(binds) do
        if bind.enabled and bind.options.release and (bind.options.transparent or not shadowed[sym]) then
          local bindMods, key = parse(bind.keys)
          if key:lower() == sym:lower() and same(bindMods, mods) then act(bind) end
        end
      end
      held[sym] = nil
      shadowed[sym] = nil
    end
  end
  -- The timers the line set, now (none waits for another line).
  while #timers > 0 do table.remove(timers, 1)() end
  io.write('done\n'); io.flush()
end
