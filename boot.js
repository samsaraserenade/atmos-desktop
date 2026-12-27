import atmos from 'atmos-sdk';

export const MIN_POLL_MS = 500;
export const TASKBAR_MIN_MS = 250;
export const VIEW_STALE_MS = 6000;

const GIB = 1024 ** 3;
const TASKBAR_MODES = ['cpu-ram', 'gpu-vram'];

export function formatGiB(bytes) {
  return `${(Math.max(0, Number(bytes) || 0) / GIB).toFixed(1)}G`;
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
}

export function normalizeSettings(saved = {}) {
  const poll = Number(saved.pollMs);
  return {
    pollMs: Number.isFinite(poll) ? Math.max(MIN_POLL_MS, Math.min(10000, Math.round(poll))) : 1000,
    taskbarMode: TASKBAR_MODES.includes(saved.taskbarMode) ? saved.taskbarMode : 'cpu-ram',
    gpuEnabled: saved.gpuEnabled !== false,
  };
}

export function slotFor(snapshot, mode = 'cpu-ram') {
  if (!snapshot) return null;
  if (mode === 'gpu-vram' && snapshot.gpu) {
    const util = Math.round(clampPercent(snapshot.gpu.utilPercent));
    return {
      text: `${util}%`,
      sub: formatGiB(snapshot.gpu.memUsed),
      title: `GPU ${util}% | VRAM ${formatGiB(snapshot.gpu.memUsed)} of ${formatGiB(snapshot.gpu.memTotal)}`,
    };
  }
  const cpu = Math.round(clampPercent(snapshot.cpu?.percent));
  const used = snapshot.memory?.used ?? 0;
  const total = snapshot.memory?.total ?? 0;
  return {
    text: `${cpu}%`,
    sub: formatGiB(used),
    title: `CPU ${cpu}% | RAM ${formatGiB(used)} of ${formatGiB(total)}`,
  };
}

export function createSlotPump({
  set,
  now = Date.now,
  minMs = TASKBAR_MIN_MS,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = handle => clearTimeout(handle),
} = {}) {
  let lastAt = -Infinity;
  let lastKey = null;
  let pending = null;
  let timer = null;

  function send(slot, key) {
    lastAt = now();
    lastKey = key;
    return set(slot);
  }

  return {
    push(slot) {
      const key = slot ? JSON.stringify(slot) : 'null';
      if (key === lastKey) return false;
      const wait = minMs - (now() - lastAt);
      if (wait <= 0) {
        if (timer !== null) {
          cancel(timer);
          timer = null;
          pending = null;
        }
        void send(slot, key);
        return true;
      }
      pending = { slot, key };
      if (timer === null) {
        timer = schedule(() => {
          timer = null;
          if (!pending) return;
          const next = pending;
          pending = null;
          void send(next.slot, next.key);
        }, wait);
      }
      return false;
    },
    stop() {
      if (timer !== null) {
        cancel(timer);
        timer = null;
      }
      pending = null;
    },
    get lastKey() {
      return lastKey;
    },
  };
}

export function createMonitor({ collect, setSlot, onSnapshot = () => {}, now = Date.now, config = {} } = {}) {
  let settings = normalizeSettings(config);
  let latest = null;
  let pendingFocus = null;
  const views = new Map();
  const pump = createSlotPump({ set: setSlot, now });

  function pruneViews() {
    const time = now();
    for (const [token, seen] of views) {
      if (time - seen > VIEW_STALE_MS) views.delete(token);
    }
  }

  function viewCount() {
    pruneViews();
    return views.size;
  }

  async function tick({ forceProcesses = false } = {}) {
    const open = viewCount() > 0;
    const data = await collect({
      includeProcesses: forceProcesses || open,
      gpu: settings.gpuEnabled,
      processLimit: 300,
    });
    if (!data) return latest;
    latest = data;
    onSnapshot(data);
    pump.push(slotFor(data, settings.taskbarMode));
    return data;
  }

  return {
    tick,
    snapshot: () => tick({ forceProcesses: true }),
    setView(token, open) {
      if (typeof token !== 'string' || !token) return;
      if (open) views.set(token, now());
      else views.delete(token);
    },
    viewCount,
    configure(next = {}) {
      settings = normalizeSettings({ ...settings, ...next });
      return settings;
    },
    get settings() {
      return { ...settings };
    },
    get latest() {
      return latest;
    },
    setFocus(section) {
      pendingFocus = section;
    },
    takeFocus() {
      const focus = pendingFocus;
      pendingFocus = null;
      return focus;
    },
    stop() {
      pump.stop();
    },
  };
}

async function start() {
  const saved = await atmos.state.get();
  let settings = normalizeSettings(saved);
  const target = `plugin:${atmos.extension.id}`;
  const monitor = createMonitor({
    collect: options => atmos.invoke(target, 'snapshot', options),
    setSlot: slot => atmos.taskbar.set(slot),
    onSnapshot: data => {
      void Promise.resolve(atmos.events.emit('snapshot', data)).catch(() => {});
    },
    config: settings,
  });

  let timer = null;
  function schedulePolling() {
    if (timer !== null) clearInterval(timer);
    timer = atmos.lifecycle.setInterval(() => {
      void monitor.tick().catch(() => {});
    }, settings.pollMs);
  }

  await atmos.expose({
    snapshot: () => monitor.snapshot(),
    takeFocus: () => monitor.takeFocus(),
  });

  const offView = atmos.events.on('view', message => {
    if (message && typeof message.token === 'string') monitor.setView(message.token, message.open === true);
  });
  atmos.lifecycle.onCleanup(offView);

  const offState = atmos.state.onChange(next => {
    const merged = normalizeSettings({ ...settings, ...next });
    const pollChanged = merged.pollMs !== settings.pollMs;
    settings = merged;
    monitor.configure(settings);
    if (pollChanged) schedulePolling();
  });
  atmos.lifecycle.onCleanup(offState);

  const offClick = atmos.taskbar.onClick(() => {
    void atmos.panel.show();
  });
  atmos.lifecycle.onCleanup(offClick);

  atmos.commands.handle('sys', async () => {
    await atmos.panel.show();
    return { done: 'Opened Device Monitor.' };
  });
  atmos.commands.handle('top', async () => {
    monitor.setFocus('processes');
    await atmos.panel.show();
    return { done: 'Opened the process table.' };
  });
  atmos.commands.handle('gpu', async () => {
    monitor.setFocus('gpu');
    await atmos.panel.show();
    const gpu = monitor.latest?.gpu;
    return { done: gpu ? `GPU ${Math.round(gpu.utilPercent)}%, VRAM ${formatGiB(gpu.memUsed)}` : 'No NVIDIA GPU detected.' };
  });

  schedulePolling();
  void monitor.tick().catch(() => {});
}

if (atmos.surface.type === 'boot') {
  void start().catch(error => console.error('[atmos-btop] boot failed:', error));
}
