'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const M = require('./files-media.cjs');

const a = { key: 1 }, b = { key: 2 };
function clock() { let at = 1000; return { now: () => at, add: ms => { at += ms; } }; }

test('only images and videos are viewed, and audio played (the player\'s)', () => {
  assert.equal(M.viewKind('image/png'), 'image');
  assert.equal(M.viewKind('image/svg+xml'), 'image');
  assert.equal(M.viewKind('video/x-matroska'), 'video');
  assert.equal(M.viewKind('audio/flac'), 'audio');
  for (const type of ['text/plain', 'application/x-desktop', 'audio/', 'image/', 'image/png; x', null]) assert.equal(M.viewKind(type), null, String(type));
});

test('byte ranges: one range, clamped to the file; a suffix; what can\'t be met said so', () => {
  assert.equal(M.parseRange(null, 100), null);
  assert.deepEqual(M.parseRange('bytes=0-', 100), { start: 0, end: 99 });
  assert.deepEqual(M.parseRange('bytes=10-19', 100), { start: 10, end: 19 });
  assert.deepEqual(M.parseRange('bytes=90-500', 100), { start: 90, end: 99 });
  assert.deepEqual(M.parseRange('bytes=-30', 100), { start: 70, end: 99 });
  for (const bad of ['bytes=100-', 'bytes=50-10', 'bytes=-', 'bytes=0-1,5-6', 'items=0-1', 'bytes=-0']) assert.equal(M.parseRange(bad, 100), 'unsatisfiable', bad);
});

test('tokens: made only for media, each its window\'s, alive while read or kept, gone when let go', () => {
  const time = clock();
  const tokens = M.createMediaTokens({ now: time.now, idleMs: 1000, max: 3 });
  assert.throws(() => tokens.mint(a, { real: '/x.txt', type: 'text/plain' }), { code: 'ENOTMEDIA' });
  const { token, kind } = tokens.mint(a, { real: '/p.jpg', type: 'image/jpeg' });
  assert.equal(kind, 'image');
  assert.match(token, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(tokens.use(token).real, '/p.jpg');
  assert.equal(tokens.use('A'.repeat(32)), null);
  assert.equal(tokens.use('../../etc/passwd'), null);
  // Read now and then, it lives on past its idle time (a long film).
  for (let n = 0; n < 5; n++) { time.add(900); assert.ok(tokens.use(token)); }
  // Kept by its own window while shown (a paused film); another window can't keep it.
  time.add(900); tokens.keep(a, [token]); time.add(900);
  assert.ok(tokens.use(token));
  time.add(900); tokens.keep(b, [token]); time.add(200);
  assert.equal(tokens.use(token), null, 'b kept nothing of a\'s');
  const kept = tokens.mint(a, { real: '/v.mp4', type: 'video/mp4' });
  tokens.mint(b, { real: '/b.png', type: 'image/png' });
  // The viewer's let go, the song playing kept; then the window's: all of them.
  const song = tokens.mint(a, { real: '/s.mp3', type: 'audio/mpeg' });
  tokens.release(a, undefined, [song.token]);
  assert.equal(tokens.use(kept.token), null);
  assert.equal(tokens.use(song.token).real, '/s.mp3');
  tokens.release(a);
  assert.equal(tokens.use(song.token), null);
  assert.equal(tokens.size(), 1, 'b\'s stays');
});

test('a window holds at most `max` tokens: its oldest go first', () => {
  const time = clock();
  const tokens = M.createMediaTokens({ now: time.now, max: 3 });
  const made = [];
  for (let n = 0; n < 5; n++) { time.add(10); made.push(tokens.mint(a, { real: `/${n}.png`, type: 'image/png' }).token); }
  assert.deepEqual(made.map(token => !!tokens.use(token)), [false, false, true, true, true]);
});

function fakeFile(content) {
  const closed = { value: false };
  return { closed, open: async () => ({
    size: content.length,
    stream: (start, end) => Readable.from([Buffer.from(content.slice(start, end + 1))]),
    close: () => { closed.value = true; },
  }) };
}
const read = async stream => { let out = ''; for await (const chunk of stream) out += chunk; return out; };

test('serving: by token only, ranges for video, never cached, its type as read', async () => {
  const tokens = M.createMediaTokens();
  const { token } = tokens.mint(a, { real: '/film.mp4', type: 'video/mp4' });
  const file = fakeFile('0123456789');
  const whole = await M.serveMedia(new Request(`atmos-files://media/${token}`), tokens, file.open);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers['Content-Type'], 'video/mp4');
  assert.equal(whole.headers['Cache-Control'], 'no-store');
  assert.equal(whole.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(await read(whole.stream), '0123456789');
  const part = await M.serveMedia(new Request(`atmos-files://media/${token}`, { headers: { range: 'bytes=2-5' } }), tokens, file.open);
  assert.deepEqual([part.status, part.headers['Content-Range'], part.headers['Content-Length']], [206, 'bytes 2-5/10', '4']);
  assert.equal(await read(part.stream), '2345');
  const beyond = await M.serveMedia(new Request(`atmos-files://media/${token}`, { headers: { range: 'bytes=50-' } }), tokens, file.open);
  assert.deepEqual([beyond.status, beyond.headers['Content-Range'], beyond.stream], [416, 'bytes */10', undefined]);
  for (const url of [`atmos-files://media/${'B'.repeat(32)}`, `atmos-files://other/${token}`, 'atmos-files://media/', `atmos-files://media/${token}/../x`]) {
    assert.equal((await M.serveMedia(new Request(url), tokens, file.open)).status, 404, url);
  }
  const gone = await M.serveMedia(new Request(`atmos-files://media/${token}`), tokens, async () => { throw Object.assign(new Error('x'), { code: 'ELOOP' }); });
  assert.equal(gone.status, 404, 'a link put in its place since (O_NOFOLLOW): not served');
});

test('what a file is, by its first bytes (never its name)', () => {
  const bytes = (...values) => Buffer.from(values);
  const text = value => Buffer.from(value);
  assert.deepEqual(M.sniff(Buffer.concat([bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), Buffer.alloc(8)])), { type: 'image/png', kind: 'image' });
  assert.deepEqual(M.sniff(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0)), { type: 'image/jpeg', kind: 'image' });
  assert.deepEqual(M.sniff(text('GIF89a......')), { type: 'image/gif', kind: 'image' });
  assert.deepEqual(M.sniff(text('RIFF\0\0\0\0WEBPVP8 ')), { type: 'image/webp', kind: 'image' });
  assert.deepEqual(M.sniff(text('\0\0\0\x20ftypisom\0\0\0\0')), { type: 'video/mp4', kind: 'video' });
  assert.deepEqual(M.sniff(text('\0\0\0\x14ftypqt  \0\0\0\0')), { type: 'video/quicktime', kind: 'video' });
  assert.deepEqual(M.sniff(text('\0\0\0\x1cftypavif\0\0\0\0')), { type: 'image/avif', kind: 'image' });
  assert.deepEqual(M.sniff(Buffer.concat([bytes(0x1a, 0x45, 0xdf, 0xa3), text('....webm')])), { type: 'video/webm', kind: 'video' });
  assert.deepEqual(M.sniff(Buffer.concat([bytes(0x1a, 0x45, 0xdf, 0xa3), text('....matroska')])), { type: 'video/x-matroska', kind: 'video' });
  assert.deepEqual(M.sniff(text('<?xml version="1.0"?>\n<!-- made by hand -->\n<svg xmlns="http://www.w3.org/2000/svg"/>')), { type: 'image/svg+xml', kind: 'image' });
  for (const other of [text('just text, named as a picture'), text('\x7fELF\x02\x01\x01'), text('[Desktop Entry]\nExec=x'), text('#!/bin/sh\n'), text('<html><svg></svg></html>'), text('\0\0\0\x18ftypM4A \0\0'), text('ab')]) {
    assert.equal(M.sniff(other), null, JSON.stringify(other.toString('latin1').slice(0, 20)));
  }
});

test('minting stays quick with thousands of tokens: no sort of them all each time', () => {
  const tokens = M.createMediaTokens({ max: 4096 });
  const started = process.hrtime.bigint();
  for (let n = 0; n < 20000; n++) tokens.mint(a, { real: `/${n}.png`, type: 'image/png', group: 't' });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(tokens.size(), 4096, 'the oldest went');
  assert.ok(ms < 2000, `20,000 mints took ${ms.toFixed(0)} ms`);
  tokens.release(a, 't');
  assert.equal(tokens.size(), 0);
});
