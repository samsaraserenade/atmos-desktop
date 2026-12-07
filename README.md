<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/highres-white-title.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/highres-black-title.png">
    <img alt="Atmos" src="docs/images/highres-black-title.png" width="100%">
  </picture>
</p>

![Atmos 2.0: the launcher, the desktop menu and Super+Tab workspaces](docs/images/atmos-2.0.webp)

Atmos is a desktop environment for Arch Linux. The shell (taskbar,
launcher, Settings, Files, Terminal) is an Electron app running on its own
Wayland compositor, a fork of Hyprland 0.57.2. Apps for it are extensions
written in HTML, CSS and JavaScript against one SDK, and run sandboxed with
the permissions they declare. Ordinary Linux apps run beside them in normal
windows.

Free and open source under the GPL-3.0. Up to 0.24 Atmos was a browser for
Windows; that version is still on the [Releases](../../releases) page and
the `main` branch.

## Status

Atmos 2.0 was released on 2 December 2026. It works today on:

- Arch Linux only
- one monitor
- NVIDIA, AMD and Intel graphics

Not there yet, so you'll still need a terminal or other tools for these:

- more than one monitor
- Wi-Fi, Bluetooth, battery and brightness settings
- password prompts from other apps (no polkit agent yet)
- locking and turning off the screen after a while idle

After that: letting extensions work with the web pages they show, and a
larger SDK.

## Install

On an Arch install with no desktop (`archinstall`, Minimal profile,
PipeWire, NetworkManager; with an NVIDIA card, NVIDIA's open driver), at
the text console, as your own user:

```sh
curl -fsSL https://raw.githubusercontent.com/samsaraserenade/atmos-desktop/desktop/install.sh -o install.sh
bash install.sh
```

Then restart. The computer starts on Atmos's lock screen.

The installer checks the system first and changes nothing until you've
seen the full list of commands it will run. It never touches disks,
partitions, the bootloader or your files, and it keeps a
`<file>.atmos-backup` of each system file it replaces. Run it again to
update or repair. `--dry-run` stops after showing the plan; `--help` lists
the other options.

[docs/INSTALL.md](docs/INSTALL.md) covers what each stage does, installing
Arch from scratch, installing by hand with `pacman`, updates and what to do
if something goes wrong.

## Features

**Desktop**

- Taskbar with one entry per app, pinning and drag to reorder; can auto-hide
  or centre its apps
- Launcher (tap Super): opens apps and runs commands by name (`theme`,
  `wallpaper next`, `volume`, `lock`, `shut down`, …), including
  extensions' commands
- Floating windows only, no tiling: snap to halves and quarters by
  dragging or with Super+arrows, snap layouts, Super+D for the desktop
- Alt+Tab with window previews; Super+Tab for workspaces
- Drag the bare desktop (or Super+drag anywhere) to pan every window at
  once; Super+wheel to zoom out, Super+A to fit all windows, Super+0 to reset
- Atmos draws title bars for apps that leave them to the desktop (Qt, KDE,
  terminals, most X11 apps), so they match Atmos's own windows
- Wallpaper can be a picture, an animation or a video
- Snipping tool (Super+Shift+S), clipboard history (Super+V), lock screen
  (Super+L)
- Screen recorder (Super+Shift+R): 60 fps, encoded on the graphics card
  (gpu-screen-recorder), 1440p by default, into Videos/Recordings
- Settings for display scale, keyboard layout, fonts, cursor and themes
  (dark, light, AMOLED)
- Atmos's shortcuts work even when an app or text field has focus;
  Settings → Keyboard lists them
- Steam games go on their own workspace (Super+3) and aren't resized; the
  taskbar hides while one is full screen
- No telemetry: Atmos never phones home

**Files**: a list view with tabs, places and bookmarks; copy and move with
progress; Trash, undo and permanent delete; Space to preview pictures and
videos and to read or edit text files; tags (Alt+T, `#tag` to search);
optional index of your home folder for instant search. It can also be the
Open/Save dialog for every app (Settings → Files).

**Terminal**: one login shell per tab, tabs in the title bar, clickable
links and paths.

## Extensions

Everything beyond the shell is an extension, released separately from
its own repository: Atmos Browser, Matrix Chat, Finance and Weather, plus
the services they share (location, charts, currency, market data). None is
installed by default.

Settings → Extensions has Discover, Installed and Updates tabs. You can
also add a GitHub repository (`github.com/owner/repo`) or a package file
under Sources. Nothing you install runs until you approve it.

An extension can have:

- windows of its own, on the taskbar and in Alt+Tab
- background work that lasts the session
- commands in the launcher
- a settings window, and Atmos's menus and clipboard
- effects drawn over your windows, if you allow it (Weather's rain and snow)
- services and libraries for other extensions

Atmos handles themes, accent colour, fonts, blur and window opacity, so
extensions follow the user's appearance settings without code of their own.
Settings and state persist across restarts and are kept on uninstall.

Extensions run in sandboxed frames and can only use what they declare
(network hosts, browser permissions, other extensions' shared features).
An extension that needs full access says so when you approve it, and
Settings shows who made each extension and whether it's signed. Updates
are checked against a signed index. More in
[docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md).

To write one, see [Build an extension](#build-an-extension) below and the
API guide, [ATMOS_CORE_INTEGRATION.md](ATMOS_CORE_INTEGRATION.md). The SDK
is MIT-licensed, so your extension can use any licence.

How the compositor, Core, plugins and services fit together:
[docs/OVERVIEW.md](docs/OVERVIEW.md).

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
├── docs/        # Install details, architecture, security model, Files
├── install.sh   # The installer (Install, above)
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
