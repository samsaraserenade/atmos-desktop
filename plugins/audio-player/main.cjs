'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { serveMedia } = require('./src/media-resource.cjs');
const { createLibraryRoots } = require('./src/library-roots.cjs');
const { readTags, readTagsFrom } = require('./src/tag-reader.cjs');
const { createTagCache } = require('./src/tag-cache.cjs');

// The audio it plays: Atmos Files' list (src/audio-types.mjs, a copy of Core's), so it serves all Files sends it.
const { AUDIO_TYPES } = require('./src/audio-types.mjs');

const AUDIO_EXTENSIONS = new Set(Object.keys(AUDIO_TYPES));
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const MAX_TAG_FALLBACK_BYTES = 512 * 1024 * 1024;

async function checkedDirectory(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('A valid absolute folder path is required.');
  const resolved = path.resolve(value);
  if (!(await fs.promises.stat(resolved)).isDirectory()) throw new Error('Folder does not exist.');
  return resolved;
}

function checkedExtensions(values) {
  const requested = Array.isArray(values) ? values : [];
  return new Set(requested.map(String).map(v => v.toLowerCase().replace(/^\./, '')).filter(v => AUDIO_EXTENSIONS.has(v)));
}

function directoryExists(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) return false;
  try { return fs.statSync(path.resolve(value)).isDirectory(); }
  catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false;
    throw error;
  }
}

function matchingFile(filePath, extensions) {
  return extensions.has(path.extname(filePath).slice(1).toLowerCase());
}

async function listFiles(root, extensions) {
  return (await fs.promises.readdir(root, { withFileTypes: true }))
    .filter(entry => entry.isFile())
    .map(entry => path.join(root, entry.name))
    .filter(filePath => matchingFile(filePath, extensions));
}

async function listDirTree(root, extensions) {
  const result = [];
  const visit = async directory => {
    let hasMatchingFiles = false;
    for (const entry of await fs.promises.readdir(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(fullPath);
      else if (entry.isFile() && matchingFile(fullPath, extensions)) hasMatchingFiles = true;
    }
    result.push({
      path: directory,
      relativePath: path.relative(root, directory).replace(/\\/g, '/'),
      hasMatchingFiles,
    });
  };
  await visit(root);
  return result;
}

function contentType(filePath) {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return Object.hasOwn(AUDIO_TYPES, ext) ? AUDIO_TYPES[ext] : 'application/octet-stream';
}

function imageContentType(filePath) {
  return ({
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
  })[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

/** The cover image beside a song; `allowed` says which candidates may be read (inside the library). */
function readCoverSidecar(filePath, allowed = () => true) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error('A valid absolute media path is required.');
  const resolved = path.resolve(filePath);
  if (!AUDIO_EXTENSIONS.has(path.extname(resolved).slice(1).toLowerCase())) throw new Error('A supported media file is required.');
  const directory = path.dirname(resolved);
  const candidates = [
    'cover.jpg', 'cover.jpeg', 'cover.png', 'cover.webp',
    'folder.jpg', 'folder.jpeg', 'folder.png', 'folder.webp',
  ];
  for (const name of candidates) {
    const candidate = path.join(directory, name);
    try {
      if (!allowed(candidate)) continue; // a link leading out of the library
      const stat = fs.statSync(candidate);
      if (!stat.isFile() || stat.size > 20 * 1024 * 1024) continue;
      return {
        data: fs.readFileSync(candidate),
        format: imageContentType(candidate),
      };
    } catch (_e) { /* try the next conventional filename */ }
  }
  return null;
}

// A cover handed with a song from Atmos Files: its format by its first bytes (Atmos checked them too), at most this big.
const MAX_OPENED_COVER = 10 * 1024 * 1024;
function pictureFormat(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// A tag shown as text: no control characters or direction overrides, at most 200 characters.
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c]/g;
const tagText = value => (typeof value === 'string' ? value.replace(UNSAFE_TEXT, '').trim().slice(0, 200) : '') || undefined;

/**
 * A file opened from Atmos Files read through context.opened only (never
 * by its path): `read(handle)` with it open, then closed. Rejects if it
 * wasn't handed over, or has gone or changed since.
 */
async function withOpened(opened, file, read) {
  if (typeof file !== 'string' || !opened?.has(file)) throw new Error('That file wasn\u2019t opened from Atmos Files.');
  const handle = await opened.open(file);
  try { return await read(handle); } finally { await handle.close().catch(() => {}); }
}

function synchsafeSize(bytes) {
  return ((bytes[0] & 0x7f) << 21) | ((bytes[1] & 0x7f) << 14) | ((bytes[2] & 0x7f) << 7) | (bytes[3] & 0x7f);
}

function parseVorbisComments(buffer, offset) {
  if (offset + 8 > buffer.length) return {};
  const vendorLength = buffer.readUInt32LE(offset); offset += 4 + vendorLength;
  if (offset + 4 > buffer.length) return {};
  const count = Math.min(buffer.readUInt32LE(offset), 10000); offset += 4;
  const values = {};
  for (let i = 0; i < count && offset + 4 <= buffer.length; i++) {
    const length = buffer.readUInt32LE(offset); offset += 4;
    if (length < 0 || offset + length > buffer.length) break;
    const item = buffer.toString('utf8', offset, offset + length); offset += length;
    const equals = item.indexOf('=');
    if (equals > 0) values[item.slice(0, equals).toUpperCase()] = item.slice(equals + 1);
  }
  return {
    title: values.TITLE,
    artist: values.ARTIST,
    album: values.ALBUM,
    albumArtist: values.ALBUMARTIST || values.ALBUM_ARTIST,
    track: values.TRACKNUMBER,
    disc: values.DISCNUMBER,
    date: values.DATE,
    compilation: values.COMPILATION,
  };
}

function readOggTags(filePath) {
  const descriptor = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(descriptor);
    const size = Math.min(stat.size, 8 * 1024 * 1024);
    const data = Buffer.alloc(size);
    fs.readSync(descriptor, data, 0, size, 0);
    const packets = [];
    let packetParts = [], pos = 0;
    while (pos + 27 <= data.length && packets.length < 8) {
      if (data.toString('ascii', pos, pos + 4) !== 'OggS') break;
      const segmentCount = data[pos + 26];
      if (pos + 27 + segmentCount > data.length) break;
      const bodyStart = pos + 27 + segmentCount;
      let bodyOffset = bodyStart;
      for (let i = 0; i < segmentCount; i++) {
        const length = data[pos + 27 + i];
        if (bodyOffset + length > data.length) return {};
        packetParts.push(data.slice(bodyOffset, bodyOffset + length));
        bodyOffset += length;
        if (length < 255) {
          packets.push(Buffer.concat(packetParts));
          packetParts = [];
        }
      }
      pos = bodyOffset;
    }
    for (const packet of packets) {
      if (packet.slice(0, 8).toString('ascii') === 'OpusTags') return parseVorbisComments(packet, 8);
      if (packet[0] === 3 && packet.slice(1, 7).toString('ascii') === 'vorbis') return parseVorbisComments(packet, 7);
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return {};
}

function readFlacTags(filePath) {
  const descriptor = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(descriptor);
    const signature = Buffer.alloc(4);
    if (fs.readSync(descriptor, signature, 0, 4, 0) !== 4 || signature.toString('ascii') !== 'fLaC') return {};
    let pos = 4, isLast = false;
    while (!isLast && pos + 4 <= stat.size && pos < 32 * 1024 * 1024) {
      const header = Buffer.alloc(4);
      if (fs.readSync(descriptor, header, 0, 4, pos) !== 4) break;
      isLast = Boolean(header[0] & 0x80);
      const type = header[0] & 0x7f;
      const length = (header[1] << 16) | (header[2] << 8) | header[3];
      if (pos + 4 + length > stat.size) break;
      if (type === 4 && length <= 16 * 1024 * 1024) {
        const comments = Buffer.alloc(length);
        fs.readSync(descriptor, comments, 0, length, pos + 4);
        return parseVorbisComments(comments, 0);
      }
      pos += 4 + length;
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return {};
}

function readWavTags(filePath) {
  const descriptor = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(descriptor);
    const header = Buffer.alloc(12);
    if (fs.readSync(descriptor, header, 0, 12, 0) !== 12 || header.toString('ascii', 0, 4) !== 'RIFF') return {};
    let pos = 12;
    while (pos + 8 <= stat.size) {
      const chunkHeader = Buffer.alloc(8);
      if (fs.readSync(descriptor, chunkHeader, 0, 8, pos) !== 8) break;
      const id = chunkHeader.toString('ascii', 0, 4);
      const length = chunkHeader.readUInt32LE(4);
      if (length > MAX_TAG_FALLBACK_BYTES || pos + 8 + length > stat.size) break;
      if (id === 'LIST' && length >= 4 && length <= 16 * 1024 * 1024) {
        const list = Buffer.alloc(length);
        fs.readSync(descriptor, list, 0, length, pos + 8);
        if (list.toString('ascii', 0, 4) === 'INFO') {
          const info = {};
          let itemPos = 4;
          while (itemPos + 8 <= list.length) {
            const itemId = list.toString('ascii', itemPos, itemPos + 4);
            const itemLength = list.readUInt32LE(itemPos + 4);
            if (itemPos + 8 + itemLength > list.length) break;
            info[itemId] = list.toString('utf8', itemPos + 8, itemPos + 8 + itemLength).replace(/\0+$/, '');
            itemPos += 8 + itemLength + (itemLength % 2);
          }
          return { title: info.INAM, artist: info.IART, album: info.IPRD, track: info.ITRK, date: info.ICRD };
        }
      }
      pos += 8 + length + (length % 2);
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return {};
}

function readTagFallback(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error('A valid absolute media path is required.');
  const resolved = path.resolve(filePath);
  const ext = path.extname(resolved).slice(1).toLowerCase();
  if (!AUDIO_EXTENSIONS.has(ext)) throw new Error('A supported media file is required.');
  if (ext === 'ogg' || ext === 'oga' || ext === 'opus') return { tags: readOggTags(resolved) };
  if (ext === 'flac') return { tags: readFlacTags(resolved) };
  if (ext === 'wav') return { tags: readWavTags(resolved) };
  if (!['mp3', 'aac', 'm4a'].includes(ext)) return null;

  const stat = fs.statSync(resolved);
  if (!stat.isFile() || stat.size > MAX_TAG_FALLBACK_BYTES) return null;
  if (ext === 'm4a') return { bytes: fs.readFileSync(resolved) };

  const descriptor = fs.openSync(resolved, 'r');
  try {
    const header = Buffer.alloc(Math.min(10, stat.size));
    fs.readSync(descriptor, header, 0, header.length, 0);
    if (header.length === 10 && header.toString('ascii', 0, 3) === 'ID3') {
      const tagLength = Math.min(stat.size, 10 + synchsafeSize(header.slice(6, 10)));
      const bytes = Buffer.alloc(tagLength);
      fs.readSync(descriptor, bytes, 0, tagLength, 0);
      return { bytes };
    }
    if (stat.size >= 128) {
      const bytes = Buffer.alloc(128);
      fs.readSync(descriptor, bytes, 0, 128, stat.size - 128);
      return { bytes };
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return null;
}

module.exports = context => {
  // Only the folders you picked may be read (src/library-roots.cjs). Every
  // path-taking handler below checks against them.
  const roots = createLibraryRoots({
    fs, path, file: path.join(context.app.getPath('userData'), 'audio-player', 'library-folders.json'),
  });

  // A dialog's window: the one that asked, if you can see it; else the one
  // you're in (the engine asks from the background window, never shown, and
  // a dialog held to that one may never appear).
  const dialogOwner = event => {
    const asking = context.BrowserWindow.fromWebContents(event.sender);
    if (asking && !asking.isDestroyed() && asking.isVisible()) return asking;
    return context.BrowserWindow.getFocusedWindow() || undefined;
  };

  context.handle('choose-folder', async event => {
    const owner = dialogOwner(event);
    const result = await context.dialog.showOpenDialog(owner || undefined, { properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    return roots.add(result.filePaths[0]);
  });

  // "Open file": audio files to play, chosen in the dialog; they become
  // readable (each pick replaces the last) and come back as paths, which the
  // engine plays through the resource provider below, wherever its window is.
  context.handle('choose-files', async event => {
    const owner = dialogOwner(event);
    const result = await context.dialog.showOpenDialog(owner || undefined, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: [...AUDIO_EXTENSIONS] }],
    });
    if (result.canceled || !result.filePaths.length) return null;
    const chosen = result.filePaths.map(file => path.resolve(file)).filter(file => AUDIO_EXTENSIONS.has(path.extname(file).slice(1).toLowerCase()));
    return chosen.length ? roots.pickFiles(chosen) : null;
  });

  // Keep only the folders the library still uses (can only remove).
  context.handle('keep-folders', (_event, folders) => roots.keepOnly(folders));
  // Once: take over the folders an existing library already had.
  context.handle('adopt-folders', (_event, folders) => roots.adopt(folders));

  context.handle('choose-cover', async (event, mediaPath) => {
    const owner = context.BrowserWindow.fromWebContents(event.sender);
    const defaultPath = typeof mediaPath === 'string' && path.isAbsolute(mediaPath)
      ? path.dirname(path.resolve(mediaPath))
      : undefined;
    const result = await context.dialog.showOpenDialog(owner || undefined, {
      defaultPath,
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: [...IMAGE_EXTENSIONS] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;

    const selected = path.resolve(result.filePaths[0]);
    const extension = path.extname(selected).slice(1).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(extension)) throw new Error('A supported image file is required.');
    const stat = fs.statSync(selected);
    if (!stat.isFile() || stat.size > 25 * 1024 * 1024) throw new Error('Cover image must be smaller than 25 MB.');
    return {
      name: path.basename(selected),
      type: imageContentType(selected),
      data: fs.readFileSync(selected),
    };
  });

  context.handle('list-files', async (_event, folderPath, extensions) =>
    listFiles(await checkedDirectory(roots.check(folderPath)), checkedExtensions(extensions)));

  context.handle('list-dir-tree', async (_event, folderPath, extensions) =>
    listDirTree(await checkedDirectory(roots.check(folderPath)), checkedExtensions(extensions)));

  // Outside the library this is an error, not "missing": the library treats
  // a missing folder as deleted and drops it, which must never happen just
  // because a folder isn't on the list.
  context.handle('directory-exists', (_event, folderPath) => directoryExists(roots.check(folderPath)));

  context.handle('show-item', (_event, filePath) => {
    context.shell.showItemInFolder(roots.check(filePath));
    return true;
  });

  // Songs' tags, many at once (the library's scan, src/library.js): read here
  // from the files (src/tag-reader.cjs), eight at a time, and kept between
  // launches by path while a file's modification time and size stay the same
  // (src/tag-cache.cjs). Each: { tags, hasPicture } or { error }.
  const tagCache = createTagCache({ fs, path, file: path.join(context.app.getPath('userData'), 'audio-player', 'tag-cache.json') });
  context.app.on?.('before-quit', () => tagCache.flush());
  context.handle('read-tags', async (_event, filePaths) => {
    if (!Array.isArray(filePaths) || filePaths.length > 512) throw new Error('A list of up to 512 media paths is required.');
    const results = new Array(filePaths.length);
    let next = 0;
    async function work() {
      while (next < filePaths.length) {
        const index = next++;
        try {
          const file = roots.check(filePaths[index]);
          if (!AUDIO_EXTENSIONS.has(path.extname(file).slice(1).toLowerCase())) throw new Error('A supported media file is required.');
          const stat = await fs.promises.stat(file);
          let found = tagCache.get(file, stat);
          if (!found) {
            const read = await readTags(file);
            found = { tags: read.tags, hasPicture: read.hasPicture };
            tagCache.set(file, stat, found);
          }
          results[index] = found;
        } catch (error) {
          results[index] = { error: String(error?.message || error).slice(0, 200) };
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, filePaths.length) }, work));
    return results;
  });
  // An album's picture, when the library shows it (not while scanning): the
  // song's own, else a cover image beside it. { data, format } or null.
  // A song with none of its own is remembered as such until it changes (by
  // its modification time and size, in the tag cache): the library asks
  // again after every scan, and its tag would be parsed each time. A file
  // that couldn't be read at all is asked again (that may pass), and the
  // image beside it is looked for each time (one may be added).
  context.handle('read-cover', async (_event, filePath) => {
    const file = roots.check(filePath);
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat || !tagCache.noPicture(file, stat)) {
      let read = null, unreadable = false;
      try { read = await readTags(file, { picture: true }); } catch (error) { unreadable = Boolean(error?.syscall); }
      if (read?.picture?.data?.length) return { data: read.picture.data, format: read.picture.format };
      if (stat?.isFile() && !unreadable) tagCache.setNoPicture(file, stat);
    }
    return readCoverSidecar(file, candidate => roots.contains(candidate));
  });

  context.handle('read-cover-sidecar', (_event, filePath) => readCoverSidecar(roots.check(filePath), candidate => roots.contains(candidate)));
  context.handle('read-tag-fallback', (_event, filePath) => readTagFallback(roots.check(filePath)));

  // Your library's folders and the files you picked; and (1.4.0) a file
  // opened in Atmos Files (context.opened, "opens": ["audio/*"]): that file
  // alone, never its folder, opened without following a link, while Audio
  // Player keeps it (opened-keep, below). Neither widens the other.
  context.registerResourceProvider('audio-player-media', ({ request, pathname }) => {
    if (roots.contains(pathname)) return serveMedia(request, pathname, AUDIO_EXTENSIONS, contentType);
    if (context.opened?.has(pathname)) return serveMedia(request, pathname, AUDIO_EXTENSIONS, contentType, { open: () => context.opened.open(pathname) });
    return new Response('Not in your music library', { status: 403 });
  });

  // A song opened from Atmos Files: its title, artist and album, read
  // through context.opened (that file alone, as Atmos checked it), many at
  // once. Each: { tags } or { error }.
  context.handle('opened-tags', async (_event, filePaths) => {
    if (!Array.isArray(filePaths) || filePaths.length > 512) throw new Error('A list of up to 512 media paths is required.');
    const results = [];
    for (const file of filePaths) {
      try {
        const read = await withOpened(context.opened, file, handle => readTagsFrom(handle, { extension: path.extname(file) }));
        results.push({ tags: { title: tagText(read.tags.title), artist: tagText(read.tags.artist), album: tagText(read.tags.album) } });
      } catch (error) {
        results.push({ error: String(error?.message || error).slice(0, 200) });
      }
    }
    return results;
  });
  // Its picture: its own, else the album cover Atmos handed with it (the
  // folder's cover.jpg and such: that one image, read through
  // context.opened while the song is). { data, format } or null.
  context.handle('opened-cover', async (_event, filePath, coverPath) => {
    const read = await withOpened(context.opened, filePath, handle => readTagsFrom(handle, { picture: true, extension: path.extname(filePath) })).catch(() => null);
    if (read?.picture?.data?.length) return { data: read.picture.data, format: read.picture.format };
    if (typeof coverPath !== 'string' || !context.opened?.has(coverPath)) return null;
    return withOpened(context.opened, coverPath, async handle => {
      const { size } = await handle.stat();
      if (!size || size > MAX_OPENED_COVER) return null;
      const data = await handle.readFile();
      const format = pictureFormat(data);
      return format ? { data, format } : null;
    }).catch(() => null);
  });

  // The files from Atmos Files still in the queue (the engine says so as it
  // changes): the rest are let go. It can only shrink what Atmos handed over.
  context.handle('opened-keep', (_event, paths) => {
    context.opened?.keep(Array.isArray(paths) ? paths.filter(value => typeof value === 'string') : []);
    return true;
  });
};

// Pure helpers exposed for regression tests; Atmos still consumes the function above.
module.exports._test = { directoryExists, imageContentType, parseVorbisComments, readCoverSidecar, synchsafeSize, pictureFormat };
