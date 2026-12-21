'use strict';
/**
 * Atmos Files' thumbnails (docs/ATMOS_FILES.md, Phase 0c): the freedesktop.org
 * thumbnail specification's cache, made by ffmpeg in files-sandbox.cjs only.
 *
 *   where       $XDG_CACHE_HOME/thumbnails/normal/<md5 of the file's URI>.png
 *               (128 pixels; a valid large/ one is used too), folders 0700,
 *               files 0600, written to a temporary file and renamed; and for
 *               the Immersive view, x-large/ (512 pixels; a valid xx-large/
 *               one is used too), the spec's sizes (SIZES)
 *   keys        Thumb::URI, Thumb::MTime (seconds), Thumb::Size, and
 *               Software "Atmos Files": what this feature wrote
 *   valid       its URI, MTime and Size the file's, a PNG at most 256 pixels
 *               a side and 1 MB (another program's too: the cache is shared);
 *               stale, made again and put in its place
 *   failed      fail/atmos-files-1/<md5>.png, a 1×1 PNG with the same keys:
 *               not tried again until the file's MTime or Size changes
 *   pruned      at most once a day (fail/atmos-files-1/last-pruned), only
 *               files this feature wrote (PRUNE_RULE, below), never another's
 *
 * The main process never decodes a picture: it reads a PNG's chunks (its
 * header's size, its text) and adds text chunks to what ffmpeg made.
 *
 * What's thumbnailed is checked first (inputCheck): a regular file, opened
 * without following a link, not empty; an image or a video by its first
 * bytes (files-media.cjs sniff); an image at most MAX_IMAGE_BYTES, and as its
 * header says at most MAX_SIDE a side and MAX_PIXELS (a decompression bomb
 * refused before anything decodes it). The open descriptor is what the
 * sandbox reads (bwrap --ro-bind-fd): the file that was checked.
 */
const crypto = require('crypto');
const path = require('path');
const zlib = require('zlib');
const { constants: FS } = require('fs');
const { fsPath, fromBuffer } = require('./files-paths.cjs');
const { uriOf } = require('./files-places.cjs');
const { sniff, sniffAudio } = require('./files-media.cjs');
const programs = require('./files-programs.cjs');

const posix = path.posix;
const SOFTWARE = 'Atmos Files';
const FAIL_DIR = 'atmos-files-1';
const PRUNE_MARKER = 'last-pruned';
const NORMAL = 128;
const MAX_THUMB_SIDE = 256;
const MAX_THUMB_BYTES = 1024 * 1024;
/**
 * The sizes made: `normal` for the views, `xlarge` for the Immersive view (pictures large). Each: what's
 * made (px a side at most), the folders a valid one is taken from (its own, then the next size up, as
 * other programs may have made), the largest side and bytes accepted there, and the folder written to.
 */
const SIZES = Object.freeze({
  normal: Object.freeze({ px: NORMAL, read: ['normal', 'large'], maxSide: MAX_THUMB_SIDE, maxBytes: MAX_THUMB_BYTES, write: 'normal' }),
  xlarge: Object.freeze({ px: 512, read: ['x-large', 'xx-large'], maxSide: 1024, maxBytes: 4 * 1024 * 1024, write: 'x-large' }),
});
const sizeOf = size => SIZES[size] || SIZES.normal;
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
const MAX_SIDE = 20000;
const MAX_PIXELS = 100 * 1000 * 1000;
// ffmpeg's own limit, a backstop for what has no header we read (an icon, AVIF): it counts its padded frame, so a little over ours.
const FFMPEG_MAX_PIXELS = Math.ceil(MAX_PIXELS * 1.05);
const HEAD_BYTES = 256 * 1024;
const PRUNE = Object.freeze({ maxBytes: 500 * 1024 * 1024, maxAgeMs: 30 * 24 * 3600 * 1000, everyMs: 24 * 3600 * 1000 });
const NAME = /^[0-9a-f]{32}\.png$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const fail = (code, message) => Object.assign(new Error(message), { code });

// ── PNG chunks (never the pixels) ────────────────────────────────────────────
const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
const crc32 = buffer => {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buffer) >>> 0;
  let c = -1;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * A PNG's chunks up to its image data: { width, height, text: { key: value }, ihdrEnd } or null (not a PNG, or cut short before its image data).
 * `head`: `buffer` is only the file's first bytes; the chunks are read as far
 * as the image data's header, and null means more of the file is needed.
 */
function pngInfo(buffer, { head = false } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buffer.toString('latin1', 12, 16) !== 'IHDR' || buffer.readUInt32BE(8) !== 13) return null;
  const info = { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), text: {}, ihdrEnd: 33 };
  let at = 33;
  while (at + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString('latin1', at + 4, at + 8);
    if (head && (type === 'IDAT' || type === 'IEND')) return info;
    if (at + 12 + length > buffer.length) return null;
    if (type === 'IDAT' || type === 'IEND') return info;
    if (type === 'tEXt') {
      const data = buffer.subarray(at + 8, at + 8 + length);
      const zero = data.indexOf(0);
      if (zero > 0 && zero < 80) {
        const key = data.toString('latin1', 0, zero);
        if (!(key in info.text)) info.text[key] = data.toString('latin1', zero + 1);
      }
    }
    at += 12 + length;
  }
  return null; // its image data never came: cut short
}
const IEND = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
/** Whether a PNG ends as one whole does (its IEND chunk last). */
const complete = buffer => buffer.length >= 12 && buffer.subarray(-12).equals(IEND);

/** `png` with tEXt chunks for `entries` after its header (latin1, as tEXt is). */
function withText(png, entries) {
  const info = pngInfo(png);
  if (!info) throw fail('EBADPNG', 'Not a PNG');
  const added = Object.entries(entries).map(([key, value]) => chunk('tEXt', Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from([0]), Buffer.from(String(value), 'latin1')])));
  return Buffer.concat([png.subarray(0, info.ihdrEnd), ...added, png.subarray(info.ihdrEnd)]);
}

/** A 1×1 transparent PNG with `entries` (a failure marker). */
function tinyPng(entries) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const png = Buffer.concat([PNG_SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 0, 0, 0, 0]))), chunk('IEND', Buffer.alloc(0))]);
  return withText(png, entries);
}

// ── What's thumbnailed ──────────────────────────────────────────────────────
/** An image's size from its header alone: { width, height }, or null when it doesn't say (or isn't one of these). */
function imageDimensions(head, type) {
  try {
    if (type === 'image/png') return head.toString('latin1', 12, 16) === 'IHDR' ? { width: head.readUInt32BE(16), height: head.readUInt32BE(20) } : null;
    if (type === 'image/gif') return { width: head.readUInt16LE(6), height: head.readUInt16LE(8) };
    if (type === 'image/bmp') return { width: Math.abs(head.readInt32LE(18)), height: Math.abs(head.readInt32LE(22)) };
    if (type === 'image/webp') {
      const kind = head.toString('latin1', 12, 16);
      if (kind === 'VP8X') return { width: 1 + head.readUIntLE(24, 3), height: 1 + head.readUIntLE(27, 3) };
      if (kind === 'VP8 ' && head[23] === 0x9d && head[24] === 0x01 && head[25] === 0x2a) return { width: head.readUInt16LE(26) & 0x3fff, height: head.readUInt16LE(28) & 0x3fff };
      if (kind === 'VP8L' && head[20] === 0x2f) {
        const b = head.subarray(21, 25);
        return { width: 1 + (b[0] | ((b[1] & 0x3f) << 8)), height: 1 + ((b[1] >> 6) | (b[2] << 2) | ((b[3] & 0x0f) << 10)) };
      }
      return null;
    }
    if (type === 'image/jpeg') {
      let at = 2;
      while (at + 9 < head.length) {
        if (head[at] !== 0xff) return null;
        const marker = head[at + 1];
        if (marker === 0xff) { at += 1; continue; }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
        if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
          return { width: head.readUInt16BE(at + 7), height: head.readUInt16BE(at + 5) };
        }
        at += 2 + head.readUInt16BE(at + 2);
      }
      return null;
    }
  } catch {
    return null;
  }
  return null;
}
const HEADER_SIZED = new Set(['image/png', 'image/gif', 'image/bmp', 'image/webp', 'image/jpeg']);
// What ffmpeg is told the file is (never left to guess: no playlist or concat demuxer).
const DEMUXERS = Object.freeze({
  'image/png': 'png_pipe', 'image/jpeg': 'jpeg_pipe', 'image/gif': 'gif', 'image/webp': 'webp_pipe', 'image/bmp': 'bmp_pipe',
  'image/x-icon': 'ico', 'image/avif': 'mov',
  'video/mp4': 'mov', 'video/quicktime': 'mov', 'video/webm': 'matroska', 'video/x-matroska': 'matroska', 'video/ogg': 'ogg',
  'audio/mpeg': 'mp3', 'audio/flac': 'flac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mp4': 'mov', 'audio/aac': 'aac',
});

/**
 * Opens a real path to read for a thumbnail (or a song's tags with `audio`):
 * { handle, stat, type, kind, demuxer }, the handle the caller closes; or
 * throws: ENOTFILE (not a regular file, a link), EEMPTY, ENOTMEDIA, ESVG
 * (an icon stays), ETOOBIG (bytes, a side, pixels), EDIMS (an image whose
 * header doesn't say its size).
 */
async function inputCheck(fsp, real, { audio = false } = {}) {
  let handle;
  try {
    handle = await fsp.open(fsPath(real), FS.O_RDONLY | FS.O_NOFOLLOW | FS.O_NONBLOCK);
  } catch (error) {
    throw error.code === 'ELOOP' ? fail('ENOTFILE', 'A link') : error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw fail('ENOTFILE', 'Not a file');
    if (stat.size === 0) throw fail('EEMPTY', 'Empty');
    const head = Buffer.alloc(Math.min(HEAD_BYTES, stat.size));
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    const bytes = head.subarray(0, bytesRead);
    if (audio) {
      const found = sniffAudio(bytes);
      if (!found) throw fail('ENOTAUDIO', 'Not audio');
      return { handle, stat, type: found.type, kind: 'audio', demuxer: DEMUXERS[found.type] };
    }
    const found = sniff(bytes);
    if (!found) throw fail('ENOTMEDIA', 'Not an image or a video');
    if (found.type === 'image/svg+xml') throw fail('ESVG', 'An SVG keeps its icon');
    if (found.kind === 'image') {
      if (stat.size > MAX_IMAGE_BYTES) throw fail('ETOOBIG', 'Too large');
      const size = imageDimensions(bytes, found.type);
      if (HEADER_SIZED.has(found.type) && !size) throw fail('EDIMS', 'Its size isn’t in its header');
      if (size && (size.width > MAX_SIDE || size.height > MAX_SIDE || size.width * size.height > MAX_PIXELS || !size.width || !size.height)) throw fail('ETOOBIG', 'Too many pixels');
    }
    const demuxer = DEMUXERS[found.type];
    if (!demuxer) throw fail('ENOTMEDIA', 'No way to read it');
    return { handle, stat, type: found.type, kind: found.kind, demuxer };
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
}

/**
 * ffmpeg's arguments (inside the sandbox: the input at /in/input): one frame, scaled down to fit `px`
 * (NORMAL), a PNG on stdout. Never up: a picture smaller than that is made at its own size (a 200 px one
 * stays 200 px, not 512 blown up).
 */
function thumbnailCommand(kind, demuxer, px = NORMAL) {
  const scale = `scale=w=min(${px}\\,iw):h=min(${px}\\,ih):force_original_aspect_ratio=decrease:flags=${px > NORMAL ? 'bicubic' : 'bilinear'}`;
  return [
    'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1',
    '-protocol_whitelist', 'file', '-f', demuxer, '-max_pixels', String(FFMPEG_MAX_PIXELS), '-i', 'file:/in/input',
    // A song: its attached picture (its first video stream); none, and ffmpeg fails (marked: not tried again).
    ...(kind === 'audio' ? ['-map', '0:v:0'] : []),
    '-an', '-sn', '-dn', '-frames:v', '1',
    // A video: the most typical of its first 30 frames, scaled first (so it holds 30 small ones, not 30 full ones).
    '-vf', kind === 'video' ? `${scale},thumbnail=30` : scale,
    '-threads', '1', '-f', 'image2pipe', '-c:v', 'png', '-',
  ];
}

/** ffmpeg's arguments for a picture coming on pipe:0 (a program's icon, files-programs.cjs): probed, one frame, scaled down to fit `px`. */
function pipeThumbnailCommand(px = NORMAL) {
  return ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1',
    '-protocol_whitelist', 'pipe', '-max_pixels', String(FFMPEG_MAX_PIXELS), '-i', 'pipe:0', '-an', '-sn', '-dn', '-frames:v', '1',
    '-vf', `scale=w=min(${px}\\,iw):h=min(${px}\\,ih):force_original_aspect_ratio=decrease:flags=bicubic`,
    '-threads', '1', '-f', 'image2pipe', '-c:v', 'png', '-'];
}

/** A program's name and version kept in its thumbnail's text (tEXt is latin1: UTF-8 percent-encoded). */
const PROGRAM_KEYS = Object.freeze({ name: 'Atmos::ProgramName', version: 'Atmos::ProgramVersion' });
function programText(program) {
  const out = {};
  for (const [field, key] of Object.entries(PROGRAM_KEYS)) if (program?.[field]) out[key] = encodeURIComponent(program[field]);
  return out;
}
function programOf(text) {
  const read = key => { try { return text?.[key] ? decodeURIComponent(text[key]).slice(0, 80) : null; } catch { return null; } };
  const name = read(PROGRAM_KEYS.name), version = read(PROGRAM_KEYS.version);
  return name || version ? { name, version } : null;
}

/** ffprobe's arguments for a song's tags (title, artist, album) and length, as JSON on stdout. */
function tagsCommand(demuxer) {
  return ['ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-f', demuxer,
    '-show_entries', 'format=duration:format_tags=title,artist,album,album_artist,track,date', '-of', 'json', 'file:/in/input'];
}

/** ffmpeg's arguments for a song's sound, one quiet channel of 16-bit samples on stdout (shapeReader's). */
function shapeCommand(demuxer) {
  return ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1', '-protocol_whitelist', 'file',
    '-f', demuxer, '-i', 'file:/in/input', '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', '11025', '-c:a', 'pcm_s16le', '-f', 's16le', '-'];
}
const SHAPE_SLICES = 1000, SHAPE_BLOCK = 256; // more than a wide panel has bars; samples averaged as they come
/**
 * A song's shape from its samples as they come (never held): add(chunk),
 * then done() is SHAPE_SLICES bytes, each slice's average loudness against
 * the loudest's; null for silence or nothing.
 */
function shapeReader() {
  const blocks = [];
  let sum = 0, count = 0, odd = null;
  return {
    add(chunk) {
      const bytes = odd ? Buffer.concat([odd, chunk]) : chunk;
      odd = bytes.length % 2 ? bytes.subarray(-1) : null;
      for (let i = 0; i + 1 < bytes.length; i += 2) {
        sum += Math.abs(bytes.readInt16LE(i));
        if (++count === SHAPE_BLOCK) { blocks.push(sum / count); sum = 0; count = 0; }
      }
    },
    done() {
      if (count) blocks.push(sum / count);
      if (!blocks.length) return null;
      const slices = Array.from({ length: SHAPE_SLICES }, (_, i) => {
        const start = Math.floor((i * blocks.length) / SHAPE_SLICES), end = Math.max(start + 1, Math.floor(((i + 1) * blocks.length) / SHAPE_SLICES));
        let total = 0;
        for (let j = start; j < end; j++) total += blocks[j];
        return total / (end - start);
      });
      const most = Math.max(...slices);
      return most > 0 ? Uint8Array.from(slices, value => Math.round((value / most) * 255)) : null;
    },
  };
}

// Tags are untrusted: text, cut short, without control characters or direction overrides.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩؜]/g;
const tagText = value => (typeof value === 'string' ? value.replace(UNSAFE, '').trim().slice(0, 200) : null) || null;
/** ffprobe's JSON as { title, artist, album, duration } (null where it says nothing usable). */
function parseTags(stdout) {
  let data;
  try { data = JSON.parse(String(stdout).slice(0, 64 * 1024)); } catch { return { title: null, artist: null, album: null, duration: null }; }
  const tags = data?.format?.tags && typeof data.format.tags === 'object' ? data.format.tags : {};
  const pick = name => tagText(Object.entries(tags).find(([key]) => key.toLowerCase() === name)?.[1]);
  const duration = Number(data?.format?.duration);
  const out = { title: pick('title'), artist: pick('artist'), album: pick('album'), duration: Number.isFinite(duration) && duration >= 0 && duration < 1e7 ? duration : null };
  // An album's: its artist, the track's number ("3" or "3/12") and the year, when they're there.
  const albumArtist = pick('album_artist');
  const track = Number.parseInt(pick('track') || '', 10);
  const year = Number.parseInt((pick('date') || '').slice(0, 4), 10);
  if (albumArtist) out.albumArtist = albumArtist;
  if (track > 0 && track < 10000) out.track = track;
  if (year > 999 && year < 10000) out.year = year;
  return out;
}

// ── The cache ───────────────────────────────────────────────────────────────
/** What a file's thumbnail is keyed and checked by: { uri, key, mtime, size } (the spec's). */
function thumbMeta(real, stat) {
  const uri = uriOf(real);
  return { uri, key: crypto.createHash('md5').update(Buffer.from(uri, 'latin1')).digest('hex'), mtime: String(Math.floor(stat.mtimeMs / 1000)), size: String(stat.size) };
}
/** Whether a cached thumbnail (another program's too) is this file's, as it is now. */
function validFor(buffer, meta, { maxSide = MAX_THUMB_SIDE, maxBytes = MAX_THUMB_BYTES } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length > maxBytes) return false;
  const info = pngInfo(buffer);
  if (!info || !complete(buffer) || !info.width || !info.height || info.width > maxSide || info.height > maxSide) return false;
  return info.text['Thumb::URI'] === meta.uri && info.text['Thumb::MTime'] === meta.mtime && info.text['Thumb::Size'] === meta.size;
}
/** Whether a PNG's text says this feature wrote it (Software "Atmos Files"): the only ones pruning touches. */
const ours = buffer => pngInfo(buffer)?.text.Software === SOFTWARE;
// The first bytes pruning reads of a cached thumbnail: its text chunks come
// right after its header (withText puts Atmos's there), so a few KB say
// whose it is; more only when a long path makes them longer.
const TAG_HEAD_BYTES = [4 * 1024, 64 * 1024];

/**
 * The rule pruning follows (tests hold it): a file is removed only if it is
 * a regular file (not a link) directly in normal/, large/, x-large/ or
 * fail/atmos-files-1/, named 32 hex digits and .png, a PNG whose text says
 * Software "Atmos Files", and older than 30 days or among the oldest of
 * those while together they're over 500 MB.
 */
const PRUNE_RULE = 'regular file, not a link, directly in normal/, large/, x-large/ or fail/atmos-files-1/, named <32 hex>.png, a PNG with tEXt Software = "Atmos Files", older than 30 days or the oldest while tagged files exceed 500 MB';

function createThumbCache({ fsp, cacheHome, now = Date.now }) {
  const root = posix.join(cacheHome, 'thumbnails');
  const dirs = { normal: posix.join(root, 'normal'), large: posix.join(root, 'large'), 'x-large': posix.join(root, 'x-large'), 'xx-large': posix.join(root, 'xx-large'), fail: posix.join(root, 'fail', FAIL_DIR) };
  let ready = null;

  // The folders, 0700 as the spec says (made so; tightened when they're looser).
  const ensure = () => (ready ??= (async () => {
    for (const dir of [root, posix.join(root, 'fail'), dirs.normal, dirs['x-large'], dirs.fail]) {
      await fsp.mkdir(fsPath(dir), { recursive: true, mode: 0o700 });
      const stat = await fsp.lstat(fsPath(dir));
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw fail('EBADCACHE', 'The thumbnail cache isn’t a folder');
      if (stat.mode & 0o077) await fsp.chmod(fsPath(dir), 0o700);
    }
  })().catch(error => { ready = null; throw error; }));

  // A cache file's bytes: a regular file, not a link, at most `maxBytes`; else null.
  async function readSmall(file, maxBytes = MAX_THUMB_BYTES) {
    let handle;
    try { handle = await fsp.open(fsPath(file), FS.O_RDONLY | FS.O_NOFOLLOW | FS.O_NONBLOCK); } catch { return null; }
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > maxBytes) return null;
      return await handle.readFile();
    } catch { return null; } finally { await handle.close().catch(() => {}); }
  }

  /**
   * Whether a cache file is one this feature wrote, from its first bytes
   * only (pruning looks at every file in normal/, which other programs'
   * thumbnails share): a regular file, not a link, at most MAX_THUMB_BYTES.
   */
  async function oursByHead(file) {
    let handle;
    try { handle = await fsp.open(fsPath(file), FS.O_RDONLY | FS.O_NOFOLLOW | FS.O_NONBLOCK); } catch { return false; }
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > SIZES.xlarge.maxBytes) return false;
      for (const want of [...TAG_HEAD_BYTES, stat.size]) {
        const size = Math.min(want, stat.size);
        const buffer = Buffer.alloc(size);
        const { bytesRead } = await handle.read(buffer, 0, size, 0);
        const info = pngInfo(buffer.subarray(0, bytesRead), { head: true });
        if (info) return info.text.Software === SOFTWARE;
        if (size >= stat.size) return false;
      }
      return false;
    } catch { return false; } finally { await handle.close().catch(() => {}); }
  }

  async function writeAtomic(dir, name, bytes) {
    await ensure();
    const temp = posix.join(dir, `.${name}.atmos-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
    await fsp.writeFile(fsPath(temp), bytes, { flag: 'wx', mode: 0o600 });
    await fsp.rename(fsPath(temp), fsPath(posix.join(dir, name)));
  }

  return {
    dirs,
    /**
     * { state: 'hit', file, width, height } (a valid thumbnail of `size`: normal's or large's; x-large's or
     * xx-large's) | { state: 'failed' } | { state: 'miss' }.
     */
    async lookup(meta, size = 'normal') {
      const want = sizeOf(size);
      for (const name of want.read) {
        const file = posix.join(dirs[name], `${meta.key}.png`);
        const bytes = await readSmall(file, want.maxBytes);
        if (validFor(bytes, meta, want)) { const info = pngInfo(bytes); const program = programOf(info.text); return { state: 'hit', file, width: info.width, height: info.height, ...(program && { program }) }; }
      }
      const marker = await readSmall(posix.join(dirs.fail, `${meta.key}.png`));
      if (marker && pngInfo(marker)?.text['Thumb::URI'] === meta.uri && pngInfo(marker).text['Thumb::MTime'] === meta.mtime && pngInfo(marker).text['Thumb::Size'] === meta.size) return { state: 'failed' };
      return { state: 'miss' };
    },
    /** ffmpeg's PNG for `meta`, checked (a PNG at most `size`'s px a side), its keys added, put in its folder: { file, width, height }. */
    async store(meta, png, size = 'normal', program = null) {
      const want = sizeOf(size);
      const info = pngInfo(png);
      if (!info || !complete(png) || !info.width || !info.height || info.width > want.px || info.height > want.px || png.length > want.maxBytes) throw fail('EBADPNG', 'Not a thumbnail');
      await writeAtomic(dirs[want.write], `${meta.key}.png`, withText(png, { 'Thumb::URI': meta.uri, 'Thumb::MTime': meta.mtime, 'Thumb::Size': meta.size, Software: SOFTWARE, ...programText(program) }));
      return { file: posix.join(dirs[want.write], `${meta.key}.png`), width: info.width, height: info.height, ...(programOf(programText(program)) && { program: programOf(programText(program)) }) };
    },
    /** A failure marker for `meta`: not tried again until the file changes. */
    async markFailed(meta) {
      await writeAtomic(dirs.fail, `${meta.key}.png`, tinyPng({ 'Thumb::URI': meta.uri, 'Thumb::MTime': meta.mtime, 'Thumb::Size': meta.size, Software: SOFTWARE }));
    },
    /**
     * PRUNE_RULE, at most once every `everyMs` (fail/atmos-files-1/last-pruned
     * says when it last ran): { ran, removed, kept }.
     */
    async prune({ maxBytes = PRUNE.maxBytes, maxAgeMs = PRUNE.maxAgeMs, everyMs = PRUNE.everyMs, force = false } = {}) {
      await ensure();
      const marker = posix.join(dirs.fail, PRUNE_MARKER);
      if (!force) {
        try {
          const stat = await fsp.lstat(fsPath(marker));
          if (stat.isFile() && now() - stat.mtimeMs < everyMs) return { ran: false, removed: 0, kept: 0 };
        } catch { /* never ran */ }
      }
      const tagged = [];
      for (const dir of [dirs.normal, dirs.large, dirs['x-large'], dirs.fail]) {
        let names = [];
        try { names = await fsp.readdir(fsPath(dir), { encoding: 'buffer' }); } catch { continue; }
        for (const raw of names) {
          const name = fromBuffer(raw);
          if (!NAME.test(name)) continue;
          const file = posix.join(dir, name);
          let stat;
          try { stat = await fsp.lstat(fsPath(file)); } catch { continue; }
          if (!stat.isFile()) continue;
          if (!await oursByHead(file)) continue;
          tagged.push({ file, stat });
        }
      }
      const doomed = new Set(tagged.filter(item => now() - item.stat.mtimeMs > maxAgeMs).map(item => item.file));
      let total = tagged.filter(item => !doomed.has(item.file)).reduce((sum, item) => sum + item.stat.size, 0);
      for (const item of tagged.filter(entry => !doomed.has(entry.file)).sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs)) {
        if (total <= maxBytes) break;
        doomed.add(item.file);
        total -= item.stat.size;
      }
      let removed = 0;
      for (const file of doomed) {
        // Checked again just before: still a tagged regular file (what it was is what goes).
        if (!await oursByHead(file)) continue;
        try { await fsp.unlink(fsPath(file)); removed++; } catch { /* gone */ }
      }
      await writeAtomic(dirs.fail, PRUNE_MARKER, Buffer.from(`${new Date(now()).toISOString()}\n`));
      return { ran: true, removed, kept: tagged.length - removed };
    },
  };
}

// ── Making them: what's on screen, nearest first, a few at once ─────────────
/**
 * createThumbnailer({ cache, sandbox, fsp, concurrency, onDone }):
 *   want(owner, tab, items)   the items a tab shows now ([{ name, real, stat, size? }],
 *                             nearest first): those not made yet are queued,
 *                             what the tab asked for before and no longer
 *                             shows is dropped from the queue
 *   forget(owner, tab?)       its queue dropped (a folder left, a window gone)
 * onDone(owner, tab, name, made | null, real) for each made (or failed): made { file, width, height }.
 */
function createThumbnailer({ cache, sandbox, fsp, concurrency = 2, onDone = () => {}, timeouts = { image: 10000, video: 20000, audio: 10000 } }) {
  let queue = []; // { owner, tab, name, real, stat, meta }
  let running = 0;
  const inFlight = new Map(); // meta.key -> Promise<file | null>

  async function make(job) {
    const meta = job.meta;
    const flight = `${job.size}:${meta.key}`;
    if (inFlight.has(flight)) return inFlight.get(flight);
    const work = (async () => {
      let checked;
      try { checked = await inputCheck(fsp, job.real); } catch (error) {
        // Not a picture or a video: a song's own cover (its attached picture), when it's a song.
        if (error.code === 'ENOTMEDIA') checked = await inputCheck(fsp, job.real, { audio: true }).catch(() => null);
        // Or a program's own icon, name and version (an AppImage, a jar: files-programs.cjs).
        if (!checked && error.code === 'ENOTMEDIA') {
          const program = await programs.programCheck(fsp, job.real).catch(() => null);
          if (program) return makeProgram(job, program);
        }
        if (!checked) {
          // Not one to thumbnail (an SVG, a link, not media): no marker, nothing tried.
          if (['ESVG', 'ENOTFILE', 'ENOTMEDIA', 'EEMPTY', 'ENOENT'].includes(error.code)) return null;
          await cache.markFailed(meta).catch(() => {});
          return null;
        }
      }
      try {
        // The file as it is now (checked): what the thumbnail is of. (A song without a picture fails once, marked.)
        const now = thumbMeta(job.real, checked.stat);
        const result = await sandbox.run(checked.handle.fd, thumbnailCommand(checked.kind, checked.demuxer, sizeOf(job.size).px), { timeoutMs: timeouts[checked.kind] || timeouts.image });
        if (result.error === 'EUNSUPPORTED' || result.error === 'ESPAWN') return null; // no sandbox: no thumbnail, no marker
        if (!result.ok || !result.stdout?.length) { await cache.markFailed(now).catch(() => {}); return null; }
        return await cache.store(now, result.stdout, job.size).catch(async () => { await cache.markFailed(now).catch(() => {}); return null; });
      } finally {
        await checked.handle.close().catch(() => {});
      }
    })().finally(() => inFlight.delete(flight));
    inFlight.set(flight, work);
    return work;
  }

  async function makeProgram(job, checked) {
    try {
      const now = thumbMeta(job.real, checked.stat);
      const read = await programs.readProgram(sandbox, checked, pipeThumbnailCommand(sizeOf(job.size).px), { timeoutMs: timeouts.program || 15000 });
      if (read.unsupported) return null;
      if (!read.png) { await cache.markFailed(now).catch(() => {}); return null; }
      return await cache.store(now, read.png, job.size, { name: read.name, version: read.version }).catch(async () => { await cache.markFailed(now).catch(() => {}); return null; });
    } finally {
      await checked.handle.close().catch(() => {});
    }
  }

  function pump() {
    while (running < concurrency && queue.length) {
      const job = queue.shift();
      running++;
      make(job).then(file => onDone(job.owner, job.tab, job.name, file, job.real), () => onDone(job.owner, job.tab, job.name, null, job.real))
        .finally(() => { running--; pump(); });
    }
  }

  return {
    want(owner, tab, items) {
      queue = queue.filter(job => !(job.owner === owner && job.tab === tab));
      for (const item of items) queue.push({ owner, tab, name: item.name, real: item.real, stat: item.stat, size: SIZES[item.size] ? item.size : 'normal', meta: thumbMeta(item.real, item.stat) });
      pump();
    },
    forget(owner, tab = null) { queue = queue.filter(job => !(job.owner === owner && (tab === null || job.tab === tab))); },
    pending: () => queue.length,
    running: () => running,
  };
}

module.exports = {
  SOFTWARE, PRUNE_RULE, SIZES, MAX_SIDE, MAX_PIXELS, MAX_IMAGE_BYTES, MAX_THUMB_BYTES,
  pngInfo, withText, tinyPng, imageDimensions, inputCheck, thumbnailCommand, tagsCommand, parseTags, shapeCommand, shapeReader, SHAPE_SLICES, programOf,
  thumbMeta, ours, createThumbCache, createThumbnailer,
};
