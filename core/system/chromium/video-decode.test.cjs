'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { vaDriverIn, videoDecodeLine, watchVideoDecode } = require('./video-decode.cjs');

const NVIDIA_MAPS = '7f00-7f10 r-xp 0 00:00 1 /usr/lib/dri/nvidia_drv_video.so\n7f20-7f30 r-xp 0 00:00 2 /usr/lib/libnvcuvid.so.615.71.09\n';
const PLAIN_MAPS = '7f00-7f10 r-xp 0 00:00 1 /usr/lib/libEGL_nvidia.so.615.71.09\n';

test('the VA-API driver the GPU process loaded, by its file; none is software', () => {
  assert.equal(vaDriverIn(NVIDIA_MAPS), 'NVIDIA (nvidia-vaapi-driver)');
  assert.equal(vaDriverIn('x /usr/lib/dri/radeonsi_drv_video.so'), 'AMD (Mesa radeonsi)');
  assert.equal(vaDriverIn(PLAIN_MAPS), null, 'NVIDIA\'s EGL alone isn\'t video decoding');
  assert.equal(vaDriverIn(null), null);
  assert.equal(videoDecodeLine(NVIDIA_MAPS, { LIBVA_DRIVER_NAME: 'nvidia' }), '[gpu] video decoding: hardware, NVIDIA (nvidia-vaapi-driver), LIBVA_DRIVER_NAME=nvidia');
  assert.equal(videoDecodeLine(PLAIN_MAPS, {}), '[gpu] video decoding: software (no VA-API driver in the GPU process)');
  assert.match(videoDecodeLine(NVIDIA_MAPS, { LIBVA_DRIVER_NAME: 'nv"\n;evil' }), /LIBVA_DRIVER_NAME=nvevil$/, 'the variable as plain characters only');
  assert.match(videoDecodeLine(null), /unknown/);
});

test('said once a moment after start, from the GPU process\'s map; each unexpected end of the GPU process said too', () => {
  const app = new EventEmitter();
  app.getAppMetrics = () => [{ type: 'Browser', pid: 10 }, { type: 'GPU', pid: 42 }];
  const lines = [], read = [];
  let fire = null;
  watchVideoDecode({ app, readFile: path => { read.push(path); return NVIDIA_MAPS; }, log: line => lines.push(line), setTimer: fn => { fire = fn; } });
  assert.deepEqual(lines, [], 'not at once');
  fire();
  assert.deepEqual(read, ['/proc/42/maps']);
  app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: 8704 });
  app.emit('child-process-gone', {}, { type: 'GPU', reason: 'clean-exit', exitCode: 0 });
  app.emit('child-process-gone', {}, { type: 'Utility', reason: 'crashed', exitCode: 1 });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /hardware, NVIDIA/);
  assert.equal(lines[1], '[gpu] the GPU process ended: crashed, exit 8704 (Chromium starts another)');
});
