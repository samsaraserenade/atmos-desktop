'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWindowModel } = require('./windows.cjs');

const SELF = 4242;
const client = (address, extra = {}) => ({
  address, mapped: true, hidden: false, at: [0, 0], size: [800, 600], workspace: { id: 1, name: '1' }, floating: true, pseudo: false,
  monitor: 0, class: 'foot', title: 'foot', initialClass: 'foot', initialTitle: 'foot', pid: 100, xwayland: false, pinned: false,
  fullscreen: 0, fullscreenClient: 0, grouped: [], tags: [], swallowing: '0x0', focusHistoryID: 1, ...extra,
});
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

function setup(clients) {
  const state = { clients, reads: 0 };
  const model = createWindowModel({ readClients: async () => { state.reads += 1; return state.clients; }, selfPid: SELF, resyncDelayMs: 1, warn: () => {} });
  return { model, state };
}

test('read from Hyprland: Atmos\'s windows by process, the rest native, most recently focused first', async () => {
  const { model } = setup([
    client('0xa', { focusHistoryID: 2, title: 'Steam', class: 'steam', workspace: { id: 2, name: '2' }, floating: false }),
    client('0xb', { focusHistoryID: 0, title: 'ATMOS', class: 'atmos', pid: SELF, fullscreen: 2 }),
    client('0xc', { focusHistoryID: 1 }),
    client('0xd', { mapped: false }), { address: "0x1'; os.exit()", pid: 1 }, null, 'nonsense',
  ]);
  await model.resync();
  const list = model.list();
  assert.deepEqual(list.map(window => window.address), ['0xb', '0xc', '0xa']);
  assert.equal(list[0].kind, 'atmos');
  assert.equal(list[0].active, true);
  assert.equal(list[0].fullscreen, 2);
  assert.equal(list[2].kind, 'native');
  assert.deepEqual(list[2].workspace, { id: 2, name: '2' });
  assert.equal(model.active(), '0xb');
  assert.equal(list[0].monitor, 0, 'its monitor kept (a pinned one left on none reads -1: shell-host.cjs monitorBack)');
});

test('asked while a read is going: answered by the next one, not the one that had begun', async () => {
  let reads = 0;
  const waiting = [];
  const model = createWindowModel({ readClients: () => { reads += 1; return new Promise(resolve => waiting.push(resolve)); }, selfPid: SELF, resyncDelayMs: 1, warn: () => {} });
  const first = model.resync(), second = model.resync(), third = model.resync();
  waiting.shift()([client('0xa')]);
  await first;
  await new Promise(setImmediate);
  assert.equal(reads, 2, 'the two asked meanwhile are one read');
  waiting.shift()([client('0xb')]);
  await Promise.all([second, third]);
  assert.deepEqual(model.list().map(window => window.address), ['0xb']);
});

test('focus and titles follow events at once; a closed window goes; anything else re-reads', async () => {
  const { model, state } = setup([client('0xa', { focusHistoryID: 0 }), client('0xb', { focusHistoryID: 1, title: 'old' })]);
  await model.resync();
  const seen = [];
  model.onChange(list => seen.push(list.map(window => window.address).join(',')));
  model.onEvent({ type: 'active', address: '0xb' });
  assert.deepEqual(model.list().map(window => window.address), ['0xb', '0xa']);
  assert.equal(model.active(), '0xb');
  model.onEvent({ type: 'title', address: '0xb', title: 'new' });
  assert.equal(model.list()[0].title, 'new');
  model.onEvent({ type: 'title', address: '0xb', title: 'new' }); // the same title again: nothing to tell
  model.onEvent({ type: 'close', address: '0xa' });
  assert.deepEqual(model.list().map(window => window.address), ['0xb']);
  assert.deepEqual(seen, ['0xb,0xa', '0xb,0xa', '0xb']);
  const reads = state.reads;
  state.clients = [client('0xb', { focusHistoryID: 0 }), client('0xc', { focusHistoryID: 1, class: 'steam' })];
  model.onEvent({ type: 'open', address: '0xc' });
  model.onEvent({ type: 'move', address: '0xc' });
  await settle();
  assert.equal(state.reads, reads + 1, 'a burst of events is one read');
  assert.deepEqual(model.list().map(window => window.class), ['foot', 'steam']);
});

test('titles from Hyprland\'s list are cleaned too', async () => {
  const { model } = setup([client('0xa', { title: 'x‮y\u0000' + 'z'.repeat(1000), focusHistoryID: 0 })]);
  await model.resync();
  assert.equal(model.list()[0].title.startsWith('xy'), true);
  assert.equal(model.list()[0].title.length, 512);
});

test('a failed read keeps what was known', async () => {
  const state = { fail: false };
  const model = createWindowModel({ readClients: async () => { if (state.fail) throw new Error('hyprctl gone'); return [client('0xa', { focusHistoryID: 0 })]; }, selfPid: SELF, resyncDelayMs: 1, warn: () => {} });
  await model.resync();
  state.fail = true;
  await model.resync();
  assert.deepEqual(model.list().map(window => window.address), ['0xa']);
});

test('a re-read takes the focused window from Hyprland (focus history 0)', async () => {
  const { model, state } = setup([client('0xa', { focusHistoryID: 0 }), client('0xb', { focusHistoryID: 1 })]);
  await model.resync();
  model.onEvent({ type: 'active', address: '0xb' });
  assert.equal(model.active(), '0xb');
  state.clients = [client('0xa', { focusHistoryID: 0 }), client('0xb', { focusHistoryID: 1 })]; // focus went back meanwhile
  await model.resync();
  assert.equal(model.active(), '0xa');
  assert.deepEqual(model.list().map(window => [window.address, window.active]), [['0xa', true], ['0xb', false]]);
});

test('Atmos\'s panel windows, by the title main gave them, are kind \'panel\'; another Atmos window isn\'t, nor an app\'s of that title', async () => {
  const titles = new Map([['Terminal', 'terminal']]);
  const state = { clients: [
    client('0xa', { focusHistoryID: 0, title: 'Terminal', class: 'atmos', pid: SELF }),
    client('0xb', { focusHistoryID: 1, title: 'ATMOS', class: 'atmos', pid: SELF }),
    client('0xc', { focusHistoryID: 2, title: 'Terminal', class: 'foot', pid: 100 }),
  ] };
  const model = createWindowModel({ readClients: async () => state.clients, selfPid: SELF, panelOf: title => titles.get(title) || null, resyncDelayMs: 1, warn: () => {} });
  await model.resync();
  assert.deepEqual(model.list().map(window => [window.address, window.kind, window.panel ?? null]), [['0xa', 'panel', 'terminal'], ['0xb', 'atmos', null], ['0xc', 'native', null]]);
  // Its title changed to one that isn't a panel's: one of Atmos's own again; and back.
  model.onEvent({ type: 'title', address: '0xa', title: 'Sign in' });
  assert.equal(model.list()[0].kind, 'atmos');
  model.onEvent({ type: 'title', address: '0xa', title: 'Terminal' });
  assert.deepEqual([model.list()[0].kind, model.list()[0].panel], ['panel', 'terminal']);
});

test('an app retitling many times a second is told at most every 200 ms: the first at once, the last at the end; anything else at once, with it', async () => {
  let clock = 1000;
  const timers = [];
  const state = { clients: [client('0xa', { focusHistoryID: 0 }), client('0xb', { focusHistoryID: 1, title: 'Terminal', class: 'atmos', pid: SELF })] };
  const model = createWindowModel({
    readClients: async () => state.clients, selfPid: SELF, warn: () => {}, now: () => clock,
    panelOf: title => (title === 'Terminal' ? 'terminal' : null),
    setTimer: (fn, ms) => { const timer = { fn, at: clock + ms }; timers.push(timer); return timer; },
    clearTimer: timer => { const i = timers.indexOf(timer); if (i >= 0) timers.splice(i, 1); },
  });
  await model.resync();
  const seen = [];
  model.onChange(list => seen.push(list.find(window => window.address === '0xa').title));
  for (let i = 1; i <= 30; i++) { clock += 5; model.onEvent({ type: 'title', address: '0xa', title: `progress ${i}%` }); }
  assert.deepEqual(seen, ['progress 1%'], 'the first at once, the rest waiting');
  assert.equal(timers.length, 1, 'one wait');
  clock = timers[0].at;
  timers.shift().fn();
  assert.deepEqual(seen, ['progress 1%', 'progress 30%'], 'the last at the end');
  // A title waiting goes with anything else told meanwhile (the focus moving), not again after.
  clock += 10;
  model.onEvent({ type: 'title', address: '0xa', title: 'done' });
  assert.equal(timers.length, 1);
  model.onEvent({ type: 'active', address: '0xb' });
  assert.deepEqual(seen.slice(-1), ['done']);
  assert.equal(timers.length, 0, 'nothing left to tell');
  // One of Atmos's own windows becoming a panel's or not is told at once.
  const before = seen.length;
  clock += 1;
  model.onEvent({ type: 'title', address: '0xb', title: 'Sign in' });
  assert.equal(seen.length, before + 1);
  assert.equal(model.list().find(window => window.address === '0xb').kind, 'atmos');
});
