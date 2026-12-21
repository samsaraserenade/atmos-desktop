'use strict';
// The taskbar's order (taskbar-apps.cjs): kept by key in taskbar.json, only
// keys, and asked by the shell's windows only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTaskbarApps, isEntryKey, MAX_ORDER } = require('./taskbar-apps.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const folder = () => tempDir(path.join(os.tmpdir(), 'atmos-taskbar-apps-'));

test('an app\'s key: an Atmos app\'s window or a program\'s class (lower-case), never a window', () => {
  for (const key of ['panel:browser', 'panel:audio-player', 'panel:community:wallet', 'class:firefox', 'class:org.gnome.nautilus', 'class:steam_app_669270']) assert.equal(isEntryKey(key), true, key);
  for (const key of ['window:0xb2', 'class:Firefox', 'class:', 'panel:', 'panel:../x', 'class:a b', "class:x'); os.exit()", 'browser', null, 42, `class:${'a'.repeat(101)}`]) {
    assert.equal(isEntryKey(key), false, String(key));
  }
});

test('your order, kept in taskbar.json and read again', () => {
  const file = path.join(folder(), 'taskbar.json');
  const apps = createTaskbarApps({ file });
  assert.deepEqual(apps.state(), { order: [] }, 'nothing yet: nothing');
  assert.equal(apps.arrange(['class:foot', 'window:0xb2', 'panel:browser', 'class:foot', { evil: 1 }, 'class:steam']), true);
  assert.deepEqual(apps.state().order, ['class:foot', 'panel:browser', 'class:steam'], 'keys only, each once');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { format: 1, order: ['class:foot', 'panel:browser', 'class:steam'] });
  assert.deepEqual(createTaskbarApps({ file }).state(), apps.state(), 'read again as left');
});

test('what taskbar.json says is taken only as it should be', () => {
  const file = path.join(folder(), 'taskbar.json');
  fs.writeFileSync(file, JSON.stringify({
    format: 1,
    order: ['class:foot', 'window:0x1', 'class:foot', 7, 'panel:browser'],
    pinned: [{ key: 'class:foot', desktop: 'foot.desktop' }], // as written until 21 Dec 2026, when pinning went
  }));
  assert.deepEqual(createTaskbarApps({ file }).state(), {
    order: ['class:foot', 'panel:browser'],
  });
  fs.writeFileSync(file, JSON.stringify({ format: 2, order: ['class:foot'] }));
  assert.deepEqual(createTaskbarApps({ file }).state(), { order: [] }, 'another format: not read');
  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(createTaskbarApps({ file }).state(), { order: [] });
  const many = Array.from({ length: MAX_ORDER + 50 }, (_, index) => `class:app${index}`);
  const apps = createTaskbarApps({ file: path.join(folder(), 'taskbar.json') });
  assert.equal(apps.arrange(many), true);
  assert.equal(apps.state().order.length, MAX_ORDER, 'at most this many kept');
  assert.equal(apps.arrange(Array.from({ length: MAX_ORDER * 2 + 1 }, () => 'class:x')), false, 'a list far too long: refused whole');
  assert.equal(apps.arrange('class:foot'), false);
});

test('main.js: the taskbar\'s order is taken from the shell\'s windows only', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', '..', 'main.js'), 'utf8');
  assert.match(main, /_page\.handle\('taskbar:arrange', \[ROLE\.shell\],/);
});
