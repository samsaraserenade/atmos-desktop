'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('./system-about.cjs');

test('about: the CPU, the graphics by their marketing names, the system', () => {
  assert.equal(A.readCpu('processor\t: 0\nmodel name\t: AMD Ryzen 7 7700X 8-Core Processor\n'), 'AMD Ryzen 7 7700X 8-Core Processor');
  assert.equal(A.readCpu(''), null);
  assert.deepEqual(A.readGpus([
    '01:00.0 "VGA compatible controller" "NVIDIA Corporation" "AD104 [GeForce RTX 4070 SUPER]" -ra1 -p00 "Gigabyte" "Device 413b"',
    '10:00.0 "VGA compatible controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Raphael [Radeon 610M]" -rc3 -p00 "Gigabyte" "Device d000"',
    '00:02.0 "VGA compatible controller" "Intel Corporation" "Alder Lake-P GT2 [Iris Xe Graphics]"',
    'junk',
  ].join('\n')), ['NVIDIA GeForce RTX 4070 SUPER', 'AMD Radeon 610M', 'Intel Iris Xe Graphics']);
  assert.equal(A.readOsName('NAME="Arch Linux"\nPRETTY_NAME="Arch Linux"\nID=arch\n'), 'Arch Linux');
  assert.equal(A.readOsName('NAME=Fedora\n'), 'Fedora');
});

test('storage: one row per drive, / first as System, boot and EFI and loop devices left out', () => {
  const json = JSON.stringify({ filesystems: [{ target: '/', source: '/dev/mapper/root', fstype: 'btrfs', size: 5e11, used: 2e11, avail: 3e11, label: 'atmos-root', children: [
    { target: '/home', source: '/dev/mapper/root[/@home]', fstype: 'btrfs', size: 5e11, used: 2e11, avail: 3e11 },
    { target: '/boot', source: '/dev/nvme0n1p6', fstype: 'ext4', size: 1e9, used: 5e7, avail: 9e8, children: [{ target: '/boot/efi', source: '/dev/nvme0n1p1', fstype: 'vfat', size: 1e8, used: 5e7, avail: 5e7 }] },
    { target: '/run/media/me/Games', source: '/dev/sdb1', fstype: 'ntfs3', size: 2e12, used: 1.5e12, avail: 5e11, label: 'Games' },
    { target: '/snap/x', source: '/dev/loop3', fstype: 'squashfs', size: 3e9, used: 3e9, avail: 0 },
  ] }] });
  assert.deepEqual(A.readDrives(json).map(drive => [drive.label, drive.target, drive.free]), [['System', '/', 3e11], ['Games', '/run/media/me/Games', 5e11]]);
  assert.deepEqual(A.readDrives('nope'), []);
});

test('gio mime: the default and the registered apps', () => {
  const text = 'Default application for “image/png”: imv.desktop\nRegistered applications:\n\timv.desktop\n\tbrave-browser.desktop\nRecommended applications:\n\timv.desktop\n';
  assert.deepEqual(A.readGioMime(text), { default: 'imv.desktop', registered: ['imv.desktop', 'brave-browser.desktop'] });
  assert.deepEqual(A.readGioMime('No default applications for “audio/flac”\n'), { default: null, registered: [] });
});

test('default apps: listed apps only, set for every type of the group that lists it, never one gio doesn\'t list', async () => {
  const calls = [];
  const mime = { 'image/png': 'Default application for “image/png”: brave-browser.desktop\nRegistered applications:\n\timv.desktop\n\tbrave-browser.desktop\n\tkrita_png.desktop\n', 'image/jpeg': 'Registered applications:\n\timv.desktop\n' };
  const run = async (file, args) => { calls.push(args); return args.length === 3 ? { code: 0, stdout: mime[args[2]] || '', stderr: '' } : { code: 0, stdout: '', stderr: '' }; };
  const about = A.createSystemAbout({ run, exists: () => true, readFile: () => null, os: {}, version: '1',
    entryFor: id => ({ name: id.replace('.desktop', '') }), listed: id => id !== 'krita_png.desktop', runsIt: id => id === 'wine.desktop' });
  const pictures = (await about.defaults.get()).groups.find(group => group.id === 'pictures');
  assert.deepEqual(pictures.apps.map(app => app.id), ['imv.desktop', 'brave-browser.desktop'], 'the hidden helper left out, most types first');
  assert.equal(pictures.current, 'brave-browser.desktop');
  calls.length = 0;
  await about.defaults.set('pictures', 'imv.desktop');
  assert.deepEqual(calls.filter(args => args.length === 4), [['mime', '--', 'image/png', 'imv.desktop'], ['mime', '--', 'image/jpeg', 'imv.desktop']]);
  assert.match((await about.defaults.set('pictures', 'evil.desktop')).error, /doesn’t open/);
  assert.match((await about.defaults.set('nope', 'imv.desktop')).error, /Not something/);
});
