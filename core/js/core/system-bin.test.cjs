'use strict';
// Helpers found in the system's own folders (system-bin.cjs), never through PATH.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SYSTEM_DIRS, OWN_DIRS, createSystemBin, findSystemBin, systemBin } = require('./system-bin.cjs');

/** Folders standing in for the system's, and a program put in one. */
function folders(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-system-bin-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dirs = ['usr-bin', 'bin', 'local-bin'].map(name => path.join(root, name));
  for (const dir of dirs) fs.mkdirSync(dir);
  const put = (dir, name, mode = 0o755) => { fs.writeFileSync(path.join(dir, name), '#!/bin/sh\n', { mode }); return path.join(dir, name); };
  return { root, dirs, put };
}

test('the system\'s folders, in order; Atmos\'s own helpers in the same (the package\'s /usr/bin first)', () => {
  assert.deepEqual(SYSTEM_DIRS, ['/usr/bin', '/bin', '/usr/local/bin', '/run/current-system/sw/bin', '/usr/sbin']);
  assert.deepEqual(OWN_DIRS, SYSTEM_DIRS);
  assert.match(findSystemBin('sh'), /^\/(usr\/)?bin\/sh$/, 'a real one');
});

test('found in the first folder that has it as an executable file; never through PATH', t => {
  const { root, dirs: [usrBin, bin, localBin], put } = folders(t);
  const bins = createSystemBin({ dirs: [usrBin, bin, localBin], ownDirs: [localBin, usrBin, bin] });
  const yours = path.join(root, 'yours');
  fs.mkdirSync(yours);
  put(yours, 'gio');
  const savedPath = process.env.PATH;
  process.env.PATH = `${yours}:${savedPath}`;
  t.after(() => { process.env.PATH = savedPath; });
  assert.equal(bins.find('gio'), null, 'a folder of yours on PATH: not looked in');
  put(bin, 'gio', 0o644);
  fs.mkdirSync(path.join(usrBin, 'gio'));
  assert.equal(bins.find('gio'), null, 'not executable, or a folder: not a program');
  const local = put(localBin, 'gio');
  assert.equal(bins.find('gio'), local);
  assert.equal(bins.bin('systemctl'), path.join(usrBin, 'systemctl'), 'missing: the first folder\'s path, which fails to start');
  // Atmos's own: /usr/local/bin first.
  put(usrBin, 'atmos-control');
  const own = put(localBin, 'atmos-control');
  assert.equal(bins.find('atmos-control', { own: true }), own);
  assert.equal(bins.find('atmos-control'), path.join(usrBin, 'atmos-control'));
});

test('looked for once: where it was found is kept; one not found is looked for again', t => {
  const { dirs: [usrBin, bin], put } = folders(t);
  const bins = createSystemBin({ dirs: [usrBin, bin] });
  assert.equal(bins.find('hyprctl'), null);
  const file = put(bin, 'hyprctl');
  assert.equal(bins.find('hyprctl'), file, 'installed since: found');
  put(usrBin, 'hyprctl');
  assert.equal(bins.find('hyprctl'), file, 'kept');
});

test('a program\'s name only: no paths, nothing odd', () => {
  for (const bad of ['', '.', '..', '../gio', 'a/b', '/usr/bin/gio', '-x', 'gio\n', 'g io', null, 42, 'x'.repeat(65)]) {
    assert.equal(findSystemBin(bad), null, JSON.stringify(bad));
    assert.throws(() => systemBin(bad), TypeError);
  }
});

// linux/programs/atmos-lock and atmos-run do the same in bash (find_bin). Not in an
// export without linux/. atmos-lock itself isn't run here: with hyprlock
// installed, it would lock the screen.
const LINUX = path.join(__dirname, '..', '..', '..', 'linux', 'programs');
const SCRIPTS = ['atmos-lock', 'atmos-run'];
const noLinux = !fs.existsSync(path.join(LINUX, 'atmos-lock')) && 'linux/ isn\'t here';
const { spawnSync } = require('node:child_process');

/** A script's find_bin (and its list of folders), as bash text. */
const findBinOf = name => /^SYSTEM_BIN=\(.*\)\nfind_bin\(\) \{\n[\s\S]*?\n\}\n/m.exec(fs.readFileSync(path.join(LINUX, name), 'utf8'))?.[0];

test('the scripts\' find_bin: the same folders, the first with it as an executable file, never PATH', { skip: noLinux }, t => {
  const { root, dirs: [usrBin, bin], put } = folders(t);
  for (const name of SCRIPTS) {
    const text = findBinOf(name);
    assert.ok(text, name);
    assert.equal(/^SYSTEM_BIN=\((.*)\)$/m.exec(text)[1], SYSTEM_DIRS.join(' '), `${name}: the folders system-bin.cjs has`);
  }
  const yours = path.join(root, 'yours');
  fs.mkdirSync(yours);
  put(yours, 'hyprctl');
  const find = (name, dirs) => spawnSync('bash', ['-c', `${findBinOf('atmos-run')}SYSTEM_BIN=(${dirs.join(' ')})\nfind_bin "$1"`, '_', name], { encoding: 'utf8', env: { PATH: `${yours}:/usr/bin:/bin` } });
  assert.equal(find('hyprctl', [usrBin, bin]).status, 1, 'a folder of yours on PATH: not looked in');
  put(usrBin, 'hyprctl', 0o644);
  fs.mkdirSync(path.join(bin, 'hyprctl'));
  assert.equal(find('hyprctl', [usrBin, bin]).status, 1, 'not executable, or a folder: not a program');
  const later = path.join(root, 'later');
  fs.mkdirSync(later);
  const found = put(later, 'hyprctl');
  assert.deepEqual([find('hyprctl', [usrBin, bin, later]).stdout, find('hyprctl', [usrBin, bin, later]).status], [`${found}\n`, 0]);
});

test('atmos-lock runs nothing by name: each program through find_bin', { skip: noLinux }, () => {
  const lines = fs.readFileSync(path.join(LINUX, 'atmos-lock'), 'utf8').split('\n').filter(line => !/^\s*#/.test(line));
  const code = lines.join('\n');
  assert.doesNotMatch(code, /command -v/);
  for (const tool of ['pgrep', 'id', 'readlink', 'tr', 'grep', 'sleep', 'setsid', 'systemctl', 'mkdir', 'mv', 'timeout', 'hyprctl', 'hyprlock', 'swaylock', 'seq', 'bash']) {
    // As a command: at a line's start, after $( or a pipe, &&, ||, ; or "do".
    assert.doesNotMatch(code, new RegExp(`(^|\\$\\(|[|&;]\\s*|\\bdo\\s+)\\s*${tool}\\b(?![-=])`, 'm'), tool);
  }
  assert.match(code, /for tool in pgrep id readlink tr grep sleep setsid systemctl mkdir mv timeout; do/);
  assert.match(code, /locker=\$\(find_bin hyprlock\)/);
  assert.doesNotMatch(code, /swaylock/);
});

test('atmos-run ends the session with the system\'s hyprctl, never one on PATH', { skip: noLinux }, t => {
  const { root, put } = folders(t);
  const yours = path.join(root, 'yours');
  fs.mkdirSync(yours);
  const ran = path.join(root, 'ran');
  fs.writeFileSync(path.join(yours, 'hyprctl'), `#!/bin/sh\necho "$@" >> '${ran}'\n`, { mode: 0o755 });
  const appImage = put(root, 'Atmos.AppImage'); // exits 0: you quit Atmos
  const result = spawnSync('bash', [path.join(LINUX, 'atmos-run')], {
    encoding: 'utf8', timeout: 10000,
    env: { PATH: `${yours}:/usr/bin:/bin`, HOME: root, XDG_STATE_HOME: path.join(root, 'state'), ATMOS_APPIMAGE: appImage, HYPRLAND_INSTANCE_SIGNATURE: 'atmos-test-no-such-instance' },
  });
  assert.notEqual(result.status, null, 'it ended');
  assert.equal(fs.existsSync(ran), false, 'the stand-in hyprctl never ran');
  assert.match(fs.readFileSync(path.join(root, 'state', 'atmos', 'session.log'), 'utf8'), /Atmos exited with 0/);
});

test('atmos-lock\'s locked(): that locker, by its path, started in this session', { skip: noLinux }, async t => {
  const { root } = folders(t);
  // A stand-in locker: sleep under hyprlock's name (a binary, so its /proc exe is itself). Nothing locks.
  const locker = path.join(root, 'hyprlock');
  fs.copyFileSync(fs.realpathSync(findSystemBin('sleep')), locker);
  fs.chmodSync(locker, 0o755);
  const start = signature => {
    const child = require('node:child_process').spawn(locker, ['30'], { env: { HYPRLAND_INSTANCE_SIGNATURE: signature }, stdio: 'ignore' });
    t.after(() => child.kill());
  };
  const text = fs.readFileSync(path.join(LINUX, 'atmos-lock'), 'utf8');
  const locked = /^SYSTEM_BIN=[\s\S]*?\nlocked\(\) \{\n[\s\S]*?\n\}\n/m.exec(text)[0];
  const ask = signature => spawnSync('bash', ['-c', `${locked}locked "$1" HYPRLAND_INSTANCE_SIGNATURE`, '_', locker], { env: { PATH: '/usr/bin:/bin', HYPRLAND_INSTANCE_SIGNATURE: signature } }).status;
  const moment = () => new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(ask('this-session'), 1, 'not running: not locked');
  start('another-session');
  await moment();
  assert.equal(ask('this-session'), 1, 'another session\'s locker locks nothing here');
  start('this-session');
  await moment();
  assert.equal(ask('this-session'), 0, 'locked');
});
