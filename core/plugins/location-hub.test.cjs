'use strict';
// The location on its way from the Location service to its readers (location-hub.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, 'location-hub.js')).href);

test('only a place on Earth, with a plain label', async () => {
  const { cleanLocation } = await load();
  assert.deepEqual(cleanLocation({ lat: 51.5, lon: -0.12, label: ' London‮ ', mode: 'manual', extra: 1 }), { lat: 51.5, lon: -0.12, label: 'London', mode: 'manual' });
  assert.equal(cleanLocation({ lat: 91, lon: 0 }), null);
  assert.equal(cleanLocation({ lat: 0, lon: 'x' }), null);
  assert.equal(cleanLocation(null), null);
  assert.equal(cleanLocation({ lat: 1, lon: 2, label: 'x'.repeat(500) }).label.length, 100);
  assert.equal(cleanLocation({ lat: 1, lon: 2 }).mode, 'auto');
});

test('read from what Location keeps; followers hear changes only', async () => {
  const { createLocationHub } = await load();
  let kept = null;
  const hub = createLocationHub({ read: async () => kept });
  const heard = [];
  const off = hub.subscribe(value => heard.push(value));
  assert.equal(await hub.get(), null);
  await hub.changed();
  assert.equal(heard.length, 0, 'none before, none now: nothing to tell');
  kept = { lat: 48.85, lon: 2.35, label: 'Paris', mode: 'manual', extra: 'not told' };
  const paris = { lat: 48.85, lon: 2.35, label: 'Paris', mode: 'manual' };
  assert.deepEqual(await hub.get(), paris);
  await hub.changed();
  await hub.changed();
  assert.deepEqual(heard, [paris], 'told once');
  kept = { lat: 'x' };
  await hub.changed();
  assert.deepEqual(heard, [paris, null], 'what isn\'t a place is none');
  off();
  kept = { lat: 1, lon: 2 };
  await hub.changed();
  assert.equal(heard.length, 2);
});
