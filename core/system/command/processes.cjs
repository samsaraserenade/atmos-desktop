'use strict';
/**
 * `atmos processes`: what each of Atmos's processes is, and the memory it holds, the most first. To everything outside
 * Atmos they're all "atmos"; only it knows which page is which.
 *
 *   Atmos: 812 MiB in 14 processes
 *   391869   220 MiB  Graphics
 *   392104   123 MiB  Terminal
 *   392057    91 MiB  Weather
 *
 * Read when it's asked for, never otherwise. The memory is what Linux says is its share (PSS): what several share is
 * counted once between them, so the lines add up to the total. Extensions with full access share a process.
 */
const fs = require('fs');

const KINDS = { Browser: 'Atmos', GPU: 'Graphics', Zygote: 'Starts the others', Tab: 'A page' };
const SERVICES = { 'Network Service': 'Network', 'Audio Service': 'Audio' };

/** Its share of the memory in KiB, or null (gone since, or not ours to read). */
function shareOf(pid, read = fs.readFileSync) {
  try { return Number(/^Pss:\s+(\d+) kB$/m.exec(read(`/proc/${pid}/smaps_rollup`, 'utf8'))[1]); } catch { return null; }
}

/** Which extension a frame is: "plugin:<id>" (extension-frame-host.js puts it in its address), or null. */
function extensionOf(url) {
  try {
    const address = new URL(url);
    return address.protocol === 'atmos-ext:' ? address.searchParams.get('ext') : null;
  } catch { return null; }
}

/**
 * The names of the pages in each process: Map(pid → Set). `pages`: every webContents; `isAppUrl`: whether an address is
 * Atmos's own page; `titleOf(page)`: its window's title; `nameOf(ref)`: an extension's name, or null.
 */
function pagesByProcess(pages, { isAppUrl, titleOf, nameOf }) {
  const names = new Map();
  for (const page of pages) {
    try {
      for (const frame of page.mainFrame.framesInSubtree) {
        const ref = extensionOf(frame.url);
        const name = ref ? nameOf(ref) || ref : frame !== page.mainFrame ? null : isAppUrl(frame.url) ? windowName(titleOf(page)) : 'A web page';
        if (!name) continue;
        if (!names.has(frame.osProcessId)) names.set(frame.osProcessId, new Set());
        names.get(frame.osProcessId).add(name);
      }
    } catch { /* closed meanwhile */ }
  }
  return names;
}

/** A window of Atmos's by its title: the desktop's is "ATMOS", the shell's "Atmos Taskbar" and so on. */
const windowName = title => (title === 'ATMOS' ? 'Desktop' : `${String(title || 'Atmos').replace(/^Atmos (?=.)/, '')} (window)`);
/** A process of an extension's own code, named as main.js forks it ("Atmos plugin music"): "Music (background)"; or null. */
function backendName(name, nameOf) {
  const [, kind, id] = /^Atmos (plugin|service) ([a-z0-9-]+)$/.exec(name || '') || [];
  return kind ? `${nameOf(`${kind}:${id}`) || id} (background)` : null;
}

/** metrics: app.getAppMetrics(); names: pagesByProcess; nameOf: as there; share(pid): KiB or null. */
function processLines({ metrics, names, nameOf, share = shareOf }) {
  const plain = text => String(text).replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 200);
  const rows = [];
  for (const { pid, type, name, serviceName } of metrics) {
    const kib = share(pid);
    if (kib === null) continue;
    const known = names.get(pid);
    rows.push({ pid, kib, name: plain(known ? [...known].join(', ') : KINDS[type] || SERVICES[name] || backendName(name, nameOf) || name?.replace(/^Atmos (?=.)/, '') || serviceName || type) });
  }
  rows.sort((a, b) => b.kib - a.kib || a.pid - b.pid);
  const mib = kib => Math.round(kib / 1024);
  return [`Atmos: ${mib(rows.reduce((sum, row) => sum + row.kib, 0))} MiB in ${rows.length} process${rows.length === 1 ? '' : 'es'}`,
    ...rows.map(row => `${String(row.pid).padStart(7)} ${String(mib(row.kib)).padStart(6)} MiB  ${row.name}`)];
}

module.exports = { shareOf, pagesByProcess, processLines };
