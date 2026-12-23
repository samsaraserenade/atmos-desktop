<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/highres-white-title.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/highres-black-title.png">
    <img alt="Atmos" src="docs/images/highres-black-title.png" width="100%">
  </picture>
</p>

![The Atmos desktop: a Terminal over the wallpaper, and the taskbar](docs/images/desktop.webp)

Atmos is a desktop for Arch Linux, inspired by Windows. No desktop icons, just
a space you can drag around like a canvas.

It's free and open source under the GPL-3.0, and a solo project.

The shell runs on its own Wayland compositor, a fork of Hyprland 0.57.2.

## Install

Installing Atmos takes 3 steps:

**Step 1:** Download the latest Arch ISO from https://archlinux.org/download/

**Step 2:** Boot it up, run archinstall and set:

- Profile: Minimal
- Audio: PipeWire
- Network: NetworkManager
- User account: yourself, as a superuser (sudo)
- Locales: your keyboard layout, language and time zone
- NVIDIA's open driver, if you have an NVIDIA card

Then choose Install.

**Step 3:** Sign into your account and run the following commands to download
and install Atmos:

```sh
curl -fsSL atmos.you/install -o install.sh
bash install.sh
```

Then press Enter to reboot, and it's done!

Run it again to update or repair. `--dry-run` stops after showing the plan;
`--help` lists the other options.

Check: [docs/INSTALL.md](docs/INSTALL.md) for further details.

## Features

### Desktop

The desktop design and functionality is heavily inspired by Windows:

- Taskbar
- Launcher
- Floating windows with snap layouts
- Alt+Tab for windows
- Super+Tab for workspaces
- Video, GIF and image wallpapers
- Lock screen and Ctrl+Alt+Delete screen
- Snipping Tool
- Screen Recorder
- Terminal
- Files

### Taskbar

Everything after the Atmos button is a box you can drag to the left, centre or right:

- Your open apps
- Clock
- Now Playing: the song that's on, from your browser or most music players. Click it to pause

Clock and Now Playing are extensions. Don't like the clock? Turn it off, or
make your own.

### Canvas

Your windows sit on a canvas that carries on past the edges of the screen:

- Drag the desktop to move around it, or hold Super and drag from anywhere
- Super+scroll to zoom out, and click a window to go to it
- Super+A to see every window at once
- Snap to grid, if you want your windows lined up

### Files

Files is a superapp for managing local files.

![Files with a document open beside the folder, formatted, with its outline](docs/images/files.webp)

The sidebar on the right shows whatever you select, without opening another app:

- Pictures and videos
- Songs, with their cover and waveform
- Text files, which you can edit and save
- Documents (Markdown), formatted, with an outline
- Code, in colour, with an outline of every function. Click one to see what it uses, and what uses it
- Git history as a timeline, with the diff of every commit
- Folders, with how many files they hold and their size
- Drives, with how full they are and what you can clear

And the rest:

- Converting media (video, audio and images, e.g. JPG → PNG)
- Zipping and unzipping
- Instant search across your home folder
- Tabs and bookmarks
- Mounting and ejecting drives
- Copy and move with progress, undo, trash and permanent delete
- Every installed app in one place

## Extensions

The Atmos shell is entirely Electron and leverages the capabilities of this
with an extension system that shares the same runtime. Anyone can easily
create, share and install tools, without the overhead of multiple runtimes.

An extension can have:

- Windows of its own, on the taskbar and in Alt+Tab
- Background work that lasts the session
- Commands in the launcher
- A settings window, and Atmos's menus and clipboard
- Services and libraries for other extensions

Atmos handles themes, accent colour, fonts, blur and window opacity, so
extensions follow the user's appearance settings without code of their own.

Extensions run in sandboxed frames and can only use what they declare. An
extension that needs full access says so when you approve it, and Settings
shows who made each extension and whether it's signed. Updates are checked
against a signed index.

More in [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md).

To write one, see [Build an extension](docs/DEVELOPMENT.md#build-an-extension)
and the API guide, [ATMOS_CORE_INTEGRATION.md](ATMOS_CORE_INTEGRATION.md).

The SDK is MIT-licensed, so your extension can use any licence.

How the compositor, core, plugins and services fit together:
[docs/OVERVIEW.md](docs/OVERVIEW.md).

## Development

Building Atmos, writing extensions, the repository layout and tests:
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Community

Follow Atmos development on [X](https://x.com/atmosdesktop).

### $REV

Rev, the mascot of Atmos, has a community token.

- Contract address: `5dw5MXrnW4wbqerxhUr4jAg92BeRjnux7Nf5RKHhpump`
- [$REV on pump.fun](https://pump.fun/coin/5dw5MXrnW4wbqerxhUr4jAg92BeRjnux7Nf5RKHhpump)

$REV trading on pump.fun is currently the only official way to support the
project.

I chose it over a donation link because I think it's more exciting lmao.

I earn creator fees from it, and I hold 100 million $REV (about 10%). That's
[locked](https://lock.jup.ag/escrow/J1VLxGkaRHvGbSF8c55wAV9BSwgu7wDKzPoAwmPntjXW)
until 24 September 2027, then released monthly over a year.

You don't need the token to download, use or contribute to Atmos. It will always be free and open source.

<img width="1200" height="630" alt="rev-moon-og" src="https://github.com/user-attachments/assets/e643b74c-6c2b-4df2-b5a3-27341c40e9fa" />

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
