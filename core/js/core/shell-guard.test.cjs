'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createShellGuard, STARTING, FAILED } = require('./shell-guard.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const folder = () => path.join(tempDir(path.join(os.tmpdir(), 'atmos-guard-')), 'atmos');

test('one crash, or any a while after starting them, isn\'t blamed on them; two in a row, each within a minute, are', () => {
  const dir = folder();
  let at = 1e12;
  const start = seconds => { at += seconds * 1000; return createShellGuard({ dir, now: () => at, warn() {} }).starting(); };
  assert.deepEqual([0, 19, 61, 59, 61, 5].map(start), [true, true, true, true, true, true]);
  assert.equal(start(5), false);
});

test('Atmos ended while starting them (a crash it never saw): the next start doesn\'t, for the rest of the login', () => {
  const dir = folder();
  createShellGuard({ dir }).starting(); // and then Atmos is gone
  assert.equal(createShellGuard({ dir }).starting(), true, 'once: tried again'); // and again
  const again = createShellGuard({ dir, warn() {} });
  assert.equal(again.starting(), false, 'not started again');
  assert.equal(again.failed(), true);
  assert.match(again.reason(), /stopped while the taskbar was a window of its own/);
  assert.equal(createShellGuard({ dir }).failed(), true, 'still, after another start');
});

test('a failure seen (a shell window\'s page crashed) is noted; quitting as it should clears the start\'s mark', () => {
  const dir = folder();
  const guard = createShellGuard({ dir, warn() {} });
  guard.starting();
  guard.fail('the command bar\'s page crashed (exit 133)\nand more');
  assert.equal(guard.failed(), true);
  assert.equal(guard.reason(), 'the command bar\'s page crashed (exit 133) and more');
  assert.ok(!fs.existsSync(path.join(dir, STARTING)));
  const other = folder();
  const clean = createShellGuard({ dir: other });
  clean.starting();
  clean.stopped();
  assert.equal(createShellGuard({ dir: other }).starting(), true, 'a clean quit is no crash');
  assert.ok(!fs.existsSync(path.join(other, FAILED)));
});

test('without a runtime folder: never in the way', () => {
  const guard = createShellGuard({ dir: null });
  assert.equal(guard.starting(), true);
  assert.equal(guard.failed(), false);
  guard.fail('x');
  assert.equal(guard.failed(), false);
});

test('a mark from another login means nothing (the runtime folder outlives a logout while another session is open)', () => {
  const dir = folder();
  createShellGuard({ dir, session: 'login-1' }).starting(); // crashed in the first login
  const second = createShellGuard({ dir, session: 'login-2', warn() {} });
  assert.equal(second.failed(), false);
  assert.equal(second.starting(), true, 'the next login starts them');
  createShellGuard({ dir, session: 'login-2' }).fail('the bar window: its page stopped');
  assert.equal(createShellGuard({ dir, session: 'login-2' }).failed(), true, 'this login: failed');
  assert.equal(createShellGuard({ dir, session: 'login-3' }).failed(), false, 'the next: not');
  assert.ok(!fs.existsSync(path.join(dir, FAILED)), 'and the old mark is gone');
});

test('Settings turning them on tries again: what this login noted goes', () => {
  const dir = folder();
  const guard = createShellGuard({ dir, session: 's', warn() {} });
  guard.starting();
  for (let i = 0; i < 2; i += 1) createShellGuard({ dir, session: 's' }).starting(); // crashed twice: failed
  assert.equal(guard.failed(), true);
  guard.clear();
  assert.equal(guard.failed(), false);
  assert.equal(guard.starting(), true);
});

