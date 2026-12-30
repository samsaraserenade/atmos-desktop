'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { wallpaperHidden } = require('./wallpaper-visibility.cjs');

const area = { x: 0, y: 0, width: 2782, height: 1674 };
const desktop = { address: '0xa1', kind: 'atmos', pid: 7, title: 'ATMOS', at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, fullscreen: 0 };
const taskbar = { address: '0xa2', kind: 'atmos', pid: 7, title: 'Atmos Taskbar', at: [0, 1674], size: [3072, 54], workspace: { id: 1, name: '1' }, fullscreen: 0, pinned: true };
const foot = { address: '0xb1', kind: 'native', class: 'foot', title: 'foot', at: [100, 100], size: [800, 600], workspace: { id: 1, name: '1' }, fullscreen: 0 };
const run = (list, active, extra = {}) => wallpaperHidden({ list, active, selfPid: 7, area, ...extra });

test('seen: the desktop with windows over part of it, the shell\'s windows anywhere', () => {
  assert.equal(run([desktop, taskbar, foot], '0xb1'), null);
  assert.equal(run([desktop, taskbar], '0xa1'), null);
});

test('not seen: a fullscreen window with the keyboard, another workspace, a window over all of the work area, the screen locked', () => {
  assert.match(run([desktop, { ...foot, fullscreen: 2, class: 'momentum' }], '0xb1'), /fullscreen window has the keyboard \(momentum\)/);
  assert.match(run([desktop, { ...foot, workspace: { id: 2, name: '2' } }], '0xb1'), /workspace 2 is shown/);
  assert.match(run([desktop, { ...foot, at: [0, 0], size: [2782, 1674] }], '0xb1'), /covered by "foot"/, 'maximised (Atmos\'s way)');
  assert.match(run([desktop, { ...foot, kind: 'panel', title: 'Music', at: [0, 0], size: [2782, 1674] }], '0xa1'), /covered by "Music"/, 'a panel\'s window too, whoever has the keyboard');
  assert.equal(run([desktop, { ...foot, at: [0, 0], size: [2782, 1600] }], '0xb1'), null, 'not all of it');
  assert.equal(run([desktop, { ...foot, at: [0, 0], size: [2782, 1674], workspace: { id: -98, name: 'special:atmos-minimised' } }], '0xa1'), null, 'minimised');
  assert.equal(run([desktop, { ...foot, at: [0, 0], size: [2782, 1674], workspace: { id: 2, name: '2' } }], '0xa1'), null, 'on another workspace, while the desktop\'s is shown');
  assert.equal(run([desktop, foot], '0xb1', { locked: true }), 'the screen is locked');
});
