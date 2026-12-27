'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDeveloperFolders } = require('./extension-developer.cjs');

function setup(t, { answer = 0, started = true } = {}) {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-dev-folders-')), 'probe');
  fs.mkdirSync(folder);
  t.after(() => fs.rmSync(path.dirname(folder), { recursive: true, force: true }));
  const said = { asked: [], sent: [] }, state = { started, loadable: true }, plugins = [], dependencies = new Map();
  const win = { isDestroyed: () => false, webContents: { send: (...args) => said.sent.push(args) } };
  const host = createDeveloperFolders({
    electron: { BrowserWindow: { getFocusedWindow: () => null }, dialog: { showMessageBox: async options => { said.asked.push(options); return { response: await answer }; } } },
    frames: { resolveRuntime: () => 'frame', describeContributions: () => ({}) },
    catalog: {
      list: kind => (kind === 'plugins' ? plugins : []),
      addDeveloperFolder(kind, where, { add = true } = {}) {
        if (plugins.some(item => item.path === where)) return { problem: 'loaded already' };
        const entry = { kind: 'plugin', id: path.basename(where), path: where, manifest: {}, access: 'sandboxed', source: 'developer' };
        if (add) plugins.push(entry);
        return { entry };
      },
      removeDeveloperFolder(kind, where) {
        const at = plugins.findIndex(item => item.path === where);
        if (at >= 0) plugins.splice(at, 1);
        return at >= 0;
      },
    },
    trust: () => ({ assess: () => ({ loadable: true, permissionSummary: ['Reads the web'] }), reassess: () => ({ loadable: state.loadable, reason: 'no' }), get: () => ({ loadable: true }) }),
    dependencyState: () => dependencies, started: () => state.started,
    extensionFiles: { forget() {} }, filesOf: () => [], listedFiles: () => [], describeExtension: entry => ({ id: entry.id }),
    activeEntries: () => plugins, isUsableAlone: () => true, installBrowserPermissions() {},
    atmosWindows: () => [win], freshPanelIcons() {}, refreshPanelWindows() {}, broadcastManager() {},
  });
  // Its watch would keep the test running.
  const { watch } = fs;
  fs.watch = () => ({ close() {} });
  t.after(() => { fs.watch = watch; });
  return { host, folder, said, state, plugins };
}

test('handed over: loaded only once you say so; chosen in Settings, not asked', async t => {
  const no = setup(t, { answer: 1 });
  assert.equal((await no.host.offer({ plugins: [no.folder] })).declined, true);
  assert.deepEqual([no.said.asked.length, no.plugins.length, no.said.sent.length], [1, 0, 0]);
  assert.match(no.said.asked[0].detail, /Reads the web/);
  assert.deepEqual((await no.host.offer({ plugins: [no.folder] }, { ask: false })).loaded.map(item => item.id), ['probe']);
  assert.equal(no.said.asked.length, 1);
  assert.deepEqual(no.said.sent, [['extensions:loaded', [{ id: 'probe' }]]]);
});

test('one question at a time: another hand-off while it\'s open is dropped', async t => {
  let say;
  const { host, folder, said, plugins } = setup(t, { answer: new Promise(resolve => { say = resolve; }) });
  const first = host.offer({ plugins: [folder] });
  assert.equal((await host.offer({ plugins: [folder] })).dropped, true);
  say(0);
  assert.equal((await first).loaded.length, 1);
  assert.deepEqual([said.asked.length, plugins.length], [1, 1]);
});

test('before Atmos has started: kept, then offered, asked about as it would have been', async t => {
  const { host, folder, said, state, plugins } = setup(t, { started: false });
  assert.equal((await host.offer({ plugins: [folder] })).queued, true);
  assert.equal(said.asked.length, 0);
  state.started = true;
  host.offerQueued();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual([said.asked.length, plugins.length], [1, 1]);
});

test('a relative path, or one that may not load, isn\'t', async t => {
  const { host, folder, state, said, plugins } = setup(t);
  assert.deepEqual(await host.offer({ plugins: ['probe', 4] }), { loaded: [], refused: [], declined: false });
  state.loadable = false;
  const { loaded, refused } = await host.offer({ plugins: [folder] }, { ask: false });
  assert.deepEqual(loaded, []);
  assert.match(refused[0].problem, /can't load \(no\)/);
  assert.equal(said.sent.length, 0);
  // Off the list again, so once it's put right it can be added.
  assert.equal(plugins.length, 0);
  state.loadable = true;
  assert.equal((await host.offer({ plugins: [folder] }, { ask: false })).loaded.length, 1);
});
