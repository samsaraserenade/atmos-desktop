'use strict';
// hyprland.lua run by Lua with a stand-in for Hyprland's `hl`: the config
// loads, its binds are the ones meant, and the Super tap opens Atmos's
// command bar only when Super was pressed and released alone. The key
// events come as Hyprland 0.56 gives them (every key to "input.keyboard.key"
// before its binds; the release bind on Super_L whenever Super comes up).
// Run by dev-install.sh before it installs; needs lua (pacman -S lua).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CONFIG = path.join(__dirname, 'hyprland.lua');
// Never your own home: hyprland.lua appends snapping's lines to the session's log there
// (~/.local/state/atmos/session.log). Every Lua run here gets a home of its own; the harness catches the lines anyway.
const TEST_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-hyprland-home-'));
process.env.HOME = TEST_HOME;
process.env.XDG_STATE_HOME = path.join(TEST_HOME, '.local', 'state');
// Nor your own Hyprland config (~/.config/hypr/atmos-local.lua, which hyprland.lua runs last).
process.env.XDG_CONFIG_HOME = path.join(TEST_HOME, '.config');
const lua = spawnSync('lua', ['-v']).status === 0;
// Atmos saying a window is its own, by address and role, as main does once it knows it by its pid
// (own-windows.cjs): the Lua hypr.cjs makes for it, run where the window is listed.
const { lua: hyprLua } = require('../core/js/core/hypr.cjs');
const ownLua = (address, role) => `assert(load(${JSON.stringify(hyprLua.registerAtmos(address, role))}))()`;
// hyprland.lua keeps its sidebar lines until the next contract bump (Atmos has none since 3 Nov 2026, and can't name one):
// what they do is still checked, the window named by hand.
const sidebarLua = address => `assert(load(${JSON.stringify(hyprLua.registerAtmos(address, 'desktop').replaceAll("'desktop'", "'sidebar'"))}))()`;

// The stand-in: hl.* records what the config asks for; then `steps`
// (press/release by xkb keycode, with the time) run through its handlers.
const HARNESS = `
local recorded = { binds = {}, execs = {}, events = {} }
-- Hyprland 0.56 hands Lua its windows, monitors and workspaces as objects
-- (userdata), read like tables but never of type "table": a file handle is
-- a userdata plain Lua can make, given the table's fields.
function object(fields)
  local handle = io.tmpfile()
  debug.setmetatable(handle, { __index = fields, __newindex = fields, __name = 'HyprObject' })
  return handle
end
local function dispatcher(name) return function(arg) return { dispatcher = name, arg = arg } end end
hl = setmetatable({
  monitor = function(spec) recorded.monitor = spec end,
  env = function(name, value, dbus) recorded.env = recorded.env or {}; table.insert(recorded.env, name .. '=' .. value .. (dbus and ' (dbus)' or '')) end,
  config = function(c) recorded.config = c; recorded.configs = recorded.configs or {}; table.insert(recorded.configs, c) end,
  window_rule = function(rule) recorded.rules = recorded.rules or {}; table.insert(recorded.rules, rule) end,
  on = function(name, fn) recorded.events[name] = fn end,
  bind = function(keys, action, options)
    local bind = { keys = keys, action = action, options = options or {}, enabled = true }
    function bind:set_enabled(on) self.enabled = on end
    table.insert(recorded.binds, bind)
    return bind
  end,
  exec_cmd = function(cmd) table.insert(recorded.execs, cmd) end,
  get_active_window = function() return nil end,
  dispatch = function() end,
  -- Atmos's compositor's own functions (hl.atmos: its bars, glass, canvas and zoom), answering as it does with
  -- nothing to act on: no bar on any window, no Atmos to tell (atmos-control instead). A test sets its own.
  atmos = (function()
    local atmos = { height = function() return 0 end }
    for _, name in ipairs({ 'style', 'state', 'art', 'glass', 'tell', 'follow', 'launcher', 'keep_under', 'zoom', 'fit', 'home' }) do
      atmos[name] = function() return false end
    end
    return atmos
  end)(),
  dsp = setmetatable({ window = setmetatable({}, { __index = function(_, k) return dispatcher('window.' .. k) end }) },
    { __index = function(_, k) return dispatcher(k) end }),
}, { __index = function(_, k) error('hl.' .. k .. ' is not in the stand-in') end })
dofile(arg[1])
-- Snapping's log lines (atmosSnap.log), kept here, never written to a file.
recorded.log = {}
if atmosSnap then atmosSnap.log = function(text) table.insert(recorded.log, text) end end
if atmosSnip then atmosSnip.log = function(text) table.insert(recorded.log, text) end end

local function bindFor(keys, release)
  for _, b in ipairs(recorded.binds) do
    if b.keys == keys and (b.options.release == true) == release then return b end
  end
end
-- One stroke: "+133" press, "-133" release, at 30 ms apart.
local SUPER_L = 133
local t = 0
for step in string.gmatch(arg[2], '[^,]+') do
  if step == 'pause' then t = t + 10000 else
    local state = step:sub(1, 1) == '+' and 1 or 0
    local code = tonumber(step:sub(2))
    t = t + 30
    recorded.events['input.keyboard.key'](code, t, state)
    -- Hyprland's worst case: the release bind runs whenever Super_L comes up.
    if code == SUPER_L and state == 0 then bindFor('SUPER + Super_L', true).action() end
  end
end
local opened = 0
for _, cmd in ipairs(recorded.execs) do if cmd == '/usr/bin/atmos-control launcher' then opened = opened + 1 end end
local summary = {}
for _, b in ipairs(recorded.binds) do table.insert(summary, b.keys .. (b.options.release and ' (release)' or '')) end
print(opened)
print(table.concat(summary, '|'))
print(recorded.monitor and recorded.monitor.scale or 'none')
print(recorded.monitor and recorded.monitor.reserved_area and recorded.monitor.reserved_area.bottom or 'none')
local input = recorded.config and recorded.config.input or {}
print(tostring(input.accel_profile) .. ' ' .. tostring(input.sensitivity))
-- The workspace binds' targets, the rules (name: class match; what they set), the edge resizing.
local targets = {}
for _, b in ipairs(recorded.binds) do
  if type(b.action) == 'table' and b.action.dispatcher == 'focus' and b.action.arg and b.action.arg.workspace then
    table.insert(targets, b.keys .. '=' .. tostring(b.action.arg.workspace))
  end
end
print(table.concat(targets, '|'))
local rules = {}
for _, r in ipairs(recorded.rules or {}) do
  table.insert(rules, table.concat({ r.name, tostring(r.match and r.match.class), tostring(r.float), tostring(r.tile), tostring(r.workspace), tostring(r.fullscreen), tostring(r.match and r.match.title), tostring(r.pin), tostring(r.no_initial_focus), tostring(r.move), tostring(r.no_blur), tostring(r.center), tostring(r.rounding) }, '~'))
end
print(table.concat(rules, '\t'))
local general = recorded.config and recorded.config.general or {}
print(tostring(general.resize_on_border) .. ' ' .. tostring(general.extend_border_grab_area))
local cursor = recorded.config and recorded.config.cursor or {}
print(table.concat(recorded.env or {}, '|') .. ' hyprcursor=' .. tostring(cursor.enable_hyprcursor))
print(tostring(atmosLua and atmosLua.contract) .. ' ' .. tostring(atmosLua and atmosLua.sum) .. ' ' .. tostring(atmosLua and atmosLua.path))
print(tostring(input.kb_layout) .. '|' .. tostring(input.kb_variant) .. '|' .. tostring(input.kb_options))
`;

const harness = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-hyprland-')), 'harness.lua');
fs.writeFileSync(harness, HARNESS);
// Both temporary folders (the home above, the harness's), removed once the tests are done.
test.after(() => { for (const dir of [TEST_HOME, path.dirname(harness)]) fs.rmSync(dir, { recursive: true, force: true }); });

/** How many times a stroke list opens the command bar, and the config's binds. */
function run(steps, { displayConf = null, cursorThemes = [], keyboard = {}, local = null } = {}) {
  // A config folder of its own: display.conf as given (null: none); a home of its own, with these cursor themes in ~/.local/share/icons.
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-config-'));
  if (displayConf !== null) { fs.mkdirSync(path.join(config, 'atmos')); fs.writeFileSync(path.join(config, 'atmos', 'display.conf'), displayConf); }
  // Your own config (atmos-local.lua) as given (null: none).
  if (local !== null) { fs.mkdirSync(path.join(config, 'hypr')); fs.writeFileSync(path.join(config, 'hypr', 'atmos-local.lua'), local); }
  for (const name of cursorThemes) {
    fs.mkdirSync(path.join(config, 'home', '.local', 'share', 'icons', name, 'cursors'), { recursive: true });
    fs.writeFileSync(path.join(config, 'home', '.local', 'share', 'icons', name, 'cursors', 'left_ptr'), '');
  }
  const env = { ...process.env, XDG_CONFIG_HOME: config, HOME: path.join(config, 'home') };
  delete env.XDG_DATA_HOME;
  // The keyboard layout atmos-session hands over: as given, never the session's own.
  for (const name of ['XKB_DEFAULT_LAYOUT', 'XKB_DEFAULT_VARIANT', 'XKB_DEFAULT_OPTIONS']) delete env[name];
  Object.assign(env, keyboard);
  const result = spawnSync('lua', [harness, CONFIG, steps], { encoding: 'utf8', env });
  fs.rmSync(config, { recursive: true, force: true });
  assert.equal(result.status, 0, result.stderr);
  const [opened, binds, scale, reserved, mouse, targets, rules, edges, cursor, report, keys] = result.stdout.trim().split('\n');
  return {
    opened: Number(opened), binds: binds.split('|'), scale: Number(scale), reserved: Number(reserved), mouse, edges, cursor, report, keyboard: keys,
    targets: targets.split('|'),
    rules: Object.fromEntries(rules.split('\t').map(line => {
      const [name, cls, float, tile, workspace, fullscreen, title, pin, noFocus, move, noBlur, center, rounding] = line.split('~');
      return [name, { class: cls, float: float === 'true', tile: tile === 'true', workspace, fullscreen: fullscreen === 'true', title, pin: pin === 'true', noInitialFocus: noFocus === 'true', move, noBlur: noBlur === 'true', center: center === 'true', rounding: rounding === 'nil' ? null : Number(rounding) }];
    })),
    // In the order they're declared: of two rules setting the same thing, Hyprland keeps the later one's.
    ruleOrder: rules.split('\t').map(line => line.split('~')[0]),
  };
}

// xkb keycodes (evdev + 8): Super_L 133, Super_R 134, Shift_L 50, S 39, L 46, Return 36, A 38.
const options = { skip: !lua && 'lua is not installed (pacman -S lua)' };

test('the config loads, with its binds', options, () => {
  const { binds } = run('');
  for (const keys of ['CTRL + ALT + Delete', 'SUPER + L', 'SUPER + V', 'SUPER + SHIFT + S', 'Print', 'SUPER + SHIFT + F', 'SHIFT + Print', 'SUPER + Super_L (release)', 'SUPER + SHIFT + Q', 'XF86AudioPlay', 'XF86AudioRaiseVolume']) {
    assert.ok(binds.includes(keys), keys);
  }
  assert.ok(!binds.some(keys => /Super_R/.test(keys)), 'Super_R left alone');
});

// libinput's flat profile multiplies each count by 1 + sensitivity, and
// Hyprland moves the pointer in layout pixels (scale × real ones): with
// 1/scale - 1, one count is one real pixel at the saved scale.
test('the mouse: flat, sensitivity 1/scale - 1 for the saved scale', options, () => {
  assert.equal(run('').mouse, 'flat 0.0', 'no display.conf: 100%, neutral');
  for (const [saved, scale, expected] of [['scale 1\n', 1, 0], ['scale 1.25\n', 1.25, -0.2], ['scale 1.5\n', 1.5, -1 / 3], ['scale 1.666667\n', 1.666667, -0.4], ['scale 2\n', 2, -0.5]]) {
    const [profile, value] = run('', { displayConf: saved }).mouse.split(' ');
    const sensitivity = Number(value);
    assert.equal(profile, 'flat');
    assert.ok(Math.abs(sensitivity - (1 / scale - 1)) < 1e-9 && Math.abs(sensitivity - expected) < 1e-6, `${saved.trim()}: ${sensitivity}`);
    assert.ok(Math.abs((1 + sensitivity) * scale - 1) < 1e-9, `${saved.trim()}: a count is a real pixel`);
  }
});

test('Super tapped alone opens the command bar, each time', options, () => {
  assert.equal(run('+133,-133').opened, 1);
  assert.equal(run('+133,-133,+133,-133').opened, 2, 'a second tap: toggled again');
  assert.equal(run('+38,-38,+38,-38,+133,-133').opened, 1, 'after typing');
  assert.equal(run('+133,pause,-133').opened, 1, 'held a while, nothing else');
});

test('Super with any other key never opens it', options, () => {
  assert.equal(run('+133,+50,+39,-39,-50,-133').opened, 0, 'Super+Shift+S (the snipping tool)');
  assert.equal(run('+133,+46,-46,-133').opened, 0, 'Super+L (lock)');
  assert.equal(run('+133,+50,+41,-41,-50,-133').opened, 0, 'Super+Shift+F (the whole screen)');
  assert.equal(run('+133,+36,-36,-133').opened, 0, 'Super+Return');
  assert.equal(run('+50,+133,-133,-50').opened, 0, 'Shift held first');
  assert.equal(run('+133,+39,-133,-39').opened, 0, 'Super released before the other key');
  assert.equal(run('+133,+50,+39,-39,-50,-133,+133,-133').opened, 1, 'a combo, then a tap: only the tap');
});

test('a release missed while away (a console switch) doesn\'t stop it for good', options, () => {
  // A key pressed with no release (+38), then later a tap.
  assert.equal(run('+38,pause,+133,-133').opened, 1);
});

test('the display scale Settings saved, read at login; 1 without a good one', options, () => {
  assert.equal(run('').scale, 1, 'no display.conf');
  assert.equal(run('', { displayConf: 'scale 1.25\n' }).scale, 1.25);
  assert.equal(run('', { displayConf: 'scale 2' }).scale, 2);
  for (const bad of ['', 'scale', 'scale big', 'scale 9', 'scale 0.2', 'scale 1.5; os.exit()', 'os.execute("x")', 'zoom 1.5']) {
    assert.equal(run('', { displayConf: bad }).scale, 1, JSON.stringify(bad));
  }
  // Read a line at a time: a line that isn't one of Atmos's is passed over, never run.
  assert.equal(run('', { displayConf: 'os.execute("x")\nscale 1.5' }).scale, 1.5);
});

test('the cursor: the theme Settings saved, at its size (24 unless it saved another), given to Hyprland and everything it starts (and D-Bus); only a theme that\'s there; no hyprcursor', options, () => {
  assert.equal(run('', { cursorThemes: ['BreezeX-Dark'] }).cursor, 'XCURSOR_THEME=BreezeX-Dark (dbus)|XCURSOR_SIZE=24 (dbus) hyprcursor=false', 'none saved: BreezeX-Dark, the package\'s');
  // Gone only where it isn't installed system-wide (/usr/share/icons, which the test can't hide): the package puts it there.
  if (!require('node:fs').existsSync('/usr/share/icons/BreezeX-Dark')) {
    assert.equal(run('', { cursorThemes: [] }).cursor, 'XCURSOR_SIZE=24 (dbus) hyprcursor=false', 'none saved and BreezeX-Dark gone: XCursor\'s default');
  }
  assert.equal(run('', { displayConf: 'cursor-theme default\n', cursorThemes: ['BreezeX-Dark'] }).cursor, 'XCURSOR_SIZE=24 (dbus) hyprcursor=false', '"default" saved: XCursor\'s own');
  assert.equal(run('', { displayConf: 'cursor-theme Bibata Modern Ice\ncursor-size 32\n', cursorThemes: ['BreezeX-Dark', 'Bibata Modern Ice'] }).cursor, 'XCURSOR_THEME=Bibata Modern Ice (dbus)|XCURSOR_SIZE=32 (dbus) hyprcursor=false', 'as Settings saved');
  assert.equal(run('', { displayConf: 'cursor-theme Bibata Modern Ice\n', cursorThemes: [] }).cursor, 'XCURSOR_SIZE=24 (dbus) hyprcursor=false', 'saved but not installed: XCursor\'s default');
  assert.match(run('', { displayConf: 'cursor-size 23\n' }).cursor, /XCURSOR_SIZE=23 /, 'a size of your own (16 to 128)');
  for (const bad of ['cursor-theme ../BreezeX-Dark', 'cursor-theme a/b', 'cursor-theme x")os.exit()', 'cursor-size 15', 'cursor-size 9999']) {
    assert.equal(run('', { displayConf: bad, cursorThemes: ['BreezeX-Dark'] }).cursor, 'XCURSOR_THEME=BreezeX-Dark (dbus)|XCURSOR_SIZE=24 (dbus) hyprcursor=false', `${bad}: as none saved`);
  }
});

test('the keyboard layout atmos-session chose (XKB_DEFAULT_*), checked again; us without one', options, () => {
  assert.equal(run('').keyboard, 'us||', 'none said');
  assert.equal(run('', { keyboard: { XKB_DEFAULT_LAYOUT: 'gb', XKB_DEFAULT_OPTIONS: 'terminate:ctrl_alt_bksp' } }).keyboard, 'gb||terminate:ctrl_alt_bksp');
  assert.equal(run('', { keyboard: { XKB_DEFAULT_LAYOUT: 'de', XKB_DEFAULT_VARIANT: 'nodeadkeys' } }).keyboard, 'de|nodeadkeys|');
  assert.equal(run('', { keyboard: { XKB_DEFAULT_LAYOUT: 'ru,us', XKB_DEFAULT_VARIANT: ',', XKB_DEFAULT_OPTIONS: 'grp:alt_shift_toggle,grp_led:scroll' } }).keyboard, 'ru,us|,|grp:alt_shift_toggle,grp_led:scroll');
  for (const bad of ['gb"', 'GB', 'a,b,c,d,e', '', ',', 'gb,', 'x'.repeat(65)]) {
    assert.equal(run('', { keyboard: { XKB_DEFAULT_LAYOUT: bad, XKB_DEFAULT_VARIANT: 'dvorak' } }).keyboard, 'us||', JSON.stringify(bad));
  }
  assert.equal(run('', { keyboard: { XKB_DEFAULT_LAYOUT: 'gb', XKB_DEFAULT_VARIANT: 'x"', XKB_DEFAULT_OPTIONS: 'a b' } }).keyboard, 'gb||', 'a bad variant or options: none');
});

test('it says what it is for Atmos to check (atmosLua): the contract Atmos keeps, its path, and the checksum Atmos gets for the same file', options, () => {
  const { HYPRLAND_LUA_CONTRACT, fnv1a, checkLuaReport, readLuaReport } = require('../core/js/core/hyprland-lua-check.cjs');
  const { contract, sum, path: said } = readLuaReport(`atmos-lua ${run('').report}`);
  assert.equal(Number(contract), HYPRLAND_LUA_CONTRACT, 'bumped together with hyprland-lua-check.cjs');
  assert.equal(said, path.resolve(CONFIG));
  assert.equal(Number(sum), fnv1a(fs.readFileSync(CONFIG)));
  assert.deepEqual(checkLuaReport({ contract: Number(contract), sum: Number(sum), path: said }), { ok: true }, 'the file as installed: a match');
  const { lua: hyprLua } = require('../core/js/core/hypr.cjs');
  assert.match(hyprLua.luaReport(), /^local a = atmosLua; error\(/, 'Atmos asks with a fixed line');
});

test('the taskbar\'s space kept for it, unless it hides itself', options, () => {
  assert.equal(run('').reserved, 54, 'no display.conf');
  assert.equal(run('', { displayConf: 'scale 1.5\n' }).reserved, 54);
  const both = run('', { displayConf: 'scale 1.5\ntaskbar-autohide 1\n' });
  assert.equal(both.reserved, 0, 'auto-hide: nothing kept');
  assert.equal(both.scale, 1.5, 'the scale still read with the second line');
  assert.equal(run('', { displayConf: 'taskbar-autohide 0\n' }).reserved, 54);
});

// Hyprland's rule regexes are RE2; these are plain enough that JavaScript reads them the same.
// A "negative:" match is everything the regex doesn't match.
const matches = (pattern, cls) => (pattern.startsWith('negative:') ? !new RegExp(pattern.slice(9)).test(cls) : new RegExp(pattern).test(cls));

test('Super+1, Super+2 and Super+3 switch workspaces, and never open the command bar', options, () => {
  const { targets } = run('');
  assert.ok(targets.includes('SUPER + 1=1'), targets.join(' '));
  assert.ok(targets.includes('SUPER + 2=2'), targets.join(' '));
  assert.ok(targets.includes('SUPER + 3=3'), targets.join(' '));
  // xkb keycodes: 1 is 10, 2 is 11.
  assert.equal(run('+133,+10,-10,-133').opened, 0, 'Super+1');
  assert.equal(run('+133,+11,-11,-133,+133,-133').opened, 1, 'Super+2, then a tap: only the tap');
});

test('Steam opens where it asks, as any app (no workspace of its own); its games on 3, centred; no rule floats or tiles a window (Atmos\'s compositor floats every one)', options, () => {
  const { rules } = run('');
  // Steam had workspace 2, tiled, until 13 October 2026; now it's an app like the others.
  for (const [name, rule] of Object.entries(rules)) {
    if (matches(rule.class, 'steam') || matches(rule.class, 'Steam')) {
      // Every window's rules, Steam's too: no shadow (Backdrop Shadow is the shell's windows' alone); and no bar of Atmos's (it draws its own).
      assert.ok(['no-shadow-by-default', 'atmos-bars-none-steam'].includes(name), `${name} gives Steam something of its own (workspace ${rule.workspace})`);
    }
  }
  // 8 October 2026: Alt+Tab to Steam (tiled then) took a fullscreen game's fullscreen away (a tiled window
  // focused on its workspace), and tiling resized it under it. Games are on a workspace of their own.
  const games = rules['games-on-workspace-3'];
  assert.ok(games, Object.keys(rules).join(' '));
  assert.equal(games.workspace, '3');
  assert.equal(games.center, true, 'centred, at the size it asks for');
  for (const cls of ['steam_app_669270', 'steam_app_0']) assert.ok(matches(games.class, cls), cls);
  for (const cls of ['steam', 'Steam', 'atmos', 'foot', 'steamwebhelper', 'mygame', 'xsteam', '']) assert.ok(!matches(games.class, cls), cls);
  // The fork has no tiling: a float or tile rule would be accepted and do nothing.
  for (const [name, rule] of Object.entries(rules)) assert.ok(!rule.float && !rule.tile, `${name} floats or tiles`);
  // Atmos's splash fills the screen; its window doesn't (fullscreen or placed by Atmos).
  assert.equal(rules['atmos-splash-fullscreen'].fullscreen, true);
  assert.ok(matches(rules['atmos-splash-fullscreen'].title, 'Atmos') && !matches(rules['atmos-splash-fullscreen'].title, 'ATMOS'), 'the splash only');
  assert.equal(rules['atmos-window'].fullscreen, false, 'not forced fullscreen: maximised above the taskbar with the shell\'s windows');
});

test('windows are resized from their edges by Hyprland', options, () => {
  assert.equal(run('').edges, 'true 15');
});

test('the shell\'s windows: never taking the keyboard as they appear; no rule pins them (a rule goes by title: Atmos pins them by address)', options, () => {
  const { rules } = run('');
  const shell = rules['atmos-shell'];
  assert.ok(shell, Object.keys(rules).join(' '));
  assert.equal(shell.pin, false, 'V8: an app titled "Atmos Taskbar" was pinned over everything by this rule');
  for (const [name, rule] of Object.entries(rules)) assert.equal(rule.pin, false, `${name} pins nothing`);
  assert.match(hyprLua.pinWindow('0xa2'), /hl\.dsp\.window\.pin\(\{ action = 'enable', window = w \}\)/, 'shell-host.cjs pins each by address, never toggling one already pinned');
  assert.equal(shell.noInitialFocus, true);
  const { SHELL_TITLES: shellTitles, PINNED_SURFACES } = require('../core/js/core/shell-windows.cjs');
  for (const surface of PINNED_SURFACES) assert.ok(matches(shell.title, shellTitles[surface]), `${shellTitles[surface]} (shell-windows.cjs) matched`);
  // The snap preview: drawn under the window dragged, so never pinned; never the keyboard, not even under the pointer.
  assert.ok(!matches(shell.title, shellTitles.snap), 'the snap preview isn\'t pinned');
  const preview = rules['atmos-snap-preview'];
  assert.ok(preview && matches(preview.title, shellTitles.snap) && preview.noInitialFocus && !preview.pin, JSON.stringify(preview));
  const config = fs.readFileSync(CONFIG, 'utf8');
  const previewRule = config.slice(config.indexOf('"atmos-snap-preview"'), config.indexOf('})', config.indexOf('"atmos-snap-preview"')));
  assert.match(previewRule, /no_focus\s*=\s*true/);
  for (const title of ['ATMOS', 'Atmos', 'Atmos Taskbar evil', 'Sign in']) assert.ok(!matches(shell.title, title), title);
  // Super+Shift+Q leaves them by what Atmos said of them, never by title: the test of an app posing as one, below.
});

// Extensions' effects (SDK 1.12): their window over the apps and under the
// rest of the shell, never taking a click (no_focus: Hyprland's hit test
// passes over it), no blur, away under a fullscreen window, never an app's
// edge; and what hyprland.lua tells them of the windows.
test('extensions\' effects: no_focus and no blur by rule; kept under the other pinned windows; away under a fullscreen window; neither the shell\'s edge nor an app\'s; told the windows as rectangles only', options, () => {
  const { rules } = run('');
  const effects = rules['atmos-effects'];
  assert.ok(effects && matches(effects.title, 'Atmos Effects') && effects.noBlur, JSON.stringify(effects));
  assert.ok(matches(rules['atmos-shell'].title, 'Atmos Effects'), 'floating, no keyboard as it maps, no animation or shadow');
  const config = fs.readFileSync(CONFIG, 'utf8');
  const rule = config.slice(config.indexOf('"atmos-effects"'), config.indexOf('})', config.indexOf('"atmos-effects"')));
  assert.match(rule, /no_focus\s*=\s*true/, 'what lets clicks through (ViewHitTester.cpp)');
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local said = {}
local desktop = { address = '0xa1', class = 'atmos', title = 'ATMOS', floating = true, fullscreen = 0, pinned = false, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1 } }
local app = { address = '0xb1', stable_id = 402653190, class = 'foot', title = 'foot', floating = true, fullscreen = 0, pinned = false, at = { x = 100, y = 200 }, size = { x = 800, y = 600 }, workspace = { id = 1 } }
local away = { address = '0xb2', class = 'foot', title = 'other', floating = true, fullscreen = 0, pinned = false, at = { x = 5, y = 5 }, size = { x = 50, y = 50 }, workspace = { id = 2 } }
local taskbar = { address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', floating = true, fullscreen = 0, pinned = true, at = { x = 0, y = 1674 }, size = { x = 3072, y = 54 }, workspace = { id = 1 } }
local effects = { address = '0xa3', class = 'atmos', title = 'Atmos Effects', floating = true, fullscreen = 0, pinned = true, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1 } }
local posing = { address = '0xb3', class = 'atmos', title = 'Atmos Effects', floating = true, fullscreen = 0, pinned = false, at = { x = 300, y = 300 }, size = { x = 400, y = 300 }, workspace = { id = 1 } }
local order = { desktop, app, away, taskbar, effects }
hl.get_windows = function() return order end
${ownLua('0xa1', 'desktop')}
${ownLua('0xa2', 'taskbar')}
${ownLua('0xa3', 'effects')}
local workspace = { id = 1, has_fullscreen = false, fullscreen_mode = 0 }
hl.get_active_workspace = function() return workspace end
hl.get_active_monitor = function() return object({ x = 0, y = 0, width = 3840, height = 2160, scale = 1.25 }) end
local cursor = { x = 1500, y = 3 }
hl.get_cursor_pos = function() return cursor end
hl.dispatch = function(d)
  local a = d.arg or {}
  local w = a.window
  if d.dispatcher == 'window.move' and w then w.at = { x = a.x, y = a.y } end
  table.insert(said, d.dispatcher .. ' ' .. (w and w.address or '') .. ' ' .. tostring(a.mode or a.x or '') .. (a.y and (',' .. a.y) or ''))
end
local function step(name, fn) said = {}; fn(); print(name .. ':' .. table.concat(said, '|')) end
local function report() local ok, text = pcall(atmosEffects.report); return tostring(text) end
step('mapped over the taskbar', function() atmosEffects.keepUnder() end)
order = { desktop, app, away, effects, taskbar }
step('under it', function() atmosEffects.keepUnder() end)
print('report:' .. report())
table.insert(order, posing)
print('report with an app titled so:' .. report())
table.remove(order)
local maxed = { address = '0xb5', stable_id = 402653199, class = 'foot', title = 'big', floating = false, fullscreen = 1, pinned = false, at = { x = 0, y = 0 }, size = { x = 3072, y = 1674 }, workspace = { id = 1 } }
table.insert(order, maxed)
print('report with one maximised:' .. report())
table.remove(order)
cursor = { x = 3060, y = 900 }
step('pointer at the screen\\'s edge, beside no app', function() atmosShell.edges = true; atmosShell.edgeGuard() end)
print('edges:' .. tostring(atmosShell.edges))
workspace.has_fullscreen = true; workspace.fullscreen_mode = 2
step('fullscreen', function() atmosTaskbar.place(false) end)
print('report fullscreen:' .. report())
`;
  const file = path.join(path.dirname(harness), 'effects.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines['mapped over the taskbar'], 'window.alter_zorder 0xa3 bottom', 'lowered under the taskbar (pinned, it stays over the apps)');
  assert.equal(lines['under it'], '', 'already under: nothing (each change moves the pointer)');
  assert.equal(lines.report, 'atmos-effects 0 1674 w1 0xb1:402653190,100,200,800,600', 'the app on the shown workspace only (its id said), with its stable id (for its art); never the desktop, the taskbar or itself; the taskbar\'s top');
  assert.equal(lines['report with an app titled so'], 'atmos-effects 0 1674 w1 0xb1:402653190,100,200,800,600;0xb3:0,300,300,400,300', 'an app titled "Atmos Effects" is an app (no stable id here: 0, none)');
  assert.equal(lines['report with one maximised'], 'atmos-effects 0 1674 w1 0xb1:402653190,100,200,800,600;0xb5:402653199,0,0,3072,1674', 'one Hyprland maximises is there (an effect puts it in front)');
  assert.equal(lines.edges, 'false', 'the desktop\'s edge, beside no app: the effects\' window is no app whose edges count');
  assert.match(lines.fullscreen, /window\.move 0xa3 0,5728/, 'away below the screen under a fullscreen window, as the sidebar goes');
  assert.match(lines['report fullscreen'], /^atmos-effects 1 /);
});

// The taskbar's own handlers, with Hyprland's state as given: the windows,
// the active workspace and monitor; what they ask Hyprland to move.
const TASKBAR_HARNESS = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local scenario = arg[2]
local monitor = { height = 2160, scale = 1.25 }
-- Just opened: Atmos hasn't said yet that it's its own (atmosWindows).
local taskbar = { address = '0xa9', class = 'atmos', title = 'Atmos Taskbar', at = { x = 1536, y = 864 }, size = { x = 3072, y = 54 }, monitor = monitor }
local placed = { address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', at = { x = 0, y = 1674 }, size = { x = 3072, y = 54 }, monitor = monitor }
local steam = { address = '0xb2', class = 'steam', title = 'Steam', at = { x = 0, y = 0 }, size = { x = 3072, y = 1674 }, monitor = monitor }
local sidebar = { address = '0xa7', class = 'atmos', title = 'Atmos Sidebar', at = { x = 2782, y = 0 }, size = { x = 290, y = 1674 }, monitor = monitor }
local opening = { address = '0xa8', class = 'atmos', title = 'Atmos Sidebar', at = { x = 2782, y = 0 }, size = { x = 290, y = 1674 }, monitor = monitor }
local state = {
  sidebaropened = { windows = { steam, placed, opening }, workspace = { has_fullscreen = true, fullscreen_mode = 2 } },
  sidebaropenedcalm = { windows = { steam, placed, opening }, workspace = { has_fullscreen = false, fullscreen_mode = 0 } },
  sidebarcalm = { windows = { steam, placed, sidebar }, workspace = { has_fullscreen = false, fullscreen_mode = 0 } },
  sidebargame = { windows = { steam, placed, sidebar }, workspace = { has_fullscreen = true, fullscreen_mode = 2 } },
  opened = { windows = { steam, taskbar }, workspace = { has_fullscreen = false, fullscreen_mode = 0 } },
  openedgame = { windows = { steam, taskbar }, workspace = { has_fullscreen = true, fullscreen_mode = 2 } },
  settled = { windows = { steam, placed }, workspace = { has_fullscreen = false, fullscreen_mode = 0 } },
  game = { windows = { steam, placed }, workspace = { has_fullscreen = true, fullscreen_mode = 2 } },
  maximised = { windows = { steam, placed }, workspace = { has_fullscreen = true, fullscreen_mode = 1 } },
}
local s = state[scenario:match('^[a-z]+')]
local moves = {}
hl.get_windows = function() return s.windows end
hl.get_active_workspace = function() return s.workspace end
hl.get_active_monitor = function() return monitor end
-- Atmos has said which are its own: the taskbar it placed, the sidebar (only where they're listed).
${ownLua('0xa2', 'taskbar')}
${sidebarLua('0xa7')}
hl.dispatch = function(d) if d.dispatcher == 'window.move' then table.insert(moves, d.arg.window.title .. '@' .. d.arg.x .. ',' .. d.arg.y) end end
local event = scenario:match(':(.+)$')
recorded.events[event]()
print(table.concat(moves, '|'))
`;
const taskbarHarness = path.join(path.dirname(harness), 'taskbar.lua');
fs.writeFileSync(taskbarHarness, TASKBAR_HARNESS);
const taskbarMoves = scenario => {
  const result = spawnSync('lua', [taskbarHarness, CONFIG, scenario], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};

test('the taskbar: along the bottom as it opens, off the screen at once under a fullscreen window (in Hyprland, before Atmos says)', options, () => {
  const { OFF_SCREEN } = require('../core/js/core/shell-windows.cjs');
  assert.equal(taskbarMoves('opened:window.open'), 'Atmos Taskbar@0,1674', 'just opened (not at x 0): along the bottom of 2160 at 125%');
  assert.equal(taskbarMoves('settled:window.open'), '', 'already placed by Atmos (auto-hide, a popover): left alone');
  assert.equal(taskbarMoves('settled:workspace.active'), '', 'a workspace without a fullscreen window: left to Atmos');
  assert.equal(taskbarMoves('game:workspace.active'), `Atmos Taskbar@0,${1728 + OFF_SCREEN}`, 'switched to a fullscreen game: away before it shows');
  assert.equal(taskbarMoves('game:window.fullscreen'), `Atmos Taskbar@0,${1728 + OFF_SCREEN}`, 'a window going fullscreen');
  assert.equal(taskbarMoves('maximised:workspace.active'), '', 'a maximised window isn\'t fullscreen');
  assert.equal(taskbarMoves('game:window.open'), `Atmos Taskbar@0,${1728 + OFF_SCREEN}`, 'opening over a fullscreen game: away');
  // Before Atmos can say it's its own, a taskbar just opened is found by its title: moved as it opens, nothing more.
  assert.equal(taskbarMoves('openedgame:window.open'), `Atmos Taskbar@0,${1728 + OFF_SCREEN}`, 'just opened over a fullscreen game: away at once');
  assert.equal(taskbarMoves('openedgame:workspace.active'), '', 'by its title only as it opens: not sent away (to be brought back and kept) after');
});

test('the sidebar\'s window: off the screen at once under a fullscreen window, on its side; otherwise left to Atmos', options, () => {
  const { OFF_SCREEN } = require('../core/js/core/shell-windows.cjs');
  const away = `Atmos Taskbar@0,${1728 + OFF_SCREEN}|Atmos Sidebar@2782,${1728 + OFF_SCREEN}`;
  assert.equal(taskbarMoves('sidebargame:workspace.active'), away, 'switched to a fullscreen game');
  assert.equal(taskbarMoves('sidebargame:window.fullscreen'), away, 'a window going fullscreen');
  assert.equal(taskbarMoves('sidebarcalm:workspace.active'), '', 'no fullscreen window: Atmos places it');
  assert.equal(taskbarMoves('sidebarcalm:window.open'), '', 'nor as a window opens');
  // Just opened under a fullscreen window (Atmos started again during a game), before Atmos can say it's its own: by its title.
  assert.equal(taskbarMoves('sidebaropened:window.open'), `Atmos Taskbar@0,${1728 + OFF_SCREEN}|Atmos Sidebar@2782,${1728 + OFF_SCREEN}`, 'just opened under a fullscreen window: away at once, on its side');
  assert.equal(taskbarMoves('sidebaropened:workspace.active'), `Atmos Taskbar@0,${1728 + OFF_SCREEN}`, 'by its title only as it opens: not sent away (to be brought back and kept) after');
  assert.equal(taskbarMoves('sidebaropenedcalm:window.open'), '', 'no fullscreen window: Atmos places it');
});

test('the command bar\'s and Alt+Tab\'s windows map on the screen (never below it), under the taskbar\'s rule', options, () => {
  const { SHELL_TITLES } = require('../core/js/core/shell-windows.cjs');
  const { rules } = run('');
  const overlays = rules['atmos-overlays'];
  assert.ok(overlays, 'the rule exists');
  for (const title of [SHELL_TITLES.bar, SHELL_TITLES.switcher]) assert.ok(new RegExp(overlays.title).test(title), title);
  assert.ok(!new RegExp(overlays.title).test(SHELL_TITLES.taskbar), 'not the taskbar');
  // 8 October 2026: a rule mapping them below every screen ended Atmos on its
  // first frame (Chromium's XdgSurface::SetWindowGeometry). Mapped on it, moved after.
  for (const [name, rule] of Object.entries(rules)) assert.equal(rule.move, 'nil', `${name} places no window at map`);
  assert.ok(new RegExp(rules['atmos-shell'].title).test(SHELL_TITLES.bar) && !rules['atmos-shell'].pin, 'the shell rule\'s, which pins nothing: Atmos pins them by address');
});

// Alt+Tab and the workspaces: what each key tells Atmos (atmos-control), and Alt
// coming up choosing only while a hold is on.
const SWITCHER_HARNESS = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local function bindFor(keys, release)
  for _, b in ipairs(recorded.binds) do
    if b.keys == keys and (b.options.release == true) == release then return b end
  end
  error('no bind ' .. keys)
end
-- A step: a bind by its keys ("^": a release bind; one switched off does
-- nothing), "key:+64"/"key:-64" a key's press/release by xkb keycode as
-- every key reaches Lua, or Atmos turning Alt+Tab's keys on (held, or Task
-- View) and off (hypr.cjs switcherKeys).
for step in string.gmatch(arg[2], '[^,]+') do
  local sign, code = step:match('^key:([+-])(%d+)$')
  if code then recorded.events['input.keyboard.key'](tonumber(code), 0, sign == '+' and 1 or 0)
  elseif step == 'atmos:hold' then atmosSwitcher.keys(true, true)
  elseif step == 'atmos:view' then atmosSwitcher.keys(true, false)
  elseif step == 'atmos:off' then atmosSwitcher.keys(false)
  else
    local keys, release = step:match('^(.-)(%^?)$')
    local b = bindFor(keys, release == '^')
    if b.enabled then b.action() end
  end
end
local said = {}
for _, cmd in ipairs(recorded.execs) do table.insert(said, (cmd:gsub('^/usr/bin/atmos%-control ', ''))) end
print('said:' .. table.concat(said, ','))
print(TASK_VIEW_MOUSE)
local transparent = true
for _, keys in ipairs({ 'ALT + Alt_L', 'ALT + Alt_R', 'ALT + SHIFT + Alt_L', 'ALT + SHIFT + Alt_R' }) do
  transparent = transparent and bindFor(keys, true).options.transparent == true
end
print(tostring(transparent))
`;
const switcherHarness = path.join(path.dirname(harness), 'switcher.lua');
fs.writeFileSync(switcherHarness, SWITCHER_HARNESS);
const keysSay = steps => {
  const result = spawnSync('lua', [switcherHarness, CONFIG, steps], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const [line, mouse, transparent] = result.stdout.trim().split('\n');
  const said = line.replace(/^said:/, '');
  return { said: said ? said.split(',') : [], mouse, transparent: transparent === 'true' };
};

test('Alt+Tab: Tab on, Shift+Tab back, Alt up chooses (seen as a key, the release binds shadowed), Esc lets go; Alt up alone says nothing', options, () => {
  // "^" marks a release bind. Alt_L is xkb's 64, Alt_R 108.
  assert.deepEqual(keysSay('ALT + Tab,ALT + Tab,ALT + SHIFT + Tab,ALT + Alt_L^').said, ['switcher-next', 'switcher-next', 'switcher-previous', 'switcher-commit']);
  // Hyprland 0.56 on 8 October: the release bind shadowed by Alt+Tab (Alt
  // still held as it fired) never ran; Alt coming up, as a key, chooses.
  assert.deepEqual(keysSay('key:+64,ALT + Tab,ALT + Tab,key:-64').said, ['switcher-next', 'switcher-next', 'switcher-commit'], 'Alt_L up, no release bind');
  assert.deepEqual(keysSay('key:+108,ALT + SHIFT + Tab,key:-108').said, ['switcher-previous', 'switcher-commit'], 'Alt_R up');
  assert.deepEqual(keysSay('ALT + Tab,key:-64,ALT + Alt_L^').said, ['switcher-next', 'switcher-commit'], 'both seen: chosen once');
  assert.ok(keysSay('').transparent, 'the release binds can\'t be shadowed either');
  assert.deepEqual(keysSay('key:+64,key:-64,ALT + Alt_L^,ALT + Alt_R^').said, [], 'Alt on its own: nothing');
  assert.deepEqual(keysSay('key:+50,key:-50,key:+37,key:-37').said, [], 'other keys: nothing');
  assert.deepEqual(keysSay('ALT + SHIFT + Tab,ALT + SHIFT + Alt_R^').said, ['switcher-previous', 'switcher-commit'], 'Shift still held as Alt comes up');
});

test('Alt+Tab\'s and the workspaces\' keys (Esc, Enter, the arrows), with Alt held or not: on only while Atmos has either open', options, () => {
  assert.deepEqual(keysSay('Escape,Return,Left,Right,Up,Down,ALT + Escape,ALT + Return,KP_Enter').said, [], 'closed: every one off, the keys left to the apps');
  assert.deepEqual(keysSay('ALT + Tab,atmos:hold,ALT + Right,ALT + Left,ALT + SHIFT + Right,ALT + Return').said,
    ['switcher-next', 'switcher-right', 'switcher-left', 'switcher-right', 'switcher-commit'], 'held: the arrows move, Enter chooses');
  assert.deepEqual(keysSay('ALT + Tab,atmos:hold,ALT + Escape,atmos:off,key:-64').said, ['switcher-next', 'switcher-cancel'], 'Esc lets go; Alt up then chooses nothing');
  // 8 October: Alt up missed, the switcher stayed with Alt up; Enter and Esc did nothing.
  assert.deepEqual(keysSay('ALT + Tab,atmos:hold,Return').said, ['switcher-next', 'switcher-commit'], 'Enter without Alt');
  assert.deepEqual(keysSay('ALT + Tab,atmos:hold,Escape').said, ['switcher-next', 'switcher-cancel'], 'Esc without Alt');
  assert.deepEqual(keysSay('SUPER + Tab,atmos:view,Down,Right,KP_Enter,atmos:off,Return').said, ['workspaces', 'switcher-down', 'switcher-right', 'switcher-commit'], 'the workspaces: the arrows and Enter, then off');
  assert.deepEqual(keysSay('SUPER + Tab,atmos:view,key:-64').said, ['workspaces'], 'the workspaces open: Alt up chooses nothing');
  assert.deepEqual(keysSay('atmos:hold,key:-64').said, ['switcher-commit'], 'held from Atmos\'s own window (Alt+`): Alt up chooses');
  assert.deepEqual(keysSay('ALT + Tab,atmos:hold,atmos:off,key:-64').said, ['switcher-next'], 'closed by Atmos (a click): Alt up says nothing');
});

test('the workspaces: Super+Tab, and Super with Tab is no tap; no mouse button of its own (yours, in your own config)', options, () => {
  const { said, mouse } = keysSay('SUPER + Tab');
  assert.deepEqual(said, ['workspaces']);
  assert.equal(mouse, 'nil', 'no TASK_VIEW_MOUSE any more');
  assert.equal(run('+133,+23,-23,-133').opened, 0, 'Super+Tab (Tab is 23) never opens the command bar');
  const { binds } = run('');
  for (const button of ['mouse:275', 'mouse:276', 'mouse:277']) assert.ok(!binds.includes(button), `${button} left to the apps`);
});

// 6 Dec (a tester: "win tab then win tab does not move between work spaces, the same way repeating alt tab moves
// through tabs"): Super held as Alt is over Alt+Tab. Super_L is xkb's 133, Super_R 134, Shift_L 50.
test('the workspaces held: Super+Tab opens, Tab again steps (Shift+Tab back), Super up goes to the one lit; let go at once, they stay open', options, () => {
  assert.deepEqual(keysSay('key:+133,SUPER + Tab,SUPER + Tab,SUPER + SHIFT + Tab,SUPER + Tab,key:-133').said,
    ['workspaces', 'workspaces-next', 'workspaces-previous', 'workspaces-next', 'workspaces-commit'], 'held: steps, Super up chooses');
  assert.deepEqual(keysSay('key:+134,SUPER + Tab,SUPER + Tab,key:-134').said, ['workspaces', 'workspaces-next', 'workspaces-commit'], 'Super_R too');
  assert.deepEqual(keysSay('key:+133,SUPER + Tab,key:-133').said, ['workspaces'], 'Super+Tab let go at once: open, nothing chosen');
  assert.deepEqual(keysSay('key:+133,SUPER + Tab,key:-133,key:+133,SUPER + Tab,key:-133').said, ['workspaces', 'workspaces'], 'a new press of Super: Super+Tab lets them go, as before');
  assert.deepEqual(keysSay('key:+133,SUPER + Tab,SUPER + Tab,key:+50,key:-50,key:-23').said, ['workspaces', 'workspaces-next'], 'other keys coming up: nothing chosen');
  assert.deepEqual(keysSay('key:+133,SUPER + SHIFT + Tab,SUPER + SHIFT + Tab,key:-133').said, ['workspaces', 'workspaces-previous', 'workspaces-commit'], 'Shift+Tab first: opens too');
  // A release missed (switching consoles): the next press of Super starts afresh, nothing chosen by it.
  assert.deepEqual(keysSay('SUPER + Tab,SUPER + Tab,key:+133,SUPER + Tab,key:-133').said, ['workspaces', 'workspaces-next', 'workspaces'], 'a missed release: no stale hold');
  assert.deepEqual(keysSay('key:+133,key:-133,key:+64,key:-64').said, [], 'Super alone: nothing of the workspaces\'');
  assert.equal(run('+133,+23,-23,+23,-23,-133').opened, 0, 'Super+Tab twice never opens the command bar');
});

// 6 Dec (a tester: no way to move a running window to another workspace): Super+Shift and its number.
test('Super+Shift+1/2/3: the app window with the keyboard moved there, you staying; the keyboard to the app used last here; never Atmos\'s own, a pinned or minimised one', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local said = {}
local function win(fields) fields.floating = true; fields.fullscreen = 0; return object(fields) end
local foot = win({ address = '0xb1', class = 'foot', workspace = { id = 1, name = '1' }, focus_history_id = 0 })
local desktop = win({ address = '0xa1', class = 'atmos', title = 'ATMOS', workspace = { id = 1, name = '1' }, focus_history_id = 1 })
local kate = win({ address = '0xb2', class = 'kate', workspace = { id = 1, name = '1' }, focus_history_id = 2 })
local hidden = win({ address = '0xb4', class = 'gimp', workspace = { id = -98, name = 'special:atmos-minimised' }, focus_history_id = 3 })
local all = { foot, desktop, kate, hidden }
local active = foot
hl.get_windows = function() return all end
${ownLua('0xa1', 'desktop')}
hl.get_active_window = function() return active end
hl.dispatch = function(d)
  local a = d.arg or {}
  if d.dispatcher == 'focus' then table.insert(said, 'focus ' .. a.window.address) return end
  if d.dispatcher == 'window.move' and a.workspace then a.window.workspace = { id = a.workspace, name = tostring(a.workspace) } end
  table.insert(said, d.dispatcher .. ' ' .. a.window.address .. ' ' .. tostring(a.workspace) .. ' ' .. tostring(a.follow))
end
local function key(k) for _, b in ipairs(recorded.binds) do if b.keys == k then b.action() end end end
local function step(name, fn) said = {}; fn(); print(name .. ':' .. table.concat(said, '|')) end
step('to 2', function() key('SUPER + SHIFT + 2') end)
step('there already', function() active = foot; key('SUPER + SHIFT + 2') end)
active = kate
step('last one to 3', function() all = { foot, desktop, kate }; key('SUPER + SHIFT + 3') end)
step('atmos', function() active = desktop; key('SUPER + SHIFT + 2') end)
step('minimised', function() active = hidden; key('SUPER + SHIFT + 1') end)
step('pinned', function() active = win({ address = '0xc1', pinned = true, workspace = { id = 1, name = '1' } }); key('SUPER + SHIFT + 2') end)
step('none', function() active = nil; key('SUPER + SHIFT + 2') end)
`;
  const file = path.join(path.dirname(harness), 'move-to.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines['to 2'], 'window.move 0xb1 2 false|focus 0xb2', 'moved, you staying; the keyboard to kate (used last here), not Atmos\'s desktop or a minimised app');
  assert.equal(lines['there already'], '', 'already there: nothing');
  assert.equal(lines['last one to 3'], 'window.move 0xb2 3 false', 'the last app: moved, the keyboard left to Hyprland (the desktop)');
  assert.equal(lines.atmos, '', 'Atmos\'s own: never');
  assert.equal(lines.minimised, '', 'a minimised one: never');
  assert.equal(lines.pinned, '', 'a pinned one: on every workspace already');
  assert.equal(lines.none, '', 'no window: nothing');
  assert.ok(run('').binds.includes('SUPER + SHIFT + 1') && run('').binds.includes('SUPER + SHIFT + 3'));
});

test('your own config (~/.config/hypr/atmos-local.lua) runs last: a game of yours, a mouse button for the workspaces; an error in it stops only it, and is logged', options, () => {
  const mine = run('', { local: 'atmosGames.add("my-game", "^(mygame)$")\nhl.bind("mouse:277", atmosWorkspaces)\n' });
  assert.equal(mine.rules['my-game-on-workspace-3'].workspace, '3');
  assert.ok(matches(mine.rules['my-game-on-workspace-3'].class, 'mygame'));
  assert.equal(mine.rules['my-game-on-workspace-3'].center, true);
  assert.ok(mine.binds.includes('mouse:277'), 'your button');
  assert.deepEqual(mine.ruleOrder.slice(-2), ['my-game-on-workspace-3', 'my-game-no-bar'], 'after Atmos\'s rules');
  fs.mkdirSync(path.join(process.env.XDG_STATE_HOME, 'atmos'), { recursive: true }); // atmos-run makes it, at the first login
  const broken = run('', { local: 'hl.bind("mouse:277", atmosWorkspaces)\nerror("oops")\n' });
  assert.ok(broken.binds.includes('SUPER + Tab') && broken.binds.includes('CTRL + ALT + Delete'), 'Atmos\'s config whole');
  const log = fs.readFileSync(path.join(process.env.XDG_STATE_HOME, 'atmos', 'session.log'), 'utf8');
  assert.match(log, /\[hyprland\.lua\] .*atmos-local\.lua: .*oops/);
  assert.ok(!run('').binds.includes('mouse:277'), 'none: nothing of yours');
});

// Hyprland reading the config again (`hyprctl reload`) starts its Lua
// afresh with no timers, and "hyprland.start" doesn't come again (15 October: no keeper, no maximise).
test('the config read again: the timers started again once Hyprland is up, never at the first reading (no monitor yet, --verify-config), and once', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local timers = {}
rawset(hl, 'timer', function(fn, options) table.insert(timers, { fn = fn, options = options }); return { fn = fn } end)
local monitor = nil
hl.get_active_monitor = function() return monitor end
recorded.events['config.reloaded']()
print('first reading: ' .. #timers)
monitor = { height = 2160, scale = 1.25 }
recorded.events['config.reloaded']()
print('read again: ' .. #timers .. (timers[1] and timers[1].fn == atmosShell.tick and ' keeper' or '') .. (timers[2] and timers[2].fn == atmosShell.fast and ' guard' or ''))
recorded.events['config.reloaded']()
recorded.events['hyprland.start']()
print('and again: ' .. #timers)
`;
  const file = path.join(path.dirname(harness), 'reloaded.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(': ')).map(line => [line.slice(0, line.indexOf(': ')), line.slice(line.indexOf(': ') + 2)]));
  assert.equal(lines['first reading'], '0', 'Hyprland not up yet: no timer');
  assert.equal(lines['read again'], '2 keeper guard', 'read again while running: the keeper and the guard');
  assert.equal(lines['and again'], '2', 'never twice');
});

// The shell windows' keeper (atmosShell): Atmos's places kept; a window moved
// or resized by anything else put back by the timer.
const KEEPER_HARNESS = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local timers = {}
rawset(hl, 'timer', function(fn, options) table.insert(timers, { fn = fn, options = options }); return { fn = fn } end)
local monitor = { height = 2160, scale = 1.25 }
local taskbar = { address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', at = { x = 0, y = 1674 }, size = { x = 3072, y = 54 }, monitor = monitor }
local steam = { address = '0xb2', class = 'steam', title = 'Steam', at = { x = 0, y = 0 }, size = { x = 3072, y = 1674 }, monitor = monitor }
local workspace = { has_fullscreen = false, fullscreen_mode = 0 }
local said = {}
hl.get_windows = function() return { steam, taskbar } end
-- Atmos said the taskbar is its own (by address, never its title).
${ownLua('0xa2', 'taskbar')}
hl.get_active_workspace = function() return workspace end
hl.get_active_monitor = function() return monitor end
hl.dispatch = function(d)
  local a = d.arg
  -- Every window's corners (atmosMax.squareCorners): their own test's.
  if d.dispatcher == 'window.set_prop' then return end
  table.insert(said, d.dispatcher .. ' ' .. a.window.address .. ' ' .. a.x .. ',' .. a.y)
  -- Hyprland doing as told.
  if d.dispatcher == 'window.move' then a.window.at = { x = a.x, y = a.y } end
  if d.dispatcher == 'window.resize' then a.window.size = { x = a.x, y = a.y } end
end
local function report(label) print(label .. ': ' .. table.concat(said, ' | ')); said = {} end

print('timers before start: ' .. #timers)
recorded.events['hyprland.start']()
recorded.events['hyprland.start']()
print('timers after start: ' .. #timers .. ' every ' .. timers[1].options.timeout .. ' ' .. timers[1].options.type .. (timers[2] and (', ' .. timers[2].options.timeout .. ' ' .. timers[2].options.type .. (timers[2].fn == atmosShell.fast and ' guard and drags' or '')) or ''))
-- Atmos placed it (hypr.cjs keepWindow).
atmosShell.keep(taskbar, 0, 1674, 3072, 54)
timers[1].fn()
report('in place')
-- Dragged at its edge: bigger, and moved.
taskbar.at = { x = 400, y = 1300 }; taskbar.size = { x = 3400, y = 428 }
timers[1].fn()
report('dragged')
print('now: ' .. taskbar.at.x .. ',' .. taskbar.at.y .. ' ' .. taskbar.size.x .. 'x' .. taskbar.size.y)
-- Only moved.
taskbar.at = { x = 0, y = 1500 }
timers[1].fn()
report('moved')
-- A fullscreen game: hyprland.lua hides it itself; the keeper leaves it there.
workspace.has_fullscreen = true; workspace.fullscreen_mode = 2
recorded.events['workspace.active']()
report('game')
timers[1].fn()
report('kept away')
-- Atmos placed it again (back from the game): kept there.
workspace.has_fullscreen = false; workspace.fullscreen_mode = 0
atmosShell.keep(taskbar, 0, 1674, 3072, 54)
taskbar.at = { x = 0, y = 1674 }
timers[1].fn()
report('back')
-- Steam, never kept, never touched; a window gone, forgotten.
steam.at = { x = 900, y = 900 }
hl.get_windows = function() return { steam } end
timers[1].fn()
report('others')
local left = 0 for _ in pairs(atmosShell.kept) do left = left + 1 end
print('kept: ' .. left)
`;
const keeperHarness = path.join(path.dirname(harness), 'keeper.lua');
fs.writeFileSync(keeperHarness, KEEPER_HARNESS);

test('the shell\'s windows can\'t be moved or resized: the taskbar dragged at its edge is put back by Hyprland\'s timer', options, () => {
  const result = spawnSync('lua', [keeperHarness, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').map(line => { const at = line.indexOf(': '); return [line.slice(0, at), line.slice(at + 2)]; }));
  assert.equal(lines['timers before start'], '0', 'no timer while the config is only being read (--verify-config)');
  assert.equal(lines['timers after start'], '2 every 50 repeat, 20 repeat guard and drags', 'once Hyprland is up: the keeper every 50 ms, the edge guard (and a drag watched for snapping) every 20');
  assert.equal(lines['in place'], '', 'where Atmos put it: nothing done');
  assert.equal(lines.dragged, 'window.resize 0xa2 3072,54 | window.move 0xa2 0,1674', 'dragged bigger and aside: its size and place back');
  assert.equal(lines.now, '0,1674 3072x54');
  assert.equal(lines.moved, 'window.move 0xa2 0,1674');
  assert.equal(lines.game, `window.move 0xa2 0,${1728 + 4000}`, 'a fullscreen game: off the screen');
  assert.equal(lines['kept away'], '', '…and the keeper leaves it there');
  assert.equal(lines.back, '');
  assert.equal(lines.others, '', 'other windows are yours to move');
  assert.equal(lines.kept, '0', 'a window gone is forgotten');
});

test('the sidebar\'s window gets exactly the taskbar\'s rules: the same blur behind it (the glass), no rounding, pinned, floating', options, () => {
  const { rules } = run('');
  const applying = title => Object.entries(rules).filter(([, rule]) => rule.class === String(rules['atmos-shell'].class) && rule.title && rule.title !== 'undefined' && matches(rule.title, title)).map(([name]) => name).sort();
  assert.deepEqual(applying('Atmos Sidebar'), applying('Atmos Taskbar'));
  assert.ok(applying('Atmos Sidebar').includes('atmos-shell'));
  assert.equal(rules['atmos-shell'].noBlur, false, 'blurred behind, as the taskbar');
  assert.equal(rules['atmos-shell'].rounding, 0);
});

// What a fullscreen window sends away comes back by itself (atmosTaskbar.hidden, restore).
const RESTORE_HARNESS = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local timers = {}
rawset(hl, 'timer', function(fn, options) table.insert(timers, { fn = fn, options = options }); return { fn = fn } end)
local monitor = { height = 2160, scale = 1.25 }
local sidebar = { address = '0xa7', class = 'atmos', title = 'Atmos Sidebar', at = { x = 2782, y = 0 }, size = { x = 290, y = 1674 }, monitor = monitor }
local taskbar = { address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', at = { x = 0, y = 1674 }, size = { x = 3072, y = 54 }, monitor = monitor }
local workspace = { has_fullscreen = false, fullscreen_mode = 0 }
hl.get_windows = function() return { taskbar, sidebar } end
${ownLua('0xa2', 'taskbar')}
${sidebarLua('0xa7')}
hl.get_active_workspace = function() return workspace end
hl.get_active_monitor = function() return monitor end
hl.dispatch = function(d)
  local a = d.arg
  if d.dispatcher == 'window.move' then a.window.at = { x = a.x, y = a.y } end
  if d.dispatcher == 'window.resize' then a.window.size = { x = a.x, y = a.y } end
end
local function where(label) print(label .. ': ' .. sidebar.at.x .. ',' .. sidebar.at.y .. ' ' .. sidebar.size.x .. 'x' .. sidebar.size.y .. ' taskbar ' .. taskbar.at.y) end
recorded.events['hyprland.start']()
local tick = timers[1].fn
-- Atmos placed them (hypr.cjs keepWindow).
atmosShell.keep(sidebar, 2782, 0, 290, 1674); atmosShell.keep(taskbar, 0, 1674, 3072, 54)
local function fullscreen(mode) workspace.has_fullscreen = mode > 0; workspace.fullscreen_mode = mode end
-- A maximised window (Hyprland's mode 1): nothing moves.
fullscreen(1); recorded.events['window.fullscreen'](); tick(); where('maximised')
-- A video going fullscreen, then leaving it: away, then back with no word from Atmos.
fullscreen(2); recorded.events['window.fullscreen'](); tick(); where('fullscreen')
fullscreen(0); recorded.events['window.fullscreen'](); where('left fullscreen')
-- Switched to a fullscreen game's workspace, then back to one without (only the keeper's tick).
fullscreen(2); recorded.events['workspace.active'](); where('game')
fullscreen(0); tick(); where('back from the game')
-- The fullscreen window closed (no event of ours): the keeper's tick brings it back.
fullscreen(2); recorded.events['window.fullscreen'](); fullscreen(0); tick(); where('closed')
-- Atmos moves it while it's away (to the left, wider): it stays away, and comes back there.
fullscreen(2); recorded.events['window.fullscreen']()
sidebar.at = { x = 0, y = 0 }; atmosShell.keep(sidebar, 0, 0, 400, 1674); where('moved while away')
tick(); where('still away')
fullscreen(0); tick(); where('back where Atmos wants it now')
-- Atmos hid it while away (the sidebar closed): it stays hidden after.
fullscreen(2); recorded.events['window.fullscreen'](); atmosShell.keep(sidebar, 0, 5728, 400, 1674)
fullscreen(0); tick(); where('closed while away')
`;
const restoreHarness = path.join(path.dirname(harness), 'restore.lua');
fs.writeFileSync(restoreHarness, RESTORE_HARNESS);

test('what a fullscreen window sends away comes back by itself (left fullscreen, closed, another workspace), where Atmos wants it then; a maximised window sends nothing away', options, () => {
  const result = spawnSync('lua', [restoreHarness, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').map(line => { const at = line.indexOf(': '); return [line.slice(0, at), line.slice(at + 2)]; }));
  const away = 1728 + 4000;
  assert.equal(lines.maximised, '2782,0 290x1674 taskbar 1674');
  assert.equal(lines.fullscreen, `2782,${away} 290x1674 taskbar ${away}`);
  assert.equal(lines['left fullscreen'], '2782,0 290x1674 taskbar 1674', 'back at once, as Hyprland says it left');
  assert.equal(lines.game, `2782,${away} 290x1674 taskbar ${away}`);
  assert.equal(lines['back from the game'], '2782,0 290x1674 taskbar 1674', 'the keeper\'s next tick');
  assert.equal(lines.closed, '2782,0 290x1674 taskbar 1674');
  assert.equal(lines['moved while away'], `0,${away} 400x1674 taskbar ${away}`, 'Atmos\'s move undone at once while a fullscreen window shows');
  assert.equal(lines['still away'], `0,${away} 400x1674 taskbar ${away}`);
  assert.equal(lines['back where Atmos wants it now'], '0,0 400x1674 taskbar 1674');
  assert.equal(lines['closed while away'], `0,${away} 400x1674 taskbar 1674`, 'hidden by Atmos meanwhile: stays hidden');
});

test('the shell\'s windows: the flyouts\' too, and none blurred where it draws nothing (each is the size of what it draws)', options, () => {
  const { SHELL_TITLES } = require('../core/js/core/shell-windows.cjs');
  const { rules } = run('');
  const { PINNED_SURFACES } = require('../core/js/core/shell-windows.cjs');
  for (const surface of PINNED_SURFACES) assert.ok(new RegExp(rules['atmos-shell'].title).test(SHELL_TITLES[surface]), `${SHELL_TITLES[surface]} pinned`);
  assert.ok(new RegExp(rules['atmos-overlays'].title).test(SHELL_TITLES.snap), 'the snap preview: an overlay (its corners, kept below the screen until shown)');
  assert.ok(new RegExp(rules['atmos-overlays'].title).test(SHELL_TITLES.flyout));
  assert.equal(rules['atmos-overlays'].noBlur, false, 'blurred like the taskbar: nothing empty to blur');
});

test('an overlay just mapped (on the screen) goes below it at once, found by its title but never kept for it; one Atmos said is its own and placed is left be', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local monitor = { height = 2160, scale = 1.25 }
local bar = { address = '0xa3', class = 'atmos', title = 'Atmos Command Bar', at = { x = 1176, y = 840 }, size = { x = 720, y = 48 }, monitor = monitor }
local steam = { address = '0xb2', class = 'steam', title = 'Atmos Command Bar', at = { x = 0, y = 0 }, size = { x = 800, y = 600 }, monitor = monitor }
local said = {}
hl.get_windows = function() return { bar, steam } end
hl.get_active_workspace = function() return { has_fullscreen = false, fullscreen_mode = 0 } end
hl.get_active_monitor = function() return monitor end
hl.dispatch = function(d)
  -- Every window's corners (atmosMax.squareCorners): their own test's.
  if d.dispatcher ~= 'window.set_prop' then table.insert(said, d.dispatcher .. ' ' .. d.arg.window.address .. ' ' .. d.arg.x .. ',' .. d.arg.y) end
end
recorded.events['window.open']()
print(table.concat(said, '|'))
print('kept:' .. tostring(atmosShell.kept['0xa3']))
said = {}
-- Atmos said it's its own and showed it (keepWindow); another window opening leaves it be.
${ownLua('0xa3', 'bar')}
atmosShell.keep(bar, 8, 1188, 720, 480)
recorded.events['window.open']()
print('again:' .. table.concat(said, '|'))
`;
  const file = path.join(path.dirname(harness), 'opened.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const [first, kept, again] = result.stdout.trim().split('\n');
  assert.equal(first, 'window.move 0xa3 0,5728', 'below the 1728-point screen, once mapped; a stranger with the same title (another app) untouched');
  assert.equal(kept, 'kept:nil', 'moved by its title, never kept: an app titled so only sends itself away');
  assert.equal(again, 'again:', 'kept where Atmos put it');
});

// 8 October 2026: Atmos crashed in a loop on Hyprland (Chromium's
// XdgSurface::SetWindowGeometry, an empty window). A shell window just
// opened can say 0×0; kept with that size, the timer made it 0×0.
test('a shell window that says 0×0 as it opens is never made 0×0: only its place is kept until Atmos gives its size', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local timers = {}
rawset(hl, 'timer', function(fn, options) table.insert(timers, fn); return {} end)
local monitor = { height = 2160, scale = 1.25 }
local taskbar = { address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', at = { x = 1536, y = 864 }, size = { x = 0, y = 0 }, monitor = monitor }
local bar = { address = '0xa3', class = 'atmos', title = 'Atmos Command Bar', at = { x = 1176, y = 840 }, size = { x = 0, y = 0 }, monitor = monitor }
local said = {}
hl.get_windows = function() return { taskbar, bar } end
hl.get_active_workspace = function() return { has_fullscreen = false, fullscreen_mode = 0 } end
hl.get_active_monitor = function() return monitor end
hl.dispatch = function(d)
  local a = d.arg
  -- Every window's corners (atmosMax.squareCorners): their own test's.
  if d.dispatcher == 'window.set_prop' then return end
  table.insert(said, d.dispatcher .. ' ' .. a.window.address .. ' ' .. a.x .. ',' .. a.y)
  if d.dispatcher == 'window.move' then a.window.at = { x = a.x, y = a.y } end
  if d.dispatcher == 'window.resize' then a.window.size = { x = a.x, y = a.y } end
end
recorded.events['hyprland.start']()
recorded.events['window.open']()
print('opened:' .. table.concat(said, '|')); said = {}
timers[1]()
print('timer:' .. table.concat(said, '|')); said = {}
-- Atmos gives the bar its place and size (hypr.cjs keepWindow); dragged smaller, it's put back.
atmosShell.keep(bar, 8, 1188, 720, 480)
bar.at = { x = 8, y = 1188 }; bar.size = { x = 720, y = 480 }
timers[1]()
print('kept:' .. table.concat(said, '|')); said = {}
bar.size = { x = 300, y = 100 }
timers[1]()
print('dragged:' .. table.concat(said, '|')); said = {}
-- A size under 1 from anywhere is never kept.
atmosShell.keep(bar, 8, 1188, 0, 480)
bar.size = { x = 1, y = 1 }
timers[1]()
print('zero:' .. table.concat(said, '|'))
`;
  const file = path.join(path.dirname(harness), 'zero-size.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.opened, 'window.move 0xa2 0,1674|window.move 0xa3 0,5728', 'placed as they open (the taskbar as if 54 tall), never resized');
  assert.equal(lines.timer, '', 'the timer keeps their places, and makes no window 0×0');
  assert.equal(lines.kept, '');
  assert.equal(lines.dragged, 'window.resize 0xa3 720,480|window.move 0xa3 8,1188', 'a real size Atmos gave is kept');
  assert.equal(lines.zero, '', 'a size under 1 is never asked for');
  assert.doesNotMatch(result.stdout, /resize [^ ]+ 0,|resize [^ ]+ \d+,0\b/, 'no resize to nothing, ever');
});

test('the pointer is never moved for a window given the keyboard; Esc is Atmos\'s only while the workspaces or Alt+Tab are open; no edge drag or resize cursor at a shell window or the desktop\'s edges', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local warps = 'unset'
for _, c in ipairs(recorded.configs) do if c.cursor and c.cursor.no_warps ~= nil then warps = tostring(c.cursor.no_warps) end end
print('no_warps:' .. warps)
local esc
for _, b in ipairs(recorded.binds) do if b.keys == 'Escape' then esc = b end end
print('esc at load:' .. tostring(esc and esc.enabled))
atmosSwitcher.keys(true, false)
print('esc open:' .. tostring(esc.enabled))
esc.action()
print('esc says:' .. tostring(recorded.execs[#recorded.execs]))
atmosSwitcher.keys(false)
print('esc closed:' .. tostring(esc.enabled))
-- The edge guard: the desktop window over the screen, the taskbar along the bottom, Steam above it (not reaching the screen's left edge).
local cursor = { x = 500, y = 800 }
hl.get_cursor_pos = function() return cursor end
-- The workspace as Hyprland gives it: an object, not a table.
hl.get_active_workspace = function() return object({ id = 1 }) end
local moves = {}
hl.dsp.cursor = { move = function(arg) return { dispatcher = 'cursor.move', arg = arg } end }
hl.dispatch = function(d) if type(d) == 'table' and d.dispatcher == 'cursor.move' then table.insert(moves, d.arg.x .. ',' .. d.arg.y) end end
local windows = {
  { address = '0xa1', class = 'atmos', title = 'ATMOS', at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1 } },
  { address = '0xb2', class = 'steam', title = 'Steam', at = { x = 200, y = 0 }, size = { x = 2872, y = 1674 }, workspace = { id = 1 } },
  { address = '0xc3', class = 'foot', title = 'elsewhere', at = { x = 0, y = 0 }, size = { x = 400, y = 400 }, workspace = { id = 2 } },
  { address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', at = { x = 0, y = 1674 }, size = { x = 3072, y = 54 }, workspace = { id = 1 }, pinned = true },
}
hl.get_windows = function() return windows end
-- Atmos said which are its own (by address): the desktop window and the taskbar.
${ownLua('0xa1', 'desktop')}
${ownLua('0xa2', 'taskbar')}
local seen = {}
local function step(x, y)
  cursor = { x = x, y = y }
  local before = #recorded.configs
  atmosShell.edgeGuard()
  local said = '-'
  for i = before + 1, #recorded.configs do said = tostring(recorded.configs[i].general.resize_on_border) end
  table.insert(seen, said)
end
step(1500, 800)  -- over Steam, far from the taskbar: unchanged (on)
step(1500, 1650) -- 24 above the taskbar (over Steam's bottom edge), within its reach: off, before the grab area
step(1500, 1700) -- on it: still off (nothing said again)
step(1500, 1620) -- 54 above: on again
step(3100, 1700) -- beyond its right end, within reach: off
step(1500, 900)  -- far: on
step(20, 900)    -- the screen's left edge, the desktop (the sidebar's side) and no app there: off
step(100, 900)   -- 100 in: on
step(210, 300)   -- Steam's own left edge (an app's grab area): its own, on
step(20, 300)    -- left of Steam, beside the screen's edge: the desktop's, off (the window on workspace 2 doesn't count)
print('edges:' .. table.concat(seen, ','))
print('moves:' .. table.concat(moves, ' '))
`;
  const file = path.join(path.dirname(harness), 'edges.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.no_warps, 'true', 'cursor.no_warps');
  assert.equal(lines['esc at load'], 'false', 'Esc is yours until the workspaces open');
  assert.equal(lines['esc open'], 'true');
  assert.equal(lines['esc says'], '/usr/bin/atmos-control switcher-cancel', 'the workspaces let go (main: the workspaces first)');
  assert.equal(lines['esc closed'], 'false');
  assert.equal(lines.edges, '-,false,-,true,false,true,false,true,-,false', 'edge resizing off within a shell window\'s reach, or the desktop\'s edges where no app window is; on again away from them; said only on a change');
  assert.equal(lines.moves, '1500,1650 1500,1620 3100,1700 1500,900 20,900 100,900 20,300', 'each change has Hyprland pick the cursor again, where the pointer is');
});


// Maximised, Atmos's way (atmosMax), and a raise that sets a covering window
// again (hypr.cjs raiseWindow), run on stand-in windows that follow what's
// dispatched.
test('maximised Atmos\'s way: an app\'s request becomes the work area, floating, and the next puts it back; Atmos\'s own, a tiled window and games left be; a raise or a click back onto it sets a covering window again only when another was let over it, never a game', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const luaString = text => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local said = {}
local finance = { address = '0xb1', class = 'atmos', title = 'Finance', floating = true, fullscreen = 0, at = { x = 100, y = 80 }, size = { x = 1100, y = 700 }, workspace = { id = 1 } }
local desktop = { address = '0xa1', class = 'atmos', title = 'ATMOS', floating = true, fullscreen = 0, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1 } }
local tiled = { address = '0xc1', class = 'foot', title = 'foot', floating = false, fullscreen = 0, at = { x = 0, y = 0 }, size = { x = 1536, y = 1674 }, workspace = { id = 2 } }
local game = { address = '0xd1', class = 'mygame', title = 'My Game', floating = true, fullscreen = 2, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 3 } }
local popup = { address = '0xd2', class = 'mygame', title = 'Launcher', floating = true, fullscreen = 0, at = { x = 10, y = 10 }, size = { x = 400, y = 300 }, workspace = { id = 3 } }
local all = { finance, desktop, tiled, game, popup }
hl.get_windows = function() return all end
${ownLua('0xa1', 'desktop')}
hl.get_active_workspace = function() return { has_fullscreen = false, fullscreen_mode = 0 } end
hl.get_active_monitor = function() return { height = 2160, scale = 1.25 } end
hl.dispatch = function(d)
  local a = d.arg or {}
  local w = a.window
  if d.dispatcher == 'window.resize' then w.size = { x = a.x, y = a.y } elseif d.dispatcher == 'window.move' then w.at = { x = a.x, y = a.y }
  elseif d.dispatcher == 'window.fullscreen' then w.fullscreen = a.action == 'set' and (a.mode == 'maximized' and 1 or 2) or 0 end
  table.insert(said, d.dispatcher .. ' ' .. (w and w.address or '') .. ' ' .. (a.prop and (a.prop .. '=' .. tostring(a.value)) or (tostring(a.x or a.mode or '') .. ',' .. tostring(a.y or a.action or ''))))
end
local function step(name, fn) said = {}; fn(); print(name .. ':' .. table.concat(said, '|')) end
local run = function(text) assert(load(text))() end
run(${luaString(built.workArea({ x: 290, y: 0, width: 2782, height: 1674 }))})
atmosMax.tick()
step('asked', function() finance.fullscreen = 1; recorded.events['window.fullscreen'](finance); atmosMax.tick() end)
step('desktop', function() desktop.fullscreen = 1; recorded.events['window.fullscreen'](desktop); atmosMax.tick(); desktop.fullscreen = 0 end)
step('tiled', function() tiled.fullscreen = 1; recorded.events['window.fullscreen'](tiled); atmosMax.tick(); tiled.fullscreen = 0 end)
step('game', function() recorded.events['window.fullscreen'](game); atmosMax.tick() end)
step('again', function() finance.fullscreen = 1; recorded.events['window.fullscreen'](finance); atmosMax.tick() end)
step('button', function() run(${luaString(built.maximiseWindow('0xb1'))}) end)
step('area', function() run(${luaString(built.workArea({ x: 0, y: 0, width: 3072, height: 1674 }))}) end)
step('button again', function() run(${luaString(built.maximiseWindow('0xb1'))}) end)
step('held', function() run(${luaString(`${built.noteMaximised('0xb1')}; ${built.setMaximised('0xb1')}`)}) end)
step('held let go', function() run(${luaString(built.restoreUnlessMaximised('0xb1'))}) end)
step('maximised', function() run(${luaString(built.maximiseWindow('0xb1'))}) end)
step('maximised held', function() run(${luaString(`${built.noteMaximised('0xb1')}; ${built.setMaximised('0xb1')}`)}) end)
step('maximised let go', function() run(${luaString(built.restoreUnlessMaximised('0xb1'))}) end)
step('put back', function() run(${luaString(built.maximiseWindow('0xb1'))}) end)
run(${luaString(built.placeOnOpen([{ title: 'Settings', x: 300, y: 200, width: 1000, height: 700, maximised: true }, { title: 'Terminal', x: 40, y: 50, width: 900, height: 600, maximised: false }], 4242))})
-- Atmos's own process is 4242: Hyprland has a window's pid from its connection, which no app chooses.
local settings = { address = '0xe7', class = 'atmos', title = 'Settings', pid = 4242, floating = true, fullscreen = 0, at = { x = 900, y = 500 }, size = { x = 800, y = 600 }, workspace = { id = 1 } }
local terminal = { address = '0xe8', class = 'atmos', title = 'Terminal', pid = 4242, floating = true, fullscreen = 0, at = { x = 900, y = 500 }, size = { x = 800, y = 600 }, workspace = { id = 1 } }
local posing = { address = '0xe9', class = 'atmos', title = 'Settings', pid = 77, floating = true, fullscreen = 0, at = { x = 900, y = 500 }, size = { x = 800, y = 600 }, workspace = { id = 1 } }
step('posing', function() table.insert(all, posing); recorded.events['window.open'](); table.remove(all) end)
step('opened', function() table.insert(all, settings); recorded.events['window.open']() end)
step('opened plain', function() table.insert(all, terminal); recorded.events['window.open']() end)
step('found after', function() run(${luaString(built.placeUnlessOpened('0xe7', { x: 300, y: 200, width: 1000, height: 700 }, true))}) end)
step('another opens', function() recorded.events['window.open']() end)
-- Settings closed, and opened again at the address it had (Hyprland can give a closed window's address to the next one).
step('opened again, same address', function()
  for i, window in ipairs(all) do if window == settings then table.remove(all, i) break end end
  recorded.events['window.close'](settings)
  local again = { address = '0xe7', class = 'atmos', title = 'Settings', pid = 4242, floating = true, fullscreen = 0, at = { x = 900, y = 500 }, size = { x = 800, y = 600 }, workspace = { id = 1 } }
  table.insert(all, again)
  recorded.events['window.open']()
  for i, window in ipairs(all) do if window == again then table.remove(all, i) break end end
  recorded.events['window.close'](again)
end)
step('found after, same address', function() table.insert(all, settings); run(${luaString(built.placeUnlessOpened('0xe7', { x: 300, y: 200, width: 1000, height: 700 }, false))}); table.remove(all) end)
run(${luaString(built.squareSignal())})
run(${luaString(built.squareSignal())})
atmosMax.tick()
recorded.execs = {}
atmosMax.tick()
print('square quiet:' .. #recorded.execs)
run(${luaString(built.maximiseWindow('0xb1'))})
atmosMax.tick()
atmosMax.tick()
print('square told:' .. table.concat(recorded.execs, '|'))
recorded.execs = {}
run(${luaString(built.maximiseWindow('0xb1'))})
atmosMax.tick()
print('round told:' .. table.concat(recorded.execs, '|'))
step('raise plain', function() run(${luaString(built.raiseWindow('0xb1'))}) end)
step('raise covered', function() finance.fullscreen = 1; desktop.allowed_over_fullscreen = true; run(${luaString(built.raiseWindow('0xb1'))}) end)
step('raise game', function() popup.allowed_over_fullscreen = true; run(${luaString(built.raiseWindow('0xd1'))}) end)
-- Clicked back onto a covering window (Hyprland's click to focus, no raise from Atmos): window.active, then the guard's tick.
local function activate(window) hl.get_active_window = function() return window end; recorded.events['window.active'](); assert(atmosShell.activeChanged, 'window.active noted'); atmosShell.activated() end
step('clicked back', function() activate(finance) end)
step('still active', function() activate(finance) end)
step('clicked an app', function() activate(tiled) end)
step('clicked a game', function() activate(game) end)
step('nothing over', function() desktop.allowed_over_fullscreen = false; activate(finance) end)
`;
  const file = path.join(path.dirname(harness), 'maximise.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.asked, 'window.fullscreen 0xb1 maximized,unset|window.resize 0xb1 2782,1674|window.move 0xb1 290,0|window.alter_zorder 0xb1 top,|window.set_prop 0xb1 rounding=0',
    'an app\'s request: Hyprland\'s maximised state let go, the work area beside the sidebar, on top, its corners square');
  assert.equal(lines.desktop, '', 'Atmos\'s desktop window: Atmos places it');
  assert.equal(lines.tiled, '', 'a window you tiled: Hyprland\'s maximise, left be');
  assert.equal(lines.game, '', 'a fullscreen game: left as it is');
  assert.equal(lines.again, 'window.fullscreen 0xb1 maximized,unset|window.resize 0xb1 1100,700|window.move 0xb1 100,80|window.set_prop 0xb1 rounding=10', 'asked again: back where it was, the rule\'s rounding back (by its value: 24 Oct)');
  assert.equal(lines.button, 'window.resize 0xb1 2782,1674|window.move 0xb1 290,0|window.alter_zorder 0xb1 top,', 'Atmos\'s title bar\'s button');
  assert.equal(lines.area, 'window.resize 0xb1 3072,1674|window.move 0xb1 0,0', 'the sidebar hidden: the maximised window follows');
  assert.equal(lines['button again'], 'window.resize 0xb1 1100,700|window.move 0xb1 100,80');
  // Maximise held (borderless) sets the state, never toggles it (12 Oct: held over a window already
  // maximised, Music went back to a window); let go, back as it was before.
  assert.equal(lines.held, 'window.resize 0xb1 3072,1674|window.move 0xb1 0,0|window.alter_zorder 0xb1 top,', 'held from a window: maximised');
  assert.equal(lines['held let go'], 'window.resize 0xb1 1100,700|window.move 0xb1 100,80', 'let go: where it was');
  assert.equal(lines['maximised held'], '', 'held while maximised already: left so, not put back');
  assert.equal(lines['maximised let go'], '', 'let go: still maximised, as it was');
  assert.equal(lines['put back'], 'window.resize 0xb1 1100,700|window.move 0xb1 100,80');
  // Placed as it maps, told ahead (12 Oct: Settings showed centred, then maximised): maximised if it was, where it was before for later.
  assert.equal(lines.posing, '', 'another program titled "Settings", class atmos: not placed (V8)');
  assert.equal(lines.opened, 'window.resize 0xe7 1000,700|window.move 0xe7 300,200|window.resize 0xe7 3072,1674|window.move 0xe7 0,0|window.alter_zorder 0xe7 top,', 'Settings: its place, then maximised');
  assert.equal(lines['opened plain'], 'window.resize 0xe8 900,600|window.move 0xe8 40,50', 'the Terminal: its place');
  assert.equal(lines['found after'], '', 'Atmos finding it mapped: placed already, nothing again');
  assert.equal(lines['another opens'], '', 'each once: another window opening moves neither');
  // What placeOnOpen noted of a window (atmosOpening.done, .placed) goes as it closes: a window given its address later
  // is a new one, placed as it opens, and placed again as Atmos finds it mapped.
  assert.equal(lines['opened again, same address'], 'window.resize 0xe7 1000,700|window.move 0xe7 300,200|window.resize 0xe7 3072,1674|window.move 0xe7 0,0|window.alter_zorder 0xe7 top,',
    'a new Settings at a closed one\'s address: placed as it opens');
  assert.equal(lines['found after, same address'], 'window.resize 0xe7 1000,700|window.move 0xe7 300,200', 'and found mapped by Atmos (its hook missed): placed');
  // Hyprland squaring or rounding a window's corners is said to Atmos once each (its page draws its edge for it), the wrapper once a login.
  assert.equal(lines['square quiet'], '0', 'nothing changed: nothing said');
  assert.equal(lines['square told'], '/usr/bin/atmos-control square', 'maximised: said once');
  assert.equal(lines['round told'], '/usr/bin/atmos-control square', 'put back: said once');
  assert.equal(lines['raise plain'], 'window.alter_zorder 0xb1 top,', 'nothing covering: only raised');
  assert.equal(lines['raise covered'], 'window.fullscreen 0xb1 maximized,unset|window.fullscreen 0xb1 maximized,set|window.alter_zorder 0xb1 top,',
    '8 October: a window let over it (the desktop, clicked) goes back under');
  assert.equal(lines['raise game'], 'window.alter_zorder 0xd1 top,', 'a game is never set again (resized)');
  assert.equal(lines['clicked back'], 'window.fullscreen 0xb1 maximized,unset|window.fullscreen 0xb1 maximized,set',
    '15 October: clicked back onto, with a window let over it, set again (the clicks went through the app drawn over it)');
  assert.equal(lines['still active'], '', 'once a time it gets the keyboard: setting it again can say it\'s active again');
  assert.equal(lines['clicked an app'], '', 'a window not covering its workspace: nothing');
  assert.equal(lines['clicked a game'], '', 'a game is never set again (resized)');
  assert.equal(lines['nothing over'], '', 'nothing let over it: nothing');
});

test('rev/restack in Hyprland: a window Hyprland maximised becomes Atmos\'s maximise; a covering window with another let over it set again (not a game\'s); edges on; Alt+Tab\'s keys off', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local said = {}
local finance = { address = '0xb1', class = 'atmos', title = 'Finance', floating = true, fullscreen = 1, at = { x = 0, y = 0 }, size = { x = 2782, y = 1674 }, workspace = { id = 1 } }
local desktop = { address = '0xa1', class = 'atmos', title = 'ATMOS', floating = true, fullscreen = 0, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1 }, allowed_over_fullscreen = true }
local video = { address = '0xe1', class = 'mpv', title = 'mpv', floating = true, fullscreen = 2, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 4 } }
local note = { address = '0xe2', class = 'foot', title = 'foot', floating = true, fullscreen = 0, at = { x = 10, y = 10 }, size = { x = 400, y = 300 }, workspace = { id = 4 }, allowed_over_fullscreen = true }
local game = { address = '0xd1', class = 'mygame', title = 'My Game', floating = true, fullscreen = 2, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 3 } }
local popup = { address = '0xd2', class = 'mygame', title = 'Launcher', floating = true, fullscreen = 0, at = { x = 10, y = 10 }, size = { x = 400, y = 300 }, workspace = { id = 3 }, allowed_over_fullscreen = true }
local all = { finance, desktop, video, note, game, popup }
hl.get_windows = function() return all end
hl.dispatch = function(d)
  local a = d.arg or {}
  local w = a.window
  if d.dispatcher == 'window.resize' then w.size = { x = a.x, y = a.y } elseif d.dispatcher == 'window.move' then w.at = { x = a.x, y = a.y }
  elseif d.dispatcher == 'window.fullscreen' then w.fullscreen = a.action == 'set' and (a.mode == 'maximized' and 1 or 2) or 0 end
  table.insert(said, d.dispatcher .. ' ' .. (w and w.address or '') .. ' ' .. (a.prop and (a.prop .. '=' .. tostring(a.value)) or (tostring(a.x or a.mode or '') .. ',' .. tostring(a.y or a.action or ''))))
end
assert(load(${JSON.stringify(built.workArea({ x: 0, y: 0, width: 2782, height: 1674 }))}))()
atmosShell.edges = false
atmosSwitcher.keys(true, true)
assert(load(${JSON.stringify(built.rescue())}))()
print('said:' .. table.concat(said, '|'))
local esc
for _, b in ipairs(recorded.binds) do if b.keys == 'Escape' then esc = b end end
print('after:' .. tostring(atmosShell.edges) .. ' ' .. tostring(esc.enabled) .. ' ' .. tostring(atmosSwitcher.active) .. ' ' .. tostring(recorded.configs[#recorded.configs].general.resize_on_border))
`;
  const file = path.join(path.dirname(harness), 'rescue.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  const said = lines.said.split('|');
  const corners = said.filter(line => line.startsWith('window.set_prop') && !line.includes(' 0xb1 '));
  assert.equal(said.filter(line => !corners.includes(line)).join('|'), [
    'window.fullscreen 0xb1 maximized,unset', 'window.resize 0xb1 2782,1674', 'window.move 0xb1 0,0', 'window.alter_zorder 0xb1 top,', 'window.set_prop 0xb1 rounding=0',
    'window.fullscreen 0xe1 fullscreen,unset', 'window.fullscreen 0xe1 fullscreen,set',
  ].join('|'), 'Finance Atmos\'s way (its corners square); the video set again (a window let over it); the game left as it is');
  assert.deepEqual(corners, ['window.set_prop 0xa1 rounding=10', 'window.set_prop 0xe1 rounding=0', 'window.set_prop 0xe2 rounding=10', 'window.set_prop 0xd1 rounding=0', 'window.set_prop 0xd2 rounding=10'],
    'every window\'s corners said once (27 Oct): round, fullscreen ones square (the desktop not said to be Atmos\'s here: an app\'s)');
  assert.equal(lines.after, 'true false false true', 'edges back on, Alt+Tab\'s keys off and let go');
});

test('a shell popup open: the keyboard doesn\'t move with the mouse (a click still takes it), only what would move it changed, put back exactly once it closes, and by rev/restack', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local values = { ['input.follow_mouse'] = 1, ['input.float_switch_override_focus'] = 1 }
hl.get_config = function(key) return values[key] end
local function said(since)
  local out = {}
  for i = since + 1, #recorded.configs do
    local input = recorded.configs[i].input
    if input then
      local parts = {}
      for _, key in ipairs({ 'follow_mouse', 'float_switch_override_focus' }) do if input[key] ~= nil then table.insert(parts, key .. '=' .. tostring(input[key])) end end
      table.insert(out, table.concat(parts, ','))
    end
  end
  return #out > 0 and table.concat(out, ' ') or '-'
end
local mark = #recorded.configs
atmosShell.barOpen(false)
print('closed first:' .. said(mark))
-- Yours as it was until 9 October: the keyboard follows the mouse, and crossing to the tiled desktop takes it.
mark = #recorded.configs
atmosShell.barOpen(true)
print('open:' .. said(mark))
mark = #recorded.configs
atmosShell.barOpen(true)   -- shown again (another popup opening before this one closes): what to put back stays yours
atmosShell.barOpen(false)
print('closed:' .. said(mark))
-- Click to focus (follow_mouse 2, float_switch_override_focus 0, hyprland.lua's own now): nothing to change.
values = { ['input.follow_mouse'] = 2, ['input.float_switch_override_focus'] = 0 }
mark = #recorded.configs
atmosShell.barOpen(true); atmosShell.barOpen(false)
print('click to focus:' .. said(mark))
-- 0 kept too; only the floating switch held.
values = { ['input.follow_mouse'] = 0, ['input.float_switch_override_focus'] = 2 }
mark = #recorded.configs
atmosShell.barOpen(true)
print('mixed open:' .. said(mark))
mark = #recorded.configs
atmosShell.barOpen(false)
print('mixed closed:' .. said(mark))
-- What Hyprland doesn't give (an older one, a typo'd name): left alone, never a 1 assumed.
values = {}
mark = #recorded.configs
atmosShell.barOpen(true); atmosShell.barOpen(false)
print('unknown:' .. said(mark))
-- rev/restack puts yours back.
values = { ['input.follow_mouse'] = 1, ['input.float_switch_override_focus'] = 1 }
atmosShell.barOpen(true)
mark = #recorded.configs
hl.get_windows = function() return {} end
atmosShell.rescue()
print('restack:' .. said(mark))
`;
  const file = path.join(path.dirname(harness), 'bar-focus.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines['closed first'], '-', 'closing what was never opened changes nothing');
  assert.equal(lines.open, 'follow_mouse=0,float_switch_override_focus=0', 'open: neither the mouse nor crossing to the desktop moves the keyboard');
  assert.equal(lines.closed, 'follow_mouse=0,float_switch_override_focus=0 follow_mouse=1,float_switch_override_focus=1', 'closed: yours again (1, 1), not the 0s set while open');
  assert.equal(lines['click to focus'], '-', 'click to focus already: nothing changed, nothing put back');
  assert.equal(lines['mixed open'], 'float_switch_override_focus=0', 'follow_mouse 0 left as it is');
  assert.equal(lines['mixed closed'], 'float_switch_override_focus=2');
  assert.equal(lines.unknown, '-', 'values Hyprland doesn\'t give are left alone');
  assert.equal(lines.restack, 'follow_mouse=1,float_switch_override_focus=1', 'rev/restack puts yours back');
});

test('click to focus, as on Windows: only a click moves the keyboard; hover and scrolling still reach the window under the pointer', options, () => {
  // Click to focus, as on Windows: follow_mouse 2 (0 would keep hover and scrolling from unfocused windows too), and no
  // keyboard moved on crossing between floating and tiled (the desktop window is tiled under every app).
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
for _, c in ipairs(recorded.configs) do
  if c.input and c.input.kb_layout then print(tostring(c.input.follow_mouse) .. ' ' .. tostring(c.input.float_switch_override_focus)) end
end
`;
  const file = path.join(path.dirname(harness), 'click-to-focus.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '2 0', 'follow_mouse 2, float_switch_override_focus 0, in the config Hyprland is given');
});

test('the taskbar\'s corners are square, the overlays\' and panels\' round: no later rule gives a shell window another rounding', options, () => {
  // 8 October 2026: the pop-ups' rule (rounding 10), later than the shell's (0), matched the taskbar too: round corners, and Hyprland's resize cursor in them.
  const { rules, ruleOrder } = run('');
  const roundingFor = (cls, title) => {
    let rounding = null;
    for (const name of ruleOrder) {
      const rule = rules[name];
      if (rule.rounding === null || !matches(rule.class, cls)) continue;
      if (rule.title !== 'nil' && !matches(rule.title, title)) continue;
      rounding = rule.rounding;
    }
    return rounding;
  };
  assert.equal(roundingFor('atmos', 'Atmos Taskbar'), 0, 'the taskbar');
  for (const title of ['Atmos Command Bar', 'Atmos Switcher', 'Atmos Flyout']) assert.equal(roundingFor('atmos', title), 10, title);
  for (const title of ['Browser', 'Terminal', 'Music', 'Chat', 'Finance']) assert.equal(roundingFor('atmos', title), 10, `${title}'s window`);
});

// Snapping (step 8, atmosSnap), run on stand-in windows that follow what's
// dispatched: the keys, a drag to the screen's edges seen through the left
// button's pass-through binds and the 20 ms tick, the layouts flyout's
// zones (hypr.cjs snapWindow), Super+D.
test('snapping: Super and the arrows, a drag to the screen\'s edges with the preview said as it changes, back to its size when dragged off; Super+D', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const luaString = text => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local logged = {}
atmosSnap.log = function(text) table.insert(logged, text) end
local said = {}
-- Windows, the monitor and the workspace as Hyprland gives them: objects, not tables.
local foot = object({ address = '0xb1', class = 'foot', title = 'foot', floating = true, fullscreen = 0, at = { x = 400, y = 300 }, size = { x = 1000, y = 600 }, workspace = { id = 1, name = '1' } })
local music = object({ address = '0xb2', class = 'atmos', title = 'Music', floating = true, fullscreen = 0, at = { x = 900, y = 500 }, size = { x = 1100, y = 700 }, workspace = { id = 1, name = '1' } })
local desktop = object({ address = '0xa1', class = 'atmos', title = 'ATMOS', floating = true, fullscreen = 0, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1, name = '1' } })
local taskbar = object({ address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', floating = true, pinned = true, fullscreen = 0, at = { x = 0, y = 1674 }, size = { x = 3072, y = 54 }, workspace = { id = 1, name = '1' } })
local game = object({ address = '0xd1', class = 'mygame', title = 'My Game', floating = true, fullscreen = 0, at = { x = 10, y = 10 }, size = { x = 800, y = 600 }, workspace = { id = 3, name = '3' } })
local all = { foot, music, desktop, taskbar, game }
local active = foot
local cursor = { x = 900, y = 320 }
hl.get_windows = function() return all end
-- Atmos said which are its own (by address): its desktop window and the taskbar.
${ownLua('0xa1', 'desktop')}
${ownLua('0xa2', 'taskbar')}
hl.get_active_window = function() return active end
hl.get_cursor_pos = function() return cursor end
hl.get_active_workspace = function() return object({ id = active and active.workspace.id or 1, has_fullscreen = false, fullscreen_mode = 0 }) end
local monitor = object({ x = 0, y = 0, width = 3840, height = 2160, scale = 1.25 })
hl.get_active_monitor = function() return monitor end
hl.get_monitor_at_cursor = hl.get_active_monitor
hl.dsp.cursor = { move = function(arg) return { dispatcher = 'cursor.move', arg = arg } end }
hl.dispatch = function(d)
  local a = d.arg or {}
  local w = a.window
  if d.dispatcher == 'cursor.move' then return end
  if d.dispatcher == 'window.resize' then w.size = { x = a.x, y = a.y }
  elseif d.dispatcher == 'window.move' and a.workspace then w.workspace = { id = type(a.workspace) == 'number' and a.workspace or -98, name = tostring(a.workspace) }
  elseif d.dispatcher == 'window.move' then w.at = { x = a.x, y = a.y } end
  if d.dispatcher == 'focus' then table.insert(said, 'focus ' .. w.address) return end
  table.insert(said, d.dispatcher .. ' ' .. (w and w.address or '') .. ' ' .. tostring(a.workspace or a.x or a.mode or '') .. (a.workspace and '' or (',' .. tostring(a.y or a.action or ''))))
end
local function bind(keys, release)
  for _, b in ipairs(recorded.binds) do if b.keys == keys and (b.options.release == true) == (release == true) then return b end end
end
local function opts(b) return tostring(b.options.non_consuming) .. tostring(b.options.ignore_mods) .. tostring(b.options.dont_inhibit) end
print('click binds:' .. opts(bind('mouse:272')) .. ' ' .. opts(bind('mouse:272', true)))
local function step(name, fn)
  said = {}
  local execs = #recorded.execs
  fn()
  local words = {}
  for i = execs + 1, #recorded.execs do table.insert(words, (recorded.execs[i]:gsub('/usr/bin/atmos%-control ', ''))) end
  print(name .. ':' .. table.concat(said, '|') .. (#words > 0 and (' say ' .. table.concat(words, ',')) or ''))
end
local function key(k) bind('SUPER + ' .. k).action() end
local run = function(text) assert(load(text))() end
-- A drag: pressed at the cursor, ticks as the pointer moves (the window with it, at its size, as Hyprland's drag does), let go.
local function drag(window, points)
  bind('mouse:272').action()
  atmosShell.fast()
  local start = { x = cursor.x, y = cursor.y }
  local from = { x = window.at.x, y = window.at.y }
  for _, p in ipairs(points) do
    cursor = { x = p[1], y = p[2] }
    window.at = { x = from.x + p[1] - start.x, y = from.y + p[2] - start.y }
    atmosShell.fast()
  end
  bind('mouse:272', true).action()
end
step('no area yet', function() key('Left') end)
run(${luaString(built.workArea({ x: 0, y: 0, width: 3072, height: 1674 }))})
step('left', function() key('Left') end)
step('up to a quarter', function() key('Up') end)
step('up to maximised', function() key('Up') end)
step('down to before', function() key('Down') end)
step('right', function() key('Right') end)
step('left from right', function() key('Left') end)
step('down to minimised', function() key('Down') end)
foot.workspace = { id = 1, name = '1' }
step('the desktop', function() active = desktop; key('Left') end)
atmosSnap.snapped[foot.address] = nil; foot.size = { x = 1000, y = 600 }; foot.at = { x = 400, y = 300 }
step('a game', function() active = game; key('Left') end)
active = foot
step('a click, no drag', function() bind('mouse:272').action(); atmosShell.fast(); atmosShell.fast(); bind('mouse:272', true).action() end)
step('resized at its edge', function() bind('mouse:272').action(); atmosShell.fast(); foot.size = { x = 900, y = 600 }; foot.at = { x = 500, y = 300 }; cursor = { x = 500, y = 320 }; atmosShell.fast(); bind('mouse:272', true).action() end)
foot.size = { x = 1000, y = 600 }; foot.at = { x = 400, y = 300 }; cursor = { x = 900, y = 320 }
step('dragged about', function() drag(foot, { { 950, 330 }, { 1200, 400 } }) end)
step('dragged to the left edge', function() drag(foot, { { 600, 400 }, { 0, 700 }, { 1, 702 } }) end)
step('dragged off again', function() drag(foot, { { 600, 700 }, { 1500, 800 } }) end)
step('to a top corner', function() drag(foot, { { 1800, 400 }, { 3071, 40 } }) end)
step('to the top', function() cursor = { x = 1700, y = 200 }; drag(foot, { { 1600, 100 }, { 1500, 0 } }) end)
step('off the top', function() cursor = { x = 1500, y = 10 }; drag(foot, { { 1500, 300 }, { 1500, 600 } }) end)
step('to a bottom corner', function() cursor = { x = 900, y = 900 }; drag(foot, { { 400, 1500 }, { 0, 1727 } }) end)
step('there and back', function() cursor = { x = 300, y = 850 }; drag(foot, { { 0, 600 }, { 700, 600 } }) end)
step('layouts flyout', function() run(${luaString(built.snapWindow('0xb2', 'bottom-right'))}) end)
step('sidebar shown', function() run(${luaString(built.workArea({ x: 0, y: 0, width: 2782, height: 1674 }))}) end)
step('super d', function() active = music; key('D') end)
step('super d again', function() active = desktop; key('D') end)
-- The session's log for one drag to the left edge: each step, and nothing for a plain click.
logged = {}
foot.size = { x = 1000, y = 600 }; foot.at = { x = 400, y = 300 }; active = foot
bind('mouse:272').action(); atmosShell.fast(); bind('mouse:272', true).action()
print('log click:' .. #logged)
cursor = { x = 900, y = 320 }
drag(foot, { { 600, 400 }, { 0, 700 } })
print('log drag:' .. table.concat(logged, ' / '))
-- Hyprland's drag with the button never seen down: said once.
logged = {}
foot.at = { x = 400, y = 300 }; foot.size = { x = 1000, y = 600 }; cursor = { x = 900, y = 320 }
atmosShell.fast()
foot.at = { x = 450, y = 300 }; cursor = { x = 950, y = 320 }; atmosShell.fast()
foot.at = { x = 500, y = 300 }; cursor = { x = 1000, y = 320 }; atmosShell.fast()
print('log unseen:' .. table.concat(logged, ' / '))
step('super d, then a window chosen', function() active = foot; key('D'); active = music; music.workspace = { id = 1, name = '1' }; key('D') end)
-- 6 Dec: asked from the taskbar's Show desktop strip, the taskbar (Atmos's own) with the keyboard: back to the app used last.
atmosSnap.desktop = nil
foot.workspace = { id = 1, name = '1' }; music.workspace = { id = 1, name = '1' }
foot.focus_history_id = 2; music.focus_history_id = 1
step('strip', function() active = taskbar; key('D') end)
step('strip again', function() active = taskbar; key('D') end)
`;
  const file = path.join(path.dirname(harness), 'snap.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  const snapped = (address, x, y, width, height) => `window.resize ${address} ${width},${height}|window.move ${address} ${x},${y}|window.alter_zorder ${address} top,`;
  assert.equal(lines['click binds'], 'truetruetrue truetruetrue', 'the left button seen down and up, passed on, with any modifier, under an inhibitor too');
  assert.equal(lines['no area yet'], '', 'nothing until Atmos says the work area');
  assert.equal(lines.left, snapped('0xb1', 0, 0, 1536, 1674), 'Super+Left: the left half of the work area');
  assert.equal(lines['up to a quarter'], snapped('0xb1', 0, 0, 1536, 837));
  assert.equal(lines['up to maximised'], snapped('0xb1', 0, 0, 3072, 1674), 'a top quarter up: maximised, Atmos\'s way');
  assert.equal(lines['down to before'], 'window.resize 0xb1 1000,600|window.move 0xb1 400,300', 'maximised down: where it was before it was first snapped');
  assert.equal(lines.right, snapped('0xb1', 1536, 0, 1536, 1674));
  assert.equal(lines['left from right'], 'window.resize 0xb1 1000,600|window.move 0xb1 400,300', 'from the other side: back where it was');
  assert.equal(lines['down to minimised'], 'window.move 0xb1 special:atmos-minimised|focus 0xb2', 'as it was, down: minimised as the taskbar does it, the keyboard to the other app window there (never the desktop window)');
  assert.doesNotMatch(lines['the desktop'], /0xa1/, 'Atmos\'s own window is Atmos\'s to place (6 Dec: the keys go to the app used last instead)');
  assert.equal(lines['a game'], '', 'a game is never resized');
  assert.equal(lines['a click, no drag'], '', 'a click says nothing');
  assert.equal(lines['resized at its edge'], '', 'resized at its edge: not a drag, no preview');
  assert.equal(lines['dragged about'], '', 'dragged away from the edges: nothing said or done');
  assert.equal(lines['dragged to the left edge'], `${snapped('0xb1', 0, 0, 1536, 1674)} say snap-preview-left,snap-preview-none`, 'the preview said once as the pointer meets the edge; let go, the left half');
  assert.equal(lines['dragged off again'], 'window.resize 0xb1 1000,600|window.move 0xb1 1499,98', 'dragged off: its size from before, the pointer as far across it as before');
  assert.equal(lines['to a top corner'], `${snapped('0xb1', 1536, 0, 1536, 837)} say snap-preview-top-right,snap-preview-none`);
  assert.equal(lines['to the top'], `${snapped('0xb1', 0, 0, 3072, 1674)} say snap-preview-top,snap-preview-none`, 'the top edge: maximised');
  assert.equal(lines['off the top'], 'window.resize 0xb1 1000,600|window.move 0xb1 1012,590', 'maximised and dragged down: its size back, under the pointer');
  assert.equal(lines['to a bottom corner'], `${snapped('0xb1', 0, 837, 1536, 837)} say snap-preview-bottom-left,snap-preview-none`);
  assert.equal(lines['there and back'], 'window.resize 0xb1 1000,600|window.move 0xb1 505,587 say snap-preview-left,snap-preview-none',
    'from a quarter to the edge and away before letting go: the preview comes and goes, and it\'s dragged off (its size back), not snapped');
  assert.equal(lines['layouts flyout'], snapped('0xb2', 1536, 837, 1536, 837), 'a zone from the layouts flyout (an Atmos window\'s, Music\'s)');
  assert.equal(lines['sidebar shown'], 'window.resize 0xb2 1391,837|window.move 0xb2 1391,837', 'the work area narrower: a snapped window follows to its part of it');
  assert.equal(lines['log click'], '0', 'a plain click logs nothing');
  for (const part of [/^button down at 900,320, pointer now 600,400; first seen at 900,320 with foot \(0xb1\) at 100,380 1000x600, from 400,300 1000x600; now 100,380 1000x600 \(same size true, moved with the pointer true\)/,
    /dragging: moved -300,80 with the pointer/, /pointer at 0,700 on the screen 0,0 3072x1728 \(work area 0,0 2782x1674\): zone left/, /preview said: left/,
    /button up at 0,700 \(down at 900,320, 3 ticks of 20 ms between\): dragging; zone left; foot \(0xb1\) at -500,680 1000x600 \//, /snapped to left: true \(0,0 1391x1674\)/, /preview said: none/]) {
    assert.match(lines['log drag'], part);
  }
  assert.match(lines['log unseen'], /^foot \(0xb1\) at 450,300 1000x600 moving with the pointer \(at 950,320\), but the left button wasn't seen down$/, 'said once');
  assert.equal(lines['super d'], 'window.move 0xb1 special:atmos-minimised|window.move 0xb2 special:atmos-minimised|focus 0xa1', 'Super+D: the workspace\'s windows minimised (never the shell\'s), the desktop given the keyboard');
  assert.equal(lines['super d again'], 'window.move 0xb1 1|window.move 0xb1 505,587|window.move 0xb2 1|window.move 0xb2 1391,837|focus 0xb2',
    'again: back, each where it was (Hyprland would put one off the screen on it: the desktop as a canvas), the one that had the keyboard with it');
  assert.equal(lines['super d, then a window chosen'], 'window.move 0xb1 special:atmos-minimised|window.move 0xb2 special:atmos-minimised|focus 0xa1|window.move 0xb2 special:atmos-minimised|focus 0xa1',
    'a window chosen after Super+D: the next Super+D shows the desktop again, as on Windows');
  assert.equal(lines.strip, 'window.move 0xb1 special:atmos-minimised|window.move 0xb2 special:atmos-minimised|focus 0xa1', 'from the taskbar: the same');
  assert.match(lines['strip again'], /^window.move 0xb1 1\|.*window.move 0xb2 1\|.*\|focus 0xb2$/, 'from the taskbar again: back, the keyboard to the app used last (Music), not left with the taskbar');
});

test('the snap zones: the same names and parts as shell-windows.cjs draws the preview at, and hypr.cjs takes', options, () => {
  const { SNAP_ZONES } = require('../core/js/core/hypr.cjs');
  const { snapRect } = require('../core/js/core/shell-windows.cjs');
  const area = { x: 290, y: 0, width: 2783, height: 1675 };
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
print(table.concat(SNAP_ZONES, ','))
for _, zone in ipairs(SNAP_ZONES) do
  local r = atmosSnap.rect(zone, { x = ${area.x}, y = ${area.y}, width = ${area.width}, height = ${area.height} })
  print(zone .. '=' .. r.x .. ',' .. r.y .. ',' .. r.width .. ',' .. r.height)
end
`;
  const file = path.join(path.dirname(harness), 'zones.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const [names, ...rects] = result.stdout.trim().split('\n');
  assert.deepEqual(names.split(','), [...SNAP_ZONES]);
  for (const line of rects) {
    const [zone, rect] = line.split('=');
    const [x, y, width, height] = rect.split(',').map(Number);
    assert.deepEqual({ x, y, width, height }, snapRect(zone, area), zone);
  }
});

test('the session\'s log names a window by its class, its control characters out (an app can\'t add lines of its own), never its title', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local logged = {}
atmosSnap.log = function(text) table.insert(logged, text) end
local cursor = { x = 0, y = 0 }
hl.get_cursor_pos = function() return cursor end
hl.get_active_window = function()
  return object({ address = '0xe1', class = 'evil\\n12:00:00 [snap] snapped to left: true\\r', title = 'a\\tb', floating = true, fullscreen = 0, at = { x = 1, y = 2 }, size = { x = 3, y = 4 } })
end
-- Pressed, and let go far from there with no drag seen: logged, with the window that has the keyboard.
atmosSnap.press()
cursor = { x = 100, y = 100 }
atmosSnap.release()
io.write(table.concat(logged, '\\0'))
`;
  const file = path.join(path.dirname(harness), 'named.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.split('\0');
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /[\r\n\t]/);
  assert.match(lines[0], /; evil 12:00:00 \[snap\] snapped to left: true  \(0xe1\) at 1,2 3x4$/);
  assert.doesNotMatch(lines[0], /a b/, 'never its title');
});

// The snipping tool's keys (atmosSnip): the pointer hidden in the bind, applied as a key comes up, Atmos told then.
test('the snip keys hide the pointer in the bind; a key coming up (or Hyprland\'s tick) and a frame later, Atmos is told the screen can be taken; once; the pointer back', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const luaString = text => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
local timers = {}
hl.timer = function(fn, opts) table.insert(timers, { fn = fn, timeout = opts.timeout, type = opts.type }); return {} end
local keyHide = false
hl.get_config = function(name) if name == 'cursor.hide_on_key_press' then return keyHide end end
dofile(arg[1])
local logged = {}
atmosSnip.log = function(text) table.insert(logged, text) end
local function bind(keys) for _, b in ipairs(recorded.binds) do if b.keys == keys then return b end end end
local function cursorSaid()
  local out = {}
  for _, c in ipairs(recorded.configs) do if c.cursor and (c.cursor.invisible ~= nil or c.cursor.hide_on_key_press ~= nil) then table.insert(out, 'invisible=' .. tostring(c.cursor.invisible) .. ' keyhide=' .. tostring(c.cursor.hide_on_key_press)) end end
  return table.concat(out, ';')
end
local function said() local out = {}; for _, e in ipairs(recorded.execs) do table.insert(out, (e:gsub('/usr/bin/atmos%-control ', ''))) end; return table.concat(out, ',') end
local function run(timeout) for i, t in ipairs(timers) do if t.timeout == timeout then table.remove(timers, i); t.fn(); return true end end return false end
local function reset() recorded.execs = {}; recorded.configs = {}; timers = {} end
-- Super+Shift+S, S comes up (S went down at 40, before the bind runs: Hyprland hands every key to Lua first).
reset()
recorded.events['input.keyboard.key'](39, 40, 1)
bind('SUPER + SHIFT + S').action()
print('hidden:' .. cursorSaid() .. ' told ' .. said())
recorded.events['input.keyboard.key'](39, 100, 0)
print('up:' .. said() .. ' timers ' .. #timers)
run(25)
print('frame later:' .. said())
print('log:' .. table.concat(logged, ' / '))
run(520)
print('tick after:' .. said())
recorded.configs = {}
assert(load(${luaString(built.cursorVisible(true))}))()
print('shown:' .. cursorSaid())
recorded.configs = {}
run(4000)
print('safety after shown:' .. cursorSaid())
-- Super+Shift+F held past the tick: told after it.
reset()
bind('SUPER + SHIFT + F').action()
run(520)
print('held:' .. said())
recorded.events['input.keyboard.key'](41, 900, 0)
run(25)
print('up after:' .. said())
-- Atmos never shows it: the safety does, and puts the key-hide back.
recorded.configs = {}
run(4000)
print('safety:' .. cursorSaid())
-- Print: a press (not a release) doesn't count.
reset()
bind('Print').action()
recorded.events['input.keyboard.key'](107, 1000, 1)
print('press:' .. said() .. ' timers ' .. #timers)
`;
  const file = path.join(path.dirname(harness), 'snip.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.hidden, 'invisible=true keyhide=true told ', 'hidden as the key goes down (and hide-on-key on, so it comes back on the first mouse move); nothing told yet');
  assert.equal(lines.up, ' timers 2', 'the key up: a frame\'s wait (and the tick\'s, already there)');
  assert.equal(lines['frame later'], 'snip-ready');
  assert.equal(lines.log, 'snip: pointer hidden in the bind; the key came up 60 ms after it went down, applied then; Atmos told (snip-ready)', 'in the session\'s log, for the timeline');
  assert.equal(lines['tick after'], 'snip-ready', 'told once');
  assert.equal(lines.shown, 'invisible=false keyhide=nil;invisible=nil keyhide=false', 'Atmos shows it (hypr.cjs cursorVisible): your hide-on-key setting back');
  assert.equal(lines['safety after shown'], '', 'the safety has nothing to do');
  assert.equal(lines.held, 'snip-screen-ready', 'held past Hyprland\'s tick: told after it');
  assert.equal(lines['up after'], 'snip-screen-ready', 'and not again');
  assert.equal(lines.safety, 'invisible=false keyhide=nil;invisible=nil keyhide=false', 'Atmos never said: shown again here after 4 s');
  assert.equal(lines.press, ' timers 1', 'a key going down doesn\'t count');
});

test('Backdrop Shadow: every window shadowless by rule, the shell\'s windows Atmos says by role set otherwise; taken as a window becomes one of Atmos\'s; an app\'s never touched', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local ruled, shadowOn = 'none', false
for _, rule in ipairs(recorded.rules or {}) do if rule.name == 'no-shadow-by-default' then ruled = rule.match.class .. ' ' .. tostring(rule.no_shadow) end end
for _, c in ipairs(recorded.configs or {}) do if c.decoration and c.decoration.shadow and c.decoration.shadow.enabled then shadowOn = true end end
print('config:' .. ruled .. ' ' .. tostring(shadowOn))
local said = {}
local app = object({ address = '0xb2', class = 'atmos', title = 'Music', floating = true, fullscreen = 0, workspace = { id = 1, name = '1' } })
local taskbar = object({ address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', floating = true, fullscreen = 0, workspace = { id = 1, name = '1' } })
local flyout = object({ address = '0xa3', class = 'atmos', title = 'Atmos Flyout', floating = true, fullscreen = 0, workspace = { id = 1, name = '1' } })
local firefox = object({ address = '0xb5', class = 'firefox', title = 'Firefox', floating = true, fullscreen = 0, workspace = { id = 1, name = '1' } })
local all = { app, taskbar, flyout, firefox }
hl.get_windows = function() return all end
hl.dispatch = function(d)
  local a, w = d.arg or {}, (d.arg or {}).window
  if d.dispatcher == 'window.set_prop' then table.insert(said, w.address .. ' ' .. a.prop .. '=' .. a.value) end
end
local function step(name, fn) said = {}; fn(); print(name .. ':' .. table.concat(said, '|')) end
step('registered', function() ${ownLua('0xa2', 'taskbar')}; ${ownLua('0xa3', 'flyout')} end)
step('on the taskbar', function() assert(load(${JSON.stringify(built.shadow(['taskbar']))}))() end)
local again = object({ address = '0xa4', class = 'atmos', title = 'Atmos Taskbar', floating = true, fullscreen = 0, workspace = { id = 1, name = '1' } })
table.insert(all, again)
step('a new taskbar window', function() ${ownLua('0xa4', 'taskbar')} end)
step('none', function() assert(load(${JSON.stringify(built.shadow([]))}))() end)
step('an app', function() assert(load(${JSON.stringify(built.shadow(['taskbar'], ['firefox']))}))() end)
local firefox2 = object({ address = '0xb6', class = 'firefox', title = 'Firefox', floating = true, fullscreen = 0, workspace = { id = 1, name = '1' } })
table.insert(all, firefox2)
step('its new window', function() atmosShadow.apply(firefox2) end)
step('the app unwired', function() assert(load(${JSON.stringify(built.shadow(['taskbar'], []))}))() end)
step('unwired, after', function() assert(load(${JSON.stringify(built.shadow(['taskbar'], []))}))() end)
step('every window', function() assert(load(${JSON.stringify(built.shadow(['taskbar', 'windows'], []))}))() end)
step('every window off', function() assert(load(${JSON.stringify(built.shadow(['taskbar'], []))}))() end)
-- 3 Nov 2026: Atmos restarted with every window on. Its launcher opens as any window would, and only then is known.
assert(load(${JSON.stringify(built.shadow(['taskbar', 'windows'], []))}))()
local launcher = object({ address = '0xa6', class = 'atmos', title = 'Atmos Command Bar', floating = true, fullscreen = 0, workspace = { id = 1, name = '1' } })
table.insert(all, launcher)
step('a shell window opening', function() atmosShadow.apply(launcher) end)
step('told it is the launcher', function() ${ownLua('0xa6', 'bar')} end)
step('and after', function() atmosShadow.apply(launcher) end)
`;
  const file = path.join(path.dirname(harness), 'shadow.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.config, '.* true true', 'every window ruled shadowless, Hyprland\'s shadow on for the windows set otherwise');
  assert.equal(lines.registered, '0xa2 no_shadow=1|0xa3 no_shadow=1', 'none until Atmos says');
  assert.equal(lines['on the taskbar'], '0xa2 no_shadow=0', 'the taskbar casts it; the flyout (the rest of the shell\'s windows never) and the app untouched');
  assert.equal(lines['a new taskbar window'], '0xa4 no_shadow=0', 'taken as it becomes the taskbar');
  assert.equal(lines.none, '0xa2 no_shadow=1|0xa4 no_shadow=1');
  assert.equal(lines['an app'], '0xa2 no_shadow=0|0xb5 no_shadow=0|0xa4 no_shadow=0', 'an app wired: its window casts it; Music (Atmos\'s panel window) untouched');
  assert.equal(lines['its new window'], '0xb6 no_shadow=0', 'a window it opens later takes it');
  assert.equal(lines['the app unwired'], '0xa2 no_shadow=0|0xb5 no_shadow=1|0xa4 no_shadow=0|0xb6 no_shadow=1', 'unwired: its windows put back, once');
  assert.equal(lines['unwired, after'], '0xa2 no_shadow=0|0xa4 no_shadow=0', 'then never touched again');
  // Every window (29 Oct): Atmos's panel window (Music) and apps' cast it; the shell's windows by their roles still.
  assert.equal(lines['every window'], '0xb2 no_shadow=0|0xa2 no_shadow=0|0xb5 no_shadow=0|0xa4 no_shadow=0|0xb6 no_shadow=0', 'every window that isn\'t one of the shell\'s');
  assert.equal(lines['every window off'], '0xb2 no_shadow=1|0xa2 no_shadow=0|0xb5 no_shadow=1|0xa4 no_shadow=0|0xb6 no_shadow=1', 'off: each put back');
  assert.equal(lines['a shell window opening'], '0xa6 no_shadow=0', 'not known yet: as any window');
  assert.equal(lines['told it is the launcher'], '0xa6 no_shadow=1', 'known: its shadow put back');
  assert.equal(lines['and after'], '', 'and left alone from then on');
  // As windows open (hl.on window.open), each is offered it.
  assert.match(fs.readFileSync(CONFIG, 'utf8'), /hl\.on\("window\.open", function\(window\)[\s\S]{0,400}?atmosShadow\.apply\(window\)/);
});

test('every window\'s corners: Atmos\'s (10 until it says); square maximised, snapped, tiled or fullscreen (Windows 11\'s way); Atmos\'s menus round, its other windows square; said once each, by value', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const { rules } = run('');
  const luaString = text => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local said = {}
local music = object({ address = '0xb2', class = 'atmos', title = 'Music', floating = true, fullscreen = 0, at = { x = 900, y = 500 }, size = { x = 1100, y = 700 }, workspace = { id = 1, name = '1' } })
local taskbar = object({ address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', floating = true, pinned = true, fullscreen = 0, at = { x = 0, y = 1674 }, size = { x = 3072, y = 54 }, workspace = { id = 1, name = '1' } })
local flyout = object({ address = '0xa3', class = 'atmos', title = 'Atmos Flyout', floating = true, pinned = true, fullscreen = 0, at = { x = 8, y = 5728 }, size = { x = 240, y = 120 }, workspace = { id = 1, name = '1' } })
local foot = object({ address = '0xc1', class = 'foot', title = 'foot', floating = true, fullscreen = 0, at = { x = 100, y = 100 }, size = { x = 800, y = 500 }, workspace = { id = 1, name = '1' } })
local all = { music, taskbar, flyout, foot }
hl.get_windows = function() return all end
${ownLua('0xa2', 'taskbar')}
${ownLua('0xa3', 'flyout')}
hl.get_active_window = function() return music end
hl.get_active_workspace = function() return object({ id = 1, has_fullscreen = false, fullscreen_mode = 0 }) end
hl.get_active_monitor = function() return object({ x = 0, y = 0, width = 3840, height = 2160, scale = 1.25 }) end
hl.dispatch = function(d)
  local a, w = d.arg or {}, (d.arg or {}).window
  if d.dispatcher == 'window.resize' then w.size = { x = a.x, y = a.y } elseif d.dispatcher == 'window.move' and not a.workspace then w.at = { x = a.x, y = a.y } end
  if d.dispatcher == 'window.set_prop' then table.insert(said, w.address .. ' ' .. a.prop .. '=' .. a.value) end
end
local function key(k) for _, b in ipairs(recorded.binds) do if b.keys == 'SUPER + ' .. k then b.action() end end end
local function step(name, fn) said = {}; fn(); atmosMax.tick(); atmosMax.tick(); print(name .. ':' .. table.concat(said, '|')) end
assert(load(${luaString(built.workArea({ x: 0, y: 0, width: 3072, height: 1674 }))}))()
step('first', function() end)
step('snapped', function() key('Left') end)
step('quarter', function() key('Up') end)
step('maximised', function() key('Up') end)
step('back', function() key('Down') end)
step('snapped again', function() key('Right') end)
step('resized off it', function() music.size = { x = 1000, y = 1674 } end)
step('told 16', function() assert(load(${luaString(built.corners(16))}))() end)
step('told 16 again', function() assert(load(${luaString(built.corners(16))}))() end)
step('tiled', function() foot.floating = false end)
step('fullscreen', function() foot.floating = true; foot.fullscreen = 2 end)
step('a window again', function() foot.fullscreen = 0 end)
step('square', function() assert(load(${luaString(built.corners(0))}))() end)
`;
  const file = path.join(path.dirname(harness), 'corners.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  // Said by value, never "unset": in Hyprland 0.56 a set_prop value replaces a rule's too, and "unset" then left
  // decoration.rounding, 0 (24 Oct: Finance's and the Terminal's windows square for good). 10 until Atmos says, as
  // Atmos's windows' rule has it as they open.
  assert.equal(rules['atmos-popups'].rounding, 10);
  assert.equal(lines.first, '0xb2 rounding=10|0xa2 rounding=0|0xa3 rounding=10|0xc1 rounding=10',
    'each once: an Atmos app and any other app round, the taskbar square, Atmos\'s flyout round (it draws its corners)');
  assert.equal(lines.snapped, '0xb2 rounding=0', 'snapped: square, once (two ticks)');
  assert.equal(lines.quarter, '', 'still snapped: nothing said');
  assert.equal(lines.maximised, '', 'maximised: still square');
  assert.equal(lines.back, '0xb2 rounding=10', 'back where it was: round again');
  assert.equal(lines['snapped again'], '0xb2 rounding=0');
  assert.equal(lines['resized off it'], '0xb2 rounding=10', 'resized at its edge: no longer snapped');
  assert.equal(lines['told 16'], '0xb2 rounding=16|0xa3 rounding=16|0xc1 rounding=16', 'Atmos says 16: every round window at once, the taskbar left square');
  assert.equal(lines['told 16 again'], '', 'the same again: nothing');
  assert.equal(lines.tiled, '0xc1 rounding=0', 'tiled: square, edge to edge with the others');
  assert.equal(lines.fullscreen, '', 'fullscreen: still square');
  assert.equal(lines['a window again'], '0xc1 rounding=16');
  assert.equal(lines.square, '0xb2 rounding=0|0xa3 rounding=0|0xc1 rounding=0', 'none: every window square');
});

// Any app chooses its class and title. One with class atmos titled "Atmos
// Taskbar" was pinned over everything, kept at the taskbar's place and spared by Super+Shift+Q. Lua knows
// Atmos's own windows only by the addresses Atmos says (atmosWindows); the same title from another app gets
// nothing of theirs.
test('an app posing as the taskbar (class atmos, its title), never said by Atmos: not kept or sent away, closed by Super+Shift+Q, maximised, snapped and minimised like any app, its edges its own; Atmos\'s own, said by address, as before', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local timers = {}
rawset(hl, 'timer', function(fn, options) table.insert(timers, fn); return {} end)
local said = {}
local monitor = object({ x = 0, y = 0, width = 3840, height = 2160, scale = 1.25 })
local desktop = object({ address = '0xa1', class = 'atmos', title = 'ATMOS', floating = true, fullscreen = 0, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1, name = '1' }, monitor = monitor })
local taskbar = object({ address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', floating = true, pinned = true, fullscreen = 0, at = { x = 0, y = 1674 }, size = { x = 3072, y = 54 }, workspace = { id = 1, name = '1' }, monitor = monitor })
local posing = object({ address = '0xe1', class = 'atmos', title = 'Atmos Taskbar', floating = true, fullscreen = 0, at = { x = 600, y = 400 }, size = { x = 1000, y = 600 }, workspace = { id = 1, name = '1' }, monitor = monitor })
local all = { desktop, taskbar, posing }
local active = posing
local cursor = { x = 1, y = 1 }
local ws = { id = 1, has_fullscreen = false, fullscreen_mode = 0 }
hl.get_windows = function() return all end
hl.get_active_window = function() return active end
hl.get_active_workspace = function() return object(ws) end
hl.get_active_monitor = function() return monitor end
hl.get_monitor_at_cursor = hl.get_active_monitor
hl.get_cursor_pos = function() return cursor end
hl.dsp.cursor = { move = function(arg) return { dispatcher = 'cursor.move', arg = arg } end }
hl.dispatch = function(d)
  local a = d.arg or {}
  local w = a.window
  if d.dispatcher == 'cursor.move' then return end
  if d.dispatcher == 'window.resize' then w.size = { x = a.x, y = a.y }
  elseif d.dispatcher == 'window.move' and a.workspace then w.workspace = { id = type(a.workspace) == 'number' and a.workspace or -98, name = tostring(a.workspace) }
  elseif d.dispatcher == 'window.move' then w.at = { x = a.x, y = a.y }
  elseif d.dispatcher == 'window.fullscreen' then w.fullscreen = a.action == 'set' and (a.mode == 'maximized' and 1 or 2) or 0 end
  table.insert(said, d.dispatcher .. ' ' .. (w and w.address or '') .. (a.workspace and (' ' .. tostring(a.workspace)) or (a.x and (' ' .. a.x .. ',' .. a.y) or (a.prop and (' ' .. a.prop .. '=' .. tostring(a.value)) or ''))))
end
local function step(name, fn) said = {}; fn(); print(name .. ':' .. table.concat(said, '|')) end
local function key(keys) for _, b in ipairs(recorded.binds) do if b.keys == keys and not b.options.release then b.action() return end end error('no bind ' .. keys) end
local run = function(text) assert(load(text))() end
recorded.events['hyprland.start']()
local tick = timers[1]
-- Atmos says which are its own, by address, once it knows them by its pid; and keeps the taskbar where it put it.
${ownLua('0xa1', 'desktop')}
${ownLua('0xa2', 'taskbar')}
atmosShell.keep(taskbar, 0, 1674, 3072, 54)
run(${JSON.stringify(built.workArea({ x: 0, y: 0, width: 3072, height: 1674 }))})
-- The edge guard: the pointer just above the app's top edge, then near the taskbar's, then over the app.
local function edges(x, y)
  cursor = { x = x, y = y }
  local before = #recorded.configs
  atmosShell.edgeGuard()
  local out = '-'
  for i = before + 1, #recorded.configs do out = tostring(recorded.configs[i].general.resize_on_border) end
  return out
end
print('edges:' .. edges(1000, 395) .. ',' .. edges(1000, 1650) .. ',' .. edges(1000, 900))
step('opens', function() recorded.events['window.open']() end)
print('kept:' .. tostring(atmosShell.kept['0xe1']))
step('first tick', function() tick() end)
step('dragged, a tick', function() posing.at = { x = 300, y = 300 }; tick() end)
step('taskbar dragged, a tick', function() taskbar.at = { x = 400, y = 1300 }; taskbar.size = { x = 3400, y = 428 }; tick() end)
step('game', function() ws.has_fullscreen = true; ws.fullscreen_mode = 2; recorded.events['workspace.active']() end)
step('game over, a tick', function() ws.has_fullscreen = false; ws.fullscreen_mode = 0; tick() end)
step('close desktop', function() active = desktop; key('SUPER + SHIFT + Q') end)
step('close taskbar', function() active = taskbar; key('SUPER + SHIFT + Q') end)
step('close posing', function() active = posing; key('SUPER + SHIFT + Q') end)
step('taskbar asks to be maximised', function() taskbar.fullscreen = 1; recorded.events['window.fullscreen'](taskbar); atmosMax.tick(); taskbar.fullscreen = 0 end)
step('posing asks to be maximised', function() posing.fullscreen = 1; recorded.events['window.fullscreen'](posing); atmosMax.tick() end)
step('snap desktop', function() active = desktop; key('SUPER + Left') end)
atmosSnap.snapped[posing.address] = nil
step('snap posing', function() active = posing; key('SUPER + Left') end)
step('super d', function() active = posing; key('SUPER + D') end)
-- Closed, Atmos's taskbar is forgotten: Hyprland can give its address to the next window.
recorded.events['window.close'](taskbar)
local next = object({ address = '0xa2', class = 'foot', title = 'foot', floating = true, fullscreen = 0, at = { x = 10, y = 10 }, size = { x = 400, y = 300 }, workspace = { id = 1, name = '1' }, monitor = monitor })
all = { desktop, next }
step('its address, another window', function() active = next; key('SUPER + SHIFT + Q') end)
`;
  const file = path.join(path.dirname(harness), 'posing.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.edges, '-,false,true', 'at the app\'s edge, resizing stays on (its edges are its own); off near the taskbar Atmos said, on again over the app');
  assert.equal(lines.opens, 'window.move 0xe1 0,1128', 'as it opens, by its title (Atmos can\'t have said yet): moved along the bottom, under the pinned taskbar…');
  assert.equal(lines.kept, 'nil', '…and nothing kept');
  assert.equal(lines['first tick'], 'window.set_prop 0xa1 rounding=0|window.set_prop 0xa2 rounding=0|window.set_prop 0xe1 rounding=10',
    'every window\'s corners, once: Atmos\'s desktop and taskbar square, the app round as any app (27 Oct)');
  assert.equal(lines['dragged, a tick'], '', 'the keeper leaves it where it\'s moved');
  assert.equal(lines['taskbar dragged, a tick'], 'window.resize 0xa2 3072,54|window.move 0xa2 0,1674', 'Atmos\'s taskbar is put back');
  assert.equal(lines.game, 'window.move 0xa2 0,5728', 'a fullscreen game: Atmos\'s taskbar away at once, the app left be');
  assert.equal(lines['game over, a tick'], 'window.resize 0xa2 3072,54|window.move 0xa2 0,1674', 'and back; the app never sent away to come back kept');
  assert.equal(lines['close desktop'], '', 'Super+Shift+Q never closes Atmos\'s own window…');
  assert.equal(lines['close taskbar'], '', '…nor the taskbar Atmos said is its own…');
  assert.equal(lines['close posing'], 'window.close 0xe1', '…but closes an app titled as it');
  assert.equal(lines['taskbar asks to be maximised'], '', 'Atmos\'s own: Atmos places it');
  assert.match(lines['posing asks to be maximised'], /^window\.fullscreen 0xe1\|window\.resize 0xe1 3072,1674\|window\.move 0xe1 0,0\|/, 'the app: maximised Atmos\'s way, as any app');
  assert.doesNotMatch(lines['snap desktop'], /0xa1/, 'Atmos\'s desktop window isn\'t snapped (6 Dec: the app used last is, instead)');
  assert.match(lines['snap posing'], /^window\.resize 0xe1 1536,1674\|window\.move 0xe1 0,0\|/, 'the app is');
  assert.equal(lines['super d'], 'window.move 0xe1 special:atmos-minimised|focus 0xa1', 'Super+D: the app minimised, Atmos\'s own left (the desktop given the keyboard)');
  assert.equal(lines['its address, another window'], 'window.close 0xa2', 'a window given a closed one\'s address is no one\'s');
});

// Atmos's title bar on apps' windows (drawn by the compositor: compositor/hyprland/src/atmos), with a stand-in for
// its Lua side: hl.atmos says which windows have a bar (38 points above them), and hears their state.
test('Atmos\'s bars: maximised and snapped with the bar inside the work area; round as Atmos\'s own, square maximised or snapped, the compositor told; the buttons minimise, maximise, close; never Atmos\'s own; kept on the screen; none on Steam or games; the taskbar\'s and the sidebar\'s glass one', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const luaString = text => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
local heights, told, glassed, glassTakes = { ['0xf1'] = 38, ['0xf2'] = 38, ['0xb3'] = 38 }, {}, {}, true
hl.atmos.height = function(address) return heights[address] or 0 end
hl.atmos.state = function(address, state) table.insert(told, address .. '=' .. state) end
hl.atmos.glass = function(...) table.insert(glassed, '[' .. table.concat({ ... }, ' ') .. ']'); return glassTakes end
dofile(arg[1])
local said = {}
local kate = { address = '0xf1', class = 'org.kde.kate', title = 'Kate', floating = true, fullscreen = 0, at = { x = 200, y = 300 }, size = { x = 800, y = 600 }, workspace = { id = 1, name = '1' } }
local mpv = { address = '0xf2', class = 'mpv', title = 'mpv', floating = true, fullscreen = 0, at = { x = 50, y = 10 }, size = { x = 640, y = 360 }, workspace = { id = 1, name = '1' } }
local music = { address = '0xb3', class = 'atmos', title = 'Music', floating = true, fullscreen = 0, at = { x = 900, y = 500 }, size = { x = 1100, y = 700 }, workspace = { id = 1, name = '1' } }
local desktop = { address = '0xa1', class = 'atmos', title = 'ATMOS', floating = true, fullscreen = 0, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1, name = '1' } }
local all = { kate, mpv, music, desktop }
hl.get_windows = function() return all end
hl.get_active_window = function() return kate end
hl.get_active_workspace = function() return { id = 1, has_fullscreen = false, fullscreen_mode = 0 } end
hl.get_active_monitor = function() return { x = 0, y = 0, width = 3840, height = 2160, scale = 1.25 } end
hl.dispatch = function(d)
  local a = d.arg or {}
  local w = a.window
  if d.dispatcher == 'window.resize' then w.size = { x = a.x, y = a.y } elseif d.dispatcher == 'window.move' and not a.workspace then w.at = { x = a.x, y = a.y } end
  local detail = a.prop and (a.prop .. '=' .. tostring(a.value)) or a.workspace and ('to ' .. tostring(a.workspace)) or a.mode and (a.mode .. ',' .. tostring(a.action)) or (a.x and (a.x .. ',' .. a.y)) or ''
  table.insert(said, d.dispatcher .. ' ' .. (w and w.address or '') .. ' ' .. detail)
end
local function key(k) for _, b in ipairs(recorded.binds) do if b.keys == 'SUPER + ' .. k then b.action() end end end
local function step(name, fn) said = {}; told = {}; fn(); print(name .. ':' .. table.concat(said, '|') .. ' told:' .. table.concat(told, '|')) end
local run = function(text) assert(load(text))() end
local rules = {}
for _, r in ipairs(recorded.rules or {}) do if r['atmos_bars:no_bar'] ~= nil then table.insert(rules, r.name .. '=' .. r.match.class .. '/' .. tostring(r['atmos_bars:no_bar'])) end end
table.sort(rules)
print('rules:' .. table.concat(rules, '|'))
run(${luaString(built.workArea({ x: 0, y: 0, width: 3072, height: 1674 }))})
step('first tick', function() atmosMax.tick() end)
step('quiet', function() atmosMax.tick() end)
step('maximise', function() atmosBars.act('0xf1', 'maximise'); atmosMax.tick() end)
step('back', function() atmosBars.act('0xf1', 'maximise'); atmosMax.tick() end)
step('snapped', function() key('Left'); atmosMax.tick() end)
step('unsnapped', function() key('Right'); atmosMax.tick() end)
step('minimise', function() atmosBars.act('0xf1', 'minimise') end)
step('fullscreen', function() atmosBars.act('0xf1', 'fullscreen') end)
step('close', function() atmosBars.act('0xf1', 'close') end)
step('not a word', function() atmosBars.act('0xf1', 'explode') end)
step('atmos own', function() atmosBars.act('0xa1', 'close'); atmosBars.act('0xb3', 'minimise') end)
step('gone', function() atmosBars.act('0xdead', 'close') end)
step('shown above the top', function() atmosBars.shown('0xf2') end)
step('shown on the screen', function() atmosBars.shown('0xf2') end)
-- The glass: which windows are the taskbar and the sidebar, by Atmos's word, told once a change.
local function glassStep(name, fn) glassed = {}; fn(); print(name .. ':' .. table.concat(glassed, '|')) end
glassStep('glass none', function() atmosShell.tick() end)
glassTakes = false
glassStep('glass not mapped yet', function()
  atmosWindows['0xa1'] = 'desktop'; atmosWindows['0xa3'] = 'sidebar'; atmosWindows['0xa2'] = 'taskbar'; atmosWindows['0xa4'] = 'flyout'
  atmosShell.tick()
end)
glassTakes = true
glassStep('glass mapped', function() atmosShell.tick() end)
glassStep('glass quiet', function() atmosShell.tick(); atmosShell.tick() end)
glassStep('glass sidebar gone', function() atmosWindows['0xa3'] = nil; atmosShell.tick() end)
`;
  const file = path.join(path.dirname(harness), 'bars.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.rules, 'atmos-bars-none-steam=^([Ss]team)$/true|games-no-bar=^(steam_app_.*)$/true', 'no bar on Steam or its games, from the first reading');
  assert.equal(lines['first tick'], 'window.set_prop 0xf1 rounding=10|window.set_prop 0xf2 rounding=10|window.set_prop 0xb3 rounding=10|window.set_prop 0xa1 rounding=10 told:0xf1=window|0xf2=window',
    'every window round, said once (27 Oct: Atmos\'s Music, and the desktop here, not said to be Atmos\'s); the compositor told of the apps with a bar');
  assert.equal(lines.quiet, ' told:', 'nothing changed: nothing said');
  assert.equal(lines.maximise, 'window.resize 0xf1 3072,1636|window.move 0xf1 0,38|window.alter_zorder 0xf1 top,nil|window.set_prop 0xf1 rounding=0 told:0xf1=maximised',
    'the work area with the bar in it: the window under its bar; square; no edge');
  assert.equal(lines.back, 'window.resize 0xf1 800,600|window.move 0xf1 200,300|window.set_prop 0xf1 rounding=10 told:0xf1=window', 'back exactly where it was, round again');
  assert.equal(lines.snapped, 'window.resize 0xf1 1536,1636|window.move 0xf1 0,38|window.alter_zorder 0xf1 top,nil|window.set_prop 0xf1 rounding=0 told:0xf1=snapped', 'the left half, bar and all; square');
  assert.equal(lines.unsnapped, 'window.resize 0xf1 800,600|window.move 0xf1 200,300|window.set_prop 0xf1 rounding=10 told:0xf1=window');
  assert.equal(lines.minimise, 'window.move 0xf1 to special:atmos-minimised|focus 0xf2  told:', 'minimised as the taskbar does it, the keyboard to the app window under it');
  assert.equal(lines.fullscreen, 'window.fullscreen 0xf1 fullscreen,toggle told:', 'Ctrl+click maximise: full screen');
  assert.equal(lines.close, 'window.close 0xf1  told:');
  assert.equal(lines['not a word'], ' told:');
  assert.equal(lines['atmos own'], ' told:', 'Atmos\'s own windows are never the bars\' to close or minimise');
  assert.equal(lines.gone, ' told:');
  assert.equal(lines['shown above the top'], 'window.move 0xf2 50,38 told:', 'a bar that would be above the screen: the window moved down under it');
  assert.equal(lines['shown on the screen'], ' told:');
  assert.equal(lines['glass none'], '[]', 'none yet: the compositor told so, once');
  assert.equal(lines['glass not mapped yet'], '[0xa2 0xa3]', 'the taskbar and the sidebar only, by Atmos\'s word');
  assert.equal(lines['glass mapped'], '[0xa2 0xa3]', 'said again until the compositor has them both');
  assert.equal(lines['glass quiet'], '', 'nothing changed: nothing said');
  assert.equal(lines['glass sidebar gone'], '[0xa2]');
});

// The shell's timers on the compositor's thread (atmosShell.tick every 50 ms,
// atmosShell.fast every 20 ms): one read of the windows a tick, the edge guard
// rested with the pointer, nothing at all while the screen is locked.
test('the shell\'s timers: one read of the windows a tick; the edge guard only as the pointer moves, a button is down, or every 12th time; nothing while locked', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local reads, cursorReads = 0, 0
local windows = {
  { address = '0xa1', class = 'atmos', title = 'ATMOS', at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1 } },
  { address = '0xb2', class = 'foot', title = 'foot', at = { x = 200, y = 200 }, size = { x = 800, y = 600 }, workspace = { id = 1 }, floating = true },
}
hl.get_windows = function() reads = reads + 1 return windows end
local cursor = { x = 500, y = 500 }
hl.get_cursor_pos = function() cursorReads = cursorReads + 1 return cursor end
hl.get_active_workspace = function() return object({ id = 1 }) end
hl.dsp.cursor = { move = function(arg) return { dispatcher = 'cursor.move', arg = arg } end }
${ownLua('0xa1', 'desktop')}
reads = 0
atmosShell.tick()
print('reads a tick:' .. reads)
reads = 0
local guards = 0
local guard = atmosShell.edgeGuard
atmosShell.edgeGuard = function(pos) guards = guards + 1 return guard(pos) end
for _ = 1, 24 do atmosShell.fast() end
print('guards resting:' .. guards)
guards = 0
for i = 1, 5 do cursor = { x = 500 + i, y = 500 } atmosShell.fast() end
print('guards moving:' .. guards)
guards = 0
atmosSnap.pressed = true
for _ = 1, 3 do atmosShell.fast() end
atmosSnap.pressed = false
print('guards pressed:' .. guards)
assert(load(${JSON.stringify(hyprLua.shellPaused(true))}))()
reads, cursorReads, guards = 0, 0, 0
for _ = 1, 30 do atmosShell.fast() end
for _ = 1, 10 do atmosShell.tick() end
print('locked:' .. reads .. ',' .. cursorReads .. ',' .. guards)
assert(load(${JSON.stringify(hyprLua.shellPaused(false))}))()
atmosShell.fast()
atmosShell.tick()
print('unlocked:' .. guards .. ',' .. reads)
`;
  const file = path.join(path.dirname(harness), 'timers.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines['reads a tick'], '1', 'the keeper, maximising, square corners and the effects\' place: one hl.get_windows()');
  assert.equal(lines['guards resting'], '2', 'the pointer resting: once at the start, then every 12th time');
  assert.equal(lines['guards moving'], '5', 'every time the pointer moves');
  assert.equal(lines['guards pressed'], '3', 'every time while a button is down (a drag)');
  assert.equal(lines.locked, '0,0,0', 'nothing read or guarded while locked');
  assert.equal(lines.unlocked, '1,2', 'going again as soon as it unlocks (the guard\'s read and the tick\'s)');
});

test('Alt+Tab, the workspaces, the Super tap and the snap preview tell Atmos through the compositor (hl.atmos.tell), else atmos-control', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local told = {}
local answer = true
hl.atmos.tell = function(word) table.insert(told, word) return answer end
local before = #recorded.execs
atmosSwitcher.step('next')()
atmosWorkspaces()
atmosTell('snap-preview-left')
print('compositor:' .. table.concat(told, ' ') .. '|' .. (#recorded.execs - before))
-- Super+V and the media keys (18 Nov: atmos-control each press until then), the media keys on the lock screen too.
local function bound(keys) for _, b in ipairs(recorded.binds) do if b.keys == keys then return b end end end
told = {}
local locked = {}
for _, keys in ipairs({ 'SUPER + V', 'XF86AudioPlay', 'XF86AudioPause', 'XF86AudioNext', 'XF86AudioPrev' }) do
  local b = bound(keys)
  b.action()
  if b.options.locked then table.insert(locked, keys) end
end
print('keys:' .. table.concat(told, ' ') .. '|' .. (#recorded.execs - before) .. '|' .. table.concat(locked, ' '))
answer = false
bound('SUPER + V').action()
print('keys refused:' .. tostring(recorded.execs[#recorded.execs]))
atmosSwitcher.released()
print('refused:' .. tostring(recorded.execs[#recorded.execs]))
hl.atmos.tell = function() error('the pipe') end
atmosWorkspaces()
print('failed:' .. tostring(recorded.execs[#recorded.execs]))
`;
  const file = path.join(path.dirname(harness), 'tell.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.compositor, 'switcher-next workspaces snap-preview-left|0', 'through the compositor: no process started');
  assert.equal(lines.keys, 'clipboard play-pause play-pause next previous|0|XF86AudioPlay XF86AudioPause XF86AudioNext XF86AudioPrev',
    'Super+V and the media keys through it too, the media keys still on the lock screen');
  assert.equal(lines['keys refused'], '/usr/bin/atmos-control clipboard', 'refused: atmos-control, as before');
  assert.equal(lines.refused, '/usr/bin/atmos-control switcher-commit', 'the compositor couldn\'t write it: atmos-control');
  assert.equal(lines.failed, '/usr/bin/atmos-control workspaces', 'an error in it: atmos-control');
});

test('Alt+Tab\'s keys go off with Atmos: its switcher or desktop window closing lets Esc, Enter and the arrows go back to the apps', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local windows = { { address = '0xd1' }, { address = '0xd2' }, { address = '0xf9' } }
hl.get_windows = function() return windows end
${ownLua('0xd1', 'switcher')}
${ownLua('0xd2', 'desktop')}
local function esc() for _, b in ipairs(recorded.binds) do if b.keys == 'Escape' then return b.enabled end end end
atmosSwitcher.keys(true, true)
recorded.events['window.close'](object({ address = '0xf9' }))
print('an app closed:' .. tostring(esc()))
recorded.events['window.close'](object({ address = '0xd1' }))
print('switcher closed:' .. tostring(esc()) .. ',' .. tostring(atmosSwitcher.active))
atmosSwitcher.keys(true, false)
recorded.events['window.close'](object({ address = '0xd2' }))
print('desktop closed:' .. tostring(esc()))
`;
  const file = path.join(path.dirname(harness), 'switcher-gone.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines['an app closed'], 'true', 'still open: an app\'s window is no reason');
  assert.equal(lines['switcher closed'], 'false,false');
  assert.equal(lines['desktop closed'], 'false');
});

test('Super and a right-click (27 Oct): the window drawn there said to Atmos with the point, never the inspector\'s own; marked by a border while inspected, put back after', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local said = {}
local desktop = object({ address = '0xa1', class = 'atmos', title = 'ATMOS', floating = true, fullscreen = 0, at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1, name = '1' }, focus_history_id = 4 })
local taskbar = object({ address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', floating = true, pinned = true, fullscreen = 0, at = { x = 0, y = 1674 }, size = { x = 3072, y = 54 }, workspace = { id = 1, name = '1' }, focus_history_id = 3 })
local inspector = object({ address = '0xa5', class = 'atmos', title = 'Atmos Inspector', floating = true, pinned = true, fullscreen = 0, at = { x = 450, y = 320 }, size = { x = 320, y = 240 }, workspace = { id = 1, name = '1' }, focus_history_id = 0 })
local foot = object({ address = '0xb1', class = 'foot', title = 'foot', floating = true, fullscreen = 0, at = { x = 400, y = 300 }, size = { x = 1000, y = 600 }, workspace = { id = 1, name = '1' }, focus_history_id = 2 })
local music = object({ address = '0xb2', class = 'atmos', title = 'Music', floating = true, fullscreen = 0, at = { x = 900, y = 500 }, size = { x = 1100, y = 700 }, workspace = { id = 1, name = '1' }, focus_history_id = 1 })
local game = object({ address = '0xd1', class = 'mygame', title = 'My Game', floating = true, fullscreen = 0, at = { x = 10, y = 10 }, size = { x = 300, y = 200 }, workspace = { id = 3, name = '3' }, focus_history_id = 5 })
local all = { desktop, taskbar, inspector, foot, music, game }
local cursor = { x = 0, y = 0 }
hl.get_windows = function() return all end
${ownLua('0xa1', 'desktop')}
${ownLua('0xa2', 'taskbar')}
${ownLua('0xa5', 'inspector')}
hl.get_cursor_pos = function() return cursor end
hl.get_active_workspace = function() return object({ id = 1 }) end
hl.dispatch = function(d)
  local a = d.arg or {}
  if d.dispatcher == 'window.set_prop' then table.insert(said, a.window.address .. ' ' .. a.prop .. '=' .. a.value) end
end
local click
for _, b in ipairs(recorded.binds) do if b.keys == 'SUPER + mouse:273' then click = b end end
print('bind:' .. tostring(click ~= nil))
local function at(name, x, y)
  cursor = { x = x, y = y }
  local execs = #recorded.execs
  click.action()
  local words = {}
  for i = execs + 1, #recorded.execs do table.insert(words, (recorded.execs[i]:gsub('/usr/bin/atmos%-control ', ''))) end
  print(name .. ':' .. table.concat(words, ','))
end
at('a window', 1300, 350)
at('the one on top', 1200, 700)
at('the taskbar over it', 1000, 1700)
at('the desktop', 2800, 100)
at('under the inspector', 500.4, 400.6)
at('another workspace\\'s', 20, 20)
local function step(name, fn) said = {}; fn(); print(name .. ':' .. table.concat(said, '|')) end
step('marked', function() assert(load(${JSON.stringify(built.inspectMark('0xb1'))}))() end)
step('another', function() assert(load(${JSON.stringify(built.inspectMark('0xb2'))}))() end)
step('cleared', function() assert(load(${JSON.stringify(built.inspectClear())}))() end)
step('again', function() assert(load(${JSON.stringify(built.inspectClear())}))() end)
`;
  const file = path.join(path.dirname(harness), 'inspect.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.bind, 'true');
  assert.equal(lines['a window'], 'inspect-0xb1-1300-350', 'foot, with where');
  assert.equal(lines['the one on top'], 'inspect-0xb2-1200-700', 'Music: it had the keyboard after foot');
  assert.equal(lines['the taskbar over it'], 'inspect-0xa2-1000-1700', 'pinned: drawn over the rest');
  assert.equal(lines['the desktop'], 'inspect-0xa1-2800-100', 'nothing else there: the background');
  assert.equal(lines['under the inspector'], 'inspect-0xb1-500-401', 'never the inspector itself: what\'s under it, the point rounded');
  assert.equal(lines['another workspace\'s'], 'inspect-0xa1-20-20', 'a window on a workspace not shown isn\'t there');
  const mark = address => ['border_size=2', 'active_border_color=rgba(ffffffd9)', 'inactive_border_color=rgba(ffffffd9)'].map(prop => `${address} ${prop}`).join('|');
  const unset = address => ['border_size', 'active_border_color', 'inactive_border_color'].map(prop => `${address} ${prop}=unset`).join('|');
  assert.equal(lines.marked, mark('0xb1'));
  assert.equal(lines.another, `${unset('0xb1')}|${mark('0xb2')}`, 'one marked at a time');
  assert.equal(lines.cleared, unset('0xb2'), 'Hyprland\'s own values back');
  assert.equal(lines.again, '', 'nothing marked: nothing to do');
});

// Atmos's own windows on whole pixels (atmosGrid): at 1.25 only every 4th
// point starts a pixel, and a page placed between them lost its edge's last
// row (29 October, Finance at y 303, 1310 tall).
test('Atmos\'s pages put on whole pixels once still with the button up, place and size, on their own monitor; apps, the shell, maximised windows and one held by a drag left be; a place put back off them isn\'t fought', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local said = {}
local screen = object({ x = 0, y = 0, width = 3840, height = 2160, scale = 1.25 })
local side = object({ x = 3072, y = 0, width = 2400, height = 1600, scale = 1.5 })
local function window(fields) fields.floating = fields.floating ~= false; fields.fullscreen = fields.fullscreen or 0; fields.workspace = fields.workspace or { id = 1, name = '1' }; fields.monitor = fields.monitor or screen; return fields end
local finance = window({ address = '0xb1', class = 'atmos', title = 'Finance', at = { x = 756, y = 303 }, size = { x = 2072, y = 1310 } })
local foot = window({ address = '0xb2', class = 'foot', title = 'foot', at = { x = 101, y = 303 }, size = { x = 801, y = 601 } })
local taskbar = window({ address = '0xa2', class = 'atmos', title = 'Atmos Taskbar', at = { x = 0, y = 1674 }, size = { x = 3072, y = 54 } })
local flyout = window({ address = '0xa3', class = 'atmos', title = 'Atmos Flyout', at = { x = 2501, y = 1301 }, size = { x = 361, y = 373 } })
local music = window({ address = '0xb4', class = 'atmos', title = 'Music', at = { x = 3073, y = 101 }, size = { x = 801, y = 601 }, monitor = side })
local settings = window({ address = '0xb5', class = 'atmos', title = 'Settings', at = { x = 301, y = 201 }, size = { x = 1001, y = 701 } })
local minimised = window({ address = '0xb6', class = 'atmos', title = 'Files', at = { x = 301, y = 201 }, size = { x = 1001, y = 701 }, workspace = { id = -98, name = 'special:atmos-minimised' } })
local all = { finance, foot, taskbar, flyout, music, settings, minimised }
hl.get_windows = function() return all end
hl.get_active_window = function() return nil end
hl.get_active_monitor = function() return screen end
${ownLua('0xa2', 'taskbar')}
hl.dispatch = function(d)
  local a = d.arg or {}
  local w = a.window
  if d.dispatcher == 'window.resize' then w.size = { x = a.x, y = a.y } elseif d.dispatcher == 'window.move' then w.at = { x = a.x, y = a.y } end
  if w and (d.dispatcher == 'window.resize' or d.dispatcher == 'window.move') then table.insert(said, d.dispatcher .. ' ' .. w.address .. ' ' .. tostring(a.x) .. ',' .. tostring(a.y)) end
end
local function step(name, fn) said = {}; fn(); print(name .. ':' .. table.concat(said, '|')) end
local run = function(text) assert(load(text))() end
run(${JSON.stringify(built.workArea({ x: 0, y: 0, width: 3072, height: 1674 }))})
run(${JSON.stringify(built.maximiseWindow('0xb5'))})
print('steps:' .. table.concat({ atmosGrid.step(1), atmosGrid.step(1.25), atmosGrid.step(1.5), atmosGrid.step(1.75), atmosGrid.step(2), atmosGrid.step(1.333333), atmosGrid.step(1.2) }, ','))
settings.at, settings.size = { x = 1, y = 1 }, { x = 3071, y = 1673 }
step('first sight', function() atmosGrid.tick() end)
step('still', function() atmosGrid.tick() end)
step('on them', function() atmosGrid.tick(); atmosGrid.tick() end)
step('held', function() atmosSnap.pressed = true; finance.at = { x = 757.6, y = 401.2 }; atmosGrid.tick(); atmosGrid.tick() end)
step('let go', function() atmosSnap.pressed = false; atmosGrid.tick() end)
step('resized', function() finance.size = { x = 2000.8, y = 1201 }; atmosGrid.tick(); atmosGrid.tick() end)
step('put back', function() finance.at = { x = 757, y = 401 }; atmosGrid.tick(); atmosGrid.tick() end)
step('again', function() finance.at = { x = 757, y = 401 }; atmosGrid.tick(); atmosGrid.tick() end)
step('in the tick', function() finance.at = { x = 3, y = 3 }; atmosShell.tick(); atmosShell.tick() end)
`;
  const file = path.join(path.dirname(harness), 'grid.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.steps, '1,4,2,4,1,3,5', 'the points that make whole pixels at 1, 1.25, 1.5, 1.75, 2, 4/3, 1.2');
  assert.equal(lines['first sight'], '', 'seen once: not yet still');
  assert.equal(lines.still, 'window.resize 0xb1 2072,1312|window.move 0xb1 756,304|window.resize 0xb4 802,602|window.move 0xb4 3074,102',
    'Finance at 1.25 to 4s; Music on the 1.5 monitor to 2s from its origin; foot, the taskbar, an unsaid flyout, maximised Settings and a minimised page left be');
  assert.equal(lines['on them'], '', 'on whole pixels: nothing more');
  assert.equal(lines.held, '', 'never under a drag');
  assert.equal(lines['let go'], 'window.move 0xb1 756,400', 'let go: to the nearest');
  assert.equal(lines.resized, 'window.resize 0xb1 2000,1200|window.move 0xb1 756,400', 'resized: the size, then its place again');
  assert.equal(lines['put back'], 'window.move 0xb1 756,400');
  assert.equal(lines.again, '', 'put back at the same place again: left there');
  assert.equal(lines['in the tick'], 'window.move 0xb1 4,4', 'part of the 50 ms tick');
});

test('the desktop under every workspace (4 Dec): it moves to the one shown and under its apps; never to the games\' or a hidden one', options, () => {
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
local desktop = { address = '0xa1', class = 'atmos', title = 'ATMOS', workspace = { id = 1, name = '1' } }
local app = { address = '0xb2', class = 'foot', title = 'foot', workspace = { id = 1, name = '1' } }
local workspace = { id = 1, name = '1' }
local said = {}
hl.get_windows = function() return { desktop, app } end
${ownLua('0xa1', 'desktop')}
-- As the compositor gives it: userdata, not a table (4 Dec: a table check let nothing through live).
hl.get_active_workspace = function()
  local proxy = io.tmpfile()
  debug.setmetatable(proxy, { __index = workspace })
  return proxy
end
hl.dispatch = function(d)
  local a = d.arg or {}
  if d.dispatcher == 'window.move' and a.workspace then
    table.insert(said, 'move ' .. a.window.address .. ' ' .. a.workspace .. ' ' .. tostring(a.follow))
    a.window.workspace = { id = a.workspace, name = tostring(a.workspace) }
  elseif d.dispatcher == 'window.alter_zorder' then
    table.insert(said, a.mode .. ' ' .. a.window.address)
  end
end
local function step(label, id, name)
  workspace = { id = id, name = name or tostring(id) }
  said = {}
  atmosDesktopFollows()
  print(label .. ':' .. table.concat(said, ' | '))
end
step('same', 1)
step('to 2', 2)
step('games', 3)
step('back to 1', 1)
step('special', -98, 'special:atmos-minimised')
desktop.workspace = { id = -98, name = 'special:atmos-minimised' }
step('desktop minimised', 2)
`;
  const file = path.join(path.dirname(harness), 'follows.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.same, '', 'already there: nothing');
  assert.equal(lines['to 2'], 'move 0xa1 2 false | bottom 0xa1', 'moved, the view staying, under the apps; no app moved');
  assert.equal(lines.games, '', 'the games\' workspace: left where it was');
  assert.equal(lines['back to 1'], 'move 0xa1 1 false | bottom 0xa1');
  assert.equal(lines.special, '', 'a hidden workspace: nothing');
  assert.equal(lines['desktop minimised'], '', 'put away by Show desktop\'s minimise: Atmos brings it back');
});

// 5 Dec (a tester on 2.0.7): Super+Down minimised the window and left the keyboard with Atmos's desktop window, so
// Super and the arrows did nothing until Alt+Tab twice; and a terminal that sized itself to whole cells after a snap
// was no longer seen as snapped.
test('Super+Down to minimised: the keyboard to the app used last on that workspace (not Atmos\'s own, a minimised one or another workspace\'s); a window a little off its zone still snapped', options, () => {
  const { lua: built } = require('../core/js/core/hypr.cjs');
  const luaString = text => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const script = `${HARNESS.slice(0, HARNESS.indexOf('dofile(arg[1])'))}
dofile(arg[1])
atmosSnap.log = function() end
local said = {}
local function win(fields) fields.floating = true; fields.fullscreen = 0; return object(fields) end
local foot = win({ address = '0xb1', class = 'foot', at = { x = 400, y = 300 }, size = { x = 1000, y = 600 }, workspace = { id = 1, name = '1' }, focus_history_id = 0 })
local desktop = win({ address = '0xa1', class = 'atmos', title = 'ATMOS', at = { x = 0, y = 0 }, size = { x = 3072, y = 1728 }, workspace = { id = 1, name = '1' }, focus_history_id = 1 })
local older = win({ address = '0xb2', class = 'kate', at = { x = 10, y = 10 }, size = { x = 800, y = 600 }, workspace = { id = 1, name = '1' }, focus_history_id = 4 })
local newer = win({ address = '0xb3', class = 'mpv', at = { x = 20, y = 20 }, size = { x = 800, y = 600 }, workspace = { id = 1, name = '1' }, focus_history_id = 3 })
local hidden = win({ address = '0xb4', class = 'gimp', at = { x = 30, y = 30 }, size = { x = 800, y = 600 }, workspace = { id = -98, name = 'special:atmos-minimised' }, focus_history_id = 2 })
local elsewhere = win({ address = '0xb5', class = 'zed', at = { x = 40, y = 40 }, size = { x = 800, y = 600 }, workspace = { id = 2, name = '2' }, focus_history_id = 2 })
local all = { foot, desktop, older, newer, hidden, elsewhere }
local active = foot
hl.get_windows = function() return all end
${ownLua('0xa1', 'desktop')}
hl.get_active_window = function() return active end
hl.get_cursor_pos = function() return { x = 900, y = 320 } end
hl.get_active_workspace = function() return object({ id = 1, has_fullscreen = false, fullscreen_mode = 0 }) end
hl.get_active_monitor = function() return object({ x = 0, y = 0, width = 3840, height = 2160, scale = 1.25 }) end
hl.get_monitor_at_cursor = hl.get_active_monitor
hl.dsp.cursor = { move = function(arg) return { dispatcher = 'cursor.move', arg = arg } end }
hl.dispatch = function(d)
  local a = d.arg or {}
  local w = a.window
  if d.dispatcher == 'cursor.move' then return end
  if d.dispatcher == 'window.resize' then w.size = { x = a.x, y = a.y }
  elseif d.dispatcher == 'window.move' and a.workspace then w.workspace = { id = -98, name = tostring(a.workspace) }
  elseif d.dispatcher == 'window.move' then w.at = { x = a.x, y = a.y } end
  if d.dispatcher == 'focus' then table.insert(said, 'focus ' .. w.address) return end
  table.insert(said, d.dispatcher .. ' ' .. (w and w.address or '') .. ' ' .. tostring(a.workspace or a.x or a.mode or '') .. (a.y and (',' .. a.y) or ''))
end
local function key(k) for _, b in ipairs(recorded.binds) do if b.keys == 'SUPER + ' .. k then b.action() end end end
local function step(name, fn) said = {}; fn(); print(name .. ':' .. table.concat(said, '|')) end
assert(load(${luaString(built.workArea({ x: 0, y: 0, width: 3072, height: 1674 }))}))()
step('minimised', function() key('Down') end)
step('last one', function() all = { foot, desktop }; foot.workspace = { id = 1, name = '1' }; key('Down') end)
foot.workspace = { id = 1, name = '1' }
step('left', function() key('Left') end)
-- The terminal takes whole cells: a little narrower and shorter than the half.
foot.size = { x = 1523, y = 1660 }
step('cells short, up', function() key('Up') end)
foot.size = { x = 1200, y = 1660 }
step('resized by hand, up', function() key('Up') end)
-- 6 Dec: the keyboard on Atmos's desktop (a click on it): the keys take the app used last there.
all = { foot, desktop, newer }
foot.size = { x = 1000, y = 600 }; foot.at = { x = 400, y = 300 }; atmosMax.max[foot.address] = nil; atmosSnap.snapped[foot.address] = nil
newer.at = { x = 20, y = 20 }; newer.size = { x = 800, y = 600 }
active = desktop
step('desktop has it, left', function() key('Left') end)
active = foot
step('left again', function() key('Left') end)
step('left from the right', function() key('Left') end)
all = { desktop }
active = desktop
step('no app, left', function() key('Left') end)
-- 6 Dec: a minimised window given the keyboard (it asked for attention): to the app used last, else the desktop.
hidden.workspace = { id = -98, name = 'special:atmos-minimised' }
all = { foot, desktop, hidden }
foot.workspace = { id = 1, name = '1' }
active = hidden
step('minimised has it', function() atmosShell.activated() end)
all = { desktop, hidden }
step('minimised has it, no app', function() atmosShell.activated() end)
-- 6 Dec: an app that opened at the screen's size (Steam): maximised and put back, it comes back smaller, centred.
all = { foot, desktop }
active = foot
foot.workspace = { id = 1, name = '1' }; foot.at = { x = 0, y = 0 }; foot.size = { x = 3072, y = 1674 }
atmosSnap.snapped[foot.address] = nil; atmosMax.max[foot.address] = nil
atmosMax.last[foot.address] = { x = 0, y = 0, width = 3072, height = 1674 }
step('screen-sized, up', function() key('Up') end)
step('screen-sized, down', function() key('Down') end)
foot.at = { x = 0, y = 0 }; foot.size = { x = 3072, y = 1674 }
atmosSnap.snapped[foot.address] = nil; atmosMax.max[foot.address] = nil
step('screen-sized, left', function() key('Left') end)
step('screen-sized, right back', function() key('Right') end)
`;
  const file = path.join(path.dirname(harness), 'minimise-focus.lua');
  fs.writeFileSync(file, script);
  const result = spawnSync('lua', [file, CONFIG], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = Object.fromEntries(result.stdout.trim().split('\n').filter(line => line.includes(':')).map(line => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  assert.equal(lines.minimised, 'window.move 0xb1 special:atmos-minimised|focus 0xb3', 'the app used last on the workspace (mpv), not the desktop window, a minimised or another workspace\'s app');
  assert.equal(lines['last one'], 'window.move 0xb1 special:atmos-minimised', 'no app left: nothing focused by hand (the desktop has it)');
  assert.match(lines.left, /^window.resize 0xb1 1536,1674\|window.move 0xb1 0,0\|/, 'snapped left');
  assert.match(lines['cells short, up'], /^window.resize 0xb1 1536,837\|/, 'a few pixels short of the half: still the left half, up to its top quarter');
  assert.match(lines['desktop has it, left'], /^focus 0xb1\|window.resize 0xb1 1536,1674\|window.move 0xb1 0,0\|/, 'the desktop with the keyboard: foot (used last) gets it and goes left');
  assert.match(lines['left again'], /^window.resize 0xb1 1536,1674\|window.move 0xb1 1536,0\|/, 'left on the left half: over to the right half, as Windows cycles');
  assert.match(lines['left from the right'], /^window.resize 0xb1 1000,600\|window.move 0xb1 400,300/, 'left from the right half: back where it was');
  assert.equal(lines['no app, left'], '', 'no app window on the workspace: nothing');
  assert.equal(lines['minimised has it'], 'focus 0xb1', 'a minimised window with the keyboard: it goes to the app used last there');
  assert.match(lines['screen-sized, down'], /^window.resize 0xb1 2150,1171\|window.move 0xb1 461,251/, 'put back from maximised: centred at 70%, not the screen-sized place it opened at');
  assert.match(lines['screen-sized, right back'], /^window.resize 0xb1 2150,1171\|window.move 0xb1 461,251/, 'snapped and put back with the keys: centred, not the screen-sized place');
  assert.equal(lines['minimised has it, no app'], 'focus 0xa1', 'none: to Atmos\'s desktop, which hides the minimised workspace');
  assert.equal(lines['resized by hand, up'], 'window.resize 0xb1 3072,1674|window.move 0xb1 0,0|window.alter_zorder 0xb1 top', 'resized by hand well off the half: no longer snapped, Up maximises');
});
