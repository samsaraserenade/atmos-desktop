'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const {
  BIN, MAX_ITEMS, MAX_AGE_MS, SECRET_AGE_MS, SWEEP_MS, SECRET_HINT, WATCH_SCRIPT, PREVIEW_CHARS,
  parseTypes, chooseType, looksSecret, createHistory, viewOf, readSaved, savedOf, sealPin, openPin, MAX_HISTORY_BYTES, MAX_PINNED_BYTES, createClipboardHistory, pasteKeys, decodable,
  thumbBitmap, createPictureDecoder, THUMB_WIDTH, THUMB_HEIGHT,
} = require('./clipboard-history.cjs');
const { tinyPng } = require('../../system/files/host/files-thumbs.cjs');

const text = value => ({ kind: 'text', type: 'text/plain;charset=utf-8', bytes: Buffer.from(value) });
/** A stand-in for Electron's safeStorage: what it seals reads back only with the same key, and never as it was. */
const sealer = ({ available = true, key = 0xa5 } = {}) => ({
  isEncryptionAvailable: () => available,
  encryptString: value => Buffer.from(value, 'utf8').map(byte => byte ^ key),
  decryptString: bytes => Buffer.from(bytes).map(byte => byte ^ key).toString('utf8'),
});

test('the types offered: text first, else a PNG or JPEG; a password manager\'s secret never', () => {
  assert.deepEqual(parseTypes('text/plain;charset=utf-8\nUTF8_STRING\n\n  image/png \nbad\u0001type\n'), ['text/plain;charset=utf-8', 'UTF8_STRING', 'image/png']);
  assert.deepEqual(chooseType(['text/html', 'image/png', 'text/plain']), { kind: 'text', type: 'text/plain' });
  assert.deepEqual(chooseType(['UTF8_STRING', 'TEXT']), { kind: 'text', type: 'UTF8_STRING' });
  assert.deepEqual(chooseType(['text/html', 'image/png']), { kind: 'image', type: 'image/png' }, 'a picture copied in a browser');
  assert.deepEqual(chooseType(['image/jpeg']), { kind: 'image', type: 'image/jpeg' });
  assert.equal(chooseType(['text/plain', SECRET_HINT]), null, 'KeePassXC\'s password');
  assert.equal(chooseType(['application/x-something', 'image/svg+xml']), null);
  assert.equal(chooseType('text/plain'), null);
});

test('a copied picture is decoded only when it is what it says and its header gives a size Atmos decodes', () => {
  const png = tinyPng({});
  assert.equal(decodable(png, 'image/png'), true);
  // The same PNG saying 30,000 by 30,000 (a few bytes, gigabytes decoded).
  const bomb = Buffer.from(png);
  bomb.writeUInt32BE(30000, 16); bomb.writeUInt32BE(30000, 20);
  assert.equal(decodable(bomb, 'image/png'), false);
  const wide = Buffer.from(png);
  wide.writeUInt32BE(25000, 16); wide.writeUInt32BE(10, 20);
  assert.equal(decodable(wide, 'image/png'), false, 'too wide, however few pixels');
  // A JPEG: its start, then a frame header (SOF0) with its size.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Buffer.alloc(14), 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x00, 0x03, 0x00, 0x03, ...Buffer.alloc(12)]);
  assert.equal(decodable(jpeg, 'image/jpeg'), true);
  assert.equal(decodable(png, 'image/jpeg'), false, 'not what its type says');
  assert.equal(decodable(jpeg, 'image/png'), false);
  assert.equal(decodable(png.subarray(0, 20), 'image/png'), false, 'cut short');
  assert.equal(decodable(png, 'image/gif'), false);
  assert.equal(decodable('not bytes', 'image/png'), false);
});

test('the list: newest first, a copy again moved up, the last 25 unpinned kept, pins through Clear all', () => {
  let clock = 0;
  const history = createHistory({ now: () => ++clock });
  const first = history.add(text('one'));
  history.add(text('two'));
  assert.deepEqual(history.list().map(item => item.bytes.toString()), ['two', 'one']);
  assert.equal(history.add(text('one')), first, 'the same copy: the same item');
  assert.deepEqual(history.list().map(item => item.bytes.toString()), ['one', 'two']);
  assert.equal(history.add({ kind: 'text', type: 'text/plain', bytes: Buffer.alloc(0) }), null, 'nothing copied');
  assert.equal(history.add({ kind: 'file', type: 'x', bytes: Buffer.from('x') }), null);

  assert.ok(history.pin(first.id, true));
  for (let n = 0; n < MAX_ITEMS + 5; n += 1) history.add(text(`item ${n}`));
  const list = history.list();
  assert.equal(list.filter(item => !item.pinned).length, MAX_ITEMS, 'the last 25 copies');
  assert.ok(list.includes(first), 'pinned: never pushed out');
  assert.equal(list[0].bytes.toString(), `item ${MAX_ITEMS + 4}`);
  history.clear();
  assert.deepEqual(history.list(), [first], 'Clear all keeps what\'s pinned');
  assert.ok(history.remove(first.id));
  assert.deepEqual(history.list(), []);
  for (const id of ['', 'c', 'x1', 'c1; rm', 1, null, { id: first.id }]) assert.equal(history.get(id), null, JSON.stringify(id));
});

test('no more than 25 pins', () => {
  const history = createHistory({ maxPins: 2 });
  const [a, b, c] = ['a', 'b', 'c'].map(value => history.add(text(value)));
  assert.ok(history.pin(a.id, true) && history.pin(b.id, true));
  assert.equal(history.pin(c.id, true), false);
  assert.ok(history.pin(a.id, false) && history.pin(c.id, true));
});

test('what the flyout is sent: the start of a long text, a picture\'s thumbnail', () => {
  const history = createHistory();
  const long = history.add(text('é'.repeat(PREVIEW_CHARS + 10)));
  const view = viewOf(long);
  assert.equal([...view.text].length, PREVIEW_CHARS);
  assert.equal(view.more, true);
  assert.equal(view.bytes, undefined, 'never the whole');
  const picture = history.add({ kind: 'image', type: 'image/png', bytes: Buffer.from([1, 2, 3]), thumb: 'data:image/png;base64,AAAA' });
  assert.deepEqual(viewOf(picture), { id: picture.id, kind: 'image', pinned: false, at: picture.at, image: 'data:image/png;base64,AAAA' });
});

test('clipboard.json: the pins listed, each sealed with safeStorage in a file of its own; read back as written, anything else dropped', () => {
  const storage = sealer();
  const history = createHistory();
  const a = history.add(text('kept'));
  const b = history.add({ kind: 'image', type: 'image/png', bytes: Buffer.from([137, 80, 78, 71]) });
  history.pin(a.id, true); history.pin(b.id, true);
  const saved = savedOf({ on: false, pins: history.pinned() }, storage);
  assert.deepEqual(Object.keys(saved), ['on', 'keep', 'forget', 'pins']);
  assert.deepEqual(saved.pins.map(pin => [pin.file, pin.kind, pin.type]), [[b.hash, 'image', 'image/png'], [a.hash, 'text', 'text/plain;charset=utf-8']]);
  assert.doesNotMatch(JSON.stringify(saved), /kept/, 'never in plain text');
  const sealedA = sealPin(a, storage);
  assert.doesNotMatch(sealedA.toString('latin1'), /kept/);
  assert.equal(openPin(saved.pins[1], sealedA, storage).bytes.toString(), 'kept');
  assert.deepEqual([...openPin(saved.pins[0], sealPin(b, storage), storage).bytes], [137, 80, 78, 71]);
  assert.throws(() => openPin(saved.pins[1], sealedA, { decryptString: () => { throw new Error('another keyring'); } }));
  const back = readSaved(JSON.stringify(saved), storage);
  assert.equal(back.on, false);
  assert.deepEqual(back.listed, saved.pins);
  assert.deepEqual(readSaved(JSON.stringify({ pins: [{ file: '../../etc/passwd', kind: 'text', type: 'text/plain', at: 1 }, { file: 'a'.repeat(64), kind: 'text', type: 'text/html', at: 1 }, { file: 'b'.repeat(64), kind: 'image', type: 'image/png', at: 2 }] })).listed,
    [{ file: 'b'.repeat(64), kind: 'image', type: 'image/png', at: 2 }], 'only hashes, and kinds Atmos keeps');
  // No secure storage: nothing to write the pins as.
  assert.equal(savedOf({ on: true, pins: history.pinned() }, sealer({ available: false })), null);
  assert.equal(savedOf({ on: true, pins: history.pinned() }), null);
  // An earlier Atmos sealed every pin together inside clipboard.json: still read, and what's sealed stays as it is without secure storage.
  const records = [{ kind: 'image', type: 'image/png', data: Buffer.from([137, 80, 78, 71]).toString('base64'), at: 2 }, { kind: 'text', type: 'text/plain;charset=utf-8', data: 'kept', at: 1 }];
  const blob = { on: false, sealed: storage.encryptString(JSON.stringify(records)).toString('base64') };
  assert.deepEqual(readSaved(JSON.stringify(blob), storage).pins.map(pin => [pin.kind, pin.type, pin.bytes.toString('hex')]), [['image', 'image/png', '89504e47'], ['text', 'text/plain;charset=utf-8', Buffer.from('kept').toString('hex')]]);
  assert.deepEqual(readSaved(JSON.stringify(blob), sealer({ available: false })), { on: false, keep: 25, forget: 'day', pins: [], sealed: blob.sealed });
  assert.deepEqual(readSaved(JSON.stringify(blob), sealer({ key: 0x11 })), { on: false, keep: 25, forget: 'day', pins: [], unreadable: true }, 'another keyring\'s');
  // An earlier Atmos's plain text: read, and said to be.
  const old = readSaved(JSON.stringify({ on: true, pins: [{ kind: 'text', type: 'text/plain', data: 'old', at: 1 }] }));
  assert.deepEqual([old.pins.map(pin => pin.bytes.toString()), old.plain], [['old'], true]);
  const bad = [{ kind: 'text', type: 'text/html', data: '<b>', at: 1 }, { kind: 'image', type: 'image/png', data: 'not base64!', at: 1 }, { kind: 'text', type: 'text/plain', data: '  ', at: 1 }, null, 'x'];
  assert.deepEqual(readSaved(JSON.stringify({ pins: bad })), { on: true, keep: 25, forget: 'day', pins: [], plain: false });
  assert.deepEqual(readSaved(JSON.stringify({ sealed: storage.encryptString(JSON.stringify(bad)).toString('base64') }), storage), { on: true, keep: 25, forget: 'day', pins: [] }, 'sealed or not, checked the same');
  assert.deepEqual(readSaved('nonsense'), { on: true, pins: [] });
});

test('the history holds at most so many bytes besides the pins (the oldest go); a pin past the pins\' bytes is refused', () => {
  const history = createHistory({ maxBytes: 10, maxPinnedBytes: 8 });
  const picture = n => ({ kind: 'image', type: 'image/png', bytes: Buffer.alloc(4, n) });
  const [a, b, c] = [picture(1), picture(2), picture(3)].map(item => history.add(item));
  assert.deepEqual(history.list(), [c, b], '12 bytes: the oldest gone');
  assert.ok(history.pin(c.id, true));
  const d = history.add(picture(4));
  assert.deepEqual(history.list(), [d, c, b], 'pins aside');
  assert.ok(history.pin(d.id, true));
  assert.equal(history.pin(b.id, true), false, '12 pinned bytes: refused');
  assert.equal(a.pinned, false);
  assert.ok(MAX_HISTORY_BYTES >= 64 << 20 && MAX_PINNED_BYTES >= MAX_HISTORY_BYTES);
});

/** A stand-in for child_process.spawn: wl-paste and wl-copy answering from `clipboard`. */
function fakeSpawn(clipboard) {
  const calls = [];
  const spawn = (file, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => { child.killed = true; setImmediate(() => child.emit('close', null)); };
    const call = { file, args, child, closed: false };
    child.once('close', () => { call.closed = true; });
    calls.push(call);
    setImmediate(() => {
      if (file === BIN.wlPaste && args[0] === '--watch') return; // runs until killed
      if (file === BIN.wlPaste && args[0] === '--list-types') child.stdout.end(clipboard.types.join('\n'));
      else if (file === BIN.wlPaste) { child.stdout.end(clipboard.data[args.at(-1)] ?? Buffer.alloc(0)); clipboard.afterRead?.(); }
      else if (file === BIN.wlCopy) {
        const chunks = [];
        child.stdin.on('data', chunk => chunks.push(chunk));
        child.stdin.on('end', () => { clipboard.written = { type: args.at(-1), bytes: Buffer.concat(chunks) }; child.emit('close', 0); });
        return;
      }
      child.stdout.on('end', () => setImmediate(() => child.emit('close', 0)));
    });
    return child;
  };
  return { spawn, calls };
}

function memoryFs() {
  const files = new Map();
  const modes = {};
  files.modes = modes;
  const missing = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  const dirOf = file => file.slice(0, file.lastIndexOf('/'));
  return {
    files,
    readFileSync: (file, encoding) => { if (!files.has(file)) throw missing(); const data = files.get(file); return encoding ? String(data) : Buffer.from(data); },
    statSync: file => { if (!files.has(file)) throw missing(); return { size: Buffer.byteLength(files.get(file)) }; },
    writeFileSync: (file, data, options) => { files.set(file, Buffer.isBuffer(data) ? Buffer.from(data) : String(data)); modes[file] = options?.mode; },
    renameSync: (from, to) => { files.set(to, files.get(from)); files.delete(from); files.renamed = to; },
    unlinkSync: file => { if (!files.delete(file)) throw missing(); },
    readdirSync: dir => [...files.keys()].filter(file => dirOf(file) === dir).map(file => file.slice(dir.length + 1)),
    mkdirSync: () => {},
  };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 20));
/** Waits (two seconds at most) until `check()` holds: a read goes through several processes, slower on a busy machine. */
async function until(check) {
  for (let waited = 0; !check() && waited < 2000; waited += 5) await new Promise(resolve => setTimeout(resolve, 5));
}
/** Until `count` more processes have been started since `from`, and all have ended; then a moment for what follows. */
const ran = async (calls, from, count) => {
  await until(() => calls.length >= from + count && calls.slice(from).every(call => call.closed));
  await settle();
};

test('watched with wl-paste: each "data" line read and kept, "sensitive" never read', async () => {
  const clipboard = { types: ['text/plain;charset=utf-8'], data: { 'text/plain;charset=utf-8': Buffer.from('hello') } };
  const { spawn, calls } = fakeSpawn(clipboard);
  let changes = 0;
  const service = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs: memoryFs(), onChange: () => { changes += 1; } });
  service.start();
  const watcher = calls[0];
  assert.deepEqual([watcher.file, ...watcher.args], [BIN.wlPaste, '--watch', BIN.sh, '-c', WATCH_SCRIPT]);
  watcher.child.stdout.write('data\n');
  await ran(calls, 1, 3);
  assert.deepEqual(service.view().items.map(item => item.text), ['hello']);
  assert.deepEqual(calls.slice(1).map(call => call.args), [['--list-types'], ['--no-newline', '--type', 'text/plain;charset=utf-8'], ['--list-types']]);
  assert.equal(changes, 1);

  const before = calls.length;
  watcher.child.stdout.write('sensitive\nnil\nclear\n');
  await settle();
  assert.equal(calls.length, before, 'a secret, or nothing: nothing read');

  clipboard.types = ['text/plain', SECRET_HINT];
  clipboard.data = { 'text/plain': Buffer.from('hunter2') };
  watcher.child.stdout.write('da');
  watcher.child.stdout.write('ta\n');
  await ran(calls, before, 1);
  assert.deepEqual(service.view().items.map(item => item.text), ['hello'], 'the hint, whatever wl-paste says: never kept');
  assert.equal(calls.length, before + 1, 'listed, never read');

  clipboard.types = ['text/plain'];
  clipboard.data = { 'text/plain': Buffer.from(' \n\t') };
  watcher.child.stdout.write('data\n');
  await ran(calls, before + 1, 3);
  assert.equal(service.view().items.length, 1, 'only whitespace: not kept');

  service.stop();
  assert.ok(watcher.child.killed, 'the watcher Atmos started ended');
});

test('a password copied between listing and reading is never kept: the types are listed again after', async () => {
  // A plain copy listed; by the time it's read, KeePassXC's password is on the clipboard.
  const clipboard = { types: ['text/plain'], data: { 'text/plain': Buffer.from('hunter2') } };
  clipboard.afterRead = () => { clipboard.types = ['text/plain', SECRET_HINT]; };
  const { spawn, calls } = fakeSpawn(clipboard);
  const service = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs: memoryFs() });
  await service.readNow();
  assert.deepEqual(calls.map(call => call.args), [['--list-types'], ['--no-newline', '--type', 'text/plain'], ['--list-types']]);
  assert.equal(service.count(), 0, 'the hint, listed after the read: dropped');
  // Any other copy since: dropped too (the watcher reports it, and it's read in its turn).
  clipboard.types = ['text/plain'];
  clipboard.data = { 'text/plain': Buffer.from('a copy') };
  clipboard.afterRead = () => { clipboard.types = ['UTF8_STRING', 'text/plain']; };
  await service.readNow();
  assert.equal(service.count(), 0);
  clipboard.types = ['text/plain'];
  clipboard.afterRead = null;
  await service.readNow();
  assert.deepEqual(service.view().items.map(item => item.text), ['a copy'], 'still what was listed: kept');
});

test('a picture: kept, its thumbnail after it; choosing an item puts it back with wl-copy', async () => {
  const png = Buffer.from([137, 80, 78, 71, 1, 2, 3]);
  const clipboard = { types: ['image/png', 'text/html'], data: { 'image/png': png } };
  const { spawn } = fakeSpawn(clipboard);
  let made;
  const thumbnail = bytes => new Promise(resolve => { made = () => resolve(`data:image/png;base64,${bytes.toString('base64')}`); });
  let changes = 0;
  const service = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs: memoryFs(), thumbnail, onChange: () => { changes += 1; } });
  await service.readNow();
  assert.deepEqual([service.view().items[0].image, changes], [null, 1], 'shown at once, without its thumbnail yet');
  await until(() => made);
  made();
  await until(() => changes === 2);
  const [item] = service.view().items;
  assert.equal(item.kind, 'image');
  assert.equal(item.image, `data:image/png;base64,${png.toString('base64')}`, 'the flyout told when it comes');
  assert.deepEqual(await service.write(item.id), { kind: 'image' });
  assert.deepEqual(clipboard.written, { type: 'image/png', bytes: png });
  assert.equal(await service.write('c999'), null);
});

test('the decoder\'s answer: a thumbnail\'s RGBA pixels, made premultiplied BGRA; anything else refused', () => {
  const rgba = Buffer.from([255, 0, 0, 128, 0, 0, 255, 255]);
  assert.deepEqual(thumbBitmap({ width: 2, height: 1, rgba: rgba.toString('base64') }), { width: 2, height: 1, bitmap: Buffer.from([0, 0, 128, 128, 255, 0, 0, 255]) });
  const pixels = (width, height) => Buffer.alloc(width * height * 4).toString('base64');
  assert.ok(thumbBitmap({ width: THUMB_WIDTH, height: THUMB_HEIGHT, rgba: pixels(THUMB_WIDTH, THUMB_HEIGHT) }), 'as large as a thumbnail is');
  for (const bad of [
    { width: THUMB_WIDTH + 1, height: 1, rgba: pixels(THUMB_WIDTH + 1, 1) },
    { width: 1, height: THUMB_HEIGHT + 1, rgba: pixels(1, THUMB_HEIGHT + 1) },
    { width: 2, height: 2, rgba: rgba.toString('base64') },
    { width: 0, height: 0, rgba: '' },
    { width: 1.5, height: 2, rgba: pixels(3, 1) },
    { width: 1, height: 1, rgba: 'not!base64' },
    { width: 1, height: 1, rgba: 42 },
    'data:image/png;base64,AAAA', null,
  ]) assert.equal(thumbBitmap(bad), null, JSON.stringify(bad));
});

/** Stand-ins for Electron's session, WebContentsView and nativeImage: the decoder's page answers with answer(script). */
function fakeElectron(answer) {
  const made = { views: [], scripts: [], bitmaps: [] };
  const ses = {
    webRequest: { onBeforeRequest: fn => { made.request = fn; } },
    setPermissionRequestHandler: fn => { made.permission = fn; },
    setPermissionCheckHandler: fn => { made.check = fn; },
  };
  class WebContentsView {
    constructor(options) {
      let destroyed = false;
      this.options = options;
      this.webContents = {
        loadURL: async url => { this.url = url; },
        executeJavaScript: script => { made.scripts.push(script); return answer(script); },
        isDestroyed: () => destroyed,
        close: () => { destroyed = true; },
        on: () => {},
      };
      made.views.push(this);
    }
  }
  return {
    made,
    session: { fromPartition: name => { made.partition = name; return ses; } },
    WebContentsView,
    // nativeImage only ever makes a PNG of the pixels that came back: there's no createFromBuffer here to decode with.
    nativeImage: { createFromBitmap: (bitmap, size) => { made.bitmaps.push({ bitmap, size }); return { toDataURL: () => `data:image/png;base64,${Buffer.from(`${size.width}x${size.height}`).toString('base64')}` }; } },
  };
}

test('a picture is decoded out of the main process: in a sandboxed page with no network, only its pixels back', async () => {
  const timers = [];
  const setTimer = (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; };
  const clearTimer = timer => { if (timer) timer.cleared = true; };
  let reply = () => ({ width: 2, height: 1, rgba: Buffer.from([255, 0, 0, 128, 0, 0, 255, 255]).toString('base64') });
  const electron = fakeElectron(script => reply(script));
  const decoder = createPictureDecoder({ ...electron, setTimer, clearTimer, decodeMs: 1000, idleMs: 60000 });
  const png = tinyPng({});
  assert.equal(await decoder.thumbnail(png, 'image/png'), `data:image/png;base64,${Buffer.from('2x1').toString('base64')}`);
  const { made } = electron;
  assert.equal(made.partition, 'atmos-clipboard-pictures');
  assert.deepEqual(made.views[0].options.webPreferences, {
    partition: 'atmos-clipboard-pictures', sandbox: true, contextIsolation: true, nodeIntegration: false,
    webSecurity: true, webgl: false, plugins: false, spellcheck: false, backgroundThrottling: false,
  });
  assert.equal(made.views[0].url, 'about:blank');
  const cancelled = url => { let answer; made.request({ url }, value => { answer = value; }); return answer.cancel; };
  assert.deepEqual(['https://example.com/x', 'http://127.0.0.1/', 'file:///etc/passwd', 'about:blank', 'data:,x'].map(cancelled), [true, true, true, false, false]);
  let allowed;
  made.permission(null, 'media', value => { allowed = value; });
  assert.equal(allowed, false);
  assert.equal(made.check(), false);
  assert.ok(made.scripts[0].endsWith(`(${JSON.stringify(png.toString('base64'))}, "image/png", ${THUMB_WIDTH}, ${THUMB_HEIGHT})`), 'the bytes, the type, the largest thumbnail');
  assert.deepEqual(made.bitmaps[0], { bitmap: Buffer.from([0, 0, 128, 128, 255, 0, 0, 255]), size: { width: 2, height: 1 } });

  // Not what it says, or a size Atmos never decodes: not even sent to the page.
  const bomb = Buffer.from(png);
  bomb.writeUInt32BE(30000, 16); bomb.writeUInt32BE(30000, 20);
  assert.equal(await decoder.thumbnail(bomb, 'image/png'), null);
  assert.equal(await decoder.thumbnail(png, 'image/jpeg'), null);
  assert.equal(made.scripts.length, 1);
  // An answer that isn't a thumbnail's pixels: nothing.
  reply = () => ({ width: 4000, height: 1, rgba: Buffer.alloc(16000).toString('base64') });
  assert.equal(await decoder.thumbnail(png, 'image/png'), null);
  assert.equal(made.bitmaps.length, 1);

  // One at a time; a stuck one ends at its time, with its page (a new one next time).
  let release;
  reply = () => new Promise(() => {});
  const stuck = decoder.thumbnail(png, 'image/png');
  await until(() => made.scripts.length === 3);
  reply = () => new Promise(resolve => { release = () => resolve({ width: 1, height: 1, rgba: Buffer.alloc(4).toString('base64') }); });
  const next = decoder.thumbnail(png, 'image/png');
  await settle();
  assert.equal(made.scripts.length, 3, 'the next waits its turn');
  timers.find(timer => timer.ms === 1000 && !timer.cleared).fn();
  assert.equal(await stuck, null);
  assert.equal(made.views[0].webContents.isDestroyed(), true);
  await until(() => release);
  release();
  assert.equal(await next, `data:image/png;base64,${Buffer.from('1x1').toString('base64')}`);
  assert.equal(made.views.length, 2, 'a new page');
  // Unused for a minute: its page goes.
  timers.filter(timer => timer.ms === 60000 && !timer.cleared).at(-1).fn();
  assert.equal(made.views[1].webContents.isDestroyed(), true);
});

test('pins saved (sealed, yours alone) and back after a restart; off forgets the rest and stops watching', async () => {
  const fs = memoryFs();
  const storage = sealer();
  const clipboard = { types: ['text/plain'], data: { 'text/plain': Buffer.from('pinned') } };
  const { spawn, calls } = fakeSpawn(clipboard);
  const service = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage });
  service.start();
  await service.readNow();
  clipboard.data = { 'text/plain': Buffer.from('passing') };
  await service.readNow();
  const pinned = service.view().items.find(item => item.text === 'pinned');
  assert.ok(service.pin(pinned.id, true));
  await service.saved();
  assert.equal(fs.files.modes['/x/clipboard.json.tmp'], 0o600);
  assert.doesNotMatch(fs.files.get('/x/clipboard.json'), /pinned|passing/, 'sealed');
  const listed = readSaved(fs.files.get('/x/clipboard.json'), storage).listed;
  assert.equal(listed.length, 1, 'only what\'s pinned on disk');
  const pinFile = `/x/clipboard-pins/${listed[0].file}`;
  assert.equal(fs.files.modes[`${pinFile}.tmp`], 0o600);
  assert.doesNotMatch(fs.files.get(pinFile).toString('latin1'), /pinned/, 'its file sealed');
  const sealedOnce = fs.files.get(pinFile);
  service.setLimits({ keep: 50 });
  await service.saved();
  assert.equal(fs.files.get(pinFile), sealedOnce, 'a pin\'s file written once, not at every save');

  const again = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage });
  assert.deepEqual(again.view().items.map(item => [item.text, item.pinned]), [['pinned', true]]);

  assert.equal(service.setOn(false), false);
  assert.ok(calls[0].child.killed);
  assert.deepEqual(service.view(), { on: false, items: [] });
  await service.saved();
  assert.equal(JSON.parse(fs.files.get('/x/clipboard.json')).on, false);
  await service.readNow();
  assert.equal(service.count(), 1, 'off: nothing read in, the pin kept');
  assert.equal(service.setOn(true), true);
  assert.deepEqual(service.view().items.map(item => item.text), ['pinned']);
  assert.ok(service.pin(service.view().items[0].id, false));
  service.stop();
  assert.deepEqual(readSaved(fs.files.get('/x/clipboard.json'), storage).listed, [], 'stopping writes what was left at once');
  await service.saved();
  await settle();
  assert.equal(fs.files.has(pinFile), false, 'an unpinned one\'s file removed');
});

test('without secure storage, pins last until Atmos quits: never written in plain text', async () => {
  const fs = memoryFs();
  const warnings = [];
  const clipboard = { types: ['text/plain'], data: { 'text/plain': Buffer.from('secret-ish') } };
  const { spawn } = fakeSpawn(clipboard);
  const service = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage: sealer({ available: false }), warn: message => warnings.push(message) });
  await service.readNow();
  assert.ok(service.pin(service.view().items[0].id, true));
  await service.saved();
  assert.deepEqual(JSON.parse(fs.files.get('/x/clipboard.json')), { on: true, keep: 25, forget: 'day' }, 'the settings only');
  assert.deepEqual([...fs.files.keys()], ['/x/clipboard.json'], 'no pin\'s file');
  assert.deepEqual(service.view().items.map(item => [item.text, item.pinned]), [['secret-ish', true]], 'pinned, in memory');
  service.setOn(true);
  await service.saved();
  assert.equal(warnings.length, 1, 'said once');
  assert.match(warnings[0], /no secure storage .*until Atmos quits.*never written in plain text/);
  assert.equal(createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage: sealer({ available: false }) }).count(), 0, 'gone after a restart');

  // Sealed by an earlier run, with no secure storage now: kept on disk as it is, through saves.
  const sealed = JSON.stringify({ on: true, sealed: sealer().encryptString(JSON.stringify([{ kind: 'text', type: 'text/plain', data: 'from before', at: 1 }])).toString('base64') });
  fs.files.set('/x/clipboard.json', sealed);
  const later = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage: sealer({ available: false }), warn: () => {} });
  assert.equal(later.count(), 0);
  later.setOn(false);
  await later.saved();
  assert.deepEqual(JSON.parse(fs.files.get('/x/clipboard.json')), { on: false, keep: 25, forget: 'day', sealed: JSON.parse(sealed).sealed });
  const back = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage: sealer() });
  assert.deepEqual(back.view(), { on: false, items: [] });
  assert.equal(back.setOn(true), true);
  assert.deepEqual(back.view().items.map(item => item.text), ['from before'], 'opened once secure storage is back');
  await back.saved();
  const now = JSON.parse(fs.files.get('/x/clipboard.json'));
  assert.equal(now.sealed, undefined, 'each in a file of its own now');
  assert.equal(now.pins.length, 1);

  // Listed in files by a run with secure storage, none now: the list kept as it is, the files untouched.
  const none = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage: sealer({ available: false }), warn: () => {} });
  assert.equal(none.count(), 0);
  none.setOn(true);
  await none.saved();
  assert.deepEqual(JSON.parse(fs.files.get('/x/clipboard.json')).pins, now.pins);
  assert.ok(fs.files.has(`/x/clipboard-pins/${now.pins[0].file}`));
  assert.deepEqual(createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage: sealer() }).view().items.map(item => item.text), ['from before']);
  // Another keyring's: started without it, said so.
  const warned = [];
  const otherKeyring = { ...sealer(), decryptString: () => { throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.'); } };
  assert.equal(createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage: otherKeyring, warn: message => warned.push(message) }).count(), 0);
  assert.match(warned.join('\n'), /another keyring/);
});

test('an earlier Atmos\'s plain pins: read once and sealed; with no secure storage, left as they were', async () => {
  const plain = JSON.stringify({ on: true, pins: [{ kind: 'text', type: 'text/plain', data: 'one', at: 2 }, { kind: 'text', type: 'text/plain', data: 'two', at: 1 }] });
  const fs = memoryFs();
  fs.files.set('/x/clipboard.json', plain);
  const storage = sealer();
  const service = createClipboardHistory({ spawn: () => { throw new Error('not run'); }, file: '/x/clipboard.json', fs, storage });
  assert.deepEqual(service.view().items.map(item => [item.text, item.pinned]), [['one', true], ['two', true]]);
  await service.saved();
  assert.deepEqual(Object.keys(JSON.parse(fs.files.get('/x/clipboard.json'))), ['on', 'keep', 'forget', 'pins'], 'sealed at once');
  assert.doesNotMatch(fs.files.get('/x/clipboard.json'), /one|two/);
  assert.equal([...fs.files.keys()].filter(name => name.startsWith('/x/clipboard-pins/')).length, 2, 'a file each');

  // No secure storage: the plain file stays as it was, less what's unpinned or deleted; nothing new is added to it.
  fs.files.set('/x/clipboard.json', plain);
  const warnings = [];
  const unsealed = createClipboardHistory({ spawn: () => { throw new Error('not run'); }, file: '/x/clipboard.json', fs, storage: sealer({ available: false }), warn: message => warnings.push(message) });
  assert.equal(fs.files.get('/x/clipboard.json'), plain, 'not written by starting');
  const [one, two] = unsealed.view().items;
  assert.ok(unsealed.remove(two.id));
  await unsealed.saved();
  assert.deepEqual(JSON.parse(fs.files.get('/x/clipboard.json')).pins.map(pin => pin.data), ['one']);
  assert.equal(warnings.length, 0, 'nothing of this run\'s kept from the disk yet');
  assert.ok(unsealed.pin(one.id, false) && unsealed.pin(one.id, true));
  await unsealed.saved();
  assert.deepEqual(JSON.parse(fs.files.get('/x/clipboard.json')), { on: true, keep: 25, forget: 'day' }, 'pinned again this run: memory only');
  assert.equal(warnings.length, 1);
});

test('an unpinned item is forgotten a day after it was copied; pins never', () => {
  let clock = 0;
  const history = createHistory({ now: () => clock });
  const a = history.add(text('a'));
  clock = 3600 * 1000;
  const b = history.add(text('b'));
  clock = MAX_AGE_MS - 1;
  assert.deepEqual(history.list().map(item => item.bytes.toString()), ['b', 'a']);
  clock = MAX_AGE_MS;
  assert.deepEqual(history.list().map(item => item.bytes.toString()), ['b'], 'a day old');
  history.pin(b.id, true);
  clock += 10 * MAX_AGE_MS;
  assert.deepEqual(history.list(), [b], 'pinned: kept');
  history.pin(b.id, false);
  assert.deepEqual(history.list(), [b], 'unpinned: its day starts then');
  clock += MAX_AGE_MS;
  assert.equal(history.expire(), true);
  assert.deepEqual(history.list(), []);
  assert.equal(history.expire(), false);
  assert.notEqual(history.add(text('a')).id, a.id, 'forgotten: a new item when copied again');
});

test('a day-old item leaves memory while Atmos runs, shown or not', async () => {
  let clock = 0;
  const timers = [];
  const clipboard = { types: ['text/plain'], data: { 'text/plain': Buffer.from('old news') } };
  const { spawn } = fakeSpawn(clipboard);
  let changes = 0;
  const service = createClipboardHistory({
    spawn, file: '/x/clipboard.json', fs: memoryFs(), now: () => clock, onChange: () => { changes += 1; },
    setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
    clearTimer: timer => { if (timer) timer.cleared = true; },
  });
  service.start();
  await service.readNow();
  assert.equal(changes, 1);
  const sweep = () => timers.filter(timer => !timer.cleared && timer.ms === SWEEP_MS).at(-1);
  sweep().fn();
  assert.equal(service.count(), 1);
  assert.equal(changes, 1, 'nothing forgotten, nothing redrawn');
  clock = MAX_AGE_MS;
  sweep().fn();
  assert.equal(changes, 2, 'the flyout told');
  assert.equal(service.count(), 0);
  service.stop();
  assert.equal(sweep(), undefined, 'no sweep once stopped');
});

test('the keys that paste: Ctrl+Shift+V in a terminal, Ctrl+V elsewhere', () => {
  assert.equal(pasteKeys({ kind: 'native', class: 'kitty' }), 'terminal');
  assert.equal(pasteKeys({ kind: 'native', class: 'org.wezfurlong.wezterm' }), 'terminal');
  assert.equal(pasteKeys({ kind: 'native', class: 'Alacritty' }), 'terminal');
  assert.equal(pasteKeys({ kind: 'native', class: 'firefox' }), 'plain');
  assert.equal(pasteKeys({ kind: 'panel', panel: 'terminal' }), 'terminal', 'Atmos\'s Terminal');
  assert.equal(pasteKeys({ kind: 'panel', panel: 'browser' }), 'plain');
  assert.equal(pasteKeys(null), null);
});

test('how many it keeps and how long: yours to choose, kept, what\'s past them forgotten now; anything else not taken', async () => {
  const fs = memoryFs();
  let at = 1000;
  const now = () => at;
  const clipboard = { types: ['text/plain'], data: { 'text/plain': Buffer.from('a') } };
  const { spawn } = fakeSpawn(clipboard);
  const service = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage: sealer(), now });
  for (const word of ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']) {
    clipboard.data['text/plain'] = Buffer.from(word);
    at += 1;
    await service.readNow();
  }
  assert.equal(service.count(), 12);
  assert.deepEqual(service.setLimits({ keep: 10 }), { keep: 10, forget: 'day' });
  assert.equal(service.count(), 10, 'the oldest two gone at once');
  assert.deepEqual(service.setLimits({ keep: 7, forget: 'soon' }), { keep: 25, forget: 'day' }, 'not its choices: the usual');
  assert.deepEqual(service.setLimits({ keep: 100, forget: 'never' }), { keep: 100, forget: 'never' });
  at += 30 * 24 * 60 * 60 * 1000;
  assert.equal(service.count(), 10, 'never: a month on, still there');
  await service.saved();
  const saved = JSON.parse(fs.files.get('/x/clipboard.json'));
  assert.equal(saved.keep, 100);
  assert.equal(saved.forget, 'never');
  const again = createClipboardHistory({ spawn, file: '/x/clipboard.json', fs, storage: sealer(), now });
  assert.deepEqual(again.limits(), { keep: 100, forget: 'never' }, 'kept for the next start');
  service.setLimits({ forget: 'hour' });
  assert.equal(service.count(), 0, 'an hour: the month-old ones gone');
});

test('what looks like a password or a token: one mixed word; never a link, a path, an address, a number, an identifier', () => {
  for (const word of ['hunter2Xy!', 'Tr0ub4dor&3', 'ghp_A1b2C3d4E5f6G7h8I9j0KlMnOpQrStUv', 'sk-proj-4fG9xLm2QpZr8TbWnY', '3f9a1c7e5b2d8f4a6c0e9b1d7f3a5c8e2b4d6f0a', 'xK9#mP2$vL', 'xK9#mP2$vL\n']) {
    assert.equal(looksSecret(word), true, word);
  }
  for (const word of ['password', 'aaaaaaaa1', 'https://example.com/a?b=C1', 'file:///home/me/Notes1.txt', '/home/me/File1.txt', '~/Downloads/X1.zip', 'me@example.com',
    '1234567890', '12:30:45', '2026-10-21', 'com.example.App', 'my-kebab-case-name', 'snake_case_identifier', 'hello world 123', 'Short1!', 'x'.repeat(200) + 'A1!', '']) {
    assert.equal(looksSecret(word), false, word);
  }
});

test('a copy that looks like a password: kept, shown masked, forgotten a minute after it was copied unless pinned', () => {
  let clock = 0;
  const history = createHistory({ now: () => clock });
  const plain = history.add(text('meeting notes'));
  const secret = history.add(text('Tr0ub4dor&3'));
  assert.equal(secret.secret, true);
  assert.equal(plain.secret, false);
  const view = viewOf(secret);
  assert.equal(view.secret, true);
  assert.ok(!JSON.stringify(view).includes('Tr0ub4dor'), 'never sent to the flyout');
  assert.match(view.text, /^\u2022+$/);
  clock = SECRET_AGE_MS - 1;
  assert.deepEqual(history.list(), [secret, plain]);
  clock = SECRET_AGE_MS;
  assert.deepEqual(history.list(), [plain], 'a minute: gone');
  const pinned = history.add(text('xK9#mP2$vL'));
  history.pin(pinned.id, true);
  clock += 10 * MAX_AGE_MS;
  assert.deepEqual(history.list(), [pinned], 'pinned: kept, as any pin');
  history.pin(pinned.id, false);
  clock += SECRET_AGE_MS;
  assert.deepEqual(history.list(), [], 'unpinned: its minute starts then');
});

test('a password-like copy leaves memory a minute after, not at the next sweep', async () => {
  let clock = 0;
  const timers = [];
  const clipboard = { types: ['text/plain'], data: { 'text/plain': Buffer.from('Tr0ub4dor&3') } };
  const { spawn } = fakeSpawn(clipboard);
  let changes = 0;
  const service = createClipboardHistory({
    spawn, file: '/x/clipboard.json', fs: memoryFs(), now: () => clock, onChange: () => { changes += 1; },
    setTimer: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
    clearTimer: timer => { if (timer) timer.cleared = true; },
  });
  service.start();
  await service.readNow();
  assert.equal(service.count(), 1);
  assert.equal(service.view().items[0].secret, true);
  const soon = timers.filter(timer => !timer.cleared && timer.ms > SECRET_AGE_MS && timer.ms < SWEEP_MS).at(-1);
  assert.ok(soon, 'a timer for its minute');
  clock = soon.ms;
  soon.fn();
  assert.equal(service.count(), 0);
  assert.equal(changes, 2, 'the flyout told');
  service.stop();
});
