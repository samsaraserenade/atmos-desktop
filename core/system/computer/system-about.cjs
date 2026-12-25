'use strict';
/**
 * Settings → System's last three sections (19 Dec, the user's picks "1, 2, 4"), read from the system's own tools,
 * never Atmos's (atmos-dont-rebuild-wheel):
 *
 *   about      this PC: CPU, graphics (lspci), memory, the system (os-release), kernel, Atmos's version, how long
 *              it's been on. Read only; the values can be selected and copied.
 *   storage    the drives in use (findmnt --real): how full each is, one row per drive (a drive mounted twice is
 *              shown once), /boot and the EFI partition left out. Open shows it in Files.
 *   defaults   which app opens links, music, videos, pictures, text and PDFs: gio's own lists (`gio mime TYPE`),
 *              chosen for every type in the group at once (`gio mime TYPE APP`, ~/.config/mimeapps.list). Only an
 *              app gio lists for that group can be chosen, and never one that would run what it opens.
 */
const path = require('path');

const GIO = '/usr/bin/gio';
const LSPCI = '/usr/bin/lspci';
const FINDMNT = '/usr/bin/findmnt';

const GROUPS = Object.freeze([
  { id: 'web', label: 'Web browser', types: ['x-scheme-handler/https', 'x-scheme-handler/http', 'text/html'] },
  { id: 'music', label: 'Music', types: ['audio/mpeg', 'audio/flac', 'audio/x-vorbis+ogg', 'audio/ogg', 'audio/x-opus+ogg', 'audio/mp4', 'audio/x-wav', 'audio/aac'] },
  { id: 'video', label: 'Videos', types: ['video/mp4', 'video/x-matroska', 'video/webm', 'video/quicktime', 'video/x-msvideo'] },
  { id: 'pictures', label: 'Pictures', types: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'] },
  { id: 'text', label: 'Text', types: ['text/plain', 'text/markdown'] },
  { id: 'pdf', label: 'PDFs', types: ['application/pdf'] },
]);

const plain = (value, most = 120) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, most);

// ── About ───────────────────────────────────────────────────────────────────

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

// ── Storage ─────────────────────────────────────────────────────────────────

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

// ── Default apps ────────────────────────────────────────────────────────────

/** `gio mime TYPE` → { default, registered: [ids] }. */
function readGioMime(text) {
  const out = { default: null, registered: [] };
  let list = null;
  for (const line of String(text || '').split('\n').slice(0, 200)) {
    const def = /^Default application for .*?:\s*(\S+\.desktop)\s*$/.exec(line);
    if (def) { out.default = def[1]; continue; }
    if (/^Registered applications:/.test(line)) { list = out.registered; continue; }
    if (/^\S/.test(line)) { list = null; continue; }
    const id = /^\s+(\S+\.desktop)\s*$/.exec(line);
    if (id && list && !list.includes(id[1])) list.push(id[1]);
  }
  return out;
}

/**
 * `run(file, args)` → { code, stdout, stderr } (never throws); `readFile(file)` → text or null; `os` (Node's);
 * `version`: Atmos's. `entryFor(id)` → { name } for an installed app, or null; `runsIt(id)` → whether that app runs
 * what it opens (files-open.cjs handlerRuns); `listed(id)` → whether it's in the app list (not a NoDisplay helper,
 * like Krita's six krita_png-style entries).
 */
function createSystemAbout({ run, exists, readFile, os, version, entryFor = () => null, runsIt = () => false, listed = () => true }) {
  const about = async () => {
    const gpus = exists(LSPCI)
      ? (await Promise.all(['::0300', '::0302', '::0380'].map(kind => run(LSPCI, ['-mm', '-d', kind])))).flatMap(result => (result.code === 0 ? readGpus(result.stdout) : []))
      : [];
    const cpus = os.cpus();
    return {
      cpu: readCpu(readFile('/proc/cpuinfo')) || plain(cpus[0]?.model) || null,
      threads: cpus.length,
      gpus,
      memory: os.totalmem(),
      system: readOsName(readFile('/etc/os-release')),
      kernel: plain(os.release(), 60),
      atmos: plain(version, 40),
      uptime: Math.round(os.uptime()),
      name: plain(os.hostname(), 64),
    };
  };

  const storage = async () => {
    if (!exists(FINDMNT)) return { available: false };
    const result = await run(FINDMNT, ['--real', '-J', '-b', '-o', 'TARGET,SOURCE,FSTYPE,SIZE,USED,AVAIL,LABEL']);
    const drives = result.code === 0 ? readDrives(result.stdout) : [];
    return { available: drives.length > 0, drives };
  };

  // Every type of a group asked at once: the apps any of them lists (most-listed first), and the first type's default.
  const groupState = async group => {
    const found = await Promise.all(group.types.map(type => run(GIO, ['mime', '--', type]).then(result => (result.code === 0 ? readGioMime(result.stdout) : { default: null, registered: [] }))));
    const counts = new Map();
    for (const item of found) for (const id of item.registered.slice(0, 32)) counts.set(id, (counts.get(id) || 0) + 1);
    const set = found.map(item => item.default).find(Boolean) || null;
    // Apps from the app list; what's set now is shown even if it's a hidden helper, so the choice never lies.
    const apps = [...counts.entries()]
      .map(([id, count]) => ({ id, count, entry: entryFor(id) }))
      .filter(item => item.entry && !runsIt(item.id) && (listed(item.id) || item.id === set))
      .sort((a, b) => b.count - a.count || String(a.entry.name).localeCompare(String(b.entry.name)))
      .slice(0, 24)
      .map(item => ({ id: item.id, name: plain(item.entry.name, 60) || item.id }));
    const current = apps.some(app => app.id === set) ? set : null;
    return { id: group.id, label: group.label, apps, current, found };
  };

  const defaults = {
    async get() {
      if (!exists(GIO)) return { available: false };
      const groups = (await Promise.all(GROUPS.map(groupState))).map(({ found, ...group }) => group);
      return { available: true, groups };
    },
    async set(groupId, appId) {
      const group = GROUPS.find(item => item.id === groupId);
      if (!group || !exists(GIO)) return { error: 'Not something with a default app' };
      const state = await groupState(group);
      if (!state.apps.some(app => app.id === appId)) return { error: 'That app doesn’t open these' };
      // Every type of the group that lists it (one that doesn't keeps its own).
      for (let index = 0; index < group.types.length; index += 1) {
        if (!state.found[index].registered.includes(appId)) continue;
        const result = await run(GIO, ['mime', '--', group.types[index], appId]);
        if (result.code !== 0) return { error: plain(result.stderr, 160) || 'The default didn’t change' };
      }
      return this.get();
    },
  };

  return { about, storage, defaults };
}

module.exports = { GROUPS, readCpu, readGpus, readOsName, readDrives, readGioMime, createSystemAbout };
