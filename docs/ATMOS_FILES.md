# Atmos Files: tags for the whole file system

8 October 2026. A design sketch. Phase 0 (a plain, fast file browser, the
groundwork for the rest) under way since 10 October: see "Phase 0" at the end. Comes after the windows
overhaul (windows-shell, steps 6 to 9). Written so a fresh session can pick
it up.

## The idea

Folders force everything into one place. Forza Horizon is a racing game,
open world and multiplayer; a folder makes you pick one. In Atmos Files
every file can carry many tags, and you
find things by asking for tags, not by remembering where you put them.

The real files stay where they are, on ext4, in ordinary folders. Atmos
Files is a lens over them, never a replacement, so Linux apps, Steam and
the terminal keep working, and a bug in Atmos Files cannot damage a file.

## The home page: an orbit

(Built as Phase 1's stage 3 and removed the same day, 11 October 2026:
the value is in search. See Phase 1.)

The start screen is a small solar system built from your tags:

- Each tag is a planet; its size is how many files carry it.
- Tags that often appear together (co-occurrence) orbit close to each
  other; unrelated ones drift apart. Namespaces (genre:, series:, type:)
  get their own colour or orbit ring.
- Click a planet to zoom in: its moons are the tags most often paired with
  it, and the files themselves appear as the closest ring.
- A search box sits in the middle, always. The orbit is for browsing and
  delight; search is for finding. Typing narrows the orbit live.
- Only the top N tags are drawn (by count or recent use) so it stays
  readable and fast with thousands of tags.

It fits Atmos's space theme (Liftoff, the Eagle, Exosphere).

## The tag model

- Namespaced tags: `genre:racing`, `mode:multiplayer`, `series:forza`,
  `platform:native`, `type:audiobook`, `source:github.com`, `rating:5`.
  Plain tags without a namespace are allowed.
- Implications: `series:forza` implies `genre:racing`; `type:audiobook`
  implies `type:audio`. Tag once, the broader tags follow.
- Aliases: `car-game` means `genre:racing`; one tag, whatever is typed.
- Counts and autocomplete everywhere, to stop near-duplicate tags.
- Queries: AND by default, `-tag` for NOT, `~tag` for OR, wildcards
  (`series:harry*`), and metadata fields (`width:>=3840`, `added:<7d`).

## Where metadata comes from (no manual tagging marathons)

1. Free, from Atmos itself (provenance): Atmos Browser knows the site and
   page a download came from; the snipping tool knows when and what window;
   Steam knows a game's genres and community tags; git knows the repo.
2. Free, from the files: EXIF (date, camera, place), audio tags (artist,
   album, narrator, series), PDF title and author, image size and
   orientation, video length.
3. Free, from use: which app opens a file, how often, when last; files that
   arrived together minutes apart.
4. Free, from the past: every existing folder name becomes a starting tag
   (`Backgrounds/Best` gives `best`).
5. Cheap, local AI on the GPU, no tokens: CLIP image embeddings (search
   images by meaning, "space", "dark cityscape"), a small text embedding
   model for documents. Runs once in the background; nothing leaves the
   machine.
6. Tag by example: tag three files, Atmos suggests similar ones from the
   embeddings, one click accepts.
7. Tag by doing: dragging a file onto a tag tags it; saving a search makes
   a view.

## Architecture

- **Index:** a Core service (main process), SQLite with full-text search,
  over the home folder (configurable roots; never system folders). Kept
  current with inotify/fanotify plus a periodic rescan. Files are identified
  by inode and a content hash, so renames and moves keep their tags.
- **Tag storage:** on the files themselves as extended attributes
  (`user.xdg.tags`, KDE's convention), mirrored in the index. Tags survive
  moves and copies (cp -a, rsync -X) and other tools can read them.
  Implications and aliases live in the index.
- **Explorer:** an Atmos app window (after the windows overhaul): the orbit
  home, a grid or list of results, a tag sidebar, file previews (Atmos's
  viewer, the audio player, a PDF viewer later).
- **Command bar:** searches the same index (`rev/files genre:racing`, or
  just typing).
- **Virtual folders (v2):** a FUSE file system mounting queries as real
  paths, e.g. `~/Views/genre:racing platform:native/`, so every Linux app
  and file picker can open a query. Read-mostly: entries point at the real
  files; opening or editing a file edits the real one. Prior art: TMSU.
- **File picker (later):** implement the desktop portal's FileChooser so
  Discord, the Browser and GTK apps open Atmos Files to pick files.

## Security and privacy

- Core owns the index and the FUSE mount. Extensions get no access by
  default; a future SDK permission could grant a scoped query (e.g. a music
  extension reading `type:audio`).
- The index and embeddings stay on the machine. Nothing is uploaded.
- Deleting goes to the Trash. Only in the Trash can something be deleted
  for good (Delete permanently, Empty Trash), and only after a confirmation
  (29 Nov 2026; before then Files never deleted at all).
- Tools (10 Dec 2026; files-tools.cjs): right-click a picture, video or
  song → Convert to (a row of formats; Make a smaller / half-size copy;
  a video's sound as MP3), by ffmpeg in Files' sandbox, which reads the
  one file and writes the one new file; Extract here for archives and
  Compress to ZIP, by bsdtar (extracting in the sandbox, into a new
  folder only); Duplicate, Move to… and Copy to… (Files' own picker).
  Every result goes beside its original under a free name, never over
  anything, its progress and Cancel in the status line, Ctrl+Z sends it
  to the Trash. A Windows program's dialog offers Run with Wine when
  Wine is installed (never by opening it). The toolbar has New folder,
  Cut, Copy, Paste, Rename and Delete beside the path.
- Applications (10 Dec 2026), a place in the sidebar above the Trash:
  every installed app from its desktop entry (the same list as the command
  bar, desktop-entries.cjs), with its own icon and its kind of app as the
  type; a double-click or Enter starts it as the command bar does. Read
  only: nothing is dropped there, renamed or deleted. Not in the file
  chooser.
- Provenance (download URLs) is personal data: kept in the index only,
  never in tags written to files unless the user chooses.

## Prior art

BeOS BFS (attributes and live queries), WinFS (cancelled: too big),
macOS tags, Smart Folders and Spotlight, KDE Dolphin with Baloo, TMSU
(tags as a FUSE file system), Hydrus Network (the closest to this for
local files).

## Suggested order

1. Index and metadata extractors (provenance, EXIF, audio, PDF, folders as
   tags) and Steam tags for games. Search in the command bar.
2. The explorer window: results grid, tag sidebar, tag editing, implications
   and aliases, saved views.
3. The orbit home page.
4. Local CLIP and text embeddings; search by meaning; tag by example.
5. FUSE virtual folders.
6. The desktop file-picker portal.

## Open questions

- Which roots to index by default (home only? the Steam library?).
- Whether games are tagged as their install folders, their Steam app IDs,
  or both.
- How the orbit behaves with very few tags on a new install (seed it with
  type: and source: tags so it is never empty).

## Phase 0 (10 October 2026, branch windows-shell)

A normal file browser first, built so the index, the orbit and the views
can plug in later. In Core, like the Terminal: `core/system/files/host/files-*.cjs`
(the main process: paths and their rules, places, listing, the Trash,
copy/move, undo, watching, Open, the viewer's media, Atmos's player)
and `core/system/files` (the window). Steps: 0a the file service, 0b the
window and Open, then Open by type (Atmos's viewer for images and video,
Atmos's player for audio since 29 November 2026; before, songs were handed
to Music through SDK 1.9 `"opens"`), 0c thumbnails and Space preview (reusing the viewer and its
tokens), 0d drag and drop and the folder handler, 0e search, e2e, docs.
Entries carry `id` (device:inode) so the index can key on it. Phase 0 is
done (10 October 2026): what Files does now, its keys, its limits, the
seams for Phase 1 and a security review checklist are at the end.

### 0c: thumbnails and Space (10 October 2026)

**Thumbnails** are made by ffmpeg only inside a sandbox
(`files-sandbox.cjs`); if it can't start, there are none (the icon stays,
said once in the log), and nothing is ever decoded in the main process or a
window. The sandbox, outside in:

- `prlimit`: 1 GiB of address space, 15 s of CPU, no core dumps, 64 files.
  ffmpeg and its libraries take ~450 MB of address space before decoding
  anything; measured in the sandbox, a 100 MP 8-bit PNG needs ~950 MB, a
  100 MP JPEG or WebP ~760 MB, a 50 MP PNG ~800 MB (768 MB, the first
  choice, left a 100 MP JPEG about 10 MB from failing). Heavier ones (a
  100 MP 16-bit RGBA PNG, ~1.4 GB) fail cleanly: a failure marker.
- `ionice -c 3` (idle I/O), and nice 10.
- `bwrap --unshare-all --die-with-parent --new-session --clearenv`: no
  network (its own `lo` only), only `/usr` (read-only) and `ld.so.cache` of
  the system, a private `/tmp`, the root remounted read-only; the one input
  bound read-only from a descriptor Atmos opened (`--ro-bind-fd`,
  `O_NOFOLLOW | O_NONBLOCK`), so it is the file that was checked. The PNG
  comes back on stdout (capped at 2 MB); stderr is dropped, never logged.
- seccomp (`--seccomp`, a BPF program built in Node): x86_64 only (another
  architecture: killed; the x32 calls refused; on other machines, no
  thumbnails). Answered EPERM: sockets (`socket` … `sendmmsg`), `ptrace`,
  `process_vm_readv/writev`, `kcmp`, `pidfd_getfd`, mounts (`mount`,
  `umount2`, `pivot_root`, `chroot`, the new mount API), `unshare`,
  `setns`, keyrings, `bpf`, `perf_event_open`, `userfaultfd`, io_uring,
  kernel modules, `kexec_load`, `kexec_file_load`, `open_by_handle_at`,
  `name_to_handle_at`, `uselib`, `personality`, `acct`, swap, `reboot`,
  `quotactl`, `fanotify_init`. The full list is `DENIED` in
  `files-sandbox.cjs`; `files-sandbox.test.cjs` runs a probe in the real
  sandbox (no `/home`, a socket and `ptrace` refused, the root read-only).

What goes in (`files-thumbs.cjs` `inputCheck`): a regular file (opened
without following a link; a FIFO or device refused without waiting), not
empty, an image or a video by its first bytes (not its name; SVG keeps its
icon, PDFs too: no poppler), an image at most 64 MB, 20,000 px a side and
100 MP by its header (before anything decodes it); ffmpeg is told the
format (`-f`, never a guess: no playlist or concat demuxer), files only,
`-max_pixels` as a backstop. Video: the most typical of its first ~30
frames (ffmpeg's `thumbnail` filter); a video that fades in from black for
longer than that gets a dark thumbnail.

**The cache** is freedesktop.org's: `$XDG_CACHE_HOME/thumbnails/normal/<md5
of the URI>.png` (128 px), with `Thumb::URI`, `Thumb::MTime`, `Thumb::Size`
and `Software` "Atmos Files", 0600 in 0700 folders, written to a temporary
file and renamed. Another program's thumbnail (normal or large) is used
when strictly valid (a whole PNG, ≤ 256 px, ≤ 1 MB, its URI, MTime and Size
the file's; never through a link); a stale one is made again and replaced.
Failures leave a 1×1 marker in `fail/atmos-files-1/`, not tried again until
the file changes; none for what isn't thumbnailed, none when the sandbox
can't start. **Pruning**, at most once a day (`fail/atmos-files-1/last-pruned`)
a few seconds after Files opens: only a regular file (not a link) directly
in `normal/`, `large/` or `fail/atmos-files-1/`, named `<32 hex>.png`, a PNG
whose text says `Software` "Atmos Files", older than 30 days, or the oldest
of those while together they pass 500 MB. Never another program's.

**Scheduling**: only what's on screen (the view says), nearest the top
first, 2 sandboxes at once; each ask replaces the tab's queue, so what
scrolled away is dropped; a folder left or a tab closed drops its queue and
its tokens; a thumbnail finished after its tab left the folder never
reaches it. The window gets each by token (`atmos-files://thumb/…`, its own
token store, valid for Files' window only), never a path.

**Space** on the focused item: an image or a video in the viewer, in the
window under its title bar (Space or Esc closes it, the arrows step through
the folder's images and videos in its order, Enter goes full screen); a
folder, how many items and how big (walked without following links, at
most 20,000 entries or 2 s: "at least"); a song, its title, artist, album
and length, read by ffprobe in the same sandbox and treated as untrusted
(control characters and direction overrides removed, 200 characters each,
plain text); anything else, its properties.

### 0d: drag and drop, the folder handler; covers for opened songs (10 October 2026)

**Drag and drop.** Onto a folder (in the list, grid or compact view, a
place in the sidebar, a tab, a piece of the path bar), onto the Trash, or
onto the folder shown. A move on the same drive and a copy onto another
(by the items' device numbers and the folder's); Ctrl copies, Shift moves;
the pointer and the status line ("Move 2 items to “Pictures” (Ctrl:
copy)") say which before the drop. Held over a folder about 800 ms, it
springs open (a tab comes to the front); let go nowhere, or Esc, and the
tab goes back where the drag started. Refused before the drop, and said: a
folder onto itself or into a folder inside it, a move into the folder it's
already in, a read-only folder shown; anything else Files can't do is
said after (the same words as a paste).

**Where a drag starts; box selection (6 Dec 2026).** As Windows Explorer's
Details view: an item is dragged by its icon and name only (`.files-grab`,
the one draggable part of a row). Pressed anywhere else in a row (past its
name, its Modified, Size or Type) or on the space below the rows and moved
4 px, a rectangle is drawn (white ink, faint: `.files-box`), and the rows
it touches are chosen as it goes: a plain box replaces the selection, Ctrl
turns over what it touches against the selection held when it began,
Shift adds to it. Held within 32 px of the list's top or bottom edge, the
list scrolls. The rows come from the numbers (`model.js` `rowsInBox`:
rows 30 px from 4 px down), never from what's drawn, so a box over a long
folder counts rows scrolled past; `boxMode` and `boxSelection` make the
selection. The focus ends at the row the pointer is on, Shift+click's anchor
where the box began. The click that ends a box is swallowed (else the
background's click would clear it); a press let go without moving is a
click as before (a row's empty part chooses the row, the space below clears
the selection). Super+drag stays the compositor's (the desktop canvas).

Every drop goes through the main process first (`files-drop.cjs`,
`files:drop-sources`): Files' own items by path and identity (device and
inode: still the entry the window showed), another app's as `file://`
URIs only (no other scheme, no host but `localhost`, no text; one that
isn't and the whole drop is refused). Each is an absolute path that is
there now (a link is the link, not followed), that Files may read and give
away: never inside Atmos's own data, its cache (`$XDG_CACHE_HOME/atmos`)
or the thumbnail cache (`mayGive`; a paste's copy is held to it too). The
window gets back an id and nothing it could change: `files:drop-plan`
runs the same plan as a paste (then the same paste, with Replace / Keep
both / Skip, progress, Cancel and undo), `files:drop-trash` the same
Trash as Delete. Out of the Trash a drag only restores, to where each came
from. Out to other apps: the selected files themselves, as the system's
file drag (5 Dec 2026: a page's `text/uri-list` reached a browser as a
link, not an upload). A real drag's `dragstart` stops the page's drag and
asks `files:drag-out` with the items (`{ path, id }`, checked as a drop's:
`files-drop.cjs` `outgoing`, the paths as text; a name that isn't UTF-8
keeps the page's drag), and the main process calls
`webContents.startDrag({ files, icon })` (the icon theme's icon for the
first file, else Atmos's mark), which answers when the drag is over.
Inside Files that drag is still Files' own (its state kept until
0.4 s after the answer): a drop is the same move or copy, a held folder
springs open. The system's drag offers copy and link only, so a move is
shown to it as copy and done as a move. Another app's files dropped
without URIs are read from the drop's files (`webUtils.getPathForFile`)
and checked as URIs. From the Trash, nothing goes out. A drop elsewhere in
the window does nothing; nothing is ever opened or run by a drop.

**The folder handler.** Settings → Files → "Open folders
from other apps", off by default (and switched off with Atmos Files). On
(`files-handler.cjs`): writes `$XDG_DATA_HOME/applications/atmos-files.desktop`
(`MimeType=inode/directory;`, `Exec=<atmos-control> open-folder %U`,
`NoDisplay=true`, marked `X-Atmos-Files=1`; never over a file of that name
that isn't Atmos's), notes the default before (`xdg-mime query default
inode/directory`) in Files' settings, and runs `xdg-mime default
atmos-files.desktop inode/directory` (which writes
`$XDG_CONFIG_HOME/mimeapps.list`). Off: `xdg-mime default <the one noted>
inode/directory` if Atmos Files is still the default (none noted: none
given back, and folders go to whatever else declares them), then that one
file removed if it's still Atmos's. Programs run with execFile and an
argument array, never a shell. A folder opened from another app arrives as
one line on Atmos's control pipe (`atmos-control open-folder <URI>`:
a `file://` URI or an absolute path, no control characters), and is
checked in the main process as any path Files reads (a file: its folder)
before a tab opens there. If Atmos isn't running, atmos-control says so
and nothing opens.

Not built: `org.freedesktop.FileManager1` on the session bus (what a
browser's "Show in folder" and many apps' "Open containing folder" ask
for). It would need a D-Bus service in the main process (a D-Bus library,
or `gdbus`), taking the name on the session bus, the methods ShowFolders,
ShowItems (select the items) and ShowItemProperties, each URI checked as
the control channel's are; and settling who owns the name when Nautilus
or another file manager is running (first come keeps it).

**Covers for opened songs.** A song opened from Files plays in Atmos's
own player (`player.cjs`, Files' player bar; 29 November 2026: Music, the
extension it was handed to through `"opens"`, deleted). Its title, artist
and album are read in the sandbox; its picture is the album cover in its
folder (`files-host.cjs` `folderCover`: `cover`, `folder`, `front`,
`album`, `albumart`; `.jpg .jpeg .png .webp`, any case; a regular file,
not a link, at most 10 MB, an image by its first bytes). Nothing is
handed to an extension.

### 0e: search by name (10 October 2026)

The filter box filters the folder shown. **Search subfolders** (the toggle
beside it, or Ctrl+Shift+F) makes it a search of that folder and every
folder under it, by file name: a case-blind part of the name, or a glob
when the text has `*` or `?` (the whole name; nothing else is special, no
regex). Beside it, while on: the kind (Images, Videos, Audio, Documents,
Folders) and when it was modified (today, this week, this month, this
year). The results are a list with a **Folder** column (where each is,
from where the search began; `·` there itself), sorted by relevance (the
whole name, then its start, then elsewhere; then the shorter path); a
column's header sorts by it instead. The path bar shows the folder and the
search; Up, or a piece of the path bar, goes back to a folder.

The walk runs in a process of its own (`files-search-worker.cjs`, started
by the main process as an Electron utility process: not the window, not the
main process's own thread; one message in, batches and an end out; no
shell, no arguments from the window; its environment PATH alone, and,
only when Atmos itself was started with it, `ATMOS_TEST_SEARCH_GATE`: a
test's gate, a file the walk waits at before each folder while it's
there, never past the 30 seconds, so the e2e and unit tests catch a
search still running without a large tree). It never follows a link (a link is
found as itself), never walks onto another drive than the one the search
began on (counted: "N folders on other drives not searched"), skips hidden
files and folders unless Ctrl+H shows them, and never looks in Atmos's own
data (`~/.config/atmos`), its cache (`~/.cache/atmos`), the thumbnail cache,
`/proc`, `/sys` or `/dev`; a search that begins inside one is refused.
Caps: 5,000 results ("showing the first 5,000"), 32 folders deep, 30
seconds, 2 million entries looked at; a folder that can't be read is
counted ("N folders couldn't be read") and passed over. Results come in
batches as they're found ("Searching… N found so far"). Typing again, the
filters, leaving the search, Esc, closing the tab or the window stops it:
its process is killed there and then (`files-search.cjs`; one search a
tab, at most four a window, and killed past 32 s whatever it says).

Results are things on disk like a folder's: Open, Open with, Space, rename,
Delete to the Trash, cut and copy, drag out (and onto a folder among them),
thumbnails (asked for by whole path), all through the same channels and
checks as in a folder; after a change the search runs again. **Show in
folder** (right-click) opens a result's folder with it chosen. Paste into
results is refused ("Paste into a folder: search results aren't one"), as
is a drop on their background.

By name only: what's inside files (content search) is a later phase.

## Phase 0: what Atmos Files does now

Done (0a–0e): a file browser in Core with list, grid and compact views of
any size (drawn only where on screen; since 3 December one list with
columns, see "One view: Details"), tabs, places, bookmarks (GTK's
file), the path bar, hidden files, a per-folder view; new folder, rename,
copy and move (`cp -a`, gentle onto FAT/exFAT/NTFS) with progress, Cancel
and Replace / Keep both / Skip; the freedesktop Trash (with drives'
Trashes) and Restore; undo; watching folders; Open by type (Atmos's viewer
for images and video, Atmos's player for audio with its tags and folder
cover, the default app for the rest; programs and scripts never run), Open
with; thumbnails made in a sandbox, in the shared freedesktop cache; Space
for a quick look; drag and drop inside Files and with other apps; the
folder handler for other apps (`atmos-control open-folder`); search by
name; Set as Wallpaper (right-click an image or an MP4/WebM video). It
opens in the folder you were last in (`files-prefs.json` `last`; home the
first time, or if that folder's gone); the file chooser there too (the
folder you last chose from), unless the app asks for a folder of its own
other than your home.

Not done, or not possible yet:

- PDF and document thumbnails (they'd need poppler or similar in the
  sandbox; PDFs keep their icon), SVG thumbnails (an SVG keeps its icon).
- `org.freedesktop.FileManager1` on the session bus (a browser's "Show in
  folder"): not built (see 0d).
- Content search; tags (Phase 1: the index is Stage 1, below).
- A video's thumbnail is the most typical of its first ~30 frames: one
  that fades in from black for longer gets a dark thumbnail.
- A folder's size (Space) stops at 20,000 entries or 2 seconds ("at
  least …").
- Copying a file whose own path isn't UTF-8 (move and Trash work).

## Keys

| Keys | What |
|---|---|
| Alt+Left, Backspace | Back |
| Alt+Right | Forward |
| Alt+Up | Up (from a search: its folder) |
| Alt+Home | Home |
| Ctrl+L, Alt+D | Type a path |
| F5 | Refresh (a search: search again) |
| Arrows, Home, End, Page Up/Down | Move; Shift for a range; Ctrl moves without choosing |
| Ctrl+Space | Choose or unchoose the focused one |
| Ctrl+A | Choose all |
| Typing a name's start | Go to it |
| Enter / Shift+Enter | Open / a folder in a new tab |
| Space | Quick look (Space or Esc closes it; ← → step; Enter full screen) |
| Alt+Enter | Properties |
| F2 | Rename |
| Delete | To the Trash; in the Trash, asks, then deletes for good |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut, paste |
| Ctrl+Shift+C | Copy the path of what's chosen (nothing chosen: of the folder) |
| Ctrl+Z | Undo |
| Ctrl+Shift+N | New folder |
| Ctrl+D | Add the folder to Places |
| Ctrl+H | Hidden files |
| Ctrl+F | The filter box |
| Ctrl+Shift+F | Search subfolders, on or off (the index off) |
| Typing in the search box (the index on) | Fast search: everywhere in your home, as you type |
| Enter / Ctrl+Enter in the search box (fast search) | Open the first result (or the one chosen) / show it in its folder |
| Ctrl+Enter on a search's result | Show in folder |
| Esc | Stop a search running; else unchoose |
| Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+Shift+Tab | New tab, close it, next, previous |
| Ctrl while dropping / Shift while dropping | Copy / move |

## Known limitations

- Search is by name, under one folder, on one drive; at most 5,000 results,
  32 folders deep, 30 seconds.
- A folder lists at most 200,000 entries ("only the first … are shown").
- What the pointer shows while dragging from another app (move or copy) is
  decided when it's dropped: its files aren't known before.
- If Atmos isn't running, a folder another app opens with Atmos Files
  opens nowhere (atmos-control says so).
- Thumbnails need bwrap, prlimit and ffmpeg, and x86_64; elsewhere, icons.

## Seams for Phase 1 (tags)

Where a tag and index system plugs into what Phase 0 built:

- **Identity.** Every entry carries `id` = `device:inode`
  (`files-paths.cjs` `identity`, set in `files-host.cjs` `entryOf`, the
  search worker, the Trash listing). Undo (`files-journal.cjs`) and drops
  (`files-drop.cjs`) already check it. An index keyed on it survives
  renames and moves on one drive; a copy, a move across drives, or a file
  rewritten by an editor that replaces it gets a new one (a content hash or
  `user.xdg.*` xattrs, which `cp -a` keeps, would carry tags across).
- **Where a view's items come from.** A tab's `location` (`{ kind:
  'folder' | 'trash' | 'search', … }`) is turned into entries by
  `load(tab)` in `files-app.js` (a folder through `files:list` in chunks;
  the Trash through `files:trash-list`; a search through
  `files:search-start` in batches). A new kind (`tag`, `orbit`) is one more
  branch there and one more source in the main process; items with their
  own `path` (as search results have) already work anywhere: keys
  (`model.js` `itemKey`), `pathOf`, the Folder column, every action.
- **Thumbnails and previews.** Asked for by the view's range
  (`view.js` `onRange` → `wantThumbs` → `files:thumbs`, by name in a folder
  or by whole path) and served by token (`atmos-files://thumb/`); Space and
  Open through `files:media` (`atmos-files://media/`). A tag view gets both
  by giving its items paths.
- **The sidebar.** `drawSidebar()` in `files-app.js` from `files:places`
  (`files-host.cjs` `places`: your folders, drives, GTK bookmarks, the
  Trash); a "Tags" group is one more list there, and a place's
  `location` can be any kind.
- **Search.** `files-search-worker.cjs` `search` matches names
  (`matcher`) and filters kinds and times; a tag query would be answered by
  the index instead, through the same `files:search-start` channel shape
  (batches of entries with `path`, `rel`, `rank`), so the results view, its
  sorts and its actions stay as they are.
- **Changes to keep an index current.** `files-watch.cjs` (a tab's folder,
  inotify, names changed) and the journal of what Files itself did
  (`files-journal.cjs`: rename, move, copy, Trash, restore, with
  identities).

## Security review checklist (Files)

IPC (all `files:*` through `_filesHandle` in `main.js`: only a panel
window whose panel is `files`, or the desktop window when there are no
panel windows; `ipc-gate.test.cjs` checks every channel is gated):

- `files:places`, `files:list`, `files:list-cancel`, `files:infos`, `files:watch`, `files:unwatch`: read a folder (`resolveRead`: real path, `/proc` `/sys` `/dev` refused), at most 200,000 entries in chunks of 1,000.
- `files:open`, `files:apps-for`, `files:open-with`: gio open / gio mime / gio launch with argument arrays; programs, scripts and desktop entries never run (`files-open.cjs`), by the type gio gives or any type it's a subclass of (shared-mime-info's `subclasses` and `aliases`, as gio reads them: gio open looks for an app by a type's parents too, so a DOS program, `application/x-dosexec`, would go to Wine as a Windows program).
- `files:media`, `files:media-keep`, `files:media-release`: a token for an image or video by its first bytes, for that window only.
- `files:thumbs`, `files:thumbs-release`: thumbnail tokens for a tab (by name in a folder, or whole paths for search results, each checked as a read).
- `files:folder-info`, `files:audio-info`: Space's folder size (capped) and a song's tags (ffprobe in the sandbox).
- `files:search-start`, `files:search-cancel`: search by name in a utility process; one a tab, four a window; Atmos's own folders excluded.
- `files:mkdir`, `files:rename`, `files:trash`, `files:trash-list`, `files:restore`, `files:erase`, `files:empty-trash`: changes only where `mayWrite`/`mayChange` allow (home and your drives; never Atmos's data, caches or thumbnail cache, never your home itself).
- `files:plan`, `files:paste`, `files:cancel`: copy and move (`cp` by execFile; nothing overwritten: Replace trashes first); a copy's source must be `mayGive` (never Atmos's own data or caches).
- `files:drop-sources`, `files:drop-plan`, `files:drop-trash`, `files:device`: drops checked in main (`files-drop.cjs`); the window acts on an id.
- `files:undo`: the window's own journal only.
- `files:bookmark`, `files:unbookmark`, `files:rename-bookmark`, `files:move-bookmark`: GTK's bookmarks file (temp file, renamed): the sidebar's added Places.
- `files:prefs`, `files:set-prefs`, `files:take-pending`, `files:copy-text`, `files:fullscreen`: settings, folders asked for from outside, the clipboard (text, ≤ 1 MB), the window's fullscreen.
- `files:wallpaper`: Set as Wallpaper (`files-host.cjs` `wallpaper`): a regular file it may read, opened `O_NOFOLLOW`, its real path UTF-8, its real name one the wallpaper takes (not a dot file) and its first bytes that kind's (`wallpaper-source.cjs` `wallpaperKind`: PNG, JPEG, GIF, WebP, AVIF, BMP; MP4, WebM); an image read whole from that fd (≤ 128 MB) and handed to the desktop window as bytes, a video remembered and played from its place (`atmos-wallpaper:`); the path kept for `rev/wallpaper next` (`wallpaper-source.json`). Nothing written beside the file.
- `files:enabled`, `files:set-enabled`, `files:handler`, `files:set-handler`: the desktop window only (Settings).
- `files:index-status` (Files' window) and the event `files:index-progress`: the file index's state (Phase 1), numbers only, never a name. `files:index`, `files:set-index`: Files' window too (its ⋯ menu's "Index my files" and its options; Settings' until 10 Dec 2026).
- `files:index-search` (fast search): Files' window, and the desktop window (its command bar's `rev/find`) whether panel windows are open or not (`_filesHandle(…, { desktop: true })`, with `files:index-open`; no other channel gives the desktop window that); the query checked (`files-search-query.cjs` `parseQuery`: ≤ 200 characters, no control characters, ≤ 16 terms) before it's asked; one question at a time a window (an older one waiting answered `{ stale }`, never asked); every result (a file, a folder or a link, as the index says) checked by `indexRows` (also: no hidden name on the way unless Settings' "Include hidden folders" is on, the main process's own setting, never asked of the window; Atmos's own folders refused either way) before anyone sees it; the ranges marking its words checked as numbers within its name. `files:index-open` from the command bar: the row checked again (`indexRow`), then opened as Files opens anything (a program never run), or (`{ show: true }`, Shift+Enter) its folder in Files with it chosen, through `itemToShow` as any "Show in folder".
- `files:index-rings`, `files:index-planet`, `files:index-files`, `files:index-open` (Phase 1, stage 2): the index's questions (`files-query.cjs`, in its own process); the facet checked before it's asked; the answers checked after (`cleanRings`, `cleanPlanet`); every file row checked as a typed path and more (`indexRows`, `indexRow`: plain path, inside home, not Atmos's own, no link on the way, the same device and inode now) before the window sees it or anything is opened.

Tokens (`files-media.cjs`, `atmos-files://`, privileges standard/secure/stream, not fetch or CORS):

- `media/<token>`: 24 random bytes, base64url; for one window; an image or video by content; idle 10 minutes (renewed while read, kept alive while shown), at most 64 a window; all gone when the viewer closes or the window goes.
- `thumb/<token>`: the same, its own store (at most 4,096 a window), grouped by tab: gone when the tab leaves the folder or search, or closes.

Sandbox (`files-sandbox.cjs`, for ffmpeg thumbnails and ffprobe tags):
`prlimit --as=1073741824 --cpu=15 --core=0 --nofile=64 -- ionice -c 3 -- bwrap --unshare-all --die-with-parent --new-session --clearenv --setenv PATH /usr/bin --ro-bind /usr /usr` (+ `/lib`, `/lib64`, `/bin`, `/sbin` links, `ld.so.cache`, `/proc`, `/dev`, a tmpfs `/tmp`) `--ro-bind-fd 3 /in/input --remount-ro / --chdir /tmp --seccomp 4 -- <ffmpeg|ffprobe …>`; seccomp: x86_64 only, the x32 calls refused, `DENIED` answered EPERM (sockets, ptrace, process_vm_readv/writev, kcmp, pidfd_getfd, mount and the mount API, pivot_root, chroot, unshare, setns, keyrings, bpf, perf_event_open, userfaultfd, io_uring, modules, kexec, file handles, uselib, personality, acct, swap, reboot, quotactl, fanotify_init). Input checked first (regular file, `O_NOFOLLOW|O_NONBLOCK`, first bytes, ≤ 64 MB, ≤ 20,000 px a side, ≤ 100 MP); stderr never logged.

Grants into extensions: none. Files hands nothing over (audio plays in Atmos's player since 29 Nov 2026), and the SDK's `"opens"` machinery (`grantOpened`, `context.opened`, `atmos.files.onOpen`) went in SDK 1.19.

Drops (`files-drop.cjs`): Files' own items by path and `device:inode`; other apps' `file://` URIs only (no other scheme, host only `localhost`, no NUL, no whitespace, ≤ 8,192 characters; one bad refuses all); each there now (`lstat`, not followed), `mayRead` and `mayGive`; the destination `resolveInto` (`mayWrite`); held 2 minutes, at most 4 a window, used once by that window.

The folder handler (`files-handler.cjs`, Settings, off by default): writes `$XDG_DATA_HOME/applications/atmos-files.desktop` (temp file renamed; never over one that isn't marked `X-Atmos-Files=1`); runs `xdg-mime query default inode/directory`, `xdg-mime default atmos-files.desktop inode/directory`, and off `xdg-mime default <the one before> inode/directory` (execFile, argument arrays, only HOME/XDG variables passed); `atmos-control open-folder` writes one checked line (`file://` or absolute, no control characters, ≤ 8,192) to the 0600 control pipe; main checks it as a read (`folderToOpen`).

The file index (Phase 1; `files-index*.cjs`): its own utility process (`files-index-worker.cjs`; PATH alone in its environment; umask 077; nice 19, and `ionice -c 3 -p` by the main process); no network use; reads names and `lstat` only, never a file's contents; never follows a link, never crosses onto another device, never walks hidden folders (unless "Include hidden folders"; even then never `.git` and the like, the Trash or `$XDG_CACHE_HOME`), `SKIP_DIRS` or Atmos's own folders (`policy.guarded()`, which now includes the index's own folder, so Files never trashes, changes or copies it out); caps of 5,000,000 entries, 64 deep, 20 minutes a pass. Its file `$XDG_DATA_HOME/atmos/files-index/index.sqlite` (folder 0700, refused if it's a link or not yours; files 0600), opened by that process alone. **The index is never an authority**: it hands the main process numbers in Stage 1, and in Stage 2 paths, each of which is checked exactly as a path typed by hand (`resolveRead`, `O_NOFOLLOW`, device and inode, first bytes) before anything is opened, shown, thumbnailed, dragged or handed on; an index path is never a token or a grant by itself.

Every delete Files makes (nothing of yours is deleted outside the Trash; trashing moves, never unlinks):

- `files-trash.cjs` erase (Delete permanently, Empty Trash; `files:erase`, `files:empty-trash`): only an entry the Trash lists now, by its Trash and its name in `files/` (no `/`, `.` or `..`), its device and inode the ones the window saw; walked with `lstat`, never through a link (a link is unlinked itself), never onto another file system mounted inside (EBUSY); your read-only folders in it made writable to be emptied; then its `info/<name>.trashinfo` and directorysizes line. The window asks every time, Cancel the default. Not undoable.
- `files-trash.cjs` restore: unlinks the restored item's own `info/<name>.trashinfo`, only in that Trash's `info/`, only after the item is back, only if it is a regular file.
- `files-thumbs.cjs` prune: unlinks thumbnails only if a regular file directly in `normal/`, `large/` or `fail/atmos-files-1/`, named `<32 hex>.png`, tagged `Software=Atmos Files` (checked again just before), older than 30 days or the oldest past 500 MB; at most once a day.
- `files-handler.cjs` off: unlinks `atmos-files.desktop` only if it is a regular file marked `X-Atmos-Files=1`.
- `files-index.cjs` "Index my files" off (and, as Atmos starts, while it's off): unlinks only `index.sqlite`, `index.sqlite-wal`, `index.sqlite-shm` and `index.sqlite-journal` in `$XDG_DATA_HOME/atmos/files-index`, each only if it is a regular file, after its process has stopped; then removes that folder only if that leaves it empty (`rmdir`).
- Replaced by rename (atomic writes, not deletes): a stale thumbnail (`writeAtomic`), GTK's bookmarks file, the desktop entry, Files' settings.

## Phase 1 (from 11 October 2026, branch files-orbit)

The index and what's built on it: 1 the index (below), 2 the query
layer and its channels, 3 the orbit home page (built and removed on 11
October 2026: the value is in search, not in a picture of the counts; its
code is commit 7f1fd0f on `files-orbit`), fast search (below), 4 (later)
content facts and your own tags. Layers, each testable alone:

1. **Names** (`files-index-store.cjs` `entries`): every file, folder and
   link under your home by its parent and its name's exact bytes, with
   kind, size, mtime, device and inode, and the project it's in.
2. **Facts** (`vals`, `facts`): rows of (file, key, value, source); source
   one of `names`, `content`, `folder`, `audio`, `image`, `user` (`user`
   reserved for tags you make, not built yet). Counts are over facts.

### Stage 1: the index (11 October 2026)

Atmos Files → ⋯ menu → **Index my files** (Settings → Files until 10 Dec 2026), off by default ("Atmos
keeps a list of the names, sizes and dates of the files in your home
folder (never what's in them), on this computer only, so Atmos Files can
show them by kind, date and folder. Hidden folders, other drives and build
folders are left out. Switching it off deletes the list."; since 17
October: "…so Atmos Files and rev/find can find them by name, kind, date
and folder. Other drives and build folders are left out, and hidden
folders unless you include them below…"). Options under it, off by
default: **Count files in code projects**, **Include hidden folders**
(17 October, under fast search), and **Fast name search** (a trigram full-text index of names: built only when on,
dropped when off; about 1.7× the index's size on a home measured). Turning
"Index my files" off stops its process and deletes the index; so does
Atmos starting while it's off (anything left of one). Atmos Files switched
off stops the index but keeps it (its own switch deletes it).

- **Where.** `$XDG_DATA_HOME/atmos/files-index/index.sqlite` (and SQLite's
  `-wal`, `-shm`): the folder 0700, the files 0600. Its parent,
  `$XDG_DATA_HOME/atmos`, is made 0700 only if it's missing; it's left as
  it is otherwise (`linux/install.sh` puts `Atmos.AppImage` there, 0755).
  SQLite is Node's own
  `node:sqlite` in Electron's Node (Electron 44.5.1: Node 24.21, SQLite
  3.53.4 with FTS5): no native module.
- **Who.** Its own Electron utility process (`files-index-worker.cjs`,
  "Atmos Files index"), started about 15 s after Atmos (or at once when
  switched on), at nice 19 and the idle I/O class, with nothing in its
  environment but PATH. It alone opens the file. The main process
  (`files-index.cjs`) passes its progress to Files' windows
  (`files:index-progress`) and asks it questions (`request`, Stage 2).
- **The root.** Your home's real path, never system folders (more roots
  later). Files are known by device and inode: a rename or a move keeps
  the row, its facts and, for a folder, everything under it; no content
  hash in v1.
- **The walk.** `readdir` with the entries' types, and an `lstat` of every
  entry (Stage 0 measured both; at ~10,000 files the whole walk is 30–50
  ms either way, and size, mtime and inode are needed for the facts and
  the identity anyway). Synchronous, in steps of 50 ms (progress,
  answers, stopping between them); each step is one transaction, and the
  folders still to visit are saved with it, so a first build stopped
  midway goes on from there.
- **Kept current.** A full pass (every entry `lstat`'ed) when it starts
  and every hour (every 5 minutes without watches); inotify (`fs.watch`) on every folder indexed, a
  change gathered for 0.4 s (at most 3 s) and just the names it said
  changed looked at again (a whole folder when it can't say, past 1,000
  names, or for what can change the folder itself: a subfolder, `.git`, a
  manifest); and above **500,000 entries** the timer's passes skip a folder
  whose mtime hasn't changed since it was last listed. Why only then: a
  folder's mtime changes when something in it is added, removed or
  renamed, not when a file in it is edited in place, so a pruned pass
  misses those edits (only that folder's watch sees them); below the
  threshold a full pass costs little (54 ms on the home measured) and
  misses nothing. A folder changed within the last 2 s is never trusted
  for pruning (a second change in the same clock tick wouldn't move its
  mtime; git does the same). **Watches** cost one of your inotify watches
  a folder (`fs.inotify.max_user_watches`, shared with every app): at
  most 50,000, or a quarter of the system's limit if that's less (read
  as the index starts), so other apps always have most of them; past that, or
  when the system says there are none left, every watch is given back
  and the timer's passes come every 5 minutes instead, and Files' status
  line says "Index: live updates paused" (its tooltip why). Back to live
  at a full pass that finds few enough folders again; after "none left",
  not until the index starts again (so it never takes the system's last
  watches from other apps every few minutes). A folder made since the
  last full pass is watched as soon as it's seen.
- **Code projects.** A folder holding `.git` (a folder; or a file, for a
  git worktree: marked `worktree`) is one project: the fact
  `project:<its path under home>` on that folder, its size and count the
  total of its files; every file inside is `in_repo` (the `repo` column),
  still indexed, but left out of the type, folder, year, month, age and
  size counts unless "Count files in code projects" is on. The outermost
  project wins (a checkout inside another is part of it); your home
  itself is never one (a dotfiles repository in `~/.git`).

#### What the index leaves out

Hidden files and folders (a dot name), unless "Include hidden folders" is
on (see Fast search, Hidden folders); folders on another device than
your home's (so `/mnt/windows` and anything mounted under home); links'
targets (a link is recorded as a link, by name, never followed);
Atmos's own folders (`~/.config/atmos`, `~/.cache/atmos`, the thumbnail
cache, the index's own folder); pipes, sockets and devices; and the
folders in `SKIP` (`files-index-facts.cjs`, one constant, by exact name,
wherever they are):

- `SKIP.always`, skipped everywhere: `node_modules`, `bower_components`,
  `.venv`, `__pycache__`, `.mypy_cache`, `.pytest_cache`, `.ruff_cache`,
  `.tox`, `.nox`, `.next`, `.nuxt`, `.svelte-kit`, `.turbo`,
  `.parcel-cache`, `.angular`, `dist-newstyle`, `.stack-work`, `.gradle`,
  `.zig-cache`, `zig-cache`, `CMakeFiles`, `.terraform`, `.direnv`;
- `SKIP.inProject`: `target`, `venv`, `build`, `dist`, skipped only inside
  a code project (a folder holding `.git`) or in a folder holding one of
  `SKIP.manifests` (`Cargo.toml`, `pyproject.toml`, `setup.py`,
  `setup.cfg`, `Pipfile`, `package.json`, `go.mod`, `pom.xml`,
  `build.gradle`, `build.gradle.kts`, `settings.gradle`,
  `CMakeLists.txt`, `meson.build`, `stack.yaml`, `cabal.project`,
  `build.zig`, `mix.exs`, `Gemfile`, `composer.json`, `deno.json`; not
  `Makefile` or `requirements.txt`, which sit beside folders of yours too
  often). A folder of yours called `build` or `dist` anywhere else
  is indexed. A manifest that appears later makes the folder's next
  listing leave them out (and their rows go).

#### The facts (v1)

From the names layer only: nothing is read from inside a file.

| Key | Values | Source | Notes |
|---|---|---|---|
| `type` | image, video, audio, document, archive, code, other | names | **UNVERIFIED**: from the extension alone (`TYPES`); a content check (Stage 4) would add the same key with source `content` |
| `folder` | the top-level folder under home; `~` for home itself | folder | |
| `year` | 2026 | names | from the mtime, local time |
| `month` | 2026-10 | names | from the mtime, local time |
| `age` | today, week, month, year, older | names | today: since local midnight (and the future); week, month, year: the last 7, 31, 365 days. Moved on as time passes after each full pass (`refreshAges`), from the same table as a new file's (`ageRanges`) |
| `size` | empty, tiny (< 10 KB), small (< 1 MB), medium (< 100 MB), large (< 1 GB), huge | names | |
| `project` | its path under home | folder | on a code project's folder, not its files |

#### Limitations (Stage 1)

- A file edited in place in a folder that a pruned pass skips (indexes
  over 500,000 entries) is seen only by that folder's watch.
- A file replaced at the same name keeps that name's row and facts (an
  editor saving through a new file, as intended); so does `mv a x; mv b a`
  (b takes a's facts, a at x starts afresh).
- A move across drives, or a copy, is a new file (a new inode): facts
  don't follow. Hard links are separate rows.
- While live updates are paused, changes are seen within 5 minutes; while
  Atmos isn't running, at its next start.
- Names that aren't UTF-8 are indexed by their bytes and shown with U+FFFD.

The numbers on the home measured (11 October 2026; counts only): 10,120
entries (9,059 files, 1,061 folders); 3,219 files outside code projects,
5,840 inside 6 projects (5 of them git worktrees); first pass 216 ms,
a full pass after it 54 ms; the index 2.1 MB (3.5 MB with the name index,
built in 57 ms); the process ~117–125 MB resident (most of it Electron's
own); 1,061 watches.

#### Facts by name, tags by inode

Every fact in v1 is **derived**: worked out again from a file's name, its
folder and its `lstat` whenever those change, so keeping them on the
index's row for that name is fine (a file replaced at the same name keeps
them, which is what's wanted for derived facts). **Your own tags, when
they come (stage 4), are never keyed by name**: they belong to the file
itself, by device and inode, and their source of truth is the file's
extended attribute (`user.xdg.tags`, KDE's convention: `cp -a` and
`rsync -X` keep it, other tools read it); the index only mirrors it, and
reads it again when the inode changes.

### Stage 2: the questions and their channels (11 October 2026)

`files-query.cjs`: plain Node over the index's store (no Electron, no
window, nothing opened), asked in the index's own process
(`files-index-worker.cjs` ops `rings`, `planet`, `files`, `resolve`):

- **rings**: for each facet (`type`, `folder`, `project`, `year`, `month`,
  `age`, `size`, in that order) its values (planets) with their files,
  bytes and `recent` (files changed in the last 7 days: the glow), the
  biggest 24, the rest counted (`more`, `others`); the sun's total.
  `project` is its own ring: each code project counted by its own files.
  A ring with fewer than two values says nothing to compare: `shown`
  false (on the home measured, `year` has one value). Nothing draws the
  rings since the orbit was removed; they may serve facet filters. Kept in the index's process
  until the index changes (or a minute passes).
- **planet** (`{ key, value }`): its count, bytes and recent, and its
  moons: the values most often found with it (never its own key; a
  project too, when files in projects count), counted over its first
  50,000 files (`sampled` says when it had more), the 24 most found;
  asked when a planet is clicked, not before.
- **files** (`{ filters, offset, limit, sort }`): the files matching every
  filter (1–4 facets: how deep moons are followed), a page of at most 500
  at a time, starting no further than 100,000 in; newest first, or by name
  or size.
- **resolve** (an entry's id): its row and path.

Limits: a key is `[a-z][a-z0-9_-]{0,63}`; a value 1–1,024 characters of
well-formed text with no control character; the same facet not twice.
**"Count files in code projects" is one switch for every answer**
(Settings' alone; the window never chooses it): off, files inside a
project are left out of the sun, every ring but `project`, every planet,
every moon and every list (a project's own list is its files either way);
on, they're in all of them. Every ring of one key then adds up to the
sun's total.

Channels (Files' window alone, through `_filesHandle`; `ipc-gate.test.cjs`
and the e2e check the others are refused): `files:index-rings`,
`files:index-planet`, `files:index-files`, `files:index-open`. What the
index's process answers is checked in the main process before the window
sees it:

- rings and planets (`cleanRings`, `cleanPlanet`): only the known rings,
  counts as numbers, values as well-formed text with no control
  character, at most 1,024 characters (a value with markup in it stays
  text: the window shows it as text);
- a planet's files (`files-host.cjs` `indexRows`,
  `files-index-results.cjs`): each row's path must be a plain absolute
  one (no `.` or `..`, no empty name, no NUL, within PATH_MAX and
  NAME_MAX), inside your home's real path, never in Atmos's own folders
  or `/proc` `/sys` `/dev`, with no link on the way (its parent's real
  path is its parent), and there now, `lstat`'ed: a regular file with the
  device and inode the index has. What passes becomes an entry like a
  search result's (path, name, folder, identity, and the index's `entry`
  id), so Open, Space, thumbnails, drag and drop, Set as Wallpaper and the
  rest go through the same channels and checks as anywhere else; what
  fails is left out and counted (`dropped`), never named: Files says
  "412 shown of 418" (`model.js` `indexListNote`);
- open by entry id (`files:index-open`): the row resolved, checked as
  above (`indexRow`), then opened as any path is (`open`: `resolveRead`,
  never run).

**The hostile-index test** (`files-index-hostile.test.cjs`) builds a real
index of a small home, then edits its database by hand: `..` and `.` as
names, a name with `/` and `..` in it, an absolute path as a name, true
paths with their true device and inode into `~/.config/atmos`, the
thumbnail cache, `~/.cache/atmos` and the index's own file, a 300-byte
name, a name with a NUL, a forged inode, a file swapped for a link after
it was indexed, a deleted file, a folder swapped for a link to one
outside holding the very same file (same device and inode: only the
link-on-the-way check catches it), and a real file named with a control
character and markup. A planet's files keep only the two real files that
should be there (the markup name as its exact text); open by id refuses
every forged one and nothing reaches gio; the viewer, Set as Wallpaper,
drag and drop and thumbnails, given those paths, do exactly what they do
with a typed path (Atmos's own data never given away; a link shows what
it leads to, as anywhere). The e2e puts a real picture named
`<img src=x onerror=…>␇<b>odd.png` in its home: it comes back from
the index as that text, and Files' list draws it as text (no element made
from it, nothing run).

### Fast search (11 October 2026)

The value of the index is finding things, so it searches. While "Index my
files" is on and built, **Files' search box searches everywhere in your
home as you type** (30 ms after a key, the newest only: an older question
still waiting is dropped, one being answered is ignored when it comes);
with the index off, the box is as before (this folder's filter, Ctrl+Shift+F
to walk its subfolders, 0e), and a walk's status line says quietly
"walked (the file index is off)". `rev/find` in Atmos's command bar asks
the same (`find report`, any of the syntax below): Enter opens a result,
Shift+Enter shows it in its folder in Atmos Files.

**The names list** (`files-index-names.cjs`), in the index's own process:
every name, lower case, in a few long strings (each after a newline;
chunks of at most 64 Mi characters, a name never split, as one string
can't pass V8's limit of about 2^29: 2.1 million names of 255 bytes
would), and typed arrays beside them (id, folder, kind, kind of file,
extension, size, mtime, project, depth). Made from the store as the
process starts, kept current from what each pass changed (the scanner's
store, wrapped, notes every insert, update, move, project and delete; a
folder deleted takes everything under it with it), made again after a
pass that changed more than 20,000 entries (a failure then is said in the
status, as any of a pass's) or when a quarter of it is left over. A
search is a linear scan with the engine's own string search over those
strings: no word index, no regular expressions, no FTS (the trigram index
stays off unless asked for, and isn't used here).

**The syntax** (`files-search-query.cjs`): plain words (all of them, any
case, any order); `"a phrase"`; `-word` (or `-"phrase"`, `-*.tmp`) not in
the name; a glob (`*.png`, `IMG_????.jpg`: the whole name, `*` and `?`
only); and filters: `ext:png,jpg`, `type:image` (or video, audio,
document, archive, code, other, folder), `size:>10mb` / `size:<1gb` (b,
kb, mb, gb, tb in 1024s, as Files shows sizes), `modified:<7d` (within;
h, d, w, mo, y) / `modified:>7d` (longer ago) / `modified:>2026-01-01`
(after; `<`: before), `in:Music` (under a folder of that name) or
`in:~/Music/Live` (under that path), `project:atmos` (in that code
project, not its own folder). A filter that isn't understood is said in
the status line and left out.

**Ranking**: the whole name, then its start, then every word at a word's
start (after a space, `.`, `_`, `-`, brackets, or a capital in
camelCase), then a part of it; then, unless "Count files in code
projects" is on, what's outside a project first; then the shorter path
(by depth, then length); then the most recently changed (filters alone:
the newest first). At most 200 results, and the window shows "the best
200 of N". When the first word is short (three characters or fewer) and
200 names start with it, nothing else is looked at (no other tier could
beat them), and N then counts those ("+"). Each result carries where its
words are in its name: Files marks them (`<mark>` elements and text nodes
only, `model.js` `highlightParts`; a name shown otherwise than its text, a
direction mark named, isn't marked).

**Results act as 0e's do** (a search's list: Open, Space, Show in folder,
drag out, thumbnails by whole path, Trash, rename), every one checked by
the main process first. Arrows move through them, Enter opens, Ctrl+Enter
shows in folder; Esc, Up or an empty box goes back to the folder you were
in.

**Numbers** (11 October 2026; counts and times only; the index's process
code run in Electron's Node): on the home measured, 9,332 names, the list
1.3 MB, made in 20 ms; a keystroke 0.06–0.24 ms (a one-letter word the
worst), `ext:png` 0.2 ms, `type:audio modified:<7d` 0.24 ms. A synthetic
index of 1,025,001 entries (names from a 30-word vocabulary, so a common
word is in one name in eight: a hard case): the list about 140 MB, made
in 1.7 s; typing "summer beach" 4.1–4.6 ms a key after the first letter
(10.8 ms); the broadest words 15–20 ms (`report`: 122,277 matches), a
miss 9.5 ms (one scan of the whole string), `ext:png` 11 ms, `in:music
beach` 1.3 ms.

#### Hidden folders (17 October 2026)

You searched `rev/find "terraria"` and got nothing: every one of the 22
names with it in your home was in a hidden folder (the game in
`~/.local/share/Steam`, its saves in `~/.local/share/Terraria`, its
launcher in `~/.local/share/applications`), and the index left them all
out. You chose a switch, off by default: Settings → Files
→ **Include hidden folders** ("Find what's in folders whose names start
with a dot too: games and apps' data in ~/.local/share, settings in
~/.config. Caches, the Trash and git's own files stay out; results there
come after the rest").

- **What's still left out** with it on (`files-index-facts.cjs`):
  `SKIP.hidden`, version control's own workings (`.git`, `.hg`, `.svn`,
  `.bzr`, `.jj`: still looked for, so a project is still one), and any
  `.Trash*`; `$XDG_CACHE_HOME` and `$XDG_DATA_HOME/Trash` (main.js passes
  their real paths as excluded, when they're inside home); everything
  `SKIP.always` names (its dot names too); and `SKIP.inHidden`, only
  inside a hidden folder: the caches apps rewrite all the time and that
  inotify would chase (`Cache`, `Code Cache`, `GPUCache`, the `Dawn…`
  caches, `GrShaderCache`, `ShaderCache`, `Service Worker`,
  `CacheStorage`, `blob_storage`, `IndexedDB`, `Local Storage`, `Session
  Storage`, `Crashpad`, Steam's `shadercache`, Firefox's `cache2` and
  `startupCache`). A folder of yours called `Cache` elsewhere stays in.
  Atmos's own folders stay out as before.
- **Turning it on or off** (`files-index-worker.cjs`): the option goes to
  the running index; the next pass is a whole one (never pruned, even
  past 500,000 entries) and lets the hidden names in, or leaves them out
  so their rows go. The index keeps which way its last whole pass went
  (meta `hidden`), so a change made while it isn't running gets the same
  whole pass when it starts; a pass stopped part way keeps which way it
  was walking with where it was (meta `pending`: `{ hidden, from }`; an
  older index's plain list is read as hidden names out), and is resumed
  only the same way, else started again from the root.
- **The main process's check** (`files-index-results.cjs`): a hidden name
  on a result's way passes only while the switch is on (`_indexChecks()`
  in main.js, read from Files' prefs, never from the window); off, such
  a row is still refused as forged. Atmos's own folders are refused
  either way (tested: `files-index-hostile.test.cjs`).
- **Ranking**: in the same tier, what's hidden or in a hidden folder
  comes after what isn't (after the code-project rule); a better tier
  still comes first, so `terraria` lists a `Terraria` folder in
  `~/.local/share` before a file that only starts with it in `~/Games`.
- **Files' window**: results inside hidden folders show as any other; a
  result whose own name is hidden (`.bashrc`) follows Files' "Show
  hidden files" (Ctrl+H), as everywhere in Files.
- **Measured** (17 October, counts only): your home with hidden folders
  in, before `SKIP.inHidden`, about 144,000 entries outside Atmos's own
  folders (about 118,000 under `~/.local/share`) and about 20,000
  folders: well inside the watch budget.

**rev/find, fixed and filled in the same day.** Shift+Enter ("show in
folder") sent the file's own path down `rev/files`' way, which takes
folders, so Files was asked to open a file as a folder and nothing was
chosen; it now goes through `files:index-open` with `{ show: true }`
(checked as Enter's, then `itemToShow`, as Atmos Browser's "Show in
folder"), and the keys line says so. The note for nothing found quoted
a quoted query twice (`“"terraria"”`); it's now "Nothing in your home
matches …" with the bar's quotes only when the query has none, and,
while hidden folders are out, where to include them. What the search
didn't understand (`size:huge`) is said ("Not understood, so left
out"), as Files' status line says it; and past the 12 rows it shows,
how many more it found ("1,340 more: type more of the name to narrow it
down"; "And more" when the search stopped counting). (`command-list.js`
`findAnswer`.)

#### A FUSE view later (not built)

`~/Views/<key>:<value>/` (and `…/<key>:<value>+<key>:<value>/` for
moons), read-only, could reuse `files-query.cjs` as it is: a folder's
listing is `files({ filters })`, a page at a time; each entry a
**symlink** to the real file, never a copy and never the file's data
served through FUSE, so opening, editing or saving acts on the real file
with the kernel's own permissions, and nothing in the view can be written
to. Before it hands out a link's target (`readlink`), the mount would
check it as `indexRows` does (a plain path inside the root, not Atmos's
own, no link on the way, the same device and inode now), so a stale or
tampered index points nowhere it shouldn't. Not built: FUSE needs
`fusermount` (setuid) and a mount that outlives a crash cleanly; it's a
stage of its own.

#### Numbers (stage 2)

On the home measured (11 October 2026; counts and times only): with
build output in projects now left out, 3,219 files outside code projects
and 5,069 inside 6 (5,840 before); rings 8.5 ms (13.6 ms with projects'
files), a planet with its moons 1.4–5 ms, a page of 100 files 3.8 ms, of
500 12.5 ms, and the main process's check of 500 rows 12.5 ms (all kept).
A synthetic index of 1,000,000 files (238 MB in memory): rings 1.9 s
(kept until the index changes), a planet with its moons 0.3–0.44 s, a
page of 100 files 0.41–0.48 s (most of it counting the total); built in
16 s.

## The file chooser (from 12 October 2026)

You asked for everything that picks or saves files to open Atmos Files,
for every app, with GTK's dialog as the fallback. On Linux an app asks
the desktop (xdg-desktop-portal's FileChooser; Electron's dialogs and web
pages' file inputs go the same way) and the portal hands the request to a
backend: GTK's until now. Atmos becomes that backend.

**1. "Show in folder" from Atmos** (Atmos Browser's downloads, Music's
songs; an extension's `main.cjs` gets the same `shell`): Atmos Files at
that folder, the item chosen (`main.js` `_showInFiles`, `files-host.cjs`
`itemToShow`), the system's file manager when Files is off or can't show
it.

**2. Files' picker.** A window of its own (`files-pick`, Files' to the
gate: `spec.role`), one at a time, Files in a choosing mode
(`files-app.js` `pick`): a bar along the bottom with the name to save as,
the filters asked (shared-mime-info's globs2 turns mime types into globs
in the main process: `files-pick.cjs`), what Open / Save would take, and
Cancel. Folders are gone into; a file opened is the one chosen; Esc
cancels; a name already there is asked about before it's saved over. What
was chosen is checked as anything Files opens or makes
(`files-host.cjs` `pickChosen`) before it's handed back as file URIs; what
Atmos keeps (its data, its caches) is never given, as a paste or a drop
never takes it.
Each request has a nonce of its own (`files-picker.cjs`), given to the
window with it; the window's answer must carry it, so what a window chose
while it showed another request never answers this one. Closing the window
cancels its request, whether that quits it or, with "Choose Files" kept
running (the taskbar's menu), hides it; a window kept running loads its
page again for the next request, which starts afresh. The bar says which
app asks ("org.example.App asks to open a file", from the portal's app id;
the title is the app's own words), and the window takes no keys or clicks
for its first 400 ms each time it's shown, so an app can't time a request
to land under your typing. An app (by app id) has one request waiting at a
time: another from it meanwhile is refused (`EBUSY`), and gets GTK's
dialog.

Requests come on Atmos's picker socket, `$XDG_RUNTIME_DIR/atmos/picker.sock`
(0600, in Atmos's own 0700 runtime folder): one JSON line in
(`files-pick.cjs` `cleanRequest`: kind open, save or save-files; title,
multiple, directory, acceptLabel, filters, currentFilter, currentName,
currentFolder, files), one line out (`{ response: 0, uris, filter }`,
`{ response: 1 }` cancelled, `{ response: 2, error }` refused). The
filters Atmos can't use (no name, nothing to match) aren't shown, but
currentFilter and the answer's `filter` both count in the request's own
list. Hanging up cancels. Only while Files is on, in the session, with the
shell's windows.

Seen on the way (12 October): a listing's reply could reach a new window
before its last chunk of entries (a folder shown empty in the second
picker); its end is now said after them (`files:listed`) and awaited.

**3. The portal backend** (`linux/atmos-portal`, Python with GObject's
Gio, run by D-Bus when the portal first asks:
`/usr/share/dbus-1/services/org.freedesktop.impl.portal.desktop.atmos.service`,
found by the portal through `/usr/share/xdg-desktop-portal/portals/atmos.portal`;
the atmos-desktop package puts all three in place). It implements
`org.freedesktop.impl.portal.FileChooser` (OpenFile, SaveFile, SaveFiles,
and `Request.Close` for a request the app gives up on: closed before
Atmos is asked, it never is): each call becomes
a request on Atmos's picker socket, the answer the portal's
(`uris`, `current_filter`, `writable`). When Atmos isn't there, or turns a
request down, the call goes on to GTK's backend unchanged, so a dialog
always comes. Its bytestrings (current_folder, current_file, files) are
read from the GVariant itself: PyGObject's unpack of one inside `a{sv}`
handed back freed memory (12 October).

Nothing uses it until **Settings → Files → "Pick and save
files with Atmos Files"** (off by default, `files-chooser.cjs`) writes
`$XDG_CONFIG_HOME/xdg-desktop-portal/<desktop>-portals.conf`: the system's
own config for your desktop with the FileChooser given to `atmos;gtk`,
marked as Atmos's (never over a config of yours), and starts the portal
again (`systemctl --user try-restart xdg-desktop-portal.service`). Off,
or Atmos Files off: that file removed, GTK's dialog again.

Tests: `files-chooser.test.cjs`; `linux/atmos-portal.test.cjs` runs the
backend on a bus of its own with no services to start (nothing of your
session, no display), calling it as the portal does, against a stand-in
for Atmos's socket; and its parts without D-Bus or GObject (a stand-in for
gi): a request closed before Atmos is asked, the filter given back.

## Tags (24 November 2026)

Stage 4's own tags, built small and quiet: Files looks as it did until you
use them.

- **Where they live.** On the file: the extended attribute
  `user.xdg.tags`, UTF-8, comma-separated (KDE's). `files-tags.cjs` reads
  and writes it with the attr tools (getfattr, setfattr; coreutils needs
  them), never through a shell, on a descriptor `files-host.cjs` opened
  itself (`O_NOFOLLOW`; a folder `O_DIRECTORY`) after `changeable()` (not
  the Trash, not Atmos's own) and checked against the lstat (device and
  inode): the tool is handed it as fd 3 and works on `/proc/self/fd/3`.
  Links and anything but files and folders: `ENOTSUP`. A value is written
  as hex (`-v 0x…`), so nothing in it is read as an option or an encoding.
- **What a tag is** (`cleanTag`): NFC, lower case, single spaces, at most
  64 characters; no comma (the separator), no `"` (a search quotes a tag
  with spaces), no control or direction characters; not starting with `-`
  or `#` (a search's "not" and "tag": "#racing" typed is "racing"). 64 a
  file. Another program's value is cleaned the same way when read.
- **The index's mirror.** User facts `tag:<tag>` (`files-index-store.cjs`
  `setTags`, `tagged`, `tagCounts`), keyed by the entry (device and inode:
  a rename or a move keeps them). Two ways in: Files tells the index what
  it wrote (`set-tags`, by device and inode, at once); and between passes
  the index reads the attribute of every entry it hasn't read yet, 400 at
  a time with one `getfattr` (`readMany`; names that aren't UTF-8 can't be
  passed and are left out), from the lowest id up (`meta.tagsReadTo`), so
  an index made after a move to another disk, or a file tagged by another
  program and then copied or moved in, is found. A tag another program
  adds to a file the index has already read is seen only when that file is
  next new to it.
- **Search.** `#tag`, `-#tag`, `#"two words"` in fast search's syntax
  (`files-search-query.cjs`; a quoted `"#name"` is a name), with words and
  filters too. The worker narrows the names list to the entries with every
  tag asked (`files-index-names.cjs` `allow`, looked at one by one) and
  leaves out those with a `-#` tag (`deny`). With tags, up to 1,000
  results (200 otherwise).
- **The window.** Alt+T or Tags… in the menu: the chosen items' tags as
  plain rows (× on hover; "2 of 3" for one only some have) and a field
  that offers your tags as you type (Enter or a comma adds; each change is
  written at once). The sidebar's Tags group (only with the index on): a
  tag is a search for it, its count in its tooltip; files dragged from
  Files onto one are tagged. Properties: a Tags row. A tag search is shown
  as a folder is.
- **Channels** (Files' window alone): `files:tags` (every tag and its
  count, each checked again), `files:tags-of`, `files:set-tags` (1,000
  files and 32 tags at once at most).

### Folders and tags

The folder stays the root: where a file is, the one place every program
sees. Tags are a layer over it, for what a file is, across folders. Folder
names aren't copied into tags (thousands of tags, stale as soon as a file
moves); the index knows each file's folder, so a search takes both
(`in:Pictures #holiday`). Two ways across, both on request: a folder's
**Tag everything inside…** (`files-host.cjs` `tagInside`: walked without
following a link, hidden names left out, 20,000 files at most, read and
written in batches by `readManyAsync` and `writeMany`, one `setfattr -h` a
few hundred files with the same tags; the index told), and the editor
offering up to three folder names as tags as you type (fast search's
`type:folder`, marked "folder"; nothing written until one is picked).

### The window's title bar

Files' own window has its tabs as the title bar, as the Terminal's: the tab
row across the top (over the sidebar), always shown, the window's buttons
at its right end, its empty part a drag region stopping short of them, a
double-click maximising (`.files-titled`). The file chooser's window keeps
Core's title row. The quick look opens under the tab row.

## Types and the menus (10 December 2026)

The sidebar's **Types** group lists everything of a kind wherever it is,
not a folder: Applications for now (Music left to an extension). The item
menu opens with Cut, Copy, Duplicate, Rename and Move to Trash as a row of
icons; Convert is one row opening its formats in a menu of their own. Sorting
is the column headers' only (no sort rows in any menu), a new tab the tab
bar's, a new folder the toolbar's (and the background menu's). **New text
file** (the ⋯ menu, the background menu) makes an empty "New text file.txt"
(`files:mkfile`, never over anything; Undo sends it to the Trash), its name
ready to type over.

## The preview panel (10 December 2026)

Alt+P, or the toolbar's panel button, shows a panel on the right of the list
(`core/system/files/preview.js`) that follows what's chosen: a text file to read
and change (the text look below, embedded: Ctrl+S saves, choosing something
else with changes asks first), a picture fitted, a video with its controls
(muted until played), a song's tags, a folder's count and size, anything
else its details, several chosen their count and size. Its left edge drags
its width; on/off and width are kept in files-prefs.json (`preview`). Space
on a text file and Look inside open it there; the full-window look is gone.
Hidden in a window under 760 px wide, and in the file chooser.

## The text look (3 December 2026)

A text file's content in Files' own window, to check what's in it or change a line: not an editor (writing at
length is an app's job), but no other app needed to look inside a file. system/files/text.js (the page),
system/files/host/files-text.cjs and files-host.cjs `readText` / `writeText` (the main process).

- **Opens** with Space on any file that isn't a picture, a video or a song (not text: its properties, as
  before); on opening a file no app opens (a .txt or .md with nothing set for it), instead of "No app opens";
  "Look inside" on a script's won't-run dialog; Open with → Atmos Files (as text).
- **What it shows**: UTF-8 text up to 2 MB (a NUL byte or another encoding: "isn't text"), in the Terminal's
  font, in place of the sidebar and list (hidden, so the window's glass is behind it); the tabs stay, inert.
- **Changing**: type; Tab is a tab; Ctrl+S saves; Esc or Ctrl+W closes (with changes: Save / Don't save /
  Cancel). Read only where Files changes nothing or the file isn't yours to write.
- **Saving** writes the same file in place (its tags, links, owner and permissions stay), synced before it
  says Saved; its CRLF line endings and BOM kept. Changed on the disk since it was read (size or time):
  asked first, Save over it or Read it again; never written blind.

## One view: Details (3 December 2026)

The sections view (30 November: folders as chips, albums as covers,
pictures and videos in justified rows, an album folder headed by its
cover, a size from 0 to 4) is gone, with the albums it showed. You, of it
showing ~/Music as an album and Videos (one video's soundtrack among
fifteen videos) as another: "kinda ugly", then "the traditional file app
or our detailed mode still feels the best UI" and "just delete it".

Every place is one list with sortable columns (name, modified, size, type;
a search's Folder column), as Details was (`view.js`). Gone with it: the
size slider and Ctrl+= / Ctrl+- / Ctrl and the wheel, Ctrl+1 and the
Details button, the album covers, their panel and Enter playing one, and
the index's album listing (`albumsUnder`, `files:index-albums`,
`files:album-tracks`). `files-prefs.cjs` drops `view` and `zoom` as it
reads them.

**Songs (21 December 2026).** A song opened (or its icon's button pressed)
plays in its row, the scrubber where its date, size and type were
(`song.js`, `view.js` setSong). It's the window's, not a tab's or the
preview's, so it plays on whatever you look at; away from its row the status
line has it, and its name there goes back. One at a time, no queue. One
Files can't play goes to its app.

The preview shows a song's cover (its own, else its folder's: `folderCover`),
title, artist and album, and its waveform
(`waveform.js`, after Atmos Music's, its bars one size at any width; its shape
read by ffmpeg in the sandbox, `audioShape`). One scrubber at a time: with the
playing song in the preview the waveform is it, and the row keeps its columns. Types' Music lists every song (5,000 at most)
by album, going by folder (`byAlbum`): the album with the newest song first,
then disc and name. Another column sorts them flat; Album groups them again.

## Drives (24 November 2026)

At the foot of the sidebar: the file system, then every drive Files lists
(`files-places.cjs` `drives`: under `/run/media/<you>`, `/media`, `/mnt`),
each with a thin bar of how full it is and "X free of Y" (`statfs`, through
the gate). A removable one has an eject button (on hover).

USB sticks and cards are mounted as they're plugged in
(`files-removable.cjs`): lsblk's hot-pluggable partitions (or a stick
formatted whole) with a filesystem Files reads and of 100 MiB or more (a
stick's own boot partition, Ventoy's VTOYEFI, is left alone), mounted with
`udisksctl mount --no-user-interaction` as you (polkit lets the person at
the computer mount removable drives) under `/run/media/<you>/<label>`.
Watched through `/dev`, scanned 0.8 s after it settles; Files' windows told
(`files:places-changed`). Each device is tried once until it's plugged in
again, so an ejected stick isn't mounted straight back. Eject
(`files:eject`): tabs inside it go home, every partition of the stick
unmounted, then the stick powered off. Without udisks2 (the package now
depends on it) nothing is mounted, said once in the log.

Mounts made anywhere else (a terminal, another app) show at once (5 Dec
2026): `findmnt --poll --output ACTION,TARGET` runs while Atmos Files is
switched on (started with it in Settings, stopped with it; started again
1 s, 5 s, then every 30 s if it ends), each burst of lines one
`files:places-changed`. A Files window also reads its places again each
time it comes to the front (at most every 1.5 s).

Drives that aren't mounted are listed under the mounted ones, dimmed, with
their size and "not mounted" (`files-removable.cjs` `offers`): a partition
(or a disk formatted whole) with a filesystem Files reads, 100 MiB or
more, not on the system's own disk (whatever is mounted at `/`, `/boot`,
`/home`… or used as swap, followed through LUKS and LVM by lsblk's
`PKNAME`), never swap or LUKS, never an EFI, Windows recovery, Microsoft
reserved or BIOS boot partition (`PARTTYPE`). A click (or right-click →
Mount) runs `files:mount`: the device must be one `offers` lists after
lsblk is read again, then `udisksctl mount --no-user-interaction -b
<device>` as you, and the tab goes to its mount point. A removable one
mounts; an internal disk needs an administrator (polkit's
`filesystem-mount-system`, and Atmos runs no agent to ask with): that
says so, with `udisksctl mount -b <device>` to type in a Terminal
(udisksctl asks for the password there). Right-click → Unmount on a
mounted drive (`files:unmount`) unmounts it without powering it off.
