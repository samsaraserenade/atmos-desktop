'use strict';
/**
 * What Device Monitor shows, read from Linux (/proc, nvidia-smi for the graphics card, and ss for each connection) on a thread of its own (main.cjs),
 * and the ending of an app.
 *
 *   createCollector() → { snapshot(), end(id, force) }
 *
 * A process is one of four kinds: `app`, `extension`, `atmos` or `background`. An app or a plugin
 * is one row however many processes it runs, each part of Atmos its own, and only an app can be ended: the rest is the desktop, or what systemd would start again.
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { parentPort, workerData } = require('worker_threads');
const { createAbout } = require('./about.cjs');
const { createIcons } = require('./icons.cjs');

const KB = 1024;
const SECTOR = 512;
const MIB = 1024 * 1024;

function round1(value) {
  return Math.round(value * 10) / 10;
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
}

/** The processor's time so far, in ticks: { total, idle } (/proc/stat's first line), or null. */
function parseProcStat(text) {
  const nums = /^cpu\s+(.+)$/m.exec(String(text || ''))?.[1].trim().split(/\s+/).map(Number) ?? [];
  if (nums.length < 4 || !nums.every(Number.isFinite)) return null;
  const [user, nice, system, idle, iowait = 0, irq = 0, softirq = 0, steal = 0] = nums;
  return { total: user + nice + system + idle + iowait + irq + softirq + steal, idle: idle + iowait };
}

function percentBetween(prev, curr) {
  if (!prev || !curr) return 0;
  const total = curr.total - prev.total;
  const idle = curr.idle - prev.idle;
  if (total <= 0) return 0;
  return clampPercent(round1((1 - idle / total) * 100));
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
  return {
    total,
    available,
    used,
    free: values.MemFree || 0,
    buffers: values.Buffers || 0,
    cached: values.Cached || 0,
    percent: total > 0 ? round1((used / total) * 100) : 0,
  };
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

/** What a process has read from and written to disks so far, in bytes (/proc/<pid>/io); 0 for one that isn't ours to ask. */
function parseIo(text) {
  return [...String(text || '').matchAll(/^(?:read|write)_bytes: (\d+)$/gm)].reduce((sum, [, bytes]) => sum + Number(bytes), 0);
}

/** What the network's own cards have carried so far, in bytes (/proc/net/dev): `isCard(name)` leaves out this PC talking to
 *  itself, and tunnels, whose traffic a card carries too. */
function parseNetDev(text, isCard) {
  let bytes = 0;
  for (const line of String(text || '').split('\n')) {
    const match = /^\s*([^\s:]+):\s*(.+)$/.exec(line);
    if (!match || !isCard(match[1])) continue;
    const counts = match[2].trim().split(/\s+/).map(Number);
    bytes += (counts[0] || 0) + (counts[8] || 0);
  }
  return bytes;
}

// `ss -tinpHO`: a line for each TCP connection. Map(its two ends → { pid, bytes }), what it has carried so far, for those whose
// process is ours to see; not this PC talking to itself. Linux counts nothing for UDP (calls, most games, some video).
function parseConnections(text) {
  const found = new Map();
  for (const line of String(text || '').split('\n')) {
    const [, , , here, there] = line.trim().split(/\s+/);
    const pid = Number(/pid=(\d+),fd=\d+/.exec(line)?.[1]);
    if (!there || !pid || /^(127\.|\[::1\]|\[::ffff:127\.)/.test(there)) continue;
    const bytes = ['sent', 'received'].reduce((sum, way) => sum + Number(new RegExp(`\\sbytes_${way}:(\\d+)`).exec(line)?.[1] || 0), 0);
    found.set(`${here} ${there}`, { pid, bytes });
  }
  return found;
}

function parseNvidiaSmi(text) {
  // A line for each card: all of them as one.
  const cards = String(text || '').split(/\r?\n/).map(line => line.split(',').map(part => Number(part.trim() || NaN)))
    .filter(card => card.length >= 3 && card.slice(0, 3).every(Number.isFinite) && card[2] > 0);
  if (!cards.length) return null;
  const sum = at => cards.reduce((total, card) => total + card[at], 0);
  const utilization = sum(0) / cards.length, usedMb = sum(1), totalMb = sum(2);
  const memUsed = Math.max(0, usedMb) * MIB;
  const memTotal = totalMb * MIB;
  return {
    utilPercent: clampPercent(round1(utilization)),
    memUsed,
    memTotal,
    memPercent: clampPercent(round1((memUsed / memTotal) * 100)),
  };
}

// `nvidia-smi pmon -c 1 -s u`: how busy each process keeps the card. Map(pid → percent); the column read by its heading,
// as its place has moved before. Of all the cards, where there's more than one.
function parseNvidiaPmon(text) {
  const rows = String(text || '').split('\n').map(line => line.replace(/^#/, ' ').trim().split(/\s+/));
  const [pidAt, busyAt, cardAt] = ['pid', 'sm', 'gpu'].map(name => rows[0].indexOf(name));
  const busy = new Map();
  if (pidAt < 0 || busyAt < 0) return busy;
  const cards = Math.max(1, new Set(rows.slice(1).map(row => row[cardAt]).filter(card => /^\d+$/.test(card))).size);
  for (const row of rows.slice(1)) {
    const pid = Number(row[pidAt]), percent = Number(row[busyAt]);
    if (pid > 0 && Number.isFinite(percent)) busy.set(pid, (busy.get(pid) || 0) + percent / cards);
  }
  return busy;
}

// `atmos processes`: "   1234    56 MiB  Terminal" a line, after one that starts "Atmos: "; its plugins' after one
// that starts "Plugins: ". Map(pid → { name, plugin }), the
// plugin being its name without what this one of its processes is: "Weather (window)" is Weather's. Null for anything else.
function parseAtmosProcesses(text) {
  const lines = String(text || '').split('\n');
  if (!/^Atmos: \d+ MiB in \d+ process/.test(lines[0])) return null;
  const names = new Map();
  let extension = false;
  for (const line of lines.slice(1)) {
    if (line.startsWith('Plugins: ')) extension = true;
    const match = line.match(/^\s*(\d+)\s+\d+ MiB\s+(.+)$/);
    if (match) names.set(Number(match[1]), { name: match[2], extension: extension ? match[2].replace(/ \([^()]*\)$/, '') : null });
  }
  return names;
}

// Atmos's own, by the program itself: another app made with Electron, or a file in a folder called atmos, isn't.
function isAtmos(comm, cmdline) {
  return comm === 'atmos' || /(^|\s)\/usr\/(lib|share|bin)\/atmos(\/|-|\s|$)/.test(cmdline);
}

// Its parent, its session, when it started and the processor time it has had, in ticks (/proc/<pid>/stat, past the name, which
// may hold anything), or null.
function parseStat(text) {
  const all = String(text || '');
  const fields = all.slice(all.lastIndexOf(')') + 2).split(' ');
  const [parent, session, started, user, system] = [1, 3, 19, 11, 12].map(at => Number(fields[at]));
  return [parent, session, started, user, system].every(Number.isInteger) ? { parent, session, started, ticks: user + system } : null;
}

// Which of Atmos's processes one belongs to: itself, or what started it; null for none. A helper is in Atmos's session, and
// started by it (a terminal's shell has a session of its own; an app opened from the launcher is in Atmos's, but the compositor
// lets go of it, so nothing of Atmos's is above it). One left running after what started it ended is known by the systemd scope
// Atmos has to itself, which the compositor and what it opens aren't in; that of an Atmos since reloaded, by its name.
const ATMOS_SCOPE = /\/app-atmos-\d+\.scope\s*$/;
function belongsTo(pid, all, parents, atmosSessions, atmosScopes = new Set()) {
  let left = null;
  for (let at = pid, hops = 0; hops < 64; at = parents.get(at), hops++) {
    const item = all.get(at);
    if (item?.atmos) return item;
    if (!item || !atmosSessions.has(item.session)) return left;
    left = atmosScopes.has(item.cgroup) || ATMOS_SCOPE.test(item.cgroup) ? item : null;
  }
  return null;
}

// Which part of the list a process is in. Its plugins': theirs and their helpers. Atmos's: the rest of its own. Background:
// what systemd runs as a service (sound, the tablet's driver). An app: anything else.
function groupOf({ of, cgroup }) {
  if (of) return of.extension ? 'extension' : 'atmos';
  return /\.service\s*$/.test(cgroup) ? 'background' : 'app';
}

// The program a process is, for putting an app's together: its file; what a script or a Windows program is called, where the
// file is only what runs it.
function programOf(comm, args, file) {
  const real = String(file || args[0] || comm).replace(/ \(deleted\)$/, '');
  return RUNS_FILES.test(comm) || /^wine/.test(path.basename(real)) ? `${real} ${nameOf(comm, args)}` : real;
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

function defaultReadLink(file) {
  try {
    return fs.readlinkSync(file);
  } catch {
    return '';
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

const MEMORY_MS = 5000;
const TMPFS = 0x01021994;         // statfs's type for a folder kept in memory
const TEMPORARY_SHOWN = 500 * 1024 ** 2; // less than this isn't worth saying

/** The bytes /tmp holds, where it's kept in memory (as on Arch) and it's a lot; else 0. No app has them, so nothing else here would say. */
function temporaryFiles(statfs) {
  let stat = null;
  try { stat = statfs('/tmp'); } catch { return 0; }
  const used = (stat.blocks - stat.bfree) * stat.bsize;
  return stat.type === TMPFS && used >= TEMPORARY_SHOWN ? used : 0;
}

const NET = '/sys/class/net';

function createCollector({
  readFile = defaultReadFile,
  readDir = defaultReadDir,
  readLink = defaultReadLink,
  statfs = require('fs').statfsSync,
  kill = (pid, signal) => process.kill(pid, signal),
  exec = defaultExec,
  now = Date.now,
  proc = '/proc',
  delay = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  let previous = null;
  let gpuCache = { value: null, until: 0 };
  let before = null;         // { at, total, of: Map(`${pid}:${started}` -> { ticks, io }), links }, as the last reading had them
  let atmosNames = { value: new Map(), until: 0 };
  // Adding up a process's memory is by far the dearest thing here (the kernel walks all of it): every MEMORY_MS for each, a new one at once.
  let memories = new Map(); // `${pid}:${started}` -> { pss, until }, pss null for one that isn't ours to read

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
        '--query-gpu=utilization.gpu,memory.used,memory.total',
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

  /** How busy each process keeps the card, by its number; nothing where it can't say. */
  async function readGpuUse() {
    try { return parseNvidiaPmon(await exec('nvidia-smi', ['pmon', '-c', '1', '-s', 'u'])); } catch { return new Map(); }
  }

  /** Each connection, and what it has carried; nothing where it can't say. */
  async function readConnections() {
    try { return parseConnections(await exec('/usr/bin/ss', ['-tinpHO'], { maxBuffer: 16 * MIB })); } catch { return new Map(); }
  }

  function sample() {
    return {
      at: now(),
      stat: parseProcStat(readFile(`${proc}/stat`) || ''),
      disk: parseDiskStats(readFile(`${proc}/diskstats`) || ''),
      net: parseNetDev(readFile(`${proc}/net/dev`), name => (readDir(`${NET}/${name}/device`) || []).length > 0),
    };
  }

  /** Every process whose memory we may read, each with its group. */
  function scan(names) {
    const all = new Map();
    const parents = new Map();   // every process, ours to read or not: an app's tree may pass through one that isn't
    const atmosSessions = new Set();
    const kept = new Map(), at = now();
    for (const entry of readDir(proc) || []) {
      if (!/^\d+$/.test(entry)) continue;
      const pid = Number(entry);
      const stat = parseStat(readFile(`${proc}/${entry}/stat`));
      if (!stat) continue;
      parents.set(pid, stat.parent);
      const known = `${pid}:${stat.started}`;
      let memory = memories.get(known);
      // Not all on the same second: spread by pid.
      if (!memory || at >= memory.until) memory = { pss: parseSmapsRollup(readFile(`${proc}/${entry}/smaps_rollup`))?.pss ?? null, until: at + MEMORY_MS - (memory ? 0 : pid % 5 * 1000) };
      kept.set(known, memory);
      if (memory.pss === null) continue;
      const comm = (readFile(`${proc}/${entry}/comm`) || '').trim();
      const args = (readFile(`${proc}/${entry}/cmdline`) || '').split('\0').filter(Boolean);
      const atmos = names.has(pid) || isAtmos(comm, args.join(' '));
      if (names.has(pid) || (atmos && comm === 'Hyprland')) atmosSessions.add(stat.session);
      all.set(pid, {
        ...stat, pid, comm, atmos, pss: memory.pss, name: names.get(pid)?.name || nameOf(comm, args) || entry, extension: names.get(pid)?.extension || null,
        cgroup: readFile(`${proc}/${entry}/cgroup`) || '', program: programOf(comm, args, readLink(`${proc}/${entry}/exe`)),
      });
    }
    memories = kept;
    const atmosScopes = new Set([...all.values()].filter(item => names.has(item.pid)).map(item => item.cgroup));
    for (const item of all.values()) if (item.atmos && item.comm === 'Hyprland') atmosScopes.delete(item.cgroup);
    atmosScopes.delete('');
    for (const item of all.values()) {
      const of = belongsTo(item.pid, all, parents, atmosSessions, atmosScopes);
      item.group = groupOf({ of, cgroup: item.cgroup });
      if (item.group === 'extension') item.name = of.extension;
    }
    return { all, parents };
  }

  /** The rows: an app's processes together (the same program, started from the same place), a plugin's too, Atmos's by what
   *  each is for, and a background program's however often it runs. */
  function rowsOf({ all, parents }) {
    // Where an app's tree starts: the last above it that's still an app (or not ours to read), under Atmos or systemd.
    const rootOf = pid => {
      for (let root = pid, hops = 0; ; hops++) {
        const parent = parents.get(root);
        if (!(parent > 1) || hops > 64 || !parents.has(parent)) return root;
        const above = all.get(parent);
        if (above ? above.group !== 'app' : !parents.get(parent) || parents.get(parent) === 1) return root;
        root = parent;
      }
    };
    const rows = new Map();
    for (const item of all.values()) {
      const key = item.group === 'app' ? `${rootOf(item.pid)} ${item.program}` : item.group === 'extension' ? `plugin ${item.name}` : item.group === 'atmos' ? `atmos ${item.name}` : `background ${item.program}`;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(item);
    }
    return [...rows.values()].map(items => {
      // The first of them, not started by another of them: the one asked to end.
      const own = new Set(items.map(item => item.pid));
      const tops = items.filter(item => !own.has(item.parent)).sort((a, b) => a.started - b.started || a.pid - b.pid);
      const top = tops[0] || items[0];
      return { id: `${top.pid}:${top.started}`, pid: top.pid, name: top.name, group: top.group, program: top.program, count: items.length, ...Object.fromEntries(['pss', 'cpu', 'gpu', 'disk', 'net'].map(what => [what, round1(items.reduce((sum, item) => sum + (item[what] || 0), 0))])), items, tops };
    });
  }

  /**
   * End an app's row (its `id`, as snapshot() gave it): asked to (it may save, or ask you to), or forced. Looked up again
   * first, so never a process that has since taken its number.
   */
  async function end(id, force = false) {
    const row = rowsOf(scan(await readAtmosNames())).find(item => item.id === id);
    if (!row) return { ok: true, gone: true };
    if (row.group !== 'app') return { ok: false, why: 'Only apps can be ended' };
    let why = null;
    for (const item of force ? row.items : row.tops) {
      // A shell waiting for you to type ignores a request to end; its terminal closing, it doesn't.
      try { kill(item.pid, force ? 'SIGKILL' : /^(ba|z|fi|da|k)?sh$/.test(item.comm) ? 'SIGHUP' : 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') why = error.message; }
    }
    return why ? { ok: false, why } : { ok: true };
  }

  async function snapshot() {
    let first = null;
    if (!previous) {
      first = sample();
      await delay(120);
    }
    const current = sample();
    const earlier = previous || first;
    previous = current;
    const dt = Math.max(0.001, (current.at - earlier.at) / 1000);
    const memory = parseMeminfo(readFile(`${proc}/meminfo`) || '');
    let gpu = await readGpu();
    const [names, gpuUse, links] = await Promise.all([readAtmosNames(), gpu ? readGpuUse() : new Map(), readConnections()]);
    const linksAt = now();
    const seen = scan(names);
    // Each one's share of the whole processor since the last reading, so they add up to the number at the top.
    const then = before, total = current.stat?.total ?? 0;
    before = { at: current.at, total, of: new Map(), links, linksAt };
    // A connection that wasn't there last time has carried all it has since.
    const carried = new Map();
    if (then && linksAt > then.linksAt) for (const [ends, { pid, bytes }] of links) {
      const since = Math.max(0, bytes - (then.links.get(ends)?.bytes || 0));
      if (since) carried.set(pid, (carried.get(pid) || 0) + since / ((linksAt - then.linksAt) / 1000));
    }
    for (const item of seen.all.values()) {
      const known = `${item.pid}:${item.started}`, had = then?.of.get(known);
      const io = parseIo(readFile(`${proc}/${item.pid}/io`));
      before.of.set(known, { ticks: item.ticks, io });
      item.cpu = had && total > then.total ? clampPercent((item.ticks - had.ticks) / (total - then.total) * 100) : 0;
      item.disk = had && current.at > then.at ? Math.max(0, io - had.io) / ((current.at - then.at) / 1000) : 0;
      item.gpu = gpuUse.get(item.pid) || 0;
      item.net = carried.get(item.pid) || 0;
    }
    // The card's own number is of another moment: what its processes add up to, where they say.
    const used = [...gpuUse.values()].reduce((sum, percent) => sum + percent, 0);
    if (gpu && gpuUse.size) gpu = { ...gpu, utilPercent: clampPercent(used) };
    const processes = rowsOf(seen).map(({ items, tops, ...row }) => row);

    return {
      timestamp: current.at,
      cpu: { percent: percentBetween(earlier.stat, current.stat) },
      memory: {
        total: memory.total,
        used: memory.used,
        available: memory.available,
        percent: memory.percent,
      },
      disk: {
        readRate: Math.max(0, (current.disk.total.readBytes - earlier.disk.total.readBytes) / dt),
        writeRate: Math.max(0, (current.disk.total.writeBytes - earlier.disk.total.writeBytes) / dt),
        utilPercent: clampPercent(round1(((current.disk.total.ioMs - earlier.disk.total.ioMs) / (dt * 1000)) * 100)),
        readTotal: current.disk.total.readBytes,
        writeTotal: current.disk.total.writeBytes,
      },
      net: { rate: Math.max(0, current.net - earlier.net) / dt },
      gpu,
      temporary: temporaryFiles(statfs),
      processes,
    };
  }

  /** /tmp, in Files. */
  const openTemporary = () => exec('/usr/bin/atmos', ['files', '/tmp']).then(() => ({ ok: true }));

  return { snapshot, end, openTemporary };
}

if (parentPort) {
  const collector = createCollector();
  const icon = createIcons({ plugins: workerData?.plugins });
  parentPort.on('message', ({ n, what, args }) => {
    const does = { snapshot: collector.snapshot, end: collector.end, 'open-temporary': collector.openTemporary, icon, about: createAbout({ exec: defaultExec, readFile: defaultReadFile }) }[what];
    Promise.resolve().then(() => does(...args)).then(answer => parentPort.postMessage({ n, answer }), error => parentPort.postMessage({ n, error: error.message }));
  });
}

module.exports = { createCollector, parseProcStat, percentBetween, parseMeminfo, parseDiskStats, parseSmapsRollup, parseNvidiaSmi, parseNvidiaPmon, parseIo, parseNetDev, parseConnections, parseStat, parseAtmosProcesses, isAtmos, belongsTo, nameOf, programOf, groupOf };
