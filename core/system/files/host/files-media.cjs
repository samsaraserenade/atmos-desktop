'use strict';
/**
 * What Atmos Files' viewer shows, served by the main process
 * (atmos-files://media/<token>; docs/ATMOS_FILES.md): an image or a
 * video the Files window asked to see, by a token, never by its path.
 *
 *   tokens     made only for Files' own window (files:media, files-main.cjs), for a
 *              file it may read whose first bytes are an image's or a
 *              video's (sniff: not its name, nor gio's type, which goes by
 *              the name when the name looks sure); 192 random bits each,
 *              the owner's alone
 *   lifetime   while it's read and while the viewer says it's showing it
 *              (files:media-keep): IDLE_MS since either, so a long film
 *              paused or playing never runs out; all of a window's go when
 *              its viewer closes, and when the window does
 *   serving    the file opened without following a link (O_NOFOLLOW, its
 *              real path), byte ranges for video, never cached, its type as
 *              read when the token was made; not readable by fetch() from
 *              any page (the scheme isn't fetch- or CORS-enabled), and
 *              only Atmos's pages' CSP lists it
 */
const crypto = require('crypto');

const IDLE_MS = 10 * 60 * 1000;
const MAX_PER_OWNER = 64;
const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const MEDIA_TYPE = /^(image|video|audio)\/[a-z0-9][a-z0-9.+-]{0,100}$/;

/** Which kind of viewing a content type allows: 'image' | 'video' | 'audio' | null. */
function viewKind(type) {
  if (typeof type !== 'string' || !MEDIA_TYPE.test(type)) return null;
  return type.startsWith('video/') ? 'video' : type.startsWith('audio/') ? 'audio' : 'image';
}

const SNIFF_BYTES = 4096;
const at = (head, offset, text) => head.length >= offset + text.length && head.toString('latin1', offset, offset + text.length) === text;
/**
 * What the first bytes of a file are, of what Atmos's viewer shows:
 * { type, kind } or null. Video containers by their own marks: ISO media
 * (ftyp), Matroska/WebM (EBML), Ogg.
 */
function sniff(head) {
  if (!Buffer.isBuffer(head) || head.length < 4) return null;
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: 'image/png', kind: 'image' };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { type: 'image/jpeg', kind: 'image' };
  if (at(head, 0, 'GIF87a') || at(head, 0, 'GIF89a')) return { type: 'image/gif', kind: 'image' };
  if (at(head, 0, 'RIFF') && at(head, 8, 'WEBP')) return { type: 'image/webp', kind: 'image' };
  if (at(head, 0, 'BM') && head.length >= 26) return { type: 'image/bmp', kind: 'image' };
  if (head[0] === 0 && head[1] === 0 && head[2] === 1 && head[3] === 0) return { type: 'image/x-icon', kind: 'image' };
  if (at(head, 4, 'ftyp')) {
    const brand = head.toString('latin1', 8, 12);
    if (brand === 'avif' || brand === 'avis') return { type: 'image/avif', kind: 'image' };
    if (/^(isom|iso[2-9]|mp4[12]|avc1|M4V |M4VH|M4VP|qt  |dash|mmp4|MSNV|3gp[4-6]|f4v )$/.test(brand)) return { type: brand === 'qt  ' ? 'video/quicktime' : 'video/mp4', kind: 'video' };
    return null;
  }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return { type: head.includes(Buffer.from('webm')) ? 'video/webm' : 'video/x-matroska', kind: 'video' };
  }
  if (at(head, 0, 'OggS')) return { type: 'video/ogg', kind: 'video' };
  // SVG: XML text whose first element is <svg> (an <img> never runs what's in it).
  const text = head.toString('utf8').replace(/^\uFEFF/, '');
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(text)) return { type: 'image/svg+xml', kind: 'image' };
  return null;
}

/**
 * Whether the first bytes of a file are audio (its tags, its picture read):
 * { type } or null. MP3 (an ID3 tag or a frame), AAC (ADTS), FLAC, Ogg
 * (Vorbis, Opus), WAV, and MP4 audio (M4A, M4B: its own brands).
 */
function sniffAudio(head) {
  if (!Buffer.isBuffer(head) || head.length < 4) return null;
  if (at(head, 0, 'fLaC')) return { type: 'audio/flac' };
  if (at(head, 0, 'ID3')) return { type: 'audio/mpeg' };
  if (at(head, 0, 'OggS')) return { type: 'audio/ogg' };
  if (at(head, 0, 'RIFF') && at(head, 8, 'WAVE')) return { type: 'audio/wav' };
  if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) {
    // A frame's sync: layer bits 00 are ADTS (AAC); otherwise MPEG audio, with a valid bitrate and rate.
    if ((head[1] & 0x06) === 0) return (head[1] & 0xf0) === 0xf0 ? { type: 'audio/aac' } : null;
    const bitrate = head[2] >> 4, rate = (head[2] >> 2) & 3;
    return bitrate !== 0 && bitrate !== 15 && rate !== 3 ? { type: 'audio/mpeg' } : null;
  }
  if (at(head, 4, 'ftyp')) {
    const end = Math.min(head.length, Math.max(16, head.readUInt32BE(0)));
    const brands = [head.toString('latin1', 8, 12)];
    for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(head.toString('latin1', offset, offset + 4));
    return brands.some(brand => ['M4A ', 'M4B ', 'M4P '].includes(brand)) ? { type: 'audio/mp4' } : null;
  }
  return null;
}

/**
 * A Range header against a file of `size` bytes: { start, end } (inclusive),
 * null for none (the whole file), or 'unsatisfiable'. One range only.
 */
function parseRange(header, size) {
  if (typeof header !== 'string' || !header.trim()) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return 'unsatisfiable';
  let start, end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!suffix) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return 'unsatisfiable';
  return { start, end };
}

// Idle tokens are swept this often at most (use and keep check each token's idle time themselves).
const SWEEP_EVERY_MS = 60 * 1000;

function createMediaTokens({ now = Date.now, randomBytes = crypto.randomBytes, idleMs = IDLE_MS, max = MAX_PER_OWNER } = {}) {
  const tokens = new Map(); // token -> { owner, real, type, kind, group, used }
  // Each owner's tokens, the least recently used first (renewed: moved to the end): minting is O(1), not a sort of every token.
  const byOwner = new Map(); // owner key -> Map(token -> record)
  const drop = token => {
    const record = tokens.get(token);
    if (!record) return;
    tokens.delete(token);
    const mine = byOwner.get(record.owner);
    mine?.delete(token);
    if (mine && !mine.size) byOwner.delete(record.owner);
  };
  const renew = (token, record) => {
    record.used = now();
    const mine = byOwner.get(record.owner);
    mine.delete(token);
    mine.set(token, record);
  };
  let swept = now();
  const sweep = () => {
    if (now() - swept < Math.min(idleMs, SWEEP_EVERY_MS)) return;
    swept = now();
    for (const [token, record] of tokens) if (now() - record.used > idleMs) drop(token);
  };
  return {
    /** A token for `owner` to show the real path `real` (a byte string) of `type` (`group`: a tab's thumbnails). The oldest of its own goes past `max`. */
    mint(owner, { real, type, group = null }) {
      const kind = viewKind(type);
      if (!kind) throw Object.assign(new Error('Not an image or a video'), { code: 'ENOTMEDIA' });
      sweep();
      let mine = byOwner.get(owner.key);
      if (!mine) byOwner.set(owner.key, mine = new Map());
      while (mine.size >= max) drop(mine.keys().next().value);
      if (!byOwner.has(owner.key)) byOwner.set(owner.key, mine);
      const token = randomBytes(24).toString('base64url');
      const record = { owner: owner.key, real, type, kind, group, used: now() };
      tokens.set(token, record);
      mine.set(token, record);
      return { token, kind };
    },
    /** What a token shows, its life renewed (it's being read), or null. */
    use(token) {
      if (typeof token !== 'string' || !TOKEN.test(token)) return null;
      const record = tokens.get(token);
      if (!record) return null;
      if (now() - record.used > idleMs) { drop(token); return null; }
      renew(token, record);
      return record;
    },
    /** The viewer still showing these (its own): their lives renewed. Returns those renewed (the rest are gone: asked for again). */
    keep(owner, list) {
      const kept = [];
      for (const token of Array.isArray(list) ? list.slice(0, max) : []) {
        const record = typeof token === 'string' ? tokens.get(token) : null;
        if (record && record.owner === owner.key && now() - record.used <= idleMs) { renew(token, record); kept.push(token); }
      }
      return kept;
    },
    /** Every token of `owner`'s gone (its viewer closed, or its window), or those of one `group` (a tab's thumbnails); `except`: those kept (the song playing). */
    release(owner, group, except = []) {
      const mine = byOwner.get(owner.key);
      if (!mine) return;
      for (const [token, record] of [...mine]) if ((group === undefined || record.group === group) && !except.includes(token)) drop(token);
    },
    size: () => tokens.size,
  };
}

/**
 * The atmos-files:// handler's answer for `request` (a fetch Request), by
 * its host's tokens (`routes`: { media, thumb }, or one store for media):
 * { status, headers, stream? }. `open(real)` opens a real path without
 * following a link and resolves { size, stream(start, end), close() }.
 */
async function serveMedia(request, routes, open) {
  // atmos-files://media/<token> (the viewer's) and atmos-files://thumb/<token> (thumbnails), each its own tokens.
  const byHost = typeof routes?.use === 'function' ? { media: routes } : routes;
  let url;
  try { url = new URL(request.url); } catch { return { status: 400, headers: {} }; }
  const tokens = Object.hasOwn(byHost, url.hostname) ? byHost[url.hostname] : null;
  if (!tokens || request.method !== 'GET' && request.method !== 'HEAD') return { status: 404, headers: {} };
  const record = tokens.use(url.pathname.replace(/^\//, ''));
  if (!record) return { status: 404, headers: {} };
  let file;
  try { file = await open(record.real); } catch { return { status: 404, headers: {} }; }
  const base = { 'Content-Type': record.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  const range = parseRange(request.headers.get('range'), file.size);
  if (range === 'unsatisfiable') { file.close(); return { status: 416, headers: { ...base, 'Content-Range': `bytes */${file.size}` } }; }
  const { start, end } = range || { start: 0, end: file.size - 1 };
  const headers = { ...base, 'Content-Length': String(Math.max(0, end - start + 1)) };
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${file.size}`;
  if (request.method === 'HEAD' || file.size === 0) { file.close(); return { status: range ? 206 : 200, headers }; }
  return { status: range ? 206 : 200, headers, stream: file.stream(start, end) };
}

/** An open file's first bytes, enough to say what it is. */
async function headOf(handle) {
  const head = Buffer.alloc(SNIFF_BYTES);
  const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);
  return head.subarray(0, bytesRead);
}

module.exports = { IDLE_MS, MAX_PER_OWNER, SNIFF_BYTES, headOf, sniff, sniffAudio, viewKind, parseRange, createMediaTokens, serveMedia };
