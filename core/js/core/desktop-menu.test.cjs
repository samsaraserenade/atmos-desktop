'use strict';
/** The desktop's right-click menu's own controls (desktop-menu.js): which, in what order, and only in the session. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, 'desktop-menu.js')).href);
const registry = () => import(pathToFileURL(path.join(__dirname, 'context-menu-registry.js')).href);

test('in the session: the windows\' controls, each asking by its word', async () => {
  const { startDesktopMenu } = await load();
  const asked = [];
  const core = { desktopDo: async word => { asked.push(word); return true; } };
  const items = new Map();
  const stop = await startDesktopMenu({ core, register: (id, def) => { items.set(id, def); return () => items.delete(id); } });
  const ordered = [...items].sort((a, b) => a[1].order - b[1].order).map(([id]) => id);
  assert.deepStrictEqual(ordered, ['desktop.fit', 'desktop.workspaces', 'desktop.show', 'desktop.grid', 'desktop.sep-windows']);
  for (const id of ['desktop.fit', 'desktop.workspaces', 'desktop.show']) await items.get(id).run();
  assert.deepStrictEqual(asked, ['available', 'fit', 'workspaces', 'show-desktop']);
  const grid = items.get('desktop.grid');
  assert.strictEqual(grid.keys, '');
  await grid.run();
  await grid.refresh();
  assert.strictEqual({ ...grid }.keys, 'On', 'as it is now, not as it was at the start');
  await grid.run();
  assert.deepStrictEqual(asked.slice(-3), ['grid-on', 'grid', 'grid-off']);
  assert.strictEqual(items.get('desktop.show').keys, 'Super+D');
  stop();
  assert.strictEqual(items.size, 0);
});

test('not the session, or an Atmos without it: the menu as it was', async () => {
  const { startDesktopMenu } = await load();
  const items = [];
  const register = id => { items.push(id); return () => {}; };
  await startDesktopMenu({ core: { desktopDo: async () => false }, register });
  await startDesktopMenu({ core: { desktopDo: async () => { throw new Error('no'); } }, register });
  await startDesktopMenu({ core: {}, register });
  assert.deepStrictEqual(items, []);
});

test('the registry takes a divider with no label, and still refuses an action without one', async () => {
  const { registerContextMenuItem, listContextMenuItems } = await registry();
  const undo = registerContextMenuItem('test.sep', { type: 'separator', order: 5 });
  assert.ok(listContextMenuItems().some(item => item.id === 'test.sep' && item.type === 'separator'));
  undo();
  assert.throws(() => registerContextMenuItem('test.bad', { order: 1 }));
});
