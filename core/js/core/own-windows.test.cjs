'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOwnWindows, roleOf } = require('./own-windows.cjs');
const { ATMOS_ROLES, lua } = require('./hypr.cjs');
const { SURFACES, SHELL_TITLES } = require('../../system/shell/shell-windows.cjs');

const SELF = 4242;
const win = (address, extra) => ({ address, kind: 'native', pid: 77, title: '', class: '', ...extra });
const desktop = win('0xa1', { kind: 'atmos', pid: SELF, title: 'ATMOS', class: 'atmos' });
const taskbar = win('0xa2', { kind: 'atmos', pid: SELF, title: 'Atmos Taskbar', class: 'atmos' });
// Another program, titled as the taskbar, with Atmos's class.
const impostor = win('0xe1', { title: 'Atmos Taskbar', class: 'atmos' });

test('the roles Lua knows: the desktop window and the shell\'s surfaces, by shell-windows.cjs\'s names', () => {
  assert.deepEqual([...ATMOS_ROLES], ['desktop', ...SURFACES]);
});

test('a role only for a window of Atmos\'s own process; a title alone says nothing', () => {
  assert.equal(roleOf(desktop, SELF), 'desktop');
  for (const surface of SURFACES) assert.equal(roleOf(win('0xa3', { kind: 'atmos', pid: SELF, title: SHELL_TITLES[surface] }), SELF), surface);
  assert.equal(roleOf(impostor, SELF), null, 'another program titled as the taskbar');
  assert.equal(roleOf({ ...impostor, kind: 'atmos' }, SELF), null, 'its pid too, not only the model\'s kind');
  assert.equal(roleOf(win('0xb1', { kind: 'panel', pid: SELF, title: 'Finance', panel: 'finance' }), SELF), null, 'a panel\'s window: an app\'s');
  assert.equal(roleOf(win('0xb2', { kind: 'atmos', pid: SELF, title: 'Sign in' }), SELF), null, 'a pop-up of Atmos\'s');
  assert.equal(roleOf(win('0xb3', { kind: 'atmos', pid: SELF, title: 'Atmos Taskbar evil' }), SELF), null);
  assert.equal(roleOf(win('0xb4', { kind: 'atmos', pid: SELF, title: 'Atmos Taskbar @DP-2' }), SELF), 'taskbar', 'another screen\'s, as it opens');
  assert.equal(roleOf(win('0xb5', { kind: 'atmos', pid: SELF, title: 'Atmos Flyout @DP-2' }), SELF), null, 'there\'s one of those');
  assert.equal(roleOf(null, SELF), null);
});

/** A window model that says its list as given, and a Hyprland that hears each eval (or refuses them). */
function stage({ refuse = false } = {}) {
  const listeners = new Set();
  const said = { evals: [], list: [], warned: [] };
  const model = { list: () => said.list, onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const hyprEval = async text => { said.evals.push(text); if (said.refuse) throw new Error('refused'); };
  said.refuse = refuse;
  said.set = list => { said.list = list; for (const fn of listeners) fn(list); };
  const own = createOwnWindows({ model, hyprEval, selfPid: SELF, warn: text => said.warned.push(text) });
  return { own, said };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('each of Atmos\'s own windows told once, by address with its role; one gone forgotten; another program\'s never', () => {
  const { said } = stage();
  said.set([desktop, impostor, taskbar]);
  assert.deepEqual(said.evals, [`${lua.registerAtmos('0xa1', 'desktop')}; ${lua.registerAtmos('0xa2', 'taskbar')}`]);
  said.set([taskbar, desktop, impostor]);
  assert.equal(said.evals.length, 1, 'only the focus moved: nothing said');
  said.set([desktop, impostor]);
  assert.equal(said.evals.at(-1), lua.forgetAtmos('0xa2'), 'the taskbar\'s window gone (a crash): forgotten, its address may be another window\'s next');
  said.set([desktop, impostor, { ...taskbar, address: '0xa9' }]);
  assert.equal(said.evals.at(-1), lua.registerAtmos('0xa9', 'taskbar'), 'its new window told');
  assert.ok(!said.evals.some(text => text.includes('0xe1')), 'the impostor is never named');
});

test('a config reload (Lua started afresh): every one told again', () => {
  const { own, said } = stage();
  said.set([desktop, taskbar]);
  own.reloaded();
  assert.equal(said.evals.length, 2);
  assert.equal(said.evals[1], said.evals[0]);
});

test('not heard (Hyprland refused it): all told again at the next change', async () => {
  const { said } = stage({ refuse: true });
  said.set([desktop, taskbar]);
  await settle();
  assert.equal(said.warned.length, 1);
  said.refuse = false;
  said.set([taskbar, desktop]);
  assert.equal(said.evals.length, 2);
  assert.match(said.evals[1], /'desktop'/);
  assert.match(said.evals[1], /'taskbar'/);
});
