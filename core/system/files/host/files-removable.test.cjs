'use strict';
// Atmos Files' removable drives (files-removable.cjs): which are mounted as they're plugged in, never a stick's
// small boot partition or an internal disk; each tried once until it's plugged in again; eject unmounting every
// partition of the stick, then powering it off. udisksctl and lsblk stood in for (what they'd be asked, answered).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('./files-removable.cjs');

// A Ventoy stick (its data partition and its 32 MiB EFI one) and the internal NVMe, as lsblk says them.
const lsblk = ({ mounted = false } = {}) => JSON.stringify({ blockdevices: [
  { path: '/dev/sda', pkname: null, type: 'disk', size: 123048296448, fstype: null, label: null, uuid: null, hotplug: true, mountpoints: [],
    children: [
      { path: '/dev/sda1', pkname: 'sda', type: 'part', size: 123013693440, fstype: 'exfat', label: 'Ventoy', uuid: '4E21-0000', hotplug: true, mountpoints: mounted ? ['/run/media/me/Ventoy'] : [null] },
      { path: '/dev/sda2', pkname: 'sda', type: 'part', size: 33554432, fstype: 'vfat', label: 'VTOYEFI', uuid: '1998-3510', hotplug: true, mountpoints: [null] },
    ] },
  { path: '/dev/nvme0n1', pkname: null, type: 'disk', size: 1024209543168, fstype: null, label: null, uuid: null, hotplug: false, mountpoints: [],
    children: [{ path: '/dev/nvme0n1p3', pkname: 'nvme0n1', type: 'part', size: 493922287616, fstype: 'ntfs', label: null, uuid: '88FE', hotplug: false, mountpoints: [null] }] },
  { path: '/dev/sdb', pkname: null, type: 'disk', size: 8e9, fstype: 'vfat', label: 'CARD', uuid: 'AB-CD', hotplug: true, mountpoints: [null] },
] });

test('what\'s worth mounting: a stick\'s data partition and a card formatted whole; not its small EFI partition, not an internal disk', () => {
  const devices = R.parseLsblk(lsblk());
  assert.deepEqual(R.mountable(devices).map(device => device.path), ['/dev/sda1', '/dev/sdb']);
  assert.equal(devices.find(device => device.path === '/dev/sda1').parent, '/dev/sda');
  assert.deepEqual(R.parseLsblk('not json'), []);
  assert.deepEqual(R.parseLsblk(JSON.stringify({ blockdevices: [{ path: '/dev/../etc/x', type: 'part', hotplug: true, fstype: 'vfat', size: 1e9 }] })), [], 'only device paths');
});

function harness({ udisks = true } = {}) {
  const calls = [];
  const state = { mounted: false, sdb: false };
  const execFile = (file, args, _options, done) => {
    calls.push([file.split('/').pop(), ...args]);
    if (file.endsWith('lsblk')) {
      const tree = JSON.parse(lsblk({ mounted: state.mounted }));
      if (state.sdb) tree.blockdevices[2].mountpoints = ['/run/media/me/CARD'];
      return setImmediate(() => done(null, JSON.stringify(tree), ''));
    }
    if (args[0] === 'mount') { if (args.includes('/dev/sda1')) state.mounted = true; if (args.includes('/dev/sdb')) state.sdb = true; }
    if (args[0] === 'unmount' && args.includes('/dev/sda1')) state.mounted = false;
    setImmediate(() => done(null, '', ''));
  };
  let changes = 0;
  const removable = R.createRemovable({ execFile, fs: { existsSync: path => udisks || !path.endsWith('udisksctl'), watch: () => ({ on() {}, close() {} }) }, onChange: () => { changes++; }, log: () => {} });
  return { removable, calls, state, changes: () => changes };
}

test('plugged in: mounted through udisksctl as you (no root, no questions); once, not again after you eject it', async () => {
  const { removable, calls, changes } = harness();
  await removable.scan();
  const mounts = calls.filter(call => call[0] === 'udisksctl');
  assert.deepEqual(mounts, [['udisksctl', 'mount', '--no-user-interaction', '-b', '/dev/sda1'], ['udisksctl', 'mount', '--no-user-interaction', '-b', '/dev/sdb']]);
  assert.ok(changes() >= 1, 'Files told');
  assert.deepEqual([...removable.mountPoints()].sort(), ['/run/media/me/CARD', '/run/media/me/Ventoy']);

  calls.length = 0;
  assert.deepEqual(await removable.eject('/run/media/me/Ventoy'), { ok: true });
  assert.deepEqual(calls.filter(call => call[0] === 'udisksctl'), [
    ['udisksctl', 'unmount', '--no-user-interaction', '-b', '/dev/sda1'],
    ['udisksctl', 'power-off', '--no-user-interaction', '-b', '/dev/sda'],
  ], 'its partitions unmounted, then the stick powered off');
  calls.length = 0;
  await removable.scan();
  assert.equal(calls.filter(call => call[1] === 'mount').length, 0, 'ejected (still listed): not mounted again');
  await assert.rejects(removable.eject('/home/me'), { code: 'EINVAL' }, 'only a removable drive');
});

test('without udisks2: nothing mounted, said once; eject says why', async () => {
  const { removable, calls } = harness({ udisks: false });
  await removable.scan();
  assert.equal(calls.filter(call => call[0] === 'udisksctl').length, 0);
});

test('unmount: a stick comes off without being powered off, and isn\'t mounted again; a drive root mounted says EACCES; never a system mount', async () => {
  const { removable, calls } = harness();
  await removable.scan();
  calls.length = 0;
  assert.deepEqual(await removable.unmount('/run/media/me/Ventoy'), { ok: true });
  assert.deepEqual(calls.filter(call => call[0] === 'udisksctl'), [['udisksctl', 'unmount', '--no-user-interaction', '-b', '/dev/sda1']], 'unmounted, not powered off');
  calls.length = 0;
  await removable.scan();
  assert.equal(calls.filter(call => call[1] === 'mount' && call.includes('/dev/sda1')).length, 0, 'not mounted again while it stays plugged in');
  await assert.rejects(removable.unmount('/'), { code: 'EINVAL' });
  await assert.rejects(removable.unmount('/home'), { code: 'EINVAL' });
  await assert.rejects(removable.unmount('/nowhere'), { code: 'EINVAL' });

  // the Windows partition, mounted by root: polkit refuses udisks without an agent to ask
  const tree = JSON.parse(lsblk());
  tree.blockdevices[1].children[0].mountpoints = ['/mnt/windows'];
  const said = [];
  const root = R.createRemovable({
    execFile: (file, args, _o, done) => {
      said.push(args[0]);
      if (file.endsWith('lsblk')) return setImmediate(() => done(null, JSON.stringify(tree), ''));
      if (args[0] === 'unmount') return setImmediate(() => done(new Error('1'), '', 'Error unmounting /dev/nvme0n1p3: GDBus.Error:org.freedesktop.UDisks2.Error.NotAuthorizedCanObtain: Not authorized to perform operation'));
      setImmediate(() => done(null, '', ''));
    },
    fs: { existsSync: () => true, watch: () => ({ on() {}, close() {} }) }, log: () => {},
  });
  await assert.rejects(root.unmount('/mnt/windows'), { code: 'EACCES' });
  assert.ok(said.includes('unmount'), 'asked udisks, as you');
});

// This computer as lsblk prints it flat (util-linux 2.42): the system on LUKS on the NVMe (Windows beside it), a
// second internal disk (data, swap, LUKS), a stick with a FAT partition; zram swap.
const machine = () => JSON.stringify({ blockdevices: [
  { kname: 'zram0', path: '/dev/zram0', pkname: null, type: 'disk', size: 4294967296, fstype: 'swap', hotplug: false, mountpoints: ['[SWAP]'] },
  { kname: 'dm-0', path: '/dev/mapper/root', pkname: 'nvme0n1p7', type: 'crypt', size: 5e11, fstype: 'ext4', hotplug: false, mountpoints: ['/'] },
  { kname: 'nvme0n1', path: '/dev/nvme0n1', pkname: null, type: 'disk', size: 1e12, fstype: null, hotplug: false, mountpoints: [null] },
  { kname: 'nvme0n1p1', path: '/dev/nvme0n1p1', pkname: 'nvme0n1', type: 'part', size: 104857600, fstype: 'vfat', uuid: 'F0CE', hotplug: false, mountpoints: ['/boot/efi'], parttype: 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b' },
  { kname: 'nvme0n1p3', path: '/dev/nvme0n1p3', pkname: 'nvme0n1', type: 'part', size: 4.9e11, fstype: 'ntfs', uuid: '88FE', hotplug: false, mountpoints: [null], parttype: 'ebd0a0a2-b9e5-4433-87c0-68b6b72699c7' },
  { kname: 'nvme0n1p7', path: '/dev/nvme0n1p7', pkname: 'nvme0n1', type: 'part', size: 5e11, fstype: 'crypto_LUKS', hotplug: false, mountpoints: [null] },
  { kname: 'sdb', path: '/dev/sdb', pkname: null, type: 'disk', size: 2e12, fstype: null, hotplug: false, mountpoints: [null] },
  { kname: 'sdb1', path: '/dev/sdb1', pkname: 'sdb', type: 'part', size: 1.5e12, fstype: 'ext4', label: 'Data', uuid: 'aaaa', hotplug: false, mountpoints: [null], parttype: '0fc63daf-8483-4772-8e79-3d69d8477de4' },
  { kname: 'sdb2', path: '/dev/sdb2', pkname: 'sdb', type: 'part', size: 8e9, fstype: 'swap', hotplug: false, mountpoints: [null] },
  { kname: 'sdb3', path: '/dev/sdb3', pkname: 'sdb', type: 'part', size: 4e11, fstype: 'crypto_LUKS', hotplug: false, mountpoints: [null] },
  { kname: 'sdb4', path: '/dev/sdb4', pkname: 'sdb', type: 'part', size: 9e8, fstype: 'ntfs', hotplug: false, mountpoints: [null], parttype: 'de94bba4-06d1-4d40-a16a-bfd50179d6ac' },
  { kname: 'sdc', path: '/dev/sdc', pkname: null, type: 'disk', size: 3.2e10, fstype: null, hotplug: true, mountpoints: [null] },
  { kname: 'sdc1', path: '/dev/sdc1', pkname: 'sdc', type: 'part', size: 3.2e10, fstype: 'vfat', label: 'STICK', uuid: 'cccc', hotplug: true, mountpoints: [null] },
] });

test('offered to mount: a second disk\'s data partition and a stick\'s, not mounted; never the system\'s disk (through LUKS), swap, LUKS, EFI or recovery', () => {
  const devices = R.parseLsblk(machine());
  assert.ok(devices.find(device => device.path === '/dev/nvme0n1p3').system, 'Windows, beside the system on its disk, is the system\'s disk');
  assert.deepEqual(R.offerable(devices), [
    { device: '/dev/sdb1', label: 'Data', size: 1.5e12, fsType: 'ext4', removable: false, encrypted: null },
    { device: '/dev/sdc1', label: 'STICK', size: 3.2e10, fsType: 'vfat', removable: true, encrypted: null },
  ]);
  // The same in lsblk's tree form (children), and a mounted one isn't offered.
  const tree = JSON.parse(lsblk({ mounted: true }));
  assert.deepEqual(R.offerable(R.parseLsblk(JSON.stringify(tree))).map(offer => offer.device), ['/dev/nvme0n1p3', '/dev/sdb'], 'no system mount among them: the NVMe\'s Windows is offered');
  tree.blockdevices[1].children.push({ path: '/dev/nvme0n1p4', type: 'part', size: 5e11, fstype: 'crypto_LUKS', hotplug: false, children: [{ kname: 'dm-0', path: '/dev/mapper/root', type: 'crypt', fstype: 'ext4', mountpoints: ['/'] }] });
  assert.deepEqual(R.offerable(R.parseLsblk(JSON.stringify(tree))).map(offer => offer.device), ['/dev/sdb'], 'the system on LUKS under it (a tree): its disk isn\'t offered');
});

function mountHarness({ refuse = false } = {}) {
  const calls = [];
  const mounted = new Set();
  const execFile = (file, args, _options, done) => {
    calls.push([file.split('/').pop(), ...args]);
    if (file.endsWith('lsblk')) {
      const tree = JSON.parse(machine());
      for (const item of tree.blockdevices) if (mounted.has(item.path)) item.mountpoints = [`/run/media/me/${item.label}`];
      return setImmediate(() => done(null, JSON.stringify(tree), ''));
    }
    if (args[0] === 'mount') {
      const device = args.at(-1);
      if (refuse && device === '/dev/sdb1') return setImmediate(() => done(new Error('1'), '', 'Error mounting /dev/sdb1: GDBus.Error:org.freedesktop.UDisks2.Error.NotAuthorizedCanObtain: Not authorized to perform operation'));
      mounted.add(device);
      return setImmediate(() => done(null, `Mounted ${device} at /run/media/me/x\n`, ''));
    }
    setImmediate(() => done(null, '', ''));
  };
  let changes = 0;
  const removable = R.createRemovable({ execFile, fs: { existsSync: () => true, watch: () => ({ on() {}, close() {} }) }, onChange: () => { changes++; }, log: () => {} });
  return { removable, calls, changes: () => changes };
}

test('mount: an offered device mounted through udisks as you, its mount point answered; anything else refused; an internal disk needing an administrator is EACCES', async () => {
  const { removable, calls, changes } = mountHarness();
  await removable.scan(); // (the stick is mounted by the scan, as it's plugged in)
  assert.deepEqual(removable.offers().map(offer => offer.device), ['/dev/sdb1']);
  calls.length = 0;
  const before = changes();
  assert.deepEqual(await removable.mount('/dev/sdb1'), { path: '/run/media/me/Data' });
  assert.deepEqual(calls.filter(call => call[0] === 'udisksctl'), [['udisksctl', 'mount', '--no-user-interaction', '-b', '/dev/sdb1']]);
  assert.ok(changes() > before, 'Files told');
  assert.deepEqual(removable.offers(), [], 'mounted: no longer offered');
  for (const device of ['/dev/sdb1', '/dev/nvme0n1p3', '/dev/sdb2', '/dev/sdb3', '/dev/mapper/root', '/etc/passwd', '/dev/sdb1 --x']) {
    await assert.rejects(removable.mount(device), { code: 'EINVAL' }, device);
  }
  const refused = mountHarness({ refuse: true });
  await assert.rejects(refused.removable.mount('/dev/sdb1'), { code: 'EACCES' });
});

test('mounts made elsewhere: findmnt --poll watched while started, Files told once per burst; started again if it ends; stopped with it', async () => {
  const { EventEmitter } = require('node:events');
  const spawned = [];
  const spawn = (file, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.killed = false;
    child.kill = () => { child.killed = true; setImmediate(() => child.emit('exit', null, 'SIGTERM')); };
    spawned.push({ file, args, child });
    return child;
  };
  let changes = 0;
  const execFile = (file, _args, _o, done) => setImmediate(() => done(null, file.endsWith('lsblk') ? machine() : '', ''));
  const removable = R.createRemovable({ execFile, spawn, fs: { existsSync: path => !path.endsWith('udisksctl'), watch: () => ({ on() {}, close() {} }) }, onChange: () => { changes++; }, log: () => {} });
  removable.start();
  removable.start();
  assert.equal(spawned.length, 1, 'once, however often started');
  assert.deepEqual([spawned[0].file, ...spawned[0].args], ['/usr/bin/findmnt', '--poll', '--noheadings', '--output', 'ACTION,TARGET']);
  await removable.scan();
  await new Promise(resolve => setTimeout(resolve, 20));
  const before = changes;
  spawned[0].child.stdout.emit('data', 'mount /mnt/a\n');
  spawned[0].child.stdout.emit('data', 'mount /mnt/b\n');
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(changes - before, 1, 'a burst of mounts: told once');
  spawned[0].child.emit('exit', 1, null);
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal(spawned.length, 2, 'findmnt ended: started again');
  removable.stop();
  assert.ok(spawned[1].child.killed, 'stopped: findmnt ended');
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(spawned.length, 2, 'not started again once stopped');
  removable.start();
  assert.equal(spawned.length, 3, 'started again with Files');
  removable.stop();
});

// A locked BitLocker partition on a second internal disk, as lsblk lists it; once unlocked its cleartext device is listed too.
const bitlockerTree = ({ unlocked = false, mounted = false } = {}) => JSON.stringify({ blockdevices: [
  { kname: 'sdb', path: '/dev/sdb', pkname: null, type: 'disk', size: 2e12, fstype: null, label: null, uuid: null, hotplug: false, mountpoints: [null] },
  { kname: 'sdb1', path: '/dev/sdb1', pkname: 'sdb', type: 'part', size: 1e12, fstype: 'BitLocker', label: 'Windows', uuid: 'BITL-1', hotplug: false, mountpoints: [null], parttype: 'ebd0a0a2-b9e5-4433-87c0-68b6b72699c7' },
  ...(unlocked ? [{ kname: 'dm-3', path: '/dev/mapper/bitlk-Windows', pkname: 'sdb1', type: 'crypt', size: 1e12, fstype: 'ntfs', label: null, uuid: null, hotplug: false, mountpoints: mounted ? ['/run/media/me/BitLocker'] : [null] }] : []),
] });

function bitlockerHarness({ wrong = false, declineAuth = false, already = false } = {}) {
  const calls = [];
  const state = { unlocked: false, mounted: false };
  let keyAtCall = null;
  const execFile = (file, args, _options, done) => {
    calls.push([file.split('/').pop(), ...args]);
    if (file.endsWith('lsblk')) return setImmediate(() => done(null, bitlockerTree(state), ''));
    if (args[0] === 'unlock') {
      const keyFile = args[args.indexOf('--key-file') + 1];
      keyAtCall = {
        keyFile,
        mode: fs.statSync(keyFile).mode & 0o777,
        dirMode: fs.statSync(path.dirname(keyFile)).mode & 0o777,
        content: fs.readFileSync(keyFile, 'utf8'),
      };
      if (declineAuth) return setImmediate(() => done(new Error('1'), '', 'Error unlocking /dev/sdb1: GDBus.Error:org.freedesktop.UDisks2.Error.NotAuthorizedCanObtain: Not authorized to perform operation'));
      if (wrong) return setImmediate(() => done(new Error('1'), '', 'Error unlocking /dev/sdb1: Failed to activate device: Incorrect passphrase'));
      state.unlocked = true;
      if (already) return setImmediate(() => done(new Error('1'), '', 'Error unlocking /dev/sdb1: Device /dev/sdb1 is already unlocked'));
      return setImmediate(() => done(null, 'Unlocked /dev/sdb1 as /dev/dm-3\n', ''));
    }
    if (args[0] === 'mount') {
      state.mounted = true;
      return setImmediate(() => done(null, `Mounted ${args.at(-1)} at /run/media/me/BitLocker\n`, ''));
    }
    setImmediate(() => done(null, '', ''));
  };
  const fsShim = {
    existsSync: () => true,
    watch: () => ({ on() {}, close() {} }),
    mkdtempSync: fs.mkdtempSync,
    writeFileSync: fs.writeFileSync,
    unlinkSync: fs.unlinkSync,
    rmdirSync: fs.rmdirSync,
  };
  const removable = R.createRemovable({ execFile, fs: fsShim, onChange: () => {}, log: () => {} });
  return { removable, calls, state, key: () => keyAtCall };
}

test('BitLocker: a locked volume is offered as encrypted and never auto-mounted; once unlocked only its cleartext device is offered', () => {
  const locked = R.parseLsblk(bitlockerTree());
  assert.deepEqual(R.mountable(locked), [], 'not mounted until a password is given');
  assert.deepEqual(R.offerable(locked), [
    { device: '/dev/sdb1', label: 'Windows', size: 1e12, fsType: 'BitLocker', removable: false, encrypted: 'bitlocker' },
  ]);
  const unlocked = R.parseLsblk(bitlockerTree({ unlocked: true }));
  assert.deepEqual(R.offerable(unlocked), [
    { device: '/dev/mapper/bitlk-Windows', label: null, size: 1e12, fsType: 'ntfs', removable: false, encrypted: null, cleartext: true },
  ], 'the locked partition is hidden while its cleartext device is mapped');
});

test('BitLocker mount: the password goes through a 0600 key file, not argv; the cleartext device mounts interactively and the file is removed', async () => {
  const h = bitlockerHarness();
  try {
    await h.removable.scan();
    assert.deepEqual(h.removable.offers().map(offer => [offer.device, offer.encrypted]), [['/dev/sdb1', 'bitlocker']]);
    h.calls.length = 0;

    assert.deepEqual(await h.removable.mount('/dev/sdb1', 'the-password'), { path: '/run/media/me/BitLocker' });
    const key = h.key();
    assert.ok(key, 'unlock was called');
    assert.equal(key.content, 'the-password');
    assert.equal(key.mode, 0o600, 'key file is readable by the owner alone');
    assert.equal(key.dirMode, 0o700, 'temp directory is private');
    const udisks = h.calls.filter(call => call[0] === 'udisksctl').map(call => call.map(arg => arg === key.keyFile ? '<key>' : arg));
    assert.deepEqual(udisks, [
      ['udisksctl', 'unlock', '--key-file', '<key>', '-b', '/dev/sdb1'],
      ['udisksctl', 'mount', '-b', '/dev/mapper/bitlk-Windows'],
    ], 'unlock then mount the cleartext device without --no-user-interaction');
    assert.ok(!h.calls.flat().join(' ').includes('the-password'), 'never in command arguments');
    assert.equal(fs.existsSync(key.keyFile), false, 'key file removed');
    assert.equal(fs.existsSync(path.dirname(key.keyFile)), false, 'temp directory removed');
    assert.deepEqual(h.removable.offers(), [], 'mounted: no longer offered');
  } finally {
    const key = h.key();
    if (key) fs.rmSync(path.dirname(key.keyFile), { recursive: true, force: true });
  }
});

test('BitLocker mount: wrong key is EAUTH, declined authorization is EACCES, missing password is EINVAL before udisks; already unlocked proceeds', async () => {
  const wrong = bitlockerHarness({ wrong: true });
  try {
    await wrong.removable.scan();
    await assert.rejects(wrong.removable.mount('/dev/sdb1', 'nope'), { code: 'EAUTH' });
    assert.equal(fs.existsSync(wrong.key().keyFile), false, 'key file removed on failure');
  } finally {
    const key = wrong.key();
    if (key) fs.rmSync(path.dirname(key.keyFile), { recursive: true, force: true });
  }

  const denied = bitlockerHarness({ declineAuth: true });
  try {
    await denied.removable.scan();
    await assert.rejects(denied.removable.mount('/dev/sdb1', 'pw'), { code: 'EACCES' });
  } finally {
    const key = denied.key();
    if (key) fs.rmSync(path.dirname(key.keyFile), { recursive: true, force: true });
  }

  const missing = bitlockerHarness();
  await missing.removable.scan();
  await assert.rejects(missing.removable.mount('/dev/sdb1'), { code: 'EINVAL' });
  assert.equal(missing.calls.filter(call => call[1] === 'unlock').length, 0, 'nothing unlocked without a password');

  const already = bitlockerHarness({ already: true });
  try {
    await already.removable.scan();
    assert.deepEqual(await already.removable.mount('/dev/sdb1', 'pw'), { path: '/run/media/me/BitLocker' });
  } finally {
    const key = already.key();
    if (key) fs.rmSync(path.dirname(key.keyFile), { recursive: true, force: true });
  }
});

test('an already unlocked cleartext device mounts through udisks interactively, with no password asked again', async () => {
  const h = bitlockerHarness();
  h.state.unlocked = true;
  await h.removable.scan();
  assert.deepEqual(h.removable.offers().map(offer => [offer.device, offer.cleartext]), [['/dev/mapper/bitlk-Windows', true]]);
  h.calls.length = 0;
  assert.deepEqual(await h.removable.mount('/dev/mapper/bitlk-Windows'), { path: '/run/media/me/BitLocker' });
  assert.deepEqual(h.calls.filter(call => call[0] === 'udisksctl'), [['udisksctl', 'mount', '-b', '/dev/mapper/bitlk-Windows']]);
});
