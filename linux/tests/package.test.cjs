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

const HERE = path.dirname(__dirname);
const ROOT = path.dirname(HERE);
const PKGBUILD = fs.readFileSync(path.join(HERE, 'PKGBUILD'), 'utf8');

test('never stripped: Electron\'s own files, as they were released', () => {
  assert.match(PKGBUILD, /^options=\([^)]*'!strip'[^)]*\)$/m);
});

test('its version is Atmos\'s (package.json): raised together', () => {
  assert.equal(/^pkgver=(.+)$/m.exec(PKGBUILD)[1], require('../../package.json').version);
});

test('the session\'s files point at the package\'s places, never /usr/local', () => {
  const files = ['hyprland.lua', 'system/hyprlock.conf', 'system/atmos-lock.pam', 'plymouth/atmos.plymouth', 'system/atmos.desktop', 'portal/org.freedesktop.impl.portal.desktop.atmos.service',
    'programs/atmos-session', 'programs/atmos-run', 'programs/atmos-lock', 'programs/atmos-control', 'programs/atmos-setup', 'programs/atmos-remove', 'programs/atmos-record', 'programs/atmos-record-label', 'programs/atmos-notifications', 'atmos-desktop.install']
    .map(name => path.join(HERE, name))
    .concat(['windows/hypr.cjs', 'computer/power.cjs'].map(name => path.join(ROOT, 'core', 'system', name)));
  for (const file of files) {
    // The system's folders, searched in order (find_bin), may name /usr/local/bin; nothing else.
    const text = fs.readFileSync(file, 'utf8').replace(/^SYSTEM_BIN=\(.*\)$/m, '');
    assert.doesNotMatch(text, /\/usr\/local\//, path.relative(ROOT, file));
  }
  assert.match(fs.readFileSync(path.join(HERE, 'system', 'atmos.desktop'), 'utf8'), /^Exec=\/usr\/bin\/atmos-session$/m, '"Atmos": the session, on Atmos\'s compositor');
  assert.ok(!fs.existsSync(path.join(HERE, 'atmos-sway.desktop')), 'no "Atmos (sway)" session');
  // The compositor where the package puts it, by the session and by Atmos (its hyprctl).
  assert.match(fs.readFileSync(path.join(HERE, 'programs', 'atmos-session'), 'utf8'), /^OWN=\$\{ATMOS_OWN_COMPOSITOR:-\/usr\/lib\/atmos\/compositor\}$/m);
  assert.equal(require('../../core/system/windows/hypr.cjs').OWN_HYPRCTL, '/usr/lib/atmos/compositor/bin/hyprctl');
  assert.match(fs.readFileSync(path.join(HERE, 'programs', 'atmos-run'), 'utf8'), /^hyprctl=\/usr\/lib\/atmos\/compositor\/bin\/hyprctl$/m);
});

test('no Hyprland from Arch, no plugin: what the compositor links to and runs, and nothing built at install', () => {
  const depends = /^depends=\(([\s\S]*?)^\)/m.exec(PKGBUILD)[1].replace(/#.*$/gm, '').split(/\s+/).filter(Boolean);
  assert.ok(!depends.includes('hyprland'), 'Arch\'s Hyprland: none');
  for (const dep of ['gcc', 'pkgconf']) assert.ok(!depends.includes(dep), `${dep}: nothing is built as it installs`);
  for (const dep of ['xorg-xwayland', 'hyprland-guiutils', 'libinput', 'lua', 'seatd', 're2', 'gpu-screen-recorder', 'gtk-layer-shell']) assert.ok(depends.includes(dep), dep);
  assert.doesNotMatch(PKGBUILD, /atmos-bars|atmos-own|libalpm/, 'no plugin, its hook or the old login entry');
  const install = fs.readFileSync(path.join(HERE, 'atmos-desktop.install'), 'utf8');
  assert.doesNotMatch(install, /build\.sh/, 'nothing built as it installs');
  assert.match(install, /post_upgrade\(\) \{\n  _old_bars/, 'an older package\'s plugin in /var/lib/atmos removed');
  for (const name of ['atmos-bars.so', 'atmos-bars.version', 'atmos-bars.source']) assert.ok(install.includes(`/var/lib/atmos/${name}`), name);
});

const makepkg = ['makepkg', 'fakeroot', 'bsdtar'].every(name => spawnSync('which', [name]).status === 0);
test('built from this checkout as install.sh builds it: every file in its place, the programs executable, no Atmos carried', { skip: !makepkg && 'makepkg, fakeroot or bsdtar missing (base-devel)' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-package-'));
  try {
    for (const name of ['PKGBUILD', 'atmos-desktop.install']) fs.copyFileSync(path.join(HERE, name), path.join(dir, name));
    const built = spawnSync('makepkg', ['--force', '--nodeps', '--noconfirm'], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: dir, ATMOS_SOURCE_DIR: ROOT, ATMOS_COMPOSITOR_PREFIX: 'none', PKGDEST: dir, SRCDEST: dir, BUILDDIR: path.join(dir, 'build') },
    });
    assert.equal(built.status, 0, built.stderr + built.stdout);
    const pkg = fs.readdirSync(dir).find(name => /^atmos-desktop-.+\.pkg\.tar\./.test(name));
    const listed = spawnSync('bsdtar', ['-tvf', path.join(dir, pkg)], { encoding: 'utf8' }).stdout.trim().split('\n');
    const modes = Object.fromEntries(listed.map(line => { const parts = line.trim().split(/\s+/); return [parts.at(-1), parts[0]]; }));
    for (const name of ['atmos-session', 'atmos-run', 'atmos-lock', 'atmos-control', 'atmos-portal', 'atmos-setup', 'atmos-remove', 'atmos-record']) {
      assert.equal(modes[`usr/bin/${name}`], '-rwxr-xr-x', name);
    }
    assert.equal(modes['usr/lib/atmos/atmos-record-label'], '-rwxr-xr-x', 'the recorder\'s label');
    assert.equal(modes['usr/lib/atmos/atmos-notifications'], '-rwxr-xr-x', 'other apps\' notifications');
    assert.equal(modes['usr/lib/atmos/install.sh'], '-rwxr-xr-x', 'the installer Update runs');
    assert.equal(modes['usr/lib/atmos/clean-packages'], '-rwxr-xr-x', 'Files\' clean-up of old packages');
    for (const file of ['usr/share/applications/atmos-viewer.desktop', 'usr/lib/atmos/xdg/mimeapps.list', 'usr/lib/atmos/xdg/kritarc', 'usr/lib/atmos/xdg/xdg-desktop-portal/hyprland-portals.conf', 'usr/share/atmos/hyprland.lua', 'usr/share/atmos/hyprlock.conf', 'usr/share/atmos/README',
      'usr/share/wayland-sessions/atmos.desktop',
      'usr/share/xdg-desktop-portal/portals/atmos.portal', 'usr/share/dbus-1/services/org.freedesktop.impl.portal.desktop.atmos.service',
      'usr/share/licenses/atmos-desktop/LICENSE', '.INSTALL',
      // The lock screen's PAM service and the boot splash (Plymouth's atmos theme, every picture render.sh makes).
      'etc/pam.d/atmos-lock',
      'usr/share/plymouth/themes/atmos/atmos.plymouth', 'usr/share/plymouth/themes/atmos/atmos.script',
      ...fs.readdirSync(path.join(HERE, 'plymouth')).filter(name => /^(mark|aura)-\d+\.png$|^(field|bullet)\.png$/.test(name)).map(name => `usr/share/plymouth/themes/atmos/${name}`)]) {
      assert.equal(modes[file], '-rw-r--r--', file);
    }
    assert.ok(!modes['usr/share/plymouth/themes/atmos/atmos-mark.png'], 'not the pictures\' source');
    assert.ok(!Object.keys(modes).some(name => /^usr\/lib\/atmos\/app|^usr\/local|atmos-bars|libalpm/.test(name)), 'no Atmos, nothing in /usr/local, no plugin or its hook');
    assert.ok(!Object.keys(modes).some(name => /^usr\/lib\/atmos\/compositor|atmos-own\.desktop/.test(name)), 'no compositor carried (none), and no login entry of its own');
    const info = spawnSync('bsdtar', ['-xOf', path.join(dir, pkg), '.PKGINFO'], { encoding: 'utf8' }).stdout;
    for (const dep of ['xorg-xwayland', 'hyprland-guiutils', 'greetd', 'gnome-keyring', 'python-gobject', 'plymouth']) assert.match(info, new RegExp(`^depend = ${dep}$`, 'm'), dep);
    assert.doesNotMatch(info, /^depend = hyprland$/m, 'no Hyprland from Arch');
    for (const dep of ['cmake', 'ninja', 'wayland-protocols', 'hwdata', 'pugixml']) assert.match(info, new RegExp(`^makedepend = ${dep}$`, 'm'), `${dep}: the compositor built in the package`);
    assert.match(info, /^backup = etc\/pam\.d\/atmos-lock$/m, 'the lock screen\'s PAM service kept as you change it');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Atmos itself (ATMOS_APP_DIR, what npm run build:linux made): carried once, in /usr/lib/atmos/app, root\'s to change and everyone\'s to read', { skip: !makepkg && 'makepkg, fakeroot or bsdtar missing (base-devel)' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-package-'));
  try {
    for (const name of ['PKGBUILD', 'atmos-desktop.install']) fs.copyFileSync(path.join(HERE, name), path.join(dir, name));
    // Built with a umask that keeps others out: the package opens it, or only root could start Atmos.
    const app = path.join(dir, 'linux-unpacked');
    fs.mkdirSync(path.join(app, 'resources', 'app'), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(app, 'atmos'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    fs.writeFileSync(path.join(app, 'resources', 'app', 'package.json'), '{}', { mode: 0o600 });
    const built = spawnSync('makepkg', ['--force', '--nodeps', '--noconfirm'], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: dir, ATMOS_SOURCE_DIR: ROOT, ATMOS_APP_DIR: app, ATMOS_COMPOSITOR_PREFIX: 'none', PKGDEST: dir, SRCDEST: dir, BUILDDIR: path.join(dir, 'build') },
    });
    assert.equal(built.status, 0, built.stderr + built.stdout);
    const pkg = fs.readdirSync(dir).find(name => /^atmos-desktop-.+\.pkg\.tar\./.test(name));
    const listed = spawnSync('bsdtar', ['-tvf', path.join(dir, pkg)], { encoding: 'utf8' }).stdout;
    assert.match(listed, /^-rwxr-xr-x .*root +root .* usr\/lib\/atmos\/app\/atmos$/m, 'where atmos-run starts it');
    assert.match(listed, /^drwxr-xr-x .* usr\/lib\/atmos\/app\/resources\/app\/$/m);
    assert.match(listed, /^-rw-r--r-- .* usr\/lib\/atmos\/app\/resources\/app\/package\.json$/m);
    assert.doesNotMatch(listed, /AppImage/, 'one copy, and no other');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Atmos\'s compositor (ATMOS_COMPOSITOR_PREFIX, built by dev-install.sh): what runs of it carried to /usr/lib/atmos/compositor, its libraries\' links kept, with its licences; "Atmos" at the login screen runs it', { skip: !makepkg && 'makepkg, fakeroot or bsdtar missing (base-devel)' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-package-'));
  try {
    for (const name of ['PKGBUILD', 'atmos-desktop.install']) fs.copyFileSync(path.join(HERE, name), path.join(dir, name));
    // A stand-in for compositor/build.sh's prefix: its programs, a library with its link, its data.
    const prefix = path.join(dir, 'prefix');
    for (const sub of ['bin', 'lib', 'share/hypr']) fs.mkdirSync(path.join(prefix, sub), { recursive: true });
    for (const name of ['Hyprland', 'hyprctl', 'start-hyprland']) fs.writeFileSync(path.join(prefix, 'bin', name), '#!/bin/sh\n', { mode: 0o755 });
    fs.writeFileSync(path.join(prefix, 'lib', 'libhyprutils.so.13'), 'elf', { mode: 0o755 });
    fs.symlinkSync('libhyprutils.so.13', path.join(prefix, 'lib', 'libhyprutils.so'));
    fs.writeFileSync(path.join(prefix, 'share', 'hypr', 'lockdead.png'), 'png');
    fs.writeFileSync(path.join(prefix, '.atmos-source'), 'sum\n');
    // What only building it takes, or an older build left: not carried.
    for (const name of ['include/hyprlang.hpp', 'include/glaze/glaze.hpp', 'lib/pkgconfig/hyprlang.pc', 'lib/libhyprwire.so.3', 'share/hyprland-protocols/a.xml', 'bin/hyprwayland-scanner']) {
      fs.mkdirSync(path.dirname(path.join(prefix, name)), { recursive: true });
      fs.writeFileSync(path.join(prefix, name), '');
    }
    const built = spawnSync('makepkg', ['--force', '--nodeps', '--noconfirm'], {
      cwd: dir, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: dir, ATMOS_SOURCE_DIR: ROOT, ATMOS_COMPOSITOR_PREFIX: prefix, PKGDEST: dir, SRCDEST: dir, BUILDDIR: path.join(dir, 'build') },
    });
    assert.equal(built.status, 0, built.stderr + built.stdout);
    const pkg = fs.readdirSync(dir).find(name => /^atmos-desktop-.+\.pkg\.tar\./.test(name));
    const listed = spawnSync('bsdtar', ['-tvf', path.join(dir, pkg)], { encoding: 'utf8' }).stdout.trim().split('\n');
    const modes = Object.fromEntries(listed.map(line => { const parts = line.trim().split(/\s+/); return [parts[0].startsWith('l') ? parts.at(-3) : parts.at(-1), parts[0]]; }));
    for (const name of ['Hyprland', 'hyprctl', 'start-hyprland']) assert.equal(modes[`usr/lib/atmos/compositor/bin/${name}`], '-rwxr-xr-x', name);
    assert.equal(modes['usr/lib/atmos/compositor/lib/libhyprutils.so.13'], '-rwxr-xr-x');
    assert.match(modes['usr/lib/atmos/compositor/lib/libhyprutils.so'] ?? '', /^l/, 'the library\'s link kept a link');
    assert.equal(modes['usr/lib/atmos/compositor/share/hypr/lockdead.png'], '-rw-r--r--');
    assert.deepEqual(Object.keys(modes).filter(name => name.startsWith('usr/lib/atmos/') && /include|pkgconfig|protocols|scanner|hyprwire|glaze/.test(name)), [], 'nothing of the build');
    assert.ok(modes['usr/lib/atmos/compositor/.atmos-source'], 'what it was built from, for dev-install.sh to tell a new one');
    assert.equal(modes['usr/share/wayland-sessions/atmos.desktop'], '-rw-r--r--', '"Atmos" at the login screen (atmos-session runs the compositor)');
    assert.ok(!modes['usr/share/wayland-sessions/atmos-own.desktop'], 'no login entry of its own');
    assert.equal(modes['usr/share/licenses/atmos-desktop/compositor/hyprland/LICENSE'], '-rw-r--r--', 'Hyprland\'s licence, carried as it asks');
    for (const name of fs.readdirSync(path.join(ROOT, 'compositor', 'deps'))) {
      assert.ok(Object.keys(modes).some(file => file.startsWith(`usr/share/licenses/atmos-desktop/compositor/${name}/LICENSE`)), `${name}'s licence`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
