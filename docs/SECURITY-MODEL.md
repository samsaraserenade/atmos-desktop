# Security model

Atmos runs plugins and shows web pages that other people wrote. This is
how it limits what they can do.

## What a plugin can reach

- **Sandboxed plugins.** Plugins run in sandboxed frames and reach
  Atmos only through the Atmos SDK. A sandboxed plugin can't see Atmos,
  other plugins or your files, and can't run code outside its frames.
- **Full access is full access.** A plugin with full access also runs code
  outside the sandbox, and can do anything you can. What it declares catches
  mistakes, not bad intentions. Settings says so before you approve one: do it
  only if you trust who made it.
- **Your files.** A sandboxed plugin reaches only the files you give
  it: one you pick in the system's open dialog, once, or the folders you
  pick for it (it declares `"folders": "read"` or `"write"`). Atmos checks
  every path in its main process: inside a folder you picked, never
  anything hidden (a name starting with `.`, so not `~/.config` or
  `~/.ssh` even if you gave it your home folder), never where a link leads
  outside. The root, system folders and Atmos's own folder can't be given.
  Writes replace a file whole or not at all. Removing the plugin
  forgets its folders. One thing is outside this: a plugin, like any web
  page, can show Chromium's own chooser, and a folder you pick there to
  upload is handed over once with everything in it, hidden files too.
- **Declared permissions.** Each plugin lists what it needs (network
  hosts, browser permissions, other plugins it talks to) and Atmos
  enforces that list. Settings shows it in plain language. A plugin allowed
  any website can also reach this computer and your home network.
- **Links.** For 5 seconds after you click or type in a plugin it can open a
  link in your browser without asking, like any web page, and an address can
  carry what the plugin knows. At any other time Atmos asks first.
- **WebRTC.** Calls between browsers can reach any computer, so a plugin
  that doesn't declare `"webrtc"` can't connect with them at all.
- **Shared features.** A plugin reaches another's features only where
  that plugin has chosen to share them, and Atmos checks every such call
  again in its main process. Sandboxed plugins get only what is shared
  with them explicitly.
- **Separate storage.** Each plugin's data (its settings and whatever
  it stores in the browser) is kept apart from every other plugin's, so
  none can read or overwrite another's.
- **Clipboard.** A plugin writes it only right after you
  click or type in it, or choose its menu's Copy, never in the background.

## Installing one

- **Approval.** Nothing you install runs until you approve it. If its
  files change afterwards, Atmos asks again, unless it's an update signed
  with the key you approved that asks for nothing more.
- **Creator shown.** Settings shows each plugin's creator and
  whether it's signed, and whether it has full access. A name is only a name:
  one calling itself "Settings" still shows who made it, and only Atmos's own
  keys get to say Atmos.
- **Integrity checks.** Each time Atmos starts it checks an
  plugin's files against what you approved and against its signature.
  One that changed waits for your approval again; one whose signature
  doesn't match its files doesn't load.

## Web pages

- **Web pages.** The web pages a plugin shows (Atmos Browser's tabs, say) are sandboxed, in a
  browsing session of their own, where Atmos, its plugins and your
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

- **Signed updates.** Update runs the installer that came with your Atmos
  (`/usr/lib/atmos/install.sh`), not one from a website. It takes a new
  version only if its SHA-256 is in the release's list, that list is signed
  with Atmos's key, written in the installer, and it isn't older than yours.
  So a file swapped on the download page is refused: whoever hosts the files
  can hold an update back, not change one. The first install is as safe as
  where you got the installer from.
- **Atmos's own pages.** Atmos's own pages run only Atmos's own code and
  never navigate away from Atmos: their Content-Security-Policy refuses
  injected scripts, they are sandboxed, and developer tools are off in
  installed copies (unless started with `--devtools`).
