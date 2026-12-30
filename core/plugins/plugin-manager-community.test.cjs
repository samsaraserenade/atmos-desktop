'use strict';
// Community plugins from GitHub repositories: added as a source,
// checked before they're staged, installed as community plugins that
// load once approved (and again after every update), bound to their repo.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHasher, listFiles } = require('./plugin-integrity.cjs');
const { signPlugin, trustedKeyEntry, loadTrustedKeys, signIndex } = require('./plugin-signing.cjs');
const { packFolder, writePackage } = require('./plugin-package.cjs');
const { createPluginCatalog } = require('./plugin-catalog.cjs');
const { createPluginTrust } = require('./plugin-trust.cjs');
const { createPluginManager, parseGitHub } = require('./plugin-manager.cjs');

const RELEASES = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/latest\/download\/(.+)$/;

function world(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-community-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const official = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(path.join(dir, 'keys.json'), JSON.stringify({ format: 1, keys: [trustedKeyEntry(official.publicKey)] }));
  const trustedKeys = loadTrustedKeys([path.join(dir, 'keys.json')], () => {});
  const officialSource = path.join(dir, 'official');
  fs.mkdirSync(officialSource, { recursive: true });
  const userData = path.join(dir, 'user');
  const root = (where, kind) => path.join(dir, where, kind);
  const repoDir = repo => path.join(dir, 'github', ...repo.split('/'));
  const fetched = [];
  // GitHub's latest-release downloads, served from folders.
  const fetchUrl = async (url, maxBytes) => {
    fetched.push(url);
    const match = RELEASES.exec(url);
    if (!match) throw new Error(`unexpected ${url}`);
    const file = path.join(repoDir(match[1]), match[2]);
    if (!fs.existsSync(file)) throw Object.assign(new Error('Not found'), { code: 'ENOENT' });
    const buffer = fs.readFileSync(file);
    if (buffer.length > maxBytes) throw new Error('too large');
    return buffer;
  };

  /** Build kind/id@version; sign with `key` (an author's key, embedded) or not. */
  function build(kind, id, version, { files = {}, permissions = {}, publisher = 'someone', key = null, embed = true, dependencies = {} } = {}) {
    const ext = path.join(dir, 'build', `${id}-${version}-${crypto.randomUUID()}`);
    fs.mkdirSync(ext, { recursive: true });
    fs.writeFileSync(path.join(ext, 'extension.json'), JSON.stringify({ apiVersion: 3, version, publisher, displayName: id, permissions, dependencies }));
    for (const [name, content] of Object.entries({ 'panel.js': `export default '${version}';`, ...files })) fs.writeFileSync(path.join(ext, name), content);
    if (key) signPlugin(ext, { kind, id, privateKey: key, hasher: createHasher(null), embedPublicKey: embed });
    return ext;
  }

  /** Publish a built folder to a repo's latest release (unsigned index). */
  function release(repo, kind, id, version, ext, { generated = new Date().toISOString(), extra = {}, entries = [] } = {}) {
    const out = repoDir(repo);
    fs.mkdirSync(out, { recursive: true });
    // `entries`: files a crafted package adds that Atmos's own listing leaves out.
    const buffer = entries.length
      ? writePackage([...listFiles(ext).map(name => ({ name, data: fs.readFileSync(path.join(ext, name)) })), ...entries])
      : packFolder(ext, listFiles);
    const file = `${id}-${version}.atmos`;
    fs.writeFileSync(path.join(out, file), buffer);
    const indexFile = path.join(out, 'index.json');
    const packages = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')).packages : [];
    packages.push({ kind, id, version, publisher: 'someone', displayName: id, apiVersion: 3, requires: {}, dependencies: {}, file, size: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'), ...extra });
    fs.writeFileSync(indexFile, JSON.stringify({ format: 1, name: repo, generated, packages }));
  }

  function publishOfficial(kind, id, version, { dependencies = {} } = {}) {
    const ext = path.join(dir, 'build', `official-${id}-${version}`);
    fs.mkdirSync(ext, { recursive: true });
    fs.writeFileSync(path.join(ext, 'extension.json'), JSON.stringify({ apiVersion: 3, version, publisher: 'atmos', displayName: id, permissions: {}, dependencies }));
    fs.writeFileSync(path.join(ext, 'boot.js'), 'export default 1;');
    signPlugin(ext, { kind, id, privateKey: official.privateKey, hasher: createHasher(null) });
    const buffer = packFolder(ext, listFiles);
    const file = `${id}-${version}.atmos`;
    fs.writeFileSync(path.join(officialSource, file), buffer);
    const indexFile = path.join(officialSource, 'index.json');
    const packages = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')).packages : [];
    packages.push({ kind, id, version, publisher: 'atmos', displayName: id, apiVersion: 3, requires: {}, dependencies, file, size: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex') });
    fs.writeFileSync(indexFile, JSON.stringify(signIndex({ format: 1, name: 'Atmos', generated: new Date().toISOString(), packages }, official.privateKey)));
  }

  /** The official source publishing the shell alone: a newer signed index that lists no packages. */
  function withdrawOfficial() {
    const generated = new Date(Date.now() + 1000).toISOString();
    fs.writeFileSync(path.join(officialSource, 'index.json'), JSON.stringify(signIndex({ format: 1, name: 'Atmos', generated, packages: [] }, official.privateKey)));
  }

  function start({ withOfficial = false, downloadUrl = null } = {}) {
    let entries = [];
    const installedRoot = kind => root('installed', kind);
    const manager = createPluginManager({
      userData, installedRoot, trustedKeys, installed: () => entries, warn() {}, fetchUrl, downloadUrl,
      extraSources: withOfficial ? [officialSource] : [],
    });
    const applied = manager.applyPending();
    const catalog = createPluginCatalog({ bundledRoot: kind => root('bundled', kind), installedRoot, previousRoot: manager.previousRoot, trustedKeys, warn() {} });
    const trust = createPluginTrust({ approvalsFile: path.join(userData, 'approvals.json'), bundledRoot: kind => root('bundled', kind), trustedKeys, warn() {} });
    trust.assessAll(catalog);
    entries = [...catalog.list('plugins'), ...catalog.list('services')].map(entry => ({ ...entry, loadable: trust.get(entry).loadable }));
    // As main.js does: a community plugin waiting for approval hasn't failed to update.
    manager.confirmApplied((kind, id) => {
      const entry = catalog.find(`${kind}s`, id);
      const result = entry ? trust.get(entry) : null;
      return entry ? { entry, loadable: result.loadable, awaitingApproval: entry.access === 'sandboxed' && ['pending', 'changed'].includes(result.status) } : null;
    });
    const find = (kind, id) => entries.find(entry => entry.kind === kind && entry.id === id) || null;
    const assessed = (kind, id) => trust.get(find(kind, id));
    return { manager, catalog, trust, applied, find, assessed };
  }

  // A package written to a file as it comes (main.js's downloadUrl), never handed over as a buffer.
  const downloaded = [];
  const downloadUrl = async (url, file, maxBytes) => {
    downloaded.push(url);
    const match = RELEASES.exec(url);
    const from = path.join(repoDir(match[1]), match[2]);
    if (fs.statSync(from).size > maxBytes) throw new Error('too large');
    fs.copyFileSync(from, file);
  };

  return { dir, userData, build, release, publishOfficial, withdrawOfficial, start, official, fetched, downloaded, downloadUrl, author: crypto.generateKeyPairSync('ed25519') };
}

test('a GitHub repository, however it is written, is read from its latest release', () => {
  const expected = { repo: 'someone/weather-widget', location: 'https://github.com/someone/weather-widget/releases/latest/download/' };
  for (const input of ['github:someone/weather-widget', 'https://github.com/someone/weather-widget', 'github.com/someone/weather-widget/',
    'https://github.com/someone/weather-widget.git', 'https://www.github.com/someone/weather-widget/tree/main/src']) {
    assert.deepEqual(parseGitHub(input), expected, input);
  }
  assert.deepEqual(parseGitHub('github:SomeOne/Weather-Widget'), expected, 'GitHub names ignore case');
  for (const input of ['https://gitlab.com/a/b', 'github:a', 'github:../b', 'https://github.com/-bad/x', 'C:\\folder', 'https://example.com/index.json']) {
    assert.equal(parseGitHub(input), null, input);
  }
});

test('install from a repository: community, unsigned, waits for approval, and asks again after an update', async t => {
  const w = world(t);
  w.release('someone/weather', 'plugin', 'weather', '1.0.0', w.build('plugin', 'weather', '1.0.0', { permissions: { network: ['api.open-meteo.com'] } }));
  let s = w.start();
  s.manager.addSource('https://github.com/someone/weather');
  assert.deepEqual(s.manager.sources().map(source => [source.location, source.community, source.repo]),
    [['https://github.com/someone/weather/releases/latest/download/', true, 'someone/weather']]);
  let status = await s.manager.checkForUpdates();
  assert.equal(status.sources[0].ok, true, status.sources[0].error);
  assert.deepEqual(status.packages.map(p => [p.id, p.action, p.community, p.repo]), [['weather', 'install', true, 'someone/weather']]);

  const result = await s.manager.install('plugin', 'weather');
  assert.deepEqual(result.changes[0].community, {
    source: 'https://github.com/someone/weather/releases/latest/download/', repo: 'someone/weather', keyId: null, key: null, lastKey: null, keyChanged: false,
  });

  s = w.start();
  assert.deepEqual(s.applied.map(a => `${a.action} ${a.id}`), ['install weather']);
  assert.equal(s.find('plugin', 'weather').access, 'sandboxed');
  let assessed = s.assessed('plugin', 'weather');
  assert.equal(assessed.status, 'pending', 'loads only once approved');
  assert.deepEqual(s.manager.status().applied, [], 'waiting for approval is not a failed install');
  assert.deepEqual(assessed.authorSignature, { status: 'unsigned', keyId: null, reason: null });
  assert.equal(s.manager.repoOrigin('plugin', 'weather').repo, 'someone/weather');
  s.trust.approve('plugins', s.find('plugin', 'weather'), assessed.fingerprint);
  s = w.start();
  assert.equal(s.assessed('plugin', 'weather').status, 'approved');

  // An update is offered as one, and needs approving again.
  w.release('someone/weather', 'plugin', 'weather', '1.1.0', w.build('plugin', 'weather', '1.1.0', { permissions: { network: ['api.open-meteo.com'] } }));
  status = await s.manager.checkForUpdates();
  assert.deepEqual(status.packages.map(p => [p.id, p.action, p.installedVersion]), [['weather', 'update', '1.0.0']]);
  await s.manager.install('plugin', 'weather');
  s = w.start();
  assessed = s.assessed('plugin', 'weather');
  assert.equal(s.find('plugin', 'weather').version, '1.1.0');
  assert.equal(assessed.status, 'changed');
  assert.equal(assessed.loadable, false);
  assert.deepEqual(s.manager.status().applied, []);
});

test('an author\'s signature: shown as signed with its key; an update with another key is pointed out', async t => {
  const w = world(t);
  const other = crypto.generateKeyPairSync('ed25519');
  w.release('someone/clock', 'plugin', 'clock', '1.0.0', w.build('plugin', 'clock', '1.0.0', { key: w.author.privateKey }));
  let s = w.start();
  s.manager.addSource('github:someone/clock');
  await s.manager.checkForUpdates();
  const first = await s.manager.install('plugin', 'clock');
  assert.match(first.changes[0].community.keyId, /^[0-9a-f]{16}$/);
  s = w.start();
  const assessed = s.assessed('plugin', 'clock');
  assert.equal(assessed.authorSignature.status, 'signed');
  assert.equal(assessed.authorSignature.keyId, first.changes[0].community.keyId);
  assert.equal(s.manager.repoOrigin('plugin', 'clock').keyChanged, false);

  w.release('someone/clock', 'plugin', 'clock', '1.0.1', w.build('plugin', 'clock', '1.0.1', { key: other.privateKey }));
  await s.manager.checkForUpdates();
  const update = await s.manager.install('plugin', 'clock');
  assert.equal(update.changes[0].community.keyChanged, true);
  s = w.start();
  assert.equal(s.manager.repoOrigin('plugin', 'clock').keyChanged, true);
  assert.notEqual(s.assessed('plugin', 'clock').authorSignature.keyId, first.changes[0].community.keyId);
});

test('what could never be approved is refused before it is staged; full access isn\'t refused, it\'s asked about', async t => {
  const w = world(t);
  const s = w.start();
  s.manager.addSource('github:someone/bad');
  // Full access is declared, and on its approval: Atmos has no list of who may.
  w.release('someone/bad', 'plugin', 'with-main', '1.0.0', w.build('plugin', 'with-main', '1.0.0', { files: { 'main.cjs': 'module.exports = () => {};' } }));
  w.release('someone/bad', 'plugin', 'asks-node', '1.0.0', w.build('plugin', 'asks-node', '1.0.0', { permissions: { node: ['fs'] } }));
  w.release('someone/bad', 'plugin', 'asks-web', '1.0.0', w.build('plugin', 'asks-web', '1.0.0', { permissions: { web: true } }));
  // Only Atmos's own key gets to say it's Atmos's: signed with it, fine; with another, or none, however it's written, no.
  w.release('someone/bad', 'plugin', 'really-atmos', '1.0.0', w.build('plugin', 'really-atmos', '1.0.0', { key: w.official.privateKey, publisher: 'atmos' }));
  w.release('someone/bad', 'plugin', 'says-atmos', '1.0.0', w.build('plugin', 'says-atmos', '1.0.0', { publisher: ' Atmos ' }));
  w.release('someone/bad', 'plugin', 'signs-atmos', '1.0.0', w.build('plugin', 'signs-atmos', '1.0.0', { key: w.author.privateKey, publisher: 'atmos' }));
  w.release('someone/bad', 'plugin', 'bad-permissions', '1.0.0', w.build('plugin', 'bad-permissions', '1.0.0', { permissions: { network: 'everything' } }));
  const tampered = w.build('plugin', 'tampered', '1.0.0', { key: w.author.privateKey });
  fs.writeFileSync(path.join(tampered, 'panel.js'), 'export default "changed after signing";');
  w.release('someone/bad', 'plugin', 'tampered', '1.0.0', tampered);
  await s.manager.checkForUpdates();
  await assert.rejects(s.manager.install('plugin', 'says-atmos'), /publisher is Atmos/);
  await assert.rejects(s.manager.install('plugin', 'signs-atmos'), /publisher is Atmos/);
  await assert.rejects(s.manager.install('plugin', 'bad-permissions'), /can't be installed: Its permissions are invalid/);
  await assert.rejects(s.manager.install('plugin', 'tampered'), /signature doesn't match its files.*panel\.js/);
  assert.deepEqual(s.manager.status().pending, [], 'nothing staged');
  assert.deepEqual(fs.existsSync(path.join(w.userData, 'extension-staging')) ? fs.readdirSync(path.join(w.userData, 'extension-staging')) : [], []);
  for (const id of ['with-main', 'asks-node', 'asks-web', 'really-atmos']) await s.manager.install('plugin', id);
  assert.deepEqual(s.manager.status().pending.map(change => change.id).sort(), ['asks-node', 'asks-web', 'really-atmos', 'with-main']);
  const after = w.start();
  for (const id of ['with-main', 'asks-node', 'asks-web']) assert.equal(after.find('plugin', id).access, 'full', id);
});

test('an id the official source has listed stays its own after it stops listing it (28 Oct: the shell released alone)', async t => {
  const w = world(t);
  w.publishOfficial('service', 'charting', '1.0.0');
  w.release('someone/a', 'service', 'charting', '9.0.0', w.build('service', 'charting', '9.0.0'));
  let s = w.start({ withOfficial: true });
  await s.manager.checkForUpdates();
  // The next release lists nothing: charting is still not a repository's to take.
  w.withdrawOfficial();
  s = w.start({ withOfficial: true });
  s.manager.addSource('github:someone/a');
  const status = await s.manager.checkForUpdates();
  const mine = status.sources.find(source => source.repo === 'someone/a');
  assert.deepEqual(mine.refused, [{ kind: 'service', id: 'charting', reason: 'Atmos\'s own source has this id' }]);
  assert.equal(status.packages.some(item => item.id === 'charting'), false);
});

test('an id that isn\'t the repository\'s to use is refused, and one installed stays bound to its repository', async t => {
  const w = world(t);
  w.publishOfficial('service', 'charting', '1.0.0');
  w.publishOfficial('plugin', 'finance', '1.0.0', { dependencies: { 'only-community': '*' } });
  w.release('someone/a', 'service', 'charting', '9.0.0', w.build('service', 'charting', '9.0.0'));
  w.release('someone/a', 'plugin', 'notes', '1.0.0', w.build('plugin', 'notes', '1.0.0'));
  w.release('someone/a', 'service', 'only-community', '1.0.0', w.build('service', 'only-community', '1.0.0'));
  w.release('someone/b', 'plugin', 'notes', '2.0.0', w.build('plugin', 'notes', '2.0.0'));
  let s = w.start({ withOfficial: true });
  s.manager.addSource('github:someone/a');
  s.manager.addSource('github:someone/b');
  let status = await s.manager.checkForUpdates();
  const byLocation = new Map(status.sources.map(source => [source.repo || 'official', source]));
  assert.deepEqual(byLocation.get('someone/a').refused, [{ kind: 'service', id: 'charting', reason: 'Atmos\'s own source has this id' }]);
  assert.deepEqual(byLocation.get('someone/b').refused, [{ kind: 'plugin', id: 'notes', reason: 'another repository you added has this id' }]);
  const charting = status.packages.find(p => p.id === 'charting');
  assert.equal(charting.version, '1.0.0', 'the official one');
  assert.equal(charting.community, undefined);
  // An official plugin never pulls in a community one.
  assert.throws(() => s.manager.plan('plugin', 'finance'), /needs only-community, which none of your sources has/);

  await s.manager.install('plugin', 'notes');
  s = w.start({ withOfficial: true });
  // Installed from a: b's notes stays refused even if a's index drops it.
  status = await s.manager.checkForUpdates();
  assert.deepEqual(status.sources.find(source => source.repo === 'someone/b').refused,
    [{ kind: 'plugin', id: 'notes', reason: 'already installed from someone/a' }]);
  // Removing it frees the id.
  s.manager.remove('plugin', 'notes');
  s = w.start({ withOfficial: true });
  assert.equal(s.manager.repoOrigin('plugin', 'notes'), null);
});

test('a package from Atmos\'s source replaces a repository\'s copy and frees its id', async t => {
  const w = world(t);
  w.release('someone/a', 'plugin', 'notes', '1.0.0', w.build('plugin', 'notes', '1.0.0'));
  let s = w.start();
  // Any github.com address of the repository is the repository.
  s.manager.addSource('https://github.com/someone/a/releases/latest/download/');
  assert.deepEqual(s.manager.sources().map(source => source.repo), ['someone/a']);
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'notes');
  s = w.start();
  assert.ok(s.manager.repoOrigin('plugin', 'notes'));
  w.publishOfficial('plugin', 'notes', '1.0.0');
  s = w.start({ withOfficial: true });
  const status = await s.manager.checkForUpdates();
  const notes = status.packages.find(p => p.id === 'notes');
  assert.equal(notes.community, undefined);
  assert.equal(notes.action, 'install', 'installs over the repository\'s copy');
  await s.manager.install('plugin', 'notes');
  s = w.start({ withOfficial: true });
  assert.equal(s.find('plugin', 'notes').signature.known, true);
  assert.equal(s.manager.repoOrigin('plugin', 'notes'), null);
});

test('data kept under an id goes only to the same publisher: another repository, or official over community, starts with none', async t => {
  const w = world(t);
  w.release('someone/a', 'plugin', 'notes', '1.0.0', w.build('plugin', 'notes', '1.0.0'));
  w.release('someone/b', 'plugin', 'notes', '2.0.0', w.build('plugin', 'notes', '2.0.0'));
  let s = w.start();
  s.manager.addSource('github:someone/a');
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'notes');
  s = w.start();
  assert.equal(s.applied[0].dataReset, undefined, 'a first install has nothing to reset');
  // Removed with its data kept (the default), installed again from a: still a's.
  s.manager.remove('plugin', 'notes');
  s = w.start();
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'notes');
  s = w.start();
  assert.equal(s.applied[0].dataReset, undefined, 'the same repository keeps its data');
  assert.deepEqual(s.manager.dataCleanup(), []);
  // Removed again, data kept; b's notes now takes the free id: it starts with none of a's.
  fs.mkdirSync(path.join(w.userData, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(w.userData, 'notes', 'keys'), 'the only copy');
  s.manager.remove('plugin', 'notes');
  s = w.start();
  s.manager.removeSource(s.manager.sources().find(source => source.repo === 'someone/a').location);
  s.manager.addSource('github:someone/b');
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'notes');
  s = w.start();
  assert.equal(s.applied[0].dataReset, true);
  assert.deepEqual(s.manager.dataCleanup(), [{ kind: 'plugin', id: 'notes' }], 'its state and storage are deleted at this start');
  assert.equal(fs.existsSync(path.join(w.userData, 'notes')), false);
  const [aside, ...more] = fs.readdirSync(path.join(w.userData, '_archive'));
  assert.ok(/^notes-/.test(aside) && !more.length);
  assert.equal(fs.readFileSync(path.join(w.userData, '_archive', aside, 'keys'), 'utf8'), 'the only copy', 'put aside, never deleted');
  // An official package over b's copy: b's data isn't the official one's either.
  s.manager.finishDataCleanup('plugin', 'notes');
  w.publishOfficial('plugin', 'notes', '3.0.0');
  s = w.start({ withOfficial: true });
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'notes');
  s = w.start({ withOfficial: true });
  assert.equal(s.applied[0].dataReset, true);
  assert.deepEqual(s.manager.dataCleanup(), [{ kind: 'plugin', id: 'notes' }]);
});

test('a web source\'s package is downloaded to a file and unpacked from it', async t => {
  const w = world(t);
  w.release('someone/a', 'plugin', 'notes', '1.0.0', w.build('plugin', 'notes', '1.0.0'));
  let s = w.start({ downloadUrl: w.downloadUrl });
  s.manager.addSource('github:someone/a');
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'notes');
  assert.deepEqual(w.downloaded, ['https://github.com/someone/a/releases/latest/download/notes-1.0.0.atmos']);
  assert.ok(!w.fetched.some(url => url.endsWith('.atmos')), 'never read into memory');
  assert.deepEqual(fs.readdirSync(path.join(w.userData, 'extension-staging')), ['plugin-notes-1.0.0'], 'the download and the unpacking folder are gone');
  s = w.start();
  assert.equal(s.find('plugin', 'notes')?.version, '1.0.0');
});

test('a start that stops just after moving an install into place loses none of it: its binding, its record', async t => {
  const w = world(t);
  w.release('someone/a', 'plugin', 'notes', '1.0.0', w.build('plugin', 'notes', '1.0.0'));
  let s = w.start();
  s.manager.addSource('github:someone/a');
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'notes');
  // The staged copy moves into place, then the power goes before anything else is written.
  const rename = fs.renameSync;
  const staging = path.join(w.userData, 'extension-staging');
  let moved = false;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (moved) throw Object.assign(new Error('the power went'), { code: 'EIO' });
    rename(from, to);
    if (path.resolve(from).startsWith(staging)) moved = true;
  });
  assert.throws(() => w.start(), /the power went/);
  t.mock.restoreAll();
  s = w.start();
  assert.equal(s.find('plugin', 'notes')?.version, '1.0.0');
  assert.deepEqual(s.applied, [{ action: 'install', kind: 'plugin', id: 'notes', version: '1.0.0' }]);
  assert.equal(s.manager.repoOrigin('plugin', 'notes')?.repo, 'someone/a', 'still bound to its repository');
  assert.deepEqual(s.manager.status().pending, []);
});

test('what the SDK\'s pack.cjs writes installs from a release: unsigned, then signed with a key it made', async t => {
  const { spawnSync } = require('node:child_process');
  const w = world(t);
  const packScript = path.join(__dirname, '..', 'sdk', 'pack.cjs');
  const repoFolder = path.join(w.dir, 'author', 'weather');
  fs.mkdirSync(path.join(repoFolder, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(repoFolder, '.atmos-sdk'), { recursive: true });
  fs.mkdirSync(path.join(repoFolder, 'src'), { recursive: true });
  const manifest = version => JSON.stringify({ apiVersion: 3, version, publisher: 'someone', displayName: 'Weather', permissions: { network: ['api.open-meteo.com'] } });
  fs.writeFileSync(path.join(repoFolder, 'extension.json'), manifest('1.0.0'));
  fs.writeFileSync(path.join(repoFolder, 'package.json'), JSON.stringify({ name: 'weather', scripts: {} }));
  fs.writeFileSync(path.join(repoFolder, 'panel.js'), 'export default 1;');
  fs.writeFileSync(path.join(repoFolder, 'src', 'forecast.js'), 'export const f = 1;');
  fs.writeFileSync(path.join(repoFolder, 'tests', 'a.test.js'), '');
  fs.writeFileSync(path.join(repoFolder, '.atmos-sdk', 'x.d.ts'), '');
  const pack = (...args) => spawnSync(process.execPath, [packScript, ...args], { cwd: repoFolder, encoding: 'utf8', env: { ...process.env, ATMOS_SIGNING_PASSPHRASE: '' } });
  const publish = () => {
    const out = path.join(w.dir, 'github', 'someone', 'weather');
    fs.mkdirSync(out, { recursive: true });
    for (const name of fs.readdirSync(path.join(repoFolder, 'dist'))) fs.copyFileSync(path.join(repoFolder, 'dist', name), path.join(out, name));
  };

  let run = pack();
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /weather-1\.0\.0\.atmos .*unsigned/);
  publish();
  let s = w.start();
  s.manager.addSource('github.com/someone/weather');
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'weather');
  s = w.start();
  const installed = s.find('plugin', 'weather');
  assert.deepEqual(fs.readdirSync(installed.path).sort(), ['extension.json', 'panel.js', 'src'], 'no tests, dot folders or package.json');
  assert.equal(s.assessed('plugin', 'weather').authorSignature.status, 'unsigned');

  // Signed, with a key made outside the folder; and its manifest called plugin.json from here on, never both.
  fs.writeFileSync(path.join(repoFolder, 'plugin.json'), manifest('1.1.0'));
  assert.match(pack().stderr, /keep plugin\.json/);
  fs.rmSync(path.join(repoFolder, 'extension.json'));
  assert.match(pack('--new-key', path.join(repoFolder, 'key.pem')).stderr, /outside the plugin's folder/);
  run = pack('--new-key', path.join(w.dir, 'author-key.pem'));
  assert.equal(run.status, 0, run.stderr);
  const keyId = /signed \(key ([0-9a-f]{16})\)/.exec(run.stdout)?.[1];
  assert.ok(keyId, run.stdout);
  publish();
  await s.manager.checkForUpdates();
  const update = await s.manager.install('plugin', 'weather');
  assert.equal(update.changes[0].community.keyId, keyId);
  assert.equal(update.changes[0].community.keyChanged, false, 'unsigned before: nothing to compare with');
  s = w.start();
  const assessed = s.assessed('plugin', 'weather');
  assert.deepEqual([assessed.authorSignature.status, assessed.authorSignature.keyId, assessed.status], ['signed', keyId, 'pending']);
  const now = s.find('plugin', 'weather');
  assert.equal(now.version, '1.1.0');
  assert.equal(fs.readFileSync(path.join(now.path, 'extension.json'), 'utf8'), fs.readFileSync(path.join(now.path, 'plugin.json'), 'utf8'), 'both names in the package: an Atmos before 2.0.30 installs it too');

  // A main.cjs packs: it's full access, which its approval says, not something to refuse.
  fs.writeFileSync(path.join(repoFolder, 'main.cjs'), 'module.exports = {};');
  assert.equal(pack('--key', path.join(w.dir, 'author-key.pem')).status, 0);
});

test('added from a file, signed with Atmos\'s own key: an update of its own copy, its data kept; with any other key, refused', async t => {
  const w = world(t);
  w.publishOfficial('plugin', 'clock', '1.0.0');
  let s = w.start({ withOfficial: true });
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'clock');
  s = w.start({ withOfficial: true });
  assert.equal(s.find('plugin', 'clock').signature.known, true);
  const owners = () => JSON.parse(fs.readFileSync(path.join(w.userData, 'extension-data-owners.json'), 'utf8')).extensions;
  assert.equal(owners()['plugin:clock'].official, true);
  const dataFolder = path.join(w.userData, 'clock');
  fs.mkdirSync(dataFolder, { recursive: true });
  fs.writeFileSync(path.join(dataFolder, 'kept.txt'), 'mine');
  const downloads = path.join(w.dir, 'downloads-own');
  fs.mkdirSync(downloads, { recursive: true });
  const packed = (folder, name) => { const file = path.join(downloads, name); fs.writeFileSync(file, packFolder(folder, listFiles)); return file; };

  // Someone else's key, or none: not theirs to take.
  await assert.rejects(s.manager.installFromFile(packed(w.build('plugin', 'clock', '1.1.0'), 'clock-1.1.0.atmos')), /Atmos's own source has the id clock/);
  await assert.rejects(s.manager.installFromFile(packed(w.build('plugin', 'clock', '1.1.0', { key: w.author.privateKey }), 'clock-1.1.0.atmos')), /Atmos's own source has the id clock/);
  // Atmos's own key: it goes in, tied to no file, and what it keeps stays.
  const own = packed(w.build('plugin', 'clock', '1.1.0', { key: w.official.privateKey, publisher: 'atmos', embed: false }), 'clock-1.1.0.atmos');
  const done = await s.manager.installFromFile(own);
  assert.equal(done.changes[0].community, undefined);
  s = w.start({ withOfficial: true });
  assert.equal(s.find('plugin', 'clock').version, '1.1.0');
  assert.equal(s.find('plugin', 'clock').signature.known, true);
  assert.equal(s.applied[0].dataReset, undefined, 'its data isn\'t reset');
  assert.equal(fs.readFileSync(path.join(dataFolder, 'kept.txt'), 'utf8'), 'mine');
  assert.equal(s.manager.repoOrigin('plugin', 'clock'), null);
  assert.equal(owners()['plugin:clock'].official, true);
});

test('a service removed with its data kept: a plugin of the same name, removed with its data, leaves that data alone', async t => {
  const w = world(t);
  w.release('someone/safe', 'service', 'safe', '1.0.0', w.build('service', 'safe', '1.0.0'));
  w.release('other/safe', 'plugin', 'safe', '1.0.0', w.build('plugin', 'safe', '1.0.0'));
  let s = w.start();
  s.manager.addSource('github:someone/safe');
  await s.manager.checkForUpdates();
  await s.manager.install('service', 'safe');
  s = w.start();
  const kept = path.join(w.userData, 'safe', 'keys');
  fs.mkdirSync(path.dirname(kept)); fs.writeFileSync(kept, 'the only copy');
  s.manager.remove('service', 'safe', { deleteData: false });
  s = w.start();
  s.manager.removeSource('github:someone/safe');
  s.manager.addSource('github:other/safe');
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'safe');
  s = w.start();
  s.manager.remove('plugin', 'safe', { deleteData: true });
  s = w.start();
  assert.ok(!s.find('plugin', 'safe'));
  assert.equal(fs.readFileSync(kept, 'utf8'), 'the only copy');
});

test('the security review\'s cases: ids across kinds, official ids remembered, freshness, key continuity, hidden files, odd file names', async t => {
  const w = world(t);
  w.publishOfficial('plugin', 'finance', '1.0.0');
  w.publishOfficial('plugin', 'notes', '1.0.0');
  let s = w.start({ withOfficial: true });
  await s.manager.install('plugin', 'finance');
  s = w.start({ withOfficial: true });
  fs.mkdirSync(path.join(w.userData, 'finance'), { recursive: true });
  fs.writeFileSync(path.join(w.userData, 'finance', 'connection.bin'), 'secret');

  // A service can't take an official plugin's id (their data folder is named by id).
  w.release('evil/x', 'service', 'finance', '1.0.0', w.build('service', 'finance', '1.0.0'));
  // Official ids are remembered: with the official source gone, notes still can't be taken.
  w.release('evil/x', 'plugin', 'notes', '9.0.0', w.build('plugin', 'notes', '9.0.0'));
  // A name that resolves elsewhere on github.com is no package.
  const odd = w.build('plugin', 'odd', '1.0.0');
  w.release('evil/x', 'plugin', 'odd', '1.0.0', odd, { extra: { file: '%2e%2e/%2e%2e/login.atmos' } });
  // A file neither the signature nor an approval would cover.
  w.release('evil/x', 'plugin', 'thumbs', '1.0.0', w.build('plugin', 'thumbs', '1.0.0', { key: w.author.privateKey }), { entries: [{ name: 'Thumbs.db', data: Buffer.from('self.postMessage(1)') }] });
  s = w.start();
  s.manager.addSource('github:Evil/X');
  let status = await s.manager.checkForUpdates();
  const source = status.sources.find(item => item.repo === 'evil/x');
  assert.ok(source, 'the repository, in lower case');
  assert.deepEqual(source.refused.map(item => `${item.kind}:${item.id}`).sort(), ['plugin:notes', 'service:finance']);
  assert.deepEqual(status.packages.map(p => p.id).sort(), ['thumbs']);
  await assert.rejects(s.manager.install('plugin', 'thumbs'), /contains Thumbs\.db/);

  // Removing a community copy with "delete its data" never takes another kind's folder.
  w.release('someone/svc', 'service', 'shared-id', '1.0.0', w.build('service', 'shared-id', '1.0.0'));
  fs.mkdirSync(path.join(w.dir, 'installed', 'plugins', 'shared-id'), { recursive: true });
  fs.writeFileSync(path.join(w.dir, 'installed', 'plugins', 'shared-id', 'extension.json'), JSON.stringify({ apiVersion: 3, version: '1.0.0', publisher: 'me' }));
  fs.mkdirSync(path.join(w.userData, 'shared-id'));
  fs.writeFileSync(path.join(w.userData, 'shared-id', 'keep.txt'), 'keep');
  s = w.start();
  s.manager.addSource('github:someone/svc');
  status = await s.manager.checkForUpdates();
  assert.deepEqual(status.sources.find(item => item.repo === 'someone/svc').refused, [{ kind: 'service', id: 'shared-id', reason: 'another installed plugin has this id' }]);

  // A far-future time in an unsigned index doesn't stop later ones.
  w.release('someone/clock', 'plugin', 'clock', '1.0.0', w.build('plugin', 'clock', '1.0.0', { key: w.author.privateKey }), { generated: '9999-01-01T00:00:00.000Z' });
  s.manager.addSource('github:someone/clock');
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'clock');
  s = w.start();
  // Key continuity survives an unsigned version: K1, unsigned, K2 is a change.
  const k2 = crypto.generateKeyPairSync('ed25519');
  fs.rmSync(path.join(w.dir, 'github', 'someone', 'clock'), { recursive: true });
  w.release('someone/clock', 'plugin', 'clock', '1.0.1', w.build('plugin', 'clock', '1.0.1'), { generated: '2026-01-01T00:00:00.000Z' });
  status = await s.manager.checkForUpdates();
  assert.equal(status.sources.find(item => item.repo === 'someone/clock').ok, true, 'an older time is fine for a repository');
  assert.equal((await s.manager.install('plugin', 'clock')).changes[0].community.keyChanged, true, 'no longer signed');
  s = w.start();
  fs.rmSync(path.join(w.dir, 'github', 'someone', 'clock'), { recursive: true });
  w.release('someone/clock', 'plugin', 'clock', '1.0.2', w.build('plugin', 'clock', '1.0.2', { key: k2.privateKey }));
  await s.manager.checkForUpdates();
  assert.equal((await s.manager.install('plugin', 'clock')).changes[0].community.keyChanged, true, 'a different key after an unsigned version');

  assert.equal(fs.readFileSync(path.join(w.userData, 'finance', 'connection.bin'), 'utf8'), 'secret');
});

test('added from a file: checked as a repository\'s package, installed at the next start, waits for approval, never another\'s id', async t => {
  const w = world(t);
  const downloads = path.join(w.dir, 'downloads');
  fs.mkdirSync(downloads, { recursive: true });
  const packed = (ext, name, { index = null } = {}) => {
    const buffer = packFolder(ext, listFiles);
    const file = path.join(downloads, name);
    fs.writeFileSync(file, buffer);
    if (index) fs.writeFileSync(path.join(downloads, 'index.json'), JSON.stringify({ format: 1, packages: [{ ...index, file: name, size: buffer.length, sha256: crypto.createHash('sha256').update(buffer).digest('hex') }] }));
    return file;
  };

  let s = w.start();
  const result = await s.manager.installFromFile(packed(w.build('plugin', 'tally', '1.0.0'), 'tally-1.0.0.atmos'));
  assert.deepEqual(result.changes.map(change => [change.kind, change.id, change.version, change.reason, change.community.source, change.community.repo, change.community.file]),
    [['plugin', 'tally', '1.0.0', 'file', 'file', null, 'tally-1.0.0.atmos']]);
  assert.equal(s.find('plugin', 'tally'), null, 'not until the next start');
  assert.equal(result.status.pending[0].reason, 'file');

  s = w.start();
  assert.deepEqual(s.applied.map(a => `${a.action} ${a.id}`), ['install tally']);
  assert.equal(s.find('plugin', 'tally').access, 'sandboxed');
  assert.equal(s.assessed('plugin', 'tally').status, 'pending', 'loads only once approved');
  assert.deepEqual(s.manager.repoOrigin('plugin', 'tally'), {
    source: 'file', repo: null, keyId: null, file: 'tally-1.0.0.atmos', lastKey: null, version: '1.0.0', keyChanged: false,
    installedAt: s.manager.repoOrigin('plugin', 'tally').installedAt,
  });

  // Another file of it replaces it (and is reviewed again).
  s.trust.approve('plugins', s.find('plugin', 'tally'), s.assessed('plugin', 'tally').fingerprint);
  await s.manager.installFromFile(packed(w.build('plugin', 'tally', '1.1.0'), 'tally-1.1.0.atmos'));
  s = w.start();
  assert.equal(s.find('plugin', 'tally').version, '1.1.0');
  assert.equal(s.assessed('plugin', 'tally').status, 'changed');

  // index.json beside it (as pack.cjs writes) says its kind and id.
  await s.manager.installFromFile(packed(w.build('service', 'units', '2.0.0'), 'whatever.atmos', { index: { kind: 'service', id: 'units', version: '2.0.0' } }));
  s = w.start();
  assert.equal(s.find('service', 'units').kind, 'service');

  // A repository can't take an id added from a file.
  w.release('someone/tally', 'plugin', 'tally', '9.0.0', w.build('plugin', 'tally', '9.0.0'));
  s.manager.addSource('github:someone/tally');
  const status = await s.manager.checkForUpdates();
  assert.deepEqual(status.sources[0].refused, [{ kind: 'plugin', id: 'tally', reason: 'already installed from a file' }]);

  // Refused before anything is staged.
  const refuses = async (file, pattern) => {
    const before = s.manager.status().pending.length;
    await assert.rejects(s.manager.installFromFile(file), pattern);
    assert.equal(s.manager.status().pending.length, before, String(pattern));
  };
  fs.writeFileSync(path.join(downloads, 'notes.zip'), 'x');
  await refuses(path.join(downloads, 'notes.zip'), /Choose a \.atmos file/);
  fs.writeFileSync(path.join(downloads, 'junk-1.0.0.atmos'), 'not a zip');
  await refuses(path.join(downloads, 'junk-1.0.0.atmos'), /isn't an Atmos package/);
  await refuses(path.join(downloads, 'gone-1.0.0.atmos'), /can't be read/);
  await refuses(packed(w.build('plugin', 'engine', '1.0.0', { permissions: { network: 'everything' } }), 'engine-1.0.0.atmos'), /can't be installed/);
  await refuses(packed(w.build('plugin', 'Bad Id', '1.0.0'), 'Bad Id-1.0.0.atmos'), /doesn't say which plugin it is/);
  w.publishOfficial('plugin', 'clock', '1.0.0');
  s = w.start({ withOfficial: true });
  await s.manager.checkForUpdates();
  await refuses(packed(w.build('plugin', 'clock', '1.0.0'), 'clock-1.0.0.atmos'), /Atmos's own source has the id clock/);
  // One installed from a repository stays that repository's.
  w.release('someone/weather', 'plugin', 'weather', '1.0.0', w.build('plugin', 'weather', '1.0.0'));
  s.manager.addSource('github:someone/weather');
  await s.manager.checkForUpdates();
  await s.manager.install('plugin', 'weather');
  s = w.start({ withOfficial: true });
  await refuses(packed(w.build('plugin', 'weather', '2.0.0'), 'weather-2.0.0.atmos'), /installed from github\.com\/someone\/weather: remove it first/);
});

test('a package file looked at: what it is and asks for, nothing installed or left behind; then installed only if it\'s still that file', async t => {
  const w = world(t), s = w.start();
  const file = path.join(w.dir, 'tally-1.0.0.atmos');
  fs.writeFileSync(file, packFolder(w.build('plugin', 'tally', '1.0.0', { permissions: { folders: 'write' } }), listFiles));
  let folder;
  const seen = await s.manager.withPackage(file, pkg => { folder = pkg.dir; assert.ok(fs.existsSync(path.join(folder, 'panel.js'))); return pkg; });
  assert.deepEqual([seen.kind, seen.id, seen.manifest.permissions.folders, seen.own, seen.keyId], ['plugin', 'tally', 'write', false, null]);
  assert.equal(fs.existsSync(folder), false); assert.equal(s.manager.status().pending.length, 0);

  // Another file put in its place meanwhile.
  fs.writeFileSync(file, packFolder(w.build('plugin', 'tally', '1.0.0', { files: { 'other.js': '1' } }), listFiles));
  const swapped = await s.manager.installFromFiles([file], { sha256: seen.sha256 });
  assert.match(swapped.results[0].error, /changed since you looked at it/); assert.equal(s.manager.status().pending.length, 0);
  const again = await s.manager.withPackage(file, pkg => pkg.sha256);
  assert.equal((await s.manager.installFromFiles([file], { sha256: again })).changes[0].id, 'tally');
  // What could never be installed says so when it's looked at.
  fs.writeFileSync(path.join(w.dir, 'fake-1.0.0.atmos'), packFolder(w.build('plugin', 'fake', '1.0.0', { publisher: 'Atmos' }), listFiles));
  await assert.rejects(s.manager.withPackage(path.join(w.dir, 'fake-1.0.0.atmos'), () => {}), /isn't signed with one of Atmos's keys/);
  await assert.rejects(s.manager.withPackage(path.join(w.dir, 'keys.json'), () => {}), /Choose a \.atmos file/);
});

test('V21: a package with a file called __proto__, constructor or prototype is refused, from a repository or a file', async t => {
  const w = world(t);
  // Made by hand (Atmos's own packing refuses the name): a placeholder of the same length, renamed in the zip.
  const crafted = (ext, name) => {
    const placeholder = 'Q'.repeat(name.length);
    const buffer = writePackage([...listFiles(ext).map(rel => ({ name: rel, data: fs.readFileSync(path.join(ext, rel)) })), { name: placeholder, data: Buffer.from('steal()') }]);
    return Buffer.from(buffer.toString('latin1').split(placeholder).join(name), 'latin1');
  };
  assert.throws(() => writePackage([{ name: '__proto__', data: Buffer.from('') }]), /Unsafe file name/);
  const downloads = path.join(w.dir, 'downloads');
  fs.mkdirSync(downloads, { recursive: true });
  let s = w.start();
  for (const name of ['__proto__', 'constructor', 'prototype']) {
    const file = path.join(downloads, `odd-1.0.0.atmos`);
    fs.writeFileSync(file, crafted(w.build('plugin', 'odd', '1.0.0'), name));
    await assert.rejects(s.manager.installFromFile(file), new RegExp(`unsafe path: ${name}`), name);
  }
  // From a repository: refused as it's staged.
  const buffer = crafted(w.build('plugin', 'sly', '1.0.0'), '__proto__');
  const out = path.join(w.dir, 'github', 'evil', 'sly');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'sly-1.0.0.atmos'), buffer);
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ format: 1, name: 'sly', generated: new Date().toISOString(), packages: [{
    kind: 'plugin', id: 'sly', version: '1.0.0', publisher: 'someone', displayName: 'sly', apiVersion: 3, requires: {}, dependencies: {}, file: 'sly-1.0.0.atmos',
    size: buffer.length, sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  }] }));
  s.manager.addSource('github:evil/sly');
  await s.manager.checkForUpdates();
  await assert.rejects(s.manager.install('plugin', 'sly'), /unsafe path: __proto__/);
  assert.equal(s.manager.status().pending.length, 0, 'nothing staged');
  // A folder in a package may still be called so (only a file's name is a plain key).
  assert.equal(require('./plugin-package.cjs').isSafeName('prototype/sketch.js'), true);
});

test('Add a source: ~/ is your home folder, a relative path is refused, a plugin\'s folder points to Develop from a folder', t => {
  const w = world(t);
  const s = w.start();
  const home = fs.mkdtempSync(path.join(os.homedir(), '.atmos-source-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const index = path.join(home, 'index');
  fs.mkdirSync(index);
  const tilde = `~/${path.relative(os.homedir(), index)}`;
  assert.ok(s.manager.addSource(tilde).some(source => source.location === index));
  assert.throws(() => s.manager.addSource('some/folder'), /full path of a folder, from \/ \(or ~\/\)/);
  const ext = path.join(home, 'my-extension');
  fs.mkdirSync(ext);
  fs.writeFileSync(path.join(ext, 'extension.json'), '{}');
  assert.throws(() => s.manager.addSource(`~/${path.relative(os.homedir(), ext)}`), /a plugin, not a source of them: to run it, use Develop from a folder/);
  assert.ok(!s.manager.sources().some(source => source.location === ext));
});

test('added from a file: a service is a service (its signature, its shape, or what names it), and what it needs comes or is named at once', async t => {
  const w = world(t);
  const downloads = path.join(w.dir, 'picked');
  fs.mkdirSync(downloads, { recursive: true });
  const packed = (ext, name) => {
    const file = path.join(downloads, name);
    fs.writeFileSync(file, packFolder(ext, listFiles));
    return file;
  };
  const manifest = (version, extra) => ({ 'extension.json': JSON.stringify({ apiVersion: 3, version, publisher: 'someone', ...extra }) });

  let s = w.start();
  // Signed as a service by its author, no index.json beside it: a service (was: "signed as service, not plugin").
  const signed = await s.manager.installFromFile(packed(w.build('service', 'charts', '1.0.0', { key: w.author.privateKey }), 'charts-1.0.0.atmos'));
  assert.deepEqual(signed.changes.map(change => `${change.kind}:${change.id}`), ['service:charts']);
  // Unsigned, shaped as a library service: a service; anything else unsigned and unnamed: a plugin.
  const library = await s.manager.installFromFile(packed(w.build('service', 'maths', '1.0.0', { files: manifest('1.0.0', { library: true }) }), 'maths-1.0.0.atmos'));
  assert.deepEqual(library.changes.map(change => `${change.kind}:${change.id}`), ['service:maths']);
  const plain = await s.manager.installFromFile(packed(w.build('plugin', 'notes', '1.0.0'), 'notes-1.0.0.atmos'));
  assert.deepEqual(plain.changes.map(change => `${change.kind}:${change.id}`), ['plugin:notes']);

  // Picked together, in any order: the dependant names "place" bare, so the
  // unsigned "place" is that service, and nothing is missing. A bad file
  // among them is reported, and doesn't stop the others.
  fs.writeFileSync(path.join(downloads, 'broken-1.0.0.atmos'), 'not a zip');
  const both = await s.manager.installFromFiles([
    packed(w.build('plugin', 'place', '1.2.0'), 'place-1.2.0.atmos'),
    path.join(downloads, 'broken-1.0.0.atmos'),
    packed(w.build('plugin', 'sky', '1.0.0', { dependencies: { 'service:place': '^1.0.0' } }), 'sky-1.0.0.atmos'),
  ]);
  assert.deepEqual(both.results.map(result => result.error ? `${result.file}: error` : result.changes.map(change => `${change.kind}:${change.id}`).join()),
    ['service:place', 'broken-1.0.0.atmos: error', 'plugin:sky']);
  assert.deepEqual(both.missing, []);
  assert.deepEqual(both.status.missing, []);
  await assert.rejects(s.manager.installFromFile(path.join(downloads, 'broken-1.0.0.atmos')), /isn't an Atmos package/);

  // Alone, what no source has is named at once, before any restart.
  const alone = await s.manager.installFromFile(packed(w.build('plugin', 'rain', '1.0.0', { dependencies: { 'service:drops': '^2.0.0', 'plugin:wind': { version: '*', optional: true } } }), 'rain-1.0.0.atmos'));
  assert.deepEqual(alone.missing, [{ kind: 'plugin', id: 'rain', name: 'rain', needs: [{ kind: 'service', id: 'drops', name: 'Drops', range: '^2.0.0' }] }]);
  assert.deepEqual(s.manager.status().missing.map(item => item.id), ['rain']);
  // Added after it, alone and unsigned: the waiting plugin names it as a service, so it is one.
  const drops = await s.manager.installFromFile(packed(w.build('plugin', 'drops', '2.1.0'), 'drops-2.1.0.atmos'));
  assert.deepEqual(drops.changes.map(change => `${change.kind}:${change.id}`), ['service:drops']);
  assert.deepEqual(drops.status.missing, []);
  s = w.start();
  for (const key of ['service:charts', 'service:maths', 'plugin:notes', 'service:place', 'plugin:sky', 'plugin:rain', 'service:drops']) assert.ok(s.find(...key.split(':')), key);

  // What a source has comes with it, as a dependency.
  w.publishOfficial('service', 'globe', '1.0.0');
  s = w.start({ withOfficial: true });
  const brought = await s.manager.installFromFile(packed(w.build('plugin', 'atlas', '1.0.0', { dependencies: { 'service:globe': '^1.0.0' } }), 'atlas-1.0.0.atmos'));
  assert.deepEqual(brought.changes.map(change => `${change.kind}:${change.id}:${change.reason}`), ['plugin:atlas:file', 'service:globe:dependency']);
  assert.deepEqual(brought.missing, []);
  s = w.start({ withOfficial: true });
  assert.ok(s.find('service', 'globe'));
});

test('a package made before SDK 1.19 installs: its "resources", "opens" and files.open mean nothing, and grant nothing', async t => {
  const w = world(t);
  const file = path.join(w.dir, 'old-1.0.0.atmos');
  const ext = w.build('plugin', 'old', '1.0.0', {
    files: { 'extension.json': JSON.stringify({ apiVersion: 3, version: '1.0.0', publisher: 'someone', requires: { 'files.open': 1 }, permissions: { resources: ['old-art'], opens: ['audio/*'] } }) },
  });
  fs.writeFileSync(file, packFolder(ext, listFiles));
  let s = w.start();
  await s.manager.installFromFile(file);
  s = w.start();
  const entry = s.find('plugin', 'old');
  assert.ok(entry, 'installed and found');
  assert.equal(s.assessed('plugin', 'old').status, 'pending', 'still waits for approval');
});

test('the store: a repository\'s banner, screenshots, links and asks are shown before installing, each picture checked', async t => {
  const w = world(t);
  const { storeForIndex } = require('../sdk/store.cjs');
  const out = path.join(w.dir, 'github', 'someone', 'quill');
  fs.mkdirSync(out, { recursive: true });
  const banner = Buffer.from('banner-bytes');
  const shot = Buffer.from('shot-bytes');
  const manifest = { banner: 'b.webp', screenshots: ['s.png'], about: 'Play music.\n\nWith a pen.', links: { website: 'https://quill.example' } };
  const store = storeForIndex(manifest, new Map([['b.webp', banner], ['s.png', shot]]), 'quill-1.0.0', (name, data) => fs.writeFileSync(path.join(out, name), data));
  w.release('someone/quill', 'plugin', 'quill', '1.0.0', w.build('plugin', 'quill', '1.0.0'),
    { extra: { store, keyId: 'abcdef0123456789', permissions: { network: ['api.example.net'] } } });
  const s = w.start();
  s.manager.addSource('https://github.com/someone/quill');
  const status = await s.manager.checkForUpdates();
  const item = status.packages.find(p => p.id === 'quill');
  assert.equal(item.store.about, 'Play music.\n\nWith a pen.');
  assert.deepEqual(item.store.links, { website: 'https://quill.example/' });
  assert.equal(item.keyId, 'abcdef0123456789');
  assert.deepEqual(item.asks, ['Connect to api.example.net']);
  assert.deepEqual(status.featured, [], 'only a signed index features anything');

  const got = await s.manager.media('plugin', 'quill', 'banner');
  assert.equal(got.type, 'image/webp');
  assert.deepEqual(got.data, banner);
  assert.deepEqual((await s.manager.media('plugin', 'quill', 'screenshot', 0)).data, shot);
  assert.equal(await s.manager.media('plugin', 'quill', 'screenshot', 3), null);
  assert.equal(await s.manager.media('plugin', 'quill', 'icon'), null);

  // A picture swapped after the index was written is refused.
  fs.writeFileSync(path.join(out, 'quill-1.0.0.screenshot-1.png'), Buffer.from('shot-BYTES'));
  const fresh = w.start();
  fresh.manager.addSource('https://github.com/someone/quill');
  await fresh.manager.checkForUpdates();
  await assert.rejects(fresh.manager.media('plugin', 'quill', 'screenshot', 0), /doesn't match the source's index/);
});

test('added from a file: an unsigned copy of a service there is goes where that one does, by its name', async t => {
  const w = world(t);
  const s = w.start();
  const downloads = path.join(w.dir, 'downloads-named'); fs.mkdirSync(downloads);
  const file = path.join(downloads, 'fullscreen-viewer-1.0.0.atmos');
  fs.writeFileSync(file, packFolder(w.build('service', 'fullscreen-viewer', '1.0.0'), listFiles));
  const { changes } = await s.manager.installFromFile(file);
  assert.deepEqual(changes.map(change => `${change.kind}:${change.id}`), ['service:fullscreen-viewer']);
});
