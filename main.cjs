'use strict';

const fs = require('fs');
const { execFile } = require('child_process');

const KB = 1024;
const SECTOR = 512;
const MIB = 1024 * 1024;
const MAX_PROCESSES = 300;

function round1(value) {
  return Math.round(value * 10) / 10;
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
}

function parseProcStat(text) {
  const result = { aggregate: null, cores: [] };
  for (const line of String(text || '').split('\n')) {
    if (!line.startsWith('cpu')) continue;
    const parts = line.trim().split(/\s+/);
    const label = parts[0];
    if (label !== 'cpu' && !/^cpu\d+$/.test(label)) continue;
    const nums = parts.slice(1).map(Number);
    if (nums.length < 4 || !nums.every(Number.isFinite)) continue;
    const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] = nums;
    const entry = {
      total: user + nice + system + idle + iowait + irq + softirq + steal,
      idle: idle + iowait,
      user,
      nice,
      system,
      iowait,
      irq,
      softirq,
      steal,
    };
    if (label === 'cpu') result.aggregate = entry;
    else result.cores.push({ index: Number(label.slice(3)), ...entry });
  }
  result.cores.sort((a, b) => a.index - b.index);
  return result;
}

function percentBetween(prev, curr) {
  if (!prev || !curr) return 0;
  const total = curr.total - prev.total;
  const idle = curr.idle - prev.idle;
  if (total <= 0) return 0;
  return clampPercent(round1((1 - idle / total) * 100));
}

function cpuDelta(prev, curr) {
  if (!prev || !curr) return { percent: 0, cores: [] };
  const before = new Map(prev.cores.map(core => [core.index, core]));
  const cores = curr.cores.map(core => ({ index: core.index, percent: percentBetween(before.get(core.index), core) }));
  return { percent: percentBetween(prev.aggregate, curr.aggregate), cores };
}

function parseMeminfo(text) {
  const values = {};
  for (const line of String(text || '').split('\n')) {
    const match = line.match(/^([A-Za-z0-9_()]+):\s+(\d+)/);
    if (match) values[match[1]] = Number(match[2]) * KB;
  }
  const total = values.MemTotal || 0;
  const available = values.MemAvailable ?? ((values.MemFree || 0) + (values.Buffers || 0) + (values.Cached || 0));
  const used = Math.max(0, total - available);
  const swapTotal = values.SwapTotal || 0;
  const swapFree = values.SwapFree || 0;
  const swapUsed = Math.max(0, swapTotal - swapFree);
  return {
    total,
    available,
    used,
    free: values.MemFree || 0,
    buffers: values.Buffers || 0,
    cached: values.Cached || 0,
    percent: total > 0 ? round1((used / total) * 100) : 0,
    swap: { total: swapTotal, used: swapUsed, free: swapFree },
    swapPercent: swapTotal > 0 ? round1((swapUsed / swapTotal) * 100) : 0,
  };
}

function parseSwaps(text) {
  const devices = [];
  for (const line of String(text || '').split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5 || parts[0] === 'Filename') continue;
    const size = Number(parts[2]) * KB;
    const used = Number(parts[3]) * KB;
    if (!Number.isFinite(size) || !Number.isFinite(used)) continue;
    devices.push({ name: parts[0], type: parts[1], size, used });
  }
  const zram = devices.filter(device => /(^|\/)zram\d*$/.test(device.name));
  const zramTotal = zram.reduce((sum, device) => sum + device.size, 0);
  const zramUsed = zram.reduce((sum, device) => sum + device.used, 0);
  return {
    devices,
    zram: zram.length > 0
      ? { total: zramTotal, used: zramUsed, percent: zramTotal > 0 ? round1((zramUsed / zramTotal) * 100) : 0, count: zram.length }
      : null,
  };
}

function parseNetDev(text) {
  const interfaces = [];
  let rxBytes = 0;
  let txBytes = 0;
  for (const line of String(text || '').split('\n')) {
    const match = line.match(/^\s*([^:]+):\s*(.+)$/);
    if (!match) continue;
    const name = match[1].trim();
    const columns = match[2].trim().split(/\s+/).slice(0, 16).map(Number);
    if (columns.length < 16 || columns.some(value => !Number.isFinite(value))) continue;
    const entry = { name, rxBytes: columns[0], txBytes: columns[8] };
    interfaces.push(entry);
    if (name !== 'lo') {
      rxBytes += entry.rxBytes;
      txBytes += entry.txBytes;
    }
  }
  return { interfaces, rxBytes, txBytes };
}

const PHYSICAL_DISK = /^(?:sd[a-z]+|hd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+|mtdblock\d+)$/;

function parseDiskStats(text) {
  const devices = [];
  let readBytes = 0;
  let writeBytes = 0;
  let ioMs = 0;
  for (const line of String(text || '').split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 13) continue;
    const name = parts[2];
    const sectorsRead = Number(parts[5]);
    const sectorsWritten = Number(parts[9]);
    const busyMs = Number(parts[12]);
    if (![sectorsRead, sectorsWritten, busyMs].every(Number.isFinite)) continue;
    const entry = { name, readBytes: sectorsRead * SECTOR, writeBytes: sectorsWritten * SECTOR, ioMs: busyMs };
    devices.push(entry);
    if (PHYSICAL_DISK.test(name)) {
      readBytes += entry.readBytes;
      writeBytes += entry.writeBytes;
      ioMs += entry.ioMs;
    }
  }
  return { devices, total: { readBytes, writeBytes, ioMs } };
}

function parseSmapsRollup(text) {
  const rows = {};
  for (const line of String(text || '').split('\n')) {
    const match = line.match(/^(Rss|Pss|Pss_Anon|Pss_File|Shared_Clean|Private_Clean|Private_Dirty):\s+(\d+)\s+kB/);
    if (match) rows[match[1]] = Number(match[2]) * KB;
  }
  if (rows.Pss === undefined && rows.Rss === undefined) return null;
  return {
    pss: rows.Pss ?? rows.Rss ?? 0,
    rss: rows.Rss ?? rows.Pss ?? 0,
    anon: rows.Pss_Anon ?? 0,
  };
}

function parseNvidiaSmi(text) {
  const line = String(text || '').split(/\r?\n/).map(part => part.trim()).find(Boolean);
  if (!line) return null;
  const parts = line.split(',').map(part => part.trim());
  if (parts.length < 4) return null;
  const [utilization, usedMb, totalMb, temperature] = parts.slice(0, 4).map(Number);
  if (![utilization, usedMb, totalMb, temperature].every(Number.isFinite) || totalMb <= 0) return null;
  const memUsed = Math.max(0, usedMb) * MIB;
  const memTotal = totalMb * MIB;
  return {
    utilPercent: clampPercent(round1(utilization)),
    memUsed,
    memTotal,
    memPercent: clampPercent(round1((memUsed / memTotal) * 100)),
    tempC: temperature,
  };
}

// `atmos processes`: "   1234    56 MiB  Terminal (window)" a line, after one that starts "Atmos: ". Null for anything else.
function parseAtmosProcesses(text) {
  const lines = String(text || '').split('\n');
  if (!/^Atmos: \d+ MiB in \d+ process/.test(lines[0])) return null;
  const names = new Map();
  for (const line of lines.slice(1)) {
    const match = line.match(/^\s*(\d+)\s+\d+ MiB\s+(.+)$/);
    if (match) names.set(Number(match[1]), match[2]);
  }
  return names;
}

// Atmos's own, by the program itself: another app made with Electron, or a file in a folder called atmos, isn't.
function isAtmos(comm, cmdline) {
  return comm === 'atmos' || /(^|\s)\/usr\/(lib|share|bin)\/atmos(\/|-|\s|$)/.test(cmdline);
}

// The session a process belongs to (/proc/<pid>/stat, past the name, which may hold anything), or null.
function parseSession(stat) {
  const text = String(stat || '');
  const session = Number(text.slice(text.lastIndexOf(')') + 2).split(' ')[3]);
  return Number.isInteger(session) && session > 0 ? session : null;
}

// Which part of the list a process is in. Atmos's: its own programs, and the helpers it runs in its own session (an app it
// opens gets one of its own). Background: what systemd runs as a service (sound, the tablet's driver). An app: the rest.
function groupOf({ atmos, session, cgroup }, atmosSessions) {
  if (atmos || atmosSessions.has(session)) return 'atmos';
  return /\.service\s*$/.test(cgroup) ? 'background' : 'app';
}

const RUNS_FILES = /^(python[\d.]*|(ba|z|da|fi)?sh|node(-MainThread)?|perl|ruby)$/;

// What to call a process: a script by its own name, not what runs it, and a name Linux cut at 15 letters in full.
function nameOf(comm, args) {
  const last = path => path.slice(path.lastIndexOf('/') + 1);
  if (comm === 'atmos' && args.join(' ').includes('--type=zygote')) return 'Page starter';
  if (RUNS_FILES.test(comm)) {
    const next = args.slice(1).find(arg => !arg.startsWith('-') || /^-[a-z]*[cemp]$/.test(arg));
    if (next?.includes('/') && !next.startsWith('-')) return last(next);
  }
  const program = last(args[0] || '');
  return comm.length === 15 && program.startsWith(comm) ? program : comm || program;
}

function defaultReadFile(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function defaultReadDir(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function defaultExec(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 2000, maxBuffer: MIB, encoding: 'utf8', ...options }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

function createCollector({
  readFile = defaultReadFile,
  readDir = defaultReadDir,
  exec = defaultExec,
  now = Date.now,
  proc = '/proc',
  delay = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  let previous = null;
  let gpuCache = { value: null, until: 0 };
  let atmosNames = { value: new Map(), until: 0 };

  // Atmos's own processes are all called "atmos"; it says which is which, asked every 5 s while the list is shown.
  // By its full path: inside Atmos, plain "atmos" is the app itself.
  async function readAtmosNames() {
    if (now() < atmosNames.until) return atmosNames.value;
    atmosNames.until = now() + 5000;
    try {
      const names = parseAtmosProcesses(await exec('/usr/bin/atmos', ['processes']));
      atmosNames = names ? { value: names, until: now() + 5000 } : { value: new Map(), until: Infinity };
    } catch {
      atmosNames = { value: atmosNames.value, until: now() + 30000 };
    }
    return atmosNames.value;
  }

  async function readGpu() {
    if (now() < gpuCache.until) return gpuCache.value;
    try {
      const output = await exec('nvidia-smi', [
        '--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu',
        '--format=csv,noheader,nounits',
      ]);
      const parsed = parseNvidiaSmi(output);
      gpuCache = { value: parsed, until: now() + (parsed ? 800 : 30000) };
      return parsed;
    } catch {
      gpuCache = { value: null, until: now() + 30000 };
      return null;
    }
  }

  function sample() {
    return {
      at: now(),
      stat: parseProcStat(readFile(`${proc}/stat`) || ''),
      net: parseNetDev(readFile(`${proc}/net/dev`) || ''),
      disk: parseDiskStats(readFile(`${proc}/diskstats`) || ''),
    };
  }

  function scanProcesses(limit, names) {
    const pids = readDir(proc) || [];
    const all = [];
    const atmosSessions = new Set();
    for (const entry of pids) {
      if (!/^\d+$/.test(entry)) continue;
      const rollup = readFile(`${proc}/${entry}/smaps_rollup`);
      if (!rollup) continue;
      const parsed = parseSmapsRollup(rollup);
      if (!parsed) continue;
      const comm = (readFile(`${proc}/${entry}/comm`) || '').trim();
      const args = (readFile(`${proc}/${entry}/cmdline`) || '').split('\0').filter(Boolean);
      const cmdline = args.join(' ');
      const atmos = names.has(Number(entry)) || isAtmos(comm, cmdline);
      const session = parseSession(readFile(`${proc}/${entry}/stat`));
      if (session && (names.has(Number(entry)) || (atmos && comm === 'Hyprland'))) atmosSessions.add(session);
      all.push({
        session,
        cgroup: readFile(`${proc}/${entry}/cgroup`) || '',
        pid: Number(entry),
        name: names.get(Number(entry)) || nameOf(comm, args) || entry,
        pss: parsed.pss,
        rss: parsed.rss,
        atmos,
      });
    }
    all.sort((a, b) => b.pss - a.pss || a.pid - b.pid);
    const shape = item => ({ pid: item.pid, name: item.name, pss: item.pss, atmos: item.atmos, group: groupOf(item, atmosSessions) });
    return {
      count: all.length,
      processes: all.slice(0, limit).map(shape),
      atmosProcesses: all.filter(item => item.atmos).slice(0, 10).map(shape),
    };
  }

  async function snapshot(options = {}) {
    const includeProcesses = options.includeProcesses !== false;
    const gpuEnabled = options.gpu !== false;
    const rawLimit = Number(options.processLimit);
    const processLimit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(MAX_PROCESSES, Math.round(rawLimit))) : 12;

    let first = null;
    if (!previous) {
      first = sample();
      await delay(120);
    }
    const current = sample();
    const before = previous || first;
    previous = current;
    const dt = Math.max(0.001, (current.at - before.at) / 1000);
    const cpu = cpuDelta(before.stat, current.stat);
    const memory = parseMeminfo(readFile(`${proc}/meminfo`) || '');
    const swaps = parseSwaps(readFile(`${proc}/swaps`) || '');
    const loadavg = (readFile(`${proc}/loadavg`) || '').trim().split(/\s+/).slice(0, 3).map(Number).filter(Number.isFinite);
    const uptime = Number((readFile(`${proc}/uptime`) || '').trim().split(/\s+/)[0]) || 0;
    const gpu = gpuEnabled ? await readGpu() : null;
    const procs = includeProcesses ? scanProcesses(processLimit, await readAtmosNames()) : null;

    return {
      timestamp: current.at,
      uptime,
      loadavg,
      cpu: { percent: cpu.percent, cores: cpu.cores, count: current.stat.cores.length },
      memory: {
        total: memory.total,
        used: memory.used,
        available: memory.available,
        percent: memory.percent,
        swap: memory.swap,
        swapPercent: memory.swapPercent,
        zram: swaps.zram,
      },
      net: {
        rxRate: Math.max(0, (current.net.rxBytes - before.net.rxBytes) / dt),
        txRate: Math.max(0, (current.net.txBytes - before.net.txBytes) / dt),
        rxTotal: current.net.rxBytes,
        txTotal: current.net.txBytes,
      },
      disk: {
        readRate: Math.max(0, (current.disk.total.readBytes - before.disk.total.readBytes) / dt),
        writeRate: Math.max(0, (current.disk.total.writeBytes - before.disk.total.writeBytes) / dt),
        utilPercent: clampPercent(round1(((current.disk.total.ioMs - before.disk.total.ioMs) / (dt * 1000)) * 100)),
        readTotal: current.disk.total.readBytes,
        writeTotal: current.disk.total.writeBytes,
      },
      gpu,
      processes: procs ? procs.processes : null,
      atmosProcesses: procs ? procs.atmosProcesses : null,
      processCount: procs ? procs.count : null,
    };
  }

  return { snapshot };
}

module.exports = async context => {
  const collector = createCollector();
  context.handle('snapshot', async (_event, options) => {
    const input = options && typeof options === 'object' ? options : {};
    const rawLimit = Number(input.processLimit);
    return collector.snapshot({
      includeProcesses: input.includeProcesses !== false,
      gpu: input.gpu !== false,
      processLimit: Number.isFinite(rawLimit) ? Math.max(1, Math.min(MAX_PROCESSES, Math.round(rawLimit))) : 12,
    });
  });
};

module.exports.createCollector = createCollector;
module.exports.parseProcStat = parseProcStat;
module.exports.cpuDelta = cpuDelta;
module.exports.parseMeminfo = parseMeminfo;
module.exports.parseSwaps = parseSwaps;
module.exports.parseNetDev = parseNetDev;
module.exports.parseDiskStats = parseDiskStats;
module.exports.parseSmapsRollup = parseSmapsRollup;
module.exports.parseNvidiaSmi = parseNvidiaSmi;
module.exports.isAtmos = isAtmos;
module.exports.nameOf = nameOf;
module.exports.parseSession = parseSession;
module.exports.groupOf = groupOf;
module.exports.parseAtmosProcesses = parseAtmosProcesses;
