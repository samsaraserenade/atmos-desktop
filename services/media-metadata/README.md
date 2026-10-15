# Media Metadata service

Writes cover art into audio files.

## Contract

A library service (`"library": true`) with main-process handlers.
`renderer.js` runs in the consumer's frame (declare
`"invokes": ["service:media-metadata"]`):

```js
const metadata = await import(await atmos.library('service:media-metadata', 'renderer.js'));
metadata.setInvoke((channel, ...args) => atmos.invoke('service:media-metadata', channel, ...args));
```

Audio Player does this in its engine frame (`src/media-metadata.js`). Until `setInvoke()` is
called, `writeCoverArt()` fails. The library follows the library rules in
ATMOS_CORE_INTEGRATION.md § 5.

Renderer exports:

- `writeCoverArt(filePath, imageBase64, mimeType)` — JPEG or PNG. Resolves
  `{ ok, sidecar?, ext?, error? }`.
- `setInvoke(fn)` — route the call above through `fn(channel, ...args)`.
- `readTags(filePath)` — always `{}` since 1.0.5, so a caller falls back to
  the file name. It read the first 256 KB of any audio file through the main
  process (`read-file-bytes`) and parsed it with jsmediatags; nothing called
  it once Audio Player read tags in its own main process, so the handler and
  the parser went. Kept so a consumer that imports it doesn't break.

Service side (`main.cjs`): the scoped IPC handler `write-cover-art`, and the
`media-metadata` capability (`writeCoverArt`) for other extensions. Paths
must be absolute and name real audio files. The handler is shared with
official extensions only (`"exports"`), since it takes any such path.

## Cover art

- MP3/MP2/MP1: embedded ID3v2 APIC frame (v2.3 and v2.4; a PIC frame in
  v2.2, which stays v2.2), `formats/id3.cjs`. A tag it can't rewrite
  faithfully (another version, or unsynchronised or compressed as a whole)
  is refused and the file left alone.
- FLAC: METADATA_BLOCK_PICTURE, `formats/flac.cjs`.
- Anything else: a `cover.jpg` / `cover.png` sidecar next to the file.

Audio data is never modified. Consumer: Audio Player.
