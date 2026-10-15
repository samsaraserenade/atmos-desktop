'use strict';
/**
 * A WebM file of one video track, written by Core around frames Chromium's
 * own encoder made (VideoEncoder, VP8 or VP9): Set as Wallpaper on a page's
 * animation (web-host.cjs wallpaperVideo). Nothing else: no audio, no
 * lacing, no tags. Matroska's EBML, as a player reads it:
 *
 *   EBML header   DocType "webm"
 *   Segment       its size known (8 bytes)
 *     SeekHead    where Info, Tracks and Cues are (8-byte positions)
 *     Info        milliseconds (TimecodeScale 1,000,000 ns); its Duration
 *     Tracks      track 1: V_VP8 or V_VP9, its width and height
 *     Cluster…    one at each key frame (and every 30 s at most: a block's
 *                 time is 16 bits from its cluster's); frames as
 *                 SimpleBlocks, the last as a BlockGroup with its
 *                 BlockDuration, so it's shown as long as the others
 *     Cues        each cluster's time and place, for seeking (a loop back
 *                 to the start is a seek)
 *
 * Times are whole milliseconds: a GIF's are hundredths of a second, and
 * an animated WebP's and an APNG's milliseconds at best.
 */

const CODECS = Object.freeze({ vp8: 'V_VP8', vp9: 'V_VP9' });
const TIME_SCALE_NS = 1_000_000;
const CLUSTER_MAX_MS = 30_000;
const EBML_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const ID = Object.freeze({
  EBMLVersion: 0x4286, EBMLReadVersion: 0x42f7, EBMLMaxIDLength: 0x42f2, EBMLMaxSizeLength: 0x42f3,
  DocType: 0x4282, DocTypeVersion: 0x4287, DocTypeReadVersion: 0x4285,
  SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
  Info: 0x1549a966, TimecodeScale: 0x2ad7b1, MuxingApp: 0x4d80, WritingApp: 0x5741, Duration: 0x4489,
  Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackUID: 0x73c5, TrackType: 0x83, FlagLacing: 0x9c,
  CodecID: 0x86, Video: 0xe0, PixelWidth: 0xb0, PixelHeight: 0xba,
  Cluster: 0x1f43b675, Timecode: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockDuration: 0x9b, ReferenceBlock: 0xfb,
  Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPositions: 0xb7, CueTrack: 0xf7, CueClusterPosition: 0xf1,
});

/** An element's ID as its bytes (IDs carry their own length marker). */
function idBytes(id) {
  const length = id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1;
  const out = Buffer.alloc(length);
  out.writeUIntBE(id, 0, length);
  return out;
}

/** A size as EBML's variable-length integer: the fewest bytes, or `width` of them. */
function sizeBytes(size, width = 0) {
  let length = width || 1;
  // All ones is "unknown size": never written.
  while (!width && size >= 2 ** (7 * length) - 1) length += 1;
  if (length > 8 || size >= 2 ** (7 * length) - 1) throw new RangeError('webm: an element too large');
  const out = Buffer.alloc(length);
  let value = BigInt(size) | (1n << BigInt(7 * length));
  for (let at = length - 1; at >= 0; at -= 1) { out[at] = Number(value & 0xffn); value >>= 8n; }
  return out;
}

/** An unsigned integer's bytes, big-endian: the fewest (at least one), or `width` of them. */
function uintBytes(value, width = 0) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('webm: not an unsigned integer');
  let length = width || 1;
  while (!width && length < 8 && value >= 2 ** (8 * length)) length += 1;
  const out = Buffer.alloc(length);
  let rest = BigInt(value);
  for (let at = length - 1; at >= 0; at -= 1) { out[at] = Number(rest & 0xffn); rest >>= 8n; }
  return out;
}

/** A signed integer's bytes (two's complement), in as few as hold it. */
function intBytes(value) {
  let length = 1;
  while (length < 8 && (value < -(2 ** (8 * length - 1)) || value >= 2 ** (8 * length - 1))) length += 1;
  const out = Buffer.alloc(length);
  out.writeIntBE(value, 0, Math.min(length, 6));
  return out;
}

/** An element: its ID, its size, then its parts (Buffers, or arrays of them). */
function element(id, parts, sizeWidth = 0) {
  const flat = [].concat(parts).flat(Infinity);
  const size = flat.reduce((sum, part) => sum + part.length, 0);
  return [idBytes(id), sizeBytes(size, sizeWidth), ...flat];
}
const length = parts => [].concat(parts).flat(Infinity).reduce((sum, part) => sum + part.length, 0);
const uint = (id, value, width = 0) => element(id, uintBytes(value, width));
const text = (id, value) => element(id, Buffer.from(value, 'latin1'));
function float(id, value) {
  const out = Buffer.alloc(8);
  out.writeDoubleBE(value);
  return element(id, out);
}

/** A block's head: track 1, its time from the cluster's, its flags. */
function blockHead(relative, flags) {
  const out = Buffer.alloc(4);
  out[0] = 0x81;
  out.writeInt16BE(relative, 1);
  out[3] = flags;
  return out;
}

/**
 * The WebM file, as a Buffer, of `frames` ([{ time, key, data }]: each
 * frame's start in whole milliseconds, ascending from 0, whether it's a key
 * frame (the first must be), its encoded bytes) lasting `duration`
 * milliseconds in all (the last frame shown until then), `codec` 'vp8' or
 * 'vp9', `width` × `height` pixels. Throws on frames that aren't so.
 */
function webmVideo({ codec, width, height, frames, duration }) {
  const codecId = CODECS[codec];
  if (!codecId) throw new TypeError('webm: VP8 or VP9 only');
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw new RangeError('webm: no size');
  if (!Array.isArray(frames) || !frames.length || !frames[0].key || frames[0].time !== 0) throw new RangeError('webm: the first frame must be a key frame at 0');
  for (let index = 0; index < frames.length; index += 1) {
    const { time, data } = frames[index];
    if (!Number.isSafeInteger(time) || (index && time <= frames[index - 1].time) || !Buffer.isBuffer(data) || !data.length) throw new RangeError('webm: frames out of order, or empty');
  }
  const last = frames.at(-1);
  if (!Number.isSafeInteger(duration) || duration <= last.time) throw new RangeError('webm: the last frame has no time to be shown');

  // Clusters, each with where it starts (from its first frame).
  const clusters = [];
  let cluster = null;
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    if (!cluster || frame.key || frame.time - cluster.time > CLUSTER_MAX_MS) {
      cluster = { time: frame.time, key: frame.key, blocks: [] };
      clusters.push(cluster);
    }
    const relative = frame.time - cluster.time;
    if (index < frames.length - 1) {
      cluster.blocks.push(element(ID.SimpleBlock, [blockHead(relative, frame.key ? 0x80 : 0), frame.data]));
    } else {
      // The last: how long it's shown. A delta frame names the one before
      // (a block in a group is a key frame unless it references another).
      const group = [element(ID.Block, [blockHead(relative, 0), frame.data]), uint(ID.BlockDuration, duration - frame.time)];
      if (!frame.key) group.push(element(ID.ReferenceBlock, intBytes(frames[index - 1].time - frame.time)));
      cluster.blocks.push(element(ID.BlockGroup, group));
    }
  }
  const clusterParts = clusters.map(each => element(ID.Cluster, [uint(ID.Timecode, each.time), each.blocks]));

  const info = element(ID.Info, [
    uint(ID.TimecodeScale, TIME_SCALE_NS), text(ID.MuxingApp, 'Atmos'), text(ID.WritingApp, 'Atmos'), float(ID.Duration, duration),
  ]);
  const tracks = element(ID.Tracks, element(ID.TrackEntry, [
    uint(ID.TrackNumber, 1), uint(ID.TrackUID, 1), uint(ID.TrackType, 1), uint(ID.FlagLacing, 0), text(ID.CodecID, codecId),
    element(ID.Video, [uint(ID.PixelWidth, width), uint(ID.PixelHeight, height)]),
  ]));
  // Places are from the start of the Segment's contents; the SeekHead's
  // own size doesn't depend on them (positions are 8 bytes each).
  const seekHead = positions => element(ID.SeekHead, [ID.Info, ID.Tracks, ID.Cues].map((id, at) => element(ID.Seek, [
    element(ID.SeekID, idBytes(id)), uint(ID.SeekPosition, positions[at], 8),
  ])));
  const seekLength = length(seekHead([0, 0, 0]));
  const infoAt = seekLength;
  const tracksAt = infoAt + length(info);
  let at = tracksAt + length(tracks);
  const cuePoints = [];
  clusters.forEach((each, index) => {
    if (each.key) {
      cuePoints.push(element(ID.CuePoint, [uint(ID.CueTime, each.time), element(ID.CueTrackPositions, [uint(ID.CueTrack, 1), uint(ID.CueClusterPosition, at)])]));
    }
    at += length(clusterParts[index]);
  });
  const cues = element(ID.Cues, cuePoints);
  const contents = [seekHead([infoAt, tracksAt, at]), info, tracks, clusterParts, cues];

  const header = element(EBML_ID, [
    uint(ID.EBMLVersion, 1), uint(ID.EBMLReadVersion, 1), uint(ID.EBMLMaxIDLength, 4), uint(ID.EBMLMaxSizeLength, 8),
    text(ID.DocType, 'webm'), uint(ID.DocTypeVersion, 4), uint(ID.DocTypeReadVersion, 2),
  ]);
  return Buffer.concat([header, element(SEGMENT_ID, contents, 8)].flat(Infinity));
}

/** A variable-length integer at `at`: { value, length } (value null for "unknown"), or null. */
function readVint(bytes, at, { marker = false } = {}) {
  const first = bytes[at];
  if (first === undefined || first === 0) return null;
  const size = Math.clz32(first) - 23;
  if (at + size > bytes.length) return null;
  let value = marker ? first : first & (0xff >> size);
  let allOnes = (first & (0xff >> size)) === (0xff >> size);
  for (let index = 1; index < size; index += 1) {
    value = value * 256 + bytes[at + index];
    if (bytes[at + index] !== 0xff) allOnes = false;
  }
  return { value: allOnes && !marker ? null : value, length: size };
}

/**
 * Whether `bytes` are a whole WebM file as webmVideo writes them: an EBML
 * header whose DocType is "webm", then a Segment of known size that ends
 * where the bytes do. Not a check of the frames inside.
 */
function isWebm(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.readUInt32BE(0) !== EBML_ID) return false;
  const headerSize = readVint(bytes, 4);
  if (!headerSize || headerSize.value === null) return false;
  const headerStart = 4 + headerSize.length;
  const headerEnd = headerStart + headerSize.value;
  if (headerEnd > bytes.length) return false;
  let docType = null;
  for (let at = headerStart; at < headerEnd;) {
    const id = readVint(bytes, at, { marker: true });
    const size = id && readVint(bytes, at + id.length);
    if (!id || !size || size.value === null) return false;
    const start = at + id.length + size.length;
    if (start + size.value > headerEnd) return false;
    if (id.value === ID.DocType) docType = bytes.toString('latin1', start, start + size.value);
    at = start + size.value;
  }
  if (docType !== 'webm' || headerEnd + 4 > bytes.length || bytes.readUInt32BE(headerEnd) !== SEGMENT_ID) return false;
  const segment = readVint(bytes, headerEnd + 4);
  return !!segment && segment.value !== null && headerEnd + 4 + segment.length + segment.value === bytes.length;
}

module.exports = { webmVideo, isWebm, readVint, CODECS };
