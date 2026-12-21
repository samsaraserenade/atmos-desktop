'use strict';
/**
 * Atmos Files' Copy and Cut on the system's clipboard, and another app's
 * files read from it, so a copy goes between Files and everything else.
 *
 *   write({ files, mode, picture })   `files`: paths as text (files-drop.cjs
 *     outgoing); offered as text/uri-list, as GNOME's list (which says copy
 *     or cut) and as text (their paths); `picture` { type, bytes }, one image
 *     copied, as itself too, for apps that take a picture and not a file.
 *     No files (names that aren't text): Files' mark alone, so an older copy
 *     of another app's isn't pasted in its place.
 *   read()   what's there: { ours: true } (Files' own last copy),
 *     { uris, mode } (another app's files; the drop's checks come after), or
 *     null (no files).
 *   done()   a cut was moved here: emptied, unless something else has been copied since
 *
 * Everything but the text is written as raw bytes: nothing is decoded in
 * this process.
 */
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { uriList } = require('./files-drop.cjs');

const URIS = 'text/uri-list';
const GNOME = 'x-special/gnome-copied-files';
const MARK = 'application/x-atmos-files';
const PICTURES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/avif']);
const MAX_PICTURE_BYTES = 16 << 20;   // as the clipboard history keeps
const MAX_LIST_BYTES = 8 << 20;
const raw = type => `electron application/osclipboard;format="${type}"`;

/** GNOME's list: its first line copy or cut, then the URIs. */
function parseGnome(text) {
  const [first, ...rest] = String(text || '').split('\n');
  return { mode: first.trim() === 'cut' ? 'cut' : 'copy', uris: uriList(rest.join('\n')) };
}

function createFilesClip({ clipboard, ClipboardItem, mark = crypto.randomBytes(16).toString('hex') }) {
  const textOf = async (item, type) => {
    if (!item.types.includes(type)) return null;
    const blob = await item.getType(type);
    return blob.size > MAX_LIST_BYTES ? null : blob.text();
  };
  const self = {
    async write({ files, mode, picture = null }) {
      const entry = { [raw(MARK)]: new Blob([mark]) };
      if (files.length) {
        const uris = files.map(file => pathToFileURL(file).href);
        entry[URIS] = new Blob([uris.join('\r\n')]);
        entry[raw(GNOME)] = new Blob([[mode === 'cut' ? 'cut' : 'copy', ...uris].join('\n')]);
        entry['text/plain'] = files.join('\n');
        if (picture && PICTURES.includes(picture.type)) entry[raw(picture.type)] = new Blob([picture.bytes]);
      }
      await clipboard.write([new ClipboardItem(entry)]);
    },
    async read() {
      const [item] = await clipboard.read();
      if (!item) return null;
      if (await textOf(item, raw(MARK)) === mark) return { ours: true };
      const gnome = await textOf(item, raw(GNOME));
      const listed = gnome === null ? null : parseGnome(gnome);
      const uris = listed?.uris.length ? listed.uris : uriList(await textOf(item, URIS)).filter(uri => /^file:/i.test(uri));
      return uris.length ? { uris, mode: listed?.mode || 'copy' } : null;
    },
    async done() {
      if (!await self.read()) return;
      await self.write({ files: [], mode: 'copy' }); // only the one who copied can empty it
      clipboard.clear();
    },
  };
  return self;
}

module.exports = { createFilesClip, parseGnome, PICTURES, MAX_PICTURE_BYTES };
