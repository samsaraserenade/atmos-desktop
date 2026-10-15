'use strict';
// When each window last had a click, key or tap (input-clocks.cjs): Chromium's
// input to that window alone, as main.js follows every window's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('events');
const { followInput, actedWithin, askingWindow } = require('./input-clocks.cjs');

/** A window's webContents, as Electron reports its input. */
const window = id => Object.assign(new EventEmitter(), { id });

test('a click, a key or a tap is noted for its own window; Esc, modifiers, held keys and Atmos\'s shortcuts aren\'t', () => {
  const clock = new Map();
  let now = 1000;
  const files = window(1), terminal = window(2);
  followInput(files, clock, () => now);
  followInput(terminal, clock, () => now);
  const key = (contents, input) => contents.emit('before-input-event', {}, { type: 'keyDown', ...input });

  for (const input of [{ key: 'Escape' }, { key: 'Control', control: true }, { key: 'a', isAutoRepeat: true }, { key: '`', code: 'Backquote', alt: true }, { key: 'a', type: 'keyUp' }]) {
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

  // The frame host says whether the frame has the keyboard and which window it's in; main.js asks that window's clock.
  const host = fs.readFileSync(path.join(__dirname, 'extension-frame-host.js'), 'utf8');
  assert.match(host, /return \{ focused: _hasKeyboard\(iframe\), surface \};/);
  assert.equal((host.match(/_askingFrom\(iframe\)\)/g) || []).length, 2, 'links and saves');
  const main = fs.readFileSync(path.join(__dirname, '..', '..', 'main.js'), 'utf8');
  assert.ok(main.includes("app.on('browser-window-created', (_event, win) => followInput(win.webContents, _windowActedAt));"), 'every window followed');
  assert.ok(main.includes("_page.handle('extensions:save-file', [ROLE.desktop, ROLE.panel],"), 'never the background window');
  assert.ok(main.includes('actedWithin(_windowActedAt, _askingWindow(event, info?.surface), links.CLICK_MS)'), 'a save: its window\'s clock');
  assert.ok(main.includes('actedAt: _windowActedAt.get(_askingWindow(event, info?.surface)?.id) || 0'), 'a link: its window\'s clock');
  assert.ok(!main.includes('_web.atmosActedAt()'), 'never any window\'s');
});
