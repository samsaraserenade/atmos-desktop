'use strict';
/**
 * The screen recorder's settings and its start/stop, in the Atmos session on
 * Linux. The recording is linux/programs/atmos-record's (gpu-screen-recorder under it):
 * Super+Shift+R runs it from the compositor, `record` in the launcher from
 * here. Settings → Desktop → Recording keeps its size and bitrate in Atmos's
 * folder as recording.conf, which atmos-record reads at each start (the
 * computer's sound is always recorded: its toggle went 19 Dec):
 *
 *   size 1440      1440, 1080, or screen (the screen's own)
 *   bitrate auto   auto (by size: 8, 12 or 30 Mbit/s), or 8, 12, 20, 30 or 50 (Mbit/s)
 *   limit 10       5, 10 or 20 (GB), or off: a recording stops by itself at that size (7 Dec: one left running
 *                  unnoticed reached 11 GB)
 */
const fs = require('fs');
const path = require('path');

const SIZES = Object.freeze(['1440', '1080', 'screen']);
const LIMITS = Object.freeze(['5', '10', '20', 'off']);
const BITRATES = Object.freeze(['auto', '8', '12', '20', '30', '50']);
const DEFAULTS = Object.freeze({ size: '1440', bitrate: 'auto', limit: '10' });
const PROGRAM = '/usr/bin/atmos-record';
// What to do when it isn't there: an Atmos on session files from before 2.0.10.
const NOT_INSTALLED = 'The recorder comes with Atmos’s session files: run Atmos’s installer again';

/** recording.conf's text as { size, bitrate, limit }; anything else in it, or missing, is the default. */
function readRecordingConf(text) {
  const out = { ...DEFAULTS };
  for (const line of String(text ?? '').split('\n').slice(0, 100)) {
    const [key, value] = line.trim().split(/\s+/);
    if (key === 'size' && SIZES.includes(value)) out.size = value;
    if (key === 'bitrate' && BITRATES.includes(value)) out.bitrate = value;
    if (key === 'limit' && LIMITS.includes(value)) out.limit = value;
  }
  return out;
}

function recordingConfText({ size, bitrate = DEFAULTS.bitrate, limit = DEFAULTS.limit }) {
  return `size ${size}\nbitrate ${bitrate}\nlimit ${limit}\n`;
}

/**
 * `file`: recording.conf's path. `run(file, args)`: a program run, resolving to
 * { code, stdout, stderr } (main.js _runProgram). `program`: atmos-record.
 */
function createRecording({ file, run, program = PROGRAM, fsImpl = fs }) {
  const read = () => { try { return readRecordingConf(fsImpl.readFileSync(file, 'utf8')); } catch { return { ...DEFAULTS }; } };
  const installed = () => { try { fsImpl.accessSync(program, fs.constants.X_OK); return true; } catch { return false; } };
  return {
    /** { size, bitrate, limit, installed } */
    get: () => ({ ...read(), installed: installed() }),
    /** A change of size, bitrate or limit: saved for the next recording (one running keeps its own). */
    set(change = {}) {
      const next = read();
      if (change.size !== undefined) {
        if (!SIZES.includes(String(change.size))) throw new Error('Not a size the recorder takes');
        next.size = String(change.size);
      }
      if (change.bitrate !== undefined) {
        if (!BITRATES.includes(String(change.bitrate))) throw new Error('Not a bitrate the recorder takes');
        next.bitrate = String(change.bitrate);
      }
      if (change.limit !== undefined) {
        if (!LIMITS.includes(String(change.limit))) throw new Error('Not a limit the recorder takes');
        next.limit = String(change.limit);
      }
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

/**
 * What's being recorded now, from atmos-record's run folder ($XDG_RUNTIME_DIR/atmos-record: pid, file, started):
 * { recording: true, started (ms), file, bytes } while its recorder runs, else { recording: false } (`starting: true` with its label up, before it). Said on the taskbar, so a recording can't run
 * unnoticed -- the
 * taskbar shows this (taskbar-tray.js). `alive(pid)`: whether that process runs.
 */
function readRecordingState(dir, { fsImpl = fs, alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } } } = {}) {
  const read = name => { try { return fsImpl.readFileSync(path.join(dir, name), 'utf8').trim(); } catch { return ''; } };
  const runs = pid => Number.isInteger(pid) && pid > 1 && alive(pid);
  const pid = Number(read('pid'));
  if (!runs(pid)) return runs(Number(read('starting'))) ? { recording: false, starting: true } : { recording: false };
  const file = read('file'), started = Number(read('started'));
  let bytes = null;
  try { bytes = fsImpl.statSync(file).size; } catch { /* not written yet */ }
  return { recording: true, started: Number.isFinite(started) && started > 0 ? started * 1000 : null, file: file || null, bytes };
}

/**
 * Follows the run folder: `onChange(state)` when a recording starts or stops, and every `everyMs` while one runs (its
 * size grows). Watches the folder (made if missing), and looks again each `idleMs` anyway: a watch can miss.
 * -> { state(), stop() }
 */
function watchRecording(dir, onChange, { fsImpl = fs, everyMs = 2000, idleMs = 30000, alive } = {}) {
  let last = { recording: false }, timer = null, watcher = null, stopped = false;
  const look = () => {
    const now = readRecordingState(dir, { fsImpl, ...(alive ? { alive } : {}) });
    if (now.recording || last.recording || now.starting || last.starting) { last = now; onChange(now); }
    clearTimeout(timer);
    timer = stopped ? null : setTimeout(look, now.recording || now.starting || !watcher ? everyMs : idleMs);
    timer?.unref?.();
  };
  try { fsImpl.mkdirSync(dir, { recursive: true }); watcher = fsImpl.watch(dir, () => look()); } catch { /* the timer still looks */ }
  look();
  return { state: () => last, stop() { stopped = true; clearTimeout(timer); try { watcher?.close(); } catch { /* gone */ } } };
}

module.exports = { SIZES, LIMITS, DEFAULTS, NOT_INSTALLED, readRecordingConf, recordingConfText, createRecording, readRecordingState, watchRecording };
