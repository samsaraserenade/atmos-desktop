'use strict';
/**
 * Where a snip's time goes (Super+Shift+S felt slow, 9 October): each step
 * of one (snip.cjs's marks, the overlays Hyprland maps: openlayer and
 * closelayer on its event socket), in milliseconds from when Atmos heard the
 * key, and the GPU meanwhile (nvidia-smi every 50 ms, from the key until a
 * second after the snip ends: its baseline, peak, and how long it stayed
 * high). One line each in the session's log; atmos-control logs the key's
 * own time just before, so the two can be set side by side.
 */
const HIGH_ABOVE = 20; // GPU % over the baseline that counts as "high"
const TAIL_MS = 1000;

function createSnipTimeline({ now = () => performance.now(), epoch = () => Date.now(), log = console.log, spawn = null, gpuTool = null, setTimer = setTimeout }) {
  let run = null; // { mode, t0, epoch0, marks: [[label, ms]], samples: [{ ms, use, clock, watts }], sampler, ended }

  function sample(text) {
    for (const line of String(text).split('\n')) {
      if (!line.trim()) continue;
      const [use, clock, watts] = line.split(',').map(part => Number(String(part).trim()));
      if (Number.isFinite(use) && run) run.samples.push({ ms: Math.round(now() - run.t0), use, clock, watts });
    }
  }

  function gpuLine(samples) {
    if (!samples.length) return 'GPU: not read';
    const baseline = samples[0];
    const peak = samples.reduce((best, item) => (item.use > best.use ? item : best), baseline);
    const high = samples.filter(item => item.use >= baseline.use + HIGH_ABOVE);
    const span = high.length ? `${high[0].ms}–${high[high.length - 1].ms} ms (${high[high.length - 1].ms - high[0].ms} ms)` : 'never';
    const watts = Math.max(...samples.map(item => item.watts).filter(Number.isFinite));
    return `GPU: ${baseline.use}% at ${baseline.clock} MHz before; peak ${peak.use}% at ${peak.ms} ms (${peak.clock} MHz, up to ${Number.isFinite(watts) ? watts.toFixed(1) : '?'} W); ${HIGH_ABOVE}+ points above from ${span}; ${samples.length} samples`;
  }

  function finish() {
    const done = run;
    run = null;
    try { done.sampler?.kill(); } catch { /* gone */ }
    const steps = done.marks.map(([label, ms]) => `${label} ${ms}`).join(' · ');
    log(`[snip] timeline (${done.mode}, heard at ${done.epoch0} ms): ${steps}`);
    log(`[snip] ${gpuLine(done.samples)}`);
  }

  return {
    /** A snip begins (Atmos heard the key). */
    begin(mode) {
      if (run) finish();
      run = { mode: String(mode), t0: now(), epoch0: epoch(), marks: [['heard', 0]], samples: [], sampler: null, ended: false };
      if (spawn && gpuTool) {
        try {
          const child = spawn(gpuTool, ['--query-gpu=utilization.gpu,clocks.gr,power.draw', '--format=csv,noheader,nounits', '-lms', '50'], { stdio: ['ignore', 'pipe', 'ignore'] });
          child.stdout.setEncoding('utf8').on('data', sample);
          child.on('error', () => {});
          run.sampler = child;
        } catch { /* no GPU reading */ }
      }
    },
    /** A step done. */
    mark(label) { if (run) run.marks.push([String(label).slice(0, 60), Math.round(now() - run.t0)]); },
    /** Hyprland mapped or unmapped a layer surface (slurp's, hyprpicker's). */
    layer(event) { if (run && event?.namespace) run.marks.push([`${event.type} ${event.namespace}`, Math.round(now() - run.t0)]); },
    /** The snip is over (saved, cancelled or failed): logged a second later, with the GPU's tail. */
    end(outcome) {
      if (!run || run.ended) return;
      run.ended = true;
      run.marks.push([`end: ${String(outcome).slice(0, 40)}`, Math.round(now() - run.t0)]);
      const mine = run;
      setTimer(() => { if (run === mine) finish(); }, TAIL_MS);
    },
  };
}

module.exports = { createSnipTimeline, HIGH_ABOVE };
