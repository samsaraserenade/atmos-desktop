'use strict';
// The audio Atmos Files plays (Atmos's player): one list (core/system/files/
// audio-types.mjs), the same in Files' window and in Open in main.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const repo = path.join(__dirname, '..', '..', '..');
const core = path.join(repo, 'core', 'system', 'files', 'audio-types.mjs');
const model = () => import(pathToFileURL(path.join(repo, 'core', 'system', 'files', 'model.js')).href);

test('Files plays exactly the list, each shown as audio; Open in main routes the same', async () => {
  const M = await model();
  const O = require('./host/files-open.cjs');
  const { AUDIO_EXTENSIONS } = require(core);
  assert.deepEqual([...M.OPEN_ROUTES.audio].sort(), [...AUDIO_EXTENSIONS].sort());
  assert.deepEqual([...O.AUDIO_EXTENSIONS].sort(), [...AUDIO_EXTENSIONS].sort());
  for (const ext of AUDIO_EXTENSIONS) {
    const entry = { name: `song.${ext}`, kind: 'file' };
    assert.equal(M.openRoute(entry), 'audio', ext);
    assert.equal(M.kindOf(entry), 'audio', `${ext}: its icon and Type say audio`);
    assert.equal(O.route(`song.${ext}`), 'audio', ext);
  }
});

