// surfaces.js: each surface's opacity and tint, read once from the wires bindings.js kept until 22 Dec 2026.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

/** persist.js and surfaces.js in a folder of their own, over `coreState` saved. */
async function load(coreState) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-surfaces-test-'));
  temps.push(dir);
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.mkdirSync(path.join(dir, 'theme'));
  fs.mkdirSync(path.join(dir, 'shared'));
  fs.copyFileSync(path.join(__dirname, '../shared/persist.js'), path.join(dir, 'shared/persist.js'));
  fs.copyFileSync(path.join(__dirname, 'surfaces.js'), path.join(dir, 'theme/surfaces.js'));
  const saved = new Map([['samsara_v4', JSON.stringify({ coreState })]]);
  global.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  global.window = new EventTarget();
  const persist = await import(pathToFileURL(path.join(dir, 'shared/persist.js')).href);
  const { surfaces } = await import(pathToFileURL(path.join(dir, 'theme/surfaces.js')).href);
  persist.load();
  return { surfaces, written: () => { persist.save(); return JSON.parse(saved.get('samsara_v4')).coreState; } };
}
const plain = value => JSON.parse(JSON.stringify(value));
const START = { opacity: { taskbar: 50, menus: 50, settings: 90 }, tint: {}, shadow: [], blur: 16 };

test('nothing saved: the bars at 50, the windows at 90, no tint or shadow, blur 16', async () => {
  assert.deepEqual(plain((await load({})).surfaces), START);
});

test('the wires as they were saved: a level is how see-through, a seen panel with none is solid, a gone surface is left out', async () => {
  const { surfaces, written } = await load({ bindings: { version: 4, data: {
    links: [
      { source: 'glass', target: 'taskbar', input: 'glass', level: 50 }, { source: 'glass', target: 'menus', input: 'glass' },
      { source: 'glass', target: 'settings', input: 'glass', level: 10 }, { source: 'glass', target: 'panel:files', input: 'glass', level: 10 },
      { source: 'glass', target: 'sidebar', input: 'glass', level: 30 }, { source: 'tint', target: 'settings', input: 'tint', level: 50 },
      { source: 'backdrop-shadow', target: 'windows', input: 'shadow' }, { source: 'backdrop-shadow', target: 'sidebar', input: 'shadow' },
    ],
    variables: [{ id: 'glass', type: 'glass', value: { opacity: 0, blur: 29 } }, { id: 'number-1', type: 'number', value: -180 }],
    seen: ['panel:files#glass', 'panel:files#tint', 'panel:notes#glass'],
  } } });
  const kept = { opacity: { taskbar: 50, menus: 0, settings: 90, 'panel:files': 90, 'panel:notes': 100 }, tint: { settings: 50 }, shadow: ['windows'], blur: 29 };
  assert.deepEqual(plain(surfaces), kept);
  assert.deepEqual(written().surfaces, { version: 1, data: kept });
  assert.equal(written().bindings, undefined);
});

test('what\'s saved here wins over old wires; anything that isn\'t a surface or a number is left out', async () => {
  const { surfaces } = await load({ bindings: { version: 4, data: { links: [] } }, surfaces: { version: 1, data: {
    opacity: { taskbar: 140, menus: 'x', nonsense: 5 }, tint: { 'panel:a b': 5, menus: 30.4 }, shadow: ['windows', 'windows', 'app:a b', 7], blur: 900 } } });
  assert.deepEqual(plain(surfaces), { opacity: { taskbar: 100, menus: 50, settings: 90 }, tint: { menus: 30 }, shadow: ['windows'], blur: 60 });
});
