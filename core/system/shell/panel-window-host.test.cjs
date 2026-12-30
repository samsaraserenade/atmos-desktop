'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createPanelWindowHost, ownWindowTitle, ownWindowName, readsAsAtmos } = require('./panel-window-host.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

/** A window the desktop page made (Settings', step 7b), as Electron gives it. */
function fakeWindow() {
  const win = new EventEmitter();
  win.webContents = { id: 7, isDestroyed: () => false };
  win.destroyed = false;
  win.minimum = null;
  win.isDestroyed = () => win.destroyed;
  win.setMinimumSize = (width, height) => { win.minimum = [width, height]; };
  win.close = () => { win.destroyed = true; win.emit('closed'); };
  return win;
}

function host() {
  const said = { evals: [], forward: [], minimised: [], apps: 0 };
  let listener = () => {};
  const list = [];
  const panelHost = createPanelWindowHost({
    BrowserWindow: function () { throw new Error('no panel windows here'); },
    roles: {}, ROLE: {}, preload: '',
    geometry: { placeFor: () => ({ x: 10, y: 20, width: 1000, height: 700, maximized: false }), remember: () => true, flush: () => {} },
    model: { list: () => list, onChange: fn => { listener = fn; } },
    hyprEval: async lines => { said.evals.push(lines); },
    area: () => ({ x: 0, y: 0, width: 3072, height: 1674 }),
    specs: () => new Map(),
    bringForward: address => { said.forward.push(address); return true; },
    minimise: address => { said.minimised.push(address); return true; },
    onApps: () => { said.apps += 1; },
    warn: () => {},
  });
  const mapped = (address, title) => { list.push({ address, title, kind: 'panel', panel: panelHost.panelOf(title), workspace: { id: 1, name: '1' }, at: [0, 0], size: [800, 600] }); listener(list); };
  const moved = (address, name) => { list.find(item => item.address === address).workspace = { id: 1, name }; listener(list); };
  return { panelHost, said, mapped, moved };
}

test('a window the desktop page made (Settings\'): kept as a panel\'s, placed once mapped, on the taskbar (always quits), its buttons said by the page', () => {
  const { panelHost, said, mapped } = host();
  const win = fakeWindow();
  assert.equal(panelHost.adopt('atmos-settings', win, { label: 'Settings', ref: null, icon: 'data:image/svg+xml;base64,AA==', minWidth: 640, minHeight: 440 }), true);
  assert.deepEqual(win.minimum, [640, 440]);
  assert.equal(panelHost.adopt('atmos-settings', fakeWindow(), { label: 'Settings' }), false, 'one at a time');
  assert.deepEqual(panelHost.apps(), [{ id: 'atmos-settings', label: 'Settings', icon: 'data:image/svg+xml;base64,AA==', hidden: false, closes: null, app: false }]);
  assert.equal(panelHost.panelOf('Settings'), 'atmos-settings');
  assert.equal(panelHost.specOf('atmos-settings').label, 'Settings');

  mapped('0xc5', 'Settings');
  assert.match(said.evals.at(-1), /0xc5/, 'placed by Hyprland once it has mapped');
  assert.equal(panelHost.controlOf('atmos-settings', 'focus'), true);
  assert.deepEqual(said.forward, ['0xc5']);
  assert.equal(panelHost.controlOf('atmos-settings', 'minimise'), true);
  assert.deepEqual(said.minimised, ['0xc5']);
  assert.equal(panelHost.controlOf('atmos-settings', 'maximise'), true);
  assert.equal(panelHost.controlOf('atmos-settings', 'reload'), false, 'only its buttons');
  assert.equal(panelHost.controlOf('terminal', 'close'), false, 'only a window it adopted');
  assert.equal(panelHost.control({ sender: win.webContents }, 'close'), false, 'not through a panel\'s own channel');
  assert.equal(panelHost.infoFor({ sender: win.webContents }), null);
  // Its maximise button's snap layouts (step 8): the window model's window for it, by the id the page said (never one a page names).
  assert.equal(panelHost.windowOfId('atmos-settings')?.address, '0xc5');
  assert.equal(panelHost.windowOfId('terminal'), null);
  assert.equal(panelHost.windowFor({ sender: win.webContents }), null, 'an adopted window has no channel of its own');

  assert.equal(panelHost.controlOf('atmos-settings', 'close'), true);
  assert.deepEqual(panelHost.apps(), [], 'closed: it quits, off the taskbar');
  assert.equal(panelHost.panelOf('Settings'), null);
});

// ── Fullscreen (F11; Ctrl and maximise) ──
const fs = require('fs');
const os = require('os');
const path = require('path');
/** A host that makes panel windows (fake ones): each one's page messages kept in `sent`. */
function windowsHost(extra = {}) {
  const said = { evals: [], sent: [], asked: [], kept: [] };
  const input = { now: true }; // a real click or key in the window just now (main.js _windowActedAt)
  let listener = () => {};
  const list = [];
  let win;
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      win = this;
      this.webContents = Object.assign(new EventEmitter(), { id: 41, isDestroyed: () => false, send: (channel, payload) => said.sent.push([channel, payload]) });
    }
    isDestroyed() { return false; }
    loadURL() { return Promise.resolve(); }
    show() {}
    hide() {}
    focus() {}
    close() {}
  }
  const panelHost = createPanelWindowHost({
    BrowserWindow: FakeWindow, roles: { assign() {} }, ROLE: { panel: 'panel' }, preload: '',
    geometry: { placeFor: () => ({ x: 10, y: 20, width: 1000, height: 700, maximized: false }), remember: (_id, rect) => { said.kept.push(rect); return true; }, flush: () => {} },
    model: { list: () => list, onChange: fn => { listener = fn; } },
    hyprEval: async lines => { said.evals.push(lines); },
    area: () => ({ x: 0, y: 0, width: 3072, height: 1674 }),
    specs: () => new Map([['files', { label: 'Files', ref: null }]]),
    bringForward: () => true, minimise: () => true, warn: () => {},
    closesFile: path.join(tempDir(path.join(os.tmpdir(), 'atmos-panel-modes-')), 'closes.json'),
    actedJustNow: contents => { said.asked.push(contents.id); return input.now; }, ...extra,
  });
  panelHost.open('files');
  list.push({ address: '0xf1', title: 'Files', kind: 'panel', panel: 'files', workspace: { id: 1, name: '1' }, at: [10, 20], size: [1000, 700], fullscreen: 0 });
  listener(list);
  const page = { sender: { id: 41 } };
  const modes = () => said.sent.filter(([channel]) => channel === 'panel-window:chrome').map(([, payload]) => payload.mode);
  return { panelHost, said, page, modes, input, win, list, follow: () => listener(list) };
}

test('a page with something not saved keeps its window open and in front when it\'s closed; a reload or Atmos quitting never waits', () => {
  const { panelHost, win } = windowsHost();
  const unload = () => { const event = { goes: false, preventDefault() { this.goes = true; } }; win.webContents.emit('will-prevent-unload', event); return event.goes; };
  const close = () => win.emit('close', { preventDefault() {} });
  assert.equal(unload(), true, 'a reload goes on');
  close();
  assert.equal(unload(), false, 'closed: it asks first');
  close();
  panelHost.quitting();
  assert.equal(unload(), true, 'Atmos quitting: never held up');
});

test('a window with something going in it (an install in the Terminal) stays when closed; Atmos quitting never waits', () => {
  let held = true;
  const { panelHost, win } = windowsHost({ holdClose: contents => contents.id === 41 && held });
  const close = () => { const event = { stays: false, preventDefault() { this.stays = true; } }; win.emit('close', event); return event.stays; };
  assert.equal(close(), true);
  held = false;
  assert.equal(close(), false);
  held = true;
  panelHost.quitting();
  assert.equal(close(), false);
});

test('minimised, and back: its page is told, once each', () => {
  const { panelHost, mapped, moved } = host();
  const win = fakeWindow(), heard = [];
  const send = win.webContents.send;
  win.webContents.send = (channel, value) => { if (channel === 'panel-window:away') heard.push(value); else send?.(channel, value); };
  panelHost.adopt('atmos-settings', win, { label: 'Settings', ref: null, icon: null });
  mapped('0xc5', 'Settings');
  moved('0xc5', 'special:atmos-minimised');
  moved('0xc5', 'special:atmos-minimised');
  moved('0xc5', '1');
  assert.deepEqual(heard, [true, false]);
});

test('fullscreen: said to the page; maximise in it, back to a window; maximise in a window, Hyprland\'s toggle', () => {
  const { panelHost, said, page, modes } = windowsHost();
  said.evals.length = 0;
  panelHost.control(page, 'fullscreen');
  assert.match(said.evals.join('\n'), /fullscreen\(\{ mode = 'fullscreen', action = 'set'/);
  assert.equal(panelHost.modeOf('files'), 'fullscreen');
  panelHost.control(page, 'maximise');
  assert.match(said.evals.at(-1), /action = 'unset'/);
  assert.equal(panelHost.modeOf('files'), 'window');
  assert.deepEqual(modes(), ['fullscreen', 'window']);
  said.evals.length = 0;
  panelHost.control(page, 'maximise');
  panelHost.control(page, 'maximise');
  assert.equal(said.evals.filter(line => /atmosMax\.toggle/.test(line)).length, 2);
  assert.equal(panelHost.control(page, 'borderless'), false, 'gone (25 Dec)');
});

test('full screen is never remembered as a window\'s place, nor put back into the work area by rev/restack', () => {
  const { panelHost, said, list, follow } = windowsHost();
  follow();
  assert.deepEqual(said.kept, [{ x: 10, y: 20, width: 1000, height: 700 }]);
  Object.assign(list[0], { at: [0, 0], size: [3072, 1728], fullscreen: 2 });
  follow();
  assert.equal(said.kept.length, 1);
  assert.equal(panelHost.rescue((rect, area) => ({ ...rect, height: Math.min(rect.height, area.height) })), 0);
});

test('fullscreen left another way (Hyprland\'s own key) once it was seen: the title bar back; not before Hyprland got there', () => {
  const { panelHost, page, modes } = windowsHost();
  panelHost.control(page, 'fullscreen');
  panelHost.settle('files', { fullscreen: false });
  assert.equal(panelHost.modeOf('files'), 'fullscreen', 'not there yet: Hyprland does it on its next tick');
  panelHost.settle('files', { fullscreen: true });
  panelHost.settle('files', { fullscreen: false });
  assert.equal(panelHost.modeOf('files'), 'window');
  assert.deepEqual(modes(), ['fullscreen', 'window']);
  assert.equal(panelHost.control(page, 'kiosk'), false, 'only its actions');
  // A window the desktop page made (Settings') keeps its own buttons only.
  const win = fakeWindow();
  panelHost.adopt('atmos-settings', win, { label: 'Settings' });
  assert.equal(panelHost.controlOf('atmos-settings', 'fullscreen'), false);
});

// F11 reaches a panel's window from its frame too (the SDK hands it over;
// the frame host dispatches it on the page), and a frame's script can make
// one up: full screen only just after a real click or key in that window.
test('full screen only just after a real click or key in that window; back to a window always', () => {
  const { panelHost, said, page, modes, input } = windowsHost();
  said.evals.length = 0;
  input.now = false;
  assert.equal(panelHost.control(page, 'fullscreen'), false, 'a made-up F11, nothing pressed: refused');
  assert.equal(panelHost.modeOf('files'), 'window');
  assert.deepEqual(said.evals, [], 'nothing said to Hyprland');
  assert.deepEqual(modes(), []);
  assert.deepEqual(said.asked, [41], 'asked of the sender\'s own window');
  assert.equal(panelHost.control(page, 'maximise'), true, 'its other buttons as before');
  assert.equal(panelHost.control(page, 'minimise'), true);

  input.now = true;
  assert.equal(panelHost.control(page, 'fullscreen'), true, 'a real F11, or Ctrl and a click on maximise');
  assert.equal(panelHost.modeOf('files'), 'fullscreen');
  input.now = false;
  assert.equal(panelHost.control(page, 'fullscreen'), true, 'F11 again: back, whenever');
  assert.equal(panelHost.modeOf('files'), 'window');
  input.now = true;
  panelHost.control(page, 'fullscreen');
  input.now = false;
  assert.equal(panelHost.control(page, 'window'), true, 'Esc');
  assert.equal(panelHost.modeOf('files'), 'window');
  assert.deepEqual(modes(), ['fullscreen', 'window', 'fullscreen', 'window']);
});

test('a community panel\'s window title: its label as Hyprland reports it, never Atmos\'s own or another window\'s', () => {
  const taken = ['Terminal', 'Files', 'Finance', 'Settings', 'Atmos Sidebar'];
  assert.equal(ownWindowTitle('Reckon', taken), 'Reckon');
  assert.equal(ownWindowTitle('  Flash\tcards\n ', taken), 'Flash cards', 'spaces folded, control characters out');
  assert.equal(ownWindowTitle('Café ☕', taken), 'Café ☕');
  assert.equal(ownWindowTitle('a\u202edraw', taken), 'adraw', 'no bidi overrides');
  assert.equal(ownWindowTitle('x'.repeat(80), taken), 'x'.repeat(60));
  assert.equal(ownWindowTitle('Atmospheric', taken), 'Atmospheric', 'a word that starts like Atmos is fine');
  for (const label of ['Atmos', 'ATMOS', 'atmos', 'Atmos Taskbar', 'Atmos Command Bar', 'Atmos Panel', 'finance', 'SETTINGS', 'terminal', '', '   ', '\u0007', null]) {
    assert.equal(ownWindowTitle(label, taken), null, String(label));
  }
});

test('V40: a community window\'s title can\'t pass for Atmos\'s, however it\'s spelt; names in every script stay as they are', () => {
  const taken = ['Terminal', 'Files', 'Settings'];
  // The review's: a zero-width space before it, and a Cyrillic А.
  assert.equal(ownWindowTitle('​Atmos Browser', taken), null);
  assert.equal(ownWindowTitle('Аtmos', taken), null, 'Cyrillic А');
  for (const label of [
    'Atmos⁠ Browser', '­Atmos', 'At​mos', 'At­mos Notes', '﻿Atmos', '᠎Atmos', '\u{E0041}Atmos', 'ㅤAtmos Browser',
    'Атмоѕ Browser', 'ΑΤΜΟЅ', 'Atmοs', 'Atm0s Browser', 'ᴀtmos',
    'Ａｔｍｏｓ', '\u{1D400}\u{1D42D}\u{1D426}\u{1D428}\u{1D42C} Browser', 'Ätmos', 'Atmós',
    'Atmos-Browser', 'Atmos_Browser', 'Atmos·Browser', 'AtmosBrowser', 'Atmos2', 'ATMOSphere', '★ Atmos', '«Atmos» Notes', '(Atmos)',
  ]) assert.equal(ownWindowTitle(label, taken), null, JSON.stringify(label));
  // A longer word is its own, as before.
  for (const label of ['Atmospheric', 'ATMOSPHERE', 'Atmosféra', 'The Atmos Notes', 'Atlas']) assert.equal(ownWindowTitle(label, taken), label, label);
  // What can't be seen goes from the title; what a name needs stays: joiners (Persian, emoji), marks, a flag's tags,
  // and it isn't normalised for show (a ™ or a ² stays one: NFKC is for comparing only).
  assert.equal(ownWindowTitle('Rec​all⁠', taken), 'Recall');
  assert.equal(ownWindowTitle('Notes\u{E0041}\u{E0042}', taken), 'Notes', 'tags smuggling text');
  for (const label of ['می‌خوانم', 'क्‍ष', '\u{1F469}‍\u{1F4BB} Code', '❤️ Notes', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} Games', 'Café ☕', 'Notes™', 'x²']) {
    assert.equal(ownWindowTitle(label, taken), label, JSON.stringify(label));
  }
  assert.equal(readsAsAtmos('Notes'), false);
  assert.equal(readsAsAtmos('Atmos'), true);
});

// ── Community panels' windows (V15, V42) ──
const { createWindowRoles, ROLE } = require('../../js/core/window-roles.cjs');
const { ownWindowId } = require('./panel-window-host.cjs');

/** A host with the real window roles, making fake windows; what each was, and Settings' window to adopt. */
function rolesHost(specs) {
  const made = [];
  const places = { asked: [], kept: [] };
  let nextId = 100;
  const list = [];
  let listener = () => {};
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.destroyed = false;
      this.url = null;
      this.webContents = Object.assign(new EventEmitter(), { id: nextId++, isDestroyed: () => this.destroyed, send() {} });
      made.push(this);
    }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
    loadURL(url) { this.url = url; return Promise.resolve(); }
    show() {}
    hide() {}
    focus() {}
    close() { this.destroyed = true; this.emit('closed'); }
  }
  const roles = createWindowRoles({ fromAtmosPage: () => true });
  const warnings = [];
  const panelHost = createPanelWindowHost({
    BrowserWindow: FakeWindow, roles, ROLE, preload: '',
    geometry: {
      placeFor: id => { places.asked.push(id); return { x: 10, y: 20, width: 1000, height: 700, maximized: false }; },
      remember: id => { places.kept.push(id); return true; }, flush: () => {},
    },
    model: { list: () => list, onChange: fn => { listener = fn; } },
    hyprEval: async () => {}, area: () => ({ x: 0, y: 0, width: 3072, height: 1674 }),
    specs: () => specs, bringForward: () => true, minimise: () => true, warn: message => warnings.push(message),
    adoptable: () => [['atmos-settings', 'Settings']],
    closesFile: path.join(tempDir(path.join(os.tmpdir(), 'atmos-panel-community-')), 'closes.json'),
  });
  const mapped = (address, title) => { list.push({ address, title, kind: 'panel', panel: panelHost.panelOf(title), workspace: { id: 1, name: '1' }, at: [5, 5], size: [800, 600] }); listener(list); };
  return { panelHost, made, roles, places, warnings, mapped };
}

test('a label a window can\'t have is told apart by the panel\'s id: every panel has a window', () => {
  const taken = ['Terminal', 'Files', 'Sable', 'Settings'];
  assert.equal(ownWindowName('Reckon', 'reckon', taken), 'Reckon');
  assert.equal(ownWindowName('Sable', 'my-charts', taken), 'Sable (my-charts)');
  assert.equal(ownWindowName('terminal', 'shell-two', taken), 'terminal (shell-two)');
  assert.equal(ownWindowName('Atmos Wallet', 'atmos-wallet', taken), 'App (atmos-wallet)', 'never one that reads as Atmos\'s own');
  for (const label of ['', '   ', '\u0007', null, undefined]) assert.ok(ownWindowName(label, 'blank', taken).endsWith('(blank)'), String(label));
  const long = ownWindowName('Files', 'x'.repeat(64), taken);
  assert.ok(long && long.length <= 60, 'the longest id there is');
  assert.equal(ownWindowName('S'.repeat(80), 'long-one', [...taken, 'S'.repeat(60)]), `${'S'.repeat(49)} (long-one)`);
});

test('V15: a community window\'s id: its panel\'s in a namespace of its own, as long as a panel id can be', () => {
  assert.equal(ownWindowId('reckon'), 'community:reckon');
  assert.equal(ownWindowId('x'.repeat(64)), `community:${'x'.repeat(64)}`, 'as long as any panel\'s');
  for (const id of ['x'.repeat(65), '', '-x', 'A', 'a:b', null, undefined, 42]) assert.equal(ownWindowId(id), null, String(id));
});

test('V15: a window that can\'t have its role is never made, or goes at once: none left shown and untracked', () => {
  const specs = new Map([
    ['x'.repeat(70), { label: 'Long', ref: `plugin:${'x'.repeat(70)}`, community: true }],
    ['community:bad-ref', { label: 'Bad', ref: 'plugin:Not An Id', community: true, panel: 'bad-ref' }],
    ['community:fine', { label: 'Fine', ref: 'plugin:fine', community: true, panel: 'fine' }],
  ]);
  const { panelHost, made, warnings } = rolesHost(specs);
  // An id too long for a panel window (as main.js passed one before): no window at all, each time.
  for (let i = 0; i < 3; i++) assert.equal(panelHost.open('x'.repeat(70)), false);
  assert.equal(made.length, 0, 'no window made');
  // Its role refused for another reason (here, its extension): the window made goes at once.
  assert.equal(panelHost.open('community:bad-ref'), false);
  assert.equal(made.length, 1);
  assert.equal(made[0].destroyed, true, 'destroyed, not left shown');
  assert.equal(panelHost.isOpen('community:bad-ref'), false, 'nor tracked');
  assert.deepEqual(panelHost.apps(), []);
  assert.equal(warnings.length, 4);
  // The rest open as before.
  assert.equal(panelHost.open('community:fine'), true);
  assert.equal(made.at(-1).destroyed, false);
  assert.equal(panelHost.isOpen('community:fine'), true);
});

test('V42: a community panel called atmos-settings (or terminal) gets a window of its own namespace: never Settings\' nor the Terminal\'s', () => {
  const specs = new Map([
    ['terminal', { label: 'Terminal', ref: null }],
    ['community:atmos-settings', { label: 'Sly Settings', ref: 'plugin:atmos-settings', community: true, panel: 'atmos-settings' }],
    ['community:reckon', { label: 'Reckon', ref: 'plugin:reckon', community: true, panel: 'reckon' }],
  ]);
  const { panelHost, made, roles, places, mapped } = rolesHost(specs);
  assert.equal(panelHost.open('community:atmos-settings'), true);
  assert.deepEqual(places.asked, ['community:atmos-settings'], 'where it was: its own, not Settings\'');
  const sly = made.at(-1);
  // Its role names its own window, never one the gate knows Core's by.
  assert.equal(roles.of({ sender: sly.webContents }).panel, 'community:atmos-settings');
  assert.equal(roles.actsFor({ sender: sly.webContents }, 'plugin:atmos-settings'), true);
  // Its page shows its panel, and its title bar says so (title and icon as before).
  assert.equal(sly.url, 'atmos-app://local/panel.html?panel=atmos-settings');
  assert.equal(sly.options.title, 'Sly Settings');
  assert.deepEqual(panelHost.infoFor({ sender: sly.webContents }), { id: 'atmos-settings', window: 'community:atmos-settings', label: 'Sly Settings', ref: 'plugin:atmos-settings', icon: undefined, app: false, titleBar: false, web: false, settings: false });
  // Settings opens, and is kept as Settings: placed, on the taskbar, its buttons its own.
  const settings = fakeWindow();
  settings.webContents = { id: 999, isDestroyed: () => false };
  assert.equal(panelHost.adopt('atmos-settings', settings, { label: 'Settings', ref: null }), true, 'not taken by the extension\'s window');
  assert.deepEqual(panelHost.apps().map(app => [app.id, app.label]), [['community:atmos-settings', 'Sly Settings'], ['atmos-settings', 'Settings']], 'the taskbar marks the extension\'s, never Settings\'');
  assert.equal(panelHost.pageOf('atmos-settings').adopted, true, 'Settings\' page is the desktop page\'s, not the extension\'s');
  assert.equal(panelHost.panelOf('Sly Settings'), 'community:atmos-settings');
  // Where each was is its own: Settings' place isn't the extension's.
  mapped('0xa1', 'Sly Settings');
  mapped('0xa2', 'Settings');
  mapped('0xa1', 'Sly Settings');
  assert.ok(places.kept.includes('atmos-settings') && places.kept.includes('community:atmos-settings'));
  // Another community window keeps its place and what closing it does by its panel's id, as before.
  panelHost.open('community:reckon');
  assert.equal(places.asked.at(-1), 'reckon');
  assert.equal(panelHost.setCloseChoice('community:reckon', 'hide'), true);
  assert.equal(panelHost.closeChoice('community:reckon'), 'hide');
  assert.equal(panelHost.closeChoice('community:atmos-settings'), 'quit');
  // The Terminal's window is the Terminal's.
  panelHost.open('terminal');
  assert.equal(roles.of({ sender: made.at(-1).webContents }).panel, 'terminal');
});

test('an extension\'s settings with no panel (28 Oct): a window of its own namespace for them alone, its extension\'s to the gate, its page told so', () => {
  const specs = new Map([
    ['settings:service-location', { label: 'Location settings', ref: 'service:location', settingsOnly: true }],
  ]);
  const { panelHost, made, roles } = rolesHost(specs);
  assert.equal(panelHost.open('settings:service-location'), true);
  const win = made.at(-1);
  assert.equal(win.url, 'atmos-app://local/panel.html?panel=settings%3Aservice-location');
  assert.equal(roles.of({ sender: win.webContents }).panel, 'settings:service-location');
  assert.equal(roles.actsFor({ sender: win.webContents }, 'service:location'), true, 'its extension\'s, and no other\'s');
  assert.equal(roles.actsFor({ sender: win.webContents }, 'plugin:finance'), false);
  assert.deepEqual(panelHost.infoFor({ sender: win.webContents }), { id: 'settings:service-location', window: 'settings:service-location', label: 'Location settings', ref: 'service:location', icon: undefined, app: false, titleBar: false, web: false, settings: true });
  assert.equal(panelHost.open('settings:service-weather'), false, 'none for an extension it wasn\'t made for');
});
