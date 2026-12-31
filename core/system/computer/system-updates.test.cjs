'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const U = require('./system-updates.cjs');

test('reads pacman: what updates, what it downloads, what it refuses for Atmos', () => {
  assert.deepEqual(U.readUpdates('linux 7.3.6.arch1-2 -> 7.3.9.arch1-1\nmesa 1:26.3.1-3 -> 1:26.3.2-2 [ignored]\njunk\n'), [
    { name: 'linux', from: '7.3.6.arch1-2', to: '7.3.9.arch1-1' },
    { name: 'mesa', from: '1:26.3.1-3', to: '1:26.3.2-2' },
  ]);
  assert.equal(U.readDownload('linux 150000000\nmesa 30000000\n:: junk\n'), 180000000);
  const refused = [
    'error: failed to prepare transaction (could not satisfy dependencies)',
    ":: installing libdisplay-info (0.4.0-1) breaks dependency 'libdisplay-info.so=3-64' required by atmos-desktop",
    ":: installing foo (2-1) breaks dependency 'foo<2' required by something-else",
  ].join('\n');
  assert.deepEqual(U.readBlocked(refused), [{ package: 'libdisplay-info', version: '0.4.0-1', needs: 'libdisplay-info.so=3-64' }]);
  assert.equal(U.readError('error: failed to synchronize all databases (unable to lock database)\n'), 'failed to synchronize all databases (unable to lock database)');
});

/** A pretend pacman: `answers` by the arguments' first word. */
function fakeRun(answers, calls = []) {
  return async (file, args) => {
    if (file === '/usr/bin/timeout') [file, ...args] = args.slice(2); // the sync's time limit
    calls.push([file, ...args]);
    const words = file.endsWith('fakeroot') || file.endsWith('unshare') ? args.filter(arg => arg !== '--' && arg !== '-r').slice(1) : args;
    const answer = answers[words[0]];
    return typeof answer === 'function' ? answer(words) : answer ?? { code: 0, stdout: '', stderr: '' };
  };
}
const made = { ensureDb: () => {}, dbDir: '/tmp/x', now: () => 42 };

test('check: the updates and the download, Update allowed; the system database never named', async () => {
  const calls = [];
  const updates = U.createSystemUpdates({ ...made, exists: () => true, run: fakeRun({
    '-Qu': { code: 0, stdout: 'linux 1-1 -> 2-1\nmesa 1-1 -> 2-1\n' },
    '-Sup': { code: 0, stdout: 'linux 100\nmesa 50\n' },
  }, calls) });
  assert.equal(updates.get().checked, null);
  const result = await updates.check();
  assert.equal(result.count, 2);
  assert.equal(result.download, 150);
  assert.deepEqual(result.blocked, []);
  assert.equal(result.command, 'sudo pacman -Syu');
  assert.equal(updates.mayUpdate(), true);
  assert.equal(updates.get(), result);
  // Every pacman call names Atmos's own database; the sync runs as root only in a namespace of its own.
  for (const call of calls) assert.ok(call.includes('--dbpath') && call.includes('/tmp/x'), call.join(' '));
  assert.equal(calls[0][0], '/usr/bin/fakeroot');
  updates.started();
  assert.equal(updates.get().stale, true);
});

test('check: an update that breaks Atmos is said, and Update is refused', async () => {
  const updates = U.createSystemUpdates({ ...made, exists: () => true, run: fakeRun({
    '-Qu': { code: 0, stdout: 'libdisplay-info 0.3.0-1 -> 0.4.0-1\n' },
    '-Sup': { code: 1, stdout: '', stderr: "error: failed to prepare transaction (could not satisfy dependencies)\n:: installing libdisplay-info (0.4.0-1) breaks dependency 'libdisplay-info.so=3-64' required by atmos-desktop\n" },
  }) });
  const result = await updates.check();
  assert.deepEqual(result.blocked, [{ package: 'libdisplay-info', version: '0.4.0-1', needs: 'libdisplay-info.so=3-64' }]);
  assert.equal(result.download, null);
  assert.equal(updates.mayUpdate(), false);
});

test('check: no mirrors, no pacman, an older pacman without --disable-sandbox, nothing to do', async () => {
  const offline = U.createSystemUpdates({ ...made, exists: () => true, run: fakeRun({ '-Sy': { code: 1, stderr: 'error: failed retrieving file\nerror: failed to synchronize all databases\n' } }) });
  assert.match((await offline.check()).error, /Couldn’t reach Arch’s mirrors: .*failed to synchronize/);
  assert.equal(offline.mayUpdate(), false);

  const notArch = U.createSystemUpdates({ ...made, exists: () => false, run: fakeRun({}) });
  assert.deepEqual(await notArch.check(), { available: false });

  const calls = [];
  const older = U.createSystemUpdates({ ...made, exists: file => !file.endsWith('fakeroot'), run: fakeRun({
    '-Sy': words => (words.includes('--disable-sandbox') ? { code: 1, stderr: "pacman: unrecognized option '--disable-sandbox'" } : { code: 0 }),
  }, calls) });
  const result = await older.check();
  assert.equal(result.error, undefined);
  assert.equal(result.count, 0);
  assert.equal(older.mayUpdate(), false, 'nothing to update');
  assert.equal(calls[0][0], '/usr/bin/unshare', 'no fakeroot: a user namespace');
  assert.ok(!calls[1].includes('--disable-sandbox'));
});

test('check: no internet, pacman trying mirror after mirror: stopped, and said', async () => {
  const seen = [];
  const updates = U.createSystemUpdates({ ...made, exists: () => true, run: async (file, args) => { seen.push([file, ...args]); return { code: 124, stdout: '', stderr: '' }; } });
  assert.match((await updates.check()).error, /took too long/);
  assert.equal(seen[0][0], '/usr/bin/timeout');
});

test('two checks at once share one', async () => {
  let syncs = 0;
  const updates = U.createSystemUpdates({ ...made, exists: () => true, run: fakeRun({ '-Sy': async () => { syncs += 1; await new Promise(resolve => setTimeout(resolve, 10)); return { code: 0 }; } }) });
  const [a, b] = await Promise.all([updates.check(), updates.check()]);
  assert.equal(a, b);
  assert.equal(syncs, 1);
});

test('its database: the system\'s installed list linked, never copied, made again if wrong', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-updates-'));
  try {
    const system = path.join(dir, 'system-local');
    fs.mkdirSync(system);
    const db = path.join(dir, 'db');
    const ensure = U.ensureDbWith(fs);
    ensure(db, system);
    assert.equal(fs.readlinkSync(path.join(db, 'local')), system);
    assert.ok(fs.statSync(path.join(db, 'sync')).isDirectory());
    ensure(db, system);
    fs.rmSync(path.join(db, 'local'));
    fs.mkdirSync(path.join(db, 'local'));
    ensure(db, system);
    assert.equal(fs.readlinkSync(path.join(db, 'local')), system);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
