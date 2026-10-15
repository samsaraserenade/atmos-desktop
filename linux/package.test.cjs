'use strict';
// The atmos-desktop package (PKGBUILD): its version is Atmos's, it carries
// every file of the session where the session looks for it, and nothing of
// the session still points at /usr/local, where install.sh put it before
// the package. With makepkg and fakeroot here (base-devel), it's built from
// this checkout, as install.sh builds it, and its contents checked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HERE = __dirname;
const ROOT = path.dirname(HERE);
const PKGBUILD = fs.readFileSync(path.join(HERE, 'PKGBUILD'), 'utf8');

test('never stripped: strip cuts an AppImage down to its runtime (125 MB to 188 KB)', () => {
  assert.match(PKGBUILD, /^options=\([^)]*'!strip'[^)]*\)$/m);
});

test('its version is Atmos\'s (package.json): raised together', () => {
  assert.equal(/^pkgver=(.+)$/m.exec(PKGBUILD)[1], require('../package.json').version);
});

test('the session\'s files point at the package\'s places, never /usr/local', () => {
  const files = ['hyprland.lua', 'sway.conf', 'atmos.desktop', 'atmos-sway.desktop', 'org.freedesktop.impl.portal.desktop.atmos.service',
    'atmos-session', 'atmos-run', 'atmos-lock', 'atmos-control', 'atmos-setup', 'atmos-bars.hook', 'atmos-desktop.install', 'atmos-bars/build.sh']
    .map(name => path.join(HERE, name))
    .concat(['hypr.cjs', 'power.cjs'].map(name => path.join(ROOT, 'core', 'js', 'core', name)));
  for (const file of files) {
    // The system's folders, searched in order (find_bin), may name /usr/local/bin; nothing else.
    const text = fs.readFileSync(file, 'utf8').replace(/^SYSTEM_BIN=\(.*\)$/m, '');
    assert.doesNotMatch(text, /\/usr\/local\//, path.relative(ROOT, file));
  }
  assert.match(fs.readFileSync(path.join(HERE, 'atmos.desktop'), 'utf8'), /^Exec=\/usr\/bin\/atmos-session$/m);
  assert.match(fs.readFileSync(path.join(HERE, 'hyprland.lua'), 'utf8'), /atmosBars = \{ path = "\/var\/lib\/atmos\/atmos-bars\.so"/, 'the bars where the package builds them');
});

const makepkg = ['makepkg', 'fakeroot', 'bsdtar'].every(name => spawnSync('which', [name]).status === 0);
test('built from this checkout as install.sh builds it: every file in its place, the programs executable, no Atmos carried', { skip: !makepkg && 'makepkg, fakeroot or bsdtar missing (base-devel)' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-package-'));
  try {
    for (const name of ['PKGBUILD', 'atmos-desktop.install']) fs.copyFileSync(path.join(HERE, name), path.join(dir, name));
    const built = spawnSync('makepkg', ['--force', '--nodeps', '--noconfirm'], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: dir, ATMOS_SOURCE_DIR: ROOT, PKGDEST: dir, SRCDEST: dir, BUILDDIR: path.join(dir, 'build') },
    });
    assert.equal(built.status, 0, built.stderr + built.stdout);
    const pkg = fs.readdirSync(dir).find(name => /^atmos-desktop-.+\.pkg\.tar\./.test(name));
    const listed = spawnSync('bsdtar', ['-tvf', path.join(dir, pkg)], { encoding: 'utf8' }).stdout.trim().split('\n');
    const modes = Object.fromEntries(listed.map(line => { const parts = line.trim().split(/\s+/); return [parts.at(-1), parts[0]]; }));
    for (const name of ['atmos-session', 'atmos-run', 'atmos-lock', 'atmos-control', 'atmos-portal', 'atmos-setup']) {
      assert.equal(modes[`usr/bin/${name}`], '-rwxr-xr-x', name);
    }
    for (const file of ['usr/share/atmos/hyprland.lua', 'usr/share/atmos/hyprlock.conf', 'usr/share/atmos/sway.conf', 'usr/share/atmos/README',
      'usr/share/wayland-sessions/atmos.desktop', 'usr/share/wayland-sessions/atmos-sway.desktop',
      'usr/share/xdg-desktop-portal/portals/atmos.portal', 'usr/share/dbus-1/services/org.freedesktop.impl.portal.desktop.atmos.service',
      'usr/share/libalpm/hooks/atmos-bars.hook', 'usr/share/licenses/atmos-desktop/LICENSE', '.INSTALL']) {
      assert.equal(modes[file], '-rw-r--r--', file);
    }
    assert.equal(modes['usr/share/atmos/atmos-bars/build.sh'], '-rwxr-xr-x');
    for (const name of fs.readdirSync(path.join(HERE, 'atmos-bars', 'src'))) assert.ok(modes[`usr/share/atmos/atmos-bars/src/${name}`], name);
    assert.ok(!Object.keys(modes).some(name => /AppImage|^usr\/local|atmos-bars\.so/.test(name)), 'no Atmos, nothing in /usr/local, no plugin built at packaging');
    const info = spawnSync('bsdtar', ['-xOf', path.join(dir, pkg), '.PKGINFO'], { encoding: 'utf8' }).stdout;
    for (const dep of ['hyprland', 'greetd', 'gnome-keyring', 'python-gobject', 'gcc']) assert.match(info, new RegExp(`^depend = ${dep}$`, 'm'), dep);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the package a release carries (ATMOS_APPIMAGE, scripts/build-package.sh): the AppImage in it, for the first login to copy', { skip: !makepkg && 'makepkg, fakeroot or bsdtar missing (base-devel)' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-package-'));
  try {
    for (const name of ['PKGBUILD', 'atmos-desktop.install']) fs.copyFileSync(path.join(HERE, name), path.join(dir, name));
    const appimage = path.join(dir, 'Atmos-test.AppImage');
    fs.writeFileSync(appimage, '#!/bin/sh\nexit 0\n');
    const built = spawnSync('makepkg', ['--force', '--nodeps', '--noconfirm'], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: dir, ATMOS_SOURCE_DIR: ROOT, ATMOS_APPIMAGE: appimage, PKGDEST: dir, SRCDEST: dir, BUILDDIR: path.join(dir, 'build') },
    });
    assert.equal(built.status, 0, built.stderr + built.stdout);
    const pkg = fs.readdirSync(dir).find(name => /^atmos-desktop-.+\.pkg\.tar\./.test(name));
    const listed = spawnSync('bsdtar', ['-tvf', path.join(dir, pkg)], { encoding: 'utf8' }).stdout;
    assert.match(listed, /^-rwxr-xr-x .* usr\/lib\/atmos\/Atmos\.AppImage$/m, 'carried, executable, where atmos-run looks (ATMOS_APPIMAGE_SEED)');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
