'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { statusLines } = require('./status.cjs');
const { MINIMISED } = require('../shell/shell-windows.cjs');

test('atmos status: the theme, the volume, and your windows (never the shell\'s own), the one you\'re in marked', () => {
  assert.deepEqual(statusLines({
    theme: 'atmos-dark', volume: { percent: 40, muted: true },
    windows: [
      { kind: 'panel', app: 'Terminal', title: 'Terminal', at: [10, 20], size: [300, 400], active: true, workspace: { name: '1' } },
      { kind: 'atmos', title: 'Atmos Taskbar', at: [0, 0], size: [1, 1], workspace: { name: '1' } },
      { kind: 'native', app: null, class: 'steam', title: 'Library', at: [1, 2], size: [3, 4], active: false, workspace: { name: MINIMISED } },
    ],
  }), ['Theme: dark', 'Volume: 40%, muted', 'Windows: 2, the last used first', '* Terminal (at 10,20, 300x400)', '  steam: Library (at 1,2, 3x4, minimised)']);
  assert.deepEqual(statusLines({}), ['Windows: none'], 'what isn\'t known is left out');
  const many = statusLines({ windows: Array.from({ length: 70 }, () => ({ kind: 'native', class: 'x', title: 'é'.repeat(500) })) });
  assert.equal(many.length, 62);
  assert.ok(Buffer.byteLength(many.join('\n')) < 32000, 'within what the command reads');
});
