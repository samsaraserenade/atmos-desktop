import atmos from 'atmos-sdk';

const HISTORY = 60;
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
.btop { min-height: 100%; padding: 14px; display: flex; flex-direction: column; gap: 10px; background: transparent; }
.meta { display: flex; gap: 12px; color: rgba(var(--ink-rgb), .58); font-size: 11px; font-variant-numeric: tabular-nums; }
.metrics { display: flex; flex-wrap: wrap; gap: 18px 28px; padding: 4px 14px 0; }
.metric[hidden] { display: none; }
.metric { position: relative; flex: 1 1 230px; min-width: 0; font-variant-numeric: tabular-nums; }
.metric h2 { margin: 0 0 6px; font-size: 10px; font-weight: 650; letter-spacing: .12em; text-transform: uppercase; color: rgba(var(--ink-rgb), .55); }
.metric strong { display: block; font-size: 22px; font-weight: 650; line-height: 1; white-space: nowrap; }
.metric strong.hot { color: var(--color-negative); }
.metric p { margin: 6px 0 0; font-size: 11px; color: rgba(var(--ink-rgb), .55); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cores { position: absolute; bottom: 1px; right: 0; display: flex; align-items: flex-end; gap: 2px; width: 42%; max-width: 96px; height: 12px; }
.cores i { flex: 1; min-width: 0; height: 100%; background: linear-gradient(rgba(var(--ink-rgb), .8), rgba(var(--ink-rgb), .8)) bottom / 100% max(2px, var(--busy, 0%)) no-repeat rgba(var(--ink-rgb), .08); border-radius: 1px; }
.swapped { position: absolute; bottom: 0; right: 0; font-size: 11px; color: rgba(var(--ink-rgb), .55); }
.graph { position: absolute; top: 0; right: 0; width: 42%; height: 38px; border-bottom: 1px solid rgba(var(--ink-rgb), .12); }
.graph polyline { fill: none; stroke: rgba(var(--ink-rgb), .85); stroke-width: 1.5; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
.graph polyline.second { stroke: rgba(var(--ink-rgb), .3); }
.graph polygon { fill: rgba(var(--ink-rgb), .07); }
.procs { flex: 1; min-height: 160px; margin: 10px -14px -14px; display: flex; flex-direction: column; }
.procs h2 { margin: 0; font-size: 10px; font-weight: 650; letter-spacing: .12em; text-transform: uppercase; color: rgba(var(--ink-rgb), .55); }
.procs-head { display: flex; justify-content: space-between; align-items: center; padding: 0 28px; margin-bottom: 6px; }
.temporary { display: flex; justify-content: space-between; margin: 0; padding: 7px 28px; border: 0; background: rgba(var(--ink-rgb), .04); color: inherit; font: inherit; font-weight: 650; font-variant-numeric: tabular-nums; text-align: left; cursor: pointer; }
.temporary[hidden] { display: none; }
.temporary:hover { background: rgba(var(--ink-rgb), .08); }
.temporary small { margin-left: 6px; font-size: 10px; font-weight: 500; color: rgba(var(--ink-rgb), .5); }
.table-wrap { flex: 1 0 200px; overflow: auto; }
table { width: 100%; table-layout: fixed; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: 5px 8px; text-align: left; white-space: nowrap; }
th { position: sticky; top: 0; z-index: 2; background: rgba(var(--surface-rgb), .96); color: rgba(var(--ink-rgb), .55); font-size: 10px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; cursor: pointer; user-select: none; border-bottom: 1px solid rgba(var(--ink-rgb), .08); }
th:hover { color: rgb(var(--ink-rgb)); }
th.num, td.num { text-align: right; }
th:first-child, td:first-child { padding-left: 28px; }
th:last-child, td:last-child { padding-right: 28px; }
tbody tr.odd { background: rgba(var(--ink-rgb), .025); }
tbody tr:not(.group):hover { background: rgba(var(--ink-rgb), .06); }
td.name { overflow: hidden; text-overflow: ellipsis; }
td.pid { color: rgba(var(--ink-rgb), .6); }
th:first-child { width: 88px; }
th:last-child { width: 116px; }
tr.group td { position: sticky; top: 22px; z-index: 1; padding-top: 12px; padding-bottom: 6px; background: rgba(var(--surface-rgb), .96); font-weight: 650; border-bottom: 1px solid rgba(var(--ink-rgb), .08); }
tr.group small { margin-left: 6px; font-size: 10px; font-weight: 500; color: rgba(var(--ink-rgb), .5); }
tr.app td.num:last-child { position: relative; }
.end { position: absolute; top: 2px; bottom: 2px; right: 20px; width: 64px; padding: 0; border: 0; border-radius: 6px; font: inherit; font-size: 11px; font-weight: 600; color: var(--color-negative); background: linear-gradient(color-mix(in srgb, var(--color-negative) 26%, transparent), color-mix(in srgb, var(--color-negative) 26%, transparent)) left / var(--held, 0%) 100% no-repeat, rgb(var(--surface-rgb)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-negative) 40%, transparent); opacity: 0; cursor: pointer; touch-action: none; }
tr.app:hover .end, .end:focus-visible, tr.asked .end { opacity: 1; }
tr.app:is(:hover, .asked, :has(.end:focus-visible)) td:last-child span { visibility: hidden; }
tr.asked .name { color: rgba(var(--ink-rgb), .5); }
@property --held { syntax: '<percentage>'; inherits: false; initial-value: 0%; }
.name small { margin-left: 6px; font-size: 10px; color: rgba(var(--ink-rgb), .5); }
@media (max-width: 620px) { .meta { display: none; } }
`,
}));

document.body.innerHTML = `
<main class="btop" data-atmos-glass="panel">
  <section class="metrics">
    <article class="metric" id="sec-cpu">
      <h2>CPU</h2>
      <strong id="cpu-big">–</strong>
      <div class="cores" id="cores"></div>
      <p id="cpu-sub">&nbsp;</p>
      <svg class="graph" id="cpu-graph" viewBox="0 0 120 32" preserveAspectRatio="none"><polygon></polygon><polyline class="second"></polyline><polyline class="first"></polyline></svg>
    </article>
    <article class="metric" id="sec-mem">
      <h2>Memory</h2>
      <strong id="mem-big">–</strong>
      <span class="swapped" id="mem-swap"></span>
      <p id="mem-sub">&nbsp;</p>
      <svg class="graph" id="mem-graph" viewBox="0 0 120 32" preserveAspectRatio="none"><polygon></polygon><polyline class="second"></polyline><polyline class="first"></polyline></svg>
    </article>
    <article class="metric" id="sec-gpu">
      <h2>GPU</h2>
      <strong id="gpu-big">–</strong>
      <p id="gpu-sub">&nbsp;</p>
      <svg class="graph" id="gpu-graph" viewBox="0 0 120 32" preserveAspectRatio="none"><polygon></polygon><polyline class="second"></polyline><polyline class="first"></polyline></svg>
    </article>
    <article class="metric" id="sec-net">
      <h2>Network</h2>
      <strong id="net-big">–</strong>
      <p id="net-sub">&nbsp;</p>
      <svg class="graph" id="net-graph" viewBox="0 0 120 32" preserveAspectRatio="none"><polygon></polygon><polyline class="second"></polyline><polyline class="first"></polyline></svg>
    </article>
    <article class="metric" id="sec-disk">
      <h2>Disk</h2>
      <strong id="disk-big">–</strong>
      <p id="disk-sub">&nbsp;</p>
      <svg class="graph" id="disk-graph" viewBox="0 0 120 32" preserveAspectRatio="none"><polygon></polygon><polyline class="second"></polyline><polyline class="first"></polyline></svg>
    </article>
  </section>

  <section class="procs" id="sec-processes">
    <div class="procs-head">
      <h2>Processes <span id="proc-count" style="text-transform:none;letter-spacing:0;font-weight:500"></span></h2>
      <div class="meta">
        <span id="meta-load"></span>
        <span id="meta-uptime"></span>
      </div>
    </div>
    <button class="temporary" id="temporary" type="button" title="Files kept in memory until you restart: no app has them. Open the folder in Files" hidden><span>Temporary files <small>/tmp</small></span><span id="temporary-size"></span></button>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th data-sort="pid" class="num">PID</th>
            <th data-sort="name">Process</th>
            <th data-sort="pss" class="num">Memory</th>
          </tr>
        </thead>
        <tbody id="proc-body"></tbody>
      </table>
    </div>
  </section>
</main>`;

const $ = id => document.getElementById(id);
const svgPoint = (values, max) => {
  if (!values.length) return '';
  const step = 120 / Math.max(1, HISTORY - 1);
  const offset = 120 - (values.length - 1) * step;
  const peak = Math.max(1e-9, max);
  return values.map((value, index) => `${(offset + index * step).toFixed(2)},${(30 - (Math.max(0, Math.min(1, value / peak)) * 28)).toFixed(2)}`).join(' ');
};

function formatBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GiB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(0)} MiB`;
  if (value >= 1024) return `${(value / 1024).toFixed(0)} KiB`;
  return `${Math.round(value)} B`;
}

function formatRate(bytes) {
  return `${formatBytes(bytes)}/s`;
}

function formatUptime(seconds) {
  const total = Math.floor(Number(seconds) || 0);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `up ${days}d ${hours}h`;
  if (hours > 0) return `up ${hours}h ${minutes}m`;
  return `up ${minutes}m`;
}

const history = {};

/** A metric's graph, one more reading on it: `first` in white, `second` faint behind it; both against `max`, or the most seen. */
function draw(id, first, second = null, max = 0) {
  const seen = history[id] ||= { first: [], second: [] };
  for (const [name, value] of [['first', first], ['second', second]]) {
    if (value === null) continue;
    seen[name].push(value);
    if (seen[name].length > HISTORY) seen[name].shift();
  }
  const top = max || Math.max(1024, ...seen.first, ...seen.second) * 1.15;
  const graph = $(`${id}-graph`);
  const line = svgPoint(seen.first, top);
  graph.querySelector('.first').setAttribute('points', line);
  graph.querySelector('.second').setAttribute('points', svgPoint(seen.second, top));
  graph.querySelector('polygon').setAttribute('points', `${line.split(',')[0]},32 ${line} 120,32`);
}

function say(id, big, sub, hot = false) {
  $(`${id}-big`).textContent = big;
  $(`${id}-big`).classList.toggle('hot', hot);
  $(`${id}-sub`).textContent = sub || '\u00a0';
}

const HOT = 90;
const GROUPS = [['app', 'Apps'], ['extension', 'Plugins'], ['atmos', 'Atmos'], ['background', 'Background']];
let procSort = { key: 'pss', dir: 'desc' };

const rows = new Map();      // a row's id → { tr, pid, name, count, memory, end }
const headings = new Map();  // a group → its heading's row
const asked = new Map();     // an app asked to end → { at, said }
let over = false;            // the pointer on the list: nothing in it moves about

const put = (element, text) => { if (element.textContent !== text) element.textContent = text; };

function cells(tr, count) {
  return Array.from({ length: count }, () => tr.appendChild(document.createElement('td')));
}

/** One row's elements; an app's with its End. */
function makeRow(proc) {
  const tr = document.createElement('tr');
  const [pid, name, memory] = cells(tr, 3);
  pid.className = 'pid num'; name.className = 'name'; memory.className = 'num';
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
  return { tr, pid, label, count, amount, end };
}

function makeHeading(label) {
  const tr = document.createElement('tr');
  tr.className = 'group';
  const [name, memory] = cells(tr, 2);
  name.colSpan = 2; memory.className = 'num';
  name.append(label);
  return { tr, count: name.appendChild(document.createElement('small')), memory };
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
  put(row.end, waiting ? 'Ending\u2026' : state ? 'Force' : 'End');
  row.end.title = state?.why || (waiting ? '' : state ? 'Hold to force it: anything unsaved in it is lost' : 'Hold to end it');
}

function renderProcesses(processes, count) {
  const body = $('proc-body');
  put($('proc-count'), Number.isFinite(count) ? `(${count} processes)` : '');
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
    if (!headings.has(group)) headings.set(group, makeHeading(label));
    const heading = headings.get(group);
    if (!own.length) { heading.tr.remove(); continue; }
    put(heading.count, String(own.reduce((sum, proc) => sum + proc.count, 0)));
    put(heading.memory, formatBytes(own.reduce((sum, proc) => sum + proc.pss, 0)));
    order.push(heading.tr);
    own.forEach((proc, index) => {
      if (!rows.has(proc.id)) rows.set(proc.id, makeRow(proc));
      const row = rows.get(proc.id);
      put(row.pid, String(proc.pid));
      put(row.label, proc.name);
      put(row.count, proc.count > 1 ? `\u00d7${proc.count}` : '');
      put(row.amount, formatBytes(proc.pss));
      row.tr.classList.toggle('odd', index % 2 === 1);
      sayEnd(proc.id);
      order.push(row.tr);
    });
  }
  // Moved only where it isn't already: a row under the pointer keeps its hover and its hold.
  order.forEach((tr, index) => { if (body.children[index] !== tr) body.insertBefore(tr, body.children[index] || null); });
}

function renderCores(cores) {
  const host = $('cores');
  while (host.children.length > cores.length) host.lastChild.remove();
  while (host.children.length < cores.length) host.append(document.createElement('i'));
  cores.forEach((core, index) => {
    host.children[index].style.setProperty('--busy', `${Math.round(core.percent)}%`);
    host.children[index].title = `Core ${core.index}: ${Math.round(core.percent)}%`;
  });
}

function render(snapshot) {
  if (!snapshot) return;
  const { cpu, memory, gpu, net, disk } = snapshot;

  say('cpu', `${Math.round(cpu.percent)}%`, `${cpu.count} threads`, cpu.percent >= HOT);
  renderCores(cpu.cores);
  draw('cpu', cpu.percent, null, 100);

  say('mem', `${Math.round(memory.percent)}%`, `${formatBytes(memory.used)} of ${formatBytes(memory.total)}`, memory.percent >= HOT);
  put($('mem-swap'), memory.swap.used >= 1024 ** 2 ? `${formatBytes(memory.swap.used)} swapped` : '');
  draw('mem', memory.percent, null, 100);

  // Only NVIDIA's says (nvidia-smi).
  $('sec-gpu').hidden = !gpu;
  if (gpu) {
    say('gpu', `${Math.round(gpu.utilPercent)}%`, `${formatBytes(gpu.memUsed)} of ${formatBytes(gpu.memTotal)}, ${Math.round(gpu.tempC)}°C`);
    draw('gpu', gpu.utilPercent, gpu.memPercent, 100);
  }

  say('net', formatRate(net.rxRate), `${formatRate(net.txRate)} up`);
  draw('net', net.rxRate, net.txRate);

  say('disk', formatRate(disk.readRate), `${formatRate(disk.writeRate)} written, ${Math.round(disk.utilPercent)}% busy`);
  draw('disk', disk.readRate, disk.writeRate);

  if (snapshot.loadavg?.length) $('meta-load').textContent = `load ${snapshot.loadavg.map(value => value.toFixed(2)).join(' ')}`;
  $('meta-uptime').textContent = formatUptime(snapshot.uptime);

  $('temporary').hidden = !snapshot.temporary;
  put($('temporary-size'), formatBytes(snapshot.temporary));

  renderProcesses(snapshot.processes, snapshot.processCount);
  const list = document.querySelector('.table-wrap');
  $('temporary').style.paddingRight = `${28 + list.offsetWidth - list.clientWidth}px`; // in line with the list's, whose scrollbar takes some room
}

document.querySelectorAll('th[data-sort]').forEach(header => {
  header.addEventListener('click', () => {
    const key = header.dataset.sort;
    procSort = procSort.key === key ? { key, dir: procSort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' };
    over = false;
    if (last) renderProcesses(last.processes, last.processCount);
  });
});

$('proc-body').addEventListener('pointerenter', () => { over = true; });
$('proc-body').addEventListener('pointerleave', () => { over = false; });

$('temporary').addEventListener('click', () => { void atmos.invoke(target, 'open-temporary').catch(() => {}); });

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
    if (!last) put($('proc-count'), error?.message || 'Nothing could be read');
  } finally { reading = false; }
}
atmos.lifecycle.setInterval(read, EVERY_MS);
void read();
