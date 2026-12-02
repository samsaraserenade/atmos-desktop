'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readEffectsReport, createEffectsWatch, IDLE_MS, MOVING_MS } = require('./effects-scene.cjs');
const { lua } = require('./hypr.cjs');

test('hyprland.lua\'s report is read as rectangles with addresses, checked, at most 64; anything else is no report', () => {
  assert.deepEqual(readEffectsReport('error: atmos-effects 0 1674 0xa1,10,20,800,600;0xb2,-5,0,300,200'), {
    fullscreen: false, floor: 1674, workspace: null, windows: [{ address: '0xa1', stable: null, x: 10, y: 20, width: 800, height: 600 }, { address: '0xb2', stable: null, x: -5, y: 0, width: 300, height: 200 }],
  });
  assert.deepEqual(readEffectsReport('atmos-effects 0 1674 0xa1:402653187,10,20,800,600;0xb2:0,1,1,1,1;0xc3:x,1,1,1,1').windows,
    [{ address: '0xa1', stable: '402653187', x: 10, y: 20, width: 800, height: 600 }, { address: '0xb2', stable: null, x: 1, y: 1, width: 1, height: 1 }],
    'with its stable id (contract 7); 0 is none; anything else not a window');
  assert.deepEqual(readEffectsReport('atmos-effects 1 -1 '), { fullscreen: true, floor: null, workspace: null, windows: [] }, 'a fullscreen window, the taskbar away (an older hyprland.lua: no workspace)');
  assert.deepEqual(readEffectsReport('atmos-effects 0 1674 w3 0xa1:7,1,2,3,4'), { fullscreen: false, floor: 1674, workspace: 3, windows: [{ address: '0xa1', stable: '7', x: 1, y: 2, width: 3, height: 4 }] }, 'the shown workspace\'s id (contract 8)');
  assert.deepEqual(readEffectsReport('atmos-effects 0 1674 w-98 ').workspace, -98, 'a special one');
  assert.deepEqual(readEffectsReport('atmos-effects 0 100 0xa,1,2,3;0xb,4,5,0,6;0xc,7,8,9,10;nope,1,2,3,4;0xd,x,1,2,3').windows, [{ address: '0xc', stable: null, x: 7, y: 8, width: 9, height: 10 }], 'malformed and empty ones dropped');
  const many = Array.from({ length: 80 }, (_, i) => `0x${i.toString(16)},${i},0,10,10`).join(';');
  assert.equal(readEffectsReport(`atmos-effects 0 100 ${many}`).windows.length, 64);
  assert.equal(readEffectsReport('ok'), null, 'an older hyprland.lua, or a stand-in');
  assert.equal(readEffectsReport(''), null);
  assert.equal(lua.effectsReport(), 'if atmosEffects and atmosEffects.report then atmosEffects.report() end', 'fixed text: nothing goes in');
});

/** A watch with its timer in the test's hands. */
function harness({ area = { x: 0, y: 0, width: 2782, height: 1674 } } = {}) {
  const told = [];
  const state = { answer: 'atmos-effects 0 1674 ', next: null, delay: null, now: 1000 };
  const watch = createEffectsWatch({
    ask: async () => (typeof state.answer === 'function' ? state.answer() : state.answer),
    tell: scene => told.push(scene),
    area: () => area,
    setTimer: (fn, delay) => { state.next = fn; state.delay = delay; return 1; },
    clearTimer: () => { state.next = null; },
    warn: () => { state.warned = (state.warned || 0) + 1; },
    now: () => state.now,
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const tick = async () => { const fn = state.next; state.next = null; fn?.(); await settle(); };
  return { told, state, watch, settle, tick };
}

test('the windows in the effects\' window\'s coordinates (the work area), each with an id of the effects\' own: the same as it moves, never its address, never given again', async () => {
  const { told, state, watch, settle, tick } = harness({ area: { x: 290, y: 0, width: 2782, height: 1674 } });
  state.answer = 'atmos-effects 0 1674 0xa1,400,300,1000,700';
  watch.start(); await settle();
  assert.deepEqual(told.at(-1), { shown: true, floor: 1674, workspace: null, windows: [{ id: 1, x: 110, y: 300, width: 1000, height: 700 }] }, 'beside a sidebar on the left');
  assert.ok(!JSON.stringify(told).includes('0xa1'), 'never the address');
  state.answer = 'atmos-effects 0 1674 0xa1,500,350,1000,700;0xb2,0,0,10,10';
  await tick();
  assert.deepEqual(told.at(-1).windows.map(window => window.id), [1, 2], 'moved: the same id; a new one: its own');
  state.answer = 'atmos-effects 0 1674 0xb2,0,0,10,10';
  await tick();
  state.answer = 'atmos-effects 0 1674 0xb2,0,0,10,10;0xa1,1,1,10,10';
  await tick();
  assert.deepEqual(told.at(-1).windows.map(window => window.id), [2, 3], 'an address seen again after it went: a new id');
  assert.equal(watch.stableOf(2), null, 'no stable id from an older hyprland.lua');
  watch.stop();
});

test('known by its stable id: the same id while it\'s away (another workspace) and back; forgotten after half an hour away; its stable id for its art', async () => {
  const { told, state, watch, settle, tick } = harness();
  state.answer = 'atmos-effects 0 1674 0xa1:7,0,0,100,100;0xb2:8,0,0,50,50';
  watch.start(); await settle();
  assert.deepEqual(told.at(-1).windows.map(window => window.id), [1, 2]);
  assert.equal(watch.stableOf(1), '7');
  assert.ok(!JSON.stringify(told).includes(':7'), 'never the stable id to the effect');
  state.answer = 'atmos-effects 0 1674 ';
  await tick();
  state.now += 60 * 1000;
  state.answer = 'atmos-effects 0 1674 0xa1:7,0,0,100,100;0xc9:9,0,0,50,50';
  await tick();
  assert.deepEqual(told.at(-1).windows.map(window => window.id), [1, 3], 'back after a minute: its id again');
  assert.equal(watch.stableOf(2), '8', 'still known while away');
  state.now += 31 * 60 * 1000;
  state.answer = 'atmos-effects 0 1674 0xb2:8,0,0,50,50';
  await tick();
  assert.deepEqual(told.at(-1).windows.map(window => window.id), [2], 'seen again in time');
  state.now += 31 * 60 * 1000;
  await tick();
  assert.equal(watch.stableOf(1), null, 'away over half an hour: forgotten');
  state.answer = 'atmos-effects 0 1674 0xa1:10,0,0,100,100';
  await tick();
  assert.deepEqual(told.at(-1).windows.map(window => window.id), [4], 'a new window at an old address: a new id');
  watch.stop();
});

test('told only what changed; quickly while something moves, slowly once it has settled; not shown under a fullscreen window or while locked', async () => {
  const { told, state, watch, settle, tick } = harness();
  state.answer = 'atmos-effects 0 1674 0xa1,0,0,100,100';
  watch.start(); await settle();
  assert.equal(told.length, 1);
  assert.equal(state.delay, MOVING_MS, 'just changed: asked again soon');
  for (let i = 0; i < 25; i++) await tick();
  assert.equal(told.length, 1, 'the same again: nothing said');
  assert.equal(state.delay, IDLE_MS, 'a second without a change: slowly');
  state.answer = 'atmos-effects 0 1674 0xa1,10,0,100,100';
  await tick();
  assert.equal(told.length, 2);
  assert.equal(state.delay, MOVING_MS, 'moving again: quickly');
  state.answer = 'atmos-effects 1 -1 ';
  await tick();
  assert.deepEqual(told.at(-1), { shown: false, floor: null, workspace: null, windows: [] }, 'a fullscreen window: not shown');
  state.answer = 'atmos-effects 0 1674 ';
  await tick();
  watch.locked(true);
  assert.equal(told.at(-1).shown, false, 'locked');
  watch.locked(false);
  assert.equal(told.at(-1).shown, true);
  assert.deepEqual(watch.scene(), told.at(-1), 'the last told, for a frame just made');
  watch.stop();
  assert.equal(state.next, null, 'not asked any more');
});

test('an answer that can\'t be read changes nothing, and a failure is said once', async () => {
  const { told, state, watch, settle, tick } = harness();
  state.answer = 'atmos-effects 0 10 0xa1,1,1,1,1';
  watch.start(); await settle();
  state.answer = 'ok';
  await tick();
  state.answer = () => { throw new Error('hyprctl gone'); };
  await tick(); await tick();
  assert.equal(told.length, 1);
  assert.equal(state.warned, 1);
  assert.notEqual(state.next, null, 'still asking');
  watch.stop();
});

test('stopped and started again while an ask is out (the effects\' window closed, another opened): one run of asks, not two', async () => {
  const told = [];
  const timers = [];
  let asks = 0;
  let answer = null;
  const watch = createEffectsWatch({
    ask: () => { asks += 1; return new Promise(resolve => { answer = resolve; }); },
    tell: scene => told.push(scene),
    area: () => ({ x: 0, y: 0, width: 100, height: 100 }),
    setTimer: fn => { timers.push(fn); return timers.length; },
    clearTimer: () => {},
    warn: () => {},
  });
  watch.start();
  const first = answer;
  watch.stop();
  watch.start();
  assert.equal(asks, 2);
  first('atmos-effects 0 100 0xa1,0,0,10,10');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(told.length, 0, 'the stopped run\'s answer isn\'t told');
  assert.equal(timers.length, 0, 'and it asks no more');
  answer('atmos-effects 0 100 0xa1,0,0,10,10');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(told.length, 1);
  assert.equal(timers.length, 1, 'one run asking on');
});
