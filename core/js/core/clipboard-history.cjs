'use strict';
/**
 * Clipboard history, as Windows' Super+V,
 * in the Atmos session: the last 25 things copied, text and pictures, in
 * the main process's memory only, each forgotten a day after it was copied;
 * the ones you pin are kept on disk (each sealed with Electron's safeStorage
 * in a file of its own in clipboard-pins/, listed in clipboard.json, in
 * Atmos's folder, yours alone; written off the main thread, one pin at a
 * time) and stay through a restart and Clear all. Without secure storage, pins last until Atmos quits: never
 * written in plain text. Nothing a password manager marks as secret
 * (KeePassXC's `x-kde-passwordManagerHint`, which wl-paste reports as the
 * state "sensitive") is ever kept. Most password managers mark nothing, so a
 * copy that looks like a password or a token (looksSecret: one word, no
 * spaces, mixed kinds of characters, not a link, a path, an address or a
 * number) is kept but shown masked, and forgotten a minute after it was
 * copied, unless you pin it.
 *
 * Watched with wl-clipboard (the compositor's data-control protocol):
 * `wl-paste --watch` runs a one-line shell for each change, which says the
 * state on a line of its own and reads the copy to its end (the app that
 * copied it never sees a broken pipe). Each "data" line reads the types
 * offered (`wl-paste --list-types`), chooses text, else a PNG or JPEG
 * picture, reads that type, and lists the types again: what was read is
 * kept only if they're the same. Choosing an item puts it back with
 * `wl-copy` (it comes round again as a change, and goes to the top).
 *
 *   createHistory({ max, maxPins, maxAge })   the list alone (pure, for the tests)
 *   createClipboardHistory({ spawn, file, fs, storage, thumbnail, onChange })
 *       start() / stop()             watch, or not (only while on)
 *       view()                       what the flyout draws (previews, thumbnails)
 *       write(id)                    the item on the clipboard again: { kind } or null
 *       pin(id, on) / remove(id) / clear() / setOn(on) / isOn()
 *   createPictureDecoder({ session, WebContentsView, nativeImage })
 *       thumbnail(bytes, type)       a picture's thumbnail, made out of the main process
 */
const crypto = require('crypto');
const path = require('path');
const { imageDimensions, MAX_SIDE, MAX_PIXELS } = require('../../system/files/host/files-thumbs.cjs');

const BIN = Object.freeze({ wlPaste: '/usr/bin/wl-paste', wlCopy: '/usr/bin/wl-copy', sh: '/bin/sh' });
const MAX_ITEMS = 25;          // as Windows: the last 25 copies, pinned ones besides
const MAX_PINS = 25;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;   // an unpinned item: forgotten a day after it was copied
const SECRET_AGE_MS = 60 * 1000;          // one that looks like a password (looksSecret): a minute
const MASK = '\u2022'.repeat(8);
// How many to keep and how long, yours to choose (Settings → Desktop → Clipboard; 19 Oct): these, kept in clipboard.json.
const KEEP_CHOICES = Object.freeze([10, 25, 50, 100]);
const FORGET_CHOICES = Object.freeze({ hour: 60 * 60 * 1000, day: MAX_AGE_MS, week: 7 * MAX_AGE_MS, never: Infinity });
const keepOf = value => (KEEP_CHOICES.includes(value) ? value : MAX_ITEMS);
const forgetOf = value => (Object.hasOwn(FORGET_CHOICES, value) ? value : 'day');
const SWEEP_MS = 10 * 60 * 1000;          // how often the forgotten ones leave memory (a view never shows one)
const MAX_TEXT_BYTES = 1 << 20;
const MAX_IMAGE_BYTES = 16 << 20;
// What the history holds in memory at most, besides the pins (pictures are up to 16 MB each): past it the oldest go.
const MAX_HISTORY_BYTES = 96 << 20;
// The pins' bytes together at most: a pin past it is refused.
const MAX_PINNED_BYTES = 128 << 20;
const PIN_FILE = /^[0-9a-f]{64}$/;
const PREVIEW_CHARS = 600;     // what the flyout is sent of a text (it shows a few lines)
const READ_TIMEOUT_MS = 5000;
const ID = /^c[0-9]{1,12}$/;
/** Text, best first: what apps (and Xwayland's) offer. */
const TEXT_TYPES = Object.freeze(['text/plain;charset=utf-8', 'text/plain', 'UTF8_STRING', 'STRING', 'TEXT']);
const IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg']);
/** KeePassXC (and KDE's apps) mark a password so; Klipper keeps none of them either. */
const SECRET_HINT = 'x-kde-passwordManagerHint';
// For each change: the state (data, sensitive, nil, clear), then the copy read to its end and dropped.
const WATCH_SCRIPT = 'printf "%s\\n" "${CLIPBOARD_STATE:-data}"; exec cat >/dev/null';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Whether a copied picture may be decoded (its thumbnail made, out of the
 * main process: createPictureDecoder): any app can put one on the
 * clipboard, and it's read at once, without a click. It must be what its
 * type says (a PNG's signature, a JPEG's start) and its header must give a
 * size, at most what Atmos Files lets its sandboxed thumbnailer decode
 * (MAX_SIDE a side, MAX_PIXELS in all): a few MB of PNG can say 30,000 by
 * 30,000, gigabytes once decoded.
 */
function decodable(bytes, type) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 24) return false;
  if (type === 'image/png' && !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  if (type === 'image/jpeg' && !(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return false;
  if (!IMAGE_TYPES.includes(type)) return false;
  const size = imageDimensions(bytes, type);
  return !!size && size.width > 0 && size.height > 0 && size.width <= MAX_SIDE && size.height <= MAX_SIDE && size.width * size.height <= MAX_PIXELS;
}

/** `wl-paste --list-types`' answer: one type a line, a sane number of plain ones. */
function parseTypes(text) {
  return String(text || '').split('\n').map(line => line.trim())
    .filter(line => line && line.length <= 255 && !/[\u0000-\u001f\u007f]/.test(line)).slice(0, 64);
}

/** The type to keep from those offered: { kind, type }, or null (a secret, or nothing Atmos keeps). */
function chooseType(types) {
  if (!Array.isArray(types) || types.includes(SECRET_HINT)) return null;
  const text = TEXT_TYPES.find(type => types.includes(type));
  if (text) return { kind: 'text', type: text };
  const image = IMAGE_TYPES.find(type => types.includes(type));
  return image ? { kind: 'image', type: image } : null;
}

/**
 * Whether a copied text looks like a password or a token: one word of 8 to
 * 128 characters (a newline at its end aside), no whitespace in it, not a
 * link, a path, an e-mail address, a number or words joined by dots, dashes
 * and the like (an identifier, a domain); and either three kinds of
 * character (lower, upper, digits, symbols) or two over 20 characters long,
 * with enough entropy for either (so "Password" or "aaaaaaaa1" aren't).
 */
function looksSecret(text) {
  if (typeof text !== 'string') return false;
  const word = text.replace(/\r?\n$/, '');
  const length = [...word].length;
  if (length < 8 || length > 128 || /\s/u.test(word)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(word) && /^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:|magnet:|file:|data:|urn:)/i.test(word)) return false;
  if (/^(?:\/|~\/|\.\.?\/)/.test(word) || /^[A-Za-z]:\\/.test(word)) return false;
  if (/^[^@]+@[^@]+\.[A-Za-z]{2,}$/.test(word)) return false;
  if (/^[+-]?[0-9][0-9.,:_/'-]*$/.test(word)) return false;
  const parts = word.split(/[._\-/:]+/).filter(Boolean);
  if (parts.length >= 2 && parts.every(part => /^\p{L}+$/u.test(part))) return false;
  const kinds = [/\p{Ll}/u, /\p{Lu}/u, /\p{Nd}/u, /[^\p{L}\p{Nd}]/u].filter(kind => kind.test(word)).length;
  const counts = new Map();
  for (const char of word) counts.set(char, (counts.get(char) || 0) + 1);
  let bits = 0;
  for (const count of counts.values()) bits -= (count / length) * Math.log2(count / length);
  if (kinds >= 3) return bits >= 2.5;
  return kinds === 2 && length >= 20 && bits >= 3.2;
}

/** A text worth keeping: not empty, not only whitespace. */
const worthKeeping = text => typeof text === 'string' && /\S/.test(text);

/** A text's start, for the flyout: at most PREVIEW_CHARS, whether there's more. */
function preview(text) {
  const chars = [...text];
  return { text: chars.slice(0, PREVIEW_CHARS).join(''), more: chars.length > PREVIEW_CHARS };
}

/**
 * The list, most recent first. An item: { id, kind: 'text' | 'image', type,
 * bytes (Buffer), hash, pinned, at, thumb, secret }. A copy already there
 * goes to the top (pinned or not). Past `max` unpinned items, the oldest
 * unpinned goes; an unpinned one `maxAge` after it was copied (or unpinned)
 * goes too, and one that looks like a password (`secret`) `secretAge` after.
 */
function createHistory({ max = MAX_ITEMS, maxPins = MAX_PINS, maxAge = MAX_AGE_MS, secretAge = SECRET_AGE_MS, maxBytes = MAX_HISTORY_BYTES, maxPinnedBytes = MAX_PINNED_BYTES, now = Date.now } = {}) {
  let items = [];
  let limit = max, age = maxAge;
  let next = 1;
  const hashOf = (type, bytes) => crypto.createHash('sha256').update(type.startsWith('image/') ? type : 'text').update('\0').update(bytes).digest('hex');
  /** Drops what's past `max`, `maxBytes` or `maxAge` (pins never); says how many went. */
  const trim = () => {
    const before = items.length;
    const oldest = now() - age;
    const oldestSecret = now() - Math.min(age, secretAge);
    let unpinned = 0, bytes = 0;
    items = items.filter(item => item.pinned || (item.at > (item.secret ? oldestSecret : oldest) && ++unpinned <= limit && (bytes += item.bytes.length) <= maxBytes));
    return before - items.length;
  };
  const pinnedBytes = () => items.reduce((sum, item) => sum + (item.pinned ? item.bytes.length : 0), 0);
  return {
    /** A copy: added at the top, or the same one there moved up. Returns the item. */
    add({ kind, type, bytes, pinned = false, at = now(), thumb = null }) {
      if (!['text', 'image'].includes(kind) || !Buffer.isBuffer(bytes) || !bytes.length) return null;
      const hash = hashOf(type, bytes);
      const found = items.find(item => item.hash === hash);
      if (found) {
        items = [found, ...items.filter(item => item !== found)];
        found.at = at;
        return found;
      }
      const secret = kind === 'text' && looksSecret(bytes.toString('utf8'));
      const item = { id: `c${next++}`, kind, type, bytes, hash, pinned: false, at, thumb, secret };
      items.unshift(item);
      if (pinned) this.pin(item.id, true);
      trim();
      return item;
    },
    get: id => (typeof id === 'string' && ID.test(id) ? items.find(item => item.id === id) || null : null),
    /** Pinned (kept on disk, and through Clear all), or not; no more than `maxPins`. */
    pin(id, on) {
      const item = this.get(id);
      if (!item) return false;
      if (on === true && !item.pinned && (items.filter(other => other.pinned).length >= maxPins || pinnedBytes() + item.bytes.length > maxPinnedBytes)) return false;
      // Unpinned: its day starts now, however long ago it was copied.
      if (item.pinned && on !== true) item.at = now();
      item.pinned = on === true;
      trim();
      return true;
    },
    remove(id) {
      const item = this.get(id);
      if (!item) return false;
      items = items.filter(other => other !== item);
      return true;
    },
    /** Clear all, as Windows: the pinned ones stay. */
    clear() { items = items.filter(item => item.pinned); },
    /** What's a day old forgotten now: whether anything was. */
    expire: () => trim() > 0,
    /** How many unpinned to keep and for how long (ms; Infinity: until they're pushed out): what's past them goes now. */
    setLimits({ max: nextMax = limit, maxAge: nextAge = age } = {}) { limit = nextMax; age = nextAge; return trim(); },
    list() { trim(); return [...items]; },
    pinned: () => items.filter(item => item.pinned),
  };
}

// ── Thumbnails ──────────────────────────────────────────────────────────────
// A copied picture is whatever the app that copied it made, read at once,
// with no click. So it's decoded as Atmos Browser decodes a site's icon
// (web-host.cjs): in a renderer of its own, sandboxed, in a session with no
// network and nothing else in it; never in the main process, which is the
// desktop (a 100 MP picture decoded there froze it at every copy). What
// comes back is the thumbnail's pixels only, which the main process makes a
// PNG of itself: a decoder bug reaches nothing more than that throwaway page.
const THUMB_PARTITION = 'atmos-clipboard-pictures';
const THUMB_WIDTH = 480;
const THUMB_HEIGHT = 1920;     // the flyout draws one 160 pixels high at most
const DECODE_MS = 10000;
const DECODER_IDLE_MS = 60 * 1000;
// In the decoder's page: the picture fitted into maxWidth by maxHeight (never
// larger), as RGBA pixels drawn on a canvas read back by the CPU.
const DECODE_PICTURE = `(async (b64, type, maxWidth, maxHeight) => {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const bitmap = await createImageBitmap(new Blob([bytes], { type }));
  const scale = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const data = context.getImageData(0, 0, width, height).data;
  let text = '';
  for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000));
  return { width, height, rgba: btoa(text) };
})`;

/**
 * The decoder's answer, a thumbnail's RGBA pixels (unpremultiplied, as a
 * canvas gives them), as { width, height, bitmap } in premultiplied BGRA for
 * nativeImage.createFromBitmap; null for anything else.
 */
function thumbBitmap(answer) {
  const { width, height, rgba } = answer && typeof answer === 'object' ? answer : {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > THUMB_WIDTH || height > THUMB_HEIGHT) return null;
  if (typeof rgba !== 'string' || rgba.length !== Math.ceil(width * height * 4 / 3) * 4) return null;
  const pixels = Buffer.from(rgba, 'base64');
  if (pixels.length !== width * height * 4) return null;
  const bitmap = Buffer.alloc(pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3];
    bitmap[i] = Math.round((pixels[i + 2] * alpha) / 255);
    bitmap[i + 1] = Math.round((pixels[i + 1] * alpha) / 255);
    bitmap[i + 2] = Math.round((pixels[i] * alpha) / 255);
    bitmap[i + 3] = alpha;
  }
  return { width, height, bitmap };
}

/**
 * thumbnail(bytes, type): a PNG data: URL at most THUMB_WIDTH wide and
 * THUMB_HEIGHT high, or null (not decodable, broken, too slow). One picture
 * at a time. The page goes after a minute unused, or when one fails (a new
 * one next time).
 */
function createPictureDecoder({ session, WebContentsView, nativeImage, setTimer = setTimeout, clearTimer = clearTimeout, decodeMs = DECODE_MS, idleMs = DECODER_IDLE_MS }) {
  let decoder = null; // { view, ready, idle }
  let queue = Promise.resolve();

  function close() {
    const current = decoder;
    decoder = null;
    if (!current) return;
    clearTimer(current.idle);
    try { if (!current.view.webContents.isDestroyed()) current.view.webContents.close(); } catch { /* gone */ }
  }

  function page() {
    if (decoder && !decoder.view.webContents.isDestroyed()) return decoder;
    const ses = session.fromPartition(THUMB_PARTITION);
    if (!ses.__atmosClipboardPictures) {
      ses.__atmosClipboardPictures = true;
      ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !/^(blob|data):/i.test(details.url) && details.url !== 'about:blank' }));
      ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      ses.setPermissionCheckHandler(() => false);
    }
    const view = new WebContentsView({
      webPreferences: {
        partition: THUMB_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false,
        webSecurity: true, webgl: false, plugins: false, spellcheck: false, backgroundThrottling: false,
      },
    });
    const made = { view, ready: view.webContents.loadURL('about:blank'), idle: null };
    view.webContents.on('render-process-gone', () => { if (decoder === made) decoder = null; });
    decoder = made;
    return made;
  }

  async function decode(bytes, type) {
    if (!decodable(bytes, type)) return null;
    const current = page();
    clearTimer(current.idle);
    let timer;
    try {
      await current.ready;
      const script = `${DECODE_PICTURE}(${JSON.stringify(bytes.toString('base64'))}, ${JSON.stringify(type)}, ${THUMB_WIDTH}, ${THUMB_HEIGHT})`;
      const answer = await Promise.race([
        current.view.webContents.executeJavaScript(script),
        new Promise((_, reject) => { timer = setTimer(() => reject(new Error('the picture took too long')), decodeMs); }),
      ]);
      const thumb = thumbBitmap(answer);
      if (!thumb) return null;
      const url = nativeImage.createFromBitmap(thumb.bitmap, { width: thumb.width, height: thumb.height }).toDataURL();
      return typeof url === 'string' && url.startsWith('data:image/png;base64,') ? url : null;
    } catch {
      // Stuck or broken: a new page next time.
      close();
      return null;
    } finally {
      clearTimer(timer);
      if (decoder === current) current.idle = setTimer(close, idleMs);
    }
  }

  return {
    thumbnail(bytes, type) {
      const run = queue.then(() => decode(bytes, type));
      queue = run.catch(() => null);
      return run;
    },
    close,
  };
}

/** What the flyout gets for an item: never the whole of a long text, a password's mask, a thumbnail for a picture. */
function viewOf(item) {
  const base = { id: item.id, kind: item.kind, pinned: item.pinned, at: item.at };
  if (item.kind === 'text' && item.secret) return { ...base, text: MASK, more: false, secret: true };
  if (item.kind === 'text') return { ...base, ...preview(item.bytes.toString('utf8')) };
  return { ...base, image: typeof item.thumb === 'string' ? item.thumb : null };
}

/** Whether Electron's safeStorage can seal here, now (on Linux, with the desktop's keyring). */
function canSeal(storage) {
  try { return !!storage?.isEncryptionAvailable?.(); } catch { return false; }
}

/** Pinned items as records: [{ kind, type, data (text, or base64), at }], the oldest pin last (an earlier Atmos's format). */
function pinRecords(items) {
  return items.map(item => ({ kind: item.kind, type: item.type, data: item.kind === 'text' ? item.bytes.toString('utf8') : item.bytes.toString('base64'), at: item.at }));
}

/** Records read back as items: only what they say they are, MAX_PINS at most. */
function pinsFrom(records) {
  return (Array.isArray(records) ? records : []).slice(0, MAX_PINS).map(pin => {
    if (!pin || typeof pin.data !== 'string' || !Number.isFinite(pin.at)) return null;
    if (pin.kind === 'text' && TEXT_TYPES.includes(pin.type) && Buffer.byteLength(pin.data) <= MAX_TEXT_BYTES && worthKeeping(pin.data)) return { kind: 'text', type: pin.type, bytes: Buffer.from(pin.data, 'utf8'), at: pin.at };
    if (pin.kind === 'image' && IMAGE_TYPES.includes(pin.type) && pin.data.length <= Math.ceil(MAX_IMAGE_BYTES / 3) * 4 && /^[A-Za-z0-9+/]+={0,2}$/.test(pin.data)) return { kind: 'image', type: pin.type, bytes: Buffer.from(pin.data, 'base64'), at: pin.at };
    return null;
  }).filter(Boolean);
}

/** The pins as clipboard.json lists them: [{ file (the item's hash), kind, type, at }], the oldest pin last. */
function pinList(items) {
  return items.map(item => ({ file: item.hash, kind: item.kind, type: item.type, at: item.at }));
}

/** A listed pin, as clipboard.json says it: only a file name of a hash, a kind and type Atmos keeps, a time. */
const listedPin = pin => !!pin && typeof pin.file === 'string' && PIN_FILE.test(pin.file) && Number.isFinite(pin.at)
  && ((pin.kind === 'text' && TEXT_TYPES.includes(pin.type)) || (pin.kind === 'image' && IMAGE_TYPES.includes(pin.type)));

/** One pin's file: its text, or its picture in base64, sealed with safeStorage. */
function sealPin(item, storage) {
  return storage.encryptString(item.kind === 'text' ? item.bytes.toString('utf8') : item.bytes.toString('base64'));
}
/** A pin's file opened (throws when it can't be: another keyring's); null for what it isn't. */
function openPin(listed, sealed, storage) {
  return pinsFrom([{ kind: listed.kind, type: listed.type, at: listed.at, data: storage.decryptString(sealed) }])[0] || null;
}

/**
 * clipboard.json: { on, keep, forget, pins: [{ file, kind, type, at }] },
 * each pin's content in clipboard-pins/<file>, sealed (sealPin). Returns
 * { on, keep, forget, listed } for that. Earlier Atmoses wrote the pins
 * inside it: `sealed`, all of them as JSON sealed with safeStorage in
 * base64, or `pins` with their data in plain text. Those come back as
 * { on, pins } and with them `plain`; or `sealed` (kept as it is) when there's
 * no secure storage to open it now; or `unreadable` when it never will open
 * (another keyring's). Either is written as files at the next save.
 */
function readSaved(raw, storage = null) {
  let saved;
  try { saved = JSON.parse(raw); } catch { return { on: true, pins: [] }; }
  if (!saved || typeof saved !== 'object') return { on: true, pins: [] };
  const on = saved.on !== false;
  const limits = { keep: keepOf(saved.keep), forget: forgetOf(saved.forget) };
  if (typeof saved.sealed === 'string') {
    if (!canSeal(storage)) return { on, ...limits, pins: [], sealed: saved.sealed };
    try { return { on, ...limits, pins: pinsFrom(JSON.parse(storage.decryptString(Buffer.from(saved.sealed, 'base64')))) }; }
    catch { return { on, ...limits, pins: [], unreadable: true }; }
  }
  if (Array.isArray(saved.pins) && (!saved.pins.length || saved.pins.some(pin => pin && typeof pin.file === 'string'))) {
    return { on, ...limits, pins: [], listed: saved.pins.filter(listedPin).slice(0, MAX_PINS) };
  }
  const pins = pinsFrom(saved.pins);
  return { on, ...limits, pins, plain: pins.length > 0 };
}

/** What clipboard.json is to hold: { on, keep, forget, pins }, or null when there's no secure storage to seal the pins with. */
function savedOf({ on, keep = MAX_ITEMS, forget = 'day', pins }, storage = null) {
  if (!canSeal(storage)) return null;
  return { on: on !== false, keep: keepOf(keep), forget: forgetOf(forget), pins: pinList(pins) };
}

/** A program's output as bytes, at most `limit` of them (more: it's ended, and null). */
function readProgram(spawn, file, args, { limit, timeout = READ_TIMEOUT_MS }) {
  return new Promise(resolve => {
    let child;
    try { child = spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'] }); } catch { resolve(null); return; }
    const chunks = [];
    let size = 0, done = false;
    const finish = value => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish(null); }, timeout);
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { try { child.kill(); } catch { /* gone */ } finish(null); return; }
      chunks.push(chunk);
    });
    child.on('error', () => finish(null));
    child.on('close', code => finish(code === 0 ? Buffer.concat(chunks) : null));
  });
}

function createClipboardHistory({ spawn, file, fs = require('fs'), storage = null, thumbnail = () => null, onChange = () => {}, warn = console.warn, bins = BIN, max = MAX_ITEMS, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const history = createHistory({ max, now });
  let on = true;
  let keep = max, forget = 'day';
  let watcher = null;       // wl-paste --watch, while watching
  let stopped = true;
  let restartTimer = null;
  let sweepTimer = null;
  let failures = 0;
  let reading = null, again = false;
  // Without secure storage, what clipboard.json held stays as it was: pins
  // sealed before (which can't be opened now), or an earlier Atmos's plain
  // ones (less those since unpinned or deleted). This run's own pins are
  // never written.
  let sealedBefore = null;
  let listedBefore = [];
  const plainBefore = new Set();
  let toldUnsealed = false;
  const thumbing = new Set();   // pictures whose thumbnail is being made
  const pinDir = path.join(path.dirname(file), 'clipboard-pins');
  const pinPath = name => path.join(pinDir, name);
  const onDisk = new Set();     // the pins' files there now (by hash): each written once
  const unsealed = () => {
    if (toldUnsealed) return;
    toldUnsealed = true;
    warn('[clipboard] no secure storage (safeStorage): pinned items are kept until Atmos quits, never written in plain text');
  };

  /**
   * What a save writes: clipboard.json's body, and the pins' files not
   * there yet (sealed as they're written); `tidy` when the folder holds
   * the pins listed and no others.
   */
  function plan() {
    const pins = history.pinned();
    let body = null;
    try { body = savedOf({ on, keep, forget, pins }, storage); } catch (error) { warn(`[clipboard] pins not sealed: ${error.message}`); }
    if (body) {
      sealedBefore = null;
      listedBefore = [];
      plainBefore.clear();
      return { body, files: pins.filter(item => !onDisk.has(item.hash)), tidy: true };
    }
    // One of the plain ones unpinned or deleted leaves the file for good (pinned again, it's this run's).
    for (const item of plainBefore) if (!pins.includes(item)) plainBefore.delete(item);
    if (pins.some(item => !plainBefore.has(item))) unsealed();
    const before = pins.filter(item => plainBefore.has(item));
    const kept = listedBefore.length ? listedBefore : before.length ? pinRecords(before) : null;
    return { body: { on, keep, forget, ...(sealedBefore ? { sealed: sealedBefore } : {}), ...(kept ? { pins: kept } : {}) }, files: [], tidy: false };
  }
  /** A pin's file sealed now; null (and left out of the list) when it can't be. */
  function sealed(item, body) {
    try { return sealPin(item, storage); } catch (error) {
      warn(`[clipboard] a pin not sealed: ${error.message}`);
      body.pins = body.pins.filter(pin => pin.file !== item.hash);
      return null;
    }
  }
  // Saves go one after another, off the main thread (fs.promises); each writes what's pinned when it runs.
  // A save superseded meanwhile writes its pins' files but not clipboard.json (the next one does).
  const io = fs.promises ? fs.promises : {
    mkdir: async (...args) => fs.mkdirSync(...args), writeFile: async (...args) => fs.writeFileSync(...args),
    rename: async (...args) => fs.renameSync(...args), readdir: async (...args) => fs.readdirSync(...args), unlink: async (...args) => fs.unlinkSync(...args),
  };
  let writing = Promise.resolve();
  let queued = false;
  let generation = 0, written = 0;
  async function writeLater() {
    queued = false;
    const at = generation;
    const { body, files, tidy } = plan();
    try {
      await io.mkdir(path.dirname(file), { recursive: true });
      if (files.length) await io.mkdir(pinDir, { recursive: true, mode: 0o700 });
      for (const item of files) {
        const bytes = sealed(item, body);
        if (!bytes) continue;
        await io.writeFile(pinPath(`${item.hash}.tmp`), bytes, { mode: 0o600 });
        await io.rename(pinPath(`${item.hash}.tmp`), pinPath(item.hash));
        onDisk.add(item.hash);
      }
      if (at !== generation) return;
      await io.writeFile(`${file}.tmp`, JSON.stringify(body), { mode: 0o600 });
      // Written at quit meanwhile (saveNow, its own temporary file): that one stands.
      if (at !== generation) return;
      await io.rename(`${file}.tmp`, file);
      written = at;
      if (tidy) await tidyPins(body, name => io.unlink(name), () => io.readdir(pinDir));
    } catch (error) { warn(`[clipboard] not saved: ${error.message}`); }
  }
  /** The pins' files clipboard.json no longer lists, removed (never anything else in the folder). */
  async function tidyPins(body, unlink, readdir) {
    let names;
    try { names = await readdir(); } catch { return; }
    const listed = new Set(body.pins.map(pin => pin.file));
    for (const name of names) {
      if (!PIN_FILE.test(name) || listed.has(name)) continue;
      try { await unlink(pinPath(name)); } catch { /* gone */ }
      onDisk.delete(name);
    }
  }
  function save() {
    generation += 1;
    if (queued) return;
    queued = true;
    writing = writing.then(writeLater);
  }
  /** At quit: what isn't written yet, written now, on this thread. */
  function saveNow() {
    if (written === generation && !queued) return;
    generation += 1;
    const at = generation;
    const { body, files, tidy } = plan();
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (files.length) fs.mkdirSync(pinDir, { recursive: true, mode: 0o700 });
      for (const item of files) {
        const bytes = sealed(item, body);
        if (!bytes) continue;
        fs.writeFileSync(pinPath(`${item.hash}.tmp`), bytes, { mode: 0o600 });
        fs.renameSync(pinPath(`${item.hash}.tmp`), pinPath(item.hash));
        onDisk.add(item.hash);
      }
      fs.writeFileSync(`${file}.now.tmp`, JSON.stringify(body), { mode: 0o600 });
      fs.renameSync(`${file}.now.tmp`, file);
      written = at;
      if (tidy) void tidyPins(body, async name => fs.unlinkSync(name), async () => fs.readdirSync(pinDir));
    } catch (error) { warn(`[clipboard] not saved: ${error.message}`); }
  }
  // What was pinned, back as it was (the oldest first, so the newest ends on top).
  let saved = null;
  try { saved = readSaved(fs.readFileSync(file, 'utf8'), storage); } catch { /* nothing saved yet */ }
  if (saved) {
    on = saved.on;
    keep = saved.keep ?? keep;
    forget = saved.forget ?? forget;
    history.setLimits({ max: keep, maxAge: FORGET_CHOICES[forget] });
    let unreadable = !!saved.unreadable;
    const pins = [...saved.pins];
    if (saved.listed && !canSeal(storage)) { listedBefore = saved.listed; if (listedBefore.length) unsealed(); }
    else if (saved.listed) {
      for (const listed of saved.listed) {
        try {
          if (fs.statSync(pinPath(listed.file)).size > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4096) continue;
          const pin = openPin(listed, fs.readFileSync(pinPath(listed.file)), storage);
          if (pin) pins.push({ ...pin, file: listed.file });
        } catch (error) { if (error?.code !== 'ENOENT') unreadable = true; }
      }
    }
    for (const pin of pins.reverse()) {
      const item = history.add({ ...pin, pinned: true });
      makeThumb(item);
      if (item && saved.plain) plainBefore.add(item);
      if (item && pin.file === item.hash) onDisk.add(item.hash);
    }
    if (unreadable) warn('[clipboard] the pinned items saved before can\u2019t be opened (sealed with another keyring): starting without them');
    if (saved.sealed) { sealedBefore = saved.sealed; unsealed(); }
    // An earlier Atmos's pins inside clipboard.json (plain, or sealed together): each in a file of its own now, if it can be.
    if (saved.pins.length && canSeal(storage)) save();
  }

  const changed = () => { try { onChange(); } catch { /* the flyout's to redraw */ } };

  // A picture's thumbnail comes after it (made out of this process): the flyout is told then.
  function makeThumb(item) {
    if (item?.kind !== 'image' || item.thumb !== null || thumbing.has(item)) return;
    thumbing.add(item);
    Promise.resolve().then(() => thumbnail(item.bytes, item.type)).then(thumb => {
      if (typeof thumb !== 'string') return;
      item.thumb = thumb;
      if (history.get(item.id) === item) changed();
    }, () => {}).finally(() => thumbing.delete(item));
  }

  // One that looks like a password leaves memory a minute after it was copied, not at the next sweep.
  let secretTimer = null;
  function forgetSoon() {
    clearTimer(secretTimer);
    secretTimer = setTimer(() => { secretTimer = null; if (history.expire()) changed(); }, SECRET_AGE_MS + 1000);
    secretTimer?.unref?.();
  }

  // A day after it was copied, an unpinned item leaves memory, shown or not.
  function sweep() {
    clearTimer(sweepTimer);
    sweepTimer = setTimer(() => { if (history.expire()) changed(); sweep(); }, SWEEP_MS);
    sweepTimer?.unref?.();
  }

  /** The types the clipboard offers now, or null. */
  async function listTypes() {
    const listed = await readProgram(spawn, bins.wlPaste, ['--list-types'], { limit: 64 * 1024 });
    return listed ? parseTypes(listed.toString('utf8')) : null;
  }

  /** What's on the clipboard now, kept (one read at a time; a change meanwhile reads again after). */
  async function readNow() {
    if (reading) { again = true; return reading; }
    reading = (async () => {
      do {
        again = false;
        const listed = await listTypes();
        const chosen = listed && chooseType(listed);
        if (!chosen || !on) continue;
        const limit = chosen.kind === 'text' ? MAX_TEXT_BYTES : MAX_IMAGE_BYTES;
        const bytes = await readProgram(spawn, bins.wlPaste, ['--no-newline', '--type', chosen.type], { limit });
        if (!bytes || !bytes.length || !on) continue;
        // Listed and read are two runs of wl-paste, so what was read may be a
        // later copy than what was listed: a password copied meanwhile
        // (KeePassXC's user name, then its password). So it's kept only if
        // the clipboard still offers the same types: a secret's hint now, or
        // any other copy (the watcher reports that one), and it's dropped.
        const after = await listTypes();
        if (!after || after.join('\n') !== listed.join('\n')) continue;
        if (chosen.kind === 'text' && !worthKeeping(bytes.toString('utf8'))) continue;
        const item = history.add({ ...chosen, bytes });
        makeThumb(item);
        if (item?.secret && !item.pinned) forgetSoon();
        if (item) changed();
      } while (again);
    })().finally(() => { reading = null; });
    return reading;
  }

  function watch() {
    if (stopped || !on || watcher) return;
    let child;
    const startedAt = Date.now();
    try { child = spawn(bins.wlPaste, ['--watch', bins.sh, '-c', WATCH_SCRIPT], { stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch (error) { warn(`[clipboard] wl-paste: ${error.message}`); return; }
    watcher = child;
    let rest = '';
    child.stdout.setEncoding('utf8').on('data', chunk => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop().slice(-64);
      // "sensitive": a password manager's secret, never read; "nil", "clear": nothing on it.
      if (lines.some(line => line.trim() === 'data')) void readNow();
    });
    child.on('error', error => warn(`[clipboard] wl-paste: ${error.message}`));
    child.on('close', code => {
      if (watcher === child) watcher = null;
      if (stopped || !on) return;
      // Ended by itself (no data-control, the display gone): tried again, less often each time it fails at once.
      failures = Date.now() - startedAt > 30000 ? 0 : failures + 1;
      if (failures > 6) { warn(`[clipboard] wl-paste --watch keeps ending (${code}): history off until Atmos starts again`); return; }
      restartTimer = setTimer(watch, Math.min(60000, 1000 * 2 ** failures));
    });
  }

  function unwatch() {
    clearTimer(restartTimer);
    restartTimer = null;
    const child = watcher;
    watcher = null;
    // Only the process Atmos started (never one found by name).
    if (child) { try { child.kill(); } catch { /* gone */ } }
  }

  return {
    start() { stopped = false; failures = 0; watch(); sweep(); },
    stop() { stopped = true; unwatch(); clearTimer(sweepTimer); sweepTimer = null; clearTimer(secretTimer); secretTimer = null; saveNow(); },
    /** For the tests: once what's been saved is on disk. */
    saved: () => writing.then(() => writing),
    isOn: () => on,
    /** On or off (Settings → Desktop; the flyout's Turn on). Off: the history forgotten, the pinned ones kept. */
    setOn(value) {
      on = value === true;
      if (on) { failures = 0; watch(); } else { unwatch(); history.clear(); }
      save();
      changed();
      return on;
    },
    /** How many to keep (KEEP_CHOICES) and for how long (FORGET_CHOICES' names): what's past them forgotten now, kept. */
    setLimits({ keep: nextKeep = keep, forget: nextForget = forget } = {}) {
      keep = keepOf(nextKeep);
      forget = forgetOf(nextForget);
      if (history.setLimits({ max: keep, maxAge: FORGET_CHOICES[forget] })) changed();
      save();
      return { keep, forget };
    },
    limits: () => ({ keep, forget }),
    view: () => ({ on, items: on ? history.list().map(viewOf) : [] }),
    count: () => history.list().length,
    /** The item on the clipboard again (wl-copy, which stays to hand it over): { kind }, or null. */
    write(id) {
      const item = history.get(id);
      if (!item) return Promise.resolve(null);
      return new Promise(resolve => {
        let child;
        try { child = spawn(bins.wlCopy, ['--type', item.type], { stdio: ['pipe', 'ignore', 'ignore'] }); } catch { resolve(null); return; }
        // Its first process ends once the copy is the clipboard's (the second stays to hand it over).
        child.on('error', () => resolve(null));
        child.on('close', code => resolve(code === 0 ? { kind: item.kind } : null));
        child.stdin.on('error', () => {});
        child.stdin.end(item.bytes);
      });
    },
    pin(id, value) {
      const item = history.get(id);
      if (!item || !history.pin(id, value === true)) return false;
      if (item.secret && !item.pinned) forgetSoon();
      // An earlier Atmos's plain pin unpinned leaves its file for good (pinned again, it's this run's).
      if (!item.pinned) plainBefore.delete(item);
      save();
      changed();
      return true;
    },
    remove(id) {
      const item = history.get(id);
      if (!item || !history.remove(id)) return false;
      plainBefore.delete(item);
      if (item.pinned) save();
      changed();
      return true;
    },
    clear() { history.clear(); changed(); return true; },
    /** For the tests: read once now, as a change would. */
    readNow,
  };
}

/**
 * The keys that paste in a window (Hyprland sends them to it, hypr.cjs
 * `paste`): Ctrl+Shift+V in a terminal (Atmos's Terminal, and the usual
 * terminal apps by class), Ctrl+V elsewhere.
 */
const TERMINAL_CLASSES = new Set(['kitty', 'foot', 'footclient', 'alacritty', 'org.wezfurlong.wezterm', 'wezterm', 'com.mitchellh.ghostty', 'ghostty',
  'org.gnome.console', 'kgx', 'gnome-terminal-server', 'org.gnome.terminal', 'org.kde.konsole', 'konsole', 'xterm', 'uxterm', 'urxvt', 'st', 'st-256color',
  'terminator', 'tilix', 'com.gexperts.tilix', 'io.elementary.terminal', 'xfce4-terminal', 'lxterminal', 'qterminal', 'termite', 'sakura', 'rio', 'contour', 'blackbox', 'com.raggesilver.blackbox']);
function pasteKeys(window) {
  if (!window) return null;
  if (window.kind === 'panel') return window.panel === 'terminal' ? 'terminal' : 'plain';
  if (window.kind === 'native') return TERMINAL_CLASSES.has(String(window.class || '').toLowerCase()) ? 'terminal' : 'plain';
  return 'plain';
}

module.exports = { BIN, MAX_ITEMS, MAX_AGE_MS, SECRET_AGE_MS, MAX_HISTORY_BYTES, MAX_PINNED_BYTES, KEEP_CHOICES, FORGET_CHOICES, SWEEP_MS, PREVIEW_CHARS, SECRET_HINT, WATCH_SCRIPT,
  THUMB_WIDTH, THUMB_HEIGHT, parseTypes, chooseType, preview, looksSecret, createHistory, viewOf, readSaved, savedOf, sealPin, openPin, createClipboardHistory, pasteKeys, decodable,
  thumbBitmap, createPictureDecoder };
