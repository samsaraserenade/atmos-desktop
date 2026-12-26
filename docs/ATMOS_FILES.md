# Atmos Files

Files is part of Atmos Core. Your files stay in ordinary folders: Files is a
view of them, so every other program keeps working.

## What it promises

- Nothing is uploaded. The search index stays on your computer, and is off
  until you turn on "Index my files" in the ⋯ menu.
- Extensions can't use any of this. One that declares `"folders"` reads only
  the folders you pick for it.
- Deleting goes to the Trash. Only what's in the Trash can be deleted for good,
  and it asks first.
- Nothing is overwritten without asking, and Ctrl+Z undoes a rename, move, copy
  or delete.
- Opening a program or a script never runs it.

## Where the code is

| Path | What |
|---|---|
| `core/system/files/` | The window: the list, the sidebar, the preview, the text and code views |
| `core/system/files/i18n.js` | Interface strings: detects the desktop language; Turkish catalog, English fallback |
| `core/system/files/host/` | The main process: everything that touches the disk |
| `host/files-paths.cjs` | Where Files may read and write. Every path goes through it |
| `host/files-host.cjs` | Listing, making, renaming, reading and saving |
| `host/files-transfer.cjs`, `files-trash.cjs`, `files-journal.cjs` | Copy and move, the Trash, undo |
| `host/files-sandbox.cjs` | The sandbox for thumbnails, song tags and converting |
| `host/files-index*.cjs` | The index, in a process of its own |
| `host/files-removable.cjs` | Mounting and ejecting drives |
| `linux/portal/atmos-portal` | Files as the file picker of other apps |

Tests are beside the code. The end-to-end ones are `scripts/e2e/files*.cjs`.

## Security

- The window never touches the disk. It asks the main process, which checks
  every path again: `/proc`, `/sys`, `/dev` and Atmos's own folders are refused.
- What reads inside a media file (ffmpeg, ffprobe) runs in bubblewrap with no
  network and no home folder, given that one file.
- The index reads names, sizes and dates, never contents. What it answers is
  checked again before anything is shown or opened.

## Language

Atmos Files follows the desktop language Chromium reports through
`navigator.languages` / `navigator.language`. Turkish locales (`tr`, `tr_TR`,
`tr-TR`) get the Turkish interface; every other locale gets English. The
catalogs live in `core/system/files/i18n.js`: a missing key falls back to its
English source text, so adding a new string never breaks another language.
The `ATMOS_FILES_LANG=tr` / `en` override is there for testing and screenshots.

## Keys

| Keys | What |
|---|---|
| Alt+Left or Backspace, Alt+Right, Alt+Up, Alt+Home | Back, forward, up, home |
| Ctrl+L | Type a path |
| Ctrl+F | Search |
| Enter, Shift+Enter | Open, or a folder in a new tab |
| Space | Quick look |
| Alt+P | The preview panel |
| Alt+Enter | Properties |
| F2, Delete | Rename, move to the Trash |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut, paste, with other apps too |
| Ctrl+Shift+C | Copy the path |
| Ctrl+Z | Undo |
| Ctrl+Shift+N | New folder |
| Ctrl+D | Add the folder to the sidebar |
| Ctrl+H | Hidden files |
| Ctrl+T, Ctrl+W, Ctrl+Tab | New tab, close it, the next one |

## Limits

- Search finds names, not what's inside files.
- A folder lists at most 200,000 entries.
- PDFs and SVGs have no thumbnails.
- Thumbnails need an x86_64 computer; elsewhere files show their icon.
