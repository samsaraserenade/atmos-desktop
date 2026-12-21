'use strict';
/**
 * Atmos Files' tools (docs/ATMOS_FILES.md, "Tools"; 10 Dec 2026): what a
 * file can be turned into, and the archives. Pure: the presets, the
 * commands, the names; files-host.cjs runs them.
 *
 *   convert    a picture, a video or a song into another format (or smaller),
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

const map = (...streams) => streams.flatMap(stream => ['-map', stream]);
const VIDEO_AV = map('0:v:0', '0:a:0?');
const H264 = ['-c:v', 'libx264', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac'];
// Width and height even (yuv420p's rule), never scaled up.
const fit = px => `scale=w='min(${px},iw)':h='min(${px},ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2`;

/**
 * What each kind of file can become: { id, label, ext (null: the input's own), suffix, format, args }.
 * `format` is ffmpeg's muxer; `args` go between the input and the output.
 */
const PRESETS = Object.freeze({
  video: Object.freeze([
    { id: 'mp4', label: 'MP4 video', ext: 'mp4', format: 'mp4', args: [...VIDEO_AV, ...H264, '-crf', '20', '-b:a', '192k', '-movflags', '+faststart'] },
    { id: 'webm', label: 'WebM video', ext: 'webm', format: 'webm', args: [...VIDEO_AV, '-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-row-mt', '1', '-c:a', 'libopus', '-b:a', '128k'] },
    { id: 'gif', label: 'GIF', ext: 'gif', format: 'gif', args: ['-filter_complex', "[0:v:0]fps=12,scale=w='min(640,iw)':h=-2:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse[out]", '-map', '[out]', '-an', '-loop', '0'] },
    { id: 'smaller', label: 'Smaller video', group: 'compress', ext: 'mp4', suffix: ' (smaller)', format: 'mp4', args: [...VIDEO_AV, '-vf', fit(1280), ...H264, '-crf', '28', '-b:a', '128k', '-movflags', '+faststart'] },
    { id: 'audio', label: 'Its sound as MP3', group: 'extract', ext: 'mp3', format: 'mp3', args: ['-map', '0:a:0', '-vn', '-c:a', 'libmp3lame', '-q:a', '2'] },
  ]),
  audio: Object.freeze([
    { id: 'mp3', label: 'MP3', ext: 'mp3', format: 'mp3', args: ['-map', '0:a:0', '-vn', '-c:a', 'libmp3lame', '-q:a', '2'] },
    { id: 'opus', label: 'Opus', ext: 'opus', format: 'ogg', args: ['-map', '0:a:0', '-vn', '-c:a', 'libopus', '-b:a', '160k'] },
    { id: 'flac', label: 'FLAC', ext: 'flac', format: 'flac', args: ['-map', '0:a:0', '-vn', '-c:a', 'flac'] },
    { id: 'wav', label: 'WAV', ext: 'wav', format: 'wav', args: ['-map', '0:a:0', '-vn', '-c:a', 'pcm_s16le'] },
  ]),
  image: Object.freeze([
    { id: 'png', label: 'PNG', ext: 'png', format: 'image2', args: ['-map', '0:v:0', '-frames:v', '1', '-c:v', 'png', '-update', '1'] },
    { id: 'jpg', label: 'JPEG', ext: 'jpg', format: 'image2', args: ['-map', '0:v:0', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '2', '-update', '1'] },
    { id: 'webp', label: 'WebP', ext: 'webp', format: 'image2', args: ['-map', '0:v:0', '-frames:v', '1', '-c:v', 'libwebp', '-quality', '90', '-update', '1'] },
    { id: 'half', label: 'Half the size', group: 'compress', ext: null, suffix: ' (half size)', format: 'image2', args: ['-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=trunc(iw/4)*2:trunc(ih/4)*2:flags=lanczos', '-update', '1'] },
  ]),
});
// A picture written at its own format (Half the size): the encoder for it, by extension.
const IMAGE_CODECS = Object.freeze({ png: ['-c:v', 'png'], jpg: ['-c:v', 'mjpeg', '-q:v', '2'], jpeg: ['-c:v', 'mjpeg', '-q:v', '2'], webp: ['-c:v', 'libwebp', '-quality', '90'], bmp: ['-c:v', 'bmp'], gif: ['-c:v', 'gif'] });

/** The preset `id` for a file of `kind`, or null. */
const presetFor = (kind, id) => PRESETS[kind]?.find(preset => preset.id === id) || null;

/**
 * ffmpeg's arguments (in the sandbox): `demuxer` the input's format (files-thumbs.cjs DEMUXERS),
 * `preset` one of PRESETS, `ext` the output's extension (a picture kept at its own format). Progress
 * as key=value lines on stdout (-progress pipe:1).
 */
function convertCommand(demuxer, preset, ext) {
  const own = preset.ext === null ? IMAGE_CODECS[ext] : [];
  if (!own) return null;
  return [
    'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-protocol_whitelist', 'file', '-f', demuxer, '-max_pixels', String(FFMPEG_MAX_PIXELS), '-i', 'file:/in/input',
    ...preset.args, ...own, '-map_metadata', '0',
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
  let out = stem;
  while (Buffer.byteLength(out + end, 'utf8') > 255 && out.length) out = out.slice(0, -1);
  return out + end;
}
/** What a conversion of `name` is called: its stem, the preset's suffix, the new extension. */
const convertedName = (name, preset) => fitName(stemOf(name) + (preset.suffix || ''), `.${preset.ext ?? extOf(name)}`);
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

module.exports = {
  PRESETS, IMAGE_CODECS, presetFor, convertCommand, parseProgress,
  ARCHIVE_ENDS, archiveEnd, stemOf, extOf, fitName, convertedName, extractedName, zipName, countLines,
};
