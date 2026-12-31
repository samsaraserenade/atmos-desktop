'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPageRecovery } = require('./page-recovery.cjs');

test('a crashed page is loaded again at once; one that keeps crashing, ever slower; one ended on purpose, not', () => {
  let at = 1e6, loads = 0, pending = null;
  const waits = [];
  const recovery = createPageRecovery({ reload: () => { loads += 1; }, now: () => at, warn() {}, setTimer: (fn, ms) => { waits.push(ms); pending = fn; } });
  const settle = () => { at += waits.at(-1); pending(); };
  recovery.gone('clean-exit');
  assert.equal(waits.length, 0);
  for (let i = 0; i < 6; i++) { recovery.gone('crashed'); recovery.gone('crashed'); settle(); at += 500; }
  assert.deepEqual(waits, [0, 2000, 10000, 60000, 60000, 60000], 'said twice, loaded once');
  assert.equal(loads, 6);
  at += 61000; // it stayed up a minute
  recovery.gone('oom'); settle();
  assert.equal(waits.at(-1), 0);
});
