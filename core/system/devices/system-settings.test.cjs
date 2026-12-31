'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./system-settings.cjs');

test('Wi-Fi networks: one row a name, in use first, then saved, then signal; hidden and odd names left out', () => {
  const list = [
    ':Cafe:WPA2:40', '*:Home\\:5G:WPA2 WPA3:70', ':Cafe:WPA2:80', '::WPA2:90', ':Open::30', ':Work:WPA2 802.1X:60', ':Bad\u0007Name:WPA2:99',
  ].join('\n');
  const saved = ['Cafe:802-11-wireless', 'Wired connection 1:802-3-ethernet'].join('\n');
  const rows = S.readNetworks(list, saved);
  assert.deepEqual(rows.map(row => row.ssid), ['Home:5G', 'Cafe', 'Work', 'Open']);
  assert.deepEqual(rows[0], { ssid: 'Home:5G', signal: 70, secure: true, enterprise: false, inUse: true, saved: false });
  assert.equal(rows[1].signal, 80); // the strongest of its access points
  assert.equal(rows[1].saved, true);
  assert.equal(rows.find(row => row.ssid === 'Open').secure, false);
  assert.equal(rows.find(row => row.ssid === 'Work').enterprise, true);
});

test('the Wi-Fi device, and nmcli\'s errors said plainly', () => {
  assert.deepEqual(S.readWifiDevice('enp6s0:ethernet:unavailable\nwlp7s0:wifi:connected\n'), { device: 'wlp7s0', state: 'connected' });
  assert.equal(S.readWifiDevice('enp6s0:ethernet:connected'), null);
  assert.match(S.nmError({ code: 4, stderr: 'Error: Connection activation failed: Secrets were required, but not provided.' }, 'Cafe'), /password for Cafe/);
  assert.match(S.nmError({ code: 124 }, 'Cafe'), /too long/);
});

/** A fake system: nmcli answers from `state`, every call recorded. */
function fakeNm({ saved = [], authFailsFirst = false, connects = true, asksAgain = false } = {}) {
  const calls = [];
  const profiles = new Set(saved);
  let joins = 0;
  const run = async (file, args, options = {}) => {
    const argv = file === '/usr/bin/timeout' ? args.slice(2) : args;
    calls.push({ argv, input: options.input ?? null });
    const joined = argv.join(' ');
    if (joined === '-t -f DEVICE,TYPE,STATE device') return { code: 0, stdout: `wlp7s0:wifi:${asksAgain && joins ? 'connecting (need authentication)' : 'connected'}\n` };
    if (joined === '-t radio wifi') return { code: 0, stdout: 'enabled\n' };
    if (joined.startsWith('-t -f NAME,TYPE')) return { code: 0, stdout: [...profiles].map(name => `${name}:802-11-wireless${joined.includes('STATE') ? ':activating' : joined.includes('ACTIVE') ? ':yes' : ''}`).join('\n') };
    if (joined.startsWith('-t -f IN-USE,SSID')) return { code: 0, stdout: ':Cafe:WPA2:80\n:Open::50\n:Work:WPA2 802.1X:60\n' };
    if (argv.includes('device') && argv.includes('connect')) {
      joins++;
      const ssid = argv[argv.indexOf('connect') + 1];
      profiles.add(ssid);
      if (authFailsFirst && joins === 1) return { code: 4, stderr: 'Error: Failed to add/activate new connection: Not authorized to control networking.' };
      if (asksAgain) return { code: 124, stdout: '', stderr: '' };
      return connects ? { code: 0, stdout: 'Device successfully activated' } : { code: 4, stderr: 'Error: Connection activation failed: Secrets were required, but not provided.' };
    }
    if (argv[0] === 'connection' && argv[1] === 'delete') { profiles.delete(argv[3]); return { code: 0 }; }
    if (argv[0] === '--wait' && argv.includes('up')) return { code: 0 };
    return { code: 0, stdout: '' };
  };
  const settings = S.createSystemSettings({ run, exists: () => true, list: () => [], readFile: () => null });
  return { settings, calls, profiles };
}

test('joining a new network: the password on nmcli\'s stdin, never in its arguments', async () => {
  const { settings, calls } = fakeNm();
  const result = await settings.wifi.connect({ ssid: 'Cafe', password: 'hunter2hunter2' });
  assert.equal(result.error, undefined);
  const join = calls.find(call => call.argv.includes('connect'));
  assert.ok(join.argv.includes('--ask'));
  assert.equal(join.input, 'hunter2hunter2\n');
  assert.ok(!calls.some(call => call.argv.some(arg => arg.includes('hunter2'))));
});

test('not allowed to make it for everyone: made for you alone (private yes)', async () => {
  const { settings, calls } = fakeNm({ authFailsFirst: true });
  const result = await settings.wifi.connect({ ssid: 'Cafe', password: 'hunter2hunter2' });
  assert.equal(result.error, undefined);
  const joins = calls.filter(call => call.argv.includes('connect'));
  assert.equal(joins.length, 2);
  assert.deepEqual(joins[1].argv.slice(-2), ['private', 'yes']);
});

test('a wrong password: said, and the profile it made taken away again', async () => {
  const { settings, profiles } = fakeNm({ connects: false });
  const result = await settings.wifi.connect({ ssid: 'Cafe', password: 'wrongwrong' });
  assert.match(result.error, /password for Cafe/);
  assert.equal(result.needsPassword, true);
  assert.equal(profiles.has('Cafe'), false);
});

test('a wrong password NetworkManager keeps asking for: said as that, not as slow or as WPS, and not left saved', async () => {
  const { settings, profiles } = fakeNm({ asksAgain: true });
  assert.match((await settings.wifi.connect({ ssid: 'Cafe', password: 'wrongwrong' })).error, /password for Cafe/);
  assert.equal(profiles.has('Cafe'), false, 'its profile, still trying, goes too');
  assert.match(S.nmError({ code: 2, stderr: 'Password (802-11-wireless-security.psk): or press the WPS button on the router' }, 'Cafe'), /password for Cafe/);
});

test('every program Settings asks has a time limit', async () => {
  const { settings } = (() => { const files = []; const made = S.createSystemSettings({ run: async file => { files.push(file); return { code: 124, stdout: '', stderr: '' }; }, exists: () => true, list: () => [], readFile: () => null }); return { settings: { made, files } }; })();
  await settings.made.wifi.get(); await settings.made.power.get().catch(() => {});
  assert.ok(settings.files.length > 2 && settings.files.every(file => file === '/usr/bin/timeout'), settings.files.join(' '));
});

test('a saved network: brought up as saved, no password asked; open ones need none', async () => {
  const saved = fakeNm({ saved: ['Cafe'] });
  assert.equal((await saved.settings.wifi.connect({ ssid: 'Cafe' })).error, undefined);
  assert.ok(saved.calls.some(call => call.argv.join(' ') === '--wait 40 connection up id Cafe'));
  const open = fakeNm();
  assert.equal((await open.settings.wifi.connect({ ssid: 'Open' })).error, undefined);
  assert.equal(open.calls.find(call => call.argv.includes('connect')).input, null);
});

test('refused: a network not in range, a short password, a work sign-in, forgetting one not saved', async () => {
  const { settings, calls } = fakeNm();
  assert.match((await settings.wifi.connect({ ssid: '--help' })).error, /isn’t in range/);
  assert.match((await settings.wifi.connect({ ssid: 'Cafe', password: 'short' })).error, /8 to 63/);
  assert.match((await settings.wifi.connect({ ssid: 'Work', password: 'whatever123' })).error, /work or school/);
  assert.match((await settings.wifi.forget({ ssid: 'Cafe' })).error, /isn’t saved/);
  assert.ok(!calls.some(call => call.argv.includes('connect') || call.argv.includes('delete')));
});

test('Bluetooth: the adapter, devices, and what bluetoothctl says of one', () => {
  assert.deepEqual(S.readAdapter('Controller 00:1A:7D:DA:71:13 (public)\n\tPowered: yes\n\tDiscovering: no\n'), { present: true, powered: true, discovering: false });
  assert.deepEqual(S.readAdapter('No default controller available\n'), { present: false, powered: false, discovering: false });
  assert.deepEqual(S.readDevices('Device AA:BB:CC:DD:EE:FF WH-1000XM4\nDevice 11:22:33:44:55:66 MX Master 3\nnoise\nDevice zz Bad\n'),
    [{ address: 'AA:BB:CC:DD:EE:FF', name: 'WH-1000XM4' }, { address: '11:22:33:44:55:66', name: 'MX Master 3' }]);
  assert.deepEqual(S.readDeviceInfo('\tPaired: yes\n\tConnected: yes\n\tIcon: audio-headset\n\tBattery Percentage: 0x46 (70)\n'), { connected: true, paired: true, kind: 'audio', battery: 70 });
});

test('Bluetooth: set up by what is missing, with lines of Atmos\'s own; nothing where there is no radio or nothing missing', async () => {
  const made = ({ installed, radio = true, show }) => S.createSystemSettings({ run: async () => show, exists: () => installed, list: () => (radio ? ['hci0'] : []), readFile: () => null }).bluetooth.setUpCommand();
  assert.equal(await made({ installed: false }), 'sudo pacman -S --needed bluez bluez-utils && sudo systemctl enable --now bluetooth');
  assert.equal(await made({ installed: false, radio: false }), null);
  assert.equal(await made({ installed: true, show: { code: 124, stdout: 'Waiting to connect to bluetoothd...' } }), 'sudo systemctl enable --now bluetooth');
  assert.equal(await made({ installed: true, show: { code: 0, stdout: 'Controller 00:1A:7D:DA:71:13\n\tPowered: no\n' } }), null);
});

test('Bluetooth: an address not listed now is never passed on', async () => {
  const calls = [];
  const run = async (file, args) => { calls.push(args); return { code: 0, stdout: args.includes('show') ? 'Controller 00:1A:7D:DA:71:13\n\tPowered: yes\n' : '' }; };
  const settings = S.createSystemSettings({ run, exists: () => true, list: () => [], readFile: () => null });
  assert.match((await settings.bluetooth.act({ address: 'AA:BB:CC:DD:EE:FF', action: 'remove' })).error, /isn’t here/);
  assert.match((await settings.bluetooth.act({ address: '--help', action: 'remove' })).error, /Not a device/);
  assert.ok(!calls.some(args => args.includes('remove')));
});

test('batteries from the kernel\'s files: charge, state, time left; a mouse\'s battery and the mains apart', () => {
  const files = {
    BAT0: { type: 'Battery', capacity: '64', status: 'Discharging', energy_now: '30000000', power_now: '10000000' },
    AC: { type: 'Mains', online: '0' },
    hidpp_battery_0: { type: 'Battery', scope: 'Device', capacity: '20', status: 'Discharging' },
  };
  const read = (name, file) => files[name]?.[file] ?? null;
  assert.deepEqual(S.readPower(Object.keys(files), read), { batteries: [{ name: 'BAT0', percent: 64, status: 'Discharging', minutes: 180 }], onMains: false });
  assert.deepEqual(S.readPower([], read), { batteries: [], onMains: null });
});

test('the backlight: a firmware one before a raw one', () => {
  const types = { nvidia_0: 'raw', acpi_video0: 'firmware', intel_backlight: 'raw' };
  assert.equal(S.pickBacklight(Object.keys(types), (name, file) => (file === 'type' ? types[name] : null)), 'acpi_video0');
  assert.equal(S.pickBacklight([], () => null), null);
});

test('brightness through logind, never below 1%', async () => {
  const calls = [];
  const files = { '/sys/class/backlight/intel_backlight/max_brightness': '1000', '/sys/class/backlight/intel_backlight/brightness': '500', '/sys/class/backlight/intel_backlight/type': 'raw' };
  const settings = S.createSystemSettings({ run: async (file, args) => { calls.push([file, ...args]); return { code: 0 }; }, exists: () => true, list: dir => (dir.endsWith('backlight') ? ['intel_backlight'] : []), readFile: file => files[file] ?? null });
  assert.deepEqual(await settings.brightness.get(), { available: true, device: 'intel_backlight', percent: 50, max: 1000 });
  await settings.brightness.set(0);
  assert.deepEqual(calls.at(-1).slice(-4), ['ssu', 'backlight', 'intel_backlight', '10']);
});

test('microphones: monitors left out, the default marked', () => {
  const json = JSON.stringify([{ name: 'alsa_output.x.monitor', description: 'Monitor' }, { name: 'alsa_input.usb', description: 'Blue Yeti' }, { name: '-bad', description: 'x' }]);
  assert.deepEqual(S.readInputs(json, 'alsa_input.usb\n'), [{ source: 'alsa_input.usb', label: 'Blue Yeti', current: true }]);
  const sinks = JSON.stringify([{ name: 'alsa_output.pci.analog-stereo', description: 'Ryzen HD Audio Controller Analog Stereo' }, { name: 'bluez_output.AA', description: 'Headphones' }]);
  assert.deepEqual(S.readOutputs(sinks, 'bluez_output.AA\n'), [
    { sink: 'alsa_output.pci.analog-stereo', label: 'Ryzen HD Audio Controller Analog Stereo', current: false },
    { sink: 'bluez_output.AA', label: 'Headphones', current: true },
  ]);
  assert.deepEqual(S.readOutputs('not json', ''), []);
});
