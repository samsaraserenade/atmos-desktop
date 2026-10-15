'use strict';
// Checking the sources again after a check that reached none (update-retry.cjs):
// at login the network may not be up when Atmos checks, 5 s after it starts.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createUpdateRetry, RETRY_DELAYS_MS } = require('./update-retry.cjs');

function harness() {
  const timers = [];
  let checks = 0;
  const retry = createUpdateRetry({
    check: () => { checks += 1; },
    setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; },
    clearTimer: timer => { timer.cleared = true; },
  });
  const pending = () => timers.filter(timer => !timer.cleared && !timer.ran);
  const fire = () => { const [timer] = pending(); timer.ran = true; timer.fn(); return timer.ms; };
  return { retry, pending, fire, checks: () => checks };
}

test('a check that reached nothing is tried again a few times, less and less often, then left to the twice-daily one', () => {
  const h = harness();
  const waits = [];
  h.retry.afterCheck(false);
  while (h.pending().length) {
    waits.push(h.fire());
    h.retry.afterCheck(false); // offline still
  }
  assert.deepEqual(waits, [...RETRY_DELAYS_MS], '1, 2, 5 and 15 minutes after');
  assert.equal(h.checks(), RETRY_DELAYS_MS.length);
});

test('one that reaches a source stops the retries and starts the count again', () => {
  const h = harness();
  h.retry.afterCheck(false);
  h.fire();
  h.retry.afterCheck(true);
  assert.equal(h.pending().length, 0, 'nothing more to try');
  h.retry.afterCheck(false);
  assert.equal(h.pending()[0].ms, RETRY_DELAYS_MS[0], 'a later failure starts from a minute again');
});

test('the network coming up after a failed check: checked a moment after, whatever was waiting', () => {
  const h = harness();
  h.retry.network('disconnected');
  h.retry.afterCheck(false); // the check 5 s after login: no network yet
  assert.equal(h.pending()[0].ms, RETRY_DELAYS_MS[0]);
  h.retry.network('connecting');
  h.retry.network('connected');
  assert.equal(h.pending().length, 1, 'the minute\'s wait replaced');
  assert.equal(h.pending()[0].ms, 3000);
  h.fire();
  assert.equal(h.checks(), 1);
  h.retry.afterCheck(true);
  assert.equal(h.pending().length, 0);
});

test('the network coming up says nothing when the last check reached a source, or before any check', () => {
  const before = harness();
  before.retry.network('disconnected');
  before.retry.network('connected');
  assert.equal(before.pending().length, 0, 'no check yet: the one 5 s after starting will do');

  const fine = harness();
  fine.retry.afterCheck(true);
  fine.retry.network('disconnected');
  fine.retry.network('connected');
  assert.equal(fine.pending().length, 0);

  const steady = harness();
  steady.retry.network('connected');
  steady.retry.afterCheck(false);
  steady.fire();
  steady.retry.network('connected'); // the minute's reading: still connected, not a change
  assert.equal(steady.pending().length, 0);
});

test('stop() ends it', () => {
  const h = harness();
  h.retry.afterCheck(false);
  h.retry.stop();
  assert.equal(h.pending().length, 0);
  h.retry.afterCheck(false);
  h.retry.network('connected');
  assert.equal(h.pending().length, 0);
});
