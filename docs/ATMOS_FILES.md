# Atmos Files

Files is part of Atmos Core. Your files stay in ordinary folders: Files is a
view of them, so every other program keeps working.

## What it promises

- Nothing is uploaded. The search index stays on your computer, and is off
  until you turn on "Index my files" on your drive's page.
- Extensions can't use any of this. One that declares `"folders"` reads only
  the folders you pick for it.
- Deleting goes to the Trash. Only what's in the Trash can be deleted for good,
  and it asks first.
- Nothing is overwritten without asking, and Ctrl+Z undoes a rename, move, copy
  or delete.
- Opening a program or a script never runs it. An AppImage opens in your
  package installer if you have one (CachyOS's, say); if not, Files asks
  before it runs it.

## Where the code is

| Path | What |
|---|---|
| `core/system/files/` | The window: the list, the sidebar, the preview, the text and code views |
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

## Keys

| Keys | What |
|---|---|
| Alt+Left or Backspace, Alt+Right, Alt+Up, Alt+Home | Back, forward, up, home |
| Ctrl+L | The bar, with the path in it: type a path (from / or ~), or anything else to search |
| Ctrl+L, then / and Enter | A terminal in this folder: Atmos's, or the computer's own outside Atmos |
| Ctrl+F | The bar, empty: search. Esc goes back to the folder |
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

## Terminal and opening files

Right-clicking the empty area of a folder offers **Open Terminal here**, as
typing `/` in the bar does: Atmos's Terminal in that folder, or outside Atmos
the computer's own.

Only files on this computer can be opened; `gio open` hands documents,
audio and videos to the registered app. Programs and scripts are never run,
but for an AppImage you say yes to.

## AppImage packages

`application/vnd.appimage`, `application/x-iso9660-appimage` and
`application/x-appimage` are treated as packages rather than directly runnable
programs. **Open with…** lists the apps `gio` has registered for them (CachyOS
Package Installer, for instance), and double-clicking hands the file to the
registered handler. Other programs, launchers and scripts stay refused.

With no app registered, Files asks **Run it?**, once: the same file runs at
once after that, and is asked about again if it has changed. A download is made
executable then. An executable bit alone is never taken for a yes.

## Limits

- Search finds names, not what's inside files.
- A folder lists at most 200,000 entries.
- PDFs and SVGs have no thumbnails.
- Thumbnails need an x86_64 computer; elsewhere files show their icon.
