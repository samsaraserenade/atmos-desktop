'use strict';
/**
 * linux/atmos-files-standalone: the launcher, its templates and the render
 * done by install.sh, all inside a temporary home. Nothing outside the
 * temporary directory is changed and no systemd command is run.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..', 'atmos-files-standalone');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function tempHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-files-standalone-'));
  const home = path.join(dir, 'home');
  const dataHome = path.join(dir, 'data');
  const configHome = path.join(dir, 'config');
  fs.mkdirSync(home, { recursive: true });
  return { dir, home, dataHome, configHome };
}

test('the launcher, runner and D-Bus service are syntactically valid', () => {
  const out = spawnSync('node', ['--check', path.join(root, 'files-standalone.js')], { encoding: 'utf8' });
  assert.strictEqual(out.status, 0, out.stderr);
  const bash = spawnSync('bash', ['-n', path.join(root, 'atmos-files')], { encoding: 'utf8' });
  assert.strictEqual(bash.status, 0, bash.stderr);
  const installer = spawnSync('bash', ['-n', path.join(root, 'install.sh')], { encoding: 'utf8' });
  assert.strictEqual(installer.status, 0, installer.stderr);
  const pyFiles = ['filemanager1-dbus.py', 'patch-files-app.py', 'patch-files-open.py', 'patch-files-terminal.py'];
  const script = 'import sys\nfor f in sys.argv[1:]:\n    compile(open(f, encoding="utf-8").read(), f, "exec")\n';
  const py = spawnSync('python3', ['-c', script, ...pyFiles.map(file => path.join(root, file))], { encoding: 'utf8' });
  if (py.error && py.error.code === 'ENOENT') return; // the launcher's helpers are optional when python3 is absent
  assert.strictEqual(py.status, 0, py.stderr);
});

test('install.sh renders the desktop entry, D-Bus service, systemd unit and patches into a temporary home', () => {
  const t = tempHome();
  try {
    const env = { ...process.env, HOME: t.home, XDG_DATA_HOME: t.dataHome, XDG_CONFIG_HOME: t.configHome };
    const out = spawnSync('bash', [path.join(root, 'install.sh')], { encoding: 'utf8', env, timeout: 30000 });
    assert.strictEqual(out.status, 0, out.stderr);

    const bin = path.join(t.home, '.local', 'bin', 'atmos-files');
    const dataDir = path.join(t.dataHome, 'atmos-files');
    const icon = path.join(t.dataHome, 'icons', 'hicolor', 'scalable', 'apps', 'atmos-files.svg');
    const rendered = {
      desktop: path.join(t.dataHome, 'applications', 'atmos-files.desktop'),
      dbus: path.join(t.dataHome, 'dbus-1', 'services', 'org.freedesktop.FileManager1.service'),
      service: path.join(t.configHome, 'systemd', 'user', 'atmos-files-update.service'),
      timer: path.join(t.configHome, 'systemd', 'user', 'atmos-files-update.timer'),
    };
    for (const file of [bin, path.join(dataDir, 'files-standalone.js'), path.join(dataDir, 'filemanager1-dbus.py'),
      path.join(dataDir, 'atmos-files-icon.png'), path.join(dataDir, 'patch-files-app.py'),
      path.join(dataDir, 'patch-files-open.py'), path.join(dataDir, 'patch-files-terminal.py'),
      path.join(dataDir, 'patches', 'atmos-bitlocker.patch'), icon, rendered.desktop, rendered.dbus,
      rendered.service, rendered.timer]) {
      assert.ok(fs.existsSync(file), `installed ${file}`);
    }
    assert.ok(fs.statSync(bin).mode & 0o111, 'launcher is executable');
    assert.ok(fs.statSync(path.join(dataDir, 'filemanager1-dbus.py')).mode & 0o111, 'D-Bus helper is executable');

    const desktop = fs.readFileSync(rendered.desktop, 'utf8');
    assert.match(desktop, new RegExp(`^Exec=${bin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} %U$`, 'm'));
    assert.match(desktop, new RegExp(`^Icon=${icon.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
    assert.match(desktop, /^MimeType=inode\/directory;$/m);
    assert.match(fs.readFileSync(rendered.dbus, 'utf8'), new RegExp(`^Exec=${dataDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/filemanager1-dbus.py$`, 'm'));
    assert.match(fs.readFileSync(rendered.service, 'utf8'), new RegExp(`^ExecStart=${bin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} update --notify$`, 'm'));
    for (const file of Object.values(rendered)) {
      assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /@(?:BIN|DATA_DIR|ICON)@/, `rendered ${path.basename(file)}`);
    }
  } finally {
    fs.rmSync(t.dir, { recursive: true, force: true });
  }
});

test('atmos-files --fg clears AppImage variables and hands paths to the installed version', () => {
  const t = tempHome();
  try {
    const env = { ...process.env, HOME: t.home, XDG_DATA_HOME: t.dataHome, XDG_CONFIG_HOME: t.configHome };
    const installed = spawnSync('bash', [path.join(root, 'install.sh')], { encoding: 'utf8', env, timeout: 30000 });
    assert.strictEqual(installed.status, 0, installed.stderr);

    const versionDir = path.join(t.dataHome, 'atmos-files', 'versions', '2.0.24');
    fs.mkdirSync(versionDir, { recursive: true });
    const record = path.join(t.dir, 'launch.txt');
    const fake = `#!/usr/bin/env bash
{
  printf 'args=%s\\n' "$*"
  printf 'APPDIR=%s\\n' "\${APPDIR-unset}"
  printf 'APPIMAGE=%s\\n' "\${APPIMAGE-unset}"
  printf 'ARGV0=%s\\n' "\${ARGV0-unset}"
  printf 'OWD=%s\\n' "\${OWD-unset}"
} > "${record}"
`;
    fs.writeFileSync(path.join(versionDir, 'atmos'), fake, { mode: 0o755 });
    fs.symlinkSync('versions/2.0.24', path.join(t.dataHome, 'atmos-files', 'current'));

    const bin = path.join(t.home, '.local', 'bin', 'atmos-files');
    const run = spawnSync(bin, ['--fg', '/tmp/some folder'], {
      encoding: 'utf8',
      env: { ...env, APPDIR: '/bad', APPIMAGE: '/bad', ARGV0: '/bad', OWD: '/bad' },
      timeout: 30000,
    });
    assert.strictEqual(run.status, 0, run.stderr);
    const text = fs.readFileSync(record, 'utf8');
    assert.match(text, /^args=--ozone-platform-hint=auto \/tmp\/some folder$/m);
    for (const name of ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD']) assert.match(text, new RegExp(`^${name}=unset$`, 'm'));
  } finally {
    fs.rmSync(t.dir, { recursive: true, force: true });
  }
});
