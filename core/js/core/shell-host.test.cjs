'use strict';
// The shell host (shell-host.cjs): its windows made again on a monitor that came back (monitorBack).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createShellHost } = require('./shell-host.cjs');
const { SHELL_TITLES, DESKTOP_TITLE, TASKBAR_HEIGHT } = require('./shell-windows.cjs');

/** A BrowserWindow that remembers being destroyed and tells its 'closed' listeners. */
function fakeBrowserWindow() {
  const made = [];
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      this.listeners = {};
      this.minimum = [0, 0];
      this.maximum = [0, 0];
      this.webContents = { on() {}, send() {} };
      made.push(this);
    }
    on(name, fn) { (this.listeners[name] ||= []).push(fn); return this; }
    loadURL() { return Promise.resolve(); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; for (const fn of this.listeners.closed || []) fn(); }
    getMinimumSize() { return this.minimum; }
    getMaximumSize() { return this.maximum; }
    setMinimumSize(w, h) { this.minimum = [w, h]; }
    setMaximumSize(w, h) { this.maximum = [w, h]; }
  }
  return { FakeWindow, made };
}

function setup(list) {
  const { FakeWindow, made } = fakeBrowserWindow();
  const timers = [];
  const evals = [];
  let current = list;
  const model = { list: () => current, onChange() {}, resync: async () => {} };
  const host = createShellHost({
    BrowserWindow: FakeWindow, roles: { assign() {} }, ROLE: { shell: 'shell' }, preload: '/dev/null',
    hyprEval: async text => { evals.push(text); },
    readScreen: async () => ({ x: 0, y: 0, width: 3072, height: 1728 }),
    model, selfPid: 7, warn() {}, log() {},
    // Timers run when the test says (each one's callback kept, with its delay).
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer() {},
  });
  return { host, made, timers, evals, setList: next => { current = next; } };
}
const shellWindow = (surface, address, monitor) => ({ address, kind: 'atmos', pid: 7, title: SHELL_TITLES[surface], monitor, workspace: { id: 1, name: '1' }, pinned: true, at: [0, 0], size: [10, 10] });
async function runTimers(timers, ms) {
  for (let i = 0; i < 20; i += 1) {
    const due = timers.findIndex(timer => timer.ms === ms);
    if (due < 0) return;
    const [timer] = timers.splice(due, 1);
    await timer.fn();
  }
}

test('a monitor back: the shell\'s windows left on no monitor are made again, the others left be (25 Oct 2026: no clicks after a night with the monitor off)', async () => {
  const { host, made, timers, setList } = setup([]);
  await host.start(['taskbar', 'bar']);
  assert.equal(made.length, 2);
  const [taskbar, bar] = made;
  // Hyprland's list once the monitor is back: the taskbar on it, the command bar on none.
  setList([shellWindow('taskbar', '0xa', 1), shellWindow('bar', '0xb', -1), { ...shellWindow('bar', '0xc', -1), pid: 99 }]);
  const back = host.monitorBack();
  await runTimers(timers, 1500); // Hyprland settles
  assert.equal(await back, 1, 'the command bar alone');
  assert.equal(bar.destroyed, true, 'on no monitor: closed');
  assert.equal(taskbar.destroyed, false, 'on the monitor: left be');
  await runTimers(timers, 1000); // make's own: a window gone, another in a second
  assert.equal(made.length, 3, 'made again');
  assert.equal(made[2].options.title, SHELL_TITLES.bar);
});

test('a monitor back with every shell window on it: nothing closed', async () => {
  const { host, made, timers, setList } = setup([]);
  await host.start(['taskbar']);
  setList([shellWindow('taskbar', '0xa', 0)]);
  const back = host.monitorBack();
  await runTimers(timers, 1500);
  assert.equal(await back, 0);
  assert.equal(made[0].destroyed, false);
});

test('the inspector (27 Oct): shown beside the click with the keyboard, the keyboard held from the mouse meanwhile; away, the keyboard back where it was and let go', async () => {
  const { FakeWindow } = fakeBrowserWindow();
  const evals = [];
  let active = '0xf1';
  const inspector = shellWindow('inspector', '0xa9', 0);
  const list = [inspector, { address: '0xf1', kind: 'native', pid: 99, title: 'foot', class: 'foot', workspace: { id: 1, name: '1' }, at: [0, 0], size: [800, 600] }];
  const host = createShellHost({
    BrowserWindow: FakeWindow, roles: { assign() {} }, ROLE: { shell: 'shell' }, preload: '/dev/null',
    hyprEval: async text => { evals.push(text); },
    readScreen: async () => ({ x: 0, y: 0, width: 3072, height: 1728 }),
    model: { list: () => list, onChange() {}, resync: async () => {}, active: () => active }, selfPid: 7, warn() {}, log() {},
    setTimer: () => 0, clearTimer() {},
  });
  await host.start([]);
  host.adopt('inspector', new FakeWindow({}));
  evals.length = 0;
  assert.equal(host.showInspector({ at: { x: 1000, y: 500 }, width: 320, height: 260 }), true);
  const shown = evals.join('\n');
  assert.match(shown, /atmosShell\.barOpen\(true\)/, 'the keyboard doesn\'t follow the mouse while it\'s open');
  assert.match(shown, /0xa9/);
  assert.deepEqual(host.state().inspector, { shown: true, at: { x: 1000, y: 500 }, width: 320, height: 260, previous: '0xf1' });
  active = '0xa9';
  evals.length = 0;
  host.showInspector({ at: { x: 1200, y: 600 }, width: 320, height: 300 });
  assert.equal(host.state().inspector.previous, '0xf1', 'shown again (another thing clicked): still the window before it');
  evals.length = 0;
  assert.equal(host.hideInspector('back'), true);
  const hidden = evals.join('\n');
  assert.match(hidden, /atmosShell\.barOpen\(false\)/, 'let go');
  assert.match(hidden, /0xf1/, 'the keyboard back to foot');
  assert.equal(host.state().inspector.shown, false);
  evals.length = 0;
  assert.equal(host.hideInspector('back'), false, 'already away');
  assert.doesNotMatch(evals.join('\n'), /barOpen/, 'nothing let go twice');
});

// 5 Dec (2.0.7): a window's place changing raises no Hyprland event, so the window model's list keeps the shell's
// windows where they were when last read. Hyprland's truth here: where Atmos last placed each window.
function placingSetup({ autohide = false } = {}) {
  const { FakeWindow } = fakeBrowserWindow();
  const evals = [];
  let screen = { x: 0, y: 0, width: 3072, height: 1728 };
  const truth = new Map([['0xd', { at: [0, 0], size: [3072, 1728] }], ['0xa', { at: [0, 1728 - TASKBAR_HEIGHT], size: [3072, TASKBAR_HEIGHT] }]]);
  const read = () => [
    { address: '0xd', kind: 'atmos', pid: 7, title: DESKTOP_TITLE, fullscreen: 0, monitor: 0, workspace: { id: 1, name: '1' }, ...truth.get('0xd') },
    { ...shellWindow('taskbar', '0xa', 0), ...truth.get('0xa') },
  ];
  let list = read();
  const host = createShellHost({
    BrowserWindow: FakeWindow, roles: { assign() {} }, ROLE: { shell: 'shell' }, preload: '/dev/null',
    hyprEval: async text => {
      evals.push(text);
      const address = text.match(/c\.address == '(0x[0-9a-f]+)'/)?.[1];
      const size = text.match(/resize\(\{ x = (\d+), y = (\d+)/);
      const at = text.match(/move\(\{ x = (-?\d+), y = (-?\d+)/);
      if (address && size) truth.set(address, { ...truth.get(address), size: [+size[1], +size[2]] });
      if (address && at) truth.set(address, { ...truth.get(address), at: [+at[1], +at[2]] });
    },
    readScreen: async () => screen,
    // The list read afresh only when asked to: Atmos's own moves leave it as it was.
    model: { list: () => list, onChange() {}, resync: async () => { list = read(); }, active: () => null }, selfPid: 7, warn() {}, log() {},
    setTimer: () => 0, clearTimer() {},
  });
  if (autohide) host.setAutohide(true);
  return { host, evals, truth, setScreen: next => { screen = next; } };
}

test('the UI scale up then back down: the desktop window and the taskbar placed back at the first size (not left at the bigger scale\'s)', async () => {
  const { host, truth, setScreen } = placingSetup();
  await host.start([]);
  setScreen({ x: 0, y: 0, width: 2048, height: 1152 });
  await host.relayout();
  assert.deepEqual(truth.get('0xd'), { at: [0, 0], size: [2048, 1152] });
  assert.deepEqual(truth.get('0xa').at, [0, 1152 - TASKBAR_HEIGHT]);
  setScreen({ x: 0, y: 0, width: 3072, height: 1728 });
  await host.relayout();
  assert.deepEqual(truth.get('0xd'), { at: [0, 0], size: [3072, 1728] }, 'the desktop window the whole screen again');
  assert.deepEqual(truth.get('0xa'), { at: [0, 1728 - TASKBAR_HEIGHT], size: [3072, TASKBAR_HEIGHT] }, 'the taskbar at the bottom again');
});

test('auto-hide turned off while the taskbar is hidden (after a reveal and hide): the taskbar comes back', async () => {
  const { host, truth } = placingSetup();
  await host.start([]);
  await host.setAutohide(true);
  const hidden = truth.get('0xa').at[1];
  assert.ok(hidden > 1728 - TASKBAR_HEIGHT, 'hidden below the screen');
  host.taskbar({ revealed: true });
  assert.equal(truth.get('0xa').at[1], 1728 - TASKBAR_HEIGHT, 'revealed');
  host.taskbar({ revealed: false });
  assert.equal(truth.get('0xa').at[1], hidden, 'hidden again');
  await host.setAutohide(false);
  assert.equal(truth.get('0xa').at[1], 1728 - TASKBAR_HEIGHT, 'back for good');
});
