'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('./location-client.js');

/** A fake relay: the hub's answers, what was asked, and pushes to deliver. */
function fakeRelay(answers = {}) {
  const asked = [];
  const pushes = new Map();
  return {
    asked,
    request: async (kind, caller, target, payload) => {
      asked.push(`${kind} ${caller} ${target} ${payload.op} ${JSON.stringify(payload.args)}`);
      if (answers[payload.op] instanceof Error) throw answers[payload.op];
      return answers[payload.op] ?? null;
    },
    onPush: (topic, fn) => pushes.set(topic, fn),
    push: (topic, value) => pushes.get(topic)?.(value),
  };
}

test('reads ask the hub in the desktop window, as the reader', async () => {
  const { createLocationClient } = await load();
  const relay = fakeRelay({ get: { lat: 51.5, lon: -0.12, label: 'London', mode: 'manual' } });
  const client = createLocationClient(relay);
  assert.deepEqual(await client.get('plugin:weather'), { lat: 51.5, lon: -0.12, label: 'London', mode: 'manual' });
  assert.deepEqual(relay.asked, ['hub plugin:weather hub:location get null']);
});

test('the hub out of reach: a read is null, never an error for the frame', async () => {
  const { createLocationClient } = await load();
  const client = createLocationClient(fakeRelay({ get: new Error("hub:location isn't running") }));
  assert.equal(await client.get('plugin:weather'), null);
});

test('the hub\'s changes reach the frames following it here', async () => {
  const { createLocationClient } = await load();
  const relay = fakeRelay();
  const client = createLocationClient(relay);
  const heard = [];
  const off = client.subscribe(value => heard.push(value));
  relay.push('hub:location', { lat: 3, lon: 4, label: 'Here', mode: 'manual' });
  off();
  relay.push('hub:location', null);
  assert.deepEqual(heard, [{ lat: 3, lon: 4, label: 'Here', mode: 'manual' }]);
});
