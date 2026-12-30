'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWallpaperSource, imageTypeOf, wallpaperKind, keptName } = require('./wallpaper-source.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

function setup() {
  const dir = tempDir(path.join(os.tmpdir(), 'atmos-wallpaper-source-'));
  const folder = path.join(dir, 'Wallpapers');
  fs.mkdirSync(folder);
  for (const name of ['a1.png', 'a2.gif', 'a10.jpg', 'notes.txt', '.hidden.png']) fs.writeFileSync(path.join(folder, name), name);
  fs.symlinkSync('/etc/passwd', path.join(folder, 'a3.png'));
  fs.mkdirSync(path.join(folder, 'a4.png'));
  return { dir, folder, source: createWallpaperSource({ file: path.join(dir, 'user', 'wallpaper-source.json') }) };
}

test('next: the folder\'s images in natural order, wrapping round, each remembered', async () => {
  const { folder, source } = setup();
  assert.equal(source.remember(path.join(folder, 'a1.png')), true);
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    const next = await source.next();
    seen.push(next.name);
    assert.equal(next.bytes.toString(), next.name, 'its own bytes');
  }
  assert.deepEqual(seen, ['a2.gif', 'a10.jpg', 'a1.png', 'a2.gif'], 'not a text file, a dot file, a link (to /etc/passwd) or a folder');
  assert.equal((await source.next()).type, 'image/jpeg');
  assert.equal(source.current(), path.join(folder, 'a10.jpg'), 'the one shown now is remembered');
});

test('only an absolute path to a regular image file is remembered; anything else, nothing', async () => {
  const { folder, source } = setup();
  for (const bad of ['a1.png', 'relative/a1.png', path.join(folder, 'notes.txt'), path.join(folder, 'a3.png'), path.join(folder, 'a4.png'),
    path.join(folder, 'missing.png'), `${folder}/a1.png\0.png`, 42, {}, ['x']]) {
    assert.equal(source.remember(bad), false, String(bad));
  }
  assert.deepEqual(await source.next(), { error: 'Choose a wallpaper from a folder first (rev/wallpaper choose).' });
});

test('a pasted or an extension\'s wallpaper forgets the folder', async () => {
  const { folder, source } = setup();
  source.remember(path.join(folder, 'a1.png'));
  source.remember(null);
  assert.equal(source.current(), null);
  assert.match((await source.next()).error, /Choose a wallpaper/);
});

test('a folder gone, or with no images left, says so', async () => {
  const { folder, source } = setup();
  source.remember(path.join(folder, 'a1.png'));
  for (const name of ['a1.png', 'a2.gif', 'a10.jpg']) fs.rmSync(path.join(folder, name));
  assert.match((await source.next()).error, /no images/);
  fs.rmSync(folder, { recursive: true });
  assert.match((await source.next()).error, /isn.t there/);
});

// Videos (MP4, WebM): remembered where they are, never read whole; served a byte range at a time.
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(200, 7)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(100, 3)]);

test('a video is remembered only if it is a regular MP4 or WebM file that begins as one', () => {
  const { folder, source } = setup();
  fs.writeFileSync(path.join(folder, 'clip.mp4'), MP4);
  fs.writeFileSync(path.join(folder, 'loop.webm'), WEBM);
  fs.writeFileSync(path.join(folder, 'fake.mp4'), Buffer.from('#!/bin/sh\necho not a video, padding padding'));
  fs.writeFileSync(path.join(folder, 'tiny.webm'), Buffer.from([0x1a, 0x45]));
  fs.writeFileSync(path.join(folder, 'movie.mkv'), WEBM);
  fs.symlinkSync(path.join(folder, 'clip.mp4'), path.join(folder, 'link.mp4'));
  assert.equal(source.remember(path.join(folder, 'clip.mp4')), true);
  assert.deepEqual(source.currentVideo(), { path: path.join(folder, 'clip.mp4'), name: 'clip.mp4', type: 'video/mp4', size: MP4.length });
  assert.equal(source.remember(path.join(folder, 'loop.webm')), true);
  assert.equal(source.currentVideo().type, 'video/webm');
  for (const name of ['fake.mp4', 'tiny.webm', 'movie.mkv', 'link.mp4']) assert.equal(source.remember(path.join(folder, name)), false, name);
  assert.equal(source.currentVideo().name, 'loop.webm', 'what was refused changed nothing');
  source.remember(path.join(folder, 'a1.png'));
  assert.equal(source.currentVideo(), null, 'an image now');
});

test('next goes through videos too: handed over by name, not as bytes', async () => {
  const { folder, source } = setup();
  fs.writeFileSync(path.join(folder, 'a5.mp4'), MP4);
  fs.writeFileSync(path.join(folder, 'a6.mp4'), Buffer.from('not a video at all, really not'));
  source.remember(path.join(folder, 'a2.gif'));
  const next = await source.next();
  assert.equal(source.current(), path.join(folder, 'a5.mp4'), 'remembered as the current one');
  assert.deepEqual(next, { name: 'a5.mp4', type: 'video/mp4', video: true }, 'no bytes: it plays from its place');
  assert.equal((await source.next()).name, 'a10.jpg', 'the broken one (a6.mp4) passed over');
});

test('the video served: only the one remembered, whole or a byte range; a bad range refused', () => {
  const { folder, source } = setup();
  assert.equal(source.openVideo().status, 404, 'none remembered');
  fs.writeFileSync(path.join(folder, 'clip.mp4'), MP4);
  source.remember(path.join(folder, 'clip.mp4'));
  const whole = source.openVideo();
  assert.equal(whole.status, 200);
  assert.deepEqual([whole.start, whole.end, whole.path], [0, MP4.length - 1, path.join(folder, 'clip.mp4')]);
  assert.equal(whole.headers['Content-Length'], String(MP4.length));
  assert.equal(whole.headers['Content-Type'], 'video/mp4');
  const part = source.openVideo('bytes=10-19');
  assert.deepEqual([part.status, part.start, part.end, part.headers['Content-Range'], part.headers['Content-Length']], [206, 10, 19, `bytes 10-19/${MP4.length}`, '10']);
  assert.deepEqual([source.openVideo('bytes=100-').end, source.openVideo('bytes=-8').start], [MP4.length - 1, MP4.length - 8]);
  for (const bad of ['bytes=999-', 'bytes=5-2', 'bytes=-', 'items=0-1', 'bytes=0-1,4-5']) assert.equal(source.openVideo(bad).status, 416, bad);
  source.remember(path.join(folder, 'a1.png'));
  assert.equal(source.openVideo().status, 404, 'an image now: nothing served');
});

test('what can be the wallpaper: an image Atmos draws by its first bytes, a video by its name and its marks', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const jpeg = Buffer.from('ffd8ffe000104a464946000101000001', 'hex');
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(4)]);
  const webm = Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.from('....webm....')]);
  assert.equal(imageTypeOf(png), 'image/png');
  assert.equal(imageTypeOf(jpeg), 'image/jpeg');
  assert.equal(imageTypeOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null, 'not SVG');
  assert.equal(imageTypeOf(Buffer.from([0, 0, 1, 0, 1, 0, 16, 16])), null, 'not an icon');
  assert.equal(imageTypeOf(mp4), null, 'a video isn\'t an image');
  assert.deepEqual(wallpaperKind('a.jpg', png), { kind: 'image', type: 'image/png' }, 'its bytes say which image');
  assert.deepEqual(wallpaperKind('a.mp4', mp4), { kind: 'video', type: 'video/mp4' });
  assert.deepEqual(wallpaperKind('a.webm', webm), { kind: 'video', type: 'video/webm' });
  assert.equal(wallpaperKind('a.mp4', png), null, 'a video\'s name, an image\'s bytes');
  assert.equal(wallpaperKind('a.png', mp4), null);
  assert.equal(wallpaperKind('a.txt', png), null, 'a name the wallpaper doesn\'t take');
  assert.equal(wallpaperKind('.a.png', png), null, 'a dot file');
  assert.equal(wallpaperKind('a.png', Buffer.from('text')), null);
});

test('a video Atmos made (a page\'s animation) is kept in its folder under a safe name, 0600 in a 0700 folder, and played from there', () => {
  const { dir, folder } = setup();
  const kept = path.join(dir, 'user', 'wallpaper-video');
  const source = createWallpaperSource({ file: path.join(dir, 'user', 'wallpaper-source.json'), keptFolder: kept });
  const video = source.keepVideo('dancing cat.webm', WEBM);
  assert.deepEqual(video, { path: path.join(kept, 'dancing cat.webm'), name: 'dancing cat.webm', type: 'video/webm', size: WEBM.length });
  assert.equal(fs.statSync(kept).mode & 0o777, 0o700);
  assert.equal(fs.statSync(video.path).mode & 0o777, 0o600);
  assert.equal(source.current(), null, 'kept, not remembered yet');
  assert.equal(source.remember(video.path), true);
  assert.equal(source.currentVideo().path, video.path);
  // Its name: no folders or control characters, not a dot file, a WebM's.
  assert.equal(keptName('../../.config/autostart/x.desktop'), '_.._.config_autostart_x.desktop.webm');
  assert.equal(keptName('.hidden'), 'hidden.webm');
  assert.equal(keptName('a\nb\0c.webm'), 'a_b_c.webm');
  assert.equal(keptName(''), 'web-wallpaper.webm');
  assert.equal(keptName('...'), 'web-wallpaper.webm');
  assert.equal(path.dirname(source.keepVideo('../../escape', WEBM).path), kept);
  // Not a WebM, or nowhere to keep it: nothing.
  assert.equal(source.keepVideo('broken.webm', Buffer.from('not a video at all, padding')), null);
  assert.equal(source.keepVideo('broken.webm', 'text'), null);
  assert.equal(createWallpaperSource({ file: path.join(dir, 'other.json') }).keepVideo('a.webm', WEBM), null);
  assert.deepEqual(fs.readdirSync(folder).filter(name => name.endsWith('.webm')), [], 'nothing written beside your files');
});

test('the kept videos go: the ones before once a new one shows, all of them once the wallpaper is anything else', () => {
  const { dir, folder } = setup();
  const kept = path.join(dir, 'user', 'wallpaper-video');
  const source = createWallpaperSource({ file: path.join(dir, 'user', 'wallpaper-source.json'), keptFolder: kept });
  source.remember(source.keepVideo('first.webm', WEBM).path);
  const second = source.keepVideo('second.webm', WEBM);
  assert.equal(source.remember(second.path), true);
  assert.deepEqual(fs.readdirSync(kept).sort(), ['first.webm', 'second.webm'], 'remembering a kept one deletes nothing: it isn\'t shown yet');
  source.pruneKept(second.path);
  assert.deepEqual(fs.readdirSync(kept), ['second.webm']);
  // A file of yours chosen: none is the wallpaper now.
  fs.writeFileSync(path.join(folder, 'clip.mp4'), MP4);
  source.remember(path.join(folder, 'clip.mp4'));
  assert.deepEqual(fs.readdirSync(kept), []);
  assert.ok(fs.existsSync(path.join(folder, 'clip.mp4')), 'yours stays');
  source.remember(source.keepVideo('third.webm', WEBM).path);
  source.remember(path.join(folder, 'a1.png'));
  assert.deepEqual(fs.readdirSync(kept), [], 'an image of yours');
  source.remember(source.keepVideo('fourth.webm', WEBM).path);
  source.remember(null);
  assert.deepEqual(fs.readdirSync(kept), [], 'a pasted image, a page\'s still one');
  fs.mkdirSync(path.join(kept, 'a folder'));
  source.pruneKept(null);
  assert.deepEqual(fs.readdirSync(kept), ['a folder'], 'files only');
});

test('a FIFO in a video\'s place is never waited on, and the video\'s check is kept a few seconds', { skip: process.platform !== 'linux' && 'mkfifo' }, async () => {
  const { folder, source } = setup();
  const clip = path.join(folder, 'clip.mp4');
  fs.writeFileSync(clip, MP4);
  assert.equal(source.remember(clip), true);
  assert.equal(source.openVideo().status, 200);
  fs.rmSync(clip);
  require('node:child_process').execFileSync('mkfifo', [clip]);
  assert.equal(source.openVideo().status, 200, 'the check kept (VIDEO_CHECK_MS)');
  const later = createWallpaperSource({ file: path.join(folder, '..', 'wallpaper-source.json') });
  const started = Date.now();
  assert.equal(later.currentVideo(), null, 'a FIFO: not a video, at once');
  assert.equal(later.remember(clip), false);
  assert.ok(Date.now() - started < 2000, 'never blocked opening it');
  fs.writeFileSync(path.join(folder, 'b.png'), 'b.png');
  later.remember(path.join(folder, 'b.png'));
  assert.ok((await later.next()).name, 'next passes the FIFO over');
});
