'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { hasTouchpad, createMouseSettings } = require('./mouse-settings.cjs');
const { lua } = require('../../js/core/hypr.cjs');

function harness({ scale = 1.25, devices = { mice: [{ name: 'logitech-g-pro' }] }, answer = 'ok' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-mouse-'));
  const file = path.join(dir, 'atmos', 'display.conf');
  const calls = [];
  const run = async (_file, args) => {
    calls.push(args);
    if (args[0] === 'monitors') return { code: 0, stdout: JSON.stringify([{ name: 'DP-1', width: 2560, height: 1440, scale, focused: true }]) };
    if (args[0] === 'devices') return { code: 0, stdout: JSON.stringify(devices) };
    return { code: 0, stdout: answer };
  };
  return { mouse: createMouseSettings({ run, file, hyprctl: 'hyprctl' }), calls, file, dir };
}

test('the mouse unasked (17 Dec): raw 1:1 as always, no touchpad rows without one', async () => {
  const { mouse, dir } = harness();
  const state = await mouse.get();
  assert.deepEqual({ ...state, ranges: undefined }, { speed: 100, accel: false, scroll: 100, natural: false, leftHanded: false, touchpadNatural: false, touchpadTap: true, touchpad: false, ranges: undefined });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a change: applied through hyprctl eval at the scale now, saved for the next login, the rest kept', async () => {
  const { mouse, calls, file, dir } = harness({ scale: 1.25 });
  const result = await mouse.set({ speed: 80, natural: true });
  assert.equal(result.applied.hyprland, true);
  const sent = calls.find(args => args[0] === 'eval')[1];
  assert.match(sent, /accel_profile = "flat"/);
  assert.match(sent, /sensitivity = math\.max\(-1, math\.min\(1, 80\*120\/\(100\*150\) - 1\)\)/);
  assert.match(sent, /natural_scroll = true, left_handed = false/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'mouse-speed 80\nmouse-natural 1\n');
  await mouse.set({ accel: true });
  assert.equal(fs.readFileSync(file, 'utf8'), 'mouse-speed 80\nmouse-accel 1\nmouse-natural 1\n');
  await mouse.set({ speed: 100, accel: false, natural: false });
  assert.equal(fs.readFileSync(file, 'utf8'), '', 'back as unasked: nothing kept');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('only checked values go in: a speed out of range, a string, never', async () => {
  const { mouse, calls, dir } = harness();
  for (const bad of [{ speed: 300 }, { speed: '80' }, { scroll: 10 }, { accel: 'yes' }, { natural: 1 }]) await assert.rejects(mouse.set(bad));
  assert.equal(calls.filter(args => args[0] === 'eval').length, 0);
  assert.throws(() => lua.mouse({ speed: 80.5 }, 120));
  assert.throws(() => lua.mouse({ scroll: 1000 }, 120));
  assert.equal(lua.pointer(150), 'hl.config({ input = { sensitivity = 120/150 - 1 } })', 'unasked: the same Lua as ever');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a touchpad is found among the pointers by its name', () => {
  assert.equal(hasTouchpad(JSON.stringify({ mice: [{ name: 'syna2ba6:00-06cb:ce44-touchpad' }] })), true);
  assert.equal(hasTouchpad(JSON.stringify({ mice: [{ name: 'apple-inc.-magic-trackpad' }] })), true);
  assert.equal(hasTouchpad(JSON.stringify({ mice: [{ name: 'logitech-g-pro' }] })), false);
  assert.equal(hasTouchpad('not json'), false);
});
