'use strict';
/**
 * What Atmos's own protocols (atmos-app://, atmos-ext://) serve from disk:
 * a file's type, and its bytes only when it really is a file inside the
 * folder it's served from; and a small file's bytes, no more than it may
 * be. Moved out of main.js so it can be unit-tested (protocol-files.test.cjs).
 */
const fs = require('fs');
const path = require('path');

// Extension → MIME lookup shared by every atmos-* protocol (the app shell,
// plugins, and services). Chromium silently refuses some assets served as
// application/octet-stream — notably stylesheets injected with
// `new URL('./x.css', import.meta.url)` — so every served type belongs here.
// Text types carry an explicit charset because the protocol handlers return
// raw bytes with no other encoding hint.
const MIME_BY_EXT = Object.freeze({
  '.html':  'text/html; charset=utf-8',
  '.js':    'text/javascript; charset=utf-8',
  '.mjs':   'text/javascript; charset=utf-8',
  '.cjs':   'text/javascript; charset=utf-8',
  '.css':   'text/css; charset=utf-8',
  '.json':  'application/json; charset=utf-8',
  '.txt':   'text/plain; charset=utf-8',
  '.png':   'image/png',
  '.jpg':   'image/jpeg',
  '.jpeg':  'image/jpeg',
  '.svg':   'image/svg+xml',
  '.gif':   'image/gif',
  '.webp':  'image/webp',
  '.avif':  'image/avif',
  '.ico':   'image/x-icon',
  '.woff':  'font/woff',
  '.woff2': 'font/woff2',
  '.ttf':   'font/ttf',
  '.otf':   'font/otf',
  '.mp3':   'audio/mpeg',
  '.wav':   'audio/wav',
  '.ogg':   'audio/ogg',
  '.mp4':   'video/mp4',
  '.webm':  'video/webm',
  '.wasm':  'application/wasm',
});

function mimeFor(filename) {
  return MIME_BY_EXT[path.extname(filename).toLowerCase()] || 'application/octet-stream';
}

/**
 * A file's bytes, or null when it's missing or not a file. With `root`,
 * only a file that really is inside it: a symbolic link (or junction)
 * pointing out of an extension's folder would otherwise serve whatever it
 * points at, which no fingerprint covers. One that stays inside is served
 * (a developer folder's node_modules may be links), and the fingerprint a
 * sandboxed extension is approved on hashes it as what it points to, under
 * its own name (extension-integrity.cjs listFiles).
 */
async function readServableFile(filePath, root = null) {
  try {
    if (root) {
      const [real, realRoot] = await Promise.all([fs.promises.realpath(filePath), fs.promises.realpath(root)]);
      const inside = path.relative(realRoot, real);
      if (!inside || inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) return null;
    }
    const stat = await fs.promises.stat(filePath);
    return stat.isFile() ? await fs.promises.readFile(filePath) : null;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

/**
 * A small file's bytes, read at once (a community panel's icon, as main.js
 * lists the panel windows): null when it's missing, isn't a file, or is
 * over `max` bytes, which are all that's ever read of it, should it grow
 * meanwhile. Never waits on a pipe.
 */
function readFileAtMost(filePath, max) {
  let fd;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > max) return null;
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
  try {
    const bytes = Buffer.alloc(max + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = fs.readSync(fd, bytes, length, bytes.length - length, length);
      if (!read) break;
      length += read;
    }
    return length > max ? null : bytes.subarray(0, length);
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { MIME_BY_EXT, mimeFor, readServableFile, readFileAtMost };
