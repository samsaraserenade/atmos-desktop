'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { createFilesHost } = require('./files-host.cjs');
const { createWatch } = require('./files-watch.cjs');

const owner = { key: 7 };
// A home of its own under the system's temp folder: never the real one. Each removed as the tests end
// (left behind, their 20 000 files apiece filled /tmp's inodes on 15 October).
const roots = [];
process.on('exit', () => { for (const root of roots) fs.rmSync(root, { recursive: true, force: true }); });
function setup({ sandbox = null, files = fs, mounted = () => '' } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-files-host-')));
  roots.push(root);
  const home = path.join(root, 'home');
  const configHome = path.join(home, '.config');
  for (const dir of ['Documents', 'Pictures', '.config/atmos', '.cache/thumbnails']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  const host = createFilesHost({
    fs: files, spawn, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(configHome, 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome, sandbox,
    readMountinfo: () => mounted(home), // made up: a test that empties the Trash never sees your drives'
  });
  return { root, home, configHome, host };
}
async function listAll(host, dir) {
  const entries = [];
  const summary = await host.list(dir, chunk => entries.push(...chunk));
  return { summary, entries: entries.sort((a, b) => String(a.name).localeCompare(String(b.name))) };
}

test('the folder a Terminal is started in: a link followed; never a file, or what isn\'t there', async () => {
  const { home, host } = setup();
  const docs = path.join(home, 'Documents');
  fs.symlinkSync(docs, path.join(home, 'link'));
  fs.writeFileSync(path.join(docs, 'note.txt'), 'x');
  assert.equal(await host.folderAt(docs), docs);
  assert.equal(await host.folderAt(path.join(home, 'link')), docs);
  await assert.rejects(host.folderAt(path.join(docs, 'note.txt')), { code: 'ENOTDIR' });
  await assert.rejects(host.folderAt(path.join(home, 'gone')), { code: 'ENOENT' });
});

test('places: your folders that exist, bookmarks from GTK\'s file, the Trash', async () => {
  const { home, configHome, host } = setup();
  fs.mkdirSync(path.join(configHome, 'gtk-3.0'), { recursive: true });
  fs.writeFileSync(path.join(configHome, 'gtk-3.0', 'bookmarks'), `file://${home}/Documents Docs\nsftp://example/x X\n`);
  const places = await host.places();
  assert.equal(places.home, home);
  assert.deepEqual(places.folders.map(folder => folder.id), ['documents', 'pictures']);
  assert.deepEqual(places.bookmarks, [{ path: `${home}/Documents`, label: 'Docs' }]);
  assert.equal(places.trash, true);
});

test('list: entries with their kind, a link\'s target beside it, hidden ones marked; /proc refused', async () => {
  const { home, host } = setup();
  const docs = path.join(home, 'Documents');
  fs.writeFileSync(path.join(docs, 'a.txt'), 'abc');
  fs.writeFileSync(path.join(docs, 'tool'), '', { mode: 0o755 });
  fs.writeFileSync(path.join(docs, '.secret'), '');
  fs.symlinkSync('/nowhere', path.join(docs, 'broken'));
  fs.symlinkSync(path.join(home, 'Pictures'), path.join(docs, 'pics'));
  const { summary, entries } = await listAll(host, docs);
  assert.equal(summary.count, 5);
  assert.equal(summary.writable, true);
  const by = Object.fromEntries(entries.map(entry => [entry.name, entry]));
  assert.equal(by['a.txt'].kind, 'file');
  assert.equal(by['a.txt'].size, 3);
  assert.equal(by.tool.exec, true);
  assert.equal(by['a.txt'].exec, false);
  assert.equal(by['.secret'].hidden, true);
  assert.deepEqual([by.broken.kind, by.broken.target], ['link', 'broken']);
  assert.deepEqual([by.pics.kind, by.pics.target], ['link', 'folder']);
  await assert.rejects(host.list('/proc', () => {}), { code: 'EACCES' });
  assert.equal((await host.list('/', () => {})).writable, false);
});

test('a large folder comes in chunks', async () => {
  const { home, host } = setup();
  const big = path.join(home, 'big');
  fs.mkdirSync(big);
  for (let n = 0; n < 2500; n++) fs.writeFileSync(path.join(big, `f${n}`), '');
  const chunks = [];
  const summary = await host.list(big, chunk => chunks.push(chunk.length));
  assert.equal(summary.count, 2500);
  assert.deepEqual(chunks, [1000, 1000, 500]);
});

test('new folder, rename, Trash: each undone, newest first', async () => {
  const { home, host } = setup();
  const docs = path.join(home, 'Documents');
  const made = await host.mkdir(owner, docs, 'Taxes 2026');
  assert.equal(made, path.join(docs, 'Taxes 2026'));
  await assert.rejects(host.mkdir(owner, docs, 'Taxes 2026'), { code: 'EEXIST' });
  await assert.rejects(host.mkdir(owner, docs, '../escape'), { code: 'EINVAL' });

  fs.writeFileSync(path.join(docs, 'draft.txt'), 'd');
  fs.writeFileSync(path.join(docs, 'taken.txt'), 't');
  await assert.rejects(host.rename(owner, path.join(docs, 'draft.txt'), 'taken.txt'), { code: 'EEXIST' });
  assert.equal(await host.rename(owner, path.join(docs, 'draft.txt'), 'final.txt'), path.join(docs, 'final.txt'));

  const [trashed] = await host.trash(owner, [path.join(docs, 'final.txt')]);
  assert.ok(trashed.ok);
  assert.ok(!fs.existsSync(path.join(docs, 'final.txt')));

  assert.deepEqual(await host.undo(owner), { undone: 1, failed: [] }); // the Trash
  assert.equal(fs.readFileSync(path.join(docs, 'final.txt'), 'utf8'), 'd');
  assert.deepEqual(await host.undo(owner), { undone: 1, failed: [] }); // the rename
  assert.ok(fs.existsSync(path.join(docs, 'draft.txt')));
  assert.deepEqual(await host.undo(owner), { undone: 1, failed: [] }); // the new folder, to the Trash
  assert.ok(!fs.existsSync(made));
  assert.ok(fs.existsSync(path.join(home, '.local', 'share', 'Trash', 'files', 'Taxes 2026')));
  assert.deepEqual(await host.undo(owner), { nothing: true, undone: 0, failed: [] });
});

test('what Files never changes: your home itself, Atmos\'s data, a folder holding it, the Trash\'s own folders', async () => {
  const { home, host, configHome } = setup();
  fs.writeFileSync(path.join(configHome, 'atmos', 'extension-approvals.json'), '{}');
  const results = await host.trash(owner, [home, path.join(configHome, 'atmos', 'extension-approvals.json'), configHome, '/etc/hostname', 'relative']);
  assert.deepEqual(results.map(result => [result.ok, result.code]), [[false, 'EACCES'], [false, 'EACCES'], [false, 'EACCES'], [false, 'EACCES'], [false, 'EINVAL']]);
  await assert.rejects(host.rename(owner, path.join(configHome, 'atmos'), 'gone'), { code: 'EACCES' });
  await assert.rejects(host.mkdir(owner, path.join(configHome, 'atmos'), 'x'), { code: 'EACCES' });
  fs.writeFileSync(path.join(home, 'x'), 'x');
  await host.trash(owner, [path.join(home, 'x')]);
  const inTrash = path.join(home, '.local', 'share', 'Trash', 'files', 'x');
  assert.equal((await host.trash(owner, [inTrash]))[0].code, 'EACCES');
  assert.ok(fs.existsSync(path.join(configHome, 'atmos', 'extension-approvals.json')));
});

test('the Trash listed, and restored from it (and that undone: back to the Trash)', async () => {
  const { home, host } = setup();
  const file = path.join(home, 'Pictures', 'cat.png');
  fs.writeFileSync(file, 'meow');
  await host.trash(owner, [file]);
  const listed = await host.trashList();
  assert.deepEqual(listed.map(item => [item.name, item.original, item.kind]), [['cat.png', file, 'file']]);
  const [restored] = await host.restore(owner, [{ trash: listed[0].trash, name: listed[0].name }]);
  assert.deepEqual(restored, { ok: true, path: file });
  assert.equal(fs.readFileSync(file, 'utf8'), 'meow');
  await host.undo(owner);
  assert.ok(!fs.existsSync(file));
  assert.equal((await host.trashList()).length, 1);
  assert.deepEqual(await host.restore(owner, [{ trash: '/etc', name: 'passwd' }, { trash: listed[0].trash, name: '../x' }]), [{ ok: false, code: 'ENOENT' }, { ok: false, code: 'EINVAL' }]);
});

test('a disk mounted inside your home: what\'s deleted on it shows in the Trash, and goes back', async () => {
  const { home, host } = setup({ mounted: at => `50 22 8:97 / ${at}/Games rw shared:13 - ext4 /dev/sdz9 rw` });
  const own = path.join(home, 'Games', `.Trash-${process.getuid()}`);
  for (const dir of ['files', 'info']) fs.mkdirSync(path.join(own, dir), { recursive: true });
  fs.writeFileSync(path.join(own, 'files', 'save.dat'), 'x');
  fs.writeFileSync(path.join(own, 'info', 'save.dat.trashinfo'), '[Trash Info]\nPath=save.dat\nDeletionDate=2026-12-31T12:00:00\n');
  const listed = await host.trashList();
  assert.deepEqual(listed.map(item => item.original), [path.join(home, 'Games', 'save.dat')]);
  assert.equal((await host.places()).drives.length, 0, 'not a drive of its own in the sidebar');
  assert.equal((await host.restore(owner, [{ trash: listed[0].trash, name: listed[0].name }]))[0].ok, true);
  assert.equal(fs.readFileSync(path.join(home, 'Games', 'save.dat'), 'utf8'), 'x');
});

test('a full disk: what the Trash had no room for, and only that, may be deleted for good', async () => {
  let full = true;
  const promises = { ...fs.promises, writeFile: async (file, ...rest) => {
    if (full && String(file).endsWith('.trashinfo')) throw Object.assign(new Error('No space left on device'), { code: 'ENOSPC' });
    return fs.promises.writeFile(file, ...rest);
  } };
  const { home, host } = setup({ files: { ...fs, promises } });
  const at = name => path.join(home, 'Documents', name);
  fs.mkdirSync(at('big')); fs.writeFileSync(at('big/film.mkv'), 'x');
  for (const name of ['a.txt', 'changed.txt', 'keep.txt']) fs.writeFileSync(at(name), 'x');
  assert.deepEqual(await host.eraseRefused(owner), [], 'nothing turned away: nothing to delete');
  const asked = await host.trash(owner, [at('big'), at('a.txt'), at('changed.txt'), '/etc/hostname']);
  assert.deepEqual(asked.map(result => result.code), ['ENOSPC', 'ENOSPC', 'ENOSPC', 'EACCES']);
  assert.ok(fs.existsSync(at('big/film.mkv')), 'nothing deleted yet');
  fs.renameSync(at('changed.txt'), at('was.txt')); fs.writeFileSync(at('changed.txt'), 'another'); // the first still there: no reused inode
  assert.deepEqual(await host.eraseRefused({ key: 8 }), [], 'not another window\'s');
  assert.deepEqual((await host.eraseRefused(owner)).map(result => result.code ?? 'gone'), ['gone', 'gone', 'ECHANGED']);
  assert.deepEqual(fs.readdirSync(path.join(home, 'Documents')).sort(), ['changed.txt', 'keep.txt', 'was.txt']);
  assert.deepEqual(await host.eraseRefused(owner), [], 'once');
  full = false;
  assert.ok((await host.trash(owner, [at('keep.txt')]))[0].ok);
});

test('Delete permanently and Empty Trash: only what the Trash lists; undo of the trashing then fails, harmlessly', async () => {
  const { home, host } = setup();
  const a = path.join(home, 'Pictures', 'a.png'), b = path.join(home, 'Pictures', 'b.png'), c = path.join(home, 'Pictures', 'c.png');
  for (const file of [a, b, c]) fs.writeFileSync(file, 'x');
  await host.trash(owner, [a]);
  let listed = await host.trashList();
  assert.deepEqual(await host.erase(owner, [{ trash: listed[0].trash, name: listed[0].name, id: listed[0].id }]), [{ ok: true }]);
  assert.equal((await host.trashList()).length, 0);
  assert.ok(!fs.existsSync(a));
  const undone = await host.undo(owner);
  assert.equal(undone.undone, 0);
  assert.ok(!fs.existsSync(a), 'nothing comes back from nowhere');
  // Never anything outside a Trash, whatever the window sends.
  assert.deepEqual(await host.erase(owner, [{ trash: path.join(home, 'Pictures'), name: 'b.png' }, { trash: listed[0].trash, name: '../../../../Pictures/b.png' }]), [{ ok: false, code: 'ENOENT' }, { ok: false, code: 'EINVAL' }]);
  assert.ok(fs.existsSync(b));
  await assert.rejects(host.erase(owner, []), { code: 'EINVAL' });
  await host.trash(owner, [b, c]);
  assert.equal((await host.trashList()).length, 2);
  assert.deepEqual(await host.emptyTrash(), [{ ok: true }, { ok: true }]);
  assert.equal((await host.trashList()).length, 0);
  assert.deepEqual(await host.emptyTrash(), []);
});

test('paste a copy, undo it: the copy to the Trash, the original untouched', async () => {
  const { home, host } = setup();
  const file = path.join(home, 'Documents', 'cv.pdf');
  fs.writeFileSync(file, 'cv');
  const plan = await host.plan(owner, [file], path.join(home, 'Pictures'), 'copy');
  const results = await host.paste(owner, plan.id, {}, () => {});
  assert.deepEqual(results.map(result => result.ok), [true]);
  assert.ok(host.canUndo(owner));
  await host.undo(owner);
  assert.ok(!fs.existsSync(path.join(home, 'Pictures', 'cv.pdf')));
  assert.equal(fs.readFileSync(file, 'utf8'), 'cv');
});

test('bookmarks: added, renamed and removed in GTK\'s file, its other lines kept', async () => {
  const { home, configHome, host } = setup();
  const file = path.join(configHome, 'gtk-3.0', 'bookmarks');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'sftp://server/ Server\n');
  await host.bookmark(path.join(home, 'Documents'));
  await host.renameBookmark(path.join(home, 'Documents'), 'Docs');
  assert.equal(fs.readFileSync(file, 'utf8'), `sftp://server/ Server\nfile://${home}/Documents Docs\n`);
  await host.unbookmark(path.join(home, 'Documents'));
  assert.equal(fs.readFileSync(file, 'utf8'), 'sftp://server/ Server\n');
});

test('bookmarks: two added at once are both kept', async () => {
  const { home, configHome, host } = setup();
  await Promise.all(['Documents', 'Pictures'].map(name => host.bookmark(path.join(home, name))));
  const text = fs.readFileSync(path.join(configHome, 'gtk-3.0', 'bookmarks'), 'utf8');
  assert.match(text, /Documents/);
  assert.match(text, /Pictures/);
});

test('bookmarks: one that can\'t be read is never written over; a link stays a link', async () => {
  const { home, configHome, host } = setup();
  const file = path.join(configHome, 'gtk-3.0', 'bookmarks'), real = path.join(home, 'dotfiles-bookmarks');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(real, 'sftp://server/ Server\n');
  fs.symlinkSync(real, file);
  await host.bookmark(path.join(home, 'Documents'));
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.match(fs.readFileSync(real, 'utf8'), /^sftp.*\nfile:.*Documents/);
  if (process.getuid() !== 0) {
    const kept = fs.readFileSync(real, 'utf8');
    fs.chmodSync(real, 0o200);
    await assert.rejects(host.bookmark(path.join(home, 'Pictures')), { code: 'EACCES' });
    fs.chmodSync(real, 0o600);
    assert.equal(fs.readFileSync(real, 'utf8'), kept);
  }
});

test('watching a folder: the names that changed, said once; closing the window stops it', async () => {
  const { home, host } = setup();
  const docs = path.join(home, 'Documents');
  const changes = [];
  await host.watch(owner, 'tab1', docs, change => changes.push(change));
  fs.writeFileSync(path.join(docs, 'new.txt'), 'n');
  fs.writeFileSync(path.join(docs, 'new.txt'), 'nn');
  const until = Date.now() + 2000;
  while (!changes.length && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(changes, [{ names: ['new.txt'] }]);
  host.closeOwner(owner);
  fs.writeFileSync(path.join(docs, 'later.txt'), 'l');
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(changes.length, 1);
});

test('a watch asked for and then let go (or asked again) before it was made is never made', async () => {
  const { home, host } = setup();
  const docs = path.join(home, 'Documents');
  const pics = path.join(home, 'Pictures');
  const said = { docs: [], pics: [], closed: [] };
  // Unwatched while its path was being checked (the tab closed as its folder finished listing).
  const asked = host.watch(owner, 'tab1', docs, change => said.closed.push(change));
  host.unwatch(owner, 'tab1');
  await asked;
  // Asked twice in a row (the tab moved on at once): only the second is watched.
  const first = host.watch(owner, 'tab2', docs, change => said.docs.push(change));
  const second = host.watch(owner, 'tab2', pics, change => said.pics.push(change));
  await Promise.all([first, second]);
  fs.writeFileSync(path.join(docs, 'd.txt'), 'd');
  fs.writeFileSync(path.join(pics, 'p.txt'), 'p');
  const until = Date.now() + 2000;
  while (!said.pics.length && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20));
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(said, { docs: [], pics: [{ names: ['p.txt'] }], closed: [] });
  host.closeOwner(owner);
});

test('without inotify, the folder is polled (its modification time)', async () => {
  const timers = [];
  let mtime = 1;
  const fakeFs = {
    watch: () => { throw Object.assign(new Error('no watches'), { code: 'ENOSPC' }); },
    stat: (_where, done) => done(null, { mtimeMs: mtime }),
  };
  const changes = [];
  const handle = createWatch({ fs: fakeFs, setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: () => {} })
    .watch('/x', change => changes.push(change));
  assert.ok(handle.polling());
  timers.shift().fn(); // the first look
  mtime = 2;
  timers.shift().fn(); // changed
  timers.find(timer => timer.ms === 150).fn();
  assert.deepEqual(changes, [{ all: true }]);
  handle.close();
});

test('copying onto FAT, exFAT or NTFS (from the mount table) uses cp\'s gentle flags; elsewhere cp -a', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-files-host-')));
  roots.push(root);
  const home = path.join(root, 'home');
  const stick = path.join(home, 'stick');
  const ntfs = path.join(home, 'windows');
  for (const dir of [stick, ntfs, path.join(home, 'docs')]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(home, 'docs', 'a.txt'), 'a');
  // A faked mount table: the stick vfat, the Windows partition through ntfs-3g (fuseblk).
  const mountinfo = [
    '22 1 259:2 / / rw shared:1 - ext4 /dev/nvme0n1p2 rw',
    `40 22 8:17 / ${stick.replace(/ /g, '\\040')} rw shared:5 - vfat /dev/sdb1 rw`,
    `41 22 8:18 / ${ntfs} rw shared:6 - fuseblk /dev/sdb2 rw`,
  ].join('\n');
  const calls = [];
  const recording = (file, args, options) => { calls.push(args); return spawn(file, args, options); };
  const host = createFilesHost({
    fs, spawn: recording, procIo: () => null, readMountinfo: async () => mountinfo,
    home, user: os.userInfo().username, uid: process.getuid(), userData: path.join(home, '.config', 'atmos'),
    thumbnails: path.join(home, '.cache', 'thumbnails'), dataHome: path.join(home, '.local', 'share'), configHome: path.join(home, '.config'),
  });
  for (const into of [stick, ntfs, path.join(home, 'docs')]) {
    const plan = await host.plan(owner, [path.join(home, 'docs', 'a.txt')], into, 'copy');
    assert.ok((await host.paste(owner, plan.id, {}, () => {}))[0].ok);
  }
  const gentle = ['-R', '--no-dereference', '--preserve=timestamps', '--reflink=auto', '--update=none-fail', '-T', '--'];
  assert.deepEqual(calls.map(args => args.slice(0, -2)), [gentle, gentle, ['-a', '--reflink=auto', '--update=none-fail', '-T', '--']]);
});

test('something in the Trash with no record of where it came from can\'t be restored', async () => {
  const { home, host } = setup();
  const files = path.join(home, '.local', 'share', 'Trash', 'files');
  fs.mkdirSync(files, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(home, '.local', 'share', 'Trash', 'info'), { mode: 0o700 });
  fs.writeFileSync(path.join(files, 'orphan'), 'o');
  const [listed] = await host.trashList();
  assert.deepEqual([listed.name, listed.damaged, listed.original], ['orphan', true, null]);
  assert.deepEqual(await host.restore(owner, [{ trash: listed.trash, name: listed.name }]), [{ ok: false, code: 'ENOINFO' }]);
});

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('the viewer\'s media: a token for an image (its content, not its name), served by it, gone with the window', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-files-host-')));
  roots.push(root);
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, 'Pictures'), { recursive: true });
  fs.writeFileSync(path.join(home, 'Pictures', 'dot.png'), PNG);
  fs.writeFileSync(path.join(home, 'Pictures', 'fake.jpg'), 'just text, named as a picture');
  const host = createFilesHost({
    fs, spawn, execFile, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(home, '.config', 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome: path.join(home, '.config'),
  });
  const shown = await host.media(owner, path.join(home, 'Pictures', 'dot.png'));
  assert.equal(shown.kind, 'image');
  assert.equal(shown.type, 'image/png');
  assert.match(shown.url, /^atmos-files:\/\/media\/[A-Za-z0-9_-]{32}$/);
  const answer = await host.serve(new Request(shown.url));
  assert.equal(answer.status, 200);
  const chunks = [];
  for await (const chunk of answer.stream) chunks.push(chunk);
  assert.deepEqual(Buffer.concat(chunks), PNG);
  await assert.rejects(host.media(owner, path.join(home, 'Pictures', 'fake.jpg')), { code: 'ENOTMEDIA' });
  await assert.rejects(host.media(owner, '/proc/self/environ'), { code: 'EACCES' });
  host.closeOwner(owner);
  assert.equal((await host.serve(new Request(shown.url))).status, 404, 'the window gone: its tokens too');
});

test('Set as Wallpaper: an image read whole, a video only checked, each by its first bytes and its real name; others refused', async () => {
  const { home, host } = setup();
  const pictures = path.join(home, 'Pictures');
  fs.writeFileSync(path.join(pictures, 'dot.jpg'), PNG); // a PNG named as a JPEG: an image all the same
  fs.writeFileSync(path.join(pictures, 'fake.png'), 'just text, named as a picture');
  fs.writeFileSync(path.join(pictures, 'clip.mp4'), Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(20)]));
  fs.writeFileSync(path.join(pictures, 'drawing.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  fs.writeFileSync(path.join(pictures, '.hidden.png'), PNG);
  fs.writeFileSync(path.join(pictures, 'noname'), PNG);
  fs.symlinkSync(path.join(pictures, 'dot.jpg'), path.join(pictures, 'link.png'));
  fs.symlinkSync(path.join(pictures, 'noname'), path.join(pictures, 'to-noname.png'));
  const image = await host.wallpaper(path.join(pictures, 'dot.jpg'));
  assert.deepEqual({ ...image, bytes: undefined }, { path: path.join(pictures, 'dot.jpg'), name: 'dot.jpg', type: 'image/png', bytes: undefined });
  assert.deepEqual(image.bytes, PNG);
  assert.equal((await host.wallpaper(path.join(pictures, 'link.png'))).path, path.join(pictures, 'dot.jpg'), 'a link: the file it leads to');
  assert.deepEqual(await host.wallpaper(path.join(pictures, 'clip.mp4')), { path: path.join(pictures, 'clip.mp4'), name: 'clip.mp4', type: 'video/mp4', video: true });
  for (const name of ['fake.png', 'drawing.svg', '.hidden.png', 'noname', 'to-noname.png']) {
    await assert.rejects(host.wallpaper(path.join(pictures, name)), { code: 'ENOTWALLPAPER' }, name);
  }
  await assert.rejects(host.wallpaper(pictures), { code: 'ENOTWALLPAPER' }, 'a folder');
  await assert.rejects(host.wallpaper('/proc/self/environ'), { code: 'EACCES' });
});

// ── Thumbnails and Space ──
const T = require('./files-thumbs.cjs');
const X = require('./files-sandbox.cjs');
function png(w, h) {
  const zlib = require('node:zlib');
  const chunk = (type, data) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.alloc((w * 3 + 1) * h, 0);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
function fakeSandbox({ delay = 10, answer = () => ({ ok: true, status: 0, stdout: png(128, 96) }) } = {}) {
  const calls = [];
  return { calls, run: async (fd, command) => { calls.push(command); await new Promise(resolve => setTimeout(resolve, delay)); return answer(command); } };
}
const until = async (check, ms = 5000) => {
  const t0 = Date.now();
  while (!check()) { assert.ok(Date.now() - t0 < ms, 'in time'); await new Promise(resolve => setTimeout(resolve, 10)); }
};

test('thumbnails: made in the sandbox, from the cache next time, by token only; a link has none; names checked; a tab\'s let go with it', async () => {
  const sandbox = fakeSandbox();
  const { home, host } = setup({ sandbox });
  const pics = path.join(home, 'Pictures');
  fs.writeFileSync(path.join(pics, 'a.png'), png(400, 300));
  fs.writeFileSync(path.join(pics, 'b.png'), png(300, 400));
  fs.writeFileSync(path.join(pics, 'notes.png'), 'text, named like a picture');
  fs.symlinkSync(path.join(pics, 'a.png'), path.join(pics, 'link.png'));
  const pushed = new Map();
  const answered = await host.thumbs(owner, 't1', pics, ['a.png', 'b.png', 'link.png', 'notes.png', '../Documents', 'x/y', '.', 'gone.png'], (name, url) => pushed.set(name, url));
  assert.deepEqual(answered, [{ name: 'link.png', url: null, state: 'none' }]);
  await until(() => pushed.size === 3);
  assert.equal(pushed.get('notes.png'), null, 'not a picture: none (and nothing run)');
  assert.equal(sandbox.calls.length, 2);
  assert.equal(sandbox.calls[0][0], 'ffmpeg');
  for (const name of ['a.png', 'b.png']) {
    assert.match(pushed.get(name), /^atmos-files:\/\/thumb\/[A-Za-z0-9_-]+$/);
    assert.ok(!pushed.get(name).includes('png') && !pushed.get(name).includes(home), 'a token, never a path');
    const answer = await host.serve(new Request(pushed.get(name)));
    assert.equal(answer.status, 200);
    assert.equal(answer.headers['Content-Type'], 'image/png');
    const chunks = [];
    for await (const chunk of answer.stream) chunks.push(chunk);
    const text = T.pngInfo(Buffer.concat(chunks)).text;
    assert.equal(text['Thumb::URI'], `file://${path.join(pics, name)}`);
  }
  assert.equal(fs.readdirSync(path.join(home, '.cache', 'thumbnails', 'normal')).length, 2);
  // Another tab, the same folder: from the cache, nothing run.
  const again = await host.thumbs(owner, 't2', pics, ['a.png'], () => assert.fail('nothing to make'));
  assert.equal(again[0].state, 'ready');
  assert.equal(sandbox.calls.length, 2);
  host.releaseThumbs(owner, 't1');
  assert.equal((await host.serve(new Request(pushed.get('a.png')))).status, 404, 't1 left: its tokens gone');
  const kept = await host.serve(new Request(again[0].url));
  assert.equal(kept.status, 200, 't2\'s kept');
  kept.stream.destroy();
  await assert.rejects(host.thumbs(owner, 't1', '/proc', ['x'], () => {}), { code: 'EACCES' });
});

test('thumbnails: one finished after its tab left the folder never reaches it (another file there may have that name)', async () => {
  const sandbox = fakeSandbox({ delay: 150 });
  const { home, host } = setup({ sandbox });
  const pics = path.join(home, 'Pictures'), docs = path.join(home, 'Documents');
  fs.writeFileSync(path.join(pics, 'same.png'), png(200, 100));
  fs.writeFileSync(path.join(docs, 'same.png'), 'not the same file');
  const pushed = [];
  await host.thumbs(owner, 't', pics, ['same.png'], (name, url) => pushed.push(['pics', name, url]));
  await until(() => sandbox.calls.length === 1);
  host.releaseThumbs(owner, 't');
  await host.thumbs(owner, 't', docs, [], (name, url) => pushed.push(['docs', name, url]));
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(pushed, []);
});

test('thumbnails: asked for, then let go (or asked again) before the ask was looked through: nothing made for it', async () => {
  const sandbox = fakeSandbox();
  const { home, host } = setup({ sandbox });
  const pics = path.join(home, 'Pictures');
  for (const name of ['a.png', 'b.png', 'c.png']) fs.writeFileSync(path.join(pics, name), png(64, 64));
  const pushed = [];
  // The tab left the folder (or closed) as it asked.
  const left = host.thumbs(owner, 't', pics, ['a.png', 'b.png'], name => pushed.push(name));
  host.releaseThumbs(owner, 't');
  assert.deepEqual(await left, []);
  // It scrolled: the newer range is what's made, not the older over it.
  const older = host.thumbs(owner, 'u', pics, ['a.png', 'b.png'], name => pushed.push(`old ${name}`));
  const newer = host.thumbs(owner, 'u', pics, ['c.png'], name => pushed.push(name));
  await Promise.all([older, newer]);
  await until(() => pushed.length === 1);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(pushed, ['c.png']);
  assert.equal(sandbox.calls.length, 1);
});

test('thumbnails: no sandbox here (another architecture, no bwrap): none made, nothing decoded, said once', async () => {
  const sandbox = fakeSandbox({ answer: () => ({ ok: false, error: 'EUNSUPPORTED' }) });
  const { home, host } = setup({ sandbox });
  const pics = path.join(home, 'Pictures');
  for (const name of ['a.png', 'b.png']) fs.writeFileSync(path.join(pics, name), png(64, 64));
  const warned = [];
  const warn = console.warn;
  console.warn = (...args) => warned.push(args.join(' '));
  try {
    const pushed = new Map();
    await host.thumbs(owner, 't', pics, ['a.png', 'b.png'], (name, url) => pushed.set(name, url));
    await until(() => pushed.size === 2);
    assert.deepEqual([...pushed.values()], [null, null]);
  } finally { console.warn = warn; }
  assert.equal(warned.length, 1);
  assert.ok(!warned[0].includes('a.png') && !warned[0].includes(home), 'never a name');
  const failDir = path.join(home, '.cache', 'thumbnails', 'fail', 'atmos-files-1');
  assert.equal(fs.existsSync(failDir) ? fs.readdirSync(failDir).length : 0, 0, 'no failure marker: tried again when it can');
});

test('an unreadable subfolder makes the measured bytes a lower bound', async () => {
  const { home, host } = setup({ files: { ...fs, promises: { ...fs.promises,
    async readdir(dir, options) {
      if (String(dir).endsWith('/private')) throw new Error('unreadable');
      return fs.promises.readdir(dir, options);
    },
  } } });
  const dir = path.join(home, 'Documents');
  fs.mkdirSync(path.join(dir, 'private'));
  fs.writeFileSync(path.join(dir, 'visible'), 'abc');
  const info = await host.folderInfo(dir);
  assert.equal(info.bytes, 3);
  assert.equal(info.capped, true);
});

test('Space on a folder: items, files, folders and bytes, links not followed; a big one whole, a slow one stopped after 2 s', async t => {
  const { home, host } = setup();
  const dir = path.join(home, 'Documents', 'project');
  fs.mkdirSync(path.join(dir, 'sub', 'deeper'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a'), 'x'.repeat(100));
  fs.writeFileSync(path.join(dir, 'sub', 'b'), 'x'.repeat(20));
  fs.writeFileSync(path.join(dir, 'sub', 'deeper', 'c'), 'x'.repeat(3));
  fs.symlinkSync('/usr', path.join(dir, 'usr'));
  assert.deepEqual(await host.folderInfo(dir), { items: 3, files: 4, folders: 2, bytes: 123, capped: false });
  const many = path.join(home, 'many');
  fs.mkdirSync(many);
  for (let n = 0; n < 20010; n++) fs.writeFileSync(path.join(many, String(n)), '');
  assert.deepEqual(await host.folderInfo(many), { items: 20010, files: 20010, folders: 0, bytes: 0, capped: false });
  let clock = 0;
  const slow = t.mock.method(Date, 'now', () => (clock += 500));
  const info = await host.folderInfo(many);
  slow.mock.restore();
  assert.equal(info.capped, true);
  assert.ok(info.files > 0 && info.files < 1000, `${info.files} counted`);
  await assert.rejects(host.folderInfo('/proc'), { code: 'EACCES' });
});

test('Space on a song: its tags read in the sandbox, untrusted (cleaned, cut short); not audio refused; a failed read says so', async () => {
  const tags = { format: { duration: '61.5', tags: { title: 'Night‮evil', ARTIST: 'Someone\u0000\u001b[31m', album: 'y'.repeat(300) } } };
  const sandbox = fakeSandbox({ answer: () => ({ ok: true, status: 0, stdout: Buffer.from(JSON.stringify(tags)) }) });
  const { home, host } = setup({ sandbox });
  const song = path.join(home, 'Documents', 'song.flac');
  fs.writeFileSync(song, Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(100)]));
  assert.deepEqual(await host.audioInfo(song), { title: 'Nightevil', artist: 'Someone[31m', album: 'y'.repeat(200), duration: 61.5 });
  assert.equal(sandbox.calls[0][0], 'ffprobe');
  assert.ok(sandbox.calls[0].includes('flac'), 'told the format');
  fs.writeFileSync(path.join(home, 'Documents', 'fake.mp3'), 'not audio');
  await assert.rejects(host.audioInfo(path.join(home, 'Documents', 'fake.mp3')), { code: 'ENOTAUDIO' });
  const { home: home2, host: host2 } = setup({ sandbox: fakeSandbox({ answer: () => ({ ok: false, status: 1 }) }) });
  fs.writeFileSync(path.join(home2, 'Documents', 's.flac'), Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(100)]));
  assert.equal((await host2.audioInfo(path.join(home2, 'Documents', 's.flac'))).unread, true);
});

const realSandbox = X.sandboxSupported() && ['bwrap', 'prlimit', 'ffmpeg', 'ffprobe'].every(command => require('node:child_process').spawnSync('sh', ['-c', `command -v ${command}`]).status === 0);
test('Space on a song, the real ffprobe in the real sandbox', { skip: !realSandbox && 'bwrap, prlimit or ffmpeg missing (or not x86_64)' }, async () => {
  const { home, host } = setup();
  const song = path.join(home, 'Documents', 'tone.flac');
  // A synthetic tone with tags, made here.
  const made = require('node:child_process').spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-metadata', 'title=Tone ‮A', '-metadata', 'artist=Atmos Test', song]);
  assert.equal(made.status, 0, String(made.stderr));
  const info = await host.audioInfo(song);
  assert.equal(info.title, 'Tone A');
  assert.equal(info.artist, 'Atmos Test');
  assert.ok(Math.abs(info.duration - 2) < 0.1);
});

test('A song\'s cover and shape, the real ffmpeg in the real sandbox: its own picture, else its folder\'s', { skip: !realSandbox && 'bwrap, prlimit or ffmpeg missing (or not x86_64)' }, async () => {
  const { home, host } = setup();
  const dir = path.join(home, 'Documents'), song = path.join(dir, 'tone.mp3'), owner = { key: 'one' };
  const run = (...args) => assert.equal(require('node:child_process').spawnSync('ffmpeg', ['-v', 'error', ...args]).status, 0);
  run('-f', 'lavfi', '-i', "aevalsrc='(0.1+0.7*gte(t,2))*sin(2*PI*330*t)':d=4", song);
  assert.equal(await host.audioCover(owner, song), null, 'no picture anywhere');
  run('-f', 'lavfi', '-i', 'color=red:s=100x100', '-frames:v', '1', path.join(dir, 'Cover.png'));
  assert.equal(T.pngInfo(await host.audioCover(owner, song)).width, 100, 'the folder\'s');
  const own = path.join(dir, 'own.mp3');
  run('-i', song, '-f', 'lavfi', '-i', 'color=blue:s=1000x1000', '-map', '0:a', '-map', '1:v', '-frames:v', '1', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic', own);
  assert.equal(T.pngInfo(await host.audioCover(owner, own)).width, 640, 'its own, no larger than it\'s shown');
  const shape = await host.audioShape(owner, song);
  assert.equal(shape.length, T.SHAPE_SLICES);
  assert.ok(shape[800] > 230 && shape[200] > 15 && shape[200] < 60, `${shape[200]} then ${shape[800]}`);
  assert.equal(await host.audioShape(owner, song), shape, 'kept');
  fs.writeFileSync(path.join(dir, 'fake.mp3'), 'not audio');
  await assert.rejects(host.audioShape(owner, path.join(dir, 'fake.mp3')), { code: 'ENOTAUDIO' });
});

test('"Show in folder" from elsewhere in Atmos: the folder it\'s in and its name there; gone, outside what Files reads, or nothing: refused', async () => {
  const { home, host } = setup();
  const file = path.join(home, 'Documents', 'report.pdf');
  fs.writeFileSync(file, '');
  fs.mkdirSync(path.join(home, 'Documents', 'Sub'));
  assert.deepEqual(await host.itemToShow(file), { folder: path.join(home, 'Documents'), select: 'report.pdf' });
  assert.deepEqual(await host.itemToShow(path.join(home, 'Documents', 'Sub')), { folder: path.join(home, 'Documents'), select: 'Sub' }, 'a folder: in its parent, chosen there');
  await assert.rejects(host.itemToShow(path.join(home, 'Documents', 'gone.pdf')), { code: 'ENOENT' });
  await assert.rejects(host.itemToShow('/proc/self/status'), { code: 'EACCES' });
  for (const bad of ['', 'relative/x', '/', `${home}/a\0b`, 7]) await assert.rejects(host.itemToShow(bad), { code: 'EINVAL' }, String(bad));
});

test('the picker: what was chosen, checked as Files checks anything it opens or makes', async () => {
  const { home, host } = setup();
  const docs = path.join(home, 'Documents');
  fs.writeFileSync(path.join(docs, 'a.txt'), 'a');
  fs.writeFileSync(path.join(docs, 'b.txt'), 'b');
  const open = { kind: 'open', multiple: false, directory: false, files: [] };
  assert.deepEqual(await host.pickChosen(open, { paths: [path.join(docs, 'a.txt')] }), [path.join(docs, 'a.txt')]);
  await assert.rejects(host.pickChosen(open, { paths: [path.join(docs, 'a.txt'), path.join(docs, 'b.txt')] }), { code: 'EINVAL' }, 'two, when one was asked for');
  assert.equal((await host.pickChosen({ ...open, multiple: true }, { paths: [path.join(docs, 'a.txt'), path.join(docs, 'b.txt')] })).length, 2);
  await assert.rejects(host.pickChosen(open, { paths: [docs] }), { code: 'EINVAL' }, 'a folder, when a file was asked for');
  assert.deepEqual(await host.pickChosen({ ...open, directory: true }, { paths: [docs] }), [docs]);
  await assert.rejects(host.pickChosen(open, { paths: ['/proc/self/status'] }), { code: 'EACCES' });
  await assert.rejects(host.pickChosen(open, { paths: [] }), { code: 'EINVAL' });
  assert.deepEqual(await host.pickChosen({ kind: 'save', files: [] }, { folder: docs, name: 'new.pdf' }), [path.join(docs, 'new.pdf')]);
  for (const name of ['../x', 'a/b', '', '..']) await assert.rejects(host.pickChosen({ kind: 'save', files: [] }, { folder: docs, name }), { code: 'EINVAL' }, name);
  await assert.rejects(host.pickChosen({ kind: 'save', files: [] }, { folder: '/proc', name: 'x' }), error => ['EACCES', 'ENOENT'].includes(error.code));
  assert.deepEqual(await host.pickChosen({ kind: 'save-files', files: ['one.txt', 'two.txt'] }, { folder: docs }), [path.join(docs, 'one.txt'), path.join(docs, 'two.txt')]);
});

test('the picker never hands an app what Atmos keeps (its data, its caches), by its path or through a link', async () => {
  const { home, configHome, host } = setup();
  const kept = path.join(configHome, 'atmos', 'clipboard.json');
  fs.writeFileSync(kept, '{"items":[]}');
  fs.writeFileSync(path.join(home, '.cache', 'thumbnails', 'x.png'), '');
  fs.symlinkSync(kept, path.join(home, 'Documents', 'innocent.json'));
  fs.symlinkSync(path.join(configHome, 'atmos'), path.join(home, 'Documents', 'folder'));
  const open = { kind: 'open', multiple: true, directory: false, files: [] };
  await assert.rejects(host.pickChosen(open, { paths: [kept] }), { code: 'ENOGIVE' });
  await assert.rejects(host.pickChosen(open, { paths: [path.join(home, '.cache', 'thumbnails', 'x.png')] }), { code: 'ENOGIVE' });
  await assert.rejects(host.pickChosen(open, { paths: [path.join(home, 'Documents', 'innocent.json')] }), { code: 'ENOGIVE' }, 'a link to it');
  await assert.rejects(host.pickChosen(open, { paths: [path.join(home, 'Documents', 'folder', 'clipboard.json')] }), { code: 'ENOGIVE' }, 'through a linked folder');
  await assert.rejects(host.pickChosen({ ...open, directory: true }, { paths: [path.join(configHome, 'atmos')] }), { code: 'ENOGIVE' }, 'the folder itself');
  // One of them is enough: none is given.
  fs.writeFileSync(path.join(home, 'Documents', 'mine.txt'), 'mine');
  await assert.rejects(host.pickChosen(open, { paths: [path.join(home, 'Documents', 'mine.txt'), kept] }), { code: 'ENOGIVE' });
  // What's yours, as before: beside it, and the folder it's in.
  assert.deepEqual(await host.pickChosen(open, { paths: [path.join(home, 'Documents', 'mine.txt')] }), [path.join(home, 'Documents', 'mine.txt')]);
  assert.deepEqual(await host.pickChosen({ ...open, directory: true }, { paths: [configHome] }), [configHome]);
});

test('readText: UTF-8 text with its size and time; a BOM said, binary and too big refused', async () => {
  const { home, host } = setup();
  const docs = path.join(home, 'Documents');
  fs.writeFileSync(path.join(docs, 'notes.md'), '# Hi\r\nthere\r\n');
  fs.writeFileSync(path.join(docs, 'bom.txt'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('é')]));
  fs.writeFileSync(path.join(docs, 'bin'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1, 2]));
  fs.writeFileSync(path.join(docs, 'latin1.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  fs.writeFileSync(path.join(docs, 'big.log'), Buffer.alloc(2 * 1024 * 1024 + 1, 0x61));
  const read = await host.readText(path.join(docs, 'notes.md'));
  assert.equal(read.text, '# Hi\r\nthere\r\n');
  assert.equal(read.bom, false);
  assert.equal(read.size, 13);
  assert.equal(read.writable, true);
  const bom = await host.readText(path.join(docs, 'bom.txt'));
  assert.deepEqual([bom.text, bom.bom], ['é', true]);
  for (const [name, code] of [['bin', 'ENOTTEXT'], ['latin1.txt', 'ENOTTEXT'], ['big.log', 'ETOOBIG']]) {
    await assert.rejects(host.readText(path.join(docs, name)), { code });
  }
  await assert.rejects(host.readText(docs), { code: 'ENOTTEXT' });
  await assert.rejects(host.readText('/proc/self/status'), { code: 'EACCES' });
});

test('writeText: in place (the same file), BOM kept, refused when it changed meanwhile unless forced', async () => {
  const { home, host } = setup();
  const file = path.join(home, 'Documents', 'a.txt');
  fs.writeFileSync(file, 'one');
  const inode = fs.statSync(file).ino;
  const read = await host.readText(file);
  const answer = await host.writeText(file, 'two', { seen: { size: read.size, mtime: read.mtime } });
  assert.equal(fs.readFileSync(file, 'utf8'), 'two');
  assert.equal(fs.statSync(file).ino, inode);
  assert.equal(answer.size, 3);
  // Changed by something else since: refused, then written when forced.
  fs.writeFileSync(file, 'someone else');
  await assert.rejects(host.writeText(file, 'three', { seen: answer }), { code: 'ECHANGED' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'someone else');
  await host.writeText(file, 'three', { force: true });
  assert.equal(fs.readFileSync(file, 'utf8'), 'three');
  // No `seen`: refused (never written blind).
  await assert.rejects(host.writeText(file, 'x'), { code: 'ECHANGED' });
  // A BOM put back.
  const now = fs.statSync(file);
  await host.writeText(file, 'é', { seen: { size: now.size, mtime: now.mtimeMs }, bom: true });
  assert.deepEqual([...fs.readFileSync(file)], [0xef, 0xbb, 0xbf, 0xc3, 0xa9]);
});

test('writeText: a disk that fills up part way leaves the text as it was, and says so', async () => {
  let room = Infinity;
  const open = async (...args) => {
    const handle = await fs.promises.open(...args);
    const write = handle.write.bind(handle);
    // At most 2 bytes at a time, as a write may, and none once there's no room.
    handle.write = async (data, from, length, at) => {
      if (room <= 0) { room = Infinity; throw Object.assign(new Error('full'), { code: 'ENOSPC' }); }
      room -= 2;
      return write(data, from, Math.min(2, length), at);
    };
    return handle;
  };
  const { home, host } = setup({ files: { ...fs, promises: { ...fs.promises, open } } });
  const file = path.join(home, 'Documents', 'a.txt');
  fs.writeFileSync(file, 'the old text');
  await host.writeText(file, 'short', { force: true });
  assert.equal(fs.readFileSync(file, 'utf8'), 'short', 'written whole however little each write takes');
  room = 6;
  await assert.rejects(host.writeText(file, 'something much longer', { force: true }), { code: 'ENOSPC' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'short');
});

test('writeText: never outside where Files changes things, nor a file you may not write', async () => {
  const { root, home, host } = setup();
  const outside = path.join(root, 'outside.txt');
  fs.writeFileSync(outside, 'x');
  const stat = fs.statSync(outside);
  await assert.rejects(host.writeText(outside, 'y', { seen: { size: stat.size, mtime: stat.mtimeMs } }), { code: 'EACCES' });
  const locked = path.join(home, 'Documents', 'locked.txt');
  fs.writeFileSync(locked, 'x', { mode: 0o444 });
  if (process.getuid() !== 0) {
    const read = await host.readText(locked);
    assert.equal(read.writable, false);
    await assert.rejects(host.writeText(locked, 'y', { seen: { size: read.size, mtime: read.mtime } }), { code: 'EACCES' });
  }
  assert.equal(fs.readFileSync(outside, 'utf8'), 'x');
});

test('rename: onto another name of the same file (a hard link) is refused, not said to be done', async () => {
  const { home, host } = setup();
  const docs = path.join(home, 'Documents');
  fs.writeFileSync(path.join(docs, 'a'), 'one');
  fs.linkSync(path.join(docs, 'a'), path.join(docs, 'b'));
  await assert.rejects(host.rename(owner, path.join(docs, 'a'), 'b'), { code: 'EEXIST' });
  assert.deepEqual(fs.readdirSync(docs).sort(), ['a', 'b']);
});
