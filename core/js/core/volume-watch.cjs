/**
 * The system volume, watched, in the Atmos session on Linux: the volume
 * keys belong to the compositor (linux/hyprland.lua, sway.conf: wpctl, so
 * they work on the lock screen and with Atmos stuck), and Atmos only shows
 * what they did, on the taskbar's volume (taskbar-tray.js).
 *
 * `pactl subscribe` (PipeWire's PulseAudio server) says when a sink or the
 * default sink changed; `wpctl get-volume @DEFAULT_AUDIO_SINK@` then says
 * the volume ("Volume: 0.40", "Volume: 0.40 [MUTED]"). Sinks also change
 * for other reasons (a stream starting), so only a different volume or
 * mute is reported as a change. The first reading is reported too, marked
 * `first`: at login Atmos can start before PipeWire (or before WirePlumber
 * has a default sink), so the tray's own first look finds none and waits
 * for this one. Until there is one, it's asked again (every 2 s, then less
 * often, up to every 30 s), events or not.
 */
'use strict';

const WPCTL = '/usr/bin/wpctl';
const PACTL = '/usr/bin/pactl';
const SETTLE_MS = 30;       // events come in bursts: one reading after them
const RESTART_MS = 2000;    // pactl gone (PipeWire restarted): again after this
const RETRY_MS = 2000;      // no reading yet: asked again after this, doubling…
const RETRY_MAX_MS = 30000; // …up to this

/** "Volume: 0.40 [MUTED]" → { percent: 40, muted: true }, or null. */
function parseVolume(text) {
  const match = /^Volume:\s*([0-9]*\.?[0-9]+)(\s*\[MUTED\])?/m.exec(String(text || ''));
  if (!match) return null;
  return { percent: Math.round(Number(match[1]) * 100), muted: !!match[2] };
}

/** Whether a `pactl subscribe` line can mean the volume changed: a sink's, or the server's (the default sink). */
function isVolumeEvent(line) {
  return /^Event 'change' on (sink|server) #/.test(String(line || '').trim());
}

/**
 * Watches until stop(). `onChange({ percent, muted }, { first })` for the
 * first reading (`first` true) and each change after it. spawn(file, args)
 * gives a child with stdout and 'exit'; read() resolves wpctl's output.
 */
function watchVolume({ onChange, spawn, read, setTimer = setTimeout, clearTimer = clearTimeout, warn = () => {} }) {
  let last = null;
  let child = null;
  let settle = null;
  let restart = null;
  let retry = null;
  let retryMs = RETRY_MS;
  let warned = false;
  let stopped = false;

  // None yet (PipeWire not up, no default sink): asked again, less and less often.
  const retryLater = () => {
    if (stopped || last || retry) return;
    retry = setTimer(() => { retry = null; check(); }, retryMs);
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
  };
  const check = () => {
    settle = null;
    read().then(text => {
      if (stopped) return;
      const now = parseVolume(text);
      if (!now) { retryLater(); return; }
      if (retry) { clearTimer(retry); retry = null; }
      const first = !last;
      const changed = first || now.percent !== last.percent || now.muted !== last.muted;
      last = now;
      if (changed) onChange(now, { first });
    }, error => {
      if (stopped) return;
      // Once until there's a reading: at login this fails every 2 s for a while.
      if (!warned || last) warn(`wpctl: ${error.message}`);
      warned = true;
      retryLater();
    });
  };
  const soon = () => { if (!settle) settle = setTimer(check, SETTLE_MS); };

  const start = () => {
    restart = null;
    if (stopped) return;
    try {
      child = spawn(PACTL, ['subscribe']);
    } catch (error) {
      warn(`pactl: ${error.message}`);
      restart = setTimer(start, RESTART_MS);
      return;
    }
    let pending = '';
    child.stdout.setEncoding?.('utf8');
    child.stdout.on('data', chunk => {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      if (lines.some(isVolumeEvent)) soon();
    });
    child.on('error', error => warn(`pactl: ${error.message}`));
    child.on('exit', () => {
      child = null;
      if (!stopped) restart = setTimer(start, RESTART_MS);
    });
    check(); // where things start (and after a restart, where they are now)
  };

  start();
  return {
    stop() {
      stopped = true;
      if (settle) clearTimer(settle);
      if (restart) clearTimer(restart);
      if (retry) clearTimer(retry);
      child?.kill?.();
    },
  };
}

module.exports = { WPCTL, PACTL, parseVolume, isVolumeEvent, watchVolume };
