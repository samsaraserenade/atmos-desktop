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
main { height: 100%; padding: 10px 0 0; display: flex; flex-direction: column; font-variant-numeric: tabular-nums; }
.pages { flex: none; display: flex; gap: 20px; padding: 6px 28px 10px; }
.pages button { padding: 4px 0; border: 0; background: none; font: inherit; color: rgba(var(--ink-rgb), .45); cursor: pointer; }
.pages :is(button:hover, [aria-current="page"]) { color: rgb(var(--ink-rgb)); }
.pc { display: none; margin: 0; padding: 4px 28px 14px; overflow: auto; user-select: text; }
.on-pc .pc { display: block; }
.on-pc :is(.columns, .list) { display: none; }
.pc div { display: flex; justify-content: space-between; gap: 24px; padding: 14px 0; }
.pc div + div { border-top: 1px solid rgba(var(--ink-rgb), .06); }
.pc dt { flex: none; }
.pc dd { margin: 0; text-align: right; color: rgba(var(--ink-rgb), .7); }
.columns, tr { display: grid; grid-template-columns: minmax(0, 1fr) 72px 72px 104px 104px; column-gap: 12px; padding: 0 28px; }
.no-gpu :is([data-sort="gpu"], td:nth-child(3)) { display: none; }
.no-gpu :is(.columns, tr) { grid-template-columns: minmax(0, 1fr) 72px 104px 104px; }
.columns { flex: none; border-bottom: 1px solid rgba(var(--ink-rgb), .1); }
.columns button { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; padding: 8px 0 12px; border: 0; background: none; font: inherit; color: inherit; white-space: nowrap; cursor: pointer; }
.columns button:first-child { align-items: flex-start; }
.columns :is(span, small) { font-size: 11px; color: rgba(var(--ink-rgb), .5); }
.columns small { min-height: 1.3em; }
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
const COLUMNS = [['name', 'Name'], ['cpu', 'CPU'], ['gpu', 'GPU'], ['disk', 'Disk'], ['pss', 'Memory']];
document.body.innerHTML = `
<main data-atmos-glass="panel">
  <nav class="pages" id="pages"><button type="button" data-page="processes" aria-current="page">Processes</button><button type="button" data-page="pc">This PC</button></nav>
  <div class="columns" id="columns">${COLUMNS.map(([key, label]) => `
    <button type="button" data-sort="${key}"><span>${label}</span><strong id="${key}-big">–</strong><small id="${key}-sub"></small></button>`).join('')}
  </div>
  <div class="list" id="list"><table><tbody id="proc-body"></tbody></table></div>
  <dl class="pc" id="pc"></dl>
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

function say(id, big, sub, hot = false) {
  $(`${id}-big`).textContent = big;
  $(`${id}-big`).classList.toggle('hot', hot);
  put($(`${id}-sub`), sub);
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
  const [name, cpu, gpu, disk, memory] = cells(tr, 5);
  name.className = 'name'; cpu.className = gpu.className = disk.className = memory.className = 'num';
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
  return { tr, cpu, gpu, disk, label, count, amount, end };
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
  const list = temporary ? [...processes, { id: TEMPORARY, name: 'Temporary files', group: TEMPORARY, count: 1, cpu: 0, gpu: 0, disk: 0, pss: temporary }] : [...processes];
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
  const { cpu, memory, gpu, disk, processes } = snapshot;
  const degrees = value => (value ? `${Math.round(value)}°C` : '');
  say('name', String(processes.reduce((sum, proc) => sum + proc.count, 0)), '');
  say('cpu', `${Math.round(cpu.percent)}%`, degrees(cpu.tempC), cpu.percent >= HOT);
  // Only NVIDIA's says (nvidia-smi).
  document.querySelector('main').classList.toggle('no-gpu', !gpu);
  if (gpu) say('gpu', `${Math.round(gpu.utilPercent)}%`, degrees(gpu.tempC));
  say('disk', formatRate(disk.readRate + disk.writeRate), '');
  say('pss', formatBytes(memory.used), `of ${formatBytes(memory.total)}`, memory.percent >= HOT);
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

// This PC: what's in it, read as the page is opened.
const onPc = () => document.querySelector('main').classList.contains('on-pc');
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
$('pages').addEventListener('click', event => {
  const page = event.target.closest('[data-page]');
  if (!page) return;
  for (const button of $('pages').children) button.toggleAttribute('aria-current', false);
  page.setAttribute('aria-current', 'page');
  document.querySelector('main').classList.toggle('on-pc', page.dataset.page === 'pc');
  if (onPc()) void showPc(); else void read();
});

atmos.lifecycle.onCleanup(atmos.surface.trackGlass());

// Read while the window is here to show it, and never otherwise.
let last = null, reading = false;
async function read() {
  if (reading || document.hidden || onPc()) return;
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
