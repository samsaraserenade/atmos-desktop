<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/highres-white-title.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/highres-black-title.png">
    <img alt="Atmos" src="docs/images/highres-black-title.png" width="100%">
  </picture>
</p>

![Atmos 2.0: the launcher, the desktop menu and Super+Tab workspaces](docs/images/atmos-2.0.webp)

Atmos is a desktop environment for Arch Linux. Free and open source under
the GPL-3.0.

The shell is an Electron app running on its own Wayland compositor, a fork
of Hyprland 0.57.2.

## Install

The recommended settings for archinstall:

- Profile: Minimal
- Audio: PipeWire
- Network: NetworkManager
- User account: yourself, as a superuser (sudo)
- Locales and timezone: your keyboard layout, language and time zone
- NVIDIA's open driver, if you have an NVIDIA card

After Arch has been installed: sign into your account and run the following
commands to download and install Atmos:

```sh
curl -fsSL https://raw.githubusercontent.com/samsaraserenade/atmos-desktop/desktop/install.sh -o install.sh
bash install.sh
```

Then restart, and it's done!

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
- Video, GiF and image wallpapers
- Snipping Tool
- Screen Recorder
- Terminal
- Files

Unlike Windows, there are no desktop icons. Instead, the desktop is a space
you can drag around like a canvas.

### Files

Files is a superapp for managing local files, including:

- Tags for sorting
- Converting media (video, audio and images, e.g. JPG → PNG)
- Zipping and unzipping
- Previews for pictures, videos and text
- Instant search across your home folder
- Tabs and bookmarks
- Mounting and ejecting drives
- Copy and move with progress, undo, trash and permanent delete
- Every installed app in one place

<img width="1701" height="1139" alt="image" src="https://github.com/user-attachments/assets/3977dbf5-5dd0-4a86-93d7-a27125511c17" />

## Extensions

The Atmos shell is entirely Electron and leverages the capabilities of this
with an extension system that shares the same runtime. Anyone can easily
create, share and install tools, without the overhead of multiple runtimes.

An extension can have:

- Windows of its own, on the taskbar and in Alt+Tab
- Background work that lasts the session
- Commands in the launcher
- A settings window, and Atmos's menus and clipboard
- Effects drawn over your windows, if you allow it (Weather's rain and snow)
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

Rev, the mascot of Atmos, has a community token. Its contract address is here
so you can tell it from impersonators:

- Contract address: `5dw5MXrnW4wbqerxhUr4jAg92BeRjnux7Nf5RKHhpump`
- [$REV on pump.fun](https://pump.fun/coin/5dw5MXrnW4wbqerxhUr4jAg92BeRjnux7Nf5RKHhpump)

Atmos will always be free and open source. You don't need the token to
download, use or contribute to Atmos.

$REV trading on pump.fun is currently the only official way to support the
project. I chose it over a donation link because I think it's much more
exciting lmao.

It's a mascot coin, so I recommend only putting in what you'll survive
losing.

Atmos is a solo project that I fund with my own time and money.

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
