'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPanelGeometry, fitOnScreen, cascade, CASCADE } = require('./panel-geometry.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

// 3840×2160 at 125%, above the taskbar (54).
const AREA = { x: 0, y: 0, width: 3072, height: 1674 };
const tmp = () => path.join(tempDir(path.join(os.tmpdir(), 'atmos-panel-geometry-')), 'panel-windows.json');
const now = () => {
  const timers = [];
  return { timers, setTimer: fn => { const timer = { fn }; timers.push(timer); return timer; }, clearTimer: timer => { if (timer) timer.cleared = true; } };
};

test('a first opening: centred at 1100×700, each one open meanwhile a step down and right', () => {
  const geometry = createPanelGeometry({ file: tmp() });
  assert.deepEqual(geometry.placeFor('terminal', AREA), { x: 986, y: 487, width: 1100, height: 700, maximized: false });
  assert.deepEqual(geometry.placeFor('finance', AREA, 1), { x: 986 + CASCADE, y: 487 + CASCADE, width: 1100, height: 700, maximized: false });
  // A small screen: nine tenths of it.
  assert.deepEqual(cascade({ x: 0, y: 0, width: 1000, height: 600 }), { x: 50, y: 30, width: 900, height: 540 });
});

test('where it was last, brought onto the screen as it is now', () => {
  const file = tmp();
  const clock = now();
  const geometry = createPanelGeometry({ file, ...clock });
  assert.equal(geometry.remember('terminal', { x: 100, y: 80, width: 900, height: 500 }), true);
  assert.deepEqual(geometry.placeFor('terminal', AREA), { x: 100, y: 80, width: 900, height: 500, maximized: false });
  clock.timers.at(-1).fn();
  // Read back by the next start.
  assert.deepEqual(createPanelGeometry({ file }).placeFor('terminal', AREA), { x: 100, y: 80, width: 900, height: 500, maximized: false });
  // A smaller screen since: no bigger than it, its title bar on it.
  assert.deepEqual(fitOnScreen({ x: 2900, y: 1600, width: 3000, height: 2000 }, { x: 0, y: 0, width: 1536, height: 810 }), { x: 0, y: 0, width: 1536, height: 810 });
  assert.deepEqual(fitOnScreen({ x: -5000, y: -40, width: 800, height: 600 }, AREA), { x: 0, y: 0, width: 800, height: 600 }, 'all of it on the screen');
  assert.deepEqual(fitOnScreen({ x: 4000, y: 3000, width: 800, height: 600 }, AREA), { x: 3072 - 800, y: 1674 - 600, width: 800, height: 600 });
  assert.deepEqual(fitOnScreen({ x: 0, y: 0, width: 100, height: 50 }, AREA), { x: 0, y: 0, width: 360, height: 240 }, 'no smaller than the least');
});

test('maximised: said so, and its place from before kept for when it comes back', () => {
  const clock = now();
  const geometry = createPanelGeometry({ file: tmp(), ...clock });
  geometry.remember('finance', { x: 200, y: 100, width: 1000, height: 600 });
  geometry.remember('finance', { x: 0, y: 0, width: 3072, height: 1674 }, { maximized: true });
  assert.deepEqual(geometry.get('finance'), { x: 200, y: 100, width: 1000, height: 600, maximized: true });
  geometry.remember('finance', { x: 200, y: 100, width: 1000, height: 600 });
  assert.equal(geometry.get('finance').maximized, false);
});

test('only what is a panel and a place: a saved file\'s odd entries dropped, an unreadable one set aside quietly', () => {
  const file = tmp();
  fs.writeFileSync(file, JSON.stringify({ format: 1, windows: {
    terminal: { x: 10, y: 20, width: 800, height: 600 },
    '../x': { x: 1, y: 1, width: 1, height: 1 },
    finance: { x: 'a', y: 0, width: 800, height: 600 },
    music: { x: 0, y: 0, width: 0, height: 600 },
    __proto__: { x: 0, y: 0, width: 10, height: 10 },
  } }));
  const geometry = createPanelGeometry({ file });
  assert.deepEqual(geometry.get('terminal'), { x: 10, y: 20, width: 800, height: 600, maximized: false });
  assert.equal(geometry.get('finance'), null);
  assert.equal(geometry.get('music'), null);
  assert.equal(geometry.remember('../x', { x: 0, y: 0, width: 10, height: 10 }), false);
  assert.equal(geometry.remember('terminal', { x: NaN, y: 0, width: 10, height: 10 }), false);
  const warned = [];
  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(createPanelGeometry({ file, warn: message => warned.push(message) }).get('terminal'), null);
  assert.equal(warned.length, 1);
});

test('nothing written when nothing changed; the last change on disk as Atmos quits', () => {
  const file = tmp();
  const clock = now();
  const geometry = createPanelGeometry({ file, ...clock });
  geometry.remember('terminal', { x: 1, y: 2, width: 800, height: 600 });
  const writes = clock.timers.length;
  geometry.remember('terminal', { x: 1, y: 2, width: 800, height: 600 });
  assert.equal(clock.timers.length, writes, 'the same again: no write');
  geometry.flush();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).windows.terminal.width, 800);
});
