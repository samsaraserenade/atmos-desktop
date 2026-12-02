'use strict';
// The desktop page's own child windows (the sidebar's, Settings'): which
// browser permission requests are theirs, and so the desktop page's.
const test = require('node:test');
const assert = require('node:assert/strict');
const { asksAsSurface } = require('./surface-windows.cjs');

const window = (contents, destroyed = false) => ({ webContents: contents, isDestroyed: () => destroyed });

// A widget's menu "Copy" in the sidebar's window is written as that window
// (the one with the click): about:blank, which the page's permissions go by
// only as one of these windows' own documents.
test('only a child window\'s own document asks as the desktop page', () => {
  const sidebar = { id: 1 }, settings = { id: 2 }, other = { id: 3 };
  const windows = [window(sidebar), window(settings)];
  const own = { isMainFrame: true, requestingUrl: 'about:blank' };
  assert.equal(asksAsSurface(sidebar, own, windows), true);
  assert.equal(asksAsSurface(settings, own, new Set(windows)), true, 'any iterable of windows (a Map\'s values)');
  assert.equal(asksAsSurface(other, own, windows), false, 'another window at about:blank (a page\'s pop-up)');
  assert.equal(asksAsSurface(sidebar, { isMainFrame: false, requestingUrl: 'about:blank' }, windows), false, 'a frame in it, at an about:blank of its own');
  assert.equal(asksAsSurface(sidebar, { isMainFrame: false, requestingUrl: 'atmos-ext://plugin-weather/__atmos/frame.html' }, windows), false, 'a frame in it asks as its own origin');
  assert.equal(asksAsSurface(sidebar, { isMainFrame: true, requestingUrl: 'https://example.com/' }, windows), false, 'navigated away');
  assert.equal(asksAsSurface(sidebar, undefined, windows), false, 'nothing said about it');
  assert.equal(asksAsSurface(sidebar, own, [window(sidebar, true)]), false, 'a window that went');
  assert.equal(asksAsSurface(null, own, windows), false);
});

// Extensions' effects (SDK 1.12): the whole screen over your windows, so never the keyboard nor the pointer.
test('the effects\' window takes no keyboard and lets the pointer through; no other window does', () => {
  const { surfaceWindowOptions, passPointerThrough, SURFACE_TITLES } = require('./surface-windows.cjs');
  assert.equal(SURFACE_TITLES.effects, 'Atmos Effects');
  assert.equal(surfaceWindowOptions('effects').focusable, false);
  assert.equal(surfaceWindowOptions('effects').transparent, true);
  assert.equal(surfaceWindowOptions('settings').focusable, undefined, 'Settings takes clicks and keys');
  const calls = [];
  const win = { isDestroyed: () => false, setIgnoreMouseEvents: on => calls.push(on) };
  assert.equal(passPointerThrough('effects', win), true);
  assert.equal(passPointerThrough('settings', win), false);
  assert.equal(passPointerThrough('effects', { isDestroyed: () => true, setIgnoreMouseEvents: () => calls.push('gone') }), false);
  assert.deepEqual(calls, [true]);
});
