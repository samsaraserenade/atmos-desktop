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
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 10px; }
.card { padding: 12px 14px; border-radius: 14px; background: rgba(var(--surface-rgb), .5); box-shadow: inset 0 0 0 1px rgba(var(--ink-rgb), .08); min-width: 0; }
.card h2 { margin: 0 0 8px; font-size: 10px; font-weight: 650; letter-spacing: .12em; text-transform: uppercase; color: rgba(var(--ink-rgb), .55); }
.big { display: flex; align-items: baseline; gap: 6px; margin-bottom: 6px; font-variant-numeric: tabular-nums; }
.big strong { font-size: 26px; font-weight: 650; line-height: 1; }
.big span { font-size: 11px; color: rgba(var(--ink-rgb), .55); }
.row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-top: 6px; font-variant-numeric: tabular-nums; }
.row .label { color: rgba(var(--ink-rgb), .62); }
.row .value { font-weight: 550; }
.bar { height: 5px; border-radius: 99px; background: rgba(var(--ink-rgb), .1); overflow: hidden; margin-top: 3px; }
.bar > i { display: block; height: 100%; border-radius: inherit; background: var(--color-positive); transition: width .25s ease; }
.bar > i.hot { background: var(--color-negative); }
.cores { display: grid; grid-template-columns: repeat(auto-fill, minmax(52px, 1fr)); gap: 5px 8px; margin-top: 9px; }
.core { min-width: 0; }
.core .cap { display: flex; justify-content: space-between; font-size: 9px; color: rgba(var(--ink-rgb), .5); font-variant-numeric: tabular-nums; }
.core .bar { height: 4px; margin-top: 2px; }
.spark { display: block; width: 100%; height: 34px; margin-top: 8px; overflow: visible; }
.spark polyline { fill: none; stroke: var(--color-positive); stroke-width: 2; vector-effect: non-scaling-stroke; stroke-linejoin: round; stroke-linecap: round; }
.spark polyline.secondary { stroke: rgba(var(--ink-rgb), .45); }
.gpu-off { color: rgba(var(--ink-rgb), .5); padding: 6px 0 2px; }
.procs { flex: 1; min-height: 160px; margin: 6px -14px -14px; display: flex; flex-direction: column; }
.procs h2 { margin: 0; font-size: 10px; font-weight: 650; letter-spacing: .12em; text-transform: uppercase; color: rgba(var(--ink-rgb), .55); }
.procs-head { display: flex; justify-content: space-between; align-items: center; padding: 0 28px; margin-bottom: 6px; }
.table-wrap { flex: 1 0 200px; overflow: auto; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: 5px 8px; text-align: left; white-space: nowrap; }
th { position: sticky; top: 0; z-index: 2; background: rgba(var(--surface-rgb), .96); color: rgba(var(--ink-rgb), .55); font-size: 10px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; cursor: pointer; user-select: none; border-bottom: 1px solid rgba(var(--ink-rgb), .08); }
th:hover { color: rgb(var(--ink-rgb)); }
th.num, td.num { text-align: right; }
th:first-child, td:first-child { padding-left: 28px; }
th:last-child, td:last-child { padding-right: 28px; }
tbody tr.odd { background: rgba(var(--ink-rgb), .025); }
tbody tr:not(.group):hover { background: rgba(var(--ink-rgb), .06); }
td.name { max-width: 220px; overflow: hidden; text-overflow: ellipsis; }
td.pid { color: rgba(var(--ink-rgb), .6); width: 80px; }
tr.group td { position: sticky; top: 22px; z-index: 1; padding-top: 12px; padding-bottom: 6px; background: rgba(var(--surface-rgb), .96); font-weight: 650; border-bottom: 1px solid rgba(var(--ink-rgb), .08); }
tr.group small { margin-left: 6px; font-size: 10px; font-weight: 500; color: rgba(var(--ink-rgb), .5); }
.empty { padding: 14px 8px; color: rgba(var(--ink-rgb), .5); }
.flash { box-shadow: inset 0 0 0 1px var(--color-positive), 0 0 0 1px rgba(var(--ink-rgb), .05); transition: box-shadow .4s ease; }
@media (max-width: 620px) { .meta { display: none; } }
`,
}));

document.body.innerHTML = `
<main class="btop" data-atmos-glass="panel">
  <section class="grid">
    <article class="card" id="sec-cpu">
      <h2>CPU</h2>
      <div class="big"><strong id="cpu-big">0%</strong><span id="cpu-sub"></span></div>
      <svg class="spark" id="cpu-spark" viewBox="0 0 120 32" preserveAspectRatio="none"><polyline points=""></polyline></svg>
      <div class="cores" id="cores"></div>
    </article>

    <article class="card" id="sec-mem">
      <h2>Memory</h2>
      <div class="big"><strong id="mem-big">0%</strong><span id="mem-sub"></span></div>
      <div class="bar"><i id="mem-bar"></i></div>
      <div class="row"><span class="label">Swap</span><span class="value" id="swap-text">0 B / 0 B</span></div>
      <div class="bar"><i id="swap-bar"></i></div>
      <div class="row" id="zram-row" hidden><span class="label">Zram</span><span class="value" id="zram-text">0 B / 0 B</span></div>
      <div class="bar" id="zram-bar-wrap" hidden><i id="zram-bar"></i></div>
      <svg class="spark" id="mem-spark" viewBox="0 0 120 32" preserveAspectRatio="none"><polyline points=""></polyline></svg>
    </article>

    <article class="card" id="sec-gpu">
      <h2>GPU</h2>
      <div id="gpu-on">
        <div class="big"><strong id="gpu-big">0%</strong><span id="gpu-sub"></span></div>
        <div class="bar"><i id="gpu-bar"></i></div>
        <div class="row"><span class="label">VRAM</span><span class="value" id="vram-text">0 B / 0 B</span></div>
        <div class="bar"><i id="vram-bar"></i></div>
        <div class="row"><span class="label">Temperature</span><span class="value" id="gpu-temp">--</span></div>
        <svg class="spark" id="gpu-spark" viewBox="0 0 120 32" preserveAspectRatio="none"><polyline points=""></polyline></svg>
      </div>
      <div class="gpu-off" id="gpu-off" hidden>No NVIDIA GPU detected</div>
    </article>

    <article class="card" id="sec-net">
      <h2>Network</h2>
      <div class="row"><span class="label">Download</span><span class="value" id="net-rx">0 B/s</span></div>
      <div class="row"><span class="label">Upload</span><span class="value" id="net-tx">0 B/s</span></div>
      <svg class="spark" id="net-spark" viewBox="0 0 120 32" preserveAspectRatio="none"><polyline points=""></polyline><polyline class="secondary" points=""></polyline></svg>
    </article>

    <article class="card" id="sec-disk">
      <h2>Disk</h2>
      <div class="row"><span class="label">Read</span><span class="value" id="disk-read">0 B/s</span></div>
      <div class="row"><span class="label">Write</span><span class="value" id="disk-write">0 B/s</span></div>
      <div class="row"><span class="label">Busy</span><span class="value" id="disk-util">0%</span></div>
      <div class="bar"><i id="disk-bar"></i></div>
      <svg class="spark" id="disk-spark" viewBox="0 0 120 32" preserveAspectRatio="none"><polyline points=""></polyline><polyline class="secondary" points=""></polyline></svg>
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
            <th data-sort="pss" class="num">PSS</th>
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

function setBar(element, percent) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  element.style.width = `${value}%`;
  element.classList.toggle('hot', value >= 85);
}

const cpuHistory = [];
const memHistory = [];
const gpuHistory = [];
const netRxHistory = [];
const netTxHistory = [];
const diskReadHistory = [];
const diskWriteHistory = [];

function drawSpark(id, history) {
  document.querySelector(`#${id} polyline`).setAttribute('points', svgPoint(history, 100));
}

function drawDualSpark(id, first, second) {
  const lines = document.querySelectorAll(`#${id} polyline`);
  const max = Math.max(1, ...first, ...second) * 1.15;
  lines[0].setAttribute('points', svgPoint(first, max));
  lines[1].setAttribute('points', svgPoint(second, max));
}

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
  if (host.children.length !== cores.length) {
    host.innerHTML = cores.map(core => `
      <div class="core">
        <div class="cap"><span>c${core.index}</span><span data-core="${core.index}">0%</span></div>
        <div class="bar"><i data-core-bar="${core.index}"></i></div>
      </div>`).join('');
  }
  for (const core of cores) {
    const label = host.querySelector(`[data-core="${core.index}"]`);
    const bar = host.querySelector(`[data-core-bar="${core.index}"]`);
    if (label) label.textContent = `${Math.round(core.percent)}%`;
    if (bar) setBar(bar, core.percent);
  }
}

function render(snapshot) {
  if (!snapshot) return;
  const cpu = snapshot.cpu || { percent: 0, cores: [] };
  const memory = snapshot.memory || { total: 0, used: 0, swap: { total: 0, used: 0 }, zram: null };
  const net = snapshot.net || { rxRate: 0, txRate: 0 };
  const disk = snapshot.disk || { readRate: 0, writeRate: 0, utilPercent: 0 };

  cpuHistory.push(cpu.percent);
  if (cpuHistory.length > HISTORY) cpuHistory.shift();
  memHistory.push(memory.percent);
  if (memHistory.length > HISTORY) memHistory.shift();
  netRxHistory.push(net.rxRate);
  if (netRxHistory.length > HISTORY) netRxHistory.shift();
  netTxHistory.push(net.txRate);
  if (netTxHistory.length > HISTORY) netTxHistory.shift();
  diskReadHistory.push(disk.readRate);
  if (diskReadHistory.length > HISTORY) diskReadHistory.shift();
  diskWriteHistory.push(disk.writeRate);
  if (diskWriteHistory.length > HISTORY) diskWriteHistory.shift();

  $('cpu-big').textContent = `${Math.round(cpu.percent)}%`;
  $('cpu-sub').textContent = cpu.count ? `${cpu.count} threads` : '';
  renderCores(cpu.cores || []);
  drawSpark('cpu-spark', cpuHistory);

  $('mem-big').textContent = `${Math.round(memory.percent)}%`;
  $('mem-sub').textContent = `${formatBytes(memory.used)} / ${formatBytes(memory.total)}`;
  setBar($('mem-bar'), memory.percent);
  $('swap-text').textContent = `${formatBytes(memory.swap?.used || 0)} / ${formatBytes(memory.swap?.total || 0)}`;
  setBar($('swap-bar'), memory.swapPercent ?? 0);
  if (memory.zram) {
    $('zram-row').hidden = false;
    $('zram-bar-wrap').hidden = false;
    $('zram-text').textContent = `${formatBytes(memory.zram.used)} / ${formatBytes(memory.zram.total)}`;
    setBar($('zram-bar'), memory.zram.percent);
  } else {
    $('zram-row').hidden = true;
    $('zram-bar-wrap').hidden = true;
  }
  drawSpark('mem-spark', memHistory);

  const gpu = snapshot.gpu;
  $('gpu-on').hidden = !gpu;
  $('gpu-off').hidden = !!gpu;
  if (gpu) {
    $('gpu-big').textContent = `${Math.round(gpu.utilPercent)}%`;
    $('gpu-sub').textContent = `VRAM ${Math.round(gpu.memPercent)}%`;
    setBar($('gpu-bar'), gpu.utilPercent);
    $('vram-text').textContent = `${formatBytes(gpu.memUsed)} / ${formatBytes(gpu.memTotal)}`;
    setBar($('vram-bar'), gpu.memPercent);
    $('gpu-temp').textContent = `${Math.round(gpu.tempC)} C`;
    gpuHistory.push(gpu.utilPercent);
    if (gpuHistory.length > HISTORY) gpuHistory.shift();
    drawSpark('gpu-spark', gpuHistory);
  }

  $('net-rx').textContent = formatRate(net.rxRate);
  $('net-tx').textContent = formatRate(net.txRate);
  drawDualSpark('net-spark', netRxHistory, netTxHistory);

  $('disk-read').textContent = formatRate(disk.readRate);
  $('disk-write').textContent = formatRate(disk.writeRate);
  $('disk-util').textContent = `${Math.round(disk.utilPercent)}%`;
  setBar($('disk-bar'), disk.utilPercent);
  drawDualSpark('disk-spark', diskReadHistory, diskWriteHistory);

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
