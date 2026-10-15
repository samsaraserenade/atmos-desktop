const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/** persist.js in a page with Atmos's preload: atmosCore.shellState is the main process's store. */
async function page(t, { kept = null, refused = false, local = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-persist-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.copyFileSync(path.join(__dirname, '..', 'persist.js'), path.join(dir, 'persist.js'));
  const calls = [];
  const storage = { ...local };
  global.window = new EventTarget();
  global.window.atmosCore = {
    shellState: {
      load: () => { calls.push(['load']); return { raw: kept, revision: kept ? 1 : 0, ...(refused ? { refused: true } : {}) }; },
      save: raw => { calls.push(['save', raw]); },
      saveSync: raw => { calls.push(['saveSync', raw]); return true; },
    },
  };
  global.localStorage = { getItem: key => storage[key] ?? null, setItem: (key, value) => { storage[key] = value; calls.push(['localStorage', key]); } };
  t.after(() => { delete global.window; delete global.localStorage; });
  const persist = await import(pathToFileURL(path.join(dir, 'persist.js')).href);
  return { persist, calls, storage };
}

const saved = value => JSON.stringify({ coreState: { 'store-test': { version: 1, data: { value } } } });

test('the main process\'s copy wins; saves go to it, never to localStorage', async t => {
  const { persist, calls } = await page(t, { kept: saved(7), local: { samsara_v4: saved(1) } });
  const prefs = persist.registerCoreStateNamespace('store-test', { defaults: { value: 0 } });
  persist.load();
  assert.equal(prefs.value, 7, 'read from the main process, not the older localStorage copy');
  prefs.value = 8;
  persist.save();
  const sent = calls.filter(([kind]) => kind === 'save');
  assert.equal(sent.length, 1);
  assert.equal(JSON.parse(sent[0][1]).coreState['store-test'].data.value, 8);
  assert.equal(calls.some(([kind]) => kind === 'localStorage'), false);
});

test('the first start after the move: localStorage\'s copy is handed over once, and kept', async t => {
  const { persist, calls, storage } = await page(t, { kept: null, local: { samsara_v4: saved(3) } });
  const prefs = persist.registerCoreStateNamespace('store-test', { defaults: { value: 0 } });
  persist.load();
  assert.equal(prefs.value, 3);
  assert.deepEqual(calls.filter(([kind]) => kind === 'save'), [['save', saved(3)]], 'handed over as it was');
  assert.equal(storage.samsara_v4, saved(3), 'localStorage keeps its copy');
});

test('saves while the page unloads are synchronous', async t => {
  const { persist, calls } = await page(t, { kept: saved(1) });
  const prefs = persist.registerCoreStateNamespace('store-test', { defaults: { value: 0 } });
  persist.load();
  prefs.value = 2;
  persist.scheduleSave(1000);
  window.dispatchEvent(new Event('pagehide'));
  const last = calls.at(-1);
  assert.equal(last[0], 'saveSync');
  assert.equal(JSON.parse(last[1]).coreState['store-test'].data.value, 2);
});

test('a window the main process refuses gets defaults and hands nothing over', async t => {
  const { persist, calls } = await page(t, { refused: true, local: { samsara_v4: saved(5) } });
  const prefs = persist.registerCoreStateNamespace('store-test', { defaults: { value: 0 } });
  persist.load();
  assert.equal(prefs.value, 0);
  assert.equal(calls.some(([kind]) => kind === 'save'), false);
});
