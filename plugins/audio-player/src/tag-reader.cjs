'use strict';
/**
 * Tags read in the main process, straight from the file (main.cjs
 * read-tags, read-cover): only the bytes the tags take, asynchronously, never
 * the whole file. MP3 (ID3v2.2–2.4, else ID3v1), M4A/MP4 (iTunes atoms),
 * FLAC (Vorbis comments, PICTURE), and anything starting with an ID3 tag
 * (AAC, WAV with one). Other formats come back empty, and the library names
 * those songs from their file names.
 *
 *   readTags(file, { picture })  → { tags, hasPicture, picture? }
 *     tags: { title, artist, album, albumArtist, track, disc, compilation, date }
 *     (strings, as the file says them); picture (when asked): { data, format }
 *
 * Replaces reading the first 256 KB into the engine's frame and parsing it
 * there with jsmediatags, about a second a song (9 October 2026).
 */
const fs = require('node:fs');
const path = require('node:path');

const MAX_TAG = 64 * 1024 * 1024;      // an ID3 tag or moov atom larger than this isn't read
const MAX_PICTURE = 20 * 1024 * 1024;

async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return bytesRead === length ? buffer : buffer.subarray(0, bytesRead);
}

// ── Text ─────────────────────────────────────────────────────────────────────
function decodeText(encoding, bytes) {
  let text;
  if (encoding === 0) text = bytes.toString('latin1');
  else if (encoding === 3) text = bytes.toString('utf8');
  else if (encoding === 1 || encoding === 2) {
    let body = bytes, bigEndian = encoding === 2;
    if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) { body = body.subarray(2); bigEndian = false; }
    else if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) { body = body.subarray(2); bigEndian = true; }
    const even = body.subarray(0, body.length - (body.length % 2));
    text = bigEndian ? Buffer.from(even).swap16().toString('utf16le') : even.toString('utf16le');
  } else text = bytes.toString('latin1');
  // The first of several values (ID3v2.4 separates them with NUL), no trailing
  // NULs: the part around the first character that is neither NUL nor space,
  // found without splitting. A 63 MB frame of NULs split into 63 million
  // strings: 4 s and 1 GB, in main.
  const first = text.search(/[^\u0000\s]/);
  if (first < 0) return '';
  const end = text.indexOf('\u0000', first);
  return text.slice(text.lastIndexOf('\u0000', first) + 1, end < 0 ? text.length : end);
}
const clean = value => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 1000) : undefined);

// ── ID3v2 ────────────────────────────────────────────────────────────────────
const synchsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
// Each 0xFF 0x00 back to 0xFF, into one Buffer. indexOf jumps to the next
// 0xFF and what comes before it is copied whole. A byte at a time into an
// array took 3 to 8 s and 2 GB on a 63 MB tag, in main, from a file that
// compresses to KBs.
function unsynchronise(bytes) {
  const out = Buffer.alloc(bytes.length);
  let at = 0, to = 0;
  while (at < bytes.length) {
    const ff = bytes.indexOf(0xff, at);
    if (ff < 0) { to += bytes.copy(out, to, at); break; }
    to += bytes.copy(out, to, at, ff);
    // From the 0xFF a byte at a time, until 64 go by without another: where
    // they come close together, two calls for each would be slower.
    at = ff;
    let after = ff + 1; // just past the latest 0xFF
    while (at < bytes.length && at - after < 64) {
      const byte = bytes[at++];
      out[to++] = byte;
      if (byte === 0xff) {
        after = at;
        if (at < bytes.length && bytes[at] === 0x00) at++;
      }
    }
  }
  return out.subarray(0, to);
}
const ID3_FIELDS = {
  TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album',
  TPE2: 'albumArtist', TP2: 'albumArtist', TRCK: 'track', TRK: 'track', TPOS: 'disc', TPA: 'disc',
  TCMP: 'compilation', TCP: 'compilation', TDRC: 'date', TYER: 'date', TYE: 'date',
};
function pictureFromApic(body, v22) {
  const encoding = body[0];
  let at = 1;
  let format;
  if (v22) { const kind = body.toString('latin1', 1, 4).toUpperCase(); format = kind === 'PNG' ? 'image/png' : 'image/jpeg'; at = 4; }
  else { const end = body.indexOf(0, at); format = body.toString('latin1', at, end < 0 ? at : end).toLowerCase() || 'image/jpeg'; at = end + 1; if (format === 'jpg') format = 'image/jpeg'; if (!format.includes('/')) format = `image/${format}`; }
  at += 1; // picture type
  // The description, ended by a NUL (two in UTF-16).
  if (encoding === 1 || encoding === 2) { while (at + 1 < body.length && !(body[at] === 0 && body[at + 1] === 0)) at += 2; at += 2; }
  else { while (at < body.length && body[at] !== 0) at++; at += 1; }
  return at < body.length ? { data: body.subarray(at), format } : null;
}
/** An ID3v2 tag's fields (and its first picture, when asked) from the tag's bytes. */
function parseId3v2(tag, { picture: wantPicture } = {}) {
  const version = tag[3];
  const flags = tag[5];
  const v22 = version === 2;
  let body = tag.subarray(10);
  if (version < 4 && flags & 0x80) body = unsynchronise(body); // the whole tag (2.2, 2.3)
  let at = 0;
  if (flags & 0x40 && !v22) at = version === 4 ? synchsafe(body, 0) : body.readUInt32BE(0) + 4; // extended header
  const tags = {};
  let hasPicture = false, picture = null;
  const idLength = v22 ? 3 : 4, headerLength = v22 ? 6 : 10;
  while (at + headerLength <= body.length) {
    const id = body.toString('latin1', at, at + idLength);
    if (!/^[A-Z0-9]+$/.test(id)) break; // padding
    const size = v22 ? body.readUIntBE(at + 3, 3) : version === 4 ? synchsafe(body, at + 4) : body.readUInt32BE(at + 4);
    const frameFlags = v22 ? 0 : body[at + 9];
    let frame = body.subarray(at + headerLength, at + headerLength + size);
    at += headerLength + size;
    if (size <= 0 || frame.length < size) break;
    if (version === 4 && frameFlags & 0x02) frame = unsynchronise(frame);
    if (version === 4 && frameFlags & 0x01) frame = frame.subarray(4); // data length indicator
    if (version === 4 && frameFlags & 0x0c) continue; // compressed or encrypted: not read
    const field = ID3_FIELDS[id];
    if (field && !tags[field]) tags[field] = clean(decodeText(frame[0], frame.subarray(1)));
    else if (id === 'APIC' || id === 'PIC') {
      hasPicture = true;
      if (wantPicture && !picture) picture = pictureFromApic(frame, v22);
    }
  }
  return { tags, hasPicture, picture };
}
function parseId3v1(bytes) {
  if (bytes.length !== 128 || bytes.toString('latin1', 0, 3) !== 'TAG') return { tags: {}, hasPicture: false };
  const text = (from, to) => clean(bytes.toString('latin1', from, to).replace(/\u0000.*$/, ''));
  const tags = { title: text(3, 33), artist: text(33, 63), album: text(63, 93), date: text(93, 97) };
  if (bytes[125] === 0 && bytes[126]) tags.track = String(bytes[126]);
  return { tags, hasPicture: false };
}

// ── MP4 (M4A) ────────────────────────────────────────────────────────────────
const MP4_FIELDS = { '©nam': 'title', '©ART': 'artist', '©alb': 'album', aART: 'albumArtist', '©day': 'date' };
async function findAtom(handle, start, end, name) {
  let at = start;
  while (at + 8 <= end) {
    const header = await readAt(handle, at, 16);
    if (header.length < 8) return null;
    let size = header.readUInt32BE(0);
    const type = header.toString('latin1', 4, 8);
    let headerSize = 8;
    if (size === 1 && header.length >= 16) { size = Number(header.readBigUInt64BE(8)); headerSize = 16; }
    else if (size === 0) size = end - at;
    if (size < headerSize) return null;
    if (type === name) return { start: at, size, body: at + headerSize };
    at += size;
  }
  return null;
}
function* atoms(buffer, start, end) {
  let at = start;
  while (at + 8 <= end) {
    const size = buffer.readUInt32BE(at);
    if (size < 8 || at + size > end) return;
    yield { type: buffer.toString('latin1', at + 4, at + 8), start: at, body: at + 8, end: at + size };
    at += size;
  }
}
async function readMp4(handle, size, { picture: wantPicture } = {}) {
  const moov = await findAtom(handle, 0, size, 'moov');
  if (!moov || moov.size > MAX_TAG) return { tags: {}, hasPicture: false };
  const buffer = await readAt(handle, moov.body, moov.start + moov.size - moov.body);
  const child = (from, to, type) => { for (const atom of atoms(buffer, from, to)) if (atom.type === type) return atom; return null; };
  const udta = child(0, buffer.length, 'udta');
  const meta = udta && child(udta.body, udta.end, 'meta');
  const ilst = meta && child(meta.body + 4, meta.end, 'ilst'); // meta is a full box: 4 bytes of version and flags
  const tags = {};
  let hasPicture = false, picture = null;
  if (!ilst) return { tags, hasPicture };
  for (const item of atoms(buffer, ilst.body, ilst.end)) {
    const data = child(item.body, item.end, 'data');
    if (!data || data.end - data.body < 8) continue;
    const kind = buffer.readUInt32BE(data.body) & 0xffffff;
    const value = buffer.subarray(data.body + 8, data.end);
    if (MP4_FIELDS[item.type]) tags[MP4_FIELDS[item.type]] = clean(value.toString('utf8'));
    else if ((item.type === 'trkn' || item.type === 'disk') && value.length >= 4) {
      const number = value.readUInt16BE(2), of = value.length >= 6 ? value.readUInt16BE(4) : 0;
      if (number) tags[item.type === 'trkn' ? 'track' : 'disc'] = of ? `${number}/${of}` : String(number);
    } else if (item.type === 'cpil' && value.length) tags.compilation = value[0] ? '1' : '0';
    else if (item.type === 'covr') {
      hasPicture = true;
      if (wantPicture && !picture && value.length <= MAX_PICTURE) picture = { data: Buffer.from(value), format: kind === 14 ? 'image/png' : 'image/jpeg' };
    }
  }
  return { tags, hasPicture, picture };
}

// ── FLAC ─────────────────────────────────────────────────────────────────────
const VORBIS_FIELDS = { TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', ALBUMARTIST: 'albumArtist', 'ALBUM ARTIST': 'albumArtist', TRACKNUMBER: 'track', DISCNUMBER: 'disc', COMPILATION: 'compilation', DATE: 'date', YEAR: 'date' };
function parseVorbis(buffer) {
  const tags = {};
  let at = 0;
  const vendor = buffer.readUInt32LE(at); at += 4 + vendor;
  const count = buffer.readUInt32LE(at); at += 4;
  for (let i = 0; i < count && at + 4 <= buffer.length; i++) {
    const length = buffer.readUInt32LE(at); at += 4;
    const entry = buffer.toString('utf8', at, at + length); at += length;
    const equals = entry.indexOf('=');
    const field = VORBIS_FIELDS[entry.slice(0, equals).toUpperCase()];
    if (field && !tags[field]) tags[field] = clean(entry.slice(equals + 1));
  }
  return tags;
}
async function readFlac(handle, size, { picture: wantPicture } = {}) {
  let at = 4, last = false, tags = {}, hasPicture = false, picture = null;
  while (!last && at + 4 <= size && at < MAX_TAG) {
    const header = await readAt(handle, at, 4);
    if (header.length < 4) break;
    last = Boolean(header[0] & 0x80);
    const type = header[0] & 0x7f, length = header.readUIntBE(1, 3);
    if (type === 4 && length <= 16 * 1024 * 1024) tags = parseVorbis(await readAt(handle, at + 4, length));
    else if (type === 6) {
      hasPicture = true;
      if (wantPicture && !picture && length <= MAX_PICTURE) {
        const block = await readAt(handle, at + 4, length);
        let p = 4;
        const mimeLength = block.readUInt32BE(p); p += 4;
        const format = block.toString('latin1', p, p + mimeLength) || 'image/jpeg'; p += mimeLength;
        const descriptionLength = block.readUInt32BE(p); p += 4 + descriptionLength + 16;
        const dataLength = block.readUInt32BE(p); p += 4;
        picture = { data: block.subarray(p, p + dataLength), format };
      }
    }
    at += 4 + length;
  }
  return { tags, hasPicture, picture };
}

/** A file's tags (and its picture, when asked). Empty when the format isn't one read here. */
async function readTags(file, { picture = false } = {}) {
  const handle = await fs.promises.open(file, 'r');
  try {
    return await readTagsFrom(handle, { picture, extension: path.extname(file) });
  } finally {
    await handle.close();
  }
}

/**
 * The same from a file already open (a FileHandle, which the caller
 * closes): a file opened from Atmos Files comes this way, through
 * context.opened. `extension` (".mp3") says whether to look for ID3v1.
 */
async function readTagsFrom(handle, { picture = false, extension = '' } = {}) {
  const { size } = await handle.stat();
  const head = await readAt(handle, 0, Math.min(size, 12));
  if (head.length >= 10 && head.toString('latin1', 0, 3) === 'ID3') {
    const length = 10 + synchsafe(head, 6);
    if (length <= MAX_TAG) {
      const result = parseId3v2(await readAt(handle, 0, Math.min(length, size)), { picture });
      if (Object.keys(result.tags).length || result.hasPicture) return result;
    }
  }
  if (head.toString('latin1', 0, 4) === 'fLaC') return await readFlac(handle, size, { picture });
  if (head.length >= 8 && head.toString('latin1', 4, 8) === 'ftyp') return await readMp4(handle, size, { picture });
  const ext = String(extension).toLowerCase();
  if ((ext === '.mp3' || ext === '.aac') && size >= 128) return parseId3v1(await readAt(handle, size - 128, 128));
  return { tags: {}, hasPicture: false };
}

module.exports = { readTags, readTagsFrom, parseId3v2, parseId3v1, decodeText, unsynchronise, MAX_PICTURE };
