'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readTags, parseId3v2, unsynchronise, decodeText } = require('../src/tag-reader.cjs');
const { createTagCache } = require('../src/tag-cache.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-tags-'));
const write = (name, bytes) => { const file = path.join(dir, name); fs.writeFileSync(file, bytes); return file; };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
const audio = Buffer.alloc(4096, 0x55);

// ── ID3v2 ──
const synchsafe = n => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
function id3Frame(version, id, body) {
  const size = Buffer.alloc(4);
  if (version === 4) synchsafe(body.length).copy(size); else size.writeUInt32BE(body.length);
  return Buffer.concat([Buffer.from(id, 'latin1'), size, Buffer.from([0, 0]), body]);
}
const text = (encoding, value) => Buffer.concat([Buffer.from([encoding]), encoding === 1 ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(value, 'utf16le')]) : Buffer.from(value, encoding === 3 ? 'utf8' : 'latin1')]);
function id3(version, frames, padding = 64) {
  const body = Buffer.concat([...frames, Buffer.alloc(padding)]);
  return Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([version, 0, 0]), synchsafe(body.length), body]);
}
const apic = Buffer.concat([Buffer.from([0]), Buffer.from('image/jpeg\0', 'latin1'), Buffer.from([3]), Buffer.from('cover\0', 'latin1'), JPEG]);

test('MP3, ID3v2.3: the fields (UTF-16 and Latin-1 text), a picture noted, its bytes only when asked', async () => {
  const file = write('a.mp3', Buffer.concat([id3(3, [
    id3Frame(3, 'TIT2', text(1, 'Sigur Rós — Hoppípolla')), id3Frame(3, 'TPE1', text(0, 'Sigur Ros')), id3Frame(3, 'TALB', text(0, 'Takk...')),
    id3Frame(3, 'TPE2', text(0, 'Sigur Rós')), id3Frame(3, 'TRCK', text(0, '2/11')), id3Frame(3, 'TPOS', text(0, '1/1')),
    id3Frame(3, 'TCMP', text(0, '0')), id3Frame(3, 'TYER', text(0, '2005')), id3Frame(3, 'APIC', apic),
  ]), audio]));
  const read = await readTags(file);
  assert.deepEqual(read.tags, { title: 'Sigur Rós — Hoppípolla', artist: 'Sigur Ros', album: 'Takk...', albumArtist: 'Sigur Rós', track: '2/11', disc: '1/1', compilation: '0', date: '2005' });
  assert.equal(read.hasPicture, true);
  assert.equal(read.picture ?? null, null, 'no picture bytes unless asked');
  const withPicture = await readTags(file, { picture: true });
  assert.equal(withPicture.picture.format, 'image/jpeg');
  assert.deepEqual([...withPicture.picture.data], [...JPEG]);
});

test('MP3, ID3v2.4 (UTF-8, synchsafe frame sizes) and ID3v2.2 (three-letter frames)', async () => {
  const v24 = write('b.mp3', Buffer.concat([id3(4, [id3Frame(4, 'TIT2', text(3, 'Ünïcode')), id3Frame(4, 'TDRC', text(3, '2019-04-01'))]), audio]));
  assert.deepEqual((await readTags(v24)).tags, { title: 'Ünïcode', date: '2019-04-01' });
  const frame22 = (id, body) => Buffer.concat([Buffer.from(id, 'latin1'), Buffer.from([0, (body.length >> 8) & 0xff, body.length & 0xff]), body]);
  const v22 = write('c.mp3', Buffer.concat([id3(2, [frame22('TT2', text(0, 'Old Tag')), frame22('TP1', text(0, 'Someone'))]), audio]));
  assert.deepEqual((await readTags(v22)).tags, { title: 'Old Tag', artist: 'Someone' });
});

// The unsynchronisation as it was before 1.5.3 (a byte at a time into an
// array): the new one must give the same bytes, only faster.
function unsynchroniseBefore(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i++) {
    out.push(bytes[i]);
    if (bytes[i] === 0xff && bytes[i + 1] === 0x00) i++;
  }
  return Buffer.from(out);
}

test('1.5.3: unsynchronisation gives the same bytes as before, on chosen and random input', () => {
  const same = (bytes, note) => assert.deepEqual([...unsynchronise(Buffer.from(bytes))], [...unsynchroniseBefore(Buffer.from(bytes))], note);
  same([], 'empty');
  same([0xff], 'a 0xFF last');
  same([0xff, 0x00], 'one pair');
  same([0xff, 0xff, 0x00], 'a 0xFF before a pair');
  same([0xff, 0x00, 0x00], 'a NUL after a pair stays');
  same([0xff, 0x00, 0xff, 0x00, 0xff], 'pairs back to back');
  same([1, 2, 3, 0xff, 0xe0, 0x00, 0xff], 'not a pair');
  // Random input (seeded), mostly 0xFF and 0x00, with long runs of neither
  // so that both the jumps and the byte-at-a-time stretches are taken.
  let seed = 0x5eed;
  const random = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 32; };
  for (let round = 0; round < 2000; round++) {
    const bytes = [];
    const length = Math.floor(random() * 600);
    const quiet = random() < 0.3;
    while (bytes.length < length) {
      const pick = random();
      if (quiet && pick < 0.05) for (let run = Math.floor(random() * 200); run > 0; run--) bytes.push(0x41);
      else bytes.push(pick < 0.4 ? 0xff : pick < 0.7 ? 0x00 : Math.floor(random() * 256));
    }
    same(bytes, `round ${round}`);
  }
});

test('1.5.3: an unsynchronised ID3v2.3 tag: its fields and picture once the pairs are undone', () => {
  const tag = id3(3, [id3Frame(3, 'TIT2', text(0, 'ÿes')), id3Frame(3, 'APIC', apic)]);
  tag[5] = 0x80; // the whole tag is unsynchronised
  const withPairs = Buffer.concat([tag.subarray(0, 10), Buffer.from([...tag.subarray(10)].flatMap(byte => (byte === 0xff ? [0xff, 0x00] : [byte])))]);
  const read = parseId3v2(withPairs, { picture: true });
  assert.equal(read.tags.title, 'ÿes');
  assert.deepEqual([...read.picture.data], [...JPEG]);
});

test('MP3 with only an ID3v1 tag at its end; a file with no tags: nothing', async () => {
  const v1 = Buffer.alloc(128);
  v1.write('TAG', 0, 'latin1'); v1.write('Title One', 3, 'latin1'); v1.write('Band', 33, 'latin1'); v1.write('Record', 63, 'latin1'); v1.write('1999', 93, 'latin1');
  v1[125] = 0; v1[126] = 7;
  assert.deepEqual((await readTags(write('d.mp3', Buffer.concat([audio, v1])))).tags, { title: 'Title One', artist: 'Band', album: 'Record', date: '1999', track: '7' });
  assert.deepEqual(await readTags(write('e.mp3', audio)), { tags: {}, hasPicture: false });
});

// ── MP4 ──
const atom = (type, ...children) => { const body = Buffer.concat(children); const head = Buffer.alloc(8); head.writeUInt32BE(8 + body.length); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
const dataAtom = (kind, value) => atom('data', Buffer.from([0, 0, 0, kind]), Buffer.alloc(4), value);
test('M4A: the iTunes atoms (title, artist, album artist, track and disc numbers, compilation, date, cover) even with moov after the audio', async () => {
  const number = (n, of) => { const b = Buffer.alloc(8); b.writeUInt16BE(n, 2); b.writeUInt16BE(of, 4); return b; };
  const ilst = atom('ilst',
    atom('©nam', dataAtom(1, Buffer.from('Machu Picchu'))), atom('©ART', dataAtom(1, Buffer.from('The Strokes'))), atom('©alb', dataAtom(1, Buffer.from('Angles'))),
    atom('aART', dataAtom(1, Buffer.from('The Strokes'))), atom('trkn', dataAtom(0, number(1, 10))), atom('disk', dataAtom(0, number(1, 1))),
    atom('cpil', dataAtom(21, Buffer.from([0]))), atom('©day', dataAtom(1, Buffer.from('2011'))), atom('covr', dataAtom(13, JPEG)));
  const moov = atom('moov', atom('mvhd', Buffer.alloc(100)), atom('udta', atom('meta', Buffer.alloc(4), atom('hdlr', Buffer.alloc(25)), ilst)));
  const file = write('f.m4a', Buffer.concat([atom('ftyp', Buffer.from('M4A \0\0\0\0isom', 'latin1')), atom('mdat', audio), moov]));
  const read = await readTags(file, { picture: true });
  assert.deepEqual(read.tags, { title: 'Machu Picchu', artist: 'The Strokes', album: 'Angles', albumArtist: 'The Strokes', track: '1/10', disc: '1/1', compilation: '0', date: '2011' });
  assert.equal(read.hasPicture, true);
  assert.deepEqual([...read.picture.data], [...JPEG]);
});

// ── FLAC ──
test('FLAC: Vorbis comments and the PICTURE block', async () => {
  const comment = value => { const b = Buffer.from(value); const l = Buffer.alloc(4); l.writeUInt32LE(b.length); return Buffer.concat([l, b]); };
  const vendor = comment('Atmos');
  const comments = ['TITLE=Safety Zone', 'ARTIST=Younger Brother', 'ALBUM=A Flock Of Bleeps', 'TRACKNUMBER=09', 'DATE=2003'].map(comment);
  const count = Buffer.alloc(4); count.writeUInt32LE(comments.length);
  const vorbis = Buffer.concat([vendor, count, ...comments]);
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const picture = Buffer.concat([u32(3), u32(10), Buffer.from('image/jpeg'), u32(0), Buffer.alloc(16), u32(JPEG.length), JPEG]);
  const block = (type, body, last) => Buffer.concat([Buffer.from([(last ? 0x80 : 0) | type, (body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff]), body]);
  const file = write('g.flac', Buffer.concat([Buffer.from('fLaC'), block(0, Buffer.alloc(34)), block(4, vorbis), block(6, picture, true), audio]));
  const read = await readTags(file, { picture: true });
  assert.deepEqual(read.tags, { title: 'Safety Zone', artist: 'Younger Brother', album: 'A Flock Of Bleeps', track: '09', date: '2003' });
  assert.deepEqual([...read.picture.data], [...JPEG]);
  assert.equal(read.picture.format, 'image/jpeg');
});

test('the cache: kept by path while the modification time and size stay; written a moment later, read back at the next start', async () => {
  const file = path.join(dir, 'cache', 'tag-cache.json');
  let fire = null;
  const cache = createTagCache({ fs, path, file, setTimer: fn => { fire = fn; return 1; }, clearTimer: () => {} });
  const stat = { mtimeMs: 1000.4, size: 5 };
  assert.equal(cache.get('/m/a.mp3', stat), null);
  cache.set('/m/a.mp3', stat, { tags: { title: 'A' }, hasPicture: true });
  assert.deepEqual(cache.get('/m/a.mp3', stat), { tags: { title: 'A' }, hasPicture: true });
  assert.equal(cache.get('/m/a.mp3', { mtimeMs: 2000, size: 5 }), null, 'changed since: read again');
  assert.equal(cache.get('/m/a.mp3', { mtimeMs: 1000, size: 6 }), null);
  assert.equal(fs.existsSync(file), false, 'not written at once');
  fire();
  const again = createTagCache({ fs, path, file });
  assert.deepEqual(again.get('/m/a.mp3', stat), { tags: { title: 'A' }, hasPicture: true }, 'read back at the next start');
  fs.writeFileSync(file, '{ broken');
  assert.equal(createTagCache({ fs, path, file }).size, 0, 'a broken file: an empty cache');
});

test('1.5.3, the cache: "no picture of its own" kept while the file is the same, with its tags or without them', () => {
  const file = path.join(dir, 'cache-pictures', 'tag-cache.json');
  let fire = null;
  const cache = createTagCache({ fs, path, file, setTimer: fn => { fire = fn; return 1; }, clearTimer: () => {} });
  const stat = { mtimeMs: 1000, size: 5 }, changed = { mtimeMs: 1000, size: 6 };
  assert.equal(cache.noPicture('/m/plain.mp3', stat), false, 'not known yet');
  cache.set('/m/plain.mp3', stat, { tags: { title: 'Plain' }, hasPicture: false });
  assert.equal(cache.noPicture('/m/plain.mp3', stat), true, 'its tags say none');
  assert.equal(cache.noPicture('/m/plain.mp3', changed), false, 'changed since: asked again');
  // A picture its tags note but that can't be read: only once looked for.
  cache.set('/m/broken.mp3', stat, { tags: { title: 'Broken' }, hasPicture: true });
  assert.equal(cache.noPicture('/m/broken.mp3', stat), false);
  cache.setNoPicture('/m/broken.mp3', stat);
  assert.equal(cache.noPicture('/m/broken.mp3', stat), true);
  assert.deepEqual(cache.get('/m/broken.mp3', stat), { tags: { title: 'Broken' }, hasPicture: true }, 'its tags kept as they were');
  cache.set('/m/broken.mp3', stat, { tags: { title: 'Broken' }, hasPicture: true });
  assert.equal(cache.noPicture('/m/broken.mp3', stat), true, 'its tags read again, unchanged: still none');
  cache.set('/m/broken.mp3', changed, { tags: { title: 'Fixed' }, hasPicture: true });
  assert.equal(cache.noPicture('/m/broken.mp3', changed), false, 'changed: looked for again');
  // A file whose tags weren't kept: remembered alone, which isn't a set of tags.
  cache.setNoPicture('/m/untagged.mp3', stat);
  assert.equal(cache.noPicture('/m/untagged.mp3', stat), true);
  assert.equal(cache.get('/m/untagged.mp3', stat), null, 'its tags are still read');
  fire();
  const again = createTagCache({ fs, path, file });
  assert.equal(again.noPicture('/m/untagged.mp3', stat), true, 'read back at the next start');
  assert.equal(again.noPicture('/m/plain.mp3', stat), true);
  assert.equal(again.get('/m/untagged.mp3', stat), null);
});

test('1.5.3: read-cover parses a song with no picture of its own once, until it changes; a cover image beside it is still found', async () => {
  const music = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-covers-')));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-covers-data-'));
  // main.cjs with readTags counted (and failing for one file, as a read error would).
  const reader = require('../src/tag-reader.cjs');
  const original = reader.readTags;
  const parsed = [];
  reader.readTags = async (file, options) => {
    parsed.push(path.basename(file));
    if (path.basename(file) === 'flaky.mp3') throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO', syscall: 'read' });
    return original(file, options);
  };
  const handlers = {};
  try {
    delete require.cache[require.resolve('../main.cjs')];
    require('../main.cjs')({ handle: (name, fn) => { handlers[name] = fn; }, registerResourceProvider: () => {}, app: { getPath: () => userData } });
  } finally { reader.readTags = original; }
  handlers['adopt-folders'](null, [music]);
  const song = name => path.join(music, name);
  // No APIC; an APIC with no picture after its description; a picture of its own.
  fs.writeFileSync(song('plain.mp3'), Buffer.concat([id3(3, [id3Frame(3, 'TIT2', text(0, 'Plain'))]), audio]));
  const empty = Buffer.concat([Buffer.from([0]), Buffer.from('image/jpeg\0', 'latin1'), Buffer.from([3]), Buffer.from('cover\0', 'latin1')]);
  fs.writeFileSync(song('broken.mp3'), Buffer.concat([id3(3, [id3Frame(3, 'TIT2', text(0, 'Broken')), id3Frame(3, 'APIC', empty)]), audio]));
  fs.writeFileSync(song('own.mp3'), Buffer.concat([id3(3, [id3Frame(3, 'APIC', apic)]), audio]));
  fs.writeFileSync(song('flaky.mp3'), audio);

  assert.equal(await handlers['read-cover'](null, song('broken.mp3')), null);
  assert.equal(await handlers['read-cover'](null, song('broken.mp3')), null);
  assert.equal(await handlers['read-cover'](null, song('plain.mp3')), null);
  assert.equal(await handlers['read-cover'](null, song('plain.mp3')), null);
  assert.deepEqual(parsed, ['broken.mp3', 'plain.mp3'], 'each parsed once');
  // Its tags read by a scan say it has none: not parsed for its picture at all.
  fs.writeFileSync(song('other.mp3'), Buffer.concat([id3(3, [id3Frame(3, 'TIT2', text(0, 'Other'))]), audio]));
  assert.deepEqual((await handlers['read-tags'](null, [song('other.mp3')]))[0], { tags: { title: 'Other' }, hasPicture: false });
  assert.equal(await handlers['read-cover'](null, song('other.mp3')), null);
  assert.deepEqual(parsed, ['broken.mp3', 'plain.mp3', 'other.mp3'], 'the scan\'s own read only');
  // A song with a picture: read each time, as before.
  assert.deepEqual([...(await handlers['read-cover'](null, song('own.mp3'))).data], [...JPEG]);
  assert.deepEqual([...(await handlers['read-cover'](null, song('own.mp3'))).data], [...JPEG]);
  // A file that couldn't be read is asked again.
  assert.equal(await handlers['read-cover'](null, song('flaky.mp3')), null);
  assert.equal(await handlers['read-cover'](null, song('flaky.mp3')), null);
  assert.deepEqual(parsed.slice(3), ['own.mp3', 'own.mp3', 'flaky.mp3', 'flaky.mp3']);
  // A cover image added beside it: found, without parsing the song.
  parsed.length = 0;
  fs.writeFileSync(path.join(music, 'cover.jpg'), JPEG);
  const beside = await handlers['read-cover'](null, song('plain.mp3'));
  assert.deepEqual([beside.format, [...beside.data]], ['image/jpeg', [...JPEG]]);
  assert.deepEqual(parsed, []);
  // The song changed (a picture added): parsed again, its picture found.
  fs.rmSync(path.join(music, 'cover.jpg'));
  fs.writeFileSync(song('plain.mp3'), Buffer.concat([id3(3, [id3Frame(3, 'TIT2', text(0, 'Plain')), id3Frame(3, 'APIC', apic)]), audio]));
  assert.deepEqual([...(await handlers['read-cover'](null, song('plain.mp3'))).data], [...JPEG]);
  assert.deepEqual(parsed, ['plain.mp3']);
  await assert.rejects(async () => handlers['read-cover'](null, path.join(os.tmpdir(), 'x.mp3')), /not in your music library/);
});

// decodeText as it was: split on NUL, the first part with anything but space.
const decodeTextBefore = text => text.split('\u0000').find(part => part.trim()) ?? '';

test('decodeText: the same first value as splitting on NUL, for every mix of NULs, spaces and text', () => {
  const pieces = ['\u0000', ' ', '\t', '\n', '\u00a0', '\u3000', 'a', 'Bé', '\ufeff'];
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  for (let i = 0; i < 5000; i++) {
    const length = next() % 12;
    let text = '';
    for (let j = 0; j < length; j++) text += pieces[next() % pieces.length];
    assert.equal(decodeText(3, Buffer.from(text, 'utf8')), decodeTextBefore(Buffer.from(text, 'utf8').toString('utf8')), JSON.stringify(text));
  }
  assert.equal(decodeText(0, Buffer.from('\u0000\u0000  \u0000Title\u0000Other', 'latin1')), 'Title');
  assert.equal(decodeText(0, Buffer.from('\u0000 \u0000', 'latin1')), '');
});

test('decodeText: a 63 MB frame of NULs is read at once, not split into millions of strings', () => {
  const frame = Buffer.alloc(63 * 1024 * 1024);
  const started = Date.now();
  assert.equal(decodeText(0, frame), '');
  frame.write('Found', frame.length - 6, 'latin1');
  assert.equal(decodeText(0, frame), 'Found');
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
});
