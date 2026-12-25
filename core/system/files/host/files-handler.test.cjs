'use strict';
// Atmos Files as the folder handler (files-handler.cjs, 0d): the desktop
// entry, xdg-mime's default (noted before, given back after), only that one
// file removed; a folder from another app through the control channel
// (session-control.cjs open-folder), checked by the Files host. xdg-mime runs
// for real, with HOME and every XDG folder in a temporary folder: never yours.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn, spawnSync } = require('node:child_process');
const { desktopEntry, createFolderHandler, DESKTOP_ID, MARK } = require('./files-handler.cjs');
const { readCommands, openFolderOf } = require('../../../js/core/session-control.cjs');
const { createFilesHost } = require('./files-host.cjs');
const { cleanPrefs } = require('./files-prefs.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const hasXdgMime = spawnSync('sh', ['-c', 'command -v xdg-mime']).status === 0;

/** A home of its own: every XDG folder in it, a "Nautilus" the default for folders before. */
function sandboxHome() {
  const root = fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-files-handler-')));
  const env = {
    PATH: '/usr/bin:/bin', HOME: path.join(root, 'home'),
    XDG_CONFIG_HOME: path.join(root, 'home', '.config'), XDG_DATA_HOME: path.join(root, 'home', '.local', 'share'),
    XDG_CONFIG_DIRS: path.join(root, 'etc-xdg'), XDG_DATA_DIRS: path.join(root, 'usr-share'),
  };
  for (const dir of [env.XDG_CONFIG_HOME, path.join(env.XDG_DATA_HOME, 'applications'), env.XDG_CONFIG_DIRS, path.join(env.XDG_DATA_DIRS, 'applications')]) fs.mkdirSync(dir, { recursive: true });
  // xdg-mime counts an app only if its program is there: stand-ins that are (true, and an atmos-control of the test's own).
  fs.writeFileSync(path.join(env.XDG_DATA_DIRS, 'applications', 'org.gnome.Nautilus.desktop'), '[Desktop Entry]\nType=Application\nName=Files\nExec=/usr/bin/true %U\nMimeType=inode/directory;\n');
  const control = path.join(root, 'bin', 'atmos-control');
  fs.mkdirSync(path.dirname(control));
  fs.writeFileSync(control, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(env.XDG_CONFIG_HOME, 'mimeapps.list'), '[Default Applications]\ninode/directory=org.gnome.Nautilus.desktop\ntext/plain=gedit.desktop\n');
  const calls = [];
  const spy = (file, args, options, callback) => { calls.push({ file, args: [...args], shell: options?.shell }); return execFile(file, args, options, callback); };
  const handler = createFolderHandler({ fs, execFile: spy, dataHome: env.XDG_DATA_HOME, env, control });
  return { root, env, handler, calls, control, file: path.join(env.XDG_DATA_HOME, 'applications', DESKTOP_ID) };
}

test('the desktop entry: folders (inode/directory) to atmos-control open-folder %U, hidden from menus, marked as Atmos\'s', () => {
  const entry = desktopEntry('/usr/local/bin/atmos-control');
  assert.match(entry, /^\[Desktop Entry\]\nType=Application\n/);
  assert.ok(entry.includes('\nExec=/usr/local/bin/atmos-control open-folder %U\n'));
  assert.ok(entry.includes('\nMimeType=inode/directory;\n'));
  assert.ok(entry.includes('\nNoDisplay=true\n') && entry.includes(`\n${MARK}\n`));
  for (const bad of ['atmos-control', '/usr/bin/atmos control', '/x;rm -rf ~', '/x$(id)', '/x\nExec=evil']) assert.throws(() => desktopEntry(bad), { code: 'EINVAL' }, bad);
});

test('on: the entry written, the default before noted, Atmos Files the default; off: that one given back, only its file removed', { skip: !hasXdgMime && 'no xdg-mime' }, async () => {
  const { env, handler, calls, file, control } = sandboxHome();
  assert.deepEqual(await handler.state(), { installed: false, isDefault: false, current: 'org.gnome.Nautilus.desktop' });
  const { previous } = await handler.install();
  assert.equal(previous, 'org.gnome.Nautilus.desktop');
  assert.equal(fs.readFileSync(file, 'utf8'), desktopEntry(control));
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  assert.deepEqual(await handler.state(), { installed: true, isDefault: true, current: DESKTOP_ID });
  const list = fs.readFileSync(path.join(env.XDG_CONFIG_HOME, 'mimeapps.list'), 'utf8');
  assert.match(list, /inode\/directory=atmos-files\.desktop/);
  assert.match(list, /text\/plain=gedit\.desktop/, 'the other defaults left as they were');
  fs.writeFileSync(path.join(env.XDG_DATA_HOME, 'applications', 'mine.desktop'), '[Desktop Entry]\nName=Yours\n');
  const after = await handler.uninstall(previous);
  assert.deepEqual(after, { restored: true, removed: true });
  assert.equal(fs.existsSync(file), false);
  assert.ok(fs.existsSync(path.join(env.XDG_DATA_HOME, 'applications', 'mine.desktop')), 'nothing else in the folder touched');
  assert.deepEqual(await handler.state(), { installed: false, isDefault: false, current: 'org.gnome.Nautilus.desktop' });
  // Only xdg-mime, as an argument array of fixed words and a checked desktop file's name; never a shell.
  assert.ok(calls.length >= 4);
  for (const call of calls) {
    assert.equal(call.file, 'xdg-mime');
    assert.ok(!call.shell);
    assert.ok(['query default inode/directory', `default ${DESKTOP_ID} inode/directory`, 'default org.gnome.Nautilus.desktop inode/directory'].includes(call.args.join(' ')), call.args.join(' '));
  }
});

test('off when something else became the default meanwhile: that one stays; nothing noted: nothing given back', { skip: !hasXdgMime && 'no xdg-mime' }, async () => {
  const { env, handler, file } = sandboxHome();
  await handler.install();
  fs.writeFileSync(path.join(env.XDG_DATA_DIRS, 'applications', 'thunar.desktop'), '[Desktop Entry]\nType=Application\nName=Thunar\nExec=/usr/bin/true %U\nMimeType=inode/directory;\n');
  fs.writeFileSync(path.join(env.XDG_CONFIG_HOME, 'mimeapps.list'), '[Default Applications]\ninode/directory=thunar.desktop\n');
  assert.deepEqual(await handler.uninstall('org.gnome.Nautilus.desktop'), { restored: false, removed: true });
  assert.match(fs.readFileSync(path.join(env.XDG_CONFIG_HOME, 'mimeapps.list'), 'utf8'), /inode\/directory=thunar\.desktop/);
  await handler.install();
  assert.deepEqual(await handler.uninstall(null), { restored: false, removed: true });
  assert.equal(fs.existsSync(file), false);
});

test('never over a file of that name that isn\'t Atmos\'s (nor removes one); not without atmos-control', { skip: !hasXdgMime && 'no xdg-mime' }, async () => {
  const { env, handler, file } = sandboxHome();
  fs.writeFileSync(file, '[Desktop Entry]\nName=Someone else\'s\n');
  await assert.rejects(handler.install(), { code: 'EEXIST' });
  assert.deepEqual(await handler.uninstall('org.gnome.Nautilus.desktop'), { restored: false, removed: false });
  assert.equal(fs.readFileSync(file, 'utf8'), '[Desktop Entry]\nName=Someone else\'s\n');
  fs.renameSync(file, `${file}.theirs`);
  fs.symlinkSync(`${file}.theirs`, file);
  await assert.rejects(handler.install(), { code: 'EEXIST' }, 'a link in its place isn\'t written through');
  const none = createFolderHandler({ fs, execFile, dataHome: env.XDG_DATA_HOME, env, control: null });
  await assert.rejects(none.install(), { code: 'ENOCONTROL' });
});

test('the switch kept in Files\' settings: off by default, the default before only as a desktop file\'s name', () => {
  assert.deepEqual(cleanPrefs({}).handler, { on: false, previous: null });
  assert.deepEqual(cleanPrefs({ handler: { on: true, previous: 'org.gnome.Nautilus.desktop' } }).handler, { on: true, previous: 'org.gnome.Nautilus.desktop' });
  for (const bad of ['../../evil.desktop', 'x.desktop; rm', 'nautilus', '-x.desktop', 42]) assert.equal(cleanPrefs({ handler: { on: true, previous: bad } }).handler.previous, null, String(bad));
});

test('the control channel: one open-folder line, a file:// URI or an absolute path; nothing else rides along', () => {
  const { commands } = readCommands('open-folder file:///home/me/My%20Music\nopen-folder /home/me/Docs\nnext\n');
  assert.deepEqual(commands, ['open-folder file:///home/me/My%20Music', 'open-folder /home/me/Docs', 'next']);
  assert.equal(openFolderOf(commands[0]), 'file:///home/me/My%20Music');
  assert.equal(openFolderOf(commands[1]), '/home/me/Docs');
  assert.equal(openFolderOf('next'), null);
  for (const bad of ['open-folder https://evil.example/', 'open-folder relative/path', 'open-folder ', 'open-folder\tfile:///x', `open-folder /${'a'.repeat(9000)}`, 'open-folder /a\u0007b', 'OPEN-FOLDER /x']) {
    assert.deepEqual(readCommands(`${bad}\n`).commands, [], JSON.stringify(bad.slice(0, 40)));
  }
  // A long one arriving in pieces is put together.
  const long = `open-folder file:///${'x'.repeat(5000)}`;
  const first = readCommands(long.slice(0, 3000));
  assert.deepEqual(readCommands(`${long.slice(3000)}\n`, first.rest).commands, [long]);
});

test('a folder from another app, checked as any path Files reads: a folder, a file\'s folder; not /proc, not what isn\'t there', async () => {
  const root = fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-files-handler-host-')));
  const home = path.join(root, 'home');
  for (const dir of ['Music/Albums', '.config/atmos']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  fs.writeFileSync(path.join(home, 'Music', 'song.flac'), 'fLaC');
  fs.symlinkSync(path.join(home, 'Music'), path.join(home, 'Tunes'));
  const host = createFilesHost({
    fs, spawn, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(home, '.config', 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome: path.join(home, '.config'),
  });
  const bytes = text => Buffer.from(text, 'utf8').toString('latin1');
  assert.equal(await host.folderToOpen(bytes(path.join(home, 'Music', 'Albums'))), path.join(home, 'Music', 'Albums'));
  assert.deepEqual(await host.folderToOpen(bytes(path.join(home, 'Music', 'song.flac'))), { folder: path.join(home, 'Music'), select: 'song.flac' }, 'a file: its folder, and which');
  assert.equal(await host.folderToOpen(bytes(`${path.join(home, 'Music')}/../Music/./Albums/`)), path.join(home, 'Music', 'Albums'), 'normalised');
  assert.equal(await host.folderToOpen(bytes(path.join(home, 'Tunes'))), path.join(home, 'Tunes'), 'a link to a folder: shown as asked');
  for (const [bad, code] of [['/proc/self', 'EACCES'], [path.join(home, 'gone'), 'ENOENT'], ['relative', 'EINVAL'], ['/a\0b', 'EINVAL'], [42, 'EINVAL']]) {
    await assert.rejects(host.folderToOpen(typeof bad === 'string' ? bytes(bad) : bad), { code }, String(bad));
  }
});
