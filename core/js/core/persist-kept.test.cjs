const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/** persist.js in a page whose main process keeps `kept`; returns what each save sent. */
async function page(t, kept) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-persist-kept-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.copyFileSync(path.join(__dirname, '..', 'persist.js'), path.join(dir, 'persist.js'));
  const sent = [];
  global.window = new EventTarget();
  global.window.atmosCore = {
    shellState: {
      load: () => ({ raw: JSON.stringify(kept), revision: 1 }),
      save: raw => { sent.push(JSON.parse(raw)); },
      saveSync: raw => { sent.push(JSON.parse(raw)); return true; },
    },
  };
  global.localStorage = { getItem: () => null, setItem: () => {} };
  const error = console.error;
  console.error = () => {};
  t.after(() => { delete global.window; delete global.localStorage; console.error = error; });
  const persist = await import(pathToFileURL(path.join(dir, 'persist.js')).href);
  return { persist, sent };
}

for (const kind of ['core', 'extension']) {
  const blobKey = kind === 'core' ? 'coreState' : 'extensionState';
  const register = (persist, id, options) => (kind === 'core'
    ? persist.registerCoreStateNamespace(id, options)
    : persist.registerStateNamespace(id, options));

  test(`a ${kind} namespace whose migrate() throws keeps its saved copy, not its defaults`, async t => {
    const stored = { version: 1, data: { theme: 'mine', size: 14 } };
    const { persist, sent } = await page(t, { [blobKey]: { prefs: stored } });
    const state = register(persist, 'prefs', {
      version: 2, defaults: { theme: 'default', size: 12 },
      migrate: () => { throw new Error('a migration bug'); },
    });
    persist.load();
    assert.equal(state.theme, 'default', 'this session runs on the defaults');
    state.size = 20;
    persist.save();
    assert.deepEqual(sent.at(-1)[blobKey].prefs, stored, 'the saved copy is written back unchanged');
  });

  test(`a ${kind} namespace whose hydrate() throws keeps its saved copy, and saves normally once it loads`, async t => {
    const stored = { version: 1, data: { list: 'not an array' } };
    let broken = true;
    const { persist, sent } = await page(t, { [blobKey]: { prefs: stored } });
    const state = register(persist, 'prefs', {
      defaults: { list: [] },
      hydrate: (target, data) => { if (broken) throw new TypeError('expected an array'); Object.assign(target, data); },
    });
    persist.load();
    assert.deepEqual(state.list, []);
    persist.save();
    assert.deepEqual(sent.at(-1)[blobKey].prefs, stored);
    broken = false;
    persist.load();
    state.list = ['fixed'];
    persist.save();
    assert.deepEqual(sent.at(-1)[blobKey].prefs, { version: 1, data: { list: ['fixed'] } });
  });

  test(`a ${kind} namespace registered after load() whose hydrate() throws doesn't throw from register`, async t => {
    const stored = { version: 1, data: { a: 1 } };
    const { persist, sent } = await page(t, { [blobKey]: { late: stored } });
    persist.load();
    const state = register(persist, 'late', { defaults: { a: 0 }, hydrate: () => { throw new Error('bad'); } });
    assert.equal(state.a, 0);
    persist.save();
    assert.deepEqual(sent.at(-1)[blobKey].late, stored);
  });
}
