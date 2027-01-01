'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWindowLook } = require('./window-look.cjs');
const { TASKBAR_HEIGHT, lua } = require('../windows/hypr.cjs');

function setup({ shell = true, screen = { width: 1920, height: 1080 }, hides = false } = {}) {
  const said = [], desktop = [], pages = [], settled = [];
  let reads = 0, fails = false, list = [];
  const page = { contents: { isDestroyed: () => false, send: (...args) => pages.push(args) } };
  const adopted = { adopted: true };
  const look = createWindowLook({
    hyprEval: async line => { said.push(line); if (fails) throw new Error('gone'); return 'ok'; },
    isShell: () => shell, screen: () => screen, windows: () => ({ list: () => list }),
    panels: () => ({ pageOf: id => (id === 'settings' ? adopted : page), settle: (id, how) => settled.push([id, how]) }),
    readAutohide: () => { reads++; if (hides === null) throw new Error('no session'); return hides; },
    edgeLight: () => ({ on: true, style: 'white' }), tones: () => null, tellDesktopSquare: (...args) => desktop.push(args),
  });
  return { look, said, desktop, pages, settled, reads: () => reads, fail: on => { fails = on; }, list: next => { list = next; } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('the work area: above the taskbar, all of it while that hides; the setting read once', () => {
  const { look, reads } = setup();
  assert.deepEqual(look.workArea(), { x: 0, y: 0, width: 1920, height: 1080 - TASKBAR_HEIGHT });
  look.workArea();
  assert.equal(reads(), 1);
  look.autohideSaved(true);
  assert.equal(look.workArea().height, 1080);
  assert.equal(setup({ hides: null }).look.workArea().height, 1080 - TASKBAR_HEIGHT, 'unread: never hides');
  assert.deepEqual(setup({ screen: null }).look.workArea(), { x: 0, y: 0, width: 1600, height: 900 });
});

test('the kept space, then the work area', async () => {
  const { look, said } = setup();
  look.tellKeptSpace();
  await tick();
  assert.deepEqual(said, [lua.reserved(false), lua.workArea(look.workArea())]);
});

test('blur, corners and shadow: said on a change only, again if refused, nothing outside the shell', async () => {
  const { look, said, fail } = setup();
  look.tellBlur(12); look.tellBlur(12.2); look.tellBlur(900);
  assert.deepEqual(said.splice(0), [lua.blur(12), lua.blur(60)]);
  assert.equal(look.blur, 60);
  look.tellCorners(8); look.tellCorners(8);
  look.tellShadow(['windows'], ['foot']); look.tellShadow(['windows'], ['foot']); look.tellShadow('nonsense');
  assert.deepEqual(said.splice(0), [lua.corners(8), lua.shadow(['windows'], ['foot'])]);
  fail(true); look.tellCorners(4); await tick(); fail(false); look.tellCorners(4);
  assert.deepEqual(said.splice(0), [lua.corners(4), lua.corners(4)]);
  const off = setup({ shell: false });
  off.look.tellBlur(5); off.look.tellCorners(5); off.look.tellShadow(['windows']); off.look.tellBars({});
  assert.deepEqual(off.said, []);
});

test('a config reload: shadow and corners again, and only what was ever said', () => {
  const { look, said } = setup();
  look.reloaded();
  assert.deepEqual(said, []);
  look.tellCorners(10); look.tellShadow(['taskbar'], []);
  said.length = 0;
  look.reloaded();
  assert.deepEqual(said.splice(0), [lua.shadow(['taskbar'], []), lua.corners(10)]);
  look.tellShade('light'); look.tellShade('light'); look.reloaded();
  assert.deepEqual(said.splice(0), [lua.shadowShade(true), lua.shadow(['taskbar'], []), lua.shadowShade(true), lua.corners(10)], 'light: softer, said once, and again after a reload');
  look.tellShade('dark'); look.reloaded();
  assert.deepEqual(said, [lua.shadowShade(false), lua.shadow(['taskbar'], []), lua.corners(10)], 'dark: the config\'s own');
});

test('title bars: the theme said once, again as it changes', () => {
  const { look, said } = setup();
  const theme = { tokens: { ink: '236,238,242', surface: '20,20,24' }, accent: '#6096ff', shellOpacity: 0.6, theme: 'dark', font: 'Inter' };
  look.tellBars(theme); look.tellBars({ ...theme });
  assert.equal(said.length, 1);
  look.tellBars({ ...theme, shellOpacity: 1 });
  assert.equal(said.length, 2);
  look.tellBars(null); look.tellBars({});
  assert.equal(said.length, 2);
});

test('Atmos\'s windows squared while maximised, snapped or fullscreen, each told as it changes', () => {
  const { look, list, pages, desktop, settled } = setup();
  const area = look.workArea();
  const window = (at, size, extra = {}) => ({ kind: 'panel', panel: 'files', address: '0x1', at, size, fullscreen: 0, ...extra });
  list([window([100, 100], [800, 600])]); look.tellSquare(); look.tellSquare();
  assert.deepEqual(pages.splice(0), [['panel-window:square', false, false]]);
  list([window([1, 0], [area.width, area.height - 1])]); look.tellSquare();
  assert.deepEqual(pages.splice(0), [['panel-window:square', true, true]]);
  assert.deepEqual(settled.at(-1), ['files', { fullscreen: false }]);
  list([window([0, 0], [area.width / 2, area.height])]); look.tellSquare();
  assert.deepEqual(pages.splice(0), [['panel-window:square', true, false]]);
  list([window([0, 0], [1920, 1080], { fullscreen: 2 })]); look.tellSquare();
  assert.deepEqual(settled.at(-1), ['files', { fullscreen: true }]);
  list([window([5, 5], [300, 300], { panel: 'settings', address: '0x2' })]); look.tellSquare();
  assert.deepEqual(desktop, [['settings', false, false]]);
});
