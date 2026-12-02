'use strict';
// The launcher's rail moving (js/shell/rail-motion.js): its springs. What moves is scripts/e2e/shell-bar.cjs's.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../shell/rail-motion.js')).href);
const stops = easing => easing.slice('linear('.length, -1).split(', ').map(Number);

test('a spring as a CSS easing: from 0 to exactly 1, overshooting by its damping', async () => {
  const { springEasing } = await load();
  assert.match(springEasing(0.62), /^linear\(0, /);
  for (const damping of [0.5, 0.62, 0.74, 0.9]) {
    const values = stops(springEasing(damping));
    assert.equal(values[0], 0);
    assert.equal(values.at(-1), 1);
    assert.equal(values.length, 41);
    assert.ok(values.every(Number.isFinite), String(damping));
  }
  const peak = damping => Math.max(...stops(springEasing(damping)));
  assert.ok(peak(0.62) > peak(0.74), 'less damping, more overshoot');
  assert.ok(peak(0.62) < 1.12 && peak(0.74) < 1.05, 'a settle, not a bounce');
  assert.ok(stops(springEasing(0.74, 10)).length === 11);
});
