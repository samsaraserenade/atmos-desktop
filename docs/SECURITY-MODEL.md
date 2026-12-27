# Security model

Atmos runs extensions and shows web pages that other people wrote. This is
how it limits what they can do.

## What an extension can reach

- **Sandboxed extensions.** Extensions run in sandboxed frames and reach
  Atmos only through the Atmos SDK. A sandboxed extension can't see Atmos,
  other extensions or your files, and can't run code outside its frames.
- **Full access is full access.** An extension with full access also runs code
  outside the sandbox, and can do anything you can. What it declares catches
  mistakes, not bad intentions. Settings says so before you approve one: do it
  only if you trust who made it.
- **Your files.** A sandboxed extension reaches only the files you give
  it: one you pick in the system's open dialog, once, or the folders you
  pick for it (it declares `"folders": "read"` or `"write"`). Atmos checks
  every path in its main process: inside a folder you picked, never
  anything hidden (a name starting with `.`, so not `~/.config` or
  `~/.ssh` even if you gave it your home folder), never where a link leads
  outside. The root, system folders and Atmos's own folder can't be given.
  Writes replace a file whole or not at all. Removing the extension
  forgets its folders.
- **Declared permissions.** Each extension lists what it needs (network
  hosts, browser permissions, other extensions it talks to) and Atmos
  enforces that list, with one gap. Settings shows it in plain language.
- **The gap: WebRTC.** The browser engine Atmos is built on has no way to hold
  WebRTC (calls between browsers) to a list of hosts. Atmos takes it away from
  an extension that doesn't declare `"webrtc"`, but one written to get around
  that can get it back, and send what it knows to a host it didn't list. It
  still can't reach your files or other extensions' data.
- **Shared features.** An extension reaches another's features only where
  that extension has chosen to share them, and Atmos checks every such call
  again in its main process. Sandboxed extensions get only what is shared
  with them explicitly.
- **Separate storage.** Each extension's data (its settings and whatever
  it stores in the browser) is kept apart from every other extension's, so
  none can read or overwrite another's.
- **Clipboard.** An extension writes it only right after you
  click or type in it, or choose its menu's Copy, never in the background.

## Installing one

- **Approval.** Nothing you install runs until you approve it. If its
  files change afterwards, Atmos asks again, unless it's an update signed
  with the key you approved that asks for nothing more.
- **Creator shown.** Settings shows each extension's creator and
  whether it's signed, and whether it has full access. A name is only a name:
  one calling itself "Settings" still shows who made it, and only Atmos's own
  keys get to say Atmos.
- **Integrity checks.** Each time Atmos starts it checks an
  extension's files against what you approved and against its signature.
  One that changed waits for your approval again; one whose signature
  doesn't match its files doesn't load.

## Web pages

- **Web pages.** The web pages an extension shows (Atmos Browser's tabs, say) are sandboxed, in a
  browsing session of their own, where Atmos, its extensions and your
  files are out of reach, and Atmos itself, not the browser's interface,
  decides what a page may load and do. Camera, microphone, location,
  notifications and reading the clipboard stay off unless you allow a site.
  Pages try a secure connection first and say so when a site has none, a
  secure page's download over an insecure connection is stopped, and
  cookies are encrypted on disk. If Chromium's sandbox can't run on your
  system, Atmos opens no web pages at all, and says why.
- **Images from sites.** Icons, artwork and a
  wallpaper set from a page are decoded in a sandbox and drawn again by
  Atmos; an animated one comes back as a video Atmos made.

## Atmos itself

- **Signed updates.** Atmos takes a new version only if its size
  and SHA-256 match the release's signed index, so a file swapped on the
  download page is refused. Whoever hosts the files can hold an update
  back, not change one. The installer checks the package it downloads the
  same way, with the key written in it, so it's as safe as where you got the
  installer from.
- **Atmos's own pages.** Atmos's own pages run only Atmos's own code and
  never navigate away from Atmos: their Content-Security-Policy refuses
  injected scripts, they are sandboxed, and developer tools are off in
  installed copies (unless started with `--devtools`).
