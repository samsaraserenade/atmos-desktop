import atmos from 'atmos-sdk';

document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/__atmos/ui.css' }));
document.head.append(Object.assign(document.createElement('style'), {
  textContent: `
body { margin: 0; }
.atmos-select { min-width: 128px; }
.atmos-note { padding: 0 16px 14px; font-size: 10px; line-height: 1.5; color: rgba(var(--ink-rgb), .48); }
`,
}));

document.body.innerHTML = `
<section class="atmos-section">
  <div class="atmos-heading">Device Monitor</div>
  <div class="atmos-row">
    <span class="atmos-label">Poll interval <small>How often CPU, memory and network are sampled</small></span>
    <span class="atmos-control">
      <select class="atmos-select" id="poll" aria-label="Poll interval">
        <option value="500">0.5 seconds</option>
        <option value="1000">1 second</option>
        <option value="2000">2 seconds</option>
        <option value="5000">5 seconds</option>
      </select>
    </span>
  </div>
  <div class="atmos-row">
    <span class="atmos-label">Taskbar metric <small>What the taskbar slot shows</small></span>
    <span class="atmos-control">
      <select class="atmos-select" id="mode" aria-label="Taskbar metric">
        <option value="cpu-ram">CPU + RAM</option>
        <option value="gpu-vram">GPU + VRAM</option>
      </select>
    </span>
  </div>
  <div class="atmos-row">
    <span class="atmos-label">GPU polling <small>Query nvidia-smi for utilization, VRAM and temperature</small></span>
    <span class="atmos-control">
      <input type="checkbox" class="atmos-switch" id="gpu" aria-label="GPU polling">
    </span>
  </div>
</section>
<div class="atmos-note">GPU + VRAM falls back to CPU + RAM while no NVIDIA GPU answers. Process scans run only while the dashboard or popup is open.</div>`;

const poll = document.getElementById('poll');
const mode = document.getElementById('mode');
const gpu = document.getElementById('gpu');

function apply(state = {}) {
  const pollMs = [500, 1000, 2000, 5000].includes(Number(state.pollMs)) ? Number(state.pollMs) : 1000;
  poll.value = String(pollMs);
  mode.value = state.taskbarMode === 'gpu-vram' ? 'gpu-vram' : 'cpu-ram';
  gpu.checked = state.gpuEnabled !== false;
}

apply(await atmos.state.get());

poll.addEventListener('change', () => {
  void atmos.state.update({ pollMs: Number(poll.value) });
});
mode.addEventListener('change', () => {
  void atmos.state.update({ taskbarMode: mode.value === 'gpu-vram' ? 'gpu-vram' : 'cpu-ram' });
});
gpu.addEventListener('change', () => {
  void atmos.state.update({ gpuEnabled: gpu.checked });
});
