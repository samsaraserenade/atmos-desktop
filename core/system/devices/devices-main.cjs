'use strict';
/**
 * The computer's devices in the main process (moved out of main.js 25 Dec
 * 2026, as it was): the screen's scale, the pointer, the keyboard's layout,
 * the mouse, the sound, and Settings → System's Wi-Fi, Bluetooth, power,
 * brightness, microphones and speakers. Each is read and set through the
 * system's own service (the files beside this); what's kept for the next
 * login is in display.conf (core/js/core/display-scale.cjs).
 *
 *   createDevicesMain({ electron, page, ROLE, runProgram, hyprMonitors, runInTerminal, onScale })
 *     page, ROLE   the gate every channel is registered through
 *     onScale()    the screen's scale changed
 *   → { display, answer }   display(): the screen's scale and display.conf;
 *                           answer(call): call's result as { ok, ... } or { ok: false, error }
 */
const fs = require('fs');
const path = require('path');
const { HYPRCTL } = require('../../js/core/hypr.cjs');
const { createDisplayScale } = require('../../js/core/display-scale.cjs');
const { createCursorTheme } = require('./cursor-theme.cjs');
const { createKeyboardLayout } = require('./keyboard-layout.cjs');
const { createMouseSettings } = require('./mouse-settings.cjs');
const { createSystemSettings } = require('./system-settings.cjs');
const { createSound } = require('./sound.cjs');

function createDevicesMain({ electron, page: _page, ROLE, runProgram: _runProgram, hyprMonitors: _hyprMonitors, runInTerminal: _runInTerminal, onScale: _onScale }) {
  const { app } = electron;

  // Settings → Appearance → Scale (display-scale.cjs): the whole screen's
  // scale, in the Atmos session on Hyprland. Applied at once and kept for the
  // next login (display.conf in Atmos's folder, read by linux/hyprland.lua).
  let _displayScale = null;
  function _display() {
    if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) throw new Error('The display scale is set here only in the Atmos session on Hyprland');
    const run = (file, args) => (file === HYPRCTL && args[0] === 'monitors' ? _hyprMonitors() : _runProgram(file, args));
    _displayScale ??= createDisplayScale({ run, file: path.join(app.getPath('userData'), 'display.conf') });
    return _displayScale;
  }
  _page.handle('display:get', [ROLE.desktop], async () => {
    try { return { ok: true, ...(await _display().get()) }; } catch (error) { return { ok: false, error: error.message }; }
  });
  _page.handle('display:set', [ROLE.desktop], async (_event, percent) => {
    try { const done = { ok: true, ...(await _display().set(Number(percent))) }; _onScale(); return done; } catch (error) { return { ok: false, error: error.message }; }
  });

  _page.handle('display:set-main', [ROLE.desktop], async (_event, name) => {
    try { const done = { ok: true, ...(await _display().setMain(String(name))) }; _onScale(); return done; } catch (error) { return { ok: false, error: error.message }; }
  });

  // Settings → Appearance → Cursor (cursor-theme.cjs): the pointer's theme and
  // size for every window, applied at once and kept for the next login
  // (display.conf, which linux/hyprland.lua reads).
  let _cursorTheme = null;
  function _cursor() {
    if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) throw new Error('The cursor is set here only in the Atmos session on Hyprland');
    _cursorTheme ??= createCursorTheme({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') });
    return _cursorTheme;
  }
  _page.handle('cursor:get', [ROLE.desktop], () => {
    try { return { ok: true, ..._cursor().get() }; } catch (error) { return { ok: false, error: error.message }; }
  });
  _page.handle('cursor:set', [ROLE.desktop], async (_event, choice) => {
    try { return { ok: true, ...(await _cursor().set({ theme: typeof choice?.theme === 'string' ? choice.theme : undefined, size: Number.isInteger(choice?.size) ? choice.size : undefined })) }; } catch (error) { return { ok: false, error: error.message }; }
  });
  // Settings → Keyboard & Mouse (keyboard-layout.cjs): the keyboard layout
  // for every keyboard, applied at once and kept for the next login
  // (display.conf, which linux/programs/atmos-session reads).
  let _keyboardLayout = null;
  function _keyboard() {
    if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) throw new Error('The keyboard layout is set here only in the Atmos session on Hyprland');
    _keyboardLayout ??= createKeyboardLayout({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') });
    return _keyboardLayout;
  }
  _page.handle('keyboard:get', [ROLE.desktop], () => {
    try { return { ok: true, ..._keyboard().get() }; } catch (error) { return { ok: false, error: error.message }; }
  });
  _page.handle('keyboard:set', [ROLE.desktop], async (_event, choice) => {
    try { return { ok: true, ...(await _keyboard().set({ layout: typeof choice?.layout === 'string' ? choice.layout : undefined, variant: typeof choice?.variant === 'string' ? choice.variant : '' })) }; } catch (error) { return { ok: false, error: error.message }; }
  });
  // Settings → Keyboard & Mouse (mouse-settings.cjs, 17 Dec): the pointer's and the wheel's speed and the rest, for
  // every mouse, applied at once and kept for the next login (display.conf, which linux/hyprland.lua reads).
  let _mouseSettings = null;
  function _mouse() {
    if (!process.env.HYPRLAND_INSTANCE_SIGNATURE) throw new Error('The mouse is set here only in the Atmos session on Hyprland');
    _mouseSettings ??= createMouseSettings({ run: _runProgram, file: path.join(app.getPath('userData'), 'display.conf') });
    return _mouseSettings;
  }
  _page.handle('mouse:get', [ROLE.desktop], async () => {
    try { return { ok: true, ...(await _mouse().get()) }; } catch (error) { return { ok: false, error: error.message }; }
  });
  _page.handle('mouse:set', [ROLE.desktop], async (_event, changes) => {
    try { return { ok: true, ...(await _mouse().set(changes && typeof changes === 'object' ? changes : {})) }; } catch (error) { return { ok: false, error: error.message }; }
  });

  // Settings → System (system-settings.cjs, 18 Dec): Wi-Fi, Bluetooth, power and battery, brightness, microphones,
  // through the system's own services. In the Atmos session only; every answer { ok, ... } or { ok: false, error }.
  let _systemSettings = null;
  function _system() {
    _systemSettings ??= createSystemSettings({
      run: _runProgram,
      exists: file => fs.existsSync(file),
      list: dir => { try { return fs.readdirSync(dir); } catch { return []; } },
      readFile: file => { try { return fs.readFileSync(file, 'utf8').slice(0, 4096); } catch { return null; } },
    });
    return _systemSettings;
  }
  // Each answer { ok, ... }, or { ok: false, error } (what couldn't be done, said under its section).
  async function _systemAnswer(call) {
    try {
      const result = await call(_system());
      return { ok: !result?.error, ...result };
    } catch (error) { return { ok: false, error: error.message }; }
  }
  _page.handle('system:wifi:get', [ROLE.desktop], () => _systemAnswer(system => system.wifi.get()));
  _page.handle('system:wifi:set-on', [ROLE.desktop], (_event, on) => _systemAnswer(system => system.wifi.setOn(on === true)));
  _page.handle('system:wifi:scan', [ROLE.desktop], () => _systemAnswer(system => system.wifi.scan()));
  _page.handle('system:wifi:connect', [ROLE.desktop], (_event, ask) => _systemAnswer(system => system.wifi.connect({ ssid: typeof ask?.ssid === 'string' ? ask.ssid : '', password: typeof ask?.password === 'string' ? ask.password : '' })));
  _page.handle('system:wifi:disconnect', [ROLE.desktop], () => _systemAnswer(system => system.wifi.disconnect()));
  _page.handle('system:wifi:forget', [ROLE.desktop], (_event, ask) => _systemAnswer(system => system.wifi.forget({ ssid: typeof ask?.ssid === 'string' ? ask.ssid : '' })));
  _page.handle('system:bluetooth:get', [ROLE.desktop], () => _systemAnswer(system => system.bluetooth.get()));
  _page.handle('system:bluetooth:set-on', [ROLE.desktop], (_event, on) => _systemAnswer(system => system.bluetooth.setOn(on === true)));
  _page.handle('system:bluetooth:set-up', [ROLE.desktop], () => _systemAnswer(async system => {
    const line = await system.bluetooth.setUpCommand();
    if (!line) return { error: 'Bluetooth has nothing to set up' };
    return _runInTerminal(line) ? {} : { error: 'The Terminal couldn’t open' };
  }));
  _page.handle('system:bluetooth:scan', [ROLE.desktop], () => _systemAnswer(system => system.bluetooth.scan()));
  _page.handle('system:bluetooth:act', [ROLE.desktop], (_event, ask) => _systemAnswer(system => system.bluetooth.act({ address: typeof ask?.address === 'string' ? ask.address : '', action: typeof ask?.action === 'string' ? ask.action : '' })));
  _page.handle('system:power:get', [ROLE.desktop], () => _systemAnswer(system => system.power.get()));
  _page.handle('system:power:set-profile', [ROLE.desktop], (_event, name) => _systemAnswer(system => system.power.setProfile(typeof name === 'string' ? name : '')));
  _page.handle('system:brightness:get', [ROLE.desktop], () => _systemAnswer(system => system.brightness.get()));
  _page.handle('system:brightness:set', [ROLE.desktop], (_event, percent) => _systemAnswer(system => system.brightness.set(Number(percent))));
  _page.handle('system:mic:get', [ROLE.desktop], () => _systemAnswer(system => system.inputs.get()));
  _page.handle('system:mic:choose', [ROLE.desktop], (_event, source) => _systemAnswer(system => system.inputs.choose(typeof source === 'string' ? source : '')));
  _page.handle('system:mic:set-volume', [ROLE.desktop], (_event, percent) => _systemAnswer(system => system.inputs.setVolume(Number(percent))));
  _page.handle('system:mic:toggle-mute', [ROLE.desktop], () => _systemAnswer(system => system.inputs.toggleMute()));
  _page.handle('system:speakers:get', [ROLE.desktop], () => _systemAnswer(system => system.outputs.get()));
  _page.handle('system:speakers:choose', [ROLE.desktop], (_event, sink) => _systemAnswer(system => system.outputs.choose(typeof sink === 'string' ? sink : '')));
  _page.handle('system:speakers:set-volume', [ROLE.desktop], (_event, percent) => _systemAnswer(system => system.outputs.setVolume(Number(percent))));
  _page.handle('system:speakers:toggle-mute', [ROLE.desktop], () => _systemAnswer(system => system.outputs.toggleMute()));

  // In the Atmos session on Linux: the sound (wpctl, as the volume keys; pactl),
  // which the launcher's rev/volume and rev/output read and set.
  let _soundMade = null;
  function _sound() {
    _soundMade ??= createSound({ run: _runProgram });
    return _soundMade;
  }
  _page.handle('tray:volume', [ROLE.desktop], () => _sound().volume().catch(() => null));
  _page.handle('tray:set-volume', [ROLE.desktop], (_event, percent) => _sound().setVolume(Number(percent)).catch(() => null));
  _page.handle('tray:toggle-mute', [ROLE.desktop], () => _sound().toggleMute().catch(() => null));
  // The outputs to play through (speakers, headphones…: pactl), and one chosen: only one listed, checked again there.
  _page.handle('tray:outputs', [ROLE.desktop], () => _sound().outputs().catch(() => []));
  _page.handle('tray:set-output', [ROLE.desktop], (_event, choice) => {
    const sink = typeof choice?.sink === 'string' && choice.sink.length <= 200 ? choice.sink : null;
    const port = choice?.port == null ? null : typeof choice.port === 'string' && choice.port.length <= 200 ? choice.port : undefined;
    if (!sink || port === undefined) return null;
    return _sound().setOutput({ sink, port }).catch(() => null);
  });

  return { display: _display, answer: _systemAnswer, volume: () => _sound().volume() };
}

module.exports = { createDevicesMain };
