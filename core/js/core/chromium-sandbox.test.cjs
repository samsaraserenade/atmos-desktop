'use strict';
// Whether Chromium's sandbox is off, and what Atmos says then (chromium-sandbox.cjs; V2, Q1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { OFF_SWITCHES, TEST_OVERRIDE, sandboxState, webRefusal, communityRefusal } = require('./chromium-sandbox.cjs');

/** app.commandLine.hasSwitch, as Chromium's command line has these switches. */
const switches = (...names) => name => names.includes(name);

test('a normal start is never off: no switch, or only switches that leave renderers sandboxed', () => {
  assert.deepEqual(sandboxState({ hasSwitch: switches(), argv: ['/opt/Atmos/atmos'] }), { off: false, why: null, refuseWeb: false });
  for (const name of ['disable-gpu-sandbox', 'disable-seccomp-filter-sandbox', 'disable-namespace-sandbox', 'disable-setuid-sandbox', 'no-zygote-sandbox', 'enable-sandbox']) {
    assert.equal(sandboxState({ hasSwitch: switches(name), argv: [`--${name}`] }).off, false, name);
  }
  // Only Chromium's own command line counts: an argument after "--" isn't a switch, and the sandbox runs.
  assert.equal(sandboxState({ hasSwitch: switches(), argv: ['/opt/Atmos/atmos', '--', '--no-sandbox'] }).off, false);
  assert.deepEqual(OFF_SWITCHES, ['no-sandbox', 'single-process']);
});

test('--no-sandbox (as the AppImage\'s launcher adds it), --single-process and ELECTRON_DISABLE_SANDBOX: off, and web pages refused', () => {
  assert.deepEqual(sandboxState({ hasSwitch: switches('no-sandbox'), argv: ['/tmp/.mount_Atmos/atmos', '--no-sandbox'] }), { off: true, why: '--no-sandbox', refuseWeb: true });
  assert.deepEqual(sandboxState({ hasSwitch: switches('single-process'), argv: ['atmos', '--single-process'] }), { off: true, why: '--single-process', refuseWeb: true });
  // Electron turns the variable into the switch (any value): the switch is what's read, the variable only names it.
  for (const value of ['1', '', '0']) {
    assert.deepEqual(sandboxState({ hasSwitch: switches('no-sandbox'), argv: ['atmos'], env: { ELECTRON_DISABLE_SANDBOX: value } }),
      { off: true, why: 'ELECTRON_DISABLE_SANDBOX', refuseWeb: true }, JSON.stringify(value));
  }
  assert.equal(sandboxState({ hasSwitch: switches('no-sandbox'), argv: ['atmos', '-no-sandbox'], env: { ELECTRON_DISABLE_SANDBOX: '1' } }).why, '--no-sandbox');
  // The variable alone, without the switch Electron would have added, isn't read as off.
  assert.equal(sandboxState({ hasSwitch: switches(), argv: ['atmos'], env: { ELECTRON_DISABLE_SANDBOX: '1' } }).off, false);
});

test('ATMOS_ALLOW_NO_SANDBOX=1 lets pages load only when Atmos runs from source (its own tests); a packaged Atmos ignores it', () => {
  assert.equal(TEST_OVERRIDE, 'ATMOS_ALLOW_NO_SANDBOX');
  const off = { hasSwitch: switches('no-sandbox'), argv: ['electron', '.', '--no-sandbox'] };
  assert.deepEqual(sandboxState({ ...off, isPackaged: false, env: { ATMOS_ALLOW_NO_SANDBOX: '1' } }), { off: true, why: '--no-sandbox', refuseWeb: false });
  assert.equal(sandboxState({ ...off, isPackaged: true, env: { ATMOS_ALLOW_NO_SANDBOX: '1' } }).refuseWeb, true);
  assert.equal(sandboxState({ ...off, env: { ATMOS_ALLOW_NO_SANDBOX: '1' } }).refuseWeb, true, 'packaged unless told otherwise');
  for (const value of ['true', 'yes', '', '0']) assert.equal(sandboxState({ ...off, isPackaged: false, env: { ATMOS_ALLOW_NO_SANDBOX: value } }).refuseWeb, true, JSON.stringify(value));
  // From source without it: refused, as packaged.
  assert.equal(sandboxState({ ...off, isPackaged: false }).refuseWeb, true);
});

test('what it says: the title, why and the fix (on Linux, user namespaces and atmos-setup), one line for the log', () => {
  assert.equal(webRefusal({ off: false, why: null, refuseWeb: false }), null);
  assert.equal(webRefusal({ off: true, why: '--no-sandbox', refuseWeb: false }), null, 'allowed for a test: nothing to say');
  assert.equal(webRefusal(null), null);
  const linux = webRefusal({ off: true, why: '--no-sandbox', refuseWeb: true }, 'linux');
  assert.equal(linux.title, 'Atmos can’t safely open web pages here: Chromium’s sandbox isn’t running');
  assert.match(linux.detail, /^Atmos was started with --no-sandbox, so a bug in a web page could run programs as you\./);
  assert.match(linux.detail, /Atmos Browser opens no pages, links go to your system’s browser, and sandboxed extensions don’t load/);
  assert.match(linux.detail, /unprivileged user namespaces.*Run atmos-setup in a terminal: it checks them and says how to turn them on\. Then log out and back in\.$/);
  assert.match(linux.log, /^\[main\] Chromium's sandbox is off \(--no-sandbox\): .*run atmos-setup/);
  assert.doesNotMatch(linux.log, /\n/);
  const variable = webRefusal({ off: true, why: 'ELECTRON_DISABLE_SANDBOX', refuseWeb: true }, 'win32');
  assert.match(variable.detail, /^Atmos was started with ELECTRON_DISABLE_SANDBOX set,/);
  assert.match(variable.detail, /Start Atmos without ELECTRON_DISABLE_SANDBOX\.$/);
  assert.doesNotMatch(variable.detail, /atmos-setup/, 'atmos-setup is Linux\'s');
  assert.match(webRefusal({ off: true, why: '--single-process', refuseWeb: true }, 'darwin').detail, /Start Atmos without --single-process\.$/);
});

test('sandboxed extensions don\'t load while web pages are refused for the sandbox; with it on, or allowed for a test, they do', () => {
  assert.equal(communityRefusal({ off: false, why: null, refuseWeb: false }), null);
  assert.equal(communityRefusal({ off: true, why: '--no-sandbox', refuseWeb: false }), null, 'the test override lets them run, as pages');
  assert.equal(communityRefusal(null), null);
  assert.match(communityRefusal({ off: true, why: '--no-sandbox', refuseWeb: true }), /sandbox isn’t running, so sandboxed extensions don’t load/);
  assert.match(webRefusal({ off: true, why: '--no-sandbox', refuseWeb: true }, 'linux').log, /sandboxed extensions don't load/);
});
