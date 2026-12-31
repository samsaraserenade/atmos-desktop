'use strict';
// "Update now?" for a plugin that's running: what goes in is what the question was about.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listFiles } = require('./plugin-integrity.cjs');
const { packFolder } = require('./plugin-package.cjs');
const { createPluginCatalog } = require('./plugin-catalog.cjs');
const { createPluginTrust } = require('./plugin-trust.cjs');
const { createPluginManager } = require('./plugin-manager.cjs');
const { createPluginFiles } = require('./plugin-files.cjs');
const { createPluginInstalls } = require('./plugin-installs.cjs');
const frames = require('./plugin-frames.cjs');

/** Diary 1.0.0 installed, approved and running; `answer({ manager, pack })` is what happens at the question, and its button. */
async function running(t, answer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-installs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const userData = path.join(dir, 'user'), installedRoot = kind => path.join(dir, 'installed', kind), none = () => path.join(dir, 'none');
  fs.mkdirSync(userData);
  const pack = (version, permissions = {}) => {
    const folder = fs.mkdtempSync(path.join(dir, 'build-'));
    fs.writeFileSync(path.join(folder, 'plugin.json'), JSON.stringify({ id: 'diary', apiVersion: 4, version, displayName: 'Diary', publisher: 'someone', permissions }));
    fs.writeFileSync(path.join(folder, 'panel.js'), `export default '${version}';`);
    const file = path.join(folder, `diary-${version}.atmos`);
    fs.writeFileSync(file, packFolder(folder, listFiles));
    return file;
  };
  let catalog;
  const manager = createPluginManager({ userData, installedRoot, trustedKeys: new Map(), installed: () => (catalog ? [...catalog.list('plugins'), ...catalog.list('services')] : []), warn() {} });
  await manager.installFromFile(pack('1.0.0'));
  manager.applyPending();
  catalog = createPluginCatalog({ bundledRoot: none, installedRoot, previousRoot: manager.previousRoot, trustedKeys: new Map(), warn() {} });
  const trust = createPluginTrust({ approvalsFile: path.join(userData, 'approvals.json'), bundledRoot: none, trustedKeys: new Map(), warn() {} });
  trust.assessAll(catalog);
  const diary = catalog.find('plugins', 'diary');
  trust.approve('plugins', diary, trust.get(diary).fingerprint);
  trust.reassess('plugins', diary);

  const handlers = new Map(), files = createPluginFiles(), asked = [];
  let next;
  createPluginInstalls({
    electron: {
      app: { isReady: () => false }, BrowserWindow: {}, safeStorage: {}, session: { defaultSession: { clearCache: async () => {} } },
      dialog: { showMessageBox: async options => { asked.push(options); return { response: await answer({ manager, pack }) }; } },
    },
    page: { handle: (name, _roles, fn) => handlers.set(name, fn), on() {} }, ROLE: {}, frames, mustActFor() {}, catalog, manager, trust: () => trust, dependencyState: () => new Map(),
    extensionPreferences: () => null, extensionAsks: () => null, extensionData: () => null, devFolders: () => null,
    activationFailures: new Map(), stoppedNow: new Set(), removedNow: new Set(), isStartupDisabled: () => false,
    refusedForSandbox: () => new Map(), communityRefusal: () => null, webRefusal: () => null, extensionFiles: files, filesOf: files.filesOf, listedFiles: files.listedFiles,
    describePlugin: entry => ({ id: entry.id }), describeStandIn: () => ({}), loadApprovedNow() {}, stopRemovedNow() {}, activeEntries: () => [], installBrowserPermissions() {},
    atmosWindows: () => [], settingsParent: () => null, choose: async () => ({ canceled: false, filePaths: [next] }), freshPanelIcons() {}, refreshPanelWindows() {},
    updateAtmos() {}, iconOf: () => null, opensPanel: () => null, reshapePanel() {},
  });
  return { diary, asked, manager, pack, approved: () => trust.assess('plugins', diary), add: async file => { next = file; return handlers.get('extensions:add-file')({}); } };
}

test('Update now: what you were shown goes in, approved', async t => {
  const w = await running(t, () => 0);
  await w.add(w.pack('1.1.0'));
  assert.equal(w.asked.length, 1);
  assert.match(w.asked[0].message, /Update Diary to 1\.1\.0\?/);
  assert.equal(w.diary.version, '1.1.0');
  assert.equal(w.approved().status, 'approved');
});

test('Update now: another update put in its place while you were asked waits, not approved', async t => {
  const w = await running(t, async ({ manager, pack }) => {
    await manager.installFromFile(pack('1.2.0', { network: ['example.com'] }));
    return 0;
  });
  await w.add(w.pack('1.1.0'));
  assert.doesNotMatch(w.asked[0].detail, /example\.com/);
  assert.equal(w.diary.version, '1.0.0', 'the one running stays');
  assert.equal(JSON.parse(fs.readFileSync(path.join(w.diary.path, 'plugin.json'), 'utf8')).version, '1.0.0');
  assert.ok(w.manager.stagedFolder('plugin', 'diary'), 'it waits for the next start, which asks about it');
});
