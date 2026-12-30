'use strict';
// Installing over what's there: what an approval covers, and what a plugin's copy from someone else isn't given.
// Atmos's own start (main.js): pending changes, then the list, then trust; removals and resets forget the approval and folders.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHasher, listFiles } = require('./plugin-integrity.cjs');
const { signPlugin } = require('./plugin-signing.cjs');
const { packFolder } = require('./plugin-package.cjs');
const { createPluginCatalog } = require('./plugin-catalog.cjs');
const { createPluginTrust } = require('./plugin-trust.cjs');
const { createPluginManager } = require('./plugin-manager.cjs');
const { isAtmos } = require('./atmos-name.cjs');

const key = () => crypto.generateKeyPairSync('ed25519').privateKey;

function world(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-makers-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const userData = path.join(dir, 'user');
  const approvalsFile = path.join(userData, 'approvals.json');
  fs.mkdirSync(userData);
  const installedRoot = kind => path.join(dir, 'installed', kind);
  function pack(id, version, { manifest = {}, files = {}, privateKey = null, kind = 'plugin' } = {}) {
    const folder = fs.mkdtempSync(path.join(dir, 'build-'));
    const written = { 'plugin.json': JSON.stringify({ id, apiVersion: 4, version, displayName: id, publisher: 'someone', ...manifest }), 'panel.js': 'export default 1;', ...files };
    for (const [name, content] of Object.entries(written)) fs.writeFileSync(path.join(folder, name), content);
    if (privateKey) signPlugin(folder, { kind, id, privateKey, hasher: createHasher(null), embedPublicKey: true });
    const file = path.join(folder, `${id}-${version}.atmos`);
    fs.writeFileSync(file, packFolder(folder, listFiles));
    return file;
  }
  function start() {
    let catalog;
    const none = () => path.join(dir, 'none');
    const manager = createPluginManager({ userData, installedRoot, trustedKeys: new Map(), installed: () => (catalog ? [...catalog.list('plugins'), ...catalog.list('services')] : []), warn() {} });
    const applied = manager.applyPending();
    catalog = createPluginCatalog({ bundledRoot: none, installedRoot, previousRoot: manager.previousRoot, trustedKeys: new Map(), warn() {} });
    const trust = createPluginTrust({ approvalsFile, bundledRoot: none, trustedKeys: new Map(), warn() {} });
    const forgotten = applied.filter(change => change.action === 'remove' || change.dataReset || change.afterRemoval).map(change => `${change.kind}:${change.id}`);
    for (const change of applied) if (forgotten.includes(`${change.kind}:${change.id}`)) trust.revoke(change);
    trust.assessAll(catalog);
    const get = id => trust.get(catalog.find('plugins', id));
    return { manager, applied, forgotten, get, version: id => catalog.find('plugins', id)?.version, approve: id => trust.approve('plugins', catalog.find('plugins', id), get(id).fingerprint) };
  }
  /** `file` added, Atmos started again, and approved. */
  async function have(id, file) {
    await start().manager.installFromFile(file);
    const s = start();
    s.approve(id);
    return start();
  }
  return { dir, userData, approvalsFile, pack, start, have };
}

test('plugin.json and extension.json that disagree are refused, and one installed before that was checked doesn\'t load', async t => {
  const w = world(t);
  const old = JSON.stringify({ id: 'two', apiVersion: 4, version: '1.0.0', displayName: 'two' });
  await assert.rejects(w.start().manager.installFromFile(w.pack('two', '1.0.0', { files: { 'extension.json': old } })), /say different things/);
  const same = { 'plugin.json': old, 'extension.json': old };
  const s = await w.have('two', w.pack('two', '1.0.0', { files: same }));
  assert.equal(s.get('two').status, 'approved', 'the same bytes, as npm run pack writes them');
  fs.writeFileSync(path.join(w.dir, 'installed', 'plugins', 'two', 'plugin.json'), old.replace('"two"}', '"too"}'));
  assert.equal(w.start().get('two').loadable, false);
});

test('an update with the approved key that needs more than showing web pages asks again', async t => {
  const web = { permissions: { web: true }, isolation: 'origin' };
  for (const older of [false, true]) {
    const w = world(t), privateKey = key();
    let s = await w.have('pages', w.pack('pages', '1.0.0', { manifest: web, privateKey }));
    assert.equal(s.get('pages').webOnly, true);
    if (older) { // approved by an Atmos that didn't write it down
      const stored = JSON.parse(fs.readFileSync(w.approvalsFile, 'utf8'));
      const list = stored.approvals || stored.extensions || stored;
      delete list['plugin:pages'].webOnly;
      fs.writeFileSync(w.approvalsFile, JSON.stringify(stored));
    }
    await s.manager.installFromFile(w.pack('pages', '1.0.1', { manifest: web, privateKey }));
    s = w.start();
    assert.equal(s.get('pages').status, 'approved', 'still only that: nothing to ask');
    await s.manager.installFromFile(w.pack('pages', '1.0.2', { manifest: web, privateKey, files: { 'main.cjs': '' } }));
    s = w.start();
    assert.equal(s.version('pages'), '1.0.2');
    assert.equal(s.get('pages').loadable, false);
    assert.match(s.get('pages').reason, /full access/);
  }
});

test('an approval of full access from before that was kept isn\'t asked for again', async t => {
  const w = world(t), privateKey = key(), manifest = { permissions: { node: ['fs'], ipc: true } }, files = { 'main.cjs': '' };
  let s = await w.have('tool', w.pack('tool', '1.0.0', { manifest, files, privateKey }));
  const stored = JSON.parse(fs.readFileSync(w.approvalsFile, 'utf8'));
  delete (stored.approvals || stored.extensions || stored)['plugin:tool'].webOnly;
  fs.writeFileSync(w.approvalsFile, JSON.stringify(stored));
  await s.manager.installFromFile(w.pack('tool', '1.0.1', { manifest, files, privateKey }));
  s = w.start();
  assert.deepEqual([s.version('tool'), s.get('tool').status], ['1.0.1', 'approved']);
});

test('someone else\'s copy of an id waits for the next start, and is given nothing the first one had', async t => {
  for (const [name, second] of [['another key', key()], ['no key any more', null]]) {
    const w = world(t);
    const s = await w.have('diary', w.pack('diary', '1.0.0', { privateKey: key() }));
    const kept = path.join(w.userData, 'diary');
    fs.mkdirSync(kept);
    await s.manager.installFromFile(w.pack('diary', '1.0.1', { privateKey: second }));
    assert.match(s.manager.installWaits('plugin', 'diary'), /someone else/, name);
    assert.deepEqual(s.manager.applyPending({ only: new Set(['plugin:diary']) }), [], name);
    const next = w.start();
    assert.deepEqual([next.version('diary'), next.get('diary').status, next.forgotten], ['1.0.1', 'pending', ['plugin:diary']], name);
    assert.equal(fs.existsSync(kept), false, name);
    assert.equal(fs.readdirSync(path.join(w.userData, '_archive')).length, 1, 'put aside, not deleted');
  }
});

test('the same maker\'s update goes in place at once and keeps everything, also when they start signing', async t => {
  const mine = key();
  for (const [name, first, second] of [['same key', mine, mine], ['signed from now on', null, mine], ['never signed', null, null]]) {
    const w = world(t);
    const s = await w.have('diary', w.pack('diary', '1.0.0', { privateKey: first }));
    fs.mkdirSync(path.join(w.userData, 'diary'));
    await s.manager.installFromFile(w.pack('diary', '1.0.1', { privateKey: second }));
    assert.equal(s.manager.installWaits('plugin', 'diary'), null, name);
    const done = s.manager.applyPending({ only: new Set(['plugin:diary']) });
    assert.deepEqual([done.length, done[0].dataReset], [1, undefined], name);
    assert.equal(fs.existsSync(path.join(w.userData, 'diary')), true, name);
  }
});

test('removed with its data, then added again before a restart: it starts afresh', async t => {
  const w = world(t), privateKey = key();
  const s = await w.have('diary', w.pack('diary', '1.0.0', { privateKey }));
  const kept = path.join(w.userData, 'diary');
  fs.mkdirSync(kept);
  s.manager.remove('plugin', 'diary', { deleteData: true });
  await s.manager.installFromFile(w.pack('diary', '1.0.1', { privateKey }));
  await s.manager.installFromFile(w.pack('diary', '1.0.2', { privateKey })); // and again: what the removal asked for stays
  assert.deepEqual(s.manager.applyPending({ only: new Set(['plugin:diary']) }), [], 'its data goes as Atmos starts, not under it');
  const next = w.start();
  assert.deepEqual([next.version('diary'), next.get('diary').status, next.forgotten], ['1.0.2', 'pending', ['plugin:diary']]);
  assert.equal(fs.existsSync(kept), false);
});

test('removed, its data kept, then added again before a restart: the data is there, and it asks again', async t => {
  const w = world(t), privateKey = key();
  const s = await w.have('diary', w.pack('diary', '1.0.0', { privateKey }));
  fs.mkdirSync(path.join(w.userData, 'diary'));
  s.manager.remove('plugin', 'diary', { deleteData: false });
  await s.manager.installFromFile(w.pack('diary', '1.0.1', { privateKey }));
  const next = w.start();
  assert.deepEqual([next.get('diary').status, next.forgotten], ['pending', ['plugin:diary']]);
  assert.equal(fs.existsSync(path.join(w.userData, 'diary')), true);
});

test('the ids Atmos keeps for its own are nobody else\'s, whatever kind they say', async t => {
  const w = world(t);
  for (const id of ['location', 'wallpaper', 'trading', 'fullscreen-viewer']) {
    await assert.rejects(w.start().manager.installFromFile(w.pack(id, '1.0.0', { privateKey: key() })), /Atmos keeps the id/, id);
  }
});

test('only Atmos\'s keys say Atmos, however it\'s written', async t => {
  const w = world(t), manager = w.start().manager;
  for (const publisher of ['Atmos', ' ATMOS ', 'Atm\u200bos', '\u0410tmos', 'A.t.m.o.s', '\uff21\uff34\uff2d\uff2f\uff33']) {
    assert.equal(isAtmos(publisher), true, JSON.stringify(publisher));
    await assert.rejects(manager.installFromFile(w.pack('n', '1.0.0', { manifest: { publisher } })), /publisher is Atmos/, JSON.stringify(publisher));
  }
  for (const publisher of ['Atmos Weather', 'Atmosphere', 'Tomas', '', null, undefined]) assert.equal(isAtmos(publisher), false, String(publisher));
});
