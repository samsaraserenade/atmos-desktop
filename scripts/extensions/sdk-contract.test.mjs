// The fake Atmos (core/js/sdk/testing/fake-atmos.mjs) against the SDK
// contract: the same calls scripts/e2e/contract.cjs makes in a real Atmos,
// with the same expected report (scripts/extensions/sdk-contract/expected.json).
// When Atmos changes what a call gives, change expected.json from the e2e
// run, and this shows where the fake must follow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createFakeAtmos } from '../../core/js/sdk/testing/fake-atmos.mjs';
import { runContract } from './sdk-contract/contract.js';

const expected = JSON.parse(fs.readFileSync(new URL('./sdk-contract/expected.json', import.meta.url), 'utf8'));
const PERMISSIONS = {
  all: { invokes: ['service:wallpaper', 'service:location'], browser: ['notifications', 'midi'] },
  none: {},
};

for (const declared of ['all', 'none']) {
  test(`the fake gives what Atmos gives, declaring ${declared}`, async () => {
    const atmos = createFakeAtmos({ extension: { id: `contract-${declared}` }, permissions: PERMISSIONS[declared] });
    const quiet = console.error;
    console.error = () => {}; // refused subscriptions are logged, as in Atmos
    try {
      assert.deepEqual(await runContract(atmos, { declared }), expected[declared]);
    } finally {
      console.error = quiet;
    }
  });
}

test('a taskbar popup opens from the slot, and a click slot takes the click instead', () => {
  const atmos = createFakeAtmos({ taskbar: { label: 'Weather', popup: 'popup.js', popupWidth: 340 } });
  assert.deepEqual(atmos.fake.slotPopup, { entry: 'popup.js', width: 340, open: false, opened: 0 });
  const clicks = [];
  atmos.taskbar.onClick(() => clicks.push('click'));
  atmos.fake.clickSlot();
  assert.deepEqual(atmos.fake.slotPopup, { entry: 'popup.js', width: 340, open: true, opened: 1 });
  assert.deepEqual(clicks, []);
  assert.equal(atmos.fake.closeSlotPopup(), true);
  assert.equal(atmos.fake.closeSlotPopup(), false);
  assert.equal(atmos.fake.slotPopup.open, false);
  const popupFrame = createFakeAtmos({ manifest: { displayName: 'Weather', contributes: { taskbar: { label: 'Weather', popup: 'popup.js', popupWidth: 340 } } }, surface: { type: 'popup' } });
  assert.equal(popupFrame.surface.type, 'popup');
  assert.equal(popupFrame.surface.entry, 'popup.js');
  assert.equal(popupFrame.surface.label, 'Weather');
  const clickAtmos = createFakeAtmos({ taskbar: { label: 'Weather', click: true, popup: 'popup.js' } });
  assert.equal(clickAtmos.fake.slotPopup, null);
  const clicked = [];
  clickAtmos.taskbar.onClick(() => clicked.push('click'));
  clickAtmos.fake.clickSlot();
  assert.deepEqual(clicked, ['click']);
  assert.equal(clickAtmos.fake.openSlotPopup(), false);
});

test('a notification click reaches atmos.notifications.onClick with its tag', () => {
  const atmos = createFakeAtmos({ permissions: { browser: ['notifications'] } });
  const heard = [];
  const stop = atmos.notifications.onClick(event => heard.push(event));
  atmos.fake.clickNotification('room-1');
  atmos.fake.clickNotification();
  stop();
  atmos.fake.clickNotification('later');
  assert.deepEqual(heard, [{ tag: 'room-1' }, { tag: '' }]);
});
