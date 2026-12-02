/**
 * The audio Atmos Files plays (Atmos's player, core/js/core/player.cjs), by
 * a file name's extension, with its type. One list: Files' Open (model.js)
 * and Open in main (files-open.cjs); files-audio-types.test.cjs keeps them
 * the same.
 *
 * Only what Chromium plays: not WMA (it has no decoder for it).
 */
export const AUDIO_TYPES = Object.freeze({
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
});
export const AUDIO_EXTENSIONS = Object.freeze(Object.keys(AUDIO_TYPES));
