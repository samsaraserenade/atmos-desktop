'use strict';
/**
 * What this PC is: its processor and graphics (lspci), memory, drives (findmnt), system and kernel, and how long it's been
 * on. Read only.
 */
const path = require('path');

const LSPCI = '/usr/bin/lspci';
const FINDMNT = '/usr/bin/findmnt';

const plain = (value, most = 120) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, most);

/** A processor's or a graphics card's name without its maker's trimmings: "AMD Ryzen 7 7700X 8-Core Processor" is a Ryzen 7 7700X. */
function shortName(name) {
  const short = String(name || '').replace(/\((R|TM|C)\)/gi, '').replace(/\s@.*$/, '').replace(/\b(\d+|Dual|Quad|Six|Eight)-Core\b/gi, '')
    .replace(/\b(Processor|CPU)\b/g, '').replace(/^\s*(AMD|Intel|NVIDIA)\s+(?=\S+\s+\S)/i, '').replace(/^(GeForce|Core)\s+(?=(RTX|GTX|GT|i\d|Ultra)\b)/i, '').replace(/\s+/g, ' ').trim();
  return short || name;
}

/** /proc/cpuinfo's first "model name", or null. */
function readCpu(text) {
  const match = /^model name\s*:\s*(.+)$/m.exec(String(text || ''));
  return match ? plain(match[1]) : null;
}

/** `lspci -mm` lines for display controllers → their names, the marketing name in [brackets] when there is one. */
function readGpus(text) {
  const names = [];
  for (const line of String(text || '').split('\n').slice(0, 16)) {
    const fields = [...line.matchAll(/"([^"]*)"/g)].map(match => match[1]);
    if (fields.length < 3) continue;
    const vendor = fields[1].replace(/\s*\[.*?\]/g, '').replace(/,? (Corporation|Inc\.|Co\.,? Ltd\.?)$/i, '').trim();
    const device = fields[2];
    const bracket = /\[([^\]]+)\]\s*$/.exec(device);
    const name = bracket ? bracket[1] : device;
    const short = vendor.replace(/^Advanced Micro Devices.*$/i, 'AMD');
    names.push(plain(name.toLowerCase().startsWith(short.toLowerCase()) ? name : `${short} ${name}`, 80));
  }
  return names;
}

/** os-release's PRETTY_NAME (else NAME), or null. */
function readOsName(text) {
  const values = {};
  for (const line of String(text || '').split('\n').slice(0, 64)) {
    const match = /^([A-Z_]+)=("?)(.*)\2$/.exec(line.trim());
    if (match) values[match[1]] = match[3];
  }
  return plain(values.PRETTY_NAME || values.NAME || '') || null;
}

/** `findmnt --real -J -b -o TARGET,SOURCE,FSTYPE,SIZE,USED,AVAIL,LABEL` → the drives worth showing. */
function readDrives(json) {
  let parsed;
  try { parsed = JSON.parse(String(json || '')); } catch { return []; }
  const flat = [];
  const walk = list => { for (const item of Array.isArray(list) ? list.slice(0, 256) : []) { flat.push(item); walk(item?.children); } };
  walk(parsed?.filesystems);
  const bySource = new Map();
  for (const item of flat) {
    const target = typeof item?.target === 'string' ? item.target : '';
    const size = Number(item?.size), used = Number(item?.used), avail = Number(item?.avail);
    if (!target.startsWith('/') || !Number.isFinite(size) || size < 2e9) continue;            // the EFI partition, tiny ones
    if (/^\/(boot|efi)(\/|$)/.test(target)) continue;
    const source = String(item?.source || target).replace(/\[.*\]$/, '');                      // btrfs subvolumes: one drive
    if (/^\/dev\/loop/.test(source)) continue;
    const kept = bySource.get(source);
    if (kept && kept.target.length <= target.length) continue;
    bySource.set(source, {
      target, size, used: Number.isFinite(used) ? used : size - avail, free: Number.isFinite(avail) ? avail : 0,
      label: target === '/' ? 'System' : plain(item?.label, 60) || path.basename(target) || target,
      fsType: plain(item?.fstype, 16),
    });
  }
  return [...bySource.values()].sort((a, b) => (a.target === '/' ? -1 : b.target === '/' ? 1 : a.target.localeCompare(b.target)));
}

/** `exec(file, args)` → what it printed, or throws; `readFile(file)` → text or null. What can't be read is null or left out. */
function createAbout({ exec, readFile }) {
  const ask = (file, args) => exec(file, args).catch(() => '');
  return async () => {
    const [drives, ...cards] = await Promise.all([
      ask(FINDMNT, ['--real', '-J', '-b', '-o', 'TARGET,SOURCE,FSTYPE,SIZE,USED,AVAIL,LABEL']),
      ...['::0300', '::0302', '::0380'].map(kind => ask(LSPCI, ['-mm', '-d', kind])),
    ]);
    return {
      cpu: shortName(readCpu(readFile('/proc/cpuinfo'))),
      gpus: cards.flatMap(readGpus).map(shortName),
      memory: Number(/^MemTotal:\s+(\d+)/m.exec(readFile('/proc/meminfo') || '')?.[1] || 0) * 1024,
      drives: readDrives(drives),
      system: readOsName(readFile('/etc/os-release')),
      kernel: plain(readFile('/proc/sys/kernel/osrelease'), 60),
      uptime: Math.round(parseFloat(readFile('/proc/uptime') || '0')),
    };
  };
}

module.exports = { shortName, readCpu, readGpus, readOsName, readDrives, createAbout };
