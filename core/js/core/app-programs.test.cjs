'use strict';
// app-programs.cjs: ~/Applications' AppImages and jars as desktop entries, so the launcher finds them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const A = require('./app-programs.cjs');
const X = require('./files-sandbox.cjs');
const { createAppCatalog, parseDesktopEntry } = require('./desktop-entries.cjs');

const has = command => spawnSync('sh', ['-c', `command -v ${command}`]).status === 0;
const real = X.sandboxSupported() && ['bwrap', 'prlimit', 'ffmpeg', 'mksquashfs', 'unsquashfs', 'bsdtar'].every(has);

test('an Exec line that keeps a path whole, whatever is in its name', () => {
  const file = '/home/me/Applications/My "Odd" $App`%\\.AppImage';
  const entry = parseDesktopEntry(A.desktopEntry({ file, kind: 'appimage', name: 'Odd\nName=Evil', stamp: '1-2' }));
  assert.equal(entry.Name, 'Odd Name=Evil', 'a name never starts a line of its own');
  // Unescaped as a string (\\ → \), the argument quoted with " ` $ \ escaped, % doubled.
  assert.equal(entry.Exec.replace(/\\\\/g, '\\'), '"/home/me/Applications/My \\"Odd\\" \\$App\\`%%\\\\.AppImage"');
  const jar = parseDesktopEntry(A.desktopEntry({ file: '/a/thing-1.2.jar', kind: 'jar', name: null, stamp: '1-2' }));
  assert.equal(jar.Name, 'thing');
  assert.equal(jar.Exec, 'java -jar "/a/thing-1.2.jar"');
  assert.equal(jar.TryExec, 'java');
  assert.equal(A.fallbackName('SKlauncher-3.2.18.jar'), 'SKlauncher');
});

test('through the real sandbox: entries written, found by the launcher, kept while unchanged, removed with the program', { skip: !real && 'bwrap, ffmpeg, squashfs-tools or bsdtar missing', timeout: 60000 }, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-app-programs-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const apps = path.join(home, 'Applications'), work = path.join(home, 'work'), dataHome = path.join(home, '.local', 'share');
  fs.mkdirSync(path.join(work, 'root', 'usr'), { recursive: true });
  fs.mkdirSync(apps);
  const icon = path.join(work, 'icon.png');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=48x48', '-frames:v', '1', icon]).status, 0);
  fs.copyFileSync(icon, path.join(work, 'root', 'usr', 'app.png'));
  fs.symlinkSync('usr/app.png', path.join(work, 'root', '.DirIcon'));
  fs.writeFileSync(path.join(work, 'root', 'app.desktop'), '[Desktop Entry]\nName=Test App\nX-AppImage-Version=1.0\n');
  assert.equal(spawnSync('mksquashfs', [path.join(work, 'root'), path.join(work, 'image'), '-quiet', '-noappend', '-all-root']).status, 0);
  const head = Buffer.alloc(4096);
  head.writeUInt32BE(0x7f454c46, 0); head[4] = 2; head[5] = 1; head[8] = 0x41; head[9] = 0x49; head[10] = 2;
  head.writeBigUInt64LE(BigInt(4096 - 128), 0x28); head.writeUInt16LE(64, 0x3a); head.writeUInt16LE(2, 0x3c);
  const appImage = path.join(apps, 'Test.AppImage');
  fs.writeFileSync(appImage, Buffer.concat([head, fs.readFileSync(path.join(work, 'image'))]), { mode: 0o755 });
  fs.writeFileSync(path.join(apps, 'NotExecutable.AppImage'), fs.readFileSync(appImage), { mode: 0o644 });
  fs.writeFileSync(path.join(apps, 'notes.txt'), 'x');
  // Someone else's entry beside them: never touched.
  fs.mkdirSync(path.join(dataHome, 'applications'), { recursive: true });
  fs.writeFileSync(path.join(dataHome, 'applications', 'someone.desktop'), '[Desktop Entry]\nType=Application\nName=Someone\nExec=true\n');

  const entries = A.createProgramEntries({ home, dataHome, sandbox: X.createSandbox({ spawn }), fsp });
  assert.deepEqual(await entries.sync(), { written: 1, removed: 0, kept: 0, yours: 0 }, 'an executable AppImage only');
  const catalog = createAppCatalog({ env: { XDG_DATA_HOME: dataHome, XDG_DATA_DIRS: path.join(home, 'none'), PATH: '/usr/bin' }, desktops: [] });
  const found = catalog.list().find(app => app.name === 'Test App');
  assert.ok(found, 'the launcher finds it by its own name');
  assert.match(found.icon || '', /^data:image\/png;base64,/, 'with its own icon');
  assert.deepEqual(await entries.sync(), { written: 0, removed: 0, kept: 1, yours: 0 }, 'unchanged: not read again');

  fs.rmSync(appImage);
  assert.deepEqual(await entries.sync(), { written: 0, removed: 1, kept: 0, yours: 0 });
  assert.deepEqual(fs.readdirSync(path.join(dataHome, 'applications')), ['someone.desktop'], 'its entry gone, another\'s kept');
  assert.deepEqual(fs.readdirSync(path.join(dataHome, 'atmos', 'program-icons')), [], 'and its icon');

  // One you made an entry for yourself (its Exec names it): yours is the app, none of Atmos's beside it.
  fs.writeFileSync(path.join(apps, 'Mine.AppImage'), fs.readFileSync(path.join(apps, 'NotExecutable.AppImage')), { mode: 0o755 });
  fs.writeFileSync(path.join(dataHome, 'applications', 'mine.desktop'), `[Desktop Entry]\nType=Application\nName=Mine\nExec=${path.join(apps, 'Mine.AppImage')} %U\n`);
  assert.deepEqual(await entries.sync(), { written: 0, removed: 0, kept: 0, yours: 1 });
});
