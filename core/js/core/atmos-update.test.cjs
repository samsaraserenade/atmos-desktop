'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAtmosUpdater, readInstallerEntry, pickInstaller, replaceAppImage } = require('./atmos-update.cjs');

const LINUX = { platform: 'linux', arch: 'x64' };
const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');

/**
 * An updater on a scratch folder, for the AppImage at <dir>/Applications/Atmos.AppImage (the running one's
 * bytes). The "web" is a map of URL → bytes the download stub writes; relaunches are recorded, not made.
 */
function world(t, { appVersion = '0.19.0', install = 'appimage', web = new Map(), now = () => Date.now() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'Applications', 'Atmos.AppImage');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, RUNNING);
  const downloads = [];
  const relaunched = [];
  const changes = { count: 0 };
  const options = {
    appVersion,
    stateFile: path.join(dir, 'user', 'atmos-update.json'),
    downloadDir: path.join(dir, 'downloads'),
    install: install === 'appimage' ? { appImage: target } : install,
    ...LINUX,
    now,
    warn() {},
    onChange: () => { changes.count += 1; },
    download: async (url, file, { maxBytes, signal, onProgress }) => {
      downloads.push(url);
      if (!web.has(url)) throw new Error('HTTP 404');
      const bytes = web.get(url);
      if (typeof bytes === 'function') return bytes({ file, maxBytes, signal, onProgress });
      fs.writeFileSync(file, bytes);
      onProgress(bytes.length);
    },
    relaunchFrom: file => relaunched.push(file),
  };
  const make = (overrides = {}) => createAtmosUpdater({ ...options, ...overrides });
  // Whether the AppImage in place is still the running one (nothing installed).
  const untouched = () => fs.readFileSync(target, 'utf8') === RUNNING;
  return { dir, web, target, downloads, relaunched, changes, options, make, untouched, updater: make() };
}
const RUNNING = 'the running Atmos';

const SOURCE = 'https://github.com/someone/atmos/releases/latest/download/';
/** A release whose signed index names its AppImage in "installers", as pack:extensions writes it. */
function release(version, bytes = Buffer.from(`appimage ${version} `.repeat(1000)), overrides = {}) {
  const installer = { file: `Atmos-${version}.AppImage`, size: bytes.length, sha256: sha(bytes), ...LINUX, ...overrides };
  return { core: { version, installers: [installer], source: SOURCE }, installer, bytes, url: `${SOURCE}${installer.file}` };
}

test('an AppImage entry needs a plain file name, a bounded size, a SHA-256, and this platform', () => {
  const good = { file: 'Atmos-0.20.0.AppImage', size: 100, sha256: 'a'.repeat(64), ...LINUX };
  assert.deepEqual(readInstallerEntry(good, LINUX), good);
  for (const file of ['../Atmos.AppImage', 'a/b.AppImage', 'a\\b.AppImage', '.Atmos.AppImage', 'Atmos.appimage', 'Atmos.AppImage ', 'Atmos..AppImage', '', 'Atmos.exe', 'Atmos.AppImage.exe', `${'a'.repeat(130)}.AppImage`]) {
    assert.equal(readInstallerEntry({ ...good, file }, LINUX), null, file);
  }
  for (const size of [0, -1, 1.5, '100', 2 * 1024 * 1024 * 1024]) assert.equal(readInstallerEntry({ ...good, size }, LINUX), null, String(size));
  for (const hash of ['A'.repeat(64), 'a'.repeat(63), null]) assert.equal(readInstallerEntry({ ...good, sha256: hash }, LINUX), null, String(hash));
  assert.equal(readInstallerEntry({ ...good, platform: 'win32' }, LINUX), null);
  assert.equal(readInstallerEntry({ ...good, arch: 'arm64' }, LINUX), null);
  assert.equal(readInstallerEntry({ ...good, arch: undefined }, LINUX), null, 'the architecture must be named');
  assert.equal(readInstallerEntry(null, LINUX), null);
});

test('the AppImage is read from "installers" alone: "installer", the Windows one 0.19 to 0.23 read, never', () => {
  const r = release('0.24.0');
  const windows = { file: 'Atmos.Setup.0.24.0.exe', size: 10, sha256: 'a'.repeat(64), platform: 'win32', arch: 'x64' };
  assert.deepEqual(pickInstaller({ ...r.core, installer: windows, installers: [windows, r.installer] }, LINUX), r.installer);
  assert.equal(pickInstaller({ installer: r.installer }, LINUX), null, 'not even an AppImage named there');
  assert.equal(pickInstaller({ installers: [windows] }, LINUX), null);
  assert.equal(pickInstaller({ installers: 'nope' }, LINUX), null);
});

test('a newer version downloads by itself, is checked, and installs when Atmos quits', async t => {
  const w = world(t);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  assert.equal(await w.updater.consider(r.core), true);
  assert.deepEqual(w.downloads, [r.url], 'from the index\'s own source');
  const state = w.updater.state();
  assert.equal(state.phase, 'ready');
  assert.equal(state.version, '0.20.0');
  assert.equal(state.installsOnQuit, true);
  assert.deepEqual(fs.readdirSync(w.options.downloadDir), ['Atmos-0.20.0.AppImage']);
  assert.ok(w.untouched(), 'nothing in place before Atmos quits');

  assert.equal(w.updater.installOnQuit(), true);
  assert.ok(fs.readFileSync(w.target).equals(r.bytes), 'the new AppImage in place');
  assert.equal(fs.statSync(w.target).mode & 0o111, 0o111, 'and can be run');
  assert.deepEqual(fs.readdirSync(path.dirname(w.target)), ['Atmos.AppImage'], 'nothing left beside it');
  assert.deepEqual(w.relaunched, [], 'not started again: the user quit');
  const saved = JSON.parse(fs.readFileSync(w.options.stateFile, 'utf8'));
  assert.equal(saved.attempt.version, '0.20.0');
  assert.equal(saved.attempt.from, '0.19.0');
});

test('Restart to update puts it in place now and starts Atmos again from it', async t => {
  const w = world(t);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core);
  assert.equal(w.updater.installNow(), true);
  assert.ok(fs.readFileSync(w.target).equals(r.bytes));
  assert.deepEqual(w.relaunched, [w.target]);
});

test('the same, older or no version offers nothing', async t => {
  const w = world(t);
  for (const version of ['0.19.0', '0.18.9', 'nope']) {
    const r = release(version);
    w.web.set(r.url, r.bytes);
    assert.equal(await w.updater.consider(r.core), false, version);
  }
  assert.equal(await w.updater.consider(null), false);
  assert.deepEqual(w.downloads, []);
  assert.equal(w.updater.state().phase, 'idle');
  assert.equal(w.updater.state().version, null);
});

test('a download that doesn\'t match the signed hash or size is thrown away, and tried again at the next check', async t => {
  const w = world(t);
  const r = release('0.20.0');
  w.web.set(r.url, Buffer.from('something else entirely'));
  assert.equal(await w.updater.consider(r.core), false);
  let state = w.updater.state();
  assert.equal(state.phase, 'error');
  assert.match(state.error, /doesn't match the signed index/);
  assert.deepEqual(fs.readdirSync(w.options.downloadDir), [], 'no partial file left');
  assert.equal(w.updater.installOnQuit(), false);
  assert.throws(() => w.updater.installNow(), /No update is ready/);

  // Larger than signed (a downloader that didn't stop at maxBytes).
  w.web.set(r.url, Buffer.concat([r.bytes, Buffer.from('x')]));
  assert.equal(await w.updater.consider(r.core), false);
  assert.equal(w.updater.state().phase, 'error');

  w.web.set(r.url, r.bytes);
  assert.equal(await w.updater.consider(r.core), true, 'the next check tries again');
  assert.equal(w.updater.state().phase, 'ready');
  assert.ok(w.untouched());
});

test('the download is limited to the signed size', async t => {
  const w = world(t);
  const r = release('0.20.0');
  let limit = null;
  w.web.set(r.url, ({ file, maxBytes, onProgress }) => { limit = maxBytes; fs.writeFileSync(file, r.bytes); onProgress(r.bytes.length); });
  await w.updater.consider(r.core);
  assert.equal(limit, r.bytes.length);
});

test('only https sources, and a folder source by copy', async t => {
  const w = world(t);
  const r = release('0.20.0');
  assert.equal(await w.updater.consider({ ...r.core, source: 'http://example.com/' }), false);
  assert.match(w.updater.state().error, /https/);
  assert.deepEqual(w.downloads, []);

  const folder = path.join(w.dir, 'source');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, r.installer.file), r.bytes);
  assert.equal(await w.updater.consider({ ...r.core, source: folder }), true);
  assert.equal(w.updater.state().phase, 'ready');
});

test('an AppImage for another platform, or none, is offered but not downloaded', async t => {
  const w = world(t);
  const r = release('0.20.0', undefined, { platform: 'darwin' });
  w.web.set(r.url, r.bytes);
  assert.equal(await w.updater.consider(r.core), false);
  const state = w.updater.state();
  assert.equal(state.version, '0.20.0');
  assert.equal(state.installable, false);
  assert.equal(await w.updater.consider({ version: '0.20.1', source: SOURCE }), false);
  assert.equal(w.updater.state().installable, false);
  assert.deepEqual(w.downloads, []);
});

test('a copy that can\'t update itself never downloads or runs anything', async t => {
  const w = world(t, { install: null });
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  assert.equal(await w.updater.consider(r.core), false);
  assert.equal(await w.updater.download(), false);
  assert.equal(w.updater.installOnQuit(), false);
  assert.throws(() => w.updater.installNow());
  const state = w.updater.state();
  assert.equal(state.canInstall, false);
  assert.equal(state.version, '0.20.0', 'still says a version is available');
  assert.deepEqual(w.downloads, []);
  assert.ok(w.untouched());
});

test('with automatic updates off: nothing downloads until asked, nothing installs on quit', async t => {
  const w = world(t);
  assert.equal(w.updater.setAuto(false).auto, false);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  assert.equal(await w.updater.consider(r.core), false);
  assert.deepEqual(w.downloads, []);
  assert.equal(w.updater.state().phase, 'idle');

  assert.equal(await w.updater.download(), true);
  assert.equal(w.updater.state().phase, 'ready');
  assert.equal(w.updater.state().installsOnQuit, false);
  assert.equal(w.updater.installOnQuit(), false);
  assert.equal(w.updater.installNow(), true, 'Restart to update still works');

  // The setting is kept.
  assert.equal(w.make().state().auto, false);
});

test('turning automatic updates on starts the download', async t => {
  const w = world(t);
  w.updater.setAuto(false);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core);
  w.updater.setAuto(true);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(w.updater.state().phase, 'ready');
});

test('an AppImage changed after it was checked is never put in place', async t => {
  const w = world(t);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core);
  const file = path.join(w.options.downloadDir, r.installer.file);
  const changed = Buffer.from(r.bytes);
  changed[10] ^= 1;
  fs.writeFileSync(file, changed);
  assert.equal(w.updater.installOnQuit(), false, 'never throws on quit');
  assert.equal(w.updater.state().phase, 'error');
  assert.match(w.updater.state().error, /changed since it was checked/);
  assert.throws(() => w.updater.installNow(), /No update is ready/);
  assert.ok(w.untouched());
});

test('an AppImage already downloaded and still matching is used without downloading again', async t => {
  const w = world(t);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core);
  const next = w.make();
  w.downloads.length = 0;
  assert.equal(await next.consider(r.core), true);
  assert.deepEqual(w.downloads, []);
  assert.equal(next.state().phase, 'ready');
});

test('older downloads are cleared, and all of them when nothing newer is offered', async t => {
  const w = world(t);
  const a = release('0.20.0');
  const b = release('0.20.1');
  w.web.set(a.url, a.bytes).set(b.url, b.bytes);
  await w.updater.consider(a.core);
  await w.updater.consider(b.core);
  assert.deepEqual(fs.readdirSync(w.options.downloadDir), ['Atmos-0.20.1.AppImage']);
  await w.updater.consider(release('0.19.0').core);
  assert.deepEqual(fs.readdirSync(w.options.downloadDir), []);
  assert.equal(w.updater.state().phase, 'idle');
});

test('a newer offer during a download replaces it', async t => {
  // (Before the download starts too: see the next test.)
  const w = world(t);
  const a = release('0.20.0');
  const b = release('0.20.1');
  let aborted = false;
  let started = null;
  const downloading = new Promise(resolve => { started = resolve; });
  w.web.set(a.url, ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
    started();
  }));
  w.web.set(b.url, b.bytes);
  const first = w.updater.consider(a.core);
  assert.equal(w.updater.state().phase, 'downloading');
  await downloading;
  const second = w.updater.consider(b.core);
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.equal(aborted, true);
  assert.equal(w.updater.state().version, '0.20.1');
  assert.equal(w.updater.state().phase, 'ready');
});

test('a newer offer before the download began cancels it', async t => {
  const w = world(t);
  const a = release('0.20.0');
  const b = release('0.20.1');
  w.web.set(a.url, a.bytes).set(b.url, b.bytes);
  const first = w.updater.consider(a.core);
  const second = w.updater.consider(b.core);
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.deepEqual(w.downloads, [b.url]);
});

test('the next start: running the new version clears the download and says so', async t => {
  const w = world(t);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core);
  w.updater.installOnQuit();

  const after = w.make({ appVersion: '0.20.0' });
  assert.deepEqual(after.startup(), { installed: { version: '0.20.0', from: '0.19.0' }, failed: null });
  assert.deepEqual(after.state().justInstalled, { version: '0.20.0', from: '0.19.0' });
  assert.deepEqual(fs.readdirSync(w.options.downloadDir), []);
  const saved = JSON.parse(fs.readFileSync(w.options.stateFile, 'utf8'));
  assert.equal(saved.attempt, null);
  assert.equal(saved.installed.version, '0.20.0');
  assert.deepEqual(w.make({ appVersion: '0.20.0' }).startup(), { installed: null, failed: null }, 'once');
});

test('the next start still on the old version: the attempt failed, and quitting won\'t try it again', async t => {
  let clock = Date.parse('2026-10-02T08:00:00Z');
  const w = world(t, { now: () => clock });
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core);
  w.updater.installOnQuit();

  // Opened again just after (the one quitting may still be at it): not a failure yet.
  clock += 60 * 1000;
  assert.equal(w.make().startup().failed, null);

  clock += 10 * 60 * 1000;
  const after = w.make();
  assert.equal(after.startup().failed, '0.20.0');
  await after.consider(r.core);
  const state = after.state();
  assert.equal(state.phase, 'ready');
  assert.equal(state.failedBefore, true);
  assert.equal(state.installsOnQuit, false);
  assert.equal(after.installOnQuit(), false);
  assert.equal(after.installNow(), true, 'the user can still try');

  // A newer version is tried on quit as usual.
  const next = release('0.20.1');
  w.web.set(next.url, next.bytes);
  const later = w.make();
  await later.consider(next.core);
  assert.equal(later.state().installsOnQuit, true);
});

test('an AppImage that can\'t be put in place is left as it was, leaves no attempt, and Settings can say why', async t => {
  const w = world(t);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core);
  // The copy beside it can't be renamed over it (a folder in its place).
  fs.rmSync(w.target);
  fs.mkdirSync(w.target);
  fs.writeFileSync(path.join(w.target, 'keep'), 'x');
  assert.throws(() => w.updater.installNow());
  assert.ok(fs.statSync(w.target).isDirectory(), 'untouched');
  assert.deepEqual(fs.readdirSync(path.dirname(w.target)), ['Atmos.AppImage'], 'its copy removed');
  assert.deepEqual(w.relaunched, []);
  assert.equal(w.updater.installOnQuit(), false, 'never throws on quit');
  assert.equal(JSON.parse(fs.readFileSync(w.options.stateFile, 'utf8')).attempt, null);
  assert.match(w.updater.state().startFailed || '', /./);
});

test('an offer stands until its own source answers without it', async t => {
  const w = world(t);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core, { answered: [SOURCE] });
  assert.equal(w.updater.state().phase, 'ready');

  // The official source didn't answer; another one did, with nothing newer.
  assert.equal(await w.updater.consider(null, { answered: ['/somewhere/else'] }), true);
  assert.equal(w.updater.state().phase, 'ready');
  assert.deepEqual(fs.readdirSync(w.options.downloadDir), ['Atmos-0.20.0.AppImage'], 'the download is kept');
  // Nobody answered.
  await w.updater.consider(null, { answered: [] });
  assert.equal(w.updater.state().version, '0.20.0');
  // Something newer from elsewhere still replaces it.
  const next = release('0.20.1');
  w.web.set(next.url, next.bytes);
  await w.updater.consider({ ...next.core }, { answered: [SOURCE] });
  assert.equal(w.updater.state().version, '0.20.1');
  // Its own source answering without it withdraws it.
  await w.updater.consider(null, { answered: [SOURCE] });
  assert.equal(w.updater.state().version, null);
  assert.deepEqual(fs.readdirSync(w.options.downloadDir), []);
});

test('checkReady says whether the downloaded AppImage still matches, before Atmos quits for it', async t => {
  const w = world(t);
  assert.throws(() => w.updater.checkReady(), /No update is ready/);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core);
  assert.equal(w.updater.checkReady(), true);
  fs.rmSync(path.join(w.options.downloadDir, r.installer.file));
  assert.throws(() => w.updater.checkReady(), /changed since it was checked/);
  assert.ok(w.untouched());
});

test('an update still waiting two days after it was ready is worth one reminder', async t => {
  let clock = Date.parse('2026-10-02T08:00:00Z');
  const w = world(t, { now: () => clock });
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core);
  assert.equal(w.updater.nudgeDue(), null);
  clock += 47 * 60 * 60 * 1000;
  assert.equal(w.updater.nudgeDue(), null);
  // Restarted in between: the wait counts from when it was first ready.
  const later = w.make();
  await later.consider(r.core);
  clock += 2 * 60 * 60 * 1000;
  assert.equal(later.nudgeDue(), '0.20.0');
  assert.equal(later.nudgeDue(), null, 'once');
  assert.equal(w.make().nudgeDue(), null);

  // Not when updating by hand.
  const manual = world(t, { now: () => clock });
  manual.updater.setAuto(false);
  manual.web.set(r.url, r.bytes);
  await manual.updater.consider(r.core);
  await manual.updater.download();
  clock += 3 * 24 * 60 * 60 * 1000;
  assert.equal(manual.updater.nudgeDue(), null);
});

test('a new start whose first check can\'t reach the source keeps the download', async t => {
  const w = world(t);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  await w.updater.consider(r.core, { answered: [SOURCE] });
  const next = w.make();
  next.startup();
  await next.consider(null, { answered: [] });
  await next.consider(null, { answered: ['/a/folder/of/packages'] });
  assert.deepEqual(fs.readdirSync(w.options.downloadDir), ['Atmos-0.20.0.AppImage']);
  w.downloads.length = 0;
  assert.equal(await next.consider(r.core, { answered: [SOURCE] }), true);
  assert.deepEqual(w.downloads, [], 'and uses it once the source answers');
});

test('an AppImage that couldn\'t be put in place is said after the restart, and cleared by the next attempt', async t => {
  const w = world(t);
  const r = release('0.20.0');
  w.web.set(r.url, r.bytes);
  const blocked = path.join(w.dir, 'blocked', 'Atmos.AppImage');
  fs.mkdirSync(blocked, { recursive: true });
  fs.writeFileSync(path.join(blocked, 'keep'), 'x');
  const failing = w.make({ install: { appImage: blocked } });
  await failing.consider(r.core);
  assert.throws(() => failing.installNow());
  const after = w.make();
  after.startup();
  await after.consider(r.core);
  assert.match(after.state().startFailed || '', /./);
  after.installNow();
  assert.equal(JSON.parse(fs.readFileSync(w.options.stateFile, 'utf8')).startFailed, null);
});

test('replaceAppImage refuses a copy that doesn\'t match the signed index', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-appimage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const download = path.join(dir, 'download.AppImage');
  const target = path.join(dir, 'Atmos.AppImage');
  fs.writeFileSync(download, 'new');
  fs.writeFileSync(target, 'old');
  assert.throws(() => replaceAppImage(download, target, { size: 3, sha256: sha(Buffer.from('other')) }), /doesn't match/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Atmos.AppImage', 'download.AppImage']);
  replaceAppImage(download, target, { size: 3, sha256: sha(Buffer.from('new')) });
  assert.equal(fs.readFileSync(target, 'utf8'), 'new');
});

test('an index with no AppImage leaves a copy saying a version is available', async t => {
  const w = world(t);
  const windows = { file: 'Atmos.Setup.0.24.0.exe', size: 10, sha256: 'a'.repeat(64), platform: 'win32', arch: 'x64' };
  assert.equal(await w.updater.consider({ version: '0.24.0', installer: windows, installers: [windows], source: SOURCE }), false);
  assert.equal(w.updater.state().installable, false);
  assert.equal(w.updater.state().version, '0.24.0');
  assert.deepEqual(w.downloads, []);
});
