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
  assert.deepEqual(powerCommand('lock'), { file: '/usr/bin/atmos-lock', args: [] });
  assert.deepEqual(powerCommand('sleep'), { file: '/usr/bin/atmos-lock', args: ['suspend'] });
  assert.deepEqual(powerCommand('logout'), { quit: true });
  assert.deepEqual(powerCommand('reboot'), { file: '/usr/bin/systemctl', args: ['reboot'] });
  assert.deepEqual(powerCommand('shutdown'), { file: '/usr/bin/systemctl', args: ['poweroff'] });
  for (const other of ['hibernate', '', null, undefined, 'toString', { action: 'lock' }]) assert.equal(powerCommand(other), null);
});

function harness({ available = true, missing = [] } = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      available,
      spawn: (file, args) => calls.push(['spawn', file, args]),
      exists: file => !missing.includes(file),
      quit: () => calls.push(['quit']),
    },
  };
}

test('runPower starts the command, or quits for logout', () => {
  const { calls, deps } = harness();
  assert.deepEqual(runPower('shutdown', deps), { ok: true });
  assert.deepEqual(runPower('logout', deps), { ok: true });
  assert.deepEqual(calls, [['spawn', '/usr/bin/systemctl', ['poweroff']], ['quit']]);
});

test('runPower refuses outside the session, and anything unknown', () => {
  const outside = harness({ available: false });
  assert.equal(runPower('shutdown', outside.deps).ok, false);
  assert.equal(runPower('logout', outside.deps).ok, false);
  assert.deepEqual(outside.calls, [], 'nothing runs, not even quit');
  const inside = harness();
  assert.match(runPower('rm -rf', inside.deps).error, /Not a power command/);
  assert.deepEqual(inside.calls, []);
});

test('runPower says so when atmos-lock is missing, or the program fails to start', () => {
  const { calls, deps } = harness({ missing: ['/usr/bin/atmos-lock'] });
  assert.match(runPower('lock', deps).error, /atmos-lock isn’t installed/);
  assert.match(runPower('sleep', deps).error, /atmos-lock isn’t installed/);
  assert.deepEqual(calls, []);
  const failing = { ...harness().deps, spawn: () => { throw new Error('boom'); } };
  assert.deepEqual(runPower('reboot', failing), { ok: false, error: 'boom' });
});
