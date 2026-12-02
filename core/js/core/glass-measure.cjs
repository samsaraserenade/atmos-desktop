'use strict';
/**
 * Glass windows, measured (atmos-control measure-glass):
 * six see-through windows (Hyprland blurs and rounds them as panel windows,
 * by their titles) moved over the wallpaper by Hyprland for half a minute,
 * as if dragged, while each counts its frames (requestAnimationFrame, which
 * runs as often as the compositor shows them), and the GPU's use and power
 * are read (nvidia-smi), with a baseline before. The pointer and keyboard
 * are never touched. Only when you run it.
 *
 * The report: `reportFile` (JSON), and a summary for a toast. main.js gives
 * it Electron's BrowserWindow, a way to run programs, hypr.cjs's Lua and
 * the window model's list.
 */
const fs = require('fs');
const path = require('path');
const { HYPRCTL } = require('./hypr.cjs');

const TITLE = 'Atmos Glass Test';
const TEST_TITLE = new RegExp(`^${TITLE} \\d+$`);
const TEST_PAGE = `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><style>
html,body{margin:0;height:100%;background:transparent;font:500 14px system-ui,sans-serif;color:#fff}
body{box-sizing:border-box;background:rgba(22,22,24,.62);border:1px solid rgba(255,255,255,.12);border-radius:10px;display:grid;place-items:center}
</style><body><div>Glass test</div><script>window.__frames=[];let last=performance.now();function tick(now){window.__frames.push(now-last);last=now;requestAnimationFrame(tick)}requestAnimationFrame(tick)</script>`;

/** Frame intervals (ms) as rates: { frames, fps, low1 (the slowest 1%, as a rate), over17 and over34 (% of frames later than that) }. */
function frameStats(intervals) {
  const list = (Array.isArray(intervals) ? intervals : []).filter(value => value > 0 && value < 1000);
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a - b);
  const mean = list.reduce((sum, value) => sum + value, 0) / list.length;
  const p99 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
  return {
    frames: list.length, fps: +(1000 / mean).toFixed(1), low1: +(1000 / p99).toFixed(1),
    over17: +(100 * list.filter(value => value > 17.5).length / list.length).toFixed(1),
    over34: +(100 * list.filter(value => value > 34).length / list.length).toFixed(1),
  };
}
/** nvidia-smi's one line: "use, power, clock". */
function readGpu(text) {
  const parts = String(text || '').split(',').map(part => part.trim());
  if (!/^\d/.test(parts[0] || '')) return null;
  const [use, power, clock] = parts.map(part => (/^\d/.test(part) ? Number(part) : null));
  return Number.isFinite(use) ? { use, power, clock } : null;
}
const average = (list, key) => (list.length ? +(list.reduce((sum, item) => sum + (item[key] || 0), 0) / list.length).toFixed(1) : null);
/** Whether glass holds 60 fps: about 60 on average, the slowest 1% not under 55. */
const holds60 = all => !!all && all.fps >= 59 && all.low1 >= 55;

/**
 * `hyprEval(lua)` runs the moves (every 16 ms for the whole measure): on
 * Hyprland's request socket, given; a hyprctl process each time, not (1,800
 * of them in 30 s, skewing what's measured).
 */
function createGlassMeasure({ BrowserWindow, run, lua, windows, reportFile, log = () => {}, count = 6, hyprEval = text => run(HYPRCTL, ['eval', text]) }) {
  let measuring = false;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const gpu = async () => readGpu((await run('/usr/bin/nvidia-smi', ['--query-gpu=utilization.gpu,power.draw,clocks.gr', '--format=csv,noheader,nounits']).catch(() => null))?.stdout);

  async function measure({ screen, seconds = 30, baseline = 8, blur = null }) {
    if (measuring || !screen) return null;
    measuring = true;
    const opened = [];
    const report = { at: new Date().toISOString(), windows: count, seconds, blur, screen, gpu: {}, frames: {} };
    try {
      const monitors = await run(HYPRCTL, ['monitors', '-j']).catch(() => null);
      try { report.refreshRate = JSON.parse(monitors.stdout)[0]?.refreshRate ?? null; } catch { report.refreshRate = null; }
      const before = [];
      for (const at = Date.now(); Date.now() - at < baseline * 1000;) { const sample = await gpu(); if (sample) before.push(sample); await sleep(500); }
      report.gpu.before = { use: average(before, 'use'), power: average(before, 'power'), clock: average(before, 'clock') };
      const width = 900, height = 560;
      for (let i = 0; i < count; i++) {
        const win = new BrowserWindow({
          title: `${TITLE} ${i + 1}`, width, height, frame: false, transparent: true, backgroundColor: '#00000000', show: true, focusable: false,
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
        });
        win.on('page-title-updated', event => event.preventDefault());
        void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(TEST_PAGE)}`);
        opened.push(win);
      }
      // Hyprland's names for them, once mapped.
      let addresses = [];
      for (let i = 0; i < 50 && addresses.length < count; i++) {
        await sleep(200);
        addresses = windows().filter(window => window.kind === 'atmos' && TEST_TITLE.test(window.title)).map(window => window.address);
      }
      for (const win of opened) await win.webContents.executeJavaScript('window.__frames.length = 0').catch(() => {});
      const during = [];
      const start = Date.now();
      const sampling = (async () => { while (Date.now() - start < seconds * 1000) { const sample = await gpu(); if (sample) during.push(sample); await sleep(500); } })();
      // Moved by Hyprland along their own paths, about every 16 ms.
      while (Date.now() - start < seconds * 1000) {
        const t = (Date.now() - start) / 1000;
        const lines = addresses.map((address, i) => lua.placeWindow(address, {
          x: Math.max(0, Math.round((screen.width - width) * (0.5 + 0.45 * Math.sin(t * 0.9 + i * 1.1)))),
          y: Math.max(0, Math.round((screen.height - height - 54) * (0.5 + 0.45 * Math.sin(t * 0.7 + i * 0.8)))),
        }));
        if (lines.length) await Promise.resolve().then(() => hyprEval(lines.join('; '))).catch(() => null);
        await sleep(16);
      }
      await sampling;
      report.gpu.during = { use: average(during, 'use'), power: average(during, 'power'), clock: average(during, 'clock') };
      const all = [];
      for (const [i, win] of opened.entries()) {
        const frames = await win.webContents.executeJavaScript('window.__frames.slice()').catch(() => []);
        all.push(...frames);
        report.frames[`window ${i + 1}`] = frameStats(frames);
      }
      report.frames.all = frameStats(all);
      report.holds60 = holds60(report.frames.all);
    } catch (error) {
      report.error = error.message;
    } finally {
      for (const win of opened) if (!win.isDestroyed()) win.destroy();
      measuring = false;
    }
    try { fs.mkdirSync(path.dirname(reportFile), { recursive: true }); fs.writeFileSync(reportFile, JSON.stringify(report, null, 2)); } catch { /* the toast still says */ }
    log(`[glass] measured: ${JSON.stringify(report)}`);
    return report;
  }

  /** A toast's words for a report. */
  function summary(report) {
    const all = report.frames?.all;
    const detail = all
      ? `${report.windows} glass windows moving: ${all.fps} fps (1% low ${all.low1}), ${all.over17}% of frames late; GPU ${report.gpu.before?.use ?? '?'}% → ${report.gpu.during?.use ?? '?'}%, ${report.gpu.before?.power ?? '?'} → ${report.gpu.during?.power ?? '?'} W. ~/.local/state/atmos/glass-measure.json`
      : `Not measured: ${report.error || 'no frames'}`;
    return { title: report.holds60 ? 'Glass windows hold 60 fps' : 'Glass windows measured', detail };
  }

  return { measure, summary };
}

module.exports = { createGlassMeasure, frameStats, readGpu, holds60 };
