'use strict';
/**
 * A PNG of RGB pixels (8 bits a channel, no alpha), for the snipping tool's
 * crop (snip.cjs). A whole 4K screen took over a second on one thread, and
 * the picture is only on the clipboard once it's made, so the rows are cut
 * into bands, each on a worker thread of its own (png-encode-worker.cjs),
 * joined into the one stream a PNG holds (as pigz does: every band but the
 * last ends on a whole byte, its checksums combined). Each row is filtered
 * the way that leaves the least to compress (None, Sub, Up or Paeth, by the
 * sum of its bytes: libpng's own heuristic), then deflated.
 */
const path = require('path');
const zlib = require('zlib');

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
let table = null;
function crc32(bytes) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(bytes) >>> 0;
  table ??= Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

const paeth = (a, b, c) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};
const FILTERS = Object.freeze([0, 1, 2, 4]); // the type byte of None, Sub, Up and Paeth

const LEVEL = 4; // 6 took four times as long for a picture 6% smaller (23 Dec, two 4K screens)
const BAND_BYTES = 1024 * 1024; // less than this isn't worth a thread
const MOST_BANDS = 8;

function checked(rgb, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new RangeError('Not a picture’s size');
  if (!rgb || rgb.length < width * 3 * height) throw new RangeError('Fewer pixels than the size says');
}

function adler32(bytes) {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length;) {
    for (const end = Math.min(i + 3800, bytes.length); i < end; i++) { a += bytes[i]; b += a; }
    a %= 65521; b %= 65521;
  }
  return { a, b, length: bytes.length };
}
/** The checksum of one run of bytes followed by another, from each one's own. */
function adlerJoin(first, next) {
  const length = next.length % 65521;
  return {
    a: (first.a + next.a + 65520) % 65521,
    b: (first.b + next.b + length * ((first.a + 65520) % 65521)) % 65521,
    length: first.length + next.length,
  };
}

/** Rows `from` to `to` of the picture, filtered and deflated, and their checksum: { data, adler }. */
function encodeBand(rgb, width, height, from, to) {
  const stride = width * 3;
  const raw = Buffer.allocUnsafe((stride + 1) * (to - from));
  const candidates = FILTERS.map(() => Buffer.allocUnsafe(stride));
  for (let y = from; y < to; y++) {
    const row = y * stride;
    const up = y > 0 ? row - stride : -1;
    let best = 0, bestSum = Infinity;
    for (let f = 0; f < 4; f++) {
      const out = candidates[f];
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const x = rgb[row + i];
        const a = i >= 3 ? rgb[row + i - 3] : 0;
        const b = up >= 0 ? rgb[up + i] : 0;
        const c = i >= 3 && up >= 0 ? rgb[up + i - 3] : 0;
        const value = (f === 0 ? x : f === 1 ? x - a : f === 2 ? x - b : x - paeth(a, b, c)) & 0xff;
        out[i] = value;
        sum += value < 128 ? value : 256 - value;
        if (sum >= bestSum) break;
      }
      if (sum < bestSum) { bestSum = sum; best = f; }
    }
    const at = (y - from) * (stride + 1);
    raw[at] = FILTERS[best];
    candidates[best].copy(raw, at + 1, 0, stride);
  }
  const data = zlib.deflateRawSync(raw, { level: LEVEL, finishFlush: to === height ? zlib.constants.Z_FINISH : zlib.constants.Z_SYNC_FLUSH });
  return { data, adler: adler32(raw) };
}

/** The bands, in order, as the PNG's bytes. */
function joinBands(bands, width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 bits, RGB
  const sum = bands.map(band => band.adler).reduce(adlerJoin);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(sum.b * 65536 + sum.a, 0);
  const stream = Buffer.concat([Buffer.from([0x78, 0x5e]), ...bands.map(band => band.data), tail]);
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', stream), chunk('IEND', Buffer.alloc(0))]);
}

/** Where each band starts and ends: `count` of them, or as many as the picture is worth. */
function bandsOf(width, height, count = Math.min(MOST_BANDS, require('os').availableParallelism(), Math.ceil(width * height * 3 / BAND_BYTES))) {
  const bands = Math.max(1, Math.min(height, count));
  return Array.from({ length: bands }, (_, n) => [Math.floor(height * n / bands), Math.floor(height * (n + 1) / bands)]);
}

/** encodePng(rgb, width, height): the PNG's bytes, made here; `rgb` width × height × 3 bytes, rows top first. */
function encodePng(rgb, width, height, { bands = 1 } = {}) {
  checked(rgb, width, height);
  return joinBands(bandsOf(width, height, bands).map(([from, to]) => encodeBand(rgb, width, height, from, to)), width, height);
}

/** The same on worker threads, one a band, all reading the one copy of the pixels (cropRgb's `shared`). */
async function encodePngOnWorkers(rgb, width, height) {
  checked(rgb, width, height);
  const { Worker } = require('worker_threads');
  const workers = [];
  const band = ([from, to]) => new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'png-encode-worker.cjs'), { workerData: { rgb, width, height, from, to } });
    workers.push(worker);
    worker.once('message', answer => {
      if (answer?.ok) resolve({ data: Buffer.from(answer.data.buffer), adler: answer.adler });
      else reject(new Error(String(answer?.error)));
    });
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error(`the encoder ended (${code})`))); // after its answer: nothing
  });
  try { return joinBands(await Promise.all(bandsOf(width, height).map(band)), width, height); }
  finally { for (const worker of workers) void worker.terminate(); }
}

/** The crop of a frame ({ width, height, rgb }) as RGB rows of its own: a row's memcpy each; in memory the workers read too. */
function cropRgb(frame, { x, y, width, height }) {
  const out = Buffer.from(new SharedArrayBuffer(width * height * 3));
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * frame.width + x) * 3;
    frame.rgb.copy(out, row * width * 3, from, from + width * 3);
  }
  return out;
}

module.exports = { encodePng, encodePngOnWorkers, encodeBand, cropRgb, crc32 };
