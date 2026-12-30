'use strict';
// The taskbar's open panels (open-panels.js): first-opened order, never
// reshuffled; closing one, and which shows instead.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('./open-panels.js');

test('in the order first opened, not reshuffled by switching', async () => {
  const { createOpenPanels } = await load();
  const open = createOpenPanels();
  for (const id of ['browser', 'finance', 'music', 'browser', 'finance', 'chat', 'music']) open.shown(id);
  assert.deepEqual(open.list(), ['browser', 'finance', 'music', 'chat']);
  open.shown(null);
  assert.deepEqual(open.list(), ['browser', 'finance', 'music', 'chat']);
});

test('closing: off the list; the showing one replaced by the most recent other', async () => {
  const { createOpenPanels } = await load();
  const open = createOpenPanels();
  for (const id of ['browser', 'finance', 'music', 'chat']) open.shown(id);
  assert.deepEqual(open.close('finance', { recent: ['music', 'finance'], active: 'music' }), { closed: true, next: null }, 'not showing: nothing else changes');
  assert.deepEqual(open.list(), ['browser', 'music', 'chat']);
  assert.deepEqual(open.close('music', { recent: ['music', 'finance', 'chat', 'browser'], active: 'music' }), { closed: true, next: 'chat' }, 'the most recent still open (finance is closed)');
  assert.deepEqual(open.list(), ['browser', 'chat']);
  open.shown('music');
  assert.deepEqual(open.list(), ['browser', 'chat', 'music'], 'opened again: at the end');
  assert.deepEqual(open.close('nope', { active: 'music' }), { closed: false, next: null });
});

test('the last one open stays; removed extensions forgotten', async () => {
  const { createOpenPanels } = await load();
  const open = createOpenPanels();
  open.shown('browser');
  assert.deepEqual(open.close('browser', { active: 'browser' }), { closed: false, next: null });
  assert.deepEqual(open.list(), ['browser']);
  open.shown('finance');
  open.keep(['finance']);
  assert.deepEqual(open.list(), ['finance']);
  open.shown('chat');
  assert.deepEqual(open.close('chat', { recent: [], active: 'chat' }), { closed: true, next: 'finance' }, 'no recent order known: the last open');
});
