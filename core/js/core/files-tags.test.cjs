'use strict';
// Atmos Files' tags (files-tags.cjs): what a tag may be, reading and writing them on the files
// (the real attr tools, on files under the system's temp folder), the index mirroring them and
// answering #tag searches, and the main process's host refusing what can't take them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const T = require('./files-tags.cjs');
const Q = require('./files-search-query.cjs');
const { run } = require('./files-index-worker.cjs');
const { createFilesHost } = require('./files-host.cjs');

const bytes = text => Buffer.from(text, 'utf8').toString('latin1');
const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return true; await new Promise(resolve => setTimeout(resolve, 25)); }
  return false;
};
function tempDir(t, prefix = 'atmos-tags-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const setAttr = (file, text) => execFileSync('/usr/bin/setfattr', ['-n', T.ATTR, '-v', `0x${Buffer.from(text).toString('hex')}`, '--', file]);
const getAttr = file => { try { return execFileSync('/usr/bin/getfattr', ['-n', T.ATTR, '--only-values', '--', file], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return null; } };

test('what a tag may be: lower case, single spaces, no comma, quote, control or direction character, not -x or ##x', () => {
  assert.equal(T.cleanTag('  Open   World '), 'open world');
  assert.equal(T.cleanTag('#Racing'), 'racing', 'a typed # is the search’s, not the tag’s');
  assert.equal(T.cleanTag('series:Forza'), 'series:forza');
  assert.equal(T.cleanTag('Ä̈'.normalize('NFD')), 'ä̈'.normalize('NFC'), 'NFC');
  for (const bad of ['', '   ', '#', 'a,b', 'say "hi"', '-old', '##x', 'bell\u0007', 'evil‮txt', 'x'.repeat(65), 42, null]) {
    assert.equal(T.cleanTag(bad), null, JSON.stringify(bad));
  }
  assert.equal(T.cleanTag('x'.repeat(64)), 'x'.repeat(64));
  assert.deepEqual(T.cleanTags(['B', 'a', 'b', ',', 'A ']), ['b', 'a'], 'once each, in order, what can’t be one dropped');
  assert.equal(T.cleanTags(Array.from({ length: 100 }, (_, i) => `t${i}`)).length, T.MAX_TAGS);
});

test('another program’s value is read the same way; a value is written as hex', () => {
  assert.deepEqual(T.parseValue(Buffer.from('Holiday,Beach, beach ,,ünïcode')), ['holiday', 'beach', 'ünïcode']);
  assert.equal(T.hexValue(['a', 'b c']), `0x${Buffer.from('a,b c').toString('hex')}`);
  assert.throws(() => T.changed(Array.from({ length: 64 }, (_, i) => `t${i}`), { add: ['one more'] }), { code: 'ETOOMANY' });
  assert.deepEqual(T.changed(['a', 'b'], { add: ['c', 'a'], remove: ['b'] }), ['a', 'c']);
});

test('getfattr’s dump: names with a backslash or a newline (\\ooo) back to their bytes', () => {
  const dump = [
    '# file: /h/a b', `${T.ATTR}=0x${Buffer.from('x,y').toString('hex')}`, '',
    '# file: /h/back\\134slash', `${T.ATTR}=0x${Buffer.from('z').toString('hex')}`, '',
    '# file: /h/nl\\012x', `${T.ATTR}=0x${Buffer.from('n').toString('hex')}`, '',
    '# file: /h/odd', `${T.ATTR}="not hex"`, '',
  ].join('\n');
  const found = T.parseDump(dump);
  assert.deepEqual([...found], [['/h/a b', ['x', 'y']], ['/h/back\\slash', ['z']], ['/h/nl\nx', ['n']]]);
});

test('on real files: one file’s tags through a descriptor; many read at once by path', async t => {
  const dir = tempDir(t);
  const file = path.join(dir, 'photo.jpg');
  fs.writeFileSync(file, 'x');
  const io = T.createTagIo({ spawn });
  const withFd = async (where, fn) => { const handle = await fs.promises.open(where, fs.constants.O_RDONLY); try { return await fn(handle.fd); } finally { await handle.close(); } };
  assert.deepEqual(await withFd(file, fd => io.read(fd)), [], 'none yet');
  assert.deepEqual(await withFd(file, fd => io.write(fd, ['Beach', 'holiday'])), ['beach', 'holiday']);
  assert.equal(getAttr(file), 'beach,holiday', 'KDE’s format: comma-separated');
  assert.deepEqual(await withFd(file, fd => io.read(fd)), ['beach', 'holiday']);
  assert.deepEqual(await withFd(file, fd => io.write(fd, [])), []);
  assert.equal(getAttr(file), null, 'none: the attribute removed');
  assert.deepEqual(await withFd(file, fd => io.write(fd, [])), [], 'removing none is fine');
  // A folder too.
  fs.mkdirSync(path.join(dir, 'Game'));
  await withFd(path.join(dir, 'Game'), fd => io.write(fd, ['racing']));
  assert.equal(getAttr(path.join(dir, 'Game')), 'racing');

  // Many at once, odd names included.
  const names = ['a b.png', 'back\\slash', 'nl\nx', 'plain', 'untagged', '-dash'];
  for (const name of names) fs.writeFileSync(path.join(dir, name), 'x');
  for (const name of names.filter(name => name !== 'untagged')) setAttr(path.join(dir, name), `${name.length},Shared`);
  const found = T.readMany(names.map(name => bytes(path.join(dir, name))), { execFileSync });
  for (const name of ['a b.png', 'back\\slash', 'nl\nx', 'plain']) assert.deepEqual(found.get(bytes(path.join(dir, name))), [String(name.length), 'shared'], name);
  assert.equal(found.has(bytes(path.join(dir, 'untagged'))), false);
  assert.deepEqual(T.readMany([], { execFileSync }), new Map());
  assert.equal(T.sayable(bytes('/a/ok')), true);
  assert.equal(T.sayable('/a/\xff\xfe'), false, 'not UTF-8: left out');
});

test('a search’s #tags: #x, -#x, #"two words"; a quoted "#name" is a name', () => {
  const spec = Q.parseQuery('#Racing -#old #"open world" forza');
  assert.deepEqual(spec.tags, { include: ['racing', 'open world'], exclude: ['old'] });
  assert.deepEqual(spec.terms.map(term => term.text), ['forza']);
  assert.deepEqual(Q.parseQuery('"#hash"').terms.map(term => term.text), ['#hash']);
  assert.deepEqual(Q.parseQuery('#a,b').problems, ['#a,b']);
});

test('the index mirrors tags: read off the files between passes, set by Files, searched with #tags', async t => {
  const dir = tempDir(t);
  const data = tempDir(t, 'atmos-tags-data-');
  const file = rel => { const full = path.join(dir, rel); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, 'x'); return full; };
  const a = file('Pictures/beach.jpg'), b = file('Pictures/forest.jpg'), c = file('Games/forza.txt');
  fs.mkdirSync(path.join(dir, 'Games', 'Forza Horizon'));
  setAttr(a, 'holiday,beach'); setAttr(b, 'holiday'); setAttr(path.join(dir, 'Games', 'Forza Horizon'), 'racing,open world');
  const replies = new Map();
  let nextId = 1;
  const index = run({ root: bytes(dir), file: path.join(data, 'index.sqlite'), exclude: [] }, message => { if (message.type === 'reply') replies.set(message.id, message); });
  t.after(() => index.stop());
  const ask = async (op, args = {}) => {
    const id = nextId++;
    index.message({ type: 'request', id, op, args });
    assert.ok(await until(() => replies.has(id)));
    const reply = replies.get(id);
    assert.ok(reply.ok, `${op}: ${reply.code}`);
    return reply.value;
  };
  assert.ok(await until(() => index.status.state === 'ready'));
  assert.ok(await until(async () => (await ask('tags')).length === 4), 'read off the files after the first pass');
  assert.deepEqual(await ask('tags'), [{ tag: 'beach', count: 1 }, { tag: 'holiday', count: 2 }, { tag: 'open world', count: 1 }, { tag: 'racing', count: 1 }]);

  const names = async query => (await ask('search', { query })).items.map(item => path.basename(Buffer.from(item.path, 'latin1').toString())).sort();
  assert.deepEqual(await names('#holiday'), ['beach.jpg', 'forest.jpg']);
  assert.deepEqual(await names('#holiday -#beach'), ['forest.jpg']);
  assert.deepEqual(await names('#holiday forest'), ['forest.jpg'], 'tags and words together');
  assert.deepEqual(await names('#"open world"'), ['Forza Horizon'], 'a folder takes tags too');
  assert.deepEqual(await names('#nothing'), []);
  assert.deepEqual(await names('forza -#racing'), ['forza.txt'], 'only a "not"');

  // What Files writes is mirrored at once, by the file's identity.
  setAttr(c, 'racing');
  const stat = fs.statSync(c);
  assert.deepEqual(await ask('set-tags', { items: [{ dev: stat.dev, ino: stat.ino, tags: ['Racing', 'bad,tag'] }] }), { found: 1 });
  assert.deepEqual(await names('#racing'), ['Forza Horizon', 'forza.txt']);
  assert.deepEqual(await ask('set-tags', { items: [{ dev: stat.dev, ino: stat.ino, tags: [] }] }), { found: 1 });
  assert.deepEqual(await names('#racing'), ['Forza Horizon']);

  // A file new to the index: its tags read too (a pass that added something reads on from where it was).
  const d = file('Pictures/new.jpg');
  setAttr(d, 'beach');
  index.message({ type: 'rescan' });
  assert.ok(await until(async () => (await names('#beach')).length === 2), 'a new file’s tags read');
});

test('the host: tags read and written on a checked file; links, the Trash and Atmos’s own refused', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-tags-host-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const configHome = path.join(home, '.config');
  for (const dir of ['Pictures', '.config/atmos', '.cache/thumbnails', '.local/share/Trash/files']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  const host = createFilesHost({
    fs, spawn, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(configHome, 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome,
  });
  const photo = path.join(home, 'Pictures', 'a.jpg');
  fs.writeFileSync(photo, 'x');
  fs.symlinkSync(photo, path.join(home, 'Pictures', 'link.jpg'));
  fs.writeFileSync(path.join(home, '.local/share/Trash/files', 'gone.txt'), 'x');
  fs.writeFileSync(path.join(configHome, 'atmos', 'secret.json'), '{}');

  const [first] = await host.setTags([photo], { add: ['Beach', 'holiday'] });
  assert.deepEqual([first.ok, first.tags, first.changed, first.ino], [true, ['beach', 'holiday'], true, fs.statSync(photo).ino]);
  assert.equal(getAttr(photo), 'beach,holiday');
  const [again] = await host.setTags([photo], { add: ['beach'] });
  assert.equal(again.changed, false, 'nothing new: not written');
  const [less] = await host.setTags([photo], { remove: ['holiday'] });
  assert.deepEqual(less.tags, ['beach']);
  assert.deepEqual((await host.tagsOf([photo]))[0].tags, ['beach']);

  const refused = await host.setTags([path.join(home, 'Pictures', 'link.jpg'), path.join(home, '.local/share/Trash/files', 'gone.txt'), path.join(configHome, 'atmos', 'secret.json'), path.join(home, 'nope.jpg')], { add: ['x'] });
  assert.deepEqual(refused.map(item => [item.ok, item.code]), [[false, 'ENOTSUP'], [false, 'EACCES'], [false, 'EACCES'], [false, 'ENOENT']]);
  assert.equal(getAttr(photo), 'beach', 'the link’s file untouched');
  await assert.rejects(host.setTags([photo], { add: [',', '#'] }), { code: 'EINVAL' }, 'no tag in it');
  await assert.rejects(host.setTags([], { add: ['x'] }), { code: 'EINVAL' });
});

test('"Tag everything inside": every file under a folder, in batches; hidden ones, links and what had it already left alone', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-tags-inside-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const configHome = path.join(home, '.config');
  for (const dir of ['Trip/day 1', 'Trip/day 2', 'Trip/.cache', '.config/atmos', '.cache/thumbnails']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  const host = createFilesHost({
    fs, spawn, execFile: require('node:child_process').execFile, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(configHome, 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome,
  });
  const files = [];
  for (let n = 0; n < 450; n++) { const file = path.join(home, 'Trip', n % 2 ? 'day 1' : 'day 2', `p ${n}.jpg`); fs.writeFileSync(file, 'x'); files.push(file); }
  fs.writeFileSync(path.join(home, 'Trip', 'notes\\odd.txt'), 'x'); files.push(path.join(home, 'Trip', 'notes\\odd.txt'));
  fs.writeFileSync(path.join(home, 'Trip', '.hidden.jpg'), 'x');
  fs.writeFileSync(path.join(home, 'Trip', '.cache', 'thumb.png'), 'x');
  const outside = path.join(root, 'outside.jpg');
  fs.writeFileSync(outside, 'x');
  fs.symlinkSync(outside, path.join(home, 'Trip', 'link.jpg'));
  setAttr(files[0], 'trip,beach');
  setAttr(files[1], 'Old');

  const done = await host.tagInside(path.join(home, 'Trip'), { add: ['Trip'] });
  assert.deepEqual([done.tagged, done.already, done.failed, done.capped], [files.length - 1, 1, 0, false]);
  assert.equal(done.items.length, files.length - 1);
  assert.ok(done.items.every(item => Number.isSafeInteger(item.ino) && item.tags.includes('trip')));
  assert.equal(getAttr(files[0]), 'trip,beach', 'had it: untouched');
  assert.equal(getAttr(files[1]), 'old,trip', 'another program’s tag kept (cleaned), ours added');
  assert.equal(getAttr(files[300]), 'trip');
  assert.equal(getAttr(path.join(home, 'Trip', 'notes\\odd.txt')), 'trip', 'a backslash in a name');
  assert.equal(getAttr(path.join(home, 'Trip', '.hidden.jpg')), null, 'hidden: left out');
  assert.equal(getAttr(path.join(home, 'Trip', '.cache', 'thumb.png')), null, 'a hidden folder: not walked');
  assert.equal(getAttr(outside), null, 'a link: not followed');
  assert.equal(getAttr(path.join(home, 'Trip')), null, 'the folder itself: not tagged');
  await assert.rejects(host.tagInside(files[2], { add: ['x'] }), { code: 'ENOTDIR' });
  await assert.rejects(host.tagInside(path.join(home, 'Trip'), { add: [','] }), { code: 'EINVAL' });
  await assert.rejects(host.tagInside(path.join(configHome, 'atmos'), { add: ['x'] }), { code: 'EACCES' }, 'Atmos’s own');
});

test('the index read the tags again after starting over (a move to another disk): its old mark doesn\'t stop it', async t => {
  const dir = tempDir(t);
  const data = tempDir(t, 'atmos-tags-data-');
  const file = path.join(dir, 'Pictures', 'rev.png');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  setAttr(file, 'rev');
  // An index left by another disk: its mark far past any entry this one will number.
  const { openStore } = require('./files-index-store.cjs');
  const old = openStore(path.join(data, 'index.sqlite'));
  old.setMeta('tagsReadTo', 776268);
  old.setMeta('tagsReadRoot', '1:2');
  old.close();
  const replies = new Map();
  const index = run({ root: bytes(dir), file: path.join(data, 'index.sqlite'), exclude: [] }, message => { if (message.type === 'reply') replies.set(message.id, message); });
  t.after(() => index.stop());
  let id = 0;
  const tags = async () => { const n = ++id; index.message({ type: 'request', id: n, op: 'tags', args: {} }); await until(() => replies.has(n)); return replies.get(n).value; };
  assert.ok(await until(async () => (await tags()).length === 1), 'read from the start again');
  assert.deepEqual(await tags(), [{ tag: 'rev', count: 1 }]);
});
