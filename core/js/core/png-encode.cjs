'use strict';
/**
 * A PNG of RGB pixels (8 bits a channel, no alpha), for the snipping tool's
 * crop (snip.cjs): run on a worker thread (png-encode-worker.cjs), so a 4K
 * or several screens' selection never holds the desktop while it's made.
 * Each row filtered the way that leaves the least to compress (None, Sub,
 * Up or Paeth, by the sum of its bytes: libpng's own heuristic), then
 * deflated; IHDR, IDAT, IEND.
 */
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

/** encodePng(rgb, width, height): the PNG's bytes; `rgb` width × height × 3 bytes, rows top first. */
function encodePng(rgb, width, height, { level = 6 } = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new RangeError('Not a picture’s size');
  const stride = width * 3;
  if (!rgb || rgb.length < stride * height) throw new RangeError('Fewer pixels than the size says');
  const raw = Buffer.allocUnsafe((stride + 1) * height);
  const candidates = FILTERS.map(() => Buffer.allocUnsafe(stride));
  for (let y = 0; y < height; y++) {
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
    raw[y * (stride + 1)] = FILTERS[best];
    candidates[best].copy(raw, y * (stride + 1) + 1, 0, stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 bits, RGB
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level })), chunk('IEND', Buffer.alloc(0))]);
}

/** The crop of a frame ({ width, height, rgb }) as RGB rows of its own: a row's memcpy each. */
function cropRgb(frame, { x, y, width, height }) {
  const out = Buffer.allocUnsafe(width * height * 3);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * frame.width + x) * 3;
    frame.rgb.copy(out, row * width * 3, from, from + width * 3);
  }
  return out;
}

module.exports = { encodePng, cropRgb, crc32 };
