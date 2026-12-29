'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const O = require('./files-open.cjs');
// gio as Files runs it: from the system's own folders (system-bin.cjs), never PATH.
const GIO = require('../../../js/core/system-bin.cjs').systemBin('gio');

const file = (mode = 0o644) => ({ isFile: () => true, mode });
const fifo = { isFile: () => false, mode: 0o644 };

test('gio info\'s content type is read strictly', () => {
  assert.equal(O.contentTypeOf('uri: file:///x\nattributes:\n  standard::content-type: text/plain\n'), 'text/plain');
  assert.equal(O.contentTypeOf('  standard::content-type: application/x-desktop'), 'application/x-desktop');
  assert.equal(O.contentTypeOf('  standard::content-type: $(rm -rf ~)'), null);
  assert.equal(O.contentTypeOf(''), null);
});

test('never run: programs, launchers, scripts, executables of no known type, and what isn\'t a file', () => {
  for (const type of ['application/x-desktop', 'application/x-executable', 'application/x-pie-executable', 'application/x-ms-dos-executable', 'application/x-java-archive', 'application/vnd.flatpak.ref', 'application/x-something-executable']) {
    assert.deepEqual(O.openable(type, file()), { open: false, why: 'program' }, type);
  }
  for (const type of ['text/x-shellscript', 'application/x-shellscript', 'text/x-python3', 'application/x-perl', 'text/x-msdos-batch']) {
    assert.deepEqual(O.openable(type, file()), { open: false, why: 'script' }, type);
  }
  assert.deepEqual(O.openable('application/octet-stream', file(0o755)), { open: false, why: 'program' });
  assert.deepEqual(O.openable('application/octet-stream', file(0o644)), { open: true });
  assert.deepEqual(O.openable('text/plain', fifo), { open: false, why: 'not-a-file' });
  assert.deepEqual(O.openable(null, file()), { open: false, why: 'unknown' });
  // An x bit on a document (every file on a FAT stick has one) doesn't stop it: its app opens it, nothing runs it.
  assert.deepEqual(O.openable('image/png', file(0o755)), { open: true });
  assert.deepEqual(O.openable('application/pdf', file()), { open: true });
});

test('gio info and gio mime are parsed in English whatever the user\'s locale; launched apps keep theirs', async () => {
  const calls = [];
  const userEnv = { PATH: '/usr/bin', LANG: 'tr_TR.UTF-8', LC_MESSAGES: 'tr_TR.UTF-8' };
  const execFile = (cmd, args, options, done) => {
    calls.push(['execFile', args[0], options.env]);
    done(null, args[0] === 'info'
      ? '  standard::content-type: image/png\n'
      : 'Default application for “image/png”: imv-dir.desktop\nRegistered applications:\n\timv-dir.desktop\n');
  };
  const spawn = (cmd, args, options) => {
    calls.push(['spawn', args[0], options.env]);
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => child.emit('exit', 0));
    return child;
  };
  const entryFor = id => ({ id, name: id, file: `/usr/share/applications/${id}` });
  const opener = O.createOpener({ execFile, spawn, env: userEnv, entryFor, hierarchy: () => hierarchy });
  assert.deepEqual(await opener.appsFor('/home/me/p.png', file()), { type: 'image/png', apps: [{ id: 'imv-dir.desktop', name: 'imv-dir.desktop', default: true }] });
  assert.deepEqual(await opener.openWith('/home/me/p.png', file(), 'imv-dir.desktop'), { ok: true, type: 'image/png' });
  const parsed = calls.slice(0, 4);
  assert.deepEqual(parsed.map(call => [call[0], call[1]]), [
    ['execFile', 'info'], ['execFile', 'mime'], ['execFile', 'info'], ['execFile', 'mime'],
  ]);
  for (const call of parsed) {
    assert.equal(call[2].LC_ALL, 'C');
    assert.equal(call[2].LANG, 'tr_TR.UTF-8');
  }
  const launched = calls[4];
  assert.equal(launched[0], 'spawn');
  assert.equal(launched[1], 'launch');
  assert.equal(launched[2].LC_ALL, undefined);
  assert.equal(launched[2].LANG, 'tr_TR.UTF-8');
});

test('AppImages are packages handed to a registered installer, never executed as programs by Files', () => {
  for (const type of ['application/vnd.appimage', 'application/x-iso9660-appimage', 'application/x-appimage']) {
    assert.deepEqual(O.openable(type, file()), { open: true }, type);
    assert.deepEqual(O.openable(type, file(), hierarchy), { open: true }, `${type} even under x-executable`);
  }
});

test('Open with on an AppImage lists its registered installer', async () => {
  const execFile = (cmd, args, options, done) => done(null, args[0] === 'info'
    ? '  standard::content-type: application/vnd.appimage\n'
    : 'Default application for “application/vnd.appimage”: cachyos-pi.desktop\nRegistered applications:\n\tcachyos-pi.desktop\n');
  const entryFor = id => ({ id, name: 'CachyOS Package Installer', file: `/usr/share/applications/${id}` });
  const opener = O.createOpener({ execFile, spawn: () => { throw new Error('never'); }, env: {}, entryFor, hierarchy: () => hierarchy });
  assert.deepEqual(await opener.appsFor('/home/me/game.AppImage', file()), {
    type: 'application/vnd.appimage',
    apps: [{ id: 'cachyos-pi.desktop', name: 'CachyOS Package Installer', default: true }],
  });
});

test('an AppImage with no installer of its own is asked about, never handed to an app for any program', async () => {
  const execFile = (cmd, args, options, done) => done(null, args[0] === 'info' ? '  standard::content-type: application/vnd.appimage\n' : 'No default applications for \u201capplication/vnd.appimage\u201d\n');
  const opener = O.createOpener({ execFile, spawn: () => { throw new Error('never'); }, env: {}, entryFor: () => null, hierarchy: () => hierarchy });
  assert.deepEqual(await opener.open('/home/me/game.AppImage', file()), { ok: false, type: 'application/vnd.appimage', why: 'appimage' });
  assert.deepEqual(await opener.appsFor('/home/me/game.AppImage', file()), { type: 'application/vnd.appimage', apps: [], blocked: 'appimage' });
});

// shared-mime-info's files, as update-mime-database writes them (lines from /usr/share/mime).
const SUBCLASSES = [
  'application/x-dosexec application/x-msdownload', 'application/x-msdownload application/x-executable',
  'application/vnd.appimage application/x-executable', 'application/x-iso9660-appimage application/x-executable',
  'application/x-fishscript application/x-executable', 'application/x-fishscript text/plain',
  'application/x-shellscript application/x-executable', 'application/x-shellscript text/plain', 'application/x-csh application/x-shellscript',
  'text/jscript.encode application/x-executable', 'text/x-sagemath text/x-python', 'text/x-python application/x-executable',
  'application/x-theme application/x-desktop', 'application/x-desktop text/plain',
  'application/ld+json application/json', 'application/json application/json5', 'application/json5 text/javascript', 'text/javascript application/x-executable',
  'application/pdf-ish application/pdf', 'text/markdown text/plain',
  'application/x-loop-a application/x-loop-b', 'application/x-loop-b application/x-loop-a',
].join('\n');
const ALIASES = 'application/x-ms-dos-executable application/x-msdownload\ntext/x-sh application/x-shellscript\napplication/x-made-up-exe application/x-dosexec\n';
const files = { '/usr/share/mime/subclasses': SUBCLASSES, '/usr/share/mime/aliases': ALIASES };
const readFile = file => { if (file in files) return files[file]; throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); };
const hierarchy = O.readMimeHierarchy({ XDG_DATA_DIRS: '/usr/share' }, { readFile, home: '/home/me' });

test('a type\'s parents count: a subclass of a program is a program, of a script a script (the nearest says which)', () => {
  // A DOS program: Wine opens it as the Windows program it's a subclass of (the review's V1).
  assert.deepEqual(O.openable('application/x-dosexec', file(), hierarchy), { open: false, why: 'program' });
  assert.deepEqual(O.openable('application/x-fishscript', file(), hierarchy), { open: false, why: 'script' });
  // Not in the lists at all: refused only by what they're a subclass of.
  assert.deepEqual(O.openable('text/jscript.encode', file()), { open: true }, 'by the lists alone');
  assert.deepEqual(O.openable('text/jscript.encode', file(), hierarchy), { open: false, why: 'program' });
  assert.deepEqual(O.openable('text/x-sagemath', file(), hierarchy), { open: false, why: 'script' });
  assert.deepEqual(O.openable('application/x-csh', file(), hierarchy), { open: false, why: 'script' }, 'x-shellscript is nearer than x-executable');
  assert.deepEqual(O.openable('application/x-made-up-exe', file(), hierarchy), { open: false, why: 'program' }, 'an alias followed');
  // Documents: their apps open them, as before.
  for (const type of ['application/pdf', 'application/pdf-ish', 'text/markdown', 'text/plain', 'image/png']) {
    assert.deepEqual(O.openable(type, file(), hierarchy), { open: true }, type);
  }
  // Documents filed under a script or a program: not followed up.
  for (const type of ['application/json', 'application/ld+json', 'application/json5', 'application/x-theme']) {
    assert.deepEqual(O.openable(type, file(), hierarchy), { open: true }, type);
  }
  assert.deepEqual(O.openable('text/javascript', file(), hierarchy), { open: false, why: 'script' }, 'JavaScript itself still a script');
  assert.deepEqual(O.openable('application/x-loop-a', file(), hierarchy), { open: true }, 'a loop in the files ends');
});

test('the six types the lists missed, by themselves', () => {
  for (const type of ['application/x-dosexec', 'application/x-mswinurl']) assert.deepEqual(O.openable(type, file()), { open: false, why: 'program' }, type);
  for (const type of ['application/x-fishscript', 'application/x-shar', 'text/vbscript', 'text/x-ms-regedit']) assert.deepEqual(O.openable(type, file()), { open: false, why: 'script' }, type);
});

test('the hierarchy is read where gio reads it: your data folder, then each of XDG_DATA_DIRS (or /usr/local/share and /usr/share)', () => {
  const read = [];
  const record = file => { read.push(file); throw new Error('ENOENT'); };
  O.readMimeHierarchy({ HOME: '/home/me' }, { readFile: record, home: '/elsewhere' });
  assert.deepEqual(read, ['/home/me/.local/share/mime/subclasses', '/home/me/.local/share/mime/aliases', '/usr/local/share/mime/subclasses', '/usr/local/share/mime/aliases', '/usr/share/mime/subclasses', '/usr/share/mime/aliases']);
  read.length = 0;
  O.readMimeHierarchy({ XDG_DATA_HOME: '/data', XDG_DATA_DIRS: '/opt/share:relative:/usr/share' }, { readFile: record, home: '/home/me' });
  assert.deepEqual(read.filter(each => each.endsWith('subclasses')), ['/data/mime/subclasses', '/opt/share/mime/subclasses', '/usr/share/mime/subclasses'], 'a relative folder isn\'t one');
  // What each folder says is added to the rest.
  const more = { '/home/me/.local/share/mime/subclasses': 'application/x-mine application/x-executable\n', ...files };
  const merged = O.readMimeHierarchy({ XDG_DATA_DIRS: '/usr/share' }, { readFile: each => { if (each in more) return more[each]; throw new Error('ENOENT'); }, home: '/home/me' });
  assert.deepEqual(O.openable('application/x-mine', file(), merged), { open: false, why: 'program' });
  assert.deepEqual(O.openable('application/x-dosexec', file(), merged), { open: false, why: 'program' });
  assert.deepEqual([...merged.parents.get('application/x-fishscript')], ['application/x-executable', 'text/plain']);
});

test('the opener reads the hierarchy once, with the apps\' environment, and never hands a subclass of a program to gio', async () => {
  const calls = [];
  const execFile = (cmd, args, options, done) => { calls.push(['execFile', cmd, args]); done(null, args[0] === 'info' ? '  standard::content-type: application/x-dosexec\n' : ''); };
  const spawn = (...args) => { calls.push(['spawn', ...args]); throw new Error('never'); };
  let reads = 0;
  const opener = O.createOpener({ execFile, spawn, env: {}, hierarchy: () => { reads++; return hierarchy; } });
  assert.deepEqual(await opener.open('/home/me/setup.png', file()), { ok: false, type: 'application/x-dosexec', why: 'program' });
  assert.deepEqual(await opener.appsFor('/home/me/setup.png', file()), { type: 'application/x-dosexec', apps: [], blocked: 'program' });
  assert.deepEqual(await opener.openWith('/home/me/setup.png', file(), 'wine.desktop'), { ok: false, type: 'application/x-dosexec', why: 'program' });
  assert.equal(reads, 1);
  assert.equal(calls.filter(call => call[0] === 'spawn' || call[2][0] === 'mime').length, 0);
});

const { spawnSync } = require('node:child_process');
const hasGio = spawnSync('sh', ['-c', 'command -v gio']).status === 0 && require('node:fs').existsSync('/usr/share/mime/subclasses');
test('with this computer\'s gio and shared-mime-info: a crafted DOS program (MZ, its word at 24 below 64) is x-dosexec, and never opened', { skip: !hasGio && 'gio or /usr/share/mime missing' }, async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'atmos-open-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bytes = Buffer.alloc(128);
  bytes.write('MZ', 0, 'latin1');
  for (const name of ['setup.exe', 'game']) fs.writeFileSync(path.join(dir, name), bytes);
  const opener = O.createOpener({ execFile: require('node:child_process').execFile, spawn: () => { throw new Error('never'); }, env: { PATH: process.env.PATH, HOME: dir, XDG_DATA_DIRS: '/usr/local/share:/usr/share' } });
  for (const name of ['setup.exe', 'game']) {
    const real = Buffer.from(path.join(dir, name), 'utf8').toString('latin1');
    assert.equal(await opener.typeOf(real), 'application/x-dosexec', name);
    assert.deepEqual(await opener.open(real, fs.statSync(path.join(dir, name))), { ok: false, type: 'application/x-dosexec', why: 'program' }, name);
  }
});

function fakes({ type = 'image/png', status = 0 } = {}) {
  const calls = [];
  const execFile = (cmd, args, options, done) => { calls.push(['execFile', cmd, args, options.env]); done(null, `  standard::content-type: ${type}\n`); };
  const spawn = (cmd, args, options) => {
    calls.push(['spawn', cmd, args, options]);
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => child.emit('exit', status));
    return child;
  };
  return { calls, opener: O.createOpener({ execFile, spawn, env: { PATH: '/usr/bin' }, hierarchy: () => hierarchy }) };
}

test('open: gio\'s type first, then gio open with the file as a URI, detached, no shell', async () => {
  const { calls, opener } = fakes();
  const name = Buffer.from('/home/me/a b\xff.png', 'latin1').toString('latin1');
  assert.deepEqual(await opener.open(name, file()), { ok: true, type: 'image/png' });
  assert.ok(GIO.startsWith('/'));
  assert.deepEqual(calls[0].slice(0, 3), ['execFile', GIO, ['info', '--attributes=standard::content-type', '--', 'file:///home/me/a%20b%FF.png']]);
  assert.deepEqual(calls[1].slice(0, 3), ['spawn', GIO, ['open', '--', 'file:///home/me/a%20b%FF.png']]);
  assert.equal(calls[1][3].detached, true);
  assert.equal(calls[1][3].shell, undefined);
});

test('open: a program is never handed to gio open; no app for a type says so', async () => {
  const program = fakes({ type: 'application/x-desktop' });
  assert.deepEqual(await program.opener.open('/home/me/evil.png', file()), { ok: false, type: 'application/x-desktop', why: 'program' });
  assert.equal(program.calls.filter(call => call[0] === 'spawn').length, 0);
  const none = fakes({ type: 'text/plain', status: 2 });
  assert.deepEqual(await none.opener.open('/home/me/notes.txt', file()), { ok: false, type: 'text/plain', code: 'ENOAPP' });
});

test('apps start without the terminal\'s own variables', () => {
  assert.deepEqual(O.appEnv({ PATH: '/usr/bin', TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Atmos', HOME: '/home/me' }), { PATH: '/usr/bin', HOME: '/home/me' });
});

test('routing by name: Atmos\'s viewer for what Chromium draws, the music player for audio, else the desktop\'s app', () => {
  for (const name of ['a.jpg', 'b.PNG', 'c.webp', 'd.gif', 'e.svg', 'f.avif', 'g.mp4', 'h.mkv', 'i.webm', 'j.mov']) assert.equal(O.route(name), 'viewer', name);
  for (const name of ['a.mp3', 'b.flac', 'c.ogg', 'd.opus', 'e.wav', 'f.m4a']) assert.equal(O.route(name), 'audio', name);
  for (const name of ['a.tiff', 'b.heic', 'c.cr2', 'd.psd', 'e.avi', 'f.wmv', 'g.pdf', 'h.txt', 'i.desktop', 'j.sh', '.jpg', 'noext']) assert.equal(O.route(name), 'system', name);
});

test('the window\'s routing and the main process\'s are the same lists', async () => {
  const { pathToFileURL } = require('node:url');
  const M = await import(pathToFileURL(require('node:path').join(__dirname, '..', 'model.js')).href);
  assert.deepEqual([...M.OPEN_ROUTES.viewer].sort(), [...O.VIEWER_EXTENSIONS].sort());
  assert.deepEqual([...M.OPEN_ROUTES.audio].sort(), [...O.AUDIO_EXTENSIONS].sort());
});

test('gio mime\'s apps: the default first, desktop ids only', () => {
  const output = 'Default application for “image/png”: imv-dir.desktop\nRegistered applications:\n\timv-dir.desktop\n\timv.desktop\n\t../../evil.desktop\n\t$(x).desktop\nRecommended applications:\n\timv-dir.desktop\n';
  assert.deepEqual(O.parseGioMime(output), { default: 'imv-dir.desktop', registered: ['imv-dir.desktop', 'imv.desktop'] });
  assert.deepEqual(O.parseGioMime('No default applications for “video/mp4”\n'), { default: null, registered: [] });
  assert.deepEqual(O.parseGioMime('Default application for “x/y”: a.desktop\nRegistered applications:\n\tb.desktop\n'), { default: 'a.desktop', registered: ['a.desktop', 'b.desktop'] });
});

function withApps({ type = 'image/png', mime = 'Default application for “image/png”: imv-dir.desktop\nRegistered applications:\n\timv-dir.desktop\n\tgone.desktop\n', status = 0 } = {}) {
  const calls = [];
  const execFile = (cmd, args, options, done) => {
    calls.push(['execFile', cmd, args]);
    done(null, args[0] === 'info' ? `  standard::content-type: ${type}\n` : mime);
  };
  const spawn = (cmd, args, options) => {
    calls.push(['spawn', cmd, args, options]);
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => child.emit('exit', status));
    return child;
  };
  const entryFor = id => (id === 'imv-dir.desktop' ? { id, name: 'imv-dir', file: '/usr/share/applications/imv-dir.desktop' } : null);
  return { calls, opener: O.createOpener({ execFile, spawn, env: {}, entryFor, hierarchy: () => hierarchy }) };
}

test('Open with: the apps gio has for the type (those with a desktop file here), started with gio launch', async () => {
  const { calls, opener } = withApps();
  assert.deepEqual(await opener.appsFor('/home/me/p.png', file()), { type: 'image/png', apps: [{ id: 'imv-dir.desktop', name: 'imv-dir', default: true }] });
  assert.deepEqual(calls.find(call => call[2][0] === 'mime').slice(1), [GIO, ['mime', '--', 'image/png']]);
  assert.deepEqual(await opener.openWith('/home/me/p.png', file(), 'imv-dir.desktop'), { ok: true, type: 'image/png' });
  const launch = calls.find(call => call[0] === 'spawn');
  assert.deepEqual(launch.slice(1, 3), [GIO, ['launch', '/usr/share/applications/imv-dir.desktop', 'file:///home/me/p.png']]);
  assert.equal(launch[3].detached, true);
});

test('a picture opens in Files\' viewer when that\'s its default, or nothing is; another app set, there', async () => {
  const first = app => O.createOpener({ spawn: null, env: {}, hierarchy: () => hierarchy, execFile: (cmd, args, options, done) => done(null, args[0] === 'info' ? '  standard::content-type: image/png\n'
    : app ? `Default application for \u201cimage/png\u201d: ${app}\nRegistered applications:\n\timv.desktop\n` : 'No default applications for \u201cimage/png\u201d\n') }).viewerFirst('/home/me/p.png');
  assert.equal(await first('atmos-viewer.desktop'), true);
  assert.equal(await first(null), true);
  assert.equal(await first('imv.desktop'), false);
});

test('open: Files\' own viewer as the type\'s app (it couldn\'t show it, and asks here): the next app, or none; never itself again', async () => {
  const made = registered => {
    const spawned = [];
    const execFile = (cmd, args, options, done) => done(null, args[0] === 'info' ? '  standard::content-type: image/png\n'
      : `Default application for \u201cimage/png\u201d: atmos-viewer.desktop\nRegistered applications:\n${registered.map(id => `\t${id}\n`).join('')}`);
    const spawn = (cmd, args) => { spawned.push(args); const child = new EventEmitter(); child.unref = () => {}; setImmediate(() => child.emit('exit', 0)); return child; };
    const entryFor = id => ({ id, name: id, file: `/usr/share/applications/${id}` });
    return { spawned, opener: O.createOpener({ execFile, spawn, env: {}, entryFor, execFor: () => null, hierarchy: () => hierarchy }) };
  };
  const other = made(['imv.desktop']);
  assert.deepEqual(await other.opener.open('/home/me/p.png', file()), { ok: true, type: 'image/png' });
  assert.deepEqual(other.spawned, [['launch', '/usr/share/applications/imv.desktop', 'file:///home/me/p.png']]);
  const alone = made([]);
  assert.deepEqual(await alone.opener.open('/home/me/p.png', file()), { ok: false, type: 'image/png', code: 'ENOAPP' });
  assert.deepEqual(alone.spawned, []);
});

test('Open with: never an app gio doesn\'t have for the type, never for a program or a script', async () => {
  const { calls, opener } = withApps();
  assert.deepEqual(await opener.openWith('/home/me/p.png', file(), 'org.gnome.Terminal.desktop'), { ok: false, type: 'image/png', code: 'ENOAPP' });
  assert.deepEqual(await opener.openWith('/home/me/p.png', file(), 'gone.desktop'), { ok: false, type: 'image/png', code: 'ENOAPP' });
  const program = withApps({ type: 'application/x-desktop' });
  assert.deepEqual(await program.opener.appsFor('/home/me/x.png', file()), { type: 'application/x-desktop', apps: [], blocked: 'program' });
  assert.deepEqual(await program.opener.openWith('/home/me/x.png', file(), 'imv-dir.desktop'), { ok: false, type: 'application/x-desktop', why: 'program' });
  const script = withApps({ type: 'text/x-shellscript' });
  assert.equal((await script.opener.appsFor('/home/me/a.sh', file())).blocked, 'script');
  assert.equal([...calls, ...program.calls, ...script.calls].filter(call => call[0] === 'spawn').length, 0);
});

test('Wine\'s own types are programs: winemenubuilder gives them no parent type', () => {
  for (const type of ['application/x-wine-extension-hta', 'application/x-wine-extension-wsf', 'application/x-wine-extension-msp', 'application/x-wine-extension-vbs']) {
    assert.deepEqual(O.openable(type, file()), { open: false, why: 'program' }, type);
  }
  assert.deepEqual(O.openable('application/x-winery', file()), { open: true });
});

test('an app that runs what it\'s given: Wine, a Windows script host, an interpreter with the file as its script', () => {
  for (const exec of ['wine start /ProgIDOpen htafile %f', '/usr/bin/wine64 %f', 'env WINEPREFIX=/home/me/.wine wine start /ProgIDOpen wsffile %f', 'mshta.exe %u', 'WINEDEBUG=-all wine-stable %F',
    'python3 %f', '/usr/bin/perl -w %f', 'java -jar %f', 'sh -c "wine start /unix %f"', 'env -u DISPLAY node %U']) {
    assert.equal(O.handlerRuns(exec), true, exec);
  }
  for (const exec of ['imv-dir %f', 'evince %U', 'python3 /usr/bin/meld %F', 'env GDK_BACKEND=x11 gimp %U', 'sh -c "exec okular %f"', 'flatpak run org.gnome.Loupe %U', 'winebrowser %u', '', 'java -Dx=y -cp /opt/app.jar Main %f']) {
    assert.equal(O.handlerRuns(exec), false, exec);
  }
  assert.deepEqual(O.execArgs('a "b c" "d\\"e" f'), ['a', 'b c', 'd"e', 'f']);
});

test('open and Open with: never through an app that runs the file, whatever its type', async () => {
  const calls = [];
  const execFile = (cmd, args, options, done) => done(null, args[0] === 'info' ? '  standard::content-type: application/x-hta-like\n' : 'Default application for “application/x-hta-like”: wine-extension-hta.desktop\nRegistered applications:\n\twine-extension-hta.desktop\n\timv.desktop\n');
  const spawn = (...args) => { calls.push(args); throw new Error('never'); };
  const entryFor = id => ({ id, name: id, file: `/home/me/.local/share/applications/${id}` });
  const execFor = id => (id === 'wine-extension-hta.desktop' ? 'wine start /ProgIDOpen htafile %f' : 'imv %f');
  const opener = O.createOpener({ execFile, spawn, env: {}, entryFor, execFor, hierarchy: () => hierarchy });
  assert.deepEqual(await opener.open('/home/me/invoice.hta', file()), { ok: false, type: 'application/x-hta-like', why: 'program' });
  assert.deepEqual(await opener.openWith('/home/me/invoice.hta', file(), 'wine-extension-hta.desktop'), { ok: false, type: 'application/x-hta-like', why: 'program' });
  assert.deepEqual((await opener.appsFor('/home/me/invoice.hta', file())).apps.map(app => app.id), ['imv.desktop']);
  assert.equal(calls.length, 0);
});
