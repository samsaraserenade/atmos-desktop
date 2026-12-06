'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { GNOME_ACCENTS, nearestGnomeAccent, wantedKeys, createAppLook } = require('./app-look.cjs');

test('each GNOME accent maps to itself', () => {
  for (const [name, hex] of Object.entries(GNOME_ACCENTS)) assert.equal(nearestGnomeAccent(hex), name, hex);
});

test('accents map to the nearest named one; greys and whites to slate', () => {
  assert.equal(nearestGnomeAccent('#ffffff'), 'slate');
  assert.equal(nearestGnomeAccent('#f2f2f2'), 'slate');
  assert.equal(nearestGnomeAccent('#e8e8ec'), 'slate');
  assert.equal(nearestGnomeAccent('#808080'), 'slate');
  assert.equal(nearestGnomeAccent('#000000'), 'slate');
  assert.equal(nearestGnomeAccent('#ff0000'), 'red');
  assert.equal(nearestGnomeAccent('#ff0040'), 'red');
  assert.equal(nearestGnomeAccent('#ff8000'), 'orange');
  assert.equal(nearestGnomeAccent('#ffd000'), 'yellow');
  assert.equal(nearestGnomeAccent('#00ff00'), 'green');
  assert.equal(nearestGnomeAccent('#00c8d0'), 'teal');
  assert.equal(nearestGnomeAccent('#0060ff'), 'blue');
  assert.equal(nearestGnomeAccent('#8000ff'), 'purple');
  assert.equal(nearestGnomeAccent('#ff40c0'), 'pink');
  assert.equal(nearestGnomeAccent('#FF0000'), 'red', 'any case');
  assert.equal(nearestGnomeAccent(undefined), null);
  assert.equal(nearestGnomeAccent('red'), null);
});

test('the keys a look asks for', () => {
  assert.deepEqual(wantedKeys({ scheme: 'dark', accent: '#ffffff' }), { 'color-scheme': 'prefer-dark', 'gtk-theme': 'Adwaita-dark', 'accent-color': 'slate' });
  assert.deepEqual(wantedKeys({ scheme: 'light', accent: '#3584e4' }), { 'color-scheme': 'default', 'gtk-theme': 'Adwaita', 'accent-color': 'blue' });
  assert.deepEqual(wantedKeys({ scheme: 'light' }), { 'color-scheme': 'default', 'gtk-theme': 'Adwaita' }, 'no accent: accent-color left alone');
});

/** A gsettings stand-in over `store`: every call recorded. */
function fakeGsettings(store) {
  const calls = [];
  const run = async (file, args) => {
    calls.push([file, ...args]);
    const [verb, schema, key, value] = args;
    if (schema !== 'org.gnome.desktop.interface' || !(key in store)) return { code: 1, stdout: '', stderr: 'No such key' };
    if (verb === 'get') return { code: 0, stdout: `'${store[key]}'\n`, stderr: '' };
    store[key] = value;
    return { code: 0, stdout: '', stderr: '' };
  };
  return { run, calls };
}

test('writes only what differs, by the fixed path, and remembers it', async () => {
  const store = { 'color-scheme': 'default', 'gtk-theme': 'Adwaita', 'accent-color': 'blue' };
  const { run, calls } = fakeGsettings(store);
  const look = createAppLook({ run });
  assert.deepEqual(await look.apply({ scheme: 'dark', accent: '#f4f4f4' }), { 'color-scheme': 'prefer-dark', 'gtk-theme': 'Adwaita-dark', 'accent-color': 'slate' });
  assert.deepEqual(store, { 'color-scheme': 'prefer-dark', 'gtk-theme': 'Adwaita-dark', 'accent-color': 'slate' });
  assert.ok(calls.every(call => call[0] === '/usr/bin/gsettings'));
  assert.deepEqual(calls.filter(call => call[1] === 'set'), [
    ['/usr/bin/gsettings', 'set', 'org.gnome.desktop.interface', 'color-scheme', 'prefer-dark'],
    ['/usr/bin/gsettings', 'set', 'org.gnome.desktop.interface', 'gtk-theme', 'Adwaita-dark'],
    ['/usr/bin/gsettings', 'set', 'org.gnome.desktop.interface', 'accent-color', 'slate'],
  ]);
  calls.length = 0;
  assert.deepEqual(await look.apply({ scheme: 'dark', accent: '#ffffff' }), {});
  assert.deepEqual(calls, [], 'the same again: not even read');
  assert.deepEqual(await look.apply({ scheme: 'dark', accent: '#e62d42' }), { 'accent-color': 'red' });
  assert.deepEqual(calls, [['/usr/bin/gsettings', 'set', 'org.gnome.desktop.interface', 'accent-color', 'red']]);
});

test('nothing written when the system already agrees', async () => {
  const { run, calls } = fakeGsettings({ 'color-scheme': 'prefer-dark', 'gtk-theme': 'Adwaita-dark', 'accent-color': 'slate' });
  assert.deepEqual(await createAppLook({ run }).apply({ scheme: 'dark', accent: '#ffffff' }), {});
  assert.equal(calls.filter(call => call[1] === 'set').length, 0);
});

test('a GTK theme of your own stays; a missing key is skipped', async () => {
  const store = { 'color-scheme': 'default', 'gtk-theme': 'Nordic' };
  const { run } = fakeGsettings(store);
  assert.deepEqual(await createAppLook({ run }).apply({ scheme: 'dark', accent: '#3584e4' }), { 'color-scheme': 'prefer-dark' });
  assert.equal(store['gtk-theme'], 'Nordic');
});

test('a burst writes only the newest; failures are swallowed', async () => {
  const store = { 'color-scheme': 'default', 'gtk-theme': 'Adwaita', 'accent-color': 'blue' };
  const { run, calls } = fakeGsettings(store);
  const look = createAppLook({ run });
  const first = look.apply({ scheme: 'dark', accent: '#ff0000' });
  look.apply({ scheme: 'dark', accent: '#00ff00' });
  const last = look.apply({ scheme: 'light', accent: '#0060ff' });
  await first; await last;
  assert.deepEqual(store, { 'color-scheme': 'default', 'gtk-theme': 'Adwaita', 'accent-color': 'blue' });
  assert.ok(calls.filter(call => call[1] === 'set').length <= 6);
  const broken = createAppLook({ run: async () => { throw new Error('no gsettings'); } });
  assert.deepEqual(await broken.apply({ scheme: 'dark', accent: '#ffffff' }), {});
});
