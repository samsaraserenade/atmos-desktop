import atmos from 'atmos-sdk';

const target = `plugin:${atmos.extension.id}`;
const EVERY_MS = 1000;
const HOLD_MS = 500;    // as long as Atmos's own (Ctrl+Alt+Delete)
const FORCE_MS = 4000;  // asked to end and still here after this: it can be forced

document.head.append(Object.assign(document.createElement('style'), {
  textContent: `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
html, body { height: 100%; }
body { margin: 0; background: transparent; color: rgb(var(--ink-rgb)); font-family: var(--app-font-family); font-size: 12px; }
main { height: 100%; padding: 10px 0 0; display: flex; flex-direction: column; font-variant-numeric: tabular-nums; }
.metrics { flex: none; display: flex; gap: 24px; padding: 8px 28px 6px; }
.metric { flex: 1 1 0; min-width: 0; white-space: nowrap; }
.no-gpu :is(#sec-gpu, [data-sort="gpu"], td:nth-child(3)) { display: none; }
.metric h2 { margin: 0 0 5px; font-size: 11px; font-weight: 400; color: rgba(var(--ink-rgb), .5); }
.metric strong { display: block; font-size: 18px; font-weight: 650; line-height: 1.2; }
.metric strong.hot { color: var(--color-negative); }
.metric p { margin: 5px 0 0; font-size: 11px; color: rgba(var(--ink-rgb), .5); overflow: hidden; text-overflow: ellipsis; }
.columns, tr { display: grid; grid-template-columns: minmax(0, 1fr) 64px 64px 108px; padding: 0 28px; align-items: center; }
.no-gpu :is(.columns, tr) { grid-template-columns: minmax(0, 1fr) 64px 108px; }
.columns { flex: none; margin-top: 16px; height: 26px; border-bottom: 1px solid rgba(var(--ink-rgb), .1); }
.columns button { padding: 0; border: 0; background: none; font: inherit; font-size: 11px; color: rgba(var(--ink-rgb), .45); text-align: right; cursor: pointer; }
.columns button:first-child { text-align: left; }
.columns button:hover, .columns button[aria-pressed="true"] { color: rgba(var(--ink-rgb), .85); }
.list { flex: 1; min-height: 0; overflow: auto; padding-bottom: 14px; }
table, tbody { display: block; }
tr { height: 27px; }
td { padding: 0; white-space: nowrap; }
.num { text-align: right; }
tr:hover { background: rgba(var(--ink-rgb), .05); }
td.name { overflow: hidden; text-overflow: ellipsis; padding-left: 16px; }
td.none { color: rgba(var(--ink-rgb), .3); font-weight: 400; }
tr.group { height: 36px; font-weight: 650; cursor: pointer; }
tr.group:not(:first-child) { border-top: 1px solid rgba(var(--ink-rgb), .06); }
tr.group td:first-child::before { content: '\\203A'; display: inline-block; width: 16px; font-weight: 400; color: rgba(var(--ink-rgb), .5); transform-origin: 3px 55%; }
tr.group[aria-expanded="true"] td:first-child::before { transform: rotate(90deg); }
tr.temporary td:first-child::before { content: ''; }
tr.group small { margin-left: 8px; font-size: 11px; font-weight: 400; color: rgba(var(--ink-rgb), .45); }
tr.group:focus-visible { outline: 1px solid rgba(var(--ink-rgb), .4); outline-offset: -1px; }
tr.app td:last-child { position: relative; align-self: stretch; display: grid; align-items: center; justify-content: end; }
.end { position: absolute; top: 3px; bottom: 3px; right: -8px; width: 104px; padding: 0; border: 0; border-radius: 6px; font: inherit; font-size: 11px; font-weight: 600; color: var(--color-negative); background: linear-gradient(color-mix(in srgb, var(--color-negative) 26%, transparent), color-mix(in srgb, var(--color-negative) 26%, transparent)) left / var(--held, 0%) 100% no-repeat, rgb(var(--surface-rgb)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-negative) 40%, transparent); opacity: 0; cursor: pointer; touch-action: none; }
tr.app:hover .end, .end:focus-visible, tr.asked .end { opacity: 1; }
tr.app:is(:hover, .asked, :has(.end:focus-visible)) td:last-child span { visibility: hidden; }
tr.asked .name { color: rgba(var(--ink-rgb), .5); }
@property --held { syntax: '<percentage>'; inherits: false; initial-value: 0%; }
.name small { margin-left: 8px; font-size: 11px; color: rgba(var(--ink-rgb), .45); }
@media (max-width: 600px) { .metrics { flex-wrap: wrap; gap: 14px 24px; } .metric { flex-basis: 120px; } }
`,
}));

const METRICS = [['cpu', 'CPU'], ['gpu', 'GPU'], ['mem', 'Memory'], ['net', 'Network'], ['disk', 'Disk']];
document.body.innerHTML = `
<main data-atmos-glass="panel">
  <section class="metrics">${METRICS.map(([id, label]) => `
    <article class="metric" id="sec-${id}">
      <h2>${label}</h2>
      <strong id="${id}-big">–</strong>
      <p id="${id}-sub"></p>
    </article>`).join('')}
  </section>
  <div class="columns" id="columns">
    <button type="button" data-sort="name">Process</button>
    <button type="button" data-sort="cpu">CPU</button>
    <button type="button" data-sort="gpu">GPU</button>
    <button type="button" data-sort="pss">Memory</button>
  </div>
  <div class="list" id="list"><table><tbody id="proc-body"></tbody></table></div>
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
const formatOf = (used, total) => `${(used / 1024 ** 3).toFixed(1)} of ${formatBytes(total)}`;

function formatRate(bytes) {
  return `${formatBytes(bytes)}/s`;
}

function say(id, big, sub, hot = false) {
  $(`${id}-big`).textContent = big;
  $(`${id}-big`).classList.toggle('hot', hot);
  put($(`${id}-sub`), sub);
}

const HOT = 90;
const GROUPS = [['app', 'Apps'], ['extension', 'Plugins'], ['atmos', 'Atmos'], ['background', 'Background']];
// Closed until you open them: what runs the desktop, and the system's own. Kept as you leave it.
const FOLDED = 'folded', TEMPORARY = 'temporary';
let folded = new Set(['atmos', 'background']);
try { const kept = JSON.parse(localStorage.getItem(FOLDED)); if (Array.isArray(kept)) folded = new Set(kept); } catch { /* as it starts */ }
let procSort = { key: 'pss', dir: 'desc' };

const rows = new Map();      // a row's id → { tr, pid, name, count, memory, end }
const headings = new Map();  // a group → its heading's row
const asked = new Map();     // an app asked to end → { at, said }
let over = false;            // the pointer on the list: nothing in it moves about

const put = (element, text) => { if (element.textContent !== text) element.textContent = text; };

/** A share of the processor or the card: none at all is faint. */
function share(cell, percent) {
  put(cell, `${Math.round(percent)}%`);
  cell.classList.toggle('none', percent < 0.5);
}

function cells(tr, count) {
  return Array.from({ length: count }, () => tr.appendChild(document.createElement('td')));
}

/** One row's elements; an app's with its End. */
function makeRow(proc) {
  const tr = document.createElement('tr');
  const [name, cpu, gpu, memory] = cells(tr, 4);
  name.className = 'name'; cpu.className = gpu.className = memory.className = 'num';
  const label = name.appendChild(document.createElement('span'));
  const count = name.appendChild(document.createElement('small'));
  const amount = memory.appendChild(document.createElement('span'));
  let end = null;
  if (proc.group === 'app') {
    tr.className = 'app';
    end = memory.appendChild(document.createElement('button'));
    end.className = 'end';
    end.type = 'button';
    holdToEnd(end, proc.id);
  }
  return { tr, cpu, gpu, label, count, amount, end };
}

function makeHeading(label, press) {
  const tr = document.createElement('tr');
  tr.className = 'group';
  tr.tabIndex = 0;
  const [name, cpu, gpu, memory] = cells(tr, 4);
  cpu.className = gpu.className = memory.className = 'num';
  name.append(label);
  tr.addEventListener('mousedown', event => event.preventDefault());
  tr.addEventListener('click', press);
  tr.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); press(); } });
  return { tr, count: name.appendChild(document.createElement('small')), cpu, gpu, memory };
}

function fold(group) {
  if (!folded.delete(group)) folded.add(group);
  try { localStorage.setItem(FOLDED, JSON.stringify([...folded])); } catch { /* for now, then */ }
  if (last) renderProcesses(last);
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
  for (const button of $('columns').children) button.setAttribute('aria-pressed', String(button.dataset.sort === procSort.key));
  const dir = procSort.dir === 'asc' ? 1 : -1;
  const by = (a, b) => (procSort.key === 'name' ? a.name.localeCompare(b.name) : a[procSort.key] - b[procSort.key]) * dir;
  const place = new Map([...body.children].map((tr, index) => [tr, index]));
  const placeOf = proc => place.get(rows.get(proc.id)?.tr) ?? Infinity;
  const here = new Set(processes.map(proc => proc.id));
  for (const [id, row] of rows) if (!here.has(id)) { row.tr.remove(); rows.delete(id); asked.delete(id); }

  const order = [];
  for (const [group, label] of GROUPS) {
    const own = processes.filter(proc => proc.group === group).sort(by);
    if (over) own.sort((a, b) => (placeOf(a) === placeOf(b) ? 0 : placeOf(a) - placeOf(b)));
    if (!headings.has(group)) headings.set(group, makeHeading(label, () => fold(group)));
    const heading = headings.get(group);
    if (!own.length) { heading.tr.remove(); continue; }
    put(heading.count, String(own.reduce((sum, proc) => sum + proc.count, 0)));
    const all = what => own.reduce((sum, proc) => sum + proc[what], 0);
    share(heading.cpu, all('cpu')); share(heading.gpu, all('gpu'));
    put(heading.memory, formatBytes(all('pss')));
    heading.tr.setAttribute('aria-expanded', String(!folded.has(group)));
    order.push(heading.tr);
    if (folded.has(group)) { for (const proc of own) { rows.get(proc.id)?.tr.remove(); rows.delete(proc.id); } continue; }
    own.forEach(proc => {
      if (!rows.has(proc.id)) rows.set(proc.id, makeRow(proc));
      const row = rows.get(proc.id);
      share(row.cpu, proc.cpu); share(row.gpu, proc.gpu);
      put(row.label, proc.name);
      put(row.amount, formatBytes(proc.pss));
      sayEnd(proc.id);
      put(row.count, row.why || (proc.count > 1 ? `\u00d7${proc.count}` : ''));
      order.push(row.tr);
    });
  }
  // Files kept in memory until you restart: no app has them. A click opens the folder.
  if (temporary) {
    if (!headings.has(TEMPORARY)) {
      const made = makeHeading('Temporary files', () => { void atmos.invoke(target, 'open-temporary').catch(() => {}); });
      made.tr.classList.add('temporary');
      put(made.count, '/tmp');
      headings.set(TEMPORARY, made);
    }
    put(headings.get(TEMPORARY).memory, formatBytes(temporary));
    order.push(headings.get(TEMPORARY).tr);
  } else headings.get(TEMPORARY)?.tr.remove();
  // Moved only where it isn't already: a row under the pointer keeps its hover and its hold.
  order.forEach((tr, index) => { if (body.children[index] !== tr) body.insertBefore(tr, body.children[index] || null); });
}

function render(snapshot) {
  if (!snapshot) return;
  const { cpu, memory, gpu, net, disk } = snapshot;

  const degrees = value => (value ? `${Math.round(value)}°C` : '');
  say('cpu', `${Math.round(cpu.percent)}%`, degrees(cpu.tempC), cpu.percent >= HOT);
  // Only NVIDIA's says (nvidia-smi).
  document.querySelector('main').classList.toggle('no-gpu', !gpu);
  if (gpu) say('gpu', `${Math.round(gpu.utilPercent)}%`, `${degrees(gpu.tempC)}, ${formatOf(gpu.memUsed, gpu.memTotal)}`);
  say('mem', `${Math.round(memory.percent)}%`, formatOf(memory.used, memory.total), memory.percent >= HOT);
  say('net', formatRate(net.rxRate), `${formatRate(net.txRate)} up`);
  say('disk', formatRate(disk.readRate), `${formatRate(disk.writeRate)} written`);

  renderProcesses(snapshot);
  const list = $('list');
  $('columns').style.paddingRight = `${28 + list.offsetWidth - list.clientWidth}px`; // in line with the list's, whose scrollbar takes some room
}

document.querySelectorAll('[data-sort]').forEach(header => {
  header.addEventListener('click', () => {
    const key = header.dataset.sort;
    procSort = procSort.key === key ? { key, dir: procSort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' };
    over = false;
    if (last) renderProcesses(last);
  });
});

$('proc-body').addEventListener('pointerenter', () => { over = true; });
$('proc-body').addEventListener('pointerleave', () => { over = false; });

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
