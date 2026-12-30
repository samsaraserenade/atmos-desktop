'use strict';
/**
 * The screen recorder in the main process (moved out of main.js 29 Dec 2026,
 * as it was): its settings, starting and stopping it, and one running told to
 * the pages. What it reads and runs is core/system/snip/recording.cjs.
 *
 *   createRecordingMain({ electron, page, roles, ROLE, runProgram, onRunning })
 *     page, roles, ROLE   the gate every channel is registered through
 *     runProgram          main.js's own
 *     onRunning(running)  one about to start or running, or over (taskbar-main.cjs capture)
 */
const path = require('path');
const { createRecording, watchRecording } = require('./recording.cjs');

function createRecordingMain({ electron, page: _page, roles: _roles, ROLE, runProgram: _runProgram, onRunning = () => {} }) {
  const { app } = electron;

  // The screen recorder (recording.cjs; linux/programs/atmos-record does the recording): Settings → Desktop → Recording's
  // size, bitrate and limit (recording.conf in Atmos's folder), and `record` in the launcher. Super+Shift+R is the compositor's.
  let _recording = null;
  function _recorder() {
    _recording ??= createRecording({ file: path.join(app.getPath('userData'), 'recording.conf'), run: _runProgram });
    return _recording;
  }
  _page.handle('recording:get', [ROLE.desktop], async () => {
    return { ok: true, ..._recorder().get(), ...(await _recorder().status()) };
  });
  _page.handle('recording:set', [ROLE.desktop], (_event, change) => {
    try { return { ok: true, ..._recorder().set({ size: change?.size, bitrate: change?.bitrate, limit: change?.limit }) }; }
    catch (error) { return { ok: false, error: error.message }; }
  });
  _page.handle('recording:toggle', [ROLE.desktop, ROLE.shell], () => {
    return _recorder().toggle();
  });
  // A recording running is shown on the taskbar (taskbar-tray.js): its time and size, a click stops it. Followed from
  // atmos-record's run folder, whoever started it (Super+Shift+R, the launcher, a terminal).
  let _recordingWatch = null;
  function _recordingState() {
    _recordingWatch ??= watchRecording(path.join(process.env.XDG_RUNTIME_DIR || '/tmp', 'atmos-record'), state => {
      onRunning(state.recording || state.starting === true);
      const shown = { recording: state.recording, started: state.started ?? null, bytes: state.bytes ?? null };
      for (const contents of _roles.contentsOf([ROLE.desktop, ROLE.shell])) contents.send('recording:changed', shown);
    });
    const state = _recordingWatch.state();
    return { recording: state.recording, started: state.started ?? null, bytes: state.bytes ?? null };
  }
  _page.handle('recording:state', [ROLE.desktop, ROLE.shell], () => _recordingState());
  app.whenReady().then(() => _recordingState());
}

module.exports = { createRecordingMain };
