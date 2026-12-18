'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { reservedLua, snapSteps, scaleChoices, readMonitor, scaleLua, pointerLua, SCALE_OPTIONS, scaleFileText, readDisplayConf, updateDisplayConf, createDisplayScale } = require('./display-scale.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

test('Hyprland\'s rule: whole pixels, in 120ths, the nearest', () => {
  // This PC's screen: 3840×2160.
  const choices = scaleChoices(3840, 2160).map(({ percent, steps, exact, width, height }) => [percent, steps, exact, `${width}x${height}`]);
  assert.deepEqual(choices, [
    [100, 120, true, '3840x2160'],
    [125, 150, true, '3072x1728'],
    [150, 180, true, '2560x1440'],
    [175, 200, false, '2304x1296'], // 1.75 isn't whole pixels: 166.7%
    [200, 240, true, '1920x1080'],
  ]);
  // Others, as Hyprland's own search goes (up first, then down).
  assert.equal(snapSteps(2560, 1440, 1.75), 200, '1440p can\'t take 1.75 either: 1536x864');
  assert.equal(snapSteps(1920, 1080, 1.25), 150);
  // Valid steps divide 14400 here: 200 (10 down) is nearer than 225 (15 up).
  assert.equal(snapSteps(1920, 1080, 1.75), 200);
});

test('the screen from hyprctl, the focused one', () => {
  const screen = readMonitor(JSON.stringify([
    { name: 'DP-1', focused: false, width: 1920, height: 1080, scale: 1 },
    { name: 'HDMI-A-1', description: 'GIGA-BYTE M28U', focused: true, width: 3840, height: 2160, refreshRate: 144, scale: 1.25, physicalWidth: 630, physicalHeight: 360 },
  ]));
  assert.equal(screen.name, 'HDMI-A-1');
  assert.equal(screen.scale, 1.25);
  assert.throws(() => readMonitor('[]'), /No screen/);
});

test('only an integer goes into Hyprland\'s Lua', () => {
  assert.equal(scaleLua(200), 'hl.monitor({ output = "", scale = 200/120 })');
  for (const bad of [1.5, '150', 'os.exit()', 100, 400, NaN]) assert.throws(() => scaleLua(bad), /Not a scale/, String(bad));
  assert.equal(pointerLua(150), 'hl.config({ input = { sensitivity = 120/150 - 1 } })');
  for (const bad of [1.5, '150', 'os.exit()', 100, 400, NaN]) assert.throws(() => pointerLua(bad), /Not a scale/, String(bad));
  assert.equal(scaleFileText(150), 'scale 1.25\n');
  assert.equal(scaleFileText(200), 'scale 1.666667\n');
});

function harness({ evalReply = { code: 0, stdout: 'ok\n' } } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-display-'));
  const file = path.join(dir, 'atmos', 'display.conf');
  const calls = [];
  const display = createDisplayScale({
    file,
    run: async (bin, args) => {
      calls.push(args);
      if (args[0] === 'monitors') return { code: 0, stdout: JSON.stringify([{ name: 'HDMI-A-1', focused: true, width: 3840, height: 2160, scale: 1.25 }]) };
      return evalReply;
    },
  });
  return { display, file, calls, dir };
}

test('get: the choices and which is in use', async () => {
  const { display, dir } = harness();
  const { current, choices, monitor } = await display.get();
  assert.equal(current, 125);
  assert.equal(choices.length, 5);
  assert.equal(monitor.width, 3840);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('set: applied through hyprctl eval, then saved for the next login', async () => {
  const { display, file, calls, dir } = harness();
  assert.deepEqual(await display.set(175), { percent: 175, scale: 200 / 120, width: 2304, height: 1296, exact: false });
  assert.deepEqual(calls.at(-1), ['eval', 'hl.monitor({ output = "", scale = 200/120 }); hl.config({ input = { sensitivity = 120/200 - 1 } })']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.666667\n');
  // One of your own: snapped as Hyprland would (130% of 3840×2160: 160/120, whole pixels), its own range only.
  assert.deepEqual(await display.set(130), { percent: 130, scale: 160 / 120, width: 2880, height: 1620, exact: false });
  for (const bad of [99, 301, 125.5, NaN]) await assert.rejects(display.set(bad), /A scale is 100% to 300%/, String(bad));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('set: refused by Hyprland, nothing saved', async () => {
  const { display, file, dir } = harness({ evalReply: { code: 0, stdout: 'error: something\n' } });
  await assert.rejects(display.set(150), /Hyprland refused it/);
  assert.equal(fs.existsSync(file), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('display.conf: one setting changed, the other kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-display-conf-'));
  const file = path.join(dir, 'atmos', 'display.conf');
  updateDisplayConf(file, { scale: 1.5 });
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.5\n');
  updateDisplayConf(file, { autohide: true });
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.5\ntaskbar-autohide 1\n');
  updateDisplayConf(file, { scale: 200 / 120 });
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.666667\ntaskbar-autohide 1\n');
  updateDisplayConf(file, { autohide: false });
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.666667\n');
  assert.deepEqual(readDisplayConf('junk\nscale 9\ntaskbar-autohide 1'), { scale: null, autohide: true, centre: false, shellWindows: true, edgeLight: true, edgeLightStyle: 'ambient', cursorTheme: null, cursorSize: null, keyboardLayout: null, keyboardVariant: null, mouseSpeed: 100, mouseAccel: false, mouseNatural: false, mouseScroll: 100, mouseLeftHanded: false, touchpadNatural: false, touchpadTap: true });
  // The shell's windows are on unless turned off; the line written only when off.
  assert.equal(readDisplayConf('shell-windows 0\n').shellWindows, false);
  assert.equal(readDisplayConf('shell-windows 1\n').shellWindows, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the taskbar hiding itself: Hyprland keeps no space for it, saved with the scale', async () => {
  assert.equal(reservedLua(false), 'hl.monitor({ output = "", reserved_area = { bottom = 54 } })');
  assert.equal(reservedLua(true), 'hl.monitor({ output = "", reserved_area = { bottom = 0 } })');
  const { display, file, calls, dir } = harness();
  await display.set(150);
  assert.equal(display.autohide(), false);
  assert.deepEqual(await display.setAutohide(true), { autohide: true });
  assert.deepEqual(calls.at(-1), ['eval', 'hl.monitor({ output = "", reserved_area = { bottom = 0 } })']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.5\ntaskbar-autohide 1\n');
  assert.equal((await display.get()).autohide, true);
  await display.setAutohide(false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.5\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the panels centred: saved beside the rest, nothing told to Hyprland', async () => {
  const { display, file, calls, dir } = harness();
  await display.set(125);
  await display.setAutohide(true);
  const evals = calls.length;
  assert.deepEqual(display.setCentre(true), { centre: true });
  assert.equal(calls.length, evals, 'no hyprctl');
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.25\ntaskbar-autohide 1\ntaskbar-centre 1\n');
  assert.deepEqual(display.taskbar(), { autohide: true, centre: true, shellWindows: true });
  assert.deepEqual(display.setShellWindows(false), { shellWindows: false });
  assert.equal(display.taskbar().shellWindows, false);
  assert.match(fs.readFileSync(file, 'utf8'), /shell-windows 0/);
  display.setShellWindows(true);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /shell-windows/, 'on is the default: no line');
  display.setCentre(false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.25\ntaskbar-autohide 1\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

// The mouse at every scale: libinput's flat profile multiplies each count by
// 1 + sensitivity, and Hyprland moves the pointer in layout pixels (scale ×
// real ones), so one count moves 1 + sensitivity layout pixels, that is
// (1 + sensitivity) × scale real ones: 1 at every scale, as on Windows.
test('the mouse: each scale sent with sensitivity 1/scale - 1, one count a real pixel', async () => {
  const expected = { 100: 0, 125: -0.2, 150: -1 / 3, 175: -0.4, 200: -0.5 };
  for (const percent of SCALE_OPTIONS) {
    const { display, calls, dir } = harness();
    const { scale } = await display.set(percent);
    const steps = Number(/sensitivity = 120\/(\d+) - 1 \} \}\)$/.exec(calls.at(-1)[1])?.[1]);
    const sensitivity = 120 / steps - 1; // the Lua, worked out
    assert.ok(Math.abs(sensitivity - (1 / scale - 1)) < 1e-12, `${percent}%: ${sensitivity} for scale ${scale}`);
    assert.ok(Math.abs(sensitivity - expected[percent]) < 1e-6, `${percent}%: ${sensitivity}`);
    assert.ok(Math.abs((1 + sensitivity) * scale - 1) < 1e-12, `${percent}%: a count is a real pixel`);
    // 3840 real pixels across: 3840 counts at every scale (about 12.2 cm at 800 DPI).
    const counts = (3840 / scale) / (1 + sensitivity);
    assert.ok(Math.abs(counts - 3840) < 1e-6 && Math.abs(counts / 800 * 2.54 - 12.19) < 0.01, `${percent}%: ${counts} counts`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('display.conf: the cursor\'s theme and size, kept with the rest; a name with a path or quotes, or a size out of range, never', () => {
  const { readDisplayConf, displayConfText } = require('./display-scale.cjs');
  assert.deepEqual(readDisplayConf('scale 1.25\ncursor-theme BreezeX-Dark\ncursor-size 24\n'), { scale: 1.25, autohide: false, centre: false, shellWindows: true, edgeLight: true, edgeLightStyle: 'ambient', cursorTheme: 'BreezeX-Dark', cursorSize: 24, keyboardLayout: null, keyboardVariant: null, mouseSpeed: 100, mouseAccel: false, mouseNatural: false, mouseScroll: 100, mouseLeftHanded: false, touchpadNatural: false, touchpadTap: true });
  assert.equal(readDisplayConf('cursor-theme Bibata Modern Ice').cursorTheme, 'Bibata Modern Ice');
  for (const bad of ['../../etc', 'a/b', 'x"); os.exit(', '.hidden', '']) assert.equal(readDisplayConf(`cursor-theme ${bad}`).cursorTheme, null, bad);
  for (const bad of ['15', '0', '200']) assert.equal(readDisplayConf(`cursor-size ${bad}`).cursorSize, null, bad);
  assert.equal(readDisplayConf('cursor-size 23').cursorSize, 23, 'a size of your own');
  assert.equal(displayConfText({ scale: 1.25, cursorTheme: 'BreezeX-Dark', cursorSize: 32 }), 'scale 1.25\ncursor-theme BreezeX-Dark\ncursor-size 32\n');
  assert.equal(displayConfText({ cursorTheme: 'a/../b', cursorSize: 7 }), '', 'never written');
});

test('display.conf: the keyboard layout and variant, kept with the rest; only XKB\'s names, and a variant only with its layout', () => {
  const { readDisplayConf, displayConfText, updateDisplayConf } = require('./display-scale.cjs');
  const saved = readDisplayConf('scale 1.25\nkeyboard-layout us\nkeyboard-variant alt-intl\n');
  assert.equal(saved.keyboardLayout, 'us');
  assert.equal(saved.keyboardVariant, 'alt-intl');
  for (const bad of ['GB', 'gb"', 'ru,us', '../x', '']) assert.equal(readDisplayConf(`keyboard-layout ${bad}`).keyboardLayout, null, bad);
  assert.equal(readDisplayConf('keyboard-variant no"dead').keyboardVariant, null);
  assert.equal(displayConfText({ scale: 1.25, keyboardLayout: 'de', keyboardVariant: 'nodeadkeys' }), 'scale 1.25\nkeyboard-layout de\nkeyboard-variant nodeadkeys\n');
  assert.equal(displayConfText({ keyboardVariant: 'dvorak' }), '', 'a variant alone: never written');
  assert.equal(displayConfText({ keyboardLayout: 'x"y' }), '', 'never written');
  // Another setting changed later keeps it (Settings → Desktop's taskbar, the cursor).
  const file = path.join(tempDir(path.join(os.tmpdir(), 'atmos-display-conf-')), 'display.conf');
  updateDisplayConf(file, { keyboardLayout: 'fr' });
  updateDisplayConf(file, { scale: 1.5 });
  updateDisplayConf(file, { cursorSize: 32 });
  assert.equal(fs.readFileSync(file, 'utf8'), 'scale 1.5\ncursor-size 32\nkeyboard-layout fr\n');
});

test('edge light: on unless "edge-light 0", kept with the rest of display.conf; Glass border\'s line (gone 17 Dec, always on) ignored', () => {
  const { readDisplayConf, displayConfText } = require('./display-scale.cjs');
  assert.equal('liquidGlass' in readDisplayConf('liquid-glass 0\n'), false, 'no setting any more');
  assert.equal(displayConfText(readDisplayConf('scale 1.25\nliquid-glass 0\ntaskbar-autohide 1\n')), 'scale 1.25\ntaskbar-autohide 1\n', 'dropped as the file is next written, the rest kept');
  assert.equal(readDisplayConf('scale 1.25\n').edgeLight, true, 'Edge light');
  assert.equal(readDisplayConf('edge-light 0\n').edgeLight, false);
  assert.equal(displayConfText({ edgeLight: true }), '');
  assert.match(displayConfText({ edgeLight: false }), /^edge-light 0\n$/);
  // Its style (edge-light-presets.cjs): saved by name unless it's the default (Ambient); anything else read as that.
  assert.equal(readDisplayConf('edge-light-style line\n').edgeLightStyle, 'line', 'a style');
  assert.equal(readDisplayConf('edge-light-style ../../etc\n').edgeLightStyle, 'ambient', 'not a style: the default');
  assert.equal(readDisplayConf('edge-light-style halo\n').edgeLightStyle, 'ambient', 'a style gone 17 Dec: Ambient');
  assert.equal(displayConfText({ edgeLightStyle: 'line' }), 'edge-light-style line\n', 'Line, no longer the default, is saved');
  assert.equal(displayConfText({ edgeLightStyle: 'ambient' }), '');
  assert.equal(displayConfText({ edgeLightStyle: 'nope' }), '');
});

test('display.conf: the mouse (17 Dec), only what differs from Atmos\'s unasked; out of range never', () => {
  const { readDisplayConf, displayConfText } = require('./display-scale.cjs');
  const text = displayConfText({ mouseSpeed: 80, mouseAccel: true, mouseScroll: 150, mouseNatural: true, mouseLeftHanded: true, touchpadNatural: true, touchpadTap: false });
  assert.equal(text, 'mouse-speed 80\nmouse-accel 1\nmouse-scroll 150\nmouse-natural 1\nmouse-left-handed 1\ntouchpad-natural 1\ntouchpad-tap 0\n');
  assert.deepEqual(readDisplayConf(text), { ...readDisplayConf(''), mouseSpeed: 80, mouseAccel: true, mouseScroll: 150, mouseNatural: true, mouseLeftHanded: true, touchpadNatural: true, touchpadTap: false });
  assert.equal(displayConfText({ mouseSpeed: 100, mouseScroll: 100, touchpadTap: true }), '', 'as unasked: nothing written');
  for (const bad of ['24', '201', '1.5', '-50']) assert.equal(readDisplayConf(`mouse-speed ${bad}`).mouseSpeed, 100, bad);
  assert.equal(displayConfText({ mouseSpeed: 999 }), '', 'never written');
});
