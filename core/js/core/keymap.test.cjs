'use strict';
// Every shortcut Atmos and Atmos Browser answer (keymap.mjs): no key is two
// things, Atmos's never type, the browser panel's own table agrees with
// Core's, and Settings lists them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import('./keymap.mjs');

// Every way a binding's own keys can be pressed: each key and code under
// every set of modifiers.
function* presses(keymap) {
  const keys = new Set(), codes = new Set();
  for (const item of keymap.BINDINGS) {
    for (const key of item.match.keys || []) { keys.add(key); keys.add(key.toUpperCase()); }
    for (const code of item.match.codes || []) codes.add(code);
  }
  for (const ctrlKey of [false, true]) for (const altKey of [false, true]) for (const shiftKey of [false, true]) {
    for (const key of keys) yield { key, code: '', ctrlKey, altKey, shiftKey, metaKey: false };
    for (const code of codes) yield { key: 'Unidentified', code, ctrlKey, altKey, shiftKey, metaKey: false };
  }
}

test('no key press is two shortcuts', async () => {
  const keymap = await load();
  for (const event of presses(keymap)) {
    const hits = keymap.BINDINGS.filter(item => keymap.matches(item, event)).map(item => item.id);
    assert.ok(hits.length <= 1, `${JSON.stringify(event)}: ${hits.join(', ')}`);
  }
});

test('Atmos\'s keys are Ctrl or Alt chords, never AltGr, and never a key that types alone', async () => {
  const keymap = await load();
  const atmos = keymap.BINDINGS.filter(item => item.group === 'atmos');
  assert.deepEqual(atmos.map(item => `${item.id} ${item.display}`), [
    'switcher Alt+`', 'command-bar Alt+\\',
  ]);
  for (const item of atmos) {
    assert.ok(item.match.ctrl !== item.match.alt, `${item.id}: Ctrl or Alt, not both (AltGr types)`);
  }
  assert.equal(keymap.atmosKeyFor({ key: '`', code: 'Backquote', altKey: true }), 'switcher');
  assert.equal(keymap.atmosKeyFor({ key: '`', code: 'Backquote', ctrlKey: true }), null, 'Settings has no key: it\'s in the launcher');
  assert.equal(keymap.atmosKeyFor({ key: '\\', code: 'Backslash', altKey: true }), 'command-bar');
  assert.equal(keymap.atmosKeyFor({ key: '¬', code: 'Backquote', ctrlKey: true, shiftKey: true }), null, 'Ctrl+Shift+` went with the sidebar');
  assert.equal(keymap.atmosKeyFor({ key: '\\', code: 'IntlBackslash', altKey: true }), 'command-bar');
  assert.equal(keymap.atmosKeyFor({ key: 'Tab', code: 'Tab', ctrlKey: true }), null, 'Ctrl+Tab is the browser\'s tabs, no longer Task View');
  assert.equal(keymap.atmosKeyFor({ key: 'Tab', code: 'Tab' }), null, 'Tab is never Atmos\'s');
  assert.equal(keymap.atmosKeyFor({ key: 'V', code: 'KeyV', ctrlKey: true, shiftKey: true }), null, 'Ctrl+Shift+V is paste as plain text');
  // Electron's Input names its modifiers otherwise.
  assert.equal(keymap.atmosKeyFor({ key: '`', code: 'Backquote', alt: true }), 'switcher');
});

test('what a frame is given matches as the table does', async () => {
  const keymap = await load();
  const forFrames = keymap.atmosKeysForFrames();
  assert.deepEqual(forFrames.map(m => m.id), ['switcher', 'command-bar']);
  assert.deepEqual(JSON.parse(JSON.stringify(forFrames)), forFrames, 'plain data (posted to the frame)');
});

// A frame's SDK hands Atmos the keys its extension didn't use (any with Ctrl
// or Alt, F-keys, Esc, a background frame's declared key), and a frame's
// script can make them up: Atmos's page takes only those a handler of its
// own takes (shortcuts.js, window-keys.js, task-view.js, panel-window.js).
test('the keys Atmos\'s page takes from a frame: every one a handler takes, no other', async () => {
  const keymap = await load();
  const taken = (init, codes) => keymap.takenFromFrames({ key: '', code: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...init }, codes);
  for (const event of presses(keymap)) {
    if (keymap.atmosKeyFor(event)) assert.equal(taken(event), true, `Atmos's own: ${JSON.stringify(event)}`);
  }
  assert.equal(taken({ key: '`', code: 'Backquote', altKey: true }), true, 'Alt+`, the switcher');
  assert.equal(taken({ key: '~', code: 'Backquote', altKey: true, shiftKey: true }), true, 'Alt+Shift+`, back one in it');
  for (const init of [{}, { altKey: true }, { shiftKey: true }]) assert.equal(taken({ key: 'Escape', code: 'Escape', ...init }), true, `Esc ${JSON.stringify(init)}`);
  assert.equal(taken({ key: 'F11', code: 'F11' }), true, 'F11: a panel\'s window full screen');
  assert.equal(taken({ key: ' ', code: 'Space' }, ['Space']), true, 'a key a background frame declared');
  assert.equal(taken({ key: ' ', code: 'Space', shiftKey: true }, new Set(['Space'])), true, 'with Shift too, as its listeners take it');
  assert.equal(taken({ key: ' ', code: 'Space' }), false, 'Space, when nothing declared it');
  for (const init of [
    { key: ' ', code: 'Space', ctrlKey: true }, { key: ' ', code: 'Space', altKey: true },
    { key: 'r', code: 'KeyR', ctrlKey: true }, { key: 's', code: 'KeyS', ctrlKey: true }, { key: 't', code: 'KeyT', ctrlKey: true },
    { key: 'F4', code: 'F4', altKey: true }, { key: 'F5', code: 'F5' }, { key: 'Tab', code: 'Tab', altKey: true }, { key: 'a', code: 'KeyA' },
  ]) {
    assert.equal(taken(init, ['Space']), false, JSON.stringify(init));
  }
  assert.equal(keymap.takenFromFrames(null), false);
  // The frame host passes on only these, and only from a frame that has the keyboard (its window too).
  const host = fs.readFileSync(path.join(__dirname, 'extension-frame-host.js'), 'utf8');
  assert.match(host, /const _hasKeyboard = iframe => iframe\.ownerDocument\.activeElement === iframe && iframe\.ownerDocument\.hasFocus\(\);/);
  assert.match(host, /dispatchKey\(init\) \{\n\s+if \(_hasKeyboard\(iframe\) && takenFromFrames\(init, _globalKeyCodes\)\) _dispatchKey\(init\);/);
});

// Atmos Browser is an extension of its own (28 Oct: the shell is released alone): compared where it's here.
const withBrowser = fs.existsSync(path.join(__dirname, '..', '..', '..', 'plugins', 'browser', 'src', 'shortcuts.js')) ? {} : { skip: 'Atmos Browser isn\u2019t here' };

test('Atmos Browser\'s own table (its panel\'s keys) agrees with Core\'s (its pages\' keys)', withBrowser, async () => {
  const keymap = await load();
  const { commandFor } = await import('../../../plugins/browser/src/shortcuts.js');
  let compared = 0;
  for (const event of presses(keymap)) {
    for (const metaKey of [false, true]) {
      const press = { ...event, ctrlKey: event.ctrlKey && !metaKey, metaKey: metaKey && event.ctrlKey };
      const core = keymap.bindingFor(press, 'browser');
      assert.equal(commandFor(press), core ? keymap.commandOf(core) : null, JSON.stringify(press));
      compared += 1;
    }
  }
  assert.ok(compared > 500);
});

test('Settings → Hotkeys lists every shortcut once (the commands are the command bar\'s)', async () => {
  const keymap = await load();
  const sections = keymap.shortcutSections();
  assert.deepEqual(sections.map(section => section.title), ['Atmos', 'Atmos Browser']);
  const atmos = sections[0].rows.map(row => row.display);
  assert.deepEqual(atmos, ['Alt+`', 'Alt+\\', 'Ctrl+R', 'Esc']);
  for (const row of sections.flatMap(section => section.rows)) assert.ok(row.label && row.display, row.id);
  const browser = sections[1].rows.map(row => row.id);
  assert.ok(browser.includes('new-tab') && browser.includes('tab-1') && !browser.includes('tab-2'), 'Ctrl+1…8 is one row');
  assert.equal(keymap.KEYLESS_COMMANDS, undefined, 'no list of commands in Settings: each is in the command bar with what it does');
  assert.deepEqual(keymap.displayKeys('Ctrl+L, F6'), [['Ctrl', 'L'], ['F6']]);
  assert.deepEqual(keymap.displayKeys('Ctrl++'), [['Ctrl', '+']]);
  assert.deepEqual(keymap.displayKeys('Alt+\\'), [['Alt', '\\']]);
});

test('Settings lists the session\'s own keys only in the session', async () => {
  const { settingsShortcutSections } = await import('./keymap.mjs');
  const titles = sections => sections.map(section => section.title);
  assert.deepEqual(titles(settingsShortcutSections()), ['Atmos'], 'outside it (Windows too)');
  const session = settingsShortcutSections({ session: true });
  assert.deepEqual(titles(session), ['Desktop', 'Atmos'], 'no app\'s keys: they\'re its own to show');
  assert.deepEqual(session[0].rows.map(row => row.display), ['Super', 'Super+Shift+S, Print', 'Super+Shift+F, Shift+Print', 'Super+V', 'Super+L', 'Super+1, Super+2, Super+3', 'Alt+Tab', 'Super+Tab, the mouse\'s DPI button', 'Super+Shift+Q', 'Super+Right click', 'Super+Drag, a drag of the desktop', 'Super+Wheel, Super+-, Super+=', 'Super+A', 'Super+0, Esc', 'Volume keys', 'Media keys', 'Ctrl+Alt+Delete']);
});

// Atmos Browser's new tab shows its shortcuts from the same table (the SDK's
// atmos.shortcuts, from its frame's init): what's drawn, and nothing more.
test('frames get the shortcuts to show: labels and keys only, the same rows as Settings → Hotkeys', async () => {
  const keymap = await load();
  const forFrames = keymap.shortcutsForFrames();
  assert.deepEqual(forFrames.map(section => section.group), ['atmos', 'browser'], 'never the session\'s own keys');
  const hotkeys = keymap.shortcutSections();
  for (const [index, section] of forFrames.entries()) {
    assert.equal(section.title, hotkeys[index].title);
    assert.deepEqual(section.rows.map(({ id, label, display }) => ({ id, label, display })), hotkeys[index].rows, `${section.group}: the same rows`);
    for (const row of section.rows) {
      assert.deepEqual(Object.keys(row).sort(), ['display', 'id', 'keys', 'label'], 'no match rules, no handlers');
      assert.deepEqual(row.keys, keymap.displayKeys(row.display));
      assert.ok(row.keys.flat().every(key => typeof key === 'string' && key.length > 0));
    }
  }
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(forFrames)), 'plain data, as a message carries it');
  const browser = forFrames.find(section => section.group === 'browser').rows;
  // Every browser binding Settings shows (the hidden ones are folded into a shown row's keys: F6, F5, Ctrl+2…8).
  assert.deepEqual(browser.map(row => row.id), keymap.BINDINGS.filter(item => item.group === 'browser' && item.display).map(item => item.id));
  assert.equal(browser.length, 21);
  forFrames[1].rows[0].label = 'changed';
  assert.notEqual(keymap.shortcutsForFrames()[1].rows[0].label, 'changed', 'a copy each time');
});
