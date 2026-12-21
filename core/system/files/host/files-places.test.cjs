'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const places = require('./files-places.cjs');

test('your folders from user-dirs.dirs: $HOME expanded, one set to home itself left out, the rest the usual names', () => {
  const text = [
    '# This file is written by xdg-user-dirs-update',
    'XDG_DESKTOP_DIR="$HOME/Desk top"',
    'XDG_DOWNLOAD_DIR="/data/downloads"',
    'XDG_MUSIC_DIR="$HOME/"',
    'XDG_PICTURES_DIR="$HOME/Pic\\"s"',
    'XDG_VIDEOS_DIR=relative',
  ].join('\n');
  assert.deepEqual(places.userDirs({ home: '/home/me', text }), [
    { id: 'desktop', label: 'Desktop', path: '/home/me/Desk top' },
    { id: 'documents', label: 'Documents', path: '/home/me/Documents' },
    { id: 'downloads', label: 'Downloads', path: '/data/downloads' },
    { id: 'pictures', label: 'Pictures', path: '/home/me/Pic"s' },
    { id: 'videos', label: 'Videos', path: '/home/me/Videos' },
  ]);
  assert.equal(places.userDirs({ home: '/home/me' }).length, 6);
});

const MOUNTINFO = [
  '22 1 259:2 / / rw,relatime shared:1 - ext4 /dev/nvme0n1p2 rw',
  '23 22 259:1 / /boot/efi rw,relatime shared:2 - vfat /dev/nvme0n1p1 rw',
  '24 22 0:21 / /proc rw shared:3 - proc proc rw',
  '25 22 0:30 / /tmp rw shared:4 - tmpfs tmpfs rw',
  '40 22 8:17 / /run/media/me/My\\040Stick rw shared:5 - exfat /dev/sdb1 rw',
  '41 22 8:33 / /mnt/games rw shared:6 - btrfs /dev/sdc1 rw',
  '42 22 8:33 /sub /home/me/games-bind rw shared:7 - btrfs /dev/sdc1 rw',
  '43 22 8:49 / /data rw shared:8 - xfs /dev/sdd1 rw',
  '44 22 8:49 / /data2 rw shared:9 - xfs /dev/sdd1 rw',
  '45 22 0:50 / /run/user/1000/gvfs rw shared:10 - fuse.gvfsd-fuse gvfsd-fuse rw',
  '46 22 8:65 / /var/lib/docker rw shared:11 - ext4 /dev/sde1 rw',
  '47 22 8:81 / /home rw shared:12 - ext4 /dev/sdf1 rw',
  'garbage line',
].join('\n');

test('drives: real file systems mounted for you, not the system\'s', () => {
  const mounts = places.parseMountinfo(MOUNTINFO);
  assert.equal(mounts.find(mount => mount.source === '/dev/sdb1').mountPoint, '/run/media/me/My Stick');
  assert.deepEqual(places.drives(mounts, { home: '/home/me', user: 'me' }), [
    { id: 'drive:/run/media/me/My Stick', label: 'My Stick', path: '/run/media/me/My Stick', fsType: 'exfat' },
    { id: 'drive:/mnt/games', label: 'games', path: '/mnt/games', fsType: 'btrfs' },
    { id: 'drive:/data', label: 'data', path: '/data', fsType: 'xfs' },
  ]);
});

test('bookmarks: GTK\'s file:// lines read, others kept as they are, written back the same way', () => {
  const text = 'file:///home/me/Projects\nfile:///home/me/My%20Stuff Stuff\nsftp://server/home Server\nfile:///bad%zz\n';
  const { bookmarks } = places.parseBookmarks(text);
  assert.deepEqual(bookmarks.map(({ path, label }) => ({ path, label })), [
    { path: '/home/me/Projects', label: '' },
    { path: '/home/me/My Stuff', label: 'Stuff' },
  ]);
  const added = places.addBookmark(text, '/home/me/new folder', 'New\nOne');
  assert.equal(added, `${text}file:///home/me/new%20folder New One\n`);
  assert.equal(places.addBookmark(added, '/home/me/Projects'), added, 'already there');
  const removed = places.removeBookmark(added, '/home/me/My Stuff');
  assert.equal(removed, 'file:///home/me/Projects\nsftp://server/home Server\nfile:///bad%zz\nfile:///home/me/new%20folder New One\n');
  assert.equal(places.renameBookmark(removed, '/home/me/Projects', 'Work'), removed.replace('file:///home/me/Projects\n', 'file:///home/me/Projects Work\n'));
  assert.equal(places.addBookmark('', '/x'), 'file:///x\n');
});

test('a bookmark of a name that isn\'t UTF-8, and a UTF-8 label, round-trip', () => {
  const raw = Buffer.from([0x2f, 0x6d, 0xe9, 0xff]).toString('latin1'); // "/m\xe9\xff"
  const label = Buffer.from('Café', 'utf8').toString('latin1');
  const text = places.addBookmark('', raw, 'Café');
  assert.equal(text, `file:///m%E9%FF ${label}\n`);
  const [mark] = places.parseBookmarks(text).bookmarks;
  assert.equal(mark.path, raw);
  assert.equal(mark.label, 'Café');
  assert.equal(places.pathOfUri('file://otherhost/x'), null);
  assert.equal(places.pathOfUri('file:///a%00b'), null);
  assert.equal(places.pathOfUri('file://localhost/a'), '/a');
});

test('a bookmark moved up and down among the bookmarks (other lines left where they are)', () => {
  const text = 'file:///home/me/A\nsftp://server/x\nfile:///home/me/B B\nfile:///home/me/C\n';
  const order = out => require('./files-places.cjs').parseBookmarks(out).bookmarks.map(mark => mark.path);
  const { moveBookmark } = require('./files-places.cjs');
  assert.deepEqual(order(moveBookmark(text, '/home/me/C', -1)), ['/home/me/A', '/home/me/C', '/home/me/B']);
  assert.deepEqual(order(moveBookmark(text, '/home/me/A', 1)), ['/home/me/B', '/home/me/A', '/home/me/C']);
  assert.equal(moveBookmark(text, '/home/me/A', -1), text, 'the first can\'t go up');
  assert.equal(moveBookmark(text, '/home/me/C', 1), text, 'the last can\'t go down');
  assert.ok(moveBookmark(text, '/home/me/A', 1).split('\n')[1] === 'sftp://server/x', 'a line that isn\'t a folder stays put');
});
