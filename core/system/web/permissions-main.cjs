'use strict';
/**
 * What Atmos's own pages and frames may use of the browser: location, MIDI,
 * notifications, devices (moved out of main.js 29 Dec 2026, as it was). Only
 * what an extension declares (extension-permissions.cjs); location only once
 * you press Detect (location-gate.cjs). Web pages have their engine's rules.
 *
 *   createPermissionsMain({ electron, page, roles, ROLE, frames, trust(), surfaceWindows })
 *     page, roles, ROLE   the gate every channel is registered through
 *   → { installBrowserPermissions(activeEntries) }   once Electron is ready, and again when the running extensions change
 */
const { refOf } = require('../../js/core/extension-dependencies.cjs');
const { BASELINE_BROWSER } = require('../../js/core/extension-permissions.cjs');
const { createLocationGate } = require('../../js/core/location-gate.cjs');
const { asksAsSurface } = require('../../js/core/surface-windows.cjs');
const { APP_ORIGIN: _APP_ORIGIN, isAppUrl: _isAppUrl, originOf: _originOf } = require('../../js/core/app-navigation.cjs');

function createPermissionsMain({ electron, page: _page, roles: _roles, ROLE, frames, trust: _trust, surfaceWindows: _surfaceWindows }) {
  const { session } = electron;

  // Location stays off until you press Detect (see location-gate.cjs): the
  // Location service's frame, and the Atmos page itself.
  let _locationOrigins = new Set([_APP_ORIGIN]);
  const _locationGate = createLocationGate({ gated: origin => _locationOrigins.has(origin) });
  _page.handle('location:allow-detect', [ROLE.desktop], event => {
    // Only the Atmos page itself (not a frame inside it) opens the gate; it
    // does so for the Location service after a click on its Detect button.
    if (event.senderFrame !== event.sender.mainFrame || !_isAppUrl(event.senderFrame?.url)) return false;
    _locationGate.open();
    return true;
  });

  // Atmos's own pages and frames never get a USB, HID or serial device, nor
  // pair over Bluetooth: no extension declares one, and a chooser left
  // unanswered could hand over the first device found. As the web engine does
  // for its sessions. Once, on the default session.
  let _devicesRefused = false;
  function _refuseDevices() {
    if (_devicesRefused) return;
    _devicesRefused = true;
    const ses = session.defaultSession;
    ses.setDevicePermissionHandler(() => false);
    ses.setBluetoothPairingHandler?.((_details, callback) => callback({ confirmed: false }));
    ses.on('select-hid-device', (event, _details, callback) => { event.preventDefault(); callback(); });
    ses.on('select-serial-port', (event, _ports, _contents, callback) => { event.preventDefault(); callback(''); });
    ses.on('select-usb-device', (event, _details, callback) => { event.preventDefault(); callback(); });
  }

  function _installBrowserPermissions(activeEntries) {
    _refuseDevices();
    // The Atmos page gets what page-runtime extensions declare; each frame
    // origin gets what its own extension(s) declare.
    const byOrigin = new Map([[_APP_ORIGIN, new Set(BASELINE_BROWSER)]]);
    const midiRefs = new Set(); // the extensions declaring "midi"
    _locationOrigins = new Set([_APP_ORIGIN]);
    for (const entry of activeEntries) {
      if (entry.kind === 'service' && entry.id === 'location' && entry.access !== 'sandboxed' && frames.resolveRuntime(entry) === 'frame') {
        _locationOrigins.add(frames.frameOrigin(entry));
      }
      const origin = frames.resolveRuntime(entry) === 'frame' ? frames.frameOrigin(entry) : _APP_ORIGIN;
      if (!byOrigin.has(origin)) byOrigin.set(origin, new Set(BASELINE_BROWSER));
      for (const name of _trust().get(entry)?.permissions.browser || []) {
        // atmos.midi: Atmos's own page opens MIDI (Chromium asks "midiSysex" whatever is
        // asked for) and passes on channel messages; the frame never gets Web MIDI.
        if (name === 'midi') { midiRefs.add(refOf(entry)); continue; }
        byOrigin.get(origin).add(name);
      }
    }
    // And only the page of a window that holds a frame of one: the desktop
    // window (any extension's widgets, settings pages and panels), or a
    // panel's or the background window speaking for one. Never the shell's
    // windows, Files', the Terminal's or another extension's.
    const midiWindow = contents => {
      const record = midiRefs.size ? _roles.ofContents(contents, _isAppUrl) : null;
      return !!record && (record.extensions === '*' || [...record.extensions].some(ref => midiRefs.has(ref)));
    };
    const allowedFor = url => byOrigin.get(_originOf(url)) || null;
    const granted = (permission, url, contents) => (permission === 'midi' || permission === 'midiSysex'
      ? _originOf(url) === _APP_ORIGIN && midiWindow(contents)
      : allowedFor(url)?.has(permission) === true && _locationGate.allows(permission, _originOf(url)));
    // The desktop page's own child windows (Settings') are
    // about:blank in its origin: they ask as the page (surface-windows.cjs).
    const asking = (contents, details, url) => (asksAsSurface(contents, details, _surfaceWindows.values()) ? `${_APP_ORIGIN}/` : url);
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      const url = asking(contents, details, details?.requestingUrl || contents?.getURL?.());
      const ok = granted(permission, url, contents);
      if (!ok) console.warn(`[main] denied browser permission '${permission}' for ${_originOf(url)} (not declared)`);
      callback(ok);
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => (
      granted(permission, asking(contents, details, requestingOrigin || contents?.getURL?.()), contents)
    ));
    for (const [origin, allowed] of byOrigin) console.log(`[main] browser permissions for ${origin}:`, [...allowed].join(', '));
    if (midiRefs.size) console.log('[main] MIDI for the windows holding', [...midiRefs].join(', '));
  }

  return { installBrowserPermissions: _installBrowserPermissions };
}

module.exports = { createPermissionsMain };
