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

test('reads ask the hub in the background window, as the reader, saying whether the service runs', async () => {
  const { createLocationClient } = await load();
  const relay = fakeRelay({ get: { lat: 51.5, lon: -0.12, label: 'London', mode: 'manual' } });
  const client = createLocationClient({ running: () => true, ...relay });
  assert.deepEqual(await client.get('plugin:weather'), { lat: 51.5, lon: -0.12, label: 'London', mode: 'manual' });
  assert.deepEqual(relay.asked, ['hub plugin:weather hub:location get {"running":true}']);
});

test('the hub out of reach: a read is null, never an error for the frame', async () => {
  const { createLocationClient } = await load();
  const client = createLocationClient({ running: () => true, ...fakeRelay({ get: new Error("hub:location isn't running") }) });
  assert.equal(await client.get('plugin:weather'), null);
});

test('what the service publishes goes to the hub, and again if the hub\'s window starts over; forget stops that', async () => {
  const { createLocationClient } = await load();
  const relay = fakeRelay();
  const client = createLocationClient({ running: () => true, ...relay });
  relay.push('host:ready', null);
  assert.equal(relay.asked.length, 0, 'nothing published yet: nothing sent');
  await client.publish({ lat: 1, lon: 2, label: null, mode: 'auto' });
  relay.push('host:ready', null);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(relay.asked.filter(line => / publish /.test(line)).length, 2, 'published, then again for the new window');
  client.forget();
  relay.push('host:ready', null);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(relay.asked.filter(line => / publish /.test(line)).length, 2, 'stopped: not sent again');
  assert.ok(relay.asked.some(line => / forget null$/.test(line)));
});

test('the hub\'s changes reach the frames following it here', async () => {
  const { createLocationClient } = await load();
  const relay = fakeRelay();
  const client = createLocationClient({ running: () => true, ...relay });
  const heard = [];
  const off = client.subscribe(value => heard.push(value));
  relay.push('hub:location', { lat: 3, lon: 4, label: 'Here', mode: 'manual' });
  off();
  relay.push('hub:location', null);
  assert.deepEqual(heard, [{ lat: 3, lon: 4, label: 'Here', mode: 'manual' }]);
});
