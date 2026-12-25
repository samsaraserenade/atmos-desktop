'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { grimCapture, createWindowPreviews, createLivePicture } = require('./window-previews.cjs');

const tick = () => new Promise(resolve => setImmediate(resolve));

test('an opening: the kept pictures at once, then each new one; entries with no window skipped', async () => {
  const asked = [];
  const previews = createWindowPreviews({ capture: async id => { asked.push(id); return Buffer.from(`new ${id}`); } });
  const told = [];
  previews.open(['a1', null, 'b2'], (index, jpeg) => told.push([index, String(jpeg)]));
  await tick();
  assert.deepEqual(asked, ['a1', 'b2'], 'only windows, by their ids');
  assert.deepEqual(told, [[0, 'new a1'], [2, 'new b2']]);
  told.length = 0;
  previews.open(['b2', 'a1'], (index, jpeg) => told.push([index, String(jpeg)]));
  assert.deepEqual(told, [[0, 'new b2'], [1, 'new a1']], 'the last ones at once, at their new places');
});

test('a window gone from the list is forgotten; a failed capture keeps the last picture', async () => {
  let fail = false;
  const previews = createWindowPreviews({ capture: async id => (fail ? null : Buffer.from(id)) });
  previews.open(['a1', 'b2'], () => {});
  await tick();
  assert.equal(previews.kept(), 2);
  fail = true;
  const told = [];
  previews.open(['a1'], (index, jpeg) => told.push([index, String(jpeg)]));
  await tick();
  assert.equal(previews.kept(), 1, 'b2 forgotten');
  assert.deepEqual(told, [[0, 'a1']], 'only the kept one: the failed capture tells nothing');
});

test('closed (or opened again): what was asked for earlier is not told', async () => {
  const pending = [];
  const previews = createWindowPreviews({ capture: () => new Promise(resolve => pending.push(resolve)), concurrency: 1 });
  const told = [];
  previews.open(['a1', 'b2'], index => told.push(index));
  previews.close();
  pending.shift()(Buffer.from('late'));
  await tick();
  assert.deepEqual(told, [], 'not told after close');
  assert.equal(pending.length, 0, 'and the rest not taken');
  assert.equal(previews.kept(), 1, 'but kept for next time');
});

test('ids that are not Hyprland stableIds are never passed to grim', async () => {
  const asked = [];
  const previews = createWindowPreviews({ capture: async id => { asked.push(id); return null; } });
  previews.open(['18000148', '-o', 'a b', '../x', 42], () => {});
  await tick();
  assert.deepEqual(asked, ['18000148']);
  let spawned = false;
  assert.equal(await grimCapture('--help', { spawn: () => { spawned = true; } }), null);
  assert.equal(spawned, false);
});

test('grimCapture: grim -T <id> as a JPEG; null when it fails or never answers', async () => {
  const fake = ({ code = 0, data = null, hang = false } = {}) => (file, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.args = [file, ...args];
    child.kill = () => { setImmediate(() => child.emit('close', null)); };
    if (!hang) setImmediate(() => { if (data) child.stdout.emit('data', Buffer.from(data)); child.emit('close', code); });
    fake.last = child;
    return child;
  };
  assert.equal(String(await grimCapture('abc123', { spawn: fake({ data: 'jpeg' }) })), 'jpeg');
  assert.deepEqual(fake.last.args, ['/usr/bin/grim', '-T', 'abc123', '-t', 'jpeg', '-q', '85', '-']);
  assert.equal(await grimCapture('abc123', { spawn: fake({ code: 1, data: 'x' }) }), null, 'grim failed');
  assert.equal(await grimCapture('abc123', { spawn: fake({ data: null }) }), null, 'nothing');
  assert.equal(await grimCapture('abc123', { spawn: fake({ hang: true }), timeoutMs: 5 }), null, 'never drawn: let go');
  assert.equal(await grimCapture('abc123', { spawn: () => { throw new Error('ENOENT'); } }), null, 'no grim');
});

/** Timers run by hand: `next()` runs the one waiting, `waits` how long each was asked for. */
function hand() {
  let waiting = null;
  const waits = [];
  return {
    waits,
    setTimer: (run, ms) => { waits.push(ms); waiting = { run }; return waiting; },
    clearTimer: timer => { if (timer === waiting) waiting = null; },
    next: async () => { const timer = waiting; waiting = null; timer?.run(); await tick(); await tick(); return !!timer; },
    idle: () => waiting === null,
  };
}

test('live: nothing is taken while you pass, only once you rest', async () => {
  const time = hand(), asked = [];
  const live = createLivePicture({ capture: async id => { asked.push(id); return Buffer.from(`${asked.length}`); }, ...time, now: () => 0 });
  const told = [];
  for (const id of ['a1', 'b2', 'c3']) live.rest(id, jpeg => told.push([id, String(jpeg)]));
  assert.deepEqual([asked, time.waits], [[], [500, 500, 500]], 'each step starts the wait again');
  await time.next();
  live.rest('c3', () => {});
  await time.next();
  assert.deepEqual(told, [['c3', '1'], ['c3', '2']], 'the one rested on goes on; the same said again changes nothing');
  live.rest(null);
  assert.equal(await time.next(), false, 'off it: nothing more is taken');
  assert.deepEqual(asked, ['c3', 'c3']);
});

test('live: at most half the time working; a still window less often and told once; one that can\'t be taken ends it', async () => {
  const time = hand();
  let clock = 0, takes = 20, picture = 'x';
  const live = createLivePicture({ capture: async () => { clock += takes; return picture && Buffer.from(picture); }, ...time, now: () => clock });
  const told = [];
  live.rest('a1', jpeg => told.push(String(jpeg)));
  await time.next();
  takes = 200; picture = 'y';
  await time.next();
  await time.next();
  assert.deepEqual(time.waits, [500, 70, 200, 300]);
  assert.deepEqual(told, ['x', 'y']);
  picture = null;
  await time.next();
  assert.ok(time.idle() && live.on() === null);
});

test('live: a picture that comes after you\'ve gone is not told', async () => {
  const time = hand();
  let give;
  const live = createLivePicture({ capture: () => new Promise(resolve => { give = resolve; }), ...time });
  const told = [];
  live.rest('a1', () => told.push('a1'));
  await time.next();
  live.stop();
  give(Buffer.from('late'));
  await tick();
  assert.ok(!told.length && time.idle());
});
