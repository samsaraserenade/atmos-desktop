'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { frameStats, readGpu, holds60 } = require('./glass-measure.cjs');

test('frame intervals as rates: the average, the slowest 1%, how many late', () => {
  const steady = Array.from({ length: 600 }, () => 16.67);
  assert.deepEqual(frameStats(steady), { frames: 600, fps: 60, low1: 60, over17: 0, over34: 0 });
  assert.equal(holds60(frameStats(steady)), true);
  const hitched = [...Array.from({ length: 590 }, () => 16.67), ...Array.from({ length: 10 }, () => 50)];
  const stats = frameStats(hitched);
  assert.equal(stats.over34, 1.7);
  assert.equal(stats.low1, 20);
  assert.equal(holds60(stats), false, 'the slowest 1% at 20 fps: not holding 60');
  assert.equal(frameStats([]), null);
  assert.equal(frameStats([0, -1, 5000]), null, 'nonsense intervals left out');
  assert.equal(frameStats(Array.from({ length: 100 }, () => 6.94)).fps, 144.1, 'a 144 Hz screen');
});

test('nvidia-smi\'s line read: use, power, clock', () => {
  assert.deepEqual(readGpu('37, 112.45, 2520\n'), { use: 37, power: 112.45, clock: 2520 });
  assert.equal(readGpu(''), null);
  assert.equal(readGpu('[N/A], [N/A], [N/A]'), null);
});

test('the windows are moved through hyprEval (Hyprland\'s request socket), never a hyprctl process each 16 ms', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { createGlassMeasure } = require('./glass-measure.cjs');
  const { lua } = require('./hypr.cjs');
  const runs = [];
  const evals = [];
  class FakeWindow {
    constructor(options) { this.title = options.title; this.webContents = { executeJavaScript: async () => [] }; }
    on() {}
    loadURL() { return Promise.resolve(); }
    isDestroyed() { return false; }
    destroy() {}
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-glass-'));
  const measure = createGlassMeasure({
    BrowserWindow: FakeWindow, lua, count: 2,
    run: async (file, args) => { runs.push([file, ...args].join(' ')); return { code: 0, stdout: '[]' }; },
    hyprEval: async text => { evals.push(text); return 'ok'; },
    windows: () => [{ kind: 'atmos', title: 'Atmos Glass Test 1', address: '0x1' }, { kind: 'atmos', title: 'Atmos Glass Test 2', address: '0x2' }],
    reportFile: path.join(dir, 'report.json'),
  });
  await measure.measure({ screen: { width: 1920, height: 1080 }, seconds: 0.3, baseline: 0 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.ok(evals.length >= 3, `moved through hyprEval: ${evals.length}`);
  assert.deepEqual(runs.filter(line => line.includes('hyprctl eval')), [], 'no hyprctl eval process');
});
