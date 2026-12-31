'use strict';
// Atmos Files' drag and drop (files-drop.cjs, 0d): what a drop may hold
// (Files' own items by device and inode, another app's file:// URIs only),
// checked in the main process, then the same plan, paste, Trash and undo as
// the keys. The window's side: e2e files.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { createFilesHost } = require('./files-host.cjs');
const { droppedPath, uriList } = require('./files-drop.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const owner = { key: 11 };
const other = { key: 12 };
const uri = where => pathToFileURL(where).href;
function setup() {
  const root = fs.realpathSync(tempDir(path.join(os.tmpdir(), 'atmos-files-drop-')));
  const home = path.join(root, 'home');
  for (const dir of ['Documents/Taxes', 'Pictures', '.config/atmos', '.cache/thumbnails', '.cache/atmos']) fs.mkdirSync(path.join(home, dir), { recursive: true });
  fs.writeFileSync(path.join(home, 'Documents', 'notes.txt'), 'notes');
  fs.writeFileSync(path.join(home, 'Documents', 'Taxes', 'receipt.pdf'), '%PDF');
  fs.writeFileSync(path.join(home, '.config', 'atmos', 'secrets.json'), '{"key":"never given"}');
  fs.writeFileSync(path.join(home, '.cache', 'atmos', 'weather'), 'sunny');
  const host = createFilesHost({
    fs, spawn, procIo: () => null, home, user: os.userInfo().username, uid: process.getuid(),
    userData: path.join(home, '.config', 'atmos'), thumbnails: path.join(home, '.cache', 'thumbnails'),
    dataHome: path.join(home, '.local', 'share'), configHome: path.join(home, '.config'),
  });
  const idOf = where => { const stat = fs.lstatSync(where); return `${stat.dev}:${stat.ino}`; };
  return { root, home, host, idOf };
}
const codeOf = async promise => { try { await promise; return 'ok'; } catch (error) { return error.code; } };

test('the move or copy: same drive moves, another copies; Ctrl copies, Shift moves (the window\'s rule)', async () => {
  const M = await import(pathToFileURL(path.join(__dirname, '..', 'model.js')).href);
  assert.equal(M.dropMode({ sameDevice: true }), 'move');
  assert.equal(M.dropMode({ sameDevice: false }), 'copy');
  assert.equal(M.dropMode({ sameDevice: true, ctrl: true }), 'copy');
  assert.equal(M.dropMode({ sameDevice: false, shift: true }), 'move');
  assert.equal(M.dropMode({ sameDevice: false, ctrl: true, shift: true }), 'copy', 'Ctrl first');
  assert.equal(M.dropMode({ sameDevice: null }), null, 'not known yet: asked on the drop');
  // Out to other apps: the files' paths as file:// URIs (bytes percent-encoded), nothing else.
  assert.equal(M.fileUri('/home/me/My Café/a#1.txt'), 'file:///home/me/My%20Caf%C3%A9/a%231.txt');
  assert.equal(M.fileUri({ bytes: Buffer.from('/x/\xff', 'latin1').toString('base64') }), 'file:///x/%FF');
  assert.deepEqual(M.uriList('# a comment\r\nfile:///a\r\n\r\nfile:///b c\n'), ['file:///a', 'file:///b c']);
});

test('dropped URIs: file:// of an absolute local path only; web addresses, text, another host, a NUL refused', () => {
  assert.equal(droppedPath('file:///home/me/a%20b.txt'), '/home/me/a b.txt');
  assert.equal(droppedPath('file://localhost/home/me/x'), '/home/me/x');
  assert.equal(droppedPath('file:///home/me/caf%C3%A9'), Buffer.from('/home/me/café').toString('latin1'), 'bytes, as the file system has them');
  for (const bad of ['https://example.com/a.txt', 'http://x/', 'ftp://x/y', 'smb://server/share/x', 'file://server/share/x', 'file:relative', '/home/me/plain-path', 'just some text',
    'file:///a%00b', 'file:///a%zz', 'javascript:alert(1)', 'data:text/plain,hi', 'file:///with space', 'file:///a\nfile:///b', '', 42, 'file:///' + 'a'.repeat(9000)]) {
    assert.equal(droppedPath(bad), null, String(bad).slice(0, 40));
  }
  assert.deepEqual(uriList('file:///a\n#x\nhttps://y\n'), ['file:///a', 'https://y']);
});

test('a drop from another app: one URI that isn\'t a local file and nothing is taken; Atmos\'s own data and cache never given; missing said', async () => {
  const { home, host } = setup();
  const docs = path.join(home, 'Documents');
  const pics = path.join(home, 'Pictures');
  assert.equal(await codeOf(host.dropSources(owner, { uris: [uri(path.join(docs, 'notes.txt')), 'https://example.com/notes.txt'] }, pics)), 'ENOTLOCAL');
  assert.equal(await codeOf(host.dropSources(owner, { uris: ['some dragged text'] }, pics)), 'ENOTLOCAL');
  assert.equal(await codeOf(host.dropSources(owner, { uris: [uri(path.join(home, '.config', 'atmos', 'secrets.json'))] }, pics)), 'ENOGIVE');
  assert.equal(await codeOf(host.dropSources(owner, { uris: [uri(path.join(home, '.config', 'atmos'))] }, pics)), 'ENOGIVE');
  assert.equal(await codeOf(host.dropSources(owner, { uris: [uri(path.join(home, '.cache', 'atmos', 'weather'))] }, pics)), 'ENOGIVE');
  assert.equal(await codeOf(host.dropSources(owner, { uris: [uri('/proc/self/environ')] }, pics)), 'EACCES');
  assert.equal(await codeOf(host.dropSources(owner, { uris: [uri(path.join(docs, 'gone.txt'))] }, pics)), 'ENOENT');
  assert.equal(await codeOf(host.dropSources(owner, { uris: [] }, pics)), 'EINVAL');
  assert.equal(await codeOf(host.dropSources(owner, { uris: Array.from({ length: 10001 }, () => uri(path.join(docs, 'notes.txt'))) }, pics)), 'ELIMIT', 'said as too many');
  // Into a folder Files doesn't write in: refused there, before anything.
  assert.equal(await codeOf(host.dropSources(owner, { uris: [uri(path.join(docs, 'notes.txt'))] }, '/etc')), 'EACCES');
  assert.equal(await codeOf(host.dropSources(owner, { uris: [uri(path.join(docs, 'notes.txt'))] }, path.join(home, '.config', 'atmos'))), 'EACCES');
  // Nor is a paste a way round: copying Atmos's data out is refused too.
  assert.equal(await codeOf(host.plan(owner, [path.join(home, '.config', 'atmos', 'secrets.json')], pics, 'copy')), 'ENOGIVE');
  // A good one: the path checked here, the drop then known by its id alone.
  const checked = await host.dropSources(owner, { uris: [uri(path.join(docs, 'notes.txt'))] }, pics);
  assert.deepEqual([checked.count, checked.sameDevice, typeof checked.id], [1, true, 'string']);
});

test('Files\' own items: each must still be the one the window showed (device and inode); a link is the link, not where it points', async () => {
  const { home, host, idOf } = setup();
  const docs = path.join(home, 'Documents');
  const notes = path.join(docs, 'notes.txt');
  const shown = idOf(notes);
  fs.renameSync(notes, path.join(docs, 'old-notes.txt'));
  fs.writeFileSync(notes, 'something else, same name');
  assert.equal(await codeOf(host.dropSources(owner, { items: [{ path: notes, id: shown }] }, path.join(home, 'Pictures'))), 'ECHANGED');
  assert.equal(await codeOf(host.dropSources(owner, { items: [{ path: notes }] }, path.join(home, 'Pictures'))), 'EINVAL');
  fs.symlinkSync(path.join(home, '.config', 'atmos', 'secrets.json'), path.join(docs, 'link-to-secrets'));
  const link = await host.dropSources(owner, { items: [{ path: path.join(docs, 'link-to-secrets'), id: idOf(path.join(docs, 'link-to-secrets')) }] }, path.join(home, 'Pictures'));
  const plan = await host.dropPlan(owner, link.id, 'copy');
  await host.paste(owner, plan.id, {}, () => {});
  assert.ok(fs.lstatSync(path.join(home, 'Pictures', 'link-to-secrets')).isSymbolicLink(), 'copied as the link it is');
});

test('a drop is acted on once, by the window that made it; into itself or its own folder inside it refused', async () => {
  const { home, host, idOf } = setup();
  const docs = path.join(home, 'Documents');
  const taxes = path.join(docs, 'Taxes');
  const checked = await host.dropSources(owner, { items: [{ path: taxes, id: idOf(taxes) }] }, path.join(home, 'Pictures'));
  assert.equal(await codeOf(host.dropPlan(other, checked.id, 'move')), 'EINVAL', 'another window\'s');
  await host.dropPlan(owner, checked.id, 'move');
  assert.equal(await codeOf(host.dropPlan(owner, checked.id, 'move')), 'EINVAL', 'once');
  assert.equal(await codeOf(host.dropTrash(owner, checked.id)), 'EINVAL');
  for (const into of [taxes, path.join(taxes)]) {
    const self = await host.dropSources(owner, { items: [{ path: taxes, id: idOf(taxes) }] }, into);
    assert.equal(await codeOf(host.dropPlan(owner, self.id, 'move')), 'EINVAL', 'onto itself');
  }
  fs.mkdirSync(path.join(taxes, '2026'));
  const child = await host.dropSources(owner, { items: [{ path: taxes, id: idOf(taxes) }] }, path.join(taxes, '2026'));
  assert.equal(await codeOf(host.dropPlan(owner, child.id, 'copy')), 'EINVAL', 'into its own folder');
});

test('dropped into a folder: the same plan as a paste (a name in the way asked about), moved, then undone', async () => {
  const { home, host, idOf } = setup();
  const docs = path.join(home, 'Documents');
  const pics = path.join(home, 'Pictures');
  const notes = path.join(docs, 'notes.txt');
  fs.writeFileSync(path.join(pics, 'notes.txt'), 'already here');
  const checked = await host.dropSources(owner, { items: [{ path: notes, id: idOf(notes) }] }, pics);
  assert.equal(checked.sameDevice, true);
  const plan = await host.dropPlan(owner, checked.id, 'move');
  assert.deepEqual(plan.items.map(item => [item.name, item.conflict]), [['notes.txt', true]], 'what\'s in the way, for Replace / Keep both / Skip');
  const results = await host.paste(owner, plan.id, { all: 'keep-both' }, () => {});
  assert.equal(results[0].ok, true);
  assert.equal(fs.readFileSync(path.join(pics, 'notes (2).txt'), 'utf8'), 'notes');
  assert.ok(!fs.existsSync(notes), 'moved');
  const undone = await host.undo(owner);
  assert.equal(undone.failed.length, 0);
  assert.equal(fs.readFileSync(notes, 'utf8'), 'notes', 'Ctrl+Z: back where it was');
  assert.equal(fs.readFileSync(path.join(pics, 'notes.txt'), 'utf8'), 'already here', 'what was there untouched');
});

test('dropped on the Trash: as Delete does (the Trash\'s own code), then undone', async () => {
  const { home, host, idOf } = setup();
  const notes = path.join(home, 'Documents', 'notes.txt');
  const checked = await host.dropSources(owner, { uris: [uri(notes)] }, null);
  assert.equal(checked.sameDevice, null);
  assert.equal(await codeOf(host.dropPlan(owner, checked.id, 'move')), 'EINVAL', 'a Trash drop isn\'t a paste');
  const again = await host.dropSources(owner, { items: [{ path: notes, id: idOf(notes) }] }, null);
  const results = await host.dropTrash(owner, again.id);
  assert.equal(results[0].ok, true);
  assert.ok(fs.existsSync(path.join(home, '.local', 'share', 'Trash', 'files', 'notes.txt')));
  await host.undo(owner);
  assert.equal(fs.readFileSync(notes, 'utf8'), 'notes');
});

test('across drives: sameDevice false (a copy by default), the copy made with cp, the original kept', { skip: !fs.existsSync('/var/tmp') && 'no /var/tmp' }, async t => {
  const { home, host } = setup();
  // Another drive than the temp folder's, when /var/tmp is on disk and /tmp in memory (a temp folder either way).
  const away = fs.realpathSync(tempDir('/var/tmp/atmos-files-drop-'));
  if (fs.statSync(away).dev === fs.statSync(home).dev) { t.skip('/var/tmp is on the same drive as the temp folder here'); return; }
  fs.writeFileSync(path.join(away, 'elsewhere.txt'), 'from another drive');
  const checked = await host.dropSources(owner, { uris: [uri(path.join(away, 'elsewhere.txt'))] }, path.join(home, 'Documents'));
  assert.equal(checked.sameDevice, false);
  const plan = await host.dropPlan(owner, checked.id, 'copy');
  const results = await host.paste(owner, plan.id, {}, () => {});
  assert.equal(results[0].ok, true);
  assert.equal(fs.readFileSync(path.join(home, 'Documents', 'elsewhere.txt'), 'utf8'), 'from another drive');
  assert.ok(fs.existsSync(path.join(away, 'elsewhere.txt')), 'a copy: the original stays');
});

test('a drag out to another app (a browser\'s upload): Files\' items checked as a drop\'s are, their paths as text; one bad, none given', async () => {
  const { home, host, idOf } = setup();
  const notes = path.join(home, 'Documents', 'notes.txt'), taxes = path.join(home, 'Documents', 'Taxes');
  assert.deepEqual(await host.dragOut({ items: [{ path: notes, id: idOf(notes) }, { path: taxes, id: idOf(taxes) }] }), [notes, taxes]);
  assert.equal(await codeOf(host.dragOut({ items: [{ path: notes, id: '1:2' }] })), 'ECHANGED', 'not the entry the window showed');
  const secrets = path.join(home, '.config', 'atmos', 'secrets.json');
  assert.notEqual(await codeOf(host.dragOut({ items: [{ path: notes, id: idOf(notes) }, { path: secrets, id: idOf(secrets) }] })), 'ok', 'Atmos\'s own data never given');
  for (const bad of [{}, { items: [] }, { uris: [uri(notes)] }, { items: [{ path: notes }] }, { items: [{ path: 'relative', id: idOf(notes) }] }]) {
    assert.notEqual(await codeOf(host.dragOut(bad)), 'ok', JSON.stringify(bad));
  }
  const odd = path.join(home, 'Documents', 'caf\xe9'); // a byte string: "café" in Latin-1, not UTF-8
  fs.writeFileSync(Buffer.from(odd, 'latin1'), 'x');
  const oddStat = fs.lstatSync(Buffer.from(odd, 'latin1'));
  assert.equal(await codeOf(host.dragOut({ items: [{ path: { bytes: Buffer.from(odd, 'latin1').toString('base64') }, id: `${oddStat.dev}:${oddStat.ino}` }] })), 'ENOTTEXT', 'a name that isn\'t UTF-8 can\'t be dragged out by path');
});

test('a copy for other apps: checked as a drag out, one picture\'s own bytes with it', async () => {
  const { home, host, idOf } = setup();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  const picture = path.join(home, 'Pictures', 'cat.png');
  const notes = path.join(home, 'Documents', 'notes.txt');
  const link = path.join(home, 'Pictures', 'link.png');
  fs.writeFileSync(picture, png);
  fs.symlinkSync(picture, link);
  const item = where => ({ path: where, id: idOf(where) });
  assert.deepEqual(await host.clipOut([item(picture)]), { files: [picture], picture: { type: 'image/png', bytes: png } });
  assert.deepEqual(await host.clipOut([item(notes)]), { files: [notes], picture: null });
  assert.deepEqual(await host.clipOut([item(picture), item(notes)]), { files: [picture, notes], picture: null });
  assert.equal((await host.clipOut([item(link)])).picture, null, 'a link isn\'t followed');
  const secret = path.join(home, '.config', 'atmos', 'secrets.json');
  assert.notEqual(await codeOf(host.clipOut([item(secret)])), 'ok', 'never what Atmos keeps');
});
