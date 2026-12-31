'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createShellState } = require('./shell-state.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

function folder() { return tempDir(path.join(os.tmpdir(), 'atmos-shell-state-')); }
const quiet = [];
function setup(options = {}) {
  const dir = folder();
  const file = path.join(dir, 'shell-state.json');
  return { dir, file, state: createShellState({ file, delayMs: 5, warn: message => quiet.push(message), ...options }) };
}
const blob = (extra = {}) => JSON.stringify({ coreState: { appearance: { version: 2, data: { theme: 'amoled', ...extra } } } });
const settle = ms => new Promise(resolve => setTimeout(resolve, ms));

test('nothing saved: null; a save is read back, and reaches the disk shortly after', async () => {
  const { file, state } = setup();
  assert.deepEqual(state.load(), { raw: null, revision: 0 });
  assert.equal(state.save(blob()), true);
  assert.equal(state.load().raw, blob());
  assert.equal(state.load().revision, 1);
  await settle(80);
  assert.equal(fs.readFileSync(file, 'utf8'), blob());
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter(name => name.endsWith('.tmp')), [], 'no temporary file left');
  // A new start reads it from disk.
  assert.equal(createShellState({ file }).load().raw, blob());
});

test('a disk that can\'t be written: said once, tried again, and saved once it can be', { skip: process.getuid?.() === 0 && 'root writes anywhere' }, async () => {
  const said = [];
  const waits = [];
  const { dir, file, state } = setup({ onTrouble: error => said.push(error.code), setTimer: (fn, ms) => { waits.push(ms); return setTimeout(fn, Math.min(ms, 5)); } });
  fs.chmodSync(dir, 0o555);
  state.save(blob());
  await settle(80);
  assert.deepEqual(said, ['EACCES']);
  assert.ok(waits.includes(5000), 'tried again, unhurried');
  fs.chmodSync(dir, 0o755);
  await settle(80);
  assert.equal(fs.readFileSync(file, 'utf8'), blob());
});

test('only a JSON object\'s text, within the limit, is taken', () => {
  const { state } = setup({ maxChars: 100 });
  for (const bad of [null, 42, {}, '', '[]', '"x"', 'not json', '{"a":1', `{"a":"${'x'.repeat(200)}"}`]) {
    assert.equal(state.save(bad), false, JSON.stringify(bad)?.slice(0, 40));
  }
  assert.equal(state.load().raw, null, 'nothing refused was kept');
  assert.equal(state.save(' {"a":1} '), true);
});

test('a sync save is on disk when it returns; a burst of saves writes the last', async () => {
  const { file, state } = setup({ delayMs: 20 });
  state.save(blob({ n: 1 }));
  state.save(blob({ n: 2 }));
  state.save(blob({ n: 3 }), { sync: true });
  assert.equal(fs.readFileSync(file, 'utf8'), blob({ n: 3 }));
  await settle(120);
  assert.equal(fs.readFileSync(file, 'utf8'), blob({ n: 3 }), 'no older copy written after it');
});

test('an asynchronous write finishing after a newer sync one doesn\'t replace it', async () => {
  const { file, state } = setup({ delayMs: 1 });
  // Slow the asynchronous write down so the sync one lands first.
  const slow = { ...fs, promises: { ...fs.promises, open: async (...args) => { await settle(60); return fs.promises.open(...args); } } };
  const raced = createShellState({ file, fs: slow, delayMs: 1, warn: () => {} });
  raced.save(blob({ n: 'async' }));
  await settle(10); // its write has started
  raced.save(blob({ n: 'sync' }), { sync: true });
  await settle(150);
  assert.equal(fs.readFileSync(file, 'utf8'), blob({ n: 'sync' }));
  assert.equal(state.load().raw, blob({ n: 'sync' }), 'a fresh reader agrees');
});

test('an asynchronous write renames on the main thread, right after its check: no sync save can land in between', async () => {
  const { file } = setup();
  // An asynchronous rename after the check let a sync save that came during it be overwritten by this older copy.
  const noAsyncRename = { ...fs, promises: { ...fs.promises, rename: async () => { throw new Error('renamed asynchronously'); } } };
  const warned = [];
  const state = createShellState({ file, fs: noAsyncRename, delayMs: 1, warn: message => warned.push(message) });
  state.save(blob({ n: 'async' }));
  for (let waited = 0; waited < 5000 && !fs.existsSync(file) && !warned.length; waited += 10) await settle(10); // a busy disk takes its time
  assert.deepEqual(warned, []);
  assert.equal(fs.readFileSync(file, 'utf8'), blob({ n: 'async' }));
  state.save(blob({ n: 'sync' }), { sync: true });
  await settle(40);
  assert.equal(fs.readFileSync(file, 'utf8'), blob({ n: 'sync' }));
});

test('flush() writes what is pending, at once', () => {
  const { file, state } = setup({ delayMs: 10_000 });
  state.save(blob({ n: 'pending' }));
  assert.equal(fs.existsSync(file), false);
  state.flush();
  assert.equal(fs.readFileSync(file, 'utf8'), blob({ n: 'pending' }));
  state.flush(); // nothing pending: nothing to do
});

test('an unreadable file is set aside, not handed out or lost', () => {
  const { dir, file } = setup();
  fs.writeFileSync(file, '{"coreState": {"appearance": ');
  const state = createShellState({ file, warn: message => quiet.push(message) });
  assert.equal(state.load().raw, null);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readdirSync(dir).filter(name => name.startsWith('shell-state.json.unreadable-')).length, 1);
  fs.writeFileSync(path.join(dir, 'array.json'), '[1,2]');
  assert.equal(createShellState({ file: path.join(dir, 'array.json'), warn: () => {} }).load().raw, null, 'not an object');
});
