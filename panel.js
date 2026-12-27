import atmos from 'atmos-sdk';

const HISTORY = 60;
const target = `plugin:${atmos.extension.id}`;
const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

document.head.append(Object.assign(document.createElement('style'), {
  textContent: `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
html, body { height: 100%; }
body { margin: 0; background: transparent; color: rgb(var(--ink-rgb)); font-family: var(--app-font-family); font-size: 12px; }
.btop { min-height: 100%; padding: 14px; display: flex; flex-direction: column; gap: 10px; background: transparent; }
.meta { display: flex; gap: 12px; color: rgba(var(--ink-rgb), .58); font-size: 11px; font-variant-numeric: tabular-nums; }
.metrics { display: flex; flex-wrap: wrap; gap: 24px 28px; padding: 6px 14px 0; }
.metric[hidden] { display: none; }
.metric { position: relative; flex: 1 1 170px; min-width: 0; font-variant-numeric: tabular-nums; }
.metric h2 { margin: 0 0 8px; font-size: 10px; font-weight: 650; letter-spacing: .12em; text-transform: uppercase; color: rgba(var(--ink-rgb), .55); }
.metric strong { display: block; font-size: 26px; font-weight: 650; line-height: 1; white-space: nowrap; }
.metric strong.hot { color: var(--color-negative); }
.metric p { margin: 7px 0 0; font-size: 11px; color: rgba(var(--ink-rgb), .55); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cores { position: absolute; top: 18px; right: 0; display: flex; align-items: flex-end; gap: 2px; width: 46%; max-width: 96px; height: 26px; }
.cores i { flex: 1; min-width: 0; height: 100%; background: linear-gradient(rgba(var(--ink-rgb), .8), rgba(var(--ink-rgb), .8)) bottom / 100% max(2px, var(--busy, 0%)) no-repeat rgba(var(--ink-rgb), .08); border-radius: 1px; }
.graph { display: block; width: 100%; height: 44px; margin-top: 12px; border-bottom: 1px solid rgba(var(--ink-rgb), .12); }
.graph polyline { fill: none; stroke: rgba(var(--ink-rgb), .85); stroke-width: 1.5; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
.graph polyline.second { stroke: rgba(var(--ink-rgb), .3); }
.graph polygon { fill: rgba(var(--ink-rgb), .07); }
.procs { flex: 1; min-height: 160px; margin: 14px -14px -14px; display: flex; flex-direction: column; }
.procs h2 { margin: 0; font-size: 10px; font-weight: 650; letter-spacing: .12em; text-transform: uppercase; color: rgba(var(--ink-rgb), .55); }
.procs-head { display: flex; justify-content: space-between; align-items: center; padding: 0 28px; margin-bottom: 6px; }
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
.empty { padding: 14px 8px; color: rgba(var(--ink-rgb), .5); }
.flash { background: rgba(var(--ink-rgb), .06); }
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
const GROUPS = [['app', 'Apps'], ['atmos', 'Atmos'], ['background', 'Background']];
let procSort = { key: 'pss', dir: 'desc' };

function renderProcesses(processes, count) {
  const body = $('proc-body');
  const rows = [...(processes || [])].sort((a, b) => {
    const dir = procSort.dir === 'asc' ? 1 : -1;
    if (procSort.key === 'name') return a.name.localeCompare(b.name) * dir;
    return (a[procSort.key] - b[procSort.key]) * dir;
  });
  $('proc-count').textContent = Number.isFinite(count) ? `(${count} processes)` : '';
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="3" class="empty">Open the panel while the monitor is running to load processes.</td></tr>';
    return;
  }
  body.innerHTML = GROUPS.map(([group, label]) => {
    const own = rows.filter(proc => proc.group === group);
    if (!own.length) return '';
    return `
    <tr class="group"><td colspan="2">${label}<small>${own.length}</small></td><td class="num">${formatBytes(own.reduce((sum, proc) => sum + proc.pss, 0))}</td></tr>${own.map((proc, index) => `
    <tr${index % 2 ? ' class="odd"' : ''}>
      <td class="pid num">${proc.pid}</td>
      <td class="name">${escapeHtml(proc.name)}</td>
      <td class="num">${formatBytes(proc.pss)}</td>
    </tr>`).join('')}`;
  }).join('');
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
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

  const swapped = memory.swap.used >= 1024 ** 2 ? `, ${formatBytes(memory.swap.used)} swapped` : '';
  say('mem', `${Math.round(memory.percent)}%`, `${formatBytes(memory.used)} of ${formatBytes(memory.total)}${swapped}`, memory.percent >= HOT);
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

  renderProcesses(snapshot.processes, snapshot.processCount);
}

function focusSection(section) {
  if (!section) return;
  const element = section === 'processes' ? $('sec-processes') : section === 'gpu' ? $('sec-gpu') : null;
  if (!element) return;
  element.scrollIntoView({ behavior: 'smooth', block: 'center' });
  element.classList.add('flash');
  setTimeout(() => element.classList.remove('flash'), 900);
}

document.querySelectorAll('th[data-sort]').forEach(header => {
  header.addEventListener('click', () => {
    const key = header.dataset.sort;
    procSort = procSort.key === key ? { key, dir: procSort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' };
    renderProcesses(lastSnapshot?.processes, lastSnapshot?.processCount);
  });
});

let lastSnapshot = null;
const show = snapshot => {
  lastSnapshot = snapshot;
  render(snapshot);
};

atmos.lifecycle.onCleanup(atmos.events.on('snapshot', show));
atmos.lifecycle.onCleanup(atmos.events.on('focus', focusSection));
atmos.lifecycle.onCleanup(atmos.surface.trackGlass());

function markView() {
  void Promise.resolve(atmos.events.emit('view', { token, open: true })).catch(() => {});
}
markView();
atmos.lifecycle.setInterval(markView, 2000);
atmos.lifecycle.onCleanup(() => {
  void Promise.resolve(atmos.events.emit('view', { token, open: false })).catch(() => {});
});

try {
  const initial = await atmos.call(target, 'snapshot');
  show(initial);
  const pendingFocus = await atmos.call(target, 'takeFocus');
  if (pendingFocus) focusSection(pendingFocus);
} catch (error) {
  $('proc-body').innerHTML = `<tr><td colspan="3" class="empty">${escapeHtml(error?.message || 'Monitor unavailable')}</td></tr>`;
}
