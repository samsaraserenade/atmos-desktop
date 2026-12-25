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

It's free, open source and a solo project, on a custom Wayland compositor based
on Hyprland.

## Install

**Step 1:** Boot the latest [Arch ISO](https://archlinux.org/download/), run
archinstall and set:

- Profile: Minimal
- Audio: PipeWire
- Network: NetworkManager
- User account: yourself, as a superuser (sudo)
- Locales: your keyboard layout, language and time zone
- NVIDIA's open driver, if you have an NVIDIA card

**Step 2:** Sign into your account and run:

```sh
curl -fsSL atmos.you/install -o install.sh
bash install.sh
```

Then press Enter to reboot, and it's done! Run it again to update or repair.

More in [docs/INSTALL.md](docs/INSTALL.md).

## Features

### Desktop

- Taskbar and launcher
- Floating windows with snap layouts
- Alt+Tab for windows, Super+Tab for workspaces
- Video, GIF and image wallpapers
- Snipping Tool and screen recorder
- Terminal

Everything on the taskbar after the Atmos button can be dragged to the left,
centre or right. The clock and Now Playing are extensions: turn them off, or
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
instantly.

## Extensions

Apps in Atmos are extensions: plain HTML, CSS and JavaScript that share one
Electron runtime, instead of each shipping their own.

They can have windows, taskbar boxes, launcher commands and background work, and
follow your theme without any code of their own. They run sandboxed and can only
use what they declare; one that needs full access says so before you approve it.

- [Build an extension](docs/DEVELOPMENT.md#build-an-extension)
- [API guide](ATMOS_CORE_INTEGRATION.md)
- [Security model](docs/SECURITY-MODEL.md)
- [How Atmos fits together](docs/OVERVIEW.md)

## Development

Building Atmos, the repository layout and tests:
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Community

Follow Atmos development on [X](https://x.com/atmosdesktop).

### $REV

Rev, the mascot of Atmos, has a community token.

- Contract address: `5dw5MXrnW4wbqerxhUr4jAg92BeRjnux7Nf5RKHhpump`
- [$REV on pump.fun](https://pump.fun/coin/5dw5MXrnW4wbqerxhUr4jAg92BeRjnux7Nf5RKHhpump)

$REV trading on pump.fun is currently the only official way to support the
project.

I chose it over a donation link because I think it's more exciting lmao. I earn
creator fees from it, and I hold 100 million $REV (about 10%). That's
[locked](https://lock.jup.ag/escrow/J1VLxGkaRHvGbSF8c55wAV9BSwgu7wDKzPoAwmPntjXW)
until 24 September 2027, then released monthly over a year.

You don't need the token to download, use or contribute to Atmos. It will always be free and open source.

<img width="1200" height="630" alt="rev-moon-og" src="https://github.com/user-attachments/assets/e643b74c-6c2b-4df2-b5a3-27341c40e9fa" />

## License

[GPL-3.0](LICENSE), with the [Atmos Extension Exception](LICENSE-EXCEPTION.md).
Copyright 2026 hashy; see [NOTICE](NOTICE).

Extensions that use Atmos only through its SDK (MIT) can have any licence,
including a paid, closed one.
