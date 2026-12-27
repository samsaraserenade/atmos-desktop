'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAppNotifications } = require('./app-notifications.cjs');
const { windowOfProcess } = require('../../js/core/process-window.cjs');

function harness({ shows = true, windows = [], names = {} } = {}) {
  const said = [], asked = [], withdrawn = [], raised = [], children = [], timers = [];
  const it = createAppNotifications({
    helper: '/helper', ownPid: 1000, warn: () => {},
    queue: () => ({ showFromApp: item => { asked.push(item); return shows; }, withdraw: id => withdrawn.push(id) }),
    appCatalog: () => ({ appFor: id => (names[id] ? { name: names[id] } : null) }),
    windows: () => windows, bringForward: address => raised.push(address),
    spawn: (...args) => {
      const child = Object.assign(new EventEmitter(), { args, stdin: Object.assign(new EventEmitter(), { writable: true, write: line => said.push(JSON.parse(line)), end: () => { child.ended = true; } }), stdout: Object.assign(new EventEmitter(), { setEncoding() {} }) });
      children.push(child);
      return child;
    },
    timers: { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {} },
  });
  it.start();
  return { it, said, asked, withdrawn, raised, children, timers, hear: text => children.at(-1).stdout.emit('data', text) };
}
const line = message => `${JSON.stringify({ type: 'notify', pid: 5, app: 'chat', entry: '', title: 'T', body: 'B', silent: false, ...message })}\n`;

test('what the helper says reaches the queue, under the app\'s own name; nonsense doesn\'t', () => {
  const h = harness({ names: { 'org.chat': 'Chat' } });
  const whole = line({ id: 1, entry: 'org.chat' });
  h.hear(whole.slice(0, 9)); h.hear(`${whole.slice(9)}nonsense\n{"type":"notify"}\nnull\n`);
  h.hear(line({ id: 2, title: '' }));
  assert.deepEqual(h.asked.map(({ appId, from, title, body }) => [appId, from, title, body]), [[1, 'Chat', 'T', 'B'], [2, 'chat', 'B', '']]);
  h.hear('{"type":"close","id":2}\n');
  assert.deepEqual(h.withdrawn, [2]);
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
