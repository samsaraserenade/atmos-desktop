import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeAtmos } from '../.atmos-sdk/testing/fake-atmos.mjs';
import manifest from '../extension.json' with { type: 'json' };

installFakeAtmos({ manifest });
const { slotFor, createSlotPump, createMonitor, normalizeSettings } = await import('../boot.js');

const GIB = 1024 ** 3;

function snapshot(overrides = {}) {
  return {
    timestamp: 1,
    uptime: 7200,
    loadavg: [0.4, 0.3, 0.2],
    cpu: { percent: 14.4, cores: [{ index: 0, percent: 10 }, { index: 1, percent: 18 }], count: 2 },
    memory: { total: 16 * GIB, used: 4.2 * GIB, available: 11.8 * GIB, percent: 26.3, swap: { total: 4 * GIB, used: 0 }, swapPercent: 0, zram: null },
    net: { rxRate: 0, txRate: 0, rxTotal: 0, txTotal: 0 },
    disk: { readRate: 0, writeRate: 0, utilPercent: 0, readTotal: 0, writeTotal: 0 },
    gpu: { utilPercent: 37.2, memUsed: 2.5 * GIB, memTotal: 8 * GIB, memPercent: 31.25, tempC: 41 },
    processes: [{ pid: 10, name: 'electron', pss: 200 * 1024 * 1024, atmos: true }],
    atmosProcesses: [{ pid: 10, name: 'electron', pss: 200 * 1024 * 1024, atmos: true }],
    processCount: 1,
    ...overrides,
  };
}

test('slotFor gives CPU and RAM text, GPU and VRAM text, and falls back without a GPU', () => {
  const data = snapshot();
  assert.deepEqual(slotFor(data, 'cpu-ram'), {
    text: '14%',
    sub: '4.2G',
    title: 'CPU 14% | RAM 4.2G of 16.0G',
  });
  assert.deepEqual(slotFor(data, 'gpu-vram'), {
    text: '37%',
    sub: '2.5G',
    title: 'GPU 37% | VRAM 2.5G of 8.0G',
  });
  assert.equal(slotFor(snapshot({ gpu: null }), 'gpu-vram').text, '14%');
  assert.equal(slotFor(null, 'cpu-ram'), null);
});

test('slot pump never writes more than four times a second and keeps the latest update', () => {
  let clock = 1000;
  const writes = [];
  const scheduled = [];
  const pump = createSlotPump({
    set: slot => {
      writes.push(slot);
      return Promise.resolve();
    },
    now: () => clock,
    minMs: 250,
    schedule: (fn, ms) => {
      scheduled.push({ fn, at: clock + ms });
      return scheduled.length;
    },
    cancel: () => {},
  });

  assert.equal(pump.push({ text: '1%' }), true);
  clock += 50;
  assert.equal(pump.push({ text: '2%' }), false);
  clock += 50;
  assert.equal(pump.push({ text: '3%' }), false);
  assert.equal(writes.length, 1);
  assert.equal(scheduled.length, 1);
  scheduled[0].fn();
  assert.deepEqual(writes.map(slot => slot.text), ['1%', '3%']);
  assert.equal(pump.push({ text: '3%' }), false);
  assert.equal(writes.length, 2);
});

test('monitor scans processes only while a view is open and forces a scan for the panel', async () => {
  let clock = 0;
  const collectCalls = [];
  const slotCalls = [];
  const emitted = [];
  const monitor = createMonitor({
    now: () => clock,
    collect: async options => {
      collectCalls.push(options);
      return snapshot({ processes: options.includeProcesses ? snapshot().processes : null });
    },
    setSlot: slot => {
      slotCalls.push(slot);
      return Promise.resolve();
    },
    onSnapshot: data => emitted.push(data),
    config: { pollMs: 1000, taskbarMode: 'cpu-ram', gpuEnabled: true },
  });

  await monitor.tick();
  assert.deepEqual(collectCalls.at(-1), { includeProcesses: false, gpu: true, processLimit: 300 });

  monitor.setView('popup-token', true);
  await monitor.tick();
  assert.equal(collectCalls.at(-1).includeProcesses, true);
  assert.equal(monitor.viewCount(), 1);

  monitor.setView('popup-token', false);
  await monitor.tick();
  assert.equal(collectCalls.at(-1).includeProcesses, false);

  await monitor.snapshot();
  assert.equal(collectCalls.at(-1).includeProcesses, true);

  monitor.setView('panel-token', true);
  clock = 7000;
  assert.equal(monitor.viewCount(), 0);

  assert.equal(emitted.length, collectCalls.length);
  assert.equal(slotCalls[0].text, '14%');
  monitor.configure({ taskbarMode: 'gpu-vram' });
  await monitor.tick();
  assert.equal(slotCalls.at(-1).text, '37%');
  monitor.stop();
});

test('normalizeSettings clamps the poll interval and taskbar mode', () => {
  assert.deepEqual(normalizeSettings({}), { pollMs: 1000, taskbarMode: 'cpu-ram', gpuEnabled: true });
  assert.deepEqual(normalizeSettings({ pollMs: 10, taskbarMode: 'gpu-vram', gpuEnabled: false }), { pollMs: 500, taskbarMode: 'gpu-vram', gpuEnabled: false });
  assert.deepEqual(normalizeSettings({ pollMs: 99999, taskbarMode: 'bogus' }), { pollMs: 10000, taskbarMode: 'cpu-ram', gpuEnabled: true });
});

test('boot frame wires the taskbar slot, views and launcher commands', async () => {
  const seenOptions = [];
  const atmos = installFakeAtmos({
    manifest,
    extension: { id: 'atmos-btop', kind: 'plugin', access: 'full' },
    surface: { type: 'boot', id: 'atmos-btop' },
    state: { pollMs: 1000, taskbarMode: 'gpu-vram', gpuEnabled: true },
  });
  atmos.fake.handle('plugin:atmos-btop', 'snapshot', async options => {
    seenOptions.push(options);
    return snapshot();
  });

  await import('../boot.js?boot-integration=1');
  await new Promise(resolve => setTimeout(resolve, 30));

  assert.equal(atmos.fake.taskbarSlot.text, '37%');
  assert.equal(atmos.fake.taskbarSlot.sub, '2.5G');
  assert.deepEqual([...atmos.fake.commandsHandled].sort(), ['gpu', 'sys', 'top']);
  assert.equal(typeof atmos.fake.exposed.snapshot, 'function');
  assert.equal(seenOptions[0].includeProcesses, false);

  const sys = await atmos.fake.runCommand('sys');
  assert.equal(sys.done, 'Opened Device Monitor.');
  assert.equal(atmos.fake.panelShown, 1);

  const gpu = await atmos.fake.runCommand('gpu');
  assert.match(gpu.done, /^GPU 37%/);
  assert.equal(atmos.fake.panelShown, 2);

  await atmos.fake.runCommand('top');
  assert.equal(atmos.fake.panelShown, 3);
  assert.equal(atmos.fake.exposed.takeFocus(), 'processes');

  atmos.fake.emit('view', { token: 'test-panel', open: true });
  await atmos.fake.exposed.snapshot();
  assert.equal(seenOptions.at(-1).includeProcesses, true);

  atmos.fake.emit('view', { token: 'test-panel', open: false });

  atmos.fake.clickSlot();
  assert.equal(atmos.fake.panelShown, 4);
  atmos.fake.unload();
});
