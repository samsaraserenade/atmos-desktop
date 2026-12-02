'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { taskbarPlace, taskbarClick, checkMessage, TO_DESKTOP, TO_SHELL, SHELL_TITLES, MINIMISED, SNAP_ZONES, SNAP_LAYOUTS, snapRect, snapPreviewPlace, snapLayoutsPlace, PINNED_SURFACES } = require('./shell-windows.cjs');

const SCREEN = { width: 3072, height: 1728 }; // 3840×2160 at 125%

test('the taskbar: along the bottom; grown for a popover; its edge only while auto-hidden; away for fullscreen', () => {
  assert.deepEqual(taskbarPlace(SCREEN), { x: 0, y: 1674, width: 3072, height: 54 });
  assert.deepEqual(taskbarPlace(SCREEN, { grow: 360 }), { x: 0, y: 1314, width: 3072, height: 414 });
  assert.deepEqual(taskbarPlace(SCREEN, { fill: true }), { x: 0, y: 0, width: 3072, height: 1728 }, 'the shutdown animation: the whole screen');
  assert.deepEqual(taskbarPlace(SCREEN, { fill: true, autohide: true }), { x: 0, y: 0, width: 3072, height: 1728 });
  assert.ok(taskbarPlace(SCREEN, { fill: true, fullscreen: true }).y > 1728, 'a fullscreen window still wins');
  assert.deepEqual(taskbarPlace(SCREEN, { grow: 99999 }).height, 654, 'grows at most 600');
  assert.deepEqual(taskbarPlace(SCREEN, { autohide: true }), { x: 0, y: 1726, width: 3072, height: 54 }, 'the bottom 2 points left to bring it back');
  assert.deepEqual(taskbarPlace(SCREEN, { autohide: true, revealed: true }), { x: 0, y: 1674, width: 3072, height: 54 });
  assert.deepEqual(taskbarPlace(SCREEN, { autohide: true, grow: 300 }).y, 1374, 'a popover open: shown');
  assert.ok(taskbarPlace(SCREEN, { fullscreen: true }).y > 1728 + 1000, 'off the screen, never unmapped');
  assert.ok(taskbarPlace(SCREEN, { fullscreen: true, revealed: true, grow: 200 }).y > 1728, 'a fullscreen window wins');
});

test('a click on a native window\'s entry, as on Windows: focus, minimise when focused, put back when minimised', () => {
  const steam = { address: '0xb2', workspace: { id: 2, name: '2' } };
  assert.equal(taskbarClick(steam, { active: '0xa1' }), 'focus');
  assert.equal(taskbarClick(steam, { active: '0xb2' }), 'minimise');
  assert.equal(taskbarClick({ ...steam, workspace: { id: -98, name: MINIMISED } }, { active: '0xa1' }), 'restore');
  assert.equal(taskbarClick(null), null);
});

test('only the messages each side takes, each in its shape', () => {
  assert.deepEqual(checkMessage(TO_DESKTOP, 'panel-activate', { id: 'browser' }), { topic: 'panel-activate', payload: { id: 'browser' } });
  assert.deepEqual(checkMessage(TO_DESKTOP, 'command-bar'), { topic: 'command-bar', payload: null });
  assert.deepEqual(checkMessage(TO_DESKTOP, 'open-settings', { page: 'extensions' }).payload, { page: 'extensions' });
  for (const [topic, payload] of [
    ['panel-activate', { id: "x'><img src=x onerror=alert(1)>" }], ['panel-activate', {}], ['panel-activate', { id: 42 }],
    ['run-command', { name: 'shutdown' }], ['__proto__', {}], ['constructor', {}], [42, {}], ['panels', { list: [] }],
    ['open-settings', { page: '../x y' }],
  ]) assert.equal(checkMessage(TO_DESKTOP, topic, payload), null, `${topic} ${JSON.stringify(payload)}`);
  const list = [{ id: 'browser', label: 'Atmos Browser', icon: '<span class="atmos-extension-icon"></span>', active: true }];
  assert.deepEqual(checkMessage(TO_SHELL, 'panels', { list }).payload.list, list);
  assert.equal(checkMessage(TO_SHELL, 'panels', { list: Array.from({ length: 65 }, (_, i) => ({ id: `p${i}`, label: 'x', icon: '' })) }), null, 'at most 64');
  assert.equal(checkMessage(TO_SHELL, 'panels', { list: [{ id: 'x', label: 'x', icon: 'y'.repeat(9000) }] }), null, 'an icon too big');
  assert.equal(checkMessage(TO_SHELL, 'panel-activate', { id: 'x' }), null, 'a desktop topic isn\'t a shell one');
  assert.deepEqual(checkMessage(TO_SHELL, 'wallpaper-tone', { rgb: [59, 66, 78] }).payload.rgb, [59, 66, 78]);
  assert.equal(checkMessage(TO_SHELL, 'wallpaper-tone', { rgb: null }).payload.rgb, null, 'no wallpaper');
  for (const rgb of [[1, 2], [1, 2, 3, 4], [1, 2, 256], [-1, 2, 3], [1.5, 2, 3], ['1', '2', '3'], 'red', undefined]) assert.equal(checkMessage(TO_SHELL, 'wallpaper-tone', { rgb }), null, JSON.stringify(rgb));
  // A community extension's panel (Q22): marked by a boolean, nothing else.
  const marked = [{ ...list[0], id: 'wallet', label: 'Atmos Wallet', community: true }];
  assert.deepEqual(checkMessage(TO_SHELL, 'panels', { list: marked }).payload.list, marked);
  for (const community of ['true', 1, null, {}]) assert.equal(checkMessage(TO_SHELL, 'panels', { list: [{ ...marked[0], community }] }), null, JSON.stringify(community));
  assert.equal(checkMessage(TO_SHELL, 'settings-dot', { state: 'attention' }).payload.state, 'attention');
  assert.equal(checkMessage(TO_SHELL, 'settings-dot', { state: 'pwned' }), null);
  assert.equal(checkMessage(TO_SHELL, 'settings-dot', { state: 'attention', said: 'Extensions: Dice didn\'t load' }).payload.said, 'Extensions: Dice didn\'t load');
  assert.equal(checkMessage(TO_SHELL, 'settings-dot', { state: 'attention', said: 7 }), null);
  const look = { theme: 'atmos-light', scheme: 'light', tokens: { ink: '15,15,18', surface: '255,255,255', workspace: '228,229,233', panelTint: '250,250,252' }, font: "'JetBrains Mono', sans-serif", shellOpacity: 0.88, shellBlur: 30 };
  assert.deepEqual(checkMessage(TO_SHELL, 'appearance', look).payload, look);
  // What panels and apps show in their windows: solid unless a panel has its own (by its id, 64 at most).
  const withPanels = { ...look, panelOpacity: 0.67, panelOpacities: { 'audio-player': 0.5, terminal: 1 } };
  assert.deepEqual(checkMessage(TO_SHELL, 'appearance', withPanels).payload, withPanels);
  // Atmos's semantic colours, for apps in their own windows (Finance's candles): #rrggbb only.
  const withColours = { ...look, semantic: { positive: '#22c55e', negative: '#EF4444', neutral: '#9ca3af' } };
  assert.deepEqual(checkMessage(TO_SHELL, 'appearance', withColours).payload, withColours);
  for (const semantic of [{ positive: 'red' }, { positive: '#22c55e; x:url(y)' }, { positive: 'rgb(1,2,3)' }, { danger: '#ffffff' }, ['#ffffff'], 'x']) {
    assert.equal(checkMessage(TO_SHELL, 'appearance', { ...look, semantic }), null, JSON.stringify(semantic));
  }
  // Every window's corners (27 Oct): whole px, 0 to 24.
  for (const corners of [0, 10, 24]) assert.equal(checkMessage(TO_SHELL, 'appearance', { ...look, corners }).payload.corners, corners);
  for (const corners of [-1, 25, 1.5, '10', '10px; x:url(y)', null]) assert.equal(checkMessage(TO_SHELL, 'appearance', { ...look, corners }), null, JSON.stringify(corners));
  for (const bad of [{ ...look, scheme: 'sepia' }, { ...look, tokens: { ...look.tokens, ink: 'red; background:url(x)' } }, { ...look, font: 'x; } body { display:none' },
    { ...look, font: 'url(https://evil)' }, { ...look, shellOpacity: 2 }, { ...look, shellBlur: -1 }, { ...look, theme: '' },
    { ...look, panelOpacity: 1.5 }, { ...look, panelOpacity: '0.5' }, { ...look, panelOpacities: { 'bad id;': 0.5 } }, { ...look, panelOpacities: { terminal: -1 } },
    { ...look, panelOpacities: [0.5] }, { ...look, panelOpacities: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`p${i}`, 0.5])) }]) {
    assert.equal(checkMessage(TO_SHELL, 'appearance', bad), null, JSON.stringify(bad).slice(0, 80));
  }
  const cyclic = {}; cyclic.self = cyclic;
  assert.equal(checkMessage(TO_DESKTOP, 'command-bar', cyclic), null, 'not data');
});

test('each shell window has a title of its own, none Atmos\'s desktop window\'s', () => {
  const titles = Object.values(SHELL_TITLES);
  assert.equal(new Set(titles).size, titles.length);
  assert.ok(!titles.includes('ATMOS') && !titles.includes('Atmos'));
});

test('the launcher\'s window: standing on the taskbar at the screen\'s left edge; on the screen\'s edge with the taskbar away; hidden below', () => {
  const { barPlace } = require('./shell-windows.cjs');
  assert.deepEqual(barPlace(SCREEN, { shown: true }), { x: 0, y: 1728 - 54, width: 560, height: 54 }, 'the field alone, in the taskbar\'s row');
  assert.deepEqual(barPlace(SCREEN, { shown: true, height: 300 }), { x: 0, y: 1728 - 300, width: 560, height: 300 }, 'as tall as its list');
  assert.equal(barPlace(SCREEN, { shown: true, height: 9999 }).height, 480, 'at most 480');
  assert.ok(barPlace(SCREEN).y > 1728 + 1000, 'off the screen, never unmapped');
  assert.ok(barPlace({ width: 500, height: 400 }, { shown: true }).width <= 500, 'within a small screen');
});

test('the command bar\'s messages, each way, in their shapes', () => {
  const ok = (table, topic, payload) => checkMessage(table, topic, payload) !== null;
  assert.ok(ok(TO_DESKTOP, 'bar-input', { type: 'input', value: 'rev/the', caret: 7, rev: 3 }));
  assert.ok(ok(TO_DESKTOP, 'bar-input', { type: 'key', key: 'Enter', shift: true, rev: 3 }));
  assert.ok(ok(TO_DESKTOP, 'bar-input', { type: 'click', index: 2, alt: true }));
  assert.ok(ok(TO_DESKTOP, 'bar-input', { type: 'chip', id: 'mode', value: null }));
  assert.ok(ok(TO_DESKTOP, 'bar-input', { type: 'blur' }));
  for (const bad of [
    { type: 'input', value: 'x', caret: 5, rev: 0 }, { type: 'input', value: 'x'.repeat(2001), caret: 0, rev: 0 },
    { type: 'key', key: 'F5', rev: 0 }, { type: 'key', key: 'Enter', shift: 'yes', rev: 0 },
    { type: 'click', index: -1 }, { type: 'run', command: 'shutdown' }, { type: '__proto__' }, null, 'input',
  ]) assert.equal(checkMessage(TO_DESKTOP, 'bar-input', bad), null, JSON.stringify(bad));
  const state = { rows: [{ title: 'Theme', sub: 'Light', icon: null, glyph: 'theme', mark: '<svg></svg>', danger: false }], activeIndex: 0, status: null, busy: false, options: [], userOptions: {} };
  assert.ok(ok(TO_SHELL, 'bar', { type: 'list', state }));
  // A row or heading of a community extension's (Q22): marked by a boolean only.
  assert.ok(ok(TO_SHELL, 'bar', { type: 'list', state: { ...state, rows: [{ heading: 'Wallet', community: true }, { title: 'rev/pay', source: 'Wallet', community: true }] } }));
  assert.equal(checkMessage(TO_SHELL, 'bar', { type: 'list', state: { ...state, rows: [{ title: 'rev/pay', community: 'Community' }] } }), null);
  assert.ok(ok(TO_SHELL, 'bar', { type: 'open', value: 'rev/', caret: 4 }));
  assert.ok(ok(TO_SHELL, 'bar', { type: 'close', focus: 'back' }));
  for (const bad of [
    { type: 'list', state: { ...state, rows: [{ title: { toString: 1 } }] } }, { type: 'list', state: { ...state, activeIndex: 'x' } },
    { type: 'close', focus: 'elsewhere' }, { type: 'flash', text: 'x', ms: 60000 }, { type: 'eval' },
  ]) assert.equal(checkMessage(TO_SHELL, 'bar', bad), null, JSON.stringify(bad).slice(0, 80));
  const icons = { ...state, rows: Array.from({ length: 6 }, () => ({ title: 'App', icon: `data:image/png;base64,${'A'.repeat(200 * 1024)}` })) };
  assert.ok(ok(TO_SHELL, 'bar', { type: 'list', state: icons }), 'a list of apps with their icons (over 256 KB)');
  assert.equal(checkMessage(TO_SHELL, 'panels', { list: Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, label: 'x', icon: 'y'.repeat(8000) })) }), null, 'other topics keep their limit');
});

test('Alt+Tab\'s window: centred while shown, below the screen otherwise', () => {
  const { switcherPlace } = require('./shell-windows.cjs');
  assert.deepEqual(switcherPlace(SCREEN, { shown: true, width: 700, height: 160 }), { x: 1186, y: 784, width: 700, height: 160 }, 'the size of its row, centred');
  assert.deepEqual(switcherPlace(SCREEN, { shown: true, width: 99999, height: 99999 }), { x: 736, y: 414, width: 1600, height: 900 }, 'at most 1600×900');
  assert.ok(switcherPlace(SCREEN).y > 1728 + 1000);
  assert.ok(switcherPlace({ width: 800, height: 600 }, { shown: true }).width <= 736);
});

test('a flyout: above the taskbar, by its button\'s edge, within the screen, the size of what it draws', () => {
  const { flyoutPlace } = require('./shell-windows.cjs');
  assert.deepEqual(flyoutPlace(SCREEN, { shown: true, anchor: 3064, width: 260, height: 300 }), { x: 2804, y: 1728 - 54 - 8 - 300, width: 260, height: 300 }, 'right edge at the clock\'s');
  assert.deepEqual(flyoutPlace(SCREEN, { shown: true, anchor: 200, align: 'left', width: 300, height: 150 }).x, 200, 'left edge at an app\'s entry');
  assert.equal(flyoutPlace(SCREEN, { shown: true, anchor: 100, width: 400, height: 100 }).x, 8, 'never off the left');
  assert.equal(flyoutPlace(SCREEN, { shown: true, anchor: 3000, align: 'left', width: 400, height: 100 }).x, 3072 - 8 - 400, 'nor the right');
  assert.equal(flyoutPlace(SCREEN, { shown: true, anchor: 3064, width: 9999, height: 9999 }).width, 600);
  assert.ok(flyoutPlace(SCREEN, { anchor: 3064 }).y > 1728 + 1000);
  assert.equal(flyoutPlace(SCREEN, { shown: true, anchor: 3064, width: 260, height: 300, taskbarShown: false }).y, 1728 - 8 - 300);
});

test('a flyout asked for: only its kinds, a number for where, an app\'s windows as data', () => {
  const { checkFlyout } = require('./shell-windows.cjs');
  const windows = { title: 'Steam', windows: [{ address: '0xb2', label: 'Steam', icon: null, active: true, minimised: false }] };
  assert.deepEqual(checkFlyout({ kind: 'windows', anchor: 200, align: 'left', data: windows }).data, windows);
  for (const bad of [
    { kind: 'eval', anchor: 1 }, { kind: 'calendar', anchor: 1 }, { kind: 'volume', anchor: 'x' }, { kind: 'volume', anchor: 1, align: 'up' },
    { kind: 'windows', anchor: 1, data: { title: 'x', windows: [] } },
    { kind: 'windows', anchor: 1, data: { title: 'x', windows: [{ address: 'b2; os.exit()', label: 'x', icon: null }] } },
    { kind: 'windows', anchor: 1, data: { title: 'x', windows: [{ address: '0xb2', label: { evil: 1 }, icon: null }] } },
    { kind: 'app', anchor: 1, data: { key: '../x' } }, { kind: 'app', anchor: 1, data: null }, { kind: 'app', anchor: 1, data: { id: 'browser' } },
    { kind: 'app', anchor: 1, data: { key: 'window:0xb2' } }, { kind: 'app', anchor: 1, data: { key: 'class:Foot' } }, { kind: 'app', anchor: 1, data: { key: "class:x'); os.exit()" } },
    null, 'volume',
  ]) assert.equal(checkFlyout(bad), null, JSON.stringify(bad));
  // An app's menu: which app only, by its key (what it shows is the main process's own).
  assert.deepEqual(checkFlyout({ kind: 'app', anchor: 300, align: 'left', data: { key: 'panel:browser', label: '<img onerror>', closes: 'quit', pinned: true } }).data, { key: 'panel:browser' });
  assert.deepEqual(checkFlyout({ kind: 'app', anchor: 300, align: 'left', data: { key: 'class:org.mozilla.firefox' } }).data, { key: 'class:org.mozilla.firefox' });
});

test('snapping\'s zones: halves and quarters of the work area that meet exactly, "top" all of it; nothing else', () => {
  const area = { x: 290, y: 0, width: 2783, height: 1675 };
  assert.deepEqual(snapRect('top', area), area);
  const left = snapRect('left', area), right = snapRect('right', area);
  assert.equal(left.x + left.width, right.x);
  assert.equal(right.x + right.width, area.x + area.width);
  const top = snapRect('top-half', area), bottom = snapRect('bottom-half', area);
  assert.equal(top.y + top.height, bottom.y);
  assert.equal(bottom.y + bottom.height, area.y + area.height);
  assert.deepEqual(snapRect('bottom-right', area), { x: right.x, y: bottom.y, width: right.width, height: bottom.height });
  for (const bad of ['middle', '', null, 'toString', '__proto__']) assert.equal(snapRect(bad, area), null, String(bad));
});

test('the snap preview: a little inside its zone while shown, below the screen at its last size otherwise', () => {
  const area = { x: 0, y: 0, width: 3072, height: 1674 };
  assert.deepEqual(snapPreviewPlace(SCREEN, { zone: 'left', area }), { x: 8, y: 8, width: 1520, height: 1658 });
  const last = snapPreviewPlace(SCREEN, { zone: 'top-right', area });
  assert.deepEqual(snapPreviewPlace(SCREEN, { zone: null, area, last }), { x: last.x, y: SCREEN.height + 4000, width: last.width, height: last.height });
  assert.equal(snapPreviewPlace(SCREEN, { zone: 'nowhere', area }).y, SCREEN.height + 4000);
  assert.ok(!PINNED_SURFACES.includes('snap') && SHELL_TITLES.snap, 'its own window, the one shell window not pinned (drawn under the window dragged)');
});

test('the snap layouts: today\'s split layouts, each filling its little screen with zones snapping knows; the flyout below the button, on the screen', () => {
  assert.deepEqual(SNAP_LAYOUTS.map(layout => layout.id), ['columns', 'rows', 'right-stack', 'left-stack', 'quad']);
  for (const layout of SNAP_LAYOUTS) {
    const cells = new Set();
    for (const { zone, at: [column, row, columns, rows] } of layout.zones) {
      assert.ok(SNAP_ZONES.includes(zone), zone);
      for (let c = column; c < column + columns; c++) for (let r = row; r < row + rows; r++) { assert.ok(!cells.has(`${c},${r}`), `${layout.id} overlaps`); cells.add(`${c},${r}`); }
      // The zone's place on the grid is its part of the screen.
      const rect = snapRect(zone, { x: 0, y: 0, width: 2, height: 2 });
      assert.deepEqual([rect.x + 1, rect.y + 1, rect.width, rect.height], [column, row, columns, rows], `${layout.id} ${zone}`);
    }
    assert.equal(cells.size, 4, `${layout.id} fills its screen`);
  }
  assert.deepEqual(snapLayoutsPlace(SCREEN, { shown: true, anchor: { x: 1000, y: 120 }, width: 480, height: 80 }), { x: 760, y: 124, width: 480, height: 80 });
  assert.equal(snapLayoutsPlace(SCREEN, { shown: true, anchor: { x: 3060, y: 40 }, width: 480, height: 80 }).x, SCREEN.width - 8 - 480, 'kept on the screen');
  assert.equal(snapLayoutsPlace(SCREEN, { shown: true, anchor: { x: 1000, y: 1700 }, width: 480, height: 80 }).y, SCREEN.height - 8 - 80, 'no room below: above the screen\'s bottom');
  assert.equal(snapLayoutsPlace(SCREEN, { shown: false, anchor: { x: 1000, y: 120 } }).y, SCREEN.height + 4000);
});

test('the effects\' window (SDK 1.12): the work area, never behind the taskbar\'s or the sidebar\'s glass; pinned; away below the screen, at its size, under a fullscreen window', () => {
  const { effectsPlace, OFF_SCREEN } = require('./shell-windows.cjs');
  const area = { x: 290, y: 0, width: 2782, height: 1674 };
  assert.deepEqual(effectsPlace(SCREEN, { shown: true, area }), area, 'beside a sidebar on the left, above the taskbar');
  assert.deepEqual(effectsPlace(SCREEN, { shown: true }), { x: 0, y: 0, width: 3072, height: 1728 }, 'no work area known: the screen');
  assert.deepEqual(effectsPlace(SCREEN, { shown: true, fullscreen: true, area }), { ...area, y: 1728 + OFF_SCREEN });
  assert.deepEqual(effectsPlace(SCREEN, { area }), { ...area, y: 1728 + OFF_SCREEN });
  assert.equal(SHELL_TITLES.effects, 'Atmos Effects');
  assert.ok(PINNED_SURFACES.includes('effects'), 'pinned over the apps (hyprland.lua keeps it under the other pinned ones)');
});

test('the inspector\'s window (27 Oct): beside the point clicked, its size what it draws, kept on the screen; pinned; away below it', () => {
  const { inspectorPlace, OFF_SCREEN } = require('./shell-windows.cjs');
  assert.deepEqual(inspectorPlace(SCREEN, { shown: true, at: { x: 1000, y: 500 }, width: 320, height: 260 }), { x: 1014, y: 514, width: 320, height: 260 }, 'right of the pointer and below it');
  assert.equal(inspectorPlace(SCREEN, { shown: true, at: { x: 2900, y: 500 }, width: 320, height: 260 }).x, 2900 - 14 - 320, 'no room on the right: left of it');
  assert.equal(inspectorPlace(SCREEN, { shown: true, at: { x: 1000, y: 1700 }, width: 320, height: 260 }).y, 1728 - 54 - 8 - 260, 'clicked on the taskbar: above it, never over it');
  assert.equal(inspectorPlace(SCREEN, { shown: true, at: { x: 1000, y: 500 }, width: 320, height: 5000 }).height, 700, 'never taller than a flyout');
  assert.deepEqual(inspectorPlace(SCREEN, { at: { x: 1000, y: 500 }, width: 320, height: 260 }), { x: 0, y: 1728 + OFF_SCREEN, width: 320, height: 260 });
  assert.equal(SHELL_TITLES.inspector, 'Atmos Inspector');
  assert.ok(PINNED_SURFACES.includes('inspector'), 'on every workspace, over the apps');
});
