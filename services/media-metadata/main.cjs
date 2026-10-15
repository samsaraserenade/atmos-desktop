'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { writeCoverArt } = require('./cover-art.cjs');

// What this service writes covers for: audio files, by their name. Anything
// else (a key, another extension's data) is refused, whoever asks.
const AUDIO_EXTENSIONS = new Set([
  'mp3', 'mp2', 'mp1', 'flac', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'm4b', 'mp4', 'aac',
  'wma', 'aif', 'aiff', 'ape', 'wv', 'alac', 'dsf',
]);
const isAudioName = filePath => AUDIO_EXTENSIONS.has(path.extname(filePath).slice(1).toLowerCase());

function assertFilePath(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new TypeError('A valid absolute media path is required.');
  }
  return filePath;
}

/**
 * An existing audio file: absolute, an audio file by its name, and by the
 * name of what it really is (a link named song.mp3 to a key is refused).
 * Its real path.
 */
function assertAudioFile(filePath) {
  const target = assertFilePath(filePath);
  if (!isAudioName(target)) throw new TypeError('An audio file is required.');
  const real = fs.realpathSync(target);
  if (!isAudioName(real)) throw new TypeError('An audio file is required.');
  if (!fs.statSync(real).isFile()) throw new TypeError('The media path must identify a file.');
  return real;
}

// Writing covers only. Reading a file's first 256 KB (read-file-bytes,
// readFileBytes) went in 1.0.5: nothing called it since Audio Player reads
// tags in its own main process, and it read any audio file anywhere.
function createCapability() {
  return {
    writeCoverArt(filePath, imageBase64, mimeType) {
      const target = assertAudioFile(filePath);
      if (typeof imageBase64 !== 'string' || !imageBase64) {
        throw new TypeError('Cover art must be a non-empty base64 string.');
      }
      if (mimeType !== 'image/jpeg' && mimeType !== 'image/png') {
        throw new TypeError('Cover art must be JPEG or PNG.');
      }
      return writeCoverArt(target, Buffer.from(imageBase64, 'base64'), mimeType);
    },
  };
}

async function activate(context) {
  const capability = createCapability();
  context.handle('write-cover-art', (_event, filePath, imageBase64, mimeType) =>
    capability.writeCoverArt(filePath, imageBase64, mimeType));
  context.provide('media-metadata', capability);
  return capability;
}

module.exports = activate;
module.exports.activate = activate;
module.exports.createCapability = createCapability;
module.exports.assertFilePath = assertFilePath;
module.exports.assertAudioFile = assertAudioFile;
