'use strict';
// The audio Atmos Files sends to Audio Player: one list (core/js/files/
// audio-types.mjs), Audio Player's copy the same file, and every name on it
// served by Audio Player's media provider when it's handed one (the review
// of 10 Oct 2026: .oga was sent, queued, then refused with a 400).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const repo = path.join(__dirname, '..', '..', '..');
const core = path.join(repo, 'core', 'js', 'files', 'audio-types.mjs');
const player = path.join(repo, 'plugins', 'audio-player');
const model = () => import(pathToFileURL(path.join(repo, 'core', 'js', 'files', 'model.js')).href);

test('Audio Player\'s list is Core\'s, unchanged', () => {
  assert.equal(
    fs.readFileSync(path.join(player, 'src', 'audio-types.mjs'), 'utf8'),
    fs.readFileSync(core, 'utf8'),
    'copy core/js/files/audio-types.mjs to plugins/audio-player/src/audio-types.mjs',
  );
});

test('Files sends to audio exactly the list, each shown as audio; Open in main routes the same', async () => {
  const M = await model();
  const O = require('./files-open.cjs');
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

test('every name Files sends to audio is served by Audio Player when it\'s handed the file', async () => {
  const M = await model();
  const { AUDIO_TYPES } = require(core);
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-audio-types-')));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-audio-types-data-'));
  const files = [];
  for (const ext of M.OPEN_ROUTES.audio) {
    for (const name of [`song.${ext}`, `LOUD.${ext.toUpperCase()}`]) {
      const file = path.join(dir, name);
      fs.writeFileSync(file, `bytes of ${name}`);
      files.push(file);
    }
  }
  // Audio Player's main.cjs with a context whose `opened` holds those files (as Atmos's does after a hand-over).
  let media = null;
  const kept = new Set(files);
  const opened = {
    has: value => kept.has(value),
    open: async value => fs.promises.open(value, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW),
    keep() {},
    list: () => [...kept],
  };
  delete require.cache[require.resolve(path.join(player, 'main.cjs'))];
  require(path.join(player, 'main.cjs'))({ handle() {}, registerResourceProvider: (_name, fn) => { media = fn; }, app: { getPath: () => userData }, opened });
  for (const file of files) {
    const answer = await media({ request: new Request('atmos-resource://audio-player-media/x'), pathname: file });
    assert.equal(answer.status, 200, path.basename(file));
    assert.equal(await answer.text(), `bytes of ${path.basename(file)}`);
    assert.equal(answer.headers.get('content-type'), AUDIO_TYPES[path.extname(file).slice(1).toLowerCase()], path.basename(file));
  }
});
