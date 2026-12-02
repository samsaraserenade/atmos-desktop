'use strict';
// png-encode.cjs on a worker thread: { rgb, width, height } in (the crop, its buffer moved here), the PNG's bytes back (moved).
const { parentPort, workerData } = require('worker_threads');
const { encodePng } = require('./png-encode.cjs');

try {
  const png = encodePng(Buffer.from(workerData.rgb), workerData.width, workerData.height);
  const out = new Uint8Array(png.buffer, png.byteOffset, png.byteLength).slice();
  parentPort.postMessage({ ok: true, png: out }, [out.buffer]);
} catch (error) {
  parentPort.postMessage({ ok: false, error: String(error?.message || error) });
}
