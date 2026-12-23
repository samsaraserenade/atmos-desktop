'use strict';
// Atmos Files' tools (files-tools.cjs; files-host.cjs convert / compress / extract): the names and commands,
// then for real (ffmpeg and bsdtar in the sandbox) in a home of its own under the temp folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync, execFileSync } = require('child_process');
const T = require('./files-tools.cjs');
const { createFilesHost } = require('./files-host.cjs');
const { sandboxSupported } = require('./files-sandbox.cjs');

const has = name => { try { execFileSync('sh', ['-c', `command -v ${name}`], { stdio: 'ignore' }); return true; } catch { return false; } };
const real = sandboxSupported() && ['ffmpeg', 'bwrap', 'bsdtar', 'prlimit'].every(has);

test('names: a result beside its file, never its own name; archives by their whole end', () => {
  assert.equal(T.convertedName('clip.mov', T.presetFor('video', 'mp4')), 'clip.mp4');
  assert.equal(T.convertedName('clip.mp4', T.presetFor('video', 'smaller')), 'clip (smaller).mp4');
  assert.equal(T.convertedName('a.PNG', T.presetFor('image', 'half')), 'a (half size).png');
  assert.equal(T.extractedName('photos.tar.gz'), 'photos');
  assert.equal(T.extractedName('Backup.ZIP'), 'Backup');
  assert.equal(T.archiveEnd('.zip'), null);
  assert.equal(T.archiveEnd('notes.txt'), null);
  assert.equal(T.zipName(['report.pdf']), 'report.zip');
  assert.equal(T.zipName(['photos.2024'], true), 'photos.2024.zip');
  assert.equal(T.zipName(['a', 'b']), 'Archive.zip');
  assert.equal(T.zipName(['.bashrc']), 'bashrc.zip');
  assert.ok(Buffer.byteLength(T.convertedName(`${'é'.repeat(200)}.mov`, T.presetFor('video', 'mp4'))) <= 255);
});

test('ffmpeg is told what it reads and writes only /out/output, with its progress on stdout', () => {
  for (const kind of Object.keys(T.PRESETS)) {
    for (const preset of T.PRESETS[kind]) {
      const command = T.convertCommand('mov', preset, 'png');
      assert.ok(command, `${kind}/${preset.id}`);
      assert.deepEqual(command.slice(command.indexOf('-f'), command.indexOf('-f') + 2), ['-f', 'mov']);
      assert.ok(command.includes('file:/in/input') && command.at(-1) === 'file:/out/output');
      assert.ok(command.includes('-protocol_whitelist') && command[command.indexOf('-protocol_whitelist') + 1] === 'file');
    }
  }
  assert.equal(T.convertCommand('png_pipe', T.presetFor('image', 'half'), 'tiff'), null, 'a picture kept at a format it can’t write: refused');
  assert.deepEqual(T.parseProgress('out_time_us=1500000\nprogress=continue\n'), { seconds: 1.5, end: false });
  assert.deepEqual(T.parseProgress(''), { seconds: null, end: false });
});

function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-files-tools-')));
  const home = path.join(root, 'home');
  const configHome = path.join(home, '.config');
  for (const dir of ['Documents', '.config/atmos', '.cache/thumbnails']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  const host = createFilesHost({
    fs, spawn, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(configHome, 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome,
  });
  return { root, docs: path.join(home, 'Documents'), host, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const owner = { key: 'w1', send: () => {} };
const visible = dir => fs.readdirSync(dir).filter(name => !name.startsWith('.')).sort();

test('convert: a video to WebM and its sound to MP3 beside it, a second time "(2)", undo sends it to the Trash', { skip: !real && 'needs ffmpeg, bwrap, bsdtar' }, async () => {
  const { docs, host, done } = setup();
  try {
    const clip = path.join(docs, 'clip.mp4');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=160x120:rate=15', '-f', 'lavfi', '-i', 'sine=duration=2', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', clip]);
    const fractions = [];
    const [webm] = await host.convert(owner, [clip], 'webm', progress => fractions.push(progress.fraction));
    assert.equal(webm.ok, true, webm.code);
    assert.equal(webm.to, path.join(docs, 'clip.webm'));
    assert.ok(fractions.some(value => value > 0.5), `progress said: ${fractions}`);
    const [again] = await host.convert(owner, [clip], 'webm');
    assert.equal(again.to, path.join(docs, 'clip (2).webm'));
    const [mp3] = await host.convert(owner, [clip], 'audio');
    assert.equal(mp3.to, path.join(docs, 'clip.mp3'));
    assert.deepEqual(visible(docs), ['clip (2).webm', 'clip.mp3', 'clip.mp4', 'clip.webm']);
    assert.deepEqual(fs.readdirSync(docs).filter(name => name.endsWith('.part')), [], 'no part file left');
    const [wrong] = await host.convert(owner, [clip], 'png');
    assert.equal(wrong.code, 'ENOTSUP');
    await host.undo(owner); // the MP3 (the refused one made nothing)
    assert.ok(!fs.existsSync(mp3.to));
  } finally { done(); }
});

test('zip, then extract: one item takes the folder’s place; a bad archive leaves nothing', { skip: !real && 'needs ffmpeg, bwrap, bsdtar' }, async () => {
  const { docs, host, done } = setup();
  try {
    fs.mkdirSync(path.join(docs, 'photos'));
    fs.writeFileSync(path.join(docs, 'photos', 'a.txt'), 'a');
    fs.writeFileSync(path.join(docs, 'photos', '-dash.txt'), 'b');
    const zipped = await host.compress(owner, [path.join(docs, 'photos')]);
    assert.equal(zipped.to, path.join(docs, 'photos.zip'));
    const out = await host.extract(owner, zipped.to);
    assert.equal(out.to, path.join(docs, 'photos (2)'), 'its one folder, beside the original of that name');
    assert.deepEqual(fs.readdirSync(out.to).sort(), ['-dash.txt', 'a.txt']);
    const two = await host.compress(owner, [path.join(docs, 'photos', 'a.txt'), path.join(docs, 'photos', '-dash.txt')]);
    assert.equal(two.to, path.join(docs, 'photos', 'Archive.zip'));
    // Names bsdtar would take for something else: zipped as they are, no ./ inside.
    fs.mkdirSync(path.join(docs, '@types'));
    fs.writeFileSync(path.join(docs, '@types', 'a.d.ts'), 'd');
    fs.writeFileSync(path.join(docs, '-C'), 'c');
    const odd = await host.compress(owner, [path.join(docs, '@types'), path.join(docs, '-C')]);
    assert.deepEqual(spawnSync('bsdtar', ['-tf', odd.to]).stdout.toString().trim().split('\n').sort(), ['-C', '@types/', '@types/a.d.ts']);
    fs.writeFileSync(path.join(docs, 'broken.zip'), 'not a zip at all');
    await assert.rejects(host.extract(owner, path.join(docs, 'broken.zip')), { code: 'EARCHIVE' });
    assert.ok(!fs.existsSync(path.join(docs, 'broken')));
  } finally { done(); }
});
