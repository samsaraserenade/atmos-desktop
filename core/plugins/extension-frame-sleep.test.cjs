'use strict';
// The idle policy for extension frames (extension-frame-sleep.js).
const test = require('node:test');
const assert = require('node:assert/strict');

function fakeClock() {
  let time = 1000;
  let serial = 0;
  const timers = new Map();
  return {
    now: () => time,
    setTimer: (fn, ms) => {
      const id = ++serial;
      timers.set(id, { fn, at: time + ms });
      return id;
    },
    clearTimer: id => { timers.delete(id); },
    advance(ms) {
      const target = time + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, timer] = due;
        timers.delete(id);
        time = timer.at;
        timer.fn();
      }
      time = target;
    },
    get pending() { return timers.size; },
  };
}

async function loadPolicy() {
  return import('./extension-frame-sleep.js');
}

test('a hidden idle frame sleeps after the threshold and an explicit wake keeps it awake', async () => {
  const { createFrameSleepPolicy } = await loadPolicy();
  const clock = fakeClock();
  const slept = [];
  const policy = createFrameSleepPolicy({ idleMs: 1000, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, onSleep: key => slept.push(key) });

  policy.register({ key: 'boot:a', extension: 'plugin:a', surface: 'boot' });
  clock.advance(999);
  assert.deepEqual(slept, []);
  clock.advance(1);
  assert.deepEqual(slept, ['boot:a']);
  assert.equal(policy.get('boot:a').sleeping, true);

  policy.wake('boot:a');
  assert.equal(policy.get('boot:a').sleeping, false);
  clock.advance(999);
  assert.deepEqual(slept, ['boot:a'], 'a wake restarts the idle clock');
  policy.touch('boot:a');
  clock.advance(999);
  assert.deepEqual(slept, ['boot:a']);
  clock.advance(1);
  assert.deepEqual(slept, ['boot:a', 'boot:a']);
});

test('a visible or focused frame never sleeps', async () => {
  const { createFrameSleepPolicy } = await loadPolicy();
  const clock = fakeClock();
  const slept = [];
  const policy = createFrameSleepPolicy({ idleMs: 500, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, onSleep: key => slept.push(key) });

  policy.register({ key: 'panel:a', extension: 'plugin:a', surface: 'panel', visible: true });
  policy.register({ key: 'panel:b', extension: 'plugin:b', surface: 'panel', focused: true });
  clock.advance(60000);
  assert.deepEqual(slept, []);

  policy.setVisible('panel:a', false);
  clock.advance(499);
  assert.deepEqual(slept, []);
  clock.advance(1);
  assert.deepEqual(slept, ['panel:a']);

  policy.setVisible('panel:b', false);
  clock.advance(10000);
  assert.deepEqual(slept, ['panel:a'], 'still focused');
});

test('a busy frame stays awake with every reason, and the timer restarts once it is free', async () => {
  const { createFrameSleepPolicy } = await loadPolicy();
  const clock = fakeClock();
  const slept = [];
  const policy = createFrameSleepPolicy({ idleMs: 500, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, onSleep: key => slept.push(key) });

  policy.register({ key: 'panel:a', extension: 'plugin:a', surface: 'panel' });
  for (const reason of ['command', 'menu', 'download', 'unsaved-input']) policy.setBusy('panel:a', reason, true);
  clock.advance(60000);
  assert.deepEqual(slept, []);

  for (const reason of ['command', 'menu', 'download']) policy.setBusy('panel:a', reason, false);
  clock.advance(60000);
  assert.deepEqual(slept, [], 'unsaved input still holds it');

  policy.setBusy('panel:a', 'unsaved-input', false);
  clock.advance(499);
  assert.deepEqual(slept, []);
  clock.advance(1);
  assert.deepEqual(slept, ['panel:a']);
});

test('a request in flight on one frame keeps every frame of that extension awake', async () => {
  const { createFrameSleepPolicy } = await loadPolicy();
  const clock = fakeClock();
  const slept = [];
  const policy = createFrameSleepPolicy({ idleMs: 200, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, onSleep: key => slept.push(key) });

  policy.register({ key: 'boot:a', extension: 'plugin:a', surface: 'boot' });
  policy.register({ key: 'panel:a', extension: 'plugin:a', surface: 'panel' });
  policy.register({ key: 'boot:b', extension: 'plugin:b', surface: 'boot' });

  policy.beginRequest('panel:a');
  clock.advance(1000);
  assert.deepEqual(slept, ['boot:b'], 'the other extension still sleeps');
  assert.equal(policy.get('boot:a').sleeping, false);

  policy.endRequest('panel:a');
  clock.advance(199);
  assert.deepEqual(slept, ['boot:b']);
  clock.advance(1);
  assert.deepEqual(slept.sort(), ['boot:a', 'boot:b', 'panel:a']);
});

test('a visible panel keeps its extension background frame awake too', async () => {
  const { createFrameSleepPolicy } = await loadPolicy();
  const clock = fakeClock();
  const slept = [];
  const policy = createFrameSleepPolicy({ idleMs: 200, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, onSleep: key => slept.push(key) });

  policy.register({ key: 'boot:a', extension: 'plugin:a', surface: 'boot' });
  policy.register({ key: 'panel:a', extension: 'plugin:a', surface: 'panel' });
  policy.setVisible('panel:a', true);
  clock.advance(5000);
  assert.deepEqual(slept, []);

  policy.setVisible('panel:a', false);
  clock.advance(200);
  assert.deepEqual(slept.sort(), ['boot:a', 'panel:a']);
});

test('a sleeping frame wakes and comes back with its saved state', async () => {
  const { createFrameSleepPolicy } = await loadPolicy();
  const clock = fakeClock();
  const saved = new Map();
  const live = new Map();
  const spawn = key => {
    const frame = {
      state: structuredClone(saved.get(key) ?? { opens: 0 }),
      write(patch) { Object.assign(frame.state, patch); saved.set(key, structuredClone(frame.state)); },
      dispose() { live.delete(key); },
    };
    live.set(key, frame);
    return frame;
  };
  const policy = createFrameSleepPolicy({
    idleMs: 100, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    onSleep: key => live.get(key).dispose(),
  });

  policy.register({ key: 'panel:a', extension: 'plugin:a', surface: 'panel' });
  const first = spawn('panel:a');
  first.write({ opens: 1, window: 'the first' });
  assert.equal(live.has('panel:a'), true);

  clock.advance(100);
  assert.equal(live.has('panel:a'), false, 'the frame is disposed when it sleeps');
  assert.equal(saved.get('panel:a').window, 'the first', 'its state stays saved');

  policy.wake('panel:a');
  const second = spawn('panel:a');
  assert.equal(live.has('panel:a'), true);
  assert.deepEqual(second.state, { opens: 1, window: 'the first' });
  policy.touch('panel:a');
});

test('changing the threshold reschedules waiting frames, and unregister removes them', async () => {
  const { createFrameSleepPolicy } = await loadPolicy();
  const clock = fakeClock();
  const slept = [];
  const policy = createFrameSleepPolicy({ idleMs: 60000, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, onSleep: key => slept.push(key) });

  policy.register({ key: 'boot:a', extension: 'plugin:a', surface: 'boot' });
  clock.advance(1000);
  policy.setIdleMs(100);
  clock.advance(100);
  assert.deepEqual(slept, ['boot:a']);

  policy.register({ key: 'boot:b', extension: 'plugin:b', surface: 'boot' });
  policy.unregister('boot:b');
  clock.advance(1000);
  assert.deepEqual(slept, ['boot:a']);
  assert.equal(clock.pending, 0);
});
