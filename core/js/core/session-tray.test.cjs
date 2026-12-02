'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { terseFields, readNetwork, parseVolume, volumeArgs, readOutputs, createSessionTray, PACTL } = require('./session-tray.cjs');

test('wpctl\'s answer', () => {
  assert.deepEqual(parseVolume('Volume: 0.40\n'), { percent: 40, muted: false });
  assert.deepEqual(parseVolume('Volume: 0.40 [MUTED]'), { percent: 40, muted: true });
  assert.deepEqual(parseVolume('Volume: 1.00'), { percent: 100, muted: false });
  assert.deepEqual(parseVolume('Volume: 0.055'), { percent: 6, muted: false });
  for (const other of ['', 'Translate ID error: no such object', null]) assert.equal(parseVolume(other), null);
});

test('nmcli\'s terse fields, escapes and all', () => {
  assert.deepEqual(terseFields('wifi:connected:Home\\:5G'), ['wifi', 'connected', 'Home:5G']);
  assert.deepEqual(terseFields('ethernet:unavailable:'), ['ethernet', 'unavailable', '']);
});

test('the network: wired first, Wi-Fi with its signal, connecting, none', () => {
  const devices = 'wifi:connected:Home\nethernet:unavailable:\nloopback:connected (externally):lo\np2p-dev-wlan0:disconnected:\n';
  assert.deepEqual(readNetwork(devices, ' :40\n*:72\n :18\n'), { state: 'connected', kind: 'wifi', name: 'Home', signal: 72 });
  assert.deepEqual(readNetwork('wifi:connected:Home\nethernet:connected:Wired connection 1\n', '*:72'), { state: 'connected', kind: 'ethernet', name: 'Wired connection 1', signal: null });
  assert.deepEqual(readNetwork('wifi:connecting (getting IP configuration):Home\n'), { state: 'connecting', kind: 'wifi', name: 'Home', signal: null });
  assert.deepEqual(readNetwork('wifi:disconnected:\nloopback:connected (externally):lo\n'), { state: 'disconnected', kind: null, name: '', signal: null });
  assert.deepEqual(readNetwork(''), { state: 'disconnected', kind: null, name: '', signal: null });
});

test('the volume: wpctl, never past 100%', () => {
  assert.deepEqual(volumeArgs(45), ['set-volume', '-l', '1', '@DEFAULT_AUDIO_SINK@', '0.45']);
  assert.deepEqual(volumeArgs(150), ['set-volume', '-l', '1', '@DEFAULT_AUDIO_SINK@', '1.00']);
  assert.deepEqual(volumeArgs(-3), ['set-volume', '-l', '1', '@DEFAULT_AUDIO_SINK@', '0.00']);
  assert.throws(() => volumeArgs('loud'), /Not a volume/);
});

test('the tray asks the system, and says what it is now', async () => {
  const calls = [];
  const tray = createSessionTray({
    run: async (file, args) => {
      calls.push([file.split('/').pop(), ...args]);
      if (args[0] === 'get-volume') return { code: 0, stdout: 'Volume: 0.45 [MUTED]\n' };
      if (args.includes('TYPE,STATE,CONNECTION')) return { code: 0, stdout: 'wifi:connected:Home\n' };
      if (args.includes('IN-USE,SIGNAL')) return { code: 0, stdout: '*:61\n' };
      return { code: 0, stdout: '' };
    },
  });
  assert.deepEqual(await tray.network(), { state: 'connected', kind: 'wifi', name: 'Home', signal: 61 });
  assert.deepEqual(await tray.setVolume(45), { percent: 45, muted: true });
  assert.deepEqual(calls.find(call => call[1] === 'set-volume'), ['wpctl', 'set-volume', '-l', '1', '@DEFAULT_AUDIO_SINK@', '0.45']);
  await tray.toggleMute();
  assert.ok(calls.some(call => call.join(' ') === 'wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle'));
  assert.ok(calls.some(call => call.includes('--rescan') && call.includes('no')), 'never a Wi-Fi scan just to show the icon');
});

// `pactl -f json list sinks` as PipeWire's PulseAudio server gives it (the fields used, made-up devices).
const SINKS = JSON.stringify([
  { index: 51, name: 'alsa_output.pci-0000_0c_00.4.analog-stereo', description: 'Starship/Matisse HD Audio Controller Analog Stereo', active_port: 'analog-output-lineout',
    ports: [
      { name: 'analog-output-lineout', description: 'Line Out', availability: 'available' },
      { name: 'analog-output-headphones', description: 'Headphones', availability: 'availability unknown' },
      { name: 'analog-output-spdif', description: 'Digital Output', availability: 'not available' },
    ] },
  { index: 63, name: 'alsa_output.pci-0000_01_00.1.hdmi-stereo', description: 'AD102 High Definition Audio Controller Digital Stereo (HDMI)', active_port: 'hdmi-output-0',
    ports: [{ name: 'hdmi-output-0', description: 'HDMI / DisplayPort', availability: 'available' }] },
  { index: 70, name: 'bluez_output.00_11_22.1', description: 'WH-1000XM4\u0007', ports: [] },
  { index: 71, name: '-evil', description: 'A sink named like an option', ports: [] },
  { index: 72, name: 'alsa_output.pci-0000_0c_00.4.analog-stereo.monitor', description: 'Monitor', ports: [] },
]);

test('the outputs: one per usable port of a card with several, one per other device; unplugged, monitors and option-like names left out', () => {
  const outputs = readOutputs(SINKS, 'alsa_output.pci-0000_0c_00.4.analog-stereo\n');
  assert.deepEqual(outputs.map(o => [o.label, o.detail, o.port, o.current]), [
    ['Line Out', 'Starship/Matisse HD Audio Controller Analog Stereo', 'analog-output-lineout', true],
    ['Headphones', 'Starship/Matisse HD Audio Controller Analog Stereo', 'analog-output-headphones', false],
    ['HDMI / DisplayPort', 'AD102 High Definition Audio Controller Digital Stereo (HDMI)', null, false],
    ['WH-1000XM4', '', null, false],
  ]);
  assert.equal(readOutputs(SINKS, 'alsa_output.pci-0000_01_00.1.hdmi-stereo').find(o => o.current).sink, 'alsa_output.pci-0000_01_00.1.hdmi-stereo');
  assert.deepEqual(readOutputs('not json', ''), []);
  assert.deepEqual(readOutputs('{"name":"x"}', ''), []);
});

test('an output chosen: only one listed, its port set before it becomes the default, and what it is after', async () => {
  const calls = [];
  let chosen = 'alsa_output.pci-0000_0c_00.4.analog-stereo';
  const tray = createSessionTray({
    run: async (file, args) => {
      calls.push([file.split('/').pop(), ...args]);
      if (args.join(' ') === '-f json list sinks') return { code: 0, stdout: SINKS };
      if (args[0] === 'get-default-sink') return { code: 0, stdout: `${chosen}\n` };
      if (args[0] === 'set-default-sink') { chosen = args[1]; return { code: 0, stdout: '' }; }
      if (args[0] === 'get-volume') return { code: 0, stdout: 'Volume: 0.30\n' };
      return { code: 0, stdout: '' };
    },
  });
  assert.equal((await tray.outputs()).length, 4);
  calls.length = 0;
  const after = await tray.setOutput({ sink: 'alsa_output.pci-0000_0c_00.4.analog-stereo', port: 'analog-output-headphones' });
  assert.deepEqual(calls.filter(call => call[1].startsWith('set-')), [
    ['pactl', 'set-sink-port', 'alsa_output.pci-0000_0c_00.4.analog-stereo', 'analog-output-headphones'],
    ['pactl', 'set-default-sink', 'alsa_output.pci-0000_0c_00.4.analog-stereo'],
  ]);
  assert.deepEqual(after.volume, { percent: 30, muted: false });
  calls.length = 0;
  await tray.setOutput({ sink: 'alsa_output.pci-0000_01_00.1.hdmi-stereo', port: null });
  assert.deepEqual(calls.filter(call => call[1].startsWith('set-')), [['pactl', 'set-default-sink', 'alsa_output.pci-0000_01_00.1.hdmi-stereo']], 'one port: no port to set');
  for (const bad of [
    { sink: '-evil', port: null }, { sink: 'alsa_output.pci-0000_0c_00.4.analog-stereo', port: 'analog-output-spdif' },
    { sink: 'alsa_output.pci-0000_0c_00.4.analog-stereo', port: null }, { sink: 'nothing', port: null }, {},
  ]) {
    calls.length = 0;
    assert.equal(await tray.setOutput(bad), null, JSON.stringify(bad));
    assert.deepEqual(calls.filter(call => call[1].startsWith('set-')), [], `nothing set for ${JSON.stringify(bad)}`);
  }
  // pactl failing (no PulseAudio server): no outputs, nothing to choose.
  const none = createSessionTray({ run: async () => ({ code: 1, stdout: '' }) });
  assert.deepEqual(await none.outputs(), []);
  assert.equal(await none.setOutput({ sink: 'x' }), null);
});

// Listing the outputs failing must never cost the tray its volume: pactl
// missing (an error, not an exit code), crashing, or answering with nonsense.
test('output listing fails: no outputs, the volume still read and set', async () => {
  for (const failure of [
    () => { throw new Error('spawn /usr/bin/pactl ENOENT'); },
    () => Promise.reject(new Error('pactl killed')),
    () => ({ code: 0, stdout: 'Connection failure: Connection refused' }),
    () => ({ code: 0, stdout: '{"not": "a list"}' }),
    () => undefined,
  ]) {
    const tray = createSessionTray({
      run: async (file, args) => {
        if (file === PACTL) return failure();
        if (args[0] === 'get-volume') return { code: 0, stdout: 'Volume: 0.40\n' };
        return { code: 0, stdout: '' };
      },
    });
    assert.deepEqual(await tray.outputs(), [], String(failure));
    assert.equal(await tray.setOutput({ sink: 'alsa_output.pci-0000_10_00.6.analog-stereo' }), null, 'nothing to choose');
    assert.deepEqual(await tray.volume(), { percent: 40, muted: false }, 'the volume is not the outputs\' business');
    assert.deepEqual(await tray.setVolume(40), { percent: 40, muted: false });
  }
});
