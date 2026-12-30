'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTaskbarSlots, cleanSlot, isSlotKey } = require('./taskbar-slots.cjs');

const slot = (key, label = key) => ({ key, label, icon: null, opens: false, own: false, on: true });
const own = (key, label) => ({ ...slot(key, label), own: true });
const OWN = ['apps', 'record', 'notice'];
function made({ centred, screens, file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-slots-')), 'taskbar-slots.json'), known = [own('plugin:clock', 'Clock'), slot('plugin:weather', 'Weather'), slot('plugin:words', 'Word Clock')] } = {}) {
  const told = [], queue = [];
  const world = { known, told, file };
  world.slots = createTaskbarSlots({
    file, known: () => world.known, centred, screens, tell: list => told.push(list.filter(item => !OWN.includes(item.key))),
    timers: { setTimeout: fn => { queue.push(fn); return queue.length; }, clearTimeout() {} },
  });
  world.all = world.slots.drawn;
  world.slots.drawn = () => world.all().filter(item => !OWN.includes(item.key));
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
  assert.equal(w.slots.turn('plugin:clock', false), false, 'its switch is its plugin\'s');
  assert.deepEqual(Object.keys(made({ known: [clock] }).slots.drawn()[0]).sort(), ['icon', 'key', 'label', 'opens', 'shows', 'side']);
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

test('its place: at the right till it\'s dragged to the left or the centre; kept, through off and on too', () => {
  const w = made(), sides = world => world.slots.drawn().map(item => `${item.key.slice(7)} ${item.side}`);
  w.slots.turn('plugin:weather', true);
  assert.deepEqual(sides(w), ['weather right', 'clock right']);
  assert.equal(w.slots.arrange(['plugin:weather', 'plugin:clock'], { 'plugin:clock': 'centre', 'plugin:weather': 'left', 'plugin:other': 'left' }), true);
  assert.deepEqual(w.told.at(-1).map(item => item.side), ['left', 'centre'], 'the taskbar told');
  assert.deepEqual(sides(made({ file: w.file })), ['weather left', 'clock centre'], 'kept');
  w.slots.arrange(['plugin:clock', 'plugin:weather'], { 'plugin:clock': 'top', 'plugin:weather': 'right' });
  assert.deepEqual(sides(w), ['clock centre', 'weather right'], 'no such place: where it was');
  w.slots.arrange(['plugin:weather', 'plugin:clock']);
  assert.deepEqual(sides(w), ['weather right', 'clock centre'], 'the order alone (the backup window\'s taskbar): the places stay');
  w.slots.turn('plugin:weather', false); w.slots.arrange(['plugin:clock'], null); w.slots.turn('plugin:weather', true);
  assert.deepEqual(sides(w), ['weather right', 'clock centre']);
  fs.writeFileSync(w.file, JSON.stringify({ format: 2, on: ['plugin:clock'], sides: { 'plugin:clock': 'nowhere' } }));
  assert.deepEqual(sides(made({ file: w.file })), ['clock right']);
});

test('on another screen\'s taskbar: moved there and back, kept; on the main one while that screen isn\'t there', () => {
  let there = ['DP-2'];
  const w = made({ screens: () => there }), at = world => world.slots.drawn().map(item => `${item.key.slice(7)} ${item.screen ?? 'main'} ${item.side}`);
  assert.equal(w.slots.moveTo('plugin:clock', 'DP-2', 'left'), true);
  assert.deepEqual(w.told.at(-1).map(item => item.screen), ['DP-2'], 'the taskbars told');
  assert.deepEqual(at(w), ['clock DP-2 left']);
  assert.deepEqual(at(made({ file: w.file, screens: () => there })), ['clock DP-2 left'], 'kept');
  there = [];
  w.slots.refresh();
  assert.deepEqual(at(w), ['clock main left'], 'unplugged');
  assert.equal(w.told.at(-1)[0].screen, undefined);
  w.slots.arrange(['plugin:clock'], { 'plugin:clock': 'right' });
  there = ['DP-2'];
  assert.deepEqual(at(w), ['clock DP-2 right'], 'back with it');
  w.slots.moveTo('plugin:clock', null, 'centre');
  assert.deepEqual(at(w), ['clock main centre']);
  for (const [key, screen] of [['apps', 'DP-2'], ['record', 'DP-2'], ['plugin:other', 'DP-2'], ['plugin:clock', ''], ['plugin:clock', undefined], ['plugin:clock', 'x'.repeat(65)]]) assert.equal(w.slots.moveTo(key, screen, 'left'), false);
});

test('the recorder\'s mark: placed as the slots are, first until you move it, never turned off', () => {
  const w = made(), all = world => world.all().filter(item => !['apps', 'notice'].includes(item.key)).map(item => `${item.key.replace('plugin:', '')} ${item.side}`);
  assert.deepEqual(all(w), ['record right', 'clock right']);
  w.slots.turn('plugin:weather', true);
  assert.deepEqual(all(w), ['record right', 'weather right', 'clock right'], 'a new one goes after it');
  assert.equal(w.slots.arrange(['plugin:weather', 'record', 'plugin:clock'], { record: 'centre' }), true);
  assert.deepEqual(all(made({ file: w.file })), ['weather right', 'record centre', 'clock right'], 'kept');
  assert.equal(w.slots.turn('record', false), false);
  assert.equal(w.slots.say('record', { text: 'x' }), false);
  fs.writeFileSync(w.file, JSON.stringify({ format: 2, on: ['plugin:clock'], sides: {} }));
  assert.deepEqual(all(made({ file: w.file })), ['record right', 'clock right'], 'a file from before it could move');
});

test('the apps\' icons: one of the places too, at the left until you move them, or centred as they were', () => {
  const apps = world => { const all = world.all(), at = all.findIndex(item => item.key === 'apps'); return `${at} ${all[at].side}`; };
  const w = made();
  assert.equal(apps(w), '0 left');
  w.slots.turn('plugin:weather', true);
  assert.equal(apps(w), '0 left', 'a new one goes after them');
  assert.equal(w.slots.arrange(['record', 'plugin:weather', 'plugin:clock', 'apps'], { apps: 'right' }), true);
  assert.equal(apps(made({ file: w.file, centred: () => true })), '4 right', 'kept, whatever display.conf still says');
  assert.equal(w.slots.turn('apps', false), false);
  fs.writeFileSync(w.file, JSON.stringify({ format: 2, on: ['plugin:clock', 'record'], sides: { 'plugin:clock': 'left' } }));
  assert.equal(apps(made({ file: w.file, centred: () => true })), '0 centre', 'centred before 23 Dec');
  assert.equal(apps(made({ file: w.file })), '0 centre', '…and kept, display.conf\'s line gone');
  assert.deepEqual(made({ file: w.file }).slots.drawn().map(item => item.side), ['left'], 'the clock where it was');
});

test('only a plugin with a slot says something, or is turned on', () => {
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

test('a notification: at the right, first there, until you move it; drawn only while there is one; a saved order from before has it too', () => {
  const w = made(), notice = world => world.all().find(item => item.key === 'notice');
  assert.deepEqual(notice(w), { key: 'notice', side: 'right', shows: null });
  assert.equal(w.all().filter(item => item.side === 'right')[0].key, 'notice');
  const picture = 'data:image/svg+xml;base64,AAAA';
  w.slots.notify({ text: 'Banana', sub: 'Discord', title: 'Banana \u00b7 Discord', image: picture, icon: 'https://example.com/x.svg' });
  assert.deepEqual(notice(w), { key: 'notice', label: 'Notification', icon: null, opens: true, popup: false, click: true, side: 'right', shows: { text: 'Banana', sub: 'Discord', title: 'Banana \u00b7 Discord', read: false, image: picture, dim: false } });
  w.slots.notify({ text: 'Banana', sub: 'word '.repeat(40), read: true });
  assert.equal([...notice(w).shows.sub].length, 90, 'what it says, once it\'s read: longer');
  assert.equal(w.slots.say('notice', { text: 'x' }), false, 'no plugin\'s');
  assert.equal(w.slots.arrange(['plugin:clock', 'notice'], { notice: 'centre' }), true);
  w.slots.notify(null);
  assert.deepEqual([notice(w).side, notice(w).shows, notice(made({ file: w.file })).side], ['centre', null, 'centre']);
  fs.writeFileSync(w.file, JSON.stringify({ format: 2, on: ['plugin:clock', 'record', 'apps'], sides: { apps: 'right', 'plugin:clock': 'left' } }));
  assert.deepEqual(made({ file: w.file }).all().filter(item => item.side === 'right').map(item => item.key), ['notice', 'record', 'apps']);
});

test('a picture of the screen: what a slot shows instead, told at once, and back after; one that says nothing of it stays', () => {
  const w = made();
  w.slots.turn('plugin:weather', true);
  w.slots.say('plugin:weather', { text: '$1,240', sub: '+2%', tone: 'up', whenCaptured: { text: '+2%', tone: 'up' } });
  w.slots.say('plugin:clock', { text: '13:37' });
  w.pass();
  const shown = () => w.told.at(-1).map(item => item.shows?.text ?? null);
  assert.deepEqual(shown(), ['$1,240', '13:37']);
  assert.doesNotMatch(JSON.stringify(w.told.at(-1)), /whenCaptured/);
  assert.deepEqual(w.slots.capture(true), ['plugin:weather']);
  assert.deepEqual(shown(), ['+2%', '13:37']);
  assert.equal(w.slots.captured() && w.slots.hides('plugin:weather') && !w.slots.hides('plugin:clock'), true);
  // Said meanwhile: still kept out of it.
  w.slots.say('plugin:weather', { text: '$1,300', whenCaptured: null });
  w.pass();
  assert.deepEqual(shown(), [null, '13:37']);
  assert.doesNotMatch(JSON.stringify(w.told.slice(-2)), /1,[23]\d0/);
  w.slots.capture(false);
  assert.deepEqual(shown(), ['$1,300', '13:37']);
  w.slots.say('plugin:weather', { text: '$1,300' });
  assert.deepEqual(w.slots.capture(true), [], 'no longer asked for');
});

test('a tone is up or down, nothing else', () => {
  assert.equal(cleanSlot({ text: 'a', tone: 'up' }).tone, 'up');
  assert.equal('tone' in cleanSlot({ text: 'a', tone: 'red; x' }), false);
});
