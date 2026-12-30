'use strict';
// Where a menu goes in its window (menu-position.js): at the pointer, flipped
// when it would cross an edge, then kept inside, 8 points from each edge.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, 'menu-position.js')).href);
// The sidebar's own window on a 3840×2160 screen at 125%: 290 × (1728 − the taskbar's 54).
const SIDEBAR = { viewWidth: 290, viewHeight: 1674 };
const SCREEN = { viewWidth: 3072, viewHeight: 1728 };
const MENU = { width: 250, height: 300 };

test('at the pointer when it fits', async () => {
  const { menuPosition } = await load();
  assert.deepEqual(menuPosition({ x: 20, y: 40, ...MENU, ...SIDEBAR }), { left: 20, top: 40, maxHeight: null });
  assert.deepEqual(menuPosition({ x: 1000, y: 500, ...MENU, ...SCREEN }), { left: 1000, top: 500, maxHeight: null });
});

test('in the sidebar\'s window: never past either edge, wherever it was opened (it was cut off on the left)', async () => {
  const { menuPosition } = await load();
  for (const x of [0, 10, 50, 100, 145, 200, 280, 290]) {
    const { left } = menuPosition({ x, y: 100, ...MENU, ...SIDEBAR });
    assert.ok(left >= 8 && left + MENU.width <= SIDEBAR.viewWidth - 8, `opened at ${x}: ${left}…${left + MENU.width}`);
  }
  // Flipped when that fits better: at its right edge, it opens to the left of the pointer.
  assert.equal(menuPosition({ x: 280, y: 100, width: 120, height: 100, ...SIDEBAR }).left, 160);
});

test('near the bottom it opens upward; near the right, leftward; on a 3072×1728 screen', async () => {
  const { menuPosition } = await load();
  assert.deepEqual(menuPosition({ x: 3060, y: 1700, ...MENU, ...SCREEN }), { left: 2810, top: 1400, maxHeight: null });
  // Flipped up but taller than the space above: kept on the screen.
  assert.equal(menuPosition({ x: 100, y: 200, width: 250, height: 1600, ...SCREEN }).top, 120);
});

test('taller than its window: as tall as fits, from the top margin', async () => {
  const { menuPosition } = await load();
  assert.deepEqual(menuPosition({ x: 20, y: 300, width: 250, height: 800, viewWidth: 290, viewHeight: 600 }), { left: 20, top: 8, maxHeight: 584 });
});

test('wider than its window: from the left margin', async () => {
  const { menuPosition } = await load();
  assert.equal(menuPosition({ x: 150, y: 10, width: 400, height: 100, ...SIDEBAR }).left, 8);
});
