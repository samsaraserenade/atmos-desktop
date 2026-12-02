'use strict';
/**
 * Atmos Browser, main-process side: the web pages Core shows for an official
 * extension with "web": true in its permissions, under Core's policy
 * (web-policy.cjs) whatever the extension asks.
 *
 *   this file       the browser's two sessions (web-policy.cjs PARTITIONS) and
 *                   their handlers (permissions, downloads, certificates); the
 *                   policy on every web contents in them (navigation, pop-ups,
 *                   keys); the <webview> attach check for the Atmos page;
 *                   commands on a tab's contents; downloads; site settings
 *                   (web-settings.cjs); pop-up windows; favicons; links the
 *                   rest of Atmos opens, when the user asked for them here;
 *                   the ad and tracker blocker (web-adblock.cjs) on requests,
 *                   and the page channel its preload uses
 *   web-layer.js    in the Atmos page: one <webview> per open tab, placed
 *                   where the extension's panel says; relays between the
 *                   extension's frames (atmos.web) and here
 *
 * Every tab is a <webview> guest of the Atmos window. A page's contents are
 * addressed here by their webContents id; the page knows which tab that is.
 */
const path = require('path');
const fs = require('fs');
const { once } = require('events');
const { isIP } = require('net');
const tls = require('tls');
const zlib = require('zlib');
const policy = require('./web-policy.cjs');
const { createWebSettings } = require('./web-settings.cjs');
const { framePopup } = require('./web-popup-frame.cjs');
const { imageTypeOf } = require('./wallpaper-source.cjs');
// A wallpaper's pixels at most: Atmos Files' (its thumbnails' decoding limit), 20,000 a side, 100 million in all.
const { imageDimensions, MAX_SIDE: WALLPAPER_MAX_SIDE, MAX_PIXELS: WALLPAPER_MAX_PIXELS } = require('./files-thumbs.cjs');
const { webmVideo, isWebm } = require('./webm.cjs');

// Every tab and pop-up gets this preload, and no other: it gives
// window.chrome Chrome's members (Google's sign-in refuses a Chrome without
// them), asks for the ad blocker's styles and scriptlets for its own page,
// and says what plays in it (atmos.web 'media'), over the channels below. It
// holds nothing else.
const PAGE_PRELOAD = path.join(__dirname, 'web-page-preload.cjs');
const PAGE_FILTERS = 'atmos-web:page-filters';   // sync: as a page starts
const PAGE_TOKENS = 'atmos-web:page-tokens';     // the DOM's class names, ids, links
const PAGE_MEDIA = 'atmos-web:page-media';       // what plays in it
const MEDIA_CONTROL = 'atmos-web:media-control'; // Core to the page: play/pause, next, previous, seek
const TOKEN_MESSAGES = 400;                      // per page load (the preload stops there too: MAX_BATCHES)
const MEDIA_MESSAGES_PER_SECOND = 8;             // a page's reports of what plays
const ARTWORK_FETCHES = 4;                       // artwork downloads at once, all tabs (one per tab)
const ICON_FETCHES = 4;                          // site icons fetched at once, all tabs (one per tab: a newer one stops the one before)
const ICON_WAITING = 100;                        // …and waiting their turn
const ICON_FAILED_MS = 5 * 60_000;               // an icon that couldn't be fetched isn't asked for again this long
const TITLE_MS = 250;                            // a page's new titles passed on at most this often (a title ticker)
const POPUP_TITLE_MS = 1000;                     // …and a pop-up's (its bar is a page loaded again)
const LEAVE_INTENT_MS = 2000;                    // where a page was being sent, for "Leave site?" to send it there after asking
const LEAVE_BYPASS_MS = 5000;                    // "Leave" answered: the page's next objection within this is let go
const ARTWORK_DECODES = 4;                       // and waiting to be drawn
const USER_STARTED_MS = 5000;                    // a page that starts playing this soon after you acted in it: you started it
// Filter lists download in a session of their own (in memory, nothing in it).
const LISTS_PARTITION = 'atmos-browser-lists';
const MAX_LIST_BYTES = 16 * 1024 * 1024;
const STORAGE_FLUSH_MS = 30_000;                 // pages' storage and cookies to disk
const CLOSE_PAGE_MS = 3000;                      // a page's last events, before it's closed regardless
const PRIVATE_END_MS = 10_000;                   // clearing the private session, before new private pages go on regardless
const HTTPS_FALLBACK_MS = 3000;                  // an upgraded page with no answer by then loads over http (Chrome's)
const MEMORY_CHECK_MS = 30_000;                  // how often each tab's process is measured
const MEMORY_STEP_BYTES = 2 * 1024 ** 3;         // a 'memory' event at 2 GB, 4 GB, 6 GB…
const PERMISSION_WAIT_MS = 10 * 60 * 1000;
const EXTERNAL_WAIT_MS = 2 * 60 * 1000;
const ICON_DECODE_MS = 5000;
const ICON_DECODER_IDLE_MS = 60 * 1000;
const WALLPAPER_MAX_BYTES = 64 * 1024 * 1024;    // Set as Wallpaper on a page's image…
const WALLPAPER_FETCH_MS = 60_000;               // …and how long its fetch may take…
const WALLPAPER_DECODE_MS = 60_000;              // …and its decoding and reading back (wallpaperPng)…
const WALLPAPER_VIDEO_MS = 3 * 60_000;           // …or an animation's, made a video (wallpaperVideo)
const WALLPAPER_SLICE_BYTES = 8 * 1024 * 1024;   // its bytes handed to the decoder this much at a time
const WALLPAPER_BAND_BYTES = 16 * 1024 * 1024;   // and its pixels (or a video's frames) read back this much at a time
const WALLPAPER_KEY_US = 5_000_000;              // a key frame in the video every 5 s at most
const MAX_DOWNLOADS = 100;
const EXPECTED_DOWNLOAD_MS = 60 * 1000;          // a download Core asked a page for, before it starts
// Where Core runs its own script in a page (leaving fullscreen): a world of
// its own, so the page's scripts can't replace what it calls. Not Electron's
// (999) nor the ad blocker's scriptlets' (1024, web-page-preload.cjs).
const CORE_WORLD = 1025;

// Run in the icon decoder's page (see decodeIcon): the image drawn into a
// square canvas, fitted and centred (or, for artwork, filling it, cut to
// the middle), and its pixels back as base64 RGBA.
const DECODE_ICON = `(async (b64, type, size, cover) => {
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const blob = new Blob([bytes], { type });
  // Drawn on a canvas read back by the CPU (no GPU readback); decoded by createImageBitmap, else an <img>.
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const draw = (source, w, h) => {
    const scale = cover ? Math.max(size / w, size / h) : Math.min(size / w, size / h);
    context.clearRect(0, 0, size, size);
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, (size - w * scale) / 2, (size - h * scale) / 2, w * scale, h * scale);
  };
  const errors = [];
  let drawn = false;
  try {
    const bitmap = await createImageBitmap(blob);
    draw(bitmap, bitmap.width || size, bitmap.height || size);
    bitmap.close();
    drawn = true;
  } catch (error) { errors.push('createImageBitmap: ' + (error && error.message || error)); }
  if (!drawn) {
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      draw(image, image.naturalWidth || size, image.naturalHeight || size);
      drawn = true;
    } catch (error) { errors.push('img: ' + (error && error.message || error)); }
    finally { URL.revokeObjectURL(url); }
  }
  if (!drawn) throw new Error(errors.join('; '));
  const data = context.getImageData(0, 0, size, size).data;
  let text = '';
  for (let i = 0; i < data.length; i += 1) text += String.fromCharCode(data[i]);
  return btoa(text);
})`;
// Set as Wallpaper's image, in a decoder page of its own (see wallpaperPng):
// its bytes taken a slice at a time; then drawn at its own size on a canvas
// the page keeps, unless it's larger than a wallpaper may be (its size
// back either way); then its pixels read back as RGBA, a band of rows at a
// time. Decoded as icons are: createImageBitmap, else an <img>.
const WALLPAPER_TAKE = `((b64) => {
  const bytes = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(b64) : Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  (window.__atmosWallpaper ??= []).push(bytes);
  return bytes.length;
})`;
const WALLPAPER_DRAW = `(async (type, maxSide, maxPixels) => {
  const blob = new Blob(window.__atmosWallpaper || [], { type });
  window.__atmosWallpaper = null;
  const errors = [];
  let source = null;
  let width = 0;
  let height = 0;
  try {
    source = await createImageBitmap(blob);
    width = source.width;
    height = source.height;
  } catch (error) { errors.push('createImageBitmap: ' + (error && error.message || error)); }
  const url = source ? null : URL.createObjectURL(blob);
  try {
    if (!source) {
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        source = image;
        width = image.naturalWidth;
        height = image.naturalHeight;
      } catch (error) { errors.push('img: ' + (error && error.message || error)); }
    }
    if (!source || !width || !height) throw new Error(errors.join('; ') || 'no pixels');
    if (width > maxSide || height > maxSide || width * height > maxPixels) return [width, height];
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(source, 0, 0, width, height);
    window.__atmosWallpaper = context;
    return [width, height];
  } finally {
    if (source && source.close) source.close();
    if (url) URL.revokeObjectURL(url);
  }
})`;
const WALLPAPER_ROWS = `((y, rows) => window.__atmosWallpaper.getImageData(0, y, window.__atmosWallpaper.canvas.width, rows).data)`;
// WebCodecs fails with a DOMException, which doesn't come back from the page
// (executeJavaScript gives Core an empty object): an Error saying what it was.
const PAGE_ERROR = "throw new Error(error && error.name && error.name !== 'Error' ? error.name + ': ' + error.message : String(error && error.message || error));";
// Set as Wallpaper's animation, in a decoder page of its own on
// DECODER_URL (see wallpaperVideo), its bytes taken as a still's are
// (WALLPAPER_TAKE). Opened: WebCodecs' ImageDecoder reads it whole, and
// says how many frames it has; with more than one, its first frame's size
// too (each frame comes whole, what's under it already drawn in).
const ANIMATION_OPEN = `(async (type) => {
  try {
    const data = await new Blob(window.__atmosWallpaper || []).arrayBuffer();
    window.__atmosWallpaper = null;
    const decoder = new ImageDecoder({ data, type, preferAnimation: true });
    window.__atmosWallpaper = { decoder, frames: null };
    await decoder.tracks.ready;
    await decoder.completed;
    const track = decoder.tracks.selectedTrack;
    const frames = track ? track.frameCount : 0;
    if (frames < 2) return { frames };
    const { image } = await decoder.decode({ frameIndex: 0 });
    try { return { frames, width: image.displayWidth, height: image.displayHeight }; } finally { image.close(); }
  } catch (error) { ${PAGE_ERROR} }
})`;
// Then made a video: each frame drawn at the video's size on the
// background (video has no transparency here: what was see-through shows
// the background, as the desktop's own colour behind it would) and
// encoded by Chromium's VideoEncoder at its own time and for its own
// duration (a frame of 10 ms or less shows for 100 ms, as Chromium plays
// animated images). That is faster than it plays, and exactly timed. Its
// encoded frames are kept for Core to read; back: how long it lasts and
// how many there are, or { over } as soon as it's longer than `maxUs` or
// larger than `maxBytes`. A frame that won't decode after the first ends
// it there, as a browser stops on it.
const ANIMATION_ENCODE = `(async (width, height, codec, bitrate, background, maxUs, maxBytes, keyUs) => {
  const state = window.__atmosWallpaper;
  const count = state.decoder.tracks.selectedTrack.frameCount;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { alpha: false });
  context.imageSmoothingQuality = 'high';
  const frames = [];
  let bytes = 0;
  let failed = null;
  const encoder = new VideoEncoder({
    output: chunk => {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) return;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      frames.push({ time: chunk.timestamp, key: chunk.type === 'key', data });
    },
    error: error => { failed = error; },
  });
  try {
    encoder.configure({ codec, width, height, bitrate, bitrateMode: 'variable', latencyMode: 'quality', alpha: 'discard' });
    let at = 0;
    let lastKey = -Infinity;
    for (let index = 0; index < count; index += 1) {
      let image;
      try { ({ image } = await state.decoder.decode({ frameIndex: index })); } catch (error) { if (index) break; throw error; }
      let duration = image.duration || 0;
      if (duration <= 10000) duration = 100000;
      try {
        if (at + duration > maxUs) return { over: 'duration' };
        context.fillStyle = background;
        context.fillRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);
      } finally { image.close(); }
      const frame = new VideoFrame(canvas, { timestamp: at, duration });
      const keyFrame = at - lastKey >= keyUs;
      if (keyFrame) lastKey = at;
      try { encoder.encode(frame, { keyFrame }); } finally { frame.close(); }
      at += duration;
      // A few frames ahead of the encoder at most (each is a canvas's worth); looked at again every 100 ms regardless.
      while (encoder.encodeQueueSize > 4 && !failed) await new Promise(resolve => { encoder.addEventListener('dequeue', resolve, { once: true }); setTimeout(resolve, 100); });
      if (failed) throw failed;
      if (bytes > maxBytes) return { over: 'bytes' };
    }
    await encoder.flush();
    if (bytes > maxBytes) return { over: 'bytes' };
    state.frames = frames;
    return { duration: at, frames: frames.length };
  } catch (error) { ${PAGE_ERROR} } finally {
    if (encoder.state !== 'closed') encoder.close();
    state.decoder.close();
  }
})`;
// And read back, from frame `from`, about `budget` bytes of them at a time.
const ANIMATION_FRAMES = `((from, budget) => {
  const frames = window.__atmosWallpaper.frames;
  const out = [];
  let bytes = 0;
  for (let index = from; index < frames.length && (!out.length || bytes + frames[index].data.length <= budget); index += 1) {
    out.push(frames[index]);
    bytes += frames[index].data.length;
  }
  return out;
})`;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ICON_ACCEPT = 'image/webp,image/png,image/jpeg,image/gif;q=0.9,image/*;q=0.5,*/*;q=0.1';
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const EDIT_ACTIONS = new Set(['undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll']);

/** Certificates Core's own requests over Node trust: Node's and the system's, as atmos.fetch() has them (extension-fetch.cjs). */
let trustedCa = null;
function systemCa() {
  if (trustedCa === null) {
    try {
      trustedCa = typeof tls.getCACertificates === 'function'
        ? [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])] : undefined;
    } catch { trustedCa = undefined; }
  }
  return trustedCa;
}

/**
 * `fn` at once, and then at most once every `ms`: calls meanwhile are one
 * call at the end of it. For what a page can change as fast as it likes.
 */
function everyAtMost(ms, fn) {
  let timer = null;
  let again = false;
  const later = () => {
    timer = null;
    if (!again) return;
    again = false;
    run();
  };
  const run = () => {
    fn();
    timer = setTimeout(later, ms);
    timer.unref?.();
  };
  return () => { if (timer) again = true; else run(); };
}

const wallpaperFits = ({ width, height }) => width <= WALLPAPER_MAX_SIDE && height <= WALLPAPER_MAX_SIDE && width * height <= WALLPAPER_MAX_PIXELS;
const tooLargeForWallpaper = ({ width, height }) => `That image is ${width} × ${height} pixels: the wallpaper takes at most ${WALLPAPER_MAX_SIDE.toLocaleString('en-GB')} a side and ${WALLPAPER_MAX_PIXELS / 1e6} million in all`;
// What a decoder page's script threw, as the user is told it.
const decoderError = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': /, '').replace(/^Error: /, '').slice(0, 200);

/**
 * An 8-bit RGBA PNG, `width` × `height`, its rows read a band at a time
 * (`band(y, rows)`: RGBA, as a canvas gives them) and compressed off this
 * thread (zlib's pool). The rows go unfiltered: the PNG's pixels are
 * exactly those read.
 */
async function rgbaPng(width, height, band) {
  const stride = width * 4;
  const step = Math.max(1, Math.floor(WALLPAPER_BAND_BYTES / stride));
  // Its fastest: you're waiting for it, and it's barely larger (a 24 MP photo took 2.6 s, not 4.5, and was 4% larger).
  const deflate = zlib.createDeflate({ level: zlib.constants.Z_BEST_SPEED });
  const compressed = [];
  let length = 0;
  deflate.on('data', chunk => { compressed.push(chunk); length += chunk.length; });
  const ended = once(deflate, 'end');
  ended.catch(() => {}); // awaited below; its error is the one thrown
  try {
    for (let y = 0; y < height; y += step) {
      const rows = Math.min(step, height - y);
      const pixels = await band(y, rows);
      if (!ArrayBuffer.isView(pixels) || pixels.byteLength !== rows * stride) throw new Error('its pixels came back wrong');
      const data = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
      // Each row after its filter type: 0, none.
      const lines = Buffer.alloc(rows * (stride + 1));
      for (let row = 0; row < rows; row += 1) data.copy(lines, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
      if (!deflate.write(lines)) await once(deflate, 'drain');
    }
    deflate.end();
    await ended;
  } catch (error) {
    deflate.destroy();
    throw error;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits a channel
  header[9] = 6; // RGBA; deflate, the one filter method, not interlaced (0s)
  // Written straight into the file: the image data isn't copied twice.
  const out = Buffer.allocUnsafe(PNG_SIGNATURE.length + (12 + header.length) + (12 + length) + 12);
  let at = PNG_SIGNATURE.copy(out, 0);
  const chunk = (type, parts) => {
    const start = at;
    at = out.writeUInt32BE(parts.reduce((sum, part) => sum + part.length, 0), at);
    at += out.write(type, at, 'latin1');
    for (const part of parts) at += part.copy(out, at);
    at = out.writeUInt32BE(zlib.crc32(out.subarray(start + 4, at)) >>> 0, at);
  };
  chunk('IHDR', [header]);
  chunk('IDAT', compressed);
  chunk('IEND', []);
  return out;
}

/**
 * `openFile(real, stat)`: Atmos Files' Open (files-open.cjs createOpener's
 * open, `real` a path as a byte string), which main gives on Linux, where
 * Open on a download goes through it instead of shell.openPath. `http` and
 * `https`: Node's (requestPinned; tests give their own). `refuseWeb`:
 * Chromium's sandbox isn't running (chromium-sandbox.cjs webRefusal: its
 * { title, detail }), so no web page loads, whatever asks (below), and the
 * web layer says why where a page would show.
 * `setWallpaper({ name, type, bytes, video })`: Set as Wallpaper's image
 * (Core's PNG) or video (Core's WebM, `video` true) to the desktop;
 * `wallpaperBackground()`: the desktop's colour now ("#rrggbb"), what an
 * animation's see-through parts become in its video.
 */
function createWebHost({ app, session, net, BrowserWindow, WebContentsView, nativeImage, webContents, shell, ipcMain, utilityProcess, dialog, isAppUrl, userData, isWebExtension = () => false, mayHostWeb = null, actsFor = () => true, setWallpaper = null, wallpaperBackground = null, openFile = null, refuseWeb = null, http = require('http'), https = require('https'), testOptions = {} }) {
  const settings = createWebSettings({ dir: path.join(userData, 'browser') });
  // Without Chromium's sandbox a bug in a page's renderer is code execution
  // as you, so no page loads: every
  // navigation, frame, redirect and pop-up is refused with this as the
  // reason (web-policy.cjs noPages); the browser's sessions cancel every
  // request in case anything gets past that; links from the rest of Atmos go
  // to the system's browser; and nothing a site sent is decoded (icons,
  // artwork, Set as Wallpaper). Tabs still open, at about:blank.
  const noPages = refuseWeb ? String(refuseWeb.title) : null;
  // Chrome's user agent wherever none is set by a session or a page, not Electron's: a cross-site
  // frame in a process of its own (a Cloudflare check's, challenges.cloudflare.com) and service and
  // shared workers took Electron's, so a check passed as Electron and the page reloaded as Chrome,
  // and Cloudflare asked again, and again (12 Oct, disboard.org). The browser's sessions set it too (below).
  if (app) app.userAgentFallback = policy.chromeUserAgent();
  const openExternal = shell.openExternal.bind(shell); // the system's, before Core routes it (routeShell)
  const ownerFile = path.join(userData, 'browser', 'owner.json');
  let atmosWindow = null;
  // Which windows of Atmos's page may hold web pages and drive them: main
  // answers from their roles (window-roles.cjs); without it, the one window.
  const hostsWeb = contents => !!contents && (mayHostWeb
    ? mayHostWeb(contents) === true
    : !!atmosWindow && contents === atmosWindow.webContents);
  let linkListener = null; // the extension ("plugin:<id>") listening for links, while its frames run
  let linkContents = null;  // …and the window its frames are in
  let nextId = 1;
  // Every contents in the browser's sessions: the tabs (<webview> guests of
  // the Atmos window) and the pop-up windows they opened.
  const live = new Map();            // webContents id -> { private, tab }
  const permissionRequests = new Map(); // request id -> { guestId, origin, names, private, callback, timer }
  const externalRequests = new Map();   // request id -> { guestId, url, timer }
  const downloads = new Map();       // download id -> { item, record }
  // Automatic https: hosts found to have none (each session its own, this
  // run only), and each tab's page being tried over https.
  const httpOnly = { ordinary: new Set(), private: new Set() };
  const upgrades = new Map();        // webContents id -> { host, httpUrl, redirects, timer, downgrade }
  // Addresses a secure page opened in a new tab (open-tab), until when: a
  // download that tab starts before it has a page of its own was the
  // secure page's (insecure download blocking judges by who started it).
  const secureOpeners = new Map();    // address -> until when
  const memoryLevels = new Map();    // tab's webContents id -> the last 'memory' step it was told about
  const faviconCache = new Map();    // "private|url" -> data URL
  const artworkCache = new Map();    // "private|url" -> data URL (a JPEG Core drew)
  const mediaOf = new Map();         // webContents id -> { report, artworkKey, artwork, fetch, rate: { at, count }, held, heldTimer }
  const blockedByTab = new Map();    // webContents id -> { count, hosts: Map(host -> n), timer }
  const tokenBudget = new Map();     // webContents id -> page-token messages left for this page
  const navigations = new Map();     // webContents id -> its page navigations started (the token budget's)
  const budgetFor = new Map();       // webContents id -> the navigation its token budget was armed for
  const closing = new Set();         // webContents ids Atmos is closing (closePage)
  const sleeping = new Map();        // webContents id -> settle(closed): a page asked to let go (sleepPage)
  const SLEEP_PAGE_MS = 10_000;      // …and how long it may take to answer
  // What a page may do because the user just used it (web-policy.cjs):
  // pop-ups, and links Atmos opens here coming to the front ('atmos', the
  // Atmos window's own input).
  const activations = policy.createActivations();
  const downloadReady = new Set();   // webContents ids that may start one download on their own
  const expectedDownloads = new Map(); // "id\nurl" -> until when: downloads Core asked for (a menu's Save)
  const leaveRefusedAt = new Map();  // webContents id -> when "Leave site?" was last answered Cancel
  const leaveIntents = new Map();    // webContents id -> { go(): send it there again, at }: where it was last being sent
  const leaveBypass = new Map();     // webContents id -> when "Leave" was answered: its next objection is let go
  const leaveAsking = new Set();     // webContents ids with a "Leave site?" up
  const coreActedAt = new Map();     // webContents id -> when the user last moved it from the browser (address bar, Back…)
  let quitting = false;              // Atmos is quitting: its windows close next
  let privateEnding = null;          // the last private browsing's session being cleared (endPrivateSession)
  const endsPrivate = new Set();     // webContents ids whose closing ended private browsing (closePage)
  const popupNames = new Map();      // a pop-up's name (window.open's target) -> { contents, opener: the tab's id }
  // The blocker's count since it last saved (up to 30 s) too (28 Oct: it was lost on quit), its hourly check stopped.
  app.on('before-quit', () => { quitting = true; settings.flush(); adblock?.flush(); adblock?.stop(); });
  let adblock = null;                // web-adblock.cjs, made with the sessions

  // The browser's two sessions, made and set up the first time a page
  // attaches (configureSessions), never before: an Atmos without a web
  // extension doesn't get a browser partition's databases on disk.
  let webSessions = null; // { ordinary, private: this private browsing's, privatePartition: its name }
  // Every private browsing's session this run (endPrivateSession starts a new one): pages may still be closing in the last.
  const privateSessions = new Set();
  let privateBrowsings = 0;
  const isWebSession = candidate => !!candidate && !!webSessions && (candidate === webSessions.ordinary || privateSessions.has(candidate));
  const isPrivateSession = candidate => !!candidate && privateSessions.has(candidate);

  /**
   * The window a page's events go to: the one holding its tab (the Atmos
   * window, or in the Atmos session with the shell's windows, Atmos
   * Browser's own); what belongs to no tab (a link from the rest of Atmos, a
   * pop-up's download), the window of the extension listening for links.
   */
  function hostFor(guestId) {
    const guest = guestId === null ? null : webContents.fromId(guestId);
    const host = guest && !guest.isDestroyed() ? guest.hostWebContents : null;
    if (host && !host.isDestroyed() && hostsWeb(host)) return host;
    if (linkContents && !linkContents.isDestroyed() && hostsWeb(linkContents)) return linkContents;
    return atmosWindow && !atmosWindow.isDestroyed() && !atmosWindow.webContents.isDestroyed() ? atmosWindow.webContents : null;
  }
  const windowFor = guestId => { const host = hostFor(guestId); return (host && BrowserWindow.fromWebContents(host)) || null; };
  function send(guestId, type, payload = {}) {
    hostFor(guestId)?.send('web:event', guestId, type, payload);
  }

  // ── What a tab's contents are doing ───────────────────────────────────────
  function state(contents) {
    const history = contents.navigationHistory;
    return {
      url: contents.getURL(),
      title: contents.getTitle(),
      loading: contents.isLoading(),
      canGoBack: history.canGoBack(),
      canGoForward: history.canGoForward(),
      audible: contents.isCurrentlyAudible(),
      muted: contents.isAudioMuted(),
      zoom: Math.round(contents.getZoomFactor() * 100) / 100,
      secure: /^https:/i.test(contents.getURL()),
      blocked: blockedByTab.get(contents.id)?.count || 0,
      shield: shieldOf(contents),
    };
  }
  const sendState = contents => { if (!contents.isDestroyed()) send(contents.id, 'state', state(contents)); };

  function hostOf(url) { try { return new URL(url).host; } catch { return ''; } }

  /** A page's own zoom per site (Chromium shares it between tabs of a site; this keeps it across starts). */
  function applyZoom(contents) {
    const host = hostOf(contents.getURL());
    if (!host) return;
    const factor = settings.zoom(host, { private: isPrivateSession(contents.session) });
    if (Math.abs(contents.getZoomFactor() - factor) > 0.001) contents.setZoomFactor(factor);
  }
  function zoom(contents, direction) {
    const factor = policy.nextZoom(contents.getZoomFactor(), direction);
    contents.setZoomFactor(factor);
    settings.setZoom(hostOf(contents.getURL()), factor, { private: isPrivateSession(contents.session) });
    sendState(contents);
    return factor;
  }

  // ── Site icons ────────────────────────────────────────────────────────────
  // An icon is the site's own image data, so it's decoded in a renderer of
  // its own: sandboxed, in a session with no network and nothing else in it
  // (policy.ICON_PARTITION), not in the browser's UI frames (which can do
  // more than a page can) nor here. What comes back is 32×32 pixels, which
  // Core encodes as a PNG itself; that's all the extension ever gets. A
  // decoder bug in an icon reaches nothing more than that throwaway page.
  let iconDecoder = null; // { view, ready, idle }
  let iconQueue = Promise.resolve();
  let iconsWaiting = 0;

  function closeIconDecoder() {
    const decoder = iconDecoder;
    iconDecoder = null;
    if (!decoder) return;
    clearTimeout(decoder.idle);
    try { if (!decoder.view.webContents.isDestroyed()) decoder.view.webContents.close(); } catch { /* gone */ }
  }

  /**
   * A blank page to decode images in: sandboxed, in ICON_PARTITION.
   * { view, ready }. `secure`: on policy.DECODER_URL, an empty page of
   * Core's (a secure context, for WebCodecs), not about:blank.
   */
  function decoderPage({ secure = false } = {}) {
    // Without the sandbox a decoder bug would be code execution as you.
    if (noPages) throw new Error(noPages);
    const ses = session.fromPartition(policy.ICON_PARTITION);
    if (!ses.__atmosIconSession) {
      ses.__atmosIconSession = true;
      ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !/^(blob|data):/i.test(details.url) && details.url !== 'about:blank' && details.url !== policy.DECODER_URL }));
      ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      ses.setPermissionCheckHandler(() => false);
      ses.protocol.handle(policy.DECODER_SCHEME, request => (request.url === policy.DECODER_URL
        ? new Response('<!doctype html><meta charset="utf-8">', { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'", 'Cache-Control': 'no-store' } })
        : new Response(null, { status: 404 })));
    }
    const view = new WebContentsView({
      webPreferences: {
        partition: policy.ICON_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false,
        webSecurity: true, webgl: false, plugins: false, spellcheck: false, backgroundThrottling: false,
      },
    });
    return { view, ready: view.webContents.loadURL(secure ? policy.DECODER_URL : 'about:blank') };
  }

  function iconDecoderPage() {
    if (iconDecoder && !iconDecoder.view.webContents.isDestroyed()) return iconDecoder;
    const decoder = { ...decoderPage(), idle: null };
    decoder.view.webContents.on('render-process-gone', () => { if (iconDecoder === decoder) iconDecoder = null; });
    iconDecoder = decoder;
    return decoder;
  }

  /**
   * `bytes` of an image (`type` image/…): a data URL made by Core from its
   * pixels, or null. An icon: 32×32, fitted, a PNG; `artwork`: filling
   * ARTWORK_SIZE², a JPEG.
   */
  async function decodeIcon(bytes, type, { artwork = false, why = null } = {}) {
    if (noPages) return null;
    const size = artwork ? policy.ARTWORK_SIZE : policy.ICON_SIZE;
    const decoder = iconDecoderPage();
    clearTimeout(decoder.idle);
    let timer;
    try {
      await decoder.ready;
      const script = `${DECODE_ICON}(${JSON.stringify(bytes.toString('base64'))}, ${JSON.stringify(type)}, ${size}, ${artwork})`;
      const answer = await Promise.race([
        decoder.view.webContents.executeJavaScript(script),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('the icon took too long')), ICON_DECODE_MS); }),
      ]);
      const bitmap = policy.iconBitmap(typeof answer === 'string' ? Buffer.from(answer, 'base64') : null, size);
      if (!bitmap) return null;
      const image = nativeImage.createFromBitmap(bitmap, { width: size, height: size });
      const encoded = artwork ? image.toJPEG(85) : image.toPNG();
      return encoded.length ? `data:image/${artwork ? 'jpeg' : 'png'};base64,${encoded.toString('base64')}` : null;
    } catch (error) {
      if (why) why.reason = String(error?.message || error).replace(/^Error invoking remote method '[^']+': /, '').replace(/^Error: /, '').slice(0, 200);
      // Stuck or broken: a new page next time.
      closeIconDecoder();
      return null;
    } finally {
      clearTimeout(timer);
      if (iconDecoder === decoder) {
        decoder.idle = setTimeout(closeIconDecoder, ICON_DECODER_IDLE_MS);
        decoder.idle.unref?.();
      }
    }
  }

  /**
   * Set as Wallpaper's image drawn again by Core, as a site icon is: decoded
   * in a page of its own (decoderPage: sandboxed, no network), at its own
   * size and at most WALLPAPER_MAX_SIDE a side and WALLPAPER_MAX_PIXELS in
   * all, and its pixels made a PNG here (rgbaPng: lossless, so the
   * wallpaper looks as the image did). Atmos's page then decodes Core's
   * PNG, now and as it starts each time after, never the site's bytes. The
   * page is closed when it's done. Throws what to tell the user.
   */
  async function wallpaperPng(bytes, type) {
    const decoder = wallpaperDecoder({ ms: WALLPAPER_DECODE_MS });
    const unreadable = error => new Error(`That image couldn’t be read (${decoderError(error)})`);
    try {
      let size;
      try {
        await decoder.take(bytes);
        size = await decoder.run(`${WALLPAPER_DRAW}(${JSON.stringify(type)}, ${WALLPAPER_MAX_SIDE}, ${WALLPAPER_MAX_PIXELS})`);
      } catch (error) { throw unreadable(error); }
      const [width, height] = Array.isArray(size) ? size : [];
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw unreadable('it has no size');
      if (!wallpaperFits({ width, height })) throw new Error(tooLargeForWallpaper({ width, height }));
      try {
        return await rgbaPng(width, height, (y, rows) => decoder.run(`${WALLPAPER_ROWS}(${y}, ${rows})`));
      } catch (error) { throw unreadable(error); }
    } finally {
      decoder.close();
    }
  }

  /**
   * Set as Wallpaper's animation made a video by Core: decoded in a page of
   * its own (decoderPage on DECODER_URL: sandboxed, no network; WebCodecs'
   * ImageDecoder, each frame whole with its duration), at most
   * WALLPAPER_MAX_SIDE a side and WALLPAPER_MAX_PIXELS in all, and at most
   * WALLPAPER_VIDEO_MAX_FRAMES frames; each frame drawn there on the
   * desktop's colour (wallpaperBackground, else black: video has no
   * transparency here) at the video's size (policy.wallpaperVideoSize: 4K
   * at most) and encoded by Chromium's own VP9 encoder (VideoEncoder), for
   * a minute at most. Core takes the encoded frames back, checks them
   * (policy.wallpaperVideoFrames), and writes the WebM itself (webm.cjs),
   * at most WALLPAPER_VIDEO_MAX_BYTES. Atmos's page then decodes that
   * video, never the site's bytes: a stream Chromium's encoder made, in a
   * file Core wrote. Null for an "animation" of one frame (a still:
   * wallpaperPng). The page is closed when it's done. Throws what to tell
   * the user.
   */
  async function wallpaperVideo(bytes, type) {
    const decoder = wallpaperDecoder({ secure: true, ms: WALLPAPER_VIDEO_MS });
    const unreadable = error => new Error(`That image couldn’t be read (${decoderError(error)})`);
    const unmade = error => new Error(`That animation couldn’t be made a video (${decoderError(error)})`);
    const tooLarge = () => new Error(`That animation makes a video of more than ${policy.WALLPAPER_VIDEO_MAX_BYTES / 1024 / 1024} MB: too large for the wallpaper`);
    try {
      let opened;
      try {
        await decoder.take(bytes);
        opened = await decoder.run(`${ANIMATION_OPEN}(${JSON.stringify(type)})`);
      } catch (error) { throw unreadable(error); }
      const frames = opened?.frames;
      if (!Number.isSafeInteger(frames) || frames < 1) throw unreadable('it has no frames');
      if (frames === 1) return null;
      if (frames > policy.WALLPAPER_VIDEO_MAX_FRAMES) {
        throw new Error(`That animation has ${frames.toLocaleString('en-GB')} frames: the wallpaper takes at most ${policy.WALLPAPER_VIDEO_MAX_FRAMES.toLocaleString('en-GB')}`);
      }
      const { width, height } = opened;
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw unreadable('it has no size');
      if (!wallpaperFits({ width, height })) throw new Error(tooLargeForWallpaper({ width, height }));
      const size = policy.wallpaperVideoSize(width, height);
      const colour = String(wallpaperBackground?.() ?? '');
      const background = /^#[0-9a-f]{6}$/i.test(colour) ? colour : '#000000';
      let made;
      try {
        made = await decoder.run(`${ANIMATION_ENCODE}(${size.width}, ${size.height}, ${JSON.stringify(policy.WALLPAPER_VIDEO_CODEC)}, ${policy.wallpaperVideoBitrate(size)}, ${JSON.stringify(background)}, ${policy.WALLPAPER_VIDEO_MAX_MS * 1000}, ${policy.WALLPAPER_VIDEO_MAX_BYTES}, ${WALLPAPER_KEY_US})`);
      } catch (error) { throw unmade(error); }
      if (made?.over === 'duration') throw new Error(`That animation lasts more than a minute: the wallpaper takes at most ${policy.WALLPAPER_VIDEO_MAX_MS / 1000} seconds`);
      if (made?.over === 'bytes') throw tooLarge();
      let file;
      try {
        const count = made?.frames;
        if (!Number.isSafeInteger(count) || count < 1 || count > frames) throw new Error('its frames came back wrong');
        // Its frames back a batch at a time; never more than the video may hold.
        const chunks = [];
        let total = 0;
        while (chunks.length < count) {
          const batch = await decoder.run(`${ANIMATION_FRAMES}(${chunks.length}, ${WALLPAPER_BAND_BYTES})`);
          if (!Array.isArray(batch) || !batch.length || chunks.length + batch.length > count) throw new Error('its frames came back wrong');
          for (const chunk of batch) total += ArrayBuffer.isView(chunk?.data) ? chunk.data.byteLength : 0;
          if (total > policy.WALLPAPER_VIDEO_MAX_BYTES) throw new Error('the video is too large');
          chunks.push(...batch);
        }
        const checked = policy.wallpaperVideoFrames(chunks, made.duration);
        file = webmVideo({ codec: 'vp9', width: size.width, height: size.height, ...checked });
      } catch (error) { throw unmade(error); }
      if (file.length > policy.WALLPAPER_VIDEO_MAX_BYTES) throw tooLarge();
      if (!isWebm(file)) throw unmade('the file isn’t a WebM');
      return file;
    } finally {
      decoder.close();
    }
  }

  /**
   * A decoder page of its own for one of Set as Wallpaper's images
   * (decoderPage; `secure`: on DECODER_URL): `take(bytes)` hands it the
   * image a slice at a time (WALLPAPER_TAKE); `run(script)` runs a script
   * there. Either gives up after `ms` in all, or when its renderer goes.
   * `close()` when done.
   */
  function wallpaperDecoder({ secure = false, ms }) {
    const { view, ready } = decoderPage({ secure });
    const page = view.webContents;
    let timer = null;
    const stopped = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('it took too long')), ms);
      page.once('render-process-gone', () => reject(new Error('its decoder stopped')));
    });
    stopped.catch(() => {});
    const run = script => Promise.race([page.executeJavaScript(script), stopped]);
    return {
      run,
      async take(bytes) {
        await Promise.race([ready, stopped]);
        for (let at = 0; at < bytes.length; at += WALLPAPER_SLICE_BYTES) {
          await run(`${WALLPAPER_TAKE}(${JSON.stringify(bytes.subarray(at, at + WALLPAPER_SLICE_BYTES).toString('base64'))})`);
        }
      },
      close() {
        clearTimeout(timer);
        try { if (!page.isDestroyed()) page.close(); } catch { /* gone */ }
      },
    };
  }

  /** At most `max` bytes of a response's body, or null if there are more. */
  async function readCapped(response, max) {
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > max) return null;
    const reader = response.body?.getReader();
    if (!reader) return null;
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) { void reader.cancel().catch(() => {}); return null; }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }

  /**
   * One request for an icon, without cookies: { image: { type, bytes } },
   * { redirect: url } (not followed: the caller checks it first), or null.
   * At most `maxBytes`, an image type.
   */
  function requestIcon(ses, url, maxBytes = policy.ICON_MAX_BYTES, signal = null, timeoutMs = 8000) {
    return new Promise(resolve => {
      if (signal?.aborted) { resolve(null); return; }
      let settled = false;
      let timer = null;
      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      let request;
      try {
        request = net.request({ url, session: ses, credentials: 'omit', useSessionCookies: false, redirect: 'manual' });
        // The kinds Core draws again surely: never AVIF, which servers that choose by Accept (YouTube's, Google's)
        // send Chrome, and which didn't decode in a session on 9 October.
        request.setHeader('Accept', ICON_ACCEPT);
      } catch { finish(null); return; }
      const stop = (why = null) => { try { request.abort(); } catch { /* done already */ } finish(why ? { failed: why } : null); };
      timer = setTimeout(() => stop(`no answer in ${Math.round(timeoutMs / 1000)} s`), timeoutMs);
      signal?.addEventListener('abort', stop, { once: true });
      // Not followed here (the request then ends): the caller checks where it goes first.
      request.on('redirect', (_status, _method, next) => finish({ redirect: String(next) }));
      request.on('response', response => {
        const header = response.headers['content-type'];
        const type = String(Array.isArray(header) ? header[0] : header || '').split(';')[0].trim().toLowerCase();
        if (response.statusCode < 200 || response.statusCode > 299) { stop(`HTTP ${response.statusCode}`); return; }
        if (!/^image\/[a-z0-9.+-]+$/.test(type)) { stop(`not an image (${type || 'no type'})`); return; }
        const chunks = [];
        let size = 0;
        response.on('data', chunk => {
          size += chunk.length;
          if (size > maxBytes) { stop(`larger than ${Math.round(maxBytes / 1024 / 1024)} MB`); return; }
          chunks.push(Buffer.from(chunk));
        });
        response.on('end', () => finish(size ? { image: { type, bytes: Buffer.concat(chunks) } } : { failed: 'empty' }));
        response.on('error', error => finish({ failed: error?.message || 'the answer broke off' }));
      });
      request.on('error', error => finish({ failed: error?.message || 'no answer' }));
      request.on('abort', () => finish(null));
      request.end();
    });
  }

  /**
   * One request for an image as requestIcon makes it, but over Node's
   * http(s), connected to `addresses` (the ones fetchIcon just checked for
   * `name`) and never to what the name resolves to by then: a name that
   * answers the check with a public address and the request with a local
   * one (DNS rebinding) still reaches only the public one. TLS checks the
   * certificate against the name, which is also the SNI. The same answers
   * as requestIcon's.
   */
  function requestPinned(url, name, addresses, maxBytes, signal, timeoutMs) {
    return new Promise(resolve => {
      if (signal?.aborted) { resolve(null); return; }
      let settled = false;
      let timer = null;
      let request = null;
      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      };
      const stop = (why = null) => { finish(why ? { failed: why } : null); try { request?.destroy(); } catch { /* done already */ } };
      const onAbort = () => stop();
      // net.connect's lookup: the checked addresses, whatever DNS says now.
      const lookup = (hostname, options, callback) => {
        if (typeof options === 'function') { callback = options; options = {}; }
        if (hostname !== name) { callback(Object.assign(new Error(`${hostname} wasn't checked`), { code: 'ENOTFOUND' })); return; }
        const found = addresses.map(address => ({ address, family: isIP(address) }));
        if (options?.all) callback(null, found); else callback(null, found[0].address, found[0].family);
      };
      try {
        const target = new URL(url);
        const secure = target.protocol === 'https:';
        request = (secure ? https : http).request({
          method: 'GET', host: name, port: Number(target.port) || (secure ? 443 : 80), path: `${target.pathname}${target.search}`,
          headers: { 'User-Agent': policy.chromeUserAgent(), Accept: ICON_ACCEPT, 'Accept-Encoding': 'gzip, deflate, br' },
          // A connection of its own: never one kept from another check.
          agent: false, lookup, ...(secure ? { servername: name, ca: systemCa() } : {}),
        });
      } catch { finish(null); return; }
      timer = setTimeout(() => stop(`no answer in ${Math.round(timeoutMs / 1000)} s`), timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      request.on('response', response => {
        const status = response.statusCode || 0;
        // Not followed here: the caller checks where it goes first.
        if (REDIRECTS.has(status) && response.headers.location) {
          let next = null;
          try { next = new URL(response.headers.location, url).href; } catch { /* nowhere */ }
          finish(next ? { redirect: next } : { failed: 'a redirect to nowhere' });
          stop();
          return;
        }
        const type = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (status < 200 || status > 299) { stop(`HTTP ${status}`); return; }
        if (!/^image\/[a-z0-9.+-]+$/.test(type)) { stop(`not an image (${type || 'no type'})`); return; }
        // Decompressed as Chromium's network stack would; the size limit counts what comes out.
        const encoding = String(response.headers['content-encoding'] || 'identity').trim().toLowerCase();
        const decoders = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };
        if (encoding !== 'identity' && !Object.hasOwn(decoders, encoding)) { stop(`sent as ${encoding.slice(0, 20)}`); return; }
        const body = encoding === 'identity' ? response : response.pipe(decoders[encoding]());
        const chunks = [];
        let size = 0;
        body.on('data', chunk => {
          size += chunk.length;
          if (size > maxBytes) { stop(`larger than ${Math.round(maxBytes / 1024 / 1024)} MB`); body.destroy(); return; }
          chunks.push(Buffer.from(chunk));
        });
        body.on('end', () => finish(size ? { image: { type, bytes: Buffer.concat(chunks) } } : { failed: 'empty' }));
        body.on('error', error => stop(error?.message || 'the answer broke off'));
        if (body !== response) response.on('error', error => stop(error?.message || 'the answer broke off'));
      });
      request.on('error', error => finish({ failed: error?.message || 'no answer' }));
      request.end();
    });
  }

  /**
   * A site icon's bytes, fetched by Core: { type, bytes } or null. The
   * request is Core's, not the page's (the page's CSP and the rules on what
   * a page may reach don't apply to it), so it carries no cookies, and it
   * goes only where iconFetchAllowed says: each address, redirects
   * included, checked before it's asked, and a name that isn't the page's
   * own host resolved first, every address it has public (iconLookup), then
   * asked at those addresses (requestPinned), unless the request goes
   * through a proxy, which resolves it instead (and where a lookup here may
   * not work at all). Five redirects at most.
   */
  async function fetchIcon(ses, url, pageUrl, maxBytes = policy.ICON_MAX_BYTES, signal = null, why = null, timeoutMs = 8000) {
    const fail = reason => { if (why) why.reason = reason; return null; };
    let target = url;
    for (let hop = 0; hop <= 5; hop += 1) {
      if (signal?.aborted) return fail('a newer one asked');
      if (!policy.iconFetchAllowed(target, pageUrl)) return fail(`an address Core doesn't fetch from (${hostOf(target) || 'none'})`);
      const name = policy.iconLookup(target, pageUrl);
      let direct = true;
      if (name) {
        try { direct = /^\s*DIRECT\s*$/i.test(await ses.resolveProxy(target)); } catch { direct = true; }
      }
      let checked = null;
      if (name && direct) {
        let endpoints = [];
        try { ({ endpoints } = await ses.resolveHost(name)); } catch (error) { return fail(`${name} didn't resolve (${error?.message || 'no answer'})`); }
        const addresses = (endpoints || []).map(endpoint => String(endpoint?.address || ''));
        if (!addresses.length) return fail(`${name} didn't resolve`);
        if (addresses.some(address => !isIP(address) || policy.isLocalAddress(address))) return fail(`${name} is a local address`);
        checked = addresses;
      }
      const answer = checked
        ? await requestPinned(target, name, checked, maxBytes, signal, timeoutMs)
        : await requestIcon(ses, target, maxBytes, signal, timeoutMs);
      if (answer?.failed) return fail(`${answer.failed} from ${hostOf(target)}`);
      if (!answer?.redirect) return answer?.image || fail(`no answer from ${hostOf(target)}`);
      target = answer.redirect;
    }
    return fail('too many redirects');
  }

  // Site icons fetched: one per tab (a page changing its icon again stops
  // the fetch before), ICON_FETCHES at once for all tabs, the rest waiting
  // their turn, and one that failed not asked for again for a while. A page
  // rewriting its <link rel=icon> in a loop had Core make a request (a
  // lookup, a connection) for each, all at once.
  const iconFetches = new Map();  // webContents id -> its icon fetch's AbortController
  const iconFailed = new Map();   // "p|url" -> until when it isn't asked for again
  const iconTurns = [];           // fetches waiting for one of ICON_FETCHES
  let iconFetching = 0;
  async function iconTurn(signal) {
    while (iconFetching >= ICON_FETCHES) {
      if (iconTurns.length >= ICON_WAITING) return false;
      await new Promise(resolve => iconTurns.push(resolve));
      // Stopped while waiting: its turn goes to the next.
      if (signal.aborted) { if (iconFetching < ICON_FETCHES) iconTurns.shift()?.(); return false; }
    }
    iconFetching += 1;
    return true;
  }
  function iconDone() {
    iconFetching -= 1;
    iconTurns.shift()?.();
  }
  async function fetchTabIcon(contents, url, key) {
    if ((iconFailed.get(key) || 0) > Date.now()) return null;
    const id = contents.id;
    iconFetches.get(id)?.abort();
    const controller = new AbortController();
    iconFetches.set(id, controller);
    let image = null;
    try {
      if (!(await iconTurn(controller.signal))) return null;
      try { image = await fetchIcon(contents.session, url, contents.getURL(), policy.ICON_MAX_BYTES, controller.signal); } finally { iconDone(); }
    } finally { if (iconFetches.get(id) === controller) iconFetches.delete(id); }
    if (controller.signal.aborted) return null;
    if (!image) {
      if (iconFailed.size >= 500) iconFailed.clear();
      iconFailed.set(key, Date.now() + ICON_FAILED_MS);
    }
    return image;
  }

  async function sendFavicon(contents, favicons) {
    const url = (favicons || []).find(candidate => /^(https?:|data:image\/)/i.test(candidate));
    if (!url) return;
    const key = `${isPrivateSession(contents.session) ? 'p' : 'n'}|${url}`;
    let dataUrl = faviconCache.get(key) || null;
    if (!dataUrl) {
      let image = /^data:/i.test(url) ? policy.imageDataUrlBytes(url) : null;
      if (!image && /^https?:/i.test(url) && policy.iconFetchAllowed(url, contents.getURL())) {
        image = await fetchTabIcon(contents, url, key);
      }
      // One at a time, and not an endless queue of them.
      if (!image || iconsWaiting >= 20) return;
      iconsWaiting += 1;
      const decoded = iconQueue.then(() => decodeIcon(image.bytes, image.type));
      iconQueue = decoded.catch(() => null);
      try { dataUrl = await decoded; } catch { dataUrl = null; } finally { iconsWaiting -= 1; }
    }
    if (!dataUrl || contents.isDestroyed()) return;
    if (faviconCache.size > 300) faviconCache.clear();
    faviconCache.set(key, dataUrl);
    send(contents.id, 'favicon', { dataUrl, pageUrl: contents.getURL() });
  }

  // ── What a page plays ─────────────────────────────────────────────────────
  // The page's preload reports it (PAGE_MEDIA, checked in web-policy.cjs);
  // Core adds the artwork, fetched and drawn again as a site icon is, and
  // tells the tab's extension ('media'), which can send controls back
  // (atmos.web.media).

  // Artwork has a queue of its own (site icons don't wait behind it), and
  // few at once: a tab fetches one (a newer src aborts the one before), and
  // all tabs ARTWORK_FETCHES, checked before a download starts.
  let artworkQueue = Promise.resolve();
  let artworkFetching = 0;
  let artworkWaiting = 0;

  /**
   * The artwork at `src` for the page, as a JPEG Core drew: a data URL, or
   * null (`why.reason` says why). Waits its turn when others are being
   * fetched (it isn't dropped).
   */
  async function artworkFor(contents, src, signal, why = {}) {
    const key = `${isPrivateSession(contents.session) ? 'p' : 'n'}|${src}`;
    if (artworkCache.has(key)) return artworkCache.get(key);
    let image = /^data:/i.test(src) ? policy.imageDataUrlBytes(src, policy.ARTWORK_MAX_BYTES) : null;
    if (/^data:/i.test(src) && !image) why.reason = 'an image in the page\'s own data that isn\'t one, or too large';
    if (!image && /^https?:/i.test(src)) {
      while (artworkFetching >= ARTWORK_FETCHES && !signal?.aborted) await new Promise(resolve => setTimeout(resolve, 150));
      if (signal?.aborted) return null;
      artworkFetching += 1;
      try { image = await fetchIcon(contents.session, src, contents.getURL(), policy.ARTWORK_MAX_BYTES, signal, why); } finally { artworkFetching -= 1; }
    }
    if (!image || signal?.aborted) return null;
    while (artworkWaiting >= ARTWORK_DECODES && !signal?.aborted) await new Promise(resolve => setTimeout(resolve, 150));
    if (signal?.aborted) return null;
    artworkWaiting += 1;
    const decodeWhy = {};
    const decoded = artworkQueue.then(() => (signal?.aborted ? null : decodeIcon(image.bytes, image.type, { artwork: true, why: decodeWhy })));
    artworkQueue = decoded.catch(() => null);
    let dataUrl = null;
    try { dataUrl = await decoded; } catch { dataUrl = null; } finally { artworkWaiting -= 1; }
    if (signal?.aborted) return null;
    if (!dataUrl) { why.reason = `it didn't decode (${image.type}, ${Math.round(image.bytes.length / 1024)} KB${decodeWhy.reason ? `: ${decodeWhy.reason}` : ''})`; return null; }
    why.drawn = `${hostOf(src) || 'its own data'}, ${image.type}, ${Math.round(image.bytes.length / 1024)} KB`;
    if (artworkCache.size > 40) artworkCache.clear();
    artworkCache.set(key, dataUrl);
    return dataUrl;
  }

  /**
   * The page's artwork: the one it suits best (pickArtwork), else the others
   * it gave, in turn. Why there's none is said in the session's log, once a
   * track (a page's media mustn't go without artwork unseen: 9 October,
   * YouTube Music's).
   */
  async function pageArtwork(contents, report, signal) {
    const list = report?.artwork || [];
    const site = policy.siteOf(contents.getURL()) || hostOf(contents.getURL()) || 'a page';
    if (!list.length) {
      console.log(`[web] artwork for ${site}: none in its Media Session (${report?.title ? `"${String(report.title).slice(0, 60)}"` : 'no title'})`);
      return null;
    }
    const first = policy.pickArtwork(list);
    const order = [first, ...list.map(item => item.src).filter(src => src !== first)];
    const reasons = [];
    for (const src of [...new Set(order)]) {
      const why = {};
      const dataUrl = await artworkFor(contents, src, signal, why);
      if (signal?.aborted) {
        console.log(`[web] artwork for ${site}: left, the page gave other artwork meanwhile`);
        return null;
      }
      if (dataUrl) {
        console.log(`[web] artwork for ${site}: ${why.drawn || 'kept from before'}${reasons.length ? ` (after: ${reasons.join('; ')})` : ''}`);
        return dataUrl;
      }
      reasons.push(why.reason || 'not fetched');
    }
    console.warn(`[web] artwork for ${site} dropped: ${reasons.join('; ')}`);
    return null;
  }

  /**
   * To the tab's extension: what plays, and whether you acted in the page
   * (or moved it from the browser) a moment ago, so a page that starts
   * playing by itself can be told from one you started (`userActed`).
   */
  function sendMedia(contents) {
    if (contents.isDestroyed()) return;
    const entry = mediaOf.get(contents.id);
    const { artwork: _list, ...report } = entry?.report || {};
    const actedAt = Math.max(activations.lastAt(contents.id), coreActedAt.get(contents.id) || 0);
    send(contents.id, 'media', {
      media: entry?.report ? { ...report, artwork: entry.artwork || null } : null,
      userActed: Date.now() - actedAt < USER_STARTED_MS,
    });
  }

  /** A new page, or the page gone: what played is over. */
  function endMedia(contents) {
    const entry = mediaOf.get(contents.id);
    if (!entry) return;
    entry.fetch?.abort();
    clearTimeout(entry.heldTimer);
    mediaOf.delete(contents.id);
    if (entry.report) send(contents.id, 'media', { media: null, userActed: false });
  }

  // ── Ads and trackers (web-adblock.cjs) ──────────────────────────────────
  let listsSession = null;
  function listSession() {
    if (!listsSession) {
      listsSession = session.fromPartition(LISTS_PARTITION);
      listsSession.setUserAgent(policy.chromeUserAgent());
      listsSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      listsSession.setPermissionCheckHandler(() => false);
    }
    return listsSession;
  }

  /**
   * A filter list, conditionally when there's a copy: { status, text, etag,
   * lastModified }. From the address asked for only: a redirect isn't
   * followed (the mirror asked is the one that served it, which decides
   * what the list may do: web-adblock.cjs).
   */
  async function fetchList(url, { etag = null, lastModified = null } = {}) {
    const headers = {};
    if (etag) headers['If-None-Match'] = etag;
    if (lastModified) headers['If-Modified-Since'] = lastModified;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const response = await listSession().fetch(url, { headers, signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
      if (response.status === 304) return { status: 304 };
      const bytes = response.ok ? await readCapped(response, MAX_LIST_BYTES) : null;
      return {
        status: bytes ? response.status : (response.ok ? 413 : response.status), text: bytes ? bytes.toString('utf8') : '',
        etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified'),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /** The engine built from the lists in a utility process of its own (a parse takes seconds). */
  function buildInUtility(payload) {
    return new Promise((resolve, reject) => {
      const child = utilityProcess.fork(path.join(__dirname, 'web-adblock-parser.cjs'), [], { serviceName: 'Atmos Browser filter lists', stdio: 'ignore' });
      let settled = false;
      const finish = (settle, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { child.kill(); } catch { /* gone */ }
        settle(value);
      };
      const timer = setTimeout(() => finish(reject, new Error('building the filter lists took too long')), 180_000);
      child.once('message', message => (message?.ok
        ? finish(resolve, message)
        : finish(reject, new Error(message?.error || 'the filter lists could not be built'))));
      child.once('exit', code => finish(reject, new Error(`the filter-list builder stopped (${code})`)));
      child.once('spawn', () => child.postMessage(payload));
    });
  }

  /** The blocker, made the first time the browser needs it (loading its library costs a little). */
  function adblocker() {
    if (!adblock) {
      const { createAdblock } = require('./web-adblock.cjs');
      adblock = createAdblock({
        dir: path.join(userData, 'browser', 'adblock'),
        fetchText: fetchList,
        buildEngine: buildInUtility,
        localLists: testOptions.filterLists || null,
        onChange: status => {
          send(null, 'adblock', status);
          for (const id of live.keys()) { const contents = webContents.fromId(id); if (contents) sendState(contents); }
        },
      });
    }
    return adblock;
  }
  const blockAdsOn = () => settings.options().blockAds !== false;

  /** Whether the blocker applies to a page at `pageUrl`: on, and the site's shield up. */
  function blockingFor(pageUrl, isPrivate) {
    if (!blockAdsOn() || !adblock?.ready()) return false;
    const origin = policy.siteOf(pageUrl);
    return !!origin && !settings.adsAllowed(origin, { private: isPrivate });
  }

  /** A tab's shield: 'on', 'off' (the site's shield down), 'disabled' (blocking off) or 'none' (not a web page). */
  function shieldOf(contents) {
    const origin = policy.siteOf(contents.getURL());
    if (!origin) return 'none';
    if (!blockAdsOn()) return 'disabled';
    return settings.adsAllowed(origin, { private: isPrivateSession(contents.session) }) ? 'off' : 'on';
  }

  function countBlocked(id, url, isPrivate) {
    // The total on the new-tab page is kept on disk: private tabs don't add to it.
    if (!isPrivate) adblock.counted();
    if (!id) return;
    let entry = blockedByTab.get(id);
    if (!entry) { entry = { count: 0, hosts: new Map(), timer: null }; blockedByTab.set(id, entry); }
    entry.count += 1;
    const host = hostOf(url);
    if (host && (entry.hosts.has(host) || entry.hosts.size < 100)) entry.hosts.set(host, (entry.hosts.get(host) || 0) + 1);
    // The count shows in the tab's state, a few times a second at most.
    if (!entry.timer) {
      entry.timer = setTimeout(() => {
        entry.timer = null;
        const contents = webContents.fromId(id);
        if (contents && live.has(id)) sendState(contents);
      }, 300);
    }
  }
  function resetBlocked(id) {
    const entry = blockedByTab.get(id);
    if (entry) clearTimeout(entry.timer);
    blockedByTab.delete(id);
  }

  /**
   * The page a request is for, and the document asking (for $third-party
   * and $domain): web-policy's requestContext, from the request and what
   * the browser knows of its frame (which lags a navigation: see there).
   */
  function requestContext(details) {
    const type = details.resourceType || 'other';
    // A frame gone mid-request throws when read.
    const read = get => { try { return get() ?? ''; } catch { return ''; } };
    const frame = read(() => details.frame) || null;
    const context = policy.requestContext({
      type,
      url: details.url,
      frame: frame && {
        url: read(() => frame.url),
        topUrl: read(() => frame.top?.url),
        parentUrl: type === 'subFrame' ? read(() => frame.parent?.url) : '',
        isTop: !read(() => frame.parent),
      },
      contentsUrl: () => read(() => details.webContents?.getURL()),
      referrer: details.referrer || '',
      initiator: details.initiatorOrigin || '',
    });
    return { type, ...context };
  }

  /** onBeforeRequest: blocked, redirected to a stand-in, or without its tracking parameters. */
  function blockRequest(details, isPrivate) {
    if (!blockAdsOn() || !adblock?.ready()) return {};
    const { type, pageUrl, sourceUrl } = requestContext(details);
    if (!blockingFor(pageUrl, isPrivate)) return {};
    const verdict = adblock.match({ url: details.url, type, sourceUrl });
    if (!verdict) return {};
    if (verdict.blocked) countBlocked(details.webContentsId, details.url, isPrivate);
    return verdict.cancel ? { cancel: true } : { redirectURL: verdict.redirectURL };
  }

  /** onHeadersReceived, documents only: a list's $csp added as a policy of its own (they all apply). */
  function addListCsp(details, isPrivate) {
    if (!blockAdsOn() || !adblock?.ready()) return {};
    const { type, pageUrl, sourceUrl } = requestContext(details);
    if (!blockingFor(pageUrl, isPrivate)) return {};
    const extra = adblock.csp({ url: details.url, type, sourceUrl });
    if (!extra) return {};
    const headers = { ...details.responseHeaders };
    const name = Object.keys(headers).find(key => key.toLowerCase() === 'content-security-policy') || 'Content-Security-Policy';
    headers[name] = [...(headers[name] || []), extra];
    return { responseHeaders: headers };
  }

  /** A message on the page channel: the tab's or pop-up's main frame, on a web page, or null. */
  function pageFrom(event) {
    const contents = event.sender;
    if (!contents || contents.isDestroyed() || !isWebSession(contents.session) || !live.has(contents.id)) return null;
    const frame = event.senderFrame;
    if (!frame || frame !== contents.mainFrame) return null;
    const url = frame.url;
    if (!/^https?:/i.test(url)) return null;
    return { contents, url, isPrivate: isPrivateSession(contents.session) };
  }

  // As a page starts, synchronously (its scriptlets run before its own
  // scripts): the styles and scriptlets for the page's own address, which
  // Core reads from its frame. Nothing a page sends names another page.
  ipcMain.on(PAGE_FILTERS, event => {
    let reply = null;
    try {
      const page = pageFrom(event);
      if (page && blockingFor(page.url, page.isPrivate)) {
        // The page's budget of token messages, once per navigation: this
        // message comes from the page's preload once, but a page whose
        // renderer was taken over could send it again to refill it.
        const id = page.contents.id;
        const navigation = navigations.get(id) || 0;
        if (budgetFor.get(id) !== navigation) {
          budgetFor.set(id, navigation);
          tokenBudget.set(id, TOKEN_MESSAGES);
        }
        const found = adblock.pageStart(page.url);
        if (found) reply = { styles: found.styles, scripts: found.scripts, isolated: found.isolated, watch: true };
      }
    } catch (error) {
      console.warn('[web] page filters:', error.message);
      reply = null;
    } finally {
      event.returnValue = reply;
    }
  });
  // Then the styles for the class names, ids and links its DOM grows (bounded, and a budget per page).
  ipcMain.handle(PAGE_TOKENS, (event, tokens) => {
    const page = pageFrom(event);
    if (!page || !blockingFor(page.url, page.isPrivate)) return null;
    const left = tokenBudget.get(page.contents.id) || 0;
    if (left <= 0) return null;
    tokenBudget.set(page.contents.id, left - 1);
    return adblock.pageTokens(page.url, tokens);
  });
  // What plays in it: a few reports a second at most (the rest dropped; the
  // preload sends again on the next change), checked, then the artwork.
  ipcMain.on(PAGE_MEDIA, (event, input) => {
    const page = pageFrom(event);
    if (!page || !live.get(page.contents.id)?.tab) return;
    const { contents } = page;
    const entry = mediaOf.get(contents.id) || { report: null, artworkKey: null, artwork: null, fetch: null, rate: { at: 0, count: 0 }, held: null, heldTimer: null };
    mediaOf.set(contents.id, entry);
    const now = Date.now();
    if (now - entry.rate.at >= 1000) entry.rate = { at: now, count: 0 };
    // Past the rate, the newest is held for the next second, never dropped: the
    // page reports only changes, so a lost one (it playing, its artwork) would stay lost.
    if (++entry.rate.count > MEDIA_MESSAGES_PER_SECOND) {
      entry.held = input;
      if (!entry.heldTimer) {
        entry.heldTimer = setTimeout(() => {
          entry.heldTimer = null;
          const held = entry.held;
          entry.held = null;
          if (held !== null && mediaOf.get(contents.id) === entry && !contents.isDestroyed()) takeMediaReport(contents, entry, held);
        }, Math.max(50, entry.rate.at + 1000 - now));
      }
      return;
    }
    takeMediaReport(contents, entry, input);
  });
  /** A page's report taken in: checked, its artwork fetched when it changed, said to the tab's extension. */
  function takeMediaReport(contents, entry, input) {
    entry.report = policy.cleanMediaReport(input);
    const list = entry.report?.artwork || [];
    const artworkKey = JSON.stringify(list.map(item => item.src));
    if (artworkKey !== entry.artworkKey) {
      entry.artworkKey = artworkKey;
      entry.artwork = null;
      entry.fetch?.abort();
      entry.fetch = null;
      if (entry.report) {
        const fetch = entry.fetch = new AbortController();
        void pageArtwork(contents, entry.report, fetch.signal).then(dataUrl => {
          if (mediaOf.get(contents.id) !== entry || entry.artworkKey !== artworkKey || fetch.signal.aborted) return;
          entry.fetch = null;
          entry.artwork = dataUrl;
          sendMedia(contents);
        }).catch(() => {});
      }
    }
    sendMedia(contents);
  }

  // ── Asking the user (the extension draws the prompt) ─────────────────────
  function askPermission(contents, origin, names, callback) {
    const guestId = contents.id;
    const isPrivate = isPrivateSession(contents.session);
    for (const request of permissionRequests.values()) {
      // The same question from the same page is asked once.
      if (request.guestId === guestId && request.origin === origin && request.names.join() === names.join()) {
        request.callbacks.push(callback);
        return;
      }
    }
    const id = `p${nextId++}`;
    const request = { id, guestId, origin, names, private: isPrivate, callbacks: [callback], timer: null };
    request.timer = setTimeout(() => settlePermission(id, false, false), PERMISSION_WAIT_MS);
    permissionRequests.set(id, request);
    send(guestId, 'permission-request', { requestId: id, origin, permissions: names });
  }
  function settlePermission(id, allow, remember) {
    const request = permissionRequests.get(id);
    if (!request) return false;
    permissionRequests.delete(id);
    clearTimeout(request.timer);
    if (remember) for (const name of request.names) settings.setPermission(request.origin, name, allow ? 'allow' : 'block', { private: request.private });
    for (const callback of request.callbacks) { try { callback(allow === true); } catch { /* the page is gone */ } }
    send(request.guestId, 'permission-settled', { requestId: id, allow: allow === true });
    return true;
  }
  function dropRequestsOf(guestId) {
    for (const request of [...permissionRequests.values()]) if (request.guestId === guestId) settlePermission(request.id, false, false);
    for (const [id, request] of [...externalRequests]) if (request.guestId === guestId) { clearTimeout(request.timer); externalRequests.delete(id); }
  }

  /**
   * A link to another program (mailto:, magnet:…): the user is asked first,
   * once at a time per tab. `site` is the asking page's (a pop-up's link is
   * asked in the tab you're on, which may be another site).
   */
  function askExternal(contents, url, scheme) {
    const guestId = contents.id;
    if ([...externalRequests.values()].some(request => request.guestId === guestId)) return;
    const id = `x${nextId++}`;
    const timer = setTimeout(() => externalRequests.delete(id), EXTERNAL_WAIT_MS);
    externalRequests.set(id, { guestId, url, timer });
    send(guestId, 'external-request', { requestId: id, url: url.slice(0, 2048), scheme, site: policy.siteOf(contents.getURL()) || '' });
  }

  // ── What a page may do because the user used it ──────────────────────────
  /** A click, tap or key in a page (or its pop-up): a pop-up, and another download, may follow. */
  function userActed(contents) {
    activations.activate(contents.id);
    downloadReady.add(contents.id);
  }

  const sameUrl = url => { try { return /^https?:/i.test(url) ? new URL(url).href : url; } catch { return url; } };

  /** Core asked this page for a download (a menu's Save, the notice's Download): it starts without a click. */
  function expectDownload(contents, url) {
    const now = Date.now();
    for (const [key, until] of expectedDownloads) if (until < now) expectedDownloads.delete(key);
    if (expectedDownloads.size < 200) expectedDownloads.set(`${contents.id}\n${sameUrl(url)}`, now + EXPECTED_DOWNLOAD_MS);
  }

  /**
   * Whether a download a page started goes ahead, as Chrome's download
   * limiter has it: one Core asked for; one after each click or key in the
   * page; one on its own when a tab or pop-up opens, and each time the user
   * sends it somewhere from the browser (the address bar, Back, a reload).
   * A page's own navigations don't renew it (Chrome's neither), so a page
   * can't pile files into Downloads without a click by moving on; the
   * browser says what it stopped.
   */
  /**
   * Whether a page's download may start: 'expected' (Core asked for it: a
   * menu's Save, a notice's Download), true (the page's own, the one it may
   * start or just after a click), false.
   */
  function downloadMayStart(contents, item) {
    const id = contents.id;
    if (!live.has(id)) return true;
    let first = '';
    try { first = item.getURLChain()[0] || item.getURL(); } catch { first = item.getURL(); }
    const key = `${id}\n${sameUrl(first)}`;
    if (expectedDownloads.has(key)) {
      const fresh = expectedDownloads.get(key) >= Date.now();
      expectedDownloads.delete(key);
      if (fresh) return 'expected';
    }
    return downloadReady.delete(id);
  }

  // ── The policy on every contents in the browser's sessions ───────────────
  function applyPolicy(contents) {
    const guestId = contents.id;
    // A new tab or pop-up may start one download on its own (as Chrome allows).
    downloadReady.add(guestId);
    contents.setWindowOpenHandler(details => {
      const verdict = policy.navigationPolicy(details.url, { frame: 'top', noPages });
      if (verdict.action === 'external') { askExternal(contents, details.url, verdict.scheme); return { action: 'deny' }; }
      if (verdict.action !== 'allow') { send(guestId, 'refused', { url: details.url.slice(0, 2048), reason: verdict.reason }); return { action: 'deny' }; }
      // A new tab or window only just after a click or key in the page, one
      // each (Chrome's pop-up blocker): Electron has none, and pages opened
      // tabs and windows from a timer. Blocked, the browser says so and
      // offers to open it, or to allow the site's pop-ups from then on (its
      // "popups" setting, as Chrome's "Always allow pop-ups").
      const site = policy.siteOf(contents.getURL());
      const isPrivate = isPrivateSession(contents.session);
      if (!(site && settings.popupsAllowed(site, { private: isPrivate })) && !activations.take(guestId, 'popup')) {
        const target = details.url.length <= 2048 && details.url !== 'about:blank' ? details.url : null;
        send(guestId, 'popup-blocked', { url: target, private: isPrivate, site: site || '' });
        return { action: 'deny' };
      }
      // A pop-up asked for with features (a sign-in window) keeps its opener in
      // a small window of its own; a link or plain window.open becomes a tab.
      if (details.disposition === 'new-window' && details.url !== 'about:blank') {
        const size = features => {
          const read = name => Number((features.match(new RegExp(`(?:^|,)\\s*${name}\\s*=\\s*(\\d+)`, 'i')) || [])[1]);
          return { width: read('width'), height: read('height') };
        };
        // A name a pop-up of another tab already has (window.open's target):
        // Electron would load this address into that window, wherever it is
        // and in whichever session (a private tab's sign-in in your ordinary
        // one), its names being one list for all of Atmos. A tab reuses only
        // its own pop-ups' names, as a browser keeps names to the pages that
        // opened them; anyone else's becomes a tab.
        const name = String(details.frameName || '');
        const named = name ? popupNames.get(name) : null;
        if (named && !named.contents.isDestroyed() && named.opener !== guestId) { openTab(); return { action: 'deny' }; }
        const wanted = size(details.features || '');
        const overrideBrowserWindowOptions = {
          width: Math.max(320, Math.min(1400, wanted.width || 520)),
          height: Math.max(240, Math.min(1000, wanted.height || 680)),
          parent: windowFor(guestId) || undefined,
          modal: false,
          autoHideMenuBar: true,
          backgroundColor: '#ffffff',
          title: policy.siteOf(details.url) || 'Atmos Browser',
          webPreferences: { ...policy.WEB_PREFERENCES, preload: PAGE_PRELOAD },
        };
        // The window is always Core's to make (createWindow), from these
        // options alone: Electron's own would take whatever else the page's
        // features asked for (frame=no, alwaysOnTop, fullscreen, kiosk,
        // show=no, opacity…). Its place only inside the opener's window.
        return {
          action: 'allow',
          overrideBrowserWindowOptions,
          createWindow: options => {
            // A link opened as a window (Shift+click) comes without a page
            // made for it: a tab, as other links.
            if (!options.webContents) { openTab(); return undefined; }
            const opener = windowFor(guestId);
            const bounds = opener && !opener.isDestroyed() ? opener.getBounds() : null;
            // In a frame of Atmos's own, with its close button (web-popup-frame.cjs): Atmos's compositor draws
            // no title bar on it.
            const made = framePopup({ BrowserWindow, WebContentsView, options, closePage, bounds, background: opener?.getBackgroundColor() ?? undefined });
            if (name) {
              const entry = { contents: made.contents, opener: guestId };
              popupNames.set(name, entry);
              made.contents.once('destroyed', () => { if (popupNames.get(name) === entry) popupNames.delete(name); });
            }
            watchPopup(made.window, made.contents, made.setTitle);
            return made.contents;
          },
        };
      }
      openTab();
      return { action: 'deny' };

      function openTab() {
        // A private page's links stay private.
        if (/^https:/i.test(contents.getURL()) && secureOpeners.size < 200) secureOpeners.set(sameUrl(details.url), Date.now() + EXPECTED_DOWNLOAD_MS);
        send(guestId, 'open-tab', { url: details.url, background: details.disposition === 'background-tab', private: isPrivateSession(contents.session) });
      }
    });
    contents.on('will-navigate', details => {
      const verdict = policy.navigationPolicy(details.url, { frame: 'top', noPages });
      if (verdict.action === 'allow') return;
      details.preventDefault();
      if (verdict.action === 'external') askExternal(contents, details.url, verdict.scheme);
      else send(guestId, 'refused', { url: details.url.slice(0, 2048), reason: verdict.reason });
    });
    contents.on('will-frame-navigate', details => {
      if (details.isMainFrame) return;
      if (policy.navigationPolicy(details.url, { frame: 'sub', noPages }).action !== 'allow') details.preventDefault();
    });
    contents.on('will-redirect', details => {
      const verdict = policy.navigationPolicy(details.url, { frame: details.isMainFrame ? 'top' : 'sub', noPages });
      if (verdict.action !== 'allow') { details.preventDefault(); return; }
      // The site itself sending the upgraded page back to http, the same
      // host: it has no https really (upgradeRequest lets that through).
      const entry = details.isMainFrame ? upgrades.get(contents.id) : null;
      if (entry && sameHost(details.url, 'http:') === entry.host) entry.downgrade = true;
    });
    contents.on('will-attach-webview', event => event.preventDefault());
    // A page that objects to being left (unsaved changes, after the user
    // used it). Closing it (a tab, or Atmos) goes ahead once its last
    // events have run (closePage). Leaving it for another address, Back or
    // a reload asks first, as Chrome does: Electron's default cancels
    // without a word, so a link or the address bar did nothing. The
    // question names the site, and after a Cancel the page stays without
    // asking for half a minute, unless you act yourself (web-policy.cjs,
    // askBeforeLeaving), so a page can't bring it back again and again.
    //
    // Electron wants the answer at once, and a dialog waited for there
    // holds all of Atmos (and every page's requests, which wait on this
    // thread) while it's up. So the page stays for now, the question is
    // asked without waiting, and "Leave" sends it again where it was going
    // (leaveIntents: the address bar, Back, Forward, a reload), its
    // objection then let go once. Where that isn't known (the page's own
    // link or script: its beforeunload runs before the browser hears where
    // it goes), the question waits as before.
    contents.on('will-prevent-unload', event => {
      const id = contents.id;
      if (closing.has(id)) { event.preventDefault(); return; }
      // Being put to sleep, nobody asked to leave it: it stays (sleepPage).
      if (sleeping.has(id)) { sleeping.get(id)(false); return; }
      const bypass = leaveBypass.get(id);
      leaveBypass.delete(id);
      // Where it was being sent: this objection's, whatever comes of it.
      const intent = leaveIntents.get(id);
      leaveIntents.delete(id);
      if (bypass && Date.now() - bypass < LEAVE_BYPASS_MS) { event.preventDefault(); return; }
      const actedAt = Math.max(activations.lastAt(id), coreActedAt.get(id) || 0);
      if (!policy.askBeforeLeaving({ refusedAt: leaveRefusedAt.get(id) || 0, actedAt, now: Date.now() })) return;
      // One question at a time: meanwhile it stays.
      if (leaveAsking.has(id)) return;
      const owner = (contents.getType() === 'window' && BrowserWindow.fromWebContents(contents)) || windowFor(id);
      const site = (() => { try { return new URL(contents.getURL()).host; } catch { return ''; } })();
      const question = {
        type: 'question', buttons: ['Leave', 'Cancel'], defaultId: 0, cancelId: 1, noLink: true,
        title: 'Leave site?', message: site ? `Leave ${site}?` : 'Leave site?', detail: 'Changes you made may not be saved.',
      };
      const parent = owner && !owner.isDestroyed() ? owner : null;
      const answered = leave => {
        if (leave) leaveRefusedAt.delete(id); else leaveRefusedAt.set(id, Date.now());
      };
      if (!intent || Date.now() - intent.at > LEAVE_INTENT_MS || typeof dialog.showMessageBox !== 'function') {
        const answer = parent ? dialog.showMessageBoxSync(parent, question) : dialog.showMessageBoxSync(question);
        answered(answer === 0);
        if (answer === 0) event.preventDefault();
        return;
      }
      leaveAsking.add(id);
      const asked = parent ? dialog.showMessageBox(parent, question) : dialog.showMessageBox(question);
      Promise.resolve(asked).then(({ response } = {}) => {
        answered(response === 0);
        if (response !== 0 || contents.isDestroyed()) return;
        leaveBypass.set(id, Date.now());
        intent.go();
      }, error => console.warn('[web] "Leave site?":', error?.message || error))
        .finally(() => leaveAsking.delete(id));
    });
    // Web Bluetooth, and a device picker Electron would otherwise answer with the first device.
    contents.on('select-bluetooth-device', (event, _devices, callback) => { event.preventDefault(); callback(''); });
    let fullscreen = false;
    contents.on('before-input-event', (event, input) => {
      // Escape leaves a page's fullscreen (the page doesn't get the key).
      if (fullscreen && input.type === 'keyDown' && input.key === 'Escape' && !input.control && !input.alt && !input.meta) {
        event.preventDefault();
        commands.exitFullscreen(contents);
        return;
      }
      // Alt coming up in a page: Atmos's switcher, held from it, switches.
      // (Where Electron reports a page's key releases: under X it doesn't, and
      // the switcher has moved the keyboard to Atmos's page by the time a
      // person lets go.)
      if (input.type === 'keyUp' && input.key === 'Alt') send(guestId, 'command', { command: 'alt-up' });
      const command = policy.shortcutFor(input);
      if (!command) {
        // Keys reach this for every frame of the page.
        if (policy.activatesUser(input)) userActed(contents);
        return;
      }
      event.preventDefault();
      send(guestId, 'command', { command });
    });
    // A click in a page doesn't move the Atmos page's keyboard focus to it on
    // its own; the web layer focuses the element (and closes Atmos menus).
    // Electron reports mouse events for every frame's widget, an embedded
    // frame of another site included.
    contents.on('before-mouse-event', (_event, mouse) => {
      // The mouse's back and forward buttons, as Alt+Left and Alt+Right.
      const command = policy.mouseCommand(mouse);
      if (command) { send(guestId, 'command', { command }); return; }
      if (mouse.type !== 'mouseDown') return;
      userActed(contents);
      send(guestId, 'mouse-down');
    });
    // A tap: Electron reports touch only for the page's own frame (not a
    // frame of another site in it).
    contents.on('input-event', (_event, input) => {
      if ((input.type === 'touchEnd' || input.type === 'gestureTap') && policy.activatesUser(input)) userActed(contents);
    });
    contents.on('zoom-changed', (_event, direction) => zoom(contents, direction === 'in' ? 'in' : 'out'));
    contents.on('context-menu', (_event, params) => send(guestId, 'context-menu', {
      x: params.x, y: params.y, linkURL: params.linkURL, linkText: String(params.linkText || '').slice(0, 200),
      srcURL: params.srcURL.slice(0, 4096), mediaType: params.mediaType, hasImageContents: params.hasImageContents,
      selectionText: String(params.selectionText || '').slice(0, 500), isEditable: params.isEditable,
      editFlags: { ...params.editFlags }, pageURL: params.pageURL,
    }));
    for (const name of ['did-start-loading', 'did-stop-loading', 'audio-state-changed', 'dom-ready']) {
      contents.on(name, () => sendState(contents));
    }
    // A title a page changes many times a second (a ticker), passed on a
    // few times a second: each goes to Atmos Browser's frames and its history.
    contents.on('page-title-updated', everyAtMost(TITLE_MS, () => sendState(contents)));
    contents.on('did-start-navigation', details => {
      if (details.isMainFrame && !details.isSameDocument) {
        // A new navigation (not a redirect of one): whatever was being
        // tried over https before is over. Comes before its request. Past
        // its page's beforeunload: nothing for "Leave site?" to send again.
        endUpgrade(guestId);
        leaveIntents.delete(guestId);
        navigations.set(guestId, (navigations.get(guestId) || 0) + 1);
        dropRequestsOf(guestId);
        resetBlocked(guestId);
        send(guestId, 'progress', { value: 0.15 });
      }
    });
    // A tab's page starts blank (web-layer.js) and is then sent where it's
    // going: that blank start isn't somewhere Back should return to.
    let started = contents.getType() !== 'webview';
    contents.on('did-navigate', (_event, url) => {
      if (!started && url !== 'about:blank') {
        started = true;
        contents.navigationHistory.clear();
      }
      // A new page: the click that led here was the page before's (a
      // landing page doesn't get a pop-up from it, as in Chrome), and so
      // was a "Leave site?" answered there.
      activations.forget(guestId);
      leaveRefusedAt.delete(guestId);
      endUpgrade(guestId);
      // What the page before played is over (only now: a navigation that
      // never commits, a download say, leaves it playing).
      endMedia(contents);
      applyZoom(contents);
      send(guestId, 'navigated', { url, title: contents.getTitle(), inPage: false });
      sendState(contents);
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) return;
      send(guestId, 'navigated', { url, title: contents.getTitle(), inPage: true });
      sendState(contents);
    });
    contents.on('did-frame-finish-load', (_event, isMainFrame) => { if (isMainFrame) send(guestId, 'progress', { value: 0.7 }); });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3: aborted (a new navigation, or stopped)
      // A page tried over https that failed there (no https, a bad
      // certificate, no answer): over http instead, saying so.
      if (policy.httpsFallbackError(code) && fallBackToHttp(contents, url)) return;
      endUpgrade(guestId);
      send(guestId, 'load-failed', { url, code, description, certificate: code <= -200 && code > -300 });
    });
    contents.on('page-favicon-updated', (_event, favicons) => { void sendFavicon(contents, favicons); });
    contents.on('found-in-page', (_event, result) => send(guestId, 'find', {
      requestId: result.requestId, matches: result.matches, active: result.activeMatchOrdinal, final: result.finalUpdate,
    }));
    contents.on('enter-html-full-screen', () => { fullscreen = true; send(guestId, 'fullscreen', { on: true }); });
    contents.on('leave-html-full-screen', () => { fullscreen = false; send(guestId, 'fullscreen', { on: false }); });
    contents.on('render-process-gone', (_event, details) => { endMedia(contents); send(guestId, 'crashed', { reason: details.reason }); });
    contents.on('destroyed', () => forgetGuest(guestId));
  }

  /**
   * A pop-up window with its opener (a sign-in window): its site is always in
   * its title. `contents` is its page: the window's own, or under Atmos's bar
   * (web-popup-frame.cjs), which `setTitle` also shows.
   */
  function watchPopup(win, contents = win.webContents, setTitle = text => win.setTitle(text)) {
    const title = () => {
      if (win.isDestroyed() || contents.isDestroyed()) return;
      const site = policy.siteOf(contents.getURL()) || contents.getURL();
      const page = contents.getTitle();
      setTitle(page && page !== contents.getURL() ? `${site} — ${page}` : site);
    };
    // Its page's titles a few times a second at most; a new site at once.
    const retitle = everyAtMost(POPUP_TITLE_MS, title);
    contents.on('page-title-updated', event => { event.preventDefault(); retitle(); });
    contents.on('did-navigate', title);
    title();
    // Its own close button (or Atmos quitting) is the user acting, though
    // not in the page: "Leave site?" asks again rather than keeping the
    // window open without a word after an earlier Cancel. Emitted before
    // the page's beforeunload.
    win.on('close', () => { if (!contents.isDestroyed()) coreActedAt.set(contents.id, Date.now()); });
  }

  function track(contents) {
    if (live.has(contents.id)) return;
    live.set(contents.id, { private: isPrivateSession(contents.session), tab: contents.getType() === 'webview' });
  }

  function forgetGuest(guestId) {
    const gone = live.get(guestId);
    live.delete(guestId);
    memoryLevels.delete(guestId);
    endUpgrade(guestId);
    closing.delete(guestId);
    dropRequestsOf(guestId);
    resetBlocked(guestId);
    mediaOf.get(guestId)?.fetch?.abort();
    iconFetches.get(guestId)?.abort();
    for (const map of [tokenBudget, navigations, budgetFor, leaveRefusedAt, leaveIntents, leaveBypass, coreActedAt, mediaOf]) map.delete(guestId);
    leaveAsking.delete(guestId);
    activations.forget(guestId);
    downloadReady.delete(guestId);
    for (const key of [...expectedDownloads.keys()]) if (key.startsWith(`${guestId}\n`)) expectedDownloads.delete(key);
    if (gone?.private && !endsPrivate.delete(guestId) && ![...live.values()].some(other => other.private)) void endPrivateSession();
  }

  /**
   * Close a page as Chrome closes a tab: its beforeunload, pagehide and
   * unload run first, then it goes. Sites save what they keep there
   * (Discord writes its sign-in back as its page closes); removing a
   * <webview>, or the window around it, skips them. A page that objects
   * (unsaved changes) is closed all the same: the user asked. Resolves
   * when it's gone, or after CLOSE_PAGE_MS (a page that hangs), closed
   * regardless.
   */
  function closePage(contents) {
    if (!contents || contents.isDestroyed()) return Promise.resolve();
    const id = contents.id;
    const already = closing.has(id);
    closing.add(id);
    const gone = new Promise(resolve => {
      let timer = null;
      const done = () => { clearTimeout(timer); resolve(); };
      timer = setTimeout(() => {
        try { if (!contents.isDestroyed()) contents.close(); } catch { /* gone */ }
        done();
      }, CLOSE_PAGE_MS);
      contents.once('destroyed', done);
      try { contents.close({ waitForBeforeUnload: true }); } catch { done(); }
    });
    // The last private page closing: private browsing ends as it goes. A
    // private page opened while it runs its last events goes into the next
    // private browsing's session, sharing nothing this one kept (R27).
    if (!already && live.get(id)?.private && ![...live].some(([other, entry]) => other !== id && entry.private && !closing.has(other))) {
      endsPrivate.add(id);
      void endPrivateSession(gone);
    }
    return gone;
  }
  /**
   * Put a page to sleep (Atmos Browser does it to background tabs): its
   * beforeunload, pagehide and unload run as closePage runs them, but a page
   * that objects to being left (unsaved changes) stays as it is, without a
   * dialog: the user didn't ask to leave it. Closing can't do that for a
   * tab: Electron closes a <webview>'s page whatever its beforeunload says.
   * Leaving it can (a refused navigation is cancelled), so the page first
   * goes to about:blank, then closes. A page that doesn't answer in
   * SLEEP_PAGE_MS isn't refusing: it's closed. Resolves whether it closed.
   */
  function sleepPage(contents) {
    if (!contents || contents.isDestroyed()) return Promise.resolve(true);
    const id = contents.id;
    if (closing.has(id) || sleeping.has(id)) return Promise.resolve(false);
    return new Promise(resolve => {
      let timer = null;
      const settle = closed => {
        if (!sleeping.has(id)) return;
        clearTimeout(timer);
        sleeping.delete(id);
        contents.removeListener('destroyed', gone);
        resolve(closed);
      };
      const gone = () => settle(true);
      // Left: it goes. Not answering either way (a hung page isn't
      // refusing): it goes after SLEEP_PAGE_MS, as closePage closes one.
      const close = () => {
        if (!sleeping.has(id)) return;
        settle(true);
        void closePage(contents);
      };
      sleeping.set(id, settle);
      contents.once('destroyed', gone);
      timer = setTimeout(close, SLEEP_PAGE_MS);
      contents.loadURL('about:blank').then(close, () => settle(contents.isDestroyed()));
    });
  }
  const openTabs = (host = null) => [...live.entries()].filter(([, entry]) => entry.tab)
    .map(([id]) => webContents.fromId(id)).filter(contents => contents && !contents.isDestroyed() && (!host || contents.hostWebContents === host));
  /** Every tab's page (of the window `host`, or all), closed that way: before that window, or its page, goes. */
  const closePages = (host = null) => Promise.all(openTabs(host).map(closePage));

  /**
   * The last private tab closed: private browsing ends. Private pages from
   * now on go into a new session (privatePartition): a page opened while
   * this one still closes (R27) shares nothing with it, and nothing the
   * network kept that clearing can't reach (HSTS and the like) carries
   * over, as a browser throws an incognito profile away. What Core keeps
   * for private pages (site choices, http-only hosts, icons, downloads)
   * goes now, before a new private page can add to it; once `after`, the
   * page going, is done, the old session's storage is cleared too, to
   * give its memory back (given up on after PRIVATE_END_MS: nothing waits
   * for it), and the browser is told.
   */
  function endPrivateSession(after = null) {
    const limit = testOptions.privateEndMs || PRIVATE_END_MS;
    const ended = configureSessions().private;
    newPrivateSession();
    forgetPrivateBrowsing();
    const ending = (privateEnding || Promise.resolve()).then(() => after).then(() => {
      send(null, 'private-ended');
      let timer = null;
      const late = new Promise(resolve => {
        timer = setTimeout(() => { console.warn('[web] the last private session is taking long to clear'); resolve(); }, limit);
      });
      return Promise.race([clearPrivateSession(ended).finally(() => clearTimeout(timer)), late]);
    })
      .catch(error => console.warn('[web] could not end private browsing:', error.message))
      .finally(() => { if (privateEnding === ending) privateEnding = null; });
    privateEnding = ending;
    return ending;
  }
  function forgetPrivateBrowsing() {
    settings.clearPrivate();
    httpOnly.private.clear();
    for (const cache of [faviconCache, artworkCache, iconFailed]) for (const key of [...cache.keys()]) if (key.startsWith('p|')) cache.delete(key);
    for (const [id, entry] of [...downloads]) {
      if (!entry.record.private) continue;
      // One still running is forgotten once it ends (R29: startDownload).
      if (entry.record.state === 'progressing') entry.forget = true;
      else { downloads.delete(id); send(null, 'download-removed', { id }); }
    }
  }
  async function clearPrivateSession(privateSession) {
    try {
      await privateSession.clearStorageData();
      await privateSession.clearCache();
      await privateSession.clearAuthCache();
      await privateSession.clearHostResolverCache();
      // Its connections too (the in-memory session lives as long as Atmos).
      await privateSession.closeAllConnections();
    } catch (error) { console.warn('[web] could not clear the private session:', error.message); }
  }

  // ── Sessions ─────────────────────────────────────────────────────────────
  /** The browser's sessions, made and given their handlers the first time they're needed. */
  function configureSessions() {
    if (webSessions) return webSessions;
    webSessions = { ordinary: session.fromPartition(policy.PARTITION), private: null, privatePartition: null };
    setUpSession(webSessions.ordinary, false);
    newPrivateSession();
    // The blocker loads what it kept (or fetches its lists) now, off to the side.
    adblocker();
    if (blockAdsOn()) void adblock.start();
    // Pages' storage and cookies go to disk every 30 s and as Atmos quits.
    // Chromium writes them in batches (a busy site's localStorage a minute
    // or more behind), so a hard stop (Ctrl+C on `npm start`, a crash) lost
    // what a site had just saved: Discord's sign-in token, say.
    const flush = () => {
      const ordinary = webSessions.ordinary;
      try { ordinary.flushStorageData(); } catch { /* nothing to write */ }
      ordinary.cookies.flushStore().catch(() => {});
    };
    setInterval(flush, STORAGE_FLUSH_MS).unref?.();
    app.on('before-quit', flush);
    setInterval(checkMemory, MEMORY_CHECK_MS).unref?.();
    return webSessions;
  }
  /** The next private browsing's session, made and given the browser's handlers: private pages attach to it from now on. */
  function newPrivateSession() {
    privateBrowsings += 1;
    const name = policy.privatePartition(privateBrowsings);
    const ses = session.fromPartition(name);
    privateSessions.add(ses);
    setUpSession(ses, true);
    webSessions.private = ses;
    webSessions.privatePartition = name;
    return ses;
  }
  /** A browser session's handlers: requests, permissions, devices, downloads. */
  function setUpSession(ses, isPrivate) {
    ses.setUserAgent(policy.chromeUserAgent());
    // Ads and trackers: every request a page makes, and the $csp of documents.
    ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, callback) => {
      // No sandbox, no pages: nothing reaches the network for one.
      if (noPages) return callback({ cancel: true });
      if (details.resourceType === 'mainFrame') {
        let upgraded = null;
        try { upgraded = upgradeRequest(details, isPrivate); } catch (error) { console.warn('[web] https:', error.message); }
        if (upgraded) return callback({ redirectURL: upgraded });
      }
      let verdict = {};
      try { verdict = blockRequest(details, isPrivate); } catch (error) { console.warn('[web] blocking:', error.message); }
      callback(verdict);
    });
    ses.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'], types: ['mainFrame', 'subFrame'] }, (details, callback) => {
      // An upgraded page answered over https: no falling back on a timer.
      if (details.resourceType === 'mainFrame') clearTimeout(upgrades.get(details.webContentsId)?.timer);
      let verdict = {};
      try { verdict = addListCsp(details, isPrivate); } catch (error) { console.warn('[web] list CSP:', error.message); }
      callback(verdict);
    });
    const filter = policy.CLIENT_HINTS_FILTER;
    ses.webRequest.onBeforeSendHeaders({ urls: [...filter.urls], types: [...filter.types] }, (details, callback) => {
      callback({ requestHeaders: policy.withClientHints(details.requestHeaders) });
    });
    // A permission is the page's, whichever of its frames asks (named and
    // kept for the site you're on: web-policy.cjs, permissionSite).
    const settingFor = origin => permissionName => settings.permission(origin, permissionName, { private: isPrivate });
    const isTab = contents => !!contents && live.get(contents.id)?.tab === true;
    ses.setPermissionRequestHandler((contents, permission, callback, details) => {
      const topUrl = contents?.getURL?.() || '';
      const origin = policy.permissionSite(permission, { requestingUrl: details?.requestingUrl || topUrl, topUrl });
      const activated = !!contents && Date.now() - activations.lastAt(contents.id) < policy.USER_ACTIVATION_MS;
      const decision = policy.permissionDecision(permission, details || {}, settingFor(origin), { origin, tab: isTab(contents), activated });
      if (decision === 'allow') {
        // The cursor is about to go: say whose page took it and how to get it back.
        if (permission === 'pointerLock') send(contents.id, 'pointer-lock', {});
        return callback(true);
      }
      // Only a tab asks: a pop-up has no browser around it to ask in.
      if (decision === 'deny' || !isTab(contents)) return callback(false);
      askPermission(contents, origin, policy.permissionNames(permission, details || {}), callback);
    });
    // Electron passes no contents for a frame of another origin, nor for
    // notifications; then the page is the embedding origin it names (the
    // top-level page's), or, for the page itself, the one asking.
    ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
      const requestingUrl = requestingOrigin || details?.requestingUrl || '';
      const topUrl = details?.embeddingOrigin || contents?.getURL?.() || requestingUrl;
      const origin = policy.permissionSite(permission, { requestingUrl, topUrl });
      return policy.permissionCheck(permission, details || {}, settingFor(origin), { origin, tab: isTab(contents) });
    });
    ses.setDevicePermissionHandler(() => false);
    ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));
    ses.setBluetoothPairingHandler?.((_details, callback) => callback({ confirmed: false }));
    ses.on('select-hid-device', (event, _details, callback) => { event.preventDefault(); callback(); });
    ses.on('select-serial-port', (event, _ports, _contents, callback) => { event.preventDefault(); callback(''); });
    ses.on('select-usb-device', (event, _details, callback) => { event.preventDefault(); callback(); });
    ses.on('will-download', (event, item, contents) => startDownload(event, item, contents, isPrivate));
  }

  // ── Automatic https ───────────────────────────────────────────────────────
  /**
   * A page's address over https instead of http (policy.httpsUpgrade), as
   * Chrome's HTTPS-Upgrades: tried first, and back to http if that fails
   * (fallBackToHttp) or answers nothing in 3 s. The http address is
   * remembered for the tab until the page commits. A site that sends the
   * https address back to http (it has none, really) is let through and
   * remembered as http only; so is one redirecting between upgrades more
   * than a few times.
   */
  function upgradeRequest(details, isPrivate) {
    const id = details.webContentsId;
    if (!live.has(id) || details.method !== 'GET') return null; // a form's POST isn't retried as a GET
    const pending = upgrades.get(id);
    const host = sameHost(details.url, 'http:');
    if (!host) return null;
    const only = isPrivate ? httpOnly.private : httpOnly.ordinary;
    if (pending?.downgrade && pending.host === host) {
      // Sent back to http by the site (will-redirect): remembered, let through.
      if (only.size < 1000) only.add(host);
      endUpgrade(id);
      send(id, 'https-fallback', { url: details.url, site: host, redirected: true });
      return null;
    }
    // A chain of redirects between upgrades: this navigation goes as asked,
    // and nothing is remembered.
    if (pending && pending.redirects >= 4) return null;
    const upgraded = policy.httpsUpgrade(details.url, only);
    if (!upgraded) return null;
    clearTimeout(pending?.timer);
    const entry = { host, httpUrl: details.url, redirects: pending ? pending.redirects + 1 : 0, timer: null, isPrivate, downgrade: false };
    entry.timer = setTimeout(() => {
      const contents = webContents.fromId(id);
      if (contents && !contents.isDestroyed() && contents.isLoading() && upgrades.get(id) === entry) fallBackToHttp(contents, null);
    }, HTTPS_FALLBACK_MS);
    upgrades.set(id, entry);
    return upgraded;
  }

  /** The host of `url` when its scheme is `scheme` (lower case, no trailing dot), else ''. */
  function sameHost(url, scheme) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === scheme ? parsed.hostname.toLowerCase().replace(/\.$/, '') : '';
    } catch { return ''; }
  }

  function endUpgrade(id) {
    clearTimeout(upgrades.get(id)?.timer);
    upgrades.delete(id);
  }

  /**
   * The page being tried over https failed (`failedUrl`, its https address;
   * null: no answer in time): remember the site as http only, load the http
   * address and tell the tab. False when the page wasn't being upgraded.
   */
  function fallBackToHttp(contents, failedUrl) {
    const entry = upgrades.get(contents.id);
    if (!entry) return false;
    if (failedUrl && sameHost(failedUrl, 'https:') !== entry.host) return false;
    endUpgrade(contents.id);
    const only = entry.isPrivate ? httpOnly.private : httpOnly.ordinary;
    if (only.size < 1000) only.add(entry.host);
    send(contents.id, 'https-fallback', { url: entry.httpUrl, site: entry.host });
    contents.loadURL(entry.httpUrl).catch(() => { /* reported through did-fail-load */ });
    return true;
  }

  // ── Memory ────────────────────────────────────────────────────────────────
  /**
   * Each tab's process, measured as Task Manager does (private bytes on
   * Windows; the working set elsewhere). A page past 2 GB, then each 2 GB
   * more, gets a 'memory' event with its size, so the browser can put a
   * background tab to sleep or say so of the one you're on: a runaway page
   * (X in a long session reached 14 GB) otherwise takes the whole machine.
   * A page that comes back down can be told again later.
   */
  function checkMemory() {
    const tabs = [...live].filter(([, entry]) => entry.tab).map(([id]) => webContents.fromId(id)).filter(contents => contents && !contents.isDestroyed());
    if (!tabs.length) return;
    let metrics;
    try { metrics = app.getAppMetrics(); } catch { return; }
    const bytesOf = new Map(metrics.map(metric => [metric.pid, 1024 * (metric.memory?.privateBytes || metric.memory?.workingSetSize || 0)]));
    const step = testOptions.memoryStepBytes || MEMORY_STEP_BYTES;
    for (const contents of tabs) {
      let pid;
      try { pid = contents.getOSProcessId(); } catch { continue; }
      const bytes = bytesOf.get(pid) || 0;
      const level = Math.floor(bytes / step);
      const told = memoryLevels.get(contents.id) || 0;
      if (level > told) send(contents.id, 'memory', { bytes });
      if (level !== told) memoryLevels.set(contents.id, level);
    }
  }

  // ── Downloads ─────────────────────────────────────────────────────────────
  function downloadRecord(id, item, contents, isPrivate) {
    return {
      id, guestId: contents?.id ?? null, url: item.getURL().slice(0, 2048), name: policy.downloadName(item.getFilename(), item.getURL()),
      path: null, state: 'progressing', paused: false, received: 0, total: item.getTotalBytes() || 0,
      started: Date.now(), private: isPrivate, openable: false,
    };
  }

  function startDownload(event, item, contents, isPrivate) {
    const page = contents && !contents.isDestroyed() ? contents : null;
    const may = page ? downloadMayStart(page, item) : true;
    // As Chrome: a secure page's download that comes over plain http is
    // stopped (anyone on the way could have swapped the file), unless you
    // then asked for it (the notice's Download anyway: 'expected').
    let chain = [];
    try { chain = item.getURLChain(); } catch { chain = []; }
    if (!chain.length) chain = [item.getURL()];
    // Who started it: the page, or (a tab it opened, with no page of its
    // own yet) the secure page that opened it.
    let starter = page ? page.getURL() : '';
    if (page && !/^https?:/i.test(starter)) {
      for (const [address, until] of secureOpeners) if (until < Date.now()) secureOpeners.delete(address);
      if (secureOpeners.has(sameUrl(chain[0]))) starter = 'https://opener.invalid/';
    }
    const insecure = !!page && may !== 'expected' && policy.insecureDownload(chain, starter);
    if (page && (!may || insecure)) {
      event.preventDefault();
      const url = item.getURL();
      send(page.id, 'download-blocked', {
        url: url.length <= 2048 ? url : null, name: policy.downloadName(item.getFilename(), url),
        site: policy.siteOf(page.getURL()) || '', private: isPrivate, insecure,
      });
      return;
    }
    const id = `d${nextId++}`;
    const record = downloadRecord(id, item, contents, isPrivate);
    const folder = testOptions.downloadsDir || app.getPath('downloads');
    // On disk, or given to a download still running (R30: two at once
    // would write the same file), or offered to one whose save dialog is
    // still open. Compared without case, as Windows and macOS compare names.
    const running = new Set([...downloads.values()].filter(({ record }) => record.state === 'progressing')
      .map(({ item: other, offered }) => (other.getSavePath() || offered || '').toLowerCase()).filter(Boolean));
    const taken = name => fs.existsSync(path.join(folder, name)) || running.has(path.join(folder, name).toLowerCase());
    const offered = path.join(folder, policy.uniqueName(record.name, taken));
    if (testOptions.downloadsDir || !settings.options().askWhereToSave) item.setSavePath(offered);
    else item.setSaveDialogOptions({ title: 'Save file', defaultPath: offered });
    const entry = { item, record, offered };
    downloads.set(id, entry);
    while (downloads.size > MAX_DOWNLOADS) {
      const oldest = [...downloads.entries()].find(([, entry]) => entry.record.state !== 'progressing');
      if (!oldest) break;
      downloads.delete(oldest[0]);
    }
    const update = () => {
      const savePath = item.getSavePath();
      Object.assign(record, {
        path: savePath || null, name: savePath ? path.basename(savePath) : record.name,
        state: item.getState(), paused: item.isPaused(), received: item.getReceivedBytes(), total: item.getTotalBytes() || record.total,
      });
      record.openable = record.state === 'completed' && policy.openableDownload(record.name);
      send(record.guestId, 'download', { ...record });
    };
    // Private browsing ended while it ran (R29): once it ends, it goes as
    // the private session's other downloads went.
    const forget = () => {
      if (downloads.get(id) !== entry) return;
      downloads.delete(id);
      send(null, 'download-removed', { id });
    };
    item.on('updated', () => {
      // Stopped part-way (it could be resumed, so it isn't done): from a
      // list it's no longer in, it won't be. Cancelled, and gone.
      if (entry.forget && item.getState() === 'interrupted') { forget(); item.cancel(); return; }
      update();
    });
    item.once('done', () => {
      if (entry.forget) { forget(); return; }
      update();
    });
    send(record.guestId, 'download', { ...record });
  }

  function downloadAction(id, action) {
    const entry = downloads.get(id);
    if (!entry) throw new Error('no such download');
    const { item, record } = entry;
    if (action === 'cancel') { if (record.state === 'progressing') item.cancel(); return true; }
    if (action === 'pause') { if (record.state === 'progressing') item.pause(); return true; }
    if (action === 'resume') { if (item.canResume()) item.resume(); return true; }
    if (action === 'remove') {
      if (record.state === 'progressing') item.cancel();
      downloads.delete(id);
      send(null, 'download-removed', { id });
      return true;
    }
    if (record.state !== 'completed' || !record.path || !fs.existsSync(record.path)) throw new Error('The file isn’t there any more');
    if (action === 'show') { shell.showItemInFolder(record.path); return true; }
    if (action === 'open') {
      if (!policy.openableDownload(record.name)) throw new Error('Atmos opens only documents, media and archives; use Show in folder');
      if (openFile) return openAsFilesDoes(record);
      return shell.openPath(record.path).then(problem => { if (problem) throw new Error(problem); return true; });
    }
    throw new Error(`unknown download action ${action}`);
  }

  /**
   * Open on a download, as Atmos Files opens a file: by gio, which goes by
   * what the file is, and never a program or a script (files-open.cjs
   * openable). Its name was checked first, but on Linux xdg-open picks the
   * app by the file's bytes, so an "invoice.pdf" that is really a Windows
   * program could go to Wine. Refused, it says why, as Files does.
   */
  async function openAsFilesDoes(record) {
    const result = await openFile(Buffer.from(record.path, 'utf8').toString('latin1'), fs.statSync(record.path));
    if (result?.ok) return true;
    const name = `“${record.name}”`;
    if (result?.why === 'program' || result?.why === 'script') {
      throw new Error(`${name} is ${result.why === 'program' ? 'a program' : 'a script'}, whatever its name says. Atmos doesn’t run programs or scripts, so nothing was started.`);
    }
    if (result?.why === 'not-a-file') throw new Error(`${name} isn’t a file an app can open`);
    if (result?.code === 'ENOAPP' || result?.why === 'unknown') throw new Error(`No app opens ${name}: nothing on this computer is set to open ${result?.type || 'this kind of file'}`);
    throw new Error(`${name} couldn’t be opened`);
  }

  // ── Commands from the web layer ───────────────────────────────────────────
  function guestOf(id) {
    const contents = webContents.fromId(Number(id));
    if (!contents || contents.isDestroyed() || !isWebSession(contents.session)) return null;
    if (!hostsWeb(contents.hostWebContents)) return null;
    track(contents);
    return contents;
  }

  /**
   * The user sent a page somewhere from the browser (the address bar, Back,
   * a reload): "Leave site?" may ask (askBeforeLeaving), and what it loads
   * may be a download. `go`: doing it again, for "Leave site?" (leaveIntents).
   */
  function userMoved(contents, go = null) {
    coreActedAt.set(contents.id, Date.now());
    downloadReady.add(contents.id);
    if (go) leaveIntents.set(contents.id, { go, at: Date.now() });
  }

  const commands = {
    navigate(contents, url) {
      const verdict = policy.navigationPolicy(String(url), { frame: 'top', noPages });
      if (verdict.action === 'external') { askExternal(contents, String(url), verdict.scheme); return 'external'; }
      if (verdict.action !== 'allow') throw new Error(verdict.reason);
      const go = () => contents.loadURL(String(url)).catch(() => { /* reported through did-fail-load */ });
      userMoved(contents, go);
      go();
      return 'loading';
    },
    back: contents => {
      if (!contents.navigationHistory.canGoBack()) return;
      const go = () => contents.navigationHistory.goBack();
      userMoved(contents, go);
      go();
    },
    forward: contents => {
      if (!contents.navigationHistory.canGoForward()) return;
      const go = () => contents.navigationHistory.goForward();
      userMoved(contents, go);
      go();
    },
    reload: (contents, options) => {
      const go = () => (options?.hard ? contents.reloadIgnoringCache() : contents.reload());
      userMoved(contents, go);
      return go();
    },
    stop: contents => { endUpgrade(contents.id); contents.stop(); },
    zoom: (contents, direction) => zoom(contents, ['in', 'out', 'reset'].includes(direction) ? direction : 'reset'),
    // options.findNext: the next match of the search already made (Enter
    // again). Electron's own findNext means the opposite: "begin a new
    // search", true for the first request of one.
    find(contents, text, options) {
      const query = String(text ?? '').slice(0, 500);
      if (!query) { contents.stopFindInPage('clearSelection'); return null; }
      return contents.findInPage(query, { forward: options?.forward !== false, findNext: options?.findNext !== true, matchCase: options?.matchCase === true });
    },
    stopFind: contents => contents.stopFindInPage('keepSelection'),
    print: contents => new Promise(resolve => contents.print({}, success => resolve(success))),
    mute: (contents, muted) => { contents.setAudioMuted(muted === true); sendState(contents); return contents.isAudioMuted(); },
    edit(contents, action) {
      if (!EDIT_ACTIONS.has(action)) throw new Error(`unknown edit ${action}`);
      contents[action]();
    },
    download(contents, url) {
      const target = String(url || '');
      if (!/^(https?:|data:|blob:)/i.test(target) || target.length > 2_000_000) throw new Error('not something to download');
      expectDownload(contents, target);
      contents.downloadURL(target);
    },
    // The image at a point of the page (a context menu's), onto the clipboard.
    copyImage(contents, x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('copyImage(x, y)');
      contents.copyImageAt(Math.round(x), Math.round(y));
    },
    // The image at `url` (a context menu's) as Atmos's wallpaper, your own:
    // fetched by Core as a site icon is (no cookies, public addresses only,
    // each redirect checked), or read from a data: address; at most
    // WALLPAPER_MAX_BYTES, and an image Atmos draws by its first bytes
    // (wallpaper-source.cjs imageTypeOf). Not the page's blob: addresses.
    // Atmos's page gets it drawn again by Core (wallpaperPng), or an
    // animation made a video by Core (wallpaperVideo), never the site's
    // bytes.
    async wallpaper(contents, url) {
      if (!setWallpaper) throw new Error('The wallpaper can’t be set from here');
      // Not even as the site's bytes (an animation): Atmos's page would decode them.
      if (noPages) throw new Error(noPages);
      const target = String(url || '');
      if (!/^(https?:|data:)/i.test(target) || target.length > 2_000_000) throw new Error('That image isn’t one Atmos can fetch');
      const why = {};
      const image = /^data:/i.test(target)
        ? policy.imageDataUrlBytes(target, WALLPAPER_MAX_BYTES)
        : await fetchIcon(contents.session, target, contents.getURL(), WALLPAPER_MAX_BYTES, null, why, WALLPAPER_FETCH_MS);
      if (!image) throw new Error(why.reason ? `The image couldn’t be fetched: ${why.reason}` : 'That isn’t an image');
      const type = imageTypeOf(image.bytes);
      if (!type) throw new Error('Only a PNG, JPEG, GIF, WebP, AVIF or BMP image can be the wallpaper');
      // Too many pixels by its header: refused before anything decodes it.
      const declared = imageDimensions(image.bytes, type);
      if (declared && !wallpaperFits(declared)) throw new Error(tooLargeForWallpaper(declared));
      // An animation becomes a video, so it keeps moving (drawn again, it
      // would keep only its first frame); one of a single frame is a still.
      const video = policy.animatedImage(image.bytes, type) ? await wallpaperVideo(image.bytes, type) : null;
      const drawn = video ? null : await wallpaperPng(image.bytes, type);
      let name = 'web-wallpaper';
      try { name = decodeURIComponent(new URL(target).pathname.split('/').pop() || '').slice(0, 120) || name; } catch { /* the default */ }
      if (/^data:/i.test(target)) name = 'web-wallpaper';
      // The video's name is the image's, as a WebM.
      const error = await setWallpaper(video
        ? { name: `${name.replace(/\.[^.]*$/, '') || 'web-wallpaper'}.webm`, type: 'video/webm', bytes: video, video: true }
        : { name, type: 'image/png', bytes: drawn });
      if (error) throw new Error(error);
      return true;
    },
    focus: contents => contents.focus(),
    state: contents => state(contents),
    // Controls for what plays in the page (atmos.web.media): play/pause, next,
    // previous, seek (seconds). The page's preload does it (web-page-preload.cjs).
    media(contents, action, value) {
      if (!policy.MEDIA_ACTIONS.includes(action)) throw new Error(`unknown media action ${String(action).slice(0, 20)}`);
      if (action === 'seek' && !(typeof value === 'number' && Number.isFinite(value) && value >= 0)) throw new Error('seek to a number of seconds, 0 or more');
      contents.send(MEDIA_CONTROL, { action, value: action === 'seek' ? value : null });
    },
    // The site's shield: up (blocking) or down (its ads and trackers allowed).
    // Kept per site; a private tab's choice stays with the private session.
    shield(contents, on) {
      const origin = policy.siteOf(contents.getURL());
      if (!origin) throw new Error('This isn’t a web page');
      settings.setPermission(origin, 'ads', on === false ? 'allow' : null, { private: isPrivateSession(contents.session) });
      for (const id of live.keys()) {
        const other = webContents.fromId(id);
        if (other && policy.siteOf(other.getURL()) === origin) sendState(other);
      }
      return shieldOf(contents);
    },
    // What was blocked on the page: the count, and by site.
    blocked(contents) {
      const entry = blockedByTab.get(contents.id);
      return {
        count: entry?.count || 0,
        hosts: [...(entry?.hosts || new Map())].sort((a, b) => b[1] - a[1]).slice(0, 50).map(([host, count]) => ({ host, count })),
      };
    },
    capture: async contents => {
      const image = await contents.capturePage();
      const size = image.getSize();
      const scaled = size.width > 960 ? image.resize({ width: 960, quality: 'good' }) : image;
      return `data:image/jpeg;base64,${scaled.toJPEG(76).toString('base64')}`;
    },
    // After the page attached it: settle its zoom, and tell the layer where
    // it stands, and, without the sandbox, what to show instead of pages.
    attached(contents) {
      applyZoom(contents);
      return { ...state(contents), private: isPrivateSession(contents.session), ...(refuseWeb ? { refused: { title: noPages, detail: String(refuseWeb.detail || '') } } : {}) };
    },
    // The tab closing: its page's last events first (closePage).
    close: contents => closePage(contents),
    // The tab put to sleep: the same, if its page lets go (sleepPage).
    sleep: contents => sleepPage(contents),
    // Out of a page's HTML fullscreen (Escape, wherever the keyboard is). In
    // a world of Core's own, where the page's scripts can't have replaced
    // document.exitFullscreen.
    exitFullscreen(contents) {
      const code = 'document.fullscreenElement ? document.exitFullscreen().then(() => true, () => false) : false';
      void contents.executeJavaScriptInIsolatedWorld(CORE_WORLD, [{ code }], true).catch(() => false);
    },
  };

  function fromAtmosPage(event) {
    return !!event?.sender && hostsWeb(event.sender) && event.senderFrame === event.sender.mainFrame && isAppUrl(event.senderFrame?.url);
  }
  const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (!fromAtmosPage(event)) throw new Error('Not allowed');
    return fn(...args);
  });

  handle('web:do', async (id, name, ...args) => {
    const contents = guestOf(id);
    if (!contents) throw new Error('That page is closed');
    if (!Object.hasOwn(commands, name)) throw new Error(`unknown command ${name}`);
    // A private page opened as the last one's session is cleared needn't
    // wait for it (R27): it's in a session of its own (endPrivateSession).
    return commands[name](contents, ...args);
  });
  handle('web:downloads', () => [...downloads.values()].map(({ record }) => ({ ...record })).reverse());
  handle('web:download-do', (id, action) => downloadAction(String(id), String(action)));
  handle('web:permission-respond', (id, answer) => settlePermission(String(id), answer?.allow === true, answer?.remember !== false));
  handle('web:external-respond', (id, allow) => {
    const request = externalRequests.get(String(id));
    if (!request) return false;
    externalRequests.delete(String(id));
    clearTimeout(request.timer);
    if (allow === true) return openExternal(policy.externalUrl(request.url)).then(() => true, () => false);
    return false;
  });
  handle('web:site-settings', () => settings.listPermissions());
  handle('web:site-setting', (origin, name, value) => { settings.setPermission(String(origin), String(name), value === null ? null : String(value)); return settings.listPermissions(); });
  handle('web:options', () => settings.options());
  handle('web:set-options', patch => {
    const before = blockAdsOn();
    const options = settings.setOptions(patch);
    if (blockAdsOn() !== before) {
      if (webSessions && blockAdsOn()) void adblocker().start();
      for (const id of live.keys()) { const contents = webContents.fromId(id); if (contents) sendState(contents); }
    }
    return options;
  });
  // The blocker: its lists, when they were updated, what it has blocked in all.
  handle('web:adblock', () => {
    if (blockAdsOn()) void adblocker().start();
    return { ...adblocker().status(), enabled: blockAdsOn() };
  });
  handle('web:adblock-update', async () => {
    const blocker = adblocker();
    await blocker.start();
    await blocker.update({ force: true });
    return { ...blocker.status(), enabled: blockAdsOn() };
  });
  handle('web:clear-data', async what => {
    const ses = configureSessions().ordinary;
    if (what?.cookies) await ses.clearStorageData();
    if (what?.cache) { await ses.clearCache(); faviconCache.clear(); artworkCache.clear(); }
    if (what?.siteSettings) settings.clear({ permissions: true, zoom: true });
    return true;
  });
  // A link meant for the browser that nobody took (its frames went meanwhile).
  handle('web:open-external', url => (/^https?:\/\//i.test(String(url)) ? openExternal(String(url)).then(() => true) : false));
  // The extension listening for links from the rest of Atmos, while its frames run.
  // The one channel naming an extension: only one the window may speak for (window-roles.cjs).
  ipcMain.handle('web:link-listener', (event, ref) => {
    if (!fromAtmosPage(event)) throw new Error('Not allowed');
    linkListener = typeof ref === 'string' && isWebExtension(ref) && actsFor(event, ref) ? ref : null;
    linkContents = linkListener ? event.sender : null;
    if (linkListener) {
      // Its window gone (Atmos Browser quit): links go to the system's browser again.
      const contents = event.sender;
      contents.once('destroyed', () => { if (linkContents === contents) { linkContents = null; linkListener = null; } });
      try { fs.mkdirSync(path.dirname(ownerFile), { recursive: true }); fs.writeFileSync(ownerFile, JSON.stringify({ ref: linkListener })); } catch { /* best effort */ }
    }
    return !!linkListener;
  });

  // ── The <webview>s the Atmos page may attach ─────────────────────────────
  function attachWebview(contents, event, webPreferences, params) {
    const fromAtmosPage = hostsWeb(contents) && isAppUrl(contents.getURL());
    const verdict = policy.webviewAttachment({ fromAtmosPage, params });
    if (!verdict.ok) {
      event.preventDefault();
      console.warn('[web] refused a <webview>:', verdict.reason);
      return;
    }
    // Its session has the browser's handlers before its page exists; a
    // private tab's is this private browsing's own (newPrivateSession).
    const { privatePartition } = configureSessions();
    const partition = verdict.webPreferences.partition === policy.PRIVATE_PARTITION ? privatePartition : verdict.webPreferences.partition;
    for (const key of Object.keys(webPreferences)) delete webPreferences[key];
    Object.assign(webPreferences, verdict.webPreferences, { partition, preload: PAGE_PRELOAD });
    for (const key of Object.keys(params)) delete params[key];
    Object.assign(params, verdict.params, { partition });
  }

  /**
   * A link the rest of Atmos would give the system browser: in a new tab of
   * Atmos Browser instead, when the user asked for that and it's running.
   * It comes to the front only just after a click or key in Atmos (one link
   * each); otherwise it waits in a tab behind, so an extension can't raise
   * the browser, and a page in your browsing session, whenever it likes.
   * Returns whether it took the link. `foreground`: you chose to open it
   * (an extension's link you said Open to), so it comes to the front.
   * Without the sandbox it never does: the system's browser has its own.
   */
  function openLink(url, { foreground = false } = {}) {
    if (noPages) return false;
    if (!settings.options().openLinks || !linkListener || !policy.isLoadable(url) || url === 'about:blank') return false;
    if (linkContents?.isDestroyed()) { linkContents = null; linkListener = null; return false; }
    if (!isWebExtension(linkListener)) { linkListener = null; return false; }
    send(null, 'open-link', { url, background: !(foreground || activations.take('atmos', 'link')) });
    return true;
  }

  /**
   * shell.openExternal for everything in the main process, Core's own code
   * and main.cjs alike, goes through openLink first, so "Open links
   * in Atmos Browser" covers every link Atmos would send to the system browser.
   */
  function routeShell() {
    shell.openExternal = (url, options) => (openLink(String(url)) ? Promise.resolve() : openExternal(url, options));
  }

  /** The extension that used the browser was removed with its data: its browsing data goes too. */
  async function forgetExtensionData(ref) {
    let owner = null;
    try { owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8')).ref; } catch { return false; }
    if (owner !== ref) return false;
    if (webSessions) {
      for (const ses of [webSessions.ordinary, ...privateSessions]) {
        try { await ses.clearStorageData(); await ses.clearCache(); } catch { /* best effort */ }
      }
    } else {
      // Not opened this run (removals are applied at startup, before any
      // page): the partition's folder goes whole.
      fs.rmSync(path.join(userData, 'Partitions', policy.PARTITION.replace(/^persist:/, '')), { recursive: true, force: true });
    }
    fs.rmSync(path.join(userData, 'browser'), { recursive: true, force: true });
    return true;
  }

  let lastPointerDown = null; // the Atmos window's last mouse-button press (setWindow)
  return {
    isWebSession,
    applyPolicy(contents) { applyPolicy(contents); track(contents); },
    attachWebview,
    configureSessions,
    openLink,
    routeShell,
    /**
     * Where and when the Atmos window last had a mouse button pressed:
     * { x, y, at } in its page's pixels, as Chromium reported it (a frame
     * can't make one up), or null.
     */
    atmosPointerDown: () => lastPointerDown,
    forgetExtensionData,
    closePages,
    setWindow(win) {
      atmosWindow = win;
      // The Atmos window's own input (its page and extensions' frames; a
      // tap only on Atmos's own page, as Electron reports touch): a link
      // Atmos then opens here comes to the front (openLink).
      const acted = () => activations.activate('atmos');
      win.webContents.on('before-input-event', (_event, input) => { if (policy.activatesUser(input)) acted(); });
      win.webContents.on('before-mouse-event', (_event, mouse) => {
        if (mouse.type !== 'mouseDown') return;
        acted();
        const zoom = win.webContents.getZoomFactor?.() || 1;
        lastPointerDown = { x: mouse.x / zoom, y: mouse.y / zoom, at: Date.now() };
      });
      win.webContents.on('input-event', (_event, input) => { if (input.type === 'touchEnd' || input.type === 'gestureTap') acted(); });
      // Before the window goes (closed, or Atmos quitting), its tabs' pages
      // close as Chrome closes them: destroying the window would destroy
      // its <webview>s without their last events. Once per window.
      let pagesClosed = false;
      win.on('close', event => {
        if (pagesClosed || !openTabs(win.webContents).length) return;
        event.preventDefault();
        pagesClosed = true;
        void closePages(win.webContents).finally(() => {
          if (quitting) app.quit();
          else if (!win.isDestroyed()) win.close();
        });
      });
    },
    /**
     * Another window that holds pages (Atmos Browser's own, in the Atmos
     * session with the shell's windows): its input counts as Atmos's (a link
     * opened just after comes to the front). Its pages are closed by whoever
     * closes it (closePages(its contents)), as it may only hide.
     */
    addWindow(win) {
      const acted = () => activations.activate('atmos');
      win.webContents.on('before-input-event', (_event, input) => { if (policy.activatesUser(input)) acted(); });
      win.webContents.on('before-mouse-event', (_event, mouse) => { if (mouse.type === 'mouseDown') acted(); });
    },
    settings,
  };
}

module.exports = { createWebHost };
