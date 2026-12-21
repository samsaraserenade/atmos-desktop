'use strict';
/**
 * Where the user's own wallpaper came from, for rev/wallpaper next: the file
 * they last chose (Settings' Choose…, the menu's Set Wallpaper…, rev/wallpaper
 * choose), and from it "the next one in the folder". Kept by the main
 * process in user data (wallpaper-source.json).
 *
 * The page names the file (the preload reads a chosen file's path:
 * webUtils.getPathForFile), so what the main process will do with it is
 * narrow: it remembers a path only if it is an absolute path to a regular
 * image or video file, and "next" reads only regular image and video files
 * (not links, not dot files) in that one folder. Nothing is ever written
 * there.
 *
 * Images are handed to the page as bytes (at most MAX_BYTES; the page keeps
 * its own copy). A video (MP4 or WebM, at most MAX_VIDEO_BYTES, its first
 * bytes what its name says) is never copied: it plays from where it is,
 * through the main process's atmos-wallpaper: scheme (`openVideo`), which
 * serves the one video remembered here and nothing else, read-only, a byte
 * range at a time.
 *
 * What else may make a file or an image the wallpaper (Atmos Files' and
 * Atmos Browser's Set as Wallpaper) asks `wallpaperKind` and `imageTypeOf`
 * first: by its first bytes, not its name alone.
 *
 * One video is Atmos's own: an animation set as the wallpaper from a page
 * becomes a WebM Core makes (web-host.cjs wallpaperVideo), which has no
 * place of its own. It's kept in `keptFolder` in user data (`keepVideo`)
 * and remembered and played from there like any other; the ones before it
 * are deleted once it shows (`pruneKept`), and all of them once the
 * wallpaper is something else you chose (`remember`).
 */
const fs = require('fs');
const path = require('path');
const { sniff } = require('../../system/files/host/files-media.cjs');

const MAX_BYTES = 128 * 1024 * 1024;
const MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024;
const IMAGE_TYPES = Object.freeze({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp',
});
const VIDEO_TYPES = Object.freeze({ '.mp4': 'video/mp4', '.webm': 'video/webm' });
const TYPES = Object.freeze({ ...IMAGE_TYPES, ...VIDEO_TYPES });
const typeOf = name => TYPES[path.extname(name).toLowerCase()] || null;
const isVideoName = name => Object.hasOwn(VIDEO_TYPES, path.extname(name).toLowerCase());
const usable = name => !name.startsWith('.') && !!typeOf(name);
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Whether a video's first bytes are what its type says: an MP4's "ftyp" box, a WebM's EBML header. */
function looksLike(type, head) {
  if (!Buffer.isBuffer(head) || head.length < 12) return false;
  if (type === 'video/mp4') return head.toString('latin1', 4, 8) === 'ftyp';
  if (type === 'video/webm') return head.readUInt32BE(0) === 0x1a45dfa3;
  return false;
}

const IMAGE_TYPE_SET = new Set(Object.values(IMAGE_TYPES));
/** An image's type by its first bytes, if Atmos's page draws it as the wallpaper (not SVG, not an icon): 'image/png'…, or null. */
function imageTypeOf(head) {
  const found = sniff(head);
  return found && IMAGE_TYPE_SET.has(found.type) ? found.type : null;
}

/**
 * Whether a file named `name` (no folder) whose first bytes are `head` can
 * be the wallpaper: { kind: 'image' | 'video', type }, or null. Its name one
 * the wallpaper takes (not a dot file), and its bytes that kind's: an image
 * as imageTypeOf reads it, a video as looksLike does.
 */
function wallpaperKind(name, head) {
  if (typeof name !== 'string' || !usable(name)) return null;
  if (isVideoName(name)) return looksLike(typeOf(name), head) ? { kind: 'video', type: typeOf(name) } : null;
  const type = imageTypeOf(head);
  return type ? { kind: 'image', type } : null;
}

/** A kept video's name (web-host.cjs gives the image's as a WebM's: `cat.webm`), made safe: no folders, no control characters, not a dot file, ending .webm. */
function keptName(name) {
  const base = String(name ?? '').replace(/\.webm$/i, '').replace(/[/\\\0-\x1f\x7f]/g, '_').replace(/^[.\s]+/, '').trim().slice(0, 120);
  return `${base || 'web-wallpaper'}.webm`;
}

// A file opened to be checked: read-only, never through a link, never waiting (a FIFO in its place opens at once, and isn't a file).
const OPEN_CHECKED = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
// The video wallpaper's check, kept this long: a playing one asks for a byte range every few seconds.
const VIDEO_CHECK_MS = 5000;

function createWallpaperSource({ file, keptFolder = null, fsImpl = fs, now = Date.now }) {
  // What wallpaper-source.json says, read once: only this process writes it.
  let remembered;
  let checked = null; // { path, video, until }: currentVideo's last answer
  function read() {
    if (remembered !== undefined) return remembered;
    try {
      const saved = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
      remembered = typeof saved?.path === 'string' && path.isAbsolute(saved.path) ? saved.path : null;
    } catch {
      remembered = null;
    }
    return remembered;
  }
  function write(value) {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    fsImpl.writeFileSync(`${file}.tmp`, JSON.stringify({ path: value }));
    fsImpl.renameSync(`${file}.tmp`, file);
    remembered = value;
    checked = null;
  }
  function forget() {
    try { fsImpl.rmSync(file, { force: true }); } catch { /* gone */ }
    remembered = null;
    checked = null;
  }

  /** A video's { path, name, type, size } from its open file's stat and first bytes, or null. */
  function videoOf(value, stat, head) {
    if (!stat.isFile() || stat.size < 12 || stat.size > MAX_VIDEO_BYTES) return null;
    const name = path.basename(value);
    const type = typeOf(name);
    return looksLike(type, head) ? { path: path.normalize(value), name, type, size: stat.size } : null;
  }
  const videoName = value => typeof value === 'string' && path.isAbsolute(value) && !value.includes('\0') && !path.basename(value).startsWith('.') && isVideoName(path.basename(value));

  /**
   * A video file as it is now: { path, name, type, size } if it is a regular
   * file (not a link), of a video type, at most MAX_VIDEO_BYTES, and begins
   * as that type does; else null.
   */
  function checkVideo(value) {
    if (!videoName(value)) return null;
    let fd = null;
    try {
      fd = fsImpl.openSync(value, OPEN_CHECKED);
      const stat = fsImpl.fstatSync(fd);
      if (!stat.isFile()) return null;
      const head = Buffer.alloc(16);
      fsImpl.readSync(fd, head, 0, 16, 0);
      return videoOf(value, stat, head);
    } catch {
      return null;
    } finally {
      if (fd !== null) try { fsImpl.closeSync(fd); } catch { /* closed */ }
    }
  }
  /** checkVideo off the main thread (fs.promises), for next's walk through a folder. */
  async function checkVideoLater(value) {
    if (!videoName(value)) return null;
    let handle = null;
    try {
      handle = await fsImpl.promises.open(value, OPEN_CHECKED);
      const stat = await handle.stat();
      if (!stat.isFile()) return null;
      const head = Buffer.alloc(16);
      await handle.read(head, 0, 16, 0);
      return videoOf(value, stat, head);
    } catch {
      return null;
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  /** Whether a path is one of keptFolder's. */
  const isKept = value => !!keptFolder && typeof value === 'string' && path.dirname(path.normalize(value)) === path.normalize(keptFolder);

  /**
   * The image or video the wallpaper came from (a path), or null (pasted,
   * an extension's): forgotten then. Returns whether it is kept. Anything
   * but a kept video deletes the kept ones (pruneKept): none is the
   * wallpaper now.
   */
  function remember(value) {
    if (value === null || value === undefined || value === '') {
      forget();
      pruneKept(null);
      return false;
    }
    if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0') || !usable(path.basename(value))) return false;
    if (isVideoName(value)) {
      const video = checkVideo(value);
      if (!video) return false;
      write(video.path);
      if (!isKept(video.path)) pruneKept(null);
      return true;
    }
    try {
      const stat = fsImpl.lstatSync(value);
      if (!stat.isFile()) return false;
    } catch {
      return false;
    }
    write(path.normalize(value));
    pruneKept(null);
    return true;
  }

  /**
   * A video Atmos made (a WebM's bytes) kept in keptFolder as `name` (made
   * a WebM's name, keptName), written to a temporary file and renamed, 0600
   * in a 0700 folder; not remembered yet. { path, name, type, size } as
   * checkVideo finds it, or null.
   */
  function keepVideo(name, bytes) {
    if (!keptFolder || !Buffer.isBuffer(bytes) || bytes.length > MAX_VIDEO_BYTES) return null;
    const target = path.join(keptFolder, keptName(name));
    const temporary = path.join(keptFolder, `.${path.basename(target)}.tmp`);
    try {
      fsImpl.mkdirSync(keptFolder, { recursive: true, mode: 0o700 });
      fsImpl.writeFileSync(temporary, bytes, { mode: 0o600 });
      fsImpl.renameSync(temporary, target);
    } catch {
      try { fsImpl.rmSync(temporary, { force: true }); } catch { /* gone */ }
      return null;
    }
    return checkVideo(target);
  }

  /** Every file in keptFolder deleted but `keep` (a path; null: all of them). */
  function pruneKept(keep) {
    if (!keptFolder) return;
    let names;
    try { names = fsImpl.readdirSync(keptFolder); } catch { return; }
    for (const name of names) {
      const full = path.join(keptFolder, name);
      if (keep && path.normalize(keep) === full) continue;
      try { if (fsImpl.lstatSync(full).isFile()) fsImpl.rmSync(full, { force: true }); } catch { /* gone */ }
    }
  }

  /** The video wallpaper remembered, still a good one: { path, name, type, size }, or null (checked again past VIDEO_CHECK_MS). */
  function currentVideo() {
    const current = read();
    if (!current || !isVideoName(current)) return null;
    if (checked && checked.path === current && now() < checked.until) return checked.video;
    const video = checkVideo(current);
    checked = { path: current, video, until: now() + VIDEO_CHECK_MS };
    return video;
  }

  /**
   * The next image or video in the folder (natural name order, wrapping
   * round), remembered as the current one: an image as { name, type, bytes },
   * a video as { name, type, video: true } (it plays from its place); or
   * { error }. Read with fs.promises: a big image or a slow folder never
   * holds the main thread.
   */
  async function next() {
    const current = read();
    if (!current) return { error: 'Choose a wallpaper from a folder first (rev/wallpaper choose).' };
    const folder = path.dirname(current);
    let entries;
    try { entries = await fsImpl.promises.readdir(folder, { withFileTypes: true }); } catch { return { error: 'The wallpaper’s folder isn’t there any more.' }; }
    const images = entries.filter(entry => entry.isFile() && usable(entry.name)).map(entry => entry.name).sort(natural.compare);
    if (!images.length) return { error: 'There are no images or videos in the wallpaper’s folder.' };
    const at = images.indexOf(path.basename(current));
    for (let step = 1; step <= images.length; step += 1) {
      const name = images[(at + step + images.length) % images.length];
      const full = path.join(folder, name);
      if (images.length > 1 && full === current) continue;
      if (isVideoName(name)) {
        const video = await checkVideoLater(full);
        if (!video) continue;
        write(video.path);
        return { name, type: video.type, video: true };
      }
      let bytes = null, handle = null;
      try {
        handle = await fsImpl.promises.open(full, OPEN_CHECKED);
        const stat = await handle.stat();
        if (stat.isFile() && stat.size <= MAX_BYTES) bytes = await handle.readFile();
      } catch { /* passed over */ } finally { await handle?.close().catch(() => {}); }
      if (!bytes || bytes.length > MAX_BYTES) continue;
      write(full);
      return { name, type: typeOf(name), bytes };
    }
    return { error: 'None of the images or videos in the wallpaper’s folder could be read.' };
  }

  /**
   * The remembered video for one request (the atmos-wallpaper: scheme): a
   * `Range` header (bytes=a-b, a-, -n) read as one range of it. Returns
   * { status: 200 | 206 | 404 | 416, headers, start, end, path } (start/end
   * inclusive, for a read stream), never a file other than the remembered video.
   */
  function openVideo(rangeHeader = null) {
    const video = currentVideo();
    if (!video) return { status: 404, headers: {} };
    const headers = { 'Content-Type': video.type, 'Accept-Ranges': 'bytes' };
    let start = 0, end = video.size - 1;
    if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match || (match[1] === '' && match[2] === '')) return { status: 416, headers: { ...headers, 'Content-Range': `bytes */${video.size}` } };
      if (match[1] === '') { start = Math.max(0, video.size - Number(match[2])); }
      else { start = Number(match[1]); if (match[2] !== '') end = Math.min(end, Number(match[2])); }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= video.size) return { status: 416, headers: { ...headers, 'Content-Range': `bytes */${video.size}` } };
      return { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${video.size}`, 'Content-Length': String(end - start + 1) }, start, end, path: video.path };
    }
    return { status: 200, headers: { ...headers, 'Content-Length': String(video.size) }, start, end, path: video.path };
  }

  return { remember, next, current: read, currentVideo, openVideo, keepVideo, pruneKept };
}

module.exports = { createWallpaperSource, imageTypeOf, wallpaperKind, keptName, MAX_BYTES };
