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

test('recording.conf: size, bitrate and limit as written; anything else the default (1440, auto, 10 GB)', () => {
  const D = { size: '1440', bitrate: 'auto', limit: '10' };
  assert.deepEqual(readRecordingConf(''), D);
  assert.deepEqual(readRecordingConf('size 1080\nbitrate 20\nlimit 20\n'), { size: '1080', bitrate: '20', limit: '20' });
  assert.deepEqual(readRecordingConf('  size screen  \n'), { ...D, size: 'screen' });
  assert.deepEqual(readRecordingConf('limit off\n'), { ...D, limit: 'off' });
  assert.deepEqual(readRecordingConf('size 4320\nbitrate 999\naudio off\nsize ../x\nlimit 999\n'), D, 'not one on offer');
  assert.deepEqual(readRecordingConf(undefined), D);
  assert.equal(recordingConfText({ size: '1080' }), 'size 1080\nbitrate auto\nlimit 10\n');
  assert.deepEqual(readRecordingConf(recordingConfText({ size: 'screen', bitrate: '50', limit: '5' })), { size: 'screen', bitrate: '50', limit: '5' }, 'read back as written');
});

test('set: saved whole (one setting changed keeps the others), a size or limit not on offer refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-recording-'));
  const file = path.join(dir, 'atmos', 'recording.conf');
  const recording = createRecording({ file, run: async () => ({ code: 0, stdout: '', stderr: '' }), program: path.join(dir, 'none') });
  assert.deepEqual(recording.get(), { size: '1440', bitrate: 'auto', limit: '10', installed: false }, 'none saved yet');
  assert.deepEqual(recording.set({ size: '1080' }), { size: '1080', bitrate: 'auto', limit: '10' });
  assert.deepEqual(recording.set({ bitrate: '30' }), { size: '1080', bitrate: '30', limit: '10' });
  assert.deepEqual(recording.set({ limit: 'off' }), { size: '1080', bitrate: '30', limit: 'off' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'size 1080\nbitrate 30\nlimit off\n');
  assert.throws(() => recording.set({ size: '8k' }), /Not a size/);
  assert.throws(() => recording.set({ limit: '100' }), /Not a limit/);
  assert.throws(() => recording.set({ bitrate: '1000' }), /Not a bitrate/);
  assert.deepEqual(recording.get(), { size: '1080', bitrate: '30', limit: 'off', installed: false }, 'unchanged by the refused ones');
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
  assert.match(NOT_INSTALLED, /installer again/);
  assert.deepEqual(await recording.status(), { recording: false });
  assert.deepEqual(calls, []);
});

test('what is being recorded, from atmos-record\'s run folder: its start, file and size while its recorder runs', () => {
  const { readRecordingState } = require('./recording.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-rec-'));
  assert.deepEqual(readRecordingState(dir), { recording: false }, 'nothing there: idle');
  const video = path.join(dir, 'Game 2026-12-07.mp4');
  fs.writeFileSync(video, Buffer.alloc(4096));
  fs.writeFileSync(path.join(dir, 'pid'), '4242\n');
  fs.writeFileSync(path.join(dir, 'file'), `${video}\n`);
  fs.writeFileSync(path.join(dir, 'started'), '1765100000\n');
  assert.deepEqual(readRecordingState(dir, { alive: pid => pid === 4242 }), { recording: true, started: 1765100000000, file: video, bytes: 4096 });
  assert.deepEqual(readRecordingState(dir, { alive: () => false }), { recording: false }, 'a pid left behind by a recorder gone: idle');
  // Its label still up: about to.
  fs.writeFileSync(path.join(dir, 'starting'), '77\n');
  assert.deepEqual(readRecordingState(dir, { alive: pid => pid === 77 }), { recording: false, starting: true });
  assert.deepEqual(readRecordingState(dir, { alive: () => false }), { recording: false }, 'one that never started');
  fs.rmSync(dir, { recursive: true, force: true });
});
