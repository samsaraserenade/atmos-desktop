'use strict';
// When each window last had a click, key or tap (input-clocks.cjs): Chromium's
// input to that window alone, as main.js follows every window's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('events');
const { followInput, actedWithin, actedInFrame, askingWindow } = require('./input-clocks.cjs');

/** A window's webContents, as Electron reports its input. */
const window = id => Object.assign(new EventEmitter(), { id });

test('a click, a key or a tap is noted for its own window; Esc, modifiers, held keys and Atmos\'s shortcuts aren\'t', () => {
  const clock = new Map();
  let now = 1000;
  const files = window(1), terminal = window(2);
  followInput(files, clock, () => now);
  followInput(terminal, clock, () => now);
  const key = (contents, input) => contents.emit('before-input-event', {}, { type: 'keyDown', ...input });

  for (const input of [{ key: 'Escape' }, { key: 'Control', control: true }, { key: 'a', isAutoRepeat: true }, { key: '\\', code: 'IntlBackslash', alt: true }, { key: 'a', type: 'keyUp' }]) {
    key(files, input);
    assert.equal(clock.has(1), false, JSON.stringify(input));
  }
  files.emit('before-mouse-event', {}, { type: 'mouseMove', x: 3, y: 4 });
  files.emit('before-mouse-event', {}, { type: 'mouseUp', x: 3, y: 4 });
  files.emit('input-event', {}, { type: 'touchStart' });
  assert.equal(clock.has(1), false, 'moving, letting go and touching down aren\'t using it');

  key(terminal, { key: 'l' });
  assert.equal(clock.get(2), 1000);
  assert.equal(clock.has(1), false, 'a key in the Terminal is the Terminal\'s alone');
  now = 2000;
  key(files, { key: 'F11' });
  assert.equal(clock.get(1), 2000, 'F11 is a key the page gets');
  now = 3000;
  files.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'left', x: 3, y: 4 });
  assert.equal(clock.get(1), 3000);
  now = 4000;
  files.emit('input-event', {}, { type: 'gestureTap' });
  assert.equal(clock.get(1), 4000, 'a tap on its page');
  assert.equal(clock.get(2), 1000);

  files.emit('destroyed');
  assert.equal(clock.has(1), false, 'forgotten as it goes');
  assert.equal(clock.get(2), 1000);
});

test('just now: within the time asked, by that window\'s clock only', () => {
  const clock = new Map([[1, 10_000], [2, 14_000]]);
  assert.equal(actedWithin(clock, { id: 1 }, 5000, 14_999), true);
  assert.equal(actedWithin(clock, { id: 1 }, 5000, 15_000), false, 'not just now');
  assert.equal(actedWithin(clock, { id: 1 }, 5000, 9_000), false, 'never ahead of the clock');
  assert.equal(actedWithin(clock, { id: 2 }, 5000, 15_000), true);
  assert.equal(actedWithin(clock, { id: 3 }, 5000, 15_000), false, 'a window that never had any');
  assert.equal(actedWithin(clock, null, 5000, 15_000), false);
});

// A frame's link or save counts a click or key in its own window only. The
// desktop page's frames can be in its child windows (the sidebar's,
// Settings'), which have input of their own: the page says which.
test('the window whose input counts: the asker\'s own, or the desktop page\'s child window it names', () => {
  const desktop = window(1), panel = window(2), sidebar = window(3);
  const child = (contents, gone = false) => ({ webContents: contents, isDestroyed: () => gone });
  const children = new Map([['sidebar', child(sidebar)], ['settings', child(window(4), true)]]);
  assert.equal(askingWindow(desktop, { desktop: true, children }), desktop, 'a frame in the desktop window');
  assert.equal(askingWindow(panel, { children }), panel, 'a frame in a panel\'s window');
  assert.equal(askingWindow(desktop, { surface: 'sidebar', desktop: true, children }), sidebar, 'a widget in the sidebar\'s window');
  assert.equal(askingWindow(desktop, { surface: 'settings', desktop: true, children }), null, 'Settings\' window closed');
  assert.equal(askingWindow(desktop, { surface: 'unknown', desktop: true, children }), null);
  assert.equal(askingWindow(desktop, { surface: '__proto__', desktop: true, children }), null);
  assert.equal(askingWindow(panel, { surface: 'sidebar', children }), null, 'only the desktop page has child windows');

  // The frame host says whether the frame has the keyboard, which window it's in and its box there;
  // extension-asks.cjs asks that window whether the click or key was in that frame.
  const host = fs.readFileSync(path.join(__dirname, '../../plugins/extension-frame-host.js'), 'utf8');
  assert.match(host, /return \{ focused: _hasKeyboard\(iframe\), surface, rect: \{ x: box\.x, y: box\.y, width: box\.width, height: box\.height \} \};/);
  assert.equal((host.match(/_askingFrom\(iframe\)\)/g) || []).length, 4, 'links, saves, opening a file and picking a folder');
  const main = fs.readFileSync(path.join(__dirname, '..', '..', 'plugins', 'extension-asks.cjs'), 'utf8');
  assert.ok(main.includes("app.on('browser-window-created', (_event, win) => followInput(win.webContents, _windowActedAt, undefined, _windowInputs));"), 'every window followed');
  assert.ok(main.includes("_page.handle('extensions:save-file', [ROLE.desktop, ROLE.panel],"), 'never the background window');
  assert.ok(main.includes('const contents = _askingWindow(event, info?.surface);'), 'its own window');
  assert.ok(main.includes("actedInFrame(_windowInputs, contents, { origin: frames.frameOrigin(entry), rect: info?.rect, zoom }, links.CLICK_MS)"), 'that frame of that window');
  assert.ok(main.includes("_page.handle('extensions:open-file', [ROLE.desktop, ROLE.panel],"), 'opening a file: never the background window');
  assert.equal((main.match(/_usedFrameJustNow\(event, entry, info\)/g) || []).length, 5, 'defined, and asked by a save, a link, opening a file and picking a folder');
  assert.ok(!main.includes('atmosActedAt()'), 'never any window\'s');
});

test('the frame you used: a click inside its box, or a key Chromium gave a frame of its origin; a frame that took the keyboard afterwards wasn\'t', () => {
  const clock = new Map();
  const inputs = new Map();
  let now = 1000;
  let focused = { origin: 'atmos-ext://plugin-b' };
  const desktop = Object.defineProperty(window(1), 'focusedFrame', { get: () => focused });
  followInput(desktop, clock, () => now, inputs);
  const a = { origin: 'atmos-ext://plugin-a', rect: { x: 0, y: 0, width: 300, height: 200 } };
  const b = { origin: 'atmos-ext://plugin-b', rect: { x: 0, y: 200, width: 300, height: 200 } };
  // A click in b's box: b was used; a, which then takes the keyboard, wasn't.
  desktop.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'left', x: 120, y: 250 });
  now = 2000;
  assert.equal(actedInFrame(inputs, desktop, b, 5000, now), true);
  assert.equal(actedInFrame(inputs, desktop, a, 5000, now), false, 'focus() after a click in another frame isn\'t a click');
  assert.equal(actedWithin(clock, desktop, 5000, now), true, 'the window\'s clock still counts it, for what goes by the window');
  // A key goes to whichever frame has the keyboard as Chromium dispatches it.
  focused = { origin: 'atmos-ext://plugin-a' };
  desktop.emit('before-input-event', {}, { type: 'keyDown', key: 'Enter' });
  assert.equal(actedInFrame(inputs, desktop, a, 5000, now), true, 'a key it was given');
  now = 7000;
  assert.equal(actedInFrame(inputs, desktop, a, 5000, now), false, 'not just now');
  assert.equal(actedInFrame(inputs, desktop, b, 5000, now), false);
  // The box scales with the window's zoom; one the page doesn't give, or an empty one, counts no click.
  desktop.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'left', x: 450, y: 50 });
  assert.equal(actedInFrame(inputs, desktop, { ...a, origin: null }, 5000, now), false);
  assert.equal(actedInFrame(inputs, desktop, { ...a, origin: null, zoom: 2 }, 5000, now), true, '300 CSS px wide at 2× is 600 px');
  assert.equal(actedInFrame(inputs, desktop, { origin: null, rect: null }, 5000, now), false);
  assert.equal(actedInFrame(inputs, desktop, { origin: null, rect: { x: 0, y: 0, width: 0, height: 0 } }, 5000, now), false);
  assert.equal(actedInFrame(inputs, window(9), a, 5000, now), false, 'a window with no input');
  // No frame has the keyboard: the key is noted with none.
  focused = null;
  desktop.emit('before-input-event', {}, { type: 'keyDown', key: 'x' });
  assert.equal(inputs.get(1).key.origin, null);
  desktop.emit('destroyed');
  assert.equal(inputs.has(1), false, 'forgotten as it goes');
});
