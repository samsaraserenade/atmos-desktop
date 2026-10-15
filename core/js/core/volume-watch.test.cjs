'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { parseVolume, isVolumeEvent, watchVolume } = require('./volume-watch.cjs');

test('wpctl\'s answer', () => {
  assert.deepEqual(parseVolume('Volume: 0.40\n'), { percent: 40, muted: false });
  assert.deepEqual(parseVolume('Volume: 0.40 [MUTED]'), { percent: 40, muted: true });
  assert.deepEqual(parseVolume('Volume: 1.00'), { percent: 100, muted: false });
  assert.deepEqual(parseVolume('Volume: 0.055'), { percent: 6, muted: false });
  for (const other of ['', 'Translate ID error: no such object', null]) assert.equal(parseVolume(other), null);
});

test('pactl\'s events that can mean the volume changed', () => {
  assert.equal(isVolumeEvent("Event 'change' on sink #54"), true);
  assert.equal(isVolumeEvent("Event 'change' on server #4294967295"), true);
  assert.equal(isVolumeEvent("Event 'change' on sink-input #91"), false, 'a stream, not the output');
  assert.equal(isVolumeEvent("Event 'new' on sink #54"), false);
  assert.equal(isVolumeEvent("Event 'change' on source #60"), false, 'the microphone');
});

function harness(readings) {
  const timers = [];
  const children = [];
  const changes = [];
  const firsts = [];
  const warnings = [];
  const queue = [...readings];
  const watch = watchVolume({
    onChange: (value, { first }) => { changes.push(value); firsts.push(first); },
    warn: message => warnings.push(message),
    spawn: () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.kill = () => { child.killed = true; };
      children.push(child);
      return child;
    },
    // A reading, or an Error: wpctl failing (PipeWire not up yet).
    read: () => { const next = queue.length > 1 ? queue.shift() : queue[0]; return next instanceof Error ? Promise.reject(next) : Promise.resolve(next); },
    setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; },
    clearTimer: timer => { timer.cleared = true; },
  });
  const flush = async () => { await new Promise(resolve => setImmediate(resolve)); };
  const runTimers = async () => {
    for (const timer of timers.splice(0)) if (!timer.cleared) timer.fn();
    await flush();
  };
  return { watch, children, changes, firsts, warnings, flush, runTimers, timers };
}

test('the first reading is reported as the first, then only real changes, one per burst', async () => {
  const h = harness(['Volume: 0.40', 'Volume: 0.45', 'Volume: 0.45', 'Volume: 0.45 [MUTED]']);
  await h.flush();
  assert.deepEqual(h.changes, [{ percent: 40, muted: false }], 'where things start, for a tray that looked too early');
  assert.deepEqual(h.firsts, [true], 'marked first: not a change to flash');
  assert.equal(h.timers.length, 0, 'nothing asked again once there is a reading');
  h.changes.length = 0;
  h.firsts.length = 0;
  const pactl = h.children[0];
  pactl.stdout.emit('data', "Event 'change' on sink #54\nEvent 'change' on sink #54\nEvent 'chan");
  assert.equal(h.timers.length, 1, 'a burst is one reading');
  await h.runTimers();
  assert.deepEqual(h.changes, [{ percent: 45, muted: false }]);
  assert.deepEqual(h.firsts, [false]);
  pactl.stdout.emit('data', "ge' on sink #54\n");
  await h.runTimers();
  assert.deepEqual(h.changes.length, 1, 'the same volume again (a stream started) says nothing');
  pactl.stdout.emit('data', "Event 'change' on sink-input #91\n");
  assert.equal(h.timers.length, 0, 'a stream\'s own volume is not the output\'s');
  pactl.stdout.emit('data', "Event 'change' on sink #54\n");
  await h.runTimers();
  assert.deepEqual(h.changes.at(-1), { percent: 45, muted: true });
});

test('pactl ending is started again; stop() ends it for good', async () => {
  const h = harness(['Volume: 0.40']);
  await h.flush();
  h.children[0].emit('exit', 0);
  assert.equal(h.timers.at(-1).ms, 2000);
  await h.runTimers();
  assert.equal(h.children.length, 2, 'started again');
  h.watch.stop();
  assert.equal(h.children[1].killed, true);
  h.children[1].emit('exit', null);
  assert.equal(h.timers.filter(timer => !timer.cleared).length, 0, 'not again after stop()');
});

// At login Atmos can start before PipeWire (10 Oct: Atmos at 13:46:22, PipeWire
// at 13:46:23): wpctl fails, or answers without a volume while WirePlumber has
// no default sink yet. The tray looked then and found none; this watcher must
// say so once there is one, with no change of volume to wait for.
test('audio not ready at startup, then ready: the first reading is reported, asked again until then', async () => {
  const notUp = new Error('Could not connect to PipeWire');
  const h = harness([notUp, notUp, '', 'Volume: 0.40', 'Volume: 0.40']);
  await h.flush();
  assert.deepEqual(h.changes, [], 'nothing to say yet');
  assert.equal(h.timers.length, 1, 'asked again later');
  assert.equal(h.timers[0].ms, 2000);
  await h.runTimers();
  assert.equal(h.timers.at(-1).ms, 4000, 'less often each time');
  await h.runTimers();
  assert.deepEqual(h.changes, [], 'PipeWire up, no default sink yet (no volume in the answer)');
  await h.runTimers();
  assert.deepEqual(h.changes, [{ percent: 40, muted: false }], 'shown as soon as there is one');
  assert.deepEqual(h.firsts, [true]);
  assert.equal(h.timers.filter(timer => !timer.cleared).length, 0, 'not asked again after');
  assert.equal(h.warnings.length, 1, 'said once in the log, not every 2 s');
  h.children[0].stdout.emit('data', "Event 'change' on sink #54\n");
  await h.runTimers();
  assert.equal(h.changes.length, 1, 'the same volume after is not a change');
});

test('audio ready at startup through pactl: an event or pactl started again reports the first reading', async () => {
  // WirePlumber choosing the default sink: an event on the server.
  const viaEvent = harness(['', 'Volume: 0.25 [MUTED]']);
  await viaEvent.flush();
  viaEvent.children[0].stdout.emit('data', "Event 'change' on server #0\n");
  await viaEvent.runTimers();
  assert.deepEqual(viaEvent.changes, [{ percent: 25, muted: true }]);
  assert.deepEqual(viaEvent.firsts, [true]);
  viaEvent.watch.stop();

  // pactl couldn't connect and ended; started again, it looks again.
  const viaRestart = harness([new Error('Connection refused'), 'Volume: 0.50']);
  await viaRestart.flush();
  const [askAgain] = viaRestart.timers;
  askAgain.cleared = true; // only the restart, here
  viaRestart.children[0].emit('exit', 1);
  await viaRestart.runTimers();
  assert.ok(viaRestart.children.length >= 2, 'pactl started again');
  assert.deepEqual(viaRestart.changes, [{ percent: 50, muted: false }]);
  assert.deepEqual(viaRestart.firsts, [true]);
  viaRestart.watch.stop();
  assert.equal(viaRestart.timers.filter(timer => !timer.cleared).length, 0, 'stop() ends the asking again too');
});
