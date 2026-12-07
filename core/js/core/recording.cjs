'use strict';
/**
 * The screen recorder's settings and its start/stop, in the Atmos session on
 * Linux. The recording is linux/atmos-record's (gpu-screen-recorder under it):
 * Super+Shift+R runs it from the compositor, `record` in the launcher from
 * here. Settings → Desktop → Recording keeps its size and sound in Atmos's
 * folder as recording.conf, which atmos-record reads at each start:
 *
 *   size 1440      1440, 1080, or screen (the screen's own)
 *   audio on       on or off: what the computer plays
 */
const fs = require('fs');
const path = require('path');

const SIZES = Object.freeze(['1440', '1080', 'screen']);
const DEFAULTS = Object.freeze({ size: '1440', audio: true });
const PROGRAM = '/usr/bin/atmos-record';
// What to do when it isn't there: an Atmos updated by itself (the AppImage) on session files from before 2.0.10.
const NOT_INSTALLED = 'The recorder comes with Atmos’s session files: run the README’s sudo pacman -U line once';

/** recording.conf's text as { size, audio }; anything else in it, or missing, is the default. */
function readRecordingConf(text) {
  const out = { ...DEFAULTS };
  for (const line of String(text ?? '').split('\n').slice(0, 100)) {
    const [key, value] = line.trim().split(/\s+/);
    if (key === 'size' && SIZES.includes(value)) out.size = value;
    if (key === 'audio' && (value === 'on' || value === 'off')) out.audio = value === 'on';
  }
  return out;
}

function recordingConfText({ size, audio }) {
  return `size ${size}\naudio ${audio ? 'on' : 'off'}\n`;
}

/**
 * `file`: recording.conf's path. `run(file, args)`: a program run, resolving to
 * { code, stdout, stderr } (main.js _runProgram). `program`: atmos-record.
 */
function createRecording({ file, run, program = PROGRAM, fsImpl = fs }) {
  const read = () => { try { return readRecordingConf(fsImpl.readFileSync(file, 'utf8')); } catch { return { ...DEFAULTS }; } };
  const installed = () => { try { fsImpl.accessSync(program, fs.constants.X_OK); return true; } catch { return false; } };
  return {
    /** { size, audio, installed } */
    get: () => ({ ...read(), installed: installed() }),
    /** A change of size or sound: saved for the next recording (one running keeps its own). */
    set(change = {}) {
      const next = read();
      if (change.size !== undefined) {
        if (!SIZES.includes(String(change.size))) throw new Error('Not a size the recorder takes');
        next.size = String(change.size);
      }
      if (change.audio !== undefined) next.audio = change.audio === true;
      fsImpl.mkdirSync(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      fsImpl.writeFileSync(temporary, recordingConfText(next));
      fsImpl.renameSync(temporary, file);
      return next;
    },
    /** Starts a recording, or stops the one running (atmos-record's own toggle). */
    async toggle() {
      if (!installed()) return { ok: false, error: NOT_INSTALLED };
      const done = await run(program, []);
      return done.code === 0 ? { ok: true } : { ok: false, error: (done.stderr || '').trim().split('\n').pop() || 'The recorder didn’t start' };
    },
    /** { recording: boolean }: whether one is running now. */
    async status() {
      if (!installed()) return { recording: false };
      const done = await run(program, ['status']);
      return { recording: done.code === 0 && /^recording /.test(done.stdout) };
    },
  };
}

module.exports = { SIZES, DEFAULTS, NOT_INSTALLED, readRecordingConf, recordingConfText, createRecording };
