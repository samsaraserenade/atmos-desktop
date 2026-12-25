'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createKeyboardOwner } = require('./keyboard-owner.cjs');

function desk() {
  const windows = { app: {}, other: {}, desktop: {}, bar: { shell: true }, flyout: { shell: true }, leave: { shell: true } };
  for (const [address, window] of Object.entries(windows)) window.address = address;
  const now = { active: 'app' };
  return { windows, now, owner: createKeyboardOwner({ active: () => now.active, find: address => windows[address] || null, isShell: window => !!window.shell }) };
}

test('back to the window that had it; to the desktop when that one has gone or there was none', () => {
  const { owner, now, windows } = desk();
  owner.take('bar'); now.active = 'bar';
  assert.equal(owner.after('bar').window.address, 'app');
  assert.equal(owner.letGo('bar').window.address, 'app');
  assert.equal(owner.letGo('bar'), false, 'let go already: left alone');
  now.active = 'app'; owner.take('bar'); delete windows.app;
  assert.equal(owner.letGo('bar'), null);
  now.active = null; owner.take('bar');
  assert.equal(owner.letGo('bar'), null, 'nothing had it: not a window from before');
});

test('one of the shell\'s opened from another goes back to the app under both, whichever closes first', () => {
  const { owner, now } = desk();
  owner.take('flyout'); now.active = 'flyout';
  owner.take('bar'); now.active = 'bar';
  assert.equal(owner.letGo('flyout'), false, 'the launcher has it now: left alone');
  assert.equal(owner.letGo('bar').window.address, 'app');
  // The launcher closed before Power's screen opens, the window list still saying it's active.
  owner.take('bar'); owner.letGo('bar');
  owner.take('leave');
  assert.equal(owner.letGo('leave').window.address, 'app');
});

test('asked again while it has it, the window remembered stays (Hyprland settling the keyboard as it opens)', () => {
  const { owner, now } = desk();
  owner.take('bar'); now.active = 'other'; owner.take('bar');
  assert.equal(owner.letGo('bar').window.address, 'app');
});
