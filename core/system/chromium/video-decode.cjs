'use strict';
/**
 * How Atmos decodes video, said in the session's log once it's running: the
 * VA-API driver its GPU process loaded (atmos-run asks for NVIDIA's when
 * nvidia-vaapi-driver is installed), or none (software). Read from the GPU
 * process's own memory map, so it's what happened, not what was asked
 * (chrome://gpu's "Video Decode" line says "Hardware accelerated" either
 * way). And each time the GPU process ends unexpectedly, why.
 */

/** Which VA-API driver a process's /proc/<pid>/maps text shows loaded, or null. */
const DRIVERS = Object.freeze([
  ['nvidia_drv_video.so', 'NVIDIA (nvidia-vaapi-driver)'],
  ['radeonsi_drv_video.so', 'AMD (Mesa radeonsi)'],
  ['iHD_drv_video.so', 'Intel (iHD)'],
  ['i965_drv_video.so', 'Intel (i965)'],
]);
function vaDriverIn(maps) {
  if (typeof maps !== 'string') return null;
  for (const [file, name] of DRIVERS) if (maps.includes(`/${file}`)) return name;
  return null;
}

/** The log line for the GPU process (its maps text, or null when unreadable). */
function videoDecodeLine(maps, env = process.env) {
  if (maps === null) return '[gpu] video decoding: unknown (the GPU process couldn\'t be read)';
  const driver = vaDriverIn(maps);
  if (!driver) return '[gpu] video decoding: software (no VA-API driver in the GPU process)';
  const asked = env.LIBVA_DRIVER_NAME ? `, LIBVA_DRIVER_NAME=${String(env.LIBVA_DRIVER_NAME).replace(/[^\w.-]/g, '').slice(0, 32)}` : '';
  return `[gpu] video decoding: hardware, ${driver}${asked}`;
}

/** Log it a moment after start, and each unexpected end of the GPU process. */
function watchVideoDecode({ app, readFile, log = console.log, setTimer = setTimeout, delayMs = 8000 }) {
  setTimer(() => {
    const gpu = app.getAppMetrics().find(metric => metric.type === 'GPU');
    let maps = null;
    if (gpu) { try { maps = readFile(`/proc/${gpu.pid}/maps`); } catch { maps = null; } }
    log(videoDecodeLine(maps));
  }, delayMs);
  app.on('child-process-gone', (_event, details) => {
    if (details?.type === 'GPU' && details.reason !== 'clean-exit') log(`[gpu] the GPU process ended: ${details.reason}, exit ${details.exitCode} (Chromium starts another)`);
  });
}

module.exports = { vaDriverIn, videoDecodeLine, watchVideoDecode };
