'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createExtensionNotifications, sanitizeText, allowsNotifications } = require('./notifications.cjs');

const PLUGIN = ['notifications'];

function harness(options = {}) {
  const shown = [], dismissed = [], clicks = [], focuses = [];
  const timers = new Map();
  let serial = 1, clock = 0, listening = options.listening || (() => false);
  const notifications = createExtensionNotifications({
    present: item => shown.push(item),
    dismiss: item => dismissed.push(item),
    onClick: (kind, id, tag) => clicks.push({ kind, id, tag }),
    focusPanel: (kind, id) => focuses.push({ kind, id }),
    hasClickHandler: (kind, id) => listening(kind, id),
    ...(options.enabled ? { enabled: options.enabled } : {}),
    ...(options.onAppClick ? { onAppClick: options.onAppClick, onAppGone: options.onAppGone } : {}),
    now: () => clock,
    setTimer: (fn, ms) => { const id = serial++; timers.set(id, { fn, ms, cleared: false }); return id; },
    clearTimer: id => { const timer = timers.get(id); if (timer) timer.cleared = true; },
    ...(options.limits ? { limits: options.limits } : {}),
  });
  return {
    notifications, shown, dismissed, clicks, focuses, timers,
    advance: ms => { clock += ms; },
    listen: fn => { listening = fn; },
    fire: id => {
      const timer = timers.get(id);
      assert.ok(timer && !timer.cleared, 'timer still running');
      timer.cleared = true;
      timer.fn();
    },
    liveTimers: () => [...timers.values()].filter(timer => !timer.cleared),
  };
}

test('the notification permission is required, and permission lists are read plainly', () => {
  assert.equal(allowsNotifications(['notifications']), true);
  assert.equal(allowsNotifications({ browser: ['notifications', 'midi'] }), true);
  assert.equal(allowsNotifications({ browser: ['midi'] }), false);
  assert.equal(allowsNotifications(null), false);
  const h = harness();
  assert.throws(() => h.notifications.show('plugin', 'quiet', { title: 'Hi' }, ['midi']), error => {
    assert.equal(error.name, 'AtmosPermissionError');
    assert.match(error.message, /may not show notifications/);
    return true;
  });
  assert.equal(h.shown.length, 0);
});

test('title and body are cleaned and capped, and a title is required', () => {
  assert.equal(sanitizeText('  a\u0000b\t c  ', 20), 'a b c');
  assert.equal(sanitizeText('x'.repeat(200), 120).length, 120);
  const h = harness();
  assert.throws(() => h.notifications.show('plugin', 'p', { title: '   ', body: 'no title' }, PLUGIN), /needs a title/);
  h.notifications.show('plugin', 'p', { title: `  ${'T'.repeat(300)}  `, body: `\u202e${'B'.repeat(900)}\u0007`, tag: 'room-1' }, PLUGIN);
  assert.equal(h.shown.length, 1);
  assert.equal(h.shown[0].title.length, 120);
  assert.equal(h.shown[0].body.length, 500);
  assert.equal(h.shown[0].body.includes('\u202e'), false);
  assert.equal(h.shown[0].tag, 'room-1');
});

test('one extension cannot show more than its share in the window', () => {
  const h = harness();
  for (let i = 0; i < 5; i += 1) h.notifications.show('plugin', 'loud', { title: `n${i}` }, PLUGIN);
  assert.throws(() => h.notifications.show('plugin', 'loud', { title: 'sixth' }, PLUGIN), error => {
    assert.equal(error.name, 'AtmosRateLimitError');
    return true;
  });
  h.notifications.show('plugin', 'quiet', { title: 'other extension' }, PLUGIN);
  h.advance(10001);
  h.notifications.show('plugin', 'loud', { title: 'next window' }, PLUGIN);
});

test('they queue, and each gives its place to the next', () => {
  const h = harness();
  h.notifications.show('plugin', 'one', { title: 'first' }, PLUGIN);
  h.notifications.show('plugin', 'one', { title: 'second' }, PLUGIN);
  assert.deepEqual(h.shown.map(item => item.title), ['first']);
  assert.equal(h.liveTimers().length, 1);
  assert.equal(h.liveTimers()[0].ms, 6000);
  const id = [...h.timers.keys()][0];
  h.fire(id);
  assert.deepEqual(h.dismissed.map(item => item.title), ['first']);
  assert.deepEqual(h.shown.map(item => item.title), ['first', 'second']);
  assert.equal(h.liveTimers().length, 1);
});

test('a click goes to the extension listeners, or its panel when it has none', () => {
  let hasListener = true;
  const h = harness({ listening: () => hasListener });
  h.notifications.show('plugin', 'chat', { title: 'Message', tag: 'room-1' }, PLUGIN);
  assert.equal(h.notifications.click(), true);
  assert.deepEqual(h.clicks, [{ kind: 'plugin', id: 'chat', tag: 'room-1' }]);
  assert.deepEqual(h.focuses, []);
  assert.equal(h.dismissed.length, 1);
  assert.equal(h.liveTimers().length, 0);

  hasListener = false;
  h.notifications.show('plugin', 'chat', { title: 'Again', tag: 'room-2' }, PLUGIN);
  assert.equal(h.notifications.click(), true);
  assert.deepEqual(h.focuses, [{ kind: 'plugin', id: 'chat' }]);
  assert.equal(h.clicks.length, 1);
});

test('a click moves the queue on', () => {
  const h = harness();
  h.notifications.show('plugin', 'a', { title: 'one' }, PLUGIN);
  h.notifications.show('plugin', 'a', { title: 'two' }, PLUGIN);
  h.notifications.click();
  assert.deepEqual(h.shown.map(item => item.title), ['one', 'two']);
  assert.equal(h.liveTimers().length, 1);
});

test('switched off, show() returns false and shows nothing', () => {
  let on = false;
  const h = harness({ enabled: () => on });
  assert.equal(h.notifications.show('plugin', 'quiet', { title: 'Hi' }, PLUGIN), false);
  assert.equal(h.shown.length, 0);
  assert.equal(h.liveTimers().length, 0);
  on = true;
  assert.equal(h.notifications.show('plugin', 'quiet', { title: 'Hi' }, PLUGIN), true);
  assert.equal(h.shown.length, 1);
});

test('click listener counts go with the page when it reloads or is destroyed', () => {
  const { createClickListenerCounts } = require('./notifications.cjs');
  const counts = createClickListenerCounts();
  const handlers = new Map();
  const contents = { id: 7, on: (name, fn) => handlers.set(name, fn), once: (name, fn) => handlers.set(name, fn) };
  counts.set(contents, 'plugin:chat', true);
  counts.set(contents, 'plugin:chat', true);
  assert.equal(counts.has('plugin:chat'), true);
  counts.set(contents, 'plugin:chat', false);
  assert.equal(counts.has('plugin:chat'), true);
  counts.set(contents, 'plugin:chat', false);
  assert.equal(counts.has('plugin:chat'), false);
  counts.set(contents, 'plugin:chat', true);
  handlers.get('did-start-navigation')({ isMainFrame: true, isSameDocument: false });
  assert.equal(counts.has('plugin:chat'), false);
  counts.set(contents, 'plugin:chat', true);
  handlers.get('destroyed')();
  assert.equal(counts.has('plugin:chat'), false);
});

test('one that says more: the first click shows it, longer; the second opens it; left alone it rests, and is read again', () => {
  const h = harness();
  h.notifications.show('plugin', 'a', { title: 'one', body: 'the words' }, PLUGIN);
  assert.equal(h.notifications.click(), true);
  assert.deepEqual([h.shown.at(-1).read, h.shown.length, h.dismissed.length, h.focuses.length], [true, 2, 0, 0]);
  assert.deepEqual(h.liveTimers().map(timer => timer.ms), [12000]);
  h.fire([...h.timers.keys()].at(-1));
  assert.deepEqual([h.shown.at(-1).read, h.shown.at(-1).resting], [false, true]);
  h.notifications.click();
  assert.deepEqual([h.shown.at(-1).read, h.shown.at(-1).resting], [true, false]);
  h.notifications.click();
  assert.deepEqual([h.dismissed.length, h.focuses, h.notifications.current()], [1, [{ kind: 'plugin', id: 'a' }], null]);
});

test('its time up with none waiting, it rests there; the next takes its place at once; it can be sent away', () => {
  const h = harness();
  const show = title => h.notifications.show('plugin', 'a', { title }, PLUGIN);
  show('one');
  h.fire([...h.timers.keys()].at(-1));
  assert.deepEqual(h.shown.map(item => [item.title, item.resting === true]), [['one', false], ['one', true]]);
  assert.deepEqual([h.dismissed.length, h.liveTimers().length, h.notifications.current().title], [0, 0, 'one']);
  show('two');
  assert.deepEqual([h.dismissed.map(item => item.title), h.shown.at(-1).title, h.shown.at(-1).resting === true], [['one'], 'two', false]);
  assert.equal(h.notifications.dismissCurrent(), true);
  assert.deepEqual([h.notifications.current(), h.liveTimers().length, h.clicks, h.focuses], [null, 0, [], []]);
  assert.deepEqual([h.notifications.dismissCurrent(), h.notifications.click()], [false, false]);
});

test('a joined emoji stays one, and the card says whose it is', () => {
  const h = harness();
  h.notifications.show('plugin', 'a', { title: 'Hi 👩\u200d💻', body: 'x' }, PLUGIN, 'Chat');
  assert.equal(h.shown[0].title, 'Hi 👩\u200d💻');
  assert.equal(h.shown[0].from, 'Chat');
  assert.equal(sanitizeText('👍👍👍', 2), '👍👍');
});

test('an app\'s notification: the same queue, its click and its leaving told', () => {
  const clicked = [], gone = [];
  const h = harness({ onAppClick: item => clicked.push(item.appId), onAppGone: (item, reason) => gone.push([item.appId, reason]) });
  const app = (appId, title, more) => h.notifications.showFromApp({ appId, title, from: 'Chat', pid: 7, ...more });
  assert.equal(app(1, 'one\nline'), true);
  h.notifications.show('plugin', 'one', { title: 'an extension\'s' }, PLUGIN);
  assert.equal(app(2, 'two'), true);
  assert.deepEqual([h.shown[0].title, h.shown[0].from], ['one line', 'Chat']);
  // Changed by its app, on screen or waiting: in its place, no second sound.
  assert.equal(app(1, 'one, changed'), true);
  assert.deepEqual([h.shown[1].title, h.shown[1].id === h.shown[0].id, h.shown[1].silent], ['one, changed', true, true]);
  assert.equal(app(2, 'two, changed'), true);
  assert.equal(h.shown.length, 2);
  assert.equal(h.notifications.click(), true);
  assert.deepEqual([clicked, gone], [[1], [[1, 'dismissed']]]);
  assert.equal(h.shown.at(-1).title, 'an extension\'s');
  h.fire(h.shown.length && [...h.timers.keys()].at(-1));
  assert.equal(h.shown.at(-1).title, 'two, changed');
  h.notifications.withdraw(2);
  assert.deepEqual(gone.at(-1), [2, 'closed']);
  app(3, 'three');
  h.fire([...h.timers.keys()].at(-1));
  assert.deepEqual(gone.at(-1), [2, 'closed'], 'resting: still its app\'s to be told of');
  app(4, 'four');
  assert.deepEqual(gone.at(-1), [3, 'expired']);
  assert.deepEqual([h.clicks, h.focuses], [[], []]);
});

test('an app\'s notification isn\'t shown when they\'re off, it says nothing, or there are too many', () => {
  let on = false;
  const h = harness({ enabled: () => on });
  const app = (appId, title) => h.notifications.showFromApp({ appId, title, from: 'Chat' });
  assert.equal(app(1, 'x'), false);
  on = true;
  assert.equal(app(1, ' '), false);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(id => app(id, 'x')), [true, true, true, true, true, false]);
  assert.equal(h.notifications.showFromApp({ appId: 9, title: 'x', from: 'Mail' }), true, 'another app has its own share');
});
