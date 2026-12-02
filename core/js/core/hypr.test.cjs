'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { lua, ADDRESS, SPECIAL_WORKSPACES, SNAP_ZONES, ATMOS_ROLES, PID_MAX } = require('./hypr.cjs');

// What a native app or a web page can call its window: meant to end the
// string, or the statement, and run its own Lua.
const HOSTILE = [
  "'); os.execute('rm -rf ~') --", '"; os.exit() --', ']] os.exit() --[[', "0x1' or true --",
  '0x1\nos.exit()', '0xdeadbeef ', ' 0x1', '0X1F', '0x', '0x1g', '0x' + 'f'.repeat(17), '1f', '',
  "\\' .. os.getenv('HOME') .. '", 'workspace 2', 'special:magic', 'special:atmos-minimised', '2; os.exit()',
  '${process.env.HOME}', 'Momentum Mod — map: surf_beginner', 'ÄÖÜ ✓ 🚀', '\u0000', '‮', 'nil', 'true',
];
let seed = 42;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const CHARS = `'"[]{}()\\;:,.=-+*/%#!?<>|&^~\`$@ \n\t\r0123456789abcdefxX_os.execute`;
const fuzz = Array.from({ length: 400 }, () => Array.from({ length: 1 + Math.floor(random() * 40) }, () => CHARS[Math.floor(random() * CHARS.length)]).join(''));

/** Every quoted string in a piece of Lua, which must be an address or one of the fixed names. */
const quoted = text => [...text.matchAll(/'([^']*)'|"([^"]*)"/g)].map(match => match[1] ?? match[2]);
const ALLOWED_STRINGS = new Set(['', 'no_shadow', 'no_blur', '0', '1', 'top', 'fullscreen', 'maximized', 'toggle', 'set', 'unset', 'enable', ...Object.values(SPECIAL_WORKSPACES), ...SNAP_ZONES, ...ATMOS_ROLES, 'CTRL', 'CTRL SHIFT', 'V']);
const SAFE = /^[A-Za-z0-9_ .,;:=(){}'"\/+\-<>~]*$/;

function wellFormed(text) {
  assert.match(text, SAFE, text);
  for (const value of quoted(text)) assert.ok(ADDRESS.test(value) || ALLOWED_STRINGS.has(value), `unexpected string '${value}' in ${text}`);
}

test('a window is named by its address only: anything else is refused before any Lua is made', () => {
  const builders = [
    value => lua.focusWindow(value), value => lua.raiseWindow(value), value => lua.closeWindow(value), value => lua.pinWindow(value),
    value => lua.placeWindow(value, { x: 1, y: 1 }), value => lua.fullscreen(value, 'maximized'),
    value => lua.toWorkspace(value, 2), value => lua.snapWindow(value, 'left'), value => lua.paste(value, 'plain'),
    value => lua.registerAtmos(value, 'taskbar'), value => lua.forgetAtmos(value),
  ];
  for (const value of [...HOSTILE, ...fuzz, null, undefined, 42, {}, ['0x1'], { toString: () => '0x1' }]) {
    for (const build of builders) assert.throws(() => build(value), /Not a window address/, JSON.stringify(value));
  }
});

test('numbers, workspaces and modes come from checked ranges and fixed tables', () => {
  const notIntegers = [...HOSTILE, ...fuzz, 1.5, NaN, Infinity, '2', null, 70000, -70000];
  for (const value of notIntegers) {
    assert.throws(() => lua.placeWindow('0x1', { x: value, y: 0 }), /Not a position/, JSON.stringify(value));
    assert.throws(() => lua.placeWindow('0x1', { width: value, height: 10 }), /Not a width/, JSON.stringify(value));
  }
  assert.throws(() => lua.placeWindow('0x1', { width: 0, height: 10 }), /Not a width/);
  for (const value of [...notIntegers, -1, 0, 100]) {
    assert.throws(() => lua.focusWorkspace(value), /Not a workspace/, JSON.stringify(value));
    assert.throws(() => lua.toWorkspace('0x1', value), /Not a workspace/, JSON.stringify(value));
    assert.throws(() => lua.fullscreen('0x1', value), /Not a fullscreen mode/, JSON.stringify(value));
    assert.throws(() => lua.fullscreen('0x1', 'maximized', value), /Not a fullscreen action/, JSON.stringify(value));
    assert.throws(() => lua.scale(value), /Not a scale/, JSON.stringify(value));
    assert.throws(() => lua.pointer(value), /Not a scale/, JSON.stringify(value));
    assert.throws(() => lua.paste('0x1', value), /Not paste keys/, JSON.stringify(value));
  }
  assert.throws(() => lua.paste('0x1', 'CTRL'), /Not paste keys/, 'a table\'s names, never its values');
  assert.throws(() => lua.placeWindow('0x1', {}), /Nothing to place/);
});

test('what is made is well formed: only safe characters, only addresses and fixed names in quotes', () => {
  const made = [
    lua.scale(150), lua.pointer(150), lua.reserved(true), lua.reserved(false), lua.reserved('yes'),
    lua.cursorVisible(true), lua.cursorVisible(false), lua.cursorVisible("'); os.exit() --"),
    lua.focusWindow('0x55aa01'), lua.raiseWindow('0x55aa01'), lua.closeWindow('0x55aa01'), lua.pinWindow('0x55aa01'),
    lua.placeWindow('0x55aa01', { x: -10, y: 20, width: 1100, height: 700 }), lua.placeWindow('0x55aa01', { x: 0, y: 4000 }),
    lua.fullscreen('0x55aa01', 'maximized', 'set'), lua.fullscreen('0x55aa01', 'fullscreen'),
    lua.toWorkspace('0x55aa01', 2), lua.toWorkspace('0x55aa01', 'minimised'), lua.toWorkspace('0x55aa01', 3, { follow: true }),
    lua.focusWorkspace(1), lua.focusWorkspace(99), lua.focusWorkspace('minimised'),
    lua.paste('0x55aa01', 'plain'), lua.paste('0x55aa01', 'terminal'),
  ];
  for (const text of made) wellFormed(text);
  // Booleans that aren't true are false (or "visible"): never their text.
  assert.equal(lua.cursorVisible("'); os.exit() --"), lua.cursorVisible(false));
  assert.equal(lua.reserved('yes'), lua.reserved(false));
  assert.equal(lua.toWorkspace('0x1', 2, { follow: 'yes' }), lua.toWorkspace('0x1', 2));
});

test('the keyboard: an XKB layout and variant as xkeyboard-config spells them, nothing else', () => {
  assert.equal(lua.keyboard('gb'), 'hl.config({ input = { kb_layout = "gb", kb_variant = "" } })');
  assert.equal(lua.keyboard('us', 'alt-intl'), 'hl.config({ input = { kb_layout = "us", kb_variant = "alt-intl" } })');
  for (const value of [...HOSTILE, ...fuzz, null, undefined, 42, {}, ['gb'], 'GB', 'ru,us', 'x'.repeat(33)]) {
    if (typeof value === 'string' && /^[a-z0-9_]{1,32}$/.test(value)) continue; // a fuzzed string can happen to be a name
    assert.throws(() => lua.keyboard(value), /Not a keyboard layout/, JSON.stringify(value));
  }
  for (const value of [...HOSTILE.filter(v => v !== '' && !/^[A-Za-z0-9_-]+$/.test(v)), ...fuzz.filter(v => !/^[A-Za-z0-9_-]*$/.test(v)), null, 42, 'a,b', 'x'.repeat(65)]) {
    assert.throws(() => lua.keyboard('us', value), /Not a keyboard variant/, JSON.stringify(value));
  }
  for (const text of [lua.keyboard('gb'), lua.keyboard('de', 'nodeadkeys')]) assert.match(text, SAFE, text);
});

test('paste: Ctrl+V, or Ctrl+Shift+V in a terminal, sent to that window', () => {
  assert.match(lua.paste('0x55aa01', 'plain'), /hl\.dsp\.send_shortcut\(\{ mods = 'CTRL', key = 'V', window = w \}\)/);
  assert.match(lua.paste('0x55aa01', 'terminal'), /mods = 'CTRL SHIFT', key = 'V'/);
  assert.match(lua.paste('0x55aa01', 'plain'), /c\.address == '0x55aa01'/);
});

test('the exact Lua for the dispatchers the spikes checked on Hyprland 0.56', () => {
  const pick = "local w; for _, c in ipairs(hl.get_windows()) do if c.address == '0xabc' then w = c end end; if w then ";
  assert.equal(lua.focusWindow('0xabc'), `${pick}hl.dispatch(hl.dsp.focus({ window = w })) end`);
  assert.equal(lua.placeWindow('0xabc', { x: 1, y: 2, width: 3, height: 4 }),
    `${pick}hl.dispatch(hl.dsp.window.resize({ x = 3, y = 4, window = w })); hl.dispatch(hl.dsp.window.move({ x = 1, y = 2, window = w })) end`,
    'resize first: Hyprland 0.56 resizes about the centre');
  assert.equal(lua.toWorkspace('0xabc', 'minimised'), `${pick}hl.dispatch(hl.dsp.window.move({ workspace = 'special:atmos-minimised', follow = false, window = w })) end`);
  assert.equal(lua.focusWorkspace(2), 'hl.dispatch(hl.dsp.focus({ workspace = 2 }))');
  assert.equal(lua.fullscreen('0xabc', 'maximized'), `${pick}hl.dispatch(hl.dsp.window.fullscreen({ mode = 'maximized', action = 'toggle', window = w })) end`);
});

test('no Lua is written anywhere else in Core', () => {
  const root = path.join(__dirname, '..', '..');
  const offenders = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', 'vendor'].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(c?js|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name) && full !== path.join(__dirname, 'hypr.cjs')) {
        const text = fs.readFileSync(full, 'utf8').replace(/^\s*(\*|\/\/).*$/gm, ''); // comments may name it
        if (/\bhl\.(dispatch|config|monitor|dsp|bind|unbind|window_rule|layer_rule|exec_cmd|get_windows)\b/.test(text)) offenders.push(path.relative(root, full));
      }
    }
  };
  walk(root);
  assert.deepEqual(offenders, [], 'Lua for Hyprland is built in hypr.cjs only');
});

test('an app is started by its desktop file\'s id only: nothing that could end the Lua string or the shell\'s', () => {
  assert.equal(lua.launchApp('steam.desktop'), `hl.dispatch(hl.dsp.exec_cmd("/usr/bin/gtk-launch 'steam.desktop'"))`);
  assert.equal(lua.launchApp('Momentum Mod Playtest.desktop'), `hl.dispatch(hl.dsp.exec_cmd("/usr/bin/gtk-launch 'Momentum Mod Playtest.desktop'"))`);
  assert.equal(lua.launchApp('org.kde.dolphin.desktop'), `hl.dispatch(hl.dsp.exec_cmd("/usr/bin/gtk-launch 'org.kde.dolphin.desktop'"))`);
  for (const value of [...HOSTILE, ...fuzz, ...fuzz.map(text => `${text}.desktop`), "steam'.desktop", 'steam".desktop', 'a\\b.desktop', 'a;b.desktop', 'a$(id).desktop',
    'a`id`.desktop', '-steam.desktop', ' steam.desktop', 'steam.desktop ', 'steam', '.desktop', `${'a'.repeat(300)}.desktop`, null, 42]) {
    if (typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,200}\.desktop$/.test(value)) continue; // a legitimate id that happened to come up
    assert.throws(() => lua.launchApp(value), /Not an app/, JSON.stringify(value));
  }
});

test('a shell window\'s place kept by hyprland.lua: only checked numbers, nothing where it has no keeper', () => {
  const text = lua.keepWindow('0x55aa01', { x: 0, y: 1674, width: 3072, height: 54 });
  assert.match(text, /if atmosShell and atmosShell\.keep then atmosShell\.keep\(w, 0, 1674, 3072, 54\) end/);
  assert.match(text, /c\.address == '0x55aa01'/);
  for (const bad of [{ x: '0); os.execute("x', y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: 0, height: 1 }, { x: 0, y: 0, width: 1 }]) {
    assert.throws(() => lua.keepWindow('0x1', bad), /Not a/, JSON.stringify(bad));
  }
});

test('the kept space: the taskbar\'s; nothing else goes in', () => {
  assert.equal(lua.reserved(false), 'hl.monitor({ output = "", reserved_area = { bottom = 54 } })');
  assert.equal(lua.reserved(true), 'hl.monitor({ output = "", reserved_area = { bottom = 0 } })');
  assert.equal(lua.reserved('yes'), lua.reserved(false), 'only true hides it');
  wellFormed(lua.reserved(false));
});

test('maximised Atmos\'s way, the work area, and a raise that sets a covering window again: only addresses and integers go in', () => {
  for (const text of [lua.raiseWindow('0x55aa01'), lua.maximiseWindow('0x55aa01'), lua.workArea({ x: 0, y: 0, width: 2782, height: 1674 }), lua.workArea({ x: 290, y: 0, width: 2782, height: 1728 })]) wellFormed(text);
  assert.equal(lua.workArea({ x: 290, y: 0, width: 2782, height: 1674 }), 'if atmosMax and atmosMax.setArea then atmosMax.setArea(290, 0, 2782, 1674) end');
  for (const bad of [{ x: -1, y: 0, width: 10, height: 10 }, { x: 0, y: 0, width: 0, height: 10 }, { x: 0, y: 0, width: '10', height: 10 }, { x: 0, y: 0, width: 1.5, height: 10 }]) {
    assert.throws(() => lua.workArea(bad), /Not a/, JSON.stringify(bad));
  }
  assert.throws(() => lua.maximiseWindow("0x1'); os.exit() --"), /Not a window/);
});

test('the glass\'s blur: Appearance\'s interface blur as Hyprland\'s, integers only', () => {
  assert.equal(lua.blur(30), 'hl.config({ decoration = { blur = { enabled = true, size = 8, passes = 2 } } })', '30 px: Atmos\'s blur from the start');
  assert.equal(lua.blur(0), 'hl.config({ decoration = { blur = { enabled = false, size = 1, passes = 2 } } })', 'none: off');
  assert.equal(lua.blur(60), 'hl.config({ decoration = { blur = { enabled = true, size = 15, passes = 2 } } })');
  for (const bad of [-1, 61, 1.5, '30', null, "8 } } }) os.exit() --"]) assert.throws(() => lua.blur(bad), /Not a blur/, JSON.stringify(bad));
  wellFormed(lua.blur(12));
});

test('Atmos\'s look for the bars on apps\' windows: integers, an opacity in thousandths, four booleans, and font families of plain characters only', () => {
  assert.match(lua.barStyle({ ink: '1,2,3', surface: '4,5,6', opacity: 0.5, liquid: true }), /liquid = true/, 'Liquid glass on');
  assert.match(lua.barStyle({ ink: '1,2,3', surface: '4,5,6', opacity: 0.5, light: true }), /light = true/, 'Edge light on');
  assert.equal(lua.barStyle({ ink: '255,255,255', surface: '22,22,24', opacity: 0.88, font: "'Segoe UI',Roboto,Helvetica,sans-serif" }),
    'hl.atmos.style({ ink = 16777215, surface = 1447448, opacity = 880/1000, solid = false, black = false, liquid = false, light = false, font = "Segoe UI,Roboto,Helvetica,sans-serif" })');
  assert.equal(lua.barStyle({ ink: '0,0,0', surface: '243,243,243', opacity: 1, solid: true, black: 'yes', liquid: 1, font: '' }),
    'hl.atmos.style({ ink = 0, surface = 15987699, opacity = 1000/1000, solid = true, black = false, liquid = false, light = false })',
    'no font: the compositor keeps Atmos\'s; a boolean that isn\'t true is false');
  // A family with anything but plain characters is left out, never quoted in.
  for (const font of [...HOSTILE, ...fuzz]) {
    const made = lua.barStyle({ ink: '1,2,3', surface: '4,5,6', opacity: 0.5, font });
    assert.match(made, /^hl\.atmos\.style\(\{ ink = 66051, surface = 263430, opacity = 500\/1000, solid = false, black = false, liquid = false, light = false(, font = "[A-Za-z0-9 ._,-]*")? \}\)$/, JSON.stringify(font));
  }
  for (const bad of [...HOSTILE, '256,0,0', '1,2', '1,2,3,4', ' 1,2,3', null, 7]) {
    assert.throws(() => lua.barStyle({ ink: bad, surface: '1,1,1', opacity: 0.5 }), /Not a colour/, JSON.stringify(bad));
    assert.throws(() => lua.barStyle({ ink: '1,1,1', surface: bad, opacity: 0.5 }), /Not a colour/, JSON.stringify(bad));
  }
  for (const bad of [-0.1, 1.1, NaN, '0.5', null]) assert.throws(() => lua.barStyle({ ink: '1,1,1', surface: '1,1,1', opacity: bad }), /Not an opacity/, JSON.stringify(bad));
});

test('a window snapped (the layouts flyout): its address, and a zone from the fixed list only', () => {
  for (const zone of SNAP_ZONES) {
    const text = lua.snapWindow('0x55aa01', zone);
    wellFormed(text);
    assert.match(text, new RegExp(`atmosSnap\\.snap\\(w, '${zone}'\\)`));
  }
  for (const value of [...HOSTILE, ...fuzz, 'LEFT', 'left ', 'maximise', 'none', null, undefined, 1, {}]) {
    assert.throws(() => lua.snapWindow('0x55aa01', value), /Not a snap zone/, JSON.stringify(value));
  }
});

test('Atmos\'s own windows told to Lua by address, with a role from the fixed list only: never a title, never a window\'s string', () => {
  const { SHELL_TITLES } = require('./shell-windows.cjs');
  const pick = "local w; for _, c in ipairs(hl.get_windows()) do if c.address == '0x55aa01' then w = c end end; if w then ";
  for (const role of ATMOS_ROLES) {
    const text = lua.registerAtmos('0x55aa01', role);
    // …and its Backdrop Shadow as Settings has it for that role (hyprland.lua atmosShadow), where that Lua has one.
    // The rest cast none, even one given as the window opened, before Atmos could say whose it is.
    const unlit = role === 'taskbar' ? '' : 'if atmosShadow and atmosShadow.lit then atmosShadow.lit[w.address] = nil end hl.dispatch(hl.dsp.window.set_prop({ prop = "no_shadow", value = "1", window = w })) ';
    assert.equal(text, `${pick}if atmosWindows then atmosWindows[w.address] = '${role}' end ${unlit}if atmosShadow and atmosShadow.apply then atmosShadow.apply(w) end end`, 'only while the window is there');
    // As wellFormed, with the table's brackets (never two together: no long string to end).
    assert.match(text, /^[A-Za-z0-9_ .,;:=(){}'"\/+\-<>~[\]]*$/);
    assert.doesNotMatch(text, /\[\[|\]\]/);
    for (const value of quoted(text)) assert.ok(ADDRESS.test(value) || ALLOWED_STRINGS.has(value), value);
  }
  assert.equal(lua.forgetAtmos('0x55aa01'), "if atmosWindows then atmosWindows['0x55aa01'] = nil end", 'forgotten whether or not Hyprland still has it');

  // Every string a window could bring, the shell's own titles too: a role is never a title.
  for (const value of [...HOSTILE, ...fuzz, ...Object.values(SHELL_TITLES), 'ATMOS', 'Atmos', 'Taskbar', 'taskbar ', ' desktop', 'DESKTOP', 'panel', 'native', 'atmos',
    "taskbar' end; os.exit() --", null, undefined, 1, {}, ['taskbar'], { toString: () => 'taskbar' }]) {
    if (ATMOS_ROLES.includes(value)) continue;
    assert.throws(() => lua.registerAtmos('0x55aa01', value), /Not a role/, JSON.stringify(value));
  }
});

test('Backdrop Shadow told to Lua: the taskbar by role, every window, apps by window class (plain characters only), nothing else ever in the text', () => {
  const said = (roles, apps, windows = '') => `if atmosShadow and atmosShadow.set then atmosShadow.set({ ${roles} }, ${apps}${windows}) end`;
  assert.equal(lua.shadow(['taskbar']), said('taskbar = true', '{}'));
  // Every window (29 Oct): said only when on, so a hyprland.lua from before reads the rest as it did.
  assert.equal(lua.shadow(['windows', 'taskbar']), said('taskbar = true', '{}', ', true'));
  assert.equal(lua.shadow(['windows'], ['steam']), said('taskbar = false', "{ ['steam'] = true }", ', true'));
  assert.equal(lua.shadow(['taskbar', 'sidebar'], ['org.mozilla.firefox', 'steam', 'steam']), said('taskbar = true', "{ ['org.mozilla.firefox'] = true, ['steam'] = true }"));
  for (const value of [[], null, undefined, 'taskbar', ['desktop'], ["taskbar' }) os.exit() --"], [{ toString: () => 'taskbar' }], ...HOSTILE.map(text => [text])]) {
    assert.equal(lua.shadow(value), said('taskbar = false', '{}'), JSON.stringify(value));
  }
  // A class an app chose: plain characters only (a letter or digit first, 100 at most), anything else left out,
  // never put in the text.
  const plain = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value);
  for (const value of [...HOSTILE, ...fuzz, "firefox'] = true }) os.exit() --", 'fire fox', '', '.hidden', 'a'.repeat(101), null, 1, {}, ['steam']]) {
    assert.equal(lua.shadow([], [value]), said('taskbar = false', plain(value) ? `{ ['${value}'] = true }` : '{}'), JSON.stringify(value));
  }
});

test('apps placed as they map (placeOnOpen): the titles Atmos gives its own windows, and only its own process\'s windows, by a checked id', () => {
  const place = { title: 'Settings', x: 300, y: 200, width: 1000, height: 700, maximised: true };
  const text = lua.placeOnOpen([place], 4242);
  assert.match(text, /c\.class == "atmos" and c\.pid == atmosOpening\.pid and /, 'a window of Atmos\'s process, not an app titled "Settings"');
  assert.match(text, /atmosOpening\.wanted = \{ \['Settings'\] = \{ x = 300, y = 200, width = 1000, height = 700, max = true \} \}; atmosOpening\.pid = 4242 end$/, 'said with each list: a new Atmos has a new id');
  for (const pid of [...HOSTILE, ...fuzz, 0, -1, 1.5, NaN, Infinity, '4242', null, undefined, PID_MAX + 1, {}, [4242]]) {
    assert.throws(() => lua.placeOnOpen([place], pid), /Not a process id/, JSON.stringify(pid));
  }
  for (const title of [...HOSTILE, ...fuzz, 'x'.repeat(61), null, 7]) {
    if (typeof title === 'string' && /^[A-Za-z0-9 ._-]{1,60}$/.test(title)) continue; // a title Atmos could give: plain text
    assert.throws(() => lua.placeOnOpen([{ ...place, title }], 4242), /Not a title/, JSON.stringify(title));
  }
});

test('the launcher\'s corners: its window square, by its address alone', () => {
  assert.match(lua.squareWindow('0xa3'), /prop = "rounding", value = "0"/);
  assert.match(lua.squareWindow('0xa3'), /c\.address == '0xa3'/);
  assert.throws(() => lua.squareWindow("0xa3'; os.exit() --"));
});

test('the hyprctl Atmos runs: its compositor\'s own; on a session from before it (1.0, Arch\'s Hyprland), that one\'s, so it\'s found older', () => {
  const { hyprctlOn, OWN_HYPRCTL } = require('./hypr.cjs');
  const on = (...present) => hyprctlOn(file => present.includes(file));
  assert.equal(on(OWN_HYPRCTL, '/usr/bin/hyprctl'), OWN_HYPRCTL, 'both: its own');
  assert.equal(on(OWN_HYPRCTL), OWN_HYPRCTL);
  assert.equal(on('/usr/bin/hyprctl'), '/usr/bin/hyprctl', 'an older session: Arch\'s, until the package is updated');
  assert.equal(on(), OWN_HYPRCTL, 'neither (not a session at all): its own, which says so by failing');
});
