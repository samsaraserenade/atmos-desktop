'use strict';
// Audio Player 1.4.0 and 1.5.0: files opened in Atmos Files ("opens": ["audio/*"],
// context.opened). Its media provider serves exactly those, opened through
// context.opened (no link followed), while it keeps them; they never widen
// the library's folders or the files picked in its own dialog.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'extension.json'), 'utf8'));

test('1.5.1 declares the audio it opens, and needs an Atmos that hands files over', () => {
  const [major, minor, patch] = manifest.version.split('.').map(Number);
  assert.ok(major > 1 || (major === 1 && (minor > 5 || (minor === 5 && patch >= 1))), `since 1.5.1 (now ${manifest.version})`);
  assert.deepEqual(manifest.permissions.opens, ['audio/*']);
  assert.equal(manifest.requires['files.open'], 1);
});

/** main.cjs with a context whose `opened` holds `granted` (as Atmos's would: exact paths, opened without a link). */
function start(granted) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-player-opened-'));
  const handlers = {};
  let media = null;
  const kept = new Set(granted);
  const opened = {
    has: value => kept.has(value),
    async open(value) {
      if (!kept.has(value)) throw Object.assign(new Error('not opened'), { code: 'EACCES' });
      return fs.promises.open(value, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    },
    keep(values) { for (const value of [...kept]) if (!values.includes(value)) kept.delete(value); },
    list: () => [...kept],
  };
  delete require.cache[require.resolve('../main.cjs')];
  require('../main.cjs')({ handle: (name, fn) => { handlers[name] = fn; }, registerResourceProvider: (_name, fn) => { media = fn; }, app: { getPath: () => userData }, opened });
  const get = (file, headers = {}) => media({ request: new Request('atmos-resource://audio-player-media/x', { headers }), pathname: file });
  return { handlers, get, opened };
}

test('a file opened in Atmos Files plays: that file only, while it\'s kept; its folder never becomes readable', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audio-player-opened-files-')));
  const song = path.join(dir, 'song.flac');
  fs.writeFileSync(song, 'fLaC-the-song');
  fs.writeFileSync(path.join(dir, 'other.flac'), 'fLaC-not-opened');
  const { handlers, get, opened } = start([song]);
  const whole = await get(song);
  assert.equal(whole.status, 200);
  assert.equal(await whole.text(), 'fLaC-the-song');
  const part = await get(song, { range: 'bytes=0-3' });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), 'fLaC');
  assert.equal((await get(path.join(dir, 'other.flac'))).status, 403, 'beside it: not opened, not readable');
  await assert.rejects(handlers['list-files'](null, dir, ['flac']), /not in your music library/, 'its folder isn\'t the library\'s');
  await assert.rejects(async () => handlers['read-cover-sidecar'](null, song), /not in your music library/, 'nor a cover beside it');
  // The queue moved on: let go.
  assert.equal(handlers['opened-keep'](null, []), true);
  assert.deepEqual(opened.list(), []);
  assert.equal((await get(song)).status, 403);
});

test('opened-keep only shrinks what was handed over', async () => {
  const { handlers, opened } = start(['/m/a.flac', '/m/b.flac']);
  handlers['opened-keep'](null, ['/m/b.flac', '/m/c.flac', 42]);
  assert.deepEqual(opened.list(), ['/m/b.flac']);
});

test('a link put in its place is not followed', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audio-player-opened-link-')));
  const song = path.join(dir, 'song.flac');
  fs.writeFileSync(path.join(dir, 'secret.flac'), 'secret');
  fs.symlinkSync(path.join(dir, 'secret.flac'), song);
  const { get } = start([song]);
  assert.equal((await get(song)).status, 404);
});

// 1.5.0: an opened song's tags and picture, read through context.opened only.
/** A FLAC with Vorbis comments (and a picture block, when given). */
function flac(comments, picture = null) {
  const entries = Object.entries(comments).map(([key, value]) => Buffer.from(`${key}=${value}`, 'utf8'));
  const vendor = Buffer.from('test');
  const parts = [Buffer.alloc(4), vendor, Buffer.alloc(4)];
  parts[0].writeUInt32LE(vendor.length);
  parts[2].writeUInt32LE(entries.length);
  for (const entry of entries) { const length = Buffer.alloc(4); length.writeUInt32LE(entry.length); parts.push(length, entry); }
  const body = Buffer.concat(parts);
  const block = (type, data, last) => { const header = Buffer.alloc(4); header[0] = type | (last ? 0x80 : 0); header.writeUIntBE(data.length, 1, 3); return Buffer.concat([header, data]); };
  const blocks = [block(4, body, !picture)];
  if (picture) {
    const mime = Buffer.from('image/png');
    const head = Buffer.alloc(8); head.writeUInt32BE(3); head.writeUInt32BE(mime.length, 4);
    const tail = Buffer.alloc(4 + 16 + 4); tail.writeUInt32BE(picture.length, 20);
    blocks.push(block(6, Buffer.concat([head, mime, tail, picture]), true));
  }
  return Buffer.concat([Buffer.from('fLaC'), ...blocks, Buffer.alloc(32)]);
}
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 7)]);

test('1.5.0: an opened song\'s title, artist and album, read through context.opened (control characters and direction overrides gone); nothing beside it', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audio-player-opened-tags-')));
  const song = path.join(dir, 'song.flac'), other = path.join(dir, 'other.flac');
  fs.writeFileSync(song, flac({ TITLE: 'Morning \u202eTone', ARTIST: 'Atmos\u0007 Test', ALBUM: 'Synthetic', COMMENT: 'not asked for' }));
  fs.writeFileSync(other, flac({ TITLE: 'Not handed over' }));
  const { handlers } = start([song]);
  const [read, refused] = await handlers['opened-tags'](null, [song, other]);
  assert.deepEqual(read, { tags: { title: 'Morning Tone', artist: 'Atmos Test', album: 'Synthetic' } });
  assert.match(refused.error, /wasn.t opened from Atmos Files/);
  await assert.rejects(async () => handlers['opened-tags'](null, 'not a list'), /up to 512/);
  // Its tags aren't the library's either.
  assert.match((await handlers['read-tags'](null, [song]))[0].error, /not in your music library/);
});

test('1.5.0: its picture is its own, else the album cover handed with it; never another file, never once let go', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audio-player-opened-cover-')));
  const plain = path.join(dir, 'plain.flac'), pictured = path.join(dir, 'pictured.flac');
  const cover = path.join(dir, 'cover.jpg'), back = path.join(dir, 'back.jpg'), fake = path.join(dir, 'folder.jpg');
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
  fs.writeFileSync(plain, flac({ TITLE: 'Plain' }));
  fs.writeFileSync(pictured, flac({ TITLE: 'Pictured' }, PNG));
  fs.writeFileSync(cover, JPEG);
  fs.writeFileSync(back, JPEG);
  fs.writeFileSync(fake, 'text pretending to be a picture');
  const { handlers, opened } = start([plain, pictured, cover, fake]);
  const own = await handlers['opened-cover'](null, pictured, cover);
  assert.deepEqual([own.format, Buffer.from(own.data)], ['image/png', PNG], 'its own picture first');
  const beside = await handlers['opened-cover'](null, plain, cover);
  assert.deepEqual([beside.format, Buffer.from(beside.data)], ['image/jpeg', JPEG], 'else the cover handed with it');
  assert.equal(await handlers['opened-cover'](null, plain, back), null, 'a file beside it that wasn\'t handed over: unreadable');
  assert.equal(await handlers['opened-cover'](null, plain, fake), null, 'not an image by its bytes');
  assert.equal(await handlers['opened-cover'](null, plain, null), null);
  // Let go (Atmos drops the cover with its songs): nothing more.
  opened.keep([]);
  assert.equal(await handlers['opened-cover'](null, plain, cover), null);
  assert.match((await handlers['opened-tags'](null, [plain]))[0].error, /wasn.t opened/);
});
