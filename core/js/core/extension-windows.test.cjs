'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { windowWishes } = require('./extension-windows.cjs');
const { describeContributions } = require('./extension-frames.cjs');

const entry = (contributes, { id = 'hello', access = 'full' } = {}) => ({ kind: 'plugin', id, access, manifest: { contributes } });

test('what a manifest says: a title bar for any extension, where its boot frame runs with full access only', () => {
  const says = { panel: { titleBar: true }, boot: { runsIn: 'window' } };
  assert.deepEqual(windowWishes(entry(says)), { titleBar: true, runsIn: 'window' });
  assert.deepEqual(windowWishes(entry(says, { access: 'sandboxed' })), { titleBar: true, runsIn: null });
  assert.deepEqual(windowWishes(entry({ panel: { titleBar: 'yes' }, boot: { runsIn: 'desktop' } })), { titleBar: false, runsIn: null });
  for (const manifest of [null, undefined, { invalid: true }, {}, { contributes: { panel: true, boot: true } }]) {
    assert.deepEqual(windowWishes({ kind: 'plugin', id: 'hello', access: 'full', manifest }), { titleBar: false, runsIn: null });
  }
});

test('its surfaces say it', () => {
  const [panel, boot] = describeContributions(entry({ panel: { titleBar: true }, boot: { runsIn: 'background' } }), ['panel.js', 'boot.js']);
  assert.deepEqual([panel.titleBar, panel.runsIn, boot.titleBar, boot.runsIn], [true, null, false, 'background']);
});

test('copies made before SDK 1.23 stay as they were; one that says is taken at its word', () => {
  assert.deepEqual(windowWishes(entry({ panel: {}, boot: {} }, { id: 'browser' })), { titleBar: true, runsIn: 'window' });
  assert.deepEqual(windowWishes(entry({ panel: {}, boot: {} }, { id: 'finance' })), { titleBar: true, runsIn: 'background' });
  assert.deepEqual(windowWishes(entry({ panel: {}, boot: {} }, { id: 'matrix-chat' })), { titleBar: false, runsIn: 'window' });
  assert.deepEqual(windowWishes(entry({ panel: {} }, { id: 'music', access: 'sandboxed' })), { titleBar: true, runsIn: null });
  assert.deepEqual(windowWishes(entry({ panel: { titleBar: false } }, { id: 'browser' })), { titleBar: false, runsIn: null });
  assert.deepEqual(windowWishes({ ...entry({}, { id: 'music' }), kind: 'service' }), { titleBar: false, runsIn: null });
});

test('main.js, and every part moved out of it, knows no extension by name', () => {
  const main = fs.readFileSync(path.join(__dirname, '../../main.js'), 'utf8');
  assert.deepEqual(main.match(/['"`](plugin|service):[a-z][a-z0-9-]*['"`]/g), null);
  const system = path.join(__dirname, '../../system');
  const parts = fs.readdirSync(system, { recursive: true }).filter(name => name.endsWith('-main.cjs'));
  assert.ok(parts.length > 15, String(parts.length));
  for (const name of parts) {
    assert.deepEqual(fs.readFileSync(path.join(system, name), 'utf8').match(/['"`](plugin|service):[a-z][a-z0-9-]*['"`]/g), null, name);
  }
});
