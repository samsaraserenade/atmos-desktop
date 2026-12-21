'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('./files-paths.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const latin1 = text => Buffer.from(text, 'utf8').toString('latin1');
function folder() { return fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-files-paths-'))); }

test('a path from the window is absolute, normalised and bounded', () => {
  assert.equal(P.pathFromIpc('/home/me/./a/../b/'), '/home/me/b');
  assert.equal(P.pathFromIpc('//x///y'), '/x/y');
  assert.equal(P.pathFromIpc('/'), '/');
  assert.equal(P.pathFromIpc('/home/me/Ünïcode'), latin1('/home/me/Ünïcode'));
  for (const bad of ['relative/path', '', '/a\0b', '/a\uD800b', 42, null, { bytes: '!!' }, '/' + 'a'.repeat(256), '/' + 'a/'.repeat(2100)]) {
    assert.throws(() => P.pathFromIpc(bad), /Not a path|too long/, JSON.stringify(bad));
  }
  assert.equal(P.pathFromIpc('/../..'), '/');
});

test('a name that isn\'t UTF-8 crosses IPC as its bytes and comes back the same', () => {
  const raw = Buffer.from([0x2f, 0x74, 0x6d, 0x70, 0x2f, 0x66, 0xff, 0xfe, 0x2e, 0x74, 0x78, 0x74]); // /tmp/f\xff\xfe.txt
  const bytes = raw.toString('latin1');
  const sent = P.toIpc(bytes);
  assert.equal(typeof sent, 'object');
  assert.equal(sent.text, '/tmp/f��.txt');
  assert.equal(P.pathFromIpc(sent), bytes);
  assert.deepEqual(P.fsPath(P.pathFromIpc(sent)), raw);
  assert.equal(P.toIpc(latin1('/tmp/ok é')), '/tmp/ok é');
  assert.throws(() => P.pathFromIpc({ bytes: 'L3RtcC9hAGI=' }), /Not a path/); // "/tmp/a\0b"
  assert.throws(() => P.pathFromIpc({ bytes: 'L3RtcA' }), /Not a path/); // not canonical base64
});

test('a new name: text, not empty, no slash, no control characters, at most 255 bytes', () => {
  assert.equal(P.newName('Holiday 2026 ✈'), latin1('Holiday 2026 ✈'));
  assert.equal(P.newName('.hidden'), '.hidden');
  for (const bad of ['', '   ', '.', '..', 'a/b', 'line\nbreak', 'tab\there', 'del\u007f', 'é'.repeat(128), '\uD800', 7]) {
    assert.throws(() => P.newName(bad), /name|Not a name/, JSON.stringify(bad));
  }
  assert.equal(P.newName('é'.repeat(127)).length, 254);
});

test('the policy: write in your home and drives, never change a root, nor Atmos\'s own data', () => {
  const policy = P.createPolicy({
    writable: ['/home/me', '/run/media/me'],
    protected: ['/home/me/.config/atmos', '/home/me/.cache/thumbnails'],
  });
  assert.ok(policy.mayRead('/etc/hostname'));
  assert.ok(!policy.mayRead('/proc/self/environ'));
  assert.ok(!policy.mayRead('/sys'));
  assert.ok(!policy.mayRead('/dev/sda'));
  assert.ok(policy.mayRead('/devices-are-not-dev'));

  assert.ok(policy.mayWrite('/home/me'));
  assert.ok(policy.mayWrite('/home/me/Documents'));
  assert.ok(!policy.mayWrite('/home/meow'), 'a prefix isn\'t inside');
  assert.ok(!policy.mayWrite('/etc'));
  assert.ok(!policy.mayWrite('/tmp'));
  assert.ok(!policy.mayWrite('/home/me/.config/atmos'));
  assert.ok(!policy.mayWrite('/home/me/.config/atmos/extension-approvals.json'));
  assert.ok(policy.mayWrite('/run/media/me/USB'));

  assert.ok(policy.mayChange('/home/me/Documents/a.txt'));
  assert.ok(!policy.mayChange('/home/me'), 'your home itself');
  assert.ok(!policy.mayChange('/home/me/.config'), 'holds Atmos\'s data');
  assert.ok(!policy.mayChange('/home/me/.cache'), 'holds the thumbnails');
  assert.ok(!policy.mayChange('/home/me/.config/atmos/x'));
  assert.ok(!policy.mayChange('/run/media/me'), 'a root');
  assert.ok(policy.mayChange('/run/media/me/USB'));
  assert.ok(!policy.mayChange('/etc/passwd'));
  assert.ok(!P.createPolicy().mayWrite('/anything'));
});

test('default roots: home, your media folders, drives under /mnt; Atmos\'s data and the thumbnails protected', () => {
  const roots = P.defaultRoots({ home: '/home/me', user: 'me', userData: '/home/me/.config/atmos', thumbnails: '/home/me/.cache/thumbnails', drives: ['/mnt/games', '/data', '/mnt'] });
  assert.deepEqual(roots.writable, ['/home/me', '/run/media/me', '/media/me', '/mnt/games']);
  assert.deepEqual(roots.protected, ['/home/me/.config/atmos', '/home/me/.cache/thumbnails']);
  // The file index's folder: protected too when given.
  const withData = P.defaultRoots({ home: '/home/me', user: 'me', userData: '/home/me/.config/atmos', thumbnails: '/home/me/.cache/thumbnails', fileIndex: '/home/me/.local/share/atmos/files-index' });
  assert.deepEqual(withData.protected, ['/home/me/.config/atmos', '/home/me/.cache/thumbnails', '/home/me/.local/share/atmos/files-index']);
  const policy = P.createPolicy(withData);
  assert.ok(!policy.mayChange('/home/me/.local/share/atmos/files-index/index.sqlite'));
  assert.ok(policy.mayChange('/home/me/.local/share/atmos/Atmos.AppImage'), 'the rest of Atmos\'s data folder as before');
  assert.ok(!policy.mayGive('/home/me/.local/share/atmos/files-index/index.sqlite'), 'never copied out by a paste or a drop');
});

test('changing a symlink changes the link, never its target; a symlinked folder out of home is refused', async () => {
  const root = folder();
  const home = path.join(root, 'home');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(home); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret'), 's');
  fs.symlinkSync(path.join(outside, 'secret'), path.join(home, 'link'));
  fs.symlinkSync(outside, path.join(home, 'door'));
  const policy = P.createPolicy({ writable: [latin1(home)] });

  const link = await P.resolveChange(fs.promises, policy, path.join(home, 'link'));
  assert.equal(link.target, latin1(path.join(home, 'link')));
  assert.ok(link.stat.isSymbolicLink());

  await assert.rejects(P.resolveChange(fs.promises, policy, path.join(home, 'door', 'secret')), { code: 'EACCES' });
  await assert.rejects(P.resolveInto(fs.promises, policy, path.join(home, 'door')), { code: 'EACCES' });
  await assert.rejects(P.resolveChange(fs.promises, policy, path.join(home, '..', 'outside', 'secret')), { code: 'EACCES' });
  await assert.rejects(P.resolveChange(fs.promises, policy, home), { code: 'EACCES' });
  await assert.rejects(P.resolveChange(fs.promises, policy, '/'), { code: 'EACCES' });
  // Reading through the link is fine (it's yours to look at), and says where it really is.
  const read = await P.resolveRead(fs.promises, policy, path.join(home, 'door'));
  assert.equal(read.real, latin1(outside));
  assert.equal(read.path, latin1(path.join(home, 'door')));
  await assert.rejects(P.resolveRead(fs.promises, policy, '/proc/self'), { code: 'EACCES' });
});

test('renameNoReplace: a file linked at its new name and unlinked where it was, never over anything; a folder after a last check', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-norename-'));
  const at = name => Buffer.from(path.join(dir, name), 'utf8').toString('latin1');
  try {
    fs.writeFileSync(path.join(dir, 'a'), 'mine');
    const ino = fs.statSync(path.join(dir, 'a')).ino;
    await P.renameNoReplace(fs.promises, at('a'), at('b'));
    assert.equal(fs.existsSync(path.join(dir, 'a')), false);
    assert.equal(fs.statSync(path.join(dir, 'b')).ino, ino, 'the same file');
    assert.equal(fs.statSync(path.join(dir, 'b')).nlink, 1);
    // Something arrived at the name meanwhile (a download finishing): never replaced.
    fs.writeFileSync(path.join(dir, 'c'), 'theirs');
    await assert.rejects(P.renameNoReplace(fs.promises, at('b'), at('c')), { code: 'EEXIST' });
    assert.equal(fs.readFileSync(path.join(dir, 'c'), 'utf8'), 'theirs');
    assert.equal(fs.readFileSync(path.join(dir, 'b'), 'utf8'), 'mine');
    // A link is moved as itself, never followed.
    fs.symlinkSync('/etc/hostname', path.join(dir, 'l'));
    await P.renameNoReplace(fs.promises, at('l'), at('m'));
    assert.equal(fs.readlinkSync(path.join(dir, 'm')), '/etc/hostname');
    // Folders: renamed; an empty folder there is never replaced either.
    fs.mkdirSync(path.join(dir, 'd'));
    fs.mkdirSync(path.join(dir, 'e'));
    await assert.rejects(P.renameNoReplace(fs.promises, at('d'), at('e'), { folder: true }), { code: 'EEXIST' });
    await P.renameNoReplace(fs.promises, at('d'), at('f'), { folder: true });
    assert.ok(fs.statSync(path.join(dir, 'f')).isDirectory());
    // Where link() can't be used: renamed after the check.
    const noLink = { ...fs.promises, link: async () => { throw Object.assign(new Error('no'), { code: 'EPERM' }); } };
    await P.renameNoReplace(noLink, at('b'), at('g'));
    assert.equal(fs.readFileSync(path.join(dir, 'g'), 'utf8'), 'mine');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
