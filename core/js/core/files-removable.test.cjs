'use strict';
// Atmos Files' removable drives (files-removable.cjs): which are mounted as they're plugged in, never a stick's
// small boot partition or an internal disk; each tried once until it's plugged in again; eject unmounting every
// partition of the stick, then powering it off. udisksctl and lsblk stood in for (what they'd be asked, answered).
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
