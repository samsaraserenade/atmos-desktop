import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parseProcStat,
  percentBetween,
  parseMeminfo,
  parseIo,
  parseNetDev,
  parseConnections,
  parseDiskStats,
  parseSmapsRollup,
  parseNvidiaSmi,
  parseNvidiaPmon,
  createCollector,
  isAtmos,
  nameOf,
  parseStat,
  programOf,
  groupOf,
  belongsTo,
} = require('../reader.cjs');

const KB = 1024;
const stat = (pid, parent, session, started, ticks = 0) => `${pid} (a) b) S ${parent} ${pid} ${session}${' 0'.repeat(7)} ${ticks} 0${' 0'.repeat(6)} ${started} 0\n`;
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

test('/proc/stat: the processor\'s time, and how busy between two', () => {
  assert.deepEqual(parseProcStat(STAT_A), { total: 1000, idle: 850 });
  assert.equal(percentBetween(parseProcStat(STAT_A), parseProcStat(STAT_B)), 40);
  assert.equal(percentBetween(null, parseProcStat(STAT_B)), 0);
  assert.equal(parseProcStat(''), null);
});

test('nvidia-smi pmon: each process by its number, whichever column says it', () => {
  assert.deepEqual([...parseNvidiaPmon('# gpu         pid   type     sm    mem    command\n# Idx           #    C/G      %      %    name\n    0       2400     G      7     58    Hyprland\n    0       2715     G      -      -    atmos\n')], [[2400, 7]]);
  assert.equal(parseNvidiaPmon('No devices were found').size, 0);
  assert.deepEqual([...parseNvidiaPmon('# gpu pid type sm mem command\n# Idx # C/G % % name\n 0 10 G 90 1 a\n 1 10 G 70 1 a\n 1 11 G 20 1 b\n')], [[10, 80], [11, 10]], 'two cards: of both');
});

test('/proc/meminfo gives the memory in use', () => {
  const memory = parseMeminfo(MEMINFO);
  assert.equal(memory.total, 16175984 * KB);
  assert.equal(memory.available, 8452460 * KB);
  assert.equal(memory.used, (16175984 - 8452460) * KB);
  assert.equal(memory.percent, 47.7);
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

test('/proc/<pid>/io: what a process has read and written, nothing for one not ours', () => {
  assert.equal(parseIo('rchar: 9\nread_bytes: 5000\nwrite_bytes: 3000\ncancelled_write_bytes: 50\n'), 8000);
  assert.equal(parseIo(null), 0);
});

const link = (here, there, who, sent, received) => `ESTAB 0 0 ${here} ${there} ${who} cubic rto:209 bytes_sent:${sent} bytes_retrans:9 bytes_acked:${sent} bytes_received:${received} segs_out:3\n`;
const firefoxHas = 'users:(("firefox",pid=2,fd=9),("firefox",pid=3,fd=9))';

test('/proc/net/dev: what the cards carried, not a tunnel or this PC itself', () => {
  const text = 'Inter-| Receive | Transmit\n face |bytes packets\n    lo: 900 1 0 0 0 0 0 0 900 1 0 0 0 0 0 0\nenp5s0: 5000 1 0 0 0 0 0 0 300 1 0 0 0 0 0 0\n  wg0:4000 1 0 0 0 0 0 0 200 1 0 0 0 0 0 0\n';
  assert.equal(parseNetDev(text, name => name === 'enp5s0'), 5300);
  assert.equal(parseNetDev(null, () => true), 0);
});

test('ss: each connection once, whose it is, and not this PC talking to itself or one without an owner', () => {
  const text = link('10.0.0.2:5', '1.1.1.1:443', firefoxHas, 100, 2000) + link('127.0.0.1:5', '127.0.0.1:80', firefoxHas, 1, 1)
    + link('[::1]:5', '[::1]:80', firefoxHas, 1, 1) + link('10.0.0.2:6', '1.1.1.1:443', '', 1, 1) + 'ESTAB 0 0 10.0.0.2:7 1.1.1.1:443 users:(("a",pid=4,fd=1)) cubic\n';
  assert.deepEqual([...parseConnections(text)], [['10.0.0.2:5 1.1.1.1:443', { pid: 2, bytes: 2100 }], ['10.0.0.2:7 1.1.1.1:443', { pid: 4, bytes: 0 }]]);
  assert.equal(parseConnections('').size, 0);
});

test('nvidia-smi csv parses the first GPU and rejects bad output', () => {
  const gpu = parseNvidiaSmi('27, 488, 8188\n');
  assert.equal(gpu.utilPercent, 27);
  assert.equal(gpu.memUsed, 488 * MIB);
  assert.equal(gpu.memTotal, 8188 * MIB);
  assert.equal(gpu.memPercent, 6);
  assert.equal(parseNvidiaSmi('5, 100, 1000\n95, 300, 3000\n').utilPercent, 50, 'two cards');
  assert.equal(parseNvidiaSmi('5, 100, 1000\n95, 300, 3000\n').memTotal, 4000 * MIB);
  assert.equal(parseNvidiaSmi(''), null);
  assert.equal(parseNvidiaSmi('[N/A], 10, 100'), null);
  assert.equal(parseNvidiaSmi('10, 20'), null);
});

test('collector combines parsers, rates and process PSS scans', async () => {
  const files = {
    '/proc/stat': STAT_A,
    '/proc/meminfo': MEMINFO,
    '/proc/diskstats': DISKSTATS,
    '/proc/1/smaps_rollup': 'Rss: 2000 kB\nPss: 1000 kB\n',
    '/proc/1/stat': stat(1, 0, 1, 50),
    '/proc/2/stat': stat(2, 1, 2, 51),
    '/proc/10/stat': stat(10, 1, 10, 52),
    '/proc/1/comm': 'atmos\n',
    '/proc/1/cmdline': '/usr/lib/atmos/atmos\0',
    '/proc/2/smaps_rollup': 'Rss: 9000 kB\nPss: 5000 kB\n',
    '/proc/2/comm': 'firefox\n',
    '/proc/2/io': 'rchar: 9\nread_bytes: 2000\nwrite_bytes: 0\ncancelled_write_bytes: 0\n',
    '/proc/2/cmdline': '/usr/lib/firefox/firefox\0',
    '/proc/10/smaps_rollup': 'Rss: 4000 kB\nPss: 2000 kB\n',
    '/proc/10/comm': 'electron\n',
    '/proc/10/cmdline': '/usr/bin/electron\0--type=renderer\0',
  };
  let links = link('10.0.0.2:5', '1.1.1.1:443', firefoxHas, 100, 2000);
  files['/proc/net/dev'] = 'enp5s0: 5000 1 0 0 0 0 0 0 300 1\n';
  let clock = 100000;
  const calls = [];
  const collector = createCollector({
    readFile: path => files[path] ?? null,
    readDir: dir => (dir === '/proc' ? ['1', '2', '10', 'self'] : ['device']), statfs: () => ({ type: 0, blocks: 0, bfree: 0, bsize: 0 }),
    exec: async (file, args) => {
      calls.push([file, ...args]);
      if (file === '/usr/bin/ss') return links;
      return args[0] === 'pmon' ? '# gpu         pid   type     sm    command\n# Idx           #    C/G      %    name\n    0          2     G      7    firefox\n    0          1     G      -    atmos\n' : '27, 488, 8188\n';
    },
    now: () => clock,
    delay: async () => {},
  });

  const first = await collector.snapshot();
  assert.equal(first.memory.percent, 47.7);
  assert.equal(first.processes.every(row => row.net === 0), true, 'nothing to compare with yet');
  assert.equal(calls.length, 4);
  assert.equal(calls[0][0], 'nvidia-smi');
  assert.equal(calls[0][1], '--query-gpu=utilization.gpu,memory.used,memory.total');

  files['/proc/stat'] = STAT_B;
  files['/proc/2/io'] = 'rchar: 9\nread_bytes: 5000\nwrite_bytes: 3000\ncancelled_write_bytes: 50\n';
  files['/proc/2/stat'] = stat(2, 1, 2, 51, 25);
  files['/proc/diskstats'] = DISKSTATS
    .replace('20721024', '20722024')
    .replace('15385425', '15387425')
    .replace('247257', '247757');
  // 3000 more on the one it had, and a new one that has carried 2000.
  links = link('10.0.0.2:5', '1.1.1.1:443', firefoxHas, 100, 5000) + link('10.0.0.2:8', '1.1.1.1:443', firefoxHas, 500, 1500);
  files['/proc/net/dev'] = 'enp5s0: 11000 1 0 0 0 0 0 0 800 1\n';
  clock += 1000;

  const second = await collector.snapshot();
  assert.equal(second.cpu.percent, 40);
  assert.equal(second.disk.readRate, 1000 * 512);
  assert.equal(second.disk.writeRate, 2000 * 512);
  assert.equal(second.disk.utilPercent, 50);
  assert.equal(second.net.rate, 6500);
  assert.deepEqual(second.processes, [
    { id: '1:50', pid: 1, name: 'atmos', group: 'atmos', program: '/usr/lib/atmos/atmos', count: 1, pss: 1000 * KB, cpu: 0, gpu: 0, disk: 0, net: 0 },
    { id: '2:51', pid: 2, name: 'firefox', group: 'app', program: '/usr/lib/firefox/firefox', count: 1, pss: 5000 * KB, cpu: 25, gpu: 7, disk: 6000, net: 5000 },
    { id: '10:52', pid: 10, name: 'electron', group: 'app', program: '/usr/bin/electron', count: 1, pss: 2000 * KB, cpu: 0, gpu: 0, disk: 0, net: 0 },
  ]);
});

/** A pretend /proc: [pid, parent, session, name, memory in KiB, its file, its arguments, its unit]. */
function world(list, { say = () => { throw new Error('no'); }, clock = () => 1000, statfs = () => { throw new Error('none'); } } = {}) {
  const files = { '/proc/stat': STAT_A }, links = {}, killed = [];
  const set = ([pid, parent, session, comm, kb, file = `/usr/bin/${comm}`, args = [file], unit = 'app-atmos-1.scope']) => {
    files[`/proc/${pid}/stat`] = stat(pid, parent, session, pid * 10);
    if (kb) files[`/proc/${pid}/smaps_rollup`] = `Pss: ${kb} kB\n`;
    files[`/proc/${pid}/comm`] = `${comm}\n`;
    files[`/proc/${pid}/cmdline`] = args.join('\0');
    files[`/proc/${pid}/cgroup`] = `0::/${unit}\n`;
    links[`/proc/${pid}/exe`] = file;
  };
  list.forEach(set);
  const collector = createCollector({
    readFile: path => files[path] ?? null, readLink: path => links[path] || '', readDir: () => list.map(([pid]) => String(pid)), statfs, now: clock, delay: async () => {},
    exec: async file => { if (file !== '/usr/bin/atmos') throw new Error('none'); return say(); }, kill: (pid, signal) => killed.push([pid, signal]),
  });
  return { collector, killed, rows: async () => (await collector.snapshot()).processes.map(row => [row.name, row.group, row.count]) };
}

test('Atmos\'s own processes are a row each, by the name Atmos gives them, asked every 5 s', async () => {
  let clock = 1000, asked = 0, answer = 'Atmos: 90 MiB in 2 processes\n      7     60 MiB  Graphics\n      8     30 MiB  Terminal\n';
  const { rows } = world([[7, 1, 7, 'atmos', 300], [8, 7, 7, 'atmos', 200], [9, 7, 9, 'gimp', 100]], { clock: () => clock, say: () => { asked += 1; if (!answer) throw new Error('no'); return answer; } });
  const expected = [['Graphics', 'atmos', 1], ['Terminal', 'atmos', 1], ['gimp', 'app', 1]];
  assert.deepEqual(await rows(), expected);
  await rows();
  assert.equal(asked, 1);
  clock += 5001;
  answer = null;
  assert.deepEqual(await rows(), expected, 'kept when it can\'t be asked');
  assert.equal(asked, 2);
});

const DESK = [
  [100, 50, 100, 'Hyprland', 900, '/usr/lib/atmos/compositor/bin/Hyprland'], [101, 100, 100, 'busctl', 1],
  [200, 100, 200, 'steam', 200, '/s/steam'], [201, 200, 200, 'steamwebhelper', 300, '/s/helper'], [202, 201, 200, 'steamwebhelper', 100, '/s/helper'],
  [203, 200, 200, 'bwrap', 0], [204, 203, 200, 'momentum', 1600, '/s/momentum'],
  [300, 100, 300, 'bash', 2], [301, 300, 300, 'vim', 9],
  [400, 60, 400, 'pipewire', 7, '/usr/bin/pipewire', undefined, 'pipewire.service'], [60, 1, 60, 'systemd', 0],
];

test('an app is one row, its helpers another, and a game beside the shop that started it', async () => {
  assert.deepEqual(await world(DESK).rows(), [
    ['Hyprland', 'atmos', 1], ['busctl', 'atmos', 1], ['steam', 'app', 1], ['steamwebhelper', 'app', 2], ['momentum', 'app', 1],
    ['bash', 'app', 1], ['vim', 'app', 1], ['pipewire', 'background', 1],
  ]);
});

test('ending: an app is asked, by its first process; forced, all of it; nothing else is ever ended', async () => {
  const { collector, killed } = world(DESK);
  assert.deepEqual(await collector.end('201:2010'), { ok: true });
  assert.deepEqual(killed.splice(0), [[201, 'SIGTERM']]);
  assert.deepEqual(await collector.end('201:2010', true), { ok: true });
  assert.deepEqual(killed.splice(0), [[201, 'SIGKILL'], [202, 'SIGKILL']]);
  await collector.end('300:3000');
  assert.deepEqual(killed.splice(0), [[300, 'SIGHUP']], 'a shell: as its terminal closing');
  assert.equal((await collector.end('100:1000', true)).ok, false);
  assert.equal((await collector.end('400:4000')).ok, false);
  assert.deepEqual(await collector.end('204:9999', true), { ok: true, gone: true }, 'another process with its number since');
  assert.deepEqual(await collector.end('nonsense', true), { ok: true, gone: true });
  assert.deepEqual(killed, []);
});

test('the program a process is: its file; a script or a Windows program by its own name too', () => {
  assert.equal(programOf('firefox', [], '/usr/lib/firefox/firefox (deleted)'), '/usr/lib/firefox/firefox');
  assert.notEqual(programOf('python3', ['python3', '/a/one.py'], '/usr/bin/python3'), programOf('python3', ['python3', '/a/two.py'], '/usr/bin/python3'));
  assert.notEqual(programOf('Game.exe', ['Game.exe'], '/usr/bin/wine64-preloader'), programOf('Shop.exe', ['Shop.exe'], '/usr/bin/wine64-preloader'));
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
  assert.deepEqual(parseStat(stat(12, 1, 900, 77)), { parent: 1, session: 900, started: 77, ticks: 0 });
  assert.equal(parseStat(null), null);
  assert.equal(groupOf({ of: { extension: null }, cgroup: '0::/app.slice/x.service\n' }), 'atmos');
  assert.equal(groupOf({ of: { extension: 'Weather' }, cgroup: '0::/session-1.scope\n' }), 'extension');
  assert.equal(groupOf({ of: null, cgroup: '0::/session.slice/pipewire.service\n' }), 'background');
  assert.equal(groupOf({ of: null, cgroup: '0::/session-1.scope\n' }), 'app');
});

test('a helper is what Atmos started in its own session: not a terminal\'s shell, nor an app opened from the launcher', () => {
  const all = new Map([[10, { session: 900, atmos: true }], [11, { session: 900 }], [12, { session: 900 }], [20, { session: 20 }], [30, { session: 900 }], [31, { session: 900 }]]);
  const parents = new Map([[10, 1], [11, 10], [12, 11], [20, 10], [30, 1], [31, 30]]);
  const helper = pid => belongsTo(pid, all, parents, new Set([900])) === all.get(10);
  assert.deepEqual([11, 12].map(helper), [true, true], 'a helper, and what it runs');
  assert.equal(helper(20), false, 'a shell in the terminal');
  assert.deepEqual([30, 31].map(helper), [false, false], 'an app the compositor started, and its own');
});

test('a plugin is one row, its windows, web pages and helpers together, apart from Atmos', async () => {
  const say = () => 'Atmos: 60 MiB in 1 process\n     10     60 MiB  Atmos\nPlugins: 90 MiB in 4 processes\n     11     30 MiB  Music\n     12     30 MiB  Music (web page)\n     13     20 MiB  Music (background)\n     15     10 MiB  Clock\n';
  const atmosAt = pid => [pid, 10, 900, 'atmos', pid, '/usr/lib/atmos/app/atmos'];
  const { collector } = world([[10, 1, 900, 'atmos', 10, '/usr/lib/atmos/app/atmos'], ...[11, 12, 13, 15].map(atmosAt), [14, 13, 900, 'ffmpeg', 14]], { say });
  const { processes } = await collector.snapshot();
  assert.deepEqual(processes.map(row => [row.name, row.group, row.count, row.pss / 1024]).sort(), [['Atmos', 'atmos', 1, 10], ['Clock', 'extension', 1, 15], ['Music', 'extension', 4, 50]]);
  assert.equal((await collector.end(processes.find(row => row.name === 'Music').id)).ok, false, 'not ended from here');
});

test('a helper left running after what started it ended is Atmos\'s, by the scope Atmos has to itself', async () => {
  const say = () => 'Atmos: 90 MiB in 2 processes\n     10     60 MiB  Atmos\n     11     30 MiB  Graphics\n';
  const own = 'app.slice/app-atmos-10.scope', session = 'session-1.scope';
  const list = scope => [
    [5, 1, 900, 'Hyprland', 100, '/usr/lib/atmos/compositor/bin/Hyprland', undefined, session], [10, 5, 900, 'atmos', 90, '/usr/lib/atmos/app/atmos', undefined, scope],
    [11, 10, 900, 'atmos', 80, '/usr/lib/atmos/app/atmos', undefined, session], [12, 1, 900, 'left-behind', 70, undefined, undefined, scope],
    [15, 1, 900, 'left-by-the-last', 65, undefined, undefined, 'app.slice/app-atmos-9.scope'], // Atmos reloaded since
    [13, 1, 900, 'opened', 60, undefined, undefined, session], [14, 10, 14, 'shell', 50, undefined, undefined, scope],
  ];
  const rows = async scope => (await world(list(scope), { say }).rows()).map(([name, group, count]) => `${name} ${group} ${count}`).sort();
  assert.deepEqual(await rows(own), ['Atmos atmos 1', 'Graphics atmos 1', 'Hyprland atmos 1', 'left-behind atmos 1', 'left-by-the-last atmos 1', 'opened app 1', 'shell app 1']);
  assert.ok((await rows(session)).includes('opened app 1'), 'no scope of its own: an app opened is still an app');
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

test('/tmp, where it is in memory and holds a lot: said apart from the processes; small, or on a disk: not', async () => {
  const held = async (type, mib) => (await world([[9, 1, 9, 'gimp', 100]], { statfs: () => ({ type, bsize: 4096, blocks: 4194304, bfree: 4194304 - mib * 256 }) }).collector.snapshot()).temporary;
  assert.equal(await held(0x01021994, 3994), 3994 * 1024 ** 2);
  assert.equal(await held(0x01021994, 400), 0);
  assert.equal(await held(0xef53, 3994), 0);
  assert.equal((await world([]).collector.snapshot()).temporary, 0);
});
