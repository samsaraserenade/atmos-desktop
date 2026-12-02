/**
 * The session's facts from the system, in the Atmos session on Linux: the
 * network, from NetworkManager (nmcli), and the volume (the launcher's
 * rev/volume), read and set through PipeWire's wpctl, the same path as
 * the volume keys (hyprland.lua); the outputs to play through (speakers,
 * headphones, HDMI, a USB headset) from PipeWire's PulseAudio server
 * (pactl), the one chosen becoming the default the volume follows. Atmos's
 * own: through the gate, to Atmos's page only.
 */
'use strict';

const NMCLI = '/usr/bin/nmcli';
const WPCTL = '/usr/bin/wpctl';
const SINK = '@DEFAULT_AUDIO_SINK@';
const PACTL = '/usr/bin/pactl';
const MAX_SINKS = 32;
const MAX_PORTS = 8;

const plain = (value, max) => (typeof value === 'string'
  ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
  : '');

/**
 * The outputs to choose from: `pactl -f json list sinks` and `pactl
 * get-default-sink`. A sink with several ports you can use (one card's
 * speakers and headphones) is a choice per port; one with a single port or
 * none, one choice. Unplugged ports ("not available") and monitors left out.
 * [{ sink, port, label, detail, current }]: `current` the default sink (and
 * its active port).
 */
const usable = name => typeof name === 'string' && name.length > 0 && name.length <= 200 && !name.startsWith('-') && !/[\p{Cc}]/u.test(name);

function readOutputs(sinksJson, defaultSink) {
  let sinks;
  try { sinks = JSON.parse(String(sinksJson || '')); } catch { return []; }
  if (!Array.isArray(sinks)) return [];
  const chosen = String(defaultSink || '').trim();
  const outputs = [];
  for (const sink of sinks.slice(0, MAX_SINKS)) {
    const name = typeof sink?.name === 'string' ? sink.name : '';
    // Any program can make a sink and name it: one pactl could take for an option ("-…") is left out.
    if (!usable(name) || name.endsWith('.monitor')) continue;
    const description = plain(sink.description, 80) || plain(name, 80);
    const ports = (Array.isArray(sink.ports) ? sink.ports : [])
      .filter(port => usable(port?.name) && port.availability !== 'not available')
      .slice(0, MAX_PORTS);
    const isDefault = name === chosen;
    if (ports.length > 1) {
      for (const port of ports) {
        outputs.push({ sink: name, port: port.name, label: plain(port.description, 80) || plain(port.name, 80), detail: description, current: isDefault && sink.active_port === port.name });
      }
    } else {
      // What it is first ("Headphones"), its card under it: a card's name fills a launcher row.
      const what = ports[0] ? plain(ports[0].description, 80) : '';
      outputs.push({ sink: name, port: null, label: what || description, detail: what ? description : '', current: isDefault });
    }
  }
  return outputs;
}

/** nmcli's terse fields: "a:b\:c" → ['a', 'b:c']. */
function terseFields(line) {
  const fields = [];
  let current = '';
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && i + 1 < line.length) { current += line[++i]; continue; }
    if (line[i] === ':') { fields.push(current); current = ''; continue; }
    current += line[i];
  }
  fields.push(current);
  return fields;
}

/**
 * The network from `nmcli -t -f TYPE,STATE,CONNECTION device` (and the
 * Wi-Fi signal from `nmcli -t -f IN-USE,SIGNAL device wifi`):
 * { state: 'connected'|'connecting'|'disconnected', kind: 'wifi'|'ethernet'|null, name, signal }.
 * Wired first when both are up, as NetworkManager prefers it.
 */
function readNetwork(devices, wifi = '') {
  const rows = String(devices || '').split('\n').filter(Boolean).map(terseFields)
    .map(([type, state, connection]) => ({ type, state, connection }))
    .filter(row => row.type === 'wifi' || row.type === 'ethernet');
  const connected = rows.filter(row => row.state === 'connected');
  const up = connected.find(row => row.type === 'ethernet') || connected.find(row => row.type === 'wifi');
  if (up) {
    const inUse = String(wifi || '').split('\n').map(terseFields).find(([use]) => use === '*');
    const signal = up.type === 'wifi' && inUse ? Number(inUse[1]) : null;
    return { state: 'connected', kind: up.type, name: up.connection || '', signal: Number.isFinite(signal) ? signal : null };
  }
  const connecting = rows.find(row => /^connecting/.test(row.state));
  if (connecting) return { state: 'connecting', kind: connecting.type, name: connecting.connection || '', signal: null };
  return { state: 'disconnected', kind: null, name: '', signal: null };
}

/** wpctl's arguments to set the volume to `percent` (0–100), never past 100%. */
function volumeArgs(percent) {
  const value = Math.round(Number(percent));
  if (!Number.isFinite(value)) throw new Error('Not a volume');
  return ['set-volume', '-l', '1', SINK, (Math.max(0, Math.min(100, value)) / 100).toFixed(2)];
}

/** "Volume: 0.40 [MUTED]" (wpctl) → { percent: 40, muted: true }, or null. */
function parseVolume(text) {
  const match = /^Volume:\s*([0-9]*\.?[0-9]+)(\s*\[MUTED\])?/m.exec(String(text || ''));
  if (!match) return null;
  return { percent: Math.round(Number(match[1]) * 100), muted: !!match[2] };
}

/** run(file, args) → Promise<{ code, stdout }>. */
function createSessionTray({ run }) {
  return {
    async network() {
      const devices = await run(NMCLI, ['-t', '-f', 'TYPE,STATE,CONNECTION', 'device']);
      if (devices.code !== 0) return { state: 'unknown', kind: null, name: '', signal: null };
      const wifi = await run(NMCLI, ['-t', '-f', 'IN-USE,SIGNAL', 'device', 'wifi', 'list', '--rescan', 'no']);
      return readNetwork(devices.stdout, wifi.code === 0 ? wifi.stdout : '');
    },
    async volume() {
      const result = await run(WPCTL, ['get-volume', SINK]);
      return (result.code === 0 && parseVolume(result.stdout)) || null;
    },
    async setVolume(percent) {
      await run(WPCTL, volumeArgs(percent));
      return this.volume();
    },
    async toggleMute() {
      await run(WPCTL, ['set-mute', SINK, 'toggle']);
      return this.volume();
    },
    /** The outputs, or none when pactl can't list them: never an error (the volume goes on without them). */
    async outputs() {
      try {
        const [sinks, chosen] = await Promise.all([run(PACTL, ['-f', 'json', 'list', 'sinks']), run(PACTL, ['get-default-sink'])]);
        if (sinks?.code !== 0) return [];
        return readOutputs(sinks.stdout, chosen?.code === 0 ? chosen.stdout : '');
      } catch {
        return [];
      }
    },
    /**
     * Play through `sink` (its `port`, for one of a card's several): only
     * one of the outputs listed now, checked again here. Returns the outputs
     * and the volume after, or null when it isn't one.
     */
    async setOutput({ sink, port = null } = {}) {
      const listed = (await this.outputs()).find(output => output.sink === sink && output.port === (port ?? null));
      if (!listed) return null;
      if (listed.port) await run(PACTL, ['set-sink-port', listed.sink, listed.port]);
      await run(PACTL, ['set-default-sink', listed.sink]);
      return { outputs: await this.outputs(), volume: await this.volume() };
    },
  };
}

module.exports = { terseFields, readNetwork, parseVolume, volumeArgs, readOutputs, createSessionTray, NMCLI, PACTL };
