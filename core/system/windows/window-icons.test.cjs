'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWindowIcons } = require('./window-icons.cjs');

const ICON_A = `data:image/png;base64,${'A'.repeat(1000)}`;
const ICON_B = 'data:image/svg+xml;utf8,<svg/>';

test('each icon sent once, by an id; a page just started gets every one', () => {
  const forPages = createWindowIcons();
  const list = [{ address: '0xa', icon: ICON_A }, { address: '0xb', icon: ICON_A }, { address: '0xc', icon: null }, { address: '0xd', kind: 'atmos' }];
  const first = forPages(list);
  assert.equal(Object.keys(first.icons).length, 1, 'the same icon once');
  assert.equal(first.list[0].iconId, first.list[1].iconId);
  assert.equal(first.list[0].icon, undefined, 'never in the list itself');
  assert.deepEqual(first.list[2], { address: '0xc', icon: null });
  assert.deepEqual(first.list[3], { address: '0xd', kind: 'atmos' });
  assert.equal(first.icons[first.list[0].iconId], ICON_A);
  const again = forPages([...list, { address: '0xe', icon: ICON_B }]);
  assert.deepEqual(Object.values(again.icons), [ICON_B], 'only the new one');
  const started = forPages(list, { all: true });
  assert.deepEqual(Object.values(started.icons), [ICON_A], 'every icon of the list, for a page that has none');
});

test('never more than maxIcons known: forgotten, and new ids made so no page takes an old one for another', () => {
  const forPages = createWindowIcons({ maxIcons: 2 });
  const a = forPages([{ address: '0xa', icon: 'data:image/png;base64,QQ==' }, { address: '0xb', icon: 'data:image/png;base64,Qg==' }]);
  const b = forPages([{ address: '0xa', icon: 'data:image/png;base64,QQ==' }]);
  assert.notEqual(a.list[0].iconId, b.list[0].iconId);
  assert.equal(Object.keys(b.icons).length, 1, 'sent again under its new id');
});
