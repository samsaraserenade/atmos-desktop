'use strict';
// The desktop as a canvas (hyprland.lua atmosCanvas; the compositor's src/atmos/canvas.cpp moves them with the pointer): run in
// the model of Hyprland (scripts/e2e/hypr-model.lua, linux/hyprland.lua itself), as Atmos would talk to it.
//   - which windows move with the view: the apps' on the workspace in view, never Atmos's desktop, another
//     workspace's, or one full screen or maximised;
//   - one given the keyboard from elsewhere (hl.dsp.focus: the taskbar, Alt+Tab) while it's out of view glides into
//     it, the rest with it by as much; one clicked, or one in view, moves nothing;
//   - a grab the compositor turns down does nothing (no error).
// Needs lua (pacman -S lua).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { lua: hyprLua } = require('../../core/system/windows/hypr.cjs');

const MODEL = path.join(__dirname, '..', '..', 'scripts', 'e2e', 'hypr-model.lua');
const CONFIG = path.join(__dirname, '..', 'hyprland.lua');
const lua = spawnSync('lua', ['-v']).status === 0;

/** Each line to the model, its answers back (one each). */
function run(lines) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-canvas-'));
  const env = { ...process.env, HOME: home, XDG_STATE_HOME: path.join(home, 'state'), XDG_CONFIG_HOME: path.join(home, 'config') };
  const result = spawnSync('lua', [MODEL, CONFIG], { input: `${lines.join('\n')}\n`, encoding: 'utf8', env });
  fs.rmSync(home, { recursive: true, force: true });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split('\n');
}
const at = answer => JSON.parse(answer).at;
// What a chunk of Lua says, raised (the model answers "error <it>").
const say = luaText => `eval error(${luaText}, 0)`;
const AREA = { x: 0, y: 0, width: 3072, height: 1674 };
const SETUP = [
  // Atmos's desktop window, said to be (as own-windows.cjs does), and the work area (as main does).
  'map 0xd1 100 0 0 3072 1728 1 1 atmos ATMOS',
  `eval ${hyprLua.registerAtmos('0xd1', 'desktop')}`,
  `eval ${hyprLua.workArea(AREA)}`,
  // Two apps on workspace 1, one in view and one far to the right of it; one on workspace 2.
  'map 0xa1 200 100 100 800 600 1 1 kitty Terminal',
  'map 0xa2 201 5000 300 800 600 1 1 firefox Web',
  'map 0xa3 202 300 300 400 300 1 2 kitty Other',
  // The keyboard to the one in view, as a click would.
  'click 400 400',
];

test('the windows that move with the view: the apps\' on the workspace in view', { skip: !lua && 'no lua' }, () => {
  const answers = run([...SETUP, say("(function() local out = {} for _, w in ipairs(atmosCanvas.windows()) do out[#out + 1] = w.address end table.sort(out) return table.concat(out, ',') end)()")]);
  assert.equal(answers.at(-1), 'error 0xa1,0xa2');
});

test('…not one maximised or full screen', { skip: !lua && 'no lua' }, () => {
  const answers = run([...SETUP, 'request-max 0xa1', say("(function() local out = {} for _, w in ipairs(atmosCanvas.windows()) do out[#out + 1] = w.address end return table.concat(out, ',') end)()")]);
  assert.equal(answers.at(-1), 'error 0xa2');
});

test('one given the keyboard from elsewhere while out of view glides into it, the rest by as much', { skip: !lua && 'no lua' }, () => {
  const focus = address => `eval ${hyprLua.focusWindow(address)}`;
  const answers = run([...SETUP, focus('0xa2'), 'window 0xa2', 'window 0xa1', 'window 0xd1', 'window 0xa3', focus('0xa1'), 'window 0xa1', 'window 0xa2']);
  const [web, terminal, desktop, other, , terminalBack, webBack] = answers.slice(-7);
  // Its right edge 24 points or more inside the work area's, by whole steps of the window grid (64): left by 5000 + 800 − (3072 − 24) = 2752, 43 of them.
  assert.deepEqual(at(web), [2248, 300]);
  assert.deepEqual(at(terminal), [100 - 2752, 100]);
  assert.deepEqual(at(desktop), [0, 0], 'the desktop stays');
  assert.deepEqual(at(other), [300, 300], 'another workspace\'s stays');
  // And back to the first: its left edge 24 points in or more (2676 would do; 42 steps, 2688).
  assert.deepEqual(at(terminalBack), [36, 100]);
  assert.deepEqual(at(webBack), [2248 + 2688, 300]);
  // The grid off: just as far as it takes.
  const off = run([...SETUP, 'eval atmosGrid.size = 0', focus('0xa2'), focus('0xa1'), 'window 0xa1']);
  assert.deepEqual(at(off.at(-1)), [24, 100]);
});

test('one clicked, or one in view, moves nothing', { skip: !lua && 'no lua' }, () => {
  const answers = run([...SETUP, `eval ${hyprLua.focusWindow('0xa1')}`, 'window 0xa1', 'window 0xa2']);
  assert.deepEqual(at(answers.at(-2)), [100, 100]);
  assert.deepEqual(at(answers.at(-1)), [5000, 300]);
});

test('a grab the compositor turns down (hl.atmos.follow: nothing to move) does nothing, and says so', { skip: !lua && 'no lua' }, () => {
  const answers = run([...SETUP, say(`tostring(atmosCanvas.grab())`), 'window 0xa1']);
  assert.equal(answers.at(-2), 'error false');
  assert.deepEqual(at(answers.at(-1)), [100, 100]);
});

test('Atmos\'s grab is that, and only if the config has it', () => {
  assert.equal(hyprLua.canvasGrab(), 'if atmosCanvas and atmosCanvas.grab then atmosCanvas.grab() end');
});

test('Super+D and back: each window where it was, out of view too (Hyprland would put it on the screen)', { skip: !lua && 'no lua' }, () => {
  const answers = run([...SETUP, 'key SUPER + D', 'window 0xa2', 'click 1000 1000', 'key SUPER + D', 'window 0xa2', 'window 0xa1']);
  const [hidden, , , back, terminal] = answers.slice(-5);
  assert.notEqual(JSON.parse(hidden).workspace.id, 1, 'minimised');
  assert.equal(JSON.parse(back).workspace.id, 1, 'back on its workspace');
  assert.deepEqual(at(back), [5000, 300]);
  assert.deepEqual(at(terminal), [100, 100]);
});

test('the desktop clicked stays under the apps (Hyprland raises it on every press, after the focus); brought forward by Atmos, a click leaves it there', { skip: !lua && 'no lua' }, () => {
  const answers = run([...SETUP, 'click 1500 1000', 'top 400 400', 'tick', 'top 400 400', 'focused', 'click 1500 1000', 'tick', 'top 400 400',
    `eval ${hyprLua.focusWindow('0xd1')}; ${hyprLua.raiseWindow('0xd1')}`, 'click 1500 1000', 'tick', 'top 400 400',
    'click 2000 1600', 'tick', 'top 400 400', `eval ${hyprLua.focusWindow('0xa1')}`, 'top 400 400', 'click 1500 1000', 'tick', 'top 400 400']);
  const [onDesktop, raised, , under, focused, , , again, , , , forward, , , stillForward, , app, , , backUnder] = answers.slice(-20);
  assert.equal(onDesktop, '0xd1', 'the click is the desktop\'s');
  assert.equal(raised, '0xd1', 'Hyprland brought it to the top');
  assert.equal(under, '0xa1', 'the next turn of the loop: under the app again');
  assert.equal(focused, '0xd1', 'the desktop keeps the keyboard');
  assert.equal(again, '0xa1', 'clicked again with the keyboard already its: under again');
  assert.equal(forward, '0xd1', 'brought forward (a panel of its shown): clicked, still in front');
  assert.equal(stillForward, '0xd1', 'no app given the keyboard since: still in front');
  assert.equal(app, '0xa1', 'an app given the keyboard (the taskbar): over the desktop');
  assert.equal(backUnder, '0xa1', 'an app had the keyboard since: clicked, under the apps again');
});

test('the launcher\'s shape for the edge light: whole points, nothing while it\'s closed', () => {
  assert.equal(hyprLua.launcherShape({ width: 54.4, height: 280 }), 'hl.atmos.launcher(54, 280)');
  assert.equal(hyprLua.launcherShape(null), 'hl.atmos.launcher(0, 0)');
  assert.equal(hyprLua.launcherShape({ width: '1); os.exit(', height: -5 }), 'hl.atmos.launcher(0, 0)');
});

test('the compositor told to keep the desktop under (no raise to flash), let go while Atmos brings it forward', { skip: !lua && 'no lua' }, () => {
  // A stand-in for the compositor's keep_under: what it was last told.
  const compositor = 'eval hl.atmos.keep_under = function(a) keptUnder = a return true end';
  const answers = run([...SETUP, compositor, 'tick', say('tostring(keptUnder)'),
    `eval ${hyprLua.focusWindow('0xd1')}; ${hyprLua.raiseWindow('0xd1')}`, say('tostring(keptUnder)'), 'top 400 400',
    `eval ${hyprLua.focusWindow('0xa1')}`, say('tostring(keptUnder)')]);
  const [, , kept, , forward, top, , back] = answers.slice(-8);
  assert.equal(kept, 'error 0xd1', 'the desktop, once Atmos said which it is');
  assert.equal(forward, 'error ', 'let go as Atmos brings it forward');
  assert.equal(top, '0xd1', 'and then raised');
  assert.equal(back, 'error 0xd1', 'kept under again once an app has the keyboard');
});

test('zoom: Super and the wheel (down out, up in) ask the compositor, with the canvas\'s windows', { skip: !lua && 'no lua' }, () => {
  const compositor = "eval hl.atmos.zoom = function(steps, ...) zoomed = tostring(steps) .. ' ' .. table.concat({ ... }, ',') return true end";
  const answers = run([...SETUP, compositor, 'key SUPER + mouse_down', say('zoomed'), 'key SUPER + mouse_up', say('zoomed'), say(`tostring(atmosCanvas.zoom('x'))`)]);
  const [, , out, , back, refused] = answers.slice(-6);
  assert.match(out, /^error 1 (0xa1,0xa2|0xa2,0xa1)$/);
  assert.match(back, /^error -1 /);
  assert.equal(refused, 'error false', 'only a number of steps');
});

test('the wheel on the bare desktop: one notch out or in, fixed text', () => {
  assert.equal(hyprLua.canvasZoom(3), 'if atmosCanvas and atmosCanvas.zoom then atmosCanvas.zoom(1) end');
  assert.equal(hyprLua.canvasZoom(-0.5), 'if atmosCanvas and atmosCanvas.zoom then atmosCanvas.zoom(-1) end');
  assert.equal(hyprLua.canvasZoom('1); os.exit('), 'if atmosCanvas and atmosCanvas.zoom then atmosCanvas.zoom(1) end');
});

test('its controls: Super+Tab and Super+A fit every window, Super+0 goes home, Super+- and Super+= step, each asking the compositor', { skip: !lua && 'no lua' }, () => {
  const compositor = 'eval '
    + "hl.atmos.zoom = function(steps, ...) said = 'zoom ' .. tostring(steps) return true end; "
    + "hl.atmos.fit = function(...) said = 'fit ' .. table.concat({ ... }, ',') return true end; "
    + "hl.atmos.lines = function(step) lines = step end; "
    + "hl.atmos.home = function() said = 'home' return true end";
  const answers = run([...SETUP, compositor, 'key SUPER + A', say('said'), 'eval said = nil', 'key SUPER + Tab', say('said'), 'key SUPER + 0', say('said'), 'key SUPER + minus', say('said'), 'key SUPER + equal', say('said')]);
  const [, fit, , , tab, , home, , out, , back] = answers.slice(-11);
  assert.match(fit, /^error fit (0xa1,0xa2|0xa2,0xa1)$/, 'the canvas\'s windows, as the wheel passes them');
  assert.equal(tab, fit, 'Super+Tab the same');
  assert.equal(home, 'error home');
  assert.equal(out, 'error zoom 1');
  assert.equal(back, 'error zoom -1');
});

test('zooming out tells the compositor the window grid\'s step, 0 with it off: a window clicked comes back in by whole steps', { skip: !lua && 'no lua' }, () => {
  const compositor = 'eval hl.atmos.lines = function(step) lines = step end; hl.atmos.fit = function() return true end; hl.atmos.zoom = function() return true end';
  const answers = run([...SETUP, compositor, 'key SUPER + Tab', say('tostring(lines)'), 'eval atmosGrid.size = 0', 'key SUPER + mouse_down', say('tostring(lines)')]);
  assert.match(answers.at(-4), /^error 64(\.0)?$/);
  assert.match(answers.at(-1), /^error 0(\.0)?$/);
});

test('the window grid chosen: the compositor told its step at once, not at the next zoom (neighbours stretch together by it)', { skip: !lua && 'no lua' }, () => {
  const answers = run([...SETUP, 'eval hl.atmos.lines = function(step) lines = step end', 'eval atmosGrid.set(128)', say('tostring(lines)')]);
  assert.match(answers.at(-1), /^error 128(\.0)?$/);
});

test('Super+Tab from a game (on its own workspace, 3): back to the canvas; with a fullscreen window over it: nothing', { skip: !lua && 'no lua' }, () => {
  const setup = [...SETUP, "eval hl.atmos.fit = function() said = 'fit' return true end; hl.dsp.focus = function(to) return to end; hl.dispatch = function(to) went = to.workspace end"];
  const on = (workspace, more = '') => [`eval said, went = nil, nil; hl.get_active_workspace = function() return { id = ${workspace}${more} } end`, 'key SUPER + Tab', say('tostring(said) .. " " .. tostring(went)')];
  const answers = run([...setup, ...on(3, ', has_fullscreen = true, fullscreen_mode = 2'), ...on(1, ', has_fullscreen = true, fullscreen_mode = 2'), ...on(1)]);
  assert.equal(answers.at(-7), 'error nil 1');
  assert.equal(answers.at(-4), 'error nil nil', 'nothing to see under it');
  assert.equal(answers.at(-1), 'error fit nil');
});

test('Super and a drag takes hold of the canvas from anywhere; Super used for it or the wheel isn\'t a tap (the launcher stays shut)', { skip: !lua && 'no lua' }, () => {
  const compositor = "eval hl.atmos.follow = function(...) followed = table.concat({ ... }, ',') return true end; hl.atmos.zoom = function() return true end";
  // Super down (one key: a tap so far), then the button or the wheel with it: no longer one.
  const press = 'eval superTap.key(nil, 1000, 1)';
  const answers = run([...SETUP, compositor, press, 'key SUPER + mouse:272', say('followed'), say('superTap.presses'),
    'eval superTap.presses = 1', 'key SUPER + mouse_down', say('superTap.presses')]);
  const [followed, afterDrag, , , afterWheel] = answers.slice(-5);
  assert.match(followed, /^error (0xa1,0xa2|0xa2,0xa1)$/);
  assert.equal(afterDrag, 'error 2');
  assert.equal(afterWheel, 'error 2');
});

test('fit and home the compositor turns down, or doesn\'t have, do nothing, and say so', { skip: !lua && 'no lua' }, () => {
  const answers = run([...SETUP, say('tostring(atmosCanvas.fit()) .. " " .. tostring(atmosCanvas.home())'),
    'eval hl.atmos.fit = nil; hl.atmos.home = nil', say('tostring(atmosCanvas.fit()) .. " " .. tostring(atmosCanvas.home())')]);
  assert.equal(answers.at(-3), 'error false false');
  assert.equal(answers.at(-1), 'error false false');
});
