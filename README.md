<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/highres-white-title.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/highres-black-title.png">
    <img alt="Atmos" src="docs/images/highres-black-title.png" width="100%">
  </picture>
</p>

# Atmos

**A desktop you can make your own.**

Atmos is a free, open-source desktop for Linux where apps are
extensions: plain HTML, CSS and JavaScript on one SDK that anyone can
use. Log in and it's the whole screen: a taskbar, a launcher on a tap of
Super, Alt+Tab and snapping, frosted glass, and your other Linux apps in
windows beside Atmos's own. It comes with Files and a Terminal; everything
else is an extension, released on its own.

Atmos 2.0 runs on Arch Linux, on its own compositor (Hyprland, forked).
Up to 0.24 it was a browser for Windows; that version stays on the
[Releases](../../releases) page and on the `main` branch.

## Why Atmos?

A desktop is a pile of apps that don't know each other. Your files are in
one, your messages in another, your portfolio in a third. Each has its own
look, its own settings and its own idea of where things go, and adding
something of your own means writing a whole app.

Atmos turns that around:

**The desktop is one place, and everything you use is an extension of it,
made with the same parts as the web.**

- **Apps as extensions.** Each gets a window of its own, commands in the
  launcher, and background work that lasts the session, through one SDK,
  whoever made it.
- **One look.** Atmos draws the glass, the title bars and the menus, so
  every app looks and behaves like part of one desktop, Linux
  apps' windows included.
- **Shared, not duplicated.** Services extensions build on: your
  location, charts, currency, market data.
- **Safe to try.** Nothing you install runs until you approve it. An
  extension runs sandboxed, with only the permissions it declares, unless
  it asks for full access, which its approval says first; Settings shows
  who made it.

---

## The desktop

Log in and Atmos is the whole screen, on its own compositor underneath.

- **A taskbar** along the bottom: the Atmos button, which opens the
  launcher; Atmos's apps and every other app's windows, one entry per app,
  in the order you drag them to, and the apps you pin; the date and time
  (Atmos shows no notifications). Hide it automatically, or centre the
  apps (Settings → Desktop).
- **A launcher** on a tap of Super, standing on the taskbar: with nothing
  typed, the Terminal, Files, Settings and the power buttons; then any
  installed app by name, and commands found by the words you type
  (`settings`, `theme`, `wallpaper next`, `find`, `volume`, `output`,
  `lock`, `shut down`), Atmos's own and your extensions'. `rev/` in front
  still works, and `rev/` alone lists every command.
- **Windows as on Windows.** Click to focus. Drag a window to an edge to
  snap it (a half, a quarter, maximised, with a preview), Super and the
  arrows, the snap layouts on maximise, Super+D for the desktop. Alt+Tab
  and Task View (Super+Tab) switch between every window, each shown as it
  looks.
- **The desktop as a canvas.** Drag the bare desktop, or hold Super and
  drag anywhere, and every window moves with it, as if your view moved.
  Super and the wheel zooms out and back in; Super+A brings every window
  into view, Super+0 back to 100 %.
- **One look.** Apps that leave their title bar to the desktop (Qt and
  KDE apps, terminals, most X11 apps) get Atmos's, with its glass, icon,
  buttons and snapping; your wallpaper, a picture, an animation or a
  video, behind it all. Hold Super and right-click a window, the taskbar
  or the desktop to change its look there and then. Settings → Desktop →
  Glass adds a wider glass border and an edge light that catches the
  pointer.
- **Built in:** a snipping tool (Super+Shift+S), clipboard history
  (Super+V) and a lock screen (Super+L); in Settings, the display's scale
  with the mouse's speed matched to it, your keyboard layout, fonts,
  cursor and themes; in the launcher, the volume and which output plays.
- **Keys that always work.** Atmos's own shortcuts are taken before an
  app or a web page sees them, in text fields too. Settings → Keyboard
  lists every one.
- **Games** from Steam on a workspace of their own (Super+3), never
  resized under them; the taskbar steps aside while one is full screen.

---

## What comes with it

The shell (the taskbar, the launcher, Settings), Files and the Terminal.

### Files

A file manager in Atmos's look: one clean list, with tabs, places and
bookmarks, copy and move with progress, the Trash and undo, and Delete
permanently when you mean it. Space opens a text file to read or change
in place, and a picture or video to look at. Songs play from the status
line, the folder they're in as the queue. Alt+T tags anything, and
`#tag` in the search box finds it. Turn on "Index my files" and search
finds anything in your home as you type (`find` in the launcher too).
Files can also be every app's Open and Save dialog (Settings → Files).

### Terminal

A login shell per tab, in Atmos's window and look, its tabs in the title
bar. A web address, or a link a program made, opens with a click; a path
that's there shows in Files. `terminal` in the launcher opens it from
anywhere.

---

## Extensions

Atmos's own apps are extensions, each released on its own from a
repository of its own, not with Atmos: Atmos Browser, Matrix Chat,
Finance and Weather, with the services they share, such as Location. None
comes with the shell.

Settings → Extensions → Sources adds them: a GitHub repository
(`github.com/owner/repo`), or a package with Add from a file. Nothing
installed runs until you approve it there, and that is where each is
updated or removed. To make your own, see [Extend it](#extend-it).

---

## Extend it

Anything you'd make an app for, you can make an Atmos extension for, and
it becomes part of the desktop rather than one more window that doesn't
fit.

- **An app with a window of its own,** on the taskbar and in Alt+Tab, in
  Atmos's title bar and glass.
- **Background work** that lasts the whole session: a player, a socket, a
  poller.
- **Commands** in the launcher, found as you type.
- **A settings window**, opened from its card in Settings → Extensions,
  and Atmos's menus and clipboard.
- **Effects** drawn over your windows, once you allow it: Weather's rain,
  or its snow, which settles on them.
- **Services and libraries** for other extensions to build on, as
  Location is.
- **One SDK for everyone.** Every extension runs in frames and reaches
  Atmos through the same permission-based SDK, in plain HTML, CSS and
  JavaScript. `npm run new:extension` starts one from a template, with
  tests and typings; the SDK is MIT, so yours can use any licence (see
  [Build an extension](#build-an-extension)).

What every app gets from Atmos, without writing it:

- **Appearance.** Themes (dark, light and AMOLED), an accent, fonts,
  shared positive/negative/neutral colours, one blur, and an opacity and
  a tint for the bars (the taskbar, menus, every window's title bar) and
  for the windows, each window its own if you like. Atmos draws the
  frosted glass itself, so every extension gets the same material over
  your wallpaper.
- **Menus and keys.** Right-click menus with toggles, sliders and pickers,
  and keyboard shortcuts are Atmos's,
  so extensions look and behave like part of one desktop.
- **Persistence.** Settings, layouts and each extension's state survive
  restarts, and your data is kept when you uninstall.

---

## Security model

Atmos runs apps you didn't write and shows pages you didn't write. None
gets more than it needs, and none can pass for Atmos.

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
- **Who made it, in the open.** Settings shows each extension's creator and
  whether it's signed, and whether it has full access. A name is only a name:
  one calling itself "Settings" still shows who made it, and only Atmos's own
  keys get to say Atmos.
- **Your clipboard is yours.** An extension writes it only right after you
  click or type in it, or choose its menu's Copy, never in the background.
- **Storage of its own.** Each extension's data (its settings and whatever
  it stores in the browser) is kept apart from every other extension's, so
  none can read or overwrite another's.
- **Shared on purpose.** An extension reaches another's features only where
  that extension has chosen to share them, and Atmos checks every such call
  again in its main process. Sandboxed extensions get only what is shared
  with them explicitly.
- **Web pages kept apart.** The web pages an extension shows (Atmos Browser's tabs, say) are sandboxed, in a
  browsing session of their own, where Atmos, its extensions and your
  files are out of reach, and Atmos itself, not the browser's interface,
  decides what a page may load and do. Camera, microphone, location,
  notifications and reading the clipboard stay off unless you allow a site.
  Pages try a secure connection first and say so when a site has none, a
  secure page's download over an insecure connection is stopped, and
  cookies are encrypted on disk. If Chromium's sandbox can't run on your
  system, Atmos opens no web pages at all, and says why.
- **Nothing a site sends reaches Atmos's core.** Icons, artwork and a
  wallpaper set from a page are decoded in a sandbox and drawn again by
  Atmos; an animated one comes back as a video Atmos made.
- **Changed files are caught.** Each time Atmos starts it checks an
  extension's files against what you approved and against its signature.
  One that changed waits for your approval again; one whose signature
  doesn't match its files doesn't load.
- **Updates you can trust.** Atmos takes a new version only if its size
  and SHA-256 match the release's signed index, so a file swapped on the
  download page is refused. Whoever hosts the files can hold an update
  back, not change one.
- **A locked-down core.** Atmos's own pages run only Atmos's own code and
  never navigate away from Atmos: their Content-Security-Policy refuses
  injected scripts, they are sandboxed, and developer tools are off in
  installed copies (unless started with `--devtools`).

---

## Architecture

Atmos is built in layers: its compositor at the bottom, Core on it, and
extensions (plugins and services) on top.

### Compositor

Atmos's own compositor (`compositor/`): Hyprland forked at 0.57.2, with
the libraries it was released with, cut to what Atmos uses (every window
floats). Atmos's window bars are its own code: the title bars, their glass,
the edge light, and the canvas with its zoom. `linux/hyprland.lua` is its
config. See [compositor/README.md](compositor/README.md).

### Core

The runtime that powers Atmos. It runs the shell (the taskbar, the
launcher, Alt+Tab, Settings), manages windows, panels, appearance,
permissions and the extension lifecycle, Files and the Terminal, and it
hosts the web pages an extension shows (`atmos.web`) and decides what they
may do.

### Plugins

User experiences built on top of Atmos. Plugins can provide interfaces,
background processes and custom functionality. Atmos's own apps
(Atmos Browser, Matrix Chat, Finance, Weather) are plugins too,
released apart from the shell.

### Services

Reusable capabilities shared between extensions, so each one doesn't
reimplement them. Wallpaper is part of Core itself; the others are
extensions like any plugin, released on their own and installed with what
uses them: Location (yours, set once, for the extensions you let read
it), full-screen viewing, charting, currency conversion and live market
data.

Every plugin runs in sandboxed frames and talks to Core through the Atmos
SDK. A service is a library that runs inside the frames of the extensions
that use it; some also have main-process code.

---

## Installation

Atmos is installed on Arch Linux, as the whole desktop: the shell, Atmos
Files and the Terminal.

1. **Install Arch** with `archinstall`: no desktop profile, PipeWire for
   sound, NetworkManager for the network, and your keyboard layout,
   language and time zone, which Atmos takes from the system. With an
   NVIDIA card, choose NVIDIA's open driver there.
2. **Run Atmos's installer** as yourself, at the console you land on:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/samsaraserenade/atmos-desktop/desktop/install.sh -o install.sh
   bash install.sh
   ```

3. **Restart.** The computer starts on Atmos's lock screen, and your
   password opens Atmos.

The installer goes through five stages, and changes nothing before the
fourth:

| Stage | What happens |
|---|---|
| **Check** | It looks at the computer and says what it found: Arch, your account and sudo, the release, room on the disk, the graphics card and its driver, sound, the login screen there now, Chromium's sandbox. Anything in the way stops it here, with what to do. |
| **Choose** | Two questions, with the arrow keys: what the computer starts on (Atmos's lock screen, or a login screen), and a web browser to install beside Atmos (Firefox, Chromium or none; Atmos has none of its own). |
| **Review** | Every step it is about to take, with the commands. Enter goes on; `q` leaves with nothing changed. |
| **Install** | `sudo pacman -Syu`; the `atmos-desktop` package, downloaded and checked against the release's SHA-256, then `sudo pacman -U` (it brings Atmos's own compositor, greetd, PipeWire, the keyring, the portals and fonts); `atmos-setup` (greetd as the login screen, your keyring unlocked when you log in, NVIDIA's settings, the boot splash). Each step shows as it runs; all of it is written to `~/.local/state/atmos/install.log`. |
| **Done** | The keys to know, what to do if something is wrong, how to remove it, and Enter to restart. |

It never touches disks, partitions, the bootloader or your files, and each
system file it replaces is kept beside it as `<file>.atmos-backup`. Run it
again any time to update or repair: what is done is skipped.

`bash install.sh --dry-run` checks, asks and shows the plan, and stops
there. `bash install.sh --demo` plays the whole of it on a made-up
computer, without the network or your password. `--yes` asks nothing
(`--login-screen`, `--browser <firefox|chromium|none>` give the answers);
`--help` lists the rest.

### Don't have Arch yet?

Atmos's installer never touches a disk, so Arch goes on first, with Arch's
own installer. About fifteen minutes:

1. Download the ISO from [archlinux.org/download](https://archlinux.org/download/)
   and write it to a USB stick (on Windows, Rufus or balenaEtcher; on
   Linux, `dd` or GNOME Disks).
2. Start the computer from the stick. For Wi-Fi, `iwctl` connects
   (`station wlan0 connect <your network>`); a cable needs nothing.
3. Run `archinstall` and set these, leaving the rest as it is offered:

   | In archinstall | Choose |
   |---|---|
   | Disk configuration | The disk Arch is to have. **This erases it**: copy anything you want to keep off it first. |
   | Profile | Minimal (no desktop: Atmos is the desktop) |
   | Graphics driver | NVIDIA's open driver with an NVIDIA card; otherwise as offered |
   | Audio | PipeWire |
   | Network configuration | NetworkManager |
   | User account | Yourself, as a superuser (sudo) |
   | Locales, Timezone | Your keyboard layout, language and time zone: Atmos takes them from here |

4. Install, restart without the stick, and sign in at the text console.
   That is where Atmos's installer runs (step 2 above). On Wi-Fi, `nmtui`
   connects first.

**By hand**, the same in three commands:

```sh
sudo pacman -Syu
sudo pacman -U https://github.com/samsaraserenade/atmos-desktop/releases/download/desktop-latest/atmos-desktop-x86_64.pkg.tar.zst
atmos-setup          # atmos-setup --dry-run says what it will do first
```

For the boot splash, add `splash` to the kernel's command line (with GRUB,
`GRUB_CMDLINE_LINUX_DEFAULT` in `/etc/default/grub`, then `grub-mkconfig`);
the installer and `atmos-setup` say so when it isn't there.

(The AUR's `atmos-desktop` is coming: the AUR isn't taking new accounts
just now.)

What the session does, its keys, and what to do if something goes wrong
(Ctrl+Alt+F2 is always a text console; "Atmos (sway)" at the login screen
is a fallback): [linux/README.md](linux/README.md). From a clone of this
repository, `linux/install.sh` does the same as the package.

Atmos updates itself: when a newer Atmos is out, it downloads it in the
background, checks it against the release's signed index, and puts it in
place when you quit Atmos (or at once, from "Restart to update" at the foot
of Settings' pages). Your settings and extensions stay, in `~/.config/atmos`.
"Update Atmos automatically" there turns it off; Atmos then only says a new
version is available. The session's own files (`atmos-desktop`: the
login session, the compositor and its config, the helpers) change less often; when a
release says they did, run the same `sudo pacman -U` line again.

## Development

Requirements:

- Linux (Arch for the session and its package)
- Node.js and npm
- `cmake` and `ninja`, with `base-devel`, to build the compositor

Install dependencies and run Atmos:

```bash
npm install
npm start
```

`npm start` runs Atmos from this folder, on the same profile as an
installed Atmos (`~/.config/atmos`, and what's installed there);
`--extensions-root=<folder>` also loads the extensions in its `plugins/`
and `services/`. Outside the Atmos session it is one window that its apps
share. Atmos runs one copy at a time, so in your Atmos session try a
change with `linux/dev-install.sh` instead, which builds what changed and
installs it (see `linux/README.md`).

Build the AppImage (`dist/Atmos-<version>.AppImage`):

```bash
npm run build:linux
```

It carries Core: the shell, Files, the Terminal and the Wallpaper service.
No extension is built in (`core/built-in-extensions.json`); each is
installed from Settings → Extensions like any other.

Build the compositor (into `compositor/build/prefix`; see
`compositor/README.md`):

```bash
compositor/build.sh
```

`linux/` makes it the whole desktop on Arch with Atmos's compositor: the login
session, the compositor's config, the `atmos-desktop` package
(`linux/PKGBUILD`), `atmos-setup`, and `install.sh` and `dev-install.sh`
to install it from a clone and try your changes in your own session (see
`linux/README.md`).

### Build an extension

In a clone of this repository:

```bash
npm install
npm run new:extension -- ../my-app
```

That makes an extension from the template: a panel, tests
against a fake Atmos, and typings for your editor. Start Atmos with
`--dev-extension=<folder>`, or use Settings → Extensions → Sources →
Develop from a folder, to run it from where you write it: it reloads as
you save, with no approval prompts (with Atmos already open, it asks once
to load it for that session). As root, add `--no-sandbox`; Atmos then
opens no web pages. To share it, `npm run pack` in its folder makes the
two files to attach to a GitHub release of your repository, which anyone
can then add in Settings → Extensions → Sources. The guide is
[ATMOS_CORE_INTEGRATION.md](ATMOS_CORE_INTEGRATION.md): § 1 to get going,
§ 4 the Atmos SDK, § 5 the shared libraries, § 7 security.

### Repository layout

```text
Atmos/
├── core/        # The runtime: the shell, windows, Settings, Files, the Terminal, the
│                #   extension host and SDK, web pages for extensions, and the system
│                #   service (core/system: wallpaper)
├── compositor/  # Atmos's compositor: Hyprland forked at 0.57.2, with its libraries
├── linux/       # The session on Arch: the package, atmos-setup, the compositor's config
├── packages/    # The Terminal's pty (node-pty)
├── scripts/     # Tests, permission audit, build hook, end-to-end checks
├── templates/   # The extension template (npm run new:extension)
├── install.sh   # The installer (Installation, above)
├── .github/     # CI: npm run test:all on every push
├── release.json # What is released
└── ATMOS_CORE_INTEGRATION.md   # The extension API
```

### Tests

| Command | What it does |
|---|---|
| `npm run test:all` | Every test below except the end-to-end checks |
| `npm run test:core` | Core tests |
| `npm run test:permissions` | Checks each bundled extension's code (here, the Wallpaper service) against its declared permissions |
| `npm run test:build` | The build and release scripts (`scripts/after-pack.cjs`, packing, the release guard) |
| `npm run test:sdk` | The extension template: it is made, its own tests pass, and the typings cover the SDK |
| `npm run test:linux` | The session's own files: the compositor's config, the session scripts, the installer and the package |
| `npm run test:compositor` | The window bars' unit tests (C++, with `make` and `g++`) |
| `node scripts/e2e/<name>.cjs` | End-to-end checks in a throwaway profile (see `scripts/e2e/README.md`) |

---

## Project status

Atmos 1.0 (15 October 2026) was the first release as a desktop; Atmos
2.0 (2 December 2026) is the shell alone, on its own compositor, with its
apps released on their own. It's made for one monitor, on Arch Linux, with
an NVIDIA card or without, and it's light: X11 support starts only when an
X11 app does. Next, for a desktop you can set up and live in
without a terminal:

- **More than one monitor**
- **Wi-Fi, Bluetooth, battery and brightness**
- **Other apps' password prompts** (a polkit agent)
- **Locking and turning the screen off** after a while away

Then:

- Letting extensions work with the pages they show, safely
- Expanding the SDK, and the foundation for a wider extension ecosystem

---

## Community

Follow Atmos development on [X](https://x.com/atmosdesktop).

### $REV

Rev, the mascot of Atmos, has a community token. Its contract address is
here so you can tell it from impersonators:

- Contract address: `5dw5MXrnW4wbqerxhUr4jAg92BeRjnux7Nf5RKHhpump`
- [$REV on pump.fun](https://pump.fun/coin/5dw5MXrnW4wbqerxhUr4jAg92BeRjnux7Nf5RKHhpump)

Atmos is free and open source, and stays that way. Creator fees help fund
Atmos development. You don't need the token to download, use or contribute
to Atmos.

## License

Atmos is free software under the [GNU General Public License, version 3](LICENSE),
with the [Atmos Extension Exception](LICENSE-EXCEPTION.md). Copyright 2026
hashy; see [NOTICE](NOTICE).

- **Atmos itself stays open.** Anyone who distributes Atmos, or a modified
  version of it, has to share the source under the same licence.
- **Extensions are yours to license.** A plugin or service that works with
  Atmos only through the Atmos SDK and extension interface can use any
  licence, including a paid, closed one. The SDK (`core/js/sdk/`) is MIT, so
  you can bundle it freely.

Releases up to 0.10.0 were published under the Apache License 2.0 and stay
available under it.
