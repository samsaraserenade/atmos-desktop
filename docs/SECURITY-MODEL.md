# Security model

Atmos runs extensions and shows web pages that other people wrote. This is
how it limits what they can do.

- **Sandboxed extensions.** Extensions run in sandboxed frames and reach
  Atmos only through the Atmos SDK. A sandboxed extension can't see Atmos,
  other extensions or your files, and can't run code outside its frames.
  Extensions with full access can also run main-process code, but only get the
  APIs they declare.
- **Declared permissions.** Each extension lists what it needs (network
  hosts, browser permissions, other extensions it talks to) and Atmos
  enforces that list. Settings shows it in plain language.
- **Approval.** Nothing you install runs until you approve it. If its
  files change afterwards, Atmos asks again, unless it's an update signed
  with the key you approved that asks for nothing more.
- **Creator shown.** Settings shows each extension's creator and
  whether it's signed, and whether it has full access. A name is only a name:
  one calling itself "Settings" still shows who made it, and only Atmos's own
  keys get to say Atmos.
- **Clipboard.** An extension writes it only right after you
  click or type in it, or choose its menu's Copy, never in the background.
- **Separate storage.** Each extension's data (its settings and whatever
  it stores in the browser) is kept apart from every other extension's, so
  none can read or overwrite another's.
- **Shared features.** An extension reaches another's features only where
  that extension has chosen to share them, and Atmos checks every such call
  again in its main process. Sandboxed extensions get only what is shared
  with them explicitly.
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
- **Integrity checks.** Each time Atmos starts it checks an
  extension's files against what you approved and against its signature.
  One that changed waits for your approval again; one whose signature
  doesn't match its files doesn't load.
- **Signed updates.** Atmos takes a new version only if its size
  and SHA-256 match the release's signed index, so a file swapped on the
  download page is refused. Whoever hosts the files can hold an update
  back, not change one.
- **Atmos's own pages.** Atmos's own pages run only Atmos's own code and
  never navigate away from Atmos: their Content-Security-Policy refuses
  injected scripts, they are sandboxed, and developer tools are off in
  installed copies (unless started with `--devtools`).
