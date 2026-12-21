'use strict';
// Files' Copy and Cut on the system's clipboard (files-clip.cjs), with a clipboard that only remembers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFilesClip, parseGnome } = require('./files-clip.cjs');

const raw = type => `electron application/osclipboard;format="${type}"`;
class ClipboardItem {
  constructor(entry) { this.entry = entry; this.types = Object.keys(entry); }
  async getType(type) { const value = this.entry[type]; return typeof value === 'string' ? new Blob([value]) : value; }
}
function fake() {
  let items = [];
  return { write: async next => { items = next; }, read: async () => items, clear: () => { items = []; }, put: entry => { items = [new ClipboardItem(entry)]; }, at: async type => (await items[0].getType(type)).text(), types: () => items[0]?.types || [] };
}

test('a copy: the files for other apps, as URIs, GNOME\'s list, text and the picture itself', async () => {
  const clipboard = fake();
  const clip = createFilesClip({ clipboard, ClipboardItem });
  await clip.write({ files: ['/home/a/My cat #1.png'], mode: 'copy', picture: { type: 'image/png', bytes: Buffer.from('png') } });
  assert.equal(await clipboard.at('text/uri-list'), 'file:///home/a/My%20cat%20%231.png');
  assert.equal(await clipboard.at(raw('x-special/gnome-copied-files')), 'copy\nfile:///home/a/My%20cat%20%231.png');
  assert.equal(await clipboard.at('text/plain'), '/home/a/My cat #1.png');
  assert.equal(await clipboard.at(raw('image/png')), 'png');
  assert.deepEqual(await clip.read(), { ours: true });
  await clip.write({ files: ['/home/a/x', '/home/a/y'], mode: 'cut', picture: { type: 'text/html', bytes: Buffer.from('no') } });
  assert.equal(await clipboard.at(raw('x-special/gnome-copied-files')), 'cut\nfile:///home/a/x\nfile:///home/a/y');
  assert.ok(!clipboard.types().some(type => type.includes('html')), 'only a picture\'s types');
});

test('names that aren\'t text: Files\' mark alone', async () => {
  const clipboard = fake();
  const clip = createFilesClip({ clipboard, ClipboardItem });
  await clip.write({ files: [], mode: 'copy' });
  assert.deepEqual(clipboard.types(), [raw('application/x-atmos-files')]);
  assert.deepEqual(await clip.read(), { ours: true });
});

test('another app\'s files: copy or cut, files only', async () => {
  const clipboard = fake();
  const clip = createFilesClip({ clipboard, ClipboardItem });
  assert.equal(await clip.read(), null, 'empty');
  clipboard.put({ 'text/plain': '/home/a/x' });
  assert.equal(await clip.read(), null, 'text isn\'t a file');
  clipboard.put({ 'text/uri-list': 'https://example.com/a.png' });
  assert.equal(await clip.read(), null, 'nor a link');
  clipboard.put({ 'text/uri-list': '# mine\r\nfile:///home/a/x\r\nfile:///home/a/y\r\n' });
  assert.deepEqual(await clip.read(), { uris: ['file:///home/a/x', 'file:///home/a/y'], mode: 'copy' });
  clipboard.put({ [raw('x-special/gnome-copied-files')]: 'cut\nfile:///home/a/x' });
  assert.deepEqual(await clip.read(), { uris: ['file:///home/a/x'], mode: 'cut' });
  clipboard.put({ [raw('application/x-atmos-files')]: 'another', 'text/uri-list': 'file:///home/a/z' });
  assert.deepEqual(await clip.read(), { uris: ['file:///home/a/z'], mode: 'copy' }, 'another Atmos\'s mark isn\'t this one\'s');
  await clip.done();
  assert.equal(await clip.read(), null, 'a cut moved here: emptied');
  clipboard.put({ 'text/plain': 'copied since' });
  await clip.done();
  assert.equal(await clipboard.at('text/plain'), 'copied since');
  assert.deepEqual(parseGnome('cut\r\nfile:///a\r\n'), { mode: 'cut', uris: ['file:///a'] });
});
