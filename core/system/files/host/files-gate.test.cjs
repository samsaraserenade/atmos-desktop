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
  await new Promise(setImmediate);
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

test('what changes the disk: begun, waited for however long; still waiting its turn when given up on, never made', async () => {
  const timers = [];
  const options = { slots: 1, timeoutMs: 1000, setTimer: fn => { const timer = { fn }; timers.push(timer); return timer; }, clearTimer: timer => { if (timer) timer.fn = () => {}; } };
  const slow = deferred(), made = [];
  const fsp = gateFs({ unlink: where => { made.push(where); return slow.promise; }, lstat: async () => ({}) }, options);
  const begun = fsp.unlink('/a');
  const queued = fsp.unlink('/b');
  await new Promise(setImmediate);
  for (const timer of timers) timer.fn();
  await assert.rejects(queued, { code: 'ETIMEDOUT' });
  slow.resolve('gone');
  assert.equal(await begun, 'gone', 'its own end, not a guess');
  await fsp.lstat('/c');
  assert.deepEqual(made, ['/a'], 'the one given up on was never made');
  assert.equal(fsp.gate.busy, 0);
});

test('a drive slower than the gate\'s limit never loses a file being renamed or trashed', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const P = require('./files-paths.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-files-gate-'));
  try {
    const slowly = { ...fs.promises, unlink: async where => { await new Promise(resolve => setTimeout(resolve, 80)); return fs.promises.unlink(where); } };
    fs.writeFileSync(path.join(dir, 'a'), 'mine');
    await P.renameNoReplace(gateFs(slowly, { timeoutMs: 40 }), path.join(dir, 'a'), path.join(dir, 'b')).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.deepEqual(fs.readdirSync(dir), ['b']);
    assert.equal(fs.readFileSync(path.join(dir, 'b'), 'utf8'), 'mine');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a file opened too late for its caller is closed again; a read given up on while it waited is never made', async () => {
  const timers = [];
  const gate = createGate({ slots: 1, timeoutMs: 1000, setTimer: fn => { const timer = { fn }; timers.push(timer); return timer; }, clearTimer: () => {} });
  const slow = deferred();
  let closed = 0, read = 0;
  const opening = gate.run(() => slow.promise);
  const waiting = gate.run(() => { read++; });
  await new Promise(setImmediate);
  timers.forEach(timer => timer.fn());
  await assert.rejects(opening, { code: 'ETIMEDOUT' });
  await assert.rejects(waiting, { code: 'ETIMEDOUT' });
  slow.resolve({ close: async () => { closed++; } });
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.deepEqual([closed, read, gate.busy], [1, 0, 0]);
});
