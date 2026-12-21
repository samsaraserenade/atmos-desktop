'use strict';
// Atmos Files' thumbnails (files-thumbs.cjs): what's let in, the freedesktop
// cache (its keys, other programs' thumbnails, failure markers), pruning
// (never anything this feature didn't write), the queue, and the real
// sandbox with the largest images allowed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawn, spawnSync } = require('node:child_process');
const T = require('./files-thumbs.cjs');
const X = require('./files-sandbox.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const fsp = fs.promises;
const temp = () => fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-thumbs-')));
const DAY = 24 * 3600 * 1000;

// A real PNG of w×h (RGB, plain rows): enough for the cache's checks and for ffmpeg.
function png(w, h, text = {}) {
  const crcOf = buffer => zlib.crc32(buffer) >>> 0;
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crcOf(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.alloc((w * 3 + 1) * h, 0x80);
  for (let y = 0; y < h; y++) rows[y * (w * 3 + 1)] = 0;
  const texts = Object.entries(text).map(([k, v]) => chunk('tEXt', Buffer.from(`${k}\0${v}`, 'latin1')));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...texts, chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
// Only a PNG's first bytes, saying it is w×h (nothing decodes it: inputCheck stops it first).
const pngHeader = (w, h) => { const b = Buffer.from(png(1, 1)); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
const has = command => spawnSync('sh', ['-c', `command -v ${command}`]).status === 0;
const real = X.sandboxSupported() && has('bwrap') && has('prlimit') && has('ffmpeg');
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
// Every process under `pid` now, by /proc (its children, theirs, …).
function descendants(pid) {
  const parents = new Map();
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, 'utf8');
      parents.set(Number(name), Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]));
    } catch { /* gone */ }
  }
  const found = [];
  const walk = parent => { for (const [child, ppid] of parents) if (ppid === parent) { found.push(child); walk(child); } };
  walk(pid);
  return found;
}
const codeOf = async promise => { try { const out = await promise; await out.handle?.close(); return 'ok'; } catch (error) { return error.code; } };

test('PNG chunks: the header\'s size, text added after it (CRCs right), a 1×1 marker; not-PNGs refused', () => {
  const base = png(40, 30);
  const info = T.pngInfo(base);
  assert.deepEqual([info.width, info.height, info.text], [40, 30, {}]);
  const tagged = T.withText(base, { 'Thumb::URI': 'file:///a%20b.png', Software: T.SOFTWARE });
  assert.deepEqual(T.pngInfo(tagged).text, { 'Thumb::URI': 'file:///a%20b.png', Software: 'Atmos Files' });
  // Each added chunk's CRC is right (what any PNG reader checks).
  let at = 33;
  while (at < tagged.length) {
    const length = tagged.readUInt32BE(at);
    assert.equal(tagged.readUInt32BE(at + 8 + length), zlib.crc32(tagged.subarray(at + 4, at + 8 + length)) >>> 0);
    at += 12 + length;
  }
  assert.ok(tagged.subarray(-12).includes(Buffer.from('IEND')));
  const marker = T.tinyPng({ 'Thumb::URI': 'file:///x' });
  assert.deepEqual([T.pngInfo(marker).width, T.pngInfo(marker).height, T.pngInfo(marker).text['Thumb::URI']], [1, 1, 'file:///x']);
  assert.equal(T.pngInfo(Buffer.from('not a png at all, not a png at all')), null);
  assert.equal(T.pngInfo(base.subarray(0, 40)), null, 'cut short');
  assert.throws(() => T.withText(Buffer.from('nope'), {}), { code: 'EBADPNG' });
});

test('the cache key and fields are the spec\'s (its own example\'s hash), MTime in seconds', () => {
  const meta = T.thumbMeta('/home/jens/photos/me.png', { mtimeMs: 1700000000999, size: 1234 });
  assert.deepEqual(meta, { uri: 'file:///home/jens/photos/me.png', key: 'c6ee772d9e49320e97ec29a7eb5b1697', mtime: '1700000000', size: '1234' });
  // A name with a space and non-ASCII bytes: percent-encoded as GLib does (so GNOME's thumbnails are shared).
  const odd = T.thumbMeta(Buffer.from('/home/u/my café.png', 'utf8').toString('latin1'), { mtimeMs: 0, size: 1 });
  assert.equal(odd.uri, 'file:///home/u/my%20caf%C3%A9.png');
});

test('image sizes from headers alone: PNG, GIF, BMP, WebP (VP8X, VP8, VP8L), JPEG (past APPn)', () => {
  assert.deepEqual(T.imageDimensions(png(321, 123), 'image/png'), { width: 321, height: 123 });
  const gif = Buffer.from('GIF89a\x40\x01\xc8\x00', 'latin1');
  assert.deepEqual(T.imageDimensions(gif, 'image/gif'), { width: 320, height: 200 });
  const bmp = Buffer.alloc(30); bmp.write('BM'); bmp.writeInt32LE(640, 18); bmp.writeInt32LE(-480, 22);
  assert.deepEqual(T.imageDimensions(bmp, 'image/bmp'), { width: 640, height: 480 });
  const webp = kind => { const b = Buffer.alloc(40); b.write('RIFF'); b.write('WEBP', 8); b.write(kind, 12); return b; };
  const vp8x = webp('VP8X'); vp8x.writeUIntLE(1919, 24, 3); vp8x.writeUIntLE(1079, 27, 3);
  assert.deepEqual(T.imageDimensions(vp8x, 'image/webp'), { width: 1920, height: 1080 });
  const vp8 = webp('VP8 '); vp8[23] = 0x9d; vp8[24] = 0x01; vp8[25] = 0x2a; vp8.writeUInt16LE(800, 26); vp8.writeUInt16LE(600, 28);
  assert.deepEqual(T.imageDimensions(vp8, 'image/webp'), { width: 800, height: 600 });
  const vp8l = webp('VP8L'); vp8l[20] = 0x2f;
  const bits = (100 - 1) | ((50 - 1) << 14); vp8l.writeUInt32LE(bits, 21);
  assert.deepEqual(T.imageDimensions(vp8l, 'image/webp'), { width: 100, height: 50 });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x0f, 0xa0, 0x17, 0x70, 0x03, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(T.imageDimensions(jpeg, 'image/jpeg'), { width: 6000, height: 4000 });
  assert.equal(T.imageDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0, 0, 0, 0]), 'image/jpeg'), null);
});

test('what\'s let in: a regular file whose first bytes are media, within the caps; never a link, a FIFO, text named .png, an SVG, an empty file', async () => {
  const dir = temp();
  const file = (name, bytes) => { fs.writeFileSync(path.join(dir, name), bytes); return path.join(dir, name); };
  const good = file('good.png', png(64, 48));
  const checked = await T.inputCheck(fsp, good);
  assert.deepEqual([checked.type, checked.kind, checked.demuxer, checked.stat.size], ['image/png', 'image', 'png_pipe', fs.statSync(good).size]);
  await checked.handle.close();
  assert.equal(await codeOf(T.inputCheck(fsp, file('notes.png', 'Dear diary, today the PNG was text.\n'))), 'ENOTMEDIA');
  assert.equal(await codeOf(T.inputCheck(fsp, file('empty.png', ''))), 'EEMPTY');
  assert.equal(await codeOf(T.inputCheck(fsp, file('icon.svg', '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>'))), 'ESVG');
  fs.symlinkSync(good, path.join(dir, 'link.png'));
  assert.equal(await codeOf(T.inputCheck(fsp, path.join(dir, 'link.png'))), 'ENOTFILE', 'a link is never followed');
  fs.mkdirSync(path.join(dir, 'folder.png'));
  assert.equal(await codeOf(T.inputCheck(fsp, path.join(dir, 'folder.png'))), 'ENOTFILE');
  spawnSync('mkfifo', [path.join(dir, 'pipe.png')]);
  const t0 = Date.now();
  assert.equal(await codeOf(T.inputCheck(fsp, path.join(dir, 'pipe.png'))), 'ENOTFILE', 'a FIFO: refused, not waited on');
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(await codeOf(T.inputCheck(fsp, '/dev/zero')), 'ENOTFILE');
  // Caps: a side, the pixels (a decompression bomb's header), the bytes; a JPEG that doesn't say its size.
  assert.equal(await codeOf(T.inputCheck(fsp, file('wide.png', pngHeader(T.MAX_SIDE + 1, 10)))), 'ETOOBIG');
  assert.equal(await codeOf(T.inputCheck(fsp, file('bomb.png', pngHeader(10001, 10000)))), 'ETOOBIG');
  assert.equal(await codeOf(T.inputCheck(fsp, file('zero.png', pngHeader(0, 10)))), 'ETOOBIG');
  assert.equal(await codeOf(T.inputCheck(fsp, file('limit.png', pngHeader(10000, 10000)))), 'ok', 'exactly 100 MP is allowed');
  const huge = file('huge.png', png(8, 8));
  fs.truncateSync(huge, T.MAX_IMAGE_BYTES + 1);
  assert.equal(await codeOf(T.inputCheck(fsp, huge)), 'ETOOBIG');
  assert.equal(await codeOf(T.inputCheck(fsp, file('nosof.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0, 0, 0, 0])))), 'EDIMS');
  // Audio (Space on a song): its first bytes, not its name.
  assert.equal(await codeOf(T.inputCheck(fsp, file('song.mp3', 'not really'), { audio: true })), 'ENOTAUDIO');
  const flac = await T.inputCheck(fsp, file('song.bin', Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(60)])), { audio: true });
  assert.deepEqual([flac.type, flac.demuxer], ['audio/flac', 'flac']);
  await flac.handle.close();
});

test('ffmpeg\'s command: told the format, files only, one frame, scaled to 128, a PNG on stdout; video picks among its first 30 frames', () => {
  const image = T.thumbnailCommand('image', 'png_pipe').join(' ');
  assert.match(image, /-protocol_whitelist file -f png_pipe -max_pixels \d+ -i file:\/in\/input/);
  assert.ok(Number(image.match(/-max_pixels (\d+)/)[1]) >= T.MAX_PIXELS);
  assert.match(image, /-frames:v 1 -vf scale=w=min\(128\\,iw\):h=min\(128\\,ih\):force_original_aspect_ratio=decrease:flags=bilinear -threads 1 -f image2pipe -c:v png -$/);
  assert.match(T.thumbnailCommand('video', 'mov').join(' '), /-vf scale=w=min\(128\\,iw\)[^ ]*,thumbnail=30 /);
  assert.deepEqual(T.tagsCommand('flac').slice(-1), ['file:/in/input']);
});

test('tags are untrusted: control characters and direction overrides gone, each cut to 200, junk ignored', () => {
  const json = JSON.stringify({ format: { duration: '215.4', tags: { TITLE: 'Song‮3pm.exe\u0007\n', Artist: ' A⁦B⁩ ', album: 'x'.repeat(500), comment: 'kept out' } } });
  assert.deepEqual(T.parseTags(json), { title: 'Song3pm.exe', artist: 'AB', album: 'x'.repeat(200), duration: 215.4 });
  assert.deepEqual(T.parseTags('{not json'), { title: null, artist: null, album: null, duration: null });
  assert.deepEqual(T.parseTags(JSON.stringify({ format: { duration: 'NaN', tags: { title: 42, artist: '\u0000‏' } } })), { title: null, artist: null, album: null, duration: null });
});

// ── The cache ──
function cacheAt(now = Date.now) {
  const cacheHome = path.join(temp(), 'cache');
  return { cacheHome, root: path.join(cacheHome, 'thumbnails'), cache: T.createThumbCache({ fsp, cacheHome, now }) };
}
const metaOf = (file, stat = fs.statSync(file)) => T.thumbMeta(file, stat);

test('store: the spec\'s keys and Software added, 0600 in 0700 folders, put in place atomically; looser folders tightened', async () => {
  const { root, cache } = cacheAt();
  fs.mkdirSync(path.join(root, 'normal'), { recursive: true, mode: 0o755 });
  fs.chmodSync(path.join(root, 'normal'), 0o755);
  const src = path.join(temp(), 'a b.png');
  fs.writeFileSync(src, png(500, 300));
  const meta = metaOf(src);
  const { file, width, height } = await cache.store(meta, png(128, 77));
  assert.equal(file, path.join(root, 'normal', `${meta.key}.png`));
  assert.deepEqual([width, height], [128, 77]);
  const info = T.pngInfo(fs.readFileSync(file));
  assert.deepEqual(info.text, { 'Thumb::URI': meta.uri, 'Thumb::MTime': meta.mtime, 'Thumb::Size': meta.size, Software: 'Atmos Files' });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  for (const dir of ['', 'normal', 'x-large', 'fail', 'fail/atmos-files-1']) assert.equal(fs.statSync(path.join(root, dir)).mode & 0o777, 0o700, dir || 'thumbnails');
  assert.deepEqual(fs.readdirSync(path.join(root, 'normal')), [`${meta.key}.png`], 'no temporary file left');
  await assert.rejects(cache.store(meta, png(129, 10)), { code: 'EBADPNG' }, 'never bigger than normal');
  await assert.rejects(cache.store(meta, Buffer.from('text')), { code: 'EBADPNG' });
  await assert.rejects(cache.store(meta, png(64, 64).subarray(0, -5)), { code: 'EBADPNG' }, 'cut short');
  assert.deepEqual(await cache.lookup(meta), { state: 'hit', file, width: 128, height: 77 });
  // The Immersive view's size: x-large/, at most 512 a side; the views' own size doesn't stand in for it.
  assert.deepEqual(await cache.lookup(meta, 'xlarge'), { state: 'miss' });
  const large = await cache.store(meta, png(512, 307), 'xlarge');
  assert.equal(large.file, path.join(root, 'x-large', `${meta.key}.png`));
  assert.deepEqual(await cache.lookup(meta, 'xlarge'), { state: 'hit', file: large.file, width: 512, height: 307 });
  await assert.rejects(cache.store(meta, png(513, 10), 'xlarge'), { code: 'EBADPNG' }, 'never bigger than x-large');
  assert.deepEqual(await cache.lookup(meta), { state: 'hit', file, width: 128, height: 77 }, 'normal still its own');
});

test('lookup: valid only for the file as it is (MTime, Size); stale made again and replaced; failure markers until it changes', async () => {
  const { root, cache } = cacheAt();
  const src = path.join(temp(), 'photo.png');
  fs.writeFileSync(src, png(300, 200));
  const meta = metaOf(src);
  assert.deepEqual(await cache.lookup(meta), { state: 'miss' });
  await cache.store(meta, png(128, 85));
  // Edited: same size, a newer time — then another size.
  fs.utimesSync(src, new Date(), new Date(Date.now() + 5000));
  const touched = metaOf(src);
  assert.notEqual(touched.mtime, meta.mtime);
  assert.deepEqual(await cache.lookup(touched), { state: 'miss' });
  fs.appendFileSync(src, Buffer.alloc(10));
  const grown = metaOf(src);
  assert.deepEqual(await cache.lookup({ ...grown, mtime: meta.mtime }), { state: 'miss' }, 'size alone changed');
  await cache.store(grown, png(128, 85));
  const text = T.pngInfo(fs.readFileSync(path.join(root, 'normal', `${grown.key}.png`))).text;
  assert.equal(text['Thumb::Size'], grown.size, 'replaced in place');
  // Failed: not tried again until the file changes.
  const bad = path.join(temp(), 'broken.png');
  fs.writeFileSync(bad, png(10, 10).subarray(0, 60));
  const badMeta = metaOf(bad);
  await cache.markFailed(badMeta);
  assert.ok(fs.existsSync(path.join(root, 'fail', 'atmos-files-1', `${badMeta.key}.png`)));
  assert.deepEqual(await cache.lookup(badMeta), { state: 'failed' });
  fs.appendFileSync(bad, 'x');
  assert.deepEqual(await cache.lookup(metaOf(bad)), { state: 'miss' });
});

test('another program\'s thumbnail: used when strictly valid (PNG, ≤ 256 px, ≤ 1 MB, URI/MTime/Size), else ignored; never a link', async () => {
  const { root, cache } = cacheAt();
  const src = path.join(temp(), 'shared.jpg');
  fs.writeFileSync(src, 'x');
  const meta = metaOf(src);
  const keys = { 'Thumb::URI': meta.uri, 'Thumb::MTime': meta.mtime, 'Thumb::Size': meta.size, Software: 'GNOME::ThumbnailFactory' };
  const put = (dir, bytes) => { fs.mkdirSync(path.join(root, dir), { recursive: true }); fs.writeFileSync(path.join(root, dir, `${meta.key}.png`), bytes); };
  put('large', png(256, 170, keys));
  assert.deepEqual(await cache.lookup(meta), { state: 'hit', file: path.join(root, 'large', `${meta.key}.png`), width: 256, height: 170 });
  for (const [why, bytes] of [
    ['too big a side', png(257, 10, keys)],
    ['another URI', png(64, 64, { ...keys, 'Thumb::URI': 'file:///elsewhere.jpg' })],
    ['another MTime', png(64, 64, { ...keys, 'Thumb::MTime': '1' })],
    ['no Size', png(64, 64, { 'Thumb::URI': meta.uri, 'Thumb::MTime': meta.mtime })],
    ['not a PNG', Buffer.from('GIF89a........................................')],
    ['over 1 MB', Buffer.concat([png(64, 64, keys), Buffer.alloc(T.MAX_THUMB_BYTES)])],
    ['cut short', png(64, 64, keys).subarray(0, -20)],
  ]) {
    put('large', bytes);
    assert.deepEqual(await cache.lookup(meta), { state: 'miss' }, why);
  }
  const elsewhere = path.join(temp(), 'valid.png');
  fs.writeFileSync(elsewhere, png(64, 64, keys));
  fs.mkdirSync(path.join(root, 'normal'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(root, 'normal', `${meta.key}.png`));
  assert.deepEqual(await cache.lookup(meta), { state: 'miss' }, 'a link in the cache isn\'t followed');
});

test(`pruning (${T.PRUNE_RULE}): never another program's thumbnail, an untagged file, a link, another name or folder`, async () => {
  let clock = Date.now();
  const { root, cache } = cacheAt(() => clock);
  const ourKeys = { 'Thumb::URI': 'file:///x', 'Thumb::MTime': '1', 'Thumb::Size': '1', Software: T.SOFTWARE };
  const theirKeys = { ...ourKeys, Software: 'GNOME::ThumbnailFactory' };
  const old = new Date(Date.now() - 40 * DAY);
  const hex = n => n.toString(16).padStart(32, '0');
  const place = (dir, name, bytes, when = old) => {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    const file = path.join(root, dir, name);
    fs.writeFileSync(file, bytes);
    fs.utimesSync(file, when, when);
    return file;
  };
  const oursOld = place('normal', `${hex(1)}.png`, png(128, 128, ourKeys));
  const oursOldLarge = place('large', `${hex(2)}.png`, png(128, 128, ourKeys));
  const oursFailOld = place('fail/atmos-files-1', `${hex(3)}.png`, T.tinyPng(ourKeys));
  const oursNew = place('normal', `${hex(4)}.png`, png(128, 128, ourKeys), new Date());
  // A long path: Atmos's tags run past the first few KB read.
  const oursLong = place('normal', `${hex(5)}.png`, png(128, 128, { ...ourKeys, 'Thumb::URI': `file:///${'d/'.repeat(4000)}x.png` }));
  const kept = [
    place('normal', `${hex(10)}.png`, png(128, 128, theirKeys)),
    place('large', `${hex(11)}.png`, png(256, 256, theirKeys)),
    place('normal', `${hex(12)}.png`, png(128, 128, { 'Thumb::URI': 'file:///y' })),
    place('normal', `${hex(13)}.png`, Buffer.from('not a png, written by someone')),
    place('normal', 'notes.png', png(128, 128, ourKeys)),
    place('normal', `${hex(14)}.PNG`, png(128, 128, ourKeys)),
    place('fail/gnome-thumbnail-factory', `${hex(15)}.png`, T.tinyPng(ourKeys)),
    place('xx-large', `${hex(16)}.png`, png(128, 128, ourKeys)),
    place('', `${hex(17)}.png`, png(128, 128, ourKeys)),
  ];
  // A link named like ours, to a tagged file outside: neither the link nor what it points to goes.
  const outside = path.join(temp(), 'outside.png');
  fs.writeFileSync(outside, png(128, 128, ourKeys));
  fs.utimesSync(outside, old, old);
  fs.symlinkSync(outside, path.join(root, 'normal', `${hex(18)}.png`));
  kept.push(path.join(root, 'normal', `${hex(18)}.png`), outside);

  // A tag only after the image data isn't where Atmos writes it: not ours.
  const base = png(128, 128, {});
  const iend = base.length - 12;
  const tagged = T.withText(base, { Software: T.SOFTWARE });
  const textChunk = tagged.subarray(33, 33 + tagged.length - base.length);
  const late = Buffer.concat([base.subarray(0, iend), textChunk, base.subarray(iend)]);
  assert.equal(T.pngInfo(late).text.Software, undefined);
  kept.push(place('normal', `${hex(19)}.png`, late));

  const result = await cache.prune();
  assert.deepEqual(result, { ran: true, removed: 4, kept: 1 });
  for (const file of [oursOld, oursOldLarge, oursFailOld, oursLong]) assert.equal(fs.existsSync(file), false, file);
  assert.ok(fs.existsSync(oursNew));
  for (const file of kept) assert.ok(fs.lstatSync(file), `kept: ${path.relative(root, file)}`);
  const marker = path.join(root, 'fail', 'atmos-files-1', 'last-pruned');
  assert.ok(fs.statSync(marker).isFile(), 'the once-a-day marker in our own folder');
  assert.equal(fs.statSync(marker).mode & 0o777, 0o600);
  assert.deepEqual(await cache.prune(), { ran: false, removed: 0, kept: 0 }, 'not again the same day');
  clock += DAY + 1000;
  assert.equal((await cache.prune()).ran, true, 'a day later');
  // Over the size cap: our oldest go first, until under; theirs aren't counted or touched.
  const sizes = [];
  for (let n = 0; n < 5; n++) sizes.push(place('normal', `${hex(100 + n)}.png`, png(128, 128, { ...ourKeys, pad: 'x'.repeat(2000) }), new Date(Date.now() - (5 - n) * 3600 * 1000)));
  const each = fs.statSync(sizes[0]).size;
  const capped = await cache.prune({ force: true, maxBytes: each * 3 + fs.statSync(oursNew).size });
  assert.equal(capped.removed, 2);
  assert.deepEqual(sizes.map(file => fs.existsSync(file)), [false, false, true, true, true]);
  for (const file of kept) assert.ok(fs.lstatSync(file));
});

// ── The queue ──
function fakeSandbox({ delay = 20, answer = () => ({ ok: true, status: 0, stdout: png(128, 96) }) } = {}) {
  const log = { runs: 0, peak: 0, now: 0 };
  return {
    log,
    run: async () => {
      log.runs++; log.now++; log.peak = Math.max(log.peak, log.now);
      await new Promise(resolve => setTimeout(resolve, delay));
      log.now--;
      return answer();
    },
  };
}
function folderOf(names, bytes = png(400, 300)) {
  const dir = temp();
  return names.map(name => { const file = path.join(dir, name); fs.writeFileSync(file, typeof bytes === 'function' ? bytes(name) : bytes); return { name, real: file, stat: fs.statSync(file) }; });
}

test('the queue: at most `concurrency` at once, nearest first, what\'s no longer shown dropped, the same file made once', async () => {
  const { cache } = cacheAt();
  const sandbox = fakeSandbox({ delay: 30 });
  const done = [];
  const thumbnailer = T.createThumbnailer({ cache, sandbox, fsp, concurrency: 2, onDone: (owner, tab, name, file) => done.push({ owner, tab, name, ok: !!file }) });
  const items = folderOf(Array.from({ length: 12 }, (_, n) => `p${String(n).padStart(2, '0')}.png`));
  thumbnailer.want(1, 'a', items);
  await new Promise(resolve => setTimeout(resolve, 45));
  // Scrolled: only the last three are on screen now.
  thumbnailer.want(1, 'a', items.slice(9));
  while (thumbnailer.running() || thumbnailer.pending()) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(sandbox.log.peak, 2);
  // The two nearest start together and take as long: either may finish first.
  assert.deepEqual(done.slice(0, 2).map(d => d.name).sort(), ['p00.png', 'p01.png'], 'nearest first');
  const names = done.map(d => d.name);
  assert.ok(!names.includes('p05.png'), 'scrolled past: dropped');
  for (const name of ['p09.png', 'p10.png', 'p11.png']) assert.ok(names.includes(name));
  // Two tabs on one folder: one run for the file.
  const before = sandbox.log.runs;
  const one = folderOf(['same.png']);
  thumbnailer.want(1, 'a', one);
  thumbnailer.want(1, 'b', one);
  while (thumbnailer.running() || thumbnailer.pending()) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(sandbox.log.runs - before, 1);
  assert.deepEqual(done.slice(-2).map(d => [d.tab, d.ok]).sort(), [['a', true], ['b', true]]);
  // forget: a folder left, nothing more of it is made.
  const runs = sandbox.log.runs;
  thumbnailer.want(2, 'c', folderOf(['q1.png', 'q2.png', 'q3.png', 'q4.png']));
  thumbnailer.forget(2);
  while (thumbnailer.running()) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(sandbox.log.runs - runs <= 2, 'only what had started');
  assert.equal(thumbnailer.pending(), 0);
});

test('failures: a marker when the sandbox ran and failed; none for what isn\'t thumbnailed, none when the sandbox can\'t start', async () => {
  const { root, cache } = cacheAt();
  const failing = fakeSandbox({ answer: () => ({ ok: false, status: 69, stdout: Buffer.alloc(0) }) });
  const run = async (sandbox, items) => {
    const results = [];
    const thumbnailer = T.createThumbnailer({ cache, sandbox, fsp, onDone: (o, t, name, file) => results.push([name, file]) });
    thumbnailer.want(1, 't', items);
    while (results.length < items.length) await new Promise(resolve => setTimeout(resolve, 5));
    return results;
  };
  const markers = () => fs.readdirSync(path.join(root, 'fail', 'atmos-files-1')).filter(name => name.endsWith('.png')).length;
  const broken = folderOf(['broken.png']);
  await run(failing, broken);
  assert.equal(markers(), 1);
  assert.deepEqual(await cache.lookup(T.thumbMeta(broken[0].real, broken[0].stat)), { state: 'failed' });
  await run(failing, folderOf(['notes.png', 'icon.svg'], name => name === 'icon.svg' ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : 'text'));
  assert.equal(markers(), 1, 'no marker for text or an SVG');
  await run(failing, folderOf(['bomb.png'], pngHeader(20000, 20000)));
  assert.equal(markers(), 2, 'too big: a marker, without the sandbox');
  assert.equal(failing.log.runs, 1);
  const unsupported = fakeSandbox({ answer: () => ({ ok: false, error: 'EUNSUPPORTED' }) });
  await run(unsupported, folderOf(['fine.png']));
  assert.equal(markers(), 2, 'no sandbox: no thumbnail and no marker (tried again once it can start)');
  // What ffmpeg sends that isn't a small PNG is never stored.
  const liar = fakeSandbox({ answer: () => ({ ok: true, status: 0, stdout: png(2000, 10) }) });
  const [[, file]] = await run(liar, folderOf(['liar.png']));
  assert.equal(file, null);
  assert.equal(markers(), 3);
});

// ── The real sandbox: synthetic images up to the largest allowed ──
test('the largest images allowed, through the real sandbox: a thumbnail or a clean failure marker, within the time limit, nothing left running', { skip: !real && 'bwrap, prlimit or ffmpeg missing (or not x86_64)', timeout: 240000 }, async () => {
  const dir = temp();
  const make = (name, size, extra = [], seconds = 0) => {
    const file = path.join(dir, name);
    // Synthetic test pictures, made here (ffmpeg's lavfi test source: nothing of yours is read).
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=${size}:d=${seconds || 1}`, ...(seconds ? [] : ['-frames:v', '1']), ...extra, file]);
    assert.equal(made.status, 0, made.stderr.toString());
    return file;
  };
  const cases = [
    { file: make('50mp.jpg', '8000x6250', ['-q:v', '5']), expect: 'thumb' },
    { file: make('50mp.png', '8000x6250'), expect: 'thumb' },
    { file: make('50mp-rgba.png', '8000x6250', ['-pix_fmt', 'rgba']), expect: 'thumb' },
    { file: make('100mp.jpg', '10000x10000', ['-q:v', '5']), expect: 'thumb' },
    { file: make('100mp.png', '10000x10000'), expect: 'thumb' },
    { file: make('100mp.webp', '10000x10000'), expect: 'thumb' },
    // Past what 1 GiB holds (8 bytes a pixel): ffmpeg can't allocate it and stops; a marker.
    { file: make('100mp-16bit.png', '10000x10000', ['-pix_fmt', 'rgba64be']), expect: 'failed' },
    { file: make('clip.mp4', '640x360', ['-c:v', 'mpeg4'], 2), expect: 'thumb' },
  ];
  const { root, cache } = cacheAt();
  const started = [], inside = [];
  const sandbox = X.createSandbox({ spawn, onStart: pid => { started.push(pid); setTimeout(() => inside.push(...descendants(pid)), 150); } });
  const results = new Map();
  const timing = new Map();
  const thumbnailer = T.createThumbnailer({ cache, sandbox, fsp, concurrency: 2, onDone: (o, t, name, file) => { results.set(name, file); timing.set(name, Date.now() - timing.get(name)); } });
  const items = cases.map(c => ({ name: path.basename(c.file), real: c.file, stat: fs.statSync(c.file) }));
  for (const item of items) timing.set(item.name, Date.now());
  const t0 = Date.now();
  thumbnailer.want(1, 't', items);
  while (results.size < items.length) {
    assert.ok(Date.now() - t0 < 120000, 'never hangs');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const report = [];
  for (const c of cases) {
    const name = path.basename(c.file);
    const meta = T.thumbMeta(c.file, fs.statSync(c.file));
    const state = (await cache.lookup(meta)).state;
    const thumb = results.get(name) ? T.pngInfo(fs.readFileSync(results.get(name).file)) : null;
    report.push(`${name}: ${state}${thumb ? ` ${thumb.width}×${thumb.height}` : ''} (${timing.get(name)} ms in all)`);
    assert.equal(state === 'hit' ? 'thumb' : state, c.expect, name);
    if (thumb) assert.ok(Math.max(thumb.width, thumb.height) === 128);
  }
  console.log(report.join('\n'));
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.ok(started.length >= cases.length);
  assert.deepEqual([...started, ...inside].filter(alive), [], 'no bwrap, ffmpeg or prlimit of these left');
  assert.ok(fs.existsSync(path.join(root, 'normal')));
});

test('never enlarged: a picture smaller than the size asked is made at its own size (normal and x-large), a larger one shrunk to fit', { skip: !real && 'bwrap, prlimit or ffmpeg missing (or not x86_64)' }, async () => {
  const { cache } = cacheAt();
  const dir = temp();
  const make = (name, size) => { const file = path.join(dir, name); spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=${size}`, '-frames:v', '1', file]); return file; };
  const small = make('small.png', '200x150'), tiny = make('tiny.png', '90x60'), big = make('big.png', '2000x1000');
  const sandbox = X.createSandbox({ spawn });
  const results = new Map();
  const thumbnailer = T.createThumbnailer({ cache, sandbox, fsp, onDone: (o, t, name, made) => results.set(name, made) });
  const items = size => [small, tiny, big].map(file => ({ name: `${size}:${path.basename(file)}`, real: file, stat: fs.statSync(file), size }));
  thumbnailer.want(1, 'a', [...items('xlarge'), ...items('normal')]);
  const t0 = Date.now();
  while (results.size < 6) { assert.ok(Date.now() - t0 < 60000, 'never hangs'); await new Promise(resolve => setTimeout(resolve, 50)); }
  const sizes = Object.fromEntries([...results].map(([name, made]) => [name, made && [made.width, made.height]]));
  assert.deepEqual(sizes, {
    'xlarge:small.png': [200, 150], 'xlarge:tiny.png': [90, 60], 'xlarge:big.png': [512, 256],
    'normal:small.png': [128, 96], 'normal:tiny.png': [90, 60], 'normal:big.png': [128, 64],
  });
});

test('a song\'s shape: averaged as it comes, whatever the chunks; silence and nothing: none', () => {
  const samples = Buffer.alloc(2 * 100000);
  for (let i = 0; i < 100000; i++) samples.writeInt16LE((i % 2 ? -1 : 1) * (i < 50000 ? 1000 : 4000), i * 2);
  const read = step => { const reader = T.shapeReader(); for (let at = 0; at < samples.length; at += step) reader.add(samples.subarray(at, at + step)); return reader.done(); };
  const whole = read(samples.length);
  assert.deepEqual([whole.length, whole[10], whole[980]], [T.SHAPE_SLICES, 64, 255]);
  assert.deepEqual(read(777), whole, 'cut mid-sample');
  assert.equal(T.shapeReader().done(), null);
  const silent = T.shapeReader();
  silent.add(Buffer.alloc(4000));
  assert.equal(silent.done(), null);
});
