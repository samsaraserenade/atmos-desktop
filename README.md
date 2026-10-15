<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/highres-white-title.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/highres-black-title.png">
    <img alt="Atmos" src="docs/images/highres-black-title.png" width="100%">
  </picture>
</p>

<p align="center">
  <img alt="The Atmos desktop over a pixel-art space wallpaper: Music, Atmos's own player, showing a grid of album covers with its waveform along the top; a terminal above it; the command bar open bottom left with Audio Player's, Finance's and Now Playing's commands; the sidebar on the right with a hidden portfolio balance, the play queue and the song playing; the taskbar along the bottom" src="docs/images/atmos-desktop.webp" width="100%">
</p>

# Atmos

**A desktop you can make your own.**

Atmos is a desktop for Linux where every app is an extension: the browser,
your music, your chats and your markets are all built on one SDK that
anyone can use, in plain HTML, CSS and JavaScript. Log in and it's the
whole screen: a taskbar, a sidebar of widgets, a command bar on a tap of
Super, Alt+Tab and snapping, in one look, with your other Linux apps in
windows beside Atmos's own.

Atmos runs on Arch Linux, on Hyprland. Up to 0.24 it was a browser for
Windows; that version stays on the [Releases](../../releases) page and on
the `main` branch.

## Why Atmos?

A desktop is a pile of apps that don't know each other. Your music is in
one, your messages in another, your portfolio in a third. Each has its own
look, its own settings and its own idea of where things go, and adding
something of your own means writing a whole app.

Atmos turns that around:

**The desktop is one place, and everything you use is an extension of it,
made with the same parts as the web.**

- **Apps as extensions.** Each gets a window of its own, widgets in the
  sidebar, commands in the command bar, and background work that lasts the
  session, through one SDK, whoever made it.
- **One look.** Atmos draws the glass, the title bars, the menus and the
  widgets, so every app looks and behaves like part of one desktop, Linux
  apps' windows included.
- **Shared, not duplicated.** Services extensions build on: what's
  playing, your location, charts, currency, market data, media tags.
- **Safe to try.** Every extension runs sandboxed, with only the
  permissions it declares and you allow; one someone else made says so.
- **A browser that's private by default** among them, Atmos Browser,
  built in.

---

## The desktop

Log in and Atmos is the whole screen, on Hyprland underneath.

- **A taskbar** along the bottom: Atmos's apps and every other app's
  windows, one entry per app, with the network, the volume and its
  outputs, notifications, Settings and the clock. Hide it automatically,
  or centre its icons.
- **Windows as on Windows.** Click to focus. Drag a window to an edge to
  snap it (a half, a quarter, maximised, with a preview), Super and the
  arrows, the snap layouts on maximise, Super+D for the desktop. Alt+Tab
  and Task View (Super+Tab) switch between every window.
- **One look.** Apps that leave their title bar to the desktop (Qt and
  KDE apps, terminals, most X11 apps) get Atmos's, with its glass, icon,
  buttons and snapping; your wallpaper, a picture, an animation or a
  video, behind it all.
- **A command bar** on a tap of Super: Atmos's commands, your extensions'
  (`rev/song`, `rev/chart BTC 4h`, `rev/go` a Matrix room), and any
  installed app by name, answered as you type.
- **A sidebar of widgets** from any extension, in one column: reorder,
  resize and fold them, show each everywhere or beside one app.
- **Built in:** a snipping tool (Super+Shift+S), clipboard history
  (Super+V), a lock screen (Super+L), the display's scale with the mouse's
  speed matched to it, your keyboard layout, fonts, cursor and themes, all
  in Settings.
- **Keys that always work.** Atmos's own shortcuts are taken before an
  app or a web page sees them, in text fields too. Settings → Hotkeys
  lists every one.
- **Games** from Steam on a workspace of their own, never resized under
  them; the taskbar steps aside while one is full screen.

---

## Apps

Atmos Browser, Files and the Terminal come with Atmos. The others are
offered on its first start; each is installed on its own, and can be
removed or updated on Settings → Extensions.

### Atmos Browser

<p align="center">
  <img alt="Atmos Browser on its new-tab page, with tabs, bookmarks, the music playing and a portfolio balance in the sidebar beside it" src="docs/images/atmos-browser.webp" width="100%">
</p>

- **Up to date by itself,** with the rest of Atmos: new versions download
  in the background and are put in place when you quit, so Chromium's
  security fixes reach you without anything to run. Each one is checked
  against the release's signature first.
- **Ads and trackers blocked,** like Brave's shields: uBlock Origin's
  lists, EasyList and EasyPrivacy, on from the start. A shield in the
  address bar counts what was blocked and turns blocking off for a site
  that needs it.
- **Tabs, bookmarks and history**, in its window and in Tabs and
  Bookmarks widgets in the sidebar. An address bar that searches or goes
  to an address, with your search engine of choice.
- **What plays in Now Playing:** a video or song in a tab shows in the
  sidebar's Now Playing with its title and artwork, and you can pause it,
  skip or seek from there, or from the media keys.
- **Private tabs** that keep nothing once the last one closes.
- **Downloads, find in page, zoom per site, print**, and the shortcuts you
  know from other browsers.
- **Light on memory:** tabs you haven't used for a while are put away and
  load again when you go back to them; restored tabs load only when opened.
- **Careful by default:** sites ask before using the camera, microphone,
  location or notifications, and the answer is remembered per site; pop-ups
  and repeated downloads need a click; no way past a certificate warning,
  and no certificate from your computer sent to a site; only documents and
  media are opened from the downloads list. It has no saved passwords or
  Safe Browsing yet.

### Files

A file manager in Atmos's look: list, grid and compact views, tabs,
places and bookmarks, copy and move with progress, the Trash, undo,
thumbnails and a quick look (Space), and search by name. Turn on "Index my
files" and the search box finds anything in your home as you type
(`rev/find` too). It can also be every app's Open and Save dialog
(Settings → Panels → Atmos Files).

### Terminal

A login shell per tab, in Atmos's window and look; `rev/terminal` opens
one from anywhere.

### Music (Audio Player)

Your local music library, in Atmos.

- Albums and artists from your folders, with their tags and covers
- A queue that keeps playing through everything else, and a waveform seek
  bar
- Queue and Library widgets in the sidebar, and what plays in Now Playing
- `rev/song` and `rev/album` in the command bar; the media keys,
  `rev/play` (`rev/pause`), `rev/next` and `rev/previous` control it, or
  whatever else plays, through Now Playing

### Matrix Chat

Secure chat built into the desktop with [Matrix](https://matrix.org), the
open, federated messaging protocol.

- **Sign in or create an account** on your homeserver's own page, in your
  browser (matrix.org and any server using the Matrix Authentication
  Service), or with a password on other servers. The (i) on the sign-in
  screen explains what a Matrix account is.
- **End-to-end encrypted.** Private rooms and direct messages are
  encrypted. New accounts set up secure messaging with a recovery key;
  a new sign-in confirms it's you with that key or another device, and
  message history comes back from the encrypted key backup.
- **Knows who sent what.** A message from a device its owner never
  verified, a deleted device, or sent unencrypted in an encrypted room says
  so, and you're told when someone's encryption identity changes.
- **Your keys stay yours.** Sign-in tokens and encryption keys are stored
  encrypted with your keyring, and deleted when you sign out.
- **Rooms, spaces and DMs** in a sidebar widget, with replies, edits,
  reactions, read receipts, images and files, and several accounts at once.
- **`rev/` commands** in Atmos's command bar, from anywhere or typed in
  the message bar: `rev/go`, `rev/join`, `rev/dm`, `rev/create-room`,
  `rev/create-space`, `rev/invite`, `rev/leave` and `rev/notifications`.

### Finance

Your portfolio and live markets, read from a portfolio server you run
yourself.

- **One balance across wallets and exchanges:** Solana (with Jupiter staking
  and locks), Hyperliquid (Spot, Perps and Earn), Arbitrum, BSC, Aptos,
  Cardano, Injective, Binance Spot, and Monero entered by hand.
- **Portfolio chart** with full history, scope filters to leave out a source,
  a holding or a group such as Perps, and a cash/invested breakdown; Spot,
  Perp or any coin you hold on a chart of its own.
- **Balance, Performance, Spot, Futures, Allocation and Connections widgets**
  in the sidebar, and a private mode that hides your balances and which
  coins you hold.
- **Markets chart and watchlist** with live trades and candles from Binance,
  Bybit, Kraken and Coinbase. If an exchange is blocked where you are, the
  chart carries on with the others.
- **`rev/` commands** in Atmos's command bar, from anywhere:
  `rev/chart BTC 4h` shows a market chart, `rev/timeframe 1D` changes the
  chart's timeframe, `rev/portfolio sol` shows what your SOL has been worth.
- **Your own server.** The portfolio server
  ([`plugins/finance/backend`](plugins/finance/backend)) collects every
  minute on a small VPS or a home server, with systemd or Docker, reachable
  over Tailscale or HTTPS. It uses only Python's standard library. Setting
  one up takes about 20 minutes:
  [SELF_HOSTING.md](plugins/finance/backend/SELF_HOSTING.md). Paid hosting
  is coming.
- **Pair with a code.** The server prints a pairing code; paste it into
  Portfolio Connections. The token is sealed in your keyring and
  never reaches the interface.
- **Read-only by design.** Finance never moves funds or places orders.
  Balances are estimates from third-party prices, nothing shown is financial
  advice, and the server should only ever get read-only API keys.

---

## Extend it

Anything you'd make an app for, you can make an Atmos extension for, and
it becomes part of the desktop rather than one more window that doesn't
fit.

- **An app with a window of its own,** on the taskbar and in Alt+Tab, in
  Atmos's title bar and glass.
- **Sidebar widgets** that show beside any app.
- **Background work** that lasts the whole session: a player, a socket, a
  poller.
- **Commands** in the command bar, listed by what's on screen and
  answered as you type.
- **Settings pages** in Atmos's Settings, and Atmos's menus, notifications,
  media keys and clipboard.
- **Services and libraries** for other extensions to build on: charts,
  currency, market data, media tags, what's playing, your location.
- **One SDK for everyone.** Official or not, every extension runs in
  sandboxed frames and reaches Atmos only through the same
  permission-based SDK, in plain HTML, CSS and JavaScript. `npm run
  new:extension` starts one from a template, with tests and typings; the
  SDK is MIT, so yours can use any licence (see
  [Build an extension](#build-an-extension)).

What every app gets from Atmos, without writing it:

- **Appearance.** Themes, fonts, shared positive/negative/neutral colours,
  one blur, and two opacities: the shell's (taskbar, sidebar, menus, every
  window's title bar) and the apps' (with each one's own if you like).
  Atmos draws the frosted glass itself, so every extension gets the same
  material over your wallpaper.
- **Background audio.** Each extension gets its own playback channel that
  keeps going while you switch apps and reload, so sounds from different
  extensions never cut each other off.
- **Menus, notifications and keys.** Right-click menus with toggles,
  sliders and pickers, notifications, and keyboard shortcuts are Atmos's,
  so extensions look and behave like part of one desktop.
- **Persistence.** Settings, layouts and each extension's state survive
  restarts, and your data is kept when you uninstall.

Outside the Atmos session (Atmos as an app, or with Settings → Display's
shell windows off), apps share one Atmos window instead: one full screen,
two side by side, four in a grid, or floating, with Alt+\` to switch.

---

## Security model

Atmos runs apps you didn't write and shows pages you didn't write. None
gets more than it needs, and none can pass for Atmos.

- **Sandboxed extensions.** Extensions run in sandboxed frames and reach
  Atmos only through the Atmos SDK. A community extension can't see Atmos,
  other extensions or your files, and can't run code outside its frames.
  Official extensions can also run main-process code, but only get the
  APIs they declare.
- **Declared permissions.** Each extension lists what it needs (network
  hosts, browser permissions, other extensions it talks to) and Atmos
  enforces that list. Settings shows it in plain language.
- **Approval.** An extension you add yourself doesn't run until you approve
  it, and if its files change afterwards, Atmos asks again.
- **Marked as someone else's.** Wherever a community extension's name
  shows (its window's title bar, the taskbar, Alt+Tab, the command bar,
  Settings), Atmos draws a "Community" mark beside it, which the extension
  can't hide: one calling itself "Settings" can't pass for Atmos's.
- **Your clipboard is yours.** An extension writes it only right after you
  click or type in it, or choose its menu's Copy, never in the background.
- **Storage of its own.** Each extension's data (its settings and whatever
  it stores in the browser) is kept apart from every other extension's, so
  none can read or overwrite another's.
- **Shared on purpose.** An extension reaches another's features only where
  that extension has chosen to share them, and Atmos checks every such call
  again in its main process. Community extensions get only what is shared
  with them explicitly; Media Metadata and Market Data share their file and
  network access with official extensions only.
- **Web pages kept apart.** Atmos Browser's pages are sandboxed, in a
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
- **Signed packages.** Official extensions are signed packages. Atmos
  checks every file against the signature when it starts and refuses to
  load one that has been changed.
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

Atmos is built around three layers.

### Core

The runtime that powers Atmos. It manages windows, panels, layouts,
appearance, the sidebar, notifications, permissions and the extension
lifecycle, and it hosts Atmos Browser's pages and decides what they may do.

### Plugins

User experiences built on top of Atmos. Plugins can provide interfaces,
widgets, background processes and custom functionality. Atmos Browser is a
plugin too, the one Atmos comes with: Core holds its pages and their rules,
and the plugin is its interface and memory.

### Services

Reusable capabilities shared between extensions, so each one doesn't
reimplement them. Audio and wallpaper are part of Core itself; the others
are extensions like any plugin, installed with what uses them: Now Playing
(what's playing, from any extension that plays something, with its
controls), Location (yours, set once, for the extensions you let read it),
media metadata, full-screen viewing, charting, currency conversion and live
market data.

Every plugin runs in sandboxed frames and talks to Core through the Atmos
SDK. A service is a library that runs inside the frames of the extensions
that use it; some also have main-process code.

---

## Installation

Atmos is installed on Arch Linux, as the whole desktop.

1. Install Arch with `archinstall`: no desktop profile, PipeWire for
   sound, NetworkManager for the network, and your keyboard layout,
   language and time zone, which Atmos takes from the system.
2. Install the `atmos-desktop` package from the newest release, with
   pacman. It brings Hyprland, the login screen, the keyring and the rest,
   and Atmos itself.
3. Run `atmos-setup` once (`atmos-setup --dry-run` says what it will do
   first): greetd as the login screen, your keyring unlocked when you log
   in, NVIDIA's settings, and a check that Chromium's sandbox can run.
4. Restart, and log in: the session is Atmos.

```sh
sudo pacman -U https://github.com/samsaraserenade/atmos-desktop/releases/download/desktop-latest/atmos-desktop-x86_64.pkg.tar.zst
atmos-setup
reboot
```

(The AUR's `atmos-desktop` is coming: the AUR isn't taking new accounts
just now.)

What the session does, its keys, and what to do if something goes wrong
(Ctrl+Alt+F2 is always a text console; "Atmos (sway)" at the login screen
is a fallback): [linux/README.md](linux/README.md). From a clone of this
repository, `linux/install.sh` does the same as the package.

Atmos updates itself: when a newer Atmos is out, it downloads it in the
background, checks it against the release's signed index, and puts it in
place when you quit Atmos (or at once, from "Restart to update" at the top
of Settings). Your settings and extensions stay, in `~/.config/atmos`.
"Update Atmos automatically" there turns it off; Atmos then only says a new
version is available. The session's own files (`atmos-desktop`: the
login session, Hyprland's config, the helpers) change less often; when a
release says they did, run the same `sudo pacman -U` line again.

Atmos 0.24 for Windows is still on the [Releases](../../releases) page. It
gets no further updates.

## Development

Requirements:

- Node.js
- npm
- Linux for the AppImage (Windows still builds the installer)
- Python 3.10+ only to run or test Finance's portfolio server

Install dependencies and run Atmos:

```bash
npm install
npm start
```

Build the AppImage (`dist/Atmos-<version>.AppImage`):

```bash
npm run build:linux
```

On Windows, `npm run build` still makes an installer; Windows isn't
released after 0.24.

An AppImage carries Core, which includes the system services (Audio,
Wallpaper), and Atmos Browser, the one extension built in
(`core/built-in-extensions.json`): it can be switched off, not removed,
and a newer signed package still updates it. Every other extension is
downloaded from the official source, the latest release of
[atmos-desktop](https://github.com/samsaraserenade/atmos-desktop)
(`core/extension-sources.json`): Atmos offers them on its first start
("Choose your extensions"; offline it says so and offers to try again) and
installs them like any other, so each can be removed or updated on
Settings → Extensions. An Atmos that bundled them before downloads what it
had in the background after the upgrade and asks for a restart. A personal
build (`npm run build:personal`) also carries its other extensions as signed
packages ("Comes with Atmos"), so its first run and upgrades work offline;
building it signs them, so it needs the package key: set `ATMOS_SIGNING_KEY`
to the key file (the passphrase is asked for, or `ATMOS_SIGNING_PASSPHRASE`).
`npm start` from the repo still runs every extension straight from
`plugins/` and `services/`.

On Windows, `npm run build:portable` still makes a portable build.

`linux/` makes it the whole desktop on Arch with Hyprland: the login
session, the compositor's config, the `atmos-desktop` package
(`linux/PKGBUILD`), `atmos-setup`, and `install.sh` and `dev-install.sh`
to install it from a clone and try your changes in your own session (see
`linux/README.md`).

### Build an extension

In a clone of this repository:

```bash
npm install
npm run new:extension -- ../my-widget
```

That makes an extension from the template: a panel, a sidebar widget, tests
against a fake Atmos, and typings for your editor. Start Atmos with
`--dev-extension=<folder>` to run it from where you write it: it reloads as
you save, with no approval prompts (with Atmos already open, it asks once
to load it for that session). Atmos from source runs on Linux and
macOS as well as Windows (as root on Linux, add `--no-sandbox`, and Atmos
Browser opens no web pages). To share it,
copy the folder into `~/.config/atmos/plugins/` on another computer: the
footer's Extensions button says it's waiting for approval, and it loads as
soon as it's approved. The guide is
[ATMOS_CORE_INTEGRATION.md](ATMOS_CORE_INTEGRATION.md): § 1 to get going,
§ 4 the Atmos SDK, § 5 the shared libraries, § 7 security.

### Repository layout

```text
Atmos/
├── core/        # The runtime: window, panels, sidebar, settings, the extension host and SDK,
│                #   web pages for Atmos Browser, and the system services (core/system:
│                #   audio, wallpaper)
├── plugins/     # User-facing extensions (browser, built in; audio-player, finance, matrix-chat)
├── services/    # Capabilities extensions call into (charting, currency, fullscreen-viewer,
│                #   location, market-data, media-metadata, now-playing)
├── scripts/     # Tests, permission audit, build hook, end-to-end checks
├── templates/   # The extension template (npm run new:extension)
├── .github/     # CI: npm run test:all on every push
├── release.json # What is released: exported to the public repo and packed as packages
└── ATMOS_CORE_INTEGRATION.md   # The extension API
```

### Tests

| Command | What it does |
|---|---|
| `npm run test:all` | Every test below except the end-to-end checks (Matrix Chat's after `npm ci` in its folder) |
| `npm run test:core` | Core tests |
| `npm run test:services` | Service contract tests |
| `npm run test:permissions` | Checks each bundled extension's code against its declared permissions |
| `npm run test:build` | The build hook (`scripts/after-pack.cjs`) |
| `npm run test:sdk` | The extension template: it is made, its own tests pass, and the typings cover the SDK |
| `cd plugins/audio-player && node --test tests/*.test.cjs` | Audio Player tests |
| `node --test plugins/browser/tests/*.test.mjs` | Atmos Browser tests (the address bar, tabs, history and bookmarks, the engine against a fake Atmos) |
| `cd plugins/matrix-chat && npm ci && npm test` | Matrix Chat tests (`npm run check:browser` adds the message-sanitizer attack checks in a browser; it uses Edge, so set `MATRIX_TEST_BROWSER` elsewhere) |
| `npm run test:finance` | Finance and Markets tests |
| `cd plugins/finance/backend && python -m unittest` | Portfolio server tests |
| `node --experimental-vm-modules --test services/<id>/tests/*.test.cjs` | A service's own tests (Charting, Market Data, Media Metadata; Charting needs the flag) |
| `node scripts/e2e/<name>.cjs` | End-to-end checks in a throwaway profile (Linux/macOS/WSL; see `scripts/e2e/README.md`) |

---

## Project status

Atmos 1.0 is the first release as a desktop. It's made for one monitor, on
Arch Linux with Hyprland, with an NVIDIA card or without. Next, for a
desktop you can set up and live in without a terminal:

- **More than one monitor**
- **Wi-Fi, Bluetooth, battery and brightness** in the taskbar, not only
  the network's state and the volume
- **Other apps' notifications** in Atmos's, and their password prompts
  (a polkit agent)
- **Locking and turning the screen off** after a while away

Then:

- Bringing Atmos Browser up to Chrome's security level: secure DNS,
  phishing and malware warnings
- Making Atmos Browser one you can live in: saved passwords, and bringing
  your bookmarks over from other browsers
- Letting extensions work with the pages you browse, safely
- Expanding the SDK, and the foundation for a wider extension ecosystem
- Hosted portfolio servers for Finance, and a way for anyone to add a
  Finance connector in one file

---

## Philosophy

Atmos is not trying to replace every application.

It is exploring a different question:

**What happens when your browser stops being a box of tabs and becomes the
centre of a desktop you can extend?**

---

## Community

Follow Atmos development on [X](https://x.com/atmosdesktop).

### Official token

Atmos has an official Rev community token. This listing is included to help
users identify the authentic token and avoid impersonators.

- Contract address: `5dw5MXrnW4wbqerxhUr4jAg92BeRjnux7Nf5RKHhpump`
- [View the official listing](https://pump.fun/coin/5dw5MXrnW4wbqerxhUr4jAg92BeRjnux7Nf5RKHhpump)

The token is not required to download, use or contribute to Atmos.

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
- **The Finance portfolio server** (`plugins/finance/backend/`) is under the
  [GNU Affero GPL, version 3](plugins/finance/backend/LICENSE): if you run a
  modified copy for other people, you must offer them its source.

Releases up to 0.10.0 were published under the Apache License 2.0 and stay
available under it.
