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
  const env = { PATH: process.env.PATH, HOME: home, XDG_STATE_HOME: path.join(home, 'state'), ATMOS_RUN_DRY: '1', ...extra };
  const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split('\n');
  return {
    args: lines.filter(line => line.startsWith('arg ')).map(line => line.slice(4)),
    env: Object.fromEntries(lines.filter(line => line.startsWith('env ')).map(line => line.slice(4).split('='))),
    note: lines.find(line => line.startsWith('note ')).slice(5),
    seed: lines.find(line => line.startsWith('seed '))?.slice(5),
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
  for (const [why, extra] of [['off', { ...machine('off', ['nvidia']), ATMOS_VAAPI: '0' }], ['not installed', machine('bare', ['nvidia'], false)], ['AMD alone', machine('amd', ['amdgpu'])]]) {
    const run = dry(extra);
    assert.deepEqual(run.args, ['--password-store=gnome-libsecret', '--ozone-platform=wayland'], why);
    assert.deepEqual(run.env, { LIBVA_DRIVER_NAME: '', NVD_BACKEND: '' }, why);
    assert.equal(run.note, 'video decoding: software', why);
  }
});

test('the first login after the package is installed: Atmos copied from the package\'s to your own folder, never over yours', () => {
  const dir = path.join(root, 'seed');
  fs.mkdirSync(dir);
  const seed = path.join(dir, 'Atmos.AppImage');
  // A stand-in Atmos that quits at once (exit 0: the session would end; there's no compositor to tell).
  fs.writeFileSync(seed, '#!/bin/sh\nexit 0\n', { mode: 0o644 });
  const mine = path.join(dir, 'home', '.local', 'share', 'atmos', 'Atmos.AppImage');
  const env = { PATH: process.env.PATH, HOME: path.join(dir, 'home'), XDG_STATE_HOME: path.join(dir, 'state'), ATMOS_APPIMAGE: mine, ATMOS_APPIMAGE_SEED: seed };
  assert.equal(spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { ...env, ATMOS_RUN_DRY: '1' } }).stdout.trim().split('\n').at(-1), `seed would copy ${seed}`, 'dry: said, not done');
  assert.equal(fs.existsSync(mine), false);
  const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(mine, 'utf8'), fs.readFileSync(seed, 'utf8'));
  assert.equal(fs.statSync(mine).mode & 0o777, 0o755, 'yours, and it runs');
  assert.match(fs.readFileSync(path.join(dir, 'state', 'atmos', 'session.log'), 'utf8'), new RegExp(`copied ${seed}`), 'said in the session\'s log');
  // Yours there already (it updated itself, say): left alone.
  fs.writeFileSync(mine, '#!/bin/sh\nexit 0\n# newer\n');
  spawnSync('bash', [SCRIPT], { encoding: 'utf8', env });
  assert.match(fs.readFileSync(mine, 'utf8'), /# newer/);
  assert.ok(!dry({ ATMOS_APPIMAGE_SEED: path.join(dir, 'none') }).seed, 'no package copy: nothing said');
});

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('session.log kept under its cap while Atmos runs: past it, its last part set aside and the log started again, Atmos writing on', () => {
  const where = fs.mkdtempSync(path.join(root, 'cap-'));
  const app = path.join(where, 'Atmos.AppImage');
  // A stand-in Atmos: 3000 bytes, a pause for the watcher to look, another line, then quit (0: the session ends).
  fs.writeFileSync(app, '#!/usr/bin/env bash\nhead -c 3000 /dev/zero | tr "\\0" x; echo\nsleep 2.5\necho after\nexit 0\n', { mode: 0o755 });
  const state = path.join(where, 'state');
  const env = { PATH: process.env.PATH, HOME: where, XDG_STATE_HOME: state, ATMOS_APPIMAGE: app, ATMOS_LOG_CAP: '1000', ATMOS_LOG_KEEP: '100', ATMOS_LOG_EVERY: '1' };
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

/** A stand-in AppImage: AppImage's magic at byte 8 (so it's taken for one), a program that unpacks itself and runs as Atmos, and says how it was started. */
function fakeAppImage(where, { unpacks = true, exitCodes = '0', name = 'Atmos.AppImage' } = {}) {
  const file = path.join(where, name);
  const body = `#!/bin/sh
LOG=${JSON.stringify(path.join(where, 'runs'))}
if [ "$1" = --appimage-extract ]; then
  echo "unpacked by $0" >> "$LOG"
  ${unpacks ? `mkdir -p squashfs-root
  cat > squashfs-root/AppRun <<'RUN'
#!/bin/sh
echo "ran AppRun from $(dirname "$0"), APPIMAGE=$APPIMAGE APPDIR=$APPDIR args=$*" >> "$RUNLOG"
CODES=$(cat "$RUNLOG.codes" 2>/dev/null || echo 0)
echo "\${CODES#* }" > "$RUNLOG.codes"
exit "\${CODES%% *}"
RUN
  chmod +x squashfs-root/AppRun` : 'exit 1'}
  exit 0
fi
echo "ran the AppImage itself, args=$*" >> "$LOG"
CODES=$(cat "$LOG.codes" 2>/dev/null || echo 0)
echo "\${CODES#* }" > "$LOG.codes"
exit "\${CODES%% *}"
`;
  // No shebang: a first line that's a comment, with the magic at bytes 8-10 (in a real one, the ELF header's padding); bash runs it all the same.
  const launcher = Buffer.concat([Buffer.from('#AAAAAAA\x41\x49\x02\n', 'latin1'), Buffer.from(body.replace(/^#!\/bin\/sh\n/, ''), 'latin1')]);
  fs.writeFileSync(file, launcher, { mode: 0o755 });
  fs.writeFileSync(path.join(where, 'runs.codes'), exitCodes);
  return file;
}
function runSession(where, app, extra = {}) {
  const state = path.join(where, 'state');
  const env = { PATH: process.env.PATH, HOME: where, XDG_STATE_HOME: state, ATMOS_APPIMAGE: app, RUNLOG: path.join(where, 'runs'), ...extra };
  const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env, timeout: 30000 });
  return { result, runs: fs.readFileSync(path.join(where, 'runs'), 'utf8').trim().split('\n'), log: fs.readFileSync(path.join(state, 'atmos', 'session.log'), 'utf8') };
}

test('started unpacked: once for each AppImage, the file it updates still named; the copy before it goes', () => {
  const where = fs.mkdtempSync(path.join(root, 'unpack-'));
  const app = fakeAppImage(where);
  const unpackRoot = path.join(where, 'unpacked');
  const first = runSession(where, app, { ATMOS_UNPACK_ROOT: unpackRoot });
  assert.equal(first.result.status, 0, first.result.stderr);
  assert.match(first.runs[0], /^unpacked by /);
  const [dir] = fs.readdirSync(unpackRoot);
  assert.match(first.runs[1], new RegExp(`^ran AppRun from ${unpackRoot}/${dir}, APPIMAGE=${app} APPDIR=${unpackRoot}/${dir} args=--password-store`), 'as the runtime would: the file to update named, and where it runs');
  assert.match(first.log, new RegExp(`from ${unpackRoot}/${dir}; unpacked into`), 'said in the log');
  assert.equal(fs.statSync(unpackRoot).mode & 0o777, 0o700, 'yours alone');

  // Started again: no unpacking.
  fs.writeFileSync(path.join(where, 'runs'), '');
  fs.writeFileSync(path.join(where, 'runs.codes'), '0');
  const again = runSession(where, app, { ATMOS_UNPACK_ROOT: unpackRoot });
  assert.equal(again.runs.length, 1);
  assert.match(again.runs[0], /^ran AppRun/);
  assert.doesNotMatch(again.log, /unpacked into/);

  // A new AppImage in its place (an update): unpacked, the old copy gone, nothing half made left.
  fs.utimesSync(app, new Date(), new Date(Date.now() + 5000));
  fs.mkdirSync(path.join(unpackRoot, '.new.left'));
  fs.writeFileSync(path.join(where, 'runs'), '');
  fs.writeFileSync(path.join(where, 'runs.codes'), '0');
  const updated = runSession(where, app, { ATMOS_UNPACK_ROOT: unpackRoot });
  assert.match(updated.runs[0], /^unpacked by /);
  const after = fs.readdirSync(unpackRoot);
  assert.equal(after.length, 1, after.join());
  assert.notEqual(after[0], dir);
  assert.match(updated.runs[1], new RegExp(`^ran AppRun from ${unpackRoot}/${after[0]},`));
});

test('started from the AppImage itself when it can\'t be unpacked, is turned off, or isn\'t one; and after a crash', () => {
  const failing = fs.mkdtempSync(path.join(root, 'unpack-fails-'));
  const cant = runSession(failing, fakeAppImage(failing, { unpacks: false }));
  assert.equal(cant.result.status, 0, cant.result.stderr);
  assert.match(cant.runs.at(-1), /^ran the AppImage itself, args=--password-store/);
  assert.deepEqual(fs.readdirSync(path.join(failing, '.')).filter(name => name === 'unpacked').flatMap(name => fs.readdirSync(path.join(failing, name))), [], 'nothing half made left');

  const off = fs.mkdtempSync(path.join(root, 'unpack-off-'));
  const said = runSession(off, fakeAppImage(off), { ATMOS_UNPACK: '0' });
  assert.deepEqual(said.runs.map(line => line.split(',')[0]), ['ran the AppImage itself']);

  const notOne = fs.mkdtempSync(path.join(root, 'unpack-not-'));
  const script = path.join(notOne, 'Atmos.AppImage');
  fs.writeFileSync(script, `#!/bin/sh\necho "ran with $*" >> ${JSON.stringify(path.join(notOne, 'runs'))}\nexit 0\n`, { mode: 0o755 });
  const plain = runSession(notOne, script);
  assert.equal(plain.runs.length, 1, 'never run to unpack itself');
  assert.match(plain.runs[0], /^ran with --password-store/);

  // A crash from the unpacked copy: the next start's from the AppImage, whichever was to blame.
  const crash = fs.mkdtempSync(path.join(root, 'unpack-crash-'));
  const app = fakeAppImage(crash, { exitCodes: '3 0' });
  const run = runSession(crash, app);
  assert.equal(run.result.status, 0, run.result.stderr);
  assert.match(run.runs[0], /^unpacked by /);
  assert.match(run.runs[1], /^ran AppRun/);
  assert.match(run.runs[2], /^ran the AppImage itself/, 'the AppImage after the crash');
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
    const app = path.join(where, 'Atmos.AppImage');
    fs.writeFileSync(app, `#!/usr/bin/env bash\necho "atmos started, told locked: \${ATMOS_START_LOCKED:-no}" >> "${said}"\nexit 0\n`, { mode: 0o755 });
    const state = path.join(where, 'state');
    const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', timeout: 20000,
      env: { PATH: process.env.PATH, HOME: where, XDG_STATE_HOME: state, ATMOS_APPIMAGE: app, ATMOS_LOCK: lock, ATMOS_START_LOCKED: '1' } });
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

test('DISPLAY is held back from Atmos (its GPU process would wake XWayland), only from one that gives it back', () => {
  const lines = env => spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, XDG_STATE_HOME: path.join(home, 'state'), ATMOS_RUN_DRY: '1', ...env } })
    .stdout.trim().split('\n');
  const pick = (env, key) => lines(env).find(line => line.startsWith(`${key} `))?.slice(key.length + 1);
  assert.equal(pick({ DISPLAY: ':0' }, 'display'), 'held', 'Wayland: held back');
  assert.equal(pick({ DISPLAY: ':0', ATMOS_X11: '1' }, 'display'), 'kept', 'through XWayland: Atmos needs it');
  assert.equal(pick({}, 'display'), 'kept', 'none to hand over');
  const app = (name, main) => {
    const dir = path.join(home, name);
    fs.mkdirSync(path.join(dir, 'resources/app/core'), { recursive: true });
    if (main !== null) fs.writeFileSync(path.join(dir, 'resources/app/core/main.js'), main);
    return dir;
  };
  const mainNow = fs.readFileSync(path.join(__dirname, '../../core/main.js'), 'utf8').split('\n').slice(0, 5).join('\n');
  assert.equal(pick({ DISPLAY: ':0', ATMOS_RUN_DRY_APP: app('new', mainNow) }, 'app'), 'gives-back', 'this main.js gives it back');
  assert.equal(pick({ DISPLAY: ':0', ATMOS_RUN_DRY_APP: app('old', "const { app } = require('electron');\n") }, 'app'), 'doesnt', 'an older Atmos keeps DISPLAY');
  assert.equal(pick({ DISPLAY: ':0', ATMOS_RUN_DRY_APP: app('none', null) }, 'app'), 'doesnt', 'no main.js where expected: kept');
});

test('every screen on NVIDIA (EGL NVIDIA\'s alone): Atmos is told NVIDIA\'s render node, not the iGPU\'s it would open first', () => {
  const egl = { __EGL_VENDOR_LIBRARY_FILENAMES: '/usr/share/glvnd/egl_vendor.d/10_nvidia.json' };
  assert.ok(dry({ ...machine('only-nv', ['amdgpu', 'nvidia']), ...egl }).args.includes('--render-node-override=/dev/dri/renderD129'));
  assert.ok(!dry(machine('mixed', ['amdgpu', 'nvidia'])).args.some(arg => arg.startsWith('--render-node-override')), 'Mesa in use: Atmos chooses');
  assert.ok(!dry({ ...machine('amd-only', ['amdgpu']), ...egl }).args.some(arg => arg.startsWith('--render-node-override')), 'no NVIDIA node: nothing said');
});

test('the compositor crashed: Atmos after it told so once, and started only when the one before has gone', () => {
  const where = fs.mkdtempSync(path.join(root, 'came-back-'));
  const app = path.join(where, 'Atmos.AppImage');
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
  const app = path.join(where, 'Atmos.AppImage');
  fs.writeFileSync(app, '#!/bin/sh\necho "back=$ATMOS_CAME_BACK" >> "$RUNLOG"\ncase $(wc -l < "$RUNLOG") in 1) exit 75;; 2) exit 3;; 3) exit 75;; esac\nexit 0\n', { mode: 0o755 });
  assert.deepEqual(runSession(where, app).runs, ['back=', 'back=', 'back=atmos', 'back=']);
});

test('Atmos ended by its compositor crashing isn\'t started again: the next compositor starts its own', () => {
  const where = fs.mkdtempSync(path.join(root, 'gone-'));
  const app = fakeAppImage(where, { exitCodes: '1 0' });
  const run = path.join(where, 'run');
  fs.mkdirSync(path.join(run, 'hypr', 'x'), { recursive: true });
  const session = pid => {
    fs.writeFileSync(path.join(run, 'hypr', 'x', 'hyprland.lock'), `${pid}\nwayland-1\n`);
    fs.writeFileSync(path.join(where, 'runs'), '');
    fs.writeFileSync(path.join(where, 'runs.codes'), '1 0');
    return runSession(where, app, { XDG_RUNTIME_DIR: run, HYPRLAND_INSTANCE_SIGNATURE: 'x', ATMOS_UNPACK: '0' });
  };
  const gone = session(spawnSync('true').pid);
  assert.equal(gone.result.status, 1);
  assert.equal(gone.runs.length, 1);
  assert.equal(session(process.pid).runs.length, 2, 'still there: Atmos crashed, and starts again');
});
