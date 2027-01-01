import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { shortName, readCpu, readGpus, readOsName, readDrives, createAbout } = createRequire(import.meta.url)('../about.cjs');

test('about: the CPU, the graphics by their marketing names, the system', () => {
  assert.equal(readCpu('processor\t: 0\nmodel name\t: AMD Ryzen 7 7700X 8-Core Processor\n'), 'AMD Ryzen 7 7700X 8-Core Processor');
  assert.equal(readCpu(''), null);
  assert.deepEqual(readGpus([
    '01:00.0 "VGA compatible controller" "NVIDIA Corporation" "AD104 [GeForce RTX 4070 SUPER]" -ra1 -p00 "Gigabyte" "Device 413b"',
    '10:00.0 "VGA compatible controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Raphael [Radeon 610M]" -rc3 -p00 "Gigabyte" "Device d000"',
    '00:02.0 "VGA compatible controller" "Intel Corporation" "Alder Lake-P GT2 [Iris Xe Graphics]"',
    'junk',
  ].join('\n')), ['NVIDIA GeForce RTX 4070 SUPER', 'AMD Radeon 610M', 'Intel Iris Xe Graphics']);
  assert.equal(readOsName('NAME="Arch Linux"\nPRETTY_NAME="Arch Linux"\nID=arch\n'), 'Arch Linux');
  assert.equal(readOsName('NAME=Fedora\n'), 'Fedora');
});

test('storage: one row per drive, / first as System, boot and EFI and loop devices left out', () => {
  const json = JSON.stringify({ filesystems: [{ target: '/', source: '/dev/mapper/root', fstype: 'btrfs', size: 5e11, used: 2e11, avail: 3e11, label: 'atmos-root', children: [
    { target: '/home', source: '/dev/mapper/root[/@home]', fstype: 'btrfs', size: 5e11, used: 2e11, avail: 3e11 },
    { target: '/boot', source: '/dev/nvme0n1p6', fstype: 'ext4', size: 1e9, used: 5e7, avail: 9e8, children: [{ target: '/boot/efi', source: '/dev/nvme0n1p1', fstype: 'vfat', size: 1e8, used: 5e7, avail: 5e7 }] },
    { target: '/run/media/me/Games', source: '/dev/sdb1', fstype: 'ntfs3', size: 2e12, used: 1.5e12, avail: 5e11, label: 'Games' },
    { target: '/snap/x', source: '/dev/loop3', fstype: 'squashfs', size: 3e9, used: 3e9, avail: 0 },
  ] }] });
  assert.deepEqual(readDrives(json).map(drive => [drive.label, drive.target, drive.free]), [['System', '/', 3e11], ['Games', '/run/media/me/Games', 5e11]]);
  assert.deepEqual(readDrives('nope'), []);
});

test('this PC, together; what can\'t be read is left out, never a failure', async () => {
  const files = { '/proc/cpuinfo': 'processor\t: 0\nmodel name\t: A Chip\nprocessor\t: 1\nmodel name\t: A Chip\n', '/proc/meminfo': 'MemTotal:  2048 kB\n', '/proc/uptime': '90.7 1.0\n', '/proc/sys/kernel/osrelease': '7.3.9-arch1-1\n' };
  const about = createAbout({ exec: async () => { throw new Error('none'); }, readFile: file => files[file] ?? null });
  assert.deepEqual(await about(), { cpu: 'A Chip', gpus: [], memory: 2048 * 1024, drives: [], system: null, kernel: '7.3.9-arch1-1', uptime: 91 });
});

test('names, short enough for one line', () => {
  const names = { 'AMD Ryzen 7 7700X 8-Core Processor': 'Ryzen 7 7700X', 'Intel(R) Core(TM) i7-8650U CPU @ 1.90GHz': 'i7-8650U', 'Intel(R) Core(TM) Ultra 7 155H': 'Ultra 7 155H', '13th Gen Intel(R) Core(TM) i5-13600K': '13th Gen Intel Core i5-13600K',
    'NVIDIA GeForce RTX 4070 SUPER': 'RTX 4070 SUPER', 'AMD Radeon 610M': 'Radeon 610M', 'Intel Iris Xe Graphics': 'Iris Xe Graphics', 'A Chip': 'A Chip' };
  assert.deepEqual(Object.keys(names).map(shortName), Object.values(names));
  assert.equal(shortName(null), null);
});
