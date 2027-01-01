'use strict';
/**
 * The taskbar in the main process: its order, its slots and a slot's small panel; what's playing is
 * now-playing-main.cjs, beside this. What each keeps and checks is in
 * taskbar-apps.cjs and taskbar-slots.cjs; the page that draws it
 * is core/pages/taskbar.js.
 *
 *   createTaskbarMain({ electron, page, roles, ROLE, shell, windows, ... })
 *     page, roles, ROLE   the gate every channel is registered through
 *     shell(), windows(), panelWindows(), shellMode(), extensionPreferences(),
 *     fontDefaults()      main.js's own, as they are now
 *   → { apps, panelFor, programName, nativeWindows, tellApps, slots, slotsChanged, openSlotPopup, closeSlotPopup, capture }
 */
const fs = require('fs');
const path = require('path');
const { atQuit } = require('../at-quit.cjs');
const { createTaskbarApps } = require('./taskbar-apps.cjs');
const { createTaskbarSlots, NOTICE } = require('./taskbar-slots.cjs');
const { refOf } = require('../../plugins/plugin-dependencies.cjs');
const { createNowPlayingMain } = require('./now-playing-main.cjs');

function createTaskbarMain({
  electron, page: _page, roles: _roles, ROLE, isAppUrl, frames, pickWindow: _PICK_WINDOW,
  shell: _shell, windows: _windows, panelWindows, shellMode: _shellMode, extensionPreferences: _pluginPreferences, fontDefaults: _fontDefaults,
  shellCache: _shellCache, toShell: _toShell, appCatalog: _appCatalog, panelWindowSpecs: _panelWindowSpecs, panelWindowRuns: _panelWindowRuns,
  framedEntries: _framedEntries, filesOf: _filesOf, panelIconOf: _panelIconOf, panelOf: _panelOf, askingPlugin: _askingPlugin,
  notifications: _notifications, slotTurned: _slotTurned,
}) {
  const { app, WebContentsView } = electron;
  const _nowPlaying = createNowPlayingMain({
    electron, page: _page, roles: _roles, ROLE, isAppUrl, shell: _shell, windows: _windows, panelWindows,
    panelWindowSpecs: _panelWindowSpecs, framedEntries: _framedEntries, askingPlugin: _askingPlugin,
    // A slot's own small panel asking for the player: it goes.
    closePopupOf: contents => { if (_slotPopup && contents === _slotPopup.view.webContents) _endSlotPopup(_slotPopup, 'none'); },
  });
  atQuit(app, () => _nowPlaying.stop()); // its watcher would outlive Atmos

  // ── The taskbar's order (taskbar-apps.cjs) ───────────────────────────────────
  // Yours, as on Windows: an app's icon dragged along the taskbar. The taskbar
  // sends keys only; what an app is called is the main process's own (its spec,
  // or the desktop file found for its windows' class).
  let _taskbarAppsStore = null;
  const _taskbarApps = () => (_taskbarAppsStore ??= createTaskbarApps({ file: path.join(app.getPath('userData'), 'taskbar.json') }));
  /** An Atmos app a key names, as a window of its own: its window id and spec, or null (Files' picker, Settings' never). */
  function _taskbarPanel(key) {
    const id = typeof key === 'string' && key.startsWith('panel:') ? key.slice(6) : null;
    const spec = id && id !== _PICK_WINDOW ? _panelWindowSpecs().get(id) : null;
    return spec && _panelWindowRuns(spec) ? { id, spec } : null;
  }
  /** What a program a key names is called, from one of its windows now, or null. */
  function _taskbarProgramName(key) {
    if (typeof key !== 'string' || !key.startsWith('class:') || !_windows()) return null;
    const window = _windows().list().find(item => item.kind === 'native' && typeof item.class === 'string' && item.class.toLowerCase() === key.slice(6));
    if (!window) return null;
    return _appCatalog().appFor(window.class, { pid: window.pid })?.name || window.class;
  }
  /** Another program's windows under a taskbar key (`class:<class>`), as listed. */
  const _taskbarNativeWindows = key => (typeof key === 'string' && key.startsWith('class:') && _windows()
    ? _windows().list().filter(item => item.kind === 'native' && typeof item.class === 'string' && item.class.toLowerCase() === key.slice(6))
    : []);
  function _tellTaskbarApps() {
    if (!_shellMode()) return;
    const payload = _taskbarApps().state();
    _shellCache.set('taskbar-apps', payload);
    _toShell('taskbar-apps', payload);
  }
  // ── The taskbar's slots (taskbar-slots.cjs) ──────────────────────────────────
  // Each a plugin's (Clock and Now Playing come with Atmos). The shell's taskbar window draws
  // them, or the desktop window where it has the taskbar itself.
  let _slotsStore = null;
  let _slotsSerial = 0; // the list last told, numbered
  let _slotsKnown = null; // the slots there are, till a plugin starts, stops or changes
  function _knownSlots() {
    return (_slotsKnown ??= _framedEntries().flatMap(entry => {
      const slot = frames.describeSlot(entry, _filesOf(entry));
      return slot ? [{ key: refOf(entry), label: slot.label, icon: _panelIconOf(entry, slot), opens: slot.click || !!slot.popup || !!_panelOf(entry), popup: !!slot.popup, click: slot.click, own: frames.isSlotOnly(entry, _filesOf(entry)), on: !_pluginPreferences()?.disabledIds('plugin').has(entry.id) }] : [];
    }));
  }
  const _taskbarSlots = () => (_slotsStore ??= createTaskbarSlots({
    file: path.join(app.getPath('userData'), 'taskbar-slots.json'),
    known: _knownSlots,
    screens: () => _shell()?.screens() ?? [],
    centred: () => { try { return /^taskbar-centre 1$/m.test(fs.readFileSync(path.join(app.getPath('userData'), 'display.conf'), 'utf8')); } catch { return false; } },
    tell: list => { _slotsSerial += 1; for (const contents of [...(_shell()?.taskbars() ?? []), ..._roles.contentsOf([ROLE.desktop])]) contents.send('shell:message', 'slots', { list, serial: _slotsSerial }); },
  }));
  function _slotsChanged() {
    _slotsKnown = null;
    _slotsStore?.refresh();
    if (!_framedEntries().some(_nowPlaying.may)) _nowPlaying.stop();
  }
  _page.handle('taskbar:slots', [ROLE.shell, ROLE.desktop], () => _taskbarSlots().drawn());
  _page.handle('taskbar:arrange-slots', [ROLE.shell, ROLE.desktop], (_event, keys, places) => _taskbarSlots().arrange(keys, places));
  // One dragged past the bar's end, to `x` of it: on that screen's taskbar from now, or back. Whether it's on another.
  _page.handle('taskbar:slot-over', [ROLE.shell], (event, key, x) => {
    const over = Number.isFinite(x) && _shell()?.taskbarAt(event.sender, x);
    // Still on its own, as it was.
    if (over && over.own && (_taskbarSlots().drawn().find(slot => slot.key === key)?.screen ?? null) === over.screen) return false;
    return !!over && _taskbarSlots().moveTo(key, over.screen, over.side) && !over.own;
  });
  // A click on one that takes it itself ("click" in contributes.taskbar): to its frames (plugin-frame-host.js).
  // A right click is always its own (atmos.taskbar.onRightClick).
  _page.handle('taskbar:slot-click', [ROLE.shell, ROLE.desktop], (_event, key, right) => {
    if (!_taskbarSlots().drawn().some(slot => slot.key === key && (slot.click || right === true) && slot.shows)) return false;
    if (key === NOTICE) return right !== true && _notifications().click();
    for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.background])) contents.send('taskbar:slot-clicked', key, right === true);
    return true;
  });
  _page.handle('taskbar:dismiss-notice', [ROLE.shell, ROLE.desktop], () => _notifications().dismissCurrent());
  // An app's shown or not (its page in Settings → Plugins).
  _page.handle('taskbar:slot-turn', [ROLE.desktop], (_event, key, on) => {
    const done = _taskbarSlots().turn(key, on === true);
    if (done) _slotTurned(key, on === true);
    return done;
  });
  // What a plugin's slot shows: from the page that hosts its frame, which knows whose it is (plugin-bridge.js).
  _page.handle('taskbar:slot-say', [ROLE.desktop, ROLE.background, ROLE.panel], (event, kind, id, value) => {
    const entry = _askingPlugin(event, kind, id);
    return entry ? _taskbarSlots().say(refOf(entry), value) : false;
  });

  // ── A picture of the screen ─────────────────────────────────────────────────
  // What a slot keeps out of screenshots and recordings (`whenCaptured`) is off the taskbar before one is taken, and
  // its small panel closed. The recorder's label is up for a third of a second first (atmos-record): time enough.
  let _taking = 0, _recorded = false;
  const _drawnBy = new Set(); // waiting for the taskbars: (serial, keys) => void
  _page.on('taskbar:slots-drawn', [ROLE.shell, ROLE.desktop], (_event, serial, keys) => { for (const note of [..._drawnBy]) note(serial, Array.isArray(keys) ? keys : []); });
  /** Swapped and drawn (or 400 ms gone: a taskbar that's off the screen draws nothing). */
  function _hideFromPicture() {
    if (!_slotsStore) return Promise.resolve();
    const popup = _slotPopup && _slotsStore.hides(_slotPopup.key) ? _slotPopup : null;
    if (popup) _endSlotPopup(popup, 'none');
    const was = _slotsStore.captured();
    const missing = new Set(_slotsStore.capture(true));
    if (!popup && (was || !missing.size)) return Promise.resolve();
    const serial = _slotsSerial;
    return new Promise(resolve => {
      const done = () => { clearTimeout(late); _drawnBy.delete(note); setTimeout(resolve, 50); }; // a frame or two, on the screen
      const note = (drawn, keys) => { if (drawn < serial) return; for (const key of keys) missing.delete(key); if (!missing.size) done(); };
      const late = setTimeout(done, 400);
      _drawnBy.add(note);
      if (was || !missing.size) done();
    });
  }
  const _pictureOver = () => { if (!_taking && !_recorded) _slotsStore?.capture(false); };
  const capture = {
    /** Before a screenshot; `end()` once the screen is taken. */
    begin() { _taking += 1; return _hideFromPicture(); },
    end() { _taking = Math.max(0, _taking - 1); _pictureOver(); },
    /** A recording starting or running, or over. */
    recording(running) { if (_recorded === running) return; _recorded = running; if (running) void _hideFromPicture(); else _pictureOver(); },
  };

  // ── A slot's small panel (SDK 1.27, "popup" in contributes.taskbar) ──────────
  // The plugin's own page over the shell's flyout window, which draws the
  // glass and has the place and the keyboard as any flyout's. The page is made
  // as it opens and goes as it closes (nothing kept while it's away), and
  // speaks for that plugin alone (role `panel`).
  let _slotPopup = null; // { key, view, win, width, height, shown, takenBack, blurred, late }
  function _closeSlotPopup() {
    const popup = _slotPopup;
    if (!popup) return;
    _slotPopup = null;
    clearTimeout(popup.late);
    try { popup.win.removeListener('blur', popup.blurred); popup.win.contentView.removeChildView(popup.view); } catch { /* the window went first */ }
    try { popup.view.webContents.close(); } catch { /* gone */ }
  }
  function _endSlotPopup(popup, focus) {
    if (_slotPopup !== popup) return;
    _toShell('flyout', { type: 'hide' }); // closes its page too
    _shell()?.hideFlyout(focus);
  }
  function _openSlotPopup({ data, anchor, align = 'right', from }) {
    const entry = _framedEntries().find(item => refOf(item) === data.key);
    const slot = entry && frames.describeSlot(entry, _filesOf(entry));
    const win = _shell()?.windowOf('flyout');
    if (!slot?.popup || !win) return false;
    _toShell('flyout', { type: 'empty' });
    const view = new WebContentsView({ webPreferences: {
      preload: path.join(__dirname, '..', '..', 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false,
      defaultFontFamily: _fontDefaults(),
    } });
    view.setBackgroundColor('#00000000');
    const popup = { key: data.key, view, win, width: slot.popup.width, height: 0, anchor, align, from, shown: 0, takenBack: false };
    _roles.assign(view.webContents, { role: ROLE.panel, extensions: [data.key], panel: `slot:${entry.id}` });
    // The keyboard gone to another window: closed, unless it's Hyprland settling as it opens (keyboard-grace.js).
    popup.blurred = () => {
      if (_slotPopup !== popup || !popup.shown) return;
      if (!popup.takenBack && Date.now() - popup.shown < 600) { popup.takenBack = true; _shell()?.refocusFlyout(); view.webContents.focus(); return; }
      _endSlotPopup(popup, 'none');
    };
    view.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); _endSlotPopup(popup, 'back'); }
    });
    view.webContents.on('render-process-gone', () => _endSlotPopup(popup, 'back'));
    // It never drew anything: away again.
    popup.late = setTimeout(() => { if (!popup.shown) { console.warn(`[slots] ${data.key}'s small panel drew nothing`); _endSlotPopup(popup, 'back'); } }, 8000);
    _slotPopup = popup;
    win.on('blur', popup.blurred);
    // Laid out at its width from the start, over the window but showing nothing yet.
    view.setBounds({ x: 1, y: 1, width: popup.width, height: 1 });
    win.contentView.addChildView(view);
    void view.webContents.loadURL(`atmos-app://local/slot.html?ext=${encodeURIComponent(data.key)}${_taskbarSlots().captured() ? '&captured=1' : ''}`).catch(() => {});
    return true;
  }
  _page.handle('slot-popup:size', [ROLE.panel], (event, height) => {
    const popup = _slotPopup;
    if (!popup || event.sender !== popup.view.webContents || !Number.isFinite(height) || height < 1) return false;
    popup.height = Math.min(660, Math.ceil(height));
    popup.view.setBounds({ x: 1, y: 1, width: popup.width, height: popup.height });
    _toShell('flyout', { type: 'show', kind: 'slot', data: { width: popup.width + 2, height: popup.height + 2 } });
    if (!popup.shown) {
      popup.shown = Date.now();
      clearTimeout(popup.late);
      _shell()?.flyoutSize({ width: popup.width + 2, height: popup.height + 2 });
      _shell()?.showFlyout({ anchor: popup.anchor, align: popup.align, from: popup.from });
      _focusSlotPopup(popup);
    }
    return true;
  });
  const _focusSlotPopup = popup => { try { popup.win.focus(); popup.view.webContents.focus(); } catch { /* gone */ } };

  return {
    apps: _taskbarApps, panelFor: _taskbarPanel, programName: _taskbarProgramName, nativeWindows: _taskbarNativeWindows, tellApps: _tellTaskbarApps,
    slots: _taskbarSlots, slotsChanged: _slotsChanged, openSlotPopup: _openSlotPopup, closeSlotPopup: _closeSlotPopup, capture,
  };
}

module.exports = { createTaskbarMain };
