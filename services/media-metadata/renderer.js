/**
 * services/media-metadata/renderer.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Media metadata service — writing cover art into audio files. The writing
 * goes to this service's main.cjs through the route the consumer passes to
 * setInvoke(), same role as js/services/location.js: DOM-free,
 * feature-agnostic, callable by any plugin that needs this capability — not
 * owned by, or aware of, audio-player specifically.
 *
 * Audio Player is its consumer, but nothing here knows it exists.
 * readTags() is only a stand-in now (below).
 * ─────────────────────────────────────────────────────────────────────────────
 */

// ── Reaching the main process ────────────────────────────────────────────────
// This module is a library: it runs in whichever document imports it and
// reaches the service's IPC handlers only through the route its consumer
// passes in. From a frame (declare "invokes": ["service:media-metadata"]):
//
//   import atmos from 'atmos-sdk';
//   const metadata = await import(await atmos.library('service:media-metadata', 'renderer.js'));
//   metadata.setInvoke((channel, ...args) => atmos.invoke('service:media-metadata', channel, ...args));
//
// From the Atmos page, pass Core's bridge the same way (see Audio Player's
// src/media-metadata.js).
let _invoke = null;

/** Route this module's main-process calls through `fn(channel, ...args)`. */
export function setInvoke(fn) {
  if (typeof fn !== 'function') throw new TypeError('media-metadata: setInvoke needs a function');
  _invoke = fn;
}

/**
 * Write cover art into an audio file's metadata (embedded APIC/PICTURE
 * frame where supported, sidecar cover.jpg/png otherwise).
 *
 * @param {string} filePath    - Absolute OS path to the audio file.
 * @param {string} imageBase64 - Base64-encoded image bytes.
 * @param {string} mimeType    - e.g. 'image/jpeg' or 'image/png'.
 * @returns {Promise<{ok:boolean, sidecar?:boolean, ext?:string, error?:string}>}
 */
export function writeCoverArt(filePath, imageBase64, mimeType) {
  if (!_invoke) {
    return Promise.resolve({ ok: false, error: 'writeCoverArt not available (no route to the main process; call setInvoke())' });
  }
  return _invoke('write-cover-art', filePath, imageBase64, mimeType);
}

/**
 * Tags aren't read here any more (1.0.5): always {}, as when a file couldn't
 * be read, so a caller falls back to the file name. This read the first
 * 256 KB of any audio file through the main process (read-file-bytes) and
 * parsed it with jsmediatags; nothing called it since Audio Player reads
 * tags in its own main process (its src/tag-reader.cjs), so the handler and
 * the parser went. Kept so a consumer that still imports it doesn't break.
 *
 * @param {string} _filePath - Absolute OS path to the audio file.
 * @returns {Promise<object>} {}
 */
export async function readTags(_filePath) {
  return {};
}

// Future: export function readCoverArt(filePath) { ... }
// (raw embedded picture → data URL, no cropping/resizing — for consumers
// that want the original image rather than library.js's grid-shaped thumbnail)
