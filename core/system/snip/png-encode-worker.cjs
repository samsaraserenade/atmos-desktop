'use strict';
// One band of png-encode.cjs's picture on a worker thread: { rgb (shared), width, height, from, to } in, its bytes and checksum back.
const { parentPort, workerData } = require('worker_threads');
const { encodeBand } = require('./png-encode.cjs');

try {
  const { rgb, width, height, from, to } = workerData;
  const band = encodeBand(rgb, width, height, from, to);
  const data = new Uint8Array(band.data);
  parentPort.postMessage({ ok: true, data, adler: band.adler }, [data.buffer]);
} catch (error) {
  parentPort.postMessage({ ok: false, error: String(error?.message || error) });
}
