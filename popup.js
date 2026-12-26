import atmos from 'atmos-sdk';

const target = `plugin:${atmos.extension.id}`;
const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

document.head.append(Object.assign(document.createElement('style'), {
  textContent: `
* { box-sizing: border-box; }
body { margin: 0; padding: 12px 14px 14px; background: transparent; color: rgb(var(--ink-rgb)); font-family: var(--app-font-family); font-size: 12px; }
.pop-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.pop-head strong { font-size: 13px; font-weight: 650; }
.pop-head span { font-size: 10px; color: rgba(var(--ink-rgb), .5); font-variant-numeric: tabular-nums; }
.metric { margin-bottom: 8px; }
.metric .line { display: flex; justify-content: space-between; align-items: baseline; font-variant-numeric: tabular-nums; }
.metric .label { font-size: 10px; font-weight: 650; letter-spacing: .08em; text-transform: uppercase; color: rgba(var(--ink-rgb), .55); }
.metric .value { color: rgba(var(--ink-rgb), .75); font-size: 11px; }
.bar { height: 5px; border-radius: 99px; background: rgba(var(--ink-rgb), .1); overflow: hidden; margin-top: 3px; }
.bar > i { display: block; height: 100%; border-radius: inherit; background: var(--color-positive); transition: width .25s ease; }
.bar > i.hot { background: var(--color-negative); }
.procs { margin-top: 12px; padding-top: 10px; border-top: 1px solid rgba(var(--ink-rgb), .08); }
.procs .title { font-size: 10px; font-weight: 650; letter-spacing: .08em; text-transform: uppercase; color: rgba(var(--ink-rgb), .55); margin-bottom: 6px; }
.proc { display: grid; grid-template-columns: 1fr auto; gap: 8px; padding: 3px 0; font-variant-numeric: tabular-nums; }
.proc .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.proc .name small { color: rgba(var(--ink-rgb), .45); margin-left: 5px; }
.proc .pss { color: rgba(var(--ink-rgb), .7); }
.open { margin-top: 12px; width: 100%; padding: 8px 10px; border: 1px solid rgba(var(--ink-rgb), .14); border-radius: 9px; background: rgba(var(--ink-rgb), .07); color: rgb(var(--ink-rgb)); font: inherit; font-weight: 600; cursor: pointer; }
.open:hover { background: rgba(var(--ink-rgb), .13); }
.empty { color: rgba(var(--ink-rgb), .45); padding: 4px 0; }
`,
}));

document.body.innerHTML = `
<header class="pop-head">
  <strong>Device Monitor</strong>
  <span id="pop-uptime"></span>
</header>
<div class="metric">
  <div class="line"><span class="label">CPU</span><span class="value" id="cpu-value">0%</span></div>
  <div class="bar"><i id="cpu-bar"></i></div>
</div>
<div class="metric">
  <div class="line"><span class="label">RAM</span><span class="value" id="mem-value">0 B / 0 B</span></div>
  <div class="bar"><i id="mem-bar"></i></div>
</div>
<div class="metric">
  <div class="line"><span class="label">GPU</span><span class="value" id="gpu-value">No GPU</span></div>
  <div class="bar"><i id="gpu-bar"></i></div>
</div>
<div class="metric">
  <div class="line"><span class="label">VRAM</span><span class="value" id="vram-value">No GPU</span></div>
  <div class="bar"><i id="vram-bar"></i></div>
</div>
<section class="procs">
  <div class="title">Top processes by PSS</div>
  <div id="proc-list"><div class="empty">Loading processes...</div></div>
</section>
<button type="button" class="open" id="open-panel">Open dashboard</button>`;

const $ = id => document.getElementById(id);

function formatBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GiB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(0)} MiB`;
  if (value >= 1024) return `${(value / 1024).toFixed(0)} KiB`;
  return `${Math.round(value)} B`;
}

function setBar(element, percent) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  element.style.width = `${value}%`;
  element.classList.toggle('hot', value >= 85);
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function render(snapshot) {
  if (!snapshot) return;
  const cpu = snapshot.cpu || { percent: 0 };
  const memory = snapshot.memory || { total: 0, used: 0, percent: 0 };
  const gpu = snapshot.gpu || null;

  $('cpu-value').textContent = `${Math.round(cpu.percent)}%`;
  setBar($('cpu-bar'), cpu.percent);
  $('mem-value').textContent = `${formatBytes(memory.used)} / ${formatBytes(memory.total)}`;
  setBar($('mem-bar'), memory.percent);

  if (gpu) {
    $('gpu-value').textContent = `${Math.round(gpu.utilPercent)}%${Number.isFinite(gpu.tempC) ? ` | ${Math.round(gpu.tempC)} C` : ''}`;
    $('vram-value').textContent = `${formatBytes(gpu.memUsed)} / ${formatBytes(gpu.memTotal)}`;
    setBar($('gpu-bar'), gpu.utilPercent);
    setBar($('vram-bar'), gpu.memPercent);
  } else {
    $('gpu-value').textContent = 'No GPU';
    $('vram-value').textContent = 'No GPU';
    setBar($('gpu-bar'), 0);
    setBar($('vram-bar'), 0);
  }

  const top = [...(snapshot.processes || [])].sort((a, b) => b.pss - a.pss).slice(0, 5);
  $('proc-list').innerHTML = top.length
    ? top.map(proc => `
      <div class="proc">
        <span class="name">${escapeHtml(proc.name)}<small>${proc.pid}</small></span>
        <span class="pss">${formatBytes(proc.pss)}</span>
      </div>`).join('')
    : '<div class="empty">No process data yet</div>';

  const seconds = Math.floor(Number(snapshot.uptime) || 0);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  $('pop-uptime').textContent = hours > 0 ? `up ${hours}h ${minutes}m` : `up ${minutes}m`;
}

function markView() {
  void Promise.resolve(atmos.events.emit('view', { token, open: true })).catch(() => {});
}

markView();
atmos.lifecycle.setInterval(markView, 2000);
atmos.lifecycle.onCleanup(() => {
  void Promise.resolve(atmos.events.emit('view', { token, open: false })).catch(() => {});
});
atmos.lifecycle.onCleanup(atmos.events.on('snapshot', render));
$('open-panel').addEventListener('click', () => {
  void atmos.panel.show();
});

try {
  const initial = await atmos.call(target, 'snapshot');
  render(initial);
} catch (error) {
  $('proc-list').innerHTML = `<div class="empty">${escapeHtml(error?.message || 'Monitor unavailable')}</div>`;
}
