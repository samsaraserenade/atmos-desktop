'use strict';
// atmos-run's choices before it starts Atmos (ATMOS_RUN_DRY=1: printed, nothing
// started), against a stand-in /sys and driver file: NVIDIA's video decoding
// asked for only when nvidia-vaapi-driver is installed and an NVIDIA render
// node is there, on that node; your own LIBVA_DRIVER_NAME / NVD_BACKEND kept;
// ATMOS_VAAPI=0 turns it off.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'atmos-run');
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
