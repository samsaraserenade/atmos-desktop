'use strict';
// A folder from another app (atmos-viewer.desktop): through the control channel
// (session-control.cjs open-folder), checked by the Files host.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { readCommands, openFolderOf } = require('../../../js/core/session-control.cjs');
const { createFilesHost } = require('./files-host.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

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
  const root = fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-files-open-folder-')));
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
