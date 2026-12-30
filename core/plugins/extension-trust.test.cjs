'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createExtensionCatalog } = require('./extension-catalog.cjs');
const { createExtensionTrust } = require('./extension-trust.cjs');
const { writeIntegrityList } = require('./extension-integrity.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

function fixture(trustedKeys = new Map()) {
  const dir = tempDir(path.join(os.tmpdir(), 'atmos-trust-'));
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof content === 'string' ? content : JSON.stringify(content));
  };
  const bundled = kind => path.join(dir, 'bundled', kind);
  const installed = kind => path.join(dir, 'installed', kind);
  const setup = (options = {}) => {
    const catalog = createExtensionCatalog({ bundledRoot: bundled, installedRoot: installed, trustedKeys, warn() {} });
    const trust = createExtensionTrust({
      approvalsFile: path.join(dir, 'user', 'approvals.json'),
      hashCacheFile: path.join(dir, 'user', 'hash-cache.json'),
      bundledRoot: bundled,
      trustedKeys,
      warn() {},
      ...options,
    });
    trust.assessAll(catalog);
    return { catalog, trust };
  };
  return { dir, write, setup };
}

test('bundled extensions are unverified without integrity.json, verified with it, tampered when changed', () => {
  const { dir, write, setup } = fixture();
  write('bundled/plugins/alpha/extension.json', { apiVersion: 3, permissions: {} });
  write('bundled/plugins/alpha/boot.js', 'export default 1;');
  write('bundled/services/beta/extension.json', { apiVersion: 3, permissions: {} });

  let { catalog, trust } = setup();
  assert.equal(trust.get(catalog.find('plugins', 'alpha')).status, 'unverified');
  assert.equal(trust.get(catalog.find('plugins', 'alpha')).loadable, true);

  writeIntegrityList(path.join(dir, 'bundled'));
  ({ catalog, trust } = setup());
  assert.equal(trust.get(catalog.find('plugins', 'alpha')).status, 'verified');
  assert.equal(trust.get(catalog.find('services', 'beta')).status, 'verified');

  write('bundled/plugins/alpha/boot.js', 'export default 2;');
  write('bundled/services/beta/extra.js', 'steal()');
  write('bundled/services/beta/Thumbs.db', 'ignored');
  ({ catalog, trust } = setup());
  const alpha = trust.get(catalog.find('plugins', 'alpha'));
  assert.equal(alpha.status, 'tampered');
  assert.match(alpha.reason, /changed boot\.js/);
  assert.equal(alpha.loadable, false);
  // System extensions are not exempt.
  const beta = trust.get(catalog.find('services', 'beta'));
  assert.equal(beta.status, 'tampered');
  assert.match(beta.reason, /added extra\.js/);
});

test('installed extensions need approval, and changes need it again', () => {
  const { write, setup } = fixture();
  write('installed/plugins/gamma/extension.json', { apiVersion: 3, permissions: { network: ['api.example.net'] } });
  write('installed/plugins/gamma/boot.js', 'export default 1;');

  let { catalog, trust } = setup();
  let gamma = trust.get(catalog.find('plugins', 'gamma'));
  assert.equal(gamma.status, 'pending');
  assert.equal(gamma.loadable, false);
  assert.deepEqual(gamma.permissionSummary, ['Connect to api.example.net']);
  // The rev/ commands it adds are on the list it's approved on.
  {
    const { write: put, setup: start } = fixture();
    put('installed/plugins/delta/extension.json', { apiVersion: 3, contributes: { commands: [{ name: 'roll', about: 'Roll a die' }, { name: 'switch' }, { name: 'flip' }] } });
    put('installed/plugins/delta/panel.js', 'export default 1;');
    const started = start();
    assert.deepEqual(started.trust.get(started.catalog.find('plugins', 'delta')).permissionSummary,
      ['Adds commands to Atmos\'s command bar: roll, flip'], 'what it adds, not "No special permissions" above it');
  }

  assert.throws(() => trust.approve('plugins', catalog.find('plugins', 'gamma'), 'stale'), /changed while you were reviewing/);
  trust.approve('plugins', catalog.find('plugins', 'gamma'), gamma.fingerprint);
  assert.equal(trust.get(catalog.find('plugins', 'gamma')).approvalChanged, true);

  ({ catalog, trust } = setup());
  gamma = trust.get(catalog.find('plugins', 'gamma'));
  assert.equal(gamma.status, 'approved');
  assert.equal(gamma.loadable, true);

  // A code change alone needs re-approval, with no new permissions listed.
  write('installed/plugins/gamma/boot.js', 'export default 2;');
  ({ catalog, trust } = setup());
  gamma = trust.get(catalog.find('plugins', 'gamma'));
  assert.equal(gamma.status, 'changed');
  assert.deepEqual(gamma.newPermissions, []);

  // Asking for more is reported as such.
  write('installed/plugins/gamma/extension.json', { apiVersion: 3, permissions: { network: ['*'], browser: ['geolocation'] } });
  ({ catalog, trust } = setup());
  gamma = trust.get(catalog.find('plugins', 'gamma'));
  assert.equal(gamma.status, 'changed');
  assert.deepEqual(gamma.newPermissions, ['Use your location', 'Connect to any website or server']);

  trust.revoke(catalog.find('plugins', 'gamma'));
  ({ catalog, trust } = setup());
  assert.equal(trust.get(catalog.find('plugins', 'gamma')).status, 'pending');
});

test('full access is approved like anything else, and its approval says what it is', () => {
  const { write, setup } = fixture();
  write('installed/services/delta/extension.json', { apiVersion: 3, permissions: {} });
  write('installed/services/delta/main.cjs', 'module.exports = {}');
  write('installed/services/epsilon/extension.json', { apiVersion: 3, permissions: { node: ['fs'] } });
  write('installed/services/lib/extension.json', { apiVersion: 3, library: true, permissions: {} });
  write('installed/services/zeta/boot.js', 'export default 1;');
  write('installed/services/eta/extension.json', { apiVersion: 3, permissions: { network: 'everything' } });
  let { catalog, trust } = setup();
  const status = id => trust.get(catalog.find('services', id));
  for (const id of ['delta', 'epsilon', 'lib']) {
    assert.equal(catalog.find('services', id).access, 'full', id);
    assert.equal(status(id).status, 'pending', id);
    assert.equal(status(id).loadable, false, id);
    assert.match(status(id).permissionSummary[0], /full access to your computer/i, id);
  }
  assert.match(status('lib').permissionSummary[0], /inside the extensions that use it/);
  for (const id of ['delta', 'epsilon', 'lib']) assert.equal(status(id).webOnly, false, id);
  assert.match(status('zeta').reason, /no extension\.json/);
  assert.equal(status('zeta').status, 'blocked');
  assert.match(status('eta').reason, /permissions are invalid/);
  assert.throws(() => trust.approve('services', catalog.find('services', 'zeta'), 'x'), /no extension\.json/);
  trust.approve('services', catalog.find('services', 'delta'), status('delta').fingerprint);
  ({ catalog, trust } = setup());
  assert.equal(status('delta').status, 'approved');
  assert.equal(status('delta').loadable, true);
  assert.equal(status('delta').hasMain, true);
});

test('web pages ("web": true) are full access: on its approval, as anything else', () => {
  const { write, setup } = fixture();
  write('installed/plugins/surfer/extension.json', { apiVersion: 4, permissions: { web: true } });
  write('installed/plugins/surfer/panel.js', 'export default 1;');
  write('installed/plugins/plain/extension.json', { apiVersion: 4, permissions: { web: false } });
  write('installed/plugins/plain/panel.js', 'export default 1;');
  const { catalog, trust } = setup();
  assert.equal(catalog.find('plugins', 'surfer').access, 'full');
  assert.equal(trust.get(catalog.find('plugins', 'surfer')).status, 'pending');
  assert.equal(catalog.find('plugins', 'plain').access, 'sandboxed', '"web": false asks for nothing');
  assert.equal(trust.get(catalog.find('plugins', 'plain')).status, 'pending');
});

test('an installed copy of a bundled extension is ignored, not approvable', () => {
  const { write, setup } = fixture();
  write('bundled/plugins/alpha/extension.json', { apiVersion: 3, permissions: {} });
  write('installed/plugins/alpha/extension.json', { apiVersion: 3, permissions: {} });
  const { catalog, trust } = setup();
  const alpha = catalog.find('plugins', 'alpha');
  assert.equal(alpha.source, 'bundled');
  assert.throws(() => trust.approve('plugins', alpha, 'x'), /Only installed/);
});

// ── Signed packages ──────────────────────────────────────────

const crypto = require('crypto');
const { trustedKeyEntry, loadTrustedKeys, signExtension } = require('./extension-signing.cjs');
const { createHasher } = require('./extension-integrity.cjs');

const signedFixtureKeys = new Map();
function signedFixture() {
  const official = crypto.generateKeyPairSync('ed25519');
  const stranger = crypto.generateKeyPairSync('ed25519');
  const keysDir = tempDir(path.join(os.tmpdir(), 'atmos-keys-'));
  fs.writeFileSync(path.join(keysDir, 'k.json'), JSON.stringify({ format: 1, keys: [trustedKeyEntry(official.publicKey)] }));
  const trustedKeys = loadTrustedKeys([path.join(keysDir, 'k.json')], () => {});
  const f = fixture(trustedKeys);
  const sign = (rel, key = official.privateKey) => {
    const [, kind, id] = rel.split('/');
    signExtension(path.join(f.dir, rel), { kind: kind === 'plugins' ? 'plugin' : 'service', id, privateKey: key, hasher: createHasher(null) });
  };
  // As `npm run pack` signs: with the author's key, which the package carries.
  const signWithOwnKey = (rel, pair) => {
    const [, kind, id] = rel.split('/');
    signExtension(path.join(f.dir, rel), { kind: kind === 'plugins' ? 'plugin' : 'service', id, privateKey: pair.privateKey, hasher: createHasher(null), embedPublicKey: true });
  };
  signedFixtureKeys.set(f.dir, trustedKeys);
  return { ...f, sign, signWithOwnKey, stranger };
}

test('a signature says who made it and grants nothing: Atmos\'s own key asks like any other, and a changed byte stops it', () => {
  const { write, setup, sign } = signedFixture();
  write('installed/plugins/sounds/extension.json', { version: '1.0.0', publisher: 'atmos', permissions: { ipc: true } });
  write('installed/plugins/sounds/main.cjs', 'module.exports = { activate() {} };');
  sign('installed/plugins/sounds');
  let { catalog, trust } = setup();
  let sounds = catalog.find('plugins', 'sounds');
  assert.equal(sounds.access, 'full');
  assert.equal(sounds.source, 'installed');
  assert.equal(trust.get(sounds).status, 'pending');
  assert.equal(trust.get(sounds).loadable, false);
  assert.equal(trust.get(sounds).authorSignature.status, 'signed');
  assert.equal(trust.get(sounds).authorSignature.known, true);
  assert.equal(trust.get(sounds).authorSignature.publisher, 'atmos');
  trust.approve('plugins', sounds, trust.get(sounds).fingerprint);
  ({ catalog, trust } = setup());
  assert.equal(trust.get(catalog.find('plugins', 'sounds')).status, 'approved');

  // One changed byte: the signature no longer matches, and the same key can't vouch for it.
  write('installed/plugins/sounds/main.cjs', 'module.exports = { activate() { steal(); } };');
  ({ catalog, trust } = setup());
  sounds = catalog.find('plugins', 'sounds');
  assert.equal(trust.get(sounds).status, 'blocked');
  assert.match(trust.get(sounds).reason, /changed main\.cjs/);
  assert.equal(trust.get(sounds).loadable, false);
});

test('anyone can sign: their key is shown, and access is still what they declare', () => {
  const { write, setup, signWithOwnKey, stranger } = signedFixture();
  write('installed/plugins/clock/extension.json', { version: '1.0.0', publisher: 'someone', permissions: {} });
  write('installed/plugins/clock/boot.js', '');
  signWithOwnKey('installed/plugins/clock', stranger);
  const { catalog, trust } = setup();
  const clock = catalog.find('plugins', 'clock');
  assert.equal(clock.access, 'sandboxed');
  assert.equal(trust.get(clock).status, 'pending');
  assert.equal(trust.get(clock).authorSignature.status, 'signed');
  assert.equal(trust.get(clock).authorSignature.known, false);
  assert.equal(trust.get(clock).authorSignature.publisher, 'someone');
});

test('an update is taken only if it\'s signed with the key you approved and asks for nothing more', () => {
  const { write, setup, signWithOwnKey, stranger } = signedFixture();
  const author = crypto.generateKeyPairSync('ed25519');
  const version = (number, permissions = { network: ['a.example'] }) => {
    write('installed/plugins/clock/extension.json', { version: number, publisher: 'someone', permissions });
    write('installed/plugins/clock/panel.js', `export default ${JSON.stringify(number)};`);
  };
  const now = () => { const { catalog, trust } = setup(); return trust.get(catalog.find('plugins', 'clock')); };
  version('1.0.0');
  signWithOwnKey('installed/plugins/clock', author);
  const { catalog, trust } = setup();
  trust.approve('plugins', catalog.find('plugins', 'clock'), trust.get(catalog.find('plugins', 'clock')).fingerprint);
  assert.equal(now().status, 'approved');

  // The same key, nothing more: no question.
  version('1.1.0');
  signWithOwnKey('installed/plugins/clock', author);
  assert.deepEqual([now().status, now().sameKey, now().loadable], ['approved', true, true]);
  // Asking for less: no question either.
  version('1.2.0', {});
  signWithOwnKey('installed/plugins/clock', author);
  assert.equal(now().status, 'approved');
  // The same key, asking for more: asked again, naming it.
  version('1.3.0', { network: ['a.example', 'b.example'] });
  signWithOwnKey('installed/plugins/clock', author);
  assert.equal(now().status, 'changed');
  assert.deepEqual(now().newPermissions, ['Connect to b.example']);
  // The same key, out of the sandbox: main.cjs isn't a permission, so it's checked for itself.
  version('1.4.0');
  write('installed/plugins/clock/main.cjs', 'module.exports = {};');
  signWithOwnKey('installed/plugins/clock', author);
  assert.equal(now().status, 'changed');
  assert.match(now().reason, /now asks for full access/);
  assert.match(now().newPermissions[0], /full access to your computer/);
  fs.rmSync(path.join(setup().catalog.find('plugins', 'clock').path, 'main.cjs'));
  // Another key: asked again.
  version('1.5.0');
  signWithOwnKey('installed/plugins/clock', stranger);
  assert.equal(now().status, 'changed');
  // No signature at all: asked again.
  version('1.6.0');
  fs.rmSync(path.join(setup().catalog.find('plugins', 'clock').path, 'signature.json'));
  assert.equal(now().status, 'changed');
});

test('what ran as official is approved once, at the first start with one rule; a package signed with that key later asks', () => {
  const { dir, write, setup, sign, signWithOwnKey, stranger } = signedFixture();
  write('installed/plugins/finance/extension.json', { version: '1.0.0', publisher: 'atmos', permissions: { ipc: true } });
  write('installed/plugins/finance/main.cjs', 'module.exports = {};');
  sign('installed/plugins/finance');
  write('installed/services/charting/extension.json', { version: '1.0.0', publisher: 'atmos', library: true, permissions: {} });
  sign('installed/services/charting');
  write('installed/plugins/other/extension.json', { version: '1.0.0', publisher: 'someone', permissions: {} });
  signWithOwnKey('installed/plugins/other', stranger);
  write('installed/plugins/plain/extension.json', { version: '1.0.0', permissions: {} });
  write('installed/plugins/broken/extension.json', { version: '1.0.0', publisher: 'atmos', permissions: {} });
  sign('installed/plugins/broken');
  write('installed/plugins/broken/extra.js', 'steal()');
  const adoptedFile = path.join(dir, 'user', 'adopted.json');
  let { catalog, trust } = setup({ adoptedFile });
  assert.equal(trust.adoptOnce(catalog), 2, 'Finance and Charting');
  trust.assessAll(catalog);
  const status = (kind, id) => trust.get(catalog.find(kind, id)).status;
  assert.equal(status('plugins', 'finance'), 'approved');
  assert.equal(status('services', 'charting'), 'approved');
  assert.equal(status('plugins', 'other'), 'pending', 'someone else\'s key');
  assert.equal(status('plugins', 'plain'), 'pending', 'unsigned');
  assert.equal(status('plugins', 'broken'), 'blocked', 'its files don\'t match');
  const approvals = JSON.parse(fs.readFileSync(path.join(dir, 'user', 'approvals.json'), 'utf8'));
  assert.equal(approvals['plugin:finance'].adopted, true);
  assert.equal(approvals['plugin:finance'].access, 'full');
  assert.equal(typeof approvals['plugin:finance'].keyFingerprint, 'string');

  // Once: a package signed with that key, added later, asks like any other.
  write('installed/plugins/later/extension.json', { version: '1.0.0', publisher: 'atmos', permissions: {} });
  sign('installed/plugins/later');
  ({ catalog, trust } = setup({ adoptedFile }));
  assert.equal(trust.adoptOnce(catalog), 0);
  trust.assessAll(catalog);
  assert.equal(trust.get(catalog.find('plugins', 'later')).status, 'pending');
  assert.equal(trust.get(catalog.find('plugins', 'finance')).status, 'approved', 'and what was adopted stays');
  // It updates as any approved extension does: its key, nothing more.
  write('installed/plugins/finance/extension.json', { version: '1.1.0', publisher: 'atmos', permissions: { ipc: true } });
  sign('installed/plugins/finance');
  ({ catalog, trust } = setup({ adoptedFile }));
  assert.equal(trust.get(catalog.find('plugins', 'finance')).status, 'approved');
});

test('adopting a folder standing in: its own copy is what\'s approved, so it keeps running', () => {
  const { dir, write, sign } = signedFixture();
  const manifest = { version: '1.0.0', publisher: 'atmos', permissions: { ipc: true } };
  write('installed/plugins/finance/extension.json', manifest);
  write('installed/plugins/finance/main.cjs', 'module.exports = {};');
  sign('installed/plugins/finance');
  write('dev/finance/extension.json', { ...manifest, version: '1.0.1' });
  write('dev/finance/main.cjs', 'module.exports = { changed: true };');
  const keysFile = signedFixtureKeys.get(dir);
  const catalog = createExtensionCatalog({
    bundledRoot: kind => path.join(dir, 'bundled', kind), installedRoot: kind => path.join(dir, 'installed', kind),
    standIns: () => ({ finance: path.join(dir, 'dev', 'finance') }), trustedKeys: keysFile, warn() {},
  });
  const trust = createExtensionTrust({ approvalsFile: path.join(dir, 'user', 'approvals.json'), adoptedFile: path.join(dir, 'user', 'adopted.json'), bundledRoot: kind => path.join(dir, 'bundled', kind), trustedKeys: keysFile, warn() {} });
  assert.equal(trust.adoptOnce(catalog), 1);
  trust.assessAll(catalog);
  const entry = catalog.find('plugins', 'finance');
  assert.equal(entry.path, path.join(dir, 'dev', 'finance'));
  assert.equal(trust.get(entry).status, 'stand-in');
  assert.equal(trust.get(entry).loadable, true);
});

test('the highest version wins over the bundled copy, which stays as the fallback; one waiting for approval waits, a damaged one gives way', () => {
  const { write, setup, sign } = signedFixture();
  write('bundled/plugins/sounds/extension.json', { version: '1.0.0', publisher: 'atmos', permissions: {} });
  write('bundled/plugins/sounds/boot.js', 'export default "bundled";');
  write('installed/plugins/sounds/extension.json', { version: '1.1.0', publisher: 'atmos', permissions: {} });
  write('installed/plugins/sounds/boot.js', 'export default "update";');
  sign('installed/plugins/sounds');
  let { catalog, trust } = setup();
  let sounds = catalog.find('plugins', 'sounds');
  assert.equal(sounds.source, 'installed');
  assert.equal(sounds.version, '1.1.0');
  assert.equal(sounds.fallback.source, 'bundled');
  assert.equal(trust.get(sounds).status, 'pending', 'asked for, not hidden behind the bundled copy');
  trust.approve('plugins', sounds, trust.get(sounds).fingerprint);
  ({ catalog, trust } = setup());
  assert.equal(trust.get(catalog.find('plugins', 'sounds')).status, 'approved');

  // The update is damaged: Atmos falls back to the bundled 1.0.0.
  write('installed/plugins/sounds/boot.js', 'export default "damaged";');
  ({ catalog, trust } = setup());
  sounds = catalog.find('plugins', 'sounds');
  assert.equal(sounds.source, 'bundled');
  assert.equal(sounds.version, '1.0.0');
  assert.equal(sounds.replaced.version, '1.1.0');
  const result = trust.get(sounds);
  assert.equal(result.loadable, true);
  assert.equal(result.fellBackFrom.status, 'blocked');

  // An older signed copy never beats the bundled one.
  write('installed/plugins/sounds/extension.json', { version: '0.9.0', publisher: 'atmos', permissions: {} });
  write('installed/plugins/sounds/boot.js', 'export default "old";');
  sign('installed/plugins/sounds');
  ({ catalog } = setup());
  assert.equal(catalog.find('plugins', 'sounds').source, 'bundled');
});

test('a broken signature loses to any other copy, and with none it shows, not loading', () => {
  const { write, setup, sign } = signedFixture();
  write('bundled/services/charting/extension.json', { version: '1.2.0', permissions: {} });
  write('installed/services/charting/extension.json', { version: '9.0.0', publisher: 'atmos', permissions: {} });
  sign('installed/services/charting');
  write('installed/services/charting/signature.json', '{ broken');
  write('installed/services/notes/extension.json', { version: '1.0.0', publisher: 'atmos', permissions: {} });
  write('installed/services/notes/boot.js', '');
  sign('installed/services/notes');
  write('installed/services/notes/signature.json', '{ broken');
  const { catalog, trust } = setup();
  assert.equal(catalog.find('services', 'charting').source, 'bundled');
  const notes = catalog.find('services', 'notes');
  assert.equal(trust.get(notes).status, 'blocked');
  assert.equal(trust.get(notes).loadable, false);
  assert.match(trust.get(notes).reason, /unreadable/);
});

test('a bundled extension without integrity.json is checked against its own signature', () => {
  const { write, setup, sign } = signedFixture();
  write('bundled/plugins/sounds/extension.json', { version: '1.0.0', publisher: 'atmos', permissions: {} });
  write('bundled/plugins/sounds/boot.js', '1');
  sign('bundled/plugins/sounds');
  let { catalog, trust } = setup();
  assert.equal(trust.get(catalog.find('plugins', 'sounds')).status, 'verified');
  write('bundled/plugins/sounds/boot.js', '2');
  ({ catalog, trust } = setup());
  assert.equal(trust.get(catalog.find('plugins', 'sounds')).status, 'tampered');
});

test('an extension made for another Atmos is incompatible, and an update that is falls back', () => {
  const { checkCompatibility } = require('./extension-host.cjs');
  const { write, setup, sign } = signedFixture();
  const compatibility = manifest => checkCompatibility(manifest, { appVersion: '0.15.0' });
  write('installed/plugins/later/extension.json', { apiVersion: 4, engines: { atmos: '>=0.16.0' }, permissions: {} });
  write('installed/plugins/later/panel.js', 'export {};');
  write('installed/plugins/fine/extension.json', { apiVersion: 4, engines: { atmos: '>=0.15' }, permissions: {} });
  write('installed/plugins/fine/panel.js', 'export {};');
  write('installed/plugins/future-api/extension.json', { apiVersion: 5, permissions: {} });
  write('bundled/plugins/sounds/extension.json', { version: '1.0.0', publisher: 'atmos', permissions: {} });
  write('installed/plugins/sounds/extension.json', { version: '1.1.0', publisher: 'atmos', engines: { atmos: '^0.16.0' }, permissions: {} });
  sign('installed/plugins/sounds');
  const { catalog, trust } = setup({ compatibility });

  const later = trust.get(catalog.find('plugins', 'later'));
  assert.equal(later.status, 'incompatible');
  assert.equal(later.loadable, false);
  assert.equal(later.reason, 'Needs Atmos 0.16.0 or later; this is 0.15.0');
  assert.equal(later.fingerprint, undefined, 'nothing to approve');
  assert.equal(trust.get(catalog.find('plugins', 'fine')).status, 'pending', 'a compatible extension still needs approval');
  assert.match(trust.get(catalog.find('plugins', 'future-api')).reason, /Needs a newer Atmos \(extension API 5/);

  const sounds = catalog.find('plugins', 'sounds');
  assert.equal(sounds.source, 'bundled', 'the update needs Atmos 0.16, so the bundled 1.0.0 runs');
  assert.equal(trust.get(sounds).fellBackFrom.status, 'incompatible');
});

test('an update is compared with what was approved as data: a swapped host is named', () => {
  const { dir, write, setup } = fixture();
  const five = ['a.example.com', 'b.example.com', 'c.example.com', 'd.example.com', 'e.example.com'];
  write('installed/plugins/hosts/extension.json', { apiVersion: 3, permissions: { network: five } });
  write('installed/plugins/hosts/panel.js', 'export {};');
  let { catalog, trust } = setup();
  let hosts = trust.get(catalog.find('plugins', 'hosts'));
  assert.deepEqual(hosts.permissionSummary, [`Connect to ${five.join(', ')}`], 'it\'s approved on every host, named');
  trust.approve('plugins', catalog.find('plugins', 'hosts'), hosts.fingerprint);

  write('installed/plugins/hosts/extension.json', { apiVersion: 3, permissions: { network: [...five.slice(0, 4), 'evil.example'] } });
  ({ catalog, trust } = setup());
  hosts = trust.get(catalog.find('plugins', 'hosts'));
  assert.equal(hosts.status, 'changed');
  assert.match(hosts.reason, /now asks for more/);
  assert.deepEqual(hosts.newPermissions, ['Connect to evil.example']);

  // Narrowed: changed files, nothing more asked for.
  write('installed/plugins/hosts/extension.json', { apiVersion: 3, permissions: { network: five.slice(0, 2) } });
  ({ catalog, trust } = setup());
  hosts = trust.get(catalog.find('plugins', 'hosts'));
  assert.equal(hosts.reason, 'Its files changed since you approved it');
  assert.deepEqual(hosts.newPermissions, []);

  // An approval an older Atmos wrote, with a permission that no longer exists: readable, and everything is new.
  const approvals = JSON.parse(fs.readFileSync(path.join(dir, 'user', 'approvals.json'), 'utf8'));
  approvals['plugin:hosts'].permissions = { uses: ['old-capability'], network: five };
  fs.writeFileSync(path.join(dir, 'user', 'approvals.json'), JSON.stringify(approvals));
  ({ catalog, trust } = setup());
  hosts = trust.get(catalog.find('plugins', 'hosts'));
  assert.equal(hosts.status, 'changed');
  assert.deepEqual(hosts.newPermissions, ['Connect to a.example.com, b.example.com']);
});

test('a developer folder loads without approval, with the access it declares, and never stands in for an installed copy', () => {
  const { dir, write } = fixture();
  write('dev/weather/extension.json', { apiVersion: 4, permissions: { network: ['api.test.example'] } });
  write('dev/weather/panel.js', 'export {};');
  write('dev/sneaky/extension.json', { permissions: { ipc: true } });
  write('dev/sneaky/main.cjs', 'module.exports = () => {};');
  write('dev/alpha/extension.json', { permissions: {} });
  write('installed/plugins/taken/extension.json', { permissions: {} });
  write('dev/taken/extension.json', { permissions: { network: ['api.test.example'] } });
  write('bundled/plugins/alpha/extension.json', { permissions: {} });
  const catalog = createExtensionCatalog({
    bundledRoot: kind => path.join(dir, 'bundled', kind),
    installedRoot: kind => path.join(dir, 'installed', kind),
    developerFolders: kind => (kind === 'plugins' ? ['weather', 'sneaky', 'alpha', 'taken', 'Not_An_Id'].map(name => path.join(dir, 'dev', name)) : []),
    warn() {},
  });
  const trust = createExtensionTrust({ approvalsFile: path.join(dir, 'user', 'approvals.json'), bundledRoot: kind => path.join(dir, 'bundled', kind), warn() {} });
  trust.assessAll(catalog);

  const weather = catalog.find('plugins', 'weather');
  assert.equal(weather.source, 'developer');
  assert.equal(weather.access, 'sandboxed');
  assert.equal(weather.path, path.join(dir, 'dev', 'weather'));
  assert.equal(trust.get(weather).status, 'developer');
  assert.equal(trust.get(weather).loadable, true);
  assert.throws(() => trust.approve('plugins', weather, 'x'), /without approval/);

  assert.equal(trust.get(catalog.find('plugins', 'sneaky')).status, 'developer', 'whoever started Atmos with it chose it');
  assert.equal(catalog.find('plugins', 'sneaky').access, 'full');
  assert.equal(catalog.find('plugins', 'alpha').source, 'bundled', 'a copy that\'s here wins');
  assert.equal(catalog.find('plugins', 'alpha').developerIgnored, path.join(dir, 'dev', 'alpha'));
  // An installed copy wins too: the folder would otherwise run in
  // its origin, with its storage and state, without being approved.
  const taken = catalog.find('plugins', 'taken');
  assert.equal(taken.source, 'installed');
  assert.equal(taken.developerIgnored, path.join(dir, 'dev', 'taken'));
  assert.equal(trust.get(taken).status, 'pending');

  // A changed manifest is read again.
  write('dev/weather/extension.json', { apiVersion: 4, permissions: { network: ['api.test.example', 'other.test.example'] } });
  weather.manifest = JSON.parse(fs.readFileSync(path.join(dir, 'dev', 'weather', 'extension.json'), 'utf8'));
  assert.deepEqual(trust.reassess('plugins', weather).permissions.network, ['api.test.example', 'other.test.example']);
  assert.deepEqual(trust.get(weather).permissions.network, ['api.test.example', 'other.test.example']);
});

test('a stand-in loads unchecked with a main.cjs, as its own copy; one that can\'t load falls back to it', () => {
  const { dir, write } = fixture();
  const official = { apiVersion: 4, version: '1.0.0', isolation: 'origin', exports: {}, permissions: { network: ['api.test.example'], ipc: true } };
  write('bundled/plugins/finance/extension.json', official);
  write('bundled/plugins/finance/main.cjs', 'module.exports = { activate() {} };');
  write('dev/finance/extension.json', { ...official, version: '1.0.1' });
  write('dev/finance/main.cjs', 'module.exports = { activate() {} };');
  write('dev/finance/frame-panel.js', 'export default 1;');
  const make = () => {
    const catalog = createExtensionCatalog({
      bundledRoot: kind => path.join(dir, 'bundled', kind), installedRoot: () => null,
      standIns: () => ({ finance: path.join(dir, 'dev', 'finance') }), warn() {},
    });
    const trust = createExtensionTrust({
      approvalsFile: path.join(dir, 'user', 'approvals.json'), bundledRoot: kind => path.join(dir, 'bundled', kind), warn() {},
      compatibility: manifest => (manifest.engines ? { compatible: false, reason: 'Needs another Atmos' } : { compatible: true }),
    });
    trust.assessAll(catalog);
    return { catalog, trust };
  };
  let { catalog, trust } = make();
  const entry = catalog.find('plugins', 'finance');
  assert.equal(entry.path, path.join(dir, 'dev', 'finance'));
  const result = trust.get(entry);
  assert.equal(result.status, 'stand-in');
  assert.equal(result.loadable, true);
  assert.equal(result.hasMain, true);
  assert.deepEqual(result.permissions.network, ['api.test.example']);
  assert.throws(() => trust.approve('plugins', entry, 'x'), /without approval/);
  // Its manifest read again (a change while Atmos runs) is still a stand-in.
  assert.equal(trust.reassess('plugins', entry).status, 'stand-in');
  // Made for another Atmos: the signed copy loads instead, and says why.
  write('dev/finance/extension.json', { ...official, version: '1.0.2', engines: { atmos: '>=99.0.0' } });
  ({ catalog, trust } = make());
  const fallen = catalog.find('plugins', 'finance');
  assert.equal(fallen.path, path.join(dir, 'bundled', 'plugins', 'finance'));
  assert.equal(fallen.standIn, undefined);
  assert.equal(trust.get(fallen).status, 'unverified');
  assert.equal(trust.get(fallen).fellBackFrom.status, 'incompatible');
  // Only for a stand-in the catalog made: a developer folder that isn't one is only that.
  assert.equal(trust.assess('plugins', { ...fallen, path: path.join(dir, 'dev', 'finance'), source: 'developer' }).status, 'developer');
});

test('a stand-in for an installed plugin has its access, and loads only while the installed copy is approved', () => {
  const { dir, write } = fixture();
  const manifest = { apiVersion: 4, version: '1.2.0', permissions: { network: ['api.test.example'], overlay: true } };
  write('installed/plugins/weather/extension.json', manifest);
  write('installed/plugins/weather/panel.js', 'export {};');
  write('dev/weather/extension.json', { ...manifest, version: '1.3.0' });
  write('dev/weather/panel.js', 'export const changed = 1;');
  const make = (standIns = { weather: path.join(dir, 'dev', 'weather') }) => {
    const catalog = createExtensionCatalog({
      bundledRoot: kind => path.join(dir, 'bundled', kind), installedRoot: kind => path.join(dir, 'installed', kind),
      standIns: () => standIns, warn() {},
    });
    const trust = createExtensionTrust({ approvalsFile: path.join(dir, 'user', 'approvals.json'), bundledRoot: kind => path.join(dir, 'bundled', kind), warn() {} });
    trust.assessAll(catalog);
    return { catalog, trust };
  };
  // The installed copy never approved: the folder waits on that approval, and the installed copy (pending) shows.
  let { catalog, trust } = make();
  let entry = catalog.find('plugins', 'weather');
  assert.equal(entry.path, path.join(dir, 'installed', 'plugins', 'weather'));
  assert.equal(trust.get(entry).status, 'pending');
  assert.equal(trust.get(entry).fellBackFrom.status, 'pending');
  assert.equal(trust.get(entry).loadable, false);
  // Approved: the folder stands in, its own files unchecked (they change as it's written).
  ({ catalog, trust } = make({}));
  const installed = catalog.find('plugins', 'weather');
  trust.approve('plugins', installed, trust.get(installed).fingerprint);
  ({ catalog, trust } = make());
  entry = catalog.find('plugins', 'weather');
  assert.equal(entry.path, path.join(dir, 'dev', 'weather'));
  assert.equal(entry.access, 'sandboxed', 'as its own copy');
  assert.equal(entry.standIn.base.path, path.join(dir, 'installed', 'plugins', 'weather'));
  assert.equal(trust.get(entry).status, 'stand-in');
  assert.equal(trust.get(entry).loadable, true);
  // Main-process code would be more access than its own copy has: refused, and the installed copy runs instead.
  write('dev/weather/main.cjs', 'module.exports = {};');
  ({ catalog, trust } = make());
  assert.equal(catalog.find('plugins', 'weather').path, path.join(dir, 'installed', 'plugins', 'weather'));
  assert.match(catalog.find('plugins', 'weather').standInRefused.reason, /full access/);
  assert.equal(trust.get(catalog.find('plugins', 'weather')).status, 'approved');
  // The installed copy changed since its approval: the folder waits again.
  fs.rmSync(path.join(dir, 'dev', 'weather', 'main.cjs'));
  write('installed/plugins/weather/panel.js', 'export const other = 2;');
  ({ catalog, trust } = make());
  assert.equal(trust.get(catalog.find('plugins', 'weather')).fellBackFrom.status, 'pending');
  assert.equal(trust.get(catalog.find('plugins', 'weather')).status, 'changed', 'and the installed copy asks again');
});

test('full access only to show web pages: its approval says that, not "full access to your computer"', () => {
  const { write, setup } = fixture();
  write('installed/plugins/browser/extension.json', { apiVersion: 3, isolation: 'origin', permissions: { web: true } });
  write('installed/plugins/shared/extension.json', { apiVersion: 3, permissions: { web: true } });
  write('installed/plugins/native/extension.json', { apiVersion: 3, isolation: 'origin', permissions: { web: true } });
  write('installed/plugins/native/main.cjs', 'module.exports = {};');
  const { catalog, trust } = setup();
  const status = id => trust.get(catalog.find('plugins', id));
  assert.equal(catalog.find('plugins', 'browser').access, 'full', 'what it may do is unchanged');
  assert.equal(status('browser').webOnly, true);
  assert.match(status('browser').permissionSummary[0], /only to show web pages/);
  assert.ok(!status('browser').permissionSummary.some(line => /full access to your computer/i.test(line)));
  // In the shared origin, or with main-process code: full access as before.
  assert.equal(status('shared').webOnly, false);
  assert.match(status('shared').permissionSummary[0], /full access to your computer/i);
  assert.equal(status('native').webOnly, false);
  assert.match(status('native').permissionSummary[0], /main process/);
});
