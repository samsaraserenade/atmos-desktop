# Audio Player

Plays your music library. First-party, runs in frames (`"runtime": "frame"`).

```text
audio-player/
├── boot.js              # Background frame: the engine, for the whole session
├── panel.js             # "Music" panel: player bar + library browser, in Atmos's drawer
├── sidebar-queue.js     # "Queue" widget (or the album picked in the grid)
├── sidebar-library.js   # "Library" widget: folders, rescans, scan progress
├── main.cjs             # Folder dialogs, directory walks, tag reading (and its cache), media server (your folders only)
├── assets/              # panel.css (panel + Queue/Library widgets)
└── src/
    ├── engine.js        # Queue, shuffle/repeat, restore, waveforms; exposes methods
    ├── library.js       # Folder scanning and album grouping (engine side)
    ├── client.js        # What the views see of the engine, and their actions
    ├── player-view.js   # The panel's UI
    ├── cover-editor.js  # Edit Cover Art (view) → cover-writer.js (engine)
    ├── state.js         # Saved settings shared by all frames
    ├── store.js         # IndexedDB: library, waveform cache, opened files
    └── …                # metadata grouping, waveform loader, fs bridge, templates
```

**Only your music folders.** `main.cjs` runs with your account's rights,
so it's kept to the folders you picked (`src/library-roots.cjs`, saved as
`audio-player/library-folders.json` in Atmos's data folder). The folder
dialog adds one; after any library change the engine reports the folders it
still uses (`keep-folders`, which can only remove). Every listing, tag or
cover read, "show in folder" and streamed track outside them is refused. On
the first launch with this list, the folders an existing library already had
are handed over once (`adopt-folders`). It never writes to your music.

**Reading the library.** The engine lists a folder's songs and asks the
main process for their tags 128 at a time (`read-tags`): `src/tag-reader.cjs`
reads only each file's tag (ID3v2/ID3v1 in MP3, the iTunes atoms in
M4A, Vorbis comments in FLAC), eight files at once, and `src/tag-cache.cjs`
keeps what it read (`audio-player/tag-cache.json`) by path while the file's
modification time and size stay the same, so a rescan reads only what
changed. Albums show as they're found; their pictures come after, three at
a time (`read-cover`: the song's own picture, else a cover image beside it),
made 400 px squares in the engine, and kept for an album that's still there
on a rescan. A song with no picture of its own is remembered as such in the
tag cache until it changes, so a rescan doesn't parse its tag again (the
image beside it is still looked for). (Until 9 October 2026 each song's first 256 KB went to the
engine's frame and jsmediatags parsed it there, two songs at a time: about
0.7 s a song, 21 minutes for 1,874; now 0.35 s for all, warm.)
`scripts/e2e/music-scan.cjs` times it on a folder of yours (read only).

**What plays elsewhere.** When nothing of Music's own plays, its panel
shows what plays elsewhere in Atmos (a video in Atmos Browser) over the
browser (`src/elsewhere-view.js`): the artwork as the main image, title and
artist, and play/pause, next and previous on the artwork as you hover it.
It asks the Now Playing service (`showing`, `control`: exported to official
extensions, answered to Audio Player alone), which hands the artwork over as
a small JPEG, never an address. Music's own playback comes first; "Library"
puts it away until something else plays.

**Where the sound comes from.** The engine doesn't play anything itself: it
loads tracks into its channel of Atmos's Audio service (`atmos.audio`),
which lives in the Atmos page. So music carries on whatever panel is
showing, and the panel and widgets can come and go. The engine hears when a
track ends and loads the next one.

**Now Playing.** The engine says what plays with `atmos.nowPlaying.set()`
(the track, artist, album, its cover when it's a PNG, JPEG, WebP or GIF,
length, position, volume) and takes play/pause, next, previous, seek and
volume back (`onControl`). The widget itself is the Now Playing service's
(services/now-playing), installed with Audio Player as a recommended
dependency; without it Music plays the same, with no Now Playing widget.

**The drawer.** On the full workspace the Music panel is a drawer
(`"drawer": { "bar": 54, "keys": true }`): Atmos slides it between hidden,
bar only and open (wheel anywhere on the workspace, swipes, Escape twice to
close), remembers where it rests and whether the bar is docked at the bottom
("Dock Player" in the waveform menu), and draws the glass behind it. The
panel lays out the bar and browser and follows `atmos.drawer`. Typing on the
workspace while it is open searches the library. In a tile or floating
window it is pinned open, and in a window of its own (the Atmos session) it
draws no tint over that window's glass; closing that window keeps Music
running in the background. With nothing in the library the browser shows
"No music yet" with Open folder and Open file; the folder and file dialogs
open on a window you can see, not the engine's (never shown).

**Views and engine.** The panel and widgets call the engine's methods
(`atmos.call('plugin:audio-player', …)`) and follow its `engine`,
`waveform`, `library-changed` and `library-status` events, plus the Audio
service's changes for time and play/pause. Settings are shared through
`atmos.state`, kept in a file of its own (`extension-state/plugin-audio-player.json`
in Atmos's data folder): the engine saves playback keys, the views save
display keys. The library lives in IndexedDB in Audio Player's own origin
(`"isolation": "origin"`), written by the engine and read by the views.

**Space**, `rev/play` (`rev/pause`), `rev/next` and `rev/previous` are the
Now Playing service's since 1.2.3 (its README): they act on whatever plays
in Atmos, Music included, through the controls Music gives Now Playing.

**rev/ commands** in Atmos's command bar (Alt+\\, SDK 1.3), declared in
`extension.json` and answered by the engine (`src/commands.js`), so they
work whichever panel is showing: `rev/song` and `rev/album` (your library,
listed as you type). With the keyboard in
Music the bar opens over Music's own (`atmos.commands.bar`), and `rev/`
typed in the library search hands over to it. Needs Atmos 0.20.0
(`engines`).

**Carried over from the in-page version** (once): settings, via the shared
state namespace; the library, waveform cache and opened files, from the
Atmos page's database (`legacyStorage`); the drawer's position and "Dock
Player", handed to Atmos on the first panel mount. Its `audio-player`
database in the shared first-party origin (where Audio Player kept it
before 1.0.1) is moved into its own origin by Core, once, before the window
opens (`legacyStorage.sharedOrigin`).

Run the tests with `node --test tests/*.test.cjs tests/*.test.mjs`; end to
end with `scripts/e2e/audio-player.cjs`.

## Changes

**1.5.1** (11 October 2026)
- Plays every file Atmos Files sends it: `.oga` was sent, queued, then
  refused (its media provider didn't know the name). Its list of audio is
  now Atmos Files' own (`src/audio-types.mjs`, a copy of Core's
  `core/js/files/audio-types.mjs`, kept the same by a test), for its
  library, its file dialog and what it serves. `.wma` is no longer listed:
  Chromium has no decoder for it, so it never played.

**1.5.0** (10 October 2026; needs Atmos with `files.open`, SDK 1.9)
- A song opened from Atmos Files shows its title (the queue, the player,
  Now Playing), artist and album, read from its tags, and its picture in
  Now Playing: its own, else the album cover in its folder (`cover`,
  `folder`, `front`, `album` or `albumart`; `.jpg`, `.jpeg`, `.png`,
  `.webp`). Atmos finds that cover, checks it is an image and not a link,
  and hands over that one file with the song (`file.cover`); it's readable
  only while a song it came with is. Read through `context.opened` alone
  (`opened-tags`, `opened-cover`): never by path, never the folder.

**1.4.0** (10 October 2026; needs Atmos with `files.open`, SDK 1.9)
- Open on an audio file in Atmos Files plays it here: that file first, then
  the other audio files of its folder in the order Files shows them. What
  played before is replaced (a single file too). Declared in
  `"permissions": { "opens": ["audio/*"] }`; the engine takes them with
  `atmos.files.onOpen`.
- Those files are readable only as Atmos handed them over: exactly those
  files (`context.opened`: never their folder, opened without following a
  link, only while each is the file Atmos checked). They're let go as soon
  as the queue no longer has them (`opened-keep`), when the engine starts
  again, when Audio Player is switched off, and when Atmos stops; the queue
  they make isn't saved for the next start.
- Your library's folders and the files picked in its own "Open file" dialog
  work as before; neither is widened by a file opened from Atmos Files.
