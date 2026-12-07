'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readRecordingConf, recordingConfText, createRecording, NOT_INSTALLED } = require('./recording.cjs');

/** A stand-in atmos-record: an executable file (the real one may not be installed where tests run). */
function fakeProgram() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-record-'));
  const program = path.join(dir, 'atmos-record');
  fs.writeFileSync(program, '#!/bin/sh\n', { mode: 0o755 });
  return program;
}

test('recording.conf: size and sound as written; anything else the default (1440, sound on)', () => {
  assert.deepEqual(readRecordingConf(''), { size: '1440', audio: true });
  assert.deepEqual(readRecordingConf('size 1080\naudio off\n'), { size: '1080', audio: false });
  assert.deepEqual(readRecordingConf('  size screen  \n'), { size: 'screen', audio: true });
  assert.deepEqual(readRecordingConf('size 4320\naudio maybe\nsize ../x\n'), { size: '1440', audio: true }, 'not one on offer');
  assert.deepEqual(readRecordingConf(undefined), { size: '1440', audio: true });
  assert.equal(recordingConfText({ size: '1080', audio: false }), 'size 1080\naudio off\n');
  assert.deepEqual(readRecordingConf(recordingConfText({ size: 'screen', audio: false })), { size: 'screen', audio: false }, 'read back as written');
});

test('set: saved whole (one setting changed keeps the other), a size not on offer refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-recording-'));
  const file = path.join(dir, 'atmos', 'recording.conf');
  const recording = createRecording({ file, run: async () => ({ code: 0, stdout: '', stderr: '' }), program: path.join(dir, 'none') });
  assert.deepEqual(recording.get(), { size: '1440', audio: true, installed: false }, 'none saved yet');
  assert.deepEqual(recording.set({ size: '1080' }), { size: '1080', audio: true });
  assert.deepEqual(recording.set({ audio: false }), { size: '1080', audio: false });
  assert.equal(fs.readFileSync(file, 'utf8'), 'size 1080\naudio off\n');
  assert.throws(() => recording.set({ size: '8k' }), /Not a size/);
  assert.deepEqual(recording.get(), { size: '1080', audio: false, installed: false }, 'unchanged by the refused one');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['recording.conf'], 'no temporary file left');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('toggle and status run atmos-record (its toggle, its status line)', async () => {
  const calls = [];
  let answer = { code: 0, stdout: 'recording /home/r/Videos/Recordings/x.mp4\n', stderr: '' };
  const program = fakeProgram();
  const recording = createRecording({ file: '/nonexistent/recording.conf', program, run: async (file, args) => { calls.push([file, args]); return answer; } });
  assert.equal(recording.get().installed, true);
  assert.deepEqual(await recording.toggle(), { ok: true });
  assert.deepEqual(await recording.status(), { recording: true });
  assert.deepEqual(calls, [[program, []], [program, ['status']]]);
  answer = { code: 0, stdout: 'idle\n', stderr: '' };
  assert.deepEqual(await recording.status(), { recording: false });
  answer = { code: 1, stdout: '', stderr: 'something\nno screen\n' };
  assert.deepEqual(await recording.toggle(), { ok: false, error: 'no screen' });
  answer = { code: -1, stdout: '', stderr: '' };
  assert.equal((await recording.toggle()).ok, false, 'not installed: said, not thrown');
  assert.deepEqual(await recording.status(), { recording: false });
});

test('atmos-record not installed (Atmos updated by itself, the session files from before it): said how to get it, nothing run', async () => {
  const calls = [];
  const recording = createRecording({ file: '/nonexistent/recording.conf', program: '/nonexistent/atmos-record', run: async (...args) => { calls.push(args); return { code: 0, stdout: '', stderr: '' }; } });
  assert.equal(recording.get().installed, false);
  assert.deepEqual(await recording.toggle(), { ok: false, error: NOT_INSTALLED });
  assert.match(NOT_INSTALLED, /pacman -U/);
  assert.deepEqual(await recording.status(), { recording: false });
  assert.deepEqual(calls, []);
});
