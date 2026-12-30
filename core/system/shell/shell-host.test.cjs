'use strict';
// The shell host (shell-host.cjs): its windows made again on a monitor that came back (monitorBack).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createShellHost } = require('./shell-host.cjs');
const { lua } = require('../../js/core/hypr.cjs');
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

test('a screenshot\'s picture: in the corner above your windows, off the screen for a fullscreen one and once it\'s gone; pressed, the keyboard goes back', async () => {
  const { FakeWindow } = fakeBrowserWindow();
  const evals = [];
  const SNIP = { ...shellWindow('snip', '0xc', 0), at: [0, 5728], size: [3072, 1728] };
  let list = [], change = () => {}, active = '0xe';
  const app = { address: '0xe', kind: 'native', pid: 9, title: 'Notes', workspace: { id: 1, name: '1' }, fullscreen: 0 };
  const set = (address, fullscreen = 0) => { active = address; list = [{ ...app, fullscreen, active: address === '0xe' }, { ...SNIP, active: address === '0xc' }]; change(list); };
  const host = createShellHost({
    BrowserWindow: FakeWindow, roles: { assign() {} }, ROLE: { shell: 'shell' }, preload: '/dev/null',
    hyprEval: async text => { evals.push(text); }, readScreen: async () => ({ x: 0, y: 0, width: 3072, height: 1728 }),
    model: { list: () => list, onChange: fn => { change = fn; }, resync: async () => {}, active: () => active }, selfPid: 7, warn() {}, log() {}, setTimer: () => 0, clearTimer() {},
  });
  await host.start([]);
  host.openSnip();
  set('0xe');
  const last = () => { const text = evals.filter(item => item.includes("'0xc'") && item.includes('window.move')).at(-1), size = /resize\(\{ x = (\d+), y = (\d+)/.exec(text), at = /move\(\{ x = (-?\d+), y = (-?\d+)/.exec(text); return { x: +at[1], y: +at[2], width: +size[1], height: +size[2], text }; };
  const focuses = (text, address) => text.includes(lua.focusWindow(address));
  assert.equal(host.showShot({ width: 340, height: 200 }), true);
  let place = last();
  assert.deepEqual([place.x, place.y, place.width, place.height], [3072 - 358, 1728 - 54 - 14 - 200, 358, 200]);
  assert.ok(!focuses(place.text, '0xc'), 'not given the keyboard');
  set('0xe', 2);
  assert.ok(last().y > 1728, 'fullscreen: away');
  set('0xe', 0);
  assert.equal(last().y, 1728 - 268, 'and back');
  set('0xc'); // pressed
  assert.equal(host.hideShot(), true);
  assert.ok(last().y > 1728 && last().width === 3072 && focuses(last().text, '0xe'), 'gone, the size of the screen again, the keyboard back');
  assert.equal(host.hideShot(), false);
  host.showShot({ width: 340, height: 200 });
  set('0xc');
  host.hideShot();
  assert.equal(host.showSnip(), true, 'its viewer');
  assert.equal(last().y, 0);
  host.hideShot();
  assert.ok(last().y > 1728 && focuses(last().text, '0xe'), 'closed: Notes has the keyboard');
});

test('a minimised window comes back where it was, however it was minimised: on another screen, or a game to workspace 3', async () => {
  for (const [others, was, expected] of [[[{ id: 1 }], 2, 2], [[], 2, 1], [[], 3, 3], [[{ id: 1 }], 1, 1]]) {
    const window = { address: '0xb1', kind: 'native', class: 'foot', title: 'x', monitor: 0, at: [0, 0], size: [10, 10], workspace: { id: was, name: String(was) } };
    const evals = [];
    let changed = () => {};
    const host = createShellHost({
      BrowserWindow: class {}, roles: { assign() {} }, ROLE: { shell: 'shell' }, preload: '/dev/null', hyprEval: async text => { evals.push(text); },
      readScreen: async () => ({ id: 0, width: 1920, height: 1080, others }),
      model: { list: () => [window], active: () => null, onChange: fn => { changed = fn; }, resync: async () => {} }, selfPid: 7, warn() {}, log() {},
    });
    await host.relayout();
    changed([window]);
    window.workspace = { id: -98, name: 'special:atmos-minimised' }; // by its title bar or Super+Down: the shell isn't told
    changed([window]);
    assert.equal(host.taskbarClick('0xb1'), 'restore');
    assert.ok(evals.at(-1).startsWith(lua.toWorkspace('0xb1', expected, { follow: true })), `${was} with ${others.length} other: ${evals.at(-1)}`);
  }
});

test('another screen: a taskbar and a wallpaper of its own, placed there; the launcher and a flyout open where they were asked from; gone with it', async () => {
  const { FakeWindow, made } = fakeBrowserWindow();
  FakeWindow.prototype.setTitle = function (title) { this.title = title; };
  const evals = [], joins = [];
  let list = [], screen = { id: 0, width: 1920, height: 1080, others: [{ id: 1, name: 'DP-2', whole: { x: 1920, y: 0, width: 1280, height: 720 } }] };
  const host = createShellHost({
    BrowserWindow: FakeWindow, roles: { assign() {} }, ROLE: { shell: 'shell' }, preload: '/dev/null', hyprEval: async text => { evals.push(text); }, readScreen: async () => screen,
    model: { list: () => list, onChange() {}, resync: async () => {}, active: () => null }, selfPid: 7, warn() {}, log() {}, setTimer: () => 0, clearTimer() {},
    onBarJoin: (join, onTaskbar, on) => joins.push([!!join, onTaskbar, on]),
  });
  await host.start(['taskbar', 'bar', 'flyout']);
  const named = title => made.find(win => win.options.title === title);
  assert.ok(named('Atmos Taskbar @DP-2') && named('Atmos Wallpaper @DP-2'));
  const at = (address, title) => ({ address, kind: 'atmos', pid: 7, title, monitor: 0, workspace: { id: 1 }, pinned: true, at: [5, 5], size: [10, 10] });
  list = [at('0xa', 'Atmos Taskbar'), at('0xb', 'Atmos Command Bar'), at('0xc', 'Atmos Flyout'), at('0xd', 'Atmos Taskbar @DP-2'), at('0xe', 'Atmos Wallpaper @DP-2')];
  await host.relayout();
  const kept = address => evals.filter(text => text.includes(`'${address}'`) && text.includes('atmosShell.keep(')).at(-1)?.match(/atmosShell\.keep\(w, ([^)]*)\)/)[1];
  assert.equal(kept('0xa'), '0, 1026, 1920, 54');
  assert.equal(kept('0xd'), "1920, 666, 1280, 54, 'DP-2'");
  assert.equal(kept('0xe'), "1920, 0, 1280, 720, 'DP-2'");
  assert.equal(named('Atmos Taskbar @DP-2').title, 'Atmos Taskbar', 'titled as the main one from then on');
  // The shutdown animation: every screen's taskbar over all of its own, unblurred, and back.
  assert.deepEqual(host.layout(), [{ name: null, x: 0, y: 0, width: 1920, height: 1080 }, { name: 'DP-2', x: 1920, y: 0, width: 1280, height: 720 }]);
  host.taskbar({ fill: true });
  assert.equal(kept('0xa'), '0, 0, 1920, 1080');
  assert.equal(kept('0xd'), "1920, 0, 1280, 720, 'DP-2'");
  assert.ok(['0xa', '0xd'].every(address => evals.includes(lua.noBlurWindow(address))));
  host.taskbar({ fill: false });
  assert.equal(kept('0xd'), "1920, 666, 1280, 54, 'DP-2'");
  assert.ok(evals.includes(lua.blurWindow('0xd')));
  list = list.map(window => (window.address === '0xd' ? { ...window, title: 'Atmos Taskbar' } : window));
  const page = named('Atmos Taskbar @DP-2').webContents;
  assert.deepEqual(host.screens(), ['DP-2']);
  assert.deepEqual(host.taskbarAt(page, 640), { screen: 'DP-2', side: 'centre', own: true });
  assert.deepEqual(host.taskbarAt(page, 0), { screen: null, side: 'right', own: false }, 'its left end: the main one beside it');
  assert.deepEqual(host.taskbarAt(page, 1279), { screen: 'DP-2', side: 'right', own: true }, 'its right end: nothing beside it');
  assert.deepEqual(host.taskbarAt(named('Atmos Taskbar').webContents, 1919), { screen: 'DP-2', side: 'left', own: false });
  assert.deepEqual(host.taskbarAt(named('Atmos Taskbar').webContents, 3000), { screen: 'DP-2', side: 'right', own: false }, 'a pointer gone past the end');
  host.barOn('DP-2'); host.showBar();
  assert.match(kept('0xb'), /^1920, 240, 560, 480, 'DP-2'$/);
  assert.deepEqual(joins.at(-1), [true, true, 'DP-2']);
  host.hideBar(); host.showBar();
  assert.equal(kept('0xb'), '0, 600, 560, 480', 'the main one again');
  host.hideBar(); host.barOn('DP-9'); host.showBar();
  assert.equal(kept('0xb'), '0, 600, 560, 480', 'one that isn\'t there: the main one');
  assert.equal(host.screenOf({ address: '0x1', monitor: 1, workspace: { id: 2 } }), 'DP-2');
  assert.equal(host.screenOf({ address: '0x1', monitor: 0, workspace: { id: 1 } }), null);
  host.showFlyout({ anchor: 100, align: 'left', from: page });
  assert.match(kept('0xc'), /^2020, .*'DP-2'$/);
  list = [...list, { address: '0xf', kind: 'native', pid: 9, title: 'film', monitor: 1, workspace: { id: 2 }, fullscreen: 2, at: [1920, 0], size: [1280, 720] }];
  await host.relayout();
  assert.match(kept('0xd'), /^1920, 4720, /, 'away for something fullscreen there');
  screen = { ...screen, others: [] };
  await host.relayout();
  assert.ok(named('Atmos Taskbar @DP-2').destroyed && named('Atmos Wallpaper @DP-2').destroyed);
});
