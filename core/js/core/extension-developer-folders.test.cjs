'use strict';
// Developer folders kept from Settings (extension-developer-folders.cjs), and
// what extension-developer.cjs does with them as Atmos starts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDeveloperFolderStore } = require('./extension-developer-folders.cjs');
const { createDeveloperFolders } = require('../../system/extensions/extension-developer.cjs');

test('developer folders chosen in Settings are kept across restarts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-dev-folders-'));
  try {
    const file = path.join(root, 'userData', 'extension-developer-folders.json');
    const plugin = path.join(root, 'plugins', 'probe');
    const service = path.join(root, 'services', 'helper');
    const store = createDeveloperFolderStore({ file });
    assert.deepEqual(store.folders(), { plugins: [], services: [] });
    assert.equal(store.add('plugins', plugin), true);
    assert.equal(store.add('plugins', plugin), false);
    assert.equal(store.add('services', service), true);
    assert.deepEqual(createDeveloperFolderStore({ file }).folders(), { plugins: [plugin], services: [service] });
    assert.deepEqual(fs.readdirSync(path.dirname(file)).filter(name => name.endsWith('.part')), []);
    assert.equal(store.forget(service), true);
    assert.equal(store.forget(service), false);
    assert.deepEqual(createDeveloperFolderStore({ file }).folders(), { plugins: [plugin], services: [] });
    fs.writeFileSync(file, JSON.stringify({ plugins: ['relative', 4, plugin, plugin] }));
    assert.deepEqual(store.folders(), { plugins: [plugin], services: [] });
    fs.writeFileSync(file, 'not json');
    assert.deepEqual(store.folders(), { plugins: [], services: [] });
    assert.throws(() => store.add('plugins', 'relative'), /absolute path/);
    assert.throws(() => store.add('other', plugin), /Unknown developer folder kind/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a saved developer folder that is missing is skipped with a warning and stays on the list', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-dev-missing-'));
  const file = path.join(root, 'userData', 'extension-developer-folders.json');
  const keptFolder = path.join(root, 'plugins', 'probe');
  const goneFolder = path.join(root, 'plugins', 'gone');
  fs.mkdirSync(keptFolder, { recursive: true });
  const store = createDeveloperFolderStore({ file });
  store.add('plugins', keptFolder);
  store.add('plugins', goneFolder);
  const plugins = [];
  const host = createDeveloperFolders({
    electron: { BrowserWindow: { getFocusedWindow: () => null }, dialog: { showMessageBox: async () => ({ response: 0 }) } },
    frames: { resolveRuntime: () => 'frame', describeContributions: () => ({}) },
    catalog: {
      list: kind => (kind === 'plugins' ? plugins : []),
      addDeveloperFolder(kind, where, { add = true } = {}) {
        const entry = { kind: 'plugin', id: path.basename(where), path: where, manifest: {}, access: 'sandboxed', source: 'developer' };
        if (add) plugins.push(entry);
        return { entry };
      },
      removeDeveloperFolder(kind, where) {
        const at = plugins.findIndex(entry => path.resolve(entry.path) === path.resolve(where));
        if (at < 0) return false;
        plugins.splice(at, 1);
        return true;
      },
    },
    trust: () => ({ assess: () => ({ loadable: true }), reassess: () => ({ loadable: true }), get: () => ({ loadable: true }) }),
    dependencyState: () => new Map(), started: () => true,
    extensionFiles: { forget() {} }, filesOf: () => [], listedFiles: () => [], describeExtension: entry => ({ id: entry.id }),
    activeEntries: () => plugins, isUsableAlone: () => true, installBrowserPermissions() {},
    atmosWindows: () => [], freshPanelIcons() {}, refreshPanelWindows() {}, broadcastManager() {},
    store, stopDeveloperNow: () => [],
  });
  const watch = fs.watch;
  fs.watch = () => ({ close() {} });
  const warnings = [];
  const warn = console.warn;
  const log = console.log;
  console.warn = (...args) => warnings.push(args.join(' '));
  console.log = () => {};
  t.after(() => {
    fs.watch = watch;
    console.warn = warn;
    console.log = log;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const result = await host.restore();
  assert.deepEqual(result.loaded.map(item => item.id), ['probe']);
  assert.deepEqual(result.missing, [goneFolder]);
  assert.ok(warnings.some(line => line.includes(goneFolder) && /missing/.test(line)));
  assert.deepEqual(store.folders(), { plugins: [keptFolder, goneFolder], services: [] }, 'its drive may only be unplugged');
  assert.equal(host.forget(goneFolder), true, 'Settings can still remove it');
  assert.equal(await host.forget(keptFolder), true);
  assert.equal(await host.forget(keptFolder), false);
  assert.deepEqual(store.folders(), { plugins: [], services: [] });
  assert.deepEqual(plugins, []);
});
