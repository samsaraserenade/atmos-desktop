'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { atQuit } = require('./at-quit.cjs');

test('what each part stops as Atmos quits: one listener, in order, one that fails not in the others\' way', t => {
  const app = new EventEmitter(), said = [];
  t.mock.method(console, 'warn', () => {});
  atQuit(app, () => said.push('a'));
  atQuit(app, () => { throw new Error('no'); });
  atQuit(app, () => said.push('b'));
  assert.equal(app.listenerCount('will-quit'), 1);
  app.emit('will-quit');
  assert.deepEqual(said, ['a', 'b']);
});
