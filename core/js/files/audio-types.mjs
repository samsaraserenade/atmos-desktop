/**
 * The audio Atmos Files sends to the app that opens audio (Audio Player),
 * by a file name's extension, with the type it's served as. One list, in
 * two places that are the same file: Core's (core/js/files/audio-types.mjs:
 * Files' Open, files-open.cjs, files-handover.cjs) and Audio Player's copy
 * (plugins/audio-player/src/audio-types.mjs: its library, its media
 * provider), as an extension can't load Core's files; files-audio-types
 * .test.cjs keeps them the same, and checks that Audio Player serves every
 * one. Change Core's, then copy it.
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
