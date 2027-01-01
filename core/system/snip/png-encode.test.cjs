'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { encodePng, encodePngOnWorkers, cropRgb } = require('./png-encode.cjs');
const { crc32 } = require('node:zlib');

/** A PNG's chunks read back, CRCs checked; its rows unfiltered: { width, height, rgb }. */
function decode(png) {
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const type = png.subarray(at + 4, at + 8).toString('latin1');
    const data = png.subarray(at + 8, at + 8 + length);
    assert.equal(png.readUInt32BE(at + 8 + length), crc32(png.subarray(at + 4, at + 8 + length)), `${type}'s CRC`);
    chunks.push({ type, data });
    at += 12 + length;
  }
  assert.deepEqual(chunks.map(c => c.type), ['IHDR', 'IDAT', 'IEND']);
  const width = chunks[0].data.readUInt32BE(0), height = chunks[0].data.readUInt32BE(4);
  assert.deepEqual([chunks[0].data[8], chunks[0].data[9]], [8, 2], '8-bit RGB');
  const raw = zlib.inflateSync(chunks[1].data);
  const stride = width * 3;
  const rgb = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const v = raw[y * (stride + 1) + 1 + i];
      const a = i >= 3 ? rgb[y * stride + i - 3] : 0, b = y ? rgb[(y - 1) * stride + i] : 0, c = i >= 3 && y ? rgb[(y - 1) * stride + i - 3] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : NaN;
      rgb[y * stride + i] = (v + pred) & 0xff;
    }
  }
  return { width, height, rgb };
}

const picture = (width, height) => {
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 7 + (i % 11) * 13 + Math.floor(i / 97)) & 0xff;
  return { width, height, rgb };
};

test('a PNG of RGB pixels: read back exactly, every row\'s filter one of PNG\'s', () => {
  for (const [w, h] of [[1, 1], [3, 2], [64, 48], [257, 5]]) {
    const { rgb } = picture(w, h);
    const back = decode(encodePng(rgb, w, h));
    assert.deepEqual([back.width, back.height], [w, h]);
    assert.ok(back.rgb.equals(rgb), `${w}×${h}`);
  }
  assert.throws(() => encodePng(Buffer.alloc(5), 2, 2), RangeError);
  assert.throws(() => encodePng(Buffer.alloc(12), 0, 2), RangeError);
});

test('a crop is the frame\'s pixels in that rectangle', () => {
  const frame = picture(10, 8);
  const crop = cropRgb(frame, { x: 2, y: 3, width: 4, height: 2 });
  for (let row = 0; row < 2; row++) {
    assert.ok(crop.subarray(row * 12, row * 12 + 12).equals(frame.rgb.subarray(((3 + row) * 10 + 2) * 3, ((3 + row) * 10 + 6) * 3)));
  }
});

test('in bands: the same picture, whatever the number', () => {
  const { rgb } = picture(97, 61);
  for (const bands of [1, 2, 3, 8, 61, 200]) assert.ok(decode(encodePng(rgb, 97, 61, { bands })).rgb.equals(rgb), `${bands} bands`);
});

test('on worker threads: a picture big enough for several, read back exactly', async () => {
  const frame = picture(1400, 1000);
  const crop = cropRgb(frame, { x: 0, y: 0, width: 1400, height: 1000 });
  assert.ok(decode(await encodePngOnWorkers(crop, 1400, 1000)).rgb.equals(frame.rgb));
  const small = cropRgb(frame, { x: 5, y: 5, width: 40, height: 30 });
  assert.ok(decode(await encodePngOnWorkers(small, 40, 30)).rgb.equals(small));
  await assert.rejects(encodePngOnWorkers(small, 0, 30), RangeError);
});
