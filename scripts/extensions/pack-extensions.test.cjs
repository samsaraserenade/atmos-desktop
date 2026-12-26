'use strict';
// pack:extensions and the AppImage: the signed index names it, a release
// can't forget it, and what it writes is what an installed Atmos accepts
// (the manager reads the index, the updater downloads, checks and puts it in place).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { trustedKeyEntry, loadTrustedKeys, checkIndexSignature } = require('../../core/js/core/extension-signing.cjs');
const { createExtensionManager } = require('../../core/js/core/extension-manager.cjs');
const { createAtmosUpdater } = require('../../core/js/core/atmos-update.cjs');

const repo = path.resolve(__dirname, '../..');
const script = path.join(__dirname, 'pack-extensions.cjs');

/** A tree to pack (one plugin, Atmos 1.2.3) and a key outside the repo. */
function world(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-pack-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const from = path.join(dir, 'public');
  const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
  fs.mkdirSync(path.join(from, 'plugins', 'hello'), { recursive: true });
  fs.writeFileSync(path.join(from, 'package.json'), JSON.stringify({ ...pkg, version: '1.2.3' }));
  fs.writeFileSync(path.join(from, 'release.json'), JSON.stringify({ plugins: ['hello'], services: [] }));
  fs.writeFileSync(path.join(from, 'plugins', 'hello', 'extension.json'), JSON.stringify({
    id: 'hello', name: 'Hello', version: '1.0.0', publisher: 'atmos', apiVersion: 4, displayName: 'Hello',
  }));
  fs.writeFileSync(path.join(from, 'plugins', 'hello', 'index.js'), 'export default {};\n');
  const key = crypto.generateKeyPairSync('ed25519');
  const keyFile = path.join(dir, 'key.pem');
  fs.writeFileSync(keyFile, key.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'test' }));
  const trusted = path.join(dir, 'trusted-keys.json');
  fs.writeFileSync(trusted, JSON.stringify({ format: 1, keys: [trustedKeyEntry(key.publicKey)] }));
  const out = path.join(dir, 'out');
  const pack = (...extra) => spawnSync(process.execPath, [script, '--from', from, '--out', out, '--key', keyFile, '--untrusted', '--any-tests', '--previous', path.join(dir, 'none'), ...extra], {
    encoding: 'utf8', env: { ...process.env, ATMOS_SIGNING_PASSPHRASE: 'test' },
  });
  const index = () => JSON.parse(fs.readFileSync(path.join(out, 'index.json'), 'utf8'));
  const archPackage = (app, version = '1.2.3', newest = null) => {
    fs.mkdirSync(out, { recursive: true });
    const tree = path.join(dir, 'tree');
    fs.mkdirSync(path.join(tree, 'usr/lib/atmos'), { recursive: true });
    fs.writeFileSync(path.join(tree, 'usr/lib/atmos/Atmos.AppImage'), app);
    const named = spawnSync('bsdtar', ['-cf', '-', 'usr'], { cwd: tree }).stdout;
    for (const file of fs.readdirSync(out)) if (file.endsWith('.pkg.tar.zst')) fs.rmSync(path.join(out, file));
    fs.writeFileSync(path.join(out, `atmos-desktop-${version}-1-x86_64.pkg.tar.zst`), named);
    fs.writeFileSync(path.join(out, 'atmos-desktop-x86_64.pkg.tar.zst'), newest || named);
  };
  const appImage = bytes => {
    fs.mkdirSync(path.join(from, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(from, 'dist', 'Atmos-1.2.3.AppImage'), bytes);
    archPackage(bytes);
  };
  return { dir, from, out, pack, index, appImage, archPackage, publicKey: key.publicKey, trustedKeys: loadTrustedKeys([trusted]) };
}

test('a release without its AppImage stops; --no-appimage packs without one', t => {
  const w = world(t);
  const run = w.pack();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /no AppImage at .*Atmos-1\.2\.3\.AppImage/);
  assert.equal(fs.existsSync(path.join(w.out, 'index.json')), false);

  assert.equal(w.pack('--no-appimage').status, 0);
  assert.deepEqual(w.index().core, { version: '1.2.3' });
});

test('the AppImage is named in the signed index, and an installed Atmos puts it in place', async t => {
  const w = world(t);
  const image = crypto.randomBytes(250 * 1024);
  w.appImage(image);
  const run = w.pack();
  assert.equal(run.status, 0, run.stderr);
  const index = w.index();
  const linux = { file: 'Atmos-1.2.3.AppImage', size: image.length, sha256: crypto.createHash('sha256').update(image).digest('hex'), platform: 'linux', arch: 'x64' };
  assert.deepEqual(index.core, { version: '1.2.3', installers: [linux] }, 'no "installer": nothing for Windows any more');
  assert.ok(fs.readFileSync(path.join(w.out, 'Atmos-1.2.3.AppImage')).equals(image));
  assert.equal(checkIndexSignature(index, w.trustedKeys).ok, true, 'the AppImage entry is signed with the rest');

  // An AppImage of Atmos 1.2.2: offered, downloaded, checked, put in place on quit.
  const userData = path.join(w.dir, 'user');
  const manager = createExtensionManager({
    userData, installedRoot: kind => path.join(userData, kind), trustedKeys: w.trustedKeys, extraSources: [w.out], appVersion: '1.2.2',
  });
  const status = await manager.checkForUpdates();
  assert.equal(status.core.available, '1.2.3');
  const target = path.join(w.dir, 'bin', 'Atmos.AppImage');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'Atmos 1.2.2');
  const updater = createAtmosUpdater({
    appVersion: '1.2.2', stateFile: path.join(userData, 'atmos-update.json'), downloadDir: path.join(w.dir, 'downloads'),
    install: { appImage: target }, platform: 'linux', arch: 'x64', warn() {},
    download: async () => { throw new Error('a folder source is copied, not downloaded'); },
  });
  assert.equal(await updater.consider(status.core.offer), true);
  assert.equal(updater.installOnQuit(), true);
  assert.ok(fs.readFileSync(target).equals(image));

  // The next run without one (--no-appimage) clears the old one from <out>, and older leftovers with it.
  fs.writeFileSync(path.join(w.out, 'Atmos-1.2.2.AppImage'), 'stale');
  assert.equal(w.pack('--no-appimage').status, 0);
  assert.deepEqual(fs.readdirSync(w.out).filter(name => name.endsWith('.AppImage')), [], 'no AppImage left beside an index that names none');
  assert.deepEqual(w.index().core, { version: '1.2.3' });
});

test('--appimage names one elsewhere; one that doesn\'t exist stops the run', t => {
  const w = world(t);
  const elsewhere = path.join(w.dir, 'built.AppImage');
  fs.writeFileSync(elsewhere, 'first');
  w.archPackage('first');
  assert.equal(w.pack('--appimage', elsewhere).status, 0);
  assert.equal(w.index().core.installers[0].file, 'Atmos-1.2.3.AppImage');
  assert.equal(w.index().core.installers[0].size, 5);
  const missing = w.pack('--appimage', path.join(w.dir, 'missing.AppImage'));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no AppImage at/);
});

test('a missing AppImage stops the run before anything already there is cleared', t => {
  const w = world(t);
  w.appImage(Buffer.from('first'));
  assert.equal(w.pack().status, 0);
  const before = fs.readdirSync(w.out).sort();
  fs.rmSync(path.join(w.from, 'dist'), { recursive: true });
  assert.equal(w.pack().status, 1);
  assert.deepEqual(fs.readdirSync(w.out).sort(), before, 'the last good output is left as it was');
});

test('an AppImage older than the last commit in --from is refused (built before publishing)', t => {
  const w = world(t);
  w.appImage(Buffer.from('old build'));
  const old = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(path.join(w.from, 'dist', 'Atmos-1.2.3.AppImage'), old, old);
  const git = (...args) => spawnSync('git', args, { cwd: w.from, encoding: 'utf8' });
  git('init', '-q');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '-A');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'published');
  const run = w.pack();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Atmos-1\.2\.3\.AppImage is older than the last commit/);
  assert.equal(w.pack('--any-appimage').status, 0);
});

test('a file git ignores inside an extension stops the run (a .env or a key never signed into a package); one a build filter leaves out doesn\'t', t => {
  const w = world(t);
  const git = (...args) => spawnSync('git', args, { cwd: w.from, encoding: 'utf8' });
  if (git('init', '-q').status !== 0) return t.skip('no git');
  fs.writeFileSync(path.join(w.from, '.gitignore'), '.env\n*.pem\nnode_modules/\n');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'release');
  fs.mkdirSync(path.join(w.from, 'plugins', 'hello', 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(w.from, 'plugins', 'hello', 'node_modules', 'x', 'index.js'), '');
  assert.equal(w.pack('--no-appimage').status, 0, 'node_modules is left out by the build filter');
  fs.writeFileSync(path.join(w.from, 'plugins', 'hello', '.env'), 'SECRET=1');
  const run = w.pack('--no-appimage');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /files git ignores would be packed: plugins\/hello\/\.env/);
  assert.match(run.stderr, /pack: /);
  assert.equal(w.pack('--no-appimage', '--allow-dirty').status, 1, '--allow-dirty doesn\'t let it through');
});

test('the signed index names the commit --from is checked out at (its own checkout only)', t => {
  const w = world(t);
  const git = (...args) => spawnSync('git', args, { cwd: w.from, encoding: 'utf8' });
  if (git('init', '-q').status !== 0) return t.skip('no git');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'release');
  const head = git('rev-parse', 'HEAD').stdout.trim();
  const run = w.pack('--no-appimage');
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(w.index().core, { version: '1.2.3', commit: head });
  assert.equal(checkIndexSignature(w.index(), w.trustedKeys).ok, true, 'the commit is signed with the rest');
  // A folder inside a checkout isn't that checkout's commit.
  const inner = path.join(w.from, 'inner');
  fs.mkdirSync(inner);
  fs.copyFileSync(path.join(w.from, 'package.json'), path.join(inner, 'package.json'));
  const { coreOf } = require('./pack-extensions.cjs');
  assert.deepEqual(coreOf(inner), { version: '1.2.3' });
});

test('an unreachable previous index stops the run before anything is written; --offline packs without comparing', t => {
  const w = world(t);
  const unreachable = 'https://127.0.0.1:9/';
  const pack = (...extra) => spawnSync(process.execPath, [script, '--from', w.from, '--out', w.out, '--key', path.join(w.dir, 'key.pem'), '--untrusted', '--any-tests', '--no-appimage', '--previous', unreachable, ...extra], {
    encoding: 'utf8', env: { ...process.env, ATMOS_SIGNING_PASSPHRASE: 'test' },
  });
  const stopped = pack();
  assert.equal(stopped.status, 1);
  assert.match(stopped.stderr, /couldn't read the previous index at https:\/\/127\.0\.0\.1:9\/.*--offline/);
  assert.equal(fs.existsSync(w.out) && fs.readdirSync(w.out).length > 0, false, 'nothing written');
  const offline = pack('--offline');
  assert.equal(offline.status, 0, offline.stderr);
  assert.match(offline.stdout, /versions not compared \(--offline\)/);
  assert.equal(w.index().packages.length, 1);
});

test('the shell released alone (28 Oct): no packages, yet the signed index names Atmos and its AppImage; ids or --all naming none still stop', t => {
  const w = world(t);
  fs.writeFileSync(path.join(w.from, 'release.json'), JSON.stringify({ plugins: [], services: [] }));
  const image = crypto.randomBytes(120 * 1024);
  w.appImage(image);
  const run = w.pack();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /no extensions released/);
  const index = w.index();
  assert.deepEqual(index.packages, []);
  assert.equal(index.core.version, '1.2.3');
  assert.deepEqual(index.core.installers.map(item => item.file), ['Atmos-1.2.3.AppImage']);
  assert.equal(checkIndexSignature(index, w.trustedKeys).ok, true);
  assert.equal(fs.readdirSync(w.out).filter(file => file.endsWith('.atmos')).length, 0);
  // Asked for by name, or --all, with nothing to pack: a mistake, as before.
  fs.rmSync(path.join(w.from, 'plugins'), { recursive: true });
  assert.match(w.pack('--no-appimage', '--all').stderr, /nothing to pack/);
});

test('the Arch package is signed as it is; a missing, older or different one stops the run', t => {
  const w = world(t);
  w.appImage('the AppImage');
  assert.equal(w.pack().status, 0);
  const list = fs.readFileSync(path.join(w.out, 'SHA256SUMS'));
  const sum = crypto.createHash('sha256').update(fs.readFileSync(path.join(w.out, 'atmos-desktop-x86_64.pkg.tar.zst'))).digest('hex');
  assert.equal(list.toString(), `${sum}  atmos-desktop-1.2.3-1-x86_64.pkg.tar.zst\n${sum}  atmos-desktop-x86_64.pkg.tar.zst\n`);
  assert.ok(crypto.verify(null, list, w.publicKey, fs.readFileSync(path.join(w.out, 'SHA256SUMS.sig'))));

  w.archPackage('the AppImage', '1.2.3', 'another');
  assert.match(w.pack().stderr, /aren't the same package/);
  assert.equal(fs.existsSync(path.join(w.out, 'SHA256SUMS.sig')), false, 'no signature left from before');
  w.archPackage('an AppImage built before it');
  assert.match(w.pack().stderr, /doesn't carry the AppImage being signed/);
  w.archPackage('the AppImage', '1.2.2');
  assert.match(w.pack().stderr, /needs the Arch package of 1\.2\.3/);
  for (const file of fs.readdirSync(w.out)) if (file.endsWith('.zst')) fs.rmSync(path.join(w.out, file));
  assert.match(w.pack().stderr, /needs the Arch package of 1\.2\.3/);
});
