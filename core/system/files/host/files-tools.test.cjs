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
  assert.equal(T.convertedName('clip.mp4', T.presetFor('video', 'mp4'), '720'), 'clip (720p).mp4');
  assert.equal(T.convertedName('a.PNG', T.presetFor('image', 'png'), 'half'), 'a (half size).png');
  assert.equal(T.extractedName('photos.tar.gz'), 'photos');
  assert.equal(T.extractedName('Backup.ZIP'), 'Backup');
  assert.equal(T.archiveEnd('.zip'), null);
  assert.equal(T.archiveEnd('notes.txt'), null);
  assert.equal(T.zipName(['report.pdf']), 'report.zip');
  assert.equal(T.zipName(['photos.2024'], true), 'photos.2024.zip');
  assert.equal(T.zipName(['a', 'b']), 'Archive.zip');
  assert.equal(T.zipName(['.bashrc']), 'bashrc.zip');
  assert.ok(Buffer.byteLength(T.convertedName(`${'é'.repeat(200)}.mov`, T.presetFor('video', 'mp4'))) <= 255);
  assert.equal(T.fitName('🦆'.repeat(70), '.mp4'), `${'🦆'.repeat(62)}.mp4`, 'cut between characters');
});

test('why an archive wouldn\'t open, by what bsdtar said', () => {
  assert.equal(T.archiveProblem('x a.bin: Incorrect passphrase: Unknown error -1'), 'EPASSWORD');
  assert.equal(T.archiveProblem('bsdtar: The archive header is encrypted, but currently not supported'), 'EPASSWORD');
  assert.equal(T.archiveProblem('x a.bin: Write failed: No space left on device'), 'ENOSPC');
  assert.equal(T.archiveProblem('bsdtar: Unrecognized archive format'), 'EARCHIVE');
});

test('ffmpeg is told what it reads and writes only /out/output, with its progress on stdout', () => {
  for (const kind of Object.keys(T.PRESETS)) {
    for (const preset of T.PRESETS[kind]) {
      const command = T.convertCommand('mov', preset);
      assert.equal(T.convertCommand('mov', preset, '480') !== null, preset.sized !== false, `${kind}/${preset.id} at a size`);
      assert.ok(command, `${kind}/${preset.id}`);
      assert.deepEqual(command.slice(command.indexOf('-f'), command.indexOf('-f') + 2), ['-f', 'mov']);
      assert.ok(command.includes('file:/in/input') && command.at(-1) === 'file:/out/output');
      assert.ok(command.includes('-protocol_whitelist') && command[command.indexOf('-protocol_whitelist') + 1] === 'file');
    }
  }
  for (const size of ['9999', 'toString', '1080,crop=1:1']) assert.equal(T.convertCommand('png_pipe', T.presetFor('image', 'png'), size), null, `no such size: ${size}`);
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
    const [webm] = await host.convert(owner, [clip], 'webm', null, progress => fractions.push(progress.fraction));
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
    // Names in any script: the zip's own, and those in it.
    for (const name of ['Größe é', '日本', 'Я']) {
      fs.mkdirSync(path.join(docs, name));
      fs.writeFileSync(path.join(docs, name, `${name}.txt`), name);
      const zip = await host.compress(owner, [path.join(docs, name)]);
      assert.equal(zip.to, path.join(docs, `${name}.zip`));
      const back = await host.extract(owner, zip.to);
      assert.equal(fs.readFileSync(path.join(back.to, `${name}.txt`), 'utf8'), name);
    }
    const odd = await host.compress(owner, [path.join(docs, '@types'), path.join(docs, '-C')]);
    assert.deepEqual(spawnSync('bsdtar', ['-tf', odd.to]).stdout.toString().trim().split('\n').sort(), ['-C', '@types/', '@types/a.d.ts']);
    fs.writeFileSync(path.join(docs, 'broken.zip'), 'not a zip at all');
    await assert.rejects(host.extract(owner, path.join(docs, 'broken.zip')), { code: 'EARCHIVE' });
    assert.ok(!fs.existsSync(path.join(docs, 'broken')));
    // A password: said as that (never asked for, for ever), and nothing left, in the Trash neither.
    for (const kind of ['traditional', 'aes256']) {
      execFileSync('bsdtar', ['--format', 'zip', '--options', `zip:encryption=${kind}`, '--passphrase', 'x', '-cf', path.join(docs, 'locked.zip'), '-C', docs, 'photos']);
      const before = fs.readdirSync(docs).sort();
      await assert.rejects(host.extract(owner, path.join(docs, 'locked.zip')), { code: 'EPASSWORD' });
      assert.deepEqual(fs.readdirSync(docs).sort(), before);
    }
    assert.ok(!fs.existsSync(path.join(docs, '..', '.local', 'share', 'Trash', 'files')));
  } finally { done(); }
});

test('a zip cancelled while its files are still counted stops there, with nothing left', async () => {
  const { docs, host, done } = setup();
  try {
    fs.mkdirSync(path.join(docs, 'many', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(docs, 'many', 'deep', 'a.txt'), 'a');
    const running = host.compress(owner, [path.join(docs, 'many')]);
    const ticks = setInterval(() => host.cancelTool(owner), 0);
    try { await assert.rejects(running, { code: 'ECANCELED' }); } finally { clearInterval(ticks); }
    assert.deepEqual(fs.readdirSync(docs), ['many']);
  } finally { done(); }
});

test('a see-through picture made a JPG is on white; a long name in any script keeps its letters', { skip: !real && 'needs ffmpeg, bwrap, bsdtar and prlimit' }, async () => {
  const { docs, host, done } = setup();
  const pixel = (file, x) => [...execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `crop=2:2:${x}:4,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'])].slice(0, 3);
  try {
    const name = 'Длинное название песни '.repeat(5).trim(); // 219 bytes: whole
    const logo = path.join(docs, `${name}.png`);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black@0.0:s=64x64,format=rgba,drawbox=x=32:y=0:w=32:h=64:color=red@1:t=fill:replace=1', '-frames:v', '1', logo]);
    for (const size of [null, 'half']) {
      const [made] = await host.convert(owner, [logo], 'jpg', size);
      assert.ok(made.ok, made.code);
      assert.ok(path.basename(made.to).startsWith(name), made.to);
      assert.ok(pixel(made.to, 4).every(value => value > 250), 'white where it was clear');
      const [red, green] = pixel(made.to, size ? 26 : 50);
      assert.ok(red > 240 && green < 20, 'its own colours kept');
    }
  } finally { done(); }
});

test('convert at a size: a GIF stays moving, as a GIF, a WebP or an MP4; a video by its shorter side; never up', { skip: !real && 'needs ffmpeg, bwrap, bsdtar and prlimit' }, async () => {
  const { docs, host, done } = setup();
  const make = (name, ...args) => { const to = path.join(docs, name); execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, to]); return to; };
  const about = file => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=width,height,nb_read_packets', '-of', 'json', file], { encoding: 'utf8' })).streams[0];
  try {
    const moving = make('round.gif', '-f', 'lavfi', '-i', 'testsrc=s=101x77:d=1:r=10');
    const tall = make('tall.mp4', '-f', 'lavfi', '-i', 'testsrc=s=720x1280:d=1:r=5', '-pix_fmt', 'yuv420p');
    const at = async (file, format, size) => { const [made] = await host.convert(owner, [file], format, size); assert.ok(made.ok, `${format} ${size}: ${made.code}`); return { name: path.basename(made.to), ...about(made.to) }; };
    assert.deepEqual(await at(moving, 'gif', 'half'), { name: 'round (half size).gif', width: 50, height: 38, nb_read_packets: '10' });
    assert.deepEqual(await at(moving, 'mp4', null), { name: 'round.mp4', width: 100, height: 76, nb_read_packets: '10' });
    assert.equal((await at(moving, 'webp', null)).nb_read_packets, '10');
    assert.equal((await at(moving, 'png', null)).nb_read_packets, '1');
    assert.deepEqual(await at(tall, 'mp4', '480'), { name: 'tall (480p).mp4', width: 480, height: 854, nb_read_packets: '5' });
    assert.equal((await at(tall, 'webm', '1080')).width, 720, 'not made larger');
    assert.equal((await host.convert(owner, [tall], 'audio', '480'))[0].code, 'ENOTSUP');
    await assert.rejects(host.convert(owner, [tall], 'mp4', 480), { code: 'EINVAL' });
  } finally { done(); }
});
