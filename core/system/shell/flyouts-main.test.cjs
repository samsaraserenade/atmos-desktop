'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFlyoutsMain } = require('./flyouts-main.cjs');

const button = { x: 500, y: 0, width: 40, height: 30 };

/** Its channels, a window the model has at 0,800 that's really at 900,16 until it's read again, and what was shown. */
function setUp() {
  const channels = {}, shown = [], pointer = [];
  let at = [0, 800], reads = [];
  const window = () => ({ address: '0xb1', kind: 'panel', at });
  createFlyoutsMain({
    page: { handle: (name, _roles, fn) => { channels[name] = fn; } }, ROLE: {}, toShell() {}, clipboardHidden() {}, hyprEval: async () => {},
    shell: () => ({ state: () => ({ flyout: {} }), snapLayoutsPointer: (part, inside) => { pointer.push([part, inside]); return true; }, showSnapLayouts: what => { shown.push(what); return true; } }),
    windows: () => ({ list: () => [window()], resync: () => new Promise(done => reads.push(() => { at = [900, 16]; done(); })) }),
    panelWindows: () => ({ windowFor: window }),
  });
  return { ask: box => channels['panel-window:snap-layouts']({}, box), read: () => reads.splice(0).forEach(done => done()), shown, pointer };
}

test('the snap layouts open below the button where its window is now, not where it was last known', async () => {
  const { ask, read, shown } = setUp();
  const asked = ask(button);
  read();
  assert.equal(await asked, true);
  assert.deepEqual(shown, [{ address: '0xb1', anchor: { x: 1420, y: 46 } }]);
});

test('the pointer gone from the button before its window is read: nothing opens', async () => {
  const { ask, read, shown, pointer } = setUp();
  const asked = ask(button);
  await ask(null);
  read();
  assert.equal(await asked, false);
  assert.deepEqual([shown, pointer], [[], [['button', false]]]);
});
