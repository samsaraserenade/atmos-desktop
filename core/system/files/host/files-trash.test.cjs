'use strict';
/**
 * Atmos Files' Trash against the freedesktop.org Trash specification 1.0
 * (specifications.freedesktop.org/trash/latest), point by point, on real
 * folders under the system's temp folder (gvfs isn't there to compare with).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const T = require('./files-trash.cjs');
const { identity } = require('./files-paths.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const uid = process.getuid();
const DATE = new Date(2026, 9, 10, 18, 5, 9);
function setup() {
  const root = fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-files-trash-')));
  const home = path.join(root, 'home');
  const drive = path.join(root, 'drive');
  fs.mkdirSync(home); fs.mkdirSync(drive);
  const dataHome = path.join(home, '.local', 'share');
  const trash = T.createTrash({ fsp: fs.promises, uid, dataHome, mountOf: () => drive, now: () => DATE });
  return { root, home, drive, dataHome, trash, homeTrash: path.join(dataHome, 'Trash') };
}
// The same entry, seen as on another device than the home Trash (so a drive's Trash is used).
const elsewhere = stat => Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { dev: stat.dev + 1 });
const onDrive = (trash, file) => trash.trash(file, elsewhere(fs.lstatSync(file)));

test('spec: the info file is "[Trash Info]", Path percent-encoded bytes, DeletionDate YYYY-MM-DDThh:mm:ss local', () => {
  const odd = Buffer.from('/home/me/a b%\xff\n', 'latin1').toString('latin1');
  const text = T.infoText(odd, DATE);
  assert.equal(text, '[Trash Info]\nPath=/home/me/a%20b%25%FF%0A\nDeletionDate=2026-10-10T18:05:09\n');
  assert.deepEqual(T.parseInfo(text), { path: odd, deletedAt: DATE.getTime() });
  // "MUST ignore any other lines … except the first line"; "the first occurrence is to be used".
  assert.deepEqual(T.parseInfo('[Trash Info]\nX-Other=1\nPath=/a\nPath=/b\nDeletionDate=2026-10-10T18:05:09\nDeletionDate=1999-01-01T00:00:00\n'), { path: '/a', deletedAt: DATE.getTime() });
  assert.equal(T.parseInfo('[Desktop Entry]\nPath=/x'), null, 'the first line must be [Trash Info]');
  assert.equal(T.parseInfo('[Trash Info]\nPath=/a%00b\n'), null);
  assert.equal(T.parseInfo('[Trash Info]\nPath=/a%zzb\n'), null);
  // A name in files/ plus ".trashinfo" fits NAME_MAX.
  assert.equal(T.candidate('a'.repeat(300), 1).length, 245);
  assert.ok(T.candidate('a'.repeat(300), 12).endsWith('.12'));
});

test('spec: where a Path puts it back: absolute only in the home Trash or inside the drive, relative from where the Trash is, never ".."', () => {
  const home = { top: null, dataHome: '/home/me/.local/share' };
  const drive = { top: '/run/media/me/USB', dataHome: '/home/me/.local/share' };
  assert.equal(T.originalOf('/home/me/a.txt', home), '/home/me/a.txt');
  assert.equal(T.originalOf('notes/a.txt', home), '/home/me/.local/share/notes/a.txt', 'relative to $XDG_DATA_HOME');
  assert.equal(T.originalOf('photos/p.jpg', drive), '/run/media/me/USB/photos/p.jpg');
  assert.equal(T.originalOf('/run/media/me/USB/p.jpg', drive), '/run/media/me/USB/p.jpg');
  assert.equal(T.originalOf('/home/me/.bashrc', drive), null, 'a stick can\'t send a file into your home');
  assert.equal(T.originalOf('/run/media/me/USB', drive), null);
  assert.equal(T.originalOf('../../home/me/.bashrc', drive), null);
  assert.equal(T.originalOf('a/../../x', drive), null);
  assert.equal(T.originalOf('/home/me/../root/x', home), null);
  assert.equal(T.originalOf('', drive), null);
});

test('spec: the home Trash is $XDG_DATA_HOME/Trash, made when needed; info first (O_EXCL), then the file; never overwriting', async () => {
  const { home, trash, homeTrash } = setup();
  const file = path.join(home, 'report.txt');
  fs.writeFileSync(file, 'one');
  const first = await trash.trash(file, fs.lstatSync(file));
  assert.deepEqual([first.trash, first.name], [homeTrash, 'report.txt']);
  assert.ok(!fs.existsSync(file));
  assert.equal(fs.readFileSync(path.join(homeTrash, 'files', 'report.txt'), 'utf8'), 'one');
  assert.equal(fs.readFileSync(path.join(homeTrash, 'info', 'report.txt.trashinfo'), 'utf8'), T.infoText(file, DATE), 'absolute in the home Trash');
  assert.equal(fs.statSync(homeTrash).mode & 0o777, 0o700);

  // The same name again: "each subsequent trashing must not overwrite a previous copy".
  fs.writeFileSync(file, 'two');
  assert.equal((await trash.trash(file, fs.lstatSync(file))).name, 'report.txt.2');
  // An info file already there from another program (no file beside it): that name is taken too.
  fs.writeFileSync(path.join(homeTrash, 'info', 'other.txt.trashinfo'), '[Trash Info]\nPath=/elsewhere\n');
  fs.writeFileSync(path.join(home, 'other.txt'), 'o');
  assert.equal((await trash.trash(path.join(home, 'other.txt'), fs.lstatSync(path.join(home, 'other.txt')))).name, 'other.txt.2');
  // And a file already in files/ with no info.
  fs.writeFileSync(path.join(homeTrash, 'files', 'third.txt'), 'stray');
  fs.writeFileSync(path.join(home, 'third.txt'), 't');
  assert.equal((await trash.trash(path.join(home, 'third.txt'), fs.lstatSync(path.join(home, 'third.txt')))).name, 'third.txt.2');
  assert.equal(fs.readFileSync(path.join(homeTrash, 'files', 'third.txt'), 'utf8'), 'stray');
});

test('a symlink goes to the Trash as a link; its target stays', async () => {
  const { home, trash, homeTrash } = setup();
  fs.writeFileSync(path.join(home, 'target'), 'keep me');
  fs.symlinkSync('target', path.join(home, 'link'));
  await trash.trash(path.join(home, 'link'), fs.lstatSync(path.join(home, 'link')));
  assert.equal(fs.readFileSync(path.join(home, 'target'), 'utf8'), 'keep me');
  assert.ok(fs.lstatSync(path.join(homeTrash, 'files', 'link')).isSymbolicLink());
});

test('restore: back where it was, never over something; then only its own .trashinfo goes', async () => {
  const { home, trash, homeTrash } = setup();
  const file = path.join(home, 'deep', 'a.txt');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, 'a');
  const moved = await trash.trash(file, fs.lstatSync(file));
  fs.writeFileSync(path.join(home, 'b.txt'), 'b');
  await trash.trash(path.join(home, 'b.txt'), fs.lstatSync(path.join(home, 'b.txt')));

  fs.writeFileSync(file, 'new one');
  await assert.rejects(trash.restore(moved.trash, moved.name, file), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'new one');
  assert.ok(fs.existsSync(path.join(homeTrash, 'info', 'a.txt.trashinfo')), 'a refused restore keeps its info');
  await assert.rejects(trash.restore(moved.trash, moved.name, path.join(home, 'elsewhere'), { expectId: '1:2' }), { code: 'ECHANGED' });
  for (const bad of ['', '.', '..', '../info/b.txt', 'x/y']) await assert.rejects(trash.restore(moved.trash, bad, path.join(home, 'z')), { code: 'EINVAL' });

  // Its folder gone meanwhile (moved away, here): made again.
  fs.renameSync(path.dirname(file), path.join(home, 'moved-away'));
  const back = await trash.restore(moved.trash, moved.name, file, { expectId: moved.id });
  assert.equal(back.id, moved.id);
  assert.equal(fs.readFileSync(file, 'utf8'), 'a');
  assert.deepEqual(fs.readdirSync(path.join(homeTrash, 'info')), ['b.txt.trashinfo'], 'its info gone, the other\'s kept');
  assert.deepEqual((await trash.list([{ dir: homeTrash, top: null }])).map(item => item.name), ['b.txt']);
});

test('spec: a file in files/ without its info is listed damaged, with no original', async () => {
  const { home, trash, homeTrash } = setup();
  fs.writeFileSync(path.join(home, 'x'), 'x');
  await trash.trash(path.join(home, 'x'), fs.lstatSync(path.join(home, 'x')));
  fs.writeFileSync(path.join(homeTrash, 'files', 'lost'), 'l');
  fs.writeFileSync(path.join(homeTrash, 'files', 'bad'), 'b');
  fs.writeFileSync(path.join(homeTrash, 'info', 'bad.trashinfo'), 'not an info file');
  const listed = Object.fromEntries((await trash.list([{ dir: homeTrash, top: null }])).map(item => [item.name, item]));
  assert.deepEqual([listed.lost.damaged, listed.lost.original], [true, null]);
  assert.deepEqual([listed.bad.damaged, listed.bad.original], [true, null]);
  assert.deepEqual([listed.x.damaged, listed.x.original], [false, path.join(home, 'x')]);
});

test('a .trashinfo that is a link (to a FIFO, to /dev/zero) or too big is damaged, read at once and never followed', async () => {
  const { root, home, trash, homeTrash } = setup();
  fs.writeFileSync(path.join(home, 'x'), 'x');
  await trash.trash(path.join(home, 'x'), fs.lstatSync(path.join(home, 'x')));
  const fifo = path.join(root, 'fifo');
  execFileSync('mkfifo', [fifo]);
  for (const name of ['to-fifo', 'to-zero', 'to-real', 'fifo-itself', 'huge']) fs.writeFileSync(path.join(homeTrash, 'files', name), name);
  fs.writeFileSync(path.join(root, 'real.trashinfo'), T.infoText(path.join(home, 'real'), DATE));
  fs.symlinkSync(fifo, path.join(homeTrash, 'info', 'to-fifo.trashinfo'));
  fs.symlinkSync('/dev/zero', path.join(homeTrash, 'info', 'to-zero.trashinfo'));
  fs.symlinkSync(path.join(root, 'real.trashinfo'), path.join(homeTrash, 'info', 'to-real.trashinfo'));
  execFileSync('mkfifo', [path.join(homeTrash, 'info', 'fifo-itself.trashinfo')]);
  fs.writeFileSync(path.join(homeTrash, 'info', 'huge.trashinfo'), T.infoText(path.join(home, 'huge'), DATE) + 'X'.repeat(70 * 1024));
  const listed = Object.fromEntries((await trash.list([{ dir: homeTrash, top: null }])).map(item => [item.name, item]));
  for (const name of ['to-fifo', 'to-zero', 'to-real', 'fifo-itself', 'huge']) assert.deepEqual([listed[name].damaged, listed[name].original], [true, null], name);
  assert.equal(listed.x.damaged, false);
});

test('spec: another drive uses $topdir/.Trash-$uid, made at once (0700), with Paths relative to the drive', async () => {
  const { drive, trash } = setup();
  const file = path.join(drive, 'photos', 'p.jpg');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, 'p');
  const moved = await onDrive(trash, file);
  const dir = path.join(drive, `.Trash-${uid}`);
  assert.equal(moved.trash, dir);
  for (const sub of ['', 'files', 'info']) assert.equal(fs.statSync(path.join(dir, sub)).mode & 0o777, 0o700);
  assert.equal(fs.readFileSync(path.join(dir, 'info', 'p.jpg.trashinfo'), 'utf8'), T.infoText('photos/p.jpg', DATE));
  const [listed] = await trash.list([{ dir, top: drive }]);
  assert.equal(listed.original, file);
});

test('spec: $topdir/.Trash is used (as .Trash/$uid) only as a real folder with the sticky bit, for trashing and restoring alike', async () => {
  const { drive, trash, root } = setup();
  const put = name => { fs.writeFileSync(path.join(drive, name), name); return onDrive(trash, path.join(drive, name)); };
  const shared = path.join(drive, '.Trash');
  fs.mkdirSync(shared);
  fs.chmodSync(shared, 0o777);
  assert.equal((await put('a')).trash, path.join(drive, `.Trash-${uid}`), 'no sticky bit: method (2)');
  fs.chmodSync(shared, 0o1777);
  const b = await put('b');
  assert.equal(b.trash, path.join(shared, String(uid)));
  assert.equal((await trash.list([{ dir: b.trash, top: drive }])).length, 1);
  assert.ok(await trash.usable({ dir: b.trash, top: drive }));
  // The sticky bit taken off later: not even listed (nor restored) from there.
  fs.chmodSync(shared, 0o777);
  assert.equal(await trash.usable({ dir: b.trash, top: drive }), false);
  assert.deepEqual(await trash.list([{ dir: b.trash, top: drive }]), []);

  // .Trash a symlink, .Trash-$uid a symlink: neither followed.
  fs.renameSync(shared, path.join(root, 'old-shared'));
  const evil = path.join(root, 'evil');
  fs.mkdirSync(evil);
  fs.chmodSync(evil, 0o1777);
  fs.symlinkSync(evil, shared);
  fs.renameSync(path.join(drive, `.Trash-${uid}`), path.join(root, 'old-trash'));
  fs.symlinkSync(evil, path.join(drive, `.Trash-${uid}`));
  await assert.rejects(put('c'), { code: 'ENOTRASH' });
  assert.deepEqual(fs.readdirSync(evil), []);
  assert.deepEqual(await trash.list([{ dir: path.join(drive, `.Trash-${uid}`), top: drive }]), []);
});

test('a drive\'s Trash with a Path out of the drive (a stick from elsewhere) is damaged, never restored there', async () => {
  const { drive, trash } = setup();
  const dir = path.join(drive, `.Trash-${uid}`);
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dir, 'info'), { mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'files', 'bashrc'), 'evil');
  fs.writeFileSync(path.join(dir, 'info', 'bashrc.trashinfo'), '[Trash Info]\nPath=/home/me/.bashrc\nDeletionDate=2026-10-10T18:05:09\n');
  fs.writeFileSync(path.join(dir, 'files', 'up'), 'evil');
  fs.writeFileSync(path.join(dir, 'info', 'up.trashinfo'), '[Trash Info]\nPath=../../etc/x\nDeletionDate=2026-10-10T18:05:09\n');
  const listed = await trash.list([{ dir, top: drive }]);
  assert.deepEqual(listed.map(item => [item.name, item.damaged, item.original]).sort(), [['bashrc', true, null], ['up', true, null]]);
});

test('spec: directorysizes: a trashed folder\'s disk use (as du -B1), its info\'s mtime, its name percent-encoded; out again on restore', async () => {
  const { home, trash, homeTrash } = setup();
  const album = path.join(home, 'My Album');
  fs.mkdirSync(path.join(album, 'disc 1'), { recursive: true });
  fs.writeFileSync(path.join(album, 'disc 1', 'track.flac'), 'x'.repeat(10000));
  fs.writeFileSync(path.join(album, 'cover.jpg'), 'y'.repeat(3000));
  fs.writeFileSync(path.join(home, 'loose.txt'), 'z');
  const moved = await trash.trash(album, fs.lstatSync(album));
  await trash.trash(path.join(home, 'loose.txt'), fs.lstatSync(path.join(home, 'loose.txt')));
  await trash.settled();

  const text = fs.readFileSync(path.join(homeTrash, 'directorysizes'), 'utf8');
  const du = Number(execFileSync('du', ['-B1', '-s', path.join(homeTrash, 'files', 'My Album')]).toString().split('\t')[0]);
  const mtime = Math.floor(fs.statSync(path.join(homeTrash, 'info', 'My Album.trashinfo')).mtimeMs / 1000);
  assert.equal(text, `${du} ${mtime} My%20Album\n`, 'files aren\'t listed, only folders');
  assert.deepEqual(fs.readdirSync(homeTrash).sort(), ['directorysizes', 'files', 'info'], 'no temporary file left');
  assert.deepEqual([...T.parseSizes(text)], [['My Album', { size: du, mtime }]]);

  // A line another program wrote is kept.
  fs.writeFileSync(path.join(homeTrash, 'directorysizes'), `${text}4096 1347631601 other%20dir\n`);
  await trash.restore(moved.trash, moved.name, album, { expectId: moved.id });
  assert.equal(fs.readFileSync(path.join(homeTrash, 'directorysizes'), 'utf8'), '4096 1347631601 other%20dir\n');
  assert.ok(fs.existsSync(path.join(album, 'disc 1', 'track.flac')));
});

test('directorysizes: "/" never in a name (even as %2F); bad lines passed over', () => {
  assert.deepEqual([...T.parseSizes('12 3 ok\nnonsense\n1 2 a%2Fb\n5 6 sp%20ace\n')], [['ok', { size: 12, mtime: 3 }], ['sp ace', { size: 5, mtime: 6 }]]);
  assert.equal(T.formatSizes(new Map([['a b', { size: 1, mtime: 2 }]])), '1 2 a%20b\n');
});

test('the Trash itself can\'t go to the Trash', async () => {
  const { home, trash, homeTrash } = setup();
  fs.writeFileSync(path.join(home, 'x'), 'x');
  await trash.trash(path.join(home, 'x'), fs.lstatSync(path.join(home, 'x')));
  await assert.rejects(trash.trash(homeTrash, fs.lstatSync(homeTrash)), { code: 'EINVAL' });
  const files = path.join(homeTrash, 'files', 'x');
  await assert.rejects(trash.trash(files, fs.lstatSync(files)), { code: 'EINVAL' });
  assert.equal(identity(fs.lstatSync(files)), identity(fs.lstatSync(files)));
});

test('erase: deletes for good what\'s in the Trash (and its .trashinfo and directorysizes line), never what a link inside points to', async () => {
  const { home, root, trash, homeTrash } = setup();
  const keep = path.join(root, 'outside.txt');
  fs.writeFileSync(keep, 'keep me');
  const album = path.join(home, 'album');
  fs.mkdirSync(path.join(album, 'locked', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(album, 'locked', 'deep', 'a.flac'), 'a');
  fs.symlinkSync(keep, path.join(album, 'link-to-outside'));
  fs.symlinkSync(root, path.join(album, 'link-to-root'));
  fs.chmodSync(path.join(album, 'locked', 'deep'), 0o500);
  fs.chmodSync(path.join(album, 'locked'), 0o500);
  const moved = await trash.trash(album, fs.lstatSync(album));
  await trash.settled();
  assert.match(fs.readFileSync(path.join(homeTrash, 'directorysizes'), 'utf8'), /album/);
  fs.appendFileSync(path.join(homeTrash, 'directorysizes'), '4096 1347631601 long%20gone\n'); // emptied by something that left its line
  await trash.erase(moved.trash, moved.name, { expectId: moved.id });
  assert.equal(fs.existsSync(path.join(homeTrash, 'files', 'album')), false);
  assert.equal(fs.existsSync(path.join(homeTrash, 'info', 'album.trashinfo')), false);
  assert.doesNotMatch(fs.readFileSync(path.join(homeTrash, 'directorysizes'), 'utf8'), /album|gone/);
  assert.equal(fs.readFileSync(keep, 'utf8'), 'keep me', 'a link\'s target is never touched');
  assert.equal((await trash.list([{ dir: homeTrash, top: null }])).length, 0);
});

test('erase, many: the lines of what went are cleared once, by tidySizes', async () => {
  const { home, trash, homeTrash } = setup();
  const moved = [];
  for (const name of ['one', 'two', 'stays']) { const dir = path.join(home, name); fs.mkdirSync(dir); moved.push(await trash.trash(dir, fs.lstatSync(dir))); }
  await trash.settled();
  const sizes = () => fs.readFileSync(path.join(homeTrash, 'directorysizes'), 'utf8');
  for (const { trash: dir, name } of moved.slice(0, 2)) await trash.erase(dir, name, { tidy: false });
  assert.match(sizes(), /one[^]*two/);
  await trash.tidySizes(homeTrash);
  assert.doesNotMatch(sizes(), /one|two/);
  assert.match(sizes(), /stays/);
});

test('erase: a file, a link, a damaged entry (no info); refuses names out of files/ and a changed entry', async () => {
  const { home, root, trash, homeTrash } = setup();
  const keep = path.join(root, 'target.txt');
  fs.writeFileSync(keep, 'keep');
  fs.writeFileSync(path.join(home, 'a.txt'), 'a');
  fs.symlinkSync(keep, path.join(home, 'l'));
  const a = await trash.trash(path.join(home, 'a.txt'), fs.lstatSync(path.join(home, 'a.txt')));
  const l = await trash.trash(path.join(home, 'l'), fs.lstatSync(path.join(home, 'l')));
  fs.writeFileSync(path.join(homeTrash, 'files', 'orphan'), 'o');
  await assert.rejects(trash.erase(a.trash, '../info'), { code: 'EINVAL' });
  await assert.rejects(trash.erase(a.trash, '..'), { code: 'EINVAL' });
  await assert.rejects(trash.erase(a.trash, a.name, { expectId: 'not-it' }), { code: 'ECHANGED' });
  await trash.erase(a.trash, a.name, { expectId: a.id });
  await trash.erase(l.trash, l.name);
  await trash.erase(homeTrash, 'orphan');
  assert.equal(fs.readFileSync(keep, 'utf8'), 'keep');
  assert.deepEqual(fs.readdirSync(path.join(homeTrash, 'files')), []);
  assert.deepEqual(fs.readdirSync(path.join(homeTrash, 'info')), []);
  assert.ok(fs.existsSync(path.join(homeTrash, 'files')), 'the Trash\'s own folders stay');
});
