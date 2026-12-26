'use strict';
// Folders you choose for an extension (extension-folders.cjs, atmos.folders):
// only inside what was picked, nothing hidden, no way out through a link,
// no system or Atmos folder given, writes whole or not at all.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFolderGrants } = require('./extension-folders.cjs');
const { createDeveloperFolderStore } = require('./extension-developer-folders.cjs');
const { createDeveloperFolders } = require('../../system/extensions/extension-developer.cjs');

const MUSIC = 'plugin:music';
const OTHER = 'plugin:other';

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-folders-'));
  const atmosDir = path.join(home, '.config', 'atmos');
  fs.mkdirSync(atmosDir, { recursive: true });
  fs.writeFileSync(path.join(atmosDir, 'extension-approvals.json'), '{}');
  const music = path.join(home, 'Music');
  fs.mkdirSync(path.join(music, 'Album', '.covers'), { recursive: true });
  fs.writeFileSync(path.join(music, 'Album', 'one.mp3'), 'one');
  fs.writeFileSync(path.join(music, 'Album', 'cover.jpg'), 'jpg');
  fs.writeFileSync(path.join(music, 'Album', '.covers', 'hidden.mp3'), 'hidden');
  fs.writeFileSync(path.join(music, '.hidden.mp3'), 'hidden');
  fs.writeFileSync(path.join(home, 'secret.txt'), 'secret');
  const file = path.join(atmosDir, 'extension-folders.json');
  const grants = () => createFolderGrants({ file, atmosDir, home });
  return { home, atmosDir, music, file, grants, done: () => fs.rmSync(home, { recursive: true, force: true }) };
}

test('a picked folder is listed, read and kept across restarts; nothing else is reachable', async () => {
  const t = setup();
  try {
    const g = t.grants();
    assert.deepEqual(g.list(MUSIC), []);
    await assert.rejects(g.read(MUSIC, path.join(t.music, 'Album', 'one.mp3')), /isn’t in a folder you were given/);
    assert.deepEqual(g.add(MUSIC, t.music), { path: t.music, name: 'Music' });
    const listed = await g.walk(MUSIC, t.music);
    assert.deepEqual(listed.map(f => path.relative(t.music, f.path)), ['Album/cover.jpg', 'Album/one.mp3']);
    assert.equal(listed[1].size, 3);
    assert.deepEqual((await g.walk(MUSIC, t.music, { extensions: ['MP3'] })).map(f => path.basename(f.path)), ['one.mp3']);
    const whole = await g.read(MUSIC, path.join(t.music, 'Album', 'one.mp3'));
    assert.equal(whole.bytes.toString(), 'one');
    assert.equal(whole.size, 3);
    assert.equal((await g.read(MUSIC, path.join(t.music, 'Album', 'one.mp3'), { offset: -2 })).bytes.toString(), 'ne');
    assert.equal((await g.read(MUSIC, path.join(t.music, 'Album', 'one.mp3'), { offset: 1, length: 1 })).bytes.toString(), 'n');
    // Another extension wasn't given it; a file beside it wasn't either.
    await assert.rejects(g.read(OTHER, path.join(t.music, 'Album', 'one.mp3')), /isn’t in a folder/);
    await assert.rejects(g.read(MUSIC, path.join(t.home, 'secret.txt')), /isn’t in a folder/);
    await assert.rejects(g.read(MUSIC, path.join(t.music, '..', 'secret.txt')), /isn’t in a folder/);
    // Kept: a new Atmos reads the same grants.
    assert.deepEqual(t.grants().list(MUSIC).map(f => f.path), [t.music]);
    assert.equal(g.forget(MUSIC, t.music), true);
    assert.deepEqual(t.grants().list(MUSIC), []);
  } finally { t.done(); }
});

test('hidden files and folders are never listed or reached', async () => {
  const t = setup();
  try {
    const g = t.grants();
    g.add(MUSIC, t.music);
    const names = (await g.walk(MUSIC, t.music)).map(f => f.path);
    assert.ok(!names.some(name => name.includes('hidden')));
    await assert.rejects(g.read(MUSIC, path.join(t.music, '.hidden.mp3')), /hidden/);
    await assert.rejects(g.read(MUSIC, path.join(t.music, 'Album', '.covers', 'hidden.mp3')), /hidden/);
    await assert.rejects(g.write(MUSIC, path.join(t.music, '.bashrc'), Buffer.from('x')), /hidden/);
  } finally { t.done(); }
});

test('the home folder can be given, but Atmos’s own settings in it stay out of reach', async () => {
  const t = setup();
  try {
    const g = t.grants();
    g.add(MUSIC, t.home);
    await assert.rejects(g.read(MUSIC, path.join(t.atmosDir, 'extension-approvals.json')), /hidden/);
    await assert.rejects(g.write(MUSIC, path.join(t.atmosDir, 'extension-approvals.json'), Buffer.from('{}')), /hidden/);
    assert.ok(!(await g.walk(MUSIC, t.home)).some(f => f.path.includes('.config')));
  } finally { t.done(); }
});

test('folders that can’t be given: root, system, hidden, Atmos’s own, not a folder', () => {
  const t = setup();
  try {
    const g = t.grants();
    assert.match(g.pickProblem('/'), /whole computer/);
    assert.match(g.pickProblem('/etc'), /system folders/);
    assert.match(g.pickProblem('/usr/share'), /system folders/);
    assert.match(g.pickProblem(path.join(t.home, '.config')), /hidden/);
    assert.match(g.pickProblem(t.atmosDir), /hidden|Atmos/);
    assert.match(g.pickProblem(path.join(t.home, 'secret.txt')), /isn’t a folder/);
    assert.match(g.pickProblem(path.join(t.home, 'nowhere')), /can’t be read/);
    assert.equal(g.pickProblem(t.music), null);
    assert.throws(() => g.add(MUSIC, '/etc'), /system folders/);
    // Atmos's folder in plain sight (a portable copy) can't be given, nor anything holding it.
    const plain = path.join(t.home, 'AtmosData');
    fs.mkdirSync(plain);
    const g2 = createFolderGrants({ file: path.join(t.home, 'grants.json'), atmosDir: plain, home: t.home });
    assert.match(g2.pickProblem(t.home), /Atmos’s own folder/);
    assert.match(g2.pickProblem(plain), /Atmos’s own folder/);
  } finally { t.done(); }
});

test('a symbolic link never leads outside the folder', async () => {
  const t = setup();
  try {
    const g = t.grants();
    g.add(MUSIC, t.music);
    fs.symlinkSync(path.join(t.home, 'secret.txt'), path.join(t.music, 'secret.mp3'));
    fs.symlinkSync(t.home, path.join(t.music, 'home'));
    await assert.rejects(g.read(MUSIC, path.join(t.music, 'secret.mp3')), /outside/);
    await assert.rejects(g.read(MUSIC, path.join(t.music, 'home', 'secret.txt')), /outside/);
    await assert.rejects(g.write(MUSIC, path.join(t.music, 'home', 'new.txt'), Buffer.from('x')), /outside/);
    assert.equal(fs.readFileSync(path.join(t.home, 'secret.txt'), 'utf8'), 'secret');
    // Links aren't followed when listing.
    assert.ok(!(await g.walk(MUSIC, t.music)).some(f => /secret|home/.test(path.relative(t.music, f.path))));
    // The folder itself swapped for a link elsewhere after it was given: refused.
    fs.renameSync(t.music, `${t.music}-moved`);
    fs.symlinkSync(t.home, t.music);
    await assert.rejects(g.read(MUSIC, path.join(t.music, 'secret.txt')), /moved or gone/);
  } finally { t.done(); }
});

test('writes replace a file whole, keep its mode, and can make new files', async () => {
  const t = setup();
  try {
    const g = t.grants();
    g.add(MUSIC, t.music);
    const song = path.join(t.music, 'Album', 'one.mp3');
    fs.chmodSync(song, 0o600);
    assert.deepEqual(await g.write(MUSIC, song, Buffer.from('tagged')), { size: 6 });
    assert.equal(fs.readFileSync(song, 'utf8'), 'tagged');
    assert.equal(fs.statSync(song).mode & 0o777, 0o600);
    await g.write(MUSIC, path.join(t.music, 'Album', 'new.txt'), Buffer.from('new'));
    assert.equal(fs.readFileSync(path.join(t.music, 'Album', 'new.txt'), 'utf8'), 'new');
    assert.deepEqual(fs.readdirSync(path.join(t.music, 'Album')).filter(name => name.endsWith('.part')), []);
    await assert.rejects(g.write(MUSIC, path.join(t.music, 'Album'), Buffer.from('x')), /only files/);
    assert.throws(() => g.mayWrite(MUSIC, song, 2 * 1024 * 1024 * 1024), /1 GB/);
  } finally { t.done(); }
});

test('a file of grants it can’t read starts empty, and odd entries are dropped', () => {
  const t = setup();
  try {
    fs.writeFileSync(t.file, '{"plugin:music": ["relative", 3, "/abs"], "plugin:x": "no"}');
    const g = t.grants();
    assert.deepEqual(g.list(MUSIC).map(f => f.path), ['/abs']);
    assert.deepEqual(g.list('plugin:x'), []);
    fs.writeFileSync(t.file, 'not json');
    assert.deepEqual(t.grants().refs(), []);
  } finally { t.done(); }
});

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

test('a saved developer folder that is missing is skipped with a warning and forgotten', async t => {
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
  assert.deepEqual(store.folders(), { plugins: [keptFolder], services: [] });
  assert.equal(await host.forget(keptFolder), true);
  assert.equal(await host.forget(keptFolder), false);
  assert.deepEqual(store.folders(), { plugins: [], services: [] });
  assert.deepEqual(plugins, []);
});
