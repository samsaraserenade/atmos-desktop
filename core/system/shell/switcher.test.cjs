'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { switcherEntries, shownEntries, createSwitcher } = require('./switcher.cjs');

const SELF = 100;
const win = (address, extra) => ({ address, kind: 'native', mapped: true, pid: 1, class: 'foot', title: address, workspace: { id: 1, name: '1' }, focusHistoryID: 9, ...extra });

test('Alt+Tab lists every window (a game\'s on its own workspace too) and the minimised ones, most recent first; Atmos as its panels, the one showing first', () => {
  const windows = [
    win('0xa1', { kind: 'atmos', pid: SELF, title: 'ATMOS', class: 'atmos', focusHistoryID: 1 }),
    win('0xa2', { kind: 'atmos', pid: SELF, title: 'Atmos Taskbar', class: 'atmos', focusHistoryID: 3 }),
    win('0xb2', { title: 'Steam', class: 'steam', focusHistoryID: 0, icon: 'data:image/png;base64,AA==' }),
    win('0xc3', { title: 'Game', workspace: { id: 3, name: '3' }, focusHistoryID: 2 }),
    win('0xd4', { title: 'Notes', workspace: { id: -98, name: 'special:atmos-minimised' }, focusHistoryID: 4 }),
    win('0xe5', { kind: 'atmos', pid: SELF, title: 'Sign in', class: 'atmos', focusHistoryID: 5 }),
  ];
  const panels = [{ id: 'plugin:finance', label: 'Finance', icon: '<svg></svg>', active: false }, { id: 'plugin:browser', label: 'Atmos Browser', icon: '', active: true }];
  const entries = switcherEntries({ windows, panels, selfPid: SELF });
  assert.deepEqual(entries.map(entry => entry.label), ['Steam', 'Atmos Browser', 'Finance', 'Game', 'Notes'], 'the shell\'s windows left out; Atmos\'s pop-up too');
  assert.equal(entries[4].minimised, true);
  assert.equal(entries[0].icon, 'data:image/png;base64,AA==');
  assert.deepEqual(switcherEntries({ windows, panels: [], selfPid: SELF }).map(entry => entry.label), ['Steam', 'Game', 'Notes'], 'no panels open in it: Atmos\'s desktop isn\'t listed (no "Atmos" entry)');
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
