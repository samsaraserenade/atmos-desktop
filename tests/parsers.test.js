import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parseProcStat,
  cpuDelta,
  parseMeminfo,
  parseSwaps,
  parseNetDev,
  parseDiskStats,
  parseSmapsRollup,
  parseNvidiaSmi,
  createCollector,
  isAtmos,
  nameOf,
  parseSession,
  groupOf,
} = require('../main.cjs');

const KB = 1024;
const MIB = 1024 * 1024;

const STAT_A = `cpu  100 0 50 850 0 0 0 0 0 0
cpu0 50 0 25 425 0 0 0 0 0 0
cpu1 50 0 25 425 0 0 0 0 0 0
intr 12345
ctxt 6789
btime 1700000000
`;

const STAT_B = `cpu  125 0 65 910 0 0 0 0 0 0
cpu0 60 0 30 460 0 0 0 0 0 0
cpu1 65 0 35 450 0 0 0 0 0 0
intr 22345
ctxt 7789
btime 1700000000
`;

const MEMINFO = `MemTotal:       16175984 kB
MemFree:          815040 kB
MemAvailable:    8452460 kB
Buffers:            1900 kB
Cached:          4460156 kB
SwapTotal:       4194300 kB
SwapFree:        4194300 kB
`;

const SWAPS = `Filename				Type		Size		Used		Priority
/dev/zram0                              partition	4194300		1048576		100
`;

const NET_DEV = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo:  296359     443    0    0    0     0          0         0   296359     443    0    0    0     0       0          0
  eth0:    1000      10    0    0    0     0          0         0     2000      20    0    0    0     0       0          0
 wlan0:    5000      50    0    0    0     0          0         0     7000      70    0    0    0     0       0          0
`;

const DISKSTATS = ` 259       0 nvme0n1 596629 8188 20721024 169004 266700 41284 15385425 1464469 0 247257 1652269 0 0 0 0 6813 18795
 259       1 nvme0n1p1 518 1645 6381 293 12 0 10 4 0 24 298 0 0 0 0 0 0
 252       0 zram0 75 0 2848 0 1 0 8 0 0 0 0 0 0 0 0 0 0
`;

const SMAPS = `561201efd000-7fff592a2000 ---p 00000000 00:00 0                          [rollup]
Rss:                4220 kB
Pss:                 353 kB
Pss_Dirty:           112 kB
Pss_Anon:            112 kB
`;

test('/proc/stat parses aggregate and per-core totals', () => {
  const parsed = parseProcStat(STAT_A);
  assert.equal(parsed.aggregate.total, 1000);
  assert.equal(parsed.aggregate.idle, 850);
  assert.equal(parsed.cores.length, 2);
  assert.deepEqual(parsed.cores.map(core => core.index), [0, 1]);
  assert.equal(parsed.cores[0].total, 500);
});

test('CPU deltas give aggregate and per-core percentages', () => {
  const delta = cpuDelta(parseProcStat(STAT_A), parseProcStat(STAT_B));
  assert.equal(delta.percent, 40);
  assert.deepEqual(delta.cores, [
    { index: 0, percent: 30 },
    { index: 1, percent: 50 },
  ]);
  assert.deepEqual(cpuDelta(null, parseProcStat(STAT_B)), { percent: 0, cores: [] });
});

test('/proc/meminfo gives RAM and swap usage', () => {
  const memory = parseMeminfo(MEMINFO);
  assert.equal(memory.total, 16175984 * KB);
  assert.equal(memory.available, 8452460 * KB);
  assert.equal(memory.used, (16175984 - 8452460) * KB);
  assert.equal(memory.percent, 47.7);
  assert.equal(memory.swap.total, 4194300 * KB);
  assert.equal(memory.swap.used, 0);
  assert.equal(memory.swapPercent, 0);
});

test('/proc/swaps finds zram usage', () => {
  const swaps = parseSwaps(SWAPS);
  assert.equal(swaps.devices.length, 1);
  assert.equal(swaps.zram.count, 1);
  assert.equal(swaps.zram.total, 4194300 * KB);
  assert.equal(swaps.zram.used, 1048576 * KB);
  assert.equal(swaps.zram.percent, 25);
  assert.equal(parseSwaps('').zram, null);
  assert.equal(parseSwaps('Filename Type Size Used Priority\n').zram, null);
});

test('/proc/net/dev totals skip loopback and report both directions', () => {
  const net = parseNetDev(NET_DEV);
  assert.equal(net.interfaces.length, 3);
  assert.equal(net.rxBytes, 6000);
  assert.equal(net.txBytes, 9000);
  assert.deepEqual(net.interfaces.find(item => item.name === 'wlan0'), { name: 'wlan0', rxBytes: 5000, txBytes: 7000 });
});

test('/proc/diskstats sums whole physical disks only', () => {
  const disk = parseDiskStats(DISKSTATS);
  assert.equal(disk.devices.length, 3);
  assert.equal(disk.total.readBytes, 20721024 * 512);
  assert.equal(disk.total.writeBytes, 15385425 * 512);
  assert.equal(disk.total.ioMs, 247257);
});

test('smaps_rollup returns PSS and RSS in bytes', () => {
  const parsed = parseSmapsRollup(SMAPS);
  assert.deepEqual(parsed, { pss: 353 * KB, rss: 4220 * KB, anon: 112 * KB });
  assert.equal(parseSmapsRollup('no counters here'), null);
});

test('nvidia-smi csv parses the first GPU and rejects bad output', () => {
  const gpu = parseNvidiaSmi('27, 488, 8188, 35.80\n');
  assert.equal(gpu.utilPercent, 27);
  assert.equal(gpu.memUsed, 488 * MIB);
  assert.equal(gpu.memTotal, 8188 * MIB);
  assert.equal(gpu.memPercent, 6);
  assert.equal(gpu.tempC, 35.8);
  assert.equal(parseNvidiaSmi(''), null);
  assert.equal(parseNvidiaSmi('[N/A], 10, 100, 40'), null);
  assert.equal(parseNvidiaSmi('10, 20'), null);
});

test('collector combines parsers, rates and process PSS scans', async () => {
  const files = {
    '/proc/stat': STAT_A,
    '/proc/meminfo': MEMINFO,
    '/proc/swaps': SWAPS,
    '/proc/net/dev': NET_DEV,
    '/proc/diskstats': DISKSTATS,
    '/proc/loadavg': '0.50 0.40 0.30 1/200 1234\n',
    '/proc/uptime': '12345.67 9999.00\n',
    '/proc/1/smaps_rollup': 'Rss: 2000 kB\nPss: 1000 kB\n',
    '/proc/1/comm': 'atmos\n',
    '/proc/1/cmdline': '/usr/lib/atmos/atmos\0',
    '/proc/2/smaps_rollup': 'Rss: 9000 kB\nPss: 5000 kB\n',
    '/proc/2/comm': 'firefox\n',
    '/proc/2/cmdline': '/usr/lib/firefox/firefox\0',
    '/proc/10/smaps_rollup': 'Rss: 4000 kB\nPss: 2000 kB\n',
    '/proc/10/comm': 'electron\n',
    '/proc/10/cmdline': '/usr/bin/electron\0--type=renderer\0',
  };
  let clock = 100000;
  const calls = [];
  const collector = createCollector({
    readFile: path => files[path] ?? null,
    readDir: () => ['1', '2', '10', 'self'],
    exec: async (file, args) => {
      calls.push([file, ...args]);
      return '27, 488, 8188, 35.80\n';
    },
    now: () => clock,
    delay: async () => {},
  });

  const first = await collector.snapshot({ includeProcesses: false });
  assert.equal(first.processes, null);
  assert.equal(first.atmosProcesses, null);
  assert.equal(first.memory.percent, 47.7);
  assert.equal(first.memory.zram.percent, 25);
  assert.equal(first.gpu.tempC, 35.8);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'nvidia-smi');
  assert.equal(calls[0][1], '--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu');

  files['/proc/stat'] = STAT_B;
  files['/proc/net/dev'] = NET_DEV
    .replace('eth0:    1000', 'eth0:    3000')
    .replace('wlan0:    5000', 'wlan0:    6000');
  files['/proc/diskstats'] = DISKSTATS
    .replace('20721024', '20722024')
    .replace('15385425', '15387425')
    .replace('247257', '247757');
  clock += 1000;

  const second = await collector.snapshot({ includeProcesses: true, gpu: true, processLimit: 2 });
  assert.equal(second.cpu.percent, 40);
  assert.deepEqual(second.cpu.cores, [
    { index: 0, percent: 30 },
    { index: 1, percent: 50 },
  ]);
  assert.equal(second.net.rxRate, 3000);
  assert.equal(second.net.txRate, 0);
  assert.equal(second.disk.readRate, 1000 * 512);
  assert.equal(second.disk.writeRate, 2000 * 512);
  assert.equal(second.disk.utilPercent, 50);
  assert.equal(second.processCount, 3);
  assert.deepEqual(second.processes, [
    { pid: 2, name: 'firefox', pss: 5000 * KB, atmos: false, group: 'app' },
    { pid: 10, name: 'electron', pss: 2000 * KB, atmos: false, group: 'app' },
  ]);
  assert.deepEqual(second.atmosProcesses, [
    { pid: 1, name: 'atmos', pss: 1000 * KB, atmos: true, group: 'atmos' },
  ]);
});

test('Atmos\'s own processes are shown by the name Atmos gives them, asked every 5 s and only for the list', async () => {
  let clock = 1000;
  let asked = 0;
  let answer = 'Atmos: 90 MiB in 2 processes\n      7     60 MiB  Graphics\n      8     30 MiB  Terminal (window)\n';
  const files = { '/proc/stat': STAT_A };
  for (const [pid, comm, kb] of [[7, 'atmos', 300], [8, 'atmos', 200], [9, 'bash', 100]]) {
    files[`/proc/${pid}/smaps_rollup`] = `Rss: ${kb} kB\nPss: ${kb} kB\n`;
    files[`/proc/${pid}/comm`] = `${comm}\n`;
  }
  const make = () => createCollector({
    readFile: path => files[path] ?? null, readDir: () => ['7', '8', '9'], now: () => clock, delay: async () => {},
    exec: async (file, args) => { assert.deepEqual([file, ...args], ['/usr/bin/atmos', 'processes']); asked += 1; if (!answer) throw new Error('no'); return answer; },
  });
  const collector = make();
  const names = async from => (await from.snapshot({ gpu: false })).processes.map(item => item.name);
  await collector.snapshot({ gpu: false, includeProcesses: false });
  assert.equal(asked, 0);
  assert.deepEqual(await names(collector), ['Graphics', 'Terminal (window)', 'bash']);
  await names(collector);
  assert.equal(asked, 1);
  clock += 5001;
  answer = null;
  assert.deepEqual(await names(collector), ['Graphics', 'Terminal (window)', 'bash'], 'kept when it can\'t be asked');
  answer = 'Opened something else';
  const older = make();
  asked = 0;
  assert.deepEqual(await names(older), ['atmos', 'atmos', 'bash']);
  clock += 60000;
  await names(older);
  assert.equal(asked, 1, 'an Atmos without it isn\'t asked again');
});

test('the atmos tag: Atmos\'s own programs, not another Electron app or a folder called atmos', () => {
  assert.equal(isAtmos('atmos', '/home/me/.local/share/atmos/unpacked/1/atmos --type=renderer'), true);
  assert.equal(isAtmos('Hyprland', '/usr/lib/atmos/compositor/bin/Hyprland --config /usr/share/atmos/hyprland.lua'), true);
  assert.equal(isAtmos('python3', '/usr/bin/python3 -I /usr/lib/atmos/atmos-notifications'), true);
  assert.equal(isAtmos('bash', 'bash /usr/bin/atmos-run'), true);
  assert.equal(isAtmos('electron', '/usr/lib/electron/electron /usr/lib/someapp'), false);
  assert.equal(isAtmos('node-MainThread', 'node /home/me/Atmos/thing/recorder.mjs'), false);
});

test('the list in three parts: apps, Atmos with its helpers, and what runs in the background', () => {
  assert.equal(parseSession('12 (a) name)) S 1 12 900 0 -1'), 900);
  assert.equal(parseSession(null), null);
  const ours = new Set([900]);
  assert.equal(groupOf({ atmos: true, session: 5, cgroup: '0::/app.slice/x.service\n' }, ours), 'atmos');
  assert.equal(groupOf({ atmos: false, session: 900, cgroup: '0::/app.slice/app-atmos-1.scope\n' }, ours), 'atmos');
  assert.equal(groupOf({ atmos: false, session: 6, cgroup: '0::/session.slice/pipewire.service\n' }, ours), 'background');
  assert.equal(groupOf({ atmos: false, session: 7, cgroup: '0::/app.slice/app-atmos-1.scope\n' }, ours), 'app');
  assert.equal(groupOf({ atmos: false, session: null, cgroup: '' }, ours), 'app');
});

test('a script goes by its own name, and a name cut at 15 letters is shown in full', () => {
  assert.equal(nameOf('python3', ['/usr/bin/python3', '-I', '/usr/lib/atmos/atmos-notifications']), 'atmos-notifications');
  assert.equal(nameOf('node-MainThread', ['/usr/bin/node', '/home/me/Atmos Lab/recorder.mjs', '/x']), 'recorder.mjs');
  assert.equal(nameOf('bash', ['bash', '-c', 'source /a/b']), 'bash');
  assert.equal(nameOf('bash', ['/usr/bin/bash', '-l']), 'bash');
  assert.equal(nameOf('xdg-desktop-por', ['/usr/lib/xdg-desktop-portal-gtk']), 'xdg-desktop-portal-gtk');
  assert.equal(nameOf('atmos', ['/x/atmos --type=zygote --no-sandbox']), 'Page starter');
  assert.equal(nameOf('firefox', ['/usr/lib/firefox/firefox']), 'firefox');
  assert.equal(nameOf('', []), '');
});
