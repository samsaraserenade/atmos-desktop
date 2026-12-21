'use strict';
// files-programs.cjs: an AppImage's or a jar's own icon, name and version, read in the sandbox, never run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const P = require('./files-programs.cjs');
const T = require('./files-thumbs.cjs');
const X = require('./files-sandbox.cjs');

const has = command => spawnSync('sh', ['-c', `command -v ${command}`]).status === 0;
const real = X.sandboxSupported() && has('bwrap') && has('prlimit') && has('ffmpeg');

/** An ELF64 header that says "AI" 2 with its section headers ending at `end` (where the squashfs goes). */
function runtime(end) {
  const head = Buffer.alloc(end);
  head.writeUInt32BE(0x7f454c46, 0); head[4] = 2; head[5] = 1; head[6] = 1;
  head[8] = 0x41; head[9] = 0x49; head[10] = 2;
  head.writeBigUInt64LE(BigInt(end - 64 * 2), 0x28); // e_shoff
  head.writeUInt16LE(64, 0x3a); head.writeUInt16LE(2, 0x3c); // two 64-byte section headers
  return head;
}

test('an AppImage is known by its header, and where its image starts', () => {
  assert.equal(P.appImageOffset(runtime(4096).subarray(0, 64)), 4096);
  const elf = runtime(4096).subarray(0, 64);
  elf[10] = 1;
  assert.equal(P.appImageOffset(elf), null, 'type 1 (or any other ELF): not read');
  assert.equal(P.appImageOffset(Buffer.from('PK\x03\x04')), null);
});

test('what is read inside: listings, a .desktop, a manifest; links followed inside only; the icon chosen', () => {
  const listed = P.parseListing('appimage', [
    'lrwxrwxrwx root/root                62 2026-10-21 17:00 squashfs-root/.DirIcon -> usr/share/icons/hicolor/1024x1024/apps/ledger.png',
    '-rw-r--r-- root/root               295 2026-10-21 17:00 squashfs-root/ledger.desktop',
    'drwxr-xr-x root/root                40 2026-10-21 17:00 squashfs-root/usr',
  ].join('\n'));
  assert.deepEqual(listed.map(item => [item.name, item.link]), [['.DirIcon', 'usr/share/icons/hicolor/1024x1024/apps/ledger.png'], ['ledger.desktop', null], ['usr', null]]);
  assert.equal(P.chooseIcon('appimage', listed), 'usr/share/icons/hicolor/1024x1024/apps/ledger.png');
  assert.equal(P.follow([{ name: '.DirIcon', link: '../../etc/passwd' }], '.DirIcon'), null, 'never out of the image');
  assert.equal(P.follow([{ name: 'a', link: 'b' }, { name: 'b', link: 'a' }], 'a'), null, 'a loop ends');
  assert.equal(P.chooseIcon('appimage', [{ name: 'osu.png', link: null, file: true }], { icon: 'osu' }), 'osu.png', 'no .DirIcon: the Icon= picture');

  assert.deepEqual(P.parseDesktop('[Desktop Action x]\nName=Not this\n[Desktop Entry]\nName=osu!\nName[de]=nope\nIcon=osu\nX-AppImage-Version=2026.1005.0-lazer\n'),
    { name: 'osu!', icon: 'osu', version: '2026.1005.0-lazer' });
  assert.equal(P.parseDesktop('[Desktop Entry]\nName=Evil‮name\n').name, 'Evilname', 'direction overrides cleaned out');
  assert.deepEqual(P.parseManifest('Manifest-Version: 1.0\r\nImplementation-Title: Sky\r\n launcher\r\nImplementation-Version: 3.2.18\r\n'), { name: 'Skylauncher', version: '3.2.18' });

  const jar = P.parseListing('jar', [
    '-rw-rw-r--  0 0      0     900 Oct 16  2025 favicon.png',
    '-rw-rw-r--  0 0      0    4086 Oct 16  2025 logo.png',
    '-rw-rw-r--  0 0      0   99999 Oct 16  2025 assets/big.png',
  ].join('\n'));
  assert.equal(P.chooseIcon('jar', jar), 'logo.png', 'an icon or logo at its top level before a favicon');
});

test('through the real sandbox: an AppImage and a jar give their icon, name and version; the thumbnail keeps them', { skip: !(real && has('mksquashfs') && has('unsquashfs') && has('bsdtar')) && 'bwrap, ffmpeg, squashfs-tools or bsdtar missing', timeout: 60000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-programs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // A picture, made by ffmpeg (red, 64×64).
  const icon = path.join(dir, 'icon.png');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1', icon]).status, 0);
  // An AppImage: a runtime header, then a squashfs with a .desktop and .DirIcon → a picture.
  const root = path.join(dir, 'root');
  fs.mkdirSync(path.join(root, 'usr/share/icons'), { recursive: true });
  fs.copyFileSync(icon, path.join(root, 'usr/share/icons/app.png'));
  fs.symlinkSync('usr/share/icons/app.png', path.join(root, '.DirIcon'));
  fs.writeFileSync(path.join(root, 'app.desktop'), '[Desktop Entry]\nName=Test App\nIcon=app\nX-AppImage-Version=1.2.3\n');
  // A script that must never run.
  fs.writeFileSync(path.join(root, 'AppRun'), `#!/bin/sh\ntouch ${path.join(dir, 'RAN')}\n`, { mode: 0o755 });
  const image = path.join(dir, 'image.sqfs');
  assert.equal(spawnSync('mksquashfs', [root, image, '-quiet', '-noappend', '-all-root']).status, 0);
  const appImage = path.join(dir, 'Test.AppImage');
  fs.writeFileSync(appImage, Buffer.concat([runtime(4096), fs.readFileSync(image)]), { mode: 0o755 });
  // A jar: a manifest and a logo.
  const jarRoot = path.join(dir, 'jar');
  fs.mkdirSync(path.join(jarRoot, 'META-INF'), { recursive: true });
  fs.writeFileSync(path.join(jarRoot, 'META-INF/MANIFEST.MF'), 'Manifest-Version: 1.0\nImplementation-Title: Jar Thing\nImplementation-Version: 9.9\n');
  fs.copyFileSync(icon, path.join(jarRoot, 'logo.png'));
  const jar = path.join(dir, 'thing-9.9.jar');
  assert.equal(spawnSync('bsdtar', ['--format', 'zip', '-cf', jar, '-C', jarRoot, 'META-INF', 'logo.png']).status, 0);

  const cache = T.createThumbCache({ fsp, cacheHome: path.join(dir, 'cache') });
  const sandbox = X.createSandbox({ spawn });
  const done = new Map();
  const thumbnailer = T.createThumbnailer({ cache, sandbox, fsp, onDone: (_owner, _tab, name, made) => done.set(name, made) });
  const items = [appImage, jar].map(file => ({ name: path.basename(file), real: file, stat: fs.statSync(file) }));
  thumbnailer.want('o', 't', items);
  for (let i = 0; i < 200 && done.size < 2; i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(done.get('Test.AppImage')?.program, { name: 'Test App', version: '1.2.3' });
  assert.deepEqual(done.get('thing-9.9.jar')?.program, { name: 'Jar Thing', version: '9.9' });
  assert.equal(done.get('Test.AppImage').width, 64);
  assert.equal(fs.existsSync(path.join(dir, 'RAN')), false, 'nothing inside ran');
  // Asked again: from the cache, name and all.
  const found = await cache.lookup(T.thumbMeta(appImage, fs.statSync(appImage)));
  assert.equal(found.state, 'hit');
  assert.deepEqual(found.program, { name: 'Test App', version: '1.2.3' });
});
