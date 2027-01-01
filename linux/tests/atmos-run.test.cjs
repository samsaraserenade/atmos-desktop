'use strict';
// atmos-run's choices before it starts Atmos (ATMOS_RUN_DRY=1: printed, nothing
// started), against a stand-in /sys and driver file: NVIDIA's video decoding
// asked for only when nvidia-vaapi-driver is installed and an NVIDIA render
// node is there, on that node; your own LIBVA_DRIVER_NAME / NVD_BACKEND kept;
// ATMOS_VAAPI=0 turns it off. And at boot (atmos-session --locked), the lock
// screen first: Atmos only once it's unlocked, the session ended if it isn't.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'programs', 'atmos-run');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-run-'));
const home = path.join(root, 'home');
fs.mkdirSync(home);

/** A /sys with render nodes driven by `drivers` (renderD128, renderD129…), and the driver file if `installed`. */
function machine(name, drivers, installed = true) {
  const sys = path.join(root, name, 'sys');
  drivers.forEach((driver, i) => {
    const device = path.join(sys, 'class', 'drm', `renderD${128 + i}`, 'device');
    fs.mkdirSync(device, { recursive: true });
    fs.mkdirSync(path.join(sys, 'bus', driver), { recursive: true });
    fs.symlinkSync(path.join(sys, 'bus', driver), path.join(device, 'driver'));
  });
  const driver = path.join(root, name, 'nvidia_drv_video.so');
  if (installed) fs.writeFileSync(driver, '');
  return { ATMOS_SYS: sys, ATMOS_VAAPI_DRIVER: driver };
}

function dry(extra) {
  const env = { PATH: process.env.PATH, ATMOS_DEV_APP: '/nonexistent', HOME: home, XDG_STATE_HOME: path.join(home, 'state'), ATMOS_RUN_DRY: '1', __GLX_VENDOR_LIBRARY_NAME: 'nvidia', ...extra };
  const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split('\n');
  return {
    args: lines.filter(line => line.startsWith('arg ')).map(line => line.slice(4)),
    env: Object.fromEntries(lines.filter(line => line.startsWith('env ')).map(line => line.slice(4).split('='))),
    note: lines.find(line => line.startsWith('note ')).slice(5),
    lockedFirst: lines.includes('locked first'),
  };
}

test('an AMD iGPU and an NVIDIA card, nvidia-vaapi-driver installed: NVIDIA\'s decoding, on its render node', () => {
  const run = dry(machine('both', ['amdgpu', 'nvidia']));
  assert.deepEqual(run.args, ['--password-store=gnome-libsecret', '--ozone-platform=wayland', '--enable-features=VaapiOnNvidiaGPUs', '--hardware-video-device-path=/dev/dri/renderD129']);
  assert.deepEqual(run.env, { LIBVA_DRIVER_NAME: 'nvidia', NVD_BACKEND: 'direct' });
  assert.equal(run.note, 'video decoding: NVIDIA (VA-API nvidia, direct backend, /dev/dri/renderD129)', 'said in the session\'s log');
});

test('your own LIBVA_DRIVER_NAME and NVD_BACKEND are kept', () => {
  const run = dry({ ...machine('mine', ['nvidia']), LIBVA_DRIVER_NAME: 'nvidia', NVD_BACKEND: 'egl' });
  assert.deepEqual(run.env, { LIBVA_DRIVER_NAME: 'nvidia', NVD_BACKEND: 'egl' });
  assert.ok(run.args.includes('--hardware-video-device-path=/dev/dri/renderD128'));
});

test('nothing asked: ATMOS_VAAPI=0, the driver not installed, or no NVIDIA card', () => {
  for (const [why, extra] of [['off', { ...machine('off', ['nvidia']), ATMOS_VAAPI: '0' }], ['not installed', machine('bare', ['nvidia'], false)], ['AMD alone', machine('amd', ['amdgpu'])],
    ['a laptop whose screen is on the other GPU', { ...machine('hybrid', ['i915', 'nvidia']), __GLX_VENDOR_LIBRARY_NAME: '' }]]) {
    const run = dry(extra);
    assert.deepEqual(run.args, ['--password-store=gnome-libsecret', '--ozone-platform=wayland'], why);
    assert.deepEqual(run.env, { LIBVA_DRIVER_NAME: '', NVD_BACKEND: '' }, why);
    assert.equal(run.note, 'video decoding: software', why);
  }
});

test('a build of yours (dev-app) runs only when root named its folder and it is the newer; one that crashes gives way to the installed one', () => {
  const where = fs.mkdtempSync(path.join(root, 'dev-'));
  const atmos = (dir, body) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'atmos'), `#!/bin/sh\necho "${path.basename(dir)} $ATMOS_APP_FILE" >> "$HOME/ran"\n${body}\n`, { mode: 0o755 });
    return path.join(dir, 'atmos');
  };
  const installed = atmos(path.join(where, 'installed'), 'exit 3');
  const yours = atmos(path.join(where, 'builds', 'one'), 'exit 3');
  fs.symlinkSync(path.join(where, 'builds', 'one'), path.join(where, 'current'));
  const conf = path.join(where, 'dev-app');
  const at = (file, seconds) => fs.utimesSync(file, seconds, seconds);
  /** What ran, in order. It ends when `installed` says so (0), or on the fifth crash. */
  const ran = ({ owner = String(process.getuid()), mode = 0o644, text = `${where}/current\n`, newer = true, first = 'exit 0', last = 'exit 0' } = {}) => {
    atmos(path.join(where, 'builds', 'one'), first); atmos(path.join(where, 'installed'), last);
    fs.rmSync(conf, { force: true }); fs.writeFileSync(conf, text); fs.chmodSync(conf, mode);
    at(installed, 2000); at(yours, newer ? 3000 : 1000);
    fs.rmSync(path.join(where, 'ran'), { force: true });
    const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', timeout: 20000, env: {
      PATH: process.env.PATH, HOME: where, XDG_STATE_HOME: path.join(where, 'state'), ATMOS_APP: installed, ATMOS_INHIBIT: '/nonexistent', ATMOS_DEV_APP: conf, ATMOS_DEV_OWNER: owner } });
    assert.equal(result.status, 0, result.stderr);
    return fs.readFileSync(path.join(where, 'ran'), 'utf8').trim().split('\n').map(line => line.split(' ')[0]);
  };
  assert.deepEqual(ran(), ['one']);
  assert.match(fs.readFileSync(path.join(where, 'ran'), 'utf8'), new RegExp(`${where}/current/atmos$`, 'm'), 'told where the next would be');
  assert.deepEqual(ran({ newer: false }), ['installed'], 'the installed one is newer');
  assert.deepEqual(ran({ owner: '0' }), process.getuid() === 0 ? ['one'] : ['installed'], 'a file that is not root\'s');
  assert.deepEqual(ran({ mode: 0o664 }), ['installed'], 'one others can write');
  assert.deepEqual(ran({ text: 'current\n' }), ['installed'], 'not a full path');
  assert.deepEqual(ran({ text: `${where}/gone\n` }), ['installed'], 'nothing there');
  assert.deepEqual(ran({ first: 'exit 3' }), ['one', 'installed'], 'it crashed: the installed one');
  assert.deepEqual(ran({ first: '[ -f "$HOME/again" ] && exit 0; touch "$HOME/again"; exit 75' }), ['one', 'one'], 'a restart asked for is no crash');
});

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('session.log kept under its cap while Atmos runs: past it, its last part set aside and the log started again, Atmos writing on', () => {
  const where = fs.mkdtempSync(path.join(root, 'cap-'));
  const app = path.join(where, 'atmos');
  // A stand-in Atmos: 3000 bytes, a pause for the watcher to look, another line, then quit (0: the session ends).
  fs.writeFileSync(app, '#!/usr/bin/env bash\nhead -c 3000 /dev/zero | tr "\\0" x; echo\nsleep 2.5\necho after\nexit 0\n', { mode: 0o755 });
  const state = path.join(where, 'state');
  const env = { PATH: process.env.PATH, ATMOS_DEV_APP: '/nonexistent', HOME: where, XDG_STATE_HOME: state, ATMOS_APP: app, ATMOS_LOG_CAP: '1000', ATMOS_LOG_KEEP: '100', ATMOS_LOG_EVERY: '1' };
  const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env, timeout: 20000 });
  assert.equal(result.status, 0, result.stderr);
  const log = fs.readFileSync(path.join(state, 'atmos', 'session.log'), 'utf8');
  const trimmed = fs.readFileSync(path.join(state, 'atmos', 'session.log.trimmed'), 'utf8');
  assert.ok(log.length < 1000, `started again: ${log.length} bytes`);
  assert.match(log, /passed 1000 bytes .*session\.log\.trimmed/);
  assert.match(log, /\nafter\n/, 'Atmos wrote on at the new end');
  assert.match(log, /Atmos exited with 0/);
  assert.equal(trimmed.length, 100, 'its last part kept');
  assert.equal((fs.statSync(path.join(state, 'atmos', 'session.log.trimmed')).mode & 0o777), 0o600);
});

/** A stand-in Atmos: says how it was started, and exits with each of `exitCodes` in turn. */
function fakeAtmos(where, exitCodes = '0') {
  const file = path.join(where, 'atmos');
  fs.writeFileSync(file, `#!/bin/sh
echo "ran, args=$*" >> "$RUNLOG"
CODES=$(cat "$RUNLOG.codes")
echo "\${CODES#* }" > "$RUNLOG.codes"
exit "\${CODES%% *}"
`, { mode: 0o755 });
  fs.writeFileSync(path.join(where, 'runs.codes'), exitCodes);
  return file;
}
function runSession(where, app, extra = {}) {
  const state = path.join(where, 'state');
  const env = { PATH: process.env.PATH, ATMOS_DEV_APP: '/nonexistent', HOME: where, XDG_STATE_HOME: state, ATMOS_APP: app, ATMOS_INHIBIT: '/nonexistent', RUNLOG: path.join(where, 'runs'), ...extra };
  const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env, timeout: 30000 });
  return { result, runs: fs.readFileSync(path.join(where, 'runs'), 'utf8').trim().split('\n'), log: fs.readFileSync(path.join(state, 'atmos', 'session.log'), 'utf8') };
}

test('Atmos is the package\'s; what an older one kept in your home goes, your settings and the rest of it stay', () => {
  const where = fs.mkdtempSync(path.join(root, 'moved-'));
  const put = file => { fs.mkdirSync(path.dirname(path.join(where, file)), { recursive: true }); fs.writeFileSync(path.join(where, file), ''); };
  const old = ['.local/share/atmos/Atmos.AppImage', '.local/share/atmos/unpacked/1-2-3/atmos', '.config/atmos/atmos-updates/Atmos-2.0.26.AppImage', '.config/atmos/atmos-update.json'];
  const yours = ['.local/share/atmos/files-index/index.sqlite', '.config/atmos/display.conf'];
  [...old, ...yours].forEach(put);
  // No Atmos where the package puts it: nothing is taken away.
  spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { PATH: process.env.PATH, ATMOS_DEV_APP: '/nonexistent', HOME: where, XDG_STATE_HOME: path.join(where, 'state'), ATMOS_APP: path.join(where, 'none') }, timeout: 30000 });
  for (const file of [...old, ...yours]) assert.ok(fs.existsSync(path.join(where, file)), file);
  const { result, runs } = runSession(where, fakeAtmos(where));
  assert.equal(result.status, 0, result.stderr);
  assert.match(runs[0], /^ran, args=--password-store/);
  assert.deepEqual(fs.readdirSync(path.join(where, '.local/share/atmos')), ['files-index']);
  assert.deepEqual(fs.readdirSync(path.join(where, '.config/atmos')), ['display.conf']);
  assert.match(fs.readFileSync(SCRIPT, 'utf8'), /^APP=\$\{ATMOS_APP:-\/usr\/lib\/atmos\/app\/atmos\}$/m, 'where the package puts it');
});

test('without user namespaces Atmos starts all the same, told there\'s no sandbox', () => {
  const where = fs.mkdtempSync(path.join(root, 'sandbox-'));
  const bin = path.join(where, 'bin');
  fs.mkdirSync(bin);
  for (const [exit, off] of [[0, false], [1, true]]) {
    fs.writeFileSync(path.join(bin, 'unshare'), `#!/bin/sh\nexit ${exit}\n`, { mode: 0o755 });
    fs.rmSync(path.join(where, 'runs'), { force: true });
    const { runs } = runSession(where, fakeAtmos(where), { PATH: `${bin}:${process.env.PATH}` });
    assert.equal(runs[0].includes('--no-sandbox'), off);
  }
});

test('at boot (atmos-session --locked): the lock screen first, Atmos once it\'s unlocked; else no Atmos, and the session ends', () => {
  assert.equal(dry({ ATMOS_START_LOCKED: '1' }).lockedFirst, true);
  assert.equal(dry({}).lockedFirst, false, 'signed in at the login screen: no lock first');
  const boot = lockExit => {
    const where = fs.mkdtempSync(path.join(root, 'boot-'));
    const said = path.join(where, 'said');
    // A stand-in lock screen (what it was asked, then unlocked or not) and Atmos (started, and what it inherited).
    const lock = path.join(where, 'atmos-lock');
    fs.writeFileSync(lock, `#!/usr/bin/env bash\necho "lock $*" >> "${said}"\nexit ${lockExit}\n`, { mode: 0o755 });
    const app = path.join(where, 'atmos');
    fs.writeFileSync(app, `#!/usr/bin/env bash\necho "atmos started, told locked: \${ATMOS_START_LOCKED:-no}" >> "${said}"\nexit 0\n`, { mode: 0o755 });
    const state = path.join(where, 'state');
    const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', timeout: 20000,
      env: { PATH: process.env.PATH, ATMOS_DEV_APP: '/nonexistent', HOME: where, XDG_STATE_HOME: state, ATMOS_APP: app, ATMOS_LOCK: lock, ATMOS_START_LOCKED: '1' } });
    assert.equal(result.status, 0, result.stderr);
    return { said: fs.readFileSync(said, 'utf8'), log: fs.readFileSync(path.join(state, 'atmos', 'session.log'), 'utf8') };
  };
  const unlocked = boot(0);
  assert.equal(unlocked.said, 'lock wait\natmos started, told locked: no\n', 'locked and waited on, then Atmos, which isn\'t told');
  assert.match(unlocked.log, /^atmos-run: starting Atmos .*; unlocked at \d{4}-/);
  const gone = boot(1);
  assert.equal(gone.said, 'lock wait\n', 'no Atmos');
  assert.match(gone.log, /^atmos-run: the lock screen at boot didn't open, or went away without being unlocked .*: the session ends$/m);
});

test('quitting Atmos ends the session in the compositor\'s own words (Lua: hl.dsp.exit(), never the old "dispatch exit")', () => {
  // 2 Dec 2026: Log out quit Atmos but left the compositor running, the old syntax refused ("expected a dispatcher").
  const text = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'programs', 'atmos-run'), 'utf8');
  assert.match(text, /"\$hyprctl" dispatch "hl\.dsp\.exit\(\)"/);
  assert.doesNotMatch(text, /dispatch exit\b/);
});

test('DISPLAY is held back from Atmos (its GPU process would wake XWayland)', () => {
  const lines = env => spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { PATH: process.env.PATH, ATMOS_DEV_APP: '/nonexistent', HOME: home, XDG_STATE_HOME: path.join(home, 'state'), ATMOS_RUN_DRY: '1', ...env } })
    .stdout.trim().split('\n');
  const pick = (env, key) => lines(env).find(line => line.startsWith(`${key} `))?.slice(key.length + 1);
  assert.equal(pick({ DISPLAY: ':0' }, 'display'), 'held', 'Wayland: held back');
  assert.equal(pick({ DISPLAY: ':0', ATMOS_X11: '1' }, 'display'), 'kept', 'through XWayland: Atmos needs it');
  assert.equal(pick({}, 'display'), 'kept', 'none to hand over');
});

test('every screen on NVIDIA (EGL NVIDIA\'s alone): Atmos is told NVIDIA\'s render node, not the iGPU\'s it would open first', () => {
  const egl = { __EGL_VENDOR_LIBRARY_FILENAMES: '/usr/share/glvnd/egl_vendor.d/10_nvidia.json' };
  assert.ok(dry({ ...machine('only-nv', ['amdgpu', 'nvidia']), ...egl }).args.includes('--render-node-override=/dev/dri/renderD129'));
  assert.ok(!dry(machine('mixed', ['amdgpu', 'nvidia'])).args.some(arg => arg.startsWith('--render-node-override')), 'Mesa in use: Atmos chooses');
  assert.ok(!dry({ ...machine('amd-only', ['amdgpu']), ...egl }).args.some(arg => arg.startsWith('--render-node-override')), 'no NVIDIA node: nothing said');
});

test('the compositor crashed: Atmos after it told so once, and started only when the one before has gone', () => {
  const where = fs.mkdtempSync(path.join(root, 'came-back-'));
  const app = path.join(where, 'atmos');
  fs.writeFileSync(app, `#!/bin/sh\necho "back=$ATMOS_CAME_BACK told=\${ATMOS_CRASHED-no} before=$(kill -0 $BEFORE 2>/dev/null && echo there || echo gone)" >> "$RUNLOG"\n[ "$(wc -l < "$RUNLOG")" = 1 ] && exit 75\nexit 0\n`, { mode: 0o755 });
  const run = path.join(where, 'run');
  fs.mkdirSync(path.join(run, 'atmos'), { recursive: true });
  // The atmos-run before, gone in a moment: its shell waits for it, so it's never left a zombie, which still looks there
  // (GitHub's container clears none away).
  const pidFile = path.join(where, 'before');
  spawn('bash', ['-c', 'sleep 1.5 & echo $! > "$0.new"; mv "$0.new" "$0"; wait', pidFile], { stdio: 'ignore' });
  while (!fs.existsSync(pidFile)) spawnSync('sleep', ['0.05']);
  const before = Number(fs.readFileSync(pidFile, 'utf8'));
  fs.writeFileSync(path.join(run, 'atmos', 'atmos-run.pid'), `${before}\n`);
  const { runs } = runSession(where, app, { XDG_RUNTIME_DIR: run, ATMOS_CRASHED: '1', BEFORE: String(before) });
  assert.deepEqual(runs, ['back=desktop told=no before=gone', 'back= told=no before=gone']);
});

test('Atmos crashed: the next one told so; restarting itself isn\'t a crash', () => {
  const where = fs.mkdtempSync(path.join(root, 'crashed-'));
  const app = path.join(where, 'atmos');
  fs.writeFileSync(app, '#!/bin/sh\necho "back=$ATMOS_CAME_BACK" >> "$RUNLOG"\ncase $(wc -l < "$RUNLOG") in 1) exit 75;; 2) exit 3;; 3) exit 75;; esac\nexit 0\n', { mode: 0o755 });
  assert.deepEqual(runSession(where, app).runs, ['back=', 'back=', 'back=atmos', 'back=']);
});

test('Atmos ended by its compositor crashing isn\'t started again: the next compositor starts its own', () => {
  const where = fs.mkdtempSync(path.join(root, 'gone-'));
  const app = fakeAtmos(where, '1 0');
  const run = path.join(where, 'run');
  fs.mkdirSync(path.join(run, 'hypr', 'x'), { recursive: true });
  const session = pid => {
    fs.writeFileSync(path.join(run, 'hypr', 'x', 'hyprland.lock'), `${pid}\nwayland-1\n`);
    fs.writeFileSync(path.join(where, 'runs'), '');
    fs.writeFileSync(path.join(where, 'runs.codes'), '1 0');
    return runSession(where, app, { XDG_RUNTIME_DIR: run, HYPRLAND_INSTANCE_SIGNATURE: 'x' });
  };
  const gone = session(spawnSync('true').pid);
  assert.equal(gone.result.status, 1);
  assert.equal(gone.runs.length, 1);
  assert.equal(session(process.pid).runs.length, 2, 'still there: Atmos crashed, and starts again');
});

test('the power button is Atmos\'s while atmos-run is there, asked for once, and the system\'s again when it ends', () => {
  const where = fs.mkdtempSync(path.join(root, 'power-'));
  const app = fakeAtmos(where, '75 0');
  const inhibit = path.join(where, 'inhibit'), said = path.join(where, 'said');
  // Stands in for systemd-inhibit: what it's asked, then what it's to run, and when that ended.
  fs.writeFileSync(inhibit, `#!/bin/bash\nwhile [[ $1 = --* ]]; do echo "$1" >> "${said}"; shift; done\n"$@"\necho ended >> "${said}"\n`, { mode: 0o755 });
  assert.equal(runSession(where, app, { ATMOS_INHIBIT: inhibit }).runs.length, 2);
  for (let i = 0; i < 60 && !/ended/.test(fs.existsSync(said) ? fs.readFileSync(said, 'utf8') : ''); i++) spawnSync('sleep', ['0.1']);
  assert.deepEqual(fs.readFileSync(said, 'utf8').trim().split('\n'),
    ['--what=handle-power-key', '--who=Atmos', '--why=The power button asks first', '--mode=block', 'ended']);
});
