'use strict';
// The taskbar's order and pinned apps (taskbar-apps.cjs): kept by key in
// taskbar.json, only keys and desktop files, and what main.js lets the
// taskbar ask (shell only, the main process finding what starts an app).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTaskbarApps, isEntryKey, MAX_ORDER, MAX_PINNED } = require('./taskbar-apps.cjs');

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

test('your order and pinned apps, kept in taskbar.json and read again', () => {
  const file = path.join(folder(), 'taskbar.json');
  const apps = createTaskbarApps({ file });
  assert.deepEqual(apps.state(), { order: [], pinned: [] }, 'nothing yet: nothing');
  assert.equal(apps.arrange(['class:foot', 'window:0xb2', 'panel:browser', 'class:foot', { evil: 1 }, 'class:steam']), true);
  assert.deepEqual(apps.state().order, ['class:foot', 'panel:browser', 'class:steam'], 'keys only, each once');
  assert.equal(apps.pin('class:e2eviewer', 'org.e2e.Viewer.desktop'), true);
  assert.equal(apps.pin('panel:audio-player'), true);
  assert.deepEqual(apps.state().order, ['class:foot', 'panel:browser', 'class:steam', 'class:e2eviewer', 'panel:audio-player'], 'one pinned that wasn\'t in it: at the end');
  assert.deepEqual(apps.pinnedOf('class:e2eviewer'), { key: 'class:e2eviewer', desktop: 'org.e2e.Viewer.desktop' });
  assert.deepEqual(apps.pinnedOf('panel:audio-player'), { key: 'panel:audio-player', desktop: null });
  assert.equal(apps.pinnedOf('class:foot'), null);
  // A program is pinned only with the desktop file that starts it; an Atmos app by its key alone.
  assert.equal(apps.pin('class:foot'), false);
  assert.equal(apps.pin('class:foot', '../../bin/sh'), false);
  assert.equal(apps.pin('class:foot', "x'.desktop"), false);
  assert.equal(apps.pin('window:0xb2', 'foot.desktop'), false);
  assert.equal(apps.pin('panel:browser', 'evil.desktop'), true);
  assert.deepEqual(apps.pinnedOf('panel:browser'), { key: 'panel:browser', desktop: null }, 'an Atmos app never gets a desktop file');
  assert.equal(apps.unpin('panel:browser'), true);
  assert.equal(apps.unpin('panel:browser'), false, 'not pinned');

  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(saved, {
    format: 1,
    order: ['class:foot', 'panel:browser', 'class:steam', 'class:e2eviewer', 'panel:audio-player'],
    pinned: [{ key: 'class:e2eviewer', desktop: 'org.e2e.Viewer.desktop' }, { key: 'panel:audio-player', desktop: null }],
  });
  assert.deepEqual(createTaskbarApps({ file }).state(), apps.state(), 'read again as left');
});

test('what taskbar.json says is taken only as it should be', () => {
  const file = path.join(folder(), 'taskbar.json');
  fs.writeFileSync(file, JSON.stringify({
    format: 1,
    order: ['class:foot', 'window:0x1', 'class:foot', 7, 'panel:browser'],
    pinned: [
      { key: 'class:foot', desktop: 'foot.desktop' }, { key: 'class:foot', desktop: 'other.desktop' },
      { key: 'class:steam' }, { key: 'class:x', desktop: '/usr/bin/sh' }, { key: 'panel:browser', desktop: 'evil.desktop' }, null,
    ],
  }));
  assert.deepEqual(createTaskbarApps({ file }).state(), {
    order: ['class:foot', 'panel:browser'],
    pinned: [{ key: 'class:foot', desktop: 'foot.desktop' }, { key: 'panel:browser', desktop: null }],
  });
  fs.writeFileSync(file, JSON.stringify({ format: 2, order: ['class:foot'] }));
  assert.deepEqual(createTaskbarApps({ file }).state(), { order: [], pinned: [] }, 'another format: not read');
  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(createTaskbarApps({ file }).state(), { order: [], pinned: [] });
  const many = Array.from({ length: MAX_ORDER + 50 }, (_, index) => `class:app${index}`);
  const apps = createTaskbarApps({ file: path.join(folder(), 'taskbar.json') });
  assert.equal(apps.arrange(many), true);
  assert.equal(apps.state().order.length, MAX_ORDER, 'at most this many kept');
  assert.equal(apps.arrange(Array.from({ length: MAX_ORDER * 2 + 1 }, () => 'class:x')), false, 'a list far too long: refused whole');
  assert.equal(apps.arrange('class:foot'), false);
  for (let index = 0; index < MAX_PINNED; index += 1) assert.equal(apps.pin(`panel:app-${index}`), true);
  assert.equal(apps.pin('panel:one-more'), false, 'at most this many pinned');
});

test('main.js: the taskbar asks by key, from the shell\'s windows only; what starts a program is found by the main process', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', '..', 'main.js'), 'utf8');
  for (const channel of ['taskbar:arrange', 'taskbar:pin', 'taskbar:launch']) {
    assert.match(main, new RegExp(`_page\\.handle\\('${channel}', \\[ROLE\\.shell\\],`), channel);
  }
  const pin = main.slice(main.indexOf("_page.handle('taskbar:pin'"), main.indexOf("_page.handle('taskbar:launch'"));
  assert.match(pin, /isEntryKey\(key\)/);
  assert.match(pin, /const desktop = _taskbarDesktopOf\(key\);/, 'the desktop file from a window of it now, never the taskbar\'s word');
  const launch = main.slice(main.indexOf("_page.handle('taskbar:launch'"), main.indexOf("_page.handle('taskbar:launch'") + 700);
  assert.match(launch, /_taskbarApps\(\)\.pinnedOf\(key\)/, 'only a pinned app is started');
  assert.match(launch, /_launchApp\(pin\.desktop\)/, 'as the command bar starts one');
  assert.match(main, /function _taskbarProgram\(key\)[\s\S]*?_appCatalog\(\)\.has\(found\.id\)/, 'an installed, listed app only');
  assert.match(main, /const spec = id && id !== _PICK_WINDOW \? _panelWindowSpecs\(\)\.get\(id\) : null;/, 'Files\' picker is no app to pin');
});
