'use strict';
// The WebM Core writes around encoded frames (webm.cjs), read back element
// by element as a player would, and the check made before it's handed on.
const test = require('node:test');
const assert = require('node:assert/strict');
const { webmVideo, isWebm, readVint } = require('./webm.cjs');

const MASTER = new Set([0x1a45dfa3, 0x18538067, 0x114d9b74, 0x4dbb, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0x1f43b675, 0xa0, 0x1c53bb6b, 0xbb, 0xb7]);

/** Elements from `start` to `end`: [{ id, at (its first byte), start (its contents'), size, children | data }]. */
function read(bytes, start = 0, end = bytes.length) {
  const out = [];
  for (let at = start; at < end;) {
    const id = readVint(bytes, at, { marker: true });
    const size = readVint(bytes, at + id.length);
    const contents = at + id.length + size.length;
    assert.ok(contents + size.value <= end, `element ${id.value.toString(16)} inside its parent`);
    const element = { id: id.value, at, start: contents, size: size.value, sizeLength: size.length };
    if (MASTER.has(id.value)) element.children = read(bytes, contents, contents + size.value);
    else element.data = bytes.subarray(contents, contents + size.value);
    out.push(element);
    at = contents + size.value;
  }
  return out;
}
const child = (element, id) => element.children.find(each => each.id === id);
const children = (element, id) => element.children.filter(each => each.id === id);
const uint = element => element.data.reduce((value, byte) => value * 256 + byte, 0);

const frame = (time, key, text = `frame at ${time}`) => ({ time, key, data: Buffer.from(text) });

test('the file: an EBML header of DocType "webm", then one Segment of known size holding SeekHead, Info, Tracks, Clusters and Cues', () => {
  const file = webmVideo({ codec: 'vp9', width: 640, height: 360, duration: 310, frames: [frame(0, true), frame(100, false), frame(140, false), frame(240, false)] });
  const [header, segment, ...rest] = read(file);
  assert.deepEqual(rest, []);
  // Exactly: version 1, IDs of 4 bytes at most, sizes of 8, "webm" version 4 (read as 2).
  assert.equal(file.subarray(0, header.start + header.size).toString('hex'),
    '1a45dfa3' + '9f' + '428681' + '01' + '42f781' + '01' + '42f281' + '04' + '42f381' + '08' + '428284' + Buffer.from('webm').toString('hex') + '428781' + '04' + '428581' + '02');
  assert.equal(segment.id, 0x18538067);
  assert.equal(segment.sizeLength, 8, 'its size in 8 bytes');
  assert.equal(segment.start + segment.size, file.length, 'and it ends where the file does');
  assert.deepEqual(segment.children.map(each => each.id.toString(16)), ['114d9b74', '1549a966', '1654ae6b', '1f43b675', '1c53bb6b']);

  // SeekHead: where Info, Tracks and Cues are, from the Segment's contents.
  const seeks = children(segment.children[0], 0x4dbb).map(seek => [child(seek, 0x53ab).data.toString('hex'), uint(child(seek, 0x53ac)), child(seek, 0x53ac).size]);
  const at = id => segment.children.find(each => each.id === id).at - segment.start;
  assert.deepEqual(seeks, [['1549a966', at(0x1549a966), 8], ['1654ae6b', at(0x1654ae6b), 8], ['1c53bb6b', at(0x1c53bb6b), 8]]);

  // Info: milliseconds, Atmos, how long it lasts.
  const info = segment.children[1];
  assert.equal(uint(child(info, 0x2ad7b1)), 1_000_000);
  assert.equal(child(info, 0x4d80).data.toString(), 'Atmos');
  assert.equal(child(info, 0x5741).data.toString(), 'Atmos');
  assert.equal(child(info, 0x4489).data.readDoubleBE(0), 310);

  // Tracks: one video track, VP9, its size, no lacing.
  const entry = child(segment.children[2], 0xae);
  assert.deepEqual([0xd7, 0x73c5, 0x83, 0x9c].map(id => uint(child(entry, id))), [1, 1, 1, 0]);
  assert.equal(child(entry, 0x86).data.toString(), 'V_VP9');
  const video = child(entry, 0xe0);
  assert.deepEqual([uint(child(video, 0xb0)), uint(child(video, 0xba))], [640, 360]);

  // One cluster: SimpleBlocks (track 1, the time from the cluster's, a key frame marked), then the last frame in a BlockGroup.
  const cluster = segment.children[3];
  assert.equal(uint(child(cluster, 0xe7)), 0);
  const blocks = children(cluster, 0xa3);
  assert.deepEqual(blocks.map(block => [block.data[0], block.data.readInt16BE(1), block.data[3], block.data.subarray(4).toString()]),
    [[0x81, 0, 0x80, 'frame at 0'], [0x81, 100, 0, 'frame at 100'], [0x81, 140, 0, 'frame at 140']]);
  const group = child(cluster, 0xa0);
  const last = child(group, 0xa1).data;
  assert.deepEqual([last[0], last.readInt16BE(1), last[3], last.subarray(4).toString()], [0x81, 240, 0, 'frame at 240']);
  assert.equal(uint(child(group, 0x9b)), 70, 'shown until the end: 310 − 240 ms');
  assert.equal(child(group, 0xfb).data.readIntBE(0, child(group, 0xfb).size), -100, 'a delta frame: it names the frame before');

  // Cues: the cluster's time and place.
  const point = child(segment.children[4], 0xbb);
  assert.equal(uint(child(point, 0xb3)), 0);
  const positions = child(point, 0xb7);
  assert.deepEqual([uint(child(positions, 0xf7)), uint(child(positions, 0xf1))], [1, at(0x1f43b675)]);
  assert.equal(isWebm(file), true);
});

test('a cluster at each key frame, and after 30 s without one; a cue for each that starts with a key frame; VP8 named so', () => {
  const frames = [frame(0, true), frame(1000, false), frame(5000, true), frame(6000, false), frame(36_500, false), frame(40_000, true)];
  const file = webmVideo({ codec: 'vp8', width: 2, height: 2, duration: 40_040, frames });
  const segment = read(file)[1];
  assert.equal(child(child(child(segment, 0x1654ae6b), 0xae), 0x86).data.toString(), 'V_VP8');
  const clusters = children(segment, 0x1f43b675);
  assert.deepEqual(clusters.map(cluster => uint(child(cluster, 0xe7))), [0, 5000, 36_500, 40_000]);
  assert.deepEqual(clusters.map(cluster => cluster.children.filter(each => each.id !== 0xe7).length), [2, 2, 1, 1]);
  // The last frame is a key frame: its group names no other.
  const group = child(clusters[3], 0xa0);
  assert.equal(child(group, 0xfb), undefined);
  assert.equal(uint(child(group, 0x9b)), 40);
  const cues = children(child(segment, 0x1c53bb6b), 0xbb).map(point => [uint(child(point, 0xb3)), uint(child(child(point, 0xb7), 0xf1))]);
  assert.deepEqual(cues, [0, 1, 3].map(index => [uint(child(clusters[index], 0xe7)), clusters[index].at - segment.start]));
});

test('sizes take the bytes they need: 127 and more in two (all ones in one is "unknown")', () => {
  const file = webmVideo({ codec: 'vp9', width: 2, height: 2, duration: 2, frames: [{ time: 0, key: true, data: Buffer.alloc(122, 7) }, { time: 1, key: false, data: Buffer.alloc(200, 9) }] });
  const cluster = child(read(file)[1], 0x1f43b675);
  const [block] = children(cluster, 0xa3);
  assert.deepEqual([block.size, block.sizeLength], [126, 1]);
  const group = child(cluster, 0xa0);
  assert.deepEqual([child(group, 0xa1).size, child(group, 0xa1).sizeLength], [204, 2]);
  const exactly127 = webmVideo({ codec: 'vp9', width: 2, height: 2, duration: 1, frames: [{ time: 0, key: true, data: Buffer.alloc(123) }] });
  const lone = child(child(child(read(exactly127)[1], 0x1f43b675), 0xa0), 0xa1);
  assert.deepEqual([lone.size, lone.sizeLength], [127, 2]);
});

test('frames that aren\'t a video are refused', () => {
  const ok = { codec: 'vp9', width: 4, height: 4, duration: 100, frames: [frame(0, true), frame(50, false)] };
  assert.ok(webmVideo(ok).length);
  assert.throws(() => webmVideo({ ...ok, codec: 'h264' }), /VP8 or VP9/);
  assert.throws(() => webmVideo({ ...ok, width: 0 }), /no size/);
  assert.throws(() => webmVideo({ ...ok, frames: [] }), /first frame/);
  assert.throws(() => webmVideo({ ...ok, frames: [frame(0, false), frame(50, true)] }), /first frame must be a key frame/);
  assert.throws(() => webmVideo({ ...ok, frames: [frame(10, true), frame(50, false)] }), /at 0/);
  assert.throws(() => webmVideo({ ...ok, frames: [frame(0, true), frame(50, false), frame(50, false)] }), /out of order/);
  assert.throws(() => webmVideo({ ...ok, frames: [frame(0, true), { time: 50, key: false, data: Buffer.alloc(0) }] }), /empty/);
  assert.throws(() => webmVideo({ ...ok, duration: 50 }), /no time to be shown/);
});

test('isWebm: a whole WebM as Core writes it, and nothing else', () => {
  const file = webmVideo({ codec: 'vp9', width: 4, height: 4, duration: 100, frames: [frame(0, true), frame(50, false)] });
  assert.equal(isWebm(file), true);
  assert.equal(isWebm(file.subarray(0, file.length - 1)), false, 'cut short');
  assert.equal(isWebm(Buffer.concat([file, Buffer.from([0])])), false, 'something after it');
  const matroska = Buffer.from(file);
  matroska.write('mkvx', matroska.indexOf('webm'), 'latin1');
  assert.equal(isWebm(matroska), false, 'another DocType');
  assert.equal(isWebm(Buffer.from('GIF89a and then some bytes')), false);
  assert.equal(isWebm(file.toString('latin1')), false, 'not bytes');
  // A Segment of unknown size (all ones) isn't Core's.
  const unknown = Buffer.from(file);
  const segment = read(file)[0].start + read(file)[0].size + 4;
  unknown.fill(0xff, segment + 1, segment + 8);
  unknown[segment] = 0x01;
  assert.equal(isWebm(unknown), false);
});
