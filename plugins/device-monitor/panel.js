import atmos from 'atmos-sdk';

const target = `plugin:${atmos.extension.id}`;
const EVERY_MS = 1000;
const HOLD_MS = 500;    // as long as Atmos's own (Ctrl+Alt+Delete)
const SORT_MS = 2900;   // every third reading
const FORCE_MS = 4000;  // asked to end and still here after this: it can be forced

document.head.append(Object.assign(document.createElement('style'), {
  textContent: `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
html, body { height: 100%; }
body { margin: 0; background: transparent; color: rgb(var(--ink-rgb)); font-family: var(--app-font-family); font-size: 12px; }
body { display: flex; flex-direction: column; font-variant-numeric: tabular-nums; }
.bar { flex: none; display: flex; align-items: center; gap: 9px; height: 36px; padding-left: 12px; border-bottom: 1px solid rgba(var(--ink-rgb), .07); color: rgba(var(--ink-rgb), .8); user-select: none; }
.bar svg { width: 16px; height: 16px; }
.bar button { display: grid; place-items: center; width: 30px; height: 28px; margin-left: auto; padding: 0; border: 0; border-radius: 7px; background: none; color: rgba(var(--ink-rgb), .72); }
.bar button svg { width: 17px; height: 17px; }
.bar button:hover { background: rgba(var(--ink-rgb), .08); color: rgb(var(--ink-rgb)); }
.bar button[aria-pressed="true"] { background: rgba(var(--ink-rgb), .13); color: rgb(var(--ink-rgb)); }
main { flex: 1; min-height: 0; display: flex; }
.processes { flex: 1; min-width: 0; padding-top: 8px; display: flex; flex-direction: column; }
.pc { flex: none; width: 260px; margin: 0; padding: 16px 20px; overflow: auto; border-left: 1px solid rgba(var(--ink-rgb), .07); background: rgba(var(--ink-rgb), .015); user-select: text; }
.pc[hidden] { display: none; }
.pc div + div { margin-top: 16px; }
.pc dt { margin-bottom: 4px; font-size: 11px; color: rgba(var(--ink-rgb), .5); }
.pc dd { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
/* A narrow window: the list needs the room. */
@media (max-width: 900px) { .pc, .bar button { display: none; } }
.columns, tr { display: grid; grid-template-columns: minmax(0, 1fr) 72px 72px 104px 104px 104px; column-gap: 12px; padding: 0 28px; }
.no-gpu :is([data-sort="gpu"], td:nth-child(3)) { display: none; }
.no-gpu :is(.columns, tr) { grid-template-columns: minmax(0, 1fr) 72px 104px 104px 104px; }
.columns { flex: none; border-bottom: 1px solid rgba(var(--ink-rgb), .1); }
.columns button { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; padding: 8px 0 12px; border: 0; background: none; font: inherit; color: inherit; white-space: nowrap; cursor: pointer; }
.columns button:first-child { align-items: flex-start; }
.columns span { font-size: 11px; color: rgba(var(--ink-rgb), .5); }
.columns strong { font-size: 16px; font-weight: 650; }
.columns strong.hot { color: var(--color-negative); }
.columns button:hover span, .columns [aria-pressed="true"] span { color: rgb(var(--ink-rgb)); }
.columns [aria-pressed="true"] span::after { content: ' \\2193'; }
.columns [aria-pressed="true"].up span::after { content: ' \\2191'; }
.list { flex: 1; min-height: 0; overflow: auto; padding-bottom: 14px; }
table, tbody { display: block; }
tr { height: 30px; align-items: center; }
td { padding: 0; white-space: nowrap; }
.num { text-align: right; }
tr.gone { opacity: .35; }
tr.gone .end { display: none; }
tr:nth-child(even) { background: rgba(var(--ink-rgb), .025); }
tr:hover { background: rgba(var(--ink-rgb), .06); }
td.name { overflow: hidden; text-overflow: ellipsis; }
td.none { color: rgba(var(--ink-rgb), .3); font-weight: 400; }
tr.temporary { cursor: pointer; }
tr.app td:last-child { position: relative; align-self: stretch; display: grid; align-items: center; justify-content: end; }
.end { position: absolute; top: 3px; bottom: 3px; right: -8px; width: 104px; padding: 0; border: 0; border-radius: 6px; font: inherit; font-size: 11px; font-weight: 600; color: var(--color-negative); background: linear-gradient(color-mix(in srgb, var(--color-negative) 26%, transparent), color-mix(in srgb, var(--color-negative) 26%, transparent)) left / var(--held, 0%) 100% no-repeat, rgb(var(--surface-rgb)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-negative) 40%, transparent); opacity: 0; cursor: pointer; touch-action: none; }
tr.app:hover .end, .end:focus-visible, tr.asked .end { opacity: 1; }
tr.app:not(.gone):is(:hover, .asked, :has(.end:focus-visible)) td:last-child span { visibility: hidden; }
tr.asked .name { color: rgba(var(--ink-rgb), .5); }
@property --held { syntax: '<percentage>'; inherits: false; initial-value: 0%; }
.name small { margin-left: 8px; font-size: 11px; color: rgba(var(--ink-rgb), .45); }
`,
}));

// Each column's total is its heading, and a click on it puts the list in its order.
const COLUMNS = [['name', 'Name'], ['cpu', 'CPU'], ['gpu', 'GPU'], ['disk', 'Disk'], ['net', 'Network'], ['pss', 'Memory']];
const ICONS = {
  monitor: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M5.5 4H18.5A2.5 2.5 0 0 1 21 6.5V14.5A2.5 2.5 0 0 1 18.5 17H5.5A2.5 2.5 0 0 1 3 14.5V6.5A2.5 2.5 0 0 1 5.5 4ZM5.60 9.55L8.02 9.55L9.71 6.84A1.05 1.05 0 0 1 11.56 6.97L13.40 11.07L14.14 10.00A1.05 1.05 0 0 1 15.00 9.55L18.40 9.55A1.05 1.05 0 0 1 18.40 11.65L15.55 11.65L14.06 13.80A1.05 1.05 0 0 1 12.24 13.63L10.45 9.63L9.49 11.16A1.05 1.05 0 0 1 8.60 11.65L5.60 11.65A1.05 1.05 0 0 1 5.60 9.55Z"/><rect x="7.3" y="18.7" width="9.4" height="2.6" rx="1.3"/></svg>',
  // Files' own for its panel on the right.
  beside: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M14 4.5v15"/><path d="M16.5 8.5h1.5M16.5 11.5h1.5"/></svg>',
};
document.body.innerHTML = `
<header class="bar" data-atmos-glass="shell">${ICONS.monitor}<span>Device Monitor</span><button type="button" id="beside" tabindex="-1" aria-label="This PC" aria-pressed="false">${ICONS.beside}</button></header>
<main data-atmos-glass="panel">
  <section class="processes">
    <div class="columns" id="columns">${COLUMNS.map(([key, label]) => `
      <button type="button" data-sort="${key}"><span>${label}</span><strong id="${key}-big">–</strong></button>`).join('')}
    </div>
    <div class="list" id="list"><table><tbody id="proc-body"></tbody></table></div>
  </section>
  <dl class="pc" id="pc" aria-label="This PC" hidden></dl>
</main>`;

const $ = id => document.getElementById(id);
/** 1 GB is 1024 MB, as Files and Settings say it. */
function formatBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(0)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${Math.round(value)} B`;
}

function formatRate(bytes) {
  return `${formatBytes(bytes)}/s`;
}

function say(id, big, hot = false) {
  $(`${id}-big`).textContent = big;
  $(`${id}-big`).classList.toggle('hot', hot);
}

const HOT = 90;
let procSort = { key: 'pss', dir: 'desc' };

const rows = new Map();      // a row's id → { tr, pid, name, count, memory, end }
const TEMPORARY = 'temporary';
const WHOSE = { atmos: 'Atmos', extension: 'Plugin', [TEMPORARY]: '/tmp' }; // said beside a name; an app's is its own
const asked = new Map();     // an app asked to end → { at, said }
let over = false;            // the pointer on the list: nothing in it moves about
let sortedAt = 0;            // when it was last put in order

const put = (element, text) => { if (element.textContent !== text) element.textContent = text; };

/** A share of the processor or the card: none at all is faint. */
function share(cell, percent) {
  amount(cell, percent < 0.5 ? '' : `${Math.round(percent)}%`);
}
function amount(cell, text) {
  put(cell, text || '–');
  cell.classList.toggle('none', !text);
}

function cells(tr, count) {
  return Array.from({ length: count }, () => tr.appendChild(document.createElement('td')));
}

/** One row's elements; an app's with its End. */
function makeRow(proc) {
  const tr = document.createElement('tr');
  const [name, cpu, gpu, disk, net, memory] = cells(tr, 6);
  name.className = 'name'; cpu.className = gpu.className = disk.className = net.className = memory.className = 'num';
  const label = name.appendChild(document.createElement('span'));
  const count = name.appendChild(document.createElement('small'));
  const amount = memory.appendChild(document.createElement('span'));
  let end = null;
  if (proc.id === TEMPORARY) {
    tr.className = TEMPORARY;
    tr.addEventListener('click', () => { void atmos.invoke(target, 'open-temporary').catch(() => {}); });
  }
  if (proc.group === 'app') {
    tr.className = 'app';
    end = memory.appendChild(document.createElement('button'));
    end.className = 'end';
    end.type = 'button';
    holdToEnd(end, proc.id);
  }
  return { tr, cpu, gpu, disk, net, label, count, amount, end };
}

/** Held for HOLD_MS, it ends its app; let go before, nothing. */
function holdToEnd(button, id) {
  let filling = null;
  const start = () => {
    if (filling || button.disabled) return;
    filling = button.animate({ '--held': ['0%', '100%'] }, { duration: HOLD_MS });
    filling.onfinish = () => { filling = null; void end(id); };
  };
  const stop = () => { filling?.cancel(); filling = null; };
  button.addEventListener('pointerdown', event => { if (event.button === 0) start(); });
  for (const name of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) button.addEventListener(name, stop);
  button.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (!event.repeat) start(); } });
  button.addEventListener('keyup', stop);
}

async function end(id) {
  const force = asked.has(id);
  asked.set(id, { at: Date.now(), force, why: '' });
  sayEnd(id);
  const answer = await atmos.invoke(target, 'end', id, force).catch(error => ({ ok: false, why: error.message }));
  if (!answer.ok) asked.set(id, { at: Date.now() - FORCE_MS, force, why: answer.why });
  sayEnd(id);
}

function sayEnd(id) {
  const row = rows.get(id);
  if (!row?.end) return;
  const state = asked.get(id);
  const waiting = !!state && Date.now() - state.at < FORCE_MS;
  row.tr.classList.toggle('asked', !!state);
  row.end.disabled = waiting;
  put(row.end, waiting ? 'Ending\u2026' : state ? 'Hold to force' : 'Hold to end');
  row.why = state?.why || '';
}

function renderProcesses({ processes, temporary }) {
  const body = $('proc-body');
  for (const button of $('columns').children) {
    button.setAttribute('aria-pressed', String(button.dataset.sort === procSort.key));
    button.classList.toggle('up', procSort.dir === 'asc');
  }
  // Files kept in memory until you restart: no app has them, so they're a row of their own. A click opens the folder.
  const list = temporary ? [...processes, { id: TEMPORARY, name: 'Temporary files', group: TEMPORARY, count: 1, cpu: 0, gpu: 0, disk: 0, net: 0, pss: temporary }] : [...processes];
  const dir = procSort.dir === 'asc' ? 1 : -1;
  list.sort((a, b) => (procSort.key === 'name' ? a.name.localeCompare(b.name) : a[procSort.key] - b[procSort.key]) * dir || b.pss - a.pss);
  // The pointer on the list: no row moves, or you'd end the one that slid under it. What's gone keeps its place, faint,
  // and what's new comes last, until it leaves. Otherwise in order again every SORT_MS.
  const here = new Set(list.map(proc => proc.id));
  for (const [id, row] of rows) {
    if (here.has(id)) continue;
    asked.delete(id);
    if (over) { row.tr.classList.add('gone'); if (row.end) row.end.disabled = true; } else { row.tr.remove(); rows.delete(id); }
  }
  const sorts = !over && Date.now() - sortedAt >= SORT_MS;
  if (sorts) sortedAt = Date.now();
  const drawn = list.map(proc => {
    if (!rows.has(proc.id)) rows.set(proc.id, makeRow(proc));
    const row = rows.get(proc.id);
    row.tr.classList.remove('gone');
    put(row.label, proc.name);
    share(row.cpu, proc.cpu); share(row.gpu, proc.gpu);
    amount(row.disk, proc.disk >= 1024 ? formatRate(proc.disk) : '');
    amount(row.net, proc.net >= 1024 ? formatRate(proc.net) : '');
    put(row.amount, formatBytes(proc.pss));
    sayEnd(proc.id);
    put(row.count, row.why || [proc.name === WHOSE[proc.group] ? '' : WHOSE[proc.group], proc.count > 1 ? `\u00d7${proc.count}` : ''].filter(Boolean).join(' '));
    return row.tr;
  });
  const standing = sorts ? [] : [...body.children], stood = new Set(standing);
  const order = sorts ? drawn : [...standing, ...drawn.filter(tr => !stood.has(tr))];
  // Moved only where it isn't already: a row under the pointer keeps its hover and its hold.
  order.forEach((tr, index) => { if (body.children[index] !== tr) body.insertBefore(tr, body.children[index] || null); });
}

function render(snapshot) {
  if (!snapshot) return;
  const { cpu, memory, gpu, disk, net, processes } = snapshot;
  say('name', String(processes.reduce((sum, proc) => sum + proc.count, 0)));
  say('cpu', `${Math.round(cpu.percent)}%`, cpu.percent >= HOT);
  // Only NVIDIA's says (nvidia-smi).
  document.querySelector('main').classList.toggle('no-gpu', !gpu);
  if (gpu) say('gpu', `${Math.round(gpu.utilPercent)}%`);
  say('disk', formatRate(disk.readRate + disk.writeRate));
  say('net', formatRate(net.rate));
  say('pss', formatBytes(memory.used), memory.percent >= HOT);
  renderProcesses(snapshot);
  const list = $('list');
  $('columns').style.paddingRight = `${28 + list.offsetWidth - list.clientWidth}px`; // in line with the list's, whose scrollbar takes some room
}

document.querySelectorAll('[data-sort]').forEach(header => {
  header.addEventListener('click', () => {
    const key = header.dataset.sort;
    procSort = procSort.key === key ? { key, dir: procSort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' };
    sortedAt = 0;
    if (last) renderProcesses(last);
  });
});

$('list').addEventListener('pointerenter', () => { over = true; });
$('list').addEventListener('pointerleave', () => { over = false; if (last) renderProcesses(last); });

// This PC, beside the list: what's in it.
// What's fitted, not what's left after the system's share: 30.5 GB reported is 32 GB.
const MEMORY_SIZES = [2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024];
const fitted = bytes => { const size = bytes / 1024 ** 3; return `${MEMORY_SIZES.find(item => item >= size * 0.97) ?? Math.round(size)} GB`; };
const driveSize = bytes => (bytes >= 1024 ** 4 ? `${(bytes / 1024 ** 4).toFixed(1)} TB` : `${Math.round(bytes / 1024 ** 3)} GB`);
const onFor = seconds => { const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600), minutes = Math.floor(seconds % 3600 / 60); return days ? `${days} d ${hours} h` : hours ? `${hours} h ${minutes} min` : `${minutes} min`; };
async function showPc() {
  let rows;
  try {
    const pc = await atmos.invoke(target, 'about');
    rows = [
      ['Processor', pc.cpu && `${pc.cpu}${pc.threads ? ` · ${pc.threads} threads` : ''}`],
      ['Graphics', pc.gpus.join(', ')],
      ['Memory', pc.memory && fitted(pc.memory)],
      ...pc.drives.map(drive => [drive.target === '/' ? 'Storage' : drive.label, `${driveSize(drive.free)} free of ${driveSize(drive.size)}`]),
      ['System', pc.system], ['Kernel', pc.kernel], ['On for', pc.uptime && onFor(pc.uptime)],
    ];
  } catch (error) { rows = [['Nothing could be read', error?.message || 'The reader stopped']]; }
  $('pc').replaceChildren(...rows.filter(([, value]) => value).map(([label, value]) => {
    const row = document.createElement('div');
    row.append(Object.assign(document.createElement('dt'), { textContent: label }), Object.assign(document.createElement('dd'), { textContent: value }));
    return row;
  }));
}
function besides(shown) {
  $('pc').hidden = !shown;
  $('beside').setAttribute('aria-pressed', String(shown));
  if (shown) void showPc();
}
$('beside').addEventListener('mousedown', event => event.preventDefault());
$('beside').addEventListener('click', () => {
  besides($('pc').hidden);
  void atmos.state.update({ pc: !$('pc').hidden });
});
void atmos.state.get().catch(() => null).then(state => besides(state?.pc !== false));
atmos.lifecycle.setInterval(() => { if (!document.hidden && !$('pc').hidden) void showPc(); }, 60000);

// Its top row is its window's title bar: Atmos's buttons are over the right end, and the rest of it moves the window.
const controls = atmos.surface.windowControls;
if (controls) {
  document.querySelector('.bar').style.cssText = `height: ${controls.height}px; padding-right: ${controls.width + 4}px`;
  const drag = () => {
    const end = $('beside').getBoundingClientRect().left || innerWidth - controls.width;
    void atmos.surface.setDragRegions([{ x: 0, y: 0, width: Math.round(end) - 4, height: controls.height }]).catch(() => {});
  };
  new ResizeObserver(drag).observe(document.body);
}
atmos.lifecycle.onCleanup(atmos.surface.trackGlass());

// Read while the window is here to show it, and never otherwise.
let last = null, reading = false;
async function read() {
  if (reading || document.hidden) return;
  reading = true;
  try {
    last = await atmos.invoke(target, 'snapshot');
    render(last);
  } catch (error) {
    if (!last) $('list').textContent = error?.message || 'Nothing could be read';
  } finally { reading = false; }
}
atmos.lifecycle.setInterval(read, EVERY_MS);
void read();
