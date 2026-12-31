/**
 * Settings → System,
 * in
 * the Atmos session on Linux. Each part through the system's own service,
 * never one of Atmos's (atmos-dont-rebuild-wheel):
 *
 *   wifi        NetworkManager (nmcli): the radio, the networks in range,
 *               connect (a password through nmcli's stdin, never its
 *               arguments), disconnect, forget
 *   bluetooth   BlueZ (bluetoothctl): the adapter's power, paired devices,
 *               a scan, pair + trust + connect, disconnect, remove
 *   power       the kernel's own files (/sys/class/power_supply): each
 *               battery's charge and state, on mains or not; the power
 *               mode through power-profiles-daemon (powerprofilesctl)
 *   brightness  the kernel's backlights (/sys/class/backlight), set through
 *               logind (SetBrightness: the session's own, no password)
 *   outputs     the speakers and headphones, the same way (sinks, @DEFAULT_AUDIO_SINK@)
 *   inputs      the microphones (PipeWire's PulseAudio server, pactl), the
 *               chosen one becoming the default; its volume through wpctl
 *
 * A part whose service isn't there says so ({ available: false, missing }),
 * so Settings can say what to install instead of showing a dead switch.
 * What comes in from the page is checked here: an SSID, a device's address,
 * a source's name are matched against what was just listed, never passed
 * through as they came.
 */
'use strict';

const path = require('node:path');

const NMCLI = '/usr/bin/nmcli';
const BLUETOOTHCTL = '/usr/bin/bluetoothctl';
const POWERPROFILESCTL = '/usr/bin/powerprofilesctl';
const BUSCTL = '/usr/bin/busctl';
const PACTL = '/usr/bin/pactl';
const WPCTL = '/usr/bin/wpctl';
const TIMEOUT = '/usr/bin/timeout';
const RFKILL = '/usr/bin/rfkill';
const POWER_SUPPLY = '/sys/class/power_supply';
const BACKLIGHT = '/sys/class/backlight';

const MAX_NETWORKS = 60;
const MAX_DEVICES = 60;
const MAX_SOURCES = 32;
const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
const PROFILES = Object.freeze(['power-saver', 'balanced', 'performance']);

const plain = (value, max) => (typeof value === 'string'
  ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
  : '');
/** A name safe to give a program as one argument: not empty, not an option, no control characters. */
const usable = (name, max = 200) => typeof name === 'string' && name.length > 0 && name.length <= max && !name.startsWith('-') && !/[\p{Cc}]/u.test(name);

/** nmcli's terse fields: "a:b\:c" → ['a', 'b:c']. */
function terseFields(line) {
  const out = [];
  let field = '';
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && i + 1 < line.length) { field += line[++i]; continue; }
    if (line[i] === ':') { out.push(field); field = ''; continue; }
    field += line[i];
  }
  out.push(field);
  return out;
}
const lines = text => String(text || '').split('\n').filter(line => line.length);

// ── Wi-Fi ───────────────────────────────────────────────────────────────────

/**
 * The networks in range from `nmcli -t -f IN-USE,SSID,SECURITY,SIGNAL device wifi list`, and the saved
 * ones from `nmcli -t -f NAME,TYPE connection show`: one row a name (the strongest of its access points),
 * the one in use first, then saved, then by signal. Hidden networks (no name) left out.
 * [{ ssid, signal, secure, enterprise, inUse, saved }]
 */
function readNetworks(listText, savedText = '') {
  const saved = new Set(lines(savedText).map(terseFields).filter(([, type]) => type === '802-11-wireless').map(([name]) => name));
  const byName = new Map();
  for (const [use, ssidRaw, security = '', signalRaw = '0'] of lines(listText).map(terseFields)) {
    const ssid = plain(ssidRaw, 64);
    if (!ssid || ssid !== ssidRaw) continue; // hidden, or a name with control characters (not offered)
    const signal = Math.max(0, Math.min(100, Number(signalRaw) || 0));
    const row = {
      ssid, signal,
      secure: !!security.trim() && security.trim() !== '--',
      enterprise: /802\.1X/i.test(security),
      inUse: use === '*',
      saved: saved.has(ssid),
    };
    const had = byName.get(ssid);
    if (!had) byName.set(ssid, row);
    else { had.inUse ||= row.inUse; if (row.signal > had.signal) had.signal = row.signal; }
  }
  return [...byName.values()]
    .sort((a, b) => (b.inUse - a.inUse) || (b.saved - a.saved) || (b.signal - a.signal) || a.ssid.localeCompare(b.ssid))
    .slice(0, MAX_NETWORKS);
}

/** `nmcli -t -f DEVICE,TYPE,STATE device`: the first Wi-Fi device ({ device, state }), or null. */
function readWifiDevice(text) {
  const row = lines(text).map(terseFields).find(([, type]) => type === 'wifi');
  return row && usable(row[0], 64) ? { device: row[0], state: row[2] || '' } : null;
}

const wrongPassword = ssid => `The password for ${ssid} wasn’t right`;
/** What nmcli said, in a line for Settings. */
function nmError(result, ssid) {
  const text = `${result?.stderr || ''} ${result?.stdout || ''}`;
  if (/\bWPS\b/.test(text)) return wrongPassword(ssid); // nmcli asking again
  if (result?.code === 124) return 'It took too long to connect';
  if (/secrets were required|password.*(wrong|incorrect)|802-1x|No secrets|invalid.*psk|key-mgmt/i.test(text)) return wrongPassword(ssid);
  if (/No network with SSID/i.test(text)) return `${ssid} isn’t in range any more`;
  if (/not authorized|insufficient privileges/i.test(text)) return 'The system wouldn’t allow it (it asks for a password Atmos can’t show yet)';
  return plain(text.replace(/^Error:\s*/i, ''), 160) || 'It didn’t connect';
}

// ── Bluetooth ───────────────────────────────────────────────────────────────
// What the Terminal runs to set it up, by what's missing (bluetooth.get's `missing`): fixed lines, never a page's.
const BLUETOOTH_ON = 'sudo systemctl enable --now bluetooth';
const BLUETOOTH_SET_UP = Object.freeze({ bluez: `sudo pacman -S --needed bluez bluez-utils && ${BLUETOOTH_ON}`, 'bluetooth-service': BLUETOOTH_ON });


/** `bluetoothctl show`: { present, powered, discovering }. */
function readAdapter(text) {
  const out = String(text || '');
  return { present: /^Controller\s+[0-9A-F:]{17}/m.test(out), powered: /^\s*Powered:\s*yes/m.test(out), discovering: /^\s*Discovering:\s*yes/m.test(out) };
}
/** `bluetoothctl devices [Paired]`: [{ address, name }]. */
function readDevices(text) {
  const out = [];
  for (const line of lines(text)) {
    const match = /^Device\s+([0-9A-F:]{17})\s+(.*)$/.exec(line.trim());
    if (!match || !MAC.test(match[1])) continue;
    out.push({ address: match[1], name: plain(match[2], 80) || match[1] });
  }
  return out.slice(0, MAX_DEVICES);
}
/** `bluetoothctl info <address>`: { connected, paired, kind, battery }. */
function readDeviceInfo(text) {
  const out = String(text || '');
  const icon = /^\s*Icon:\s*(\S+)/m.exec(out)?.[1] || '';
  const battery = /^\s*Battery Percentage:\s*0x[0-9a-f]+\s*\((\d+)\)/mi.exec(out);
  return {
    connected: /^\s*Connected:\s*yes/m.test(out),
    paired: /^\s*Paired:\s*yes/m.test(out),
    kind: /audio|headset|headphone/.test(icon) ? 'audio' : /mouse/.test(icon) ? 'mouse' : /keyboard/.test(icon) ? 'keyboard' : /phone/.test(icon) ? 'phone' : /gaming|joystick/.test(icon) ? 'gamepad' : 'other',
    battery: battery ? Math.max(0, Math.min(100, Number(battery[1]))) : null,
  };
}

// ── Battery and brightness ─────────────────────────────────────────────────

/**
 * The batteries and the mains from /sys/class/power_supply/<name>/{type, scope, capacity, status, online,
 * energy_now, power_now, …} (`read(name, file)` gives each file's text or null). A device's own battery
 * (scope Device: a mouse's) left out. { batteries: [{ name, percent, status, minutes }], onMains }.
 */
function readPower(names, read) {
  const batteries = [];
  let onMains = null;
  for (const name of names) {
    const type = (read(name, 'type') || '').trim();
    if (type === 'Mains') { const online = (read(name, 'online') || '').trim(); if (online) onMains = (onMains === true) || online === '1'; continue; }
    if (type !== 'Battery' || (read(name, 'scope') || '').trim() === 'Device') continue;
    const percent = Number((read(name, 'capacity') || '').trim());
    const status = (read(name, 'status') || '').trim(); // Charging, Discharging, Full, Not charging
    const number = file => { const value = Number((read(name, file) || '').trim()); return Number.isFinite(value) && value > 0 ? value : null; };
    // Time left: energy (µWh) and power (µW), or charge (µAh) and current (µA).
    const now = number('energy_now') ?? number('charge_now');
    const full = number('energy_full') ?? number('charge_full');
    const rate = number('power_now') ?? number('current_now');
    let minutes = null;
    if (rate && now && status === 'Discharging') minutes = Math.round(now / rate * 60);
    else if (rate && now && full && status === 'Charging') minutes = Math.round((full - now) / rate * 60);
    if (minutes !== null && (minutes < 1 || minutes > 48 * 60)) minutes = null;
    batteries.push({ name, percent: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null, status: status || 'Unknown', minutes });
  }
  if (onMains === null && batteries.length) onMains = !batteries.some(battery => battery.status === 'Discharging');
  return { batteries, onMains };
}

/** The backlight to use, of those in /sys/class/backlight: a firmware or platform one before a raw one (the kernel's advice). */
function pickBacklight(names, read) {
  const order = { firmware: 0, platform: 1, raw: 2 };
  return names
    .map(name => ({ name, type: (read(name, 'type') || 'raw').trim() }))
    .filter(item => usable(item.name, 64))
    .sort((a, b) => (order[a.type] ?? 3) - (order[b.type] ?? 3))[0]?.name ?? null;
}

// ── Microphones ─────────────────────────────────────────────────────────────

/** `pactl -f json list sources`, `pactl get-default-source`: the microphones (monitors left out). [{ source, label, current }] */
function readInputs(json, chosen) {
  let sources;
  try { sources = JSON.parse(String(json || '')); } catch { return []; }
  if (!Array.isArray(sources)) return [];
  const current = String(chosen || '').trim();
  return sources.slice(0, MAX_SOURCES)
    .filter(source => usable(source?.name) && !source.name.endsWith('.monitor'))
    .map(source => ({ source: source.name, label: plain(source.description, 80) || plain(source.name, 80), current: source.name === current }));
}

/** `pactl -f json list sinks`, `pactl get-default-sink`: the speakers and headphones. [{ sink, label, current }] */
function readOutputs(json, chosen) {
  let sinks;
  try { sinks = JSON.parse(String(json || '')); } catch { return []; }
  if (!Array.isArray(sinks)) return [];
  const current = String(chosen || '').trim();
  return sinks.slice(0, MAX_SOURCES)
    .filter(sink => usable(sink?.name))
    .map(sink => ({ sink: sink.name, label: plain(sink.description, 80) || plain(sink.name, 80), current: sink.name === current }));
}

/** "Volume: 0.40 [MUTED]" (wpctl) → { percent: 40, muted: true }, or null. */
function parseVolume(text) {
  const match = /Volume:\s*([\d.]+)(\s*\[MUTED\])?/.exec(String(text || ''));
  return match ? { percent: Math.round(Number(match[1]) * 100), muted: !!match[2] } : null;
}

/**
 * The system's parts. `run(file, args, { input })` → { code, stdout, stderr } (never throws), `exists(file)`,
 * `list(dir)` → names (or []), `readFile(file)` → text or null.
 */
function createSystemSettings({ run: start, exists, list, readFile }) {
  // Every program here may hang (a service or a radio that doesn't answer): stopped by timeout(1), so the page never waits on one for ever.
  const timed = (seconds, file, args, options) => (exists(TIMEOUT) ? start(TIMEOUT, [String(seconds), file, ...args], options) : start(file, args, options));
  const run = (file, args, options) => timed(10, file, args, options);
  const sysRead = dir => (name, file) => (usable(name, 64) ? readFile(path.join(dir, name, file)) : null);

  const wifi = {
    async get() {
      if (!exists(NMCLI)) return { available: false, missing: 'networkmanager' };
      const [devices, radio, saved] = await Promise.all([
        run(NMCLI, ['-t', '-f', 'DEVICE,TYPE,STATE', 'device']),
        run(NMCLI, ['-t', 'radio', 'wifi']),
        run(NMCLI, ['-t', '-f', 'NAME,TYPE', 'connection', 'show']),
      ]);
      if (devices.code !== 0) return { available: false, missing: 'networkmanager-running' };
      const device = readWifiDevice(devices.stdout);
      if (!device) return { available: false, missing: 'wifi-device' };
      const on = radio.stdout.trim() === 'enabled';
      const listed = on ? await run(NMCLI, ['-t', '-f', 'IN-USE,SSID,SECURITY,SIGNAL', 'device', 'wifi', 'list', '--rescan', 'no']) : { stdout: '' };
      return { available: true, on, device: device.device, state: device.state, networks: readNetworks(listed.stdout, saved.stdout) };
    },
    async setOn(on) {
      const result = await run(NMCLI, ['radio', 'wifi', on ? 'on' : 'off']);
      if (result.code !== 0) return { error: nmError(result, '') };
      return this.get();
    },
    /** A fresh look for networks (a few seconds), then the list. */
    async scan() {
      await timed(15, NMCLI, ['device', 'wifi', 'rescan']);
      return this.get();
    },
    /**
     * Join `ssid`, one listed now. Saved: brought up as it was saved. New: a password (if it needs one) through
     * nmcli's --ask, on its stdin; made for everyone (as NetworkManager's own wheel rule allows), else, if the
     * system won't, for you alone (`private yes`: no password needed for your own). A new one that didn't
     * connect (a wrong password) is taken away again rather than kept failing.
     */
    async connect({ ssid, password = '' } = {}) {
      const state = await this.get();
      const network = state.available ? state.networks.find(item => item.ssid === ssid) : null;
      if (!network) return { error: 'That network isn’t in range' };
      if (network.enterprise) return { error: `${ssid} needs a work or school sign-in, which Settings can’t do yet` };
      if (network.saved && !password) {
        const up = await timed(45, NMCLI, ['--wait', '40', 'connection', 'up', 'id', ssid]);
        return up.code === 0 ? this.get() : { error: nmError(up, ssid), needsPassword: network.secure };
      }
      if (network.secure && (typeof password !== 'string' || password.length < 8 || password.length > 63)) return { error: 'A Wi-Fi password is 8 to 63 characters', needsPassword: true };
      if (network.saved) await run(NMCLI, ['connection', 'delete', 'id', ssid]); // a new password: the old profile goes
      const join = isPrivate => timed(45, NMCLI, ['--wait', '40', ...(network.secure ? ['--ask'] : []), 'device', 'wifi', 'connect', ssid, ...(isPrivate ? ['private', 'yes'] : [])],
        { input: network.secure ? `${password}\n` : null });
      let result = await join(false);
      if (result.code !== 0 && /not authorized|insufficient privileges/i.test(`${result.stderr} ${result.stdout}`)) result = await join(true);
      if (result.code === 0) return this.get();
      // Not joined: the profile nmcli made for it goes (named as the network, as nmcli names them).
      // Still asking for a password when the time ran out: it was the wrong one. (Taken as soon as it's read: deleting the profile clears it.)
      const waiting = network.secure && lines((await run(NMCLI, ['-t', '-f', 'DEVICE,TYPE,STATE', 'device'])).stdout).map(terseFields).some(([device, , now]) => device === state.device && /need authentication/i.test(now || ''));
      const after = await run(NMCLI, ['-t', '-f', 'NAME,TYPE,STATE', 'connection', 'show']);
      for (const [name, type, now] of lines(after.stdout).map(terseFields)) {
        if (type === '802-11-wireless' && now !== 'activated' && (name === ssid || name.startsWith(`${ssid} `))) await run(NMCLI, ['connection', 'delete', 'id', name]);
      }
      return { error: waiting ? wrongPassword(ssid) : nmError(result, ssid), needsPassword: network.secure };
    },
    async disconnect() {
      const state = await this.get();
      if (!state.available) return state;
      await run(NMCLI, ['device', 'disconnect', state.device]);
      return this.get();
    },
    /** Forget a saved network (its profile): only one listed as saved now. */
    async forget({ ssid } = {}) {
      const state = await this.get();
      if (!state.available || !state.networks.some(item => item.ssid === ssid && item.saved)) return { error: 'That network isn’t saved' };
      const result = await run(NMCLI, ['connection', 'delete', 'id', ssid]);
      return result.code === 0 ? this.get() : { error: nmError(result, ssid) };
    },
  };

  const bluetooth = {
    /** The line that sets Bluetooth up here, or null when nothing's missing (or there's no radio). */
    async setUpCommand() {
      const { missing } = await this.get();
      return Object.hasOwn(BLUETOOTH_SET_UP, missing ?? '') ? BLUETOOTH_SET_UP[missing] : null;
    },
    async get() {
      // No BlueZ: worth saying only where there's a Bluetooth radio to use (the kernel lists it either way).
      if (!exists(BLUETOOTHCTL)) return { available: false, missing: list('/sys/class/bluetooth').length ? 'bluez' : 'adapter' };
      const show = await timed(5, BLUETOOTHCTL, ['show']);
      const adapter = readAdapter(show.stdout);
      // bluetoothd not running: bluetoothctl waits for it ("Waiting to connect to bluetoothd...") until timeout(1) stops it.
      if (!adapter.present) return { available: false, missing: show.code === 124 || /Waiting to connect|org\.bluez/i.test(`${show.stdout}${show.stderr}`) ? 'bluetooth-service' : 'adapter' };
      if (!adapter.powered) return { available: true, on: false, devices: [] };
      const [all, paired] = await Promise.all([timed(5, BLUETOOTHCTL, ['devices']), timed(5, BLUETOOTHCTL, ['devices', 'Paired'])]);
      const pairedSet = new Set(readDevices(paired.stdout).map(device => device.address));
      const devices = readDevices(all.stdout);
      const infos = await Promise.all(devices.map(device => timed(5, BLUETOOTHCTL, ['info', device.address]).then(info => readDeviceInfo(info.stdout))));
      return {
        available: true, on: true, discovering: adapter.discovering,
        devices: devices.map((device, index) => ({ ...device, ...infos[index], paired: pairedSet.has(device.address) || infos[index].paired }))
          // Unnamed ones found by a scan (just their address) left out: nothing to tell them by.
          .filter(device => device.paired || device.name !== device.address.replace(/:/g, '-'))
          .sort((a, b) => (b.connected - a.connected) || (b.paired - a.paired) || a.name.localeCompare(b.name)),
      };
    },
    async setOn(on) {
      if (on && exists(RFKILL)) await run(RFKILL, ['unblock', 'bluetooth']); // a soft block (the radio switched off elsewhere) first
      const result = await timed(8, BLUETOOTHCTL, ['power', on ? 'on' : 'off']);
      if (result.code !== 0) return { error: plain(result.stdout || result.stderr, 160) || 'Bluetooth didn’t switch' };
      return this.get();
    },
    /** Look for devices for a few seconds (they have to be in pairing mode), then the list. */
    async scan() {
      await timed(12, BLUETOOTHCTL, ['--timeout', '9', 'scan', 'on']);
      return this.get();
    },
    async act({ address, action } = {}) {
      if (!MAC.test(String(address || ''))) return { error: 'Not a device' };
      const state = await this.get();
      const device = state.available ? state.devices?.find(item => item.address === address) : null;
      if (!device) return { error: 'That device isn’t here any more' };
      const say = (result, what) => (result.code === 0 && !/Failed|not available|Error/i.test(result.stdout) ? null : `${device.name}: ${what}`);
      let problem = null;
      if (action === 'connect') {
        if (!device.paired) {
          // Pairing that needs no code (headphones, most mice): BlueZ's NoInputNoOutput agent for this one command.
          const pair = await timed(30, BLUETOOTHCTL, ['--agent', 'NoInputNoOutput', 'pair', address]);
          problem = say(pair, 'it didn’t pair (is it in pairing mode?)');
          if (!problem) await timed(5, BLUETOOTHCTL, ['trust', address]);
        }
        if (!problem) problem = say(await timed(20, BLUETOOTHCTL, ['connect', address]), 'it didn’t connect');
      } else if (action === 'disconnect') {
        problem = say(await timed(10, BLUETOOTHCTL, ['disconnect', address]), 'it didn’t disconnect');
      } else if (action === 'remove') {
        problem = say(await timed(10, BLUETOOTHCTL, ['remove', address]), 'it wasn’t removed');
      } else {
        return { error: 'Not something to do' };
      }
      const after = await this.get();
      return problem ? { ...after, error: problem } : after;
    },
  };

  const power = {
    async get() {
      const supply = readPower(list(POWER_SUPPLY), sysRead(POWER_SUPPLY));
      let profile = null;
      if (exists(POWERPROFILESCTL)) {
        const got = await run(POWERPROFILESCTL, ['get']);
        const listed = await run(POWERPROFILESCTL, ['list']);
        const choices = PROFILES.filter(name => new RegExp(`^\\s*\\*?\\s*${name}:`, 'm').test(listed.stdout));
        if (got.code === 0 && PROFILES.includes(got.stdout.trim())) profile = { current: got.stdout.trim(), choices };
      }
      return { ...supply, profile, profilesMissing: !exists(POWERPROFILESCTL) };
    },
    async setProfile(name) {
      if (!PROFILES.includes(name) || !exists(POWERPROFILESCTL)) return { error: 'Not a power mode' };
      const result = await run(POWERPROFILESCTL, ['set', name]);
      if (result.code !== 0) return { error: plain(result.stderr, 160) || 'The power mode didn’t change' };
      return this.get();
    },
  };

  const brightness = {
    async get() {
      const read = sysRead(BACKLIGHT);
      const name = pickBacklight(list(BACKLIGHT), read);
      if (!name) return { available: false };
      const max = Number((read(name, 'max_brightness') || '').trim());
      const now = Number((read(name, 'brightness') || '').trim());
      if (!(max > 0) || !Number.isFinite(now)) return { available: false };
      return { available: true, device: name, percent: Math.round(now / max * 100), max };
    },
    /** To `percent` (1–100: never quite off, a dark screen being hard to set back), through logind. */
    async set(percent) {
      const state = await this.get();
      if (!state.available) return { error: 'No screen brightness to set here' };
      const value = Math.round(Math.max(1, Math.min(100, Number(percent) || 0)) / 100 * state.max);
      const result = await run(BUSCTL, ['call', 'org.freedesktop.login1', '/org/freedesktop/login1/session/auto', 'org.freedesktop.login1.Session', 'SetBrightness', 'ssu', 'backlight', state.device, String(Math.max(1, value))]);
      if (result.code !== 0) return { error: plain(result.stderr, 160) || 'The brightness didn’t change' };
      return this.get();
    },
  };

  // Microphones and speakers: the same four things, on PipeWire's sources or its sinks.
  const audio = ({ kind, read, list, key, wp, gone }) => ({
    async get() {
      if (!exists(PACTL)) return { available: false };
      const [found, chosen, volume] = await Promise.all([
        run(PACTL, ['-f', 'json', 'list', `${kind}s`]), run(PACTL, [`get-default-${kind}`]), exists(WPCTL) ? run(WPCTL, ['get-volume', wp]) : { stdout: '' },
      ]);
      if (found.code !== 0) return { available: false };
      const items = read(found.stdout, chosen.stdout);
      return { available: items.length > 0, [list]: items, volume: parseVolume(volume.stdout) };
    },
    async choose(name) {
      const state = await this.get();
      if (!state.available || !state[list].some(item => item[key] === name)) return { error: gone };
      await run(PACTL, [`set-default-${kind}`, name]);
      return this.get();
    },
    async setVolume(percent) {
      const value = Number(percent);
      if (!Number.isFinite(value) || !exists(WPCTL)) return { error: 'Not a volume' };
      await run(WPCTL, ['set-volume', wp, (Math.max(0, Math.min(100, value)) / 100).toFixed(2)]);
      return this.get();
    },
    async toggleMute() {
      await run(WPCTL, ['set-mute', wp, 'toggle']);
      return this.get();
    },
  });
  const inputs = audio({ kind: 'source', read: readInputs, list: 'inputs', key: 'source', wp: '@DEFAULT_AUDIO_SOURCE@', gone: 'That microphone isn’t here any more' });
  const outputs = audio({ kind: 'sink', read: readOutputs, list: 'outputs', key: 'sink', wp: '@DEFAULT_AUDIO_SINK@', gone: 'Those speakers aren’t here any more' });

  return { wifi, bluetooth, power, brightness, inputs, outputs };
}

module.exports = {
  createSystemSettings, readNetworks, readWifiDevice, nmError, readAdapter, readDevices, readDeviceInfo,
  readPower, pickBacklight, readInputs, readOutputs, parseVolume, terseFields,
};
