'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { switcherEntries, shownEntries, createSwitcher } = require('./switcher.cjs');

const SELF = 100;
const win = (address, extra) => ({ address, kind: 'native', mapped: true, pid: 1, class: 'foot', title: address, workspace: { id: 1, name: '1' }, focusHistoryID: 9, ...extra });

test('Alt+Tab lists this workspace\'s windows and the minimised ones, most recent first; Atmos as its panels, the one showing first', () => {
  const windows = [
    win('0xa1', { kind: 'atmos', pid: SELF, title: 'ATMOS', class: 'atmos', focusHistoryID: 1 }),
    win('0xa2', { kind: 'atmos', pid: SELF, title: 'Atmos Taskbar', class: 'atmos', focusHistoryID: 3 }),
    win('0xb2', { title: 'Steam', class: 'steam', focusHistoryID: 0, icon: 'data:image/png;base64,AA==' }),
    win('0xc3', { title: 'Viewer', workspace: { id: 2, name: '2' }, focusHistoryID: 2 }),
    win('0xd4', { title: 'Notes', workspace: { id: -98, name: 'special:atmos-minimised' }, focusHistoryID: 4 }),
    win('0xe5', { kind: 'atmos', pid: SELF, title: 'Sign in', class: 'atmos', focusHistoryID: 5 }),
  ];
  const panels = [{ id: 'plugin:finance', label: 'Finance', icon: '<svg></svg>', active: false }, { id: 'plugin:browser', label: 'Atmos Browser', icon: '', active: true }];
  const entries = switcherEntries({ windows, panels, selfPid: SELF });
  assert.deepEqual(entries.map(entry => entry.label), ['Steam', 'Atmos Browser', 'Finance', 'Notes'], 'workspace 2 and the shell\'s windows left out; Atmos\'s pop-up too');
  assert.equal(entries[3].minimised, true);
  assert.equal(entries[0].icon, 'data:image/png;base64,AA==');
  assert.deepEqual(switcherEntries({ windows, panels: [], selfPid: SELF }).map(entry => entry.label), ['Steam', 'Notes'], 'no panels open in it: Atmos\'s desktop isn\'t listed (no "Atmos" entry)');
  assert.deepEqual(switcherEntries({ windows: [], panels, selfPid: SELF }), []);
  // An Atmos app's own window: its icon is Atmos's monochrome one, drawn in the text colour (mono); a native app's as it is.
  const music = win('0xf6', { kind: 'panel', pid: SELF, title: 'Music', class: 'atmos', panel: 'audio-player', focusHistoryID: 0, icon: 'data:image/svg+xml;base64,AA==' });
  const shown = switcherEntries({ windows: [music, windows[2]], panels: [], selfPid: SELF });
  assert.deepEqual(shown.map(entry => [entry.label, entry.mono]), [['Music', true], ['Steam', false]]);
  // Sent to the switcher's window with the flag (12 Oct: dropped there, Music's icon was drawn black on a dark theme); no address.
  assert.deepEqual(shownEntries(shown).map(entry => [entry.label, entry.mono, 'address' in entry]), [['Music', true, false], ['Steam', false, false]]);
});

test('one hold: the first Tab is the one before; Tab on, Shift+Tab back, round the ends; Alt up chooses', () => {
  const shown = []; const chosen = []; let hidden = 0;
  const switcher = createSwitcher({
    list: () => ['now', 'before', 'earlier'],
    show: state => shown.push(state.index), hide: () => { hidden += 1; }, choose: entry => chosen.push(entry),
    setTimer: () => null, clearTimer: () => {},
  });
  assert.equal(switcher.next(), 'before');
  assert.equal(switcher.next(), 'earlier');
  assert.equal(switcher.next(), 'now', 'round the end');
  assert.equal(switcher.previous(), 'earlier', 'and back');
  assert.equal(switcher.commit(), 'earlier');
  assert.deepEqual(chosen, ['earlier']);
  assert.equal(hidden, 1);
  assert.equal(switcher.commit(), null, 'Alt up again with nothing open: nothing');
  assert.equal(switcher.previous(), 'earlier', 'Shift+Tab first: from the end');
  switcher.cancel();
  assert.equal(switcher.state(), null);
  assert.deepEqual(chosen, ['earlier'], 'let go: nothing chosen');
  assert.deepEqual(shown, [1, 2, 0, 2, 2]);
});

test('a click chooses that one; a single window is shown and chosen; nothing to list, nothing shown; a hold left open lets go', () => {
  const chosen = []; let timer = null;
  const make = list => createSwitcher({ list: () => list, show() {}, hide() {}, choose: entry => chosen.push(entry), setTimer: fn => { timer = fn; return 1; }, clearTimer() {} });
  const switcher = make(['a', 'b', 'c']);
  switcher.next();
  assert.equal(switcher.pick(2), 'c');
  assert.equal(switcher.pick(0), null, 'closed');
  const one = make(['only']);
  assert.equal(one.next(), 'only');
  assert.equal(make([]).next(), null);
  const left = make(['a', 'b']);
  left.next();
  timer();
  assert.equal(left.state(), null, 'Alt\'s release missed: closed by itself, nothing chosen');
  assert.deepEqual(chosen, ['c']);
});

test('opened to stay (a mouse button): no idle end; the arrows keep it so; the same again or Esc gives the keyboard back; Alt+Tab over it holds it', () => {
  const shown = [], hidden = [], chosen = []; let timers = 0;
  const switcher = createSwitcher({
    list: () => ['now', 'before', 'earlier'], show: state => shown.push([state.index, state.stays]), hide: how => hidden.push(how.giveBack), choose: entry => chosen.push(entry),
    setTimer: () => { timers += 1; return null; }, clearTimer() {},
  });
  assert.equal(switcher.open(), 'before');
  assert.equal(switcher.move(1), 'earlier');
  assert.equal(switcher.move(-1), 'before');
  assert.equal(timers, 0, 'it waits');
  assert.equal(switcher.open(), null, 'the same again: let go');
  assert.equal(switcher.state(), null);
  switcher.open(); switcher.cancel();
  switcher.open(); switcher.pick(2);
  assert.deepEqual(chosen, ['earlier']);
  assert.deepEqual(hidden, [true, true, false], 'chosen: its window takes the keyboard');
  switcher.open();
  assert.equal(switcher.next(), 'earlier', 'Alt+Tab moves on in it');
  assert.equal(timers, 1, 'held from then on');
  assert.deepEqual(shown.at(-1), [2, false]);
  assert.equal(switcher.commit(), 'earlier');
  assert.equal(switcher.move(1), null, 'closed: an arrow opens nothing');
  switcher.next(); switcher.cancel();
  assert.deepEqual(hidden, [true, true, false, false, false], 'never had the keyboard: none to give back');
});

test('Alt+Tab lists every window on every workspace, saying where', () => {
  const windows = [
    win('0xb2', { title: 'Steam', focusHistoryID: 0 }),
    win('0xc3', { title: 'Viewer', workspace: { id: 2, name: '2' }, focusHistoryID: 1 }),
    win('0xa1', { kind: 'atmos', pid: SELF, title: 'ATMOS', class: 'atmos', focusHistoryID: 2 }),
  ];
  const entries = switcherEntries({ windows, panels: [{ id: 'plugin:finance', label: 'Finance', active: true }], selfPid: SELF, everywhere: true });
  assert.deepEqual(entries.map(entry => [entry.label, entry.workspace]), [['Steam', undefined], ['Viewer', 2], ['Finance', undefined]]);
});

test('the workspaces (Super+Tab): 1 and 2 always, any other with a window, each window where it is on the screen, the newest on top', () => {
  const { workspaceEntries, shownWorkspaces } = require('./switcher.cjs');
  const screen = { x: 0, y: 0, width: 2000, height: 1000 };
  const windows = [
    win('0xa1', { kind: 'atmos', pid: SELF, title: 'ATMOS', class: 'atmos', stableId: 'a1', focusHistoryID: 9 }),
    win('0xb2', { title: 'Editor', stableId: 'b2', at: [100, 100], size: [1000, 500], focusHistoryID: 0 }),
    win('0xc3', { title: 'Terminal', stableId: 'c3', at: [500, 200], size: [500, 500], focusHistoryID: 2 }),
    win('0xd4', { title: 'Game', workspace: { id: 3, name: '3' }, at: [0, 0], size: [2000, 1000], focusHistoryID: 3 }),
    win('0xe5', { title: 'Away', at: [-3000, 0], size: [500, 500], focusHistoryID: 4 }),
    win('0xf6', { title: 'Half off', stableId: 'f6', at: [-250, 0], size: [500, 500], focusHistoryID: 5 }),
    win('0x07', { title: 'Put away', workspace: { id: -99, name: 'special:atmos-minimised' }, at: [0, 0], size: [10, 10], focusHistoryID: 1 }),
  ];
  const spaces = workspaceEntries({ windows, selfPid: SELF, current: 1, screen });
  assert.deepEqual(spaces.entries.map(entry => [entry.id, entry.label, entry.current, entry.desktop]), [[1, 'Workspace 1', true, true], [2, 'Workspace 2', false, true], [3, 'Games', false, false]], 'the desktop under each but the games\'');
  assert.deepEqual(spaces.entries[0].windows.map(window => window.label), ['Half off', 'Terminal', 'Editor'], 'bottom first; one wholly off the screen left out; minimised not here');
  assert.deepEqual(spaces.entries[0].windows.at(-1), { stableId: 'b2', label: 'Editor', icon: null, mono: false, x: 0.05, y: 0.1, w: 0.5, h: 0.5 });
  assert.equal(spaces.entries[0].windows[0].x, -0.125, 'partly off: cut where it\'s drawn');
  assert.deepEqual(spaces.entries[1].windows, [], 'empty, but shown');
  assert.equal(spaces.backdrop, 'a1', 'the desktop behind each');
  const { shown, shots, backdrop } = shownWorkspaces(spaces);
  assert.deepEqual(shots, ['a1', 'f6', 'c3', 'b2'], 'by number, the desktop first');
  assert.equal(backdrop, 0);
  assert.deepEqual(shown[0].windows.map(window => window.shot), [1, 2, 3]);
  assert.equal(shown[2].windows[0].shot, undefined, 'no stableId: its icon');
  assert.ok(!JSON.stringify(shown).includes('a1'), 'no stableId sent to the page');
  // 6 Dec: a window dragged onto another workspace, by the number it was sent with.
  const { refs } = shownWorkspaces(spaces);
  assert.deepEqual(refs, ['f6', 'c3', 'b2'], 'each window that can be named, in order; never the desktop');
  assert.deepEqual(shown[0].windows.map(window => window.ref), [0, 1, 2]);
  assert.equal(shown[2].windows[0].ref, undefined, 'no stableId: not to be dragged');
  assert.deepEqual(workspaceEntries({ windows: [], selfPid: SELF, current: 5, screen }).entries.map(entry => entry.id), [1, 2, 5], 'the one you\'re on, empty or not');
});

test('the workspaces open on the one you\'re on, and stay until one is picked or they\'re let go', () => {
  const { createWorkspaceView } = require('./switcher.cjs');
  const events = [];
  const list = [{ id: 1 }, { id: 2, current: true }];
  const view = createWorkspaceView({ list: () => list, show: state => events.push(['show', state.index]), hide: how => events.push(['hide', how.chosen]), choose: entry => events.push(['choose', entry.id]) });
  view.toggle();
  assert.equal(view.isOpen(), true);
  assert.equal(view.pick(0).id, 1);
  assert.equal(view.isOpen(), false);
  view.toggle();
  view.toggle();
  view.toggle();
  view.cancel();
  assert.equal(view.pick(0), null, 'closed');
  assert.deepEqual(events, [['show', 1], ['hide', true], ['choose', 1], ['show', 1], ['hide', false], ['show', 1], ['hide', false]]);
  assert.equal(createWorkspaceView({ list: () => [], show() {}, hide() {}, choose() {} }).toggle(), null, 'nothing to show: not opened');
  view.toggle();
  assert.equal(view.at(1).id, 2, 'open: the workspace at a place');
  assert.equal(view.at(2), null);
  assert.equal(view.at('1'), null);
  view.cancel();
  assert.equal(view.at(0), null, 'closed: none');
});

test('the workspaces held (Super, as Alt over Alt+Tab): Tab a step on, Shift+Tab back, Super up chooses, each a key to their page', () => {
  const { WORKSPACE_HOLD_KEYS } = require('./switcher.cjs');
  assert.deepEqual(WORKSPACE_HOLD_KEYS, { 'workspaces-next': 'Tab', 'workspaces-previous': 'Shift+Tab', 'workspaces-commit': 'Enter' });
  // The words hyprland.lua says are the ones taken here.
  const lua = require('fs').readFileSync(require('path').join(__dirname, '..', '..', '..', 'linux', 'hyprland.lua'), 'utf8');
  // ...and Atmos's control channel lets them through (session-control.cjs; atmos-control's list is checked against it).
  const { CONTROL_COMMANDS } = require('./session-control.cjs');
  for (const word of Object.keys(WORKSPACE_HOLD_KEYS)) assert.ok(lua.includes(`"${word}"`) && CONTROL_COMMANDS.includes(word), word);
});

test('Q22: a community extension\'s tile is marked (its panel, or its panel\'s window); a native window never, whatever it says', () => {
  const windows = [
    win('0xa1', { kind: 'atmos', pid: SELF, title: 'ATMOS', class: 'atmos', focusHistoryID: 0 }),
    win('0xb2', { kind: 'panel', pid: SELF, title: 'Wallet', class: 'atmos', panel: 'community:wallet', community: true, focusHistoryID: 1 }),
    win('0xc3', { kind: 'panel', pid: SELF, title: 'Finance', class: 'atmos', panel: 'finance', focusHistoryID: 2 }),
    win('0xd4', { title: 'Settings', community: true, focusHistoryID: 3 }),
  ];
  const panels = [{ id: 'atmos-wallet', label: 'Atmos Wallet', icon: '', active: true, community: true }, { id: 'browser', label: 'Atmos Browser', icon: '', active: false }];
  const entries = switcherEntries({ windows, panels, selfPid: SELF });
  assert.deepEqual(entries.map(entry => [entry.label, entry.community]), [['Atmos Wallet', true], ['Atmos Browser', false], ['Wallet', true], ['Finance', false], ['Settings', false]]);
  assert.deepEqual(shownEntries(entries).map(entry => entry.community), [true, false, true, false, false], 'sent to the switcher\'s window with it');
  assert.deepEqual(shownEntries([{ kind: 'window', label: 'x', community: 'yes' }]).map(entry => entry.community), [false], 'only true');
});

test('a tile closed (middle click): out of the list, the same one lit (the next if it was that one), open still; the last lets go', () => {
  const dropped = []; let hidden = 0;
  const list = ['now', 'before', 'earlier', 'oldest'];
  const switcher = createSwitcher({
    list: () => list, show() {}, hide: () => { hidden += 1; }, choose() {}, drop: state => dropped.push([state.at, state.index, state.entries.join()]),
    setTimer: () => null, clearTimer: () => {},
  });
  assert.equal(switcher.remove(0), null, 'nothing open: nothing');
  switcher.next(); switcher.next(); // 'earlier' lit
  assert.equal(switcher.remove(0), 'now', 'one before the lit one');
  assert.deepEqual(dropped.at(-1), [0, 1, 'before,earlier,oldest'], '…the lit one moves along with it');
  assert.equal(switcher.remove(1), 'earlier', 'the lit one');
  assert.deepEqual(dropped.at(-1), [1, 1, 'before,oldest'], '…the next lit in its place');
  assert.equal(switcher.remove(1), 'oldest', 'the lit one, last in the row');
  assert.deepEqual(dropped.at(-1), [1, 0, 'before'], '…the one before it lit');
  assert.equal(switcher.remove(5), null, 'not there: nothing');
  assert.deepEqual(list, ['now', 'before', 'earlier', 'oldest'], 'the list it was given is left alone');
  assert.equal(switcher.commit(), 'before', 'Alt up chooses what\'s left');
  switcher.next();
  switcher.remove(0); switcher.remove(0); switcher.remove(0);
  assert.equal(switcher.remove(0), 'oldest', 'the last');
  assert.equal(switcher.state(), null, '…and it lets go');
  assert.equal(hidden, 2);
  assert.equal(switcher.commit(), null, 'Alt up after: nothing chosen');
});
