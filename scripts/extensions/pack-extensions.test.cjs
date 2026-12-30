'use strict';
// pack:extensions: the signed index names the version, a release can't forget
// its Arch package, and an installed Atmos reads what it writes.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { trustedKeyEntry, loadTrustedKeys, checkIndexSignature } = require('../../core/plugins/extension-signing.cjs');
const { createExtensionManager } = require('../../core/plugins/extension-manager.cjs');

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
  const archPackage = (bytes = 'the package', version = '1.2.3', newest = bytes) => {
    fs.mkdirSync(out, { recursive: true });
    for (const file of fs.readdirSync(out)) if (file.endsWith('.pkg.tar.zst')) fs.rmSync(path.join(out, file));
    fs.writeFileSync(path.join(out, `atmos-desktop-${version}-1-x86_64.pkg.tar.zst`), bytes);
    fs.writeFileSync(path.join(out, 'atmos-desktop-x86_64.pkg.tar.zst'), newest);
  };
  return { dir, from, out, pack, index, archPackage, publicKey: key.publicKey, trustedKeys: loadTrustedKeys([trusted]) };
}

test('a release without its package stops, before anything already there is cleared; --no-package packs without one', t => {
  const w = world(t);
  w.archPackage();
  assert.equal(w.pack().status, 0);
  for (const file of fs.readdirSync(w.out)) if (file.endsWith('.zst')) fs.rmSync(path.join(w.out, file));
  const before = fs.readdirSync(w.out).sort();
  const run = w.pack();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /needs the Arch package of 1\.2\.3/);
  assert.deepEqual(fs.readdirSync(w.out).sort(), before, 'the last good output is left as it was');
  assert.equal(w.pack('--no-package').status, 0);
  assert.deepEqual(w.index().core, { version: '1.2.3' });
});

test('the signed index names the newer Atmos, and an installed one says it\'s available', async t => {
  const w = world(t);
  w.archPackage();
  const run = w.pack();
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(w.index().core, { version: '1.2.3' }, 'no "installers": an Atmos up to 2.0.26 finds nothing to replace itself with');
  assert.equal(checkIndexSignature(w.index(), w.trustedKeys).ok, true);
  const userData = path.join(w.dir, 'user');
  const manager = createExtensionManager({
    userData, installedRoot: kind => path.join(userData, kind), trustedKeys: w.trustedKeys, extraSources: [w.out], appVersion: '1.2.2',
  });
  assert.equal((await manager.checkForUpdates()).core.available, '1.2.3');
});

test('a package older than the last commit in --from is refused (built before publishing)', t => {
  const w = world(t);
  w.archPackage();
  const old = new Date(Date.now() - 60 * 60 * 1000);
  for (const file of fs.readdirSync(w.out)) fs.utimesSync(path.join(w.out, file), old, old);
  const git = (...args) => spawnSync('git', args, { cwd: w.from, encoding: 'utf8' });
  git('init', '-q');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'add', '-A');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'published');
  const run = w.pack();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /pkg\.tar\.zst is older than the last commit/);
  assert.equal(w.pack('--any-package').status, 0);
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
  assert.equal(w.pack('--no-package').status, 0, 'node_modules is left out by the build filter');
  fs.writeFileSync(path.join(w.from, 'plugins', 'hello', '.env'), 'SECRET=1');
  const run = w.pack('--no-package');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /files git ignores would be packed: plugins\/hello\/\.env/);
  assert.match(run.stderr, /pack: /);
  assert.equal(w.pack('--no-package', '--allow-dirty').status, 1, '--allow-dirty doesn\'t let it through');
});

test('the signed index names the commit --from is checked out at (its own checkout only)', t => {
  const w = world(t);
  const git = (...args) => spawnSync('git', args, { cwd: w.from, encoding: 'utf8' });
  if (git('init', '-q').status !== 0) return t.skip('no git');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'release');
  const head = git('rev-parse', 'HEAD').stdout.trim();
  const run = w.pack('--no-package');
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
  const pack = (...extra) => spawnSync(process.execPath, [script, '--from', w.from, '--out', w.out, '--key', path.join(w.dir, 'key.pem'), '--untrusted', '--any-tests', '--no-package', '--previous', unreachable, ...extra], {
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

test('the shell released alone (28 Oct): no packages, yet the signed index names Atmos; ids or --all naming none still stop', t => {
  const w = world(t);
  fs.writeFileSync(path.join(w.from, 'release.json'), JSON.stringify({ plugins: [], services: [] }));
  w.archPackage();
  const run = w.pack();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /no extensions released/);
  const index = w.index();
  assert.deepEqual(index.packages, []);
  assert.equal(index.core.version, '1.2.3');
  assert.equal(checkIndexSignature(index, w.trustedKeys).ok, true);
  assert.equal(fs.readdirSync(w.out).filter(file => file.endsWith('.atmos')).length, 0);
  // Asked for by name, or --all, with nothing to pack: a mistake, as before.
  fs.rmSync(path.join(w.from, 'plugins'), { recursive: true });
  assert.match(w.pack('--no-package', '--all').stderr, /nothing to pack/);
});

test('the Arch package is signed as it is; a missing, older or different one stops the run', t => {
  const w = world(t);
  w.archPackage();
  assert.equal(w.pack().status, 0);
  const list = fs.readFileSync(path.join(w.out, 'SHA256SUMS'));
  const sum = crypto.createHash('sha256').update(fs.readFileSync(path.join(w.out, 'atmos-desktop-x86_64.pkg.tar.zst'))).digest('hex');
  assert.equal(list.toString(), `${sum}  atmos-desktop-1.2.3-1-x86_64.pkg.tar.zst\n${sum}  atmos-desktop-x86_64.pkg.tar.zst\n`);
  assert.ok(crypto.verify(null, list, w.publicKey, fs.readFileSync(path.join(w.out, 'SHA256SUMS.sig'))));

  w.archPackage('the package', '1.2.3', 'another');
  assert.match(w.pack().stderr, /aren't the same package/);
  assert.equal(fs.existsSync(path.join(w.out, 'SHA256SUMS.sig')), false, 'no signature left from before');
  w.archPackage('the package', '1.2.2');
  assert.match(w.pack().stderr, /needs the Arch package of 1\.2\.3/);
  for (const file of fs.readdirSync(w.out)) if (file.endsWith('.zst')) fs.rmSync(path.join(w.out, file));
  assert.match(w.pack().stderr, /needs the Arch package of 1\.2\.3/);
});
