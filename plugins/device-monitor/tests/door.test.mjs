import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const { createDoor } = createRequire(import.meta.url)('../main.cjs');

test('its reader starts when first asked, ends when not asked for a while, and starts again', async () => {
  const made = [];
  const start = () => {
    const worker = Object.assign(new EventEmitter(), {
      ended: false, terminate() { this.ended = true; },
      postMessage({ n, what, args }) { queueMicrotask(() => this.emit('message', what === 'bad' ? { n, error: 'no' } : { n, answer: [what, ...args] })); },
    });
    made.push(worker);
    return worker;
  };
  const door = createDoor({ start, idleMs: 20 });
  assert.equal(made.length, 0);
  assert.deepEqual(await door.ask('end', '1:2', true), ['end', '1:2', true]);
  await assert.rejects(door.ask('bad'), /no/);
  assert.equal(made.length, 1);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(made[0].ended, true);
  assert.equal(door.running, false);
  assert.deepEqual(await door.ask('snapshot'), ['snapshot']);
  assert.equal(made.length, 2);
  door.stop();
});

test('its reader stopping by itself: what was asked is refused, not left waiting', async () => {
  const worker = Object.assign(new EventEmitter(), { terminate() {}, postMessage() { queueMicrotask(() => this.emit('exit', 1)); } });
  await assert.rejects(createDoor({ start: () => worker }).ask('snapshot'), /stopped/);
});
