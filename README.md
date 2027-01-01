<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/highres-white-title.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/highres-black-title.png">
    <img alt="Atmos" src="docs/images/highres-black-title.png" width="100%">
  </picture>
</p>

> **Status: early, but I use it every day.** Updates come often and things still
> change. Multiple monitors work, in beta: tell me what's weird. Nobody outside
> has audited the security yet, so only install plugins from people you trust.

![Opening Krita, Files and Settings, sorting them with Super+S, swapping two, and turning the whole desktop light and dark again](docs/images/canvas.webp)

<sub>Wallpaper: [Kiki is Directing the Paint](https://krita.org/en/about/mascot/) by Tyson Tan, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)</sub>

Atmos is a desktop for Arch Linux, inspired by Windows. No desktop icons, just
a space you can drag around like a canvas. It's free, open source and a solo
project, on a custom Wayland compositor based on Hyprland.

## Install

**Installing Arch erases the drive you pick.** Back up your files first, or use a
spare drive.

**Step 1:** Boot the latest [Arch ISO](https://archlinux.org/download/), run
archinstall and set:

- Profile: Minimal
- Network: NetworkManager
- User account: yourself, as a superuser (sudo)
- Locales: your keyboard layout, language and time zone
- NVIDIA's open driver, if you have a GTX 16, RTX 20 or newer (older cards: [Arch's NVIDIA page](https://wiki.archlinux.org/title/NVIDIA))

**Step 2:** Sign into your account and run:

```sh
curl -fsSL https://atmos.you/install -o install.sh
bash install.sh
```

Then press Enter to reboot, and it's done! Run it again to update or repair.

More in [docs/INSTALL.md](docs/INSTALL.md), and how to
[remove it](docs/INSTALL.md#removing-atmos).

## Features

### Desktop

- Taskbar and launcher
- Floating windows that snap to edges and corners
- Alt+Tab for windows, Super+Tab to see everything at once
- Video, GIF and image wallpapers
- Snipping Tool and screen recorder
- Terminal

Everything on the taskbar after the Atmos button can be dragged to the left,
centre or right. The clock and Now Playing are plugins: turn them off, or
make your own.

### Canvas

Your windows sit on a canvas that carries on past the edges of the screen:

- Drag the desktop to move around it, or hold Super and drag from anywhere
- Super+scroll to zoom out, Super+A to see every window

### Files

Files is a superapp for managing local files.

![Files with a document open beside the folder, formatted, with its outline](docs/images/files.webp)

Select something and the sidebar shows it, without opening another app:

- Pictures, videos and songs
- Text and Markdown, which you can edit
- Code, with an outline of every function
- Git history, with the diff of every commit
- Drives, with what you can clear

It also converts media, zips and unzips, and searches your home folder
instantly once you turn its index on.

## Plugins

Apps in Atmos are plugins: plain HTML, CSS and JavaScript that share one
Electron runtime, instead of each shipping their own.

They can have windows, taskbar boxes, launcher commands and background work, and
follow your theme without any code of their own. They run sandboxed and can only
use what they declare; one that needs full access says so before you approve it.

- [Build a plugin](docs/DEVELOPMENT.md#build-a-plugin)
- [API guide](ATMOS_CORE_INTEGRATION.md)
- [Security model](docs/SECURITY-MODEL.md)
- [What Atmos connects to](docs/CONNECTIONS.md)
- [How Atmos fits together](docs/OVERVIEW.md)

## Development

Building Atmos, the repository layout and tests:
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Community

Follow Atmos development on [X](https://x.com/atmosdesktop).

Rev, the mascot of Atmos, has a community token. You don't need it to download,
use or contribute to Atmos: [more about Rev and $REV](docs/REV.md).

## License

[GPL-3.0](LICENSE), with the [Atmos Plugin Exception](EXTENSION-EXCEPTION.md).
Copyright 2026 samsaraserenade; see [NOTICE](NOTICE).

Plugins that use Atmos only through its SDK (MIT) can have any licence,
including a paid, closed one.
