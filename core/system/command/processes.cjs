'use strict';
/**
 * `atmos processes`: what each of Atmos's processes is, and the memory it holds, the most first: Atmos itself, then its
 * plugins. To everything outside Atmos they're all "atmos"; only it knows which page is which.
 *
 *   Atmos: 812 MiB in 14 processes
 *   391869   220 MiB  Graphics
 *   392104   123 MiB  Terminal
 *   Extensions: 91 MiB in 1 process
 *   392057    91 MiB  Weather
 *
 * Read when it's asked for, never otherwise. The memory is what Linux says is its share (PSS): what several share is
 * counted once between them, so the lines add up to the total. Plugins with full access share a process.
 */
const fs = require('fs');

const KINDS = { Browser: 'Atmos', GPU: 'Graphics', Zygote: 'Starts the others', Tab: 'Spare page' }; // a page's process with no page in it: Chromium keeps one ready for the next
const SERVICES = { 'Network Service': 'Network', 'Audio Service': 'Audio' };

/** Its share of the memory in KiB, or null (gone since, or not ours to read). */
function shareOf(pid, read = fs.readFileSync) {
  try { return Number(/^Pss:\s+(\d+) kB$/m.exec(read(`/proc/${pid}/smaps_rollup`, 'utf8'))[1]); } catch { return null; }
}

/** Which plugin a frame is: "plugin:<id>" (plugin-frame-host.js puts it in its address), or null. */
function extensionOf(url) {
  try {
    const address = new URL(url);
    return address.protocol === 'atmos-ext:' ? address.searchParams.get('ext') : null;
  } catch { return null; }
}

/**
 * The names of the pages in each process: Map(pid → Map(name → whether it's a plugin's)). `pages`: every webContents;
 * `isAppUrl`: whether an address is Atmos's own page; `titleOf(page)`: its window's title; `nameOf(ref)`: a plugin's
 * name, or null; `ownerOf(page)`: the plugin a window is there for, or a web page is in, or null. A plugin's are
 * all "its name (…)". A web page is always a plugin's, known or not: Atmos opens none itself. What a site
 * embeds from another (a player, a sign-in) has a process of its own, and is that web page's. An empty page that's nobody's is
 * Atmos's (the one the clipboard's pictures are drawn in).
 */
function pagesByProcess(pages, { isAppUrl, titleOf, nameOf, ownerOf }) {
  const names = new Map();
  for (const page of pages) {
    try {
      for (const frame of page.mainFrame.framesInSubtree) {
        const ref = extensionOf(frame.url);
        const top = frame === page.mainFrame || !isAppUrl(page.mainFrame.url), own = isAppUrl(frame.url), owner = ref || (top ? ownerOf(page) : null);
        const called = owner && (nameOf(owner) || owner);
        const name = ref ? called : !top ? null : own ? (called ? `${called} (window)` : windowName(titleOf(page))) : called ? `${called} (web page)` : /^https?:/i.test(page.mainFrame.url) ? 'A web page' : 'Blank page';
        if (!name) continue;
        if (!names.has(frame.osProcessId)) names.set(frame.osProcessId, new Map());
        names.get(frame.osProcessId).set(name, !!owner || name === 'A web page');
      }
    } catch { /* closed meanwhile */ }
  }
  return names;
}

/** A window of Atmos's by its title: the desktop's is "ATMOS", the shell's "Atmos Taskbar" and so on. */
// The launcher's keeps its old title (the compositor's rules go by it); the background page holds the plugins' own.
const WINDOWS = { ATMOS: 'Desktop', 'Atmos Command Bar': 'Launcher', 'Atmos Background': 'Background page' };
const windowName = title => (Object.hasOwn(WINDOWS, title ?? '') ? WINDOWS[title] : String(title || 'Atmos window').replace(/^Atmos (?=.)/, ''));
/** A process of a plugin's own code, named as main.js forks it ("Atmos plugin music"): "Music (background)"; or null. */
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
    const backend = backendName(name, nameOf);
    rows.push({ pid, kib, extension: known ? [...known.values()].every(Boolean) : !!backend, name: plain(known ? [...known.keys()].join(', ') : KINDS[type] || SERVICES[name] || backend || name?.replace(/^Atmos (?=.)/, '') || serviceName || type) });
  }
  rows.sort((a, b) => b.kib - a.kib || a.pid - b.pid);
  const mib = kib => Math.round(kib / 1024);
  const part = (title, own) => [`${title}: ${mib(own.reduce((sum, row) => sum + row.kib, 0))} MiB in ${own.length} process${own.length === 1 ? '' : 'es'}`,
    ...own.map(row => `${String(row.pid).padStart(7)} ${String(mib(row.kib)).padStart(6)} MiB  ${row.name}`)];
  const extensions = rows.filter(row => row.extension);
  return [...part('Atmos', rows.filter(row => !row.extension)), ...(extensions.length ? part('Plugins', extensions) : [])];
}

module.exports = { shareOf, pagesByProcess, processLines };
