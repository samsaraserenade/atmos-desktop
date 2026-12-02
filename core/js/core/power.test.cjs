'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { POWER_ACTIONS, powerAvailable, powerCommand, runPower } = require('./power.cjs');

test('only in the Atmos session on Linux', () => {
  assert.equal(powerAvailable({ platform: 'linux', env: { ATMOS_SESSION: '1' } }), true);
  assert.equal(powerAvailable({ platform: 'linux', env: {} }), false);
  assert.equal(powerAvailable({ platform: 'win32', env: { ATMOS_SESSION: '1' } }), false);
});

test('each action, by full paths; sleep locks first', () => {
  assert.deepEqual(POWER_ACTIONS, ['lock', 'sleep', 'logout', 'reboot', 'shutdown']);
  assert.deepEqual(powerCommand('lock'), { file: '/usr/bin/atmos-lock', args: [], wait: true });
  assert.deepEqual(powerCommand('sleep'), { file: '/usr/bin/atmos-lock', args: ['suspend'], wait: true });
  assert.deepEqual(powerCommand('logout'), { quit: true });
  assert.deepEqual(powerCommand('reboot'), { file: '/usr/bin/systemctl', args: ['reboot'] });
  assert.deepEqual(powerCommand('shutdown'), { file: '/usr/bin/systemctl', args: ['poweroff'] });
  for (const other of ['hibernate', '', null, undefined, 'toString', { action: 'lock' }]) assert.equal(powerCommand(other), null);
});

function harness({ available = true, missing = [], ran = { code: 0, stderr: '' } } = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      available,
      spawn: (file, args) => calls.push(['spawn', file, args]),
      run: async (file, args, options) => { calls.push(['run', file, args, options]); return ran; },
      exists: file => !missing.includes(file),
      quit: () => calls.push(['quit']),
    },
  };
}

test('runPower starts the command, or quits for logout', async () => {
  const { calls, deps } = harness();
  assert.deepEqual(await runPower('shutdown', deps), { ok: true });
  assert.deepEqual(await runPower('logout', deps), { ok: true });
  assert.deepEqual(calls, [['spawn', '/usr/bin/systemctl', ['poweroff']], ['quit']]);
});

test('a shutdown has the animation first, waits for it, and says whether it went; nothing else does', async () => {
  const order = [];
  const deps = {
    available: true,
    exists: () => true,
    spawn: file => { order.push(`spawn ${file}`); },
    run: async () => { order.push('run'); return { code: 0 }; },
    quit: () => order.push('quit'),
    before: async () => { order.push('before'); await new Promise(resolve => setTimeout(resolve, 5)); order.push('before done'); },
    after: started => order.push(`after ${started}`),
  };
  assert.deepEqual(await runPower('shutdown', deps), { ok: true });
  assert.deepEqual(order, ['before', 'before done', 'spawn /usr/bin/systemctl', 'after true']);
  for (const [action, only] of [['reboot', ['spawn /usr/bin/systemctl']], ['lock', ['run']], ['sleep', ['run']], ['logout', ['quit']]]) {
    order.length = 0;
    assert.deepEqual(await runPower(action, deps), { ok: true });
    assert.deepEqual(order, only, action);
  }
  // It couldn't start: the desktop's given back.
  order.length = 0;
  const failed = await runPower('shutdown', { ...deps, spawn: () => { throw new Error('boom'); } });
  assert.deepEqual(failed, { ok: false, error: 'boom' });
  assert.deepEqual(order, ['before', 'before done', 'after false']);
  // An animation that fails never stops it.
  order.length = 0;
  assert.deepEqual(await runPower('shutdown', { ...deps, before: async () => { throw new Error('no'); } }), { ok: true });
  assert.deepEqual(order, ['spawn /usr/bin/systemctl', 'after true']);
  // Refused before anything's shown.
  order.length = 0;
  assert.equal((await runPower('shutdown', { ...deps, available: false })).ok, false);
  assert.equal((await runPower('shutdown', { ...deps, exists: () => false })).ok, false);
  assert.deepEqual(order, []);
});

test('runPower refuses outside the session, and anything unknown', async () => {
  const outside = harness({ available: false });
  assert.equal((await runPower('shutdown', outside.deps)).ok, false);
  assert.equal((await runPower('logout', outside.deps)).ok, false);
  assert.deepEqual(outside.calls, [], 'nothing runs, not even quit');
  const inside = harness();
  assert.match((await runPower('rm -rf', inside.deps)).error, /Not a power command/);
  assert.deepEqual(inside.calls, []);
});

test('runPower says so when atmos-lock is missing, or the program fails to start', async () => {
  const { calls, deps } = harness({ missing: ['/usr/bin/atmos-lock'] });
  assert.match((await runPower('lock', deps)).error, /atmos-lock isn’t installed/);
  assert.match((await runPower('sleep', deps)).error, /atmos-lock isn’t installed/);
  assert.deepEqual(calls, []);
  const failing = { ...harness().deps, spawn: () => { throw new Error('boom'); } };
  assert.deepEqual(await runPower('reboot', failing), { ok: false, error: 'boom' });
});

test('lock and sleep wait for atmos-lock, and a lock that didn’t take is said', async () => {
  const locked = harness();
  assert.deepEqual(await runPower('lock', locked.deps), { ok: true });
  assert.deepEqual(locked.calls[0].slice(0, 3), ['run', '/usr/bin/atmos-lock', []]);
  assert.ok(locked.calls[0][3].timeoutMs >= 5000, 'longer than atmos-lock takes to give up');
  const refused = harness({ ran: { code: 1, stderr: "atmos-lock: hyprlock isn't installed\n" } });
  const lock = await runPower('lock', refused.deps);
  assert.equal(lock.ok, false);
  assert.match(lock.error, /couldn’t be locked: hyprlock isn't installed/);
  const sleep = await runPower('sleep', refused.deps);
  assert.match(sleep.error, /couldn’t be locked.*didn’t sleep/);
  const silent = harness({ ran: { code: 1, stderr: '' } });
  assert.equal((await runPower('lock', silent.deps)).error, 'The screen couldn’t be locked');
  const hung = harness({ ran: { code: null, stderr: '', timedOut: true } });
  assert.match((await runPower('lock', hung.deps)).error, /didn’t answer/);
  assert.deepEqual(await runPower('sleep', hung.deps), { ok: true }, 'asleep: atmos-lock suspends only once locked');
  const thrown = { ...harness().deps, run: async () => { throw new Error('no'); } };
  assert.deepEqual(await runPower('lock', thrown), { ok: false, error: 'no' });
});
