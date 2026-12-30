'use strict';
// A shell popup losing the keyboard (keyboard-grace.js): in its first 600 ms
// it takes it back, once; after that, or a second time, it closes.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, 'keyboard-grace.js')).href);

async function popup() {
  const { keyboardGrace, GRACE_MS } = await load();
  const said = [];
  let clock = 1000;
  let open = false;
  const grace = keyboardGrace({ isOpen: () => open, refocus: () => { said.push('refocus'); }, leave: () => said.push('leave'), now: () => clock });
  return { grace, said, GRACE_MS, open: () => { open = true; grace.opened(); }, close: () => { open = false; }, at: ms => { clock = 1000 + ms; } };
}

test('lost as it opens: taken back once, then a second loss closes it', async () => {
  const p = await popup();
  p.open();
  p.at(50); p.grace.blurred();
  assert.deepEqual(p.said, ['refocus']);
  p.at(100); p.grace.blurred();
  assert.deepEqual(p.said, ['refocus', 'leave'], 'once only: a click elsewhere just after still closes it');
});

test('lost after its first moments: closes', async () => {
  const p = await popup();
  p.open();
  p.at(p.GRACE_MS + 1); p.grace.blurred();
  assert.deepEqual(p.said, ['leave']);
});

test('opened again: the grace again', async () => {
  const p = await popup();
  p.open();
  p.at(10); p.grace.blurred();
  p.close();
  p.at(5000); p.open();
  p.at(5050); p.grace.blurred();
  assert.deepEqual(p.said, ['refocus', 'refocus']);
});

test('closed: a blur means nothing', async () => {
  const p = await popup();
  p.grace.blurred();
  p.open(); p.close();
  p.at(10); p.grace.blurred();
  assert.deepEqual(p.said, []);
});

test('a refocus that fails is not thrown', async () => {
  const { keyboardGrace } = await load();
  const grace = keyboardGrace({ isOpen: () => true, refocus: () => Promise.reject(new Error('gone')), leave() {}, now: () => 0 });
  grace.opened();
  assert.doesNotThrow(() => grace.blurred());
  await new Promise(resolve => setImmediate(resolve));
});
