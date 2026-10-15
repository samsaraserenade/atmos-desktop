'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createSnipTimeline } = require('./snip-timeline.cjs');

test('a snip\'s steps in ms from the key, the overlays Hyprland mapped, and the GPU meanwhile, in two lines a second after it ends', () => {
  let t = 1000;
  const lines = [], timers = [];
  const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stdout.setEncoding = () => child.stdout; child.kill = () => { child.killed = true; };
  const timeline = createSnipTimeline({ now: () => t, epoch: () => 1760000000000, log: line => lines.push(line), spawn: () => child, gpuTool: '/usr/bin/nvidia-smi', setTimer: fn => timers.push(fn) });
  timeline.begin('region');
  child.stdout.emit('data', '8, 210, 12.0\n');
  t = 1015; timeline.mark('windows listed');
  t = 1620; timeline.mark('cursor wait over');
  t = 1700; child.stdout.emit('data', '61, 1800, 48.5\n'); timeline.layer({ type: 'openlayer', namespace: 'hyprpicker' });
  t = 1800; child.stdout.emit('data', '35, 1700, 40.0\n');
  t = 2900; child.stdout.emit('data', '9, 400, 15.0\n'); timeline.end('saved');
  assert.deepEqual(lines, [], 'not before its tail');
  timers.shift()();
  assert.equal(lines[0], '[snip] timeline (region, heard at 1760000000000 ms): heard 0 · windows listed 15 · cursor wait over 620 · openlayer hyprpicker 700 · end: saved 1900');
  assert.equal(lines[1], '[snip] GPU: 8% at 210 MHz before; peak 61% at 700 ms (1800 MHz, up to 48.5 W); 20+ points above from 700–800 ms (100 ms); 4 samples');
  assert.ok(child.killed, 'nvidia-smi stopped');
});

test('without nvidia-smi, the steps alone', () => {
  const lines = [], timers = [];
  const timeline = createSnipTimeline({ now: () => 0, epoch: () => 1, log: line => lines.push(line), setTimer: fn => timers.push(fn) });
  timeline.begin('screen'); timeline.end('cancelled'); timers.shift()();
  assert.match(lines[1], /GPU: not read/);
});
