'use strict';
// Files opened in Atmos Files handed to an extension that declares their
// type ("opens", SDK 1.9): the declaration, who may have it, the grants the
// extension's main.cjs gets (exactly those files, never a folder, never
// through a link, let go as it says or restarts), and the relay's
// main-only "open". The window's side and the e2e: files.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { normalizePermissions, describePermissions, permissionsAdded, opensType } = require('./extension-permissions.cjs');
const { communityProblem } = require('./extension-trust.cjs');
const { createExtensionHost } = require('./extension-host.cjs');
const { createFrameRelay } = require('./frame-relay.cjs');
const { sniffAudio } = require('./files-media.cjs');

test('"opens": file types (a MIME type, or a kind with /*), never a program\'s', () => {
  assert.deepEqual(normalizePermissions({ opens: ['audio/*', 'AUDIO/FLAC', 'audio/*'] }).opens, ['audio/*', 'audio/flac']);
  assert.deepEqual(normalizePermissions({}).opens, []);
  for (const bad of [['application/x-desktop'], ['*/*'], ['audio'], ['audio/../x'], [42], 'audio/*', Array.from({ length: 33 }, (_, n) => `audio/t${n}`)]) {
    assert.throws(() => normalizePermissions({ opens: bad }), /opens|must be/, JSON.stringify(bad).slice(0, 60));
  }
  assert.ok(opensType(['audio/*'], 'audio/flac'));
  assert.ok(opensType(['audio/flac'], 'audio/flac'));
  assert.ok(!opensType(['audio/flac'], 'audio/mpeg'));
  assert.ok(!opensType(['audio/*'], 'video/mp4'));
  assert.ok(!opensType([], 'audio/flac'));
  assert.ok(describePermissions({ opens: ['audio/*'] }).includes('Open audio files you open in Atmos Files, and the album cover beside a song (only those files, while it has them)'));
  assert.deepEqual(permissionsAdded({ opens: ['audio/*', 'video/*'] }, { opens: ['audio/*'] }), { opens: ['video/*'] }, 'an update asking for more types shows it');
});

test('a community extension can\'t declare "opens" (official extensions only)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-opens-community-'));
  assert.match(communityProblem({ manifest: { permissions: { opens: ['audio/*'] } }, dir }), /only official, signed extensions can have/);
  assert.equal(communityProblem({ manifest: { permissions: {} }, dir }), null);
});

/** Two extensions started in a host: one declares "opens", one doesn't. Resolves { host, contexts }. */
async function hostWithExtensions() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-opens-host-'));
  const contexts = {};
  global.__atmosOpensProbe = (id, context) => { contexts[id] = context; };
  for (const [id, permissions] of [['player', { opens: ['audio/*'], ipc: true }], ['other', { ipc: true }]]) {
    fs.mkdirSync(path.join(root, id));
    fs.writeFileSync(path.join(root, id, 'extension.json'), JSON.stringify({ apiVersion: 4, requires: { 'files.open': 1 }, permissions }));
    fs.writeFileSync(path.join(root, id, 'main.cjs'), `module.exports = context => global.__atmosOpensProbe(${JSON.stringify(id)}, context);`);
  }
  const host = createExtensionHost({ ipcMain: { handle() {}, removeHandler() {} }, fs });
  await host.activateRoot('plugin', root);
  return { host, contexts };
}

test('only an extension that declares "opens" gets context.opened, and is ever handed a file', async () => {
  const { host, contexts } = await hostWithExtensions();
  assert.equal(typeof contexts.player.opened?.has, 'function');
  assert.equal(contexts.other.opened, undefined, 'no "opens": no way to the files at all');
  // Even handed a file by mistake, the one that doesn't declare can't read it: it has nothing to read through.
  host.grantOpened('plugin:other', [{ path: '/tmp/x.flac', dev: 1, ino: 2 }]);
  assert.equal(contexts.other.opened, undefined);
});

test('grants: exactly those files (never a folder or what\'s in it), opened without a link, the same file Atmos checked', async () => {
  const { host, contexts } = await hostWithExtensions();
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-opens-files-')));
  const song = path.join(dir, 'song.flac');
  fs.writeFileSync(song, 'fLaC....');
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'not yours');
  const stat = fs.statSync(song);
  assert.equal(host.grantOpened('plugin:player', [{ path: song, dev: stat.dev, ino: stat.ino }, { path: 'relative.flac', dev: 1, ino: 1 }, { path: dir }]), 1);
  const opened = contexts.player.opened;
  assert.ok(opened.has(song));
  assert.ok(!opened.has(dir), 'never its folder');
  assert.ok(!opened.has(path.join(dir, 'secret.txt')), 'never what\'s beside it');
  assert.ok(!opened.has(`${song}/`) && !opened.has(path.join(dir, '.', 'song.flac').replace('/song', '//song')), 'exact paths only');
  const handle = await opened.open(song);
  assert.equal((await handle.readFile('utf8')), 'fLaC....');
  await handle.close();
  await assert.rejects(opened.open(path.join(dir, 'secret.txt')), { code: 'EACCES' });

  // Swapped for a link since (to the secret beside it): not followed.
  fs.renameSync(song, path.join(dir, 'moved.flac'));
  fs.symlinkSync(path.join(dir, 'secret.txt'), song);
  await assert.rejects(opened.open(song), { code: 'ELOOP' });
  // Replaced by another file of that name: not the one Atmos checked (the link moved aside, never deleted).
  fs.renameSync(song, path.join(dir, 'the-link'));
  fs.writeFileSync(song, 'another file');
  await assert.rejects(opened.open(song), { code: 'ECHANGED' });
});

test('grant lifetime: let go when the queue drops it (keep only shrinks), when restarted or switched off (dropOpened), when withdrawn', async () => {
  const { host, contexts } = await hostWithExtensions();
  const files = ['/m/a.flac', '/m/b.flac', '/m/c.flac'].map((file, n) => ({ path: file, dev: 1, ino: n + 1 }));
  host.grantOpened('plugin:player', files);
  const opened = contexts.player.opened;
  opened.keep(['/m/b.flac', '/m/c.flac', '/etc/passwd']);
  assert.deepEqual(opened.list().sort(), ['/m/b.flac', '/m/c.flac'], 'keep never adds');
  host.releaseOpened('plugin:player', ['/m/b.flac']);
  assert.deepEqual(opened.list(), ['/m/c.flac'], 'a hand-over it didn\'t take is let go');
  host.dropOpened('plugin:player');
  assert.deepEqual(opened.list(), [], 'restarted or switched off');
  host.grantOpened('plugin:player', files);
  opened.keep([]);
  assert.deepEqual(host.openedPaths('plugin:player'), [], 'an empty queue keeps nothing');
  assert.equal(host.grantOpened('plugin:nobody-started', files), 3, 'held for a ref only: nothing reads them without its context.opened');
});

test('the relay\'s "open": the main process\'s alone, to the window holding the extension, its shape checked', async () => {
  const sent = [];
  const background = { id: 2, isDestroyed: () => false, send() {} };
  const relay = createFrameRelay({
    roles: { of: event => ({ role: event.sender.role }), actsFor: () => true },
    homeOf: target => (target === 'plugin:audio-player' ? background : null),
    send: (contents, message) => sent.push({ contents, message }),
  });
  const files = [{ path: '/home/me/Music/a.flac', name: 'a.flac', type: 'audio/flac' }];
  const answer = relay.deliver('open', 'plugin:audio-player', { files });
  assert.equal(sent[0].contents, background);
  assert.deepEqual(sent[0].message, { id: sent[0].message.id, kind: 'open', caller: 'core', target: 'plugin:audio-player', payload: { files } });
  relay.reply({ sender: background }, { id: sent[0].message.id, ok: true, result: { handled: true } });
  assert.deepEqual(await answer, { handled: true });
  // No window may send one, whatever it says it is.
  await assert.rejects(relay.request({ sender: { id: 1, role: 'desktop' } }, { kind: 'open', caller: 'core', target: 'plugin:audio-player', payload: { files } }), /no such kind/);
  await assert.rejects(relay.request({ sender: { id: 3, role: 'panel' } }, { kind: 'open', caller: 'plugin:x', target: 'plugin:audio-player', payload: { files } }), /no such kind/);
  // With a cover beside it (Audio Player 1.5.0): that one image's path and type, or null.
  const withCover = [{ ...files[0], cover: { path: '/home/me/Music/cover.jpg', type: 'image/jpeg' } }, { ...files[0], cover: null }];
  const covered = relay.deliver('open', 'plugin:audio-player', { files: withCover });
  relay.reply({ sender: background }, { id: sent.at(-1).message.id, ok: true, result: { handled: true } });
  assert.deepEqual(await covered, { handled: true });
  for (const cover of [{ path: 'relative.jpg', type: 'image/jpeg' }, { path: '/x.svg', type: 'image/svg+xml' }, { path: '/x.jpg', type: 'image/jpeg', extra: 1 }, '/x.jpg']) {
    await assert.rejects(relay.deliver('open', 'plugin:audio-player', { files: [{ ...files[0], cover }] }), /payload refused/, JSON.stringify(cover));
  }
  for (const payload of [{ files: [] }, { files: [{ path: 'relative', name: 'x', type: 'audio/flac' }] }, { files, extra: 1 }, { files: Array.from({ length: 1001 }, () => files[0]) }]) {
    await assert.rejects(relay.deliver('open', 'plugin:audio-player', payload), /payload refused/);
  }
  await assert.rejects(relay.deliver('command', 'plugin:audio-player', { action: 'run', name: 'x', input: null }), /no such kind/, 'only its own kinds');
});

/** extension-bridge.js as a module, from a copy laid out as core/js is (core/ beside sdk/). */
async function loadBridge(dir) {
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.mkdirSync(path.join(dir, 'core'));
  fs.mkdirSync(path.join(dir, 'sdk'));
  for (const file of ['extension-bridge.js', 'command-list.js']) fs.copyFileSync(path.join(__dirname, file), path.join(dir, 'core', file));
  fs.copyFileSync(path.join(__dirname, '..', 'sdk', 'extension-tiers.mjs'), path.join(dir, 'sdk', 'extension-tiers.mjs'));
  return import(pathToFileURL(path.join(dir, 'core', 'extension-bridge.js')).href);
}

test('the bridge: atmos.files.onOpen only for an official extension that declares "opens"', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-opens-bridge-'));
  const { createExtensionBridge } = await loadBridge(dir);
  const make = extension => {
    const taken = [];
    const posted = [];
    const bridge = createExtensionBridge({
      extension: { id: 'probe', kind: 'plugin', tier: 'first-party', permissions: {}, ...extension },
      surface: { type: 'boot' },
      post: message => posted.push(message),
      deps: { services: new Map(), files: { handleOpen: on => taken.push(on) } },
    });
    const request = async (method, ...args) => { await bridge.receive({ id: 1, method, args }); return posted.find(message => message.reply === 1); };
    return { bridge, taken, posted, request };
  };
  const official = make({ permissions: { opens: ['audio/*'] } });
  assert.equal((await official.request('files.onOpen')).error, undefined);
  assert.deepEqual(official.taken, [true]);
  const undeclared = make({ permissions: {} });
  assert.match((await undeclared.request('files.onOpen')).error.message, /doesn't declare the files it opens/);
  assert.deepEqual(undeclared.taken, []);
  const community = make({ tier: 'third-party', permissions: { opens: ['audio/*'] } });
  assert.match((await community.request('files.onOpen')).error.message, /official extensions only/);
  // Handed files, its answer comes back.
  const answer = official.bridge.requestOpen([{ path: '/m/a.flac', name: 'a.flac', type: 'audio/flac' }]);
  const asked = official.posted.find(message => message.open !== undefined);
  assert.deepEqual(asked.files, [{ path: '/m/a.flac', name: 'a.flac', type: 'audio/flac' }]);
  await official.bridge.receive({ openReply: asked.open, result: true });
  assert.equal(await answer, true);
  t.after(() => {});
});

test('audio, by its first bytes: MP3, AAC, FLAC, Ogg, WAV, M4A; not a name', () => {
  const b = (...values) => Buffer.from(values);
  assert.deepEqual(sniffAudio(Buffer.from('ID3\x04\0\0\0\0\0\0')), { type: 'audio/mpeg' });
  assert.deepEqual(sniffAudio(b(0xff, 0xfb, 0x90, 0x64)), { type: 'audio/mpeg' });
  assert.deepEqual(sniffAudio(b(0xff, 0xf1, 0x50, 0x80)), { type: 'audio/aac' });
  assert.deepEqual(sniffAudio(Buffer.from('fLaC\0\0\0\x22')), { type: 'audio/flac' });
  assert.deepEqual(sniffAudio(Buffer.from('OggS\0\x02\0\0')), { type: 'audio/ogg' });
  assert.deepEqual(sniffAudio(Buffer.from('RIFF\0\0\0\0WAVEfmt ')), { type: 'audio/wav' });
  assert.deepEqual(sniffAudio(Buffer.from('\0\0\0\x20ftypM4A \0\0\0\0M4A mp42isom')), { type: 'audio/mp4' });
  assert.deepEqual(sniffAudio(Buffer.from('\0\0\0\x18ftypmp42\0\0\0\0M4A isom')), { type: 'audio/mp4' }, 'by a compatible brand');
  for (const other of [Buffer.from('just text named song.mp3'), Buffer.from('\0\0\0\x18ftypisom\0\0\0\0isomavc1'), Buffer.from('RIFF\0\0\0\0WEBPVP8 '), b(0xff, 0xfb, 0xf0, 0), b(0x7f, 0x45, 0x4c, 0x46), Buffer.from('#!')]) {
    assert.equal(sniffAudio(other), null, JSON.stringify(other.toString('latin1')));
  }
});

const { createHandover } = require('./files-handover.cjs');
/** A hand-over over fake extensions: `installed` [{ id, tier, opens, enabled, active }]. */
function handover({ installed, answer = { handled: true }, checked = null }) {
  const granted = [], released = [], delivered = [], enabled = [];
  const entries = installed.map(({ id, tier = 'first-party', opens, name }) => ({ kind: 'plugin', id, tier, manifest: { displayName: name || id, permissions: opens ? { opens } : {} } }));
  const state = Object.fromEntries(installed.map(item => [item.id, { enabled: item.enabled !== false, active: item.active !== false }]));
  const files = checked || {
    files: [
      { path: '/home/me/Music/b.flac', dev: 1, ino: 2, type: 'audio/flac', name: 'b.flac' },
      { path: '/home/me/Music/a.mp3', dev: 1, ino: 1, type: 'audio/mpeg', name: 'a.mp3' },
    ],
    skipped: { ENOTAUDIO: 1 }, firstOk: true,
  };
  const api = createHandover({
    entries: () => entries,
    isEnabled: (_kind, id) => state[id].enabled,
    isActive: entry => state[entry.id].active && state[entry.id].enabled,
    setEnabled: (_kind, id, on) => { enabled.push([id, on]); state[id].enabled = on; },
    host: () => ({ grantOpened: (ref, list) => { granted.push([ref, list]); return list.length; }, releaseOpened: (ref, list) => released.push([ref, list]) }),
    deliver: async (ref, payload) => { delivered.push([ref, payload]); if (answer instanceof Error) throw answer; return answer; },
    checkAudio: async () => structuredClone(files),
  });
  return { api, granted, released, delivered, enabled };
}

test('Open on audio: the app that declares it gets exactly the checked files, the opened one first', async () => {
  const run = handover({ installed: [{ id: 'audio-player', name: 'Audio Player', opens: ['audio/*'] }, { id: 'finance' }] });
  const result = await run.api.playAudio(['/home/me/Music/b.flac', '/home/me/Music/a.mp3', '/home/me/Music/fake.mp3']);
  assert.deepEqual(result, { ok: true, app: { ref: 'plugin:audio-player', name: 'Audio Player' }, played: 2, skipped: { ENOTAUDIO: 1 } });
  assert.deepEqual(run.granted, [['plugin:audio-player', [{ path: '/home/me/Music/b.flac', dev: 1, ino: 2 }, { path: '/home/me/Music/a.mp3', dev: 1, ino: 1 }]]]);
  assert.deepEqual(run.delivered, [['plugin:audio-player', { files: [{ path: '/home/me/Music/b.flac', name: 'b.flac', type: 'audio/flac', cover: null }, { path: '/home/me/Music/a.mp3', name: 'a.mp3', type: 'audio/mpeg', cover: null }] }]]);
});

test('an extension that doesn\'t declare the type is never handed files (nor a community one that does)', async () => {
  const run = handover({ installed: [{ id: 'finance' }, { id: 'matrix-chat', opens: ['image/*'] }, { id: 'pirate-player', tier: 'third-party', opens: ['audio/*'] }] });
  assert.deepEqual(await run.api.playAudio(['/home/me/Music/b.flac']), { ok: false, why: 'none', skipped: { ENOTAUDIO: 1 } });
  assert.deepEqual([run.granted, run.delivered], [[], []]);
  // A player that declares only FLAC gets only the FLAC.
  const flacOnly = handover({ installed: [{ id: 'flac-player', opens: ['audio/flac'] }] });
  const result = await flacOnly.api.playAudio(['/home/me/Music/b.flac', '/home/me/Music/a.mp3']);
  assert.equal(result.played, 1);
  assert.equal(result.skipped.ETYPE, 1);
  assert.deepEqual(flacOnly.granted[0][1].map(file => file.path), ['/home/me/Music/b.flac']);
});

test('fallbacks name the reason: switched off (and switched on only when asked), not running, refused, not audio', async () => {
  const off = handover({ installed: [{ id: 'audio-player', name: 'Audio Player', opens: ['audio/*'], enabled: false }] });
  assert.deepEqual(await off.api.playAudio(['/x.flac']), { ok: false, why: 'disabled', app: { ref: 'plugin:audio-player', name: 'Audio Player' }, skipped: { ENOTAUDIO: 1 } });
  assert.deepEqual([off.granted, off.enabled], [[], []], 'nothing granted, nothing switched on without asking');
  assert.deepEqual(off.api.switchOn('plugin:audio-player'), { on: true, restart: true });
  assert.deepEqual(off.enabled, [['audio-player', true]]);
  assert.throws(() => off.api.switchOn('plugin:finance'), { code: 'EINVAL' });

  const broken = handover({ installed: [{ id: 'audio-player', opens: ['audio/*'], active: false }] });
  assert.equal((await broken.api.playAudio(['/x.flac'])).why, 'not-running');

  const gone = handover({ installed: [{ id: 'audio-player', opens: ['audio/*'] }], answer: new Error('plugin:audio-player isn\'t running') });
  assert.equal((await gone.api.playAudio(['/x.flac'])).why, 'not-running');
  assert.deepEqual(gone.released.map(([ref, list]) => [ref, list.length]), [['plugin:audio-player', 2]], 'what it never got is let go');

  const no = handover({ installed: [{ id: 'audio-player', opens: ['audio/*'] }], answer: { handled: false } });
  assert.equal((await no.api.playAudio(['/x.flac'])).why, 'refused');
  assert.equal(no.released.length, 1);

  const fake = handover({ installed: [{ id: 'audio-player', opens: ['audio/*'] }], checked: { files: [{ path: '/m/a.mp3', dev: 1, ino: 1, type: 'audio/mpeg', name: 'a.mp3' }], skipped: { ENOTAUDIO: 1 }, firstOk: false } });
  assert.equal((await fake.api.playAudio(['/m/fake.mp3', '/m/a.mp3'])).why, 'not-audio', 'the opened one isn\'t audio: nothing else plays in its place');
  assert.deepEqual(fake.granted, []);
});

test('audio whose real name the app wouldn\'t serve is left out and said, never queued to fail there; the opened one: nothing plays', async () => {
  const { AUDIO_EXTENSIONS } = require('../files/audio-types.mjs');
  const song = (name, type = 'audio/ogg') => ({ path: `/home/me/Music/${name}`, dev: 1, ino: name.length, type, name });
  // Each name of the one list is handed over (.oga included, any case); a link's target named otherwise isn't.
  const every = AUDIO_EXTENSIONS.map(ext => song(`t.${ext.toUpperCase()}`));
  const run = handover({
    installed: [{ id: 'audio-player', name: 'Audio Player', opens: ['audio/*'] }],
    checked: { files: [song('a.oga'), ...every, song('target.bin'), song('noext'), song('.flac')], skipped: {}, firstOk: true },
  });
  const result = await run.api.playAudio(['/home/me/Music/a.oga']);
  assert.equal(result.ok, true);
  assert.equal(result.played, 1 + AUDIO_EXTENSIONS.length);
  assert.deepEqual(result.skipped, { EUNSERVED: 3 });
  assert.deepEqual(run.granted[0][1].map(file => file.path), ['/home/me/Music/a.oga', ...every.map(file => file.path)]);
  assert.deepEqual(run.delivered[0][1].files.map(file => file.name), ['a.oga', ...every.map(file => file.name)]);

  // The opened one (a link "song.flac" to "take-3.bin"): nothing handed over, nothing else plays in its place; the dialog gets its real name.
  const link = handover({
    installed: [{ id: 'audio-player', name: 'Audio Player', opens: ['audio/*'] }],
    checked: { files: [song('take-3.bin', 'audio/flac'), song('b.flac', 'audio/flac')], skipped: { ENOTAUDIO: 1 }, firstOk: true },
  });
  assert.deepEqual(await link.api.playAudio(['/home/me/Music/song.flac', '/home/me/Music/b.flac']), {
    ok: false, why: 'unserved', app: { ref: 'plugin:audio-player', name: 'Audio Player' }, name: 'take-3.bin', skipped: { ENOTAUDIO: 1, EUNSERVED: 1 },
  });
  assert.deepEqual([link.granted, link.delivered], [[], []]);
});

test('the window says what was left out: not audio, and what the app can\'t play', async () => {
  const M = await import(pathToFileURL(path.join(__dirname, '..', 'files', 'model.js')).href);
  assert.equal(M.leftOutNote({}), '');
  assert.equal(M.leftOutNote(undefined), '');
  assert.equal(M.leftOutNote({ ENOTAUDIO: 1 }), ' (1 file that isn\u2019t audio left out)', 'as before');
  assert.equal(M.leftOutNote({ ENOTAUDIO: 2, EACCES: 1 }), ' (3 files that aren\u2019t audio left out)');
  assert.equal(M.leftOutNote({ EUNSERVED: 1 }, 'Audio Player'), ' (1 file Audio Player can\u2019t play left out)');
  assert.equal(M.leftOutNote({ ENOTAUDIO: 1, EUNSERVED: 1, ETYPE: 1 }, 'Audio Player'), ' (1 file that isn\u2019t audio and 2 files Audio Player can\u2019t play left out)');
  assert.equal(M.AUDIO_NAMES, '.mp3, .flac, .ogg, .oga, .opus, .wav, .m4a or .aac');
});

// ── The album cover beside a song (Audio Player 1.5.0) ──
const { spawn, spawnSync } = require('node:child_process');
const { createFilesHost, MAX_COVER_BYTES } = require('./files-host.cjs');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0'), Buffer.alloc(64)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
/** A Files host over a home of its own (never the real one), and an album folder in it. */
function album() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-opens-cover-')));
  const home = path.join(root, 'home');
  const dir = path.join(home, 'Music', 'Album');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(home, '.config', 'atmos'), { recursive: true });
  const files = createFilesHost({
    fs, spawn, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(home, '.config', 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome: path.join(home, '.config'),
  });
  for (const name of ['01 One.flac', '02 Two.flac']) fs.writeFileSync(path.join(dir, name), Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(60)]));
  return { root, home, dir, files };
}

test('a folder\'s cover: the fixed names (any case, cover first), checked as an image; a link, text pretending, oversized, a FIFO or none: no cover', async () => {
  const { root, dir, files } = album();
  assert.equal(await files.folderCover(dir), null, 'none there');
  fs.writeFileSync(path.join(dir, 'back.jpg'), JPEG);
  fs.writeFileSync(path.join(dir, 'cover-art.jpg'), JPEG);
  assert.equal(await files.folderCover(dir), null, 'other names aren\'t covers');
  fs.writeFileSync(path.join(dir, 'Folder.PNG'), PNG);
  const folder = await files.folderCover(dir);
  assert.deepEqual([folder.path, folder.type], [path.join(dir, 'Folder.PNG'), 'image/png'], 'any case');
  assert.deepEqual([folder.dev, folder.ino], [fs.statSync(path.join(dir, 'Folder.PNG')).dev, fs.statSync(path.join(dir, 'Folder.PNG')).ino], 'pinned by device and inode');
  fs.writeFileSync(path.join(dir, 'cover.jpg'), JPEG);
  assert.equal((await files.folderCover(dir)).path, path.join(dir, 'cover.jpg'), 'cover before folder');
  // Each bad one passed over (the next name tried): a link, text named as a picture, too big, a FIFO.
  const bad = album();
  fs.writeFileSync(path.join(root, 'elsewhere.jpg'), JPEG);
  fs.symlinkSync(path.join(root, 'elsewhere.jpg'), path.join(bad.dir, 'cover.jpg'));
  fs.writeFileSync(path.join(bad.dir, 'folder.jpg'), 'just text, named as a picture');
  const big = path.join(bad.dir, 'front.jpg');
  fs.writeFileSync(big, JPEG);
  fs.truncateSync(big, MAX_COVER_BYTES + 1);
  spawnSync('mkfifo', [path.join(bad.dir, 'album.jpg')]);
  fs.writeFileSync(path.join(bad.dir, 'AlbumArt.webp'), Buffer.from('RIFF\0\0\0\0WEBPVP8 ' + '\0'.repeat(40), 'latin1'));
  const t0 = Date.now();
  const found = await bad.files.folderCover(bad.dir);
  assert.ok(Date.now() - t0 < 2000, 'a FIFO isn\'t waited on');
  assert.deepEqual([found.path, found.type], [path.join(bad.dir, 'AlbumArt.webp'), 'image/webp']);
  fs.writeFileSync(path.join(bad.dir, 'AlbumArt.webp'), 'not one either');
  assert.equal(await bad.files.folderCover(bad.dir), null);
  // Only a real folder path Files reads: not through a link, not /proc.
  fs.symlinkSync(dir, path.join(root, 'link-to-album'));
  assert.equal(await files.folderCover(path.join(root, 'link-to-album')), null);
  await assert.rejects(files.folderCover('/proc/self'), { code: 'EACCES' });
});

test('the cover is handed with its songs: granted as that one file (never its folder or what else is there), gone with them', async () => {
  const { dir, files } = album();
  fs.writeFileSync(path.join(dir, 'cover.jpg'), JPEG);
  fs.writeFileSync(path.join(dir, 'back.jpg'), JPEG);
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'liner notes');
  const { host, contexts } = await hostWithExtensions();
  const delivered = [];
  const handover = createHandover({
    entries: () => [{ kind: 'plugin', id: 'player', tier: 'first-party', manifest: { permissions: { opens: ['audio/*'] } } }],
    isEnabled: () => true, isActive: () => true, setEnabled() {},
    host: () => host,
    deliver: async (ref, payload) => { delivered.push([ref, payload]); return { handled: true }; },
    checkAudio: values => files.checkAudio(values),
    folderCover: where => files.folderCover(where),
  });
  const one = path.join(dir, '01 One.flac'), two = path.join(dir, '02 Two.flac'), cover = path.join(dir, 'cover.jpg');
  const result = await handover.playAudio([one, two]);
  assert.equal(result.ok, true);
  assert.deepEqual(delivered[0][1].files.map(file => file.cover), [{ path: cover, type: 'image/jpeg' }, { path: cover, type: 'image/jpeg' }]);
  const opened = contexts.player.opened;
  assert.deepEqual(opened.list().sort(), [one, two, cover].sort());
  const handle = await opened.open(cover);
  assert.deepEqual(await handle.readFile(), JPEG);
  await handle.close();
  for (const other of [dir, path.join(dir, 'back.jpg'), path.join(dir, 'notes.txt')]) {
    assert.ok(!opened.has(other), `not ${path.basename(other)}`);
    await assert.rejects(opened.open(other), { code: 'EACCES' });
  }
  // Kept while a song of it is; asking to keep the cover alone doesn't.
  opened.keep([two]);
  assert.deepEqual(opened.list().sort(), [two, cover].sort());
  opened.keep([cover]);
  assert.deepEqual(opened.list(), [], 'the cover never stays on its own');
  await assert.rejects(opened.open(cover), { code: 'EACCES' });
  // Let go with the songs whichever way they go: a hand-over not taken, a restart.
  await handover.playAudio([one]);
  assert.ok(opened.has(cover));
  host.releaseOpened('plugin:player', [one]);
  assert.deepEqual(opened.list(), []);
  await handover.playAudio([one, two]);
  host.dropOpened('plugin:player');
  assert.deepEqual(opened.list(), []);
  // Swapped for another file since: not the one Atmos checked.
  await handover.playAudio([one]);
  fs.renameSync(cover, path.join(dir, 'old-cover.jpg'));
  fs.writeFileSync(cover, JPEG);
  await assert.rejects(opened.open(cover), { code: 'ECHANGED' });
});
