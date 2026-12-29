'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAppNotifications } = require('./app-notifications.cjs');
const { windowOfProcess } = require('../../js/core/process-window.cjs');

function harness({ shows = true, windows = [], names = {}, current = () => null } = {}) {
  const said = [], asked = [], sentAway = [], withdrawn = [], raised = [], opened = [], children = [], timers = [];
  const it = createAppNotifications({
    helper: '/helper', ownPid: 1000, warn: () => {},
    queue: () => ({ showFromApp: item => { asked.push(item); return shows; }, withdraw: id => withdrawn.push(id), current, dismissCurrent: () => sentAway.push(current().appId ?? current().extensionId) }),
    appCatalog: () => ({ appFor: id => (names[id] ? { name: names[id], icon: `icon of ${names[id]}` } : null) }),
    windows: () => windows, bringForward: address => raised.push(address), browser: () => ({ panel: 'browser', name: 'Browser', icon: 'globe' }), openPanel: id => opened.push(id),
    spawn: (...args) => {
      const child = Object.assign(new EventEmitter(), { args, stdin: Object.assign(new EventEmitter(), { writable: true, write: line => said.push(JSON.parse(line)), end: () => { child.ended = true; } }), stdout: Object.assign(new EventEmitter(), { setEncoding() {} }) });
      children.push(child);
      return child;
    },
    timers: { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {} },
  });
  it.start();
  return { it, said, asked, sentAway, withdrawn, raised, opened, children, timers, hear: text => children.at(-1).stdout.emit('data', text) };
}
const line = message => `${JSON.stringify({ type: 'notify', pid: 5, app: 'chat', entry: '', title: 'T', body: 'B', silent: false, ...message })}\n`;

test('what the helper says reaches the queue, under the app\'s own name; nonsense doesn\'t', () => {
  const h = harness({ names: { 'org.chat': 'Chat' } });
  const whole = line({ id: 1, entry: 'org.chat' });
  h.hear(whole.slice(0, 9)); h.hear(`${whole.slice(9)}nonsense\n{"type":"notify"}\nnull\n`);
  h.hear(line({ id: 2, title: '' }));
  assert.deepEqual(h.asked.map(({ appId, from, title, body }) => [appId, from, title, body]), [[1, 'Chat', 'T', 'B'], [2, 'chat', 'B', '']]);
  h.hear(line({ id: 3, app: 'org.chat', picture: 'AAAA' }));
  assert.deepEqual(h.asked.map(item => item.picture), ['icon of Chat', null, 'data:image/png;base64,AAAA'], 'the picture it came with, else its app\'s icon');
  h.hear('{"type":"close","id":2}\n');
  assert.deepEqual(h.withdrawn, [2]);
});

test('a website\'s in Atmos\'s own browser says Browser; a click brings the browser, and coming to it yourself sends it away', () => {
  let item = null;
  const h = harness({ current: () => item });
  h.hear(line({ id: 1, pid: 1000, app: 'atmos' }));
  h.hear(line({ id: 2, app: 'atmos' }));
  assert.deepEqual(h.asked.map(each => [each.from, each.icon, each.panel, each.picture]), [['Browser', 'globe', 'browser', null], ['atmos', null, null, null]]);
  h.hear(line({ id: 3, pid: 1000, app: 'atmos', picture: 'AAAA' }));
  assert.deepEqual([h.asked[2].icon, h.asked[2].picture], [null, 'data:image/png;base64,AAAA'], 'its own picture: no icon beside it');
  item = h.asked[0];
  h.it.clicked(item);
  assert.deepEqual([h.opened, h.raised, h.said], [['browser'], [], [{ op: 'click', id: 1 }]]);
  h.it.cameTo([{ address: '0xc', kind: 'panel', pid: 1000, panel: 'browser', active: true }]);
  assert.deepEqual(h.sentAway, [1]);
});

test('one that isn\'t shown is over for its app too', () => {
  const h = harness({ shows: false });
  h.hear(line({ id: 1 }));
  assert.deepEqual(h.said, [{ op: 'gone', id: 1, reason: 1 }]);
});

test('a click tells the app and brings its window forward: by its process, else its name', () => {
  const h = harness({ windows: [{ address: '0xa', pid: 5, class: 'x' }, { address: '0xb', pid: 6, class: 'Org.Chat' }] });
  h.it.clicked({ appId: 1, pid: 5 });
  h.it.clicked({ appId: 2, pid: 0, entry: 'org.chat' });
  h.it.clicked({ appId: 3, pid: 0, entry: '' });
  h.it.clicked({ appId: 4, pid: 1000, entry: 'org.chat' });
  assert.deepEqual(h.raised, ['0xa', '0xb']);
  assert.deepEqual(h.said.map(({ op, id }) => [op, id]), [['click', 1], ['click', 2], ['click', 3], ['click', 4]]);
});

test('coming to its app yourself sends one away; being there already, or coming to another, doesn\'t', () => {
  let item = null;
  const h = harness({ current: () => item });
  const windows = active => [{ address: '0xa', kind: 'native', pid: 5, class: 'chat' }, { address: '0xb', kind: 'native', pid: 6, class: 'x' }, { address: '0xc', kind: 'panel', pid: 1000, panel: 'weather' }].map(each => ({ ...each, active: each.address === active }));
  h.it.cameTo(windows('0xa'));
  item = { appId: 7, pid: 5 };
  h.it.cameTo(windows('0xa'));
  h.it.cameTo(windows('0xb'));
  assert.deepEqual(h.sentAway, []);
  h.it.cameTo(windows('0xa'));
  assert.deepEqual(h.sentAway, [7]);
  item = { kind: 'plugin', extensionId: 'weather' };
  h.it.cameTo(windows('0xb'));
  h.it.cameTo(windows('0xc'));
  assert.deepEqual(h.sentAway, [7, 'weather']);
  item = { appId: 8, pid: 1000 };
  h.it.cameTo(windows(null));
  h.it.cameTo(windows('0xc'));
  assert.deepEqual(h.sentAway, [7, 'weather'], 'a page\'s in Atmos: which window is not known');
});

test('the helper starts again if it stops, but not where another program shows them, nor after stop()', () => {
  const h = harness();
  h.children[0].emit('close', 1);
  assert.equal(h.timers.length, 1);
  h.timers[0].fn();
  assert.equal(h.children.length, 2);
  h.children[1].emit('close', 3);
  assert.equal(h.timers.length, 1);
  const other = harness();
  other.it.stop();
  other.children[0].emit('close', 0);
  assert.deepEqual([other.children[0].ended, other.timers.length], [true, 0]);
});

test('a process\'s window: its own, or a program\'s above it', () => {
  const parents = { 9: 8, 8: 7, 7: 1 };
  const read = file => `Name:\tx\nPPid:\t${parents[/\d+/.exec(file)[0]]}\n`;
  assert.equal(windowOfProcess([{ pid: 7, address: 'a' }], 9, { read }).address, 'a');
  assert.equal(windowOfProcess([{ pid: 1 }], 9, { read }), null);
  assert.equal(windowOfProcess([{ pid: 1 }], 0, { read }), null);
});
