'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGate, gateFs, SLOTS } = require('./files-gate.cjs');

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test('Files\' disk work: at most two calls at a time, the rest in turn', async () => {
  assert.equal(SLOTS, 2);
  const gate = createGate();
  const held = [deferred(), deferred(), deferred()];
  let started = 0;
  const runs = held.map(d => gate.run(() => { started++; return d.promise; }));
  await new Promise(setImmediate);
  assert.equal(started, 2, 'the third waits');
  assert.equal(gate.waiting, 1);
  held[0].resolve('a');
  assert.equal(await runs[0], 'a');
  await new Promise(setImmediate);
  assert.equal(started, 3, 'its turn once one ends');
  held[1].reject(Object.assign(new Error('x'), { code: 'EACCES' }));
  await assert.rejects(runs[1], { code: 'EACCES' });
  held[2].resolve('c');
  assert.equal(await runs[2], 'c');
  assert.equal(gate.busy, 0);
});

test('a call that doesn\'t answer: given up on for its caller, its slot kept until it ends (a hung mount holds two threads at most)', async () => {
  const timers = [];
  const gate = createGate({ timeoutMs: 1000, setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; }, clearTimer: timer => { if (timer) timer.cleared = true; } });
  const hung = [deferred(), deferred()];
  const runs = hung.map(d => gate.run(() => d.promise));
  const later = gate.run(() => 'never yet');
  timers[0].fn();
  await assert.rejects(runs[0], { code: 'ETIMEDOUT' });
  await new Promise(setImmediate);
  assert.equal(gate.busy, 2, 'still held');
  assert.equal(gate.waiting, 1);
  hung[0].resolve('late');
  assert.equal(await later, 'never yet', 'the next one\'s turn once it ends');
  timers[1].fn();
  await assert.rejects(runs[1], { code: 'ETIMEDOUT' });
});

test('fs.promises through the gate: every function, constants as they are', async () => {
  const calls = [];
  const fake = { constants: { O_RDONLY: 0 }, lstat: async where => { calls.push(where); return { where }; }, open: async () => ({ handle: true }) };
  const fsp = gateFs(fake);
  assert.equal(fsp.constants, fake.constants);
  assert.deepEqual(await fsp.lstat('/a'), { where: '/a' });
  assert.equal(fsp.lstat, fsp.lstat, 'one wrapper a function');
  assert.deepEqual(await fsp.open('/b'), { handle: true });
  assert.equal(typeof fsp.gate.run, 'function');
  assert.deepEqual(calls, ['/a']);
});
