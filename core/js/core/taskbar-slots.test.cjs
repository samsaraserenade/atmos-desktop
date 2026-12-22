'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTaskbarSlots, cleanSlot, isSlotKey } = require('./taskbar-slots.cjs');

const slot = (key, label = key) => ({ key, label, icon: null, opens: false, own: false, on: true });
const own = (key, label) => ({ ...slot(key, label), own: true });
function made({ file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-slots-')), 'taskbar-slots.json'), known = [own('plugin:clock', 'Clock'), slot('plugin:weather', 'Weather'), slot('plugin:words', 'Word Clock')] } = {}) {
  const told = [], queue = [];
  const world = { known, told, file };
  world.slots = createTaskbarSlots({
    file, known: () => world.known, tell: list => told.push(list),
    timers: { setTimeout: fn => { queue.push(fn); return queue.length; }, clearTimeout() {} },
  });
  world.pass = () => { for (const fn of queue.splice(0)) fn(); };
  world.keys = () => world.slots.drawn().map(item => item.key);
  return world;
}

test('at first the clock (Now Playing only where it runs); an app\'s slot is off till you turn it on, then left of the clock', () => {
  const w = made();
  assert.deepEqual(w.keys(), ['plugin:clock']);
  assert.equal(w.slots.isOn('plugin:weather'), false);
  assert.equal(w.slots.say('plugin:weather', { text: '4°' }), true);
  w.pass();
  assert.deepEqual(w.told.at(-1)?.map(item => item.key) ?? ['plugin:clock'], ['plugin:clock'], 'off: said, and not drawn');
  assert.equal(w.slots.turn('plugin:weather', true), true);
  assert.equal(w.slots.isOn('plugin:weather'), true);
  assert.deepEqual(w.told.at(-1).map(item => [item.key, item.shows?.text ?? null]), [['plugin:weather', '4°'], ['plugin:clock', null]], 'on: what it last said, at once');
  assert.deepEqual(made({ file: w.file }).keys(), ['plugin:weather', 'plugin:clock'], 'kept');
});

test('one that\'s a slot and nothing else: there while it\'s switched on, new at the left, in its old place when it\'s back, with what it says', () => {
  const words = own('plugin:words', 'Word Clock'), clock = own('plugin:clock', 'Clock');
  const w = made({ known: [clock, words] });
  assert.deepEqual(w.keys(), ['plugin:words', 'plugin:clock']);
  assert.equal(w.slots.arrange(['plugin:clock', 'plugin:words']), true);
  w.slots.say('plugin:clock', { text: '13:37' });
  w.known = [{ ...clock, on: false }, words];
  w.slots.refresh();
  assert.deepEqual(w.told.at(-1).map(item => item.key), ['plugin:words'], 'the clock replaced');
  w.slots.say('plugin:clock', { text: '13:38' });
  w.known = [clock, words];
  assert.deepEqual(w.slots.drawn().map(item => [item.key, item.shows?.text ?? null]), [['plugin:clock', '13:38'], ['plugin:words', null]]);
  w.known = [{ ...clock, on: false }, { ...words, on: false }];
  assert.deepEqual(w.keys(), [], 'none, if you turn everything off');
  assert.equal(w.slots.turn('plugin:clock', false), false, 'its switch is its extension\'s');
  assert.deepEqual(Object.keys(made({ known: [clock] }).slots.drawn()[0]).sort(), ['icon', 'key', 'label', 'opens', 'shows']);
});

test('said often, the taskbar is told once a turn, with the last; the same again, not at all', () => {
  const w = made();
  w.slots.turn('plugin:weather', true);
  w.told.length = 0;
  for (let i = 0; i < 50; i++) w.slots.say('plugin:weather', { text: `${i}°` });
  assert.equal(w.told.length, 0);
  w.pass();
  assert.deepEqual(w.told.map(list => list[0].shows.text), ['49°']);
  w.slots.say('plugin:weather', { text: '49°' });
  w.pass();
  assert.equal(w.told.length, 1);
});

test('the order: a drag\'s, of the ones drawn; one not running keeps its place; anything else refused', () => {
  const w = made();
  w.slots.turn('plugin:weather', true);
  w.slots.turn('plugin:words', true);
  assert.deepEqual(w.keys(), ['plugin:words', 'plugin:weather', 'plugin:clock']);
  const all = w.known;
  w.known = all.filter(item => item.key !== 'plugin:weather');
  assert.equal(w.slots.arrange(['plugin:clock', 'plugin:words']), true);
  w.known = all;
  assert.deepEqual(w.keys(), ['plugin:clock', 'plugin:weather', 'plugin:words']);
  for (const bad of [['plugin:clock', 'plugin:clock'], ['plugin:other'], ['nope'], null, 'plugin:clock']) assert.equal(w.slots.arrange(bad), false);
  assert.deepEqual(w.keys(), ['plugin:clock', 'plugin:weather', 'plugin:words']);
});

test('only an extension with a slot says something, or is turned on', () => {
  const w = made();
  assert.equal(w.slots.say('plugin:other', { text: 'x' }), false);
  assert.equal(w.slots.turn('plugin:other', true), false);
  assert.equal(isSlotKey('panel:x'), false);
});

test('what a slot shows: short plain lines, nothing that hides or turns text', () => {
  assert.deepEqual(cleanSlot({ text: ' 4°\n', sub: 'Rain', title: 'x'.repeat(500), html: '<b>' }), { text: '4°', sub: 'Rain', title: `${'x'.repeat(199)}…`, image: null, dim: false });
  assert.equal(cleanSlot({ text: '\u202e12\u0007:30' }).text, '12 :30');
  assert.equal(cleanSlot({ text: 'a'.repeat(100) }).text, `${'a'.repeat(31)}…`);
  assert.equal(cleanSlot({ text: 'a'.repeat(32), dim: 'yes' }).text, 'a'.repeat(32));
  assert.equal(cleanSlot({ text: 'a', dim: true }).dim, true);
  assert.equal(cleanSlot({ text: 42 }).text, '42');
  for (const none of [null, undefined, 'x', {}, { text: '' }, { text: {} }]) assert.equal(cleanSlot(none), null);
});

test('a picture: a small data: URL of a picture, or none', () => {
  const image = value => cleanSlot({ text: 'a', image: value }).image;
  assert.equal(image('data:image/jpeg;base64,AAAA'), 'data:image/jpeg;base64,AAAA');
  for (const bad of ['https://x/y.jpg', 'data:image/svg+xml;base64,AAAA', 'data:image/png;base64,A"A', `data:image/png;base64,${'A'.repeat(97 * 1024)}`, 7, undefined]) assert.equal(image(bad), null);
});
