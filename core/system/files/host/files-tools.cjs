'use strict';
/**
 * Atmos Files' tools (docs/ATMOS_FILES.md): what a
 * file can be turned into, and the archives. Pure: the presets, the
 * commands, the names; files-host.cjs runs them.
 *
 *   convert    a picture, a video or a song into another format or size,
 *              by ffmpeg in Files' sandbox (files-sandbox.cjs): it reads the
 *              one file (/in/input) and writes the one new file
 *              (/out/output), nothing else of yours in reach, no network
 *   extract    an archive into a new folder beside it, by bsdtar in the same
 *              sandbox: the new folder is the only place it can write
 *   compress   chosen items into a .zip beside them, by bsdtar reading them
 *              (your own files, read as cp reads them; nothing parsed but
 *              what you chose), the zip written to a file Files made
 *
 * Nothing is ever written over: a result takes a free name ("name.mp4",
 * else "name (2).mp4"), made as a hidden part file first and renamed into
 * place only once it's whole. ffmpeg is always told the format it reads
 * (no guessing: no playlist or concat demuxer) and may open files only.
 */
const path = require('path');

const posix = path.posix;
const FFMPEG_MAX_PIXELS = 512 * 1024 * 1024;

const VIDEO_AV = ['-map', '0:v:0', '-map', '0:a:0?'];
const PICTURE = ['-map', '0:v:0'], SOUND = ['-map', '0:a:0', '-vn'];
const H264 = ['-c:v', 'libx264', '-preset', 'medium', '-pix_fmt', 'yuv420p'];
const EVEN = 'scale=trunc(iw/2)*2:trunc(ih/2)*2'; // yuv420p's rule
const part = by => `scale='max(2,trunc(iw/${by * 2})*2)':'max(2,trunc(ih/${by * 2})*2)':flags=lanczos`;
const short = px => `scale=w='if(gte(iw,ih),-2,min(${px},iw))':h='if(gte(iw,ih),min(${px},ih),-2)':flags=lanczos`; // its shorter side; never up

/** The sizes a picture or a video can be made at: the filter, and what the name gets. */
const SIZES = Object.freeze({
  half: { suffix: ' (half size)', filter: part(2) },
  quarter: { suffix: ' (quarter size)', filter: part(4) },
  ...Object.fromEntries([1080, 720, 480, 360].map(px => [px, { suffix: ` (${px}p)`, filter: short(px) }])),
});

const filters = (...list) => { const all = list.filter(Boolean); return all.length ? ['-vf', all.join(',')] : []; };
// A GIF's own colours, chosen from all of it.
const gif = (...list) => ['-filter_complex', `[0:v:0]${[...list.filter(Boolean), 'split'].join(',')}[a][b];[a]palettegen[p];[b][p]paletteuse[out]`, '-map', '[out]', '-an', '-loop', '0'];
const still = (codec, ...rest) => size => [...PICTURE, '-frames:v', '1', ...filters(size), '-c:v', codec, ...rest, '-update', '1'];
// A JPG has no see-through: white behind it, as paper is (else whatever colour is stored there, mostly black).
const CLEAR = new Set(['png_pipe', 'webp_pipe', 'gif', 'bmp_pipe', 'svg_pipe', 'tiff_pipe']);
const ON_WHITE = 'format=rgba,split[p][q];[p]drawbox=c=white:t=fill:replace=1[w];[w][q]overlay=format=rgb,format=rgb24';
const onPaper = size => [...PICTURE, '-frames:v', '1', ...filters(size, ON_WHITE), '-c:v', 'mjpeg', '-q:v', '2', '-update', '1'];
const sound = (...codec) => () => [...SOUND, ...codec];
const STILLS = [
  { id: 'png', ext: 'png', format: 'image2', args: still('png') },
  { id: 'jpg', ext: 'jpg', format: 'image2', args: (size, demuxer) => (CLEAR.has(demuxer) ? onPaper(size) : still('mjpeg', '-q:v', '2')(size)) },
];

/**
 * What each kind of file can become: { id, ext, format, args(size's filter or null) }. `format` is ffmpeg's muxer;
 * the args go between the input and the output. `motion`: a GIF, which stays moving.
 */
const PRESETS = Object.freeze({
  video: Object.freeze([
    { id: 'mp4', ext: 'mp4', format: 'mp4', args: size => [...VIDEO_AV, ...filters(size, EVEN), ...H264, '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'] },
    { id: 'webm', ext: 'webm', format: 'webm', args: size => [...VIDEO_AV, ...filters(size), '-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-row-mt', '1', '-c:a', 'libopus', '-b:a', '128k'] },
    { id: 'gif', ext: 'gif', format: 'gif', args: size => gif('fps=12', size) },
    { id: 'audio', ext: 'mp3', format: 'mp3', sized: false, args: sound('-c:a', 'libmp3lame', '-q:a', '2') },
  ]),
  audio: Object.freeze([
    { id: 'mp3', ext: 'mp3', format: 'mp3', sized: false, args: sound('-c:a', 'libmp3lame', '-q:a', '2') },
    { id: 'opus', ext: 'opus', format: 'ogg', sized: false, args: sound('-c:a', 'libopus', '-b:a', '160k') },
    { id: 'flac', ext: 'flac', format: 'flac', sized: false, args: sound('-c:a', 'flac') },
    { id: 'wav', ext: 'wav', format: 'wav', sized: false, args: sound('-c:a', 'pcm_s16le') },
  ]),
  image: Object.freeze([...STILLS, { id: 'webp', ext: 'webp', format: 'image2', args: still('libwebp', '-quality', '90') }]),
  motion: Object.freeze([
    { id: 'gif', ext: 'gif', format: 'gif', args: size => gif(size) },
    { id: 'mp4', ext: 'mp4', format: 'mp4', args: size => [...PICTURE, ...filters(size, EVEN), ...H264, '-crf', '18', '-movflags', '+faststart'] },
    { id: 'webp', ext: 'webp', format: 'webp', args: size => [...PICTURE, ...filters(size), '-c:v', 'libwebp_anim', '-quality', '85', '-loop', '0'] },
    ...STILLS,
  ]),
});

/** The preset `id` for a file of `kind`, or null. */
const presetFor = (kind, id) => PRESETS[kind]?.find(preset => preset.id === id) || null;

/**
 * ffmpeg's arguments (in the sandbox): `demuxer` the input's format (files-thumbs.cjs DEMUXERS), `preset` one of
 * PRESETS, `size` one of SIZES' names, or null (its own). Null when they don't go together. Progress as key=value
 * lines on stdout (-progress pipe:1).
 */
function convertCommand(demuxer, preset, size = null) {
  const made = size === null ? null : Object.hasOwn(SIZES, size) ? SIZES[size] : undefined;
  if (made === undefined || (made && preset.sized === false)) return null;
  return [
    'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-protocol_whitelist', 'file', '-f', demuxer, '-max_pixels', String(FFMPEG_MAX_PIXELS), '-i', 'file:/in/input',
    ...preset.args(made?.filter ?? null, demuxer), '-map_metadata', '0',
    '-progress', 'pipe:1', '-nostats', '-f', preset.format, 'file:/out/output',
  ];
}

/** ffmpeg's progress lines: the latest out_time in seconds (null before one), and whether it said it's done. */
function parseProgress(text) {
  const times = String(text).match(/^out_time_us=(\d+)$/gm);
  const last = times ? Number(times[times.length - 1].slice(12)) / 1e6 : null;
  return { seconds: Number.isFinite(last) ? last : null, end: /^progress=end$/m.test(String(text)) };
}

// ── Names ───────────────────────────────────────────────────────────────────
// What an archive is, by its name's end (longest first: .tar.gz before .gz).
const ARCHIVE_ENDS = Object.freeze(['.tar.gz', '.tar.xz', '.tar.bz2', '.tar.zst', '.tar.lz', '.tar.lzma', '.tgz', '.txz', '.tbz', '.tbz2', '.tzst',
  '.zip', '.7z', '.rar', '.tar', '.cpio', '.iso', '.xar', '.cab', '.lha', '.lzh', '.jar', '.apk', '.deb', '.rpm']);
/** The archive end of a name (lower case), or null. */
function archiveEnd(name) {
  const lower = String(name).toLowerCase();
  return ARCHIVE_ENDS.find(end => lower.endsWith(end) && lower.length > end.length) || null;
}
/** A name without its extension (a dotfile, or a name without one, as it is). */
function stemOf(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}
const extOf = name => { const dot = name.lastIndexOf('.'); return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''; };
/** A name cut to fit NAME_MAX (255 bytes) with `end` kept whole. */
function fitName(stem, end) {
  const letters = [...stem]; // whole characters: an emoji is two of JavaScript's
  let size = Buffer.byteLength(stem + end, 'utf8');
  while (size > 255 && letters.length) size -= Buffer.byteLength(letters.pop(), 'utf8');
  return letters.join('') + end;
}
/** What a conversion of `name` is called: its stem, the size's suffix, the new extension. */
const convertedName = (name, preset, size = null) => fitName(stemOf(name) + (SIZES[size]?.suffix ?? ''), `.${preset.ext}`);
/** The folder an archive is extracted into: its name without the archive's end. */
const extractedName = name => fitName(name.slice(0, name.length - (archiveEnd(name)?.length || 0)) || 'Extracted', '');
/** A zip of `names` (`folder`: the one item is a folder, kept whole: "photos.2024.zip"): one's own name, or "Archive" for several. */
function zipName(names, folder = false) {
  if (names.length !== 1) return 'Archive.zip';
  const base = folder ? names[0] : stemOf(names[0]);
  return fitName(base.replace(/^\.+/, '') || 'Archive', '.zip');
}

/** bsdtar's verbose lines (one per entry): how many. */
const countLines = text => (String(text).match(/\n/g) || []).length;

/**
 * Why bsdtar gave up on an archive, from what it said (English: the sandbox's
 * language): it has a password, the disk is full, or it isn't one it reads.
 */
function archiveProblem(said) {
  if (/incorrect passphrase|passphrase required|is encrypted|encryption (is )?not supported|encryption support unavailable|encrypted data is not/i.test(said)) return 'EPASSWORD';
  return /No space left on device/.test(said) ? 'ENOSPC' : 'EARCHIVE';
}

module.exports = { archiveProblem,
  PRESETS, SIZES, presetFor, convertCommand, parseProgress,
  ARCHIVE_ENDS, archiveEnd, stemOf, extOf, fitName, convertedName, extractedName, zipName, countLines,
};
